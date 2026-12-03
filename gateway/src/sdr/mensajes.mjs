// Mensajes que escribe un bot y envía otro (docs/35 §6, entrega 2).
//
// Con el equipo por canal, el redactor deja guardado el texto de cada persona (mensaje_guardar) y el
// bot del canal lo manda sin poder cambiarlo: `linkedin` lo carga en Dripify (dripify_cargar con
// mensaje_id) y `correo` lo envía (enviar con mensaje_id). El gateway pone el destinatario, el
// asunto y el texto; el bot sólo dice qué mensaje.
//
//   para_aprobar ──(aprobada, con la corrección del operador)──▶ listo ──(sale)──▶ enviado
//        └──────────(rechazada)──────────▶ descartado
//
// Fuera de calibración el mensaje nace «listo». Cuando sale el primer mensaje de una cuenta, el
// gateway la pasa de «con_textos» a «en_contacto».
//
// También vive acá quién puede hacer qué con el equipo por canal (docs/35 §6.3): el parámetro `bot`
// lo declara quien llama, así que esto ordena el trabajo y no es una barrera de seguridad.

import { asRole } from '../store.mjs';
import { GatewayError } from '../errors.mjs';
import * as enCampana from './en_campana.mjs';
import * as noContactar from './no_contactar.mjs';
import { quienAtiende, quienEnvia } from './bots.mjs';
import { hoyEn, insertarEvento, pasoDeEtapa, versionActual } from './store.mjs';
import { norm, marcadores, textosDeLinkedin } from './textos.mjs';
import * as secuencia from './secuencia.mjs';
import * as brief from './brief.mjs';

const asClient = (clientId, fn) => asRole('mailgw_app', clientId, fn);
const err = (code, msg, status = 409, extra) => new GatewayError(code, msg, status, extra);

export const PASOS_MAIL = ['mail-1', 'mail-2', 'mail-3'];
export const PASOS = [...PASOS_MAIL, 'linkedin'];
export const MAX_PENDIENTES = 100;
// A quién todavía se le puede escribir un paso de la secuencia.
const ESTADOS_ABIERTOS = ['investigado', 'en_contacto', 'sin_respuesta'];
const PRINCIPAL = 'principal';

// Cuántas personas cargó hoy un perfil (el día del cliente) y cuántas le quedan de su tope.
const SQL_HOY = `(date_trunc('day', now() at time zone coalesce((select zona_horaria from sdr.cliente_config where client_id = $1), 'UTC'))
                  at time zone coalesce((select zona_horaria from sdr.cliente_config where client_id = $1), 'UTC'))`;
export async function cargaDeHoy(c, clientId, perfil = PRINCIPAL) {
  const { rows: [r] } = await c.query(
    `select (select tope_carga_dia from sdr.dripify_cuenta where client_id = $1 and perfil = $2) as tope,
            (select count(*)::int from sdr.evento e where e.client_id = $1 and e.tipo = 'linkedin.cargado'
                and coalesce(e.datos->>'perfil', 'principal') = $2 and e.at >= ${SQL_HOY}) as hoy`, [clientId, perfil]);
  const tope = r.tope ?? null;
  return { tope, hoy: r.hoy, quedan: tope === null ? null : Math.max(0, tope - r.hoy) };
}

// ---------------------------------------------------------------- el equipo del cliente

async function equipoEn(c, clientId) {
  const { rows } = await c.query(`select * from sdr.cliente_config where client_id = $1`, [clientId]);
  return { cfg: rows[0] ?? null, bots: rows[0]?.bots_activos ?? [] };
}
export const equipoDe = (clientId) => asClient(clientId, (c) => equipoEn(c, clientId));

const noEsTuTarea = (bot, quien, que) => err('no_es_tu_tarea',
  `${que} lo hace ${quien ?? 'otro bot'} en este cliente, no ${bot ?? 'un bot sin nombre (pasá «bot»)'}.`);

// Cada herramienta de un canal es del bot de ese canal. papel: 'envia' o 'atiende'.
export async function exigirPapel(clientId, papel, canal, bot, que) {
  const { cfg, bots } = await equipoDe(clientId);
  // Un cliente sin el SDR activado usa el gateway de correo solo: no hay equipo que controlar.
  if (!cfg) return;
  const quien = (papel === 'envia' ? quienEnvia : quienAtiende)(bots, canal);
  if (bot !== quien) throw noEsTuTarea(bot, quien, que);
}

const EMAIL_EN_TEXTO = /[^\s<>,;"']+@[^\s<>,;"']+/g;
const direcciones = (args) => ['to', 'cc', 'bcc'].flatMap((k) => {
  const v = args[k];
  if (!v) return [];
  return (Array.isArray(v) ? v : [v]).flatMap((x) => String(x).toLowerCase().match(EMAIL_EN_TEXTO) ?? []);
});

// Un mail nuevo a alguien del registro es un paso de la secuencia: sale sólo como un mensaje
// guardado. Lo demás (un mail a alguien que no es un prospecto) sigue igual.
export async function exigirMensaje(clientId, args) {
  return asClient(clientId, async (c) => {
    if (!(await equipoEn(c, clientId)).cfg) return;
    const dirs = direcciones(args);
    const { rowCount } = args.prospecto_id ? { rowCount: 1 }
      : dirs.length ? await c.query(`select 1 from sdr.prospecto where client_id = $1 and email = any($2) limit 1`, [clientId, dirs]) : { rowCount: 0 };
    if (rowCount) {
      throw err('mensaje_requerido', 'Un bot escribe y otro envía: un mail a un prospecto sale sólo con mensaje_id, ' +
        'con el texto que guardó el redactor (mensaje_pendientes te da los que están listos).', 422);
    }
  });
}

// ---------------------------------------------------------------- guardar (redactor)

function publico(m) {
  return {
    id: m.id, prospecto_id: m.prospecto_id, canal: m.canal, paso: m.paso, estado: m.estado, aprobacion_id: m.aprobacion_id,
    ...(m.oferta ? { oferta: m.oferta } : {}),
    ...(m.canal === 'mail' ? { asunto: m.asunto, texto: m.texto } : { linkedin: m.linkedin }),
    creado_at: m.creado_at, enviado_at: m.enviado_at,
  };
}

const mismoContenido = (m, nuevo) => m.canal === nuevo.canal && norm(m.asunto) === norm(nuevo.asunto) && norm(m.texto) === norm(nuevo.texto)
  && ['nota', 'mensaje1', 'mensaje2'].every((k) => norm(m.linkedin?.[k]) === norm(nuevo.linkedin?.[k]));

// La cuenta de Dripify del perfil de la campaña: dice si invita sin nota y el largo de la nota.
async function perfilDe(c, clientId, k) {
  const perfil = k.dripify_perfil ?? PRINCIPAL;
  const { rows } = await c.query(
    `select perfil, sin_nota, nota_max, activo from sdr.dripify_cuenta where client_id = $1 and perfil = $2`, [clientId, perfil]);
  if (!rows.length) {
    throw err('sin_canal', `La campaña ${enCampana.citaNombre(k.nombre)} no tiene un perfil de LinkedIn cargado (${perfil}): no se escriben textos de LinkedIn para ella.`, 422);
  }
  return rows[0];
}

export async function guardar(clientId, a, meta) {
  return asClient(clientId, async (c) => {
    const { cfg } = await equipoEn(c, clientId);
    if (meta.bot !== 'redactor') throw noEsTuTarea(meta.bot, 'redactor', 'Guardar los textos');
    const { rows: ps } = await c.query(
      `select p.*, exists (select 1 from sdr.correo x where x.client_id = p.client_id and x.prospecto_id = p.id and x.estado = 'nuevo')
                   or exists (select 1 from sdr.linkedin_respuesta l where l.client_id = p.client_id and l.prospecto_id = p.id and l.estado = 'nuevo') as sin_leer
         from sdr.prospecto p where p.client_id = $1 and p.id = $2`, [clientId, a.prospecto_id]);
    const p = ps[0];
    if (!p) throw err('no_existe', 'No existe esa persona para este cliente.', 404);
    const k = await enCampana.resolver(c, clientId, { clave: a.campana, prospecto: p });
    enCampana.exigirActiva(k, 'no se escriben textos para ella');

    // A quién no se le escribe: lo mismo que frena el envío, pero acá, donde se puede corregir.
    if (p.derivado_at) throw err('prospecto_derivado', `${p.nombre} está derivada al cliente: no va otro mensaje del SDR.`);
    // La supresión primero: es definitiva, aunque su rebote o su baja todavía esperen a que alguien los lea.
    if (p.email) {
      const { rowCount } = await c.query(`select 1 from sdr.supresion where client_id = $1 and email = $2`, [clientId, p.email]);
      if (rowCount) throw err('destinatario_suprimido', `${p.nombre} está en la supresión del cliente (baja o rebote).`);
    }
    if (p.sin_leer) throw err('respuesta_sin_atender', `${p.nombre} tiene una respuesta sin atender: se atiende antes de escribirle otra cosa.`);
    if (!ESTADOS_ABIERTOS.includes(p.estado)) throw err('prospecto_cerrado', `${p.nombre} está en estado ${p.estado}: no se le escribe un paso de la secuencia.`);
    const dominio = p.cuenta_id
      ? (await c.query(`select dominio from sdr.cuenta where client_id = $1 and id = $2`, [clientId, p.cuenta_id])).rows[0]?.dominio : null;
    const nc = await noContactar.coincidencias(c, clientId, [p.email, dominio], { cuentas: [p.cuenta_id], linkedin: [p.linkedin_url] });
    if (nc.length) throw err('no_contactar', `El cliente pidió no escribirle a ${noContactar.describir(nc)}.`);

    const canal = a.paso === 'linkedin' ? 'linkedin' : 'mail';
    // Un canal por vez (docs/35 §5): se escribe para el canal que le toca hoy a la persona.
    const toca = await secuencia.canalDe(c, clientId, p, k);
    if (!toca.libre && toca.canal !== canal) throw secuencia.errorDeCanal(p, toca, canal);
    // Los mails que tiene la secuencia de la campaña (docs/39 §3).
    if (!secuencia.pasoEnSecuencia(k, a.paso)) {
      throw err('paso_fuera_de_secuencia', `La secuencia de la campaña tiene ${secuencia.mailsDe(k)} ${secuencia.mailsDe(k) === 1 ? 'mail' : 'mails'}: no lleva ${a.paso}.`, 422);
    }
    const nuevo = { canal, asunto: null, texto: null, linkedin: null };
    if (canal === 'linkedin') {
      if (!a.linkedin) throw err('invalid_request', 'El paso «linkedin» lleva linkedin: { mensaje1, mensaje2 } (y nota, si el perfil invita con nota).', 400);
      if (!p.linkedin_url) throw err('sin_canal', `${p.nombre} no tiene URL de LinkedIn en el registro.`, 422);
      const v = textosDeLinkedin(await perfilDe(c, clientId, k), a.linkedin);
      if (v.error) throw err('texto_invalido', `Los textos de LinkedIn no pasan: ${v.error}.`, 422);
      nuevo.linkedin = Object.fromEntries(Object.entries(v.textos).map(([x, t]) => [x, norm(t)]));
    } else {
      if (!norm(a.texto)) throw err('invalid_request', 'Un mail lleva texto.', 400);
      if (a.paso === 'mail-1' && !norm(a.asunto)) throw err('invalid_request', 'El primer mail lleva asunto (los seguimientos, si no lo pasás, siguen el hilo con «Re:»).', 400);
      if (!p.email) throw err('sin_canal', `${p.nombre} no tiene mail en el registro.`, 422);
      const conMarcas = ['asunto', 'texto'].find((x) => marcadores(a[x] ?? ''));
      if (conMarcas) throw err('texto_invalido', `El ${conMarcas} tiene marcadores sin completar ({{…}} o [Nombre]): va escrito entero.`, 422);
      const fuera = await enCampana.linksNoPermitidos(c, clientId, k, cfg, { textos: [a.texto, a.asunto] });
      if (fuera.length) throw enCampana.errorsCampana.links(fuera, k);
      nuevo.asunto = norm(a.asunto) || null;
      nuevo.texto = String(a.texto).replace(/\r\n/g, '\n').trim();
    }

    // El brief de la campaña (docs/40): con ofertas, el texto se escribe sobre lo que aprobó el
    // cliente, con una oferta de la campaña, y la misma en toda la secuencia de la persona.
    const { valores } = enCampana.efectivos(cfg, k);
    if (brief.ofertasDe(k.ajustes).length && !k.ajustes.brief_aprobacion) {
      throw err('brief_sin_aprobar', `Lo que dice la campaña ${enCampana.citaNombre(k.nombre)} cambió y espera la aprobación del cliente: no se escriben textos nuevos hasta que el operador la registre.`, 422);
    }
    const oferta = brief.ofertaDelMensaje(k.ajustes, a.oferta);
    if (oferta.error) throw err(oferta.error, oferta.mensaje, 422);
    if (oferta.clave) {
      const { rows: otras } = await c.query(
        `select oferta from sdr.mensaje where client_id = $1 and prospecto_id = $2 and campana_id = $3 and estado <> 'descartado'
            and oferta is not null and oferta <> $4 limit 1`, [clientId, p.id, k.id, oferta.clave]);
      if (otras.length) throw err('oferta_distinta', `${p.nombre} ya tiene textos con la oferta «${otras[0].oferta}»: la secuencia de una persona no cambia de oferta.`, 422);
    }
    // Una cifra de resultado sólo va si está en lo que el cliente cargó como citable.
    const sinRespaldo = brief.cifrasSinRespaldo(
      canal === 'linkedin' ? Object.values(nuevo.linkedin) : [nuevo.asunto ?? '', nuevo.texto], k.ajustes, valores);
    if (sinRespaldo.length) {
      throw err('cifra_sin_respaldo', `El texto tiene cifras que no están en lo que la campaña permite citar (propuesta, casos, ofertas): ${sinRespaldo.slice(0, 5).join(', ')}. Sacalas o usá las de la campaña tal cual.`, 422, { cifras: sinRespaldo.slice(0, 10) });
    }

    // Un mensaje en curso por persona y paso; y un paso que ya salió no se escribe de nuevo.
    const { rows: previos } = await c.query(
      `select * from sdr.mensaje where client_id = $1 and prospecto_id = $2 and paso = $3 and estado <> 'descartado' order by creado_at desc limit 1 for update`,
      [clientId, p.id, a.paso]);
    const previo = previos[0];
    if (previo) {
      if (previo.estado !== 'enviado' && mismoContenido(previo, nuevo)) return { repetido: true, mensaje: publico(previo) };
      throw err('mensaje_ya_guardado', previo.estado === 'enviado'
        ? `El paso ${a.paso} de ${p.nombre} ya salió: no se escribe de nuevo.`
        : `${p.nombre} ya tiene un mensaje ${previo.estado.replace('_', ' ')} para el paso ${a.paso} (${previo.id}): no se pisa. ` +
          'Si hay que cambiarlo, lo rechaza o lo corrige el operador en su aprobación.', 409, { mensaje_id: previo.id, estado: previo.estado });
    }

    // Calibración (por campaña): mientras falten mails aprobados, cada mensaje nace con su aprobación.
    // Cuentan las ya usadas y las que están en camino, para no pedir más de las que hacen falta.
    const cal = await enCampana.calibracion(c, clientId, k, cfg);
    const { rows: [{ n: enCamino }] } = await c.query(
      `select count(*)::int as n from sdr.aprobacion where client_id = $1 and campana_id = $2 and tipo = 'calibracion_mail' and estado in ('pendiente', 'aprobada')`,
      [clientId, k.id]);
    const version = await versionActual(c, clientId);
    let aprobacion = null;
    if (cal.usadas + enCamino < cal.total) {
      const contenido = canal === 'linkedin' ? { linkedin: { nota: '', ...nuevo.linkedin } }
        : { destinatario: p.email, ...(nuevo.asunto ? { asunto: nuevo.asunto } : {}), texto: nuevo.texto };
      const { rows } = await c.query(
        `insert into sdr.aprobacion (client_id, tipo, prospecto_id, pedida_por, contenido, campana_id) values ($1, 'calibracion_mail', $2, $3, $4, $5) returning id`,
        [clientId, p.id, meta.bot, JSON.stringify({ ...contenido, datos: { paso: a.paso, ...(oferta.clave ? { oferta: oferta.clave } : {}) } }), k.id]);
      aprobacion = rows[0].id;
      await insertarEvento(c, clientId, { tipo: 'aprobacion.pedida', prospecto_id: p.id, datos: { aprobacion, tipo: 'calibracion_mail' } }, { ...meta, version });
    }
    const { rows } = await c.query(
      `insert into sdr.mensaje (client_id, campana_id, prospecto_id, canal, paso, asunto, texto, linkedin, estado, aprobacion_id, escrito_por, corrida, version_reglas, carnada, oferta)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) returning *`,
      [clientId, k.id, p.id, canal, a.paso, nuevo.asunto, nuevo.texto, nuevo.linkedin ? JSON.stringify(nuevo.linkedin) : null,
        aprobacion ? 'para_aprobar' : 'listo', aprobacion, meta.bot, meta.corrida ?? null, version, k.ajustes?.carnada ?? null, oferta.clave]);
    return {
      repetido: false, mensaje: publico(rows[0]),
      nota: aprobacion
        ? `La campaña ${enCampana.citaNombre(k.nombre)} está en calibración: el mensaje espera la aprobación ${aprobacion}. Cuando el operador la decida, sale solo (con su corrección, si la hizo).`
        : `Listo para que lo ${canal === 'linkedin' ? 'cargue linkedin' : 'envíe correo'}.`,
    };
  });
}

// Lo que cambia en el mensaje cuando se decide su aprobación. Lo llama aprobar() (store.mjs), en su
// misma transacción. final: el contenido aprobado, con la corrección del operador si la hubo.
export async function alDecidir(c, clientId, aprobacionId, decision, final, nota) {
  if (decision === 'aprobada') {
    await c.query(
      `update sdr.mensaje set estado = 'listo', actualizado_at = now(),
              asunto = case when canal = 'mail' and $3::jsonb ? 'asunto' then nullif($3::jsonb->>'asunto', '') else asunto end,
              texto = case when canal = 'mail' and $3::jsonb ? 'texto' then $3::jsonb->>'texto' else texto end,
              linkedin = case when canal = 'linkedin' and $3::jsonb ? 'linkedin'
                              then (select jsonb_object_agg(x.key, x.value) from jsonb_each($3::jsonb->'linkedin') x where x.key <> 'nota' or linkedin ? 'nota')
                              else linkedin end
        where client_id = $1 and aprobacion_id = $2 and estado = 'para_aprobar'`, [clientId, aprobacionId, JSON.stringify(final ?? {})]);
  } else {
    await c.query(
      `update sdr.mensaje set estado = 'descartado', descartado_motivo = $3, actualizado_at = now()
        where client_id = $1 and aprobacion_id = $2 and estado = 'para_aprobar'`, [clientId, aprobacionId, `aprobación rechazada${nota ? `: ${nota}` : ''}`.slice(0, 500)]);
  }
}

// ---------------------------------------------------------------- lo que espera a un canal

// El hilo de mails con una persona: el buzón por el que salió y los Message-ID, del primero al último.
async function hiloDe(c, clientId, prospectoId) {
  const { rows } = await c.query(
    `select datos from sdr.evento where client_id = $1 and prospecto_id = $2 and tipo = 'mail.enviado'
        and coalesce(datos->>'respuesta', 'false') <> 'true' order by id`, [clientId, prospectoId]);
  if (!rows.length) return null;
  const ids = rows.map((r) => r.datos?.message_id).filter(Boolean);
  const ultimo = rows.at(-1).datos ?? {};
  return { buzon: ultimo.buzon ? String(ultimo.buzon).toLowerCase() : null, asunto: rows[0].datos?.asunto ?? ultimo.asunto ?? null,
    message_id: ids.at(-1) ?? null, referencias: ids, mails: rows.length };
}

// Los buzones activos de una campaña con lo que les queda hoy (su día, en su zona horaria).
async function buzonesDe(c, clientId, campanaId) {
  const { rows } = await c.query(
    `select a.email, a.daily_send_cap,
            coalesce((select s.count from mailgw.send_counter s where s.account_id = a.id and s.day = (now() at time zone a.timezone)::date), 0)::int as hoy
       from sdr.campana_buzon b join mailgw.account a on a.id = b.account_id and a.client_id = b.client_id
      where b.client_id = $1 and b.campana_id = $2 and a.status = 'active' order by a.email`, [clientId, campanaId]);
  return rows.map((r) => ({ email: r.email, quedan: Math.max(0, r.daily_send_cap - r.hoy) }));
}

// Los mensajes listos de un canal, para el bot que envía por él. En correo, cada uno con el buzón
// por el que sale: el del hilo, o el de la campaña al que más le queda hoy (docs/35, D7).
export async function pendientes(clientId, { canal, campana, limite }, meta) {
  return asClient(clientId, async (c) => {
    const { cfg, bots } = await equipoEn(c, clientId);
    const quien = quienEnvia(bots, canal);
    if (meta.bot !== quien) throw noEsTuTarea(meta.bot, quien, canal === 'linkedin' ? 'Cargar en LinkedIn' : 'Enviar los mails');
    const k = campana ? await enCampana.porClave(c, clientId, campana) : null;
    const { rows } = await c.query(
      `select m.*, p.nombre as p_nombre, p.estado as p_estado, p.email as p_email, p.linkedin_url as p_linkedin, q.nombre as cuenta, k.clave as campana, k.estado as campana_estado
         from sdr.mensaje m join sdr.prospecto p on p.client_id = m.client_id and p.id = m.prospecto_id
         join sdr.campana k on k.client_id = m.client_id and k.id = m.campana_id
         left join sdr.cuenta q on q.client_id = p.client_id and q.id = p.cuenta_id
        where m.client_id = $1 and m.canal = $2 and m.estado = 'listo' ${k ? 'and m.campana_id = $3' : ''}
        order by m.creado_at limit 500`, [clientId, canal, ...(k ? [k.id] : [])]);
    const tope = Math.min(Math.max(1, limite ?? 30), MAX_PENDIENTES);
    const items = [];
    const esperan = {};
    const espera = (motivo) => { esperan[motivo] = (esperan[motivo] ?? 0) + 1; };
    const calibrando = new Map();
    const buzones = new Map();
    const perfiles = new Map();
    const cupos = new Map();
    for (const m of rows) {
      if (m.campana_estado !== 'activa') { espera('la campaña no está activa'); continue; }
      // Una persona en pausa (docs/38, G2) no recibe nada hasta que se reanude: su texto queda guardado.
      if (m.p_estado === 'en_pausa') { espera('la persona está en pausa'); continue; }
      const kk = await enCampana.porId(c, clientId, m.campana_id);
      // Un mensaje sin aprobación espera a que su campaña termine la calibración.
      if (!m.aprobacion_id) {
        if (!calibrando.has(m.campana_id)) calibrando.set(m.campana_id, (await enCampana.calibracion(c, clientId, kk, cfg)).calibrando);
        if (calibrando.get(m.campana_id)) { espera('la campaña está en calibración: salen primero los mensajes aprobados'); continue; }
      }
      if (items.length >= tope) { espera('quedan para la próxima pasada'); continue; }
      const base = { mensaje_id: m.id, paso: m.paso, campana: m.campana, prospecto: { id: m.prospecto_id, nombre: m.p_nombre }, cuenta: m.cuenta };
      if (canal === 'linkedin') {
        if (!perfiles.has(m.campana_id)) perfiles.set(m.campana_id, kk.dripify_perfil ?? PRINCIPAL);
        const perfil = perfiles.get(m.campana_id);
        // El tope de personas por día del perfil (docs/35 §10).
        if (!cupos.has(perfil)) cupos.set(perfil, await cargaDeHoy(c, clientId, perfil));
        const cupo = cupos.get(perfil);
        if (cupo.tope !== null) {
          if (cupo.quedan <= 0) { espera(`el perfil ${perfil} ya cargó sus ${cupo.tope} personas de hoy`); continue; }
          cupo.quedan -= 1;
        }
        items.push({ ...base, perfil });
        continue;
      }
      const hilo = await hiloDe(c, clientId, m.prospecto_id);
      if (m.paso !== 'mail-1' && !hilo) { espera('el mail anterior todavía no salió'); continue; }
      if (!buzones.has(m.campana_id)) buzones.set(m.campana_id, await buzonesDe(c, clientId, m.campana_id));
      const bs = buzones.get(m.campana_id);
      const fijo = m.buzon ?? hilo?.buzon ?? null;
      const b = fijo ? bs.find((x) => x.email === fijo) : [...bs].sort((x, y) => y.quedan - x.quedan)[0];
      if (!b) { espera(fijo ? 'el buzón de su hilo ya no está activo en la campaña' : 'la campaña no tiene buzones activos'); continue; }
      if (b.quedan <= 0) { espera(fijo ? 'el buzón de su hilo ya usó su tope de hoy' : 'los buzones de la campaña ya usaron su tope de hoy'); continue; }
      b.quedan -= 1;
      items.push({ ...base, buzon: b.email });
    }
    return {
      canal, mensajes: items, total_listos: rows.length,
      ...(Object.keys(esperan).length ? { esperan } : {}),
      instruccion: canal === 'linkedin'
        ? 'Cargá cada uno con dripify_cargar, pasando prospecto_id y mensaje_id (los textos los pone el gateway). Una carga por campaña.'
        : 'Enviá cada uno con enviar, pasando mensaje_id y mailbox (el buzón que dice acá) y una idempotency_key. El destinatario, el asunto y el texto los pone el gateway.',
    };
  });
}

// ---------------------------------------------------------------- enviar un mail guardado

// Lo que hay que pasarle al envío para mandar un mensaje: exactamente lo guardado. Devuelve
// { args } o { yaEnviado } si el mensaje ya salió.
export async function paraEnviar(clientId, a, meta) {
  return asClient(clientId, async (c) => {
    const { rows } = await c.query(`select * from sdr.mensaje where client_id = $1 and id = $2 for update`, [clientId, a.mensaje_id]);
    const m = rows[0];
    if (!m) throw err('no_existe', 'No existe ese mensaje para este cliente.', 404);
    if (m.canal !== 'mail') throw err('mensaje_no_listo', 'Ese mensaje es de LinkedIn: se carga con dripify_cargar.', 422);
    if (m.estado === 'enviado') return { yaEnviado: { duplicate: true, message_id: m.enviado_ref, mensaje_id: m.id, sent_at: m.enviado_at } };
    if (m.estado !== 'listo') {
      throw err('mensaje_no_listo', m.estado === 'para_aprobar' ? 'El mensaje espera su aprobación: sale cuando el operador la decida.'
        : `El mensaje está ${m.estado}: no se envía.`);
    }
    const { rows: ps } = await c.query(`select id, nombre, email from sdr.prospecto where client_id = $1 and id = $2`, [clientId, m.prospecto_id]);
    const p = ps[0];
    if (!p?.email) throw err('sin_canal', `${p?.nombre ?? 'La persona'} ya no tiene mail en el registro.`, 422);
    const hilo = await hiloDe(c, clientId, p.id);
    if (m.paso !== 'mail-1' && !hilo?.message_id) throw err('mensaje_no_listo', `El ${m.paso} sigue el hilo del mail anterior, que todavía no salió.`);
    // El mismo buzón para todo el hilo, y el mismo en un reintento: así el mensaje no sale dos veces.
    const buzon = String(a.mailbox ?? '').toLowerCase();
    const fijo = m.buzon ?? (m.paso === 'mail-1' ? null : hilo?.buzon) ?? null;
    if (fijo && fijo !== buzon) {
      throw err('buzon_del_hilo', `Este mensaje sale por ${fijo}${m.buzon ? '' : ', el buzón de su hilo'}: usá el buzón que te dio mensaje_pendientes.`, 422);
    }
    if (!m.buzon) {
      // Antes de atar el mensaje a un buzón: tiene que ser de su campaña. Si no, quedaría atado a uno
      // por el que nunca va a poder salir.
      const { rowCount } = await c.query(
        `select 1 from sdr.campana_buzon b join mailgw.account a on a.id = b.account_id and a.client_id = b.client_id
          where b.client_id = $1 and b.campana_id = $2 and lower(a.email) = $3`, [clientId, m.campana_id, buzon]);
      if (!rowCount) {
        throw err('buzon_fuera_de_campana', `${buzon || 'Ese buzón'} no es un buzón de la campaña de este mensaje: usá el que te dio mensaje_pendientes.`, 422);
      }
      await c.query(`update sdr.mensaje set buzon = $3, actualizado_at = now() where client_id = $1 and id = $2`, [clientId, m.id, buzon]);
    }
    const asuntoHilo = hilo?.asunto ? (/^\s*re:/i.test(hilo.asunto) ? hilo.asunto : `Re: ${hilo.asunto}`) : null;
    return {
      mensaje: m,
      args: {
        mailbox: a.mailbox, to: [p.email], subject: m.asunto ?? asuntoHilo ?? '', text: m.texto,
        ...(m.paso !== 'mail-1' ? { in_reply_to: hilo.message_id, references: hilo.referencias.slice(-50) } : {}),
        prospecto_id: p.id, ...(m.aprobacion_id ? { aprobacion_id: m.aprobacion_id } : {}),
        // La clave sale del mensaje, no de quien llama: el mismo mensaje no sale dos veces.
        idempotency_key: `mensaje:${m.id}`,
        bot: meta.bot, tarea: meta.tarea, corrida: meta.corrida,
      },
    };
  });
}

// Cuando sale el primer mensaje de una cuenta, pasa de «con_textos» a «en_contacto» (docs/35, D6).
async function promover(c, clientId, prospectoId, meta) {
  const { rows } = await c.query(
    `select k.* from sdr.cuenta k join sdr.prospecto p on p.client_id = k.client_id and p.cuenta_id = k.id
      where p.client_id = $1 and p.id = $2 and k.etapa = 'con_textos' for update of k`, [clientId, prospectoId]);
  const k = rows[0];
  if (!k) return;
  await c.query(`update sdr.cuenta set etapa = 'en_contacto', etapa_at = now(), actualizado_at = now() where client_id = $1 and id = $2`, [clientId, k.id]);
  await pasoDeEtapa(c, clientId, k, 'con_textos', 'en_contacto', { ...meta, version: await versionActual(c, clientId) });
}

async function marcar(c, clientId, mensajeId, ref, meta) {
  const { rows } = await c.query(
    `update sdr.mensaje set estado = 'enviado', enviado_ref = $3, enviado_at = now(), enviado_por = $4, actualizado_at = now()
      where client_id = $1 and id = $2 and estado = 'listo' returning prospecto_id, campana_id, paso`, [clientId, mensajeId, ref ?? null, meta.bot ?? null]);
  if (!rows.length) return;
  await promover(c, clientId, rows[0].prospecto_id, meta);
  await siguienteMail(c, clientId, rows[0]);
}

// Lo que sigue después de un mail de la secuencia lo deja el gateway, según la campaña (docs/39 §3):
// el próximo mail a sus días hábiles o, después del último, «sin respuesta». Si la persona ya
// respondió (o se cerró por otro lado) no se toca.
async function siguienteMail(c, clientId, m) {
  if (!m.paso?.startsWith('mail-')) return;
  const k = await enCampana.porId(c, clientId, m.campana_id);
  const { rows: cfg } = await c.query(`select zona_horaria from sdr.cliente_config where client_id = $1`, [clientId]);
  const x = secuencia.proximoTrasMail(k, m.paso, hoyEn(cfg[0]?.zona_horaria ?? 'America/Argentina/Buenos_Aires'));
  if (!x) return;
  await c.query(
    `update sdr.prospecto set proximo_paso = $3, proximo_canal = $4, proximo_fecha = $5, estado = coalesce($6, estado), actualizado_at = now()
      where client_id = $1 and id = $2 and estado in ('investigado', 'en_contacto') and derivado_at is null`,
    [clientId, m.prospecto_id, x.proximo_paso, x.proximo_canal, x.proximo_fecha, x.estado ?? null]);
}

export const enviado = (clientId, mensajeId, ref, meta) => asClient(clientId, (c) => marcar(c, clientId, mensajeId, ref, meta));

// ---------------------------------------------------------------- cargar en Dripify lo guardado

// Los ítems de una carga con los textos de su mensaje guardado: sin mensaje_id no se carga a nadie. Devuelve los ítems completos, o rechaza la carga entera con el
// motivo de cada uno, como los demás controles de la carga.
export async function paraCargar(clientId, items) {
  return asClient(clientId, async (c) => {
    const errores = [];
    const out = [];
    for (const it of items) {
      const e = (msg) => errores.push({ prospecto_id: it.prospecto_id, error: msg });
      if (!it.mensaje_id) {
        e('falta mensaje_id: se cargan sólo los textos que guardó el redactor (mensaje_pendientes)');
        continue;
      }
      const { rows } = await c.query(`select * from sdr.mensaje where client_id = $1 and id = $2`, [clientId, it.mensaje_id]);
      const m = rows[0];
      if (!m) { e(`no existe el mensaje ${it.mensaje_id}`); continue; }
      if (m.prospecto_id !== it.prospecto_id) { e('el mensaje es de otra persona'); continue; }
      if (m.canal !== 'linkedin') { e('el mensaje es un mail: se manda con enviar'); continue; }
      if (m.estado !== 'listo') { e(m.estado === 'para_aprobar' ? 'el mensaje espera su aprobación' : `el mensaje está ${m.estado}`); continue; }
      out.push({ prospecto_id: it.prospecto_id, mensaje_id: m.id, nota: m.linkedin.nota ?? '', mensaje1: m.linkedin.mensaje1, mensaje2: m.linkedin.mensaje2,
        ...(m.aprobacion_id ? { aprobacion_id: m.aprobacion_id } : {}) });
    }
    if (errores.length) {
      throw err('dripify_carga_rechazada',
        `No se cargó nada: ${errores.length} de ${items.length} no pasan los controles. Corregí o sacá esos y volvé a cargar.`, 422, { errores });
    }
    return out;
  });
}

// La carga salió: sus mensajes quedan enviados. En la transacción de la carga.
export async function cargados(c, clientId, items, cargaId, meta) {
  for (const it of items) if (it.mensaje_id) await marcar(c, clientId, it.mensaje_id, `dripify:carga:${cargaId}`, meta);
}

// ---------------------------------------------------------------- para el panel y las colas

// Cuántos mensajes hay por estado y canal en una campaña.
export async function resumenEn(c, clientId, campanaId) {
  const { rows } = await c.query(
    `select canal, estado, count(*)::int as n from sdr.mensaje where client_id = $1 and campana_id = $2 group by canal, estado`, [clientId, campanaId]);
  const de = (canal, estado) => rows.find((r) => r.canal === canal && r.estado === estado)?.n ?? 0;
  const porCanal = (estado) => ({ mail: de('mail', estado), linkedin: de('linkedin', estado) });
  return { para_aprobar: porCanal('para_aprobar'), listos: porCanal('listo'), enviados: porCanal('enviado'), descartados: porCanal('descartado') };
}

export async function deCampana(clientId, campanaId, { limite = 50 } = {}) {
  return asClient(clientId, async (c) => {
    const { rows } = await c.query(
      `select m.id, m.canal, m.paso, m.estado, m.asunto, m.texto, m.linkedin, m.buzon, m.aprobacion_id, m.escrito_por, m.enviado_por,
              m.creado_at, m.enviado_at, m.descartado_motivo, p.nombre as prospecto, q.nombre as cuenta
         from sdr.mensaje m join sdr.prospecto p on p.client_id = m.client_id and p.id = m.prospecto_id
         left join sdr.cuenta q on q.client_id = p.client_id and q.id = p.cuenta_id
        where m.client_id = $1 and m.campana_id = $2 order by m.creado_at desc limit $3`, [clientId, campanaId, limite]);
    return { resumen: await resumenEn(c, clientId, campanaId), mensajes: rows };
  });
}
