// Envíos repartidos en el día (migración 029): la cola de salida.
//
// `programar_envio` deja un mail nuevo con su hora, en la ventana de envío del buzón (días hábiles,
// de VENTANA.desde a VENTANA.hasta en la zona horaria del buzón), espaciado según su tope del día y
// con una variación al azar, para que un buzón no mande una tanda entera de golpe. El reloj
// (POST /cron/correo, cada 5 minutos) manda lo que ya llegó a su hora, con `enviar` y todos sus
// controles en ese momento: si la persona respondió, se dio de baja o la campaña se pausó, el envío
// se cancela con el motivo. Las respuestas no pasan por acá: salen en el momento.

import { asRole, asOwner, getAccount } from './store.mjs';
import { errors, GatewayError } from './errors.mjs';
import * as sdr from './sdr/store.mjs';

const asApp = (clientId, fn) => asRole('mailgw_app', clientId, fn);

// La ventana de envío, en la hora local del buzón. Lunes a viernes.
export const VENTANA = { desde: 9, hasta: 17, dias: [1, 2, 3, 4, 5] };
// La variación al azar de cada hora, como parte del espacio entre dos envíos.
const VARIACION = 0.4;
// Un envío programado no sale antes de esto (da tiempo a cancelarlo).
const ANTICIPO_MS = 2 * 60 * 1000;
// Cuántos días hacia adelante se busca lugar.
const DIAS_MAX = 21;
// Reintentos de una falla pasajera (el servidor de correo no contestó).
const REINTENTOS = 3;
const PASAJEROS = new Set(['mail_server_unreachable', 'mail_server_error', 'in_progress', 'internal']);

// ---------------------------------------------------------------- horas locales

function partes(fecha, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short',
  }).formatToParts(fecha).map((x) => [x.type, x.value]));
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second, dow };
}

const desfasaje = (fecha, tz) => {
  const p = partes(fecha, tz);
  return (Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(fecha.getTime() / 1000) * 1000) / 60000;
};

// El instante de una fecha y hora locales en tz (con el cambio de horario resuelto).
export function instanteLocal(y, m, d, h, tz) {
  const base = Date.UTC(y, m - 1, d, h, 0, 0);
  const o1 = desfasaje(new Date(base), tz);
  let t = base - o1 * 60000;
  const o2 = desfasaje(new Date(t), tz);
  if (o2 !== o1) t = base - o2 * 60000;
  return new Date(t);
}

const dia = ({ y, m, d }) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

// ---------------------------------------------------------------- la hora de un envío

// La próxima hora libre de un buzón: el primer día hábil con lugar en su tope (lo enviado ese día
// más lo programado), después del último envío programado de ese día más el espacio que le toca, con
// una variación al azar. azar: para las pruebas.
export async function proximaHora(c, account, { ahora = new Date(), azar = Math.random } = {}) {
  const tz = account.timezone || 'UTC';
  const tope = Math.max(1, account.daily_send_cap);
  const hoy = partes(ahora, tz);
  for (let i = 0; i < DIAS_MAX; i += 1) {
    const local = partes(new Date(Date.UTC(hoy.y, hoy.m - 1, hoy.d + i, 12)), 'UTC');
    if (!VENTANA.dias.includes(local.dow)) continue;
    const inicio = instanteLocal(local.y, local.m, local.d, VENTANA.desde, tz);
    const fin = instanteLocal(local.y, local.m, local.d, VENTANA.hasta, tz);
    if (fin.getTime() <= ahora.getTime() + ANTICIPO_MS) continue;
    const { rows: [x] } = await c.query(
      `select count(*) filter (where estado in ('pendiente', 'enviando'))::int as programados,
              max(enviar_at) filter (where estado in ('pendiente', 'enviando', 'enviado')) as ultimo
         from mailgw.envio_programado where account_id = $1 and enviar_at >= $2 and enviar_at < $3`, [account.id, inicio, fin]);
    const { rows: [e] } = await c.query(
      `select coalesce((select count from mailgw.send_counter where account_id = $1 and day = $2), 0)::int as enviados`,
      [account.id, dia(local)]);
    if (e.enviados + x.programados >= tope) continue;
    const espacio = (fin.getTime() - inicio.getTime()) / tope;
    const base = Math.max(inicio.getTime(), ahora.getTime() + ANTICIPO_MS, x.ultimo ? new Date(x.ultimo).getTime() + espacio : 0);
    if (base >= fin.getTime()) continue;
    // La variación no saca el envío de la ventana: si el lugar cabe hoy, sale hoy (y en orden).
    return new Date(base + Math.floor(azar() * Math.min(espacio * VARIACION, fin.getTime() - base - 1)));
  }
  throw new GatewayError('sin_lugar_para_programar',
    `El buzón ${account.email} no tiene lugar en su tope diario en los próximos ${DIAS_MAX} días.`, 409);
}

// ---------------------------------------------------------------- programar, ver y cancelar

const publico = (r) => ({
  id: r.id, estado: r.estado, enviar_at: r.enviar_at, buzon: r.args.mailbox, to: r.args.to, asunto: r.args.subject,
  prospecto_id: r.args.prospecto_id ?? null, idempotency_key: r.idempotency_key, intentos: r.intentos,
  ...(r.error_code ? { error: { code: r.error_code, message: r.error } } : {}),
  ...(r.resultado?.message_id ? { message_id: r.resultado.message_id } : {}),
});

export async function programar(ctx, args) {
  const account = await getAccount(ctx.clientId, args.mailbox);
  if (!account) throw errors.mailboxNotFound(args.mailbox);
  if (account.status === 'paused') throw errors.mailboxPaused(account.email);
  if (account.status === 'auth_error') throw errors.mailboxBlocked(account.email);
  // Lo que no va a poder salir no entra a la cola: los mismos controles de `enviar` (se repiten al
  // mandarlo).
  await sdr.controlarEnvio(ctx.clientId, args, 'send');
  return asApp(ctx.clientId, async (c) => {
    await c.query(`select pg_advisory_xact_lock(hashtext('envio:' || $1))`, [account.id]);
    const { rows: previo } = await c.query(
      `select * from mailgw.envio_programado where client_id = $1 and idempotency_key = $2`, [ctx.clientId, args.idempotency_key]);
    if (previo.length) return { duplicate: true, ...publico(previo[0]) };
    const enviarAt = await proximaHora(c, account);
    const { rows } = await c.query(
      `insert into mailgw.envio_programado (client_id, account_id, idempotency_key, args, enviar_at, bot)
       values ($1, $2, $3, $4, $5, $6) returning *`,
      [ctx.clientId, account.id, args.idempotency_key, JSON.stringify(args), enviarAt, args.bot ?? null]);
    return { programado: true, ...publico(rows[0]), zona_horaria: account.timezone,
      ventana: `${VENTANA.desde}:00 a ${VENTANA.hasta}:00, lunes a viernes` };
  });
}

export async function listar(ctx, { estado, buzon, limite = 50 }) {
  return asApp(ctx.clientId, async (c) => {
    const { rows } = await c.query(
      `select e.* from mailgw.envio_programado e join mailgw.account a on a.id = e.account_id
        where e.client_id = $1 and ($2::text is null or e.estado = $2) and ($3::text is null or a.email = $3)
        order by e.enviar_at limit $4`, [ctx.clientId, estado ?? null, buzon ?? null, limite]);
    const { rows: cuenta } = await c.query(
      `select estado, count(*)::int as n from mailgw.envio_programado where client_id = $1 group by estado`, [ctx.clientId]);
    return { envios: rows.map(publico), por_estado: Object.fromEntries(cuenta.map((x) => [x.estado, x.n])) };
  });
}

export async function cancelar(ctx, { id, idempotency_key: clave, motivo }) {
  if (!id && !clave) throw errors.invalid('Pasar el id o la idempotency_key del envío.');
  return asApp(ctx.clientId, async (c) => {
    const { rows } = await c.query(
      `update mailgw.envio_programado set estado = 'cancelado', error_code = 'cancelado', error = $4, actualizado_at = now()
        where client_id = $1 and (id = $2 or idempotency_key = $3) and estado = 'pendiente' returning *`,
      [ctx.clientId, id ?? null, clave ?? null, motivo ?? 'Cancelado por el bot.']);
    if (rows.length) return { cancelado: true, ...publico(rows[0]) };
    const { rows: otro } = await c.query(
      `select * from mailgw.envio_programado where client_id = $1 and (id = $2 or idempotency_key = $3)`, [ctx.clientId, id ?? null, clave ?? null]);
    if (!otro.length) throw new GatewayError('no_existe', 'No existe ese envío programado para este cliente.', 404);
    return { cancelado: false, ...publico(otro[0]), aviso: `No se cancela: está ${otro[0].estado}.` };
  });
}

// ---------------------------------------------------------------- el reloj

// Manda lo que ya llegó a su hora. enviar(ctx, args): `enviar` con todos sus controles (lo pasa el
// reloj, para no depender de ops.mjs desde acá). Devuelve una línea por envío.
export async function procesar({ hasta = Date.now() + 30_000, limite = 40, porCliente = 3, enviar }) {
  // Un envío que quedó «enviando» (una vuelta que se cortó) vuelve a la cola: la clave de
  // idempotencia de `enviar` evita que salga dos veces.
  await asOwner((c) => c.query(
    `update mailgw.envio_programado set estado = 'pendiente', actualizado_at = now()
      where estado = 'enviando' and actualizado_at < now() - interval '15 minutes'`));
  // Parejo entre clientes: a lo sumo porCliente envíos de cada uno por vuelta, y cada cliente en su
  // propia fila de espera, para que el servidor lento de uno no se coma el reloj de los demás.
  const { rows } = await asOwner((c) => c.query(
    `update mailgw.envio_programado set estado = 'enviando', intentos = intentos + 1, actualizado_at = now()
      where id in (
        select id from (
          select id, row_number() over (partition by client_id order by enviar_at) as n
            from mailgw.envio_programado where estado = 'pendiente' and enviar_at <= now()
        ) x where n <= $2 limit $1)
        and estado = 'pendiente'
      returning *`, [limite, porCliente]));
  const porCli = Map.groupBy(rows.sort((a, b) => a.enviar_at - b.enviar_at), (r) => r.client_id);
  const out = [];
  await Promise.all([...porCli.values()].map(async (filas) => {
    for (const r of filas) out.push(await procesarUno(r, { hasta, enviar }));
  }));
  return out;
}

// Un tope de tiempo que no depende del servidor de correo: si no contestó a tiempo, el envío queda
// «enviando» y vuelve a la cola a los 15 minutos (la clave de idempotencia evita que salga dos veces).
const SIN_TIEMPO = Symbol('sin tiempo');
const conTope = (p, ms) => new Promise((resolve, reject) => {
  const t = setTimeout(() => resolve(SIN_TIEMPO), Math.max(0, ms));
  p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
});

async function procesarUno(r, { hasta, enviar }) {
  if (hasta - Date.now() < 250) { // sin tiempo para esperar a un servidor
    await asOwner((c) => c.query(`update mailgw.envio_programado set estado = 'pendiente', intentos = intentos - 1 where id = $1`, [r.id]));
    return { id: r.id, salteado: 'sin tiempo' };
  }
  const ctx = { clientId: r.client_id, scopes: ['send'], tokenId: null, programado: true };
  try {
    const res = await conTope(enviar(ctx, r.args), hasta - Date.now());
    if (res === SIN_TIEMPO) return { id: r.id, salteado: 'el servidor de correo no contestó a tiempo' };
    await asOwner((c) => c.query(
      `update mailgw.envio_programado set estado = 'enviado', resultado = $2, error_code = null, error = null, actualizado_at = now()
        where id = $1`, [r.id, JSON.stringify({ message_id: res.message_id ?? null, duplicate: Boolean(res.duplicate) })]));
    return { id: r.id, enviado: true };
  } catch (e) {
    const code = e instanceof GatewayError ? e.code : 'internal';
    const mensaje = e instanceof GatewayError ? e.message : 'Error interno del gateway.';
    if (code === 'cap_reached') {
      // El tope del día se llenó con envíos en el momento: pasa al próximo lugar libre.
      const nueva = await asOwner(async (c) => {
        const { rows: [a] } = await c.query(`select * from mailgw.account where id = $1`, [r.account_id]);
        return proximaHora(c, a);
      }).catch(() => null);
      await asOwner((c) => c.query(
        `update mailgw.envio_programado set estado = $2, enviar_at = coalesce($3, enviar_at), error_code = $4, error = $5, actualizado_at = now()
          where id = $1`, [r.id, nueva ? 'pendiente' : 'error', nueva, code, mensaje]));
      return { id: r.id, reprogramado: Boolean(nueva) };
    } else if (PASAJEROS.has(code) && r.intentos < REINTENTOS) {
      await asOwner((c) => c.query(
        `update mailgw.envio_programado set estado = 'pendiente', enviar_at = now() + make_interval(mins => 10 * $2),
                error_code = $3, error = $4, actualizado_at = now() where id = $1`, [r.id, r.intentos, code, mensaje]));
      return { id: r.id, reintento: r.intentos };
    } else {
      // Lo que ya no tiene que salir (respondió, baja, campaña en pausa, aprobación que no coincide)
      // se cancela con el motivo; el bot lo ve en envios_programados.
      await asOwner((c) => c.query(
        `update mailgw.envio_programado set estado = $2, error_code = $3, error = $4, actualizado_at = now() where id = $1`,
        [r.id, PASAJEROS.has(code) ? 'error' : 'cancelado', code, mensaje]));
      return { id: r.id, cancelado: code };
    }
  }
}
