// Los canales y la secuencia de cada campaña (docs/39, docs/35 §5).
//
// La campaña elige sus canales (ajustes.canales): sólo correo, sólo LinkedIn, LinkedIn y después
// correo, o los dos a la vez. canalQueToca es la única función que decide por dónde se le puede
// escribir hoy a una persona: la consultan mensaje_guardar, enviar, dripify_cargar y lo que se le
// muestra al redactor, así ninguna puede opinar distinto.
//
// Con «LinkedIn y después correo» va un canal por vez:
//
//   persona nueva ── con URL de LinkedIn y perfil en la campaña ──▶ linkedin
//                 └─ sin URL, con mail y buzones en la campaña ───▶ mail
//   linkedin ── no aceptó en N días, o aceptó y no respondió ──▶ pausa pedida en Dripify
//            ── pausa confirmada (linkedin.pausado) ──▶ mail (o «sin respuesta» a 90 días, sin mail)
//
// Con «sólo LinkedIn» corre el mismo reloj, pero al vencer el plazo la persona queda «sin respuesta».
// El pase lo hace el reloj: avanzar() pide la pausa (la ejecuta dripify.frenarPendientes, por la API)
// y liberar() pasa a correo (o cierra) a quien ya quedó pausado. El correo no se libera antes.
//
// La secuencia de correo (cuántos mails y cada cuántos días hábiles) también es de la campaña:
// proximoTrasMail() deja el paso siguiente cuando sale cada mail.

import { asRole, asOwner } from '../store.mjs';
import { GatewayError } from '../errors.mjs';
import { hoyEn, insertarEvento, pedir, versionActual } from './store.mjs';
import { quienAtiende, quienEnvia } from './bots.mjs';

const asClient = (clientId, fn) => asRole('mailgw_app', clientId, fn);
const DIA = 86_400_000;

export const MOTIVO_PASE = 'pasa a correo: no aceptó o no respondió por LinkedIn';
export const PASO_MAIL_1 = 'mail 1 con contexto de LinkedIn';
// Si el webhook de la invitación no llegó, el plazo corre desde la carga con este margen (días).
export const MARGEN_SIN_INVITACION = 7;
// Si aceptó y no se registró el mensaje 2, se espera esto desde la conexión además del plazo (días).
export const MARGEN_SIN_MENSAJE_2 = 14;

export const CANALES = ['correo', 'linkedin', 'linkedin_luego_correo', 'juntos'];
// Las campañas con plazo en LinkedIn: el reloj las mira (avanzar y liberar).
export const CON_PLAZO = ['linkedin', 'linkedin_luego_correo'];
const SQL_CON_PLAZO = `k.ajustes->>'canales' in ('linkedin', 'linkedin_luego_correo')`;

export const canalesCampana = (k) => k?.ajustes?.canales ?? null;
export const esPrimero = (k) => canalesCampana(k) === 'linkedin_luego_correo';
export const conPlazo = (k) => CON_PLAZO.includes(canalesCampana(k));
// Sin canales elegidos la campaña no se activa (docs/39 §2): una sin el dato no tiene restricciones.
export const usaCorreo = (k) => canalesCampana(k) !== 'linkedin';
export const usaLinkedin = (k) => canalesCampana(k) !== 'correo';
export const diasSinAceptar = (k) => k?.ajustes?.dias_sin_aceptar ?? 7;
export const diasSinResponder = (k) => k?.ajustes?.dias_sin_responder ?? 7;
export const mailsDe = (k) => k?.ajustes?.mails_secuencia ?? 3;
export const diasEntreMails = (k) => k?.ajustes?.dias_entre_mails ?? 4;
export const DIAS_REINTENTO = 90;

// Por dónde se le puede escribir hoy a una persona. Con los dos canales a la vez: { libre: true }.
export function canalQueToca(p, k, { conPerfil, conBuzones } = {}) {
  const canales = canalesCampana(k);
  if (canales === 'correo') {
    return p.email ? { canal: 'mail', solo: true } : { canal: null, motivo: 'la campaña sale sólo por correo y la persona no tiene mail' };
  }
  if (canales === 'linkedin') {
    return p.linkedin_url ? { canal: 'linkedin', solo: true } : { canal: null, motivo: 'la campaña sale sólo por LinkedIn y la persona no tiene URL de LinkedIn' };
  }
  if (!esPrimero(k)) return { canal: null, libre: true };
  if (p.canal_activo) return { canal: p.canal_activo };
  if (p.dripify?.estado === 'cargado') return { canal: 'linkedin' };
  if (p.linkedin_url && conPerfil) return { canal: 'linkedin' };
  if (p.email && conBuzones) return { canal: 'mail' };
  return { canal: null, motivo: p.linkedin_url || p.email
    ? 'la campaña no tiene un canal para esta persona (un perfil de LinkedIn activo, o buzones si no tiene LinkedIn)'
    : 'la persona no tiene URL de LinkedIn ni mail' };
}

// Los canales que tiene una campaña: un perfil de LinkedIn activo y al menos un buzón activo.
export async function canalesDe(c, clientId, k) {
  const { rows } = await c.query(
    `select exists (select 1 from sdr.dripify_cuenta d where d.client_id = $1 and d.perfil = coalesce($3, 'principal') and d.activo and d.api_key_enc is not null) as con_perfil,
            exists (select 1 from sdr.campana_buzon b join mailgw.account a on a.id = b.account_id and a.client_id = b.client_id
                     where b.client_id = $1 and b.campana_id = $2 and a.status = 'active') as con_buzones`, [clientId, k.id, k.dripify_perfil ?? null]);
  return { conPerfil: rows[0].con_perfil, conBuzones: rows[0].con_buzones };
}

export const canalDe = async (c, clientId, p, k) => canalQueToca(p, k, esPrimero(k) ? await canalesDe(c, clientId, k) : {});

// El error cuando se quiere escribir por un canal que hoy no toca.
export function errorDeCanal(p, toca, pedido) {
  const quien = p.nombre ?? p.email ?? 'Esta persona';
  if (toca.solo) {
    return new GatewayError('canal_no_toca',
      `La campaña de ${quien} sale sólo por ${toca.canal === 'mail' ? 'correo' : 'LinkedIn'}: no se le escribe por ${pedido === 'linkedin' ? 'LinkedIn' : 'correo'}.`, 409);
  }
  if (toca.canal === 'linkedin') {
    return new GatewayError('canal_linkedin_activo',
      `${quien} está en LinkedIn: en esta campaña va un canal por vez. El correo se libera solo si no acepta o no responde ` +
      '(lo vas a ver en registro_agenda, canal mail, con su toque previo).', 409);
  }
  if (toca.canal === 'mail') {
    return new GatewayError('canal_no_toca', `${quien} ya pasó a correo: no se le escribe por ${pedido === 'linkedin' ? 'LinkedIn' : pedido}.`, 409);
  }
  return new GatewayError('sin_canal', `A ${quien} no se le puede escribir: ${toca.motivo}.`, 422);
}

// ---------------------------------------------------------------- el toque previo

// Lo que ya pasó por LinkedIn con cada persona: el contexto para quien escribe el mail 1.
// Devuelve Map(prospecto_id → { canal, perfil, cargado_at, invitacion_at, conexion_at, pausado_at, textos }).
export async function toquesPrevios(c, clientId, ids) {
  const out = new Map();
  if (!ids.length) return out;
  const { rows } = await c.query(
    `select prospecto_id, tipo, at, datos from sdr.evento
      where client_id = $1 and prospecto_id = any($2) and tipo in ('linkedin.cargado', 'linkedin.invitacion', 'linkedin.conexion', 'linkedin.pausado')
      order by id`, [clientId, ids]);
  const campo = { 'linkedin.cargado': 'cargado_at', 'linkedin.invitacion': 'invitacion_at', 'linkedin.conexion': 'conexion_at', 'linkedin.pausado': 'pausado_at' };
  for (const e of rows) {
    const t = out.get(e.prospecto_id) ?? { canal: 'linkedin', perfil: null };
    t[campo[e.tipo]] ??= e.at;
    if (e.tipo === 'linkedin.cargado') {
      t.perfil = e.datos?.perfil ?? t.perfil;
      t.textos = { ...(e.datos?.nota ? { nota: e.datos.nota } : {}), mensaje1: e.datos?.mensaje1 ?? null, mensaje2: e.datos?.mensaje2 ?? null };
    }
    out.set(e.prospecto_id, t);
  }
  return out;
}

// ---------------------------------------------------------------- el reloj

const SQL_EN_LINKEDIN = `p.client_id = $1 and p.canal_activo = 'linkedin' and p.estado = 'en_contacto' and p.derivado_at is null
    and k.estado = 'activa' and ${SQL_CON_PLAZO}`;
// La fecha de un evento es la de Dripify cuando la barrida la trae (en_dripify): es la real.
const evento = (tipo, extra = '') => `(select coalesce((e.datos->>'en_dripify')::timestamptz, e.at) from sdr.evento e where e.client_id = p.client_id and e.prospecto_id = p.id and e.tipo = '${tipo}' order by e.id ${extra} limit 1)`;

// Cuándo vence el plazo de una persona en LinkedIn, y por qué.
export function vencimiento(x, k) {
  const t = (v) => (v ? new Date(v).getTime() : null);
  if (!x.conexion_at) {
    const base = t(x.invitacion_at);
    return { causa: 'sin_aceptar', sin_invitacion: !base,
      vence: base ? base + diasSinAceptar(k) * DIA : t(x.cargado_at) + (diasSinAceptar(k) + MARGEN_SIN_INVITACION) * DIA };
  }
  const base = t(x.mensaje2_at);
  return { causa: 'sin_responder',
    vence: base ? base + diasSinResponder(k) * DIA : t(x.conexion_at) + (diasSinResponder(k) + MARGEN_SIN_MENSAJE_2) * DIA };
}

async function enLinkedin(c, clientId, condicion) {
  const { rows } = await c.query(
    `select p.id, p.nombre, p.email, p.dripify, p.campana_id, k.ajustes,
            ${evento('linkedin.invitacion')} as invitacion_at, ${evento('linkedin.conexion')} as conexion_at,
            ${evento('linkedin.mensaje', 'offset 1')} as mensaje2_at,
            coalesce((p.dripify->>'cargado_at')::timestamptz, p.canal_desde) as cargado_at
       from sdr.prospecto p join sdr.campana k on k.client_id = p.client_id and k.id = p.campana_id
      where ${SQL_EN_LINKEDIN} and ${condicion} order by p.canal_desde nulls first limit 500`, [clientId]);
  return rows;
}

// Pide la pausa en Dripify de quienes vencieron su plazo. La pausa la ejecuta después
// dripify.frenarPendientes (la lista negra de Dripify); acá sólo se marca. Si Dripify no pudo
// pausar a alguien en 24 horas, queda un pedido para que el bot de LinkedIn lo haga por la web.
export async function avanzar(clientId, { ahora = new Date(), limite = 50 } = {}) {
  return asClient(clientId, async (c) => {
    const out = { pedidas: 0, a_mano: 0 };
    const candidatos = await enLinkedin(c, clientId, `p.dripify->>'estado' = 'cargado' and not (p.dripify ? 'freno')`);
    for (const x of candidatos) {
      if (out.pedidas >= limite) break;
      const v = vencimiento(x, { ajustes: x.ajustes });
      if (!v.vence || ahora.getTime() < v.vence) continue;
      await c.query(
        `update sdr.prospecto set dripify = dripify || jsonb_build_object('freno', jsonb_build_object('pendiente', true, 'motivo', $3::text, 'desde', now(), 'pase', true, 'causa', $4::text))
          where client_id = $1 and id = $2`, [clientId, x.id, MOTIVO_PASE, v.causa]);
      out.pedidas += 1;
    }
    // Los que Dripify no pudo pausar: lo hace el bot por la web y lo confirma (linkedin_pausa_confirmar).
    const { rows: fallidos } = await c.query(
      `select p.id from sdr.prospecto p join sdr.campana k on k.client_id = p.client_id and k.id = p.campana_id
        where ${SQL_EN_LINKEDIN} and p.dripify->'freno'->>'pase' = 'true' and p.dripify->'freno'->>'fallo' = 'true'
          and coalesce(p.dripify->'freno'->>'pedido', 'false') <> 'true' limit 20`, [clientId]);
    if (fallidos.length) {
      const { rows: cfg } = await c.query(`select bots_activos from sdr.cliente_config where client_id = $1`, [clientId]);
      const bots = cfg[0]?.bots_activos ?? [];
      const para = quienEnvia(bots, 'linkedin') ?? quienAtiende(bots, 'linkedin') ?? 'orquestador';
      for (const f of fallidos) {
        out.para = para;
        out.ids = [...(out.ids ?? []), f.id];
      }
    }
    return out;
  }).then(async (out) => {
    for (const id of out.ids ?? []) {
      await pedir(clientId, { para_bot: out.para, prospecto_id: id,
        que: 'Pausar a esta persona en la campaña de Dripify por la web y confirmarlo con linkedin_pausa_confirmar.',
        por_que: 'Venció su plazo en LinkedIn y pasa a correo, pero Dripify no la pudo pausar por la API. El correo no se libera hasta que esté pausada.' },
      { bot: 'gateway', tarea: 'secuencia' });
      await asClient(clientId, (c) => c.query(
        `update sdr.prospecto set dripify = dripify || jsonb_build_object('freno', (dripify->'freno') || '{"pedido":true}'::jsonb) where client_id = $1 and id = $2`,
        [clientId, id]));
      out.a_mano += 1;
    }
    delete out.ids;
    delete out.para;
    return out;
  });
}

// Pasa a correo a quienes ya quedaron pausados en Dripify. Sin mail en el registro, la persona queda
// «sin respuesta» y se reintenta a los 90 días. Si la campaña todavía no tiene buzones, la persona
// espera sin fecha: no llega al redactor hasta que haya por dónde mandarle (docs/35 §5.3, regla 6).
export async function liberar(clientId) {
  return asClient(clientId, async (c) => {
    const { rows: cfg } = await c.query(`select zona_horaria from sdr.cliente_config where client_id = $1`, [clientId]);
    const hoy = hoyEn(cfg[0]?.zona_horaria ?? 'America/Argentina/Buenos_Aires');
    const { rows } = await c.query(
      `select p.id, p.email, p.campana_id, p.dripify, k.ajustes->>'canales' = 'linkedin' as solo_linkedin,
              exists (select 1 from sdr.campana_buzon b join mailgw.account a on a.id = b.account_id and a.client_id = b.client_id
                       where b.client_id = p.client_id and b.campana_id = p.campana_id and a.status = 'active') as con_buzones
         from sdr.prospecto p join sdr.campana k on k.client_id = p.client_id and k.id = p.campana_id
        where ${SQL_EN_LINKEDIN} and p.dripify->>'estado' = 'frenado' and p.dripify->>'frenado_motivo' = $2 limit 200`, [clientId, MOTIVO_PASE]);
    const out = { a_correo: 0, sin_mail: 0, esperan_buzones: 0, liberados: 0 };
    const version = rows.length ? await versionActual(c, clientId) : null;
    for (const p of rows) {
      // Con «sólo LinkedIn» no hay correo: queda sin respuesta, como quien no tiene mail.
      if (p.email && !p.solo_linkedin) {
        await c.query(
          `update sdr.prospecto set canal_activo = 'mail', canal_desde = now(), proximo_canal = 'mail', proximo_paso = $3,
                  proximo_fecha = $4, actualizado_at = now() where client_id = $1 and id = $2`,
          [clientId, p.id, PASO_MAIL_1, p.con_buzones ? hoy : null]);
        out.a_correo += 1;
        if (!p.con_buzones) out.esperan_buzones += 1;
      } else {
        await c.query(
          `update sdr.prospecto set canal_activo = null, canal_desde = now(), estado = 'sin_respuesta', proximo_canal = 'linkedin',
                  proximo_paso = $5, proximo_fecha = ($3::date + $4::int), actualizado_at = now()
            where client_id = $1 and id = $2`,
          [clientId, p.id, hoy, DIAS_REINTENTO, p.solo_linkedin ? 'sin respuesta por LinkedIn: volver a intentar' : 'sin respuesta por LinkedIn y sin mail: volver a intentar']);
        out.sin_mail += 1;
      }
      await insertarEvento(c, clientId, { tipo: 'nota', canal: 'linkedin', prospecto_id: p.id,
        datos: { secuencia: p.email && !p.solo_linkedin ? 'pasa a correo' : p.solo_linkedin ? 'sin respuesta por LinkedIn' : 'sin respuesta, sin mail',
          ...(p.email && !p.solo_linkedin && !p.con_buzones ? { espera: 'la campaña todavía no tiene buzones' } : {}) } },
      { bot: 'gateway', tarea: 'secuencia', version });
    }
    // Los que esperaban buzones, cuando la campaña ya los tiene.
    const { rowCount } = await c.query(
      `update sdr.prospecto p set proximo_fecha = $2, actualizado_at = now()
        where p.client_id = $1 and p.canal_activo = 'mail' and p.proximo_canal = 'mail' and p.proximo_fecha is null and p.proximo_paso = $3
          and p.estado = 'en_contacto'
          and exists (select 1 from sdr.campana k where k.client_id = p.client_id and k.id = p.campana_id and k.estado = 'activa')
          and exists (select 1 from sdr.campana_buzon b join mailgw.account a on a.id = b.account_id and a.client_id = b.client_id
                       where b.client_id = p.client_id and b.campana_id = p.campana_id and a.status = 'active')`, [clientId, hoy, PASO_MAIL_1]);
    out.liberados = rowCount;
    return out;
  });
}

// El bot pausó a la persona en la web de Dripify (la API no pudo): queda pausada y el correo se libera.
export async function pausaConfirmar(clientId, prospectoId, meta) {
  await asClient(clientId, async (c) => {
    const { rows } = await c.query(`select id, nombre, dripify from sdr.prospecto where client_id = $1 and id = $2 for update`, [clientId, prospectoId]);
    const p = rows[0];
    if (!p) throw new GatewayError('no_existe', 'No existe esa persona para este cliente.', 404);
    if (p.dripify?.estado === 'frenado') return;
    if (p.dripify?.freno?.pase !== true) {
      throw new GatewayError('sin_pausa_pedida', `${p.nombre} no tiene una pausa pedida para pasar a correo: no hay nada que confirmar.`, 409);
    }
    await c.query(
      `update sdr.prospecto set dripify = (dripify - 'freno') || jsonb_build_object('estado', 'frenado', 'frenado_at', now(), 'frenado_motivo', $3::text)
        where client_id = $1 and id = $2`, [clientId, p.id, MOTIVO_PASE]);
    await insertarEvento(c, clientId, { tipo: 'linkedin.pausado', canal: 'linkedin', prospecto_id: p.id, datos: { motivo: MOTIVO_PASE, via: 'web' } },
      { ...meta, version: await versionActual(c, clientId) });
  });
  return { confirmada: true, ...(await liberar(clientId)) };
}

// Los clientes con alguna campaña activa con plazo en LinkedIn.
export async function clientes() {
  return (await asOwner((c) => c.query(
    `select distinct client_id from sdr.campana k where k.estado = 'activa' and ${SQL_CON_PLAZO}`))).rows.map((r) => r.client_id);
}

// Para las colas del orquestador: cómo viene la secuencia de una campaña.
export async function resumenEn(c, clientId, k, ahora = new Date()) {
  if (!conPlazo(k)) return null;
  const { rows: [n] } = await c.query(
    `select count(*) filter (where canal_activo = 'linkedin' and estado = 'en_contacto')::int as en_linkedin,
            count(*) filter (where canal_activo = 'linkedin' and dripify->'freno'->>'pase' = 'true')::int as esperan_pausa,
            count(*) filter (where canal_activo = 'mail' and estado = 'en_contacto')::int as en_correo,
            count(*) filter (where canal_activo = 'mail' and proximo_fecha is null and proximo_paso = $3 and estado = 'en_contacto')::int as esperan_buzones
       from sdr.prospecto where client_id = $1 and campana_id = $2`, [clientId, k.id, PASO_MAIL_1]);
  // Cargados hace más del plazo sin el evento de la invitación: síntoma de un webhook caído.
  const { rows: [s] } = await c.query(
    `select count(*)::int as n from sdr.prospecto p
      where p.client_id = $1 and p.campana_id = $2 and p.canal_activo = 'linkedin' and p.dripify->>'estado' = 'cargado'
        and (p.dripify->>'cargado_at')::timestamptz < $3::timestamptz - make_interval(days => $4)
        and not exists (select 1 from sdr.evento e where e.client_id = p.client_id and e.prospecto_id = p.id and e.tipo in ('linkedin.invitacion', 'linkedin.conexion'))`,
    [clientId, k.id, ahora.toISOString(), diasSinAceptar(k)]);
  return { ...n, invitaciones_sin_evento: s.n };
}

// ---------------------------------------------------------------- la secuencia de correo

// Suma días hábiles (sin sábados ni domingos) a una fecha 'AAAA-MM-DD'.
export function sumarHabiles(fecha, n) {
  const d = new Date(`${fecha}T12:00:00Z`);
  let quedan = n;
  while (quedan > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    const dia = d.getUTCDay();
    if (dia !== 0 && dia !== 6) quedan -= 1;
  }
  return d.toISOString().slice(0, 10);
}

const numeroDeMail = (paso) => Number(/^mail-(\d)$/.exec(paso ?? '')?.[1] ?? 0);

// Si un paso de mail entra en la secuencia de la campaña (mail-3 en una de dos mails, no).
export const pasoEnSecuencia = (k, paso) => !numeroDeMail(paso) || numeroDeMail(paso) <= mailsDe(k);

// Lo que sigue después de mandar un mail de la secuencia (docs/39 §3): el próximo mail a
// dias_entre_mails días hábiles o, después del último, «sin respuesta» con un nuevo intento.
export function proximoTrasMail(k, paso, hoy) {
  const n = numeroDeMail(paso);
  if (!n) return null;
  if (n < mailsDe(k)) {
    return { proximo_paso: `mail-${n + 1}`, proximo_canal: 'mail', proximo_fecha: sumarHabiles(hoy, diasEntreMails(k)) };
  }
  const d = new Date(`${hoy}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + DIAS_REINTENTO);
  return { estado: 'sin_respuesta', proximo_paso: 'sin respuesta a la secuencia: volver a intentar', proximo_canal: 'mail',
    proximo_fecha: d.toISOString().slice(0, 10) };
}

// La secuencia en palabras, para Claude y para los bots (campana_ver, campana_informe, el manual).
export function describir(k) {
  const canales = canalesCampana(k);
  if (!canales) return 'Sin canales elegidos: la campaña no se puede activar.';
  const mails = mailsDe(k);
  const correo = `${mails === 1 ? 'un mail' : `${mails} mails, cada ${diasEntreMails(k)} días hábiles`}; sin respuesta, nuevo intento a los ${DIAS_REINTENTO} días`;
  const li = 'invitación a conectar (con o sin nota, según el perfil); si acepta, mensaje 1 y, si no contesta, mensaje 2 (cuándo, lo define la campaña de Dripify)';
  const plazo = `si no acepta en ${diasSinAceptar(k)} días o no responde en ${diasSinResponder(k)} días desde el mensaje 2`;
  switch (canales) {
    case 'correo': return `Sólo correo: ${correo}.`;
    case 'linkedin': return `Sólo LinkedIn: ${li}; ${plazo}, queda sin respuesta y se vuelve a intentar a los ${DIAS_REINTENTO} días.`;
    case 'linkedin_luego_correo': return `LinkedIn y después correo, un canal por vez. LinkedIn: ${li}. ${plazo[0].toUpperCase()}${plazo.slice(1)}, se frena en Dripify y pasa a correo: ${correo}. Quien no tiene LinkedIn arranca por correo.`;
    default: return `Correo y LinkedIn a la vez. Correo: ${correo}. LinkedIn: ${li}.`;
  }
}
