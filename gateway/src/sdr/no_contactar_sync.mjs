// «No contactar» desde el CRM del cliente (docs/35 §8.1, entrega 6).
//
// El bot guardian_crm lee en HubSpot lo que el cliente definió (base instalada, pipeline abierto, su
// propia lista de no contactar) y se lo pasa al gateway, que lo guarda con el origen «hubspot». Lo
// cargado a mano, por archivo o por una baja no se toca: cada entrada tiene un conjunto de orígenes
// y una sincronización sólo agrega o quita el suyo.
//
// Una sincronización puede venir en tandas (HubSpot pagina): la primera abre, cada una suma, la
// última cierra. Si es completa, al cerrar se le quita el origen a lo que no vino. Si eso quitaría
// de una vez más de un tercio de lo que había, no se aplica: suele ser una lectura incompleta de
// HubSpot, no un cambio real. Queda como «sospechosa» y un operador de Biguá la acepta en el panel.

import { asRole, asOwner } from '../store.mjs';
import { GatewayError } from '../errors.mjs';
import * as noContactar from './no_contactar.mjs';
import { CATALOGO } from './bots.mjs';
import { aplicarNoContactar } from './store.mjs';

const asClient = (clientId, fn) => asRole('mailgw_app', clientId, fn);
// La aplicación sólo lee «No contactar» (los bots no pueden cambiar la lista por su cuenta): lo que
// escribe la sincronización va con el rol dueño, siempre filtrando por el cliente del pedido.
const comoDueno = (fn) => asOwner(fn);
const err = (code, msg, status = 409, extra) => new GatewayError(code, msg, status, extra);

export const ORIGENES_SYNC = ['hubspot'];
export const MAX_ITEMS = 500;
// La protección: una sincronización completa no quita de una vez más de esta parte de su origen.
export const TOPE_BAJAS = 0.3;
// Con listas muy chicas la proporción no dice nada (sacar 1 de 3 es un 33 %).
export const MINIMO_PARA_PROTEGER = 10;
// Pasado esto sin sincronizar, la lista está atrasada: el resumen lo avisa.
export const HORAS_ATRASADA = 48;

const TIPOS = ['dominio', 'email', 'empresa'];

// Lo que mandó el bot, en la forma en que se guarda. Lo que no se entiende vuelve en invalidas.
async function normalizar(c, items) {
  const filas = [];
  const invalidas = [];
  const vistos = new Set();
  items.forEach((x, i) => {
    const mala = (motivo) => invalidas.push({ item: i + 1, valor: String(x.valor ?? '').slice(0, 120), motivo });
    if (!TIPOS.includes(x.tipo)) return mala('tipo desconocido');
    const n = x.tipo === 'empresa'
      ? (/[\p{L}\p{N}]/u.test(String(x.valor ?? '')) ? { tipo: 'empresa', valor: null, nombre: String(x.valor).replace(/\s+/g, ' ').trim().slice(0, noContactar.MAX_NOMBRE) } : null)
      : noContactar.normalizar(x.valor);
    if (!n || n.tipo !== x.tipo) return mala(`no es ${x.tipo === 'empresa' ? 'un nombre de empresa' : x.tipo === 'email' ? 'un mail' : 'un dominio'}`);
    filas.push({ ...n, nombre: x.tipo === 'empresa' ? n.nombre : (x.nombre ? String(x.nombre).slice(0, noContactar.MAX_NOMBRE) : null),
      motivo: x.motivo ? String(x.motivo).slice(0, 200) : null, ref: x.ref_externa ? String(x.ref_externa).slice(0, 200) : null, item: i + 1 });
    return null;
  });
  const conClave = await noContactar.conClaves(c, filas, []);
  for (const m of conClave.invalidas) invalidas.push({ item: null, valor: m.texto, motivo: 'el nombre de la empresa no deja nada para comparar' });
  // Un valor por tanda: el primero vale.
  const unicas = conClave.filas.filter((f) => (vistos.has(f.valor) ? false : vistos.add(f.valor)));
  return { filas: unicas, invalidas };
}

// Lo que una sincronización completa le quitaría a su origen: lo que tenía y no vino desde que empezó.
const SQL_NO_VINO = `client_id = $1 and $2 = any(origenes) and (sincronizado_at is null or sincronizado_at < $3)`;

async function quitar(c, clientId, origen, desde) {
  // El origen se saca en un solo paso: lo que tiene otro origen sigue por ése; lo demás se va.
  const { rows: [r] } = await c.query(
    `with q as (select valor, origenes from sdr.no_contactar where ${SQL_NO_VINO} for update),
          sigue as (update sdr.no_contactar n set origenes = array_remove(n.origenes, $2), ref_externa = null, sincronizado_at = null
                     from q where n.client_id = $1 and n.valor = q.valor and cardinality(q.origenes) > 1 returning n.valor),
          sale as (delete from sdr.no_contactar n using q where n.client_id = $1 and n.valor = q.valor and cardinality(q.origenes) = 1 returning n.valor)
     select (select count(*) from sale)::int as quitadas, (select count(*) from sigue)::int as siguen_por_otro_origen`, [clientId, origen, desde]);
  return r;
}

export async function sincronizar(clientId, a, meta) {
  const origen = a.origen ?? 'hubspot';
  const ultima = a.ultima !== false;
  const { cierre, altas } = await comoDueno(async (c) => {
    const { rows: cfg } = await c.query(`select bots_activos from sdr.cliente_config where client_id = $1`, [clientId]);
    const puede = (cfg[0]?.bots_activos ?? []).includes(meta.bot) && (CATALOGO[meta.bot]?.sincroniza ?? []).includes('no_contactar');
    if (!puede) {
      throw err('no_es_tu_tarea', `Sincronizar «No contactar» lo hace guardian_crm, no ${meta.bot ?? 'un bot sin nombre (pasá «bot»)'}.`);
    }
    const { filas, invalidas } = await normalizar(c, a.items ?? []);
    await c.query(`select pg_advisory_xact_lock(hashtext('no_contactar_sync:' || $1 || ':' || $2))`, [clientId, origen]);
    const { rows: prev } = await c.query(`select * from sdr.no_contactar_sync where client_id = $1 and origen = $2 for update`, [clientId, origen]);
    let s = prev[0];
    if (a.sincronizacion) {
      if (!s || s.sincronizacion !== a.sincronizacion || s.estado !== 'abierta') {
        throw err('sincronizacion_no_existe', 'Esa sincronización no está abierta (se cerró o empezó otra): empezá de nuevo, sin pasar «sincronizacion».');
      }
    } else {
      // Una sincronización nueva reemplaza a la anterior, también a una que quedó a medias o sospechosa.
      s = (await c.query(
        `insert into sdr.no_contactar_sync (client_id, origen, completa, bot) values ($1, $2, $3, $4)
         on conflict (client_id, origen) do update set sincronizacion = gen_random_uuid(), estado = 'abierta', completa = excluded.completa,
           iniciada_at = now(), cerrada_at = null, tandas = 0, resultado = '{}'::jsonb, bot = excluded.bot
         returning *`, [clientId, origen, a.completa === true, meta.bot])).rows[0];
    }
    // Lo que ya tenía este origen no es un alta; lo demás, sí (también si ya estaba por otro origen).
    const { rows: ya } = await c.query(
      `select valor from sdr.no_contactar where client_id = $1 and valor = any($2) and $3 = any(origenes)`, [clientId, filas.map((f) => f.valor), origen]);
    const tenian = new Set(ya.map((r) => r.valor));
    if (filas.length) {
      await c.query(
        `insert into sdr.no_contactar (client_id, valor, tipo, motivo, nombre, por_email, origenes, ref_externa, sincronizado_at)
         select $1, f.valor, f.tipo, f.motivo, f.nombre, $7, array[$6::text], f.ref, clock_timestamp()
           from unnest($2::text[], $3::text[], $4::text[], $5::text[], $8::text[]) as f(valor, tipo, motivo, nombre, ref)
         on conflict (client_id, valor) do update
           set origenes = case when $6 = any(sdr.no_contactar.origenes) then sdr.no_contactar.origenes else sdr.no_contactar.origenes || $6::text end,
               sincronizado_at = clock_timestamp(), ref_externa = coalesce(excluded.ref_externa, sdr.no_contactar.ref_externa)`,
        [clientId, filas.map((f) => f.valor), filas.map((f) => f.tipo), filas.map((f) => f.motivo), filas.map((f) => f.nombre),
          origen, `bot:${meta.bot}`, filas.map((f) => f.ref)]);
    }
    const nuevas = filas.filter((f) => !tenian.has(f.valor));
    const acumulado = {
      altas: (s.resultado.altas ?? 0) + nuevas.length, sin_cambios: (s.resultado.sin_cambios ?? 0) + filas.length - nuevas.length,
      invalidas: (s.resultado.invalidas ?? 0) + invalidas.length,
    };
    let cierre = { sincronizacion: s.sincronizacion, cerrada: false, ...acumulado, invalidas_de_esta_tanda: invalidas.slice(0, 50) };
    let estado = 'abierta';
    if (ultima) {
      estado = 'cerrada';
      cierre.cerrada = true;
      cierre.bajas = 0;
      if (s.completa) {
        const { rows: [n] } = await c.query(
          `select count(*) filter (where ${SQL_NO_VINO.replace('client_id = $1 and ', '')})::int as no_vinieron,
                  count(*) filter (where $2 = any(origenes) and at < $3)::int as habia
             from sdr.no_contactar where client_id = $1`, [clientId, origen, s.iniciada_at]);
        if (n.habia >= MINIMO_PARA_PROTEGER && n.no_vinieron / n.habia > TOPE_BAJAS) {
          estado = 'sospechosa';
          cierre.sospechosa = { quitaria: n.no_vinieron, de: n.habia };
        } else {
          const q = await quitar(c, clientId, origen, s.iniciada_at);
          cierre.bajas = q.quitadas + q.siguen_por_otro_origen;
          cierre.siguen_por_otro_origen = q.siguen_por_otro_origen;
        }
      }
      const { rows: [t] } = await c.query(`select count(*)::int as n from sdr.no_contactar where client_id = $1 and $2 = any(origenes)`, [clientId, origen]);
      cierre.total_del_origen = t.n;
    }
    const { invalidas_de_esta_tanda: _i, sincronizacion: _s, cerrada: _c, ...guardar } = cierre;
    await c.query(
      `update sdr.no_contactar_sync set estado = $3, tandas = tandas + 1, resultado = $4, cerrada_at = case when $5 then now() else null end
        where client_id = $1 and origen = $2`, [clientId, origen, estado, JSON.stringify(guardar), ultima]);
    return { cierre, altas: nuevas.map((f) => ({ valor: f.valor, tipo: f.tipo })) };
  });
  // Lo que entra a la lista frena lo que ya estaba en marcha (cuentas, Dripify), como una carga a mano.
  const efecto = altas.length ? await aplicarNoContactar(clientId, altas, { meta: { ...meta, tarea: meta.tarea ?? 'no_contactar' } }) : null;
  if (cierre.sospechosa) {
    throw err('sincronizacion_sospechosa',
      `La sincronización quitaría ${cierre.sospechosa.quitaria} de las ${cierre.sospechosa.de} entradas que venían de ${origen} ` +
      `(más del ${Math.round(TOPE_BAJAS * 100)} %): no se quitó ninguna. Lo que vino nuevo sí entró (${cierre.altas}). Revisá que la lectura de ` +
      `${origen} esté completa y volvé a sincronizar; si el cambio es real, lo acepta un operador de Biguá en el panel. Avisale al orquestador.`,
      409, { ...cierre, ...(efecto ? { efecto: { cuentas_excluidas: efecto.cuentas_excluidas, cuentas_en_marcha: efecto.cuentas_en_marcha, frenos: efecto.frenos } } : {}) });
  }
  return { ...cierre, ...(efecto ? { efecto: { cuentas_excluidas: efecto.cuentas_excluidas, cuentas_en_marcha: efecto.cuentas_en_marcha, frenos: efecto.frenos } } : {}),
    ...(cierre.cerrada ? {} : { instruccion: 'Mandá la tanda siguiente con este «sincronizacion»; en la última, «ultima»: true.' }) };
}

// Cómo viene la sincronización de un cliente: la última de cada origen y si está atrasada.
export async function estadoEn(c, clientId) {
  const { rows } = await c.query(
    `select origen, estado, completa, iniciada_at, cerrada_at, resultado, bot,
            (cerrada_at is null or cerrada_at < now() - make_interval(hours => $2)) as atrasada
       from sdr.no_contactar_sync where client_id = $1 order by origen`, [clientId, HORAS_ATRASADA]);
  return rows.map((r) => ({ origen: r.origen, estado: r.estado, completa: r.completa, iniciada_at: r.iniciada_at, ultima_at: r.cerrada_at,
    atrasada: r.atrasada, bot: r.bot, ...r.resultado }));
}
export const estado = (clientId) => asClient(clientId, (c) => estadoEn(c, clientId));

// Un operador de Biguá acepta las bajas de una sincronización sospechosa: se aplican como habrían
// salido. Con simular, dice cuáles serían sin tocar nada.
export async function aceptarBajas(clientId, origen, { simular = false } = {}) {
  return comoDueno(async (c) => {
    const { rows } = await c.query(`select * from sdr.no_contactar_sync where client_id = $1 and origen = $2 for update`, [clientId, origen]);
    const s = rows[0];
    if (!s || s.estado !== 'sospechosa') throw err('sin_bajas_pendientes', `No hay una sincronización de ${origen} con bajas esperando.`, 409);
    const { rows: lista } = await c.query(
      `select valor, tipo, nombre, origenes from sdr.no_contactar where ${SQL_NO_VINO} order by valor limit 500`, [clientId, origen, s.iniciada_at]);
    const salen = lista.filter((x) => x.origenes.length === 1);
    if (simular) {
      return { vista_previa: true, origen, quitaria: salen.map(({ valor, tipo, nombre }) => ({ valor, tipo, nombre })),
        siguen_por_otro_origen: lista.length - salen.length };
    }
    const q = await quitar(c, clientId, origen, s.iniciada_at);
    await c.query(
      `update sdr.no_contactar_sync set estado = 'cerrada', resultado = (resultado - 'sospechosa') || $3::jsonb where client_id = $1 and origen = $2`,
      [clientId, origen, JSON.stringify({ bajas: q.quitadas + q.siguen_por_otro_origen, siguen_por_otro_origen: q.siguen_por_otro_origen, bajas_aceptadas: true })]);
    return { origen, quitadas: q.quitadas, siguen_por_otro_origen: q.siguen_por_otro_origen };
  });
}
