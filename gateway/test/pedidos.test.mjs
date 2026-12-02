// Hablarle a los bots, G3 (docs/38): una persona le pide algo a un bot desde el panel o desde Claude.
// Contra la base: la vista previa no pide nada y dice a quién le llega, qué tiene en cola y cuándo
// lo toma; el pedido entra en la cola de siempre con origen «persona» y quién; el bot lo ve en
// registro_pendientes y en eventos_nuevos; permisos por modo y aislamiento entre clientes.

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../src/store.mjs';
import * as sdr from '../src/sdr/store.mjs';
import * as consulta from '../src/sdr/consulta.mjs';
import * as S from '../src/admin/servicio.mjs';
import { toolsPara } from '../src/panel/mcp.mjs';

const A = 'pedidos-a';
const AUTO = 'pedidos-auto';
const B = 'pedidos-b';
const VERSION = 'pedidos-prueba';
const cli = { id: null, role: 'client_admin', client_id: A, email: 'ana@pedidos-a.test' };
const auto = { id: null, role: 'client_admin', client_id: AUTO, email: 'eva@pedidos-auto.test' };
const op = { id: null, role: 'bigua_admin', client_id: null, email: 'op@pedidos-bigua.test' };
const d = {};
const q = async (sql, params) => (await store.asOwner((c) => c.query(sql, params))).rows;
const uno = async (sql, params) => (await q(sql, params))[0];
const falla = async (p, code) => { await assert.rejects(p, (e) => e.code === code || assert.fail(`${e.code}: ${e.message}`)); };
const correr = async (user, name, args = {}) => {
  const t = toolsPara(user).find((x) => x.name === name);
  assert.ok(t, `no existe ${name} para ${user.role}`);
  return t.run(user, args);
};
const ctx = (user, client) => ({ user, params: { client } });

before(async () => {
  await store.asOwner(async (c) => {
    await c.query(`insert into sdr.playbook_version (version, notas) values ($1, 'prueba de pedidos') on conflict do nothing`, [VERSION]);
    await c.query(
      `insert into sdr.playbook_rutina (version, bot, nombre, tarea, cron, eventos, franja, descripcion)
       values ($1, 'redactor', 'SDR · textos', 'diaria', null, '{con_contactos,pedidos}', '* 0-23 * * *', 'textos') on conflict do nothing`, [VERSION]);
  });
  for (const [id, modo] of [[A, 'operado'], [AUTO, 'autogestionado'], [B, 'operado']]) {
    await store.upsertClient(id, `Cliente ${id}`);
    await sdr.setConfig(id, { bots_activos: ['orquestador', 'senales', 'redactor', 'correo'], modo, version_fija: VERSION });
  }
  await store.asOwner(async (c) => {
    for (const id of [A, AUTO, B]) {
      const k = (await c.query(`select sdr.campana_principal($1) as id`, [id])).rows[0].id;
      const cuenta = (await c.query(
        `insert into sdr.cuenta (client_id, nombre, dominio, campana_id, estado, etapa) values ($1, 'Acme', $2, $3, 'en_contacto', 'en_contacto') returning id`,
        [id, `acme-${id}.test`, k])).rows[0].id;
      const otra = (await c.query(
        `insert into sdr.cuenta (client_id, nombre, dominio, campana_id) values ($1, 'Globex', $2, $3) returning id`,
        [id, `globex-${id}.test`, k])).rows[0].id;
      const juan = (await c.query(
        `insert into sdr.prospecto (client_id, cuenta_id, campana_id, nombre, email, estado) values ($1, $2, $3, 'Juan', $4, 'en_contacto') returning id`,
        [id, cuenta, k, `juan@acme-${id}.test`])).rows[0].id;
      d[id] = { campana: k, cuenta, otra, juan };
    }
  });
});

test('Biguá: la vista previa no pide nada y dice a quién le llega; confirmado, el redactor lo ve como pedido de una persona', async () => {
  const body = { para_bot: 'redactor', que: 'Rehacé el mail de Juan con el caso de Acme.', por_que: 'El cliente lo pidió', prospecto: d[A].juan };
  const previa = await S.pedidoCrear({ ...ctx(op, A), body: { ...body, previa: true } });
  assert.equal(previa.vista_previa, true);
  assert.equal(previa.a_quien.bot, 'redactor');
  assert.match(previa.a_quien.que_hace, /textos/);
  assert.equal(previa.en_cola.abiertos, 0);
  assert.match(previa.despierta, /«SDR · textos»/);
  assert.match(previa.despierta, /todavía no consultó/);
  assert.equal(previa.sobre.persona.nombre, 'Juan');
  assert.equal(previa.sobre.cuenta.id, d[A].cuenta, 'la cuenta sale de la persona');
  assert.equal(previa.sobre.campana.id, d[A].campana);
  assert.match(previa.como_lo_lee, /no como una regla/);
  assert.match(previa.aviso, /confirmar: true/);
  assert.equal((await q(`select 1 from sdr.pedido where client_id = $1`, [A])).length, 0);

  const r = await S.pedidoCrear({ ...ctx(op, A), body });
  const p = await uno(`select * from sdr.pedido where id = $1`, [r.pedido.id]);
  assert.equal(p.origen, 'persona');
  assert.equal(p.de_bot, 'persona');
  assert.equal(p.por_email, op.email);
  assert.equal(p.por_rol, 'bigua');
  assert.equal(p.via, 'panel');
  assert.equal(p.para_bot, 'redactor');
  assert.equal(p.prospecto_id, d[A].juan);
  assert.equal(p.cuenta_id, d[A].cuenta);
  assert.equal(p.campana_id, d[A].campana);
  assert.equal(p.que, body.que);

  // El bot: en registro_pendientes, con quién lo pidió, y en eventos_nuevos.
  const pend = await sdr.pendientes(A, 'redactor');
  const visto = pend.pedidos.find((x) => x.id === p.id);
  assert.equal(visto.origen, 'persona');
  assert.equal(visto.por_rol, 'bigua');
  const ev = await consulta.nuevos(A, { bot: 'redactor', tarea: 'diaria' });
  assert.ok(ev.items.some((x) => x.evento === 'pedidos' && x.pedido_id === p.id && x.origen === 'persona'));
  // En la historia de la persona.
  const hist = await uno(`select datos from sdr.evento where prospecto_id = $1 and tipo = 'pedido'`, [d[A].juan]);
  assert.equal(hist.datos.origen, 'persona');
  assert.equal(hist.datos.por, op.email);
  // En la auditoría y en pedidos_listar.
  assert.ok(await uno(`select 1 from mailgw.audit_log where client_id = $1 and op = 'admin.sdr.pedido'`, [A]));
  const lista = await S.pedidosListar({ ...ctx(cli, A), body: {} });
  assert.equal(lista.abiertos.find((x) => x.id === p.id).por_email, op.email, 'el cliente ve lo que se le pidió a sus bots');

  // La siguiente vista previa ya lo cuenta en la cola, y la routine que consultó despierta.
  const otra = await S.pedidoCrear({ ...ctx(op, A), body: { para_bot: 'redactor', que: 'Otra cosa', previa: true } });
  assert.equal(otra.en_cola.abiertos, 1);
  assert.equal(otra.en_cola.de_personas, 1);
  assert.match(otra.despierta, /^Lo despierta su routine/);
});

test('sobre una cuenta o una campaña; un bot sin routine por pedidos lo toma en su corrida', async () => {
  const r = await correr(op, 'pedido_crear', { cliente: A, para_bot: 'senales', que: 'Investigá de nuevo a Globex: cambiaron de CEO.',
    cuenta: d[A].otra });
  assert.equal(r.vista_previa, true);
  assert.equal(r.sobre.cuenta.nombre, 'Globex');
  assert.equal(r.sobre.persona, undefined);
  assert.match(r.despierta, /próxima corrida por horario/);
  const hecho = await correr(op, 'pedido_crear', { cliente: A, para_bot: 'orquestador', que: 'Frená las invitaciones hasta el lunes.',
    campana: 'principal', confirmar: true });
  const p = await uno(`select origen, via, campana_id, cuenta_id, prospecto_id from sdr.pedido where id = $1`, [hecho.pedido.id]);
  assert.deepEqual(p, { origen: 'persona', via: 'mcp_panel', campana_id: d[A].campana, cuenta_id: null, prospecto_id: null });
});

test('lo que no entra: un bot apagado, el vocero, una persona de otra cuenta o de otra campaña', async () => {
  await falla(S.pedidoCrear({ ...ctx(op, A), body: { para_bot: 'linkedin', que: 'Cargá a Juan' } }), 'invalid_request');
  await falla(S.pedidoCrear({ ...ctx(op, A), body: { para_bot: 'vocero', que: 'Contale al equipo' } }), 'invalid_request');
  await falla(S.pedidoCrear({ ...ctx(op, A), body: { para_bot: 'redactor', que: 'Algo', prospecto: d[A].juan, cuenta: d[A].otra } }), 'invalid_request');
  const vieja = (await uno(
    `insert into sdr.campana (client_id, clave, nombre, estado, terminada_at) values ($1, 'vieja', 'Vieja', 'terminada', now()) returning id`, [A])).id;
  await falla(S.pedidoCrear({ ...ctx(op, A), body: { para_bot: 'redactor', que: 'Algo', prospecto: d[A].juan, campana: vieja } }), 'invalid_request');
  await falla(S.pedidoCrear({ ...ctx(op, A), body: { para_bot: 'redactor', que: 'ab' } }), 'invalid_request');
});

test('permisos por modo: en modo operado el cliente no pide; en autogestión sí, en su cliente', async () => {
  await falla(S.pedidoCrear({ ...ctx(cli, A), body: { para_bot: 'redactor', que: 'Rehacé el mail de Juan', previa: true } }), 'forbidden');
  await falla(correr(cli, 'pedido_crear', { para_bot: 'redactor', que: 'Rehacé el mail de Juan' }), 'forbidden');

  const r = await correr(auto, 'pedido_crear', { para_bot: 'redactor', que: 'Rehacé el mail de Juan', persona: d[AUTO].juan, confirmar: true });
  const p = await uno(`select origen, por_email, por_rol, via, client_id from sdr.pedido where id = $1`, [r.pedido.id]);
  assert.deepEqual(p, { origen: 'persona', por_email: auto.email, por_rol: 'cliente', via: 'mcp_panel', client_id: AUTO });
});

test('aislamiento: un cliente no pide en otro, ni sobre una persona de otro', async () => {
  await falla(S.pedidoCrear({ ...ctx(auto, B), body: { para_bot: 'redactor', que: 'Algo' } }), 'not_found');
  await falla(S.pedidoCrear({ ...ctx(auto, AUTO), body: { para_bot: 'redactor', que: 'Algo', prospecto: d[B].juan } }), 'not_found');
  await falla(S.pedidoCrear({ ...ctx(op, A), body: { para_bot: 'redactor', que: 'Algo', cuenta: d[B].cuenta } }), 'not_found');
  assert.equal((await q(`select 1 from sdr.pedido where client_id = $1`, [B])).length, 0);
});

test('los avisos del panel quedan con origen «aviso»; los de un bot, «bot»', async () => {
  const aviso = await sdr.pedir(A, { para_bot: 'orquestador', que: 'El cliente cambió sus ajustes.' }, { bot: 'panel' });
  assert.equal(aviso.pedido.origen, 'aviso');
  assert.equal(aviso.pedido.por_email, null);
  const bot = await sdr.pedir(A, { para_bot: 'redactor', que: 'Hace falta otro ángulo.' }, { bot: 'senales' });
  assert.equal(bot.pedido.origen, 'bot');
  assert.equal(bot.pedido.de_bot, 'senales');
});

// ---------------------------------------------------------------- sdr_config_editar (docs/38 §5.4)

test('sdr_config_editar: la vista previa dice qué cambia para los bots y no cambia nada; confirmada, sí', async () => {
  await sdr.pedir(B, { para_bot: 'correo', que: 'Revisá el buzón' }, { bot: 'orquestador' });
  const args = { cliente: B, bots_activos: ['orquestador', 'senales', 'redactor', 'linkedin'], calibracion_mails: 0, aprueba: 'bigua',
    modo: 'autogestionado', tope_cuentas_dia: 30 };
  const previa = await correr(op, 'sdr_config_editar', args);
  assert.equal(previa.vista_previa, true);
  const de = (campo) => previa.cambios.find((x) => x.campo === campo);
  assert.deepEqual(de('bots_activos').antes, ['orquestador', 'senales', 'redactor', 'correo']);
  assert.match(de('bots_activos').que_cambia.join(' '), /Entran linkedin: no corren hasta tener sus routines/);
  assert.match(de('bots_activos').que_cambia.join(' '), /Salen correo.*pedidos abiertos \(correo: 1\)/);
  assert.match(de('calibracion_mails').que_cambia[0], /sin aprobación previa/);
  assert.match(de('aprueba').que_cambia[0], /los aprueba Biguá/);
  assert.match(de('modo').que_cambia[0], /El cliente pasa a decidir/);
  assert.match(de('tope_cuentas_dia').que_cambia[0], /no puede pasar de 30/);
  assert.match(previa.aviso, /confirmar: true/);
  const sigue = await uno(`select bots_activos, modo, aprueba, calibracion_mails from sdr.cliente_config where client_id = $1`, [B]);
  assert.equal(sigue.modo, 'operado');
  assert.ok(sigue.bots_activos.includes('correo'));

  const r = await correr(op, 'sdr_config_editar', { ...args, confirmar: true });
  assert.equal(r.sdr.modo, 'autogestionado');
  assert.deepEqual(r.sdr.bots_activos, args.bots_activos);
  assert.equal(r.cambios.length, 5);
  const a = await uno(`select detail from mailgw.audit_log where client_id = $1 and op = 'admin.sdr.config' order by id desc limit 1`, [B]);
  assert.equal(a.detail.via, 'mcp_panel');

  const nada = await correr(op, 'sdr_config_editar', { cliente: B, modo: 'autogestionado' });
  assert.deepEqual(nada.cambios, []);
  assert.match(nada.aviso, /No cambia nada/);
});

test('sdr_config_editar: sólo Biguá, y sólo en un cliente con el SDR activo', async () => {
  assert.ok(!toolsPara(auto).some((t) => t.name === 'sdr_config_editar'), 'un cliente no la tiene');
  await falla(S.sdrConfig({ ...ctx(auto, AUTO), body: { modo: 'operado' } }), 'forbidden');
  await store.upsertClient('pedidos-sin-sdr', 'Sin SDR');
  await falla(correr(op, 'sdr_config_editar', { cliente: 'pedidos-sin-sdr', modo: 'operado' }), 'sdr_inactivo');
  await falla(correr(op, 'sdr_config_editar', { cliente: B }), 'invalid_request');
});
