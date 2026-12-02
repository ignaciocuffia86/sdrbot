// Lo que se lee para gestionar el SDR de un cliente desde el panel y desde Claude (docs/38, G1):
// los leads con su embudo, un lead o una cuenta enteros, el estado de los bots, el informe de una
// campaña, los pedidos entre bots, las correcciones de la calibración y el tablero de Biguá. Todo
// es lectura, sobre las mismas tablas y consultas que usan los bots (store.mjs, trabajo.mjs).
//
// Cada función abre su propia conexión con el rol de la aplicación y el cliente fijado (como
// mensajes.deCampana o metricas.calcular): se llama con la conexión del panel ya cerrada, porque
// una conexión pedida adentro de otra puede trabar el pool. El tablero, que cruza clientes, va con
// el dueño y sólo lo pide Biguá.

import { asRole, asOwner } from '../store.mjs';
import { GatewayError } from '../errors.mjs';
import { historia, cuentaParaBot, configDe, hoyEn } from './store.mjs';
import { CATALOGO, BOTS } from './bots.mjs';
import { faltantesParaActivar } from './ajustes.mjs';
import * as mensajes from './mensajes.mjs';
import * as metricas from './metricas.mjs';
import * as trabajo from './trabajo.mjs';
import * as ncSync from './no_contactar_sync.mjs';
import * as secuencia from './secuencia.mjs';

const asClient = (clientId, fn) => asRole('mailgw_app', clientId, fn);
const noExiste = (que) => new GatewayError('not_found', `No existe ${que}.`, 404);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Los estados de una persona, en el orden del embudo (ops.mjs, ESTADOS_PROSPECTO).
export const ESTADOS_PROSPECTO = ['investigado', 'en_contacto', 'sin_respuesta', 'respondio', 'positivo', 'derivo',
  'negativo', 'en_pausa', 'baja', 'descartado'];
export const TITULO_ESTADO = {
  investigado: 'Investigado', en_contacto: 'En contacto', sin_respuesta: 'Sin respuesta', respondio: 'Respondió',
  positivo: 'Positivo', derivo: 'Derivó', negativo: 'Negativo', en_pausa: 'En pausa', baja: 'Baja', descartado: 'Descartado',
};
export const POR_PAGINA = 50;
// Una respuesta que llegó y nadie atendió todavía (el bot del canal la marca atendida).
const SQL_SIN_ATENDER = `(exists (select 1 from sdr.correo r where r.client_id = p.client_id and r.prospecto_id = p.id and r.estado = 'nuevo')
  or exists (select 1 from sdr.linkedin_respuesta r where r.client_id = p.client_id and r.prospecto_id = p.id and r.estado = 'nuevo'))`;

// ---------------------------------------------------------------- leads

// Los leads de un cliente con filtros, de a 50, y el embudo (los totales por estado con los mismos
// filtros salvo el de estado). f: { campana_id, estado, canal, cuenta_id, sin_atender, sin_respuesta_dias, texto, pagina }.
export async function prospectos(clientId, f = {}) {
  return asClient(clientId, async (c) => {
    const args = [clientId];
    const conds = ['p.client_id = $1'];
    const arg = (v) => { args.push(v); return `$${args.length}`; };
    if (f.campana_id) conds.push(`p.campana_id = ${arg(f.campana_id)}`);
    if (f.cuenta_id) conds.push(`p.cuenta_id = ${arg(f.cuenta_id)}`);
    if (f.canal) conds.push(`(p.canal_activo = ${arg(f.canal)} or (p.canal_activo is null and ${arg(f.canal)} = any(p.canales)))`);
    if (f.sin_atender) conds.push(SQL_SIN_ATENDER);
    if (f.sin_respuesta_dias) {
      conds.push(`p.estado in ('en_contacto', 'sin_respuesta') and p.ultima_interaccion_at < now() - make_interval(days => ${arg(f.sin_respuesta_dias)})`);
    }
    if (f.texto) {
      const t = arg(String(f.texto).trim());
      conds.push(`(p.nombre ilike '%' || ${t} || '%' or p.email ilike '%' || ${t} || '%' or p.cargo ilike '%' || ${t} || '%'
        or k.nombre ilike '%' || ${t} || '%' or k.dominio ilike '%' || ${t} || '%')`);
    }
    const desde = `from sdr.prospecto p left join sdr.cuenta k on k.client_id = p.client_id and k.id = p.cuenta_id
      left join sdr.campana q on q.client_id = p.client_id and q.id = p.campana_id where ${conds.join(' and ')}`;
    const totales = Object.fromEntries((await c.query(`select p.estado, count(*)::int as n ${desde} group by p.estado`, args)).rows
      .map((r) => [r.estado, r.n]));
    const conEstado = f.estado ? `${desde} and p.estado = ${arg(f.estado)}` : desde;
    const pagina = Math.max(1, f.pagina ?? 1);
    const { rows } = await c.query(
      `select p.id, p.nombre, p.cargo, p.email, p.linkedin_url, p.estado, p.canal_activo, p.proximo_paso, p.proximo_canal,
              p.proximo_fecha, p.ultima_interaccion_at, p.ultima_interaccion_canal, p.derivado_a, p.creado_at,
              k.id as cuenta_id, k.nombre as cuenta, k.dominio, q.clave as campana, q.nombre as campana_nombre,
              ${SQL_SIN_ATENDER} as sin_atender
         ${conEstado}
        order by ${SQL_SIN_ATENDER} desc, p.ultima_interaccion_at desc nulls last, p.actualizado_at desc
        limit ${POR_PAGINA + 1} offset ${(pagina - 1) * POR_PAGINA}`, args);
    const total = f.estado ? totales[f.estado] ?? 0 : Object.values(totales).reduce((x, n) => x + n, 0);
    return {
      embudo: ESTADOS_PROSPECTO.filter((e) => totales[e]).map((e) => ({ estado: e, titulo: TITULO_ESTADO[e], n: totales[e] })),
      total, pagina, por_pagina: POR_PAGINA, hay_mas: rows.length > POR_PAGINA,
      prospectos: rows.slice(0, POR_PAGINA),
    };
  });
}

// Un lead entero: sus datos, su cuenta y su campaña, la línea de tiempo, los mensajes guardados y
// enviados, sus respuestas, las aprobaciones y los pedidos. Lo que escribió la persona va aparte
// (respuestas), para que quien lo muestre lo marque como contenido de terceros.
export async function prospecto(clientId, id) {
  if (!UUID.test(String(id))) throw noExiste('esa persona');
  const h = await historia(clientId, { prospecto_id: id, limite: 200 }).catch((e) => {
    if (e.code === 'no_existe' || e.status === 404) throw noExiste('esa persona');
    throw e;
  });
  return asClient(clientId, async (c) => {
    const campana = h.prospecto.campana_id ? (await c.query(
      `select id, clave, nombre, estado from sdr.campana where client_id = $1 and id = $2`, [clientId, h.prospecto.campana_id])).rows[0] ?? null : null;
    const { rows: msj } = await c.query(
      `select id, canal, paso, estado, asunto, texto, linkedin, buzon, aprobacion_id, escrito_por, enviado_por, carnada,
              creado_at, enviado_at, descartado_motivo
         from sdr.mensaje where client_id = $1 and prospecto_id = $2 order by creado_at`, [clientId, id]);
    const { rows: correos } = await c.query(
      `select 'mail' as canal, fecha as at, de, asunto, texto, tipo, clasificacion, estado, atendido_at, resultado
         from sdr.correo where client_id = $1 and prospecto_id = $2 order by fecha`, [clientId, id]);
    const { rows: li } = await c.query(
      `select 'linkedin' as canal, coalesce(enviado_at, creado_at) as at, texto, clasificacion, estado, atendido_at, resultado
         from sdr.linkedin_respuesta where client_id = $1 and prospecto_id = $2 order by id`, [clientId, id]);
    const { cuenta, prospecto: p, eventos, pedidos, aprobaciones } = h;
    return {
      prospecto: p, cuenta: cuenta ? cuentaParaBot(cuenta) : null, campana,
      eventos, mensajes: msj,
      respuestas: [...correos, ...li].sort((a, b) => new Date(a.at) - new Date(b.at)),
      aprobaciones: aprobaciones.map(({ contenido, decision_contenido: dc, ...a }) => ({ ...a, contenido, ...(dc ? { decision_contenido: dc } : {}) })),
      pedidos,
    };
  });
}

// Una cuenta con su señal, su tesis, de dónde salió, sus personas y su historia.
export async function cuenta(clientId, id) {
  if (!UUID.test(String(id))) throw noExiste('esa cuenta');
  const h = await historia(clientId, { cuenta_id: id, limite: 200 }).catch((e) => {
    if (e.code === 'no_existe' || e.status === 404) throw noExiste('esa cuenta');
    throw e;
  });
  return asClient(clientId, async (c) => {
    const campana = h.cuenta.campana_id ? (await c.query(
      `select id, clave, nombre, estado from sdr.campana where client_id = $1 and id = $2`, [clientId, h.cuenta.campana_id])).rows[0] ?? null : null;
    return {
      cuenta: cuentaParaBot(h.cuenta), campana,
      prospectos: h.prospectos.map((p) => ({ id: p.id, nombre: p.nombre, cargo: p.cargo, email: p.email, linkedin_url: p.linkedin_url,
        estado: p.estado, canal_activo: p.canal_activo, ultima_interaccion_at: p.ultima_interaccion_at })),
      eventos: h.eventos,
    };
  });
}

// ---------------------------------------------------------------- bots y pedidos

// Cada bot del catálogo: si está activo, su última corrida y sus errores del día, los pedidos que
// tiene en cola y lo que espera en las colas de trabajo. rutinas: las routines por consulta, ya
// leídas por el panel (servicio.mjs las arma con su franja).
export async function bots(clientId, { rutinas = [] } = {}) {
  const colas = await trabajo.colas(clientId);
  return asClient(clientId, async (c) => {
    const cfg = await configDe(c, clientId);
    if (!cfg) return { sdr_activo: false, bots: [] };
    const activos = cfg.bots_activos ?? [];
    const { rows: ultimas } = await c.query(
      `select distinct on (bot) bot, tarea, inicio, fin, estado, items, resumen from sdr.corrida
        where client_id = $1 order by bot, inicio desc`, [clientId]);
    const { rows: dia } = await c.query(
      `select bot, count(*)::int as corridas, count(*) filter (where estado = 'error')::int as errores
         from sdr.corrida where client_id = $1 and inicio > now() - interval '24 hours' group by bot`, [clientId]);
    const { rows: errores } = await c.query(
      `select bot, tarea, inicio, resumen from sdr.corrida where client_id = $1 and estado = 'error' and inicio > now() - interval '24 hours'
        order by inicio desc limit 20`, [clientId]);
    const { rows: pedidos } = await c.query(
      `select para_bot, count(*)::int as n, count(*) filter (where escalado)::int as escalados, min(creado_at) as desde
         from sdr.pedido where client_id = $1 and estado in ('pendiente', 'en_curso') group by para_bot`, [clientId]);
    const de = (lista, bot) => lista.find((r) => (r.bot ?? r.para_bot) === bot);
    return {
      sdr_activo: true,
      bots: BOTS.map((bot) => {
        const u = de(ultimas, bot);
        const d = de(dia, bot);
        const p = de(pedidos, bot);
        const activo = activos.includes(bot);
        const r = rutinas.filter((x) => x.bot === bot);
        return {
          bot, que_hace: CATALOGO[bot].descripcion, activo,
          ultima_corrida: u ?? null,
          ultimas_24h: { corridas: d?.corridas ?? 0, errores: d?.errores ?? 0 },
          pedidos_en_cola: p ? { n: p.n, escalados: p.escalados, desde: p.desde } : { n: 0 },
          ...(r.length ? { rutinas_por_consulta: r } : {}),
          ...(activo && (!u || Date.now() - new Date(u.inicio) > 48 * 3_600_000) ? { alerta: 'No corrió en las últimas 48 horas.' } : {}),
        };
      }),
      errores_24h: errores,
      colas,
    };
  });
}

// Los pedidos entre bots: los abiertos y los últimos resueltos, con su respuesta.
export async function pedidos(clientId, { bot, campana_id } = {}) {
  return asClient(clientId, async (c) => {
    const args = [clientId, bot ?? null, campana_id ?? null];
    const filtro = `client_id = $1 and ($2::text is null or para_bot = $2) and ($3::uuid is null or campana_id = $3)`;
    const cols = `id, origen, de_bot, por_email, por_rol, via, para_bot, prospecto_id, cuenta_id, campana_id, que, por_que, para_cuando, idas, escalado,
                  estado, resultado, creado_at, actualizado_at`;
    const abiertos = (await c.query(
      `select ${cols} from sdr.pedido where ${filtro} and estado in ('pendiente', 'en_curso')
        order by escalado desc, coalesce(para_cuando, creado_at)`, args)).rows;
    const resueltos = (await c.query(
      `select ${cols} from sdr.pedido where ${filtro} and estado not in ('pendiente', 'en_curso')
        order by actualizado_at desc limit 20`, args)).rows;
    return { abiertos, resueltos };
  });
}

// Las aprobaciones de una campaña que alguien corrigió o rechazó con una nota: el texto del bot, el
// aprobado y la nota. Para proponer ejemplos y un tono nuevos (docs/37 §8).
export async function correcciones(clientId, { campana_id, limite = 30 } = {}) {
  return asClient(clientId, async (c) => {
    const { rows } = await c.query(
      `select a.id, a.tipo, a.estado, a.contenido, a.decision_contenido, a.decision_nota, a.decidida_por, a.decidida_por_rol,
              a.decidida_at, p.nombre as prospecto, q.clave as campana
         from sdr.aprobacion a left join sdr.prospecto p on p.client_id = a.client_id and p.id = a.prospecto_id
         left join sdr.campana q on q.client_id = a.client_id and q.id = a.campana_id
        where a.client_id = $1 and ($2::uuid is null or a.campana_id = $2) and a.decidida_at is not null
          and (a.decision_contenido is not null and a.decision_contenido is distinct from a.contenido
               or (a.estado = 'rechazada' and a.decision_nota is not null))
        order by a.decidida_at desc limit $3`, [clientId, campana_id ?? null, limite]);
    const campos = ['asunto', 'texto', 'linkedin'];
    return {
      correcciones: rows.map((a) => {
        const cambio = a.decision_contenido ? campos.filter((k) => a.decision_contenido[k] !== undefined
          && JSON.stringify(a.decision_contenido[k]) !== JSON.stringify(a.contenido?.[k])) : [];
        return {
          id: a.id, tipo: a.tipo, campana: a.campana, prospecto: a.prospecto, decision: a.estado === 'rechazada' ? 'rechazada' : 'aprobada_con_cambios',
          decidida_por: a.decidida_por, rol: a.decidida_por_rol, decidida_at: a.decidida_at, nota: a.decision_nota,
          del_bot: Object.fromEntries(campos.filter((k) => a.contenido?.[k] !== undefined).map((k) => [k, a.contenido[k]])),
          ...(cambio.length ? { corregido: Object.fromEntries(cambio.map((k) => [k, a.decision_contenido[k]])), campos_cambiados: cambio } : {}),
        };
      }),
    };
  });
}

// ---------------------------------------------------------------- informe de una campaña

// Los números de una campaña de punta a punta: el embudo, por canal (los últimos 30 días), las
// respuestas de la semana, la calibración, los mensajes por estado, lo que viene mañana y los
// pedidos abiertos. Lo que dice la campaña y sus faltantes los pone el panel (campanaVer).
export async function informe(clientId, campanaId) {
  return asClient(clientId, async (c) => {
    const k = (await c.query(`select id, clave, nombre, estado, calibracion_mails, ajustes from sdr.campana where client_id = $1 and id = $2`,
      [clientId, campanaId])).rows[0];
    if (!k) throw noExiste('esa campaña');
    const cfg = await configDe(c, clientId);
    const tz = cfg?.zona_horaria ?? 'America/Argentina/Buenos_Aires';
    const embudo = (await c.query(
      `select estado, count(*)::int as n from sdr.prospecto where client_id = $1 and campana_id = $2 group by estado`, [clientId, k.id])).rows;
    const cuentas = (await c.query(
      `select coalesce(etapa, estado) as etapa, count(*)::int as n from sdr.cuenta where client_id = $1 and campana_id = $2 group by 1`,
      [clientId, k.id])).rows;
    const m = await metricas.calcularEn(c, clientId, { campanaId: k.id });
    const respuestas = [
      ...(await c.query(
        `select 'mail' as canal, r.fecha as at, r.texto, r.clasificacion, r.estado, p.nombre as prospecto, p.id as prospecto_id
           from sdr.correo r join sdr.prospecto p on p.client_id = r.client_id and p.id = r.prospecto_id
          where r.client_id = $1 and p.campana_id = $2 and r.tipo = 'respuesta' and r.fecha > now() - interval '7 days'
          order by r.fecha desc limit 20`, [clientId, k.id])).rows,
      ...(await c.query(
        `select 'linkedin' as canal, coalesce(r.enviado_at, r.creado_at) as at, r.texto, r.clasificacion, r.estado,
                p.nombre as prospecto, p.id as prospecto_id
           from sdr.linkedin_respuesta r join sdr.prospecto p on p.client_id = r.client_id and p.id = r.prospecto_id
          where r.client_id = $1 and p.campana_id = $2 and r.creado_at > now() - interval '7 days'
          order by r.id desc limit 20`, [clientId, k.id])).rows,
    ].sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, 20)
      .map((r) => ({ ...r, texto: r.texto ? String(r.texto).slice(0, 600) : r.texto }));
    const usadas = (await c.query(
      `select count(*)::int as n from sdr.aprobacion where client_id = $1 and campana_id = $2 and tipo = 'calibracion_mail' and estado = 'usada'`,
      [clientId, k.id])).rows[0].n;
    const total = k.clave === 'principal' ? cfg?.calibracion_mails ?? 0 : k.calibracion_mails;
    const pendientes = (await c.query(
      `select count(*)::int as n from sdr.aprobacion where client_id = $1 and campana_id = $2 and estado = 'pendiente'`, [clientId, k.id])).rows[0].n;
    const manana = new Date(new Date(`${hoyEn(tz)}T12:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10);
    const proximos = (await c.query(
      `select coalesce(proximo_canal, 'sin canal') as canal, count(*)::int as n from sdr.prospecto
        where client_id = $1 and campana_id = $2 and proximo_fecha <= $3 and derivado_at is null
          and estado not in ('descartado', 'baja', 'negativo', 'positivo', 'derivo') group by 1`, [clientId, k.id, manana])).rows;
    const pedidosAbiertos = (await c.query(
      `select para_bot, count(*)::int as n from sdr.pedido where client_id = $1 and campana_id = $2 and estado in ('pendiente', 'en_curso')
        group by para_bot`, [clientId, k.id])).rows;
    const porTotal = (lista, k2) => Object.fromEntries(lista.map((r) => [r[k2], r.n]));
    return {
      campana: { id: k.id, clave: k.clave, nombre: k.nombre, estado: k.estado },
      secuencia: secuencia.describir(k),
      embudo: ESTADOS_PROSPECTO.filter((e) => embudo.some((r) => r.estado === e))
        .map((e) => ({ estado: e, titulo: TITULO_ESTADO[e], n: embudo.find((r) => r.estado === e).n })),
      cuentas: porTotal(cuentas, 'etapa'),
      ultimos_30_dias: { desde: m.desde, hasta: m.hasta, total: m.total, por_canal: m.por_canal },
      respuestas_7_dias: respuestas,
      calibracion: { usados: Math.min(usadas, total), total, en_calibracion: usadas < total },
      aprobaciones_pendientes: pendientes,
      mensajes: await mensajes.resumenEn(c, clientId, k.id),
      hasta_manana: { fecha: manana, por_canal: porTotal(proximos, 'canal') },
      pedidos_abiertos: porTotal(pedidosAbiertos, 'para_bot'),
    };
  });
}

// ---------------------------------------------------------------- tablero de Biguá

// Lo que pide atención hoy en todos los clientes con el SDR activo. Con el dueño: sólo Biguá.
export async function tablero() {
  const filas = await asOwner(async (c) => {
    const { rows: clientes } = await c.query(
      `select c.id, c.name, cc.modo, cc.bots_activos, cc.ajustes, cc.aprueba from mailgw.client c
         join sdr.cliente_config cc on cc.client_id = c.id order by c.name`);
    const contar = async (sql) => new Map((await c.query(sql)).rows.map((r) => [r.client_id, r]));
    const aprob = await contar(`select client_id, count(*)::int as n, min(creado_at) as desde from sdr.aprobacion
      where estado = 'pendiente' group by client_id`);
    const correo = await contar(`select client_id, count(*)::int as n, min(creado_at) as desde from sdr.correo
      where estado = 'nuevo' group by client_id`);
    const li = await contar(`select client_id, count(*)::int as n, min(creado_at) as desde from sdr.linkedin_respuesta
      where estado = 'nuevo' group by client_id`);
    const errores = await contar(`select client_id, count(*)::int as n, array_agg(distinct bot) as bots from sdr.corrida
      where estado = 'error' and inicio > now() - interval '24 hours' group by client_id`);
    const corridas = new Map();
    for (const r of (await c.query(`select client_id, bot, max(inicio) as ultima from sdr.corrida group by client_id, bot`)).rows) {
      if (!corridas.has(r.client_id)) corridas.set(r.client_id, new Map());
      corridas.get(r.client_id).set(r.bot, r.ultima);
    }
    const buzones = await contar(`select client_id, array_agg(email order by email) as emails from mailgw.account
      where status = 'auth_error' or (status = 'active' and last_error_at is not null and (last_ok_at is null or last_error_at > last_ok_at)) group by client_id`);
    const dominios = await contar(`select client_id, array_agg(domain order by domain) as dominios from mailgw.domain_check
      where status = 'error' group by client_id`);
    const pedidosEsc = await contar(`select client_id, count(*)::int as n from sdr.pedido
      where estado in ('pendiente', 'en_curso') and escalado group by client_id`);
    const { rows: camp } = await c.query(
      `select k.client_id, k.id, k.clave, k.nombre, k.estado, k.tipo, k.ajustes, k.dripify_campana_id, k.dripify_perfil, k.cuentas_por_dia,
              k.calibracion_mails, (select array_agg(b.account_id) from sdr.campana_buzon b where b.client_id = k.client_id and b.campana_id = k.id) as buzones,
              (select max(e.at) from sdr.evento e where e.client_id = k.client_id and e.campana_id = k.id
                 and e.tipo in ('mail.enviado', 'linkedin.cargado', 'linkedin.mensaje')) as ultimo_envio
         from sdr.campana k where k.estado in ('borrador', 'activa')`);
    const out = [];
    for (const cl of clientes) {
      const sync = (await ncSync.estadoEn(c, cl.id)).filter((s) => s.estado === 'sospechosa' || s.atrasada);
      out.push({ cl, aprob: aprob.get(cl.id), correo: correo.get(cl.id), li: li.get(cl.id), errores: errores.get(cl.id),
        corridas: corridas.get(cl.id) ?? new Map(), buzones: buzones.get(cl.id), dominios: dominios.get(cl.id),
        pedidos: pedidosEsc.get(cl.id), campanas: camp.filter((k) => k.client_id === cl.id), sync });
    }
    return out;
  });
  const DIAS_SIN_ENVIO = 2;
  const clientes = filas.map((f) => {
    const atencion = [];
    const add = (que, detalle, n) => atencion.push({ que, detalle, ...(n !== undefined ? { n } : {}) });
    if (f.aprob?.n) add('aprobaciones', `${f.aprob.n} esperando una decisión (la más vieja, desde ${fecha(f.aprob.desde)}).`, f.aprob.n);
    if (f.correo?.n) add('correo_sin_atender', `${f.correo.n} mails sin atender.`, f.correo.n);
    if (f.li?.n) add('linkedin_sin_atender', `${f.li.n} respuestas de LinkedIn sin atender.`, f.li.n);
    if (f.errores?.n) add('bots_con_error', `${f.errores.n} corridas con error en 24 h (${f.errores.bots.join(', ')}).`, f.errores.n);
    const quietos = (f.cl.bots_activos ?? []).filter((b) => {
      const u = f.corridas.get(b);
      return !u || Date.now() - new Date(u) > 48 * 3_600_000;
    });
    if (quietos.length) add('bots_sin_correr', `Sin correr en 48 h: ${quietos.join(', ')}.`, quietos.length);
    if (f.buzones) add('buzones', `Buzones con problemas: ${f.buzones.emails.join(', ')}.`, f.buzones.emails.length);
    if (f.dominios) add('dominios', `Dominios que fallan SPF, DKIM o DMARC: ${f.dominios.dominios.join(', ')}.`, f.dominios.dominios.length);
    if (f.pedidos?.n) add('pedidos_escalados', `${f.pedidos.n} pedidos entre bots escalados.`, f.pedidos.n);
    for (const s of f.sync) add('no_contactar_sync', `No contactar desde ${s.origen}: ${s.estado === 'sospechosa' ? 'bajas esperando una decisión' : 'atrasada'}.`);
    for (const k of f.campanas) {
      const faltan = faltantesParaActivar({ ...k, buzones: k.buzones ?? [] }, f.cl.ajustes, f.cl.bots_activos);
      if (k.estado === 'borrador' && !faltan.length) add('campana_lista', `La campaña «${k.nombre}» (${k.clave}) está lista para activar.`);
      if (k.estado === 'activa' && faltan.length) add('campana_trabada', `La campaña «${k.nombre}» (${k.clave}) está activa pero le falta: ${faltan.slice(0, 3).map((x) => x.mensaje ?? x.clave).join(' ')}${faltan.length > 3 ? ` (y ${faltan.length - 3} más)` : ''}`);
      else if (k.estado === 'activa' && (!k.ultimo_envio || Date.now() - new Date(k.ultimo_envio) > DIAS_SIN_ENVIO * 86_400_000)) {
        add('campana_quieta', `La campaña «${k.nombre}» (${k.clave}) está activa y no mandó nada en ${DIAS_SIN_ENVIO} días.`);
      }
    }
    return { cliente: f.cl.id, nombre: f.cl.name, modo: f.cl.modo, atencion };
  });
  return {
    clientes: clientes.filter((x) => x.atencion.length),
    sin_novedades: clientes.filter((x) => !x.atencion.length).map((x) => x.cliente),
  };
}

const fecha = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '—');
