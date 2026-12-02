// Memoria del correo (etapa 2 de docs/09): lectura de los buzones con cursor, respuestas atadas
// a su envío, rebotes, respuestas automáticas, bajas, supresión exigida al enviar, «sin
// respuesta», lo que despierta al bot correo (eventos_nuevos) y el reloj (/cron/correo). Contra el Dovecot y el
// SMTP de prueba, con un buzón propio (dario) para no pisar los UID de otras pruebas.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../src/store.mjs';
import * as sdr from '../src/sdr/store.mjs';
import * as correo from '../src/sdr/correo.mjs';
import { bounceInfo } from '../src/mail/parse.mjs';
import { newToken, aadFor, encryptSecret } from '../src/crypto.mjs';
import { startServer } from '../src/server.mjs';
import { startSmtp, gw, runCli, appendTo, rfc822, mandarMail, EQUIPO, HOST, PORTS, USERS } from './helpers.mjs';

const C = 'correo-c';
const D = 'correo-d';
const BUZON = 'dario@cliente.test';
let server, smtp, api, base;
const tok = {};
const P = {};
const enviados = {};
let seguimientoDeCuatro;

async function token(client, scopes) {
  const { token: t, hash } = newToken();
  await store.createToken(client, `correo ${scopes.join('+')}`, hash, scopes, null);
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
const META = { bot: 'correo', tarea: 'respuestas' };

function dsn({ to, originalId, status = '5.1.1', action = 'failed' }) {
  return [
    'From: Mail Delivery System <mailer-daemon@mx.empresa.test>',
    `To: ${BUZON}`,
    'Subject: Undelivered Mail Returned to Sender',
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <dsn-${Math.random().toString(36).slice(2)}@mx.empresa.test>`,
    'MIME-Version: 1.0',
    'Content-Type: multipart/report; report-type=delivery-status; boundary="B"',
    '',
    '--B',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'No se pudo entregar el mensaje.',
    '--B',
    'Content-Type: message/delivery-status',
    '',
    'Reporting-MTA: dns; mx.empresa.test',
    '',
    `Final-Recipient: rfc822; ${to}`,
    `Action: ${action}`,
    `Status: ${status}`,
    'Diagnostic-Code: smtp; 550 5.1.1 User unknown',
    '--B',
    'Content-Type: text/rfc822-headers',
    '',
    `From: ${BUZON}`,
    `To: ${to}`,
    'Subject: Una idea para Empresa',
    `Message-ID: ${originalId}`,
    '--B--',
    '',
  ].join('\r\n');
}

before(async () => {
  smtp = await startSmtp();
  server = await startServer(0);
  base = `http://127.0.0.1:${server.address().port}`;
  api = gw(base);
  await store.upsertClient(C, 'Cliente Correo C');
  await store.upsertClient(D, 'Cliente Correo D');
  await store.upsertAccount({
    client_id: C, email: BUZON, display_name: 'Darío', username: BUZON,
    secret_enc: encryptSecret(USERS[BUZON], aadFor(C, BUZON)),
    imap_host: HOST, imap_port: PORTS.imaps, imap_security: 'tls',
    smtp_host: HOST, smtp_port: PORTS.smtps, smtp_security: 'tls',
    timezone: 'America/Argentina/Buenos_Aires', daily_send_cap: 40, append_sent: false,
  });
  await sdr.setConfig(C, { calibracion_mails: 0, bots_activos: EQUIPO });
  tok.c = await token(C, ['read', 'send', 'sdr']);
  tok.d = await token(D, ['read', 'send', 'sdr']);

  const cuenta = (await ok(tok.c, 'registro_guardar_cuenta', { nombre: 'Empresa', dominio: 'empresa.test', bot: 'senales' })).cuenta;
  for (const [k, nombre] of [['uno', 'Uno'], ['dos', 'Dos'], ['tres', 'Tres'], ['cuatro', 'Cuatro']]) {
    P[k] = (await ok(tok.c, 'registro_guardar_prospecto', {
      nombre, email: `${k}@empresa.test`, cuenta_id: cuenta.id, linkedin_url: `https://www.linkedin.com/in/${k}-empresa`, bot: 'senales',
    })).prospecto;
    enviados[k] = await mandarMail(ok, tok.c, {
      mailbox: BUZON, prospecto_id: P[k].id, subject: 'Una idea para Empresa', text: `Hola ${nombre}, una idea.`,
    });
  }
});

after(async () => {
  await new Promise((r) => server.close(r));
  await smtp.close();
  await store.closePool();
});

test('bounceInfo: destinatario, estado, original y si es definitivo', () => {
  const b = bounceInfo(Buffer.from(dsn({ to: 'x@empresa.test', originalId: '<orig-1@cliente.test>' })), '<dsn@mx>');
  assert.deepEqual(b.recipients, ['x@empresa.test']);
  assert.equal(b.status, '5.1.1');
  assert.equal(b.original_message_id, '<orig-1@cliente.test>');
  assert.equal(b.permanent, true);
  const t = bounceInfo(dsn({ to: 'x@empresa.test', originalId: '<o@c>', status: '4.4.1', action: 'delayed' }), null);
  assert.equal(t.permanent, false);
});

test('correo_revisar: respuesta en el hilo, rebote, fuera de oficina, baja y alguien de la cuenta; lo ajeno no se guarda', async () => {
  const fecha = new Date();
  await appendTo(BUZON, 'INBOX', rfc822({
    from: 'Uno <uno@empresa.test>', to: BUZON, subject: 'Re: Una idea para Empresa', date: fecha,
    messageId: '<r1@empresa.test>', inReplyTo: enviados.uno.message_id, references: enviados.uno.message_id,
    body: 'Me interesa, ¿hablamos el jueves?\r\n\r\nEl lun, 3 nov 2026, Darío escribió:\r\n> Hola Uno, una idea.',
  }));
  await appendTo(BUZON, 'INBOX', dsn({ to: 'dos@empresa.test', originalId: enviados.dos.message_id }));
  await appendTo(BUZON, 'INBOX', rfc822({
    from: 'tres@empresa.test', to: BUZON, subject: 'Fuera de la oficina', date: fecha, messageId: '<a3@empresa.test>',
    headers: { 'Auto-Submitted': 'auto-replied' }, body: 'Estoy de vacaciones hasta el 20/11.',
  }));
  await appendTo(BUZON, 'INBOX', rfc822({
    from: 'alguien@otra.test', to: BUZON, subject: 'BAJA', date: fecha, messageId: '<b1@otra.test>', body: '',
  }));
  await appendTo(BUZON, 'INBOX', rfc822({
    from: 'newsletter@diario.test', to: BUZON, subject: 'Las noticias de hoy', date: fecha, messageId: '<n1@diario.test>', body: 'Hola.',
  }));
  await appendTo(BUZON, 'INBOX', rfc822({
    from: 'Jefa <jefa@empresa.test>', to: BUZON, subject: 'Consulta', date: fecha, messageId: '<j1@empresa.test>', body: 'Me pasaron tu mail.',
  }));

  const r = await ok(tok.c, 'correo_revisar', META);
  assert.equal(r.revisados.length, 1);
  assert.equal(r.revisados[0].leidos, 6);
  assert.equal(r.revisados[0].guardados, 5, 'el newsletter no se guarda');
  assert.equal(r.total, 5);
  const por = Object.fromEntries(r.pendientes.map((x) => [x.tipo, x]));
  assert.equal(r.pendientes[0].tipo, 'respuesta', 'primero las respuestas');

  assert.equal(por.respuesta.prospecto.id, P.uno.id);
  assert.equal(por.respuesta.como, 'hilo');
  assert.equal(por.respuesta.enviado_message_id, enviados.uno.message_id);
  assert.equal(por.respuesta.texto, 'Me interesa, ¿hablamos el jueves?', 'sin la cita');
  assert.equal(por.respuesta.buzon, BUZON);
  assert.ok(por.respuesta.uid > 0);

  assert.equal(por.rebote.prospecto.id, P.dos.id);
  assert.equal(por.rebote.como, 'hilo');
  assert.equal(por.rebote.datos.status, '5.1.1');
  assert.equal(por.automatica.prospecto.id, P.tres.id);
  assert.equal(por.automatica.como, 'remitente');
  assert.equal(por.baja.prospecto, null);
  assert.equal(por.de_cuenta.cuenta.nombre, 'Empresa');
  assert.equal(por.de_cuenta.como, 'dominio');

  const h1 = await ok(tok.c, 'registro_historia', { prospecto_id: P.uno.id });
  assert.equal(h1.prospecto.estado, 'respondio');
  assert.equal(h1.prospecto.proximo_paso, 'leer la respuesta');
  assert.ok(h1.eventos.some((e) => e.tipo === 'respuesta' && e.bot === 'gateway'));
  const h2 = await ok(tok.c, 'registro_historia', { prospecto_id: P.dos.id });
  assert.ok(h2.eventos.some((e) => e.tipo === 'mail.rebotado'));

  // Una segunda lectura no duplica nada.
  const r2 = await ok(tok.c, 'correo_revisar', META);
  assert.equal(r2.revisados[0].leidos, 0);
  assert.equal(r2.total, 5);
  const agenda = await ok(tok.c, 'registro_agenda', { bot: 'orquestador' });
  assert.equal(agenda.correo_sin_atender, 5);
});

test('al escribir y al enviar: supresión, respuesta sin atender y prospecto que ya respondió', async () => {
  const guardar = (k) => call(tok.c, 'mensaje_guardar', { prospecto_id: P[k].id, paso: 'mail-2', texto: 'Hola de nuevo.', bot: 'redactor' });
  // A quien rebotó no se le escribe otro paso.
  const rebotado = await guardar('dos');
  assert.equal(rebotado.status, 409);
  assert.equal(rebotado.error.code, 'destinatario_suprimido');
  // La baja vale aunque no sea prospecto: un mail suelto a esa dirección tampoco sale.
  const baja = await call(tok.c, 'send', { mailbox: BUZON, to: 'alguien@otra.test', subject: 'Hola', text: 'Hola', idempotency_key: 'baja-0001', bot: 'correo' });
  assert.equal(baja.error.code, 'destinatario_suprimido', 'la baja vale aunque no sea prospecto');
  // Un mail a un prospecto sale sólo como un mensaje guardado, y sólo lo manda el bot correo.
  const suelto = { mailbox: BUZON, to: 'uno@empresa.test', subject: 'Seguimiento', text: 'Hola de nuevo.', idempotency_key: `${P.uno.id}:mail-2` };
  assert.equal((await call(tok.c, 'send', { ...suelto, bot: 'correo' })).error.code, 'mensaje_requerido', 'se lo encuentra por el destinatario');
  assert.equal((await call(tok.c, 'send', { ...suelto, bot: 'redactor' })).error.code, 'no_es_tu_tarea');

  assert.equal((await guardar('uno')).error.code, 'respuesta_sin_atender');
  const pend = await ok(tok.c, 'correo_revisar', { sincronizar: false, ...META });
  const resp = pend.pendientes.find((x) => x.tipo === 'respuesta');
  assert.equal((await call(tok.c, 'correo_revisar', { sincronizar: false, bot: 'redactor' })).error.code, 'no_es_tu_tarea', 'el correo lo atiende el bot correo');
  const at = await ok(tok.c, 'correo_atendido', { ids: [resp.id, 999999], resultado: 'positivo: respuesta para aprobar', ...META });
  assert.deepEqual(at.atendidos, [resp.id]);
  assert.deepEqual(at.ya_atendidos_o_inexistentes, [999999]);
  assert.equal((await guardar('uno')).error.code, 'prospecto_cerrado', 'ya respondió: no va otro paso de la secuencia');

  // Un seguimiento ya escrito no sale si la persona responde antes: se guarda acá y se prueba con el reloj.
  seguimientoDeCuatro = (await ok(tok.c, 'mensaje_guardar', { prospecto_id: P.cuatro.id, paso: 'mail-2', texto: 'Hola de nuevo.', bot: 'redactor' })).mensaje.id;

  // El cupo no se gastó en los rechazados.
  const buzones = await ok(tok.c, 'mailboxes');
  assert.equal(buzones.mailboxes[0].sends_today, 4);

  // Contestar en el hilo sí se puede.
  const r = await ok(tok.c, 'reply', {
    mailbox: BUZON, folder: 'INBOX', uid: resp.uid, text: '¡Genial! ¿El jueves a las 11?',
    idempotency_key: `${P.uno.id}:respuesta-1`, prospecto_id: P.uno.id, ...META,
  });
  assert.equal(r.duplicate, false);
  const h = await ok(tok.c, 'registro_historia', { prospecto_id: P.uno.id });
  assert.ok(h.eventos.some((e) => e.tipo === 'mail.enviado' && e.datos.respuesta === true));
});

test('correo_sin_respuesta: en contacto, último mail viejo y nada después', async () => {
  await store.asOwner((c) => c.query(
    `update sdr.evento set at = now() - interval '6 days' where client_id = $1 and tipo = 'mail.enviado' and prospecto_id = any($2)`,
    [C, [P.cuatro.id, P.uno.id, P.dos.id]]));
  const r = await ok(tok.c, 'correo_sin_respuesta', { dias: 4, ...META });
  const ids = r.prospectos.map((p) => p.id);
  assert.ok(ids.includes(P.cuatro.id));
  assert.ok(!ids.includes(P.uno.id), 'respondió');
  assert.ok(!ids.includes(P.dos.id), 'rebotó');
  assert.ok(!ids.includes(P.tres.id), 'su mail es de hoy');
  assert.equal(r.prospectos.find((p) => p.id === P.cuatro.id).ultimo_message_id, enviados.cuatro.message_id);
});

test('aislamiento: otro cliente no ve el correo ni la supresión', async () => {
  const r = await ok(tok.d, 'correo_revisar', META);
  assert.equal(r.total, 0);
  assert.deepEqual(r.revisados, []);
  const n = await store.asRole('mailgw_app', D, (c) => c.query(`select count(*)::int as n from sdr.supresion`));
  assert.equal(n.rows[0].n, 0);
});

// Una versión de las reglas con routines por consulta (docs/36), sólo para este cliente.
async function reglasConEventos() {
  try {
    await sdr.publicar({ version: 'correo-ev-1', notas: 'prueba', secciones: [
      { bot: '*', tarea: 'rutina', orden: 1, seccion: 'plantilla', titulo: 'Prompt', resumen: '', contenido: 'Bot {bot}, tarea {tarea}. {aviso}' },
    ], rutinas: [
      { bot: 'correo', nombre: 'SDR · respuestas correo', tarea: 'respuestas', cron: '0 10 * * 1-5', cron_es: 'respaldo',
        eventos: ['respuestas_correo', 'pedidos'], franja: '* 8-19 * * 1-5', descripcion: 'respuestas' },
      { bot: 'orquestador', nombre: 'SDR · aprobaciones', tarea: 'aprobaciones', eventos: ['aprobaciones', 'pedidos'],
        franja: '* 8-18 * * 1-5', descripcion: 'aprobaciones' },
      { bot: 'redactor', nombre: 'SDR · textos', tarea: 'diaria', cron: '15 9 * * 1-5', descripcion: 'textos' },
    ] });
  } catch (e) {
    if (e.code !== 'conflict') throw e;
  }
  await sdr.setConfig(C, { version_fija: 'correo-ev-1' });
}

test('eventos_nuevos: el correo que espera al bot correo, sólo identificadores, sin marcar nada ni ir a la auditoría', async () => {
  await reglasConEventos();
  const nuevos = (await store.asOwner((c) => c.query(`select count(*)::int as n from sdr.correo where client_id = $1 and estado = 'nuevo'`, [C]))).rows[0].n;
  assert.ok(nuevos > 0, 'hay correo sin atender');
  const r = await ok(tok.c, 'eventos_nuevos', { bot: 'correo', tarea: 'respuestas' });
  assert.equal(r.rutina, 'SDR · respuestas correo');
  assert.deepEqual(r.eventos, ['respuestas_correo', 'pedidos']);
  assert.equal(r.total, nuevos);
  for (const x of r.items) {
    assert.equal(x.evento, 'respuestas_correo');
    assert.deepEqual(Object.keys(x).sort(), ['at', 'correo_id', 'evento', 'id', 'tipo'], 'ni remitente ni asunto');
    assert.equal(x.id, `respuestas_correo:${x.correo_id}`);
  }
  // No toma ni marca nada: la segunda consulta trae lo mismo, con los mismos ids.
  const otra = await ok(tok.c, 'eventos_nuevos', { bot: 'correo', tarea: 'respuestas' });
  assert.deepEqual(otra.items.map((x) => x.id), r.items.map((x) => x.id));
  // Grok la consulta seguido: no llena la auditoría; la última consulta queda para el panel.
  const { rows: aud } = await store.asOwner((c) => c.query(`select 1 from mailgw.audit_log where client_id = $1 and op = 'eventos_nuevos'`, [C]));
  assert.equal(aud.length, 0);
  const { rows: q } = await store.asOwner((c) => c.query(`select items from sdr.rutina_consulta where client_id = $1 and bot = 'correo' and tarea = 'respuestas'`, [C]));
  assert.equal(q[0].items, nuevos);

  // Una tarea que no va por consulta, u otro cliente, no tiene eventos.
  assert.equal((await call(tok.c, 'eventos_nuevos', { bot: 'redactor', tarea: 'diaria' })).error.code, 'sin_eventos');
  assert.equal((await call(tok.d, 'eventos_nuevos', { bot: 'correo', tarea: 'respuestas' })).error.code, 'no_existe');
});

test('reloj: /cron/correo exige su secreto y lee los buzones de los clientes con un bot que atiende el correo', async () => {
  const post = (auth) => fetch(`${base}/cron/correo`, { method: 'POST', headers: auth ? { authorization: `Bearer ${auth}` } : {} });
  assert.equal((await post()).status, 401);
  const out = await runCli(['reloj-secreto']);
  assert.equal(out.status, 0, out.stderr);
  const secreto = out.stdout.trim().split('\n').at(-1);
  assert.equal((await post('otro')).status, 401);

  await appendTo(BUZON, 'INBOX', rfc822({
    from: 'cuatro@empresa.test', to: BUZON, subject: 'Re: Una idea para Empresa', date: new Date(),
    messageId: '<r4@empresa.test>', inReplyTo: enviados.cuatro.message_id, body: 'No, gracias.',
  }));
  const res = await post(secreto);
  assert.equal(res.status, 200);
  const body = await res.json();
  const mio = body.data.buzones.find((b) => b.buzon === BUZON);
  assert.equal(mio.guardados, 1);
  assert.ok(!body.data.buzones.some((b) => b.cliente === D), 'sólo clientes con el bot correo activo');
  const h = await ok(tok.c, 'registro_historia', { prospecto_id: P.cuatro.id });
  assert.equal(h.prospecto.estado, 'respondio');
  // El seguimiento que ya estaba escrito no sale: respondió antes.
  const tarde = await call(tok.c, 'send', { mailbox: BUZON, mensaje_id: seguimientoDeCuatro, idempotency_key: `${P.cuatro.id}:mail-2`, bot: 'correo' });
  assert.equal(tarde.error.code, 'respuesta_sin_atender');
});

test('eventos_nuevos del orquestador: las aprobaciones que decide Biguá y los pedidos, del más nuevo al más viejo', async () => {
  await reglasConEventos();
  const antes = await ok(tok.c, 'eventos_nuevos', { bot: 'orquestador', tarea: 'aprobaciones' });
  await sdr.pedirAprobacion(C, { tipo: 'calibracion_mail', prospecto_id: P.cuatro.id,
    contenido: { buzon: BUZON, destinatario: 'cuatro@empresa.test', asunto: 'Hola', texto: 'Hola' } }, { bot: 'redactor' });
  await sdr.pedirAprobacion(C, { tipo: 'respuesta_positivo', prospecto_id: P.uno.id,
    contenido: { buzon: BUZON, texto: '¿Jueves a las 11?' } }, { bot: 'correo' });
  const pedido = (await ok(tok.c, 'registro_pedir', { para_bot: 'orquestador', que: 'Mirá la cola del redactor', bot: 'linkedin' })).pedido;
  const r = await ok(tok.c, 'eventos_nuevos', { bot: 'orquestador', tarea: 'aprobaciones' });
  assert.equal(r.total, antes.total + 3);
  const nuevos = r.items.filter((x) => !antes.items.some((y) => y.id === x.id));
  assert.deepEqual(nuevos.map((x) => x.evento), ['pedidos', 'aprobaciones', 'aprobaciones'], 'del más nuevo al más viejo');
  assert.deepEqual(nuevos[0], { id: `pedidos:${pedido.id}`, evento: 'pedidos', at: nuevos[0].at, pedido_id: pedido.id, de_bot: 'linkedin', origen: 'bot' });
  assert.deepEqual(nuevos.slice(1).map((x) => x.tipo), ['respuesta_positivo', 'calibracion_mail']);

  // El pedido al correo despierta a su routine de respuestas, no a la del orquestador.
  const alCorreo = (await ok(tok.c, 'registro_pedir', { para_bot: 'correo', que: 'Revisá el rebote de dos', bot: 'orquestador' })).pedido;
  assert.ok((await ok(tok.c, 'eventos_nuevos', { bot: 'correo', tarea: 'respuestas' })).items.some((x) => x.id === `pedidos:${alCorreo.id}`));
  assert.ok(!(await ok(tok.c, 'eventos_nuevos', { bot: 'orquestador', tarea: 'aprobaciones' })).items.some((x) => x.id === `pedidos:${alCorreo.id}`));
});

test('reloj: ya no despierta a nadie; sólo lee buzones y barre Dripify', async () => {
  const t = await correo.tick();
  assert.ok(t.buzones.some((b) => b.cliente === C), 'el reloj lee los buzones del cliente');
  assert.equal(t.despertados, undefined);
});
