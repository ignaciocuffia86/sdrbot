// Mensajes que escribe un bot y envía otro (docs/35 §6, entrega 2): el redactor guarda, la
// calibración aprueba, linkedin carga y correo envía exactamente lo guardado; la etapa con_textos,
// los permisos por bot y la idempotencia por mensaje. Contra la base local, un SMTP de prueba y un
// Dripify simulado.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import * as store from '../src/store.mjs';
import * as sdr from '../src/sdr/store.mjs';
import * as dripify from '../src/sdr/dripify.mjs';
import { newToken, aadFor, encryptSecret } from '../src/crypto.mjs';
import { startServer } from '../src/server.mjs';
import { campanaMensajesVer } from '../src/admin/servicio.mjs';
import * as secuencia from '../src/sdr/secuencia.mjs';
import { startSmtp, gw, EQUIPO, HOST, PORTS, USERS } from './helpers.mjs';

const M = 'msj-m';
const V = 'msj-v';
const BUZON = 'carla@cliente.test';
const KEY = 'clave-dripify-de-mensajes-1';
const CAMPANA = 55;
let server, api, smtp, mock, principal;
const tok = {};
const P = {};
const X = {};
const SENALES = { bot: 'senales', tarea: 'contactos' };
const REDACTOR = { bot: 'redactor', tarea: 'diaria' };
const LINKEDIN = { bot: 'linkedin', tarea: 'carga' };
const CORREO = { bot: 'correo', tarea: 'envios' };

function dripifyFalso() {
  const s = { cargas: [] };
  const srv = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
    const p = new URL(req.url, 'http://x').pathname.replace('/v1/open-api', '');
    const json = (status, b) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
    if (req.headers['x-api-key'] !== KEY) return json(401, { status: 401, message: 'Invalid API key' });
    if (req.method === 'GET' && p === '/campaigns') return json(200, { items: [{ id: CAMPANA, name: 'Esqueleto', status: 'ACTIVE' }], limit: 100 });
    if (req.method === 'GET' && p === '/custom-lead-fields') return json(200, [{ id: 22, name: 'sdr_mensaje1' }, { id: 23, name: 'sdr_mensaje2' }]);
    if (req.method === 'POST' && p === `/campaigns/${CAMPANA}/leads`) {
      s.cargas.push(body);
      return json(200, { leadList: { id: 900 + s.cargas.length, name: body.name }, acceptedCount: body.leads.length, duplicateCount: 0 });
    }
    return json(404, { status: 404, message: `sin ruta ${req.method} ${p}` });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ s, srv, url: `http://127.0.0.1:${srv.address().port}` })));
}

async function token(client) {
  const { token: t, hash } = newToken();
  await store.createToken(client, 'mensajes', hash, ['read', 'send', 'sdr'], null);
  return t;
}
async function call(t, op, body = {}) {
  const r = await api.call(t, op, body);
  return { status: r.status, data: r.body.data, error: r.body.error };
}
const ok = async (t, op, body) => {
  const r = await call(t, op, body);
  assert.equal(r.status, 200, `${op}: ${JSON.stringify(r.error)}`);
  return r.data;
};
const falla = async (t, op, body, code) => {
  const r = await call(t, op, body);
  assert.equal(r.error?.code, code, `${op}: se esperaba ${code} y vino ${JSON.stringify(r.error ?? r.data)}`);
  return r.error;
};
const sql = (text, params) => store.asOwner((c) => c.query(text, params));
const mensaje = async (id) => (await sql(`select * from sdr.mensaje where id = $1`, [id])).rows[0];
const li = (n) => ({ mensaje1: `Gracias por conectar, ${n}. ¿Cómo manejan hoy la integración con el core?`, mensaje2: `${n}, retomo por si quedó perdido.` });

before(async () => {
  mock = await dripifyFalso();
  process.env.MAILGW_DRIPIFY_URL = mock.url;
  smtp = await startSmtp();
  server = await startServer(0);
  api = gw(`http://127.0.0.1:${server.address().port}`);
  await store.upsertClient(M, 'Cliente Mensajes');
  await store.upsertClient(V, 'Otro cliente');
  await store.upsertAccount({
    client_id: M, email: BUZON, display_name: 'Carla', username: BUZON,
    secret_enc: encryptSecret(USERS[BUZON], aadFor(M, BUZON)),
    imap_host: HOST, imap_port: PORTS.imaps, imap_security: 'tls',
    smtp_host: HOST, smtp_port: PORTS.smtps, smtp_security: 'tls',
    timezone: 'America/Chicago', daily_send_cap: 15, append_sent: false,
  });
  // El equipo de docs/35, con dos mensajes de calibración.
  await sdr.setConfig(M, { calibracion_mails: 2, bots_activos: ['orquestador', 'senales', 'redactor', 'linkedin', 'correo'] });
  await sdr.setConfig(V, { calibracion_mails: 0, bots_activos: EQUIPO });
  principal = (await sql(`select sdr.campana_principal($1) as id`, [M])).rows[0].id;
  await sql(`update sdr.campana set estado = 'activa', cuentas_por_dia = 5,
                    ajustes = ajustes || '{"origen_cuentas":"apify","origen_detalle":"actor de empleos"}'::jsonb where id = $1`, [principal]);
  await sql(`insert into sdr.campana_buzon (client_id, campana_id, account_id)
             select $1, $2, id from mailgw.account where client_id = $1 on conflict do nothing`, [M, principal]);
  await dripify.configurar(M, { api_key: KEY, campana_id: CAMPANA, sin_nota: true });
  tok.m = await token(M);
  tok.v = await token(V);

  // senales deja una cuenta con tres personas: dos con LinkedIn y una sólo con mail.
  X.cuenta = (await ok(tok.m, 'registro_guardar_cuenta', { nombre: 'Lender Uno', dominio: 'lender-uno.test', etapa: 'candidata',
    tesis: 'Busca un integrador para su core de préstamos.', fuente_detalle: 'empleos', ...SENALES })).cuenta;
  const tomadas = await ok(tok.m, 'trabajo_tomar', { etapa: 'candidata', ...SENALES });
  assert.equal(tomadas.items.length, 1);
  for (const [k, nombre, url, email] of [['ana', 'Ana', 'ana-lender', 'ana@lender-uno.test'], ['caro', 'Caro', 'caro-lender', null], ['beto', 'Beto', null, 'beto@lender-uno.test']]) {
    P[k] = (await ok(tok.m, 'registro_guardar_prospecto', { nombre, cuenta_id: X.cuenta.id, ...(email ? { email } : {}),
      ...(url ? { linkedin_url: `https://www.linkedin.com/in/${url}` } : {}), ...SENALES })).prospecto;
  }
  await ok(tok.m, 'trabajo_dejar', { items: [{ id: X.cuenta.id, etapa: 'con_contactos' }], ...SENALES });
});

after(async () => {
  await new Promise((r) => server.close(r));
  await new Promise((r) => mock.srv.close(r));
  await smtp.close();
  delete process.env.MAILGW_DRIPIFY_URL;
  await store.closePool();
});

test('el redactor guarda los textos: controles, calibración y la etapa con_textos', async () => {
  const t = await ok(tok.m, 'trabajo_tomar', { etapa: 'con_contactos', ...REDACTOR });
  assert.equal(t.items[0].personas.length, 3);

  // Sólo el redactor guarda; y lo que no pasa, se rechaza acá, donde se puede corregir.
  await falla(tok.m, 'mensaje_guardar', { prospecto_id: P.ana.id, paso: 'linkedin', linkedin: li('Ana'), ...CORREO }, 'no_es_tu_tarea');
  await falla(tok.m, 'mensaje_guardar', { prospecto_id: P.ana.id, paso: 'linkedin', linkedin: { ...li('Ana'), nota: 'Hola Ana' }, ...REDACTOR }, 'texto_invalido');
  await falla(tok.m, 'mensaje_guardar', { prospecto_id: P.ana.id, paso: 'linkedin', linkedin: { mensaje1: 'Hola {{nombre}}', mensaje2: 'x' }, ...REDACTOR }, 'texto_invalido');
  await falla(tok.m, 'mensaje_guardar', { prospecto_id: P.beto.id, paso: 'linkedin', linkedin: li('Beto'), ...REDACTOR }, 'sin_canal');
  await falla(tok.m, 'mensaje_guardar', { prospecto_id: P.caro.id, paso: 'mail-1', asunto: 'Hola', texto: 'Hola Caro', ...REDACTOR }, 'sin_canal');
  await falla(tok.m, 'mensaje_guardar', { prospecto_id: P.beto.id, paso: 'mail-1', asunto: 'Una idea', texto: 'Mirá https://no-permitido.test/x', ...REDACTOR }, 'link_no_permitido');

  // En calibración (2), los dos primeros nacen con su aprobación; el tercero ya no la necesita.
  const ana = await ok(tok.m, 'mensaje_guardar', { prospecto_id: P.ana.id, paso: 'linkedin', linkedin: li('Ana'), ...REDACTOR });
  assert.equal(ana.mensaje.estado, 'para_aprobar');
  assert.ok(ana.mensaje.aprobacion_id);
  const caro = await ok(tok.m, 'mensaje_guardar', { prospecto_id: P.caro.id, paso: 'linkedin', linkedin: li('Caro'), ...REDACTOR });
  assert.equal(caro.mensaje.estado, 'para_aprobar');
  const beto = await ok(tok.m, 'mensaje_guardar', { prospecto_id: P.beto.id, paso: 'mail-1', asunto: 'Una idea para Lender Uno',
    texto: 'Hola Beto,\n\nVi que buscan un integrador. ¿Lo conversamos?', ...REDACTOR });
  assert.equal(beto.mensaje.estado, 'listo', 'las dos aprobaciones en camino alcanzan para la calibración');
  Object.assign(X, { ana: ana.mensaje, caro: caro.mensaje, beto: beto.mensaje });

  // El mismo texto otra vez no duplica; otro texto no pisa al que está en curso.
  const otraVez = await ok(tok.m, 'mensaje_guardar', { prospecto_id: P.ana.id, paso: 'linkedin', linkedin: li('Ana'), ...REDACTOR });
  assert.equal(otraVez.repetido, true);
  assert.equal(otraVez.mensaje.id, X.ana.id);
  await falla(tok.m, 'mensaje_guardar', { prospecto_id: P.ana.id, paso: 'linkedin', linkedin: li('Anita'), ...REDACTOR }, 'mensaje_ya_guardado');

  // La cuenta no pasa a «en_contacto» de la mano del redactor: queda con textos.
  assert.equal((await call(tok.m, 'trabajo_dejar', { items: [{ id: X.cuenta.id, etapa: 'en_contacto' }], ...REDACTOR })).status, 400);
  assert.equal((await sql(`select etapa from sdr.cuenta where id = $1`, [X.cuenta.id])).rows[0].etapa, 'con_contactos');
  const bien = await ok(tok.m, 'trabajo_dejar', { items: [{ id: X.cuenta.id, etapa: 'con_textos' }], ...REDACTOR });
  assert.equal(bien.resultados[0].etapa, 'con_textos');
  const colas = await ok(tok.m, 'trabajo_colas', { bot: 'orquestador', tarea: 'diaria' });
  assert.equal(colas.campanas[0].con_textos, 1);
  assert.deepEqual(colas.campanas[0].mensajes, { para_aprobar: { mail: 0, linkedin: 2 }, listos: { mail: 1, linkedin: 0 } });
  assert.equal(colas.campanas[0].etapas.con_contactos.hechas_hoy, 1, 'dejar la cuenta con textos cuenta para el cupo del redactor');
});

test('nada sale sin aprobar, y cada canal es de su bot', async () => {
  // Lo que espera su aprobación no aparece; lo que no la tiene espera a que termine la calibración.
  const l = await ok(tok.m, 'mensaje_pendientes', { canal: 'linkedin', ...LINKEDIN });
  assert.equal(l.mensajes.length, 0);
  const c = await ok(tok.m, 'mensaje_pendientes', { canal: 'mail', ...CORREO });
  assert.equal(c.mensajes.length, 0);
  assert.equal(Object.values(c.esperan)[0], 1);
  assert.match(Object.keys(c.esperan)[0], /calibración/);
  await falla(tok.m, 'mensaje_pendientes', { canal: 'mail', ...LINKEDIN }, 'no_es_tu_tarea');
  await falla(tok.m, 'mensaje_pendientes', { canal: 'linkedin', ...REDACTOR }, 'no_es_tu_tarea');

  // Cargar o enviar lo que no está listo, o desde otro bot, no pasa.
  await falla(tok.m, 'dripify_cargar', { prospectos: [{ prospecto_id: P.ana.id, mensaje_id: X.ana.id }], idempotency_key: 'carga-redactor', ...REDACTOR }, 'no_es_tu_tarea');
  const sinAprobar = await falla(tok.m, 'dripify_cargar', { prospectos: [{ prospecto_id: P.ana.id, mensaje_id: X.ana.id }], idempotency_key: 'carga-temprana', ...LINKEDIN }, 'dripify_carga_rechazada');
  assert.match(JSON.stringify(sinAprobar), /espera su aprobación/);
  // Una carga lleva sólo a quién y qué mensaje: los textos escritos a mano no entran, con o sin mensaje_id.
  await falla(tok.m, 'dripify_cargar', { prospectos: [{ prospecto_id: P.ana.id, ...li('Ana') }], idempotency_key: 'carga-a-mano', ...LINKEDIN }, 'invalid_request');
  await falla(tok.m, 'dripify_cargar', { prospectos: [{ prospecto_id: P.ana.id }], idempotency_key: 'carga-sin-mensaje', ...LINKEDIN }, 'invalid_request');
  await falla(tok.m, 'dripify_cargar', { prospectos: [{ prospecto_id: P.ana.id, mensaje_id: X.ana.id, ...li('Ana') }], idempotency_key: 'carga-con-texto', ...LINKEDIN }, 'invalid_request');
  // Ni el mensaje de otra persona, ni un mail por LinkedIn.
  const deOtra = await falla(tok.m, 'dripify_cargar', { prospectos: [{ prospecto_id: P.caro.id, mensaje_id: X.ana.id }], idempotency_key: 'carga-de-otra', ...LINKEDIN }, 'dripify_carga_rechazada');
  assert.match(JSON.stringify(deOtra), /de otra persona/);
  const unMail = await falla(tok.m, 'dripify_cargar', { prospectos: [{ prospecto_id: P.beto.id, mensaje_id: X.beto.id }], idempotency_key: 'carga-un-mail', ...LINKEDIN }, 'dripify_carga_rechazada');
  assert.match(JSON.stringify(unMail), /es un mail/);
  await falla(tok.m, 'send', { mailbox: BUZON, mensaje_id: X.ana.id, idempotency_key: 'ana-por-mail', ...CORREO }, 'mensaje_no_listo');
  await falla(tok.m, 'send', { mailbox: BUZON, mensaje_id: X.beto.id, idempotency_key: 'beto-por-redactor', ...REDACTOR }, 'no_es_tu_tarea');
  await falla(tok.m, 'send', { mailbox: BUZON, to: 'beto@lender-uno.test', subject: 'Otra cosa', text: 'Texto del bot', idempotency_key: 'beto-a-mano', ...CORREO }, 'mensaje_requerido');
  await falla(tok.m, 'send', { mailbox: BUZON, mensaje_id: X.beto.id, text: 'Otro texto', idempotency_key: 'beto-con-texto', ...CORREO }, 'invalid_request');
  // La campaña sigue en calibración y este mail no tiene aprobación.
  await falla(tok.m, 'send', { mailbox: BUZON, mensaje_id: X.beto.id, idempotency_key: 'beto-temprano', ...CORREO }, 'aprobacion_requerida');
  assert.equal(smtp.received.length, 0);
  assert.equal(mock.s.cargas.length, 0);
});

test('aprobado con una corrección, linkedin carga exactamente eso; rechazado, se descarta y se puede escribir de nuevo', async () => {
  const ORQ = { bot: 'orquestador', tarea: 'aprobaciones' };
  await ok(tok.m, 'registro_aprobar', { id: X.ana.aprobacion_id, decision: 'aprobada', operador: 'Nacho',
    linkedin: { nota: '', mensaje1: 'Gracias por conectar, Ana. ¿Quién ve hoy las integraciones?', mensaje2: li('Ana').mensaje2 }, ...ORQ });
  await ok(tok.m, 'registro_aprobar', { id: X.caro.aprobacion_id, decision: 'rechazada', operador: 'Nacho', nota: 'muy genérico', ...ORQ });
  const ana = await mensaje(X.ana.id);
  assert.equal(ana.estado, 'listo');
  assert.equal(ana.linkedin.mensaje1, 'Gracias por conectar, Ana. ¿Quién ve hoy las integraciones?');
  assert.equal(ana.linkedin.nota, undefined, 'el perfil invita sin nota');
  const caro = await mensaje(X.caro.id);
  assert.equal(caro.estado, 'descartado');
  assert.match(caro.descartado_motivo, /muy genérico/);

  // El redactor escribe otro para Caro: vuelve a pedir aprobación (falta una para terminar la calibración).
  const caro2 = await ok(tok.m, 'mensaje_guardar', { prospecto_id: P.caro.id, paso: 'linkedin',
    linkedin: { mensaje1: 'Caro, gracias por conectar. Vi el aviso de integraciones.', mensaje2: 'Caro, ¿lo vemos esta semana?' }, ...REDACTOR });
  assert.equal(caro2.mensaje.estado, 'para_aprobar');
  await ok(tok.m, 'registro_aprobar', { id: caro2.mensaje.aprobacion_id, decision: 'aprobada', operador: 'Nacho', ...ORQ });

  const l = await ok(tok.m, 'mensaje_pendientes', { canal: 'linkedin', ...LINKEDIN });
  assert.deepEqual(l.mensajes.map((x) => [x.prospecto.nombre, x.perfil]), [['Ana', 'principal'], ['Caro', 'principal']]);
  assert.equal(l.mensajes[0].mensaje1, undefined, 'el bot no necesita el texto: lo pone el gateway');
  const carga = await ok(tok.m, 'dripify_cargar', { prospectos: l.mensajes.map((x) => ({ prospecto_id: x.prospecto.id, mensaje_id: x.mensaje_id })),
    idempotency_key: 'carga-1-principal', ...LINKEDIN });
  assert.equal(carga.prospectos, 2);
  const enviado = mock.s.cargas.at(-1).leads.find((x) => x.linkedinUrl.endsWith('ana-lender'));
  assert.deepEqual(enviado.customFields.map((f) => f.value), ['Gracias por conectar, Ana. ¿Quién ve hoy las integraciones?', li('Ana').mensaje2]);

  // Los mensajes quedan enviados, la cuenta pasa a «en_contacto» y la calibración se completa.
  assert.equal((await mensaje(X.ana.id)).estado, 'enviado');
  assert.match((await mensaje(X.ana.id)).enviado_ref, /^dripify:carga:/);
  const cuenta = (await sql(`select etapa from sdr.cuenta where id = $1`, [X.cuenta.id])).rows[0];
  assert.equal(cuenta.etapa, 'en_contacto');
  const pasos = (await sql(`select de, a, bot from sdr.etapa_paso where cuenta_id = $1 order by id`, [X.cuenta.id])).rows;
  assert.deepEqual(pasos.map((x) => `${x.de}>${x.a}:${x.bot}`), ['null>candidata:senales', 'candidata>con_contactos:senales', 'con_contactos>con_textos:redactor', 'con_textos>en_contacto:linkedin']);
  const usadas = (await sql(`select count(*)::int as n from sdr.aprobacion where client_id = $1 and estado = 'usada'`, [M])).rows[0].n;
  assert.equal(usadas, 2);
  // Un paso que ya salió no se escribe de nuevo.
  await falla(tok.m, 'mensaje_guardar', { prospecto_id: P.ana.id, paso: 'linkedin', linkedin: li('Ana otra vez'), ...REDACTOR }, 'mensaje_ya_guardado');
  assert.equal((await ok(tok.m, 'mensaje_pendientes', { canal: 'linkedin', ...LINKEDIN })).mensajes.length, 0);
});

test('correo envía exactamente lo guardado, por el buzón que le toca, y el mismo mensaje no sale dos veces', async () => {
  const c = await ok(tok.m, 'mensaje_pendientes', { canal: 'mail', ...CORREO });
  assert.deepEqual(c.mensajes.map((x) => [x.prospecto.nombre, x.paso, x.buzon]), [['Beto', 'mail-1', BUZON]]);
  const r = await ok(tok.m, 'send', { mailbox: BUZON, mensaje_id: X.beto.id, idempotency_key: 'beto-mail-1', ...CORREO });
  assert.equal(r.duplicate, false);
  assert.equal(smtp.received.length, 1);
  const mail = smtp.received[0];
  assert.deepEqual(mail.to, ['beto@lender-uno.test']);
  assert.match(mail.raw, /Subject: Una idea para Lender Uno/);
  assert.match(mail.raw, /buscan un integrador/);
  const m = await mensaje(X.beto.id);
  assert.equal(m.estado, 'enviado');
  assert.equal(m.enviado_ref, r.message_id);
  assert.equal(m.buzon, BUZON);
  // El próximo paso lo deja el gateway, con la secuencia de la campaña (docs/39 §3): sin decir nada,
  // tres mails cada cuatro días hábiles.
  const tz = (await sql(`select zona_horaria from sdr.cliente_config where client_id = $1`, [M])).rows[0].zona_horaria;
  const hoy = sdr.hoyEn(tz ?? 'America/Argentina/Buenos_Aires');
  const proximo = async () => (await sql(`select estado, proximo_paso, proximo_canal, to_char(proximo_fecha, 'YYYY-MM-DD') as fecha
    from sdr.prospecto where id = $1`, [P.beto.id])).rows[0];
  assert.deepEqual(await proximo(), { estado: 'en_contacto', proximo_paso: 'mail-2', proximo_canal: 'mail', fecha: secuencia.sumarHabiles(hoy, 4) });

  // Con otra clave, el mensaje ya salió: no sale de nuevo.
  const otra = await ok(tok.m, 'send', { mailbox: BUZON, mensaje_id: X.beto.id, idempotency_key: 'beto-mail-1-reintento', ...CORREO });
  assert.equal(otra.duplicate, true);
  assert.equal(otra.message_id, r.message_id);
  assert.equal(smtp.received.length, 1);

  // El mail 2 sigue el hilo: mismo buzón, Re: y las cabeceras del hilo, sin que el bot las arme.
  // La campaña pasa a dos mails: el 2 es el último.
  await sql(`update sdr.campana set ajustes = ajustes || '{"mails_secuencia":2}'::jsonb where id = $1`, [principal]);
  const dos = await ok(tok.m, 'mensaje_guardar', { prospecto_id: P.beto.id, paso: 'mail-2', texto: 'Beto, retomo mi mail anterior.', ...REDACTOR });
  assert.equal(dos.mensaje.estado, 'listo');
  const c2 = await ok(tok.m, 'mensaje_pendientes', { canal: 'mail', ...CORREO });
  assert.deepEqual(c2.mensajes.map((x) => [x.paso, x.buzon]), [['mail-2', BUZON]]);
  await falla(tok.m, 'send', { mailbox: 'otro@cliente.test', mensaje_id: dos.mensaje.id, idempotency_key: 'beto-mail-2-otro', ...CORREO }, 'buzon_del_hilo');
  await ok(tok.m, 'send', { mailbox: BUZON, mensaje_id: dos.mensaje.id, idempotency_key: 'beto-mail-2', ...CORREO });
  assert.equal(smtp.received.length, 2);
  const seguimiento = smtp.received[1].raw;
  assert.match(seguimiento, /Subject: Re: Una idea para Lender Uno/);
  assert.ok(seguimiento.includes(`In-Reply-To: ${r.message_id}`), 'sigue el hilo del mail 1');
  // Después del último mail, «sin respuesta» con un nuevo intento a los 90 días; y el mail 3 no
  // entra en una secuencia de dos.
  const fin = await proximo();
  assert.equal(fin.estado, 'sin_respuesta');
  assert.equal(fin.proximo_paso, 'sin respuesta a la secuencia: volver a intentar');
  await falla(tok.m, 'mensaje_guardar', { prospecto_id: P.beto.id, paso: 'mail-3', texto: 'Beto, último intento.', ...REDACTOR }, 'paso_fuera_de_secuencia');
  await sql(`update sdr.campana set ajustes = ajustes - 'mails_secuencia' where id = $1`, [principal]);
  // El historial tiene los dos mails.
  const h = await ok(tok.m, 'registro_historia', { prospecto_id: P.beto.id, ...CORREO });
  assert.equal(h.eventos.filter((e) => e.tipo === 'mail.enviado').length, 2);
});

test('el panel muestra los mensajes de la campaña, y otro cliente no los ve ni los manda', async () => {
  const user = { role: 'bigua_admin', email: 'op@bigua.test', id: 1 };
  const v = await campanaMensajesVer({ user, params: { client: M, id: principal } });
  assert.deepEqual(v.resumen.enviados, { mail: 2, linkedin: 2 });
  assert.deepEqual(v.resumen.descartados, { mail: 0, linkedin: 1 });
  assert.equal(v.mensajes.length, 5);
  assert.ok(v.mensajes.every((m) => m.prospecto && m.paso && m.estado));

  // Otro cliente, con su propio equipo: no escribe para las personas de este ni manda sus mensajes.
  await falla(tok.v, 'mensaje_guardar', { prospecto_id: P.ana.id, paso: 'linkedin', linkedin: li('Ana'), ...REDACTOR }, 'no_existe');
  assert.deepEqual((await ok(tok.v, 'mensaje_pendientes', { canal: 'mail', ...CORREO })).mensajes, []);
  assert.deepEqual((await ok(tok.v, 'mensaje_pendientes', { canal: 'linkedin', ...LINKEDIN })).mensajes, []);
  await falla(tok.v, 'send', { mailbox: BUZON, mensaje_id: X.beto.id, idempotency_key: 'beto-desde-otro-cliente', ...CORREO }, 'no_existe');
  const ajena = await falla(tok.v, 'dripify_cargar', { prospectos: [{ prospecto_id: P.ana.id, mensaje_id: X.ana.id }], idempotency_key: 'carga-desde-otro-cliente', ...LINKEDIN }, 'dripify_carga_rechazada');
  assert.match(JSON.stringify(ajena), /no existe el mensaje/);
  assert.equal(smtp.received.length, 2);
  // Y en el suyo, sin haberla tomado, el redactor no deja una cuenta con textos.
  const k = (await ok(tok.v, 'registro_guardar_cuenta', { nombre: 'Otra', dominio: 'otra.test', ...SENALES })).cuenta;
  assert.ok(k.id);
  const dejar = await call(tok.v, 'trabajo_dejar', { items: [{ id: k.id, etapa: 'con_textos' }], ...REDACTOR });
  assert.equal(dejar.data.resultados[0].ok, false, 'sin reserva no pasa a con_textos');
});

test('el brief de la campaña: la oferta de cada persona, la aprobación del cliente y las cifras (docs/40)', async () => {
  // Una cifra que la campaña no permite citar no pasa, tenga ofertas o no.
  const mail = { prospecto_id: P.ana.id, paso: 'mail-1', asunto: 'Una idea', ...REDACTOR };
  const cifra = await falla(tok.m, 'mensaje_guardar', { ...mail, texto: 'Ana, bajamos 83% el tiempo de originación.' }, 'cifra_sin_respaldo');
  assert.match(JSON.stringify(cifra), /83%/);

  const ofertas = [{ clave: 'los', nombre: 'Integración de LOS', dolor: 'd', solucion: 's', beneficios: 'Hasta 83% menos de tiempo' },
    { clave: 'core', nombre: 'Modernización del core', dolor: 'd', solucion: 's' }];
  const poner = (aj) => sql(`update sdr.campana set ajustes = ajustes || $2::jsonb where id = $1`, [principal, JSON.stringify(aj)]);
  // Con ofertas y sin la aprobación del cliente, no se escribe.
  await poner({ ofertas, oferta_entrada: 'los' });
  await falla(tok.m, 'mensaje_guardar', { ...mail, texto: 'Hola Ana.', oferta: 'los' }, 'brief_sin_aprobar');
  await poner({ brief_aprobacion: 'Lara, 05/12, por mail' });
  // Con varias, el redactor dice cuál eligió, y es una de la campaña.
  await falla(tok.m, 'mensaje_guardar', { ...mail, texto: 'Hola Ana.' }, 'falta_oferta');
  await falla(tok.m, 'mensaje_guardar', { ...mail, texto: 'Hola Ana.', oferta: 'otra' }, 'oferta_desconocida');
  // La cifra de la oferta ya se puede citar; otra, no.
  await falla(tok.m, 'mensaje_guardar', { ...mail, texto: 'Ana, 900% de crecimiento.', oferta: 'los' }, 'cifra_sin_respaldo');
  // Guardado con su oferta; el paso siguiente de la misma persona no cambia de oferta.
  const g = await ok(tok.m, 'mensaje_guardar', { ...mail, texto: 'Ana, hasta 83% menos de tiempo.', oferta: 'core' });
  assert.equal(g.mensaje.oferta, 'core');
  const { rows: [fila] } = await sql(`select oferta from sdr.mensaje where id = $1`, [g.mensaje.id]);
  assert.equal(fila.oferta, 'core');
  await falla(tok.m, 'mensaje_guardar', { ...mail, paso: 'mail-2', texto: 'Ana, vuelvo sobre esto.', oferta: 'los' }, 'oferta_distinta');
  await sql(`update sdr.campana set ajustes = ajustes - 'ofertas' - 'oferta_entrada' - 'brief_aprobacion' where id = $1`, [principal]);
});
