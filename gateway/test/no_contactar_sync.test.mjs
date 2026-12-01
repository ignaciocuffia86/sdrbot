// «No contactar» desde el CRM (docs/35 §8.1, entrega 6): el guardian_crm sincroniza, lo manual y las
// bajas no se pisan, la protección contra una sincronización que quita demasiado, las tandas, y el
// perfil de LinkedIn de quien pide la baja sin mail. Contra la base local.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../src/store.mjs';
import * as sdr from '../src/sdr/store.mjs';
import * as noContactar from '../src/sdr/no_contactar.mjs';
import { newToken } from '../src/crypto.mjs';
import { startServer } from '../src/server.mjs';
import { noContactarAgregar, noContactarQuitar, noContactarListar, noContactarSyncAceptar, noContactarCargaPrevia, noContactarCargaAplicar, cargaDeshacer } from '../src/admin/servicio.mjs';
import { gw } from './helpers.mjs';

const N = 'ncs-n';
let server, api;
const tok = {};
const GUARDIAN = { bot: 'guardian_crm', tarea: 'no_contactar' };
const bigua = { role: 'bigua_admin', email: 'op@bigua.test', id: '00000000-0000-4000-8000-000000000001' };
const ctx = (body) => ({ user: bigua, params: { client: N }, body });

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
const fila = async (valor) => (await sql(`select * from sdr.no_contactar where client_id = $1 and valor = $2`, [N, valor])).rows[0];
const dominio = (valor, extra = {}) => ({ tipo: 'dominio', valor, ...extra });
const sync = (items, extra = {}) => call(tok.n, 'no_contactar_sincronizar', { items, ...extra, ...GUARDIAN });

before(async () => {
  server = await startServer(0);
  api = gw(`http://127.0.0.1:${server.address().port}`);
  await store.upsertClient(N, 'Cliente No Contactar');
  await sdr.setConfig(N, { calibracion_mails: 0, bots_activos: ['orquestador', 'senales', 'guardian_crm', 'redactor', 'linkedin', 'correo'] });
  const principal = (await sql(`select sdr.campana_principal($1) as id`, [N])).rows[0].id;
  await sql(`update sdr.campana set estado = 'activa', cuentas_por_dia = 5 where id = $1`, [principal]);
  const { token: t, hash } = newToken();
  await store.createToken(N, 'no contactar', hash, ['read', 'send', 'sdr'], null);
  tok.n = t;
});

after(async () => {
  await new Promise((r) => server.close(r));
  await store.closePool();
});

test('la primera sincronización suma lo del CRM sin pisar lo cargado a mano, y frena lo que estaba en marcha', async () => {
  // Lo que Biguá cargó a mano antes de tener el acceso a HubSpot.
  await noContactarAgregar(ctx({ valores: [{ valor: 'skylight.test', motivo: 'cliente' }, { valor: 'finch.test', motivo: 'cliente' }] }));
  // Una cuenta en investigación que HubSpot va a traer como cliente.
  const k = (await ok(tok.n, 'registro_guardar_cuenta', { nombre: 'Homelight', dominio: 'homelight.test', bot: 'senales', tarea: 'candidatas' })).cuenta;

  // Sólo el guardian_crm sincroniza.
  assert.equal((await call(tok.n, 'no_contactar_sincronizar', { items: [dominio('x.test')], bot: 'senales', tarea: 'candidatas' })).error.code, 'no_es_tu_tarea');

  const r = await sync([
    dominio('skylight.test', { nombre: 'Skylight', motivo: 'base instalada', ref_externa: 'hs-101' }),
    dominio('https://www.Homelight.test/about', { motivo: 'pipeline abierto', ref_externa: 'hs-102' }),
    { tipo: 'email', valor: 'Ana@Britecap.test', motivo: 'no contactar en HubSpot' },
    { tipo: 'empresa', valor: 'NFTYdoor Inc.', motivo: 'base instalada' },
    { tipo: 'dominio', valor: 'no es un dominio' },
  ], { completa: true });
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.deepEqual([r.data.altas, r.data.sin_cambios, r.data.bajas, r.data.invalidas, r.data.cerrada], [4, 0, 0, 1, true]);
  assert.equal(r.data.total_del_origen, 4);
  assert.equal(r.data.efecto.cuentas_excluidas, 1, 'la cuenta en investigación de Homelight queda excluida');
  assert.equal((await sql(`select estado from sdr.cuenta where id = $1`, [k.id])).rows[0].estado, 'excluida');

  // La que ya estaba a mano conserva su origen y suma el del CRM; la otra sigue sólo a mano.
  assert.deepEqual((await fila('skylight.test')).origenes, ['manual', 'hubspot']);
  assert.deepEqual((await fila('finch.test')).origenes, ['manual']);
  assert.deepEqual((await fila('homelight.test')).origenes, ['hubspot']);
  assert.equal((await fila('homelight.test')).ref_externa, 'hs-102');
  assert.equal((await fila('ana@britecap.test')).tipo, 'email');
  // Y lo hace cumplir como cualquier otra entrada.
  const nc = await store.asRole('mailgw_app', N, (c) => noContactar.coincidencias(c, N, ['juan@homelight.test']));
  assert.equal(nc.length, 1);
});

test('una sincronización completa quita lo que el CRM dejó de traer, pero no lo manual ni las bajas', async () => {
  // Una baja de alguien que además estaba en la lista del CRM, y una de alguien sin mail.
  const p = (await ok(tok.n, 'registro_guardar_prospecto', { nombre: 'Beto', email: 'beto@lender.test', bot: 'senales', tarea: 'contactos' })).prospecto;
  const q = (await ok(tok.n, 'registro_guardar_prospecto', { nombre: 'Caro', linkedin_url: 'https://www.linkedin.com/in/caro-nc', bot: 'senales', tarea: 'contactos' })).prospecto;
  await ok(tok.n, 'registro_evento', { tipo: 'baja', prospecto_id: p.id, canal: 'mail', bot: 'correo', tarea: 'respuestas' });
  await ok(tok.n, 'registro_evento', { tipo: 'baja', prospecto_id: q.id, canal: 'linkedin', bot: 'linkedin', tarea: 'respuestas' });
  assert.deepEqual((await fila('beto@lender.test')).origenes, ['baja']);
  const caro = await fila('https://www.linkedin.com/in/caro-nc');
  assert.deepEqual([caro.tipo, caro.origenes], ['linkedin', ['baja']]);
  // A quien pidió la baja por LinkedIn no se le escribe aunque se lo cargue de nuevo, por su perfil.
  const nc = await store.asRole('mailgw_app', N, (c) => noContactar.coincidencias(c, N, [], { linkedin: ['https://www.linkedin.com/in/caro-nc'] }));
  assert.equal(nc[0].tipo, 'linkedin');

  // HubSpot ya no trae a Skylight ni a Homelight (dejaron de ser clientes), y suma a Beto.
  const r = await sync([{ tipo: 'email', valor: 'ana@britecap.test' }, { tipo: 'empresa', valor: 'NFTYdoor' }, { tipo: 'email', valor: 'beto@lender.test' }], { completa: true });
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.deepEqual([r.data.altas, r.data.sin_cambios, r.data.bajas, r.data.siguen_por_otro_origen], [1, 2, 2, 1]);
  assert.equal(await fila('homelight.test'), undefined, 'venía sólo del CRM: sale');
  assert.deepEqual((await fila('skylight.test')).origenes, ['manual'], 'estaba también a mano: sigue por ese origen');
  assert.deepEqual((await fila('beto@lender.test')).origenes, ['baja', 'hubspot']);

  // Sin completa, nada se quita.
  const parcial = await sync([{ tipo: 'empresa', valor: 'NFTYdoor' }]);
  assert.deepEqual([parcial.data.altas, parcial.data.bajas], [0, 0]);
  assert.ok(await fila('ana@britecap.test'));
  // Cuando el CRM deja de traer a Beto, su baja lo mantiene en la lista.
  await sync([{ tipo: 'email', valor: 'ana@britecap.test' }, { tipo: 'empresa', valor: 'NFTYdoor' }], { completa: true });
  assert.deepEqual((await fila('beto@lender.test')).origenes, ['baja']);

  // Desde el panel se quita lo manual; una baja no se quita.
  const quitar = await noContactarQuitar(ctx({ valores: ['skylight.test', 'beto@lender.test'] }));
  assert.equal(quitar.quitados, 1);
  assert.deepEqual(quitar.siguen_por_otro_origen.map((x) => [x.valor, x.sigue_por]), [['beto@lender.test', ['baja']]]);
  // Sumar a mano una que sólo venía del CRM le agrega el origen: no cuenta como nueva.
  const alta = await noContactarAgregar(ctx({ valores: [{ valor: 'ana@britecap.test' }] }));
  assert.equal(alta.agregados, 0);
  assert.deepEqual((await fila('ana@britecap.test')).origenes, ['hubspot', 'manual']);
});

test('en tandas, y la protección: una sincronización que quitaría demasiado no quita nada hasta que Biguá la acepta', async () => {
  // Doce empresas en dos tandas.
  const doce = Array.from({ length: 12 }, (_, i) => dominio(`cliente-${i}.test`));
  const t1 = await sync(doce.slice(0, 6), { completa: true, ultima: false });
  assert.equal(t1.data.cerrada, false);
  assert.equal(t1.data.bajas, undefined, 'antes del cierre no se quita nada');
  assert.ok(await fila('ana@britecap.test'), 'lo que todavía no vino sigue hasta el cierre');
  const otra = await sync(doce.slice(6), { sincronizacion: '00000000-0000-4000-8000-000000000000' });
  assert.equal(otra.error.code, 'sincronizacion_no_existe');
  const t2 = await sync(doce.slice(6), { sincronizacion: t1.data.sincronizacion });
  assert.deepEqual([t2.data.altas, t2.data.cerrada, t2.data.total_del_origen], [12, true, 12]);
  assert.deepEqual((await fila('ana@britecap.test')).origenes, ['manual'], 'no vino en ninguna tanda: pierde el origen del CRM');

  // Una lectura incompleta de HubSpot: llegan 3 de las 12.
  const mala = await sync(doce.slice(0, 3), { completa: true });
  assert.equal(mala.status, 409);
  assert.equal(mala.error.code, 'sincronizacion_sospechosa');
  assert.match(mala.error.message, /quitaría 9 de las 12/);
  assert.ok(await fila('cliente-11.test'), 'no se quitó ninguna');

  // El panel lo muestra y un operador de Biguá decide.
  const lista = await noContactarListar({ user: bigua, params: { client: N } });
  assert.equal(lista.sincronizacion[0].estado, 'sospechosa');
  assert.deepEqual(lista.sincronizacion[0].sospechosa, { quitaria: 9, de: 12 });
  const colas = await ok(tok.n, 'trabajo_colas', { bot: 'orquestador', tarea: 'diaria' });
  assert.equal(colas.no_contactar[0].estado, 'sospechosa');
  await assert.rejects(noContactarSyncAceptar({ user: { role: 'client_admin', client_id: N, email: 'c@cliente.test', id: '00000000-0000-4000-8000-000000000002' }, params: { client: N }, body: {} }));
  const previa = await noContactarSyncAceptar({ ...ctx({ origen: 'hubspot' }), simular: true });
  assert.equal(previa.quitaria.length, 9);
  assert.ok(await fila('cliente-11.test'), 'la vista previa no quita nada');
  const hecho = await noContactarSyncAceptar(ctx({ origen: 'hubspot' }));
  assert.equal(hecho.quitadas, 9);
  assert.equal(await fila('cliente-11.test'), undefined);
  assert.equal(hecho.sincronizacion[0].estado, 'cerrada');
  // La siguiente, completa y con lo mismo, ya no es sospechosa.
  const buena = await sync(doce.slice(0, 3), { completa: true });
  assert.deepEqual([buena.status, buena.data.altas, buena.data.bajas], [200, 0, 0]);
});

test('pasadas 48 horas sin sincronizar, la lista figura atrasada', async () => {
  await sql(`update sdr.no_contactar_sync set cerrada_at = now() - interval '49 hours' where client_id = $1`, [N]);
  const colas = await ok(tok.n, 'trabajo_colas', { bot: 'orquestador', tarea: 'diaria' });
  assert.equal(colas.no_contactar[0].atrasada, true);
  assert.equal((await noContactarListar({ user: bigua, params: { client: N } })).sincronizacion[0].atrasada, true);
});

test('los bots no pueden cambiar la lista por su cuenta: sólo sincronizar, y la baja sólo de alguien de su cliente', async () => {
  // El rol de la aplicación sigue sin escribir «No contactar» ni el estado de la sincronización.
  const comoApp = (text, params) => store.asRole('mailgw_app', N, (c) => c.query(text, params));
  await assert.rejects(comoApp(`insert into sdr.no_contactar (client_id, valor, tipo) values ($1, 'bot.test', 'dominio')`, [N]), /permission denied/);
  await assert.rejects(comoApp(`delete from sdr.no_contactar where client_id = $1`, [N]), /permission denied/);
  await assert.rejects(comoApp(`update sdr.no_contactar_sync set estado = 'cerrada' where client_id = $1`, [N]), /permission denied/);
  // La función de la baja no sirve para tocar a otro cliente.
  await store.upsertClient('ncs-otro', 'Otro cliente');
  await assert.rejects(comoApp(`select sdr.no_contactar_baja('ncs-otro', gen_random_uuid())`), /no es el de la sesión/);
  // Ni para meter un valor cualquiera: toma el de la ficha de la persona, y sin persona no hace nada.
  const antes = (await sql(`select count(*)::int as n from sdr.no_contactar where client_id = $1`, [N])).rows[0].n;
  await comoApp(`select sdr.no_contactar_baja($1, gen_random_uuid())`, [N]);
  assert.equal((await sql(`select count(*)::int as n from sdr.no_contactar where client_id = $1`, [N])).rows[0].n, antes);
});

// Una lista subida por una persona, cruzada con el CRM (Vercel Security Review, hallazgos 36 y 37).
const subir = async (csv, nombre) => {
  const body = { archivo: Buffer.from(csv).toString('base64'), nombre };
  const previa = await noContactarCargaPrevia(ctx(body));
  return noContactarCargaAplicar(ctx({ ...body, huella: previa.huella }));
};

test('lo que una persona subió por archivo no lo saca el CRM, aunque ya viniera del CRM', async () => {
  await sql(`delete from sdr.no_contactar where client_id = $1`, [N]);
  // El CRM trae a Finch; después una persona sube un archivo que también la tiene.
  assert.equal((await sync([dominio('finch-crm.test'), dominio('solo-crm.test')], { completa: true })).status, 200);
  const r = await subir('empresa,web\nFinch,finch-crm.test\nNueva,nueva-archivo.test\n', 'clientes.csv');
  assert.equal(r.lote.resumen.nuevas, 1, 'Finch ya estaba: no cuenta como nueva');
  assert.deepEqual((await fila('finch-crm.test')).origenes, ['hubspot', 'archivo'], 'pero queda también con el archivo como origen');
  // El CRM deja de traerla: sigue en la lista por el archivo. La que venía sólo del CRM, sale.
  const s = await sync([dominio('otra-crm.test')], { completa: true });
  assert.equal(s.status, 200, JSON.stringify(s.error));
  assert.deepEqual((await fila('finch-crm.test')).origenes, ['archivo']);
  assert.equal(await fila('solo-crm.test'), undefined);
});

test('deshacer una carga de archivo no borra lo que además protege el CRM o una baja', async () => {
  await sql(`delete from sdr.no_contactar where client_id = $1`, [N]);
  const r = await subir('empresa,web\nBriteCap,britecap-lote.test\nSolo Archivo,solo-archivo.test\n', 'lote.csv');
  // Después de la carga, el CRM también trae a BriteCap.
  assert.equal((await sync([dominio('britecap-lote.test')])).status, 200);
  assert.deepEqual((await fila('britecap-lote.test')).origenes, ['archivo', 'hubspot']);
  const previa = await cargaDeshacer({ user: bigua, params: { client: N, id: r.lote.id }, simular: true });
  assert.deepEqual([previa.deshace.filas, previa.deshace.siguen_por_otro_origen], [1, 1]);
  await cargaDeshacer({ user: bigua, params: { client: N, id: r.lote.id } });
  const brite = await fila('britecap-lote.test');
  assert.deepEqual([brite.origenes, brite.lote_id], [['hubspot'], null], 'sigue por el CRM, ya sin el lote');
  assert.equal(await fila('solo-archivo.test'), undefined, 'lo que sólo puso el archivo, sale');
});
