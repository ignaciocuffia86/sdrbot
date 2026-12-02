// Núcleo SDR (etapa 1 de docs/09): reglas publicadas desde el repo, registro de prospección,
// pedidos entre bots, aprobaciones, calibración exigida por el gateway y bitácora. Contra la
// base local, el SMTP de prueba y el Dovecot (para responder un mail real).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import pg from 'pg';
import * as store from '../src/store.mjs';
import * as sdr from '../src/sdr/store.mjs';
import { cargarPlaybooks } from '../src/sdr/playbooks.mjs';
import { normalizeLinkedin } from '../src/sdr/linkedin.mjs';
import { newToken, aadFor, encryptSecret } from '../src/crypto.mjs';
import { startServer } from '../src/server.mjs';
import { startSmtp, gw, runCli, appendTo, rfc822, HOST, PORTS, USERS } from './helpers.mjs';

const A = 'sdr-a';
const B = 'sdr-b';
const BUZON = 'carla@cliente.test';
let server, smtp, api;
const tok = {};

async function token(client, scopes) {
  const { token: t, hash } = newToken();
  await store.createToken(client, `sdr ${scopes.join('+')}`, hash, scopes, null);
  return t;
}

// Llama una herramienta y devuelve { status, data, error }.
async function call(t, op, body = {}) {
  const r = await api.call(t, op, body);
  return { status: r.status, data: r.body.data, error: r.body.error };
}
const ok = async (t, op, body) => {
  const r = await call(t, op, body);
  assert.equal(r.status, 200, `${op}: ${JSON.stringify(r.error)}`);
  return r.data;
};

const META = { bot: 'senales', tarea: 'contactos' };

before(async () => {
  smtp = await startSmtp();
  server = await startServer(0);
  api = gw(`http://127.0.0.1:${server.address().port}`);
  await store.upsertClient(A, 'Cliente SDR A');
  await store.upsertClient(B, 'Cliente SDR B');
  await store.upsertAccount({
    client_id: A, email: BUZON, display_name: 'Carla', username: BUZON,
    secret_enc: encryptSecret(USERS[BUZON], aadFor(A, BUZON)),
    imap_host: HOST, imap_port: PORTS.imaps, imap_security: 'tls',
    smtp_host: HOST, smtp_port: PORTS.smtps, smtp_security: 'tls',
    timezone: 'America/Argentina/Buenos_Aires', daily_send_cap: 40, append_sent: false,
  });
  tok.a = await token(A, ['read', 'send', 'sdr']);
  tok.aSinSdr = await token(A, ['read', 'send']);
  tok.b = await token(B, ['read', 'send', 'sdr']);
});

after(async () => {
  await new Promise((r) => server.close(r));
  await smtp.close();
  await store.closePool();
});

// ---------------------------------------------------------------- reglas

test('playbooks del repo: se cargan, se publican por la CLI y quedan en el canal estable', async () => {
  const pb = cargarPlaybooks(path.resolve('../playbooks'));
  assert.ok(pb.secciones.some((s) => s.bot === 'redactor' && s.tarea === 'diaria'));
  assert.ok(!pb.secciones.some((s) => ['prospector', 'seguimiento'].includes(s.bot)), 'el equipo por etapa ya no tiene reglas');
  const out = await runCli(['playbooks-publicar', '--version', 't1', '--canal', 'estable', '--notas', 'prueba']);
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /Versión t1 publicada/);
  const again = await runCli(['playbooks-publicar', '--version', 't1']);
  assert.notEqual(again.status, 0, 'una versión no se vuelve a publicar');
  const sql = await runCli(['playbooks-sql', '--version', 't9', '--canal', 'canario']);
  assert.equal(sql.status, 0, sql.stderr);
  assert.match(sql.stdout, /^begin;/);
  assert.match(sql.stdout, /insert into sdr.playbook_canal/);
});

test('sin configuración del cliente las reglas avisan que no prospecte; la CLI la carga', async () => {
  const sin = await ok(tok.a, 'reglas_manual', { bot: 'redactor', tarea: 'diaria', seccion: 'ajustes-cliente' });
  assert.match(sin.contenido, /todavía no tiene ajustes/);
  assert.equal((await call(tok.a, 'reglas_alta')).status, 404);

  const cfg = {
    calibracion_mails: 2,
    ajustes: { firma: 'Carla, Cliente SDR A' },
  };
  // Lo de la campaña no entra por Empresa.
  const mal = await runCli(['sdr-config', A], JSON.stringify({ ajustes: { icp: 'Empresas de software' } }));
  assert.notEqual(mal.status, 0);
  assert.match(mal.stderr, /En Empresa no va icp/);
  const out = await runCli(['sdr-config', A], JSON.stringify(cfg));
  assert.equal(out.status, 0, out.stderr);
  await store.asOwner((c) => c.query(`update sdr.campana set ajustes = ajustes || $2::jsonb where client_id = $1 and clave = 'principal'`,
    [A, JSON.stringify({ icp: 'Empresas de software de Argentina con avisos de QA', positivos: ['interesado', 'pide reunión'] })]));
  // Empresa tiene lo común (la firma); a quién se le escribe, lo positivo y la calibración son de la
  // campaña.
  const con = await ok(tok.a, 'reglas_manual', { bot: 'redactor', tarea: 'diaria', seccion: 'ajustes-cliente' });
  assert.equal(con.titulo, 'Ajustes de este cliente: Empresa');
  assert.match(con.contenido, /> Carla, Cliente SDR A/);
  assert.doesNotMatch(con.contenido, /Empresas de software de Argentina/);
  const lista = await ok(tok.a, 'reglas_manual', { bot: 'redactor', tarea: 'diaria', seccion: 'campanas' });
  assert.match(lista.contenido, /### Campaña «Principal»\n\n- Clave `principal`, id `[0-9a-f-]{36}`\. Tipo: prospeccion\. Estado: \*\*activa\*\*/);
  assert.match(lista.contenido, /Calibración: faltan 2 de 2 mails nuevos/);
  const k = await ok(tok.a, 'reglas_manual', { bot: 'redactor', tarea: 'diaria', seccion: 'campana-principal' });
  assert.equal(k.titulo, 'Campaña: «Principal»');
  assert.match(k.contenido, /### A quién le venden\n\n> Empresas de software de Argentina/);
  assert.match(k.contenido, /> - pide reunión/);
  assert.match(k.contenido, /### Qué le pedimos al prospecto\n\n/, 'el llamado a la acción del tipo, si la campaña no dice');
  assert.doesNotMatch(k.contenido, /Carla, Cliente SDR A/, 'la firma es de Empresa y del buzón');
});

test('reglas_manual: índice con comunes, bot, tarea y cliente; secciones de a una', async () => {
  const idx = await ok(tok.a, 'reglas_manual', { bot: 'redactor', tarea: 'diaria' });
  assert.equal(idx.version, 't1');
  const alcances = new Set(idx.indice.map((s) => s.alcance));
  assert.deepEqual([...alcances].sort(), ['bot', 'cliente', 'comun', 'tarea']);
  assert.equal(idx.indice[0].seccion, 'quienes-somos', 'primero lo común');
  assert.deepEqual(idx.indice.filter((s) => s.alcance === 'cliente').map((s) => s.seccion),
    ['ajustes-cliente', 'campanas', 'campana-principal'], 'al final lo del cliente: Empresa, campañas y cada campaña');
  assert.equal(idx.indice.at(-1).seccion, 'campana-principal');
  assert.ok(idx.indice.every((s) => s.titulo && s.resumen));
  assert.ok(!idx.indice.some((s) => s.seccion === 'plantilla'), 'la plantilla de routines no es parte del manual');

  const s = await ok(tok.a, 'reglas_manual', { bot: 'redactor', tarea: 'diaria', seccion: 'guardar' });
  assert.match(s.contenido, /mensaje_guardar/);
  assert.equal((await call(tok.a, 'reglas_manual', { bot: 'redactor', tarea: 'diaria', seccion: 'no-existe' })).status, 404);
  assert.equal((await call(tok.a, 'reglas_manual', { bot: 'nadie', tarea: 'diaria' })).status, 404);
  const sinPermiso = await call(tok.aSinSdr, 'reglas_manual', { bot: 'redactor', tarea: 'diaria' });
  assert.equal(sinPermiso.status, 403);
});

test('canal canario y versión fija', async () => {
  const pb = cargarPlaybooks(path.resolve('../playbooks'));
  const cambiada = pb.secciones.map((s) => (s.seccion === 'quienes-somos' ? { ...s, contenido: `${s.contenido}\n\nVERSIÓN CANARIO` } : s));
  await sdr.publicar({ version: 't2', secciones: cambiada, rutinas: pb.rutinas });
  await sdr.moverCanal('canario', 't2');

  const estable = await ok(tok.a, 'reglas_manual', { bot: 'redactor', tarea: 'diaria', seccion: 'quienes-somos' });
  assert.equal(estable.version, 't1');
  await sdr.setConfig(A, { canal: 'canario' });
  const canario = await ok(tok.a, 'reglas_manual', { bot: 'redactor', tarea: 'diaria', seccion: 'quienes-somos' });
  assert.equal(canario.version, 't2');
  assert.match(canario.contenido, /VERSIÓN CANARIO/);
  await sdr.setConfig(A, { version_fija: 't1' });
  assert.equal((await ok(tok.a, 'reglas_manual', { bot: 'redactor', tarea: 'diaria' })).version, 't1');
  await sdr.setConfig(A, { canal: 'estable', version_fija: null });
});

test('reglas_alta: las routines de los bots activos, con el prompt armado para el cliente', async () => {
  const r = await ok(tok.a, 'reglas_alta', { bot: 'orquestador', tarea: 'alta' });
  assert.equal(r.cliente, 'Cliente SDR A');
  assert.deepEqual([...new Set(r.rutinas.map((x) => x.bot))].sort(), ['correo', 'linkedin', 'orquestador', 'redactor', 'senales']);
  // Once de horario y siete por consulta (docs/36), cada una con la zona del cliente.
  assert.equal(r.rutinas.filter((x) => x.disparo === 'horario').length, 11);
  const consulta = r.rutinas.filter((x) => x.disparo === 'consulta');
  assert.deepEqual(consulta.map((x) => x.nombre).sort(), ['SDR · aprobaciones · evento', 'SDR · candidatas · evento', 'SDR · carga · evento',
    'SDR · contactos · evento', 'SDR · respuestas LinkedIn · evento', 'SDR · respuestas correo · evento', 'SDR · textos · evento']);
  for (const x of consulta) {
    assert.equal(x.herramienta, 'eventos_nuevos');
    assert.equal(x.argumentos.bot, x.bot);
    assert.ok(x.franja && x.cuando.length);
  }
  assert.match(r.instrucciones, new RegExp(`zona horaria ${r.zona_horaria}`));
  assert.ok(r.rutinas.every((x) => x.zona_horaria === r.zona_horaria));
  for (const x of r.rutinas) {
    assert.match(x.prompt, /Cliente SDR A/);
    assert.match(x.prompt, /bitacora_inicio/);
    assert.ok(!/\{[a-z_]+\}/.test(x.prompt), `sin marcadores sin reemplazar: ${x.nombre}`);
  }
});

// ---------------------------------------------------------------- registro

test('URLs de LinkedIn: una sola forma; se rechaza lo cortado', () => {
  assert.equal(normalizeLinkedin('https://ar.linkedin.com/in/Juan-Perez-123/'), 'https://www.linkedin.com/in/juan-perez-123');
  assert.equal(normalizeLinkedin('linkedin.com/in/maria-gomez?trk=x'), 'https://www.linkedin.com/in/maria-gomez');
  for (const mal of ['https://www.linkedin.com/in/juan-', 'https://www.linkedin.com/company/acme', 'https://example.com/in/juan']) {
    assert.throws(() => normalizeLinkedin(mal), /LinkedIn/, mal);
  }
});

const ids = {};

test('cuentas y prospectos: sin duplicar, con sus eventos automáticos', async () => {
  const c1 = await ok(tok.a, 'registro_guardar_cuenta', {
    ...META, nombre: 'Acme SA', dominio: 'https://www.Acme.com.ar/contacto', pais: 'Argentina',
    senales: [{ tipo: 'aviso', fecha: '2026-11-02', evidencia: 'https://ejemplo.test/aviso', resumen: 'Busca QA Automation' }],
    tesis: 'Están armando QA desde cero',
  });
  assert.equal(c1.creada, true);
  assert.equal(c1.cuenta.dominio, 'acme.com.ar');
  ids.cuenta = c1.cuenta.id;
  const c2 = await ok(tok.a, 'registro_guardar_cuenta', { ...META, nombre: 'Acme', dominio: 'acme.com.ar', vertical: 'software' });
  assert.equal(c2.creada, false);
  assert.equal(c2.cuenta.id, ids.cuenta);
  assert.equal(c2.cuenta.vertical, 'software');

  const p1 = await ok(tok.a, 'registro_guardar_prospecto', {
    ...META, cuenta_id: ids.cuenta, nombre: 'Laura Gómez', cargo: 'Gerente de QA', linkedin_url: 'https://ar.linkedin.com/in/laura-gomez/',
    eleccion: { rol_compra: 'decisor', puntaje: 80, motivo: 'Gerente de QA, rol del cliente' },
  });
  assert.equal(p1.prospecto.linkedin_url, 'https://www.linkedin.com/in/laura-gomez');
  ids.laura = p1.prospecto.id;
  const p2 = await ok(tok.a, 'registro_guardar_prospecto', {
    ...META, nombre: 'Laura Gómez', linkedin_url: 'https://www.linkedin.com/in/laura-gomez', email: 'Laura@Prospecto.test', email_calidad: 'verificado',
  });
  assert.equal(p2.creado, false);
  assert.equal(p2.prospecto.id, ids.laura);
  assert.equal(p2.prospecto.email, 'laura@prospecto.test');
  const cortada = await call(tok.a, 'registro_guardar_prospecto', { ...META, nombre: 'X', linkedin_url: 'https://www.linkedin.com/in/x-' });
  assert.equal(cortada.status, 400);

  const h = await ok(tok.a, 'registro_historia', { prospecto_id: ids.laura });
  assert.deepEqual(h.eventos.map((e) => e.tipo), ['prospecto.revelado']);
  assert.equal(h.eventos[0].bot, 'senales');
  assert.equal(h.eventos[0].version_reglas, 't1');
  assert.equal(h.cuenta.nombre, 'Acme');
  const hc = await ok(tok.a, 'registro_historia', { cuenta_id: ids.cuenta });
  assert.deepEqual(hc.eventos.map((e) => e.tipo), ['cuenta.investigada', 'prospecto.revelado']);

  for (const q of [{ email: 'LAURA@prospecto.test' }, { linkedin_url: 'mx.linkedin.com/in/laura-gomez' }, { dominio: 'www.acme.com.ar' }]) {
    const r = await ok(tok.a, 'registro_buscar', q);
    assert.equal(r.prospectos[0]?.id, ids.laura, JSON.stringify(q));
  }
});

test('un cliente no ve ni toca el registro de otro', async () => {
  const r = await ok(tok.b, 'registro_buscar', { email: 'laura@prospecto.test' });
  assert.deepEqual(r, { cuentas: [], prospectos: [] });
  assert.equal((await call(tok.b, 'registro_historia', { prospecto_id: ids.laura })).status, 404);
  assert.equal((await call(tok.b, 'registro_evento', { tipo: 'nota', prospecto_id: ids.laura })).status, 404);
  assert.equal((await call(tok.b, 'registro_guardar_prospecto', { id: ids.laura, nombre: 'pisado' })).status, 404);
  const mismo = await ok(tok.b, 'registro_guardar_prospecto', { ...META, nombre: 'Laura en B', email: 'laura@prospecto.test' });
  assert.equal(mismo.creado, true, 'la misma persona puede ser prospecto de otro cliente, por separado');
  assert.notEqual(mismo.prospecto.id, ids.laura);

  // Directo contra la base, con el rol de la aplicación y el cliente B fijado.
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  const c = await pool.connect();
  try {
    const as = async (sql, params) => {
      await c.query('begin');
      await c.query(`select set_config('role', 'mailgw_app', true), set_config('mailgw.client_id', $1, true)`, [B]);
      try { return await c.query(sql, params); } finally { await c.query('rollback'); }
    };
    assert.equal((await as(`select * from sdr.prospecto where id = $1`, [ids.laura])).rowCount, 0);
    assert.equal((await as(`update sdr.prospecto set nombre = 'x' where id = $1`, [ids.laura])).rowCount, 0);
    assert.ok((await as(`select * from sdr.playbook_seccion limit 1`)).rowCount > 0, 'las reglas son de todos');
    await assert.rejects(as(`insert into sdr.evento (client_id, tipo) values ($1, 'nota')`, [A]), /row-level security/);
    await assert.rejects(as(`insert into sdr.playbook_version (version) values ('hack')`), /permission denied/);
  } finally {
    c.release();
    await pool.end();
  }
});

test('agenda: lo que toca hoy, sin los cerrados', async () => {
  const hoy = sdr.hoyEn('America/Argentina/Buenos_Aires');
  await ok(tok.a, 'registro_guardar_prospecto', { ...META, id: ids.laura, nombre: 'Laura Gómez', proximo_paso: 'mail 1', proximo_canal: 'mail', proximo_fecha: hoy });
  const p = await ok(tok.a, 'registro_guardar_prospecto', { ...META, nombre: 'Cerrado', email: 'cerrado@prospecto.test', estado: 'baja', proximo_fecha: hoy });
  const ag = await ok(tok.a, 'registro_agenda', { bot: 'orquestador' });
  assert.ok(ag.prospectos.some((x) => x.id === ids.laura));
  assert.ok(!ag.prospectos.some((x) => x.id === p.prospecto.id));
});

test('pedidos entre bots: pendientes, resolución y escalado después de tres idas y vueltas', async () => {
  const p1 = await ok(tok.a, 'registro_pedir', { bot: 'orquestador', para_bot: 'redactor', que: '10 cuentas nuevas de software' });
  assert.match(p1.aviso, /tenés un pedido en el registro/);
  const pend = await ok(tok.a, 'registro_pendientes', { bot: 'redactor' });
  assert.ok(pend.pedidos.some((x) => x.id === p1.pedido.id));
  await ok(tok.a, 'registro_resolver_pedido', { id: p1.pedido.id, estado: 'hecho', resultado: '10 cuentas, 14 personas' });
  assert.ok(!(await ok(tok.a, 'registro_pendientes', { bot: 'redactor' })).pedidos.some((x) => x.id === p1.pedido.id));

  let prev = await ok(tok.a, 'registro_pedir', { bot: 'correo', para_bot: 'redactor', que: 'buscar a la persona derivada', prospecto_id: ids.laura });
  for (const [de, para] of [['redactor', 'correo'], ['correo', 'redactor']]) {
    prev = await ok(tok.a, 'registro_pedir', { bot: de, para_bot: para, que: 'sigue', relacionado_con: prev.pedido.id, prospecto_id: ids.laura });
    assert.equal(prev.pedido.escalado, false);
  }
  const cuarto = await ok(tok.a, 'registro_pedir', { bot: 'redactor', para_bot: 'correo', que: 'otra vez', relacionado_con: prev.pedido.id });
  assert.equal(cuarto.pedido.escalado, true);
  assert.equal(cuarto.pedido.para_bot, 'orquestador');
  assert.match(cuarto.aviso, /escaló al orquestador/);
  const h = await ok(tok.a, 'registro_historia', { prospecto_id: ids.laura });
  assert.ok(h.eventos.some((e) => e.tipo === 'pedido' && e.interno));
});

// ---------------------------------------------------------------- aprobaciones y calibración

const TEXTO = 'Hola Laura,\nvi el aviso de QA Automation.\n¿Hablamos?';
const enviar = (mensajeId, prospectoId, extra = {}) => ({
  mailbox: BUZON, mensaje_id: mensajeId, prospecto_id: prospectoId, idempotency_key: `${prospectoId}:mail-1`, bot: 'correo', tarea: 'envios', ...extra,
});
const porDecidir = async (prospectoId) => (await ok(tok.a, 'registro_pendientes', { bot: 'orquestador' }))
  .aprobaciones_por_decidir.find((x) => x.prospecto_id === prospectoId);

test('calibración: el texto nace con su aprobación y no sale hasta que el operador la decide', async () => {
  // Un mail a un prospecto sale sólo como un mensaje guardado.
  const suelto = await call(tok.a, 'send', { mailbox: BUZON, to: 'laura@prospecto.test', subject: 'QA para Acme', text: TEXTO,
    prospecto_id: ids.laura, idempotency_key: `${ids.laura}:mail-1`, bot: 'correo' });
  assert.equal(suelto.status, 422);
  assert.equal(suelto.error.code, 'mensaje_requerido');
  // La aprobación de un texto de la secuencia no se pide a mano.
  const aMano = await call(tok.a, 'registro_pedir_aprobacion', { bot: 'redactor', tipo: 'calibracion_mail', prospecto_id: ids.laura,
    contenido: { buzon: BUZON, destinatario: 'laura@prospecto.test', asunto: 'QA para Acme', texto: TEXTO } });
  assert.equal(aMano.status, 400);
  // Sólo el redactor guarda textos.
  const guardar = { prospecto_id: ids.laura, paso: 'mail-1', asunto: 'QA para Acme', texto: TEXTO };
  assert.equal((await call(tok.a, 'mensaje_guardar', { ...guardar, bot: 'correo' })).error.code, 'no_es_tu_tarea');

  const g = await ok(tok.a, 'mensaje_guardar', { ...guardar, bot: 'redactor', tarea: 'diaria' });
  assert.equal(g.mensaje.estado, 'para_aprobar');
  assert.match(g.nota, /calibración/);
  ids.m1 = g.mensaje.id;
  const pendiente = await call(tok.a, 'send', enviar(ids.m1, ids.laura));
  assert.equal(pendiente.error.code, 'mensaje_no_listo');
  assert.match(pendiente.error.message, /espera su aprobación/);
  // Y sólo el bot correo envía.
  assert.equal((await call(tok.a, 'send', enviar(ids.m1, ids.laura, { bot: 'redactor' }))).error.code, 'no_es_tu_tarea');

  ids.ap1 = (await porDecidir(ids.laura)).id;
  const lista = await ok(tok.a, 'registro_aprobaciones', {});
  assert.equal(lista.aprobaciones.find((x) => x.id === ids.ap1).cuenta, 'Acme');

  // El operador aprueba con el texto corregido: es lo que sale.
  const textoFinal = 'Hola Laura,\nvi que están buscando QA Automation en Acme.\n¿Te sirve una charla de 15 minutos?';
  const dec = await ok(tok.a, 'registro_aprobar', { id: ids.ap1, decision: 'aprobada', operador: 'Ignacio', texto: textoFinal, bot: 'orquestador' });
  assert.equal(dec.aprobacion.decision_contenido.texto, textoFinal);
  assert.equal((await call(tok.a, 'registro_aprobar', { id: ids.ap1, decision: 'rechazada', operador: 'Otro' })).error.code, 'ya_decidida');

  const listos = await ok(tok.a, 'mensaje_pendientes', { canal: 'mail', bot: 'correo' });
  assert.equal(listos.mensajes.length, 1);
  assert.equal(listos.mensajes[0].buzon, BUZON, 'viene con el buzón por el que sale');
  const antes = smtp.received.length;
  const env = await ok(tok.a, 'send', enviar(ids.m1, ids.laura));
  assert.equal(env.duplicate, false);
  assert.equal(smtp.received.length, antes + 1);
  assert.match(smtp.received.at(-1).raw, /buscando QA Automation en Acme/);
  assert.doesNotMatch(smtp.received.at(-1).raw, /vi el aviso de QA Automation/, 'sale lo aprobado, no lo que escribió el bot');

  const reintento = await ok(tok.a, 'send', enviar(ids.m1, ids.laura));
  assert.equal(reintento.duplicate, true, 'el mismo mensaje no sale dos veces');
  assert.equal(smtp.received.length, antes + 1);
  const otraVez = await call(tok.a, 'mensaje_guardar', { ...guardar, texto: 'Otro texto.', bot: 'redactor' });
  assert.equal(otraVez.error.code, 'mensaje_ya_guardado', 'un paso que ya salió no se escribe de nuevo');

  const h = await ok(tok.a, 'registro_historia', { prospecto_id: ids.laura });
  const enviado = h.eventos.find((e) => e.tipo === 'mail.enviado');
  assert.equal(enviado.ref, env.message_id);
  assert.equal(enviado.datos.aprobacion, ids.ap1);
  assert.equal(enviado.bot, 'correo');
  assert.equal(h.prospecto.estado, 'en_contacto');
  assert.deepEqual(h.prospecto.canales, ['mail']);
  assert.equal(h.aprobaciones[0].estado, 'usada');

  const res = await ok(tok.a, 'registro_resumen', {});
  assert.equal(res.eventos['mail.enviado'], 1);
  assert.deepEqual(res.calibracion, { usados: 1, total: 2, terminada: false });
});

test('rechazada: el texto vuelve al redactor; terminada la calibración, los textos nacen listos', async () => {
  const otro = await ok(tok.a, 'registro_guardar_prospecto', { ...META, nombre: 'Pedro', email: 'pedro@prospecto.test' });
  const pedro = otro.prospecto.id;
  const g1 = await ok(tok.a, 'mensaje_guardar', { prospecto_id: pedro, paso: 'mail-1', asunto: 'Hola', texto: 'Uno', bot: 'redactor' });
  const ap = await porDecidir(pedro);
  await ok(tok.a, 'registro_aprobar', { id: ap.id, decision: 'rechazada', operador: 'Ignacio', nota: 'muy corto' });
  const rech = await call(tok.a, 'send', enviar(g1.mensaje.id, pedro));
  assert.equal(rech.error.code, 'mensaje_no_listo');
  assert.ok((await ok(tok.a, 'registro_pendientes', { bot: 'redactor' })).aprobaciones_rechazadas.some((x) => x.id === ap.id));

  // Lo reescribe: un mensaje nuevo, con su aprobación.
  const g2 = await ok(tok.a, 'mensaje_guardar', { prospecto_id: pedro, paso: 'mail-1', asunto: 'Hola Pedro', texto: 'Dos líneas.\nMejor.', bot: 'redactor' });
  assert.equal(g2.mensaje.estado, 'para_aprobar');
  await ok(tok.a, 'registro_aprobar', { id: (await porDecidir(pedro)).id, decision: 'aprobada', operador: 'Ignacio' });
  await ok(tok.a, 'send', enviar(g2.mensaje.id, pedro));

  // 2 de 2: la calibración terminó.
  assert.equal((await ok(tok.a, 'registro_resumen', {})).calibracion.terminada, true);
  const g3 = await ok(tok.a, 'mensaje_guardar', { prospecto_id: pedro, paso: 'mail-2', texto: 'Tres', bot: 'redactor' });
  assert.equal(g3.mensaje.estado, 'listo');
  const libre = await ok(tok.a, 'send', enviar(g3.mensaje.id, pedro, { idempotency_key: `${pedro}:mail-2` }));
  assert.equal(libre.duplicate, false);
  assert.match(smtp.received.at(-1).raw, /Subject: Re: Hola Pedro/i, 'el seguimiento sigue el hilo');
  // Otro cliente sin configuración del SDR: el gateway funciona como antes.
  assert.equal((await call(tok.b, 'send', { mailbox: BUZON, to: 'x@y.test', subject: 's', text: 't', idempotency_key: 'b-sin-config-1' })).error.code, 'mailbox_not_found');
});

test('respuesta a un positivo: exige aprobación aunque la calibración haya terminado', async () => {
  await appendTo(BUZON, 'INBOX', rfc822({
    from: 'Laura Gómez <laura@prospecto.test>', to: BUZON, subject: 'Re: QA para Acme', messageId: '<resp-sdr-1@prospecto.test>',
    body: 'Sí, me interesa. ¿Hablamos el jueves?',
  }));
  const found = await ok(tok.a, 'search', { mailbox: BUZON, subject: 'Re: QA para Acme' });
  const uid = found.messages[0].uid;
  await ok(tok.a, 'registro_evento', { tipo: 'respuesta', canal: 'mail', prospecto_id: ids.laura, datos: { clasificacion: 'interesado' }, bot: 'correo' });
  await ok(tok.a, 'registro_evento', { tipo: 'positivo', canal: 'mail', prospecto_id: ids.laura, bot: 'correo' });

  const texto = 'Genial, Laura. El jueves a las 11 te va bien?';
  const sin = await call(tok.a, 'reply', { mailbox: BUZON, uid, bot: 'correo', text: texto, prospecto_id: ids.laura, idempotency_key: `${ids.laura}:respuesta-1` });
  assert.equal(sin.error.code, 'aprobacion_requerida');
  assert.match(sin.error.message, /positivo/);
  // Sin prospecto_id, o con el de otra persona, la aprobación no se saltea: el gateway mira a quién
  // va la respuesta de verdad.
  const sinId = await call(tok.a, 'reply', { mailbox: BUZON, uid, bot: 'correo', text: texto, idempotency_key: `${ids.laura}:respuesta-sin-id` });
  assert.equal(sinId.error.code, 'prospecto_requerido');
  const otra = (await ok(tok.a, 'registro_guardar_prospecto', { nombre: 'Otra persona', email: 'otra.persona@prospecto.test', bot: 'correo' })).prospecto;
  const ajeno = await call(tok.a, 'reply', { mailbox: BUZON, uid, bot: 'correo', text: texto, prospecto_id: otra.id, idempotency_key: `${ids.laura}:respuesta-ajena` });
  assert.equal(ajeno.error.code, 'destinatario_no_coincide');
  const ap = await ok(tok.a, 'registro_pedir_aprobacion', { bot: 'correo', tipo: 'respuesta_positivo', prospecto_id: ids.laura, contenido: { buzon: BUZON, texto } });
  await ok(tok.a, 'registro_aprobar', { id: ap.aprobacion.id, decision: 'aprobada', operador: 'Ignacio' });
  // El estado «en_crm» ya no existe (docs/35 §20): la base no lo acepta, así que nadie queda fuera de
  // la aprobación obligatoria por un estado viejo (Vercel Security Review, hallazgo 38).
  await assert.rejects(store.asOwner((c) => c.query(`update sdr.prospecto set estado = 'en_crm' where id = $1`, [ids.laura])), /prospecto_estado_valido/);
  const sinAprobacion = await call(tok.a, 'reply', { mailbox: BUZON, uid, bot: 'correo', text: 'Otro texto, sin aprobar.', prospecto_id: ids.laura, idempotency_key: `${ids.laura}:respuesta-sin-aprobar` });
  assert.equal(sinAprobacion.error.code, 'aprobacion_requerida');
  const cambiado = await call(tok.a, 'reply', { mailbox: BUZON, uid, bot: 'correo', text: 'Otro texto, sin aprobar.', prospecto_id: ids.laura, aprobacion_id: ap.aprobacion.id, idempotency_key: `${ids.laura}:respuesta-cambiada` });
  assert.equal(cambiado.error.code, 'aprobacion_no_coincide');
  const r = await ok(tok.a, 'reply', { mailbox: BUZON, uid, bot: 'correo', text: texto, prospecto_id: ids.laura, aprobacion_id: ap.aprobacion.id, idempotency_key: `${ids.laura}:respuesta-1` });
  assert.equal(r.duplicate, false);
  const h = await ok(tok.a, 'registro_historia', { prospecto_id: ids.laura });
  assert.equal(h.prospecto.estado, 'positivo');
  assert.ok(h.eventos.some((e) => e.tipo === 'mail.enviado' && e.datos.respuesta === true));
});

// ---------------------------------------------------------------- bitácora y pruebas

test('bitácora y prueba de carga', async () => {
  const ini = await ok(tok.a, 'bitacora_inicio', { bot: 'redactor', tarea: 'diaria' });
  assert.equal(ini.version_reglas, 't1');
  const fin = await ok(tok.a, 'bitacora_fin', { corrida: ini.corrida, estado: 'parcial', items: 3, resumen: 'cupo lleno' });
  assert.equal(fin.estado, 'parcial');
  assert.equal((await call(tok.b, 'bitacora_fin', { corrida: ini.corrida, estado: 'ok' })).status, 404);
  const res = await ok(tok.a, 'registro_resumen', {});
  assert.ok(res.corridas.some((x) => x.bot === 'redactor' && x.estado === 'parcial'));

  const carga = await ok(tok.a, 'prueba_carga', { kb: 64, segundos: 1 });
  assert.equal(carga.bytes, 64 * 1024);
  assert.equal(carga.fin, 'FIN-DE-LA-PRUEBA');
});

test('MCP: las herramientas del SDR aparecen sólo con el permiso sdr', async () => {
  const con = await api.mcp(tok.a, 'tools/list', {}, 1);
  const nombres = con.body.result.tools.map((t) => t.name);
  for (const n of ['reglas_manual', 'registro_pedir_aprobacion', 'registro_aprobar', 'bitacora_inicio', 'prueba_carga']) assert.ok(nombres.includes(n), n);
  const sin = await api.mcp(tok.aSinSdr, 'tools/list', {}, 2);
  assert.ok(!sin.body.result.tools.some((t) => t.name.startsWith('registro_')));
  const r = await api.mcp(tok.a, 'tools/call', { name: 'reglas_manual', arguments: { bot: 'orquestador', tarea: 'aprobaciones' } }, 3);
  const payload = JSON.parse(r.body.result.content[0].text);
  assert.ok(payload.indice.some((s) => s.seccion === 'registrar-lo-que-decide-el-operador'));
});
