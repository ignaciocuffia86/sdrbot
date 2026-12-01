// El equipo por canal (docs/35 §4): candidatas de quien trae cuentas, la cola de trabajo con reserva
// (trabajo_tomar / trabajo_dejar), los cupos del día, la cola del CRM, el tope de Apify y el
// catálogo de bots con su cadena. Contra la base local.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import * as store from '../src/store.mjs';
import { newToken } from '../src/crypto.mjs';
import { startServer } from '../src/server.mjs';
import { gw, EQUIPO } from './helpers.mjs';
import { cargarPlaybooks } from '../src/sdr/playbooks.mjs';
import path from 'node:path';
import { faltanEnLaCadena, BOTS, BOTS_POR_DEFECTO, CATALOGO, quienAtiende, quienEnvia, fuentesDe, productoresDe, tomaDe, BOTS_CON_AVISO } from '../src/sdr/bots.mjs';
import { faltantesParaActivar, TIPOS } from '../src/sdr/ajustes.mjs';
import { sdrConfig } from '../src/admin/servicio.mjs';

const A = 'trab-a';
const B = 'trab-b';
let server, api, owner;
const tok = {};
const camp = {};

async function token(client) {
  const { token: t, hash } = newToken();
  await store.createToken(client, 'trabajo', hash, ['read', 'send', 'sdr'], null);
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

const APIFY = { bot: 'senales', tarea: 'candidatas' };
const CONTACTOS = { bot: 'senales', tarea: 'contactos' };
const REDACTOR = { bot: 'redactor', tarea: 'diaria' };
const CRM = { bot: 'guardian_crm', tarea: 'crm' };

before(async () => {
  server = await startServer(0);
  api = gw(`http://127.0.0.1:${server.address().port}`);
  owner = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  for (const [id, nombre] of [[A, 'Trabajo A'], [B, 'Trabajo B']]) {
    await store.upsertClient(id, nombre);
    await owner.query(
      `insert into sdr.cliente_config (client_id, bots_activos, zona_horaria) values ($1, $2, 'America/Chicago')`,
      [id, EQUIPO]);
  }
  const campana = async (client, clave, ajustes, porDia) => (await owner.query(
    `insert into sdr.campana (client_id, clave, nombre, tipo, estado, ajustes, cuentas_por_dia)
     values ($1, $2, $3, 'prospeccion', 'activa', $4, $5) returning id`, [client, clave, `Campaña ${clave}`, ajustes, porDia])).rows[0].id;
  camp.apify = await campana(A, 'jobs-apify', { origen_cuentas: 'apify', origen_detalle: 'actor x', apify_tope_dia: 2 }, 2);
  camp.hubspot = await campana(A, 'hubspot', { origen_cuentas: 'hubspot', origen_detalle: 'Empresas con sdr_segmento = lending' }, 5);
  tok.a = await token(A);
  tok.b = await token(B);
});

after(async () => {
  await owner.query(`delete from mailgw.client where id in ($1, $2)`, [A, B]);
  await owner.end();
  await new Promise((r) => server.close(r));
  await store.closePool();
});

const candidata = (n, extra = {}) => ({
  nombre: `Empresa ${n}`, dominio: `empresa${n}.test`, campana: 'jobs-apify', etapa: 'candidata',
  senales: [{ tipo: 'aviso', fecha: '2026-11-30', evidencia: `https://jobs.test/${n}`, resumen: 'QA Lead' }],
  tesis: 'Busca un QA Lead: les falta gente para testing.', fuente_detalle: 'loan servicing, US', fuente_ref: `item-${n}`, ...APIFY, ...extra,
});

test('candidata: lleva tesis, va a una campaña de su origen y anota de dónde salió', async () => {
  const sin = await call(tok.a, 'registro_guardar_cuenta', candidata(1, { tesis: undefined }));
  assert.equal(sin.status, 422);
  assert.equal(sin.error.code, 'candidata_sin_tesis');
  // senales trae cuentas de Apify y guardian_crm de HubSpot: ninguno deja candidatas en la campaña del otro.
  const otra = await call(tok.a, 'registro_guardar_cuenta', candidata(1, { campana: 'hubspot' }));
  assert.equal(otra.status, 409);
  assert.equal(otra.error.code, 'fuente_no_es_de_la_campana');
  const cruzada = await call(tok.a, 'registro_guardar_cuenta', candidata(1, { bot: 'guardian_crm', tarea: 'segmento' }));
  assert.equal(cruzada.status, 409);
  assert.equal(cruzada.error.code, 'fuente_no_es_de_la_campana');

  const r = await ok(tok.a, 'registro_guardar_cuenta', candidata(1));
  assert.equal(r.creada, true);
  assert.equal(r.cuenta.etapa, 'candidata');
  assert.deepEqual(r.cuenta.fuente, { bot: 'senales', detalle: 'loan servicing, US', ref: 'item-1' });
  const paso = (await owner.query(`select de, a, bot, productor from sdr.etapa_paso where cuenta_id = $1`, [r.cuenta.id])).rows;
  assert.deepEqual(paso, [{ de: null, a: 'candidata', bot: 'senales', productor: 'senales' }]);

  // Una cuenta que ya está en curso no vuelve a candidata.
  const otraVez = await ok(tok.a, 'registro_guardar_cuenta', candidata(1));
  assert.equal(otraVez.creada, false);
  assert.match(otraVez.aviso, /ya está en curso/);
  // Sin etapa, como siempre: la cuenta no entra en la cola.
  const comun = await ok(tok.a, 'registro_guardar_cuenta', { nombre: 'Suelta', dominio: 'suelta.test', campana: 'hubspot', ...CONTACTOS });
  assert.equal(comun.cuenta.etapa, null);
});

test('trabajo_tomar: cada bot su etapa, con reserva y el cupo del día de la campaña', async () => {
  await ok(tok.a, 'registro_guardar_cuenta', candidata(2));
  await ok(tok.a, 'registro_guardar_cuenta', candidata(3));

  const ajena = await call(tok.a, 'trabajo_tomar', { etapa: 'candidata', ...REDACTOR });
  assert.equal(ajena.status, 409);
  assert.equal(ajena.error.code, 'etapa_de_otro_bot');

  // Tres candidatas, cupo de 2 por día.
  const t1 = await ok(tok.a, 'trabajo_tomar', { etapa: 'candidata', cantidad: 10, ...CONTACTOS });
  assert.equal(t1.items.length, 2);
  assert.ok(t1.reservadas_hasta);
  assert.equal(t1.items[0].campana, 'jobs-apify');
  assert.match(t1.items[0].cuenta.tesis, /QA Lead/);
  assert.equal(t1.en_cola, 1);
  assert.deepEqual(t1.cupo_hoy, [{ campana: 'jobs-apify', por_dia: 2, hechas: 0, quedan: 0 }]);
  // Otra corrida no toma lo reservado, y el cupo está tomado.
  const t2 = await ok(tok.a, 'trabajo_tomar', { etapa: 'candidata', ...CONTACTOS, corrida: '00000000-0000-0000-0000-000000000001' });
  assert.equal(t2.items.length, 0);
  assert.match(t2.aviso, /cupo de hoy/);
  // Un cliente no ve la cola de otro.
  assert.equal((await ok(tok.b, 'trabajo_tomar', { etapa: 'candidata', ...CONTACTOS })).items.length, 0);

  const [x, y] = t1.items.map((i) => i.cuenta.id);
  // Pasar a con_contactos pide a alguien con mail o LinkedIn.
  let d = await ok(tok.a, 'trabajo_dejar', { items: [{ id: x, etapa: 'con_contactos' }], ...CONTACTOS });
  assert.equal(d.resultados[0].error.code, 'sin_contactos');
  await ok(tok.a, 'registro_guardar_prospecto', { cuenta_id: x, nombre: 'Ana QA', cargo: 'Head of QA', email: 'ana@empresa-x.test', ...CONTACTOS });
  // Otro bot no deja lo que no tomó; y un cliente no toca lo de otro.
  d = await ok(tok.a, 'trabajo_dejar', { items: [{ id: x, etapa: 'con_contactos' }], ...REDACTOR });
  assert.equal(d.resultados[0].error.code, 'sin_reserva');
  d = await ok(tok.b, 'trabajo_dejar', { items: [{ id: x, etapa: 'con_contactos' }], ...CONTACTOS });
  assert.equal(d.resultados[0].ok, false);
  // A «en_contacto» no la pasa ningún bot: la pasa el gateway cuando sale el primer mensaje.
  assert.equal((await call(tok.a, 'trabajo_dejar', { items: [{ id: x, etapa: 'en_contacto' }], ...CONTACTOS })).status, 400);
  // Un paso que se saltea una etapa, un descarte sin motivo, y los dos bien en la misma llamada.
  d = await ok(tok.a, 'trabajo_dejar', { items: [
    { id: x, etapa: 'con_textos' }, { id: y, etapa: 'descartada' },
  ], ...CONTACTOS });
  assert.equal(d.resultados[0].error.code, 'paso_invalido');
  assert.equal(d.resultados[1].error.code, 'invalid_request');
  d = await ok(tok.a, 'trabajo_dejar', { items: [
    { id: x, etapa: 'con_contactos' }, { id: y, etapa: 'descartada', motivo: 'Es una consultora de staffing' },
  ], ...CONTACTOS });
  assert.equal(d.dejados, 2);
  const cy = (await owner.query(`select etapa, estado, estado_motivo from sdr.cuenta where id = $1`, [y])).rows[0];
  assert.deepEqual(cy, { etapa: 'descartada', estado: 'descartada', estado_motivo: 'Es una consultora de staffing' });

  // Pasó una a con_contactos (la descartada no cuenta): queda cupo para la tercera.
  const t3 = await ok(tok.a, 'trabajo_tomar', { etapa: 'candidata', ...CONTACTOS });
  assert.equal(t3.items.length, 1);
  assert.equal(t3.cupo_hoy[0].hechas, 1);
  // Liberar la devuelve a la cola; una reserva vencida, también.
  d = await ok(tok.a, 'trabajo_dejar', { items: [{ id: t3.items[0].cuenta.id, etapa: 'liberar' }], ...CONTACTOS });
  assert.equal(d.resultados[0].liberada, true);
  const t4 = await ok(tok.a, 'trabajo_tomar', { etapa: 'candidata', ...CONTACTOS });
  assert.equal(t4.items.length, 1);
  await owner.query(`update sdr.trabajo_reserva set hasta = now() - interval '1 minute' where client_id = $1`, [A]);
  d = await ok(tok.a, 'trabajo_dejar', { items: [{ id: t4.items[0].cuenta.id, etapa: 'descartada', motivo: 'x' }], ...CONTACTOS });
  assert.equal(d.resultados[0].error.code, 'sin_reserva', 'una reserva vencida no deja');
});

test('redactor: toma cuentas con sus personas y las deja con textos cuando le guardó el texto a alguien', async () => {
  const t = await ok(tok.a, 'trabajo_tomar', { etapa: 'con_contactos', ...REDACTOR });
  assert.equal(t.items.length, 1);
  const it = t.items[0];
  assert.equal(it.personas.length, 1);
  assert.equal(it.personas[0].email, 'ana@empresa-x.test');
  // A «en_contacto» no la pasa el redactor; y sin un texto guardado no la deja con textos.
  assert.equal((await call(tok.a, 'trabajo_dejar', { items: [{ id: it.cuenta.id, etapa: 'en_contacto' }], ...REDACTOR })).status, 400);
  let d = await ok(tok.a, 'trabajo_dejar', { items: [{ id: it.cuenta.id, etapa: 'con_textos' }], ...REDACTOR });
  assert.equal(d.resultados[0].error.code, 'sin_textos');
  d = await ok(tok.a, 'trabajo_dejar', { items: [{ id: it.cuenta.id, etapa: 'con_contactos' }], ...REDACTOR });
  assert.equal(d.resultados[0].error.code, 'paso_invalido', 'una cuenta no vuelve para atrás');
  // Los textos los guarda sólo el redactor.
  const texto = { prospecto_id: it.personas[0].id, paso: 'mail-1', asunto: 'QA en Empresa 1', texto: 'Hola Ana,\nvi que buscan un QA Lead.\n¿Hablamos?' };
  assert.equal((await call(tok.a, 'mensaje_guardar', { ...texto, ...CONTACTOS })).error.code, 'no_es_tu_tarea');
  await ok(tok.a, 'mensaje_guardar', { ...texto, ...REDACTOR });
  d = await ok(tok.a, 'trabajo_dejar', { items: [{ id: it.cuenta.id, etapa: 'con_textos' }], ...REDACTOR });
  assert.equal(d.dejados, 1);
  const pasos = (await owner.query(`select de, a, bot, productor from sdr.etapa_paso where cuenta_id = $1 order by id`, [it.cuenta.id])).rows;
  assert.deepEqual(pasos.map((p) => `${p.de}>${p.a}:${p.bot}:${p.productor}`), [
    'null>candidata:senales:senales', 'candidata>con_contactos:senales:senales', 'con_contactos>con_textos:redactor:senales']);
  assert.equal((await owner.query(`select etapa from sdr.cuenta where id = $1`, [it.cuenta.id])).rows[0].etapa, 'con_textos');
});

test('guardian_crm: toma a quien tiene novedades y lo deja documentado', async () => {
  // Nadie a quien todavía no se le escribió está en la cola del CRM.
  assert.equal((await ok(tok.a, 'trabajo_tomar', { etapa: 'crm', ...CRM })).items.length, 0);
  const ana = (await owner.query(`select id from sdr.prospecto where client_id = $1 and email = 'ana@empresa-x.test'`, [A])).rows[0].id;
  await ok(tok.a, 'registro_evento', { tipo: 'linkedin.invitacion', prospecto_id: ana, canal: 'linkedin', bot: 'linkedin', tarea: 'carga' });
  // La cola del CRM es de guardian_crm.
  assert.equal((await call(tok.a, 'trabajo_tomar', { etapa: 'crm', ...REDACTOR })).error.code, 'etapa_de_otro_bot');
  const t = await ok(tok.a, 'trabajo_tomar', { etapa: 'crm', ...CRM });
  assert.equal(t.items.length, 1);
  assert.equal(t.items[0].tipo, 'prospecto');
  assert.equal(t.items[0].prospecto.email, 'ana@empresa-x.test');
  assert.equal(t.items[0].cuenta.nombre, 'Empresa 1');
  const d = await ok(tok.a, 'trabajo_dejar', { items: [{ id: t.items[0].prospecto.id, etapa: 'documentado', crm_id: 'hs-123' }], ...CRM });
  assert.equal(d.dejados, 1);
  assert.equal((await ok(tok.a, 'trabajo_tomar', { etapa: 'crm', ...CRM })).items.length, 0);
  // Una novedad la vuelve a poner en la cola.
  await ok(tok.a, 'registro_evento', { tipo: 'respuesta', prospecto_id: t.items[0].prospecto.id, canal: 'linkedin', bot: 'linkedin', tarea: 'respuestas' });
  const otra = await ok(tok.a, 'trabajo_tomar', { etapa: 'crm', ...CRM });
  assert.equal(otra.items.length, 1);
  assert.equal(otra.items[0].prospecto.crm_id, 'hs-123');
  assert.ok(otra.items[0].desde_la_ultima_vez.some((e) => e.tipo === 'respuesta'));
});

test('trabajo_colas: cuánto hay en cada etapa por campaña', async () => {
  const r = await ok(tok.a, 'trabajo_colas', { bot: 'orquestador', tarea: 'diaria' });
  const k = r.campanas.find((x) => x.campana === 'jobs-apify');
  assert.equal(k.etapas.candidata.hechas_hoy, 1);
  assert.equal(k.etapas.con_contactos.hechas_hoy, 1);
  assert.equal(k.crm_pendientes, 1);
  assert.equal(k.con_textos, 1, 'la cuenta con textos que espera su primer envío');
  assert.ok(Array.isArray(r.ultimas_corridas));
});

test('fuente_corrida: el tope de Apify por día de la campaña', async () => {
  const otra = await call(tok.a, 'fuente_corrida', { campana: 'hubspot', actor: 'x/y', ...APIFY });
  assert.equal(otra.error.code, 'fuente_no_es_de_la_campana');
  const r1 = await ok(tok.a, 'fuente_corrida', { campana: 'jobs-apify', actor: 'x/jobs', entrada: { q: 'loan servicing' }, ...APIFY });
  assert.deepEqual([r1.hoy, r1.tope, r1.quedan], [1, 2, 1]);
  const fin = await ok(tok.a, 'fuente_corrida', { id: r1.corrida_fuente, run_id: 'run-1', items: 40, ...APIFY });
  assert.equal(fin.items, 40);
  await ok(tok.a, 'fuente_corrida', { campana: 'jobs-apify', actor: 'x/jobs', ...APIFY });
  const de_mas = await call(tok.a, 'fuente_corrida', { campana: 'jobs-apify', actor: 'x/jobs', ...APIFY });
  assert.equal(de_mas.status, 409);
  assert.equal(de_mas.error.code, 'tope_fuente');
  // Otro cliente no completa la corrida de este.
  assert.equal((await call(tok.b, 'fuente_corrida', { id: r1.corrida_fuente, items: 1, ...APIFY })).status, 404);
});

test('catálogo: la cadena de cada campaña y lo que falta para activarla', async () => {
  assert.deepEqual(BOTS, ['orquestador', 'senales', 'guardian_crm', 'redactor', 'linkedin', 'correo', 'vocero']);
  assert.deepEqual(BOTS_POR_DEFECTO, ['orquestador', 'senales', 'redactor', 'linkedin', 'correo']);
  const apify = { tipo: 'prospeccion', ajustes: { origen_cuentas: 'apify' } };
  assert.deepEqual(faltanEnLaCadena(['orquestador', 'senales', 'redactor'], apify, TIPOS.prospeccion), []);
  assert.deepEqual(faltanEnLaCadena(['orquestador'], apify, TIPOS.prospeccion).map((f) => f.bot), ['senales', 'redactor']);
  assert.deepEqual(faltanEnLaCadena(['senales', 'redactor'], { tipo: 'lista' }, TIPOS.lista), [], 'una lista no tiene quien le traiga cuentas');
  assert.deepEqual(faltanEnLaCadena(['redactor'], { tipo: 'lista' }, TIPOS.lista).map((f) => f.bot), ['senales'], 'pero sí quien busca los contactos');
  const hubspot = { tipo: 'prospeccion', ajustes: { origen_cuentas: 'hubspot' } };
  assert.deepEqual(faltanEnLaCadena(['senales', 'redactor'], hubspot, TIPOS.prospeccion).map((f) => f.bot), ['guardian_crm']);
  assert.deepEqual(faltanEnLaCadena(['guardian_crm', 'redactor'], hubspot, TIPOS.prospeccion).map((f) => f.bot), ['senales']);

  const f = faltantesParaActivar(hubspot, {}, ['orquestador', 'senales', 'redactor']);
  const bots = f.find((x) => x.clave === 'bots_activos');
  assert.equal(bots.bloque, 'fuentes');
  assert.match(bots.mensaje, /guardian_crm/);
  assert.ok(!faltantesParaActivar(hubspot, {}).some((x) => x.clave === 'bots_activos'), 'sin el dato, no se controla');

  // No se saca un bot que una campaña activa necesita.
  const user = { role: 'bigua_admin', email: 'op@bigua.test', id: 1 };
  await assert.rejects(sdrConfig({ user, params: { client: A }, body: { bots_activos: ['orquestador', 'senales', 'redactor', 'linkedin', 'correo'] } }),
    /«Campaña hubspot» necesita guardian_crm/);
  await assert.rejects(sdrConfig({ user, params: { client: A }, body: { bots_activos: ['orquestador', 'guardian_crm', 'linkedin', 'correo'] } }),
    /«Campaña jobs-apify» necesita senales, redactor/);
  // Y un bot que no está en el catálogo no se activa.
  for (const viejo of ['prospector', 'seguimiento', 'contactos_asci']) {
    await assert.rejects(sdrConfig({ user, params: { client: A }, body: { bots_activos: [...EQUIPO, viejo] } }), (e) => e.status === 400);
  }
});

test('catálogo por capacidades: quién produce, toma, envía y atiende (docs/35 §4)', async () => {
  // Cada canal tiene su bot: el que envía por él es el que atiende sus respuestas.
  assert.equal(quienAtiende(EQUIPO, 'mail'), 'correo');
  assert.equal(quienAtiende(EQUIPO, 'linkedin'), 'linkedin');
  assert.equal(quienEnvia(EQUIPO, 'mail'), 'correo');
  assert.equal(quienEnvia(EQUIPO, 'linkedin'), 'linkedin');
  // Sin el bot del canal, nadie envía ni atiende por él: ningún otro lo reemplaza.
  const sinCanales = ['orquestador', 'senales', 'guardian_crm', 'redactor'];
  for (const canal of ['mail', 'linkedin']) {
    assert.equal(quienEnvia(sinCanales, canal), null);
    assert.equal(quienAtiende(sinCanales, canal), null);
  }
  assert.deepEqual(fuentesDe('correo', EQUIPO), ['correo']);
  assert.deepEqual(fuentesDe('linkedin', EQUIPO), ['linkedin']);
  assert.deepEqual(fuentesDe('orquestador', EQUIPO), ['aprobaciones']);
  assert.deepEqual(fuentesDe('redactor', EQUIPO), []);
  assert.deepEqual(fuentesDe('correo', sinCanales), []);
  assert.deepEqual(BOTS_CON_AVISO, ['orquestador', 'linkedin', 'correo']);
  // Quién trae las cuentas de cada origen y de qué etapa toma cada uno.
  assert.deepEqual(productoresDe('apify'), ['senales']);
  assert.deepEqual(productoresDe('hubspot'), ['guardian_crm']);
  assert.deepEqual(tomaDe('senales'), ['candidata']);
  assert.deepEqual(tomaDe('redactor'), ['con_contactos']);
  assert.deepEqual(tomaDe('guardian_crm'), ['crm']);

  // La cadena de una campaña: quien trae las cuentas, quien busca contactos, el redactor y quien
  // envía por cada canal que la campaña usa.
  const apify = { tipo: 'prospeccion', ajustes: { origen_cuentas: 'apify' }, dripify_perfil: 'lara', buzones: ['b1'] };
  assert.deepEqual(faltanEnLaCadena(EQUIPO, apify, TIPOS.prospeccion), []);
  assert.deepEqual(faltanEnLaCadena(['orquestador', 'redactor', 'linkedin'], apify, TIPOS.prospeccion).map((f) => f.bot), ['senales', 'correo']);
  assert.deepEqual(faltanEnLaCadena(['orquestador', 'senales', 'redactor', 'correo'], apify, TIPOS.prospeccion).map((f) => f.bot), ['linkedin']);
  assert.deepEqual(faltanEnLaCadena(['orquestador', 'senales', 'redactor', 'linkedin'], { ...apify, buzones: [] }, TIPOS.prospeccion), [], 'sólo LinkedIn: no hace falta correo');

  // senales toma candidatas, no cuentas con contactos; guardian_crm, la cola del CRM.
  const deOtro = await call(tok.a, 'trabajo_tomar', { etapa: 'con_contactos', bot: 'senales', tarea: 'contactos' });
  assert.equal(deOtro.error.code, 'etapa_de_otro_bot');
  assert.equal((await call(tok.a, 'trabajo_tomar', { etapa: 'crm', bot: 'guardian_crm', tarea: 'crm' })).status, 200);

  // Mientras no tenga reglas publicadas, un bot del catálogo no se activa.
  const user = { role: 'bigua_admin', email: 'op@bigua.test', id: 1 };
  await assert.rejects(sdrConfig({ user, params: { client: A }, body: { bots_activos: [...EQUIPO, 'vocero'] } }),
    /Todavía no se puede activar vocero/);
  await sdrConfig({ user, params: { client: A }, body: { bots_activos: EQUIPO } });
});

test('catálogo: cada bot tiene sus reglas y sus routines, y cada uno toma de la etapa que dice', () => {
  const pb = cargarPlaybooks(path.resolve('../playbooks'));
  for (const bot of BOTS) {
    // Un bot puede entrar al catálogo antes que sus reglas (el vocero, docs/35 §11): mientras tanto
    // no se puede activar. Cuando tenga su carpeta en playbooks/, se le saca la marca.
    if (CATALOGO[bot].sinReglas) {
      assert.ok(!pb.secciones.some((s) => s.bot === bot), `${bot} ya tiene reglas: sacarle sinReglas en bots.mjs`);
      continue;
    }
    assert.ok(pb.secciones.some((s) => s.bot === bot && s.tarea === '*'), `${bot} no tiene _bot.md`);
    assert.ok(pb.rutinas.some((r) => r.bot === bot), `${bot} no tiene routines`);
  }
  // Y nadie tiene reglas ni routines sin estar en el catálogo.
  for (const bot of new Set([...pb.secciones.map((s) => s.bot), ...pb.rutinas.map((r) => r.bot)])) {
    assert.ok(bot === '*' || BOTS.includes(bot), `${bot} tiene reglas y no está en el catálogo`);
  }
  assert.equal(pb.rutinas.length, 14);
  const reglasDe = (bot) => pb.secciones.filter((s) => s.bot === bot).map((s) => s.contenido).join('\n');
  for (const [bot, etapa] of [['senales', 'candidata'], ['redactor', 'con_contactos'], ['guardian_crm', 'crm']]) {
    assert.match(reglasDe(bot), new RegExp(`trabajo_tomar\\(etapa: "${etapa}"`), `${bot} toma de ${etapa}`);
    assert.match(reglasDe(bot), /trabajo_dejar/);
  }
  for (const bot of ['senales', 'guardian_crm']) assert.match(reglasDe(bot), /etapa: "candidata"/, `${bot} deja candidatas`);
  assert.match(reglasDe('senales'), /fuente_corrida/);
  // Un bot escribe y otro envía: el redactor guarda, y cada canal manda lo guardado.
  assert.match(reglasDe('redactor'), /mensaje_guardar/);
  for (const bot of ['correo', 'linkedin']) assert.match(reglasDe(bot), /mensaje_pendientes/, `${bot} manda lo que guardó el redactor`);
});
