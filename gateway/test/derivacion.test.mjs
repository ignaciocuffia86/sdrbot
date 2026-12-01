// Derivación de un interesado al cliente (migración 018, docs/16 §7): la respuesta a un positivo
// sale desde la casilla secundaria con quien toma a los interesados en copia; el prospecto queda
// derivado, el SDR no le vuelve a escribir solo y el «responder a todos» del responsable no se toma
// como una respuesta del prospecto. Contra la base local, el SMTP de prueba y el Dovecot.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../src/store.mjs';
import * as sdr from '../src/sdr/store.mjs';
import { replyFields } from '../src/mail/compose.mjs';
import { aplicarCambiosCampana } from '../src/sdr/ajustes.mjs';
import { newToken, aadFor, encryptSecret } from '../src/crypto.mjs';
import { startServer } from '../src/server.mjs';
import { startSmtp, gw, appendTo, rfc822, EQUIPO, mandarMail, HOST, PORTS, USERS } from './helpers.mjs';

const C = 'deriv-c';
const BUZON = 'beto@cliente.test';
const RESPONSABLE = 'augusto@principal.test';
const AJUSTES = { responsable_positivos: 'Augusto Pérez', responsable_email: RESPONSABLE };
const ASUNTO = 'Una idea para Lead SA';
let server, smtp, api;
const tok = {};
let juan, primero;

async function token(client, scopes) {
  const { token: t, hash } = newToken();
  await store.createToken(client, `deriv ${scopes.join('+')}`, hash, scopes, null);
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
const SEG = { bot: 'correo', tarea: 'respuestas' };
const uidDe = async (messageId) => {
  const found = await ok(tok.c, 'search', { mailbox: BUZON, subject: ASUNTO });
  const m = found.messages.find((x) => x.message_id === messageId);
  assert.ok(m, `no está ${messageId}`);
  return m.uid;
};

before(async () => {
  smtp = await startSmtp();
  server = await startServer(0);
  api = gw(`http://127.0.0.1:${server.address().port}`);
  await store.upsertClient(C, 'Cliente Derivación');
  await store.upsertAccount({
    client_id: C, email: BUZON, display_name: 'Beto', username: BUZON,
    secret_enc: encryptSecret(USERS[BUZON], aadFor(C, BUZON)),
    imap_host: HOST, imap_port: PORTS.imaps, imap_security: 'tls',
    smtp_host: HOST, smtp_port: PORTS.smtps, smtp_security: 'tls',
    timezone: 'America/Argentina/Buenos_Aires', daily_send_cap: 40, append_sent: false,
  });
  // Quién toma a los interesados es de la campaña: en Empresa no entra; se carga en la campaña, acá
  // la «principal».
  await sdr.setConfig(C, { calibracion_mails: 0, bots_activos: EQUIPO });
  await assert.rejects(sdr.setConfig(C, { ajustes: AJUSTES }), (e) => e.code === 'invalid_request' && /En Empresa no va/.test(e.message));
  await store.asOwner((c) => c.query(`update sdr.campana set ajustes = ajustes || $2::jsonb where client_id = $1 and clave = 'principal'`, [C, JSON.stringify(AJUSTES)]));
  assert.equal((await sdr.config(C)).ajustes.responsable_email, undefined);
  tok.c = await token(C, ['read', 'send', 'sdr']);

  juan = (await ok(tok.c, 'registro_guardar_prospecto', { nombre: 'Juan Lead', email: 'juan@lead.test', bot: 'senales' })).prospecto;
  primero = await mandarMail(ok, tok.c, { mailbox: BUZON, prospecto_id: juan.id, subject: ASUNTO, text: 'Hola Juan, una idea.' });
  await appendTo(BUZON, 'INBOX', rfc822({
    from: 'Juan Lead <juan@lead.test>', to: BUZON, subject: `Re: ${ASUNTO}`, messageId: '<juan-1@lead.test>',
    inReplyTo: primero.message_id, references: primero.message_id, date: new Date(), body: 'Me interesa, ¿hablamos?',
  }));
  const r = await ok(tok.c, 'correo_revisar', SEG);
  assert.equal(r.pendientes.find((x) => x.prospecto?.id === juan.id)?.tipo, 'respuesta');
  await ok(tok.c, 'registro_evento', { tipo: 'positivo', canal: 'mail', prospecto_id: juan.id, ...SEG });
});

after(async () => {
  await new Promise((r) => server.close(r));
  await smtp.close();
  await store.closePool();
});

// ---------------------------------------------------------------- sin base

test('quién puede ir en copia: el responsable o su dominio, nunca un dominio público', () => {
  assert.ok(sdr.esDelResponsable('augusto@principal.test', RESPONSABLE));
  assert.ok(sdr.esDelResponsable('Ventas@Principal.test', RESPONSABLE), 'otra persona del mismo dominio');
  assert.ok(!sdr.esDelResponsable('augusto@principal.test.evil', RESPONSABLE));
  assert.ok(!sdr.esDelResponsable('x@otro.test', RESPONSABLE));
  assert.ok(sdr.esDelResponsable('ana@gmail.com', 'ana@gmail.com'));
  assert.ok(!sdr.esDelResponsable('cualquiera@gmail.com', 'ana@gmail.com'), 'gmail.com no es «el dominio del cliente»');
  assert.ok(!sdr.esDelResponsable('x@principal.test', null));
  assert.deepEqual(sdr.listaCopia(['Augusto <AUGUSTO@principal.test>', 'augusto@principal.test', ' ventas@principal.test ']),
    ['augusto@principal.test', 'ventas@principal.test']);
});

const BIGUA_ = { esBigua: true };
test('el mail de quien toma a los interesados: ajuste propio, o el que estaba escrito en el nombre', () => {
  const k = (ajustes) => ({ tipo: 'prospeccion', clave: 'principal', ajustes });
  assert.deepEqual(sdr.responsable({ ajustes: {} }, k(AJUSTES)), { nombre: 'Augusto Pérez', email: RESPONSABLE, otros: [] });
  assert.deepEqual(sdr.responsable({ ajustes: {} }, k({ responsable_positivos: 'Ana Pérez, Ana@Empresa.test' })),
    { nombre: 'Ana Pérez, Ana@Empresa.test', email: 'ana@empresa.test', otros: [] });
  assert.equal(sdr.responsable({ ajustes: {} }, k({ responsable_positivos: 'Ana Pérez' })).email, null);
  // Es de cada campaña: lo que hubiera en Empresa no cuenta.
  assert.deepEqual(sdr.responsable({ ajustes: AJUSTES }, k({})), { nombre: null, email: null, otros: [] });
  // Otros responsables, según el interesado (un AM por país o vertical): el bot elige, el gateway controla.
  assert.deepEqual(sdr.responsable({ ajustes: {} }, k({ ...AJUSTES, derivacion: ['Chile: Ana Ruiz <ana@chile.test>'] })).otros,
    [{ condicion: 'Chile', nombre: 'Ana Ruiz', email: 'ana@chile.test' }]);
  assert.deepEqual(aplicarCambiosCampana({}, { derivacion: ' Banca y seguros:  Ana Ruiz <Ana@Empresa.test> \n\nChile: Juan <juan@chile.test>' }, BIGUA_).derivacion,
    ['Banca y seguros: Ana Ruiz <ana@empresa.test>', 'Chile: Juan <juan@chile.test>']);
  // Un renglón largo y mal formado se rechaza por el largo, sin intentar leerlo (Vercel Security Review #30).
  const t0 = Date.now();
  assert.throws(() => aplicarCambiosCampana({}, { derivacion: ['a:' + ' '.repeat(100000) + 'x'] }, BIGUA_), /pasa los 300 caracteres/);
  assert.ok(Date.now() - t0 < 200, 'el rechazo es inmediato');
  for (const mal of ['Chile Ana Ruiz <ana@chile.test>', 'Chile: Ana Ruiz', 'Chile: Ana <no-es-mail>', ': Ana <ana@x.test>']) {
    assert.throws(() => aplicarCambiosCampana({}, { derivacion: [mal] }, BIGUA_), /condición: Nombre <mail>/, mal);
  }
  assert.equal(sdr.responsable({ ajustes: AJUSTES }, k({ responsable_email: 'ana@principal.test' })).email, 'ana@principal.test');

  const BIGUA = { esBigua: true };
  assert.equal(aplicarCambiosCampana({}, { responsable_email: ' Ana@Empresa.test ' }, BIGUA).responsable_email, 'ana@empresa.test');
  assert.throws(() => aplicarCambiosCampana({}, { responsable_email: 'ana arroba empresa' }, BIGUA), /tiene que ser un mail/);
});

test('replyFields: la copia pedida se suma sin repetir al destinatario ni al buzón', () => {
  const original = { from: { address: 'juan@lead.test', name: 'Juan' }, to: [{ address: BUZON }], cc: [], subject: 'Hola', message_id: '<m@x>' };
  const f = replyFields({ email: BUZON }, original, { text: 'ok', quote: false, cc: [RESPONSABLE, 'juan@lead.test', BUZON] });
  assert.deepEqual(f.cc, [RESPONSABLE]);
  assert.equal(f.to.length, 1);
  // La cita del original va en el idioma de la campaña.
  const fecha = { ...original, date: '2026-11-03T13:00:00Z', text: 'Hi' };
  assert.match(replyFields({ email: BUZON, timezone: 'UTC' }, fecha, { text: 'ok' }).text, /\n\nEl 03\/11\/2026 13:00, Juan <juan@lead\.test> escribió:\n> Hi$/);
  assert.match(replyFields({ email: BUZON, timezone: 'UTC' }, fecha, { text: 'ok', idioma: 'en' }).text, /\n\nOn 11\/03\/2026 13:00, Juan <juan@lead\.test> wrote:\n> Hi$/);
});

// ---------------------------------------------------------------- de punta a punta

test('derivar: la copia se controla, se aprueba y sale tal cual; el prospecto queda derivado', async () => {
  const uid = await uidDe('<juan-1@lead.test>');
  const texto = 'Genial, Juan. Te sumo a Augusto (en copia), que lleva esto de nuestro lado.';
  const base = { mailbox: BUZON, uid, text: texto, prospecto_id: juan.id, ...SEG };

  // Fuera del dominio del responsable, ni con aprobación ni sin ella.
  const afuera = await call(tok.c, 'reply', { ...base, cc: ['otro@afuera.test'], idempotency_key: `${juan.id}:respuesta-x` });
  assert.equal(afuera.error.code, 'copia_no_permitida');
  const pedirMal = await call(tok.c, 'registro_pedir_aprobacion', { ...SEG, tipo: 'respuesta_positivo', prospecto_id: juan.id,
    contenido: { buzon: BUZON, texto, cc: ['augusto@gmail.com'] } });
  assert.equal(pedirMal.error.code, 'copia_no_permitida');
  const enOtraCosa = await call(tok.c, 'registro_pedir_aprobacion', { ...SEG, tipo: 'otro', prospecto_id: juan.id,
    contenido: { buzon: BUZON, destinatario: 'juan@lead.test', asunto: 'Hola', texto: 'Uno', cc: [RESPONSABLE] } });
  assert.equal(enOtraCosa.error.code, 'invalid_request', 'la copia va sólo en la respuesta a un positivo');
  assert.match(enOtraCosa.error.message, /sólo en la respuesta a un positivo/);
  // Y un texto de la secuencia no lleva copia: el redactor guarda asunto y texto, nada más.
  const enPrimerMail = await call(tok.c, 'mensaje_guardar', { prospecto_id: juan.id, paso: 'mail-2', texto: 'Uno', cc: [RESPONSABLE], bot: 'redactor' });
  assert.equal(enPrimerMail.status, 400);
  const alProspecto = await call(tok.c, 'registro_pedir_aprobacion', { ...SEG, tipo: 'respuesta_positivo', prospecto_id: juan.id,
    contenido: { buzon: BUZON, texto, cc: [RESPONSABLE, 'juan@lead.test'] } });
  assert.equal(alProspecto.error.code, 'copia_no_permitida');

  const ap = await ok(tok.c, 'registro_pedir_aprobacion', { ...SEG, tipo: 'respuesta_positivo', prospecto_id: juan.id,
    contenido: { buzon: BUZON, texto, cc: ['Augusto Pérez <AUGUSTO@principal.test>'] } });
  assert.deepEqual(ap.aprobacion.contenido.cc, [RESPONSABLE], 'la copia queda limpia en la aprobación');
  await ok(tok.c, 'registro_aprobar', { id: ap.aprobacion.id, decision: 'aprobada', operador: 'Ignacio' });

  const sinCopia = await call(tok.c, 'reply', { ...base, aprobacion_id: ap.aprobacion.id, idempotency_key: `${juan.id}:respuesta-1` });
  assert.equal(sinCopia.error.code, 'aprobacion_no_coincide');
  assert.match(sinCopia.error.message, /copia/);
  const otraCopia = await call(tok.c, 'reply', { ...base, cc: ['ventas@principal.test'], aprobacion_id: ap.aprobacion.id, idempotency_key: `${juan.id}:respuesta-1` });
  assert.equal(otraCopia.error.code, 'aprobacion_no_coincide', 'del dominio, pero no la aprobada');

  const antes = smtp.received.length;
  const r = await ok(tok.c, 'reply', { ...base, cc: [RESPONSABLE], aprobacion_id: ap.aprobacion.id, idempotency_key: `${juan.id}:respuesta-1` });
  assert.deepEqual(r.warnings, []);
  assert.equal(smtp.received.length, antes + 1);
  const enviado = smtp.received.at(-1);
  assert.deepEqual([...enviado.to].sort(), ['augusto@principal.test', 'juan@lead.test']);
  assert.match(enviado.raw, /^Cc: augusto@principal\.test/mi);

  const h = await ok(tok.c, 'registro_historia', { prospecto_id: juan.id });
  assert.equal(h.prospecto.derivado_a, RESPONSABLE);
  assert.ok(h.prospecto.derivado_at);
  assert.equal(h.prospecto.proximo_paso, `derivado: lo sigue ${RESPONSABLE}`);
  const ev = h.eventos.find((e) => e.tipo === 'derivado');
  assert.deepEqual(ev.datos.a, [RESPONSABLE]);
  assert.equal(ev.ref, r.message_id);
  assert.equal(ev.datos.aprobacion, ap.aprobacion.id);

  // Ningún mail nuevo del SDR a un derivado.
  const nuevo = await call(tok.c, 'mensaje_guardar', { prospecto_id: juan.id, paso: 'mail-2', texto: 'Hola otra vez.', bot: 'redactor', tarea: 'diaria' });
  assert.equal(nuevo.error.code, 'prospecto_derivado');
  const suelto = await call(tok.c, 'send', { mailbox: BUZON, to: 'juan@lead.test', subject: 'Otra idea', text: 'Hola otra vez.',
    prospecto_id: juan.id, idempotency_key: `${juan.id}:mail-2`, bot: 'correo', tarea: 'envios' });
  assert.equal(suelto.error.code, 'mensaje_requerido');
  assert.equal(smtp.received.length, antes + 1);

  primero.respuesta = r;
});

test('lo que escribe el responsable en el hilo no es una respuesta del prospecto; lo del prospecto sí, marcado', async () => {
  const resp = primero.respuesta;
  assert.ok(resp, 'corre después de derivar');
  await appendTo(BUZON, 'INBOX', rfc822({
    from: 'Augusto Pérez <augusto@principal.test>', to: 'juan@lead.test', subject: `Re: ${ASUNTO}`, messageId: '<aug-1@principal.test>',
    inReplyTo: resp.message_id, references: `${primero.message_id} ${resp.message_id}`, date: new Date(),
    body: 'Juan, un gusto. ¿Te va el jueves a las 11?',
  }));
  const r = await ok(tok.c, 'correo_revisar', SEG);
  assert.ok(!r.pendientes.some((x) => x.de === RESPONSABLE), 'no despierta al bot correo');
  const { rows } = await store.asOwner((c) => c.query(
    `select tipo, estado, prospecto_id, atendido_por from sdr.correo where client_id = $1 and message_id = '<aug-1@principal.test>'`, [C]));
  assert.deepEqual(rows[0], { tipo: 'del_responsable', estado: 'atendido', prospecto_id: juan.id, atendido_por: 'gateway' });
  const h = await ok(tok.c, 'registro_historia', { prospecto_id: juan.id });
  assert.equal(h.prospecto.estado, 'positivo', 'no cambia el estado');
  assert.ok(h.eventos.some((e) => e.tipo === 'nota' && e.datos.del_responsable === true));
  assert.ok(!h.eventos.some((e) => e.tipo === 'respuesta' && e.ref === '<aug-1@principal.test>'));

  // Si el prospecto le vuelve a escribir a la casilla secundaria, se lee, con la derivación a la vista.
  await appendTo(BUZON, 'INBOX', rfc822({
    from: 'Juan Lead <juan@lead.test>', to: BUZON, subject: `Re: ${ASUNTO}`, messageId: '<juan-2@lead.test>',
    inReplyTo: resp.message_id, references: resp.message_id, date: new Date(), body: '¿Y el precio?',
  }));
  const r2 = await ok(tok.c, 'correo_revisar', SEG);
  const delProspecto = r2.pendientes.find((x) => x.message_id === '<juan-2@lead.test>');
  assert.equal(delProspecto.tipo, 'respuesta');
  assert.equal(delProspecto.datos.derivado_a, RESPONSABLE);

  // Contestarle a un derivado pide aprobación aunque ya no figure como positivo.
  await store.asOwner((c) => c.query(`update sdr.prospecto set estado = 'respondio' where id = $1`, [juan.id]));
  const uid = await uidDe('<juan-2@lead.test>');
  const sin = await call(tok.c, 'reply', { mailbox: BUZON, uid, text: 'Lo ve Augusto, que está en copia.', prospecto_id: juan.id,
    idempotency_key: `${juan.id}:respuesta-2`, ...SEG });
  assert.equal(sin.error.code, 'aprobacion_requerida');
  await ok(tok.c, 'correo_atendido', { ids: [delProspecto.id], resultado: 'derivado: se lo pasamos a Augusto', ...SEG });
});

test('sin el mail del responsable no hay copia; el mail escrito en el nombre sirve', async () => {
  const otra = (await ok(tok.c, 'registro_guardar_prospecto', { nombre: 'Otra', email: 'otra@lead.test', bot: 'senales' })).prospecto;
  await ok(tok.c, 'registro_evento', { tipo: 'positivo', canal: 'mail', prospecto_id: otra.id, ...SEG });
  const pedir = (cc) => call(tok.c, 'registro_pedir_aprobacion', { ...SEG, tipo: 'respuesta_positivo', prospecto_id: otra.id,
    contenido: { buzon: BUZON, texto: 'Te sumo a Augusto.', cc } });
  const campana = (ajustes) => store.asOwner((c) => c.query(
    `update sdr.campana set ajustes = $2 where client_id = $1 and clave = 'principal'`, [C, ajustes]));
  try {
    await campana({ responsable_positivos: 'Augusto Pérez' });
    const sin = await pedir([RESPONSABLE]);
    assert.equal(sin.error.code, 'sin_responsable');
    assert.match(sin.error.message, /en los ajustes de la campaña/);
    await campana({ responsable_positivos: 'Augusto Pérez, augusto@principal.test' });
    assert.equal((await pedir([RESPONSABLE])).status, 200);
    // Con otros responsables según el interesado, la copia puede ir a cualquiera de ellos, y a nadie más.
    await campana({ ...AJUSTES, derivacion: ['Chile: Ana Ruiz <ana@chile-cliente.test>'] });
    assert.equal((await pedir(['ana@chile-cliente.test'])).status, 200);
    const fuera = await pedir(['otro@desconocido.test']);
    assert.equal(fuera.error.code, 'copia_no_permitida');
    assert.match(fuera.error.message, /ana@chile-cliente\.test/);
  } finally {
    await campana(AJUSTES);
  }
});
