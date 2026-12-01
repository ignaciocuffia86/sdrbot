// Envíos repartidos en el día (migración 029): programar_envio da una hora en la ventana del buzón,
// espaciada según su tope, y el reloj manda lo que llegó a su hora con los controles de enviar.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../src/store.mjs';
import { newToken, aadFor, encryptSecret } from '../src/crypto.mjs';
import { startServer } from '../src/server.mjs';
import { startSmtp, gw, HOST, PORTS, USERS } from './helpers.mjs';
import * as envios from '../src/envios.mjs';
import { opByName, runOp } from '../src/ops.mjs';
import { GatewayError } from '../src/errors.mjs';

const C = 'env-a';
const OTRO = 'env-b';
const BUZON = 'dario@cliente.test';
const TZ = 'America/Chicago';
let server, smtp, api, tok, tokOtro;

const call = async (t, op, body) => {
  const r = await api.call(t, op, body);
  return { status: r.status, data: r.body.data, error: r.body.error };
};
const ok = async (t, op, body) => {
  const r = await call(t, op, body);
  assert.equal(r.status, 200, `${op}: ${JSON.stringify(r.error)}`);
  return r.data;
};
const q = (sql, params) => store.asOwner((c) => c.query(sql, params));
const local = (iso) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', weekday: 'short', hour: 'numeric', year: 'numeric', month: 'numeric', day: 'numeric' })
    .formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: Number(p.hour), dow: p.weekday };
};
const mail = (n) => ({ mailbox: BUZON, to: [`persona${n}@prospecto.test`], subject: `Hola ${n}`, text: 'Texto', idempotency_key: `envio-prueba-${n}` });

before(async () => {
  smtp = await startSmtp();
  server = await startServer(0);
  api = gw(`http://127.0.0.1:${server.address().port}`);
  for (const id of [C, OTRO]) await store.upsertClient(id, id);
  await store.upsertAccount({
    client_id: C, email: BUZON, display_name: 'Darío', username: BUZON,
    secret_enc: encryptSecret(USERS[BUZON], aadFor(C, BUZON)),
    imap_host: HOST, imap_port: PORTS.imaps, imap_security: 'tls',
    smtp_host: HOST, smtp_port: PORTS.smtps, smtp_security: 'tls',
    timezone: TZ, daily_send_cap: 4, append_sent: false,
  });
  const t = newToken();
  await store.createToken(C, 'envios', t.hash, ['read', 'send'], null);
  tok = t.token;
  const o = newToken();
  await store.createToken(OTRO, 'envios', o.hash, ['read', 'send'], null);
  tokOtro = o.token;
});

after(async () => {
  await q(`delete from mailgw.client where id in ($1, $2)`, [C, OTRO]);
  await new Promise((r) => server.close(r));
  await smtp.close();
  await store.closePool();
});

test('la hora local: 9:00 de Chicago con y sin horario de verano', () => {
  assert.equal(envios.instanteLocal(2026, 12, 2, 9, TZ).toISOString(), '2026-12-02T15:00:00.000Z');
  assert.equal(envios.instanteLocal(2026, 7, 2, 9, TZ).toISOString(), '2026-07-02T14:00:00.000Z');
});

test('programar_envio: horas en la ventana del buzón, espaciadas por su tope, y al día hábil siguiente cuando se llena', async () => {
  const horas = [];
  for (let n = 1; n <= 5; n += 1) horas.push((await ok(tok, 'schedule', mail(n))).enviar_at);
  // Dentro de la ventana, de lunes a viernes, y en orden.
  for (const h of horas) {
    const l = local(h);
    assert.ok(l.hora >= envios.VENTANA.desde && l.hora < envios.VENTANA.hasta, `${h} fuera de la ventana`);
    assert.ok(!['Sat', 'Sun'].includes(l.dow), `${h} en fin de semana`);
  }
  assert.deepEqual([...horas].sort(), horas);
  // Tope 4 por día: no hay cinco el mismo día; entre dos del mismo día, al menos el espacio (8 h / 4).
  const porDia = Object.groupBy(horas, (h) => local(h).dia);
  assert.ok(Object.values(porDia).every((x) => x.length <= 4));
  for (const x of Object.values(porDia)) {
    for (let i = 1; i < x.length; i += 1) assert.ok(new Date(x[i]) - new Date(x[i - 1]) >= 2 * 3600 * 1000, 'espaciados');
  }
  // La misma clave no programa dos veces.
  const otra = await ok(tok, 'schedule', mail(1));
  assert.equal(otra.duplicate, true);
  assert.equal(otra.enviar_at, horas[0]);
  // Otro cliente no ve ni cancela los de este.
  assert.equal((await ok(tokOtro, 'schedule_list', {})).envios.length, 0);
  assert.equal((await call(tokOtro, 'schedule_cancel', { idempotency_key: 'envio-prueba-1' })).status, 404);
  const lista = await ok(tok, 'schedule_list', { estado: 'pendiente' });
  assert.equal(lista.envios.length, 5);
  assert.equal(lista.por_estado.pendiente, 5);
});

test('cancelar_envio: sólo lo pendiente', async () => {
  const r = await ok(tok, 'schedule_cancel', { idempotency_key: 'envio-prueba-5', motivo: 'Respondió por LinkedIn' });
  assert.equal(r.cancelado, true);
  assert.equal(r.estado, 'cancelado');
  const otra = await ok(tok, 'schedule_cancel', { idempotency_key: 'envio-prueba-5' });
  assert.equal(otra.cancelado, false);
});

test('el reloj manda lo que llegó a su hora, cancela lo que ya no tiene que salir y reintenta lo pasajero', async () => {
  await q(`update mailgw.envio_programado set enviar_at = now() - interval '1 minute' where client_id = $1 and idempotency_key in ('envio-prueba-1', 'envio-prueba-2', 'envio-prueba-3')`, [C]);
  const send = opByName('send');
  let n = 0;
  const r = await envios.procesar({
    enviar: async (ctx, args) => {
      n += 1;
      if (args.idempotency_key === 'envio-prueba-2') throw new GatewayError('prospecto_respondio', 'Ya respondió.', 409);
      if (args.idempotency_key === 'envio-prueba-3') throw new GatewayError('mail_server_unreachable', 'No contesta.', 502);
      return runOp(ctx, send, args);
    },
  });
  assert.equal(n, 3);
  assert.equal(r.length, 3);
  const estado = async (k) => (await q(`select estado, error_code, intentos, enviar_at from mailgw.envio_programado where client_id = $1 and idempotency_key = $2`, [C, k])).rows[0];
  assert.equal((await estado('envio-prueba-1')).estado, 'enviado');
  assert.ok(smtp.received.some((m) => m.to.includes('persona1@prospecto.test')), 'salió por SMTP');
  assert.deepEqual([(await estado('envio-prueba-2')).estado, (await estado('envio-prueba-2')).error_code], ['cancelado', 'prospecto_respondio']);
  const e3 = await estado('envio-prueba-3');
  assert.deepEqual([e3.estado, e3.error_code, e3.intentos], ['pendiente', 'mail_server_unreachable', 1]);
  assert.ok(new Date(e3.enviar_at) > new Date(), 'se reintenta más tarde');
  // Lo que no llegó a su hora no sale.
  assert.equal((await estado('envio-prueba-4')).estado, 'pendiente');
  // La auditoría dice que salió programado.
  const { rows } = await q(`select detail from mailgw.audit_log where client_id = $1 and op = 'send' and ok order by id desc limit 1`, [C]);
  assert.equal(rows[0].detail.programado, true);
});

test('el reloj reparte entre clientes: el servidor lento de uno no frena a los demás ni pasa del tope', async () => {
  await q(`insert into mailgw.envio_programado (client_id, account_id, idempotency_key, args, enviar_at)
           select $1, id, 'lento-' || g, '{}'::jsonb, now() - interval '1 minute' from mailgw.account, generate_series(1, 5) g where client_id = $1`, [C]);
  await q(`insert into mailgw.envio_programado (client_id, account_id, idempotency_key, args, enviar_at)
           select $1, (select id from mailgw.account where client_id = $2), 'rapido-1', '{}'::jsonb, now() - interval '1 minute'`, [OTRO, C]);
  const inicio = Date.now();
  const r = await envios.procesar({
    hasta: Date.now() + 1500, porCliente: 3,
    enviar: async (ctx) => {
      if (ctx.clientId === C) return new Promise(() => {}); // nunca contesta
      return { message_id: '<rapido@test>' };
    },
  });
  assert.ok(Date.now() - inicio < 4000, 'no espera al servidor lento');
  // De C, a lo sumo 3 en esta vuelta; el primero queda esperando y los otros, sin tiempo.
  const deC = await q(`select estado from mailgw.envio_programado where client_id = $1 and idempotency_key like 'lento-%'`, [C]);
  assert.equal(deC.rows.filter((x) => x.estado !== 'pendiente').length, 1);
  assert.ok(r.some((x) => x.salteado === 'el servidor de correo no contestó a tiempo'));
  const otro = await q(`select estado from mailgw.envio_programado where client_id = $1 and idempotency_key = 'rapido-1'`, [OTRO]);
  assert.equal(otro.rows[0].estado, 'enviado');
});
