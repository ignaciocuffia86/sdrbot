// La campaña en las herramientas MCP (docs/21 §4.3 y §7.2, etapa C1): a qué campaña va cada cosa
// del registro, una persona en una sola campaña, y lo que el gateway hace cumplir al enviar
// (campaña activa, buzones de la campaña, links permitidos, calibración por campaña).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../src/store.mjs';
import * as sdr from '../src/sdr/store.mjs';
import * as correo from '../src/sdr/correo.mjs';
import { newToken, aadFor, encryptSecret } from '../src/crypto.mjs';
import { startServer } from '../src/server.mjs';
import { startSmtp, gw, mandarMail, HOST, PORTS, USERS } from './helpers.mjs';

const C = 'cmc-a';
const DARIO = 'dario@cliente.test';
const BETO = 'beto@cliente.test';
let server, smtp, api, tok;
const k = {};

const q = (sql, params) => store.asOwner((c) => c.query(sql, params));

async function call(op, body = {}) {
  const r = await api.call(tok, op, body);
  return { status: r.status, data: r.body.data, error: r.body.error };
}
const ok = async (op, body) => {
  const r = await call(op, body);
  assert.equal(r.status, 200, `${op}: ${JSON.stringify(r.error)}`);
  return r.data;
};
const META = { bot: 'senales', tarea: 'contactos' };
const REDACTOR = { bot: 'redactor', tarea: 'diaria' };
const CORREO = { bot: 'correo', tarea: 'envios' };
// ok con el token adelante, como lo pide mandarMail.
const okT = (_t, op, body) => ok(op, body);

const buzon = (email) => store.upsertAccount({
  client_id: C, email, display_name: email, username: email,
  secret_enc: encryptSecret(USERS[email], aadFor(C, email)),
  imap_host: HOST, imap_port: PORTS.imaps, imap_security: 'tls',
  smtp_host: HOST, smtp_port: PORTS.smtps, smtp_security: 'tls',
  timezone: 'America/Argentina/Buenos_Aires', daily_send_cap: 40, append_sent: false,
});

before(async () => {
  smtp = await startSmtp();
  server = await startServer(0);
  api = gw(`http://127.0.0.1:${server.address().port}`);
  await store.upsertClient(C, 'Campañas MCP');
  await buzon(DARIO);
  await q(`insert into sdr.cliente_config (client_id, calibracion_mails, ajustes, tope_cuentas_dia) values ($1, 0, $2, 20)`, [C, {
    nombre_comercial: 'Cliente C', firma: 'Equipo C · https://www.cliente-c.test',
  }]);
  k.principal = (await q(`select * from sdr.campana where client_id = $1 and clave = 'principal'`, [C])).rows[0];
  // Un buzón que llega después de la «principal» entra en ella solo (migración 013).
  await buzon(BETO);
  // «Webinar» es una «Lista del cliente»: no es de prospección por señal.
  k.webinar = (await q(
    `insert into sdr.campana (client_id, clave, nombre, tipo, estado, cuentas_por_dia, calibracion_mails, ajustes)
     values ($1, 'webinar', 'Webinar', 'lista', 'activa', 5, 1, $2) returning *`,
    [C, { propuesta: 'Webinar', links_permitidos: ['https://cliente-c.test/webinar'], link_agenda: 'https://agenda.test/cliente-c' }])).rows[0];
  await q(`insert into sdr.campana_buzon (client_id, campana_id, account_id)
           select $1, $2, id from mailgw.account where client_id = $1 and email = $3`, [C, k.webinar.id, BETO]);
  k.otra = (await q(
    `insert into sdr.campana (client_id, clave, nombre, tipo, estado, cuentas_por_dia) values ($1, 'otra', 'Otra', 'prospeccion', 'activa', 3) returning *`,
    [C])).rows[0];
  const t = newToken();
  await store.createToken(C, 'mcp', t.hash, ['read', 'send', 'sdr'], null);
  tok = t.token;
});

after(async () => {
  await q(`delete from mailgw.client where id = $1`, [C]);
  await new Promise((r) => server.close(r));
  await smtp.close();
  await store.closePool();
});

const ids = {};

test('campañas MCP: un buzón nuevo entra solo en la «principal»', async () => {
  const bz = (await q(
    `select a.email from sdr.campana_buzon b join mailgw.account a on a.id = b.account_id where b.campana_id = $1 order by a.email`,
    [k.principal.id])).rows.map((r) => r.email);
  assert.deepEqual(bz, [BETO, DARIO]);
});

test('campañas MCP: cuentas y personas van a su campaña; sin campaña, a la de la cuenta o la «principal»', async () => {
  const sin = await ok('registro_guardar_cuenta', { nombre: 'Acme', dominio: 'acme.test', ...META });
  assert.equal(sin.cuenta.campana_id, k.principal.id);
  const web = await ok('registro_guardar_cuenta', { nombre: 'Beta', dominio: 'beta.test', campana: 'webinar', ...META });
  assert.equal(web.cuenta.campana_id, k.webinar.id);
  assert.equal((await call('registro_guardar_cuenta', { nombre: 'X', dominio: 'x.test', campana: 'no-existe', ...META })).status, 404);
  ids.acme = sin.cuenta.id;
  ids.beta = web.cuenta.id;

  // Una persona nueva sin campaña va a la de su cuenta.
  const ana = await ok('registro_guardar_prospecto', { cuenta_id: ids.beta, nombre: 'Ana', email: 'ana@beta.test', ...META });
  assert.equal(ana.prospecto.campana_id, k.webinar.id);
  ids.ana = ana.prospecto.id;
  const juan = await ok('registro_guardar_prospecto', { cuenta_id: ids.acme, nombre: 'Juan', email: 'juan@acme.test', ...META });
  assert.equal(juan.prospecto.campana_id, k.principal.id);
  ids.juan = juan.prospecto.id;

  // Las aprobaciones y los pedidos quedan en la campaña de la persona (o la que se pasa).
  const ap = await ok('registro_pedir_aprobacion', { tipo: 'otro', prospecto_id: ids.ana, contenido: { contexto: 'x' }, ...META });
  assert.equal(ap.aprobacion.campana_id, k.webinar.id);
  const ped = await ok('registro_pedir', { para_bot: 'correo', que: 'mirá a Ana', prospecto_id: ids.ana, ...META });
  assert.equal(ped.pedido.campana_id, k.webinar.id);
  const ped2 = await ok('registro_pedir', { para_bot: 'senales', que: '3 cuentas', campana: 'otra', bot: 'orquestador' });
  assert.equal(ped2.pedido.campana_id, k.otra.id);
  const mal = await call('registro_pedir', { para_bot: 'correo', que: 'mirá a Ana', prospecto_id: ids.ana, campana: 'otra', ...META });
  assert.equal(mal.status, 409);
  assert.equal(mal.error.code, 'en_otra_campana');
});

test('campañas MCP: una persona en una sola campaña activa; una cuenta en contacto no entra en otra de prospección', async () => {
  // Investigada todavía: se la puede pasar de campaña.
  const movida = await ok('registro_guardar_prospecto', { id: ids.juan, campana: 'otra', ...META });
  assert.equal(movida.prospecto.campana_id, k.otra.id);
  await ok('registro_guardar_prospecto', { id: ids.juan, campana: 'principal', ...META });
  // En contacto por una campaña activa: no.
  await ok('registro_guardar_prospecto', { id: ids.juan, estado: 'en_contacto', ...META });
  const en = await call('registro_guardar_prospecto', { id: ids.juan, campana: 'otra', ...META });
  assert.equal(en.status, 409);
  assert.equal(en.error.code, 'en_otra_campana');
  assert.match(en.error.message, /Principal/);

  await ok('registro_guardar_cuenta', { id: ids.acme, estado: 'en_contacto', ...META });
  const cuenta = await call('registro_guardar_cuenta', { id: ids.acme, campana: 'otra', ...META });
  assert.equal(cuenta.error.code, 'en_otra_campana');
  // Otra persona de esa cuenta en otra campaña de prospección, tampoco; en una «Lista del cliente», sí.
  const otraPersona = await call('registro_guardar_prospecto', { cuenta_id: ids.acme, nombre: 'Eva', email: 'eva@acme.test', campana: 'otra', ...META });
  assert.equal(otraPersona.error.code, 'en_otra_campana');
  const enLista = await ok('registro_guardar_prospecto', { cuenta_id: ids.acme, nombre: 'Eva', email: 'eva@acme.test', campana: 'webinar', ...META });
  assert.equal(enLista.prospecto.campana_id, k.webinar.id);
});

// Una persona nueva de la cuenta Beta, en el webinar.
const nueva = async (nombre) => (await ok('registro_guardar_prospecto', {
  cuenta_id: ids.beta, nombre, email: `${nombre.toLowerCase()}@beta.test`, ...META })).prospecto;
const guardar = (prospectoId, extra = {}) => call('mensaje_guardar', {
  prospecto_id: prospectoId, paso: 'mail-1', asunto: 'Webinar de QA', texto: 'Hola,\n¿te sumás al webinar?', ...REDACTOR, ...extra });
const enviar = (mensajeId, extra = {}) => call('send', { mailbox: BETO, mensaje_id: mensajeId, idempotency_key: `${mensajeId}:envio`, ...CORREO, ...extra });

test('campañas MCP: al escribir y al enviar, links permitidos, calibración de la campaña y buzón de la campaña', async () => {
  // Links: uno que no está permitido se rechaza al guardar el texto; el permitido, la agenda y el dominio de la firma, no.
  const link = await guardar(ids.ana, { texto: 'Mirá https://otro-sitio.test/promo y www.otro.test' });
  assert.equal(link.error.code, 'link_no_permitido');
  assert.match(link.error.message, /otro-sitio\.test\/promo/);
  assert.match(link.error.message, /www\.otro\.test/);

  // La campaña calibra su primer mail (calibracion_mails 1), aunque el cliente ya no calibre: el texto
  // nace con su aprobación, en la campaña de la persona, y no sale hasta que se decide.
  const texto = 'Hola Ana,\nInscribite en https://cliente-c.test/webinar?utm=sdr.\nAgenda: https://agenda.test/cliente-c\nhttps://www.cliente-c.test/equipo';
  const g = await guardar(ids.ana, { texto });
  assert.equal(g.status, 200, JSON.stringify(g.error));
  assert.equal(g.data.mensaje.estado, 'para_aprobar');
  assert.match(g.data.nota, /La campaña «Webinar» está en calibración/);
  ids.mAna = g.data.mensaje.id;
  const sinAp = await enviar(ids.mAna);
  assert.equal(sinAp.error.code, 'mensaje_no_listo');
  assert.match(sinAp.error.message, /espera su aprobación/);
  const ap = (await q(`select * from sdr.aprobacion where id = $1`, [g.data.mensaje.aprobacion_id])).rows[0];
  assert.equal(ap.campana_id, k.webinar.id);
  assert.equal(ap.tipo, 'calibracion_mail');
  await ok('registro_aprobar', { id: ap.id, decision: 'aprobada', operador: 'Ignacio', bot: 'orquestador' });

  // Lo que espera al bot correo viene con un buzón de la campaña.
  const listos = await ok('mensaje_pendientes', { canal: 'mail', campana: 'webinar', ...CORREO });
  assert.deepEqual(listos.mensajes.map((m) => [m.mensaje_id, m.buzon]), [[ids.mAna, BETO]]);
  const n = smtp.received.length;
  const env = await enviar(ids.mAna);
  assert.equal(env.status, 200, JSON.stringify(env.error));
  assert.ok(env.data.message_id);
  assert.equal(smtp.received.length, n + 1);
  assert.deepEqual(smtp.received.at(-1).user, BETO);

  // Por un buzón que no es de la campaña no sale.
  const bruno = await nueva('Bruno');
  const gb = await guardar(bruno.id);
  assert.equal(gb.data.mensaje.estado, 'listo', 'calibrada la campaña, el segundo no necesita aprobación');
  const fuera = await enviar(gb.data.mensaje.id, { mailbox: DARIO });
  assert.equal(fuera.status, 422);
  assert.equal(fuera.error.code, 'buzon_fuera_de_campana');
  assert.equal(smtp.received.length, n + 1);

  // Calibrada la campaña, el segundo mail de Ana sale sin aprobación. Juan, de la «principal», nunca la necesitó.
  await mandarMail(okT, tok, { mailbox: BETO, prospecto_id: ids.ana, paso: 'mail-2', text: 'Hola Ana, ¿pudiste verlo?' });
  assert.match(smtp.received.at(-1).raw, /Subject: Re: Webinar de QA/);
  await mandarMail(okT, tok, { mailbox: DARIO, prospecto_id: ids.juan, subject: 'QA', text: 'Hola Juan' });
  assert.equal(smtp.received.length, n + 3);
});

test('campañas MCP: la campaña de un mail sale de sus destinatarios, no del prospecto_id que elige quien llama', async () => {
  // Una persona nueva del webinar, que vuelve a calibrar su primer mail.
  await q(`update sdr.campana set calibracion_mails = 2 where id = $1`, [k.webinar.id]);
  const lia = await nueva('Lia');
  assert.equal(lia.campana_id, k.webinar.id);
  const base = { mailbox: BETO, subject: 'Webinar', text: 'Hola Lía', ...CORREO };
  const n = smtp.received.length;

  // Por la herramienta, un mail suelto a alguien del registro no sale: ni con el prospecto_id de Juan
  // («principal», sin calibración), ni sumándola en copia, ni sin prospecto_id, ni escrita como grupo.
  for (const [clave, args] of [
    ['lia:intento-1', { to: 'lia@beta.test', prospecto_id: ids.juan }],
    ['lia:intento-2', { mailbox: DARIO, to: 'juan@acme.test', cc: 'lia@beta.test', prospecto_id: ids.juan }],
    ['lia:intento-3', { to: 'Lía <lia@beta.test>' }],
    ['lia:intento-4', { mailbox: DARIO, to: 'alguien@fuera.test', bcc: 'lia@beta.test' }],
    ['lia:intento-6', { mailbox: DARIO, to: 'Lista: lia@beta.test;' }],
  ]) {
    const r = await call('send', { ...base, ...args, idempotency_key: clave });
    assert.equal(r.error?.code, 'mensaje_requerido', `${clave}: ${JSON.stringify(r)}`);
    assert.equal(r.status, 422);
  }
  // Su texto guardado calibra con su campaña, y pasar el prospecto_id de Juan al enviarlo no cambia nada.
  const g = await guardar(lia.id);
  assert.equal(g.data.mensaje.estado, 'para_aprobar');
  const conOtroId = await enviar(g.data.mensaje.id, { prospecto_id: ids.juan });
  assert.equal(conOtroId.error.code, 'mensaje_no_listo');
  // Ni se le suman destinatarios a un mensaje guardado.
  const conCopia = await enviar(g.data.mensaje.id, { cc: 'otra@beta.test' });
  assert.equal(conCopia.error.code, 'invalid_request');
  assert.equal(smtp.received.length, n);

  // Detrás de la herramienta, el envío vuelve a mirar a quién va el mail de verdad.
  const envio = (args) => sdr.controlarEnvio(C, { mailbox: BETO, subject: 'Webinar', text: 'Hola Lía', idempotency_key: 'lia:control', ...args }, 'send');
  await assert.rejects(envio({ to: 'lia@beta.test', prospecto_id: ids.juan }), (e) => e.code === 'destinatario_no_coincide' && e.status === 422);
  await assert.rejects(envio({ mailbox: DARIO, to: 'juan@acme.test', cc: 'lia@beta.test', prospecto_id: ids.juan }), (e) => e.code === 'en_otra_campana');
  // Sin prospecto_id, el destinatario igual trae su campaña: calibración, buzón y links.
  await assert.rejects(envio({ to: 'Lía <lia@beta.test>' }), (e) => e.code === 'aprobacion_requerida' && /Webinar/.test(e.message));
  await assert.rejects(envio({ mailbox: DARIO, to: 'lia@beta.test' }), (e) => e.code === 'buzon_fuera_de_campana');
  await assert.rejects(envio({ to: 'lia@beta.test', text: 'Mirá https://otro-sitio.test' }), (e) => e.code === 'link_no_permitido');
  // Y el control final usa los destinatarios que van al SMTP: Lía es del webinar aunque el mail se
  // haya decidido con la «principal».
  await assert.rejects(correo.controlarDestinatarios(C, ['lia@beta.test'], 'send', null, k.principal.id), (e) => e.code === 'en_otra_campana');

  // A alguien que no es prospecto, como antes; y lo manda el bot correo.
  const otroBot = await call('send', { ...base, ...REDACTOR, mailbox: DARIO, to: 'alguien@fuera.test', text: 'Hola', idempotency_key: 'fuera:mail-0' });
  assert.equal(otroBot.error.code, 'no_es_tu_tarea');
  await ok('send', { ...base, mailbox: DARIO, to: 'alguien@fuera.test', text: 'Hola', idempotency_key: 'fuera:mail-1' });
  assert.equal(smtp.received.length, n + 1);
  await q(`update sdr.campana set calibracion_mails = 1 where id = $1`, [k.webinar.id]);
});

test('campañas MCP: CAN-SPAM, el pie y la baja en el idioma de la campaña', async () => {
  const qp = (raw) => Buffer.from(raw.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
  const antes = (await q(`select ajustes from sdr.campana where id = $1`, [k.webinar.id])).rows[0].ajustes;
  const mia = await nueva('Mia');
  const noa = await nueva('Noa');
  await q(`update sdr.cliente_config set ajustes = ajustes || $2 where client_id = $1`, [C, { direccion_postal: 'Cliente C LLC\n1234 Main St\nMiami, FL 33131' }]);
  await q(`update sdr.campana set ajustes = ajustes || '{"can_spam": true, "idioma": "English (US)"}' where id = $1`, [k.webinar.id]);
  let deNoa;
  try {
    const n = smtp.received.length;
    await mandarMail(okT, tok, { mailbox: BETO, prospecto_id: mia.id, subject: 'QA webinar', text: 'Hi Mia,\nare you joining the webinar?' });
    assert.equal(smtp.received.length, n + 1);
    const raw = smtp.received.at(-1).raw;
    assert.match(raw, /^List-Unsubscribe: <mailto:beto@[^?]+\?subject=unsubscribe>/m);
    const cuerpo = qp(raw);
    assert.match(cuerpo, /are you joining the webinar\?\r?\n\r?\n--\r?\nCliente C LLC, 1234 Main St, Miami, FL 33131\r?\nIf you would rather not hear from us, just reply "unsubscribe"/);
    // Contestar «STOP» es una baja.
    const { esBaja } = await import('../src/sdr/correo.mjs');
    for (const t of ['STOP', 'Opt out', 'please remove me', 'Unsubscribe me.']) assert.ok(esBaja({ subject: 'Re: QA webinar', reply_text: t }), t);
    assert.ok(!esBaja({ subject: 'Re: QA webinar', reply_text: 'Stop by our booth!' }));
    // Si la dirección se borra con la campaña ya activa, no sale nada sin el pie.
    deNoa = (await ok('mensaje_guardar', { prospecto_id: noa.id, paso: 'mail-1', asunto: 'Webinar', texto: 'Hola Noa, último recordatorio', ...REDACTOR })).mensaje;
    await q(`update sdr.cliente_config set ajustes = ajustes - 'direccion_postal' where client_id = $1`, [C]);
    const sinDireccion = await enviar(deNoa.id);
    assert.equal(sinDireccion.error?.code, 'sin_direccion_postal', JSON.stringify(sinDireccion));
    assert.equal(smtp.received.length, n + 1, 'no salió');
  } finally {
    await q(`update sdr.campana set ajustes = $2 where id = $1`, [k.webinar.id, antes]);
    await q(`update sdr.cliente_config set ajustes = ajustes - 'direccion_postal' where client_id = $1`, [C]);
  }
  // Sin CAN-SPAM, el mail sale como lo escribió el redactor.
  const sinPie = await enviar(deNoa.id);
  assert.equal(sinPie.status, 200, JSON.stringify(sinPie.error));
  assert.match(smtp.received.at(-1).raw, /ltimo recordatorio/);
  assert.doesNotMatch(smtp.received.at(-1).raw, /List-Unsubscribe|rather not hear/);
});

test('campañas MCP: una campaña en pausa no manda mails nuevos ni toma personas nuevas', async () => {
  // Un texto que quedó listo antes de la pausa tampoco sale.
  const olga = await nueva('Olga');
  const listo = (await ok('mensaje_guardar', { prospecto_id: olga.id, paso: 'mail-1', asunto: 'Webinar', texto: 'Hola Olga, un recordatorio', ...REDACTOR })).mensaje;
  await q(`update sdr.campana set estado = 'pausada' where id = $1`, [k.webinar.id]);
  const n = smtp.received.length;
  const mail = await enviar(listo.id);
  assert.equal(mail.status, 409);
  assert.equal(mail.error.code, 'campana_inactiva');
  assert.match(mail.error.message, /Webinar.*pausada/);
  assert.deepEqual((await ok('mensaje_pendientes', { canal: 'mail', campana: 'webinar', ...CORREO })).mensajes, []);
  const escribir = await guardar(ids.ana, { paso: 'mail-3', texto: 'Hola Ana, un recordatorio' });
  assert.equal(escribir.error.code, 'campana_inactiva');
  assert.equal(smtp.received.length, n);
  const otra = await call('registro_guardar_prospecto', { cuenta_id: ids.beta, nombre: 'Pía', email: 'pia@beta.test', ...META });
  assert.equal(otra.error.code, 'campana_inactiva');
  // Una persona de una campaña en pausa se puede pasar a otra (ya no está en contacto activo por ella).
  const movida = await ok('registro_guardar_prospecto', { id: ids.ana, campana: 'otra', ...META });
  assert.equal(movida.prospecto.campana_id, k.otra.id);
  await q(`update sdr.campana set estado = 'activa' where id = $1`, [k.webinar.id]);
});

test('campañas MCP: registro_resumen trae el detalle por campaña, y con campana sólo esa', async () => {
  const todo = await ok('registro_resumen', { bot: 'orquestador', tarea: 'resumen' });
  const claves = todo.por_campana.map((k) => k.clave);
  assert.deepEqual(claves.slice(0, 1), ['principal'], 'la principal primero');
  for (const x of ['webinar', 'otra']) assert.ok(claves.includes(x), x);
  // Lo del cliente es la suma de sus campañas.
  const suma = {};
  for (const k of todo.por_campana) for (const [t, n] of Object.entries(k.eventos)) suma[t] = (suma[t] ?? 0) + n;
  assert.deepEqual(suma, todo.eventos);
  assert.ok(Object.keys(todo.eventos).length > 0, 'hubo actividad en las pruebas de arriba');
  assert.deepEqual(todo.calibracion, todo.por_campana[0].calibracion, 'la del cliente es la de la principal');

  const w = await ok('registro_resumen', { ...META, campana: 'webinar' });
  const enLista = todo.por_campana.find((x) => x.clave === 'webinar');
  assert.equal(w.campana.nombre, 'Webinar');
  assert.deepEqual(w.eventos, enLista.eventos);
  assert.deepEqual(w.prospectos_por_estado, enLista.prospectos_por_estado);
  assert.equal(w.calibracion.total, 1, 'la calibración propia de la campaña');
  assert.equal(w.por_campana, undefined);
  assert.equal((await call('registro_resumen', { ...META, campana: 'no-existe' })).status, 404);
});

test('campañas MCP: un cliente sin el SDR no tiene campañas ni calibración', async () => {
  const D = 'cmc-sin-sdr';
  await store.upsertClient(D, 'Sólo correo');
  try {
    await store.upsertAccount({
      client_id: D, email: DARIO, display_name: null, username: DARIO, secret_enc: encryptSecret(USERS[DARIO], aadFor(D, DARIO)),
      imap_host: HOST, imap_port: PORTS.imaps, imap_security: 'tls', smtp_host: HOST, smtp_port: PORTS.smtps, smtp_security: 'tls',
      timezone: 'America/Argentina/Buenos_Aires', daily_send_cap: 40, append_sent: false,
    });
    const t = newToken();
    await store.createToken(D, 'correo', t.hash, ['read', 'send'], null);
    const r = await api.call(t.token, 'send', { mailbox: DARIO, to: 'x@otro.test', subject: 'Hola', text: 'Ver https://lo-que-sea.test', idempotency_key: 'sin-sdr-1' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await q(`select count(*)::int n from sdr.campana where client_id = $1`, [D])).rows[0].n, 0);
  } finally {
    await q(`delete from mailgw.client where id = $1`, [D]);
  }
});
