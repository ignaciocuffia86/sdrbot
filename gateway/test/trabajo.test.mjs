// Bots modulares (docs/34, etapa B1): candidatas de un productor, la cola de trabajo con reserva
// (trabajo_tomar / trabajo_dejar), los cupos del día, la cola del CRM, el tope de Apify y el
// catálogo de bots con su cadena. Contra la base local.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import * as store from '../src/store.mjs';
import { newToken } from '../src/crypto.mjs';
import { startServer } from '../src/server.mjs';
import { gw } from './helpers.mjs';
import { cargarPlaybooks } from '../src/sdr/playbooks.mjs';
import path from 'node:path';
import { faltanEnLaCadena, BOTS, CATALOGO, quienAtiende, quienEnvia, envioPorCanal, fuentesDe, rosterIncoherente, productoresDe, tomaDe, BOTS_CON_AVISO } from '../src/sdr/bots.mjs';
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

const APIFY = { bot: 'scraper_apify', tarea: 'diaria' };
const CONTACTOS = { bot: 'contactos_asci', tarea: 'diaria' };
const REDACTOR = { bot: 'redactor', tarea: 'diaria' };
const CRM = { bot: 'documentador_crm', tarea: 'diaria' };

before(async () => {
  server = await startServer(0);
  api = gw(`http://127.0.0.1:${server.address().port}`);
  owner = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  for (const [id, nombre] of [[A, 'Trabajo A'], [B, 'Trabajo B']]) {
    await store.upsertClient(id, nombre);
    await owner.query(
      `insert into sdr.cliente_config (client_id, bots_activos, zona_horaria) values ($1, $2, 'America/Chicago')`,
      [id, ['orquestador', 'scraper_apify', 'contactos_asci', 'redactor', 'documentador_crm']]);
  }
  const campana = async (client, clave, ajustes, porDia) => (await owner.query(
    `insert into sdr.campana (client_id, clave, nombre, tipo, estado, ajustes, cuentas_por_dia)
     values ($1, $2, $3, 'prospeccion', 'activa', $4, $5) returning id`, [client, clave, `Campaña ${clave}`, ajustes, porDia])).rows[0].id;
  camp.apify = await campana(A, 'jobs-apify', { origen_cuentas: 'apify', origen_detalle: 'actor x', apify_tope_dia: 2 }, 2);
  camp.avisos = await campana(A, 'avisos', {}, 5);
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
  const otra = await call(tok.a, 'registro_guardar_cuenta', candidata(1, { campana: 'avisos' }));
  assert.equal(otra.status, 409);
  assert.equal(otra.error.code, 'fuente_no_es_de_la_campana');

  const r = await ok(tok.a, 'registro_guardar_cuenta', candidata(1));
  assert.equal(r.creada, true);
  assert.equal(r.cuenta.etapa, 'candidata');
  assert.deepEqual(r.cuenta.fuente, { bot: 'scraper_apify', detalle: 'loan servicing, US', ref: 'item-1' });
  const paso = (await owner.query(`select de, a, bot, productor from sdr.etapa_paso where cuenta_id = $1`, [r.cuenta.id])).rows;
  assert.deepEqual(paso, [{ de: null, a: 'candidata', bot: 'scraper_apify', productor: 'scraper_apify' }]);

  // Una cuenta que ya está en curso no vuelve a candidata.
  const otraVez = await ok(tok.a, 'registro_guardar_cuenta', candidata(1));
  assert.equal(otraVez.creada, false);
  assert.match(otraVez.aviso, /ya está en curso/);
  // Sin etapa, como siempre: la cuenta no entra en la cola.
  const comun = await ok(tok.a, 'registro_guardar_cuenta', { nombre: 'Suelta', dominio: 'suelta.test', campana: 'avisos', bot: 'prospector', tarea: 'diaria' });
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
  // Un paso que no existe, un descarte sin motivo, y los dos bien en la misma llamada.
  d = await ok(tok.a, 'trabajo_dejar', { items: [
    { id: x, etapa: 'en_contacto' }, { id: y, etapa: 'descartada' },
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

test('redactor: toma cuentas con sus personas y las deja en contacto cuando le escribió a alguien', async () => {
  const t = await ok(tok.a, 'trabajo_tomar', { etapa: 'con_contactos', ...REDACTOR });
  assert.equal(t.items.length, 1);
  const it = t.items[0];
  assert.equal(it.personas.length, 1);
  assert.equal(it.personas[0].email, 'ana@empresa-x.test');
  let d = await ok(tok.a, 'trabajo_dejar', { items: [{ id: it.cuenta.id, etapa: 'en_contacto' }], ...REDACTOR });
  assert.equal(d.resultados[0].error.code, 'sin_primer_contacto');
  await ok(tok.a, 'registro_guardar_prospecto', { id: it.personas[0].id, estado: 'en_contacto', ...REDACTOR });
  d = await ok(tok.a, 'trabajo_dejar', { items: [{ id: it.cuenta.id, etapa: 'en_contacto' }], ...REDACTOR });
  assert.equal(d.dejados, 1);
  const pasos = (await owner.query(`select de, a, bot, productor from sdr.etapa_paso where cuenta_id = $1 order by id`, [it.cuenta.id])).rows;
  assert.deepEqual(pasos.map((p) => `${p.de}>${p.a}:${p.bot}:${p.productor}`), [
    'null>candidata:scraper_apify:scraper_apify', 'candidata>con_contactos:contactos_asci:scraper_apify', 'con_contactos>en_contacto:redactor:scraper_apify']);
});

test('documentador_crm: toma a quien tiene novedades y lo deja documentado', async () => {
  const t = await ok(tok.a, 'trabajo_tomar', { etapa: 'crm', ...CRM });
  assert.equal(t.items.length, 1);
  assert.equal(t.items[0].tipo, 'prospecto');
  assert.equal(t.items[0].prospecto.email, 'ana@empresa-x.test');
  assert.equal(t.items[0].cuenta.nombre, 'Empresa 1');
  const d = await ok(tok.a, 'trabajo_dejar', { items: [{ id: t.items[0].prospecto.id, etapa: 'documentado', crm_id: 'hs-123' }], ...CRM });
  assert.equal(d.dejados, 1);
  assert.equal((await ok(tok.a, 'trabajo_tomar', { etapa: 'crm', ...CRM })).items.length, 0);
  // Una novedad la vuelve a poner en la cola.
  await ok(tok.a, 'registro_evento', { tipo: 'respuesta', prospecto_id: t.items[0].prospecto.id, canal: 'mail', ...REDACTOR });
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
  assert.ok(Array.isArray(r.ultimas_corridas));
});

test('fuente_corrida: el tope de Apify por día de la campaña', async () => {
  const otra = await call(tok.a, 'fuente_corrida', { campana: 'avisos', actor: 'x/y', ...APIFY });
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
  assert.ok(BOTS.includes('redactor') && BOTS.includes('prospector'));
  const apify = { tipo: 'prospeccion', ajustes: { origen_cuentas: 'apify' } };
  assert.deepEqual(faltanEnLaCadena(['orquestador', 'prospector'], apify, TIPOS.prospeccion), [], 'el prospector de antes hace todo');
  assert.deepEqual(faltanEnLaCadena(['orquestador'], apify, TIPOS.prospeccion).map((f) => f.bot), ['scraper_apify', 'contactos_asci', 'redactor']);
  assert.deepEqual(faltanEnLaCadena(['contactos_asci', 'redactor'], { tipo: 'lista' }, TIPOS.lista), [], 'una lista no tiene productor');
  assert.deepEqual(faltanEnLaCadena(['contactos_asci', 'redactor'], { tipo: 'prospeccion', ajustes: {} }, TIPOS.prospeccion).map((f) => f.bot), ['buscador_avisos']);

  const f = faltantesParaActivar({ tipo: 'prospeccion', ajustes: { origen_cuentas: 'hubspot' } }, {}, ['orquestador', 'contactos_asci', 'redactor']);
  const bots = f.find((x) => x.clave === 'bots_activos');
  assert.equal(bots.bloque, 'fuentes');
  assert.match(bots.mensaje, /segmentador_hubspot/);
  assert.ok(!faltantesParaActivar({ tipo: 'prospeccion', ajustes: {} }, {}).some((x) => x.clave === 'bots_activos'), 'sin el dato, no se controla');

  // No se saca un bot que una campaña activa necesita.
  const user = { role: 'bigua_admin', email: 'op@bigua.test', id: 1 };
  await assert.rejects(sdrConfig({ user, params: { client: A }, body: { bots_activos: ['orquestador', 'contactos_asci', 'redactor', 'scraper_apify'] } }),
    /«Campaña avisos» necesita buscador_avisos/);
});

test('catálogo por capacidades: quién produce, toma, envía y atiende en cada equipo (docs/35 §4)', async () => {
  const porEtapa = ['orquestador', 'buscador_avisos', 'contactos_asci', 'redactor', 'seguimiento'];
  const porCanal = ['orquestador', 'senales', 'guardian_crm', 'redactor', 'linkedin', 'correo'];
  // Con el equipo por etapa, seguimiento atiende los dos canales y nadie envía aparte.
  assert.equal(quienAtiende(porEtapa, 'mail'), 'seguimiento');
  assert.equal(quienAtiende(porEtapa, 'linkedin'), 'seguimiento');
  assert.equal(quienEnvia(porEtapa, 'mail'), null);
  assert.equal(envioPorCanal(porEtapa), false);
  assert.deepEqual(fuentesDe('seguimiento', porEtapa), ['correo', 'linkedin']);
  assert.deepEqual(fuentesDe('orquestador', porEtapa), ['aprobaciones']);
  // Con el equipo por canal, cada canal tiene su bot.
  assert.equal(quienAtiende(porCanal, 'mail'), 'correo');
  assert.equal(quienAtiende(porCanal, 'linkedin'), 'linkedin');
  assert.equal(quienEnvia(porCanal, 'linkedin'), 'linkedin');
  assert.equal(envioPorCanal(porCanal), true);
  assert.deepEqual(fuentesDe('correo', porCanal), ['correo']);
  assert.deepEqual(fuentesDe('linkedin', porCanal), ['linkedin']);
  assert.deepEqual(fuentesDe('redactor', porCanal), []);
  assert.deepEqual(BOTS_CON_AVISO, ['orquestador', 'seguimiento', 'linkedin', 'correo']);
  // Un bot puede tener más de un papel.
  assert.deepEqual(productoresDe('apify'), ['scraper_apify', 'senales']);
  assert.deepEqual(productoresDe('hubspot'), ['segmentador_hubspot', 'guardian_crm']);
  assert.deepEqual(tomaDe('senales'), ['candidata']);
  assert.deepEqual(tomaDe('guardian_crm'), ['crm']);

  // La cadena de una campaña con el equipo por canal: quien trae las cuentas, quien busca contactos,
  // el redactor y quien envía por cada canal que la campaña usa.
  const apify = { tipo: 'prospeccion', ajustes: { origen_cuentas: 'apify' }, dripify_perfil: 'lara', buzones: ['b1'] };
  assert.deepEqual(faltanEnLaCadena(porCanal, apify, TIPOS.prospeccion), []);
  assert.deepEqual(faltanEnLaCadena(['orquestador', 'redactor', 'linkedin'], apify, TIPOS.prospeccion).map((f) => f.bot), ['senales', 'senales', 'correo']);
  assert.deepEqual(faltanEnLaCadena(['orquestador', 'senales', 'redactor', 'correo'], apify, TIPOS.prospeccion).map((f) => f.bot), ['linkedin']);
  assert.deepEqual(faltanEnLaCadena(['orquestador', 'senales', 'redactor', 'linkedin'], { ...apify, buzones: [] }, TIPOS.prospeccion), [], 'sólo LinkedIn: no hace falta correo');
  // Con el equipo por etapa no se pide un bot de canal.
  assert.deepEqual(faltanEnLaCadena(['scraper_apify', 'contactos_asci', 'redactor'], apify, TIPOS.prospeccion), []);

  // Los dos equipos no se mezclan.
  assert.deepEqual(rosterIncoherente(porEtapa), []);
  assert.deepEqual(rosterIncoherente(porCanal), []);
  assert.deepEqual(rosterIncoherente([...porEtapa, 'correo']).map((x) => [x.bot, x.con]), [['seguimiento', ['correo']]]);
  assert.deepEqual(rosterIncoherente(['senales', 'contactos_asci', 'guardian_crm', 'documentador_crm']).map((x) => x.bot), ['senales', 'guardian_crm']);
  assert.deepEqual(rosterIncoherente(['prospector', 'linkedin']).map((x) => x.bot), ['prospector']);

  // senales toma candidatas, no cuentas con contactos; guardian_crm, la cola del CRM.
  const deOtro = await call(tok.a, 'trabajo_tomar', { etapa: 'con_contactos', bot: 'senales', tarea: 'contactos' });
  assert.equal(deOtro.error.code, 'etapa_de_otro_bot');
  assert.equal((await call(tok.a, 'trabajo_tomar', { etapa: 'crm', bot: 'guardian_crm', tarea: 'crm' })).status, 200);

  // Mientras no tengan reglas publicadas, los bots del equipo por canal no se activan.
  const user = { role: 'bigua_admin', email: 'op@bigua.test', id: 1 };
  await assert.rejects(sdrConfig({ user, params: { client: A }, body: { bots_activos: ['orquestador', 'buscador_avisos', 'contactos_asci', 'redactor', 'correo'] } }),
    /Todavía no se puede activar correo/);
});

test('catálogo: cada bot tiene sus reglas y sus routines, y cada uno toma de la etapa que dice', () => {
  const pb = cargarPlaybooks(path.resolve('../playbooks'));
  for (const bot of BOTS) {
    // Los del equipo por canal entran al catálogo antes que sus reglas (docs/35, entrega 4): mientras
    // tanto no se pueden activar. Cuando tengan su carpeta en playbooks/, se les saca la marca.
    if (CATALOGO[bot].sinReglas) {
      assert.ok(!pb.secciones.some((s) => s.bot === bot), `${bot} ya tiene reglas: sacarle sinReglas en bots.mjs`);
      continue;
    }
    assert.ok(pb.secciones.some((s) => s.bot === bot && s.tarea === '*'), `${bot} no tiene _bot.md`);
    assert.ok(pb.rutinas.some((r) => r.bot === bot), `${bot} no tiene routines`);
  }
  for (const [bot, etapa] of [['contactos_asci', 'candidata'], ['redactor', 'con_contactos'], ['documentador_crm', 'crm']]) {
    const texto = pb.secciones.filter((s) => s.bot === bot).map((s) => s.contenido).join('\n');
    assert.match(texto, new RegExp(`trabajo_tomar\\(etapa: "${etapa}"`), `${bot} toma de ${etapa}`);
    assert.match(texto, /trabajo_dejar/);
  }
  for (const bot of ['buscador_avisos', 'scraper_apify', 'segmentador_hubspot']) {
    const texto = pb.secciones.filter((s) => s.bot === bot).map((s) => s.contenido).join('\n');
    assert.match(texto, /etapa: "candidata"/, `${bot} deja candidatas`);
  }
  const apify = pb.secciones.filter((s) => s.bot === 'scraper_apify').map((s) => s.contenido).join('\n');
  assert.match(apify, /fuente_corrida/);
});
