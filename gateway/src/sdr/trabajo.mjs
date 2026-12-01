// La cola de trabajo entre los bots modulares (docs/34 §3): cada bot toma ítems de su etapa,
// reservados para su corrida, y los deja en la siguiente. Y las corridas de las fuentes pagas
// (Apify), contadas contra el tope por día de la campaña.
//
// Etapas de una cuenta: candidata → con_contactos → en_contacto (o descartada, con su motivo).
// La cola «crm» son personas: las que cambiaron desde la última vez que el documentador_crm las dejó
// en el CRM del cliente.
//
// Cupos: por campaña y por día (en la zona horaria del cliente), cuentas_por_dia de la campaña. Una
// cuenta cuenta para el cupo de su etapa cuando pasa a la siguiente o mientras está reservada.

import { asRole } from '../store.mjs';
import { GatewayError } from '../errors.mjs';
import { cuentaParaBot, pasoDeEtapa, versionActual } from './store.mjs';
import * as enCampana from './en_campana.mjs';
import { PASOS, tomaDe, envioPorCanal } from './bots.mjs';
import * as mensajes from './mensajes.mjs';
import * as secuencia from './secuencia.mjs';
import * as ncSync from './no_contactar_sync.mjs';

const asClient = (clientId, fn) => asRole('mailgw_app', clientId, fn);

// Lo que dura una reserva: más que una corrida larga. Si la corrida muere, vence y el ítem vuelve.
export const RESERVA_MINUTOS = 120;
export const MAX_TOMAR = 50;

// La etapa a la que pasa una cuenta de cada cola: la que cuenta para el cupo.
// Una cuenta con contactos cuenta cuando el redactor la deja: en contacto, o con textos si otro envía.
const SIGUIENTE = { candidata: ['con_contactos'], con_contactos: ['en_contacto', 'con_textos'] };

const err = (code, msg, status = 409) => new GatewayError(code, msg, status);

// El comienzo del día de hoy en la zona horaria del cliente.
const SQL_HOY = `(date_trunc('day', now() at time zone coalesce((select zona_horaria from sdr.cliente_config where client_id = $1), 'UTC'))
                  at time zone coalesce((select zona_horaria from sdr.cliente_config where client_id = $1), 'UTC'))`;

// Una cuenta lista para una etapa. Las de una «Lista del cliente» que nadie trabajó son candidatas
// aunque no tengan etapa: las cargó el gateway desde el archivo (docs/27).
const SQL_EN_ETAPA = {
  candidata: `k.estado = 'en_investigacion' and (k.etapa = 'candidata' or (k.etapa is null and k.origen = 'archivo' and k.uso = 'prospectar'
      and not exists (select 1 from sdr.prospecto p where p.client_id = k.client_id and p.cuenta_id = k.id
            and (p.estado <> 'investigado' or p.proximo_paso is not null or p.dripify is not null
                 or exists (select 1 from sdr.aprobacion a where a.client_id = p.client_id and a.prospecto_id = p.id)))))`,
  con_contactos: `k.etapa = 'con_contactos' and k.estado in ('en_investigacion', 'en_contacto')`,
};

const SQL_LIBRE = (tipo, alias) => `not exists (select 1 from sdr.trabajo_reserva r where r.client_id = ${alias}.client_id
    and r.tipo = '${tipo}' and r.item_id = ${alias}.id and r.hasta > now())`;

// Las personas que el CRM todavía no tiene al día: alguien a quien ya se le escribió y cambió desde
// la última vez que el documentador_crm la dejó.
const SQL_CRM = `p.estado not in ('investigado', 'descartado')
    and (p.crm_documentado_at is null or p.actualizado_at > p.crm_documentado_at
         or p.ultima_interaccion_at > p.crm_documentado_at)`;

// Cuánto le queda hoy a cada campaña activa en una etapa: { campana_id: quedan }.
async function cupos(c, clientId, etapa, campanaId) {
  const { rows } = await c.query(
    `select k.id, k.clave, k.nombre, coalesce(k.cuentas_por_dia, 0) as por_dia,
            (select count(*) from sdr.etapa_paso e where e.client_id = $1 and e.campana_id = k.id and e.de = $2 and e.a = any($3::text[])
               and e.at >= ${SQL_HOY})::int as hechas,
            (select count(*) from sdr.trabajo_reserva r join sdr.cuenta x on x.client_id = r.client_id and x.id = r.item_id
              where r.client_id = $1 and r.tipo = 'cuenta' and r.etapa = $2 and r.hasta > now() and x.campana_id = k.id)::int as reservadas
       from sdr.campana k where k.client_id = $1 and k.estado = 'activa' ${campanaId ? 'and k.id = $4' : ''}`,
    [clientId, etapa, SIGUIENTE[etapa], ...(campanaId ? [campanaId] : [])]);
  return rows.map((r) => ({ ...r, quedan: Math.max(0, r.por_dia - r.hechas - r.reservadas) }));
}

// ---------------------------------------------------------------- tomar

export async function tomar(clientId, { etapa, campana, cantidad }, meta) {
  if (!meta.bot) throw err('invalid_request', 'Pasar el bot que toma el trabajo.', 400);
  const deEsteBot = tomaDe(meta.bot);
  if (deEsteBot.length && !deEsteBot.includes(etapa)) {
    throw err('etapa_de_otro_bot', `${meta.bot} toma trabajo de la etapa «${deEsteBot.join('» o «')}», no de «${etapa}».`);
  }
  const n = Math.min(Math.max(1, cantidad ?? 10), MAX_TOMAR);
  return asClient(clientId, async (c) => {
    const k = campana ? await enCampana.porClave(c, clientId, campana) : null;
    if (k) enCampana.exigirActiva(k, 'no se trabaja');
    // Dos corridas a la vez no reservan lo mismo.
    await c.query(`select pg_advisory_xact_lock(hashtext('trabajo:' || $1))`, [clientId]);
    await c.query(`delete from sdr.trabajo_reserva where client_id = $1 and hasta <= now()`, [clientId]);
    if (etapa === 'crm') return tomarCrm(c, clientId, k, n, meta);

    const cupo = await cupos(c, clientId, etapa, k?.id);
    const conCupo = cupo.filter((x) => x.quedan > 0);
    let ids = [];
    if (conCupo.length) {
      const { rows } = await c.query(
        `select id from (
           select k.id, k.prioridad, k.creado_at,
                  row_number() over (partition by k.campana_id order by k.prioridad nulls last, k.etapa_at nulls last, k.creado_at) as n,
                  q.quedan
             from sdr.cuenta k join unnest($2::uuid[], $3::int[]) as q(campana_id, quedan) on q.campana_id = k.campana_id
            where k.client_id = $1 and ${SQL_EN_ETAPA[etapa]} and ${SQL_LIBRE('cuenta', 'k')}) x
          where n <= quedan order by prioridad nulls last, creado_at limit $4`,
        [clientId, conCupo.map((x) => x.id), conCupo.map((x) => x.quedan), n]);
      ids = rows.map((r) => r.id);
    }
    const hasta = await reservar(c, clientId, 'cuenta', ids, etapa, meta);
    const { rows: cuentas } = await c.query(
      `select k.*, m.clave as campana_clave from sdr.cuenta k join sdr.campana m on m.client_id = k.client_id and m.id = k.campana_id
        where k.client_id = $1 and k.id = any($2) order by k.prioridad nulls last, k.creado_at`, [clientId, ids]);
    const { rows: personas } = await c.query(
      `select id, cuenta_id, nombre, cargo, area, seniority, email, email_calidad, linkedin_url, whatsapp, eleccion, estado, canales,
              canal_activo, dripify, campana_id
         from sdr.prospecto where client_id = $1 and cuenta_id = any($2) order by creado_at`, [clientId, ids]);
    // Con LinkedIn primero (docs/35 §5), por dónde se le escribe hoy a cada persona.
    const canales = new Map();
    for (const p of personas) {
      const kk = cuentas.find((x) => x.id === p.cuenta_id);
      if (etapa === 'con_contactos' && kk) {
        if (!canales.has(kk.campana_id)) {
          const camp = await enCampana.porId(c, clientId, kk.campana_id);
          canales.set(kk.campana_id, secuencia.esPrimero(camp) ? { camp, ...(await secuencia.canalesDe(c, clientId, camp)) } : null);
        }
        const x = canales.get(kk.campana_id);
        if (x) p.canal_que_toca = secuencia.canalQueToca(p, x.camp, x).canal ?? 'ninguno';
      }
      delete p.canal_activo; delete p.dripify; delete p.campana_id;
    }
    const { rows: porCampana } = await c.query(
      `select k.campana_id, count(*)::int as n from sdr.cuenta k where k.client_id = $1 and ${SQL_EN_ETAPA[etapa]} and ${SQL_LIBRE('cuenta', 'k')}
          ${k ? 'and k.campana_id = $2' : ''} group by k.campana_id`, [clientId, ...(k ? [k.id] : [])]);
    const enCola = new Map(porCampana.map((r) => [r.campana_id, r.n]));
    const tomadas = (id) => cuentas.filter((y) => y.campana_id === id).length;
    // El cupo de las campañas con trabajo en esta etapa (o de la que se pidió).
    const cupoHoy = cupo.filter((x) => k || enCola.get(x.id) || tomadas(x.id))
      .map((x) => ({ campana: x.clave, por_dia: x.por_dia, hechas: x.hechas, quedan: Math.max(0, x.quedan - tomadas(x.id)) }));
    const total = [...enCola.values()].reduce((s, n) => s + n, 0);
    return {
      etapa,
      reservadas_hasta: hasta,
      items: cuentas.map(({ campana_clave: clave, ...x }) => ({
        tipo: 'cuenta', campana: clave, cuenta: cuentaParaBot(x), personas: personas.filter((p) => p.cuenta_id === x.id),
      })),
      en_cola: total,
      cupo_hoy: cupoHoy,
      ...(cuentas.length ? {} : { aviso: aviso(etapa, cupo, total) }),
    };
  });
}

function aviso(etapa, cupo, enCola) {
  if (!cupo.length) return 'No hay campañas activas: no hay trabajo. Avisale al orquestador.';
  if (enCola) return 'El cupo de hoy de esta etapa ya se usó. Lo que queda sigue mañana.';
  return `No hay cuentas en la etapa «${etapa}». Si esto sigue, avisale al orquestador: la etapa anterior no está dejando trabajo.`;
}

async function tomarCrm(c, clientId, k, n, meta) {
  const { rows } = await c.query(
    `select p.id from sdr.prospecto p where p.client_id = $1 and ${SQL_CRM} and ${SQL_LIBRE('prospecto', 'p')}
        ${k ? 'and p.campana_id = $3' : ''}
      order by coalesce(p.ultima_interaccion_at, p.actualizado_at) limit $2`, [clientId, n, ...(k ? [k.id] : [])]);
  const ids = rows.map((r) => r.id);
  const hasta = await reservar(c, clientId, 'prospecto', ids, 'crm', meta);
  const { rows: personas } = await c.query(
    `select p.id, p.cuenta_id, p.nombre, p.cargo, p.email, p.linkedin_url, p.estado, p.canales, p.crm_id, p.crm_documentado_at,
            p.ultima_interaccion_at, p.ultima_interaccion_canal, m.clave as campana,
            k.nombre as cuenta_nombre, k.dominio as cuenta_dominio
       from sdr.prospecto p left join sdr.cuenta k on k.client_id = p.client_id and k.id = p.cuenta_id
       left join sdr.campana m on m.client_id = p.client_id and m.id = p.campana_id
      where p.client_id = $1 and p.id = any($2)`, [clientId, ids]);
  // Lo que pasó desde la última vez que se documentó: lo que el CRM todavía no tiene.
  const { rows: eventos } = await c.query(
    `select e.prospecto_id, e.tipo, e.canal, e.datos, e.at from sdr.evento e join sdr.prospecto p on p.client_id = e.client_id and p.id = e.prospecto_id
      where e.client_id = $1 and e.prospecto_id = any($2) and not e.interno
        and e.at > coalesce(p.crm_documentado_at, '-infinity') order by e.id`, [clientId, ids]);
  // Para documentar cada persona (docs/35 §8.2): por dónde se la tocó y con qué perfil o buzón, y qué
  // respondió según la clasificación. Toda su historia, no sólo lo nuevo.
  const { rows: toques } = await c.query(
    `select e.prospecto_id, e.tipo, e.canal, e.at, e.datos->>'perfil' as perfil, lower(e.datos->>'buzon') as buzon
       from sdr.evento e where e.client_id = $1 and e.prospecto_id = any($2)
        and e.tipo in ('linkedin.cargado', 'linkedin.invitacion', 'linkedin.conexion', 'linkedin.mensaje', 'mail.enviado', 'whatsapp.enviado') order by e.id`, [clientId, ids]);
  const { rows: respuestas } = await c.query(
    `select prospecto_id, 'mail' as canal, clasificacion, creado_at as at from sdr.correo where client_id = $1 and prospecto_id = any($2) and tipo = 'respuesta'
     union all
     select prospecto_id, 'linkedin', clasificacion, creado_at from sdr.linkedin_respuesta where client_id = $1 and prospecto_id = any($2)
     order by at`, [clientId, ids]);
  const { rows: [{ en_cola }] } = await c.query(
    `select count(*)::int as en_cola from sdr.prospecto p where p.client_id = $1 and ${SQL_CRM} and ${SQL_LIBRE('prospecto', 'p')}`, [clientId]);
  return {
    etapa: 'crm',
    reservadas_hasta: hasta,
    items: personas.map(({ cuenta_nombre: cn, cuenta_dominio: cd, ...p }) => ({
      tipo: 'prospecto', campana: p.campana, prospecto: p, cuenta: p.cuenta_id ? { id: p.cuenta_id, nombre: cn, dominio: cd } : null,
      desde_la_ultima_vez: eventos.filter((e) => e.prospecto_id === p.id).slice(-30).map(({ prospecto_id: _p, ...e }) => e),
      perfil_linkedin: toques.find((t) => t.prospecto_id === p.id && t.perfil)?.perfil ?? null,
      toques: toques.filter((t) => t.prospecto_id === p.id).slice(-30)
        .map((t) => ({ canal: t.canal, tipo: t.tipo, at: t.at, ...(t.perfil ? { perfil: t.perfil } : {}), ...(t.buzon ? { buzon: t.buzon } : {}) })),
      respuestas: respuestas.filter((r) => r.prospecto_id === p.id).slice(-10)
        .map((r) => ({ canal: r.canal, clasificacion: r.clasificacion ?? 'sin_clasificar', at: r.at })),
    })),
    en_cola,
    ...(personas.length ? {} : { aviso: 'El CRM está al día: no hay personas con novedades.' }),
  };
}

async function reservar(c, clientId, tipo, ids, etapa, meta) {
  if (!ids.length) return null;
  const { rows } = await c.query(
    `insert into sdr.trabajo_reserva (client_id, tipo, item_id, etapa, bot, corrida, hasta)
     select $1, $2, id, $3, $4, $5, now() + make_interval(mins => $6) from unnest($7::uuid[]) as id
     on conflict (client_id, tipo, item_id) do update set etapa = excluded.etapa, bot = excluded.bot, corrida = excluded.corrida,
       hasta = excluded.hasta, creado_at = now()
     returning hasta`,
    [clientId, tipo, etapa, meta.bot, meta.corrida ?? null, RESERVA_MINUTOS, ids]);
  return rows[0].hasta;
}

// ---------------------------------------------------------------- dejar

// items: [{ id, etapa, motivo?, crm_id? }]. Cada uno se resuelve por su lado: uno mal no frena a
// los demás. Devuelve { resultados: [{ id, ok, etapa?, error? }] }.
export async function dejar(clientId, items, meta) {
  if (!meta.bot) throw err('invalid_request', 'Pasar el bot que deja el trabajo.', 400);
  const resultados = [];
  for (const it of items) {
    try {
      const r = await asClient(clientId, (c) => dejarUno(c, clientId, it, meta));
      resultados.push({ id: it.id, ok: true, ...r });
    } catch (e) {
      if (!(e instanceof GatewayError)) throw e;
      resultados.push({ id: it.id, ok: false, error: { code: e.code, message: e.message } });
    }
  }
  return { resultados, dejados: resultados.filter((r) => r.ok).length };
}

async function reservaDe(c, clientId, tipo, id, bot) {
  const { rows } = await c.query(
    `select * from sdr.trabajo_reserva where client_id = $1 and tipo = $2 and item_id = $3 for update`, [clientId, tipo, id]);
  const r = rows[0];
  if (!r || r.bot !== bot || new Date(r.hasta) <= new Date()) {
    throw err('sin_reserva', 'Ese ítem no está reservado para vos (o la reserva venció): tomalo de nuevo con trabajo_tomar antes de dejarlo.');
  }
  return r;
}

async function dejarUno(c, clientId, it, meta) {
  const version = await versionActual(c, clientId);
  if (it.etapa === 'documentado') {
    await reservaDe(c, clientId, 'prospecto', it.id, meta.bot);
    const { rowCount } = await c.query(
      `update sdr.prospecto set crm_documentado_at = now(), crm_id = coalesce($3, crm_id) where client_id = $1 and id = $2`,
      [clientId, it.id, it.crm_id ?? null]);
    if (!rowCount) throw err('no_existe', 'No existe esa persona para este cliente.', 404);
    await c.query(`delete from sdr.trabajo_reserva where client_id = $1 and tipo = 'prospecto' and item_id = $2`, [clientId, it.id]);
    return { etapa: 'documentado' };
  }
  const reserva = await reservaDe(c, clientId, 'cuenta', it.id, meta.bot);
  const { rows } = await c.query(`select * from sdr.cuenta where client_id = $1 and id = $2 for update`, [clientId, it.id]);
  const k = rows[0];
  if (!k) throw err('no_existe', 'No existe esa cuenta para este cliente.', 404);
  const borrarReserva = () => c.query(`delete from sdr.trabajo_reserva where client_id = $1 and tipo = 'cuenta' and item_id = $2`, [clientId, k.id]);
  if (it.etapa === 'liberar') {
    await borrarReserva();
    return { etapa: k.etapa ?? reserva.etapa, liberada: true };
  }
  const desde = reserva.etapa;
  if (!(PASOS[desde] ?? []).includes(it.etapa)) {
    throw err('paso_invalido', `Desde «${desde}» una cuenta pasa a ${(PASOS[desde] ?? []).join(' o ')}, no a «${it.etapa}».`, 422);
  }
  if (it.etapa === 'descartada') {
    if (!it.motivo) throw err('invalid_request', 'Para descartar una cuenta hace falta el motivo.', 400);
    await c.query(
      `update sdr.cuenta set etapa = 'descartada', etapa_at = now(), estado = case when estado = 'en_investigacion' then 'descartada' else estado end,
              estado_motivo = $3, actualizado_at = now() where client_id = $1 and id = $2`, [clientId, k.id, it.motivo]);
  } else {
    await controlarPaso(c, clientId, k, it.etapa);
    await c.query(`update sdr.cuenta set etapa = $3, etapa_at = now(), actualizado_at = now() where client_id = $1 and id = $2`,
      [clientId, k.id, it.etapa]);
  }
  await borrarReserva();
  await pasoDeEtapa(c, clientId, k, desde, it.etapa, { ...meta, version }, it.motivo ?? null);
  return { etapa: it.etapa };
}

// Lo que tiene que estar en el registro para pasar de etapa: el que sigue trabaja con eso.
async function controlarPaso(c, clientId, k, a) {
  if (a === 'con_textos' || a === 'en_contacto') {
    const { rows } = await c.query(`select bots_activos from sdr.cliente_config where client_id = $1`, [clientId]);
    const porCanal = envioPorCanal(rows[0]?.bots_activos ?? []);
    if (a === 'con_textos' && !porCanal) {
      throw err('paso_invalido', 'En este cliente el redactor escribe y manda: la cuenta pasa a «en_contacto», no a «con_textos».', 422);
    }
    if (a === 'en_contacto' && porCanal) {
      throw err('paso_invalido', 'En este cliente otro bot envía: dejá la cuenta en «con_textos» con sus textos guardados (mensaje_guardar). ' +
        'A «en_contacto» la pasa el gateway cuando sale el primer mensaje.', 422);
    }
  }
  if (a === 'con_textos') {
    const { rows } = await c.query(
      `select count(*)::int as n from sdr.mensaje m join sdr.prospecto p on p.client_id = m.client_id and p.id = m.prospecto_id
        where m.client_id = $1 and p.cuenta_id = $2 and m.estado <> 'descartado'`, [clientId, k.id]);
    if (!rows[0].n) {
      throw err('sin_textos', `Nadie de ${k.nombre} tiene un texto guardado: guardalo con mensaje_guardar antes de dejarla con textos, o descartala con su motivo.`, 422);
    }
  }
  if (a === 'con_contactos') {
    const { rows } = await c.query(
      `select count(*)::int as n from sdr.prospecto where client_id = $1 and cuenta_id = $2
          and estado not in ('descartado', 'baja') and (email is not null or linkedin_url is not null)`, [clientId, k.id]);
    if (!rows[0].n) {
      throw err('sin_contactos', `${k.nombre} no tiene a nadie con mail o LinkedIn en el registro: guardá a quién escribirle con registro_guardar_prospecto, o descartala con su motivo.`, 422);
    }
  }
  if (a === 'en_contacto') {
    const { rows } = await c.query(
      `select count(*)::int as n from sdr.prospecto p where p.client_id = $1 and p.cuenta_id = $2
          and (p.estado not in ('investigado', 'descartado')
               or exists (select 1 from sdr.aprobacion a where a.client_id = p.client_id and a.prospecto_id = p.id
                            and a.estado in ('pendiente', 'aprobada', 'usada')))`, [clientId, k.id]);
    if (!rows[0].n) {
      throw err('sin_primer_contacto', `A nadie de ${k.nombre} se le escribió todavía (ni hay una aprobación pedida): mandá el primer contacto o pedí la aprobación antes de dejarla en contacto.`, 422);
    }
  }
}

// ---------------------------------------------------------------- colas

// Cuánto hay en cada etapa por campaña activa, lo reservado y el cupo de hoy: lo que mira el
// orquestador para ver si una etapa se quedó sin trabajo.
export async function colas(clientId) {
  return asClient(clientId, async (c) => {
    const { rows: campanas } = await c.query(
      `select id, clave, nombre, cuentas_por_dia, ajustes from sdr.campana where client_id = $1 and estado = 'activa' order by creado_at`, [clientId]);
    const out = [];
    for (const k of campanas) {
      const etapas = {};
      for (const etapa of ['candidata', 'con_contactos']) {
        const { rows: [x] } = await c.query(
          `select count(*) filter (where ${SQL_LIBRE('cuenta', 'k')})::int as en_cola,
                  count(*) filter (where not ${SQL_LIBRE('cuenta', 'k')})::int as reservadas
             from sdr.cuenta k where k.client_id = $1 and k.campana_id = $2 and ${SQL_EN_ETAPA[etapa]}`, [clientId, k.id]);
        const [cupo] = await cupos(c, clientId, etapa, k.id);
        etapas[etapa] = { ...x, hechas_hoy: cupo?.hechas ?? 0, cupo_hoy: cupo?.quedan ?? 0 };
      }
      const { rows: [crm] } = await c.query(
        `select count(*)::int as n from sdr.prospecto p where p.client_id = $1 and p.campana_id = $2 and ${SQL_CRM}`, [clientId, k.id]);
      // Con un bot por canal: las cuentas con textos que esperan su primer envío y los mensajes por estado.
      const { rows: [ct] } = await c.query(
        `select count(*)::int as n from sdr.cuenta k where k.client_id = $1 and k.campana_id = $2 and k.etapa = 'con_textos'`, [clientId, k.id]);
      const msj = await mensajes.resumenEn(c, clientId, k.id);
      out.push({ campana: k.clave, nombre: k.nombre, cuentas_por_dia: k.cuentas_por_dia, etapas, crm_pendientes: crm.n,
        ...(ct.n || msj.para_aprobar.mail + msj.para_aprobar.linkedin + msj.listos.mail + msj.listos.linkedin
          ? { con_textos: ct.n, mensajes: { para_aprobar: msj.para_aprobar, listos: msj.listos } } : {}),
        ...(secuencia.esPrimero(k) ? { secuencia: await secuencia.resumenEn(c, clientId, k) } : {}) });
    }
    // La última corrida de cada bot: para ver quién se quedó quieto con trabajo en su cola.
    const { rows: bots } = await c.query(
      `select distinct on (bot) bot, tarea, inicio, fin, estado from sdr.corrida
        where client_id = $1 and inicio > now() - interval '7 days' order by bot, inicio desc`, [clientId]);
    // «No contactar» desde el CRM: si la sincronización está atrasada o quedó sospechosa, no se cargan personas nuevas.
    const nc = await ncSync.estadoEn(c, clientId);
    return { campanas: out, ultimas_corridas: bots, ...(nc.length ? { no_contactar: nc } : {}) };
  });
}

// ---------------------------------------------------------------- fuentes pagas

// Una corrida de un actor de Apify para una campaña: se registra antes de correrlo y el gateway la
// rechaza si la campaña ya usó su tope del día. Con id, completa una ya registrada (run_id, items)
// sin contar de nuevo.
export async function fuenteCorrida(clientId, a, meta) {
  return asClient(clientId, async (c) => {
    if (a.id) {
      const { rows } = await c.query(
        `update sdr.fuente_corrida set run_id = coalesce($3, run_id), items = coalesce($4, items), actualizado_at = now()
          where client_id = $1 and id = $2 returning id, run_id, items`, [clientId, a.id, a.run_id ?? null, a.items ?? null]);
      if (!rows.length) throw err('no_existe', 'No existe esa corrida para este cliente.', 404);
      return { corrida_fuente: rows[0].id, run_id: rows[0].run_id, items: rows[0].items };
    }
    if (!a.campana || !a.actor) throw err('invalid_request', 'Pasar la campaña y el actor.', 400);
    const k = await enCampana.porClave(c, clientId, a.campana);
    enCampana.exigirActiva(k, 'no se buscan cuentas para ella');
    const origen = k.ajustes?.origen_cuentas || 'avisos_asci';
    if (origen !== a.fuente) {
      throw err('fuente_no_es_de_la_campana', `La campaña ${enCampana.citaNombre(k.nombre)} toma sus cuentas de ${origen}, no de ${a.fuente}.`);
    }
    await c.query(`select pg_advisory_xact_lock(hashtext('fuente:' || $1 || ':' || $2))`, [clientId, k.id]);
    const tope = k.ajustes?.apify_tope_dia ?? 1;
    const { rows: [{ hoy }] } = await c.query(
      `select count(*)::int as hoy from sdr.fuente_corrida where client_id = $1 and campana_id = $2 and fuente = $3 and creado_at >= ${SQL_HOY}`,
      [clientId, k.id, a.fuente]);
    if (hoy >= tope) {
      throw err('tope_fuente', `La campaña ${enCampana.citaNombre(k.nombre)} ya corrió ${hoy} de ${tope} veces hoy el actor de Apify: no lo corras. Sigue mañana.`);
    }
    const { rows } = await c.query(
      `insert into sdr.fuente_corrida (client_id, campana_id, fuente, actor, entrada, run_id, items, bot, corrida)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [clientId, k.id, a.fuente, a.actor, JSON.stringify(a.entrada ?? {}), a.run_id ?? null, a.items ?? null, meta.bot ?? null, meta.corrida ?? null]);
    return { corrida_fuente: rows[0].id, hoy: hoy + 1, tope, quedan: tope - hoy - 1 };
  });
}
