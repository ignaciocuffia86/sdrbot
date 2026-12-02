// La secuencia de canales (docs/35 §5, entrega 5): con «LinkedIn primero», una persona tiene un
// canal activo por vez. El bloqueo del correo, el plazo desde la invitación, la pausa en Dripify
// antes de liberar el correo, el toque previo para quien escribe y la pausa por la web cuando la
// API no puede. Contra la base local, un SMTP de prueba y un Dripify simulado.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import * as store from '../src/store.mjs';
import * as sdr from '../src/sdr/store.mjs';
import * as correo from '../src/sdr/correo.mjs';
import * as dripify from '../src/sdr/dripify.mjs';
import * as secuencia from '../src/sdr/secuencia.mjs';
import { newToken, aadFor, encryptSecret } from '../src/crypto.mjs';
import { startServer } from '../src/server.mjs';
import { startSmtp, gw, EQUIPO, mandarMail, HOST, PORTS, USERS } from './helpers.mjs';

const S = 'sec-s';
const BUZON = 'beto@cliente.test';
const KEY = 'clave-dripify-de-secuencia-1';
const CAMPANA = 66;
let server, api, base, smtp, mock, principal, ruta;
const tok = {};
const P = {};
const SENALES = { bot: 'senales', tarea: 'contactos' };
const REDACTOR = { bot: 'redactor', tarea: 'diaria' };
const LINKEDIN = { bot: 'linkedin', tarea: 'respuestas' };
const CORREO = { bot: 'correo', tarea: 'respuestas' };
const fetchImpl = async () => ({ ok: true, status: 200 });

function dripifyFalso() {
  const s = { leads: new Map(), blacklist: new Set(), rechaza: new Set(), proximo: 700 };
  const srv = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
    const p = new URL(req.url, 'http://x').pathname.replace('/v1/open-api', '');
    const json = (status, b) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(b === undefined ? '' : JSON.stringify(b)); };
    let m;
    if (req.method === 'GET' && p === '/campaigns') return json(200, { items: [{ id: CAMPANA, name: 'Esqueleto', status: 'ACTIVE' }], limit: 100 });
    if (req.method === 'GET' && p === '/custom-lead-fields') return json(200, [{ id: 21, name: 'sdr_nota' }, { id: 22, name: 'sdr_mensaje1' }, { id: 23, name: 'sdr_mensaje2' }]);
    if (req.method === 'POST' && p === `/campaigns/${CAMPANA}/leads`) {
      for (const l of body.leads) {
        const publicId = l.linkedinUrl.split('/in/')[1];
        s.leads.set(publicId, { id: s.proximo++, publicId, linkedinProfileUrl: `https://www.linkedin.com/in/${publicId}/` });
      }
      return json(200, { leadList: { id: 901, name: body.name }, acceptedCount: body.leads.length, duplicateCount: 0 });
    }
    if (req.method === 'POST' && p === '/leads/search') {
      const l = s.leads.get(String(body.linkedinUrl).split('/in/')[1]?.replace(/\/$/, ''));
      return json(200, l ? [l] : []);
    }
    if (req.method === 'PUT' && (m = /^\/leads\/(\d+)\/blacklist$/.exec(p))) {
      if (s.rechaza.has(Number(m[1]))) return json(422, { status: 422, error: 'Unprocessable', message: 'Lead cannot be blacklisted' });
      s.blacklist.add(Number(m[1]));
      return json(204);
    }
    return json(404, { status: 404, message: `sin ruta ${req.method} ${p}` });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ s, srv, url: `http://127.0.0.1:${srv.address().port}` })));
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
};
const sql = (text, params) => store.asOwner((c) => c.query(text, params));
const persona = async (id) => (await sql(`select * from sdr.prospecto where id = $1`, [id])).rows[0];
const hook = async (e, slug) => {
  const res = await fetch(`${base}${ruta}?e=${e}`, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ lead: { linkedinProfileUrl: `https://www.linkedin.com/in/${slug}/` }, campaign: { id: CAMPANA } }) });
  assert.equal(res.status, 200);
};
const haceDias = (prospecto, tipo, dias) => sql(
  `update sdr.evento set at = now() - make_interval(days => $3) where prospecto_id = $1 and tipo = $2`, [prospecto, tipo, dias]);
// El texto del primer mail, como lo guarda el redactor; y el mail entero: el redactor guarda y correo envía.
const texto = (p) => ({ prospecto_id: p.id, paso: 'mail-1', asunto: 'Una idea', texto: `Hola ${p.nombre}.`, ...REDACTOR });
const mail = (p) => mandarMail(ok, tok.s, { mailbox: BUZON, prospecto_id: p.id, subject: 'Una idea', text: `Hola ${p.nombre}.` });
const textos = (n) => ({ nota: `Hola ${n}, ¿conectamos?`, mensaje1: `Gracias por aceptar, ${n}.`, mensaje2: `${n}, retomo.` });

before(async () => {
  mock = await dripifyFalso();
  process.env.MAILGW_DRIPIFY_URL = mock.url;
  smtp = await startSmtp();
  server = await startServer(0);
  base = `http://127.0.0.1:${server.address().port}`;
  api = gw(base);
  await store.upsertClient(S, 'Cliente Secuencia');
  await store.upsertAccount({
    client_id: S, email: BUZON, display_name: 'Beto', username: BUZON,
    secret_enc: encryptSecret(USERS[BUZON], aadFor(S, BUZON)),
    imap_host: HOST, imap_port: PORTS.imaps, imap_security: 'tls',
    smtp_host: HOST, smtp_port: PORTS.smtps, smtp_security: 'tls',
    timezone: 'America/Chicago', daily_send_cap: 40, append_sent: false,
  });
  await sdr.setConfig(S, { calibracion_mails: 0, bots_activos: EQUIPO, zona_horaria: 'America/Chicago' });
  principal = (await sql(`select sdr.campana_principal($1) as id`, [S])).rows[0].id;
  await sql(`update sdr.campana set estado = 'activa', cuentas_por_dia = 5,
                    ajustes = ajustes || '{"canales":"linkedin_luego_correo","dias_sin_aceptar":7}'::jsonb where id = $1`, [principal]);
  await sql(`insert into sdr.campana_buzon (client_id, campana_id, account_id) select $1, $2, id from mailgw.account where client_id = $1 on conflict do nothing`, [S, principal]);
  await dripify.configurar(S, { api_key: KEY, campana_id: CAMPANA });
  ruta = (await dripify.generarWebhook(S)).ruta;
  const { token: t, hash } = newToken();
  await store.createToken(S, 'secuencia', hash, ['read', 'send', 'sdr'], null);
  tok.s = t;
  for (const [k, nombre, url, email] of [['ana', 'Ana', 'ana-sec', true], ['beto', 'Beto', 'beto-sec', false], ['caro', 'Caro', null, true],
    ['dani', 'Dani', 'dani-sec', true], ['eva', 'Eva', 'eva-sec', true], ['fer', 'Fer', 'fer-sec', true], ['gus', 'Gus', 'gus-sec', true]]) {
    P[k] = (await ok(tok.s, 'registro_guardar_prospecto', { nombre, ...(email ? { email: `${k}@lender.test` } : {}),
      ...(url ? { linkedin_url: `https://www.linkedin.com/in/${url}` } : {}), ...SENALES })).prospecto;
  }
});

after(async () => {
  await new Promise((r) => server.close(r));
  await new Promise((r) => mock.srv.close(r));
  await smtp.close();
  delete process.env.MAILGW_DRIPIFY_URL;
  await store.closePool();
});

test('canalQueToca: una sola función decide por dónde se le escribe a cada persona', () => {
  const primero = { ajustes: { canales: 'linkedin_luego_correo' } };
  const todo = { conPerfil: true, conBuzones: true };
  assert.deepEqual(secuencia.canalQueToca({ linkedin_url: 'x', email: 'a@b.c' }, { ajustes: { canales: 'juntos' } }, todo), { canal: null, libre: true }, 'juntos: cada canal lo suyo');
  // Sólo un canal (docs/39): el otro no se usa, aunque la persona lo tenga.
  assert.deepEqual(secuencia.canalQueToca({ linkedin_url: 'x', email: 'a@b.c' }, { ajustes: { canales: 'correo' } }, todo), { canal: 'mail', solo: true });
  assert.deepEqual(secuencia.canalQueToca({ linkedin_url: 'x', email: 'a@b.c' }, { ajustes: { canales: 'linkedin' } }, todo), { canal: 'linkedin', solo: true });
  assert.equal(secuencia.canalQueToca({ email: 'a@b.c' }, { ajustes: { canales: 'linkedin' } }, todo).canal, null, 'sólo LinkedIn y sin URL');
  assert.equal(secuencia.errorDeCanal({ nombre: 'Ana' }, { canal: 'mail', solo: true }, 'linkedin').code, 'canal_no_toca');
  assert.equal(secuencia.canalQueToca({ linkedin_url: 'x', email: 'a@b.c' }, primero, todo).canal, 'linkedin');
  assert.equal(secuencia.canalQueToca({ email: 'a@b.c' }, primero, todo).canal, 'mail', 'sin URL arranca por correo');
  assert.equal(secuencia.canalQueToca({ linkedin_url: 'x', email: 'a@b.c' }, primero, { conPerfil: false, conBuzones: true }).canal, 'mail', 'campaña sin perfil de LinkedIn');
  assert.equal(secuencia.canalQueToca({ linkedin_url: 'x', email: 'a@b.c', canal_activo: 'mail' }, primero, todo).canal, 'mail', 'ya pasó a correo');
  assert.equal(secuencia.canalQueToca({ email: 'a@b.c' }, primero, { conPerfil: true, conBuzones: false }).canal, null);
  // El plazo: desde la invitación; sin ese evento, desde la carga con margen; si aceptó, desde el mensaje 2.
  const dia = 86_400_000;
  const t0 = Date.parse('2026-12-01T12:00:00Z');
  assert.deepEqual(secuencia.vencimiento({ invitacion_at: new Date(t0), cargado_at: new Date(t0 - 3 * dia) }, primero), { causa: 'sin_aceptar', sin_invitacion: false, vence: t0 + 7 * dia });
  assert.equal(secuencia.vencimiento({ cargado_at: new Date(t0) }, primero).vence, t0 + 14 * dia);
  assert.deepEqual(secuencia.vencimiento({ conexion_at: new Date(t0), mensaje2_at: new Date(t0 + 4 * dia) }, primero), { causa: 'sin_responder', vence: t0 + 11 * dia });
});

test('con LinkedIn primero, el correo espera: canal_linkedin_activo', async () => {
  // Ana tiene LinkedIn: arranca por ahí, y un mail no se le escribe (ni sale suelto) ni antes de cargarla.
  await falla(tok.s, 'mensaje_guardar', texto(P.ana), 'canal_linkedin_activo');
  await falla(tok.s, 'send', { mailbox: BUZON, to: P.ana.email, subject: 'Una idea', text: 'Hola Ana.', prospecto_id: P.ana.id,
    idempotency_key: `${P.ana.id}:suelto`, ...CORREO }, 'mensaje_requerido');
  assert.equal(smtp.received.length, 0);
  // Caro no tiene LinkedIn: arranca por correo.
  await mail(P.caro);
  assert.equal((await persona(P.caro.id)).canal_activo, 'mail');

  const carga = [];
  for (const k of ['ana', 'beto', 'dani', 'eva', 'gus']) {
    const g = await ok(tok.s, 'mensaje_guardar', { prospecto_id: P[k].id, paso: 'linkedin', linkedin: textos(P[k].nombre), ...REDACTOR });
    carga.push({ prospecto_id: P[k].id, mensaje_id: g.mensaje.id });
  }
  await ok(tok.s, 'dripify_cargar', { prospectos: carga, idempotency_key: 'sec-carga-1', bot: 'linkedin', tarea: 'carga' });
  assert.equal((await persona(P.ana.id)).canal_activo, 'linkedin');
  for (const k of ['ana-sec', 'beto-sec', 'dani-sec', 'eva-sec', 'gus-sec']) await hook('invitacion', k);

  // A los 3 días de la invitación sigue en LinkedIn.
  await haceDias(P.ana.id, 'linkedin.invitacion', 3);
  assert.equal((await secuencia.avanzar(S)).pedidas, 0);
  await falla(tok.s, 'mensaje_guardar', texto(P.ana), 'canal_linkedin_activo');
  assert.equal(smtp.received.length, 1, 'sólo salió el mail de Caro');
});

test('vencido el plazo, el reloj pausa en Dripify y recién ahí libera el correo, con el toque previo', async () => {
  for (const k of ['ana', 'beto', 'eva']) await haceDias(P[k].id, 'linkedin.invitacion', 8);
  // Dani aceptó, recibió los dos mensajes y no respondió en 7 días.
  await hook('conexion', 'dani-sec');
  await hook('mensaje', 'dani-sec');
  await hook('mensaje', 'dani-sec');
  await haceDias(P.dani.id, 'linkedin.mensaje', 8);
  // A Eva, Dripify no la deja pausar.
  mock.s.rechaza.add(mock.s.leads.get('eva-sec').id);

  const t = await correo.tick({ fetchImpl });
  const pase = t.secuencia.find((x) => x.cliente === S);
  assert.equal(pase.pedidas, 4);
  assert.equal(pase.a_correo, 2, 'Ana y Dani');
  assert.equal(pase.sin_mail, 1, 'Beto');

  const ana = await persona(P.ana.id);
  assert.equal(ana.canal_activo, 'mail');
  assert.equal(ana.proximo_paso, 'mail 1 con contexto de LinkedIn');
  assert.ok(mock.s.blacklist.has(mock.s.leads.get('ana-sec').id), 'pausada en Dripify antes de liberar el correo');
  const h = await ok(tok.s, 'registro_historia', { prospecto_id: P.ana.id, ...REDACTOR });
  assert.ok(h.eventos.some((e) => e.tipo === 'linkedin.pausado'));

  // Sin mail y sin aceptar: «sin respuesta», a 90 días.
  const beto = await persona(P.beto.id);
  assert.equal(beto.estado, 'sin_respuesta');
  assert.equal(beto.canal_activo, null);
  assert.ok((new Date(beto.proximo_fecha) - Date.now()) / 86_400_000 > 85);

  // Quien escribe el mail 1 recibe lo que ya pasó por LinkedIn.
  const agenda = await ok(tok.s, 'registro_agenda', { canal: 'mail', ...REDACTOR });
  const deAna = agenda.prospectos.find((x) => x.id === P.ana.id);
  assert.equal(deAna.toque_previo.perfil, 'principal');
  assert.equal(deAna.toque_previo.textos.mensaje1, 'Gracias por aceptar, Ana.');
  assert.ok(deAna.toque_previo.invitacion_at && deAna.toque_previo.pausado_at);
  assert.ok(agenda.prospectos.some((x) => x.id === P.dani.id), 'aceptó y no respondió: también pasa a correo');

  // Ahora el mail sale; y a LinkedIn no vuelve.
  await mail(P.ana);
  assert.equal(smtp.received.at(-1).to[0], 'ana@lender.test');

  // Eva sigue en LinkedIn: Dripify no la pausó y el correo no se libera.
  const eva = await persona(P.eva.id);
  assert.equal(eva.canal_activo, 'linkedin');
  assert.equal(eva.dripify.freno.pase, true);
  await falla(tok.s, 'mensaje_guardar', texto(P.eva), 'canal_linkedin_activo');
});

test('si la API no puede pausar, lo hace el bot por la web y lo confirma; sin buzones, la persona espera', async () => {
  await falla(tok.s, 'linkedin_pausa_confirmar', { prospecto_id: P.caro.id, ...LINKEDIN }, 'sin_pausa_pedida');
  // La pausa la confirma el bot de LinkedIn, nadie más.
  await falla(tok.s, 'linkedin_pausa_confirmar', { prospecto_id: P.eva.id, ...CORREO }, 'no_es_tu_tarea');
  // Pasó más de un día sin que Dripify la pause: queda marcada y el gateway se lo pide al bot.
  await sql(`update sdr.prospecto set dripify = jsonb_set(dripify, '{freno,desde}', to_jsonb(now() - interval '25 hours')) where id = $1`, [P.eva.id]);
  await correo.tick({ fetchImpl });
  const t = await correo.tick({ fetchImpl });
  assert.equal(t.secuencia.find((x) => x.cliente === S).a_mano, 1);
  const pend = await ok(tok.s, 'registro_pendientes', LINKEDIN);
  assert.ok(pend.pedidos.some((x) => x.prospecto_id === P.eva.id && /linkedin_pausa_confirmar/.test(x.que)));
  assert.equal((await correo.tick({ fetchImpl })).secuencia.find((x) => x.cliente === S).a_mano, 0, 'el pedido se crea una sola vez');

  // La campaña se queda sin buzones: Eva pasa a correo pero no llega al redactor.
  await sql(`delete from sdr.campana_buzon where client_id = $1`, [S]);
  const r = await ok(tok.s, 'linkedin_pausa_confirmar', { prospecto_id: P.eva.id, ...LINKEDIN });
  assert.equal(r.confirmada, true);
  assert.equal(r.esperan_buzones, 1);
  const eva = await persona(P.eva.id);
  assert.equal(eva.canal_activo, 'mail');
  assert.equal(eva.proximo_fecha, null);
  assert.ok(!(await ok(tok.s, 'registro_agenda', { canal: 'mail', ...REDACTOR })).prospectos.some((x) => x.id === P.eva.id));
  const colas = await ok(tok.s, 'trabajo_colas', { bot: 'orquestador', tarea: 'diaria' });
  assert.equal(colas.campanas[0].secuencia.esperan_buzones, 1);
  assert.equal(colas.campanas[0].secuencia.esperan_pausa, 0);

  // Cuando la campaña tiene buzones, el reloj la suelta.
  await sql(`insert into sdr.campana_buzon (client_id, campana_id, account_id) select $1, $2, id from mailgw.account where client_id = $1`, [S, principal]);
  assert.equal((await secuencia.liberar(S)).liberados, 1);
  assert.ok((await ok(tok.s, 'registro_agenda', { canal: 'mail', ...REDACTOR })).prospectos.some((x) => x.id === P.eva.id));
});

test('un freno por una baja no se abandona aunque Dripify lo rechace: sigue pendiente y sale cuando Dripify vuelve', async () => {
  const lead = mock.s.leads.get('gus-sec').id;
  mock.s.rechaza.add(lead);
  await ok(tok.s, 'registro_evento', { tipo: 'baja', prospecto_id: P.gus.id, canal: 'mail', ...CORREO });
  await sql(`update sdr.prospecto set dripify = jsonb_set(dripify, '{freno,desde}', to_jsonb(now() - interval '3 days')) where id = $1`, [P.gus.id]);
  await correo.tick({ fetchImpl });
  await correo.tick({ fetchImpl });
  const pendiente = (await persona(P.gus.id)).dripify.freno;
  assert.equal(pendiente.pendiente, true, 'después de días de rechazos, el freno sigue pendiente');
  assert.equal(pendiente.fallo, undefined);
  assert.ok(!mock.s.blacklist.has(lead));
  // Dripify vuelve a aceptar: el freno se aplica.
  mock.s.rechaza.delete(lead);
  await correo.tick({ fetchImpl });
  assert.ok(mock.s.blacklist.has(lead));
  assert.equal((await persona(P.gus.id)).dripify.estado, 'frenado');
});

test('quien responde sale de la secuencia; y el redactor escribe sólo para el canal que toca', async () => {
  // Una respuesta cierra el canal activo: lo que sigue ya no es la secuencia.
  await ok(tok.s, 'registro_evento', { tipo: 'respuesta', prospecto_id: P.dani.id, canal: 'mail', ...CORREO });
  assert.equal((await persona(P.dani.id)).canal_activo, null);

  await falla(tok.s, 'mensaje_guardar', texto(P.fer), 'canal_linkedin_activo');
  const li = await ok(tok.s, 'mensaje_guardar', { prospecto_id: P.fer.id, paso: 'linkedin', linkedin: textos('Fer'), ...REDACTOR });
  assert.equal(li.mensaje.estado, 'listo');
  // Ana ya pasó a correo: no se le escriben textos de LinkedIn, y no se la vuelve a cargar.
  await falla(tok.s, 'mensaje_guardar', { prospecto_id: P.ana.id, paso: 'linkedin', linkedin: textos('Ana'), ...REDACTOR }, 'canal_no_toca');
  const dos = await ok(tok.s, 'mensaje_guardar', { prospecto_id: P.ana.id, paso: 'mail-2', texto: 'Ana, retomo.', ...REDACTOR });
  assert.equal(dos.mensaje.estado, 'listo');
});

test('los frenos que fallan no tapan a los nuevos: una baja en un perfil sano se aplica aunque haya muchos trabados', async () => {
  // Veinticinco personas a las que Dripify no deja frenar, con su freno pendiente desde antes.
  for (let i = 0; i < 25; i++) {
    const slug = `trabado-${i}-sec`;
    const p = (await ok(tok.s, 'registro_guardar_prospecto', { nombre: `Trabado ${i}`, linkedin_url: `https://www.linkedin.com/in/${slug}`, ...SENALES })).prospecto;
    const lead = { id: mock.s.proximo++, publicId: slug, linkedinProfileUrl: `https://www.linkedin.com/in/${slug}/` };
    mock.s.leads.set(slug, lead);
    mock.s.rechaza.add(lead.id);
    await sql(`update sdr.prospecto set estado = 'en_contacto', actualizado_at = now() - interval '2 days',
                      dripify = jsonb_build_object('estado', 'cargado', 'perfil', 'principal', 'freno', jsonb_build_object('pendiente', true, 'motivo', 'pidió la baja', 'desde', now() - interval '2 days'))
                where id = $1`, [p.id]);
  }
  // Y una baja nueva, de alguien a quien Dripify sí deja frenar.
  const sano = (await ok(tok.s, 'registro_guardar_prospecto', { nombre: 'Sano', email: 'sano@lender.test', linkedin_url: 'https://www.linkedin.com/in/sano-sec', ...SENALES })).prospecto;
  const lead = { id: mock.s.proximo++, publicId: 'sano-sec', linkedinProfileUrl: 'https://www.linkedin.com/in/sano-sec/' };
  mock.s.leads.set('sano-sec', lead);
  await sql(`update sdr.prospecto set estado = 'en_contacto', dripify = '{"estado":"cargado","perfil":"principal"}'::jsonb where id = $1`, [sano.id]);
  await ok(tok.s, 'registro_evento', { tipo: 'baja', prospecto_id: sano.id, canal: 'mail', ...CORREO });

  // La primera vuelta se va en veinte de los trabados; la segunda ya llega a los que no se intentaron.
  // (El cupo de pedidos por minuto a Dripify se pone en cero entre vueltas: acá pasan en milisegundos.)
  const sinCupoUsado = () => sql(`delete from sdr.dripify_uso where client_id = $1`, [S]);
  await sinCupoUsado();
  await dripify.frenarPendientes(S);
  assert.ok(!mock.s.blacklist.has(lead.id), 'la primera vuelta no llega a la baja nueva');
  await sinCupoUsado();
  await dripify.frenarPendientes(S);
  assert.ok(mock.s.blacklist.has(lead.id), 'la baja nueva se aplica en la segunda vuelta');
  assert.equal((await persona(sano.id)).dripify.estado, 'frenado');
  // Los trabados siguen pendientes, y rotan: ninguno se intenta dos veces antes que otro una.
  const { rows } = await sql(`select count(*)::int as n, count(dripify->'freno'->>'intento_at')::int as intentados
                                from sdr.prospecto where client_id = $1 and nombre like 'Trabado %' and dripify->'freno'->>'pendiente' = 'true'`, [S]);
  assert.deepEqual(rows[0], { n: 25, intentados: 25 });
});

test('sólo correo y sólo LinkedIn (docs/39): el otro canal no se usa, y sin respuesta por LinkedIn se cierra', async () => {
  const nueva = async (k, nombre) => {
    P[k] = (await ok(tok.s, 'registro_guardar_prospecto', { nombre, email: `${k}@lender.test`,
      linkedin_url: `https://www.linkedin.com/in/${k}-sec`, ...SENALES })).prospecto;
  };
  await nueva('hugo', 'Hugo');
  await nueva('ines', 'Ines');
  const canales = (v) => sql(`update sdr.campana set ajustes = ajustes || jsonb_build_object('canales', $2::text) where id = $1`, [principal, v]);
  try {
    // Sólo correo: aunque Hugo tenga LinkedIn, le toca correo y no se le escribe por LinkedIn.
    await canales('correo');
    await falla(tok.s, 'mensaje_guardar', { prospecto_id: P.hugo.id, paso: 'linkedin', linkedin: textos('Hugo'), ...REDACTOR }, 'canal_no_toca');
    await ok(tok.s, 'mensaje_guardar', texto(P.hugo));

    // Sólo LinkedIn: a Ines no se le escribe un mail; va a Dripify y corre su plazo.
    await canales('linkedin');
    await falla(tok.s, 'mensaje_guardar', texto(P.ines), 'canal_no_toca');
    const g = await ok(tok.s, 'mensaje_guardar', { prospecto_id: P.ines.id, paso: 'linkedin', linkedin: textos('Ines'), ...REDACTOR });
    await ok(tok.s, 'dripify_cargar', { prospectos: [{ prospecto_id: P.ines.id, mensaje_id: g.mensaje.id }], idempotency_key: 'sec-solo-li',
      bot: 'linkedin', tarea: 'carga' });
    assert.equal((await persona(P.ines.id)).canal_activo, 'linkedin');
    await hook('invitacion', 'ines-sec');
    await haceDias(P.ines.id, 'linkedin.invitacion', 8);
    const enviados = smtp.received.length;
    await correo.tick({ fetchImpl });
    const ines = await persona(P.ines.id);
    assert.ok(mock.s.blacklist.has(mock.s.leads.get('ines-sec').id), 'frenada en Dripify');
    assert.equal(ines.estado, 'sin_respuesta', 'no pasa a correo aunque tenga mail');
    assert.equal(ines.canal_activo, null);
    assert.equal(ines.proximo_paso, 'sin respuesta por LinkedIn: volver a intentar');
    assert.equal(smtp.received.length, enviados);
  } finally {
    await canales('linkedin_luego_correo');
  }
});
