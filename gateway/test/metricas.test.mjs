// Métricas por campaña, carnada, canal, perfil y buzón; clasificación de las respuestas; y la cola
// del CRM con el canal, el perfil y el buzón de cada toque (docs/35 §8.2 y §8.4, entrega 7).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../src/store.mjs';
import * as sdr from '../src/sdr/store.mjs';
import { newToken } from '../src/crypto.mjs';
import { startServer } from '../src/server.mjs';
import { metricasVer } from '../src/admin/servicio.mjs';
import { gw, EQUIPO } from './helpers.mjs';

const T = 'met-t';
let server, api;
const tok = {};
const P = {};
const camp = {};
const COR = { bot: 'correo', tarea: 'respuestas' };
const LIN = { bot: 'linkedin', tarea: 'respuestas' };
const ORQ = { bot: 'orquestador', tarea: 'resumen' };
const PRO = { bot: 'senales', tarea: 'contactos' };

async function call(t, op, body = {}) {
  const r = await api.call(t, op, body);
  return { status: r.status, data: r.body.data, error: r.body.error };
}
const ok = async (t, op, body) => {
  const r = await call(t, op, body);
  assert.equal(r.status, 200, `${op}: ${JSON.stringify(r.error)}`);
  return r.data;
};
const sql = (text, params) => store.asOwner((c) => c.query(text, params));
const evento = (tipo, p, canal, datos = {}) => ok(tok.t, 'registro_evento', { tipo, prospecto_id: p.id, canal, datos, ...PRO });

before(async () => {
  server = await startServer(0);
  api = gw(`http://127.0.0.1:${server.address().port}`);
  await store.upsertClient(T, 'Cliente Métricas');
  await sdr.setConfig(T, { calibracion_mails: 0, bots_activos: EQUIPO, zona_horaria: 'America/Chicago' });
  const campana = async (clave, carnada, perfil) => (await sql(
    `insert into sdr.campana (client_id, clave, nombre, tipo, estado, ajustes, cuentas_por_dia, dripify_perfil)
     values ($1, $2, $3, 'prospeccion', 'activa', $4, 5, $5) returning id`, [T, clave, `Campaña ${clave}`, { carnada }, perfil])).rows[0].id;
  camp.lara = await campana('lenders-lara', 'solucion', 'lara');
  camp.toti = await campana('tech-toti', 'capacidad', 'toti');
  camp.otra = await campana('lenders-b', 'solucion', 'lara');
  const { token: t, hash } = newToken();
  await store.createToken(T, 'metricas', hash, ['read', 'send', 'sdr'], null);
  tok.t = t;
  for (const [k, clave] of [['ana', 'lenders-lara'], ['beto', 'lenders-lara'], ['caro', 'tech-toti'], ['dani', 'lenders-b']]) {
    P[k] = (await ok(tok.t, 'registro_guardar_prospecto', { nombre: k, email: `${k}@lender.test`, linkedin_url: `https://www.linkedin.com/in/${k}-met`, campana: clave, ...PRO })).prospecto;
  }
  // Lo que pasó: LinkedIn por dos perfiles, correo por dos buzones, respuestas y un positivo.
  for (const [k, perfil] of [['ana', 'lara'], ['beto', 'lara'], ['caro', 'toti'], ['dani', 'lara']]) {
    await evento('linkedin.cargado', P[k], 'linkedin', { perfil });
    await evento('linkedin.invitacion', P[k], 'linkedin', { perfil });
  }
  await evento('linkedin.conexion', P.ana, 'linkedin', { perfil: 'lara' });
  await evento('linkedin.mensaje', P.ana, 'linkedin', { perfil: 'lara' });
  await evento('mail.enviado', P.beto, 'mail', { buzon: 'Toti.1@crombiedev.test', message_id: '<b1@x>' });
  await evento('mail.enviado', P.caro, 'mail', { buzon: 'toti.2@crombiedev.test', message_id: '<c1@x>' });
  await evento('mail.enviado', P.caro, 'mail', { buzon: 'toti.2@crombiedev.test', message_id: '<c2@x>', respuesta: true });
  // Respuestas: una por LinkedIn (Ana), dos por correo (Beto y Caro).
  await sql(`insert into sdr.linkedin_respuesta (client_id, prospecto_id, texto, origen) values ($1, $2, 'Contame más', 'webhook')`, [T, P.ana.id]);
  await sql(`update sdr.prospecto set dripify = '{"estado":"cargado","perfil":"lara"}'::jsonb where id = $1`, [P.ana.id]);
  await evento('respuesta', P.ana, 'linkedin', { perfil: 'lara' });
  await store.upsertAccount({
    client_id: T, email: 'toti.1@crombiedev.test', display_name: 'Toti', username: 'toti.1@crombiedev.test', secret_enc: 'x',
    imap_host: '127.0.0.1', imap_port: 993, imap_security: 'tls', smtp_host: '127.0.0.1', smtp_port: 465, smtp_security: 'tls',
    timezone: 'America/Chicago', daily_send_cap: 15, append_sent: false,
  });
  const cuenta = (await sql(`select id from mailgw.account where client_id = $1`, [T])).rows[0].id;
  for (const [k, uid] of [['beto', 1], ['caro', 2]]) {
    await sql(`insert into sdr.correo (client_id, account_id, carpeta, uidvalidity, uid, tipo, prospecto_id, texto) values ($1, $2, 'INBOX', '1', $3, 'respuesta', $4, 'x')`, [T, cuenta, uid, P[k].id]);
    await evento('respuesta', P[k], 'mail');
  }
});

after(async () => {
  await new Promise((r) => server.close(r));
  await store.closePool();
});

test('clasificar una respuesta: valores fijos, y lo que implica cada una', async () => {
  // Cada canal lo atiende su bot.
  assert.equal((await call(tok.t, 'linkedin_revisar', { sincronizar: false, ...COR })).error.code, 'no_es_tu_tarea');
  assert.equal((await call(tok.t, 'correo_revisar', { sincronizar: false, ...LIN })).error.code, 'no_es_tu_tarea');
  const li = await ok(tok.t, 'linkedin_revisar', { sincronizar: false, ...LIN });
  const co = await ok(tok.t, 'correo_revisar', { sincronizar: false, ...COR });
  const deBeto = co.pendientes.find((x) => x.prospecto?.id === P.beto.id) ?? co.pendientes[0];
  const deCaro = co.pendientes.find((x) => x.id !== deBeto.id);
  // Un valor que no existe no pasa.
  assert.equal((await call(tok.t, 'correo_atendido', { ids: [deBeto.id], resultado: 'no le interesa', clasificacion: 'quizas', ...COR })).status, 400);
  assert.equal((await call(tok.t, 'correo_atendido', { ids: [deBeto.id], resultado: 'no le interesa', clasificacion: 'no_interesa', ...LIN })).error.code, 'no_es_tu_tarea');
  // «No me interesa»: la persona queda en negativo, sin que el bot tenga que acordarse.
  await ok(tok.t, 'correo_atendido', { ids: [deBeto.id], resultado: 'dijo que no le interesa', clasificacion: 'no_interesa', ...COR });
  // Una baja clasificada queda registrada como baja.
  await ok(tok.t, 'correo_atendido', { ids: [deCaro.id], resultado: 'pidió que no le escriban', clasificacion: 'baja', ...COR });
  const estados = (await sql(`select nombre, estado from sdr.prospecto where client_id = $1 and nombre in ('beto', 'caro') order by nombre`, [T])).rows;
  const quien = new Map((await sql(`select x.id, p.nombre from sdr.correo x join sdr.prospecto p on p.id = x.prospecto_id where x.client_id = $1`, [T])).rows.map((r) => [Number(r.id), r.nombre]));
  const esperado = { [quien.get(deBeto.id)]: 'negativo', [quien.get(deCaro.id)]: 'baja' };
  assert.deepEqual(Object.fromEntries(estados.map((r) => [r.nombre, r.estado])), esperado);
  const bajaDe = quien.get(deCaro.id);
  assert.ok((await sql(`select 1 from sdr.no_contactar where client_id = $1 and valor = $2`, [T, `${bajaDe}@lender.test`])).rowCount, 'la baja entra a No contactar');
  // Un positivo por LinkedIn: clasificarlo no lo cuenta; lo cuenta su evento.
  await ok(tok.t, 'linkedin_atendido', { ids: [li.pendientes[0].id], resultado: 'positivo: respuesta pedida', clasificacion: 'positivo', ...LIN });
  assert.equal((await ok(tok.t, 'registro_resumen', { ...ORQ })).desglose.total.positivos, 0, 'clasificar no suma un positivo');
  await evento('positivo', P.ana, 'linkedin');
});

test('las métricas se abren por campaña, carnada, canal, perfil y buzón', async () => {
  const m = (await ok(tok.t, 'registro_resumen', { ...ORQ })).desglose;
  assert.deepEqual([m.total.cargados, m.total.invitaciones, m.total.aceptaciones, m.total.mensajes, m.total.correos, m.total.respuestas, m.total.positivos], [4, 4, 1, 1, 2, 3, 1]);
  assert.equal(m.total.correos, 2, 'una respuesta nuestra en el hilo no es un correo de la secuencia');
  assert.deepEqual(m.total.respuestas_por_clasificacion, { baja: 1, no_interesa: 1, positivo: 1 });

  const lara = m.por_campana.find((x) => x.campana === 'lenders-lara');
  assert.deepEqual([lara.carnada, lara.perfil, lara.cargados, lara.aceptaciones, lara.positivos], ['solucion', 'lara', 2, 1, 1]);
  // Dos campañas con la misma carnada se suman.
  const solucion = m.por_carnada.find((x) => x.carnada === 'solucion');
  const capacidad = m.por_carnada.find((x) => x.carnada === 'capacidad');
  assert.deepEqual([solucion.cargados, solucion.positivos, capacidad.cargados, capacidad.positivos], [3, 1, 1, 0]);
  assert.deepEqual(m.por_canal.map((x) => [x.canal, x.respuestas, x.positivos]), [['linkedin', 1, 1], ['mail', 2, 0]]);
  assert.deepEqual(m.por_perfil.map((x) => [x.perfil, x.cargados, x.respuestas, x.positivos]), [['lara', 3, 1, 1], ['toti', 1, 0, 0]]);
  assert.deepEqual(m.por_perfil[0].respuestas_por_clasificacion, { positivo: 1 });
  // El buzón, en minúscula, con las respuestas de las personas a las que les escribió.
  assert.deepEqual(m.por_buzon.map((x) => [x.buzon, x.correos, x.respuestas]), [['toti.1@crombiedev.test', 1, 1], ['toti.2@crombiedev.test', 1, 1]]);

  // Una sola campaña, y el panel con su período.
  const sola = (await ok(tok.t, 'registro_resumen', { campana: 'tech-toti', ...ORQ })).desglose;
  assert.deepEqual([sola.total.cargados, sola.por_campana.length], [1, 1]);
  const user = { role: 'bigua_admin', email: 'op@bigua.test', id: '00000000-0000-4000-8000-000000000001' };
  const panel = await metricasVer({ user, params: { client: T }, body: {} });
  assert.equal(panel.total.cargados, 4);
  const viejo = await metricasVer({ user, params: { client: T }, body: { desde: '2020-01-01', hasta: '2020-01-31' } });
  assert.equal(viejo.total.cargados, 0);
  await assert.rejects(metricasVer({ user, params: { client: T }, body: { desde: '2026-02-01', hasta: '2026-01-01' } }), /empieza después/);
});

test('la cola del CRM trae, por persona, el canal, el perfil y el buzón de cada toque y qué respondió', async () => {
  const CRM = { bot: 'guardian_crm', tarea: 'crm' };
  const t = await ok(tok.t, 'trabajo_tomar', { etapa: 'crm', cantidad: 20, ...CRM });
  const ana = t.items.find((x) => x.prospecto.id === P.ana.id);
  assert.equal(ana.perfil_linkedin, 'lara');
  assert.equal(ana.campana, 'lenders-lara');
  assert.ok(ana.prospecto.linkedin_url);
  assert.deepEqual(ana.toques.map((x) => [x.canal, x.tipo, x.perfil]), [
    ['linkedin', 'linkedin.cargado', 'lara'], ['linkedin', 'linkedin.invitacion', 'lara'], ['linkedin', 'linkedin.conexion', 'lara'], ['linkedin', 'linkedin.mensaje', 'lara']]);
  assert.deepEqual(ana.respuestas.map((x) => [x.canal, x.clasificacion]), [['linkedin', 'positivo']]);
  const conMail = t.items.find((x) => x.toques.some((y) => y.canal === 'mail'));
  assert.match(conMail.toques.find((y) => y.canal === 'mail').buzon, /@crombiedev\.test$/);
  // Documentada, sale de la cola hasta que haya una novedad.
  await ok(tok.t, 'trabajo_dejar', { items: [{ id: P.ana.id, etapa: 'documentado', crm_id: 'hs-1' }], ...CRM });
  const otra = await ok(tok.t, 'trabajo_tomar', { etapa: 'crm', cantidad: 20, ...CRM });
  assert.ok(!otra.items.some((x) => x.prospecto.id === P.ana.id));
});
