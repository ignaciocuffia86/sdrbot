// Los bots de Grok entran a /mcp con OAuth y el usuario bot del cliente (docs/31 §3.1, etapa A1):
// el 401 de /mcp con la metadata, el token de los bots (mgb_) que sirve sólo en /mcp y el del panel
// (mgp_) que sirve sólo en /mcp/panel, la página de ingreso que no mezcla usuarios y recursos, el
// usuario bot que no entra al panel, la renovación, la desconexión y el paso del alta.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as store from '../src/store.mjs';
import * as sdr from '../src/sdr/store.mjs';
import { startServer } from '../src/server.mjs';
import { activate, createUser } from '../src/admin/auth.mjs';
import * as S from '../src/admin/servicio.mjs';

process.env.OAUTH_FIRMA ??= crypto.randomBytes(32).toString('base64');
process.env.MAILGW_LIMITE_IP ??= '100000';
process.env.MAILGW_LIMITE_USUARIO ??= '100000';

const A = 'mcpb-a';
const B = 'mcpb-b';
const PW = 'contrasena-larga-de-los-bots';
const RU = 'https://www.cursor.com/agents/mcp/oauth/callback';
let server, base;
const u = {};

before(async () => {
  await store.asOwner(async (c) => {
    for (const id of [A, B]) await c.query(`insert into mailgw.client (id, name) values ($1, $2) on conflict do nothing`, [id, `Cliente ${id}`]);
  });
  await sdr.setConfig(A, { bots_activos: ['orquestador', 'senales', 'redactor', 'linkedin', 'correo'] });
  const op = await createUser({ email: 'op@mcpb-bigua.test', name: 'Operador', role: 'bigua_admin' });
  await activate(op.setupToken, PW);
  u.op = op.user;
  // El usuario bot lo crea Biguá desde el panel, como un usuario del cliente marcado bot.
  const r = await S.usuarioClienteCrear({ user: u.op, params: { client: A }, body: { email: 'bots+a@mcpb.test', name: 'Bots de A', bot: true } });
  assert.equal(r.user.role, 'bot');
  await activate(r.setup_token, PW);
  u.bot = r.user;
  const persona = await createUser({ email: 'ana@mcpb-a.test', name: 'Ana', role: 'client_admin', clientId: A });
  await activate(persona.setupToken, PW);
  u.ana = persona.user;
  server = await startServer(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

const form = (o) => new URLSearchParams(o).toString();
const post = (path, body) => fetch(`${base}${path}`, {
  method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form(body),
});
const oculto = (html, nombre) => new RegExp(`name="${nombre}" value="([^"]+)"`).exec(html)?.[1]?.replace(/&amp;/g, '&');

async function rpc(path, token, method, params = {}) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18',
      ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { status: res.status, headers: res.headers, body };
}

function pkce() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  return { verifier, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') };
}

async function registrar() {
  const r = await fetch(`${base}/oauth/register`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Grok Bot', redirect_uris: [RU] }),
  });
  assert.equal(r.status, 201);
  return r.json();
}

// authorize → ingresar; devuelve la página que sigue (consentimiento o error) y el pedido.
async function ingresar(clientId, email, { recurso, challenge }) {
  const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: RU, state: 'st',
    code_challenge: challenge, code_challenge_method: 'S256', ...(recurso ? { resource: recurso } : {}) });
  const pag = await fetch(`${base}/oauth/authorize?${q}`);
  assert.equal(pag.status, 200);
  const pedido = oculto(await pag.text(), 'pedido');
  const ing = await post('/oauth/login', { pedido, paso: 'ingresar', email, password: PW });
  return { pedido, status: ing.status, html: await ing.text() };
}

async function conectar(email, recurso, destino) {
  const cli = await registrar();
  const { verifier, challenge } = pkce();
  const { pedido, html } = await ingresar(cli.client_id, email, { recurso, challenge });
  const fin = await post('/oauth/login', { pedido, login: oculto(html, 'login'), paso: 'autorizar', ...(destino ? { destino } : {}) });
  assert.equal(fin.status, 302);
  const code = new URL(fin.headers.get('location')).searchParams.get('code');
  const tok = await post('/oauth/token', { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: cli.client_id });
  assert.equal(tok.status, 200);
  return { cli, html, ...(await tok.json()) };
}

test('/mcp sin token: 401 con la metadata de los bots, que apunta al mismo servidor de autorización', async () => {
  const r = await rpc('/mcp', null, 'tools/list');
  assert.equal(r.status, 401);
  assert.match(r.headers.get('www-authenticate'), /resource_metadata="http:\/\/127\.0\.0\.1:\d+\/\.well-known\/oauth-protected-resource\/mcp"/);
  const prm = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json();
  assert.equal(prm.resource, `${base}/mcp`);
  assert.deepEqual(prm.authorization_servers, [base]);
  assert.deepEqual(prm.scopes_supported, ['bot']);
  // La del panel no cambia.
  const panel = await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp/panel`)).json();
  assert.equal(panel.resource, `${base}/mcp/panel`);
});

test('el usuario bot conecta los bots: token mgb_ que anda en /mcp con su cliente, no en /mcp/panel', async () => {
  const t = await conectar(u.bot.email, `${base}/mcp`);
  assert.match(t.html, /Conectar los bots/);
  assert.match(t.access_token, /^mgb_/);
  assert.equal(t.scope, 'bot');

  const lista = await rpc('/mcp', t.access_token, 'tools/list');
  assert.equal(lista.status, 200);
  const nombres = lista.body.result.tools.map((x) => x.name);
  for (const n of ['reglas_manual', 'registro_buscar', 'enviar', 'buzones', 'eventos_nuevos']) assert.ok(nombres.includes(n), n);
  // La consulta automática de Grok sólo acepta herramientas marcadas de sólo lectura (docs/36): eventos_nuevos
  // lo es; ninguna otra lleva la marca.
  const anotadas = lista.body.result.tools.filter((x) => x.annotations?.readOnlyHint).map((x) => x.name);
  assert.deepEqual(anotadas, ['eventos_nuevos']);

  // Trabaja como el cliente A: la operación queda en la auditoría de A, con el usuario bot.
  const buz = await rpc('/mcp', t.access_token, 'tools/call', { name: 'buzones', arguments: {} });
  assert.equal(buz.status, 200);
  assert.ok(!buz.body.result.isError, JSON.stringify(buz.body.result));
  const { rows } = await store.asOwner((c) => c.query(
    `select client_id, detail from mailgw.audit_log where op = 'mailboxes' order by id desc limit 1`));
  assert.equal(rows[0].client_id, A);
  assert.equal(rows[0].detail.via, `oauth:${u.bot.email}`);

  // El token de los bots no entra al MCP del panel.
  assert.equal((await rpc('/mcp/panel', t.access_token, 'tools/list')).status, 401);

  // La renovación da otro token de los bots.
  const nuevo = await post('/oauth/token', { grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: t.cli.client_id });
  assert.equal(nuevo.status, 200);
  const n = await nuevo.json();
  assert.match(n.access_token, /^mgb_/);
  assert.equal((await rpc('/mcp', t.access_token, 'tools/list')).status, 401, 'el acceso anterior deja de servir');
  assert.equal((await rpc('/mcp', n.access_token, 'tools/list')).status, 200);
});

test('cada recurso con su usuario: una persona no conecta los bots y el usuario bot no conecta el panel', async () => {
  const cli = await registrar();
  const persona = await ingresar(cli.client_id, u.ana.email, { recurso: `${base}/mcp`, challenge: pkce().challenge });
  assert.equal(persona.status, 400);
  assert.match(persona.html, /Los bots de Grok los conecta Biguá/);

  const bot = await ingresar(cli.client_id, u.bot.email, { recurso: `${base}/mcp/panel`, challenge: pkce().challenge });
  assert.equal(bot.status, 400);
  assert.match(bot.html, /no entra al panel/);

  // Sin resource, decide el rol: el token de una persona es del panel y no entra a /mcp.
  const t = await conectar(u.ana.email, null);
  assert.match(t.access_token, /^mgp_/);
  assert.equal((await rpc('/mcp', t.access_token, 'tools/list')).status, 401);
});

test('el usuario bot no entra al panel web', async () => {
  const r = await fetch(`${base}/admin/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mailgw-admin': '1' },
    body: JSON.stringify({ email: u.bot.email, password: PW }) });
  assert.equal(r.status, 401);
  assert.match((await r.json()).error.message, /bots de Grok/);
});

test('el alta cuenta a los bots conectados por OAuth; desactivar el usuario bot los desconecta', async () => {
  const t = await conectar(u.bot.email, `${base}/mcp`);
  const alta = await S.altaVer({ user: u.op, params: { client: A } });
  const llegan = (x) => x.pasos.find((p) => p.clave === 'bots').partes.find((y) => y.titulo === 'Los bots llegan al gateway');
  assert.equal(llegan(alta).hecho, true, JSON.stringify(alta.pasos.find((p) => p.clave === 'bots')));
  // El usuario bot no cuenta como usuario del cliente.
  const usuarios = alta.pasos.find((p) => p.clave === 'usuario');
  assert.ok(usuarios);

  await S.usuarioEstado({ user: u.op, params: { id: u.bot.id }, body: { active: false } });
  assert.equal((await rpc('/mcp', t.access_token, 'tools/list')).status, 401);
  const despues = await S.altaVer({ user: u.op, params: { client: A } });
  assert.equal(llegan(despues).hecho, false);

  // Un cliente sin usuario bot ni token sigue sin el paso.
  await assert.rejects(S.usuarioClienteCrear({ user: { ...u.op, role: 'client_admin', client_id: B }, params: { client: B },
    body: { email: 'bots+b@mcpb.test', name: 'Bots de B', bot: true } }));
});

test('lo simple: un operador de Biguá conecta los bots eligiendo el cliente, sin usuario ni contraseña del bot', async () => {
  // Un cliente con el SDR y sin usuario bot: el gateway lo crea solo.
  const C = 'mcpb-c';
  await store.asOwner((c) => c.query(`insert into mailgw.client (id, name) values ($1, 'Cliente C') on conflict do nothing`, [C]));
  await sdr.setConfig(C, { bots_activos: ['orquestador'] });

  const cli = await registrar();
  const { verifier, challenge } = pkce();
  const { pedido, html } = await ingresar(cli.client_id, u.op.email, { recurso: `${base}/mcp`, challenge });
  assert.match(html, /Conectar los bots/);
  assert.match(html, /value="cliente:mcpb-c"/);
  assert.match(html, /value="cliente:mcpb-a"/);
  assert.doesNotMatch(html, /value="cliente:mcpb-b"/, 'sin el SDR activado no aparece');
  assert.doesNotMatch(html, /value="panel"/, 'el conector de los bots no ofrece el panel');

  // Sin elegir cliente no sale el código.
  const sin = await post('/oauth/login', { pedido, login: oculto(html, 'login'), paso: 'autorizar' });
  assert.equal(sin.status, 400);
  const fin = await post('/oauth/login', { pedido, login: oculto(html, 'login'), paso: 'autorizar', destino: `cliente:${C}` });
  assert.equal(fin.status, 302);
  const code = new URL(fin.headers.get('location')).searchParams.get('code');
  const tok = await (await post('/oauth/token', { grant_type: 'authorization_code', code, code_verifier: verifier, client_id: cli.client_id })).json();
  assert.match(tok.access_token, /^mgb_/);

  // El token es del usuario bot de C, que se creó sin contraseña, y trabaja como C.
  const { rows: bots } = await store.asOwner((c) => c.query(
    `select email, password_hash from mailgw.admin_user where client_id = $1 and role = 'bot'`, [C]));
  assert.deepEqual(bots.map((x) => x.email), [`bots+${C}@sdrbot.bigua.lat`]);
  assert.equal(bots[0].password_hash, null);
  assert.equal((await rpc('/mcp', tok.access_token, 'tools/call', { name: 'buzones', arguments: {} })).status, 200);
  const { rows } = await store.asOwner((c) => c.query(
    `select client_id from mailgw.audit_log where op = 'mailboxes' order by id desc limit 1`));
  assert.equal(rows[0].client_id, C);
  const { rows: aud } = await store.asOwner((c) => c.query(
    `select actor_user_id from mailgw.audit_log where op = 'admin.bots.conectar' and client_id = $1`, [C]));
  assert.equal(aud[0].actor_user_id, u.op.id);

  // Ese usuario bot no entra con ninguna contraseña.
  const r = await fetch(`${base}/admin/api/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-mailgw-admin': '1' },
    body: JSON.stringify({ email: `bots+${C}@sdrbot.bigua.lat`, password: PW }) });
  assert.equal(r.status, 401);

  // Una segunda conexión reusa el mismo usuario bot.
  await conectar(u.op.email, `${base}/mcp`, `cliente:${C}`);
  const { rows: otra } = await store.asOwner((c) => c.query(`select count(*)::int as n from mailgw.admin_user where client_id = $1 and role = 'bot'`, [C]));
  assert.equal(otra[0].n, 1);
});

test('un operador sin resource elige: el panel con su usuario, o los bots de un cliente', async () => {
  const panel = await conectar(u.op.email, null, 'panel');
  assert.match(panel.html, /value="panel"/);
  assert.match(panel.access_token, /^mgp_/);
  const bots = await conectar(u.op.email, null, `cliente:${A}`);
  assert.match(bots.access_token, /^mgb_/);
  // Y con el recurso del panel, el operador va directo al panel, sin elegir.
  const directo = await conectar(u.op.email, `${base}/mcp/panel`);
  assert.match(directo.access_token, /^mgp_/);
});

test('un pedido para los bots nunca da un código del operador, aunque el formulario diga panel o un id suelto', async () => {
  // Un cliente cuyo id es «panel» (es un id válido) no se confunde con la opción del panel.
  await store.asOwner((c) => c.query(`insert into mailgw.client (id, name) values ('panel', 'Cliente Panel') on conflict do nothing`));
  await sdr.setConfig('panel', { bots_activos: ['orquestador'] });
  for (const destino of ['panel', 'mcpb-a', '']) {
    const cli = await registrar();
    const { pedido, html } = await ingresar(cli.client_id, u.op.email, { recurso: `${base}/mcp`, challenge: pkce().challenge });
    const r = await post('/oauth/login', { pedido, login: oculto(html, 'login'), paso: 'autorizar', ...(destino ? { destino } : {}) });
    assert.equal(r.status, 400, `destino «${destino}»`);
  }
  // Elegir al cliente «panel» da los bots de ese cliente, no el panel.
  const t = await conectar(u.op.email, `${base}/mcp`, 'cliente:panel');
  assert.match(t.access_token, /^mgb_/);
  assert.equal((await rpc('/mcp/panel', t.access_token, 'tools/list')).status, 401);
});
