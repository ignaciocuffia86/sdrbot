// Los números del SDR abiertos por campaña, carnada, canal, perfil de LinkedIn y buzón (docs/35 §8.4,
// entrega 7). Salen de la línea de tiempo (sdr.evento) y de la clasificación de las respuestas.
//
// Un positivo se cuenta por su evento «positivo», nunca por la llegada de una respuesta. Las
// respuestas se abren por clasificación; la que todavía no la tiene figura como «sin_clasificar».
// Las reuniones no están: el SDR no las ve (las carga el cliente en su CRM o en su planilla).

import { asRole } from '../store.mjs';
import { hoyEn } from './store.mjs';
import * as enCampana from './en_campana.mjs';

const asClient = (clientId, fn) => asRole('mailgw_app', clientId, fn);

export const CLASIFICACIONES = ['positivo', 'pregunta', 'objecion', 'mas_adelante', 'derivo', 'no_interesa', 'baja', 'fuera_de_oficina', 'rebote', 'otro'];
// Lo que una respuesta automática del gateway ya dice de sí misma, si el bot no la clasifica.
export const CLASIFICACION_DE_TIPO = { rebote: 'rebote', rebote_temporal: 'rebote', baja: 'baja', automatica: 'fuera_de_oficina' };

const INDICADOR = {
  'linkedin.cargado': 'cargados', 'linkedin.invitacion': 'invitaciones', 'linkedin.conexion': 'aceptaciones', 'linkedin.mensaje': 'mensajes',
  'mail.enviado': 'correos', respuesta: 'respuestas', positivo: 'positivos', derivado: 'derivados',
};
const INDICADORES = ['cargados', 'invitaciones', 'aceptaciones', 'mensajes', 'correos', 'respuestas', 'positivos', 'derivados'];
const vacio = () => Object.fromEntries(INDICADORES.map((k) => [k, 0]));
const DIAS_POR_DEFECTO = 30;

function agrupar(filas, clave, extra = () => ({})) {
  const m = new Map();
  for (const f of filas) {
    const k = clave(f);
    if (k === null || k === undefined) continue;
    if (!m.has(k)) m.set(k, { ...extra(f), ...vacio() });
    m.get(k)[f.indicador] += f.n;
  }
  return m;
}
function clasificar(filas, clave) {
  const m = new Map();
  for (const f of filas) {
    const k = clave(f);
    if (k === null || k === undefined) continue;
    const o = m.get(k) ?? {};
    o[f.clasificacion] = (o[f.clasificacion] ?? 0) + f.n;
    m.set(k, o);
  }
  return m;
}
const conClases = (m, clases) => [...m.entries()].map(([k, v]) => ({ ...v, respuestas_por_clasificacion: clases.get(k) ?? {} }));

// c: con el rol de la aplicación y el cliente fijado. campanaId: sólo esa campaña.
export async function calcularEn(c, clientId, { desde, hasta, campanaId = null }) {
  const { rows: cfg } = await c.query(`select zona_horaria from sdr.cliente_config where client_id = $1`, [clientId]);
  const tz = cfg[0]?.zona_horaria ?? 'America/Argentina/Buenos_Aires';
  const h = hasta ?? hoyEn(tz);
  const d = desde ?? new Date(new Date(`${h}T12:00:00Z`).getTime() - (DIAS_POR_DEFECTO - 1) * 86_400_000).toISOString().slice(0, 10);
  const args = [clientId, d, h, tz, campanaId];
  const { rows: campanas } = await c.query(
    `select id, clave, nombre, estado, dripify_perfil, ajustes->>'carnada' as carnada from sdr.campana where client_id = $1 and ($2::uuid is null or id = $2)`,
    [clientId, campanaId]);
  const deCampana = new Map(campanas.map((k) => [k.id, k]));
  // Cada evento, con su campaña, su canal, el perfil de LinkedIn que lo hizo y el buzón del hilo.
  const { rows: ev } = await c.query(
    `select p.campana_id, e.tipo,
            coalesce(e.canal, p.ultima_interaccion_canal) as canal,
            coalesce(e.datos->>'perfil', p.dripify->>'perfil') as perfil,
            coalesce(case when e.tipo = 'mail.enviado' then lower(e.datos->>'buzon') end, hilo.buzon) as buzon,
            count(*)::int as n
       from sdr.evento e join sdr.prospecto p on p.client_id = e.client_id and p.id = e.prospecto_id
       left join lateral (select lower(x.datos->>'buzon') as buzon from sdr.evento x
                           where x.client_id = e.client_id and x.prospecto_id = e.prospecto_id and x.tipo = 'mail.enviado'
                           order by x.id desc limit 1) hilo on true
      where e.client_id = $1 and (e.at at time zone $4)::date between $2 and $3 and not e.interno
        and e.tipo = any($6) and ($5::uuid is null or p.campana_id = $5)
        -- Una respuesta nuestra en un hilo no es un correo de la secuencia.
        and not (e.tipo = 'mail.enviado' and coalesce(e.datos->>'respuesta', 'false') = 'true')
      group by 1, 2, 3, 4, 5`, [...args, Object.keys(INDICADOR)]);
  const filas = ev.map((r) => ({ ...r, indicador: INDICADOR[r.tipo], canal: r.canal === 'mail' || r.canal === 'linkedin' ? r.canal : 'otro' }));
  // Las respuestas que llegaron en el período, por lo que el bot entendió de cada una.
  const { rows: cl } = await c.query(
    `select p.campana_id, 'mail' as canal, null::text as perfil, hilo.buzon,
            coalesce(x.clasificacion, 'sin_clasificar') as clasificacion, count(*)::int as n
       from sdr.correo x join sdr.prospecto p on p.client_id = x.client_id and p.id = x.prospecto_id
       left join lateral (select lower(e.datos->>'buzon') as buzon from sdr.evento e
                           where e.client_id = x.client_id and e.prospecto_id = x.prospecto_id and e.tipo = 'mail.enviado'
                           order by e.id desc limit 1) hilo on true
      where x.client_id = $1 and x.tipo = 'respuesta' and (x.creado_at at time zone $4)::date between $2 and $3
        and ($5::uuid is null or p.campana_id = $5)
      group by 1, 2, 3, 4, 5
     union all
     select p.campana_id, 'linkedin', p.dripify->>'perfil', null::text,
            coalesce(l.clasificacion, 'sin_clasificar'), count(*)::int
       from sdr.linkedin_respuesta l join sdr.prospecto p on p.client_id = l.client_id and p.id = l.prospecto_id
      where l.client_id = $1 and (l.creado_at at time zone $4)::date between $2 and $3 and ($5::uuid is null or p.campana_id = $5)
      group by 1, 2, 3, 4, 5`, args);
  const carnadaDe = (f) => deCampana.get(f.campana_id)?.carnada ?? 'sin carnada';
  const total = vacio();
  for (const f of filas) total[f.indicador] += f.n;
  const porClasificacion = {};
  for (const f of cl) porClasificacion[f.clasificacion] = (porClasificacion[f.clasificacion] ?? 0) + f.n;
  const ordenar = (lista, k) => lista.sort((a, b) => String(a[k]).localeCompare(String(b[k])));
  return {
    desde: d, hasta: h,
    total: { ...total, respuestas_por_clasificacion: porClasificacion },
    por_campana: ordenar(conClases(agrupar(filas, (f) => f.campana_id, (f) => {
      const k = deCampana.get(f.campana_id);
      return { campana: k?.clave ?? null, nombre: k?.nombre ?? null, carnada: k?.carnada ?? null, perfil: k?.dripify_perfil ?? null };
    }), clasificar(cl, (f) => f.campana_id)), 'campana'),
    por_carnada: ordenar(conClases(agrupar(filas, carnadaDe, (f) => ({ carnada: carnadaDe(f) })), clasificar(cl, carnadaDe)), 'carnada'),
    por_canal: ordenar(conClases(agrupar(filas, (f) => f.canal, (f) => ({ canal: f.canal })), clasificar(cl, (f) => f.canal)), 'canal'),
    por_perfil: ordenar(conClases(agrupar(filas.filter((f) => f.canal === 'linkedin'), (f) => f.perfil ?? 'principal', (f) => ({ perfil: f.perfil ?? 'principal' })),
      clasificar(cl.filter((f) => f.canal === 'linkedin'), (f) => f.perfil ?? 'principal')), 'perfil'),
    por_buzon: ordenar(conClases(agrupar(filas.filter((f) => f.canal === 'mail' && f.buzon), (f) => f.buzon, (f) => ({ buzon: f.buzon })),
      clasificar(cl.filter((f) => f.canal === 'mail' && f.buzon), (f) => f.buzon)), 'buzon'),
    nota: 'Los positivos se cuentan por su evento «positivo», no por la llegada de una respuesta. Las reuniones no están: las registra el cliente.',
  };
}

export const calcular = (clientId, { desde, hasta, campana } = {}) => asClient(clientId, async (c) => {
  const k = campana ? await enCampana.porClave(c, clientId, campana) : null;
  return calcularEn(c, clientId, { desde, hasta, campanaId: k?.id ?? null });
});
