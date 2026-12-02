// LinkedIn por Dripify (etapa 3 de docs/09), desde el gateway.
//
// Cada cliente tiene uno o más perfiles de LinkedIn (docs/21 §6.1, docs/32 §6.4). Cada perfil es
// una cuenta de Dripify con su API key, su cupo y una campaña esqueleto: invitación con nota (o sin
// nota, si el perfil está marcado así), mensaje 1 cuando acepta y mensaje 2 unos días después. Todo
// el contenido son tres variables por persona (VARIABLES): el bot las escribe, el gateway las carga
// en la campaña por la API de Dripify (https://api.dripify.com, X-Api-Key) y documenta cada paso en
// el registro. El perfil «principal» es el de siempre; cada campaña del SDR elige el suyo, y cada
// persona queda atada al perfil por el que se cargó (su lead existe sólo en esa cuenta).
//
// Lo que vuelve:
//   - el webhook de la campaña (POST /hook/dripify/<cliente>/<secreto>), con la invitación, la
//     conexión, los mensajes y la primera respuesta;
//   - la lectura de conversaciones ya abiertas por la API (el reloj y linkedin_revisar), porque
//     Dripify avisa por webhook sólo la primera respuesta de cada persona.
//
// Freno cruzado: si alguien responde por mail o pide la baja, el gateway saca a esa persona de la
// campaña (lista negra de Dripify) para que LinkedIn no le siga escribiendo. Al revés, una
// respuesta por LinkedIn deja al prospecto en «respondio» y el gateway ya no deja salir mails de
// la secuencia (controlarDestinatarios).

import crypto from 'node:crypto';
import { asRole, asOwner } from '../store.mjs';
import { decryptSecret, encryptSecret, hashToken } from '../crypto.mjs';
import { GatewayError } from '../errors.mjs';
import { normalizeLinkedin } from './linkedin.mjs';
import * as noContactar from './no_contactar.mjs';
import * as enCampana from './en_campana.mjs';
import { insertarEvento, aplicarEvento, versionActual, errorsSdr, pideAprobacionComoPositivo, pedir } from './store.mjs';

import { norm, textosDeLinkedin } from './textos.mjs';
import * as mensajes from './mensajes.mjs';
import { esPrimero, usaLinkedin } from './secuencia.mjs';

const asClient = (clientId, fn) => asRole('mailgw_app', clientId, fn);

export const VARIABLES = ['sdr_nota', 'sdr_mensaje1', 'sdr_mensaje2'];
const TEXTO_MAX = 8000;
// Dripify: 60 pedidos por minuto y 5000 por día por key. El gateway se queda abajo.
export const CUPO = { minuto: 50, dia: 4500 };
// Una conversación abierta se vuelve a leer a lo sumo cada tantos minutos, y sólo si hubo
// movimiento por LinkedIn en los últimos días.
const RELEER_MIN = 15;
const DIAS_CONVERSACION = 30;
const CONVERSACIONES_POR_VUELTA = 10;
// Un freno que no encuentra a la persona en Dripify (la lista todavía se está procesando) se
// reintenta en cada vuelta del reloj durante este tiempo.
const FRENO_HORAS = 24;
const ESTADOS_CARGABLES = ['investigado', 'en_contacto', 'sin_respuesta'];

const base = () => (process.env.MAILGW_DRIPIFY_URL || 'https://api.dripify.com').replace(/\/+$/, '');
export const PRINCIPAL = 'principal';
export const PERFIL = /^[a-z0-9][a-z0-9-]{1,40}$/;
// El principal conserva el AAD de antes de los perfiles, así las keys ya cifradas siguen abriendo.
export const aadDripify = (clientId, perfil = PRINCIPAL) => (perfil === PRINCIPAL ? `dripify:${clientId}` : `dripify:${clientId}:${perfil}`);
// El perfil por el que se cargó una persona (antes de los perfiles, todas por el principal).
export const perfilDe = (p) => p?.dripify?.perfil ?? PRINCIPAL;

export const errorsDripify = {
  sinConfigurar: (perfil = PRINCIPAL) => new GatewayError('dripify_sin_configurar',
    perfil === PRINCIPAL
      ? 'Este cliente no tiene Dripify configurado (API key y campaña). Lo carga Biguá en el panel, Administración → LinkedIn.'
      : `El perfil de LinkedIn «${perfil}» no está configurado o está apagado (API key y campaña). Lo carga Biguá en el panel, Administración → LinkedIn.`, 503),
  clave: () => new GatewayError('dripify_clave',
    'Dripify rechazó la API key. Hay que cargar la correcta en el panel (pestaña SDR, Dripify).', 502),
  sinApi: () => new GatewayError('dripify_sin_api',
    'El plan de Dripify de este cliente no incluye la API (Open API). Avisar a Biguá.', 502),
  limite: (seg) => new GatewayError('dripify_limite',
    `Se llegó al cupo de pedidos a Dripify. Reintentar en ${seg} segundos; si es el cupo del día, mañana.`, 429, { reintentar_en: seg }),
  rechazo: (status, msg) => new GatewayError('dripify_rechazo', `Dripify rechazó el pedido (HTTP ${status}): ${msg}`, 422),
  noEncontrado: (msg) => new GatewayError('dripify_no_encontrado', msg, 404),
  caido: (detalle) => new GatewayError('dripify_caido', `Dripify no respondió bien: ${detalle}. Reintentar más tarde.`, 502),
  campanaInactiva: (estado) => new GatewayError('dripify_campana_inactiva',
    `La campaña de Dripify está ${estado}: Dripify sólo procesa prospectos en una campaña ACTIVE, y se activa ` +
    'desde Dripify (no por la API). Avisar a Biguá.', 409),
  faltanCampos: (faltan) => new GatewayError('dripify_faltan_campos',
    `En Dripify faltan los campos personalizados ${faltan.join(', ')} (Settings → Lead fields). Avisar a Biguá.`, 409),
  enCurso: () => new GatewayError('dripify_en_curso',
    'Ya hay una carga o un mensaje con esa clave en curso o cortado a mitad. No se reintenta para no duplicar: ' +
    'revisar en Dripify antes de usar otra clave.', 409),
};

// ---------------------------------------------------------------- configuración (dueño)

export async function configurar(clientId, d) {
  const perfil = d.perfil ?? PRINCIPAL;
  if (!PERFIL.test(perfil)) throw new GatewayError('invalid_request', 'El perfil va en minúsculas, números y guiones (por ejemplo «lara»).', 400);
  return asOwner(async (c) => {
    const { rows } = await c.query(`select * from sdr.dripify_cuenta where client_id = $1 and perfil = $2`, [clientId, perfil]);
    const actual = rows[0];
    // Un perfil nuevo necesita su API key: la de otro perfil es otra cuenta de LinkedIn.
    if (!actual && !d.api_key && perfil !== PRINCIPAL) {
      throw new GatewayError('invalid_request', `El perfil «${perfil}» es nuevo: hace falta su API key de Dripify.`, 400);
    }
    const enc = d.api_key ? encryptSecret(d.api_key.trim(), aadDripify(clientId, perfil)) : actual?.api_key_enc ?? null;
    const campana = d.campana_id === undefined ? actual?.campana_id ?? null : d.campana_id;
    const cambia = d.api_key || (d.campana_id !== undefined && String(d.campana_id) !== String(actual?.campana_id));
    await c.query(
      `insert into sdr.dripify_cuenta (client_id, perfil, api_key_enc, campana_id, nota_max, activo, nombre, sin_nota, tope_carga_dia)
       values ($1, $7, $2, $3, coalesce($4, 300), coalesce($5, true), $8, coalesce($9, false), $11)
       on conflict (client_id, perfil) do update set api_key_enc = excluded.api_key_enc, campana_id = excluded.campana_id,
         nota_max = coalesce($4, sdr.dripify_cuenta.nota_max), activo = coalesce($5, sdr.dripify_cuenta.activo),
         nombre = coalesce($8, sdr.dripify_cuenta.nombre), sin_nota = coalesce($9, sdr.dripify_cuenta.sin_nota),
         tope_carga_dia = case when $10 then $11 else sdr.dripify_cuenta.tope_carga_dia end,
         campos = case when $6 then '{}'::jsonb else sdr.dripify_cuenta.campos end,
         ultimo_error = case when $6 then null else sdr.dripify_cuenta.ultimo_error end, actualizado_at = now()`,
      [clientId, enc, campana, d.nota_max ?? null, d.activo ?? null, Boolean(cambia), perfil, d.nombre ?? null, d.sin_nota ?? null,
        d.tope_carga_dia !== undefined, d.tope_carga_dia ?? null]);
    return verEn(c, clientId, perfil);
  });
}

// El secreto va en la URL porque Dripify no deja agregar cabeceras al webhook. Se muestra una
// sola vez; en la base queda el hash.
// Un webhook por perfil (cada cuenta de Dripify tiene sus campañas). La ruta es la misma para
// todos los perfiles del cliente: el secreto dice de cuál es.
export async function generarWebhook(clientId, perfil = PRINCIPAL) {
  if (!PERFIL.test(perfil)) throw new GatewayError('invalid_request', 'Perfil inválido.', 400);
  const secreto = crypto.randomBytes(24).toString('base64url');
  const { rowCount } = await asOwner((c) => (perfil === PRINCIPAL
    ? c.query(
      `insert into sdr.dripify_cuenta (client_id, perfil, webhook_hash) values ($1, $3, $2)
       on conflict (client_id, perfil) do update set webhook_hash = excluded.webhook_hash, actualizado_at = now()`,
      [clientId, hashToken(secreto), perfil])
    : c.query(`update sdr.dripify_cuenta set webhook_hash = $2, actualizado_at = now() where client_id = $1 and perfil = $3`,
      [clientId, hashToken(secreto), perfil])));
  if (!rowCount) throw new GatewayError('not_found', `No existe el perfil de LinkedIn «${perfil}»: primero cargá su API key.`, 404);
  return { perfil, ruta: `/hook/dripify/${encodeURIComponent(clientId)}/${secreto}` };
}

const vista = (r) => ({
  perfil: r.perfil, nombre: r.nombre, sin_nota: r.sin_nota,
  api_key: Boolean(r.api_key_enc), campana_id: r.campana_id === null ? null : Number(r.campana_id), campos: r.campos,
  nota_max: r.nota_max, tope_carga_dia: r.tope_carga_dia ?? null, webhook: Boolean(r.webhook_hash), activo: r.activo,
  barrida_at: r.barrida_at ?? null,
  ultimo_ok_at: r.ultimo_ok_at, ultimo_error: r.ultimo_error, actualizado_at: r.actualizado_at,
});

async function verEn(c, clientId, perfil = PRINCIPAL) {
  const { rows } = await c.query(`select * from sdr.dripify_cuenta where client_id = $1 and perfil = $2`, [clientId, perfil]);
  return rows[0] ? vista(rows[0]) : null;
}

// Lo que el panel muestra: nunca la key. ver: el principal; perfiles: todos, el principal primero.
export const ver = (c, clientId, perfil = PRINCIPAL) => verEn(c, clientId, perfil);
export async function perfiles(c, clientId) {
  const { rows } = await c.query(
    `select * from sdr.dripify_cuenta where client_id = $1 order by perfil <> 'principal', perfil`, [clientId]);
  return rows.map(vista);
}

export async function claves() {
  return (await asOwner((c) => c.query(`select client_id, perfil, api_key_enc from sdr.dripify_cuenta where api_key_enc is not null`))).rows;
}

export async function setClave(clientId, enc, perfil = PRINCIPAL) {
  await asOwner((c) => c.query(`update sdr.dripify_cuenta set api_key_enc = $2 where client_id = $1 and perfil = $3`, [clientId, enc, perfil]));
}

// ---------------------------------------------------------------- la API

async function conexion(clientId, perfil = PRINCIPAL) {
  const { rows } = await asClient(clientId, (c) => c.query(
    `select * from sdr.dripify_cuenta where client_id = $1 and perfil = $2`, [clientId, perfil]));
  const cta = rows[0];
  if (!cta?.api_key_enc || !cta.campana_id || !cta.activo) throw errorsDripify.sinConfigurar(perfil);
  return { clientId, perfil, cuenta: cta, key: decryptSecret(cta.api_key_enc, aadDripify(clientId, perfil)) };
}

// Antes de buscar a la persona: el cliente tiene que tener LinkedIn (algún perfil listo).
async function exigirDripify(clientId) {
  const { rowCount } = await asClient(clientId, (c) => c.query(
    `select 1 from sdr.dripify_cuenta where client_id = $1 and activo and api_key_enc is not null and campana_id is not null limit 1`, [clientId]));
  if (!rowCount) throw errorsDripify.sinConfigurar();
}

// Una conexión por perfil, para recorrer personas cargadas por perfiles distintos.
function conexiones(clientId) {
  const abiertas = new Map();
  return (perfil) => {
    if (!abiertas.has(perfil)) abiertas.set(perfil, conexion(clientId, perfil));
    return abiertas.get(perfil);
  };
}

async function tomarCupo(cx, n = 1) {
  const { clientId, perfil } = cx;
  const { rows } = await asClient(clientId, async (c) => {
    await c.query(`insert into sdr.dripify_uso (client_id, perfil) values ($1, $2) on conflict (client_id, perfil) do nothing`, [clientId, perfil]);
    return c.query(
      `with u as (
         select case when minuto = date_trunc('minute', now()) then n_minuto else 0 end as m,
                case when dia = current_date then n_dia else 0 end as d
           from sdr.dripify_uso where client_id = $1 and perfil = $5)
       update sdr.dripify_uso set minuto = date_trunc('minute', now()), n_minuto = u.m + $2, dia = current_date, n_dia = u.d + $2
         from u where client_id = $1 and perfil = $5 and u.m + $2 <= $3 and u.d + $2 <= $4
       returning n_minuto, n_dia`, [clientId, n, CUPO.minuto, CUPO.dia, perfil]);
  });
  if (!rows.length) throw errorsDripify.limite(60 - new Date().getUTCSeconds());
}

async function anotar(cx, error) {
  await asClient(cx.clientId, (c) => c.query(
    error
      ? `update sdr.dripify_cuenta set ultimo_error = $2 where client_id = $1 and perfil = $3`
      : `update sdr.dripify_cuenta set ultimo_ok_at = now(), ultimo_error = null where client_id = $1 and perfil = $2`,
    error ? [cx.clientId, error.slice(0, 500), cx.perfil] : [cx.clientId, cx.perfil])).catch(() => {});
}

// Un pedido a Dripify. Con permitir404, un 404 devuelve null (por ejemplo, «no hay conversación»).
async function api(cx, method, path, { body, query, permitir404 = false } = {}) {
  await tomarCupo(cx);
  const url = new URL(`${base()}${path}`);
  for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { 'x-api-key': cx.key, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    const err = errorsDripify.caido(e.name === 'TimeoutError' ? 'no contestó en 20 segundos' : e.message);
    err.cortado = true; // no se sabe si Dripify lo hizo
    await anotar(cx, err.message);
    throw err;
  }
  const texto = await res.text();
  let json = null;
  try { json = texto ? JSON.parse(texto) : null; } catch { json = null; }
  if (res.ok) {
    if (cx.cuenta.ultimo_error || !cx.cuenta.ultimo_ok_at) { await anotar(cx, null); cx.cuenta.ultimo_error = null; cx.cuenta.ultimo_ok_at = new Date(); }
    return json;
  }
  if (res.status === 404 && permitir404) return null;
  const msg = (json?.message ?? json?.error ?? texto ?? '').toString().slice(0, 300) || res.statusText;
  let err;
  if (res.status === 401) err = errorsDripify.clave();
  else if (res.status === 403) err = errorsDripify.sinApi();
  else if (res.status === 429) err = errorsDripify.limite(Number(res.headers.get('retry-after')) || 60);
  else if (res.status === 404) err = errorsDripify.noEncontrado(`Dripify no encontró ${path}: ${msg}`);
  else if (res.status >= 500) { err = errorsDripify.caido(`HTTP ${res.status} ${msg}`); err.cortado = true; }
  else err = errorsDripify.rechazo(res.status, msg);
  err.http = res.status;
  if (res.status !== 404) await anotar(cx, err.message);
  throw err;
}

async function todas(cx, path, query = {}, paginas = 5) {
  const items = [];
  let cursor;
  for (let i = 0; i < paginas; i++) {
    const r = await api(cx, 'GET', path, { query: { ...query, limit: 100, cursor } });
    items.push(...(r?.items ?? []));
    cursor = r?.nextCursor;
    if (!cursor) break;
  }
  return items;
}

// Ids de los campos personalizados de la campaña, por nombre. Se guardan en la cuenta.
// Las variables que tiene que tener la campaña esqueleto: sin sdr_nota si el perfil invita sin nota.
export const variablesDe = (cuenta) => (cuenta?.sin_nota ? VARIABLES.filter((v) => v !== 'sdr_nota') : VARIABLES);

async function campos(cx, { refrescar = false } = {}) {
  const guardados = cx.cuenta.campos ?? {};
  if (!refrescar && variablesDe(cx.cuenta).every((v) => guardados[v])) return guardados;
  const lista = await api(cx, 'GET', '/v1/open-api/custom-lead-fields');
  const porNombre = {};
  for (const f of Array.isArray(lista) ? lista : lista?.items ?? []) porNombre[String(f.name).trim().toLowerCase()] = Number(f.id);
  const out = Object.fromEntries(VARIABLES.filter((v) => porNombre[v]).map((v) => [v, porNombre[v]]));
  await asClient(cx.clientId, (c) => c.query(`update sdr.dripify_cuenta set campos = $2 where client_id = $1 and perfil = $3`,
    [cx.clientId, JSON.stringify(out), cx.perfil]));
  cx.cuenta.campos = out;
  return out;
}

async function campana(cx) {
  const lista = await todas(cx, '/v1/open-api/campaigns');
  return lista.find((x) => String(x.id) === String(cx.cuenta.campana_id)) ?? null;
}

// Para el panel («Probar») y la herramienta dripify_estado.
export async function estado(clientId, perfil = PRINCIPAL) {
  const cx = await conexion(clientId, perfil);
  const lista = await todas(cx, '/v1/open-api/campaigns');
  const k = lista.find((x) => String(x.id) === String(cx.cuenta.campana_id)) ?? null;
  const cs = await campos(cx, { refrescar: true });
  const faltan = variablesDe(cx.cuenta).filter((v) => !cs[v]);
  let estadisticas = null;
  if (k) {
    const s = await api(cx, 'GET', `/v1/open-api/campaigns/${cx.cuenta.campana_id}/statistics`, { permitir404: true });
    if (s) {
      estadisticas = {
        prospectos: s.totalLeads ?? null, contactados: s.contactedLeads ?? null,
        aceptacion: s.acceptanceRate ?? null, respuesta: s.replyRate ?? null, por_estado: s.leadStatusBreakdown ?? null,
      };
    }
  }
  const { rows: uso } = await asClient(clientId, (c) => c.query(
    `select case when minuto = date_trunc('minute', now()) then n_minuto else 0 end as minuto,
            case when dia = current_date then n_dia else 0 end as dia from sdr.dripify_uso where client_id = $1 and perfil = $2`, [clientId, perfil]));
  const problemas = [];
  if (!k) problemas.push(`No existe la campaña ${cx.cuenta.campana_id} en esta cuenta de Dripify.`);
  else if (k.status !== 'ACTIVE') problemas.push(`La campaña está ${k.status}: activarla en Dripify.`);
  if (k?.locked) problemas.push('La campaña está bloqueada (por ejemplo, por el límite del plan).');
  if (faltan.length) problemas.push(`Faltan los campos personalizados ${faltan.join(', ')} en Dripify (Settings → Lead fields).`);
  // Las campañas del SDR de este perfil con una campaña de Dripify propia (las demás usan la por
  // defecto, de arriba).
  const { rows: propias } = await asClient(clientId, (c) => c.query(
    `select nombre, estado, dripify_campana_id from sdr.campana
      where client_id = $1 and dripify_campana_id is not null and estado <> 'terminada'
        and coalesce(dripify_perfil, 'principal') = $2 order by nombre`, [clientId, perfil]));
  const campanas = propias.map((r) => {
    const x = lista.find((y) => String(y.id) === String(r.dripify_campana_id));
    if (!x) problemas.push(`La campaña «${r.nombre}» usa la campaña de Dripify ${r.dripify_campana_id}, que no existe en esta cuenta.`);
    else if (x.status !== 'ACTIVE' && r.estado === 'activa') {
      problemas.push(`La campaña «${r.nombre}» usa la campaña de Dripify «${x.name}», que está ${x.status}: activarla en Dripify.`);
    }
    return { nombre: r.nombre, estado: r.estado, dripify: Number(r.dripify_campana_id), dripify_nombre: x?.name ?? null, dripify_estado: x?.status ?? null };
  });
  return {
    perfil, nombre: cx.cuenta.nombre ?? null, sin_nota: cx.cuenta.sin_nota,
    campanas,
    listo: problemas.length === 0, problemas,
    campana: k ? { id: Number(k.id), nombre: k.name, estado: k.status, bloqueada: Boolean(k.locked) } : null,
    campos: cs, nota_max: cx.cuenta.nota_max, estadisticas,
    carga: await asClient(clientId, (c) => mensajes.cargaDeHoy(c, clientId, perfil)),
    cupo: { minuto: uso[0]?.minuto ?? 0, dia: uso[0]?.dia ?? 0, tope_minuto: CUPO.minuto, tope_dia: CUPO.dia },
  };
}

// El id de la persona en Dripify. Se busca por la URL de LinkedIn la primera vez y queda en el
// prospecto. Recién cargada, Dripify tarda unos minutos en procesar la lista: puede no estar.
async function leadDe(cx, p) {
  if (p.dripify?.lead_id) return Number(p.dripify.lead_id);
  if (!p.linkedin_url) return null;
  const r = await api(cx, 'POST', '/v1/open-api/leads/search', { body: { linkedinUrl: p.linkedin_url } });
  const lista = Array.isArray(r) ? r : r?.items ?? [];
  const slug = p.linkedin_url.split('/in/')[1];
  const mismo = lista.filter((l) => {
    try { return (l.linkedinProfileUrl && normalizeLinkedin(l.linkedinProfileUrl) === p.linkedin_url) || String(l.publicId ?? '').toLowerCase() === slug; } catch { return false; }
  });
  const lead = mismo[0] ?? (lista.length === 1 ? lista[0] : null);
  if (!lead) return null;
  await asClient(cx.clientId, (c) => c.query(
    `update sdr.prospecto set dripify = coalesce(dripify, '{}'::jsonb) || jsonb_build_object('lead_id', $3::bigint)
      where client_id = $1 and id = $2`, [cx.clientId, p.id, lead.id]));
  p.dripify = { ...(p.dripify ?? {}), lead_id: Number(lead.id) };
  return Number(lead.id);
}

async function prospectoEn(c, clientId, id) {
  const { rows } = await c.query(`select * from sdr.prospecto where client_id = $1 and id = $2`, [clientId, id]);
  if (!rows.length) throw errorsSdr.noExiste(`el prospecto ${id}`);
  return rows[0];
}


// ---------------------------------------------------------------- cargar en la campaña

// Controles antes de cargar: todas las personas son de una misma campaña activa, tienen LinkedIn,
// no respondieron ni están cerradas, no estaban cargadas, los textos entran y, si la campaña está
// en calibración, coinciden con lo aprobado. Devuelve también la campaña.
// La campaña del SDR de la carga: todas las personas tienen que ser de la misma.
async function campanaDeCarga(c, clientId, items) {
  const { rows: personas } = await c.query(
    `select distinct campana_id from sdr.prospecto where client_id = $1 and id = any($2::uuid[])`, [clientId, items.map((x) => x.prospecto_id)]);
  if (personas.length > 1) {
    throw new GatewayError('dripify_carga_rechazada',
      'La carga mezcla personas de distintas campañas: cada campaña va en su propia carga (con su campaña de Dripify).', 422, { errores: [] });
  }
  return personas.length ? enCampana.porId(c, clientId, personas[0].campana_id) : enCampana.principal(c, clientId);
}

async function controlarCarga(c, clientId, items, cuenta, k) {
  enCampana.exigirActiva(k, 'no se carga a nadie en LinkedIn');
  const { rows: cfg } = await c.query(`select * from sdr.cliente_config where client_id = $1`, [clientId]);
  const { calibrando } = await enCampana.calibracion(c, clientId, k, cfg[0]);
  const errores = [];
  const aprobaciones = [];
  const vistos = new Set();
  for (const it of items) {
    const e = (msg) => errores.push({ prospecto_id: it.prospecto_id, error: msg });
    if (vistos.has(it.prospecto_id)) { e('está dos veces en la carga'); continue; }
    vistos.add(it.prospecto_id);
    const { rows } = await c.query(
      `select p.*, exists (select 1 from sdr.correo x where x.client_id = p.client_id and x.prospecto_id = p.id and x.estado = 'nuevo')
                   or exists (select 1 from sdr.linkedin_respuesta l where l.client_id = p.client_id and l.prospecto_id = p.id and l.estado = 'nuevo') as sin_leer
         from sdr.prospecto p where p.client_id = $1 and p.id = $2`, [clientId, it.prospecto_id]);
    const p = rows[0];
    if (!p) { e('no existe en el registro'); continue; }
    if (!p.linkedin_url) { e('no tiene URL de LinkedIn'); continue; }
    if (!ESTADOS_CARGABLES.includes(p.estado)) { e(`está en estado ${p.estado}: no entra a la campaña`); continue; }
    if (p.sin_leer) { e('tiene una respuesta sin atender: la lee el bot linkedin antes'); continue; }
    if (p.dripify?.carga) { e(`ya se cargó en Dripify (carga ${p.dripify.carga})`); continue; }
    if (!usaLinkedin(k)) { e('la campaña sale sólo por correo'); continue; }
    if (esPrimero(k) && p.canal_activo === 'mail') { e('ya está en correo: en esta campaña va un canal por vez'); continue; }
    if (p.email) {
      const { rowCount } = await c.query(`select 1 from sdr.supresion where client_id = $1 and email = $2`, [clientId, p.email]);
      if (rowCount) { e('está en la supresión del cliente (baja o rebote)'); continue; }
    }
    const dominio = p.cuenta_id
      ? (await c.query(`select dominio from sdr.cuenta where client_id = $1 and id = $2`, [clientId, p.cuenta_id])).rows[0]?.dominio
      : null;
    const nc = await noContactar.coincidencias(c, clientId, [p.email, dominio], { cuentas: [p.cuenta_id], linkedin: [p.linkedin_url] });
    if (nc.length) { e(`está en la lista de no contactar del cliente: ${noContactar.describir(nc)}`); continue; }
    // Un perfil que invita sin nota: la nota no va (el texto por persona va en el mensaje 1).
    const v = textosDeLinkedin(cuenta, it);
    if (v.error) { e(v.error); continue; }
    const { textos } = v;
    if (calibrando || it.aprobacion_id) {
      if (!it.aprobacion_id) {
        e('la campaña está en calibración: el mensaje de LinkedIn de esta persona todavía no tiene su aprobación');
        continue;
      }
      const { rows: ap } = await c.query(`select * from sdr.aprobacion where client_id = $1 and id = $2`, [clientId, it.aprobacion_id]);
      const a = ap[0];
      if (!a) { e(`no existe la aprobación ${it.aprobacion_id}`); continue; }
      if (a.tipo !== 'calibracion_mail' || !['aprobada', 'usada'].includes(a.estado)) { e(`la aprobación es ${a.tipo} y está ${a.estado}`); continue; }
      if (a.prospecto_id && a.prospecto_id !== p.id) { e('la aprobación es de otro prospecto'); continue; }
      const li = (a.decision_contenido ?? a.contenido)?.linkedin;
      if (!li) { e('la aprobación no tiene el texto de LinkedIn (contenido.linkedin)'); continue; }
      const dif = Object.keys(textos).filter((k) => norm(li[k]) !== norm(textos[k]));
      if (dif.length) { e(`no coincide con lo aprobado: ${dif.join(', ')} (si el operador lo editó, la versión editada está en decision_contenido.linkedin)`); continue; }
      aprobaciones.push(a);
    }
    it.p = p;
  }
  return { errores, aprobaciones, k };
}

export async function cargar(clientId, a, meta) {
  // Reintento con la misma clave: devuelve lo que pasó la primera vez.
  const { rows: prev } = await asClient(clientId, (c) => c.query(
    `select * from sdr.dripify_carga where client_id = $1 and clave = $2`, [clientId, a.idempotency_key]));
  if (prev[0]?.estado === 'ok') return { repetida: true, ...resultadoCarga(prev[0]) };
  if (prev[0]?.estado === 'enviando') throw errorsDripify.enCurso();

  // Con mensaje_id, los textos son los que guardó el redactor (docs/35 §6): el bot no los escribe.
  a = { ...a, prospectos: await mensajes.paraCargar(clientId, a.prospectos) };

  // El perfil de LinkedIn es el de la campaña del SDR; sin elegir, el principal.
  const enSdr = await asClient(clientId, (c) => campanaDeCarga(c, clientId, a.prospectos));
  let cx = await conexion(clientId, enSdr?.dripify_perfil ?? PRINCIPAL);
  const { errores, aprobaciones } = await asClient(clientId, (c) => controlarCarga(c, clientId, a.prospectos, cx.cuenta, enSdr));
  if (errores.length) {
    throw new GatewayError('dripify_carga_rechazada',
      `No se cargó nada: ${errores.length} de ${a.prospectos.length} no pasan los controles. Corregí o sacá esos y volvé a cargar.`,
      422, { errores });
  }
  // El tope de personas por día del perfil (docs/35 §10): lo que no entra hoy queda para mañana.
  const cupo = await asClient(clientId, (c) => mensajes.cargaDeHoy(c, clientId, cx.perfil));
  if (cupo.tope !== null && a.prospectos.length > cupo.quedan) {
    throw new GatewayError('tope_carga', `El perfil «${cx.perfil}» carga hasta ${cupo.tope} personas por día y hoy lleva ${cupo.hoy}: ` +
      `${cupo.quedan > 0 ? `entran ${cupo.quedan} más` : 'no entra nadie más'}. El resto queda para mañana (mensaje_pendientes ya lo tiene en cuenta).`,
    409, { tope: cupo.tope, hoy: cupo.hoy, quedan: cupo.quedan });
  }
  // La campaña de Dripify de la campaña del SDR; si no tiene una propia, la de la cuenta (C1).
  cx = { ...cx, cuenta: { ...cx.cuenta, campana_id: enSdr.dripify_campana_id ?? cx.cuenta.campana_id } };
  const k = await campana(cx);
  if (!k) throw errorsDripify.noEncontrado(`No existe la campaña ${cx.cuenta.campana_id} en la cuenta de Dripify del cliente. Avisar a Biguá.`);
  if (k.status !== 'ACTIVE') throw errorsDripify.campanaInactiva(k.status);
  const cs = await campos(cx);
  const faltan = variablesDe(cx.cuenta).filter((v) => !cs[v]);
  if (faltan.length) throw errorsDripify.faltanCampos(faltan);

  const ids = a.prospectos.map((x) => x.prospecto_id);
  const { rows: carga } = await asClient(clientId, (c) => c.query(
    `insert into sdr.dripify_carga (client_id, clave, dripify_campana_id, prospectos, campana_id, perfil) values ($1, $2, $3, $4, $5, $6)
     on conflict (client_id, clave) do update set estado = 'enviando', error = null, prospectos = excluded.prospectos, creado_at = now(),
       perfil = excluded.perfil, dripify_campana_id = excluded.dripify_campana_id
       where sdr.dripify_carga.estado = 'error'
     returning *`, [clientId, a.idempotency_key, cx.cuenta.campana_id, ids, enSdr.id, cx.perfil]));
  if (!carga.length) throw errorsDripify.enCurso();
  const id = Number(carga[0].id);

  let r;
  try {
    r = await api(cx, 'POST', `/v1/open-api/campaigns/${cx.cuenta.campana_id}/leads`, {
      body: {
        name: `SDR ${a.idempotency_key}`.slice(0, 120),
        leads: a.prospectos.map((it) => ({
          linkedinUrl: it.p.linkedin_url,
          customFields: [
            ...(cx.cuenta.sin_nota ? [] : [{ customLeadFieldId: cs.sdr_nota, value: norm(it.nota) }]),
            { customLeadFieldId: cs.sdr_mensaje1, value: norm(it.mensaje1) },
            { customLeadFieldId: cs.sdr_mensaje2, value: norm(it.mensaje2) },
          ],
        })),
      },
    });
  } catch (e) {
    // Si se cortó sin respuesta, no se sabe si Dripify la tomó: queda «enviando» y no se reintenta.
    if (!e.cortado) {
      await asClient(clientId, (c) => c.query(`update sdr.dripify_carga set estado = 'error', error = $3 where client_id = $1 and id = $2`,
        [clientId, id, e.message.slice(0, 500)]));
    }
    throw e;
  }

  const lista = r?.leadList ?? {};
  return asClient(clientId, async (c) => {
    const { rows: fin } = await c.query(
      `update sdr.dripify_carga set estado = 'ok', lead_list_id = $3, aceptados = $4, duplicados = $5
        where client_id = $1 and id = $2 returning *`,
      [clientId, id, lista.id ?? null, r?.acceptedCount ?? null, r?.duplicateCount ?? null]);
    const version = await versionActual(c, clientId);
    for (const it of a.prospectos) {
      await c.query(
        `update sdr.prospecto set dripify = coalesce(dripify, '{}'::jsonb) || $3::jsonb, actualizado_at = now()
          where client_id = $1 and id = $2`,
        [clientId, it.prospecto_id, JSON.stringify({
          estado: 'cargado', carga: id, perfil: cx.perfil, campana_id: Number(cx.cuenta.campana_id), lead_list_id: lista.id ?? null,
          cargado_at: new Date().toISOString(),
        })]);
      const ev = {
        tipo: 'linkedin.cargado', canal: 'linkedin', prospecto_id: it.prospecto_id, ref: `dripify:carga:${id}`,
        datos: { carga: id, perfil: cx.perfil, lead_list_id: lista.id ?? null, ...(cx.cuenta.sin_nota ? { sin_nota: true } : { nota: norm(it.nota) }),
          mensaje1: norm(it.mensaje1), mensaje2: norm(it.mensaje2),
          ...(it.aprobacion_id ? { aprobacion: it.aprobacion_id } : {}) },
      };
      await insertarEvento(c, clientId, ev, { ...meta, version });
      await aplicarEvento(c, clientId, ev);
    }
    await mensajes.cargados(c, clientId, a.prospectos, id, meta);
    // Una aprobación sólo de LinkedIn (sin mail) se gasta acá; la que trae mail la gasta el envío.
    for (const ap of aprobaciones) {
      if ((ap.decision_contenido ?? ap.contenido)?.texto === undefined && ap.estado === 'aprobada') {
        await c.query(`update sdr.aprobacion set estado = 'usada', usada_at = now(), usada_clave = $3 where client_id = $1 and id = $2`,
          [clientId, ap.id, `dripify:${a.idempotency_key}`]);
      }
    }
    return { repetida: false, ...resultadoCarga(fin[0]) };
  });
}

function resultadoCarga(r) {
  return {
    carga: Number(r.id), perfil: r.perfil, campana_id: Number(r.dripify_campana_id), lead_list_id: r.lead_list_id === null ? null : Number(r.lead_list_id),
    prospectos: r.prospectos.length, aceptados: r.aceptados, duplicados: r.duplicados,
    nota: 'Dripify procesa la lista en unos minutos y arranca la secuencia (invitación, mensaje 1 al aceptar, mensaje 2 después). ' +
      'Cuando alguien acepta, llega linkedin.conexion a su línea de tiempo. ' +
      'Lo que pase vuelve solo al registro.',
  };
}

// ---------------------------------------------------------------- conversación y respuesta

export async function conversacion(clientId, prospectoId, limite = 20) {
  await exigirDripify(clientId);
  const p = await asClient(clientId, (c) => prospectoEn(c, clientId, prospectoId));
  const cx = await conexion(clientId, perfilDe(p));
  const lead = await leadDe(cx, p);
  if (!lead) return { prospecto_id: p.id, en_dripify: false, nota: 'Dripify todavía no tiene a esta persona (o no está cargada).', mensajes: [] };
  const conv = await api(cx, 'GET', `/v1/open-api/leads/${lead}/conversation`, { permitir404: true });
  if (!conv) return { prospecto_id: p.id, en_dripify: true, lead_id: lead, conversacion: null, nota: 'Todavía no hay conversación (no aceptó la invitación o no hubo mensajes).', mensajes: [] };
  const msgs = await api(cx, 'GET', `/v1/open-api/conversations/${encodeURIComponent(conv.conversationId)}/messages`);
  const mensajes = (msgs?.items ?? []).slice(0, limite).map((m) => ({
    id: m.eventId ?? null, de: m.direction === 'LEAD' ? 'prospecto' : 'nosotros', texto: String(m.message ?? '').slice(0, TEXTO_MAX),
    at: m.createdAt ?? null, editado_at: m.editedAt ?? null, adjuntos: (m.attachments ?? []).length,
  })).reverse();
  return { prospecto_id: p.id, en_dripify: true, lead_id: lead, conversacion: conv.conversationId, sin_leer: conv.unreadCount ?? null, mensajes };
}

export async function responder(clientId, a, meta) {
  await exigirDripify(clientId);
  const texto = norm(a.texto);
  const { p, ap } = await asClient(clientId, async (c) => {
    const p = await prospectoEn(c, clientId, a.prospecto_id);
    if (['baja', 'negativo', 'descartado'].includes(p.estado)) {
      throw new GatewayError('prospecto_respondio', `Esta persona está en estado ${p.estado}: no se le escribe más.`, 409);
    }
    let ap = null;
    if (pideAprobacionComoPositivo(p) && !a.aprobacion_id) {
      throw errorsSdr.aprobacionRequerida('Es la respuesta a un positivo: necesita una aprobación (registro_pedir_aprobacion, tipo ' +
        'respuesta_positivo, con contenido.canal "linkedin" y el texto). Mandala cuando esté aprobada, pasando aprobacion_id.');
    }
    if (a.aprobacion_id) {
      const { rows } = await c.query(`select * from sdr.aprobacion where client_id = $1 and id = $2`, [clientId, a.aprobacion_id]);
      ap = rows[0];
      if (!ap) throw errorsSdr.noExiste(`la aprobación ${a.aprobacion_id}`);
      const reintento = ap.estado === 'usada' && ap.usada_clave === `dripify:${a.idempotency_key}`;
      if (ap.estado !== 'aprobada' && !reintento) throw errorsSdr.aprobacionRequerida(`La aprobación está ${ap.estado}: no se puede usar.`);
      // Sólo una respuesta a un positivo, para LinkedIn y para esta persona: una calibración, una
      // aprobación de mail o una sin prospecto no habilitan un mensaje por LinkedIn.
      if (ap.tipo !== 'respuesta_positivo') {
        throw errorsSdr.aprobacionRequerida(`La aprobación es de tipo ${ap.tipo}: un mensaje por LinkedIn necesita una respuesta_positivo.`);
      }
      const final = ap.decision_contenido ?? ap.contenido;
      const dif = [];
      if (final.canal !== 'linkedin') dif.push(`el canal (la aprobación es para ${final.canal ?? 'mail'})`);
      if (norm(final.texto) !== texto) dif.push('el texto');
      if (ap.prospecto_id !== p.id) dif.push('el prospecto');
      if (dif.length) throw errorsSdr.aprobacionNoCoincide(`No coincide con lo aprobado: ${dif.join(', ')}. Mandá exactamente lo aprobado.`);
    }
    return { p, ap };
  });
  const cx = await conexion(clientId, perfilDe(p));
  const { rows: prev } = await asClient(clientId, (c) => c.query(
    `insert into sdr.dripify_envio (client_id, clave, prospecto_id, texto, aprobacion_id, perfil) values ($1, $2, $3, $4, $5, $6)
     on conflict (client_id, clave) do update set estado = 'enviando', error = null where sdr.dripify_envio.estado = 'error'
     returning *`, [clientId, a.idempotency_key, p.id, texto, ap?.id ?? null, cx.perfil]));
  if (!prev.length) {
    const { rows } = await asClient(clientId, (c) => c.query(`select * from sdr.dripify_envio where client_id = $1 and clave = $2`, [clientId, a.idempotency_key]));
    if (rows[0]?.estado === 'ok' && rows[0].prospecto_id === p.id) return { repetido: true, event_id: rows[0].event_id };
    throw errorsDripify.enCurso();
  }
  const envio = Number(prev[0].id);
  const fallar = async (e) => {
    if (!e.cortado) {
      await asClient(clientId, (c) => c.query(`update sdr.dripify_envio set estado = 'error', error = $3 where client_id = $1 and id = $2`,
        [clientId, envio, e.message.slice(0, 500)]));
    }
    throw e;
  };
  let lead;
  try { lead = await leadDe(cx, p); } catch (e) { return fallar(e); }
  if (!lead) return fallar(errorsDripify.noEncontrado('Dripify no tiene a esta persona: no se le puede escribir por LinkedIn.'));
  let r;
  try {
    r = await api(cx, 'POST', `/v1/open-api/leads/${lead}/messages`, { body: { message: texto } });
  } catch (e) {
    if (e.http === 404 || e.http === 409) {
      return fallar(new GatewayError('dripify_sin_conversacion',
        'No hay conversación abierta con esta persona en LinkedIn (no aceptó la invitación todavía): no se puede mandar el mensaje.', 409));
    }
    return fallar(e);
  }
  return asClient(clientId, async (c) => {
    await c.query(`update sdr.dripify_envio set estado = 'ok', event_id = $3, lead_id = $4 where client_id = $1 and id = $2`,
      [clientId, envio, r?.eventId ?? null, lead]);
    const ev = { tipo: 'linkedin.mensaje', canal: 'linkedin', prospecto_id: p.id, ref: r?.eventId ? `dripify:${r.eventId}` : null,
      datos: { manual: true, texto, ...(ap ? { aprobacion: ap.id } : {}) } };
    await insertarEvento(c, clientId, ev, { ...meta, version: await versionActual(c, clientId) });
    await aplicarEvento(c, clientId, ev);
    if (ap?.estado === 'aprobada') {
      await c.query(`update sdr.aprobacion set estado = 'usada', usada_at = now(), usada_clave = $3 where client_id = $1 and id = $2`,
        [clientId, ap.id, `dripify:${a.idempotency_key}`]);
    }
    return { repetido: false, event_id: r?.eventId ?? null,
      nota: 'Mandar un mensaje a mano pausa la secuencia de Dripify para esta persona: lo que sigue lo decide el bot linkedin.' };
  });
}

// ---------------------------------------------------------------- frenar y reanudar

export async function frenar(clientId, prospectoId, motivo, meta) {
  await exigirDripify(clientId);
  const p = await asClient(clientId, (c) => prospectoEn(c, clientId, prospectoId));
  const cx = await conexion(clientId, perfilDe(p));
  return frenarEn(cx, p, motivo, meta);
}

async function frenarEn(cx, p, motivo, meta) {
  const lead = await leadDe(cx, p);
  if (!lead) return { frenado: false, motivo: 'Dripify todavía no tiene a esta persona: se reintenta en la próxima vuelta del reloj.' };
  await api(cx, 'PUT', `/v1/open-api/leads/${lead}/blacklist`);
  await asClient(cx.clientId, async (c) => {
    await c.query(
      `update sdr.prospecto set dripify = (coalesce(dripify, '{}'::jsonb) - 'freno') || jsonb_build_object('estado', 'frenado', 'frenado_at', now(), 'frenado_motivo', $3::text)
        where client_id = $1 and id = $2`, [cx.clientId, p.id, motivo]);
    await insertarEvento(c, cx.clientId, { tipo: 'linkedin.pausado', canal: 'linkedin', prospecto_id: p.id, datos: { motivo, lead_id: lead, perfil: cx.perfil } },
      { ...meta, version: await versionActual(c, cx.clientId) });
  });
  return { frenado: true, lead_id: lead };
}

// Quién puede volver a la secuencia: los que se cargan y quien respondió (el bot linkedin decidió seguir
// por LinkedIn). Nunca quien pidió la baja, dijo que no o quedó descartado.
const ESTADOS_REANUDABLES = [...ESTADOS_CARGABLES, 'respondio'];

// Lo que obliga a que LinkedIn quede frenado para una persona, sea cual sea su estado: una baja
// registrada (por cualquier canal), la supresión del cliente o la lista de no contactar. Devuelve el
// motivo, o null. La usan reanudar (acá) y reanudar o reabrir desde el panel (leads.mjs), que no
// cancelan un freno si alguna de estas sigue en pie (Vercel Security Review, hallazgo 41).
export async function frenoObligatorio(c, clientId, p) {
  const { rowCount: baja } = await c.query(
    `select 1 from sdr.evento where client_id = $1 and prospecto_id = $2 and tipo = 'baja' limit 1`, [clientId, p.id]);
  if (baja || p.dripify?.frenado_motivo === 'pidió la baja') return 'pidió la baja';
  if (p.email) {
    const { rowCount } = await c.query(`select 1 from sdr.supresion where client_id = $1 and email = $2`, [clientId, p.email]);
    if (rowCount) return 'está en la supresión del cliente (baja o rebote)';
  }
  const dominio = p.cuenta_id
    ? (await c.query(`select dominio from sdr.cuenta where client_id = $1 and id = $2`, [clientId, p.cuenta_id])).rows[0]?.dominio
    : null;
  const nc = await noContactar.coincidencias(c, clientId, [p.email, dominio], { cuentas: [p.cuenta_id], linkedin: [p.linkedin_url] });
  if (nc.length) return `está en la lista de no contactar del cliente: ${noContactar.describir(nc)}`;
  return null;
}

export async function reanudar(clientId, prospectoId, meta) {
  await exigirDripify(clientId);
  const p = await asClient(clientId, async (c) => {
    const p = await prospectoEn(c, clientId, prospectoId);
    const no = (msg) => new GatewayError('prospecto_cerrado', `No se reanuda: ${msg}`, 409);
    if (!ESTADOS_REANUDABLES.includes(p.estado)) throw no(`la persona está en estado ${p.estado}.`);
    // Una secuencia vuelve a correr sólo si su campaña está activa: con la campaña en borrador,
    // pausada o terminada, LinkedIn queda frenado (Vercel Security Review, hallazgo 40). Activar una
    // campaña es de Biguá en modo operado; reanudar a una persona no puede saltearlo.
    if (!p.campana_id) throw no('la persona no está en ninguna campaña.');
    const { rows: [k] } = await c.query(`select nombre, estado from sdr.campana where client_id = $1 and id = $2`, [clientId, p.campana_id]);
    if (k?.estado !== 'activa') throw no(`su campaña${k ? ` «${k.nombre}»` : ''} no está activa${k ? ` (está ${k.estado})` : ''}: LinkedIn sigue frenado hasta que se active.`);
    // Una baja registrada vale aunque el estado haya cambiado después, y por cualquier canal.
    const obligatorio = await frenoObligatorio(c, clientId, p);
    if (obligatorio) throw no(`${obligatorio}.`);
    return p;
  });
  const cx = await conexion(clientId, perfilDe(p));
  const lead = await leadDe(cx, p);
  if (!lead) throw errorsDripify.noEncontrado('Dripify no tiene a esta persona.');
  await api(cx, 'DELETE', `/v1/open-api/leads/${lead}/blacklist`);
  await api(cx, 'POST', `/v1/open-api/leads/${lead}/resume`);
  await asClient(clientId, async (c) => {
    await c.query(`update sdr.prospecto set dripify = (coalesce(dripify, '{}'::jsonb) - 'freno') || '{"estado":"cargado"}'::jsonb
                    where client_id = $1 and id = $2`, [clientId, p.id]);
    // Con plazo en LinkedIn (docs/35 §5, docs/39), vuelve a estar en LinkedIn y su plazo corre de nuevo.
    await c.query(
      `update sdr.prospecto p set canal_activo = 'linkedin', canal_desde = now() where p.client_id = $1 and p.id = $2
          and exists (select 1 from sdr.campana k where k.client_id = p.client_id and k.id = p.campana_id and k.ajustes->>'canales' in ('linkedin', 'linkedin_luego_correo'))`,
      [clientId, p.id]);
    await insertarEvento(c, clientId, { tipo: 'nota', canal: 'linkedin', prospecto_id: p.id, datos: { dripify: 'reanudado', lead_id: lead } },
      { ...meta, version: await versionActual(c, clientId) });
  });
  return { reanudado: true, lead_id: lead };
}

// Los frenos que dejó el correo (respuesta o baja por mail): ver aplicarEvento en store.mjs.
// Reparto justo (Vercel Security Review, hallazgo 35): primero los que nunca se intentaron y después
// los que hace más que no se intentan, así un perfil roto o una persona que Dripify rechaza no tapan
// las bajas nuevas de los demás. Cada vuelta intenta hasta FRENOS_POR_VUELTA; los de un perfil que
// ya falló en esta vuelta no gastan intento, pero quedan anotados para pasar al final de la fila.
const FRENOS_POR_VUELTA = 20;
export async function frenarPendientes(clientId, { hasta = Date.now() + 20_000 } = {}) {
  const { rows } = await asClient(clientId, (c) => c.query(
    `select * from sdr.prospecto where client_id = $1 and dripify->'freno'->>'pendiente' = 'true'
      order by (dripify->'freno'->>'intento_at')::timestamptz nulls first, actualizado_at limit 500`, [clientId]));
  if (!rows.length) return [];
  const vistos = [];
  const anotarIntentos = () => (vistos.length ? asClient(clientId, (c) => c.query(
    `update sdr.prospecto set dripify = jsonb_set(dripify, '{freno,intento_at}', to_jsonb(now()))
      where client_id = $1 and id = any($2::uuid[]) and dripify ? 'freno'`, [clientId, vistos])).catch(() => {}) : null);
  let intentos = 0;
  const conectar = conexiones(clientId);
  const cortados = new Set(); // perfiles sin cupo o con la key rechazada: no se insiste en esta vuelta
  const out = [];
  for (const p of rows) {
    if (Date.now() > hasta || intentos >= FRENOS_POR_VUELTA) break;
    const perfil = perfilDe(p);
    vistos.push(p.id);
    if (cortados.has(perfil)) continue;
    intentos += 1;
    const motivo = p.dripify.freno.motivo ?? 'respondió por otro canal';
    try {
      const cx = await conectar(perfil);
      const r = await frenarEn(cx, p, motivo, { bot: 'gateway', tarea: 'freno' });
      if (!r.frenado && Date.now() - new Date(p.dripify.freno.desde).getTime() > FRENO_HORAS * 3_600_000) {
        await asClient(clientId, async (c) => {
          await c.query(`update sdr.prospecto set dripify = dripify || jsonb_build_object('freno', (dripify->'freno') || '{"pendiente":false,"fallo":true}'::jsonb)
                          where client_id = $1 and id = $2`, [clientId, p.id]);
          await insertarEvento(c, clientId, { tipo: 'nota', canal: 'linkedin', prospecto_id: p.id,
            datos: { dripify: 'no se pudo frenar', motivo: 'Dripify no encontró a la persona en 24 horas: revisar a mano', freno: motivo } },
          { bot: 'gateway', tarea: 'freno' });
        });
      }
      out.push({ prospecto_id: p.id, ...r });
    } catch (e) {
      out.push({ prospecto_id: p.id, frenado: false, error: e.message });
      const delPerfil = ['dripify_limite', 'dripify_clave', 'dripify_sin_api', 'dripify_sin_configurar'].includes(e.code);
      if (delPerfil) cortados.add(perfil);
      // Un freno nunca se abandona por un error: sigue pendiente y se reintenta en cada vuelta, sea
      // por una baja, por «No contactar» o por el pase a correo. En el pase a correo (docs/35 §5.3),
      // si Dripify rechaza a esa persona hace más de un día, además queda marcado para que el bot
      // la pause por la web: lo que confirme primero, la API o el bot, libera el correo.
      if (!delPerfil && p.dripify.freno.pase === true && p.dripify.freno.fallo !== true
          && Date.now() - new Date(p.dripify.freno.desde).getTime() > FRENO_HORAS * 3_600_000) {
        await asClient(clientId, (c) => c.query(
          `update sdr.prospecto set dripify = dripify || jsonb_build_object('freno', (dripify->'freno') || '{"fallo":true}'::jsonb)
            where client_id = $1 and id = $2`, [clientId, p.id])).catch(() => {});
      }
    }
  }
  await anotarIntentos();
  return out;
}

// ---------------------------------------------------------------- la barrida de actividad

// El gateway no depende del webhook para saber qué pasó con cada persona cargada (docs/35 §22): cada
// BARRIDA_MIN minutos le pregunta a la API de Dripify. La lista de personas de la campaña trae la
// última acción de cada una; sólo de quien tiene algo nuevo se pide el historial. De ahí salen la
// invitación (con su fecha real, que es desde cuando corre el plazo para pasar a correo), la
// aceptación, los mensajes de la secuencia, las respuestas y los envíos que Dripify no pudo hacer.
const BARRIDA_MIN = 30;
const BARRIDA_PERSONAS = 30; // historiales por perfil y por vuelta: lo que no entra, en la próxima
const BARRIDA_DIAS = 60;
const ACTIVIDAD = {
  CONNECT_SENT: 'invitacion', CONNECT_BY_EMAIL_SENT: 'invitacion',
  INVITE_ACCEPTED: 'conexion', CONNECTED: 'conexion',
  MESSAGE_SENT: 'mensaje',
  MESSAGE_RESPONDED: 'respuesta', MESSAGE_RESPONDED_EACH: 'respuesta',
};
// Lo que Dripify no pudo mandar y hay que mirar. Que no mande porque la persona respondió, o porque
// se la frenó, no es una falla.
const FALLAS_DE_ENVIO = { CONNECT_ERROR: 'mandar la invitación', CONNECT_BY_EMAIL_ERROR: 'mandar la invitación', MESSAGE_ERROR: 'mandar el mensaje' };
const NO_ES_FALLA = ['LEAD_REPLIED', 'ACTION_ITEM_SUPPRESSED', 'NOT_READY_FOR_PROCESSING', 'LEAD_IN_CAMPAIGN_REMOVED'];
const QUE_FALLO = {
  LEAD_VARIABLE_MISSING: 'al mensaje le falta una variable de esta persona (su texto no llegó a Dripify)',
  LEAD_INCOMPATIBLE_TEMPLATE_PLACEHOLDER: 'la plantilla de la campaña de Dripify usa una variable que esta persona no tiene',
  NOTE_EXCEEDS_CHARACTER_LIMIT: 'la nota de la invitación supera el largo que permite LinkedIn',
  NOTE_CHARACTER_LIMIT_CHANGED: 'LinkedIn cambió el largo permitido de la nota',
  DUPLICATE_MESSAGE: 'Dripify lo tomó como un mensaje repetido',
  NOT_A_FIRST_LEVEL_CONNECT: 'la persona no es un contacto de primer grado',
  INVITE_ALREADY_SENT: 'ya tenía una invitación pendiente de este perfil',
  PENDING_INVITATIONS_THRESHOLD_LIMIT_REACHED: 'el perfil llegó al tope de invitaciones pendientes de LinkedIn',
  OUT_OF_CONNECTIONS: 'el perfil se quedó sin invitaciones',
  OUT_OF_PERSONALIZED_CONNECTIONS: 'el perfil se quedó sin invitaciones con nota',
  OUT_OF_MESSAGES: 'el perfil se quedó sin mensajes',
  LEAD_NOT_FOUND: 'Dripify no encontró el perfil de la persona',
};

export async function barrerActividad(clientId, { hasta = Date.now() + 20_000, forzar = false, limite = BARRIDA_PERSONAS } = {}) {
  const { rows } = await asClient(clientId, (c) => c.query(
    `select perfil from sdr.dripify_cuenta
      where client_id = $1 and activo and api_key_enc is not null and campana_id is not null
        and ($2 or barrida_at is null or barrida_at < now() - make_interval(mins => $3))
      order by barrida_at nulls first`, [clientId, forzar, BARRIDA_MIN]));
  const out = [];
  for (const { perfil } of rows) {
    if (Date.now() > hasta) break;
    try {
      out.push({ perfil, ...(await barrerPerfil(clientId, perfil, { hasta, limite })) });
    } catch (e) {
      out.push({ perfil, error: e.message });
    }
  }
  return out;
}

async function barrerPerfil(clientId, perfil, { hasta, limite }) {
  const cx = await conexion(clientId, perfil);
  const { rows: ps } = await asClient(clientId, (c) => c.query(
    `select p.* from sdr.prospecto p
      where p.client_id = $1 and p.linkedin_url is not null and p.dripify->>'estado' = 'cargado'
        and coalesce(p.dripify->>'perfil', 'principal') = $2
        and p.estado in ('investigado', 'en_contacto', 'sin_respuesta', 'respondio')
        and (p.dripify->>'cargado_at')::timestamptz > now() - make_interval(days => $3)
      order by (p.dripify->>'actividad_at') nulls first limit 2000`, [clientId, perfil, BARRIDA_DIAS]));
  const porCampana = new Map();
  for (const p of ps) {
    const k = String(p.dripify.campana_id ?? cx.cuenta.campana_id);
    if (!porCampana.has(k)) porCampana.set(k, []);
    porCampana.get(k).push(p);
  }
  let revisadas = 0;
  let novedades = 0;
  let completa = true;
  for (const [campanaId, personas] of porCampana) {
    if (Date.now() > hasta) { completa = false; break; }
    const leads = await todas(cx, '/v1/open-api/leads', { campaignId: campanaId }, 20);
    const porSlug = new Map();
    for (const l of leads) {
      const slug = String(l.publicId ?? '').toLowerCase() || slugDe(l.linkedinProfileUrl);
      if (slug) porSlug.set(slug, l);
    }
    for (const p of personas) {
      const lead = porSlug.get(slugDe(p.linkedin_url));
      const ultima = lead?.lastAction?.createdAt;
      if (!ultima) continue;
      if (p.dripify.actividad_at && new Date(ultima) <= new Date(p.dripify.actividad_at)) continue;
      if (Date.now() > hasta || revisadas >= limite) { completa = false; break; }
      revisadas += 1;
      novedades += await barrerPersona(cx, p, lead);
    }
  }
  // Si quedó gente sin mirar, la próxima vuelta sigue sin esperar la media hora.
  if (completa) {
    await asClient(clientId, (c) => c.query(`update sdr.dripify_cuenta set barrida_at = now() where client_id = $1 and perfil = $2`, [clientId, perfil]));
  }
  return { personas: ps.length, revisadas, novedades, completa };
}

const slugDe = (url) => {
  try { return normalizeLinkedin(url).split('/in/')[1] ?? null; } catch { return null; }
};

// El historial de una persona, contra lo que el registro ya tiene. Devuelve cuántas novedades anotó.
async function barrerPersona(cx, p, lead) {
  const { clientId } = cx;
  const historial = (await todas(cx, `/v1/open-api/leads/${lead.id}/activity`, {}, 2)).reverse(); // del más viejo al más nuevo
  const desde = p.dripify.actividad_at ? new Date(p.dripify.actividad_at) : null;
  const porTipo = { invitacion: [], conexion: [], mensaje: [], respuesta: [] };
  const fallas = [];
  for (const e of historial) {
    const tipo = ACTIVIDAD[e.sequenceEventType];
    if (tipo && !e.error) porTipo[tipo].push(e);
    else if (FALLAS_DE_ENVIO[e.sequenceEventType] && !NO_ES_FALLA.includes(e.error) && (!desde || new Date(e.createdAt) > desde)) fallas.push(e);
  }
  let n = 0;
  await asClient(clientId, async (c) => {
    const { rows } = await c.query(
      `select tipo, count(*)::int as n from sdr.evento
        where client_id = $1 and prospecto_id = $2 and tipo in ('linkedin.invitacion', 'linkedin.conexion', 'linkedin.mensaje')
          and coalesce(datos->>'manual', 'false') <> 'true' group by tipo`, [clientId, p.id]);
    const hay = Object.fromEntries(rows.map((r) => [r.tipo, r.n]));
    const meta = { bot: 'gateway', tarea: 'dripify', version: await versionActual(c, clientId) };
    const registrar = async (tipo, e) => {
      const ev = { tipo: TIPOS_WEBHOOK[tipo], canal: 'linkedin', prospecto_id: p.id,
        ref: `dripify:actividad:${lead.id}:${e.sequenceEventType}:${e.createdAt}`,
        datos: { perfil: cx.perfil, origen: 'barrida', en_dripify: e.createdAt } };
      await insertarEvento(c, clientId, ev, meta);
      await aplicarEvento(c, clientId, ev);
      n += 1;
    };
    // La invitación y la aceptación valen una vez; de los mensajes de la secuencia, los que falten.
    if (porTipo.invitacion.length && !hay['linkedin.invitacion']) await registrar('invitacion', porTipo.invitacion[0]);
    if (porTipo.conexion.length && !hay['linkedin.conexion']) await registrar('conexion', porTipo.conexion[0]);
    for (const e of porTipo.mensaje.slice(hay['linkedin.mensaje'] ?? 0)) await registrar('mensaje', e);
    for (const e of fallas) {
      await insertarEvento(c, clientId, { tipo: 'nota', canal: 'linkedin', prospecto_id: p.id,
        ref: `dripify:actividad:${lead.id}:${e.sequenceEventType}:${e.createdAt}`,
        datos: { dripify: 'no pudo enviar', accion: e.sequenceEventType, error: e.error ?? null, perfil: cx.perfil, en_dripify: e.createdAt } }, meta);
      n += 1;
    }
    await c.query(
      `update sdr.prospecto set dripify = coalesce(dripify, '{}'::jsonb) || $3::jsonb where client_id = $1 and id = $2`,
      [clientId, p.id, JSON.stringify({ lead_id: Number(lead.id), actividad_at: lead.lastAction.createdAt })]);
  });
  // Una respuesta que el registro no tiene: se lee la conversación, como cuando avisa el webhook.
  const respuesta = porTipo.respuesta.at(-1);
  if (respuesta && (!p.dripify.ultimo_lead_at || new Date(respuesta.createdAt) > new Date(p.dripify.ultimo_lead_at))) {
    n += await revisarUna(cx, { ...p, dripify: { ...p.dripify, lead_id: Number(lead.id) } });
  }
  // Lo que Dripify no pudo mandar: un pedido al orquestador por persona, con el último motivo.
  if (fallas.length) {
    const f = fallas.at(-1);
    await pedir(clientId, { para_bot: 'orquestador', prospecto_id: p.id,
      que: `Dripify no pudo ${FALLAS_DE_ENVIO[f.sequenceEventType]} a esta persona por LinkedIn (perfil «${cx.perfil}»): contáselo al operador.`,
      por_que: QUE_FALLO[f.error] ?? `Dripify informó el error ${f.error ?? f.sequenceEventType}.` }, { bot: 'gateway', tarea: 'dripify' });
  }
  return n;
}

// ---------------------------------------------------------------- webhook

const TIPOS_WEBHOOK = { invitacion: 'linkedin.invitacion', conexion: 'linkedin.conexion', mensaje: 'linkedin.mensaje', respuesta: 'respuesta' };

function recorrer(x, fn, clave = '', prof = 0) {
  if (prof > 8 || x === null || x === undefined) return;
  if (Array.isArray(x)) { for (const y of x) recorrer(y, fn, clave, prof + 1); return; }
  if (typeof x === 'object') { for (const [k, v] of Object.entries(x)) recorrer(v, fn, k, prof + 1); return; }
  fn(clave, x);
}

// Las URLs de LinkedIn que identifican a la persona del evento. Sólo valen los campos cuyo valor
// entero es una URL de perfil: una URL mencionada adentro de un texto no cuenta, y las partes del
// cuerpo que son conversación o mensajes no se miran. Si no, quien responde podría escribir la URL
// de otra persona y el evento quedaría atado a ella.
const PARTES_DE_TEXTO = /conversation|message|text|reply|body|content|note|comment/i;
const URL_PERFIL = /^(https?:\/\/)?([a-z]{2,3}\.|www\.)?linkedin\.com\/in\/[^\s"'<>?#]+\/?([?#][^\s]*)?$/i;

export function urlsDe(cuerpo) {
  const urls = new Set();
  const ver = (x, prof = 0) => {
    if (prof > 8 || x === null || x === undefined) return;
    if (Array.isArray(x)) { for (const y of x) ver(y, prof + 1); return; }
    if (typeof x !== 'object') return;
    for (const [k, v] of Object.entries(x)) {
      if (PARTES_DE_TEXTO.test(k)) continue;
      if (typeof v === 'string') {
        const t = v.trim();
        if (URL_PERFIL.test(t)) { try { urls.add(normalizeLinkedin(t)); } catch { /* una URL cortada no sirve para atar */ } }
      } else {
        ver(v, prof + 1);
      }
    }
  };
  ver(cuerpo);
  return [...urls];
}

// Dripify no documenta el cuerpo: si la URL del webhook no dice qué es (?e=…), una conversación
// en el cuerpo quiere decir respuesta.
function clavesDe(x, out = new Set(), prof = 0) {
  if (!x || typeof x !== 'object' || prof > 8) return out;
  if (Array.isArray(x)) { for (const y of x) clavesDe(y, out, prof + 1); return out; }
  for (const [k, v] of Object.entries(x)) { out.add(k); clavesDe(v, out, prof + 1); }
  return out;
}

export function tipoWebhook(cuerpo, e) {
  if (e && TIPOS_WEBHOOK[e]) return e;
  return [...clavesDe(cuerpo)].some((k) => /conversation|reply|replied|respon/i.test(k)) ? 'respuesta' : 'desconocido';
}

function textoConversacion(cuerpo) {
  const partes = [];
  const buscar = (x, prof = 0) => {
    if (!x || typeof x !== 'object' || prof > 6) return;
    for (const [k, v] of Object.entries(x)) {
      if (/conversation/i.test(k)) recorrer(v, (_k, s) => { if (typeof s === 'string' && s.trim() && !/^https?:\/\//.test(s)) partes.push(s.trim()); });
      else if (typeof v === 'object') buscar(v, prof + 1);
    }
  };
  buscar(cuerpo);
  const t = partes.join('\n').slice(0, TEXTO_MAX);
  return t || null;
}

// ¿Ya se recibió este evento? Dripify no manda un id de evento, así que se decide por lo que es:
//   - a una persona se la invita y acepta una sola vez por perfil (se carga una sola vez);
//   - la respuesta se avisa una sola vez por persona: es repetida si llega con el mismo cuerpo que
//     una anterior, o mientras la anterior espera a que alguien la atienda;
//   - un mensaje nuestro (mensaje 1, mensaje 2) puede llegar dos veces con el mismo cuerpo siendo
//     dos mensajes: no se filtra (registra el evento y no despierta a nadie).
// Devuelve el motivo, o null.
async function webhookRepetido(c, clientId, { id, tipo, perfil, prospectoId, cuerpo }) {
  if (tipo === 'invitacion' || tipo === 'conexion') {
    const { rowCount } = await c.query(
      `select 1 from sdr.dripify_evento where client_id = $1 and prospecto_id = $2 and tipo = $3 and perfil = $4 and procesado and id <> $5 limit 1`,
      [clientId, prospectoId, tipo, perfil, id]);
    if (rowCount) return `ya se había registrado la ${tipo === 'invitacion' ? 'invitación' : 'conexión'} de esta persona`;
    // La barrida de actividad pudo haberla anotado antes que el aviso.
    const { rowCount: barrida } = await c.query(
      `select 1 from sdr.evento where client_id = $1 and prospecto_id = $2 and tipo = $3 and datos->>'origen' = 'barrida' limit 1`,
      [clientId, prospectoId, TIPOS_WEBHOOK[tipo]]);
    return barrida ? `la barrida de actividad ya había registrado la ${tipo === 'invitacion' ? 'invitación' : 'conexión'} de esta persona` : null;
  }
  if (tipo === 'mensaje') {
    // El mensaje 1 y el 2 pueden llegar iguales siendo dos, así que no se filtra por cuerpo. Sí se
    // descarta el aviso que llega después de que la barrida ya anotó ese mismo mensaje.
    const { rowCount } = await c.query(
      `select 1 from sdr.evento where client_id = $1 and prospecto_id = $2 and tipo = 'linkedin.mensaje' and datos->>'origen' = 'barrida'
          and at > now() - interval '2 hours' limit 1`, [clientId, prospectoId]);
    return rowCount ? 'la barrida de actividad ya había registrado este mensaje' : null;
  }
  if (tipo === 'respuesta') {
    const { rowCount: igual } = await c.query(
      `select 1 from sdr.dripify_evento where client_id = $1 and prospecto_id = $2 and tipo = 'respuesta' and perfil = $3 and procesado
          and id <> $4 and cuerpo = $5::jsonb limit 1`, [clientId, prospectoId, perfil, id, JSON.stringify(cuerpo ?? {})]);
    if (igual) return 'esta respuesta ya se había recibido';
    const { rowCount: esperando } = await c.query(
      `select 1 from sdr.linkedin_respuesta where client_id = $1 and prospecto_id = $2 and origen = 'webhook' and estado = 'nuevo' limit 1`,
      [clientId, prospectoId]);
    if (esperando) return 'la respuesta anterior de esta persona todavía espera a que la atiendan';
  }
  return null;
}

export async function webhook(clientId, secreto, e, cuerpo) {
  const { rows } = await asOwner((c) => c.query(
    `select perfil, webhook_hash from sdr.dripify_cuenta where client_id = $1 and webhook_hash is not null`, [clientId]));
  const dado = Buffer.from(hashToken(String(secreto ?? '')));
  // Se compara contra todos los perfiles, sin cortar al primero, para no dar pistas por el tiempo.
  let perfil = null;
  for (const r of rows) {
    const esperado = Buffer.from(r.webhook_hash);
    if (esperado.length === dado.length && crypto.timingSafeEqual(dado, esperado)) perfil = r.perfil;
  }
  if (!perfil) throw new GatewayError('not_found', 'Ruta inexistente.', 404);
  const tipo = tipoWebhook(cuerpo, e);
  const urls = urlsDe(cuerpo);
  return asClient(clientId, async (c) => {
    const { rows: ps } = urls.length
      ? await c.query(`select * from sdr.prospecto where client_id = $1 and linkedin_url = any($2) order by actualizado_at desc limit 2`, [clientId, urls])
      : { rows: [] };
    // Con dos personas posibles no se adivina: el evento queda sin atar, para revisar.
    const ambiguo = ps.length > 1;
    const p = ambiguo ? null : (ps[0] ?? null);
    const { rows: ins } = await c.query(
      `insert into sdr.dripify_evento (client_id, tipo, linkedin_url, prospecto_id, cuerpo, perfil) values ($1, $2, $3, $4, $5, $6) returning id`,
      [clientId, tipo, p?.linkedin_url ?? urls[0] ?? null, p?.id ?? null, JSON.stringify(cuerpo ?? {}), perfil]);
    const id = Number(ins[0].id);
    const marcar = (procesado, error = null) => c.query(`update sdr.dripify_evento set procesado = $2, error = $3 where id = $1`, [id, procesado, error]);
    if (!p) {
      await marcar(false, ambiguo ? 'el cuerpo trae URLs de más de un prospecto: no se ata a ninguno'
        : urls.length ? 'ningún prospecto con esa URL de LinkedIn' : 'el cuerpo no trae una URL de LinkedIn');
      return { evento: id, atado: false };
    }
    if (tipo === 'desconocido') { await marcar(false, 'no se sabe qué evento es: agregar ?e=… a la URL del webhook'); return { evento: id, atado: true, tipo }; }
    // Un webhook repetido (un reintento de Dripify) no duplica nada ni vuelve a aparecer como nuevo
    // (docs/35 §7). El evento queda guardado, sin efecto.
    const repetido = await webhookRepetido(c, clientId, { id, tipo, perfil, prospectoId: p.id, cuerpo });
    if (repetido) { await marcar(false, `repetido: ${repetido}`); return { evento: id, atado: true, tipo, repetido: true }; }
    const meta = { bot: 'gateway', tarea: 'dripify', version: await versionActual(c, clientId) };
    const ev = { tipo: TIPOS_WEBHOOK[tipo], canal: 'linkedin', prospecto_id: p.id, ref: `dripify:webhook:${id}`, datos: { dripify_evento: id, perfil } };
    await insertarEvento(c, clientId, ev, meta);
    await aplicarEvento(c, clientId, ev);
    if (tipo === 'respuesta') {
      await c.query(
        `insert into sdr.linkedin_respuesta (client_id, prospecto_id, lead_id, texto, origen, dripify_evento) values ($1, $2, $3, $4, 'webhook', $5)`,
        [clientId, p.id, p.dripify?.lead_id ?? null, textoConversacion(cuerpo), id]);
      await c.query(
        `update sdr.prospecto set proximo_paso = 'leer la respuesta de LinkedIn', proximo_canal = null, proximo_fecha = null,
                dripify = coalesce(dripify, '{}'::jsonb) || jsonb_build_object('ultimo_lead_at', now()), actualizado_at = now()
          where client_id = $1 and id = $2`, [clientId, p.id]);
    }
    await marcar(true);
    return { evento: id, atado: true, tipo };
  });
}

// ---------------------------------------------------------------- lo que espera al bot linkedin

// Conversaciones ya abiertas: Dripify avisa por webhook sólo la primera respuesta, así que las de
// quienes ya respondieron se leen por la API. También completa el texto de las respuestas que
// llegaron por webhook sin él.
export async function revisarConversaciones(clientId, { hasta = Date.now() + 20_000, limite = CONVERSACIONES_POR_VUELTA } = {}) {
  const { rows } = await asClient(clientId, (c) => c.query(
    `select p.* from sdr.prospecto p
      where p.client_id = $1 and p.dripify is not null and p.linkedin_url is not null
        and (p.estado in ('respondio', 'positivo', 'derivo')
             or exists (select 1 from sdr.linkedin_respuesta l where l.client_id = p.client_id and l.prospecto_id = p.id and l.estado = 'nuevo' and l.texto is null))
        and coalesce((p.dripify->>'ultimo_lead_at')::timestamptz, p.ultima_interaccion_at, p.creado_at) > now() - make_interval(days => $2)
        and (p.dripify->>'revisado_at' is null or (p.dripify->>'revisado_at')::timestamptz < now() - make_interval(mins => $3))
      order by (p.dripify->>'revisado_at') nulls first limit $4`, [clientId, DIAS_CONVERSACION, RELEER_MIN, limite]));
  if (!rows.length) return [];
  const conectar = conexiones(clientId);
  const cortados = new Set();
  const out = [];
  for (const p of rows) {
    if (Date.now() > hasta) break;
    const perfil = perfilDe(p);
    if (cortados.has(perfil)) continue;
    try {
      out.push({ prospecto_id: p.id, nuevos: await revisarUna(await conectar(perfil), p) });
    } catch (e) {
      out.push({ prospecto_id: p.id, error: e.message });
      if (['dripify_limite', 'dripify_clave', 'dripify_sin_api', 'dripify_sin_configurar'].includes(e.code)) cortados.add(perfil);
    }
  }
  return out;
}

async function revisarUna(cx, p) {
  const clientId = cx.clientId;
  const marcarRevisado = (extra = {}) => asClient(clientId, (c) => c.query(
    `update sdr.prospecto set dripify = coalesce(dripify, '{}'::jsonb) || $3::jsonb where client_id = $1 and id = $2`,
    [clientId, p.id, JSON.stringify({ revisado_at: new Date().toISOString(), ...extra })]));
  const lead = await leadDe(cx, p);
  if (!lead) { await marcarRevisado(); return 0; }
  const conv = await api(cx, 'GET', `/v1/open-api/leads/${lead}/conversation`, { permitir404: true });
  const { rows: sinTexto } = await asClient(clientId, (c) => c.query(
    `select id from sdr.linkedin_respuesta where client_id = $1 and prospecto_id = $2 and estado = 'nuevo' and texto is null`, [clientId, p.id]));
  const ultimo = p.dripify?.ultimo_lead_at ? new Date(p.dripify.ultimo_lead_at) : null;
  const hayNuevo = conv?.lastMessage?.direction === 'LEAD' && (!ultimo || new Date(conv.lastMessage.createdAt) > ultimo);
  if (!conv || (!hayNuevo && !sinTexto.length)) { await marcarRevisado(); return 0; }
  const msgs = (await api(cx, 'GET', `/v1/open-api/conversations/${encodeURIComponent(conv.conversationId)}/messages`))?.items ?? [];
  // Los mensajes vienen del más nuevo al más viejo. Lo del prospecto después de lo último nuestro.
  const delLead = [];
  for (const m of msgs) {
    if (m.direction !== 'LEAD') break;
    delLead.push(m);
  }
  delLead.reverse();
  return asClient(clientId, async (c) => {
    let nuevos = 0;
    if (sinTexto.length && delLead.length) {
      // Las que llegaron por webhook sin texto: se completan con lo que escribió la persona.
      await c.query(`update sdr.linkedin_respuesta set texto = $3, conversation_id = $4, lead_id = $5, mensaje_id = $6
                      where client_id = $1 and id = $2`,
      [clientId, sinTexto[0].id, delLead.map((m) => m.message).join('\n\n').slice(0, TEXTO_MAX), conv.conversationId, lead, delLead.at(-1).eventId ?? null]);
    } else if (hayNuevo) {
      for (const m of delLead.filter((x) => !ultimo || new Date(x.createdAt) > ultimo)) {
        const { rowCount } = await c.query(
          `insert into sdr.linkedin_respuesta (client_id, prospecto_id, lead_id, conversation_id, mensaje_id, texto, enviado_at, origen)
           values ($1, $2, $3, $4, $5, $6, $7, 'api') on conflict do nothing`,
          [clientId, p.id, lead, conv.conversationId, m.eventId ?? null, String(m.message ?? '').slice(0, TEXTO_MAX), m.createdAt ?? null]);
        nuevos += rowCount;
      }
      if (nuevos) {
        const ev = { tipo: 'respuesta', canal: 'linkedin', prospecto_id: p.id, ref: `dripify:${delLead.at(-1).eventId ?? conv.conversationId}`,
          datos: { mensajes: nuevos, conversacion: conv.conversationId } };
        await insertarEvento(c, clientId, ev, { bot: 'gateway', tarea: 'dripify', version: await versionActual(c, clientId) });
        await aplicarEvento(c, clientId, ev);
        await c.query(`update sdr.prospecto set proximo_paso = 'leer la respuesta de LinkedIn', proximo_canal = null, proximo_fecha = null
                        where client_id = $1 and id = $2`, [clientId, p.id]);
      }
    }
    const nuevoUltimo = delLead.length ? delLead.at(-1).createdAt : conv.lastMessage?.createdAt;
    await c.query(`update sdr.prospecto set dripify = coalesce(dripify, '{}'::jsonb) || $3::jsonb where client_id = $1 and id = $2`,
      [clientId, p.id, JSON.stringify({ revisado_at: new Date().toISOString(),
        ...(conv.lastMessage?.direction === 'LEAD' && nuevoUltimo ? { ultimo_lead_at: nuevoUltimo } : {}) })]);
    return nuevos;
  });
}

function publico(r) {
  return {
    id: Number(r.id), origen: r.origen, texto: r.texto, falta_texto: r.texto === null, perfil: r.p_perfil ?? PRINCIPAL,
    enviado_at: r.enviado_at, recibido_at: r.creado_at,
    prospecto: { id: r.prospecto_id, nombre: r.p_nombre, cargo: r.p_cargo, estado: r.p_estado, linkedin_url: r.p_linkedin },
    cuenta: r.k_nombre ? { nombre: r.k_nombre } : null,
  };
}

export async function pendientes(clientId, limite = 20) {
  return asClient(clientId, async (c) => {
    const { rows } = await c.query(
      `select l.*, p.nombre as p_nombre, p.cargo as p_cargo, p.estado as p_estado, p.linkedin_url as p_linkedin, k.nombre as k_nombre,
              p.dripify->>'perfil' as p_perfil
         from sdr.linkedin_respuesta l join sdr.prospecto p on p.id = l.prospecto_id left join sdr.cuenta k on k.id = p.cuenta_id
        where l.client_id = $1 and l.estado = 'nuevo' order by l.id limit $2`, [clientId, limite]);
    const { rows: n } = await c.query(`select count(*)::int as n from sdr.linkedin_respuesta where client_id = $1 and estado = 'nuevo'`, [clientId]);
    return { pendientes: rows.map(publico), total: n[0].n };
  });
}

export async function atendido(clientId, { ids, resultado, clasificacion }, meta) {
  return asClient(clientId, async (c) => {
    // Sin lo que escribió la persona no hay nada que clasificar (docs/35 §7): no se cierra a ciegas.
    const { rows: sinTexto } = await c.query(
      `select id from sdr.linkedin_respuesta where client_id = $1 and id = any($2) and estado = 'nuevo' and texto is null order by id`, [clientId, ids]);
    if (sinTexto.length) {
      throw new GatewayError('falta_texto_linkedin',
        `${sinTexto.length === 1 ? 'La respuesta' : 'Las respuestas'} ${sinTexto.map((r) => r.id).join(', ')} todavía no ${sinTexto.length === 1 ? 'tiene' : 'tienen'} el texto de lo que escribió la persona: ` +
        'no se puede clasificar. linkedin_revisar lo vuelve a leer de Dripify; si sigue sin texto, avisale al orquestador.', 422, { ids: sinTexto.map((r) => Number(r.id)) });
    }
    const { rows } = await c.query(
      `update sdr.linkedin_respuesta set estado = 'atendido', atendido_at = now(), atendido_por = $3, resultado = $4, clasificacion = $5
        where client_id = $1 and id = any($2) and estado = 'nuevo' returning id, prospecto_id`, [clientId, ids, meta.bot ?? null, resultado, clasificacion ?? null]);
    // Import dinámico: correo.mjs ya importa este módulo.
    await (await import('./correo.mjs')).alClasificar(c, clientId, rows, clasificacion, 'linkedin', meta);
    return { atendidos: rows.map((r) => Number(r.id)), ya_atendidos_o_inexistentes: ids.filter((i) => !rows.some((r) => Number(r.id) === i)) };
  });
}

// ¿El cliente tiene Dripify listo para que el reloj lo use?
export async function clientesConDripify() {
  const { rows } = await asOwner((c) => c.query(
    `select distinct client_id from sdr.dripify_cuenta where activo and api_key_enc is not null and campana_id is not null order by client_id`));
  return rows.map((r) => r.client_id);
}
