// eventos_nuevos (docs/36): lo que Grok consulta para despertar a una routine por evento.
//
// Devuelve los ítems de los eventos de esa routine, con un id estable cada uno, del más nuevo al más
// viejo y como mucho MAX_ITEMS. No toma, no reserva ni marca nada: Grok despierta al bot cuando ve
// un id que no vio antes, y lo que ya vio no lo despierta de nuevo (para eso está el horario de
// respaldo). Lo único que anota es cuándo consultó la routine (sdr.rutina_consulta), para el panel.
//
// Sólo identificadores y cantidades: nada de lo que escribió un prospecto viaja en un ítem.

import { asRole } from '../store.mjs';
import { GatewayError } from '../errors.mjs';
import { CATALOGO } from './bots.mjs';
import { EVENTOS, MAX_ITEMS } from './eventos.mjs';
import { configDe, versionDe, SQL_BIGUA_DECIDE } from './store.mjs';
import { SQL_EN_ETAPA, SQL_LIBRE, cupos } from './trabajo.mjs';

const asClient = (clientId, fn) => asRole('mailgw_app', clientId, fn);
const LIMITE = 50;
// Una campaña activada hace más de esto ya no es un evento: la trabaja el horario.
const DIAS_ACTIVADA = 7;

const iso = (t) => new Date(t).toISOString();

// Cada evento: (c, clientId, bot) → [{ id, evento, at, ...identificadores }].
const BUSCAR = {
  aprobaciones: async (c, clientId) => (await c.query(
    `select a.id, a.tipo, a.pedida_por, a.creado_at as at from sdr.aprobacion a
      where a.client_id = $1 and a.estado = 'pendiente' and ${SQL_BIGUA_DECIDE}
      order by a.creado_at desc limit ${LIMITE}`, [clientId])).rows
    .map((r) => ({ id: `aprobaciones:${r.id}`, evento: 'aprobaciones', at: iso(r.at), aprobacion_id: r.id, tipo: r.tipo, pedida_por: r.pedida_por })),

  pedidos: async (c, clientId, bot) => (await c.query(
    `select id, de_bot, origen, creado_at as at from sdr.pedido
      where client_id = $1 and para_bot = $2 and estado = 'pendiente' order by creado_at desc limit ${LIMITE}`, [clientId, bot])).rows
    .map((r) => ({ id: `pedidos:${r.id}`, evento: 'pedidos', at: iso(r.at), pedido_id: r.id, de_bot: r.de_bot, origen: r.origen })),

  campana_activada: async (c, clientId, bot) => (await c.query(
    `select id, clave, activada_at as at from sdr.campana
      where client_id = $1 and estado = 'activa' and tipo <> 'lista' and activada_at > now() - make_interval(days => $3)
        and ajustes->>'origen_cuentas' = any($2::text[])
      order by activada_at desc limit ${LIMITE}`, [clientId, CATALOGO[bot]?.origenes ?? [], DIAS_ACTIVADA])).rows
    // Una campaña que se pausa y se vuelve a activar es un evento nuevo: el id lleva cuándo se activó.
    .map((r) => ({ id: `campana_activada:${r.id}:${new Date(r.at).getTime()}`, evento: 'campana_activada', at: iso(r.at), campana: r.clave })),

  candidatas: (c, clientId) => enEtapa(c, clientId, 'candidata', 'candidatas'),
  con_contactos: (c, clientId) => enEtapa(c, clientId, 'con_contactos', 'con_contactos'),

  mensajes_linkedin: async (c, clientId) => (await c.query(
    `select m.id, k.clave, m.actualizado_at as at from sdr.mensaje m
       join sdr.campana k on k.client_id = m.client_id and k.id = m.campana_id
      where m.client_id = $1 and m.canal = 'linkedin' and m.estado = 'listo' and k.estado = 'activa'
      order by m.actualizado_at desc limit ${LIMITE}`, [clientId])).rows
    .map((r) => ({ id: `mensajes_linkedin:${r.id}`, evento: 'mensajes_linkedin', at: iso(r.at), mensaje_id: r.id, campana: r.clave })),

  respuestas_correo: async (c, clientId) => (await c.query(
    `select id, tipo, creado_at as at from sdr.correo where client_id = $1 and estado = 'nuevo' order by id desc limit ${LIMITE}`, [clientId])).rows
    .map((r) => ({ id: `respuestas_correo:${r.id}`, evento: 'respuestas_correo', at: iso(r.at), correo_id: Number(r.id), tipo: r.tipo })),

  respuestas_linkedin: async (c, clientId) => (await c.query(
    `select id, creado_at as at from sdr.linkedin_respuesta where client_id = $1 and estado = 'nuevo' order by id desc limit ${LIMITE}`, [clientId])).rows
    .map((r) => ({ id: `respuestas_linkedin:${r.id}`, evento: 'respuestas_linkedin', at: iso(r.at), respuesta_id: Number(r.id) })),
};

// Las cuentas libres en una etapa, de las campañas activas a las que les queda cupo hoy: las mismas
// que daría trabajo_tomar.
async function enEtapa(c, clientId, etapa, evento) {
  const conCupo = (await cupos(c, clientId, etapa)).filter((x) => x.quedan > 0);
  if (!conCupo.length) return [];
  const clave = new Map(conCupo.map((x) => [x.id, x.clave]));
  const { rows } = await c.query(
    `select k.id, k.campana_id, coalesce(k.etapa_at, k.creado_at) as at from sdr.cuenta k
      where k.client_id = $1 and k.campana_id = any($2::uuid[]) and ${SQL_EN_ETAPA[etapa]} and ${SQL_LIBRE('cuenta', 'k')}
      order by coalesce(k.etapa_at, k.creado_at) desc limit ${LIMITE}`, [clientId, [...clave.keys()]]);
  return rows.map((r) => ({ id: `${evento}:${r.id}`, evento, at: iso(r.at), cuenta_id: r.id, campana: clave.get(r.campana_id) }));
}

const sinEventos = (bot, tarea) => new GatewayError('sin_eventos',
  `En las reglas de este cliente, la tarea «${tarea}» de ${bot} no se despierta por eventos: no hay nada que consultar. ` +
  'Revisá con reglas_alta qué routines van por consulta.', 404);

export async function nuevos(clientId, { bot, tarea }) {
  return asClient(clientId, async (c) => {
    const cfg = await configDe(c, clientId);
    if (!cfg) throw new GatewayError('no_existe', 'No existe la configuración del SDR para este cliente.', 404);
    if (!(cfg.bots_activos ?? []).includes(bot)) {
      throw new GatewayError('bot_inactivo', `El bot ${bot} no está activo en este cliente: no tiene eventos.`, 409);
    }
    const version = await versionDe(c, cfg);
    const r = (await c.query(
      `select nombre, eventos from sdr.playbook_rutina where version = $1 and bot = $2 and tarea = $3 and cardinality(eventos) > 0`,
      [version, bot, tarea])).rows[0];
    if (!r) throw sinEventos(bot, tarea);
    let items = [];
    for (const e of r.eventos) {
      if (EVENTOS[e]?.recibe(bot)) items.push(...await BUSCAR[e](c, clientId, bot));
    }
    items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    const total = items.length;
    items = items.slice(0, MAX_ITEMS);
    await c.query(
      `insert into sdr.rutina_consulta (client_id, bot, tarea, items) values ($1, $2, $3, $4)
       on conflict (client_id, bot, tarea) do update set ultima_at = now(), items = excluded.items`,
      [clientId, bot, tarea, total]);
    return { rutina: r.nombre, bot, tarea, eventos: r.eventos, total, items };
  });
}

// Lo que muestra el panel de cada routine por consulta de los bots activos: cuándo consultó por
// primera y por última vez, y cuántos ítems vio. c: con el rol dueño.
export async function estado(c, clientId, version, bots) {
  if (!version) return [];
  const { rows } = await c.query(
    `select r.bot, r.tarea, r.nombre, r.cron, r.eventos, r.franja, q.primera_at, q.ultima_at, q.items
       from sdr.playbook_rutina r
       left join sdr.rutina_consulta q on q.client_id = $1 and q.bot = r.bot and q.tarea = r.tarea
      where r.version = $2 and r.bot = any($3::text[]) and cardinality(r.eventos) > 0
      order by r.bot, r.nombre`, [clientId, version, bots]);
  return rows;
}
