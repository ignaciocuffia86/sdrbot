// Gestionar leads a mano, G2 (docs/38): sumar una persona, corregirla y cambiar su estado o el de
// su cuenta, desde el panel y desde Claude. Contra la base: la vista previa no cambia nada, la
// confirmación pide la huella, los permisos por modo, el aislamiento entre clientes y lo que el
// cambio frena (textos sin enviar, aprobaciones, LinkedIn) o despierta (la cuenta «con contactos»).

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../src/store.mjs';
import * as sdr from '../src/sdr/store.mjs';
import * as S from '../src/admin/servicio.mjs';
import { toolsPara } from '../src/panel/mcp.mjs';

const A = 'leads-a';
const AUTO = 'leads-auto';
const B = 'leads-b';
const cli = { id: null, role: 'client_admin', client_id: A, email: 'ana@leads-a.test' };
const auto = { id: null, role: 'client_admin', client_id: AUTO, email: 'eva@leads-auto.test' };
const otro = { id: null, role: 'client_admin', client_id: B, email: 'beto@leads-b.test' };
const op = { id: null, role: 'bigua_admin', client_id: null, email: 'op@leads-bigua.test' };
const d = {};
const q = async (sql, params) => (await store.asOwner((c) => c.query(sql, params))).rows;
const uno = async (sql, params) => (await q(sql, params))[0];
const falla = async (p, code) => { await assert.rejects(p, (e) => e.code === code || assert.fail(`${e.code}: ${e.message}`)); };
const correr = async (user, name, args = {}) => {
  const t = toolsPara(user).find((x) => x.name === name);
  assert.ok(t, `no existe ${name} para ${user.role}`);
  return t.run(user, args);
};
const ctx = (user, client, extra = {}) => ({ user, params: { client, ...extra } });

// Una cuenta con una persona en contacto: un texto listo, una aprobación pendiente y cargada en Dripify.
async function sembrar(c, client, k, nombre, dominio) {
  const cuenta = (await c.query(
    `insert into sdr.cuenta (client_id, nombre, dominio, campana_id, estado, etapa) values ($1, $2, $3, $4, 'en_contacto', 'en_contacto') returning id`,
    [client, nombre, dominio, k])).rows[0].id;
  const p = (await c.query(
    `insert into sdr.prospecto (client_id, cuenta_id, campana_id, nombre, email, linkedin_url, estado, dripify, ultima_interaccion_at)
     values ($1, $2, $3, 'Juan', $4, $5, 'en_contacto', '{"estado":"cargado"}', now()) returning id`,
    [client, cuenta, k, `juan@${dominio}`, `https://www.linkedin.com/in/juan-${client}`])).rows[0].id;
  const ap = (await c.query(
    `insert into sdr.aprobacion (client_id, tipo, prospecto_id, campana_id, pedida_por, contenido, estado)
     values ($1, 'calibracion_mail', $2, $3, 'redactor', '{"asunto":"Hola","texto":"Te escribo"}', 'pendiente') returning id`, [client, p, k])).rows[0].id;
  await c.query(
    `insert into sdr.mensaje (client_id, campana_id, prospecto_id, canal, paso, asunto, texto, estado, aprobacion_id)
     values ($1, $2, $3, 'mail', 'mail-2', 'Sigo', 'Te escribo de nuevo', 'listo', $4)`, [client, k, p, ap]);
  return { cuenta, juan: p };
}

before(async () => {
  for (const [id, modo] of [[A, 'operado'], [AUTO, 'autogestionado'], [B, 'operado']]) {
    await store.upsertClient(id, `Cliente ${id}`);
    await sdr.setConfig(id, { bots_activos: ['orquestador', 'senales', 'redactor', 'linkedin', 'correo'], modo });
  }
  await store.asOwner(async (c) => {
    for (const id of [A, AUTO, B]) {
      const k = (await c.query(`select sdr.campana_principal($1) as id`, [id])).rows[0].id;
      await c.query(`update sdr.campana set estado = 'activa', ajustes = ajustes || '{"canales":"correo"}' where id = $1`, [k]);
      d[id] = { campana: k, ...(await sembrar(c, id, k, 'Acme', `acme-${id}.test`)) };
    }
    d.terminada = (await c.query(
      `insert into sdr.campana (client_id, clave, nombre, estado, terminada_at) values ($1, 'vieja', 'Vieja', 'terminada', now()) returning id`, [A])).rows[0].id;
    await c.query(`insert into sdr.supresion (client_id, email, motivo, origen) values ($1, 'rebota@acme-leads-a.test', 'rebote', 'prueba')`, [A]);
    await c.query(`insert into sdr.no_contactar (client_id, valor, tipo, motivo) values ($1, 'competencia.test', 'dominio', 'competidor')`, [A]);
  });
});

test('sumar una persona: la vista previa no crea nada; confirmada entra a la cuenta y la deja «con contactos»', async () => {
  const body = { campana_id: d[A].campana, dominio: `acme-${A}.test`, nombre: 'Laura Paz', cargo: 'CTO', email: 'Laura@Acme-Leads-A.test',
    nota: 'La conocimos en un evento' };
  const previa = await S.prospectoAgregar({ ...ctx(cli, A), body: { ...body, previa: true } });
  assert.equal(previa.vista_previa, true);
  assert.equal(previa.cuenta.id, d[A].cuenta, 'la encuentra por dominio');
  assert.equal(previa.cuenta.nueva, false);
  assert.match(previa.aviso, /confirmar: true/);
  assert.equal((await q(`select 1 from sdr.prospecto where client_id = $1 and email = 'laura@acme-leads-a.test'`, [A])).length, 0);

  const r = await S.prospectoAgregar({ ...ctx(cli, A), body });
  const p = await uno(`select * from sdr.prospecto where id = $1`, [r.prospecto.id]);
  assert.equal(p.email, 'laura@acme-leads-a.test');
  assert.equal(p.email_calidad, 'del_cliente');
  assert.equal(p.estado, 'investigado');
  assert.equal(p.eleccion.sumado_a_mano, true);
  assert.equal(p.campana_id, d[A].campana);
  const k = await uno(`select etapa from sdr.cuenta where id = $1`, [d[A].cuenta]);
  assert.equal(k.etapa, 'con_contactos', 'el redactor la toma');
  const ev = await uno(`select datos, bot from sdr.evento where prospecto_id = $1 and tipo = 'operador.cambio'`, [p.id]);
  assert.equal(ev.datos.por, cli.email);
  assert.equal(ev.datos.via, 'panel');
  assert.match(r.que_pasa.join(' '), /redactor/);
  // El orquestador se entera: lo sumó el cliente.
  const pedido = await uno(`select que from sdr.pedido where client_id = $1 and para_bot = 'orquestador' order by creado_at desc limit 1`, [A]);
  assert.match(pedido.que, /sumó a mano a «Laura Paz»/);
});

test('sumar una persona: duplicados, supresión, No contactar, campaña terminada y otro cliente', async () => {
  const base = { campana_id: d[A].campana, empresa: 'Otra', dominio: 'otra.test', nombre: 'X' };
  await falla(S.prospectoAgregar({ ...ctx(cli, A), body: { ...base, email: `juan@acme-${A}.test` } }), 'ya_existe');
  await falla(S.prospectoAgregar({ ...ctx(cli, A), body: { ...base, linkedin_url: `linkedin.com/in/juan-${A}/` } }), 'ya_existe');
  await falla(S.prospectoAgregar({ ...ctx(cli, A), body: { ...base, email: 'rebota@acme-leads-a.test' } }), 'destinatario_suprimido');
  await falla(S.prospectoAgregar({ ...ctx(cli, A), body: { ...base, dominio: 'competencia.test', email: 'a@competencia.test' } }), 'no_contactar');
  await falla(S.prospectoAgregar({ ...ctx(cli, A), body: { ...base } }), 'invalid_request');
  await falla(S.prospectoAgregar({ ...ctx(cli, A), body: { ...base, campana_id: d.terminada, email: 'x@otra.test' } }), 'campana_terminada');
  await falla(S.prospectoAgregar({ ...ctx(otro, A), body: { ...base, email: 'x@otra.test' } }), 'not_found');
  // Una cuenta de otro cliente no se usa ni se ve.
  await falla(S.prospectoAgregar({ ...ctx(cli, A), body: { ...base, cuenta_id: d[B].cuenta, email: 'x@otra.test' } }), 'not_found');
  // Una cuenta nueva, del panel.
  const r = await S.prospectoAgregar({ ...ctx(cli, A), body: { ...base, email: 'x@otra.test' } });
  assert.equal(r.cuenta.nueva, true);
  const k = await uno(`select origen, estado, etapa, campana_id from sdr.cuenta where id = $1`, [r.cuenta.id]);
  assert.deepEqual(k, { origen: 'panel', estado: 'en_investigacion', etapa: 'con_contactos', campana_id: d[A].campana });
});

test('corregir una persona: mail nuevo del cliente, sin duplicar y sin quedar sin contacto', async () => {
  const { prospecto } = await S.prospectoAgregar({ ...ctx(op, A), body: { campana_id: d[A].campana, cuenta_id: d[A].cuenta, nombre: 'Sofía', email: 'sofia@viejo.test' } });
  const previa = await S.prospectoEditar({ ...ctx(cli, A, { id: prospecto.id }), body: { email: 'sofia@acme-leads-a.test', cargo: 'CFO', previa: true } });
  assert.deepEqual(previa.cambios.map((x) => [x.campo, x.antes, x.despues]), [['cargo', null, 'CFO'], ['email', 'sofia@viejo.test', 'sofia@acme-leads-a.test']]);
  assert.equal((await uno(`select email from sdr.prospecto where id = $1`, [prospecto.id])).email, 'sofia@viejo.test');
  await S.prospectoEditar({ ...ctx(cli, A, { id: prospecto.id }), body: { email: 'sofia@acme-leads-a.test', cargo: 'CFO' } });
  const p = await uno(`select email, cargo, email_calidad from sdr.prospecto where id = $1`, [prospecto.id]);
  assert.deepEqual(p, { email: 'sofia@acme-leads-a.test', cargo: 'CFO', email_calidad: 'del_cliente' });
  await falla(S.prospectoEditar({ ...ctx(cli, A, { id: prospecto.id }), body: { email: `juan@acme-${A}.test` } }), 'ya_existe');
  await falla(S.prospectoEditar({ ...ctx(cli, A, { id: prospecto.id }), body: { email: null } }), 'invalid_request');
  await falla(S.prospectoEditar({ ...ctx(otro, A, { id: prospecto.id }), body: { cargo: 'x' } }), 'not_found');
  await falla(S.prospectoEditar({ ...ctx(otro, B, { id: prospecto.id }), body: { cargo: 'x' } }), 'not_found');
});

test('descartar: la vista previa cuenta lo que frena; la confirmación pide su huella', async () => {
  const id = d[A].juan;
  const previa = await S.prospectoEstado({ ...ctx(cli, A, { id }), body: { accion: 'descartar', motivo: 'Ya es cliente', previa: true } });
  assert.equal(previa.vista_previa, true);
  assert.equal(previa.despues, 'descartado');
  assert.equal(previa.efectos.length, 3, previa.efectos.join(' | '));
  assert.ok(previa.huella);
  assert.equal((await uno(`select estado from sdr.prospecto where id = $1`, [id])).estado, 'en_contacto');
  assert.equal((await uno(`select estado from sdr.mensaje where prospecto_id = $1`, [id])).estado, 'listo');
  await falla(S.prospectoEstado({ ...ctx(cli, A, { id }), body: { accion: 'descartar', motivo: 'Ya es cliente' } }), 'vista_previa_vencida');
  await falla(S.prospectoEstado({ ...ctx(cli, A, { id }), body: { accion: 'pausar', motivo: 'x', huella: previa.huella } }), 'vista_previa_vencida');

  const r = await S.prospectoEstado({ ...ctx(cli, A, { id }), body: { accion: 'descartar', motivo: 'Ya es cliente', no_contactar: true, huella: previa.huella } });
  assert.equal(r.despues, 'descartado');
  const p = await uno(`select estado, dripify from sdr.prospecto where id = $1`, [id]);
  assert.equal(p.estado, 'descartado');
  assert.equal(p.dripify.freno.pendiente, true, 'LinkedIn se frena en la próxima vuelta del reloj');
  assert.equal((await uno(`select estado, descartado_motivo from sdr.mensaje where prospecto_id = $1`, [id])).estado, 'descartado');
  const ap = await uno(`select estado, decidida_por, decidida_por_rol, decidida_via from sdr.aprobacion where prospecto_id = $1`, [id]);
  assert.deepEqual(ap, { estado: 'rechazada', decidida_por: cli.email, decidida_por_rol: 'cliente', decidida_via: 'panel' });
  assert.ok(await uno(`select 1 from sdr.no_contactar where client_id = $1 and valor = $2`, [A, `juan@acme-${A}.test`]));
  // La misma huella ya no sirve: la persona cambió.
  await falla(S.prospectoEstado({ ...ctx(cli, A, { id }), body: { accion: 'descartar', motivo: 'x', huella: previa.huella } }), 'vista_previa_vencida');
});

test('en modo operado, el cliente no marca positivo ni «derivó»; Biguá y el autogestionado sí', async () => {
  const id = d[AUTO].juan;
  await falla(S.prospectoEstado({ ...ctx(cli, A, { id: d[A].juan }), body: { accion: 'positivo', motivo: 'Llamó', previa: true } }), 'forbidden');
  await falla(S.prospectoEstado({ ...ctx(cli, A, { id: d[A].juan }), body: { accion: 'derivo', motivo: 'x', previa: true } }), 'forbidden');
  const previa = await S.prospectoEstado({ ...ctx(auto, AUTO, { id }), body: { accion: 'positivo', motivo: 'Reunión', previa: true } });
  const r = await S.prospectoEstado({ ...ctx(auto, AUTO, { id }), body: { accion: 'positivo', motivo: 'Reunión', huella: previa.huella } });
  assert.equal(r.despues, 'positivo');
  assert.equal((await uno(`select estado from sdr.prospecto where id = $1`, [id])).estado, 'positivo');
  const ev = await uno(`select datos from sdr.evento where prospecto_id = $1 and tipo = 'positivo'`, [id]);
  assert.equal(ev.datos.a_mano, true);
  const pedido = await uno(`select que from sdr.pedido where client_id = $1 and para_bot = 'orquestador' order by creado_at desc limit 1`, [AUTO]);
  assert.match(pedido.que, /marcó a mano como positivo/);
});

test('pausar y reanudar una persona: no le sale nada y vuelve a donde estaba', async () => {
  const { prospecto } = await S.prospectoAgregar({ ...ctx(op, B), body: { campana_id: d[B].campana, cuenta_id: d[B].cuenta, nombre: 'Paula', email: 'paula@acme-leads-b.test' } });
  await store.asOwner((c) => c.query(`update sdr.prospecto set estado = 'sin_respuesta' where id = $1`, [prospecto.id]));
  const id = prospecto.id;
  let previa = await S.prospectoEstado({ ...ctx(otro, B, { id }), body: { accion: 'pausar', motivo: 'Está de vacaciones', previa: true } });
  await S.prospectoEstado({ ...ctx(otro, B, { id }), body: { accion: 'pausar', motivo: 'Está de vacaciones', huella: previa.huella } });
  assert.equal((await uno(`select estado from sdr.prospecto where id = $1`, [id])).estado, 'en_pausa');
  await falla(S.prospectoEstado({ ...ctx(otro, B, { id }), body: { accion: 'pausar', motivo: 'x', previa: true } }), 'estado_no_cambia');
  previa = await S.prospectoEstado({ ...ctx(otro, B, { id }), body: { accion: 'reanudar', motivo: 'Volvió', previa: true } });
  assert.equal(previa.despues, 'sin_respuesta');
  await S.prospectoEstado({ ...ctx(otro, B, { id }), body: { accion: 'reanudar', motivo: 'Volvió', huella: previa.huella } });
  assert.equal((await uno(`select estado from sdr.prospecto where id = $1`, [id])).estado, 'sin_respuesta');
});

test('pausar, descartar y reabrir una cuenta: sus personas van y vuelven con ella', async () => {
  const k = d[B].cuenta;
  const juan = d[B].juan;
  let previa = await S.cuentaEstado({ ...ctx(otro, B, { id: k }), body: { accion: 'pausar', motivo: 'Están en una fusión', previa: true } });
  assert.ok(previa.personas.some((x) => x.id === juan && x.despues === 'en_pausa'));
  await S.cuentaEstado({ ...ctx(otro, B, { id: k }), body: { accion: 'pausar', motivo: 'Están en una fusión', huella: previa.huella } });
  assert.equal((await uno(`select estado from sdr.cuenta where id = $1`, [k])).estado, 'en_pausa');
  assert.equal((await uno(`select estado from sdr.prospecto where id = $1`, [juan])).estado, 'en_pausa');
  assert.equal((await uno(`select estado from sdr.mensaje where prospecto_id = $1`, [juan])).estado, 'listo', 'en pausa el texto queda guardado');
  // Mientras tanto no se le suma nadie.
  await falla(S.prospectoAgregar({ ...ctx(otro, B), body: { campana_id: d[B].campana, cuenta_id: k, nombre: 'Z', email: 'z@acme-leads-b.test' } }), 'cuenta_cerrada');

  previa = await S.cuentaEstado({ ...ctx(otro, B, { id: k }), body: { accion: 'reabrir', motivo: 'Terminó la fusión', previa: true } });
  await S.cuentaEstado({ ...ctx(otro, B, { id: k }), body: { accion: 'reabrir', motivo: 'Terminó la fusión', huella: previa.huella } });
  assert.equal((await uno(`select estado from sdr.cuenta where id = $1`, [k])).estado, 'en_contacto');
  assert.equal((await uno(`select estado from sdr.prospecto where id = $1`, [juan])).estado, 'en_contacto');

  previa = await S.cuentaEstado({ ...ctx(otro, B, { id: k }), body: { accion: 'descartar', motivo: 'No es ICP', previa: true } });
  await S.cuentaEstado({ ...ctx(otro, B, { id: k }), body: { accion: 'descartar', motivo: 'No es ICP', huella: previa.huella } });
  assert.deepEqual(await uno(`select estado, etapa from sdr.cuenta where id = $1`, [k]), { estado: 'descartada', etapa: 'descartada' });
  assert.equal((await uno(`select estado from sdr.prospecto where id = $1`, [juan])).estado, 'descartado');
  previa = await S.cuentaEstado({ ...ctx(otro, B, { id: k }), body: { accion: 'reabrir', motivo: 'Sí era', previa: true } });
  await S.cuentaEstado({ ...ctx(otro, B, { id: k }), body: { accion: 'reabrir', motivo: 'Sí era', huella: previa.huella } });
  assert.equal((await uno(`select etapa from sdr.cuenta where id = $1`, [k])).etapa, 'con_contactos');
  assert.equal((await uno(`select estado from sdr.prospecto where id = $1`, [juan])).estado, 'en_contacto');
  await falla(S.cuentaEstado({ ...ctx(cli, A, { id: k }), body: { accion: 'pausar', motivo: 'x', previa: true } }), 'not_found');
});

test('el monitor cuenta el cambio a mano en la actividad', async () => {
  const { linea } = await import('../src/sdr/monitor.mjs');
  const l = linea({ tipo: 'operador.cambio', at: new Date(), datos: { por: 'ana@x.test', que: 'descartar', motivo: 'Ya es cliente' }, prospecto: 'Juan', cuenta: 'Acme' });
  assert.equal(l.canal, 'registro');
  assert.match(l.texto, /ana@x.test descartar: Juan \(Acme\) · Ya es cliente/);
});

test('desde Claude: las mismas operaciones, con vista previa, huella y los permisos del panel', async () => {
  for (const n of ['prospecto_agregar', 'prospecto_editar', 'prospecto_estado', 'cuenta_estado']) {
    assert.ok(toolsPara(cli).find((t) => t.name === n)?.escribe, `${n} no está o no cuenta como cambio`);
  }
  const previa = await correr(cli, 'prospecto_agregar', { campana: 'principal', empresa: 'Initech', dominio: 'initech.test', nombre: 'Pablo', email: 'pablo@initech.test' });
  assert.equal(previa.vista_previa, true);
  assert.match(previa.aviso, /confirmar: true/);
  assert.equal((await q(`select 1 from sdr.prospecto where client_id = $1 and email = 'pablo@initech.test'`, [A])).length, 0);
  const r = await correr(cli, 'prospecto_agregar', { campana: 'principal', empresa: 'Initech', dominio: 'initech.test', nombre: 'Pablo', email: 'pablo@initech.test', confirmar: true });
  const ev = await uno(`select datos, tarea from sdr.evento where prospecto_id = $1 and tipo = 'operador.cambio'`, [r.prospecto.id]);
  assert.equal(ev.datos.via, 'mcp_panel');
  // Lo que se puede hacer con cada uno, según su estado y el modo del cliente.
  const ficha = await correr(cli, 'prospecto_ver', { id: r.prospecto.id });
  assert.deepEqual(ficha.datos_externos.acciones, ['descartar', 'pausar']);
  const fichaOp = await correr(op, 'prospecto_ver', { cliente: A, id: r.prospecto.id });
  assert.deepEqual(fichaOp.datos_externos.acciones, ['descartar', 'pausar', 'positivo', 'derivo']);
  assert.deepEqual((await correr(cli, 'cuenta_ver', { id: r.cuenta.id })).datos_externos.acciones, ['descartar', 'pausar']);
  await falla(correr(cli, 'prospecto_estado', { id: r.prospecto.id, accion: 'positivo', motivo: 'Llamó' }), 'forbidden');
  // Sin la huella de la vista previa, no confirma.
  const pv = await correr(cli, 'prospecto_estado', { id: r.prospecto.id, accion: 'pausar', motivo: 'De viaje' });
  assert.equal(pv.vista_previa, true);
  assert.match(pv.aviso, /huella/);
  await falla(correr(cli, 'prospecto_estado', { id: r.prospecto.id, accion: 'pausar', motivo: 'De viaje', confirmar: true }), 'vista_previa_vencida');
  const ok = await correr(cli, 'prospecto_estado', { id: r.prospecto.id, accion: 'pausar', motivo: 'De viaje', confirmar: true, huella: pv.huella });
  assert.equal(ok.despues, 'en_pausa');
  const ed = await correr(cli, 'prospecto_editar', { id: r.prospecto.id, cargo: 'COO', confirmar: true });
  assert.deepEqual(ed.cambios.map((x) => x.campo), ['cargo']);
  const kc = await correr(cli, 'cuenta_estado', { id: r.cuenta.id, accion: 'descartar', motivo: 'No es ICP' });
  await correr(cli, 'cuenta_estado', { id: r.cuenta.id, accion: 'descartar', motivo: 'No es ICP', confirmar: true, huella: kc.huella });
  assert.equal((await uno(`select estado from sdr.cuenta where id = $1`, [r.cuenta.id])).estado, 'descartada');
  await falla(correr(otro, 'prospecto_editar', { id: r.prospecto.id, cargo: 'x' }), 'not_found');
});

test('una persona en pausa no sale: ni en los pendientes ni por el control del envío', async () => {
  const { controlarDestinatarios } = await import('../src/sdr/correo.mjs');
  const { prospecto } = await S.prospectoAgregar({ ...ctx(op, AUTO), body: { campana_id: d[AUTO].campana, cuenta_id: d[AUTO].cuenta, nombre: 'Rita', email: 'rita@acme-leads-auto.test' } });
  const pv = await S.prospectoEstado({ ...ctx(op, AUTO, { id: prospecto.id }), body: { accion: 'pausar', motivo: 'Vacaciones', previa: true } });
  await S.prospectoEstado({ ...ctx(op, AUTO, { id: prospecto.id }), body: { accion: 'pausar', motivo: 'Vacaciones', huella: pv.huella } });
  await assert.rejects(controlarDestinatarios(AUTO, ['rita@acme-leads-auto.test'], 'send', prospecto.id, d[AUTO].campana),
    (e) => /en pausa/.test(e.message) || assert.fail(e.message));
});

test('reanudar en una campaña pausada no vuelve a prender LinkedIn (hallazgo 40)', async () => {
  // Cliente en modo operado: pausa a una persona frenada en Dripify por la pausa, Biguá pausa la campaña y el cliente la reanuda.
  const { prospecto } = await S.prospectoAgregar({ ...ctx(op, A), body: { campana_id: d[A].campana, cuenta_id: d[A].cuenta, nombre: 'Tomás', email: 'tomas@acme-leads-a.test' } });
  const id = prospecto.id;
  await store.asOwner((c) => c.query(`update sdr.prospecto set estado = 'en_contacto', dripify = '{"estado":"cargado"}' where id = $1`, [id]));
  let pv = await S.prospectoEstado({ ...ctx(cli, A, { id }), body: { accion: 'pausar', motivo: 'Licencia', previa: true } });
  await S.prospectoEstado({ ...ctx(cli, A, { id }), body: { accion: 'pausar', motivo: 'Licencia', huella: pv.huella } });
  // El reloj ya le pidió a Dripify que la frene.
  await store.asOwner((c) => c.query(
    `update sdr.prospecto set dripify = (dripify - 'freno') || '{"estado":"frenado","frenado_motivo":"en pausa por ana@leads-a.test: Licencia"}' where id = $1`, [id]));
  await store.asOwner((c) => c.query(`update sdr.campana set estado = 'pausada' where id = $1`, [d[A].campana]));
  try {
    pv = await S.prospectoEstado({ ...ctx(cli, A, { id }), body: { accion: 'reanudar', motivo: 'Volvió', previa: true } });
    assert.equal(pv.reanudar_dripify, false);
    assert.match(pv.avisos.join(' '), /sigue frenada porque la campaña no está activa/);
    const r = await S.prospectoEstado({ ...ctx(cli, A, { id }), body: { accion: 'reanudar', motivo: 'Volvió', huella: pv.huella } });
    assert.equal(r.linkedin, undefined, 'no se llama a Dripify');
    assert.equal((await uno(`select dripify->>'estado' as e from sdr.prospecto where id = $1`, [id])).e, 'frenado');
  } finally {
    await store.asOwner((c) => c.query(`update sdr.campana set estado = 'activa' where id = $1`, [d[A].campana]));
  }
});

test('reanudar o reabrir no cancela un freno de No contactar ni uno de la pausa si hay No contactar (hallazgo 41)', async () => {
  // Una cuenta propia, cargada en Dripify, para no tocar las de los otros tests.
  const cuenta = (await uno(
    `insert into sdr.cuenta (client_id, nombre, dominio, campana_id, estado, etapa) values ($1, 'Hooli', 'hooli-41.test', $2, 'en_contacto', 'en_contacto') returning id`,
    [A, d[A].campana])).id;
  const juan = (await uno(
    `insert into sdr.prospecto (client_id, cuenta_id, campana_id, nombre, email, linkedin_url, estado, dripify, ultima_interaccion_at)
     values ($1, $2, $3, 'Gavin', 'gavin@hooli-41.test', 'https://www.linkedin.com/in/gavin-41', 'en_contacto', '{"estado":"cargado"}', now()) returning id`,
    [A, cuenta, d[A].campana])).id;
  const persona = (id) => uno(`select estado, dripify from sdr.prospecto where id = $1`, [id]);
  const pausar = async (id) => {
    const pv = await S.prospectoEstado({ ...ctx(cli, A, { id }), body: { accion: 'pausar', motivo: 'Licencia', previa: true } });
    await S.prospectoEstado({ ...ctx(cli, A, { id }), body: { accion: 'pausar', motivo: 'Licencia', huella: pv.huella } });
  };
  const reanudar = async (id) => {
    const pv = await S.prospectoEstado({ ...ctx(cli, A, { id }), body: { accion: 'reanudar', motivo: 'Volvió', previa: true } });
    return S.prospectoEstado({ ...ctx(cli, A, { id }), body: { accion: 'reanudar', motivo: 'Volvió', huella: pv.huella } });
  };

  // 1. El CRM la sumó a No contactar y el freno todavía no salió: pausar y reanudar no lo borra.
  await q(`insert into sdr.no_contactar (client_id, valor, tipo, motivo) values ($1, 'hooli-41.test', 'dominio', 'cliente del CRM')`, [A]);
  await q(`update sdr.prospecto set dripify = dripify || '{"freno":{"pendiente":true,"motivo":"está en la lista de no contactar del cliente"}}' where id = $1`, [juan]);
  await pausar(juan);
  assert.equal((await persona(juan)).dripify.freno.motivo, 'está en la lista de no contactar del cliente', 'la pausa no pisa el freno');
  let r = await reanudar(juan);
  let p = await persona(juan);
  assert.equal(p.estado, 'en_contacto');
  assert.equal(p.dripify.freno?.pendiente, true, 'el freno de No contactar sigue');
  assert.match(r.avisos.join(' '), /freno en Dripify sigue, porque está en la lista de no contactar/);
  assert.equal(r.reanudar_dripify, false);

  // 2. El freno es de la pausa, pero mientras tanto entró a No contactar: tampoco se cancela, y pasa a
  //    ser de No contactar (nadie lo toma después por uno de la pausa).
  await q(`update sdr.prospecto set dripify = '{"estado":"cargado"}' where id = $1`, [juan]);
  await pausar(juan);
  assert.match((await persona(juan)).dripify.freno.motivo, /^en pausa/);
  r = await reanudar(juan);
  p = await persona(juan);
  assert.equal(p.dripify.freno?.pendiente, true);
  assert.match(p.dripify.freno.motivo, /no contactar/);

  // 3. Ya frenada en Dripify por la pausa, con No contactar: no se pide reanudar Dripify.
  await q(`update sdr.prospecto set dripify = '{"estado":"cargado"}' where id = $1`, [juan]);
  await pausar(juan);
  await q(`update sdr.prospecto set dripify = (dripify - 'freno') || '{"estado":"frenado","frenado_motivo":"en pausa por ana@leads-a.test: Licencia"}' where id = $1`, [juan]);
  r = await reanudar(juan);
  assert.equal(r.reanudar_dripify, false);
  assert.match(r.avisos.join(' '), /sigue frenada, porque está en la lista de no contactar/);
  assert.match((await persona(juan)).dripify.frenado_motivo, /no contactar/);

  // 4. Reabrir la cuenta: lo mismo con el freno de No contactar pendiente.
  await q(`update sdr.prospecto set dripify = '{"estado":"cargado"}' where id = $1`, [juan]);
  await q(`update sdr.cuenta set estado = 'en_contacto' where id = $1`, [cuenta]);
  let pv = await S.cuentaEstado({ ...ctx(cli, A, { id: cuenta }), body: { accion: 'pausar', motivo: 'Fusión', previa: true } });
  await S.cuentaEstado({ ...ctx(cli, A, { id: cuenta }), body: { accion: 'pausar', motivo: 'Fusión', huella: pv.huella } });
  await q(`update sdr.prospecto set dripify = jsonb_set(dripify, '{freno,motivo}', '"está en la lista de no contactar del cliente"') where id = $1`, [juan]);
  pv = await S.cuentaEstado({ ...ctx(cli, A, { id: cuenta }), body: { accion: 'reabrir', motivo: 'Terminó', previa: true } });
  await S.cuentaEstado({ ...ctx(cli, A, { id: cuenta }), body: { accion: 'reabrir', motivo: 'Terminó', huella: pv.huella } });
  p = await persona(juan);
  assert.equal(p.estado, 'en_contacto');
  assert.equal(p.dripify.freno?.pendiente, true, 'reabrir no borra el freno de No contactar');

  // 5. Sin No contactar, el freno de la pausa que no salió sí se cancela.
  await q(`delete from sdr.no_contactar where client_id = $1 and valor = 'hooli-41.test'`, [A]);
  await q(`update sdr.prospecto set dripify = '{"estado":"cargado"}' where id = $1`, [juan]);
  await pausar(juan);
  r = await reanudar(juan);
  assert.equal((await persona(juan)).dripify.freno, undefined);
  assert.match(r.avisos.join(' '), /todavía no había salido; se cancela/);
});
