// Respuestas de LinkedIn sin depender del webhook (docs/35 §22, entrega 3): la barrida de actividad
// por la API de Dripify (invitación con su fecha real, aceptación, mensajes, respuestas y envíos que
// Dripify no pudo hacer), el tope de personas cargadas por día y por perfil, y las respuestas que
// todavía no tienen su texto. Contra un Dripify simulado que sigue la especificación de su Open API.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import * as store from '../src/store.mjs';
import * as sdr from '../src/sdr/store.mjs';
import * as correo from '../src/sdr/correo.mjs';
import * as dripify from '../src/sdr/dripify.mjs';
import { newToken } from '../src/crypto.mjs';
import { startServer } from '../src/server.mjs';
import { gw, EQUIPO } from './helpers.mjs';

const C = 'barrida-c';
const KEY = 'clave-dripify-de-la-barrida-1';
const CAMPANA = 55;
let server, api, base, mock;
let tok;
const P = {};
const REDACTOR = { bot: 'redactor', tarea: 'diaria' };
const LINKEDIN = { bot: 'linkedin', tarea: 'respuestas' };
const hace = (dias) => new Date(Date.now() - dias * 86_400_000).toISOString();

// ---------------------------------------------------------------- Dripify simulado

function dripifyFalso() {
  const s = {
    pedidos: [], leads: new Map(), // publicId → { id, publicId, linkedinProfileUrl, actividad: [], conversacion }
    proximoLead: 700, cargas: [], listarFalla: false,
  };
  const srv = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
    const url = new URL(req.url, 'http://x');
    const p = url.pathname.replace('/v1/open-api', '');
    s.pedidos.push({ method: req.method, path: p });
    const json = (status, b) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(b === undefined ? '' : JSON.stringify(b)); };
    if (req.headers['x-api-key'] !== KEY) return json(401, { status: 401, error: 'Unauthorized', message: 'Invalid API key' });
    const porId = (id) => [...s.leads.values()].find((l) => l.id === Number(id));
    let m;
    if (req.method === 'GET' && p === '/campaigns') return json(200, { items: [{ id: CAMPANA, name: 'Esqueleto', status: 'ACTIVE' }] });
    if (req.method === 'GET' && p === '/custom-lead-fields') return json(200, [{ id: 12, name: 'sdr_mensaje1' }, { id: 13, name: 'sdr_mensaje2' }]);
    if (req.method === 'GET' && /^\/campaigns\/\d+\/statistics$/.test(p)) return json(200, { totalLeads: s.leads.size });
    if (req.method === 'POST' && /^\/campaigns\/\d+\/leads$/.test(p)) {
      for (const l of body.leads) {
        const publicId = l.linkedinUrl.split('/in/')[1];
        s.leads.set(publicId, { id: s.proximoLead++, publicId, linkedinProfileUrl: `https://www.linkedin.com/in/${publicId}/`, actividad: [], conversacion: null });
      }
      s.cargas.push(body);
      return json(200, { leadList: { id: 900 + s.cargas.length, name: body.name }, acceptedCount: body.leads.length, duplicateCount: 0 });
    }
    // La lista de personas de la campaña, cada una con su última acción.
    if (req.method === 'GET' && p === '/leads') {
      if (s.listarFalla) return json(500, { status: 500, error: 'Internal', message: 'caído' });
      assert.equal(url.searchParams.get('campaignId'), String(CAMPANA));
      return json(200, { items: [...s.leads.values()].map((l) => ({
        id: l.id, publicId: l.publicId, linkedinProfileUrl: l.linkedinProfileUrl,
        ...(l.actividad.length ? { lastAction: { sequenceEventType: l.actividad.at(-1).sequenceEventType, createdAt: l.actividad.at(-1).createdAt } } : {}),
      })) });
    }
    // El historial de una persona, del más nuevo al más viejo.
    if (req.method === 'GET' && (m = /^\/leads\/(\d+)\/activity$/.exec(p))) {
      const l = porId(m[1]);
      return json(200, { items: [...l.actividad].reverse().map((e) => ({ leadInUserId: l.id, campaignId: CAMPANA, ...e })) });
    }
    if (req.method === 'POST' && p === '/leads/search') {
      const l = s.leads.get(String(body.linkedinUrl).split('/in/')[1]?.replace(/\/$/, ''));
      return json(200, l ? [{ id: l.id, publicId: l.publicId, linkedinProfileUrl: l.linkedinProfileUrl }] : []);
    }
    if (req.method === 'GET' && (m = /^\/leads\/(\d+)\/conversation$/.exec(p))) {
      const conv = porId(m[1])?.conversacion;
      if (!conv) return json(404, { status: 404, error: 'Not Found', message: 'No conversation' });
      const ultimo = conv.mensajes.at(-1);
      return json(200, { conversationId: conv.id, unreadCount: 1, lastMessage: { direction: ultimo.direction, createdAt: ultimo.createdAt } });
    }
    if (req.method === 'GET' && (m = /^\/conversations\/([^/]+)\/messages$/.exec(p))) {
      const conv = [...s.leads.values()].map((l) => l.conversacion).find((x) => x?.id === decodeURIComponent(m[1]));
      return json(200, { items: [...conv.mensajes].reverse() });
    }
    if (/^\/leads\/\d+\/blacklist$/.test(p)) return json(204);
    return json(404, { status: 404, error: 'Not Found', message: `sin ruta ${req.method} ${p}` });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ s, srv, url: `http://127.0.0.1:${srv.address().port}` })));
}

// ---------------------------------------------------------------- ayudas

async function call(op, body = {}) {
  const r = await api.call(tok, op, body);
  return { status: r.status, data: r.body.data, error: r.body.error };
}
const ok = async (op, body) => {
  const r = await call(op, body);
  assert.equal(r.status, 200, `${op}: ${JSON.stringify(r.error)}`);
  return r.data;
};
const sql = (text, params) => store.asOwner((c) => c.query(text, params));
const guardar = async (k) => (await ok('mensaje_guardar', { prospecto_id: P[k].id, paso: 'linkedin',
  linkedin: { mensaje1: `Gracias por aceptar, ${P[k].nombre}. ¿Te cuento cómo trabajamos?`, mensaje2: `${P[k].nombre}, retomo por si quedó perdido.` }, ...REDACTOR })).mensaje;
const cargar = (mensajes, clave) => call('dripify_cargar', {
  prospectos: mensajes.map((m) => ({ prospecto_id: m.prospecto_id, mensaje_id: m.id })), idempotency_key: clave, bot: 'linkedin', tarea: 'carga' });
const lead = (k) => mock.s.leads.get(`${k}-barrida`);
const pasa = (k, tipo, cuando, error) => lead(k).actividad.push({ sequenceEventType: tipo, createdAt: cuando, ...(error ? { error } : {}) });
const eventos = async (k) => (await sql(
  `select tipo, datos, bot from sdr.evento where client_id = $1 and prospecto_id = $2 and tipo like 'linkedin.%' or (client_id = $1 and prospecto_id = $2 and tipo in ('respuesta', 'nota')) order by id`,
  [C, P[k].id])).rows;
const barrer = () => dripify.barrerActividad(C, { forzar: true });

before(async () => {
  mock = await dripifyFalso();
  process.env.MAILGW_DRIPIFY_URL = mock.url;
  server = await startServer(0);
  base = `http://127.0.0.1:${server.address().port}`;
  api = gw(base);
  await store.upsertClient(C, 'Cliente Barrida');
  await sdr.setConfig(C, { calibracion_mails: 0, bots_activos: EQUIPO });
  const { token: t, hash } = newToken();
  await store.createToken(C, 'barrida', hash, ['sdr'], null);
  tok = t;
  await dripify.configurar(C, { api_key: KEY, campana_id: CAMPANA, sin_nota: true });
  for (const k of ['ana', 'beto', 'caro', 'dani']) {
    P[k] = (await ok('registro_guardar_prospecto', { nombre: k[0].toUpperCase() + k.slice(1), linkedin_url: `https://www.linkedin.com/in/${k}-barrida`, bot: 'senales' })).prospecto;
  }
});

after(async () => {
  await new Promise((r) => server.close(r));
  await new Promise((r) => mock.srv.close(r));
  delete process.env.MAILGW_DRIPIFY_URL;
  await store.closePool();
});

// ---------------------------------------------------------------- pruebas

test('tope de carga por perfil: mensaje_pendientes trae los que entran y dripify_cargar rechaza los de más', async () => {
  const m = {};
  for (const k of ['ana', 'beto', 'caro']) m[k] = await guardar(k);
  await dripify.configurar(C, { tope_carga_dia: 2 });
  const pend = await ok('mensaje_pendientes', { canal: 'linkedin', bot: 'linkedin' });
  assert.equal(pend.mensajes.length, 2, 'sólo los que entran hoy');
  assert.equal(pend.total_listos, 3);
  assert.deepEqual(Object.values(pend.esperan), [1]);
  assert.match(Object.keys(pend.esperan)[0], /ya cargó sus 2 personas de hoy/);

  const demas = await cargar([m.ana, m.beto, m.caro], 'barrida-carga-de-mas');
  assert.equal(demas.status, 409);
  assert.equal(demas.error.code, 'tope_carga');
  assert.match(demas.error.message, /entran 2 más/);
  assert.equal(mock.s.cargas.length, 0, 'no se cargó a nadie');

  const r = await cargar([m.ana, m.beto], 'barrida-carga-0001');
  assert.equal(r.status, 200, JSON.stringify(r.error));
  const e = await ok('dripify_estado', { bot: 'orquestador' });
  assert.deepEqual(e.carga, { tope: 2, hoy: 2, quedan: 0 });
  const otra = await cargar([m.caro], 'barrida-carga-0002');
  assert.equal(otra.error.code, 'tope_carga');
  assert.match(otra.error.message, /no entra nadie más/);
  assert.equal((await ok('mensaje_pendientes', { canal: 'linkedin', bot: 'linkedin' })).mensajes.length, 0);

  // Sin tope, entra.
  await dripify.configurar(C, { tope_carga_dia: null });
  assert.equal((await cargar([m.caro], 'barrida-carga-0002')).status, 200);
  assert.equal((await ok('dripify_estado', { bot: 'orquestador' })).carga.tope, null);
});

test('barrida: la invitación queda con su fecha real, y una segunda pasada no la repite', async () => {
  // Nadie hizo nada todavía: no hay nada que anotar.
  let r = await barrer();
  assert.deepEqual(r.map((x) => [x.perfil, x.personas, x.revisadas, x.novedades]), [['principal', 3, 0, 0]], JSON.stringify(r));

  const cuando = hace(3);
  pasa('ana', 'CONNECT_SENT', cuando);
  r = await barrer();
  assert.equal(r[0].novedades, 1);
  let ev = await eventos('ana');
  const inv = ev.find((e) => e.tipo === 'linkedin.invitacion');
  assert.equal(inv.datos.en_dripify, cuando);
  assert.equal(inv.datos.origen, 'barrida');
  assert.equal(inv.bot, 'gateway');

  // Sin nada nuevo en Dripify no se pide el historial ni se anota nada.
  const antes = mock.s.pedidos.length;
  r = await barrer();
  assert.equal(r[0].novedades, 0);
  assert.equal(mock.s.pedidos.slice(antes).filter((x) => /\/activity$/.test(x.path)).length, 0);
  assert.equal((await eventos('ana')).filter((e) => e.tipo === 'linkedin.invitacion').length, 1);

  // El aviso del webhook que llega después tampoco la duplica.
  const { ruta } = await dripify.generarWebhook(C);
  const res = await fetch(`${base}${ruta}?e=invitacion`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ lead: { linkedinProfileUrl: 'https://www.linkedin.com/in/ana-barrida' } }) });
  assert.equal((await res.json()).data.repetido, true);
  ev = await eventos('ana');
  assert.equal(ev.filter((e) => e.tipo === 'linkedin.invitacion').length, 1);
});

test('barrida: el plazo para pasar a correo corre desde la invitación real, no desde que el gateway se enteró', async () => {
  await sql(`update sdr.campana set ajustes = ajustes || '{"secuencia_canales":"linkedin_primero","dias_sin_aceptar":7}'::jsonb where client_id = $1 and clave = 'principal'`, [C]);
  await sql(`update sdr.prospecto set canal_activo = 'linkedin', canal_desde = now() where client_id = $1 and id = any($2)`, [C, [P.ana.id, P.beto.id]]);
  try {
    // Beto: Dripify lo invitó hace 8 días y el gateway se entera recién ahora. Ana, hace 3.
    pasa('beto', 'CONNECT_SENT', hace(8));
    await barrer();
    const secuencia = await import('../src/sdr/secuencia.mjs');
    await secuencia.avanzar(C);
    const { rows } = await sql(`select nombre, dripify->'freno' as freno from sdr.prospecto where client_id = $1 and id = any($2) order by nombre`, [C, [P.ana.id, P.beto.id]]);
    assert.equal(rows.find((x) => x.nombre === 'Ana').freno, null, 'a Ana le quedan días');
    assert.equal(rows.find((x) => x.nombre === 'Beto').freno.pase, true, 'a Beto se le venció el plazo');
  } finally {
    await sql(`update sdr.campana set ajustes = ajustes - 'secuencia_canales' - 'dias_sin_aceptar' where client_id = $1 and clave = 'principal'`, [C]);
    await sql(`update sdr.prospecto set dripify = dripify - 'freno' where client_id = $1 and id = $2`, [C, P.beto.id]);
    await sql(`update sdr.prospecto set canal_activo = null where client_id = $1 and id = any($2)`, [C, [P.ana.id, P.beto.id]]);
  }
});

test('barrida: aceptación, mensaje de la secuencia y respuesta, sin que avise el webhook', async () => {
  pasa('ana', 'INVITE_ACCEPTED', hace(2));
  pasa('ana', 'MESSAGE_SENT', hace(1.9));
  await barrer();
  let ev = (await eventos('ana')).map((e) => e.tipo);
  assert.deepEqual(ev.filter((t) => t !== 'linkedin.cargado'), ['linkedin.invitacion', 'linkedin.conexion', 'linkedin.mensaje']);

  // Ana contesta: Dripify lo anota en su historial y la conversación trae el texto.
  const cuando = hace(0.01);
  pasa('ana', 'MESSAGE_RESPONDED', cuando);
  lead('ana').conversacion = { id: 'conv-ana', mensajes: [
    { eventId: 'm1', direction: 'SENDER', message: 'Gracias por aceptar, Ana.', createdAt: hace(1.9) },
    { eventId: 'm2', direction: 'LEAD', message: 'Hola, me interesa. ¿Tenés un rato el jueves?', createdAt: cuando },
  ] };
  const r = await barrer();
  assert.equal(r[0].novedades, 1);
  const pend = await ok('linkedin_revisar', { sincronizar: false, ...LINKEDIN });
  assert.equal(pend.pendientes.length, 1);
  assert.equal(pend.pendientes[0].texto, 'Hola, me interesa. ¿Tenés un rato el jueves?');
  assert.equal(pend.pendientes[0].falta_texto, false);
  assert.equal(pend.pendientes[0].perfil, 'principal');
  assert.equal(pend.pendientes[0].origen, 'api');
  const h = await ok('registro_historia', { prospecto_id: P.ana.id });
  assert.equal(h.prospecto.estado, 'respondio');
  assert.equal(h.prospecto.proximo_paso, 'leer la respuesta de LinkedIn');

  // Otra pasada no crea otra respuesta ni repite el mensaje.
  await barrer();
  assert.equal((await ok('linkedin_revisar', { sincronizar: false, ...LINKEDIN })).total, 1);
  ev = (await eventos('ana')).map((e) => e.tipo);
  assert.equal(ev.filter((t) => t === 'linkedin.mensaje').length, 1);
  assert.equal(ev.filter((t) => t === 'respuesta').length, 1);
  await ok('linkedin_atendido', { ids: [pend.pendientes[0].id], resultado: 'pide reunión: respuesta para aprobar', clasificacion: 'pregunta', ...LINKEDIN });
});

test('barrida: lo que Dripify no pudo mandar queda en la historia y le llega al orquestador, una vez', async () => {
  pasa('caro', 'CONNECT_ERROR', hace(0.5), 'OUT_OF_CONNECTIONS');
  // Que no mande porque la persona respondió no es una falla.
  pasa('caro', 'MESSAGE_ERROR', hace(0.4), 'LEAD_REPLIED');
  await barrer();
  const notas = (await eventos('caro')).filter((e) => e.tipo === 'nota');
  assert.equal(notas.length, 1);
  assert.deepEqual([notas[0].datos.accion, notas[0].datos.error], ['CONNECT_ERROR', 'OUT_OF_CONNECTIONS']);
  const pend = await ok('registro_pendientes', { bot: 'orquestador' });
  const pedido = pend.pedidos.filter((x) => x.prospecto_id === P.caro.id);
  assert.equal(pedido.length, 1);
  assert.match(pedido[0].que, /Dripify no pudo mandar la invitación/);
  assert.match(pedido[0].por_que, /se quedó sin invitaciones/);
  assert.equal(pedido[0].de_bot, 'gateway');

  await barrer();
  assert.equal((await ok('registro_pendientes', { bot: 'orquestador' })).pedidos.filter((x) => x.prospecto_id === P.caro.id).length, 1, 'no se repite');
});

test('barrida: cada media hora por perfil, desde el reloj; un Dripify caído no corta lo demás', async () => {
  await sql(`update sdr.dripify_cuenta set barrida_at = now() where client_id = $1`, [C]);
  assert.deepEqual(await dripify.barrerActividad(C), [], 'recién barrido: no toca');
  await sql(`update sdr.dripify_cuenta set barrida_at = now() - interval '31 minutes' where client_id = $1`, [C]);
  mock.s.listarFalla = true;
  const t = await correo.tick({ fetchImpl: async () => ({ ok: true, status: 200 }) });
  const mio = t.linkedin.find((x) => x.cliente === C);
  assert.match(mio.actividad[0].error, /Dripify/);
  mock.s.listarFalla = false;
  const { rows } = await sql(`select barrida_at < now() - interval '30 minutes' as pendiente from sdr.dripify_cuenta where client_id = $1`, [C]);
  assert.equal(rows[0].pendiente, true, 'si falló, se reintenta en la próxima vuelta');
  assert.equal((await dripify.barrerActividad(C))[0].completa, true);
});

test('una respuesta sin texto no se cierra, y el resumen avisa cuando lleva más de cuatro horas hábiles', async () => {
  // Dani responde y el aviso llega sin texto; Dripify todavía no deja leer la conversación.
  const m = await guardar('dani');
  assert.equal((await cargar([m], 'barrida-carga-0003')).status, 200);
  const { ruta } = await dripify.generarWebhook(C);
  const res = await fetch(`${base}${ruta}?e=respuesta`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ lead: { linkedinProfileUrl: 'https://www.linkedin.com/in/dani-barrida' } }) });
  assert.equal(res.status, 200);
  const pend = await ok('linkedin_revisar', LINKEDIN);
  const item = pend.pendientes.find((x) => x.prospecto.id === P.dani.id);
  assert.equal(item.falta_texto, true);
  assert.equal(item.texto, null);

  const cerrar = await call('linkedin_atendido', { ids: [item.id], resultado: 'no interesa', clasificacion: 'no_interesa', ...LINKEDIN });
  assert.equal(cerrar.status, 422);
  assert.equal(cerrar.error.code, 'falta_texto_linkedin');
  assert.equal((await ok('registro_historia', { prospecto_id: P.dani.id })).prospecto.estado, 'respondio', 'no se la clasificó a ciegas');

  // Recién llegada, no es un aviso; después de más de cuatro horas hábiles, sí.
  assert.equal((await ok('registro_agenda', { bot: 'orquestador' })).linkedin_sin_texto, undefined);
  await sql(`update sdr.linkedin_respuesta set creado_at = now() - interval '10 days' where client_id = $1 and id = $2`, [C, item.id]);
  assert.equal((await ok('registro_agenda', { bot: 'orquestador' })).linkedin_sin_texto, 1);

  // Cuando Dripify deja leerla, el gateway completa el texto y se puede cerrar.
  lead('dani').conversacion = { id: 'conv-dani', mensajes: [{ eventId: 'd1', direction: 'LEAD', message: 'No por ahora, gracias.', createdAt: new Date().toISOString() }] };
  await sql(`update sdr.prospecto set dripify = dripify - 'revisado_at' where client_id = $1 and id = $2`, [C, P.dani.id]);
  const otra = await ok('linkedin_revisar', LINKEDIN);
  const lleno = otra.pendientes.find((x) => x.id === item.id);
  assert.equal(lleno.texto, 'No por ahora, gracias.');
  assert.equal(lleno.falta_texto, false);
  await ok('linkedin_atendido', { ids: [item.id], resultado: 'no interesa', clasificacion: 'no_interesa', ...LINKEDIN });
  assert.equal((await ok('registro_agenda', { bot: 'orquestador' })).linkedin_sin_texto, undefined);
});

test('horas hábiles: de lunes a viernes, de 9 a 18, en la zona del cliente', () => {
  const tz = 'America/Argentina/Buenos_Aires';
  // Viernes 4/12/2026 a las 17:00 → lunes 7/12 a las 11:00 (hora de Buenos Aires, UTC-3): 1 + 2 horas.
  assert.equal(sdr.horasHabiles('2026-12-04T20:00:00Z', '2026-12-07T14:00:00Z', tz), 3);
  assert.equal(sdr.horasHabiles('2026-12-05T12:00:00Z', '2026-12-06T22:00:00Z', tz), 0, 'el fin de semana no cuenta');
  assert.equal(sdr.horasHabiles('2026-12-07T12:00:00Z', '2026-12-07T16:00:00Z', tz), 4);
});
