// Gestionar leads a mano, desde el panel y desde Claude (docs/38, G2): sumar una persona suelta,
// corregir sus datos y cambiar el estado de una persona o de una cuenta. Lo que sabe el operador por
// fuera (llamó, ya es cliente, no va) entra al mismo registro que usan los bots, con los mismos
// controles: duplicados, supresión, No contactar, una persona en una sola campaña.
//
// Cada operación corre en una transacción con el rol de la aplicación y el cliente fijado. Con
// simular corre entera y se deshace: la vista previa valida lo mismo que el cambio de verdad y
// cuenta lo que pasaría (textos que se descartan, aprobaciones que se cierran, LinkedIn que se
// frena). Los cambios de estado traen una huella: la confirmación tiene que traer la de la vista
// previa, que cambia si la persona o la cuenta cambiaron entre una y otra.
//
// Cada cambio deja un evento «operador.cambio» en la línea de tiempo (quién, por dónde y qué). Los
// bots se enteran por lo de siempre: una persona nueva deja su cuenta «con contactos» (despierta al
// redactor, docs/36); un positivo marcado a mano registra el evento «positivo»; lo descartado o en
// pausa ya no sale (los controles del envío y de Dripify lo frenan).

import { createHash } from 'node:crypto';
import { asRole } from '../store.mjs';
import { GatewayError } from '../errors.mjs';
import { insertarEvento, aplicarEvento, versionActual } from './store.mjs';
import * as enCampana from './en_campana.mjs';
import * as noContactar from './no_contactar.mjs';
import * as secuencia from './secuencia.mjs';
import { normalizeLinkedin } from './linkedin.mjs';
import { frenoObligatorio } from './dripify.mjs';

const asClient = (clientId, fn) => asRole('mailgw_app', clientId, fn);
const err = (code, msg, status = 409) => new GatewayError(code, msg, status);
const invalido = (msg) => err('invalid_request', msg, 400);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cita = enCampana.citaNombre;

// Lo que se puede hacer con una persona y con una cuenta. Marcar positivo o derivó es del modo
// autogestionado o de Biguá (docs/38 §9, decisión 4): MARCAR_SOLO_CON_PERMISO.
export const ACCIONES_PROSPECTO = ['descartar', 'pausar', 'reanudar', 'positivo', 'derivo'];
export const ACCIONES_CUENTA = ['descartar', 'pausar', 'reabrir'];
export const MARCAR_SOLO_CON_PERMISO = ['positivo', 'derivo'];
export const TITULO_ACCION = {
  descartar: 'Descartar', pausar: 'Pausar', reanudar: 'Reanudar', positivo: 'Marcar positivo', derivo: 'Marcar «derivó»', reabrir: 'Reabrir',
};

// Estados en los que ya no se le escribe: no se pausan ni se descartan de nuevo.
const CERRADOS = ['descartado', 'baja', 'negativo'];
// Los que siguen la secuencia y se pueden pausar.
const PAUSABLES = ['investigado', 'en_contacto', 'sin_respuesta', 'respondio'];
// Al pausar o descartar una cuenta, a quién le toca: a quien sigue en la secuencia. Un positivo o un
// derivado ya es del cliente, y lo cerrado queda como está.
const SIGUEN = ['investigado', 'en_contacto', 'sin_respuesta', 'respondio'];

// Qué acciones tiene a mano una persona o una cuenta, según su estado y si quien mira puede marcar
// positivo o «derivó»: las mismas reglas que aplicarAccion, para que el panel y Claude ofrezcan sólo
// lo que se puede.
export function accionesPersona(estado, puedeMarcar) {
  return ACCIONES_PROSPECTO.filter((a) => {
    if (a === 'descartar') return !CERRADOS.includes(estado);
    if (a === 'pausar') return PAUSABLES.includes(estado);
    if (a === 'reanudar') return estado === 'en_pausa';
    return puedeMarcar && estado !== 'baja' && estado !== a;
  });
}
export function accionesCuenta(k) {
  if (k.uso === 'semilla') return [];
  return ACCIONES_CUENTA.filter((a) => {
    if (a === 'descartar') return !['descartada', 'excluida'].includes(k.estado);
    if (a === 'pausar') return ['en_investigacion', 'en_contacto'].includes(k.estado);
    return ['en_pausa', 'descartada'].includes(k.estado);
  });
}

// La vista previa: la operación entera dentro de su transacción, que se deshace al final.
class Previa extends Error {
  constructor(valor) { super('vista previa'); this.valor = valor; }
}
async function enTransaccion(clientId, simular, fn) {
  try {
    return await asClient(clientId, async (c) => {
      const r = await fn(c);
      if (simular) throw new Previa(r);
      return r;
    });
  } catch (e) {
    if (e instanceof Previa) return { vista_previa: true, ...e.valor };
    throw e;
  }
}

export const huellaDe = (fila, accion) =>
  createHash('sha256').update(JSON.stringify([fila.id, fila.estado, fila.actualizado_at, accion])).digest('hex').slice(0, 16);
function exigirHuella(fila, accion, huella, simular) {
  const h = huellaDe(fila, accion);
  if (!simular && huella !== h) {
    throw err('vista_previa_vencida', 'Falta la vista previa, o la persona o la cuenta cambiaron desde entonces: mirá la vista previa de nuevo antes de confirmar.');
  }
  return h;
}

// Quién y por dónde: va en el evento y en lo que lee el bot.
const metaDe = (q) => ({ bot: 'panel', tarea: q.via ?? 'panel' });
async function anotar(c, clientId, e, q) {
  const version = await versionActual(c, clientId);
  await insertarEvento(c, clientId, { ...e, tipo: 'operador.cambio', datos: { por: q.por ?? null, via: q.via ?? 'panel', ...e.datos } },
    { ...metaDe(q), version });
}

const normEmail = (v) => {
  if (v === undefined) return undefined;
  if (v === null || String(v).trim() === '') return null;
  const e = String(v).trim().toLowerCase();
  if (!/^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z0-9-]{2,}$/i.test(e) || e.length > 254) throw invalido(`«${e.slice(0, 80)}» no es un mail.`);
  return e;
};
const normPerfil = (v) => (v === undefined ? undefined : v === null || String(v).trim() === '' ? null : normalizeLinkedin(v));
const normTexto = (v, max) => (v === undefined ? undefined : v === null ? null : String(v).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) || null);
function normDominio(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = noContactar.normalizar(String(v));
  if (!n || n.tipo !== 'dominio') throw invalido(`«${String(v).slice(0, 80)}» no es un dominio (por ejemplo, empresa.com).`);
  return n.valor;
}

async function cuentaDe(c, clientId, id) {
  if (!UUID.test(String(id))) throw err('not_found', 'No existe esa cuenta.', 404);
  const { rows } = await c.query(`select * from sdr.cuenta where client_id = $1 and id = $2 for update`, [clientId, id]);
  if (!rows.length) throw err('not_found', 'No existe esa cuenta.', 404);
  return rows[0];
}
async function personaDe(c, clientId, id) {
  if (!UUID.test(String(id))) throw err('not_found', 'No existe esa persona.', 404);
  const { rows } = await c.query(`select * from sdr.prospecto where client_id = $1 and id = $2 for update`, [clientId, id]);
  if (!rows.length) throw err('not_found', 'No existe esa persona.', 404);
  return rows[0];
}

// Que un mail o un perfil no sea de otra persona del registro, ni esté en la supresión ni en No contactar.
async function controlarContacto(c, clientId, { email, linkedin, cuenta, empresa, dominio }, yo = null) {
  if (email || linkedin) {
    const { rows } = await c.query(
      `select p.id, p.nombre, p.estado, k.nombre as campana from sdr.prospecto p
         left join sdr.campana k on k.client_id = p.client_id and k.id = p.campana_id
        where p.client_id = $1 and (p.email = $2 or p.linkedin_url = $3) and p.id is distinct from $4::uuid limit 1`,
      [clientId, email ?? null, linkedin ?? null, yo]);
    if (rows.length) {
      const o = rows[0];
      throw Object.assign(err('ya_existe',
        `Esa persona ya está en el registro: ${cita(o.nombre)}${o.campana ? `, de la campaña ${cita(o.campana)}` : ''} (estado ${o.estado}). ` +
        'Una persona está en una sola campaña: no se suma de nuevo ni se mueve. Para verla, prospecto_ver con su id.'), { detalle: { prospecto_id: o.id } });
    }
  }
  if (email) {
    const { rows } = await c.query(`select motivo from sdr.supresion where client_id = $1 and email = $2`, [clientId, email]);
    if (rows.length) throw err('destinatario_suprimido', `A ${email} no se le escribe más (${rows[0].motivo}): está en la supresión del cliente.`);
  }
  const nc = await noContactar.coincidencias(c, clientId, [email, dominio].filter(Boolean),
    { cuentas: cuenta ? [cuenta] : [], nombres: empresa ? [empresa] : [], linkedin: linkedin ? [linkedin] : [] });
  if (nc.length) throw err('no_contactar', `No se suma: ${noContactar.describir(nc)} está en la lista de no contactar del cliente.`);
}

// Lo que se frena cuando una persona deja de seguir la secuencia: sus textos sin enviar, sus
// aprobaciones pendientes y LinkedIn (el reloj le pide a Dripify que la frene: frenarPendientes).
async function frenar(c, clientId, p, motivo, q, { textos = true } = {}) {
  const efecto = { textos: 0, aprobaciones: 0, linkedin: false };
  if (textos) {
    const { rows: msj } = await c.query(
      `update sdr.mensaje set estado = 'descartado', descartado_motivo = $3, actualizado_at = now()
        where client_id = $1 and prospecto_id = $2 and estado in ('borrador', 'para_aprobar', 'listo') returning aprobacion_id`,
      [clientId, p.id, motivo.slice(0, 500)]);
    efecto.textos = msj.length;
    const { rowCount } = await c.query(
      `update sdr.aprobacion set estado = 'rechazada', decision_nota = $3, decidida_por = $4, decidida_at = now(),
              decidida_por_usuario = $5, decidida_por_rol = $6, decidida_via = $7
        where client_id = $1 and prospecto_id = $2 and estado = 'pendiente'`,
      [clientId, p.id, motivo.slice(0, 500), q.por ?? 'panel', q.usuario ?? null, q.rol ?? null, q.via ?? 'panel']);
    efecto.aprobaciones = rowCount;
  }
  const { rowCount } = await c.query(
    `update sdr.prospecto
        set dripify = dripify || jsonb_build_object('freno', jsonb_build_object('pendiente', true, 'motivo', $3::text, 'desde', now()))
      where client_id = $1 and id = $2 and dripify->>'estado' = 'cargado' and not (dripify ? 'freno')`,
    [clientId, p.id, motivo.slice(0, 200)]);
  efecto.linkedin = rowCount > 0;
  return efecto;
}

const describirEfecto = (e) => [
  e.textos ? `${e.textos} ${e.textos === 1 ? 'texto guardado sin enviar se descarta' : 'textos guardados sin enviar se descartan'}` : null,
  e.aprobaciones ? `${e.aprobaciones} ${e.aprobaciones === 1 ? 'aprobación pendiente se cierra' : 'aprobaciones pendientes se cierran'}` : null,
  e.linkedin ? 'LinkedIn: se frena su secuencia en Dripify (en la próxima vuelta del reloj)' : null,
].filter(Boolean);

// ---------------------------------------------------------------- sumar una persona

// a: { campana_id, cuenta_id? | empresa + dominio?, nombre, cargo?, email?, linkedin_url?, nota? }.
// q: { por, via }. Devuelve la persona, su cuenta (nueva o no) y qué pasa después.
export async function agregar(clientId, a, q = {}, { simular = false } = {}) {
  const email = normEmail(a.email) ?? null;
  const linkedin = normPerfil(a.linkedin_url) ?? null;
  const nombre = normTexto(a.nombre, 120);
  const cargo = normTexto(a.cargo, 120) ?? null;
  const nota = normTexto(a.nota, 1000) ?? null;
  const empresa = normTexto(a.empresa, 200) ?? null;
  const dominio = normDominio(a.dominio);
  if (!nombre) throw invalido('Falta el nombre de la persona.');
  if (!email && !linkedin) throw invalido('Hace falta su mail o su perfil de LinkedIn: sin eso nadie le puede escribir.');
  if (!a.cuenta_id && !empresa && !dominio) throw invalido('Falta de qué empresa es: la cuenta (cuenta_ver) o el nombre de la empresa y su dominio.');
  return enTransaccion(clientId, simular, async (c) => {
    const k = await enCampana.porId(c, clientId, a.campana_id).catch(() => { throw err('not_found', 'No existe esa campaña.', 404); });
    if (k.estado === 'terminada') throw err('campana_terminada', `La campaña ${cita(k.nombre)} está terminada: no suma personas.`);
    // La cuenta: la que se eligió, la que ya está por dominio o por nombre, o una nueva.
    let cuenta = null;
    if (a.cuenta_id) cuenta = await cuentaDe(c, clientId, a.cuenta_id);
    else {
      const { rows } = await c.query(
        `select * from sdr.cuenta where client_id = $1 and ((dominio is not null and dominio = $2) or (nombre_clave is not null and nombre_clave = sdr.empresa_clave($3)))
          order by (dominio = $2) desc nulls last limit 1 for update`, [clientId, dominio, empresa ?? '']);
      cuenta = rows[0] ?? null;
    }
    if (cuenta) {
      if (cuenta.uso === 'semilla') throw err('cuenta_semilla', `${cita(cuenta.nombre)} es una semilla del ICP: es un modelo de lo que se busca, no se le escribe a nadie de ella.`);
      if (cuenta.estado === 'excluida') throw err('cuenta_cerrada', `${cita(cuenta.nombre)} está excluida${cuenta.estado_motivo ? ` (${cuenta.estado_motivo})` : ''}: no se le suma nadie.`);
      if (['descartada', 'en_pausa'].includes(cuenta.estado)) {
        throw err('cuenta_cerrada', `${cita(cuenta.nombre)} está ${cuenta.estado === 'en_pausa' ? 'en pausa' : 'descartada'}: reabrila primero (cuenta_estado) y después sumá a la persona.`);
      }
      if (cuenta.campana_id && cuenta.campana_id !== k.id) {
        const suya = await enCampana.porId(c, clientId, cuenta.campana_id);
        throw err('en_otra_campana', `${cita(cuenta.nombre)} es de la campaña ${cita(suya.nombre)}: una persona se suma en la campaña de su cuenta.`);
      }
    }
    await controlarContacto(c, clientId, { email, linkedin, cuenta: cuenta?.id, empresa: cuenta ? null : empresa, dominio: cuenta?.dominio ?? dominio });
    const nueva = !cuenta;
    if (nueva) {
      const { rows } = await c.query(
        `insert into sdr.cuenta (client_id, nombre, dominio, tesis, estado, campana_id, origen)
         values ($1, $2, $3, $4, 'en_investigacion', $5, 'panel') returning *`,
        [clientId, empresa ?? dominio, dominio, nota, k.id]);
      cuenta = rows[0];
      await anotar(c, clientId, { cuenta_id: cuenta.id, datos: { que: 'creó la cuenta', nota } }, q);
    }
    const { rows: [p] } = await c.query(
      `insert into sdr.prospecto (client_id, cuenta_id, campana_id, nombre, cargo, email, email_calidad, linkedin_url, eleccion)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning *`,
      [clientId, cuenta.id, k.id, nombre, cargo, email, email ? 'del_cliente' : null, linkedin,
        JSON.stringify({ sumado_a_mano: true, ...(nota ? { nota_operador: nota } : {}) })]);
    // La cuenta queda «con contactos»: el redactor la toma (docs/35 §4) y le escribe a quien no tenga texto.
    const etapaAntes = cuenta.etapa ?? null;
    await c.query(
      `update sdr.cuenta set etapa = 'con_contactos', etapa_at = now(), campana_id = coalesce(campana_id, $3), actualizado_at = now()
        where client_id = $1 and id = $2`, [clientId, cuenta.id, k.id]);
    await anotar(c, clientId, { prospecto_id: p.id, cuenta_id: cuenta.id, datos: { que: 'sumó a la persona', nota } }, q);
    const canales = secuencia.canalesCampana(k);
    return {
      prospecto: { id: p.id, nombre: p.nombre, cargo: p.cargo, email: p.email, linkedin_url: p.linkedin_url, estado: p.estado },
      cuenta: { id: cuenta.id, nombre: cuenta.nombre, dominio: cuenta.dominio, nueva, etapa_antes: etapaAntes },
      campana: { id: k.id, clave: k.clave, nombre: k.nombre, estado: k.estado },
      que_pasa: [
        k.estado === 'activa'
          ? 'El redactor la toma en su próxima corrida (la cuenta quedó «con contactos») y escribe su primer mensaje, con la calibración y las aprobaciones de siempre.'
          : `La campaña está ${k.estado}: el redactor la toma cuando se active.`,
        canales ? `Sale según la secuencia de la campaña: ${secuencia.describir(k).replace(/\.$/, '')}.` : 'La campaña todavía no tiene elegidos sus canales.',
        ...(etapaAntes && etapaAntes !== 'con_contactos' ? [`La cuenta estaba en «${etapaAntes}»: vuelve a «con contactos» para que el redactor le escriba a la persona nueva.`] : []),
      ],
    };
  });
}

// ---------------------------------------------------------------- corregir una persona

export const CAMPOS_EDITABLES = ['nombre', 'cargo', 'email', 'linkedin_url', 'nota'];

export async function editar(clientId, id, cambios, q = {}, { simular = false } = {}) {
  const nuevo = {
    nombre: normTexto(cambios.nombre, 120), cargo: normTexto(cambios.cargo, 120),
    email: normEmail(cambios.email), linkedin_url: normPerfil(cambios.linkedin_url), nota: normTexto(cambios.nota, 1000),
  };
  if (cambios.nombre !== undefined && !nuevo.nombre) throw invalido('El nombre no puede quedar vacío.');
  return enTransaccion(clientId, simular, async (c) => {
    const p = await personaDe(c, clientId, id);
    const antes = { nombre: p.nombre, cargo: p.cargo, email: p.email, linkedin_url: p.linkedin_url, nota: p.eleccion?.nota_operador ?? null };
    const cambiados = CAMPOS_EDITABLES.filter((k) => nuevo[k] !== undefined && (nuevo[k] ?? null) !== (antes[k] ?? null));
    if (!cambiados.length) return { cambios: [], aviso: 'No cambia nada: ya está así.' };
    const contacto = cambiados.filter((k) => k === 'email' || k === 'linkedin_url');
    if (contacto.length && p.estado === 'baja') throw err('prospecto_baja', `${cita(p.nombre)} pidió la baja: su mail y su LinkedIn no se cambian.`);
    const email = cambiados.includes('email') ? nuevo.email : p.email;
    const linkedin = cambiados.includes('linkedin_url') ? nuevo.linkedin_url : p.linkedin_url;
    if (!email && !linkedin) throw invalido('Tiene que quedar con su mail o con su perfil de LinkedIn.');
    if (contacto.length) {
      await controlarContacto(c, clientId, { email: cambiados.includes('email') ? email : null, linkedin: cambiados.includes('linkedin_url') ? linkedin : null }, p.id);
    }
    const set = [];
    const args = [clientId, p.id];
    const arg = (v) => { args.push(v); return `$${args.length}`; };
    for (const k of cambiados.filter((x) => x !== 'nota')) set.push(`${k} = ${arg(nuevo[k])}`);
    // Un mail que cargó una persona es «del cliente»: nadie lo verificó.
    if (cambiados.includes('email')) set.push(`email_calidad = ${email ? "'del_cliente'" : 'null'}`);
    if (cambiados.includes('nota')) {
      set.push(nuevo.nota ? `eleccion = eleccion || jsonb_build_object('nota_operador', ${arg(nuevo.nota)}::text)` : `eleccion = eleccion - 'nota_operador'`);
    }
    await c.query(`update sdr.prospecto set ${set.join(', ')}, actualizado_at = now() where client_id = $1 and id = $2`, args);
    const detalle = cambiados.map((k) => ({ campo: k, antes: antes[k] ?? null, despues: nuevo[k] ?? null }));
    await anotar(c, clientId, { prospecto_id: p.id, cuenta_id: p.cuenta_id, datos: { que: 'corrigió sus datos', cambios: detalle } }, q);
    const avisos = [];
    if (cambiados.includes('email') && p.email) {
      const { rows } = await c.query(`select count(*)::int as n from sdr.aprobacion where client_id = $1 and prospecto_id = $2 and estado = 'pendiente'`, [clientId, p.id]);
      if (rows[0].n) avisos.push('Tiene aprobaciones pendientes con el mail anterior: si alguna lleva el destinatario, rechazala y el redactor la rehace.');
    }
    return { prospecto: { id: p.id, nombre: nuevo.nombre ?? p.nombre }, cambios: detalle, ...(avisos.length ? { avisos } : {}) };
  });
}

// ---------------------------------------------------------------- el estado de una persona

// El estado al que vuelve una persona que se reanuda: el que tenía antes de la pausa, si quedó
// anotado; si no, en contacto si ya se le escribió, o investigado.
async function estadoAntesDePausa(c, clientId, p) {
  const { rows } = await c.query(
    `select datos->>'antes' as antes from sdr.evento where client_id = $1 and prospecto_id = $2 and tipo = 'operador.cambio'
        and datos->>'despues' = 'en_pausa' order by id desc limit 1`, [clientId, p.id]);
  const antes = rows[0]?.antes;
  if (antes && PAUSABLES.includes(antes)) return antes;
  return p.ultima_interaccion_at ? 'en_contacto' : 'investigado';
}

// Lo que hace una acción sobre una persona, dentro de la transacción. Devuelve { despues, efecto, avisos }.
async function aplicarAccion(c, clientId, p, accion, motivo, q, { porCuenta = false } = {}) {
  const avisos = [];
  const no = (msg) => err('estado_no_cambia', `${cita(p.nombre)} ${msg}`);
  let despues;
  let efecto = { textos: 0, aprobaciones: 0, linkedin: false };
  const datos = { accion, motivo, antes: p.estado, ...(porCuenta ? { por_cuenta: true } : {}) };
  if (accion === 'descartar') {
    if (CERRADOS.includes(p.estado)) throw no(`ya está en estado ${p.estado}.`);
    despues = 'descartado';
    efecto = await frenar(c, clientId, p, `descartado por ${q.por ?? 'el operador'}: ${motivo}`, q);
    await c.query(
      `update sdr.prospecto set estado = 'descartado', canal_activo = null, proximo_paso = null, proximo_canal = null, proximo_fecha = null,
              actualizado_at = now() where client_id = $1 and id = $2`, [clientId, p.id]);
  } else if (accion === 'pausar') {
    if (!PAUSABLES.includes(p.estado)) throw no(`está en estado ${p.estado}: sólo se pausa a quien sigue la secuencia.`);
    despues = 'en_pausa';
    // Los textos quedan guardados (salen al reanudar); LinkedIn se frena.
    efecto = await frenar(c, clientId, p, `en pausa por ${q.por ?? 'el operador'}: ${motivo}`, q, { textos: false });
    await c.query(`update sdr.prospecto set estado = 'en_pausa', actualizado_at = now() where client_id = $1 and id = $2`, [clientId, p.id]);
    avisos.push('Sus textos guardados quedan: salen cuando se reanude. Mientras tanto no le sale nada por ningún canal.');
  } else if (accion === 'reanudar') {
    if (p.estado !== 'en_pausa') throw no(`no está en pausa (estado ${p.estado}).`);
    despues = await estadoAntesDePausa(c, clientId, p);
    await c.query(`update sdr.prospecto set estado = $3, actualizado_at = now() where client_id = $1 and id = $2`, [clientId, p.id, despues]);
    // Reanudar deshace sólo el freno de la pausa (Vercel Security Review, hallazgo 41). Un freno
    // pendiente de otro motivo (No contactar, una respuesta, un descarte) queda; y si sigue en pie
    // algo que obliga a frenar LinkedIn (baja, supresión, No contactar), tampoco se cancela el de la
    // pausa: pasa a tener ese motivo, para que nadie lo tome después por un freno de la pausa.
    const obligatorio = await frenoObligatorio(c, clientId, p);
    const freno = p.dripify?.freno;
    const dePausa = (m) => String(m ?? '').startsWith('en pausa');
    if (freno?.pendiente) {
      if (dePausa(freno.motivo) && !obligatorio) {
        await c.query(
          `update sdr.prospecto set dripify = dripify - 'freno' where client_id = $1 and id = $2
              and dripify->'freno'->>'pendiente' = 'true' and dripify->'freno'->>'motivo' like 'en pausa%'`, [clientId, p.id]);
        avisos.push('LinkedIn: el freno en Dripify todavía no había salido; se cancela.');
      } else {
        if (dePausa(freno.motivo)) {
          await c.query(
            `update sdr.prospecto set dripify = jsonb_set(dripify, '{freno,motivo}', to_jsonb($3::text)) where client_id = $1 and id = $2`,
            [clientId, p.id, obligatorio.slice(0, 200)]);
        }
        avisos.push(`LinkedIn: el freno en Dripify sigue, porque ${dePausa(freno.motivo) ? obligatorio : freno.motivo}.`);
      }
    }
    if (p.dripify?.estado === 'frenado' && dePausa(p.dripify?.frenado_motivo) && obligatorio) {
      await c.query(
        `update sdr.prospecto set dripify = jsonb_set(dripify, '{frenado_motivo}', to_jsonb($3::text)) where client_id = $1 and id = $2`,
        [clientId, p.id, obligatorio.slice(0, 200)]);
      avisos.push(`LinkedIn: su secuencia en Dripify sigue frenada, porque ${obligatorio}.`);
    } else if (p.dripify?.estado === 'frenado' && dePausa(p.dripify?.frenado_motivo)) {
      // Dripify vuelve a correr sólo con la campaña activa (dripify.reanudar lo controla igual).
      const { rows: [k] } = await c.query(`select estado from sdr.campana where client_id = $1 and id = $2`, [clientId, p.campana_id]);
      if (k?.estado === 'activa') {
        datos.reanudar_dripify = true;
        avisos.push('LinkedIn: se reanuda su secuencia en Dripify.');
      } else {
        avisos.push(`LinkedIn: su secuencia en Dripify sigue frenada porque la campaña no está activa${k ? ` (está ${k.estado})` : ''}.`);
      }
    }
  } else if (accion === 'positivo' || accion === 'derivo') {
    if (['baja', 'positivo', 'derivo'].includes(p.estado) && (accion === p.estado || p.estado === 'baja')) throw no(`ya está en estado ${p.estado}.`);
    despues = accion;
    // La secuencia se corta: lo que sigue es del cliente (o de quien atiende la respuesta).
    efecto = await frenar(c, clientId, p, accion === 'positivo' ? `marcado positivo por ${q.por ?? 'el operador'}` : `derivó a otra persona (${q.por ?? 'el operador'})`, q);
    if (accion === 'positivo') {
      await insertarEvento(c, clientId, { tipo: 'positivo', prospecto_id: p.id, datos: { motivo, a_mano: true, por: q.por ?? null } },
        { ...metaDe(q), version: await versionActual(c, clientId) });
      await aplicarEvento(c, clientId, { tipo: 'positivo', prospecto_id: p.id });
    }
    await c.query(
      `update sdr.prospecto set estado = $3, canal_activo = null, proximo_paso = null, proximo_canal = null, proximo_fecha = null, actualizado_at = now()
        where client_id = $1 and id = $2`, [clientId, p.id, despues]);
  } else {
    throw invalido(`No existe la acción «${String(accion).slice(0, 40)}».`);
  }
  await anotar(c, clientId, { prospecto_id: p.id, cuenta_id: p.cuenta_id, datos: { que: TITULO_ACCION[accion].toLowerCase(), ...datos, despues } }, q);
  return { despues, efecto, avisos, reanudar_dripify: Boolean(datos.reanudar_dripify) };
}

// { accion, motivo, huella }. q: { por, via }. Devuelve antes, después, lo que se frena y la huella.
export async function cambiarEstado(clientId, id, { accion, motivo, huella }, q = {}, { simular = false } = {}) {
  const m = normTexto(motivo, 300);
  if (!ACCIONES_PROSPECTO.includes(accion)) throw invalido(`La acción es una de: ${ACCIONES_PROSPECTO.join(', ')}.`);
  if (!m) throw invalido('Falta el motivo: queda en la historia de la persona y lo leen los bots.');
  return enTransaccion(clientId, simular, async (c) => {
    const p = await personaDe(c, clientId, id);
    const h = exigirHuella(p, accion, huella, simular);
    const r = await aplicarAccion(c, clientId, p, accion, m, q);
    return {
      prospecto: { id: p.id, nombre: p.nombre, email: p.email, linkedin_url: p.linkedin_url, campana_id: p.campana_id },
      accion, antes: p.estado, despues: r.despues, efectos: describirEfecto(r.efecto), avisos: r.avisos, huella: h,
      reanudar_dripify: r.reanudar_dripify,
    };
  });
}

// ---------------------------------------------------------------- el estado de una cuenta

export async function cambiarEstadoCuenta(clientId, id, { accion, motivo, huella }, q = {}, { simular = false } = {}) {
  const m = normTexto(motivo, 300);
  if (!ACCIONES_CUENTA.includes(accion)) throw invalido(`La acción es una de: ${ACCIONES_CUENTA.join(', ')}.`);
  if (!m) throw invalido('Falta el motivo: queda en la historia de la cuenta y lo leen los bots.');
  return enTransaccion(clientId, simular, async (c) => {
    const k = await cuentaDe(c, clientId, id);
    const h = exigirHuella(k, accion, huella, simular);
    const no = (msg) => err('estado_no_cambia', `${cita(k.nombre)} ${msg}`);
    if (k.uso === 'semilla') throw no('es una semilla del ICP: no se le escribe ni se reabre.');
    const { rows: personas } = await c.query(`select * from sdr.prospecto where client_id = $1 and cuenta_id = $2 order by creado_at for update`, [clientId, k.id]);
    const total = { textos: 0, aprobaciones: 0, linkedin: false };
    const cambios = [];
    const reanudarDripify = [];
    const sumar = (e) => { total.textos += e.textos; total.aprobaciones += e.aprobaciones; total.linkedin ||= e.linkedin; };
    let estado;
    let etapa = k.etapa;
    if (accion === 'descartar') {
      if (['descartada', 'excluida'].includes(k.estado)) throw no(`ya está ${k.estado}.`);
      estado = 'descartada';
      etapa = 'descartada';
      for (const p of personas.filter((x) => SIGUEN.includes(x.estado) || x.estado === 'en_pausa')) {
        const r = await aplicarAccion(c, clientId, p, 'descartar', m, q, { porCuenta: true });
        sumar(r.efecto);
        cambios.push({ id: p.id, nombre: p.nombre, antes: p.estado, despues: r.despues });
      }
    } else if (accion === 'pausar') {
      if (!['en_investigacion', 'en_contacto'].includes(k.estado)) throw no(`está ${k.estado}: sólo se pausa una cuenta en investigación o en contacto.`);
      estado = 'en_pausa';
      for (const p of personas.filter((x) => PAUSABLES.includes(x.estado))) {
        const r = await aplicarAccion(c, clientId, p, 'pausar', m, q, { porCuenta: true });
        sumar(r.efecto);
        cambios.push({ id: p.id, nombre: p.nombre, antes: p.estado, despues: r.despues });
      }
    } else {
      if (k.estado === 'excluida') throw no('está excluida (No contactar): se saca de la lista primero, y vuelve sola al investigarla de nuevo.');
      if (!['en_pausa', 'descartada'].includes(k.estado)) throw no(`no está en pausa ni descartada (está ${k.estado}).`);
      // Vuelven quienes se pausaron o se descartaron con la cuenta; lo que se decidió de cada persona, no.
      for (const p of personas) {
        const { rows } = await c.query(
          `select datos from sdr.evento where client_id = $1 and prospecto_id = $2 and tipo = 'operador.cambio' order by id desc limit 1`, [clientId, p.id]);
        const ultimo = rows[0]?.datos;
        if (!ultimo?.por_cuenta || ultimo.despues !== p.estado) continue;
        const vuelve = PAUSABLES.includes(ultimo.antes) ? ultimo.antes : 'investigado';
        if (p.estado === 'en_pausa') {
          const r = await aplicarAccion(c, clientId, p, 'reanudar', m, q, { porCuenta: true });
          if (r.reanudar_dripify) reanudarDripify.push(p.id);
          cambios.push({ id: p.id, nombre: p.nombre, antes: p.estado, despues: r.despues });
        } else if (p.estado === 'descartado') {
          await c.query(`update sdr.prospecto set estado = $3, actualizado_at = now() where client_id = $1 and id = $2`, [clientId, p.id, vuelve]);
          await anotar(c, clientId, { prospecto_id: p.id, cuenta_id: k.id, datos: { que: 'reabrió', accion: 'reabrir', motivo: m, antes: p.estado, despues: vuelve, por_cuenta: true } }, q);
          cambios.push({ id: p.id, nombre: p.nombre, antes: p.estado, despues: vuelve });
        }
      }
      estado = personas.some((p) => p.ultima_interaccion_at) ? 'en_contacto' : 'en_investigacion';
      // Si quedó alguien a quien escribirle, la toma el redactor; si no, vuelve a buscar contactos.
      const conContacto = personas.some((p) => {
        const final = cambios.find((x) => x.id === p.id)?.despues ?? p.estado;
        return !CERRADOS.includes(final) && (p.email || p.linkedin_url);
      });
      if (k.estado === 'descartada' || etapa === 'descartada') etapa = conContacto ? 'con_contactos' : 'candidata';
    }
    await c.query(
      `update sdr.cuenta set estado = $3, estado_motivo = $4, etapa = $5, etapa_at = case when etapa is distinct from $5 then now() else etapa_at end,
              actualizado_at = now() where client_id = $1 and id = $2`,
      [clientId, k.id, estado, accion === 'reabrir' ? null : m, etapa]);
    await anotar(c, clientId, { cuenta_id: k.id, datos: { que: `${TITULO_ACCION[accion].toLowerCase()} la cuenta`, accion, motivo: m, antes: k.estado, despues: estado } }, q);
    return {
      cuenta: { id: k.id, nombre: k.nombre, dominio: k.dominio, campana_id: k.campana_id },
      accion, antes: k.estado, despues: estado, personas: cambios, efectos: describirEfecto(total), huella: h,
      reanudar_dripify: reanudarDripify,
    };
  });
}
