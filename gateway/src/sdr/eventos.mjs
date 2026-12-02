// Lo que despierta a una routine (docs/36). En Grok una routine se dispara por horario o por
// evento; el evento es una consulta automática a eventos_nuevos (sólo lectura): Grok la consulta
// dentro de la franja de la routine y despierta al bot cuando aparece un ítem con un id que no vio.
//
// Este módulo no toca la base: dice qué eventos hay, a qué bot le toca cada uno (por sus papeles en
// el catálogo, como bots.mjs) y cómo una routine de las reglas se vuelve las routines de Grok. Lo que
// busca los ítems de cada evento está en consulta.mjs.

import { CATALOGO, esProductor, tomaDe } from './bots.mjs';

const papel = (bot, que, valor) => (CATALOGO[bot]?.[que] ?? []).includes(valor);

// texto: lo que se ve en el kit, en reglas_alta y en el panel.
export const EVENTOS = {
  aprobaciones: { texto: 'hay una aprobación pendiente para el operador', recibe: (b) => Boolean(CATALOGO[b]?.decide) },
  pedidos: { texto: 'otro bot, el panel o una persona le dejó un pedido', recibe: (b) => Boolean(CATALOGO[b]) },
  campana_activada: { texto: 'se activó una campaña cuyas cuentas trae', recibe: (b) => esProductor(b) },
  candidatas: { texto: 'hay candidatas en cola con cupo hoy (también las de una lista del cliente)', recibe: (b) => tomaDe(b).includes('candidata') },
  con_contactos: { texto: 'una cuenta quedó con contactos', recibe: (b) => tomaDe(b).includes('con_contactos') },
  mensajes_linkedin: { texto: 'hay un mensaje de LinkedIn listo para cargar', recibe: (b) => papel(b, 'envia', 'linkedin') },
  respuestas_correo: { texto: 'llegó correo para atender', recibe: (b) => papel(b, 'atiende', 'mail') },
  respuestas_linkedin: { texto: 'llegó una respuesta por LinkedIn', recibe: (b) => papel(b, 'atiende', 'linkedin') },
};
export const NOMBRES_EVENTOS = Object.keys(EVENTOS);

// Lo que trae eventos_nuevos como mucho (Grok toma 20 al abrir la franja).
export const MAX_ITEMS = 20;

// ---------------------------------------------------------------- franja

// La franja es un cron de 5 campos (el `wakeAt` de Grok) en la zona del cliente. El gateway sólo
// usa la hora y el día de la semana: minuto, día del mes y mes van en «*».
function rango(campo, min, max, que) {
  const out = new Set();
  for (const parte of campo.split(',')) {
    const m = /^(\d{1,2})(?:-(\d{1,2}))?$/.exec(parte);
    if (!m) throw new Error(`${que} inválido: «${campo}»`);
    const a = Number(m[1]);
    const b = m[2] === undefined ? a : Number(m[2]);
    if (a < min || b > max || a > b) throw new Error(`${que} fuera de rango: «${campo}»`);
    for (let i = a; i <= b; i++) out.add(i);
  }
  return out;
}

export function leerFranja(cron) {
  const f = String(cron ?? '').trim().split(/\s+/);
  if (f.length !== 5) throw new Error(`La franja tiene que ser un cron de 5 campos: «${cron}»`);
  const [minuto, hora, diaMes, mes, diaSemana] = f;
  if (minuto !== '*' || diaMes !== '*' || mes !== '*') {
    throw new Error(`En la franja, el minuto, el día del mes y el mes van en «*»: «${cron}»`);
  }
  const horas = hora === '*' ? null : rango(hora, 0, 23, 'Hora');
  const dias = diaSemana === '*' ? null : new Set([...rango(diaSemana, 0, 7, 'Día')].map((d) => d % 7));
  return { horas, dias };
}

// Si un momento cae dentro de la franja, en la zona del cliente.
export function enFranja(cron, zona, ahora = new Date()) {
  const { horas, dias } = leerFranja(cron);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zona, hour: 'numeric', hourCycle: 'h23', weekday: 'short' })
    .formatToParts(ahora).map((x) => [x.type, x.value]));
  const dia = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday];
  return (!horas || horas.has(Number(p.hour))) && (!dias || dias.has(dia));
}

// ---------------------------------------------------------------- routines de Grok

// Una routine de las reglas puede ser dos routines en Grok: la de horario conserva el nombre; la de
// consulta, si también hay horario, lleva « · evento».
export const nombreConsulta = (r) => (r.cron ? `${r.nombre} · evento` : r.nombre);

// El aviso que se suma al prompt de cada routine de Grok (la plantilla de las reglas tiene {aviso}).
function avisoDe(r, disparo) {
  if (disparo === 'consulta') {
    return 'Esta corrida la despertó eventos_nuevos: lo que trae es sólo el aviso de qué hay nuevo. ' +
      'El trabajo lo tomás con tus herramientas, como dicen tus reglas; si ya no queda nada, cerrá.';
  }
  if (r.cron_es === 'respaldo') {
    return `Es el horario de respaldo de «${nombreConsulta(r)}»: si no hay nada pendiente, cerrá enseguida.`;
  }
  return '';
}

// filas: las de sdr.playbook_rutina. plantilla: el prompt de las reglas (bot '*', tarea 'rutina').
// datos: { cliente, cliente_id, zona_horaria }. Devuelve una routine de Grok por ítem, en el orden
// de las filas: primero la de horario y después la de consulta.
export function rutinasDeGrok(filas, plantilla, datos) {
  const render = (r, disparo) => plantilla
    .replaceAll('{bot}', r.bot).replaceAll('{tarea}', r.tarea).replaceAll('{cliente}', datos.cliente)
    .replaceAll('{cliente_id}', datos.cliente_id).replaceAll('{descripcion}', r.descripcion)
    .replaceAll('{aviso}', avisoDe(r, disparo)).replace(/\n{3,}/g, '\n\n').trim();
  const out = [];
  for (const r of filas) {
    const eventos = r.eventos ?? [];
    if (r.cron) {
      out.push({ bot: r.bot, nombre: r.nombre, tarea: r.tarea, disparo: 'horario', cron: r.cron, timing: r.timing,
        zona_horaria: datos.zona_horaria, ...(eventos.length ? { horario_es: r.cron_es } : {}), prompt: render(r, 'horario') });
    }
    if (eventos.length) {
      out.push({ bot: r.bot, nombre: nombreConsulta(r), tarea: r.tarea, disparo: 'consulta',
        herramienta: 'eventos_nuevos', argumentos: { bot: r.bot, tarea: r.tarea }, franja: r.franja, zona_horaria: datos.zona_horaria,
        eventos, cuando: eventos.map((e) => EVENTOS[e]?.texto ?? e), timing: r.timing, prompt: render(r, 'consulta') });
    }
  }
  return out;
}

// ---------------------------------------------------------------- validación de rutinas.json

const CRON = /^\S+(\s+\S+){4}$/;

// Lo que tiene que cumplir cada routine de playbooks/rutinas.json. Tira un Error con el motivo.
export function validarRutinas(rutinas) {
  const conPedidos = new Map();
  const porTarea = new Set();
  for (const r of rutinas) {
    const id = `${r.bot}/${r.nombre}`;
    for (const k of ['bot', 'nombre', 'tarea', 'descripcion']) if (!r[k]) throw new Error(`Routine sin ${k}: ${JSON.stringify(r)}`);
    const eventos = r.eventos ?? [];
    if (!r.cron && !eventos.length) throw new Error(`La routine ${id} no tiene horario ni eventos`);
    if (r.cron && !CRON.test(r.cron)) throw new Error(`Cron inválido en ${id}: ${r.cron}`);
    if ('disparo' in r) throw new Error(`La routine ${id} usa «disparo»: ahora se dice con cron y eventos (docs/36)`);
    if (eventos.length) {
      if (!r.franja) throw new Error(`La routine ${id} tiene eventos y le falta la franja`);
      try { leerFranja(r.franja); } catch (e) { throw new Error(`Franja de ${id}: ${e.message}`); }
      for (const e of eventos) {
        if (!EVENTOS[e]) throw new Error(`Evento desconocido en ${id}: ${e}`);
        if (!EVENTOS[e].recibe(r.bot)) throw new Error(`El evento ${e} no le toca a ${r.bot} (${id})`);
      }
      if (new Set(eventos).size !== eventos.length) throw new Error(`Eventos repetidos en ${id}`);
      // eventos_nuevos busca la routine por bot y tarea.
      const tarea = `${r.bot}/${r.tarea}`;
      if (porTarea.has(tarea)) throw new Error(`Dos routines por evento con la misma tarea: ${tarea}`);
      porTarea.add(tarea);
    } else if (r.franja) {
      throw new Error(`La routine ${id} tiene franja sin eventos`);
    }
    if (r.cron && eventos.length && !['principal', 'respaldo'].includes(r.cron_es)) {
      throw new Error(`La routine ${id} tiene horario y eventos: cron_es tiene que decir si el horario es «principal» o «respaldo»`);
    }
    if (r.cron_es && !(r.cron && eventos.length)) throw new Error(`La routine ${id} tiene cron_es sin horario y eventos a la vez`);
    if (eventos.includes('pedidos')) {
      if (conPedidos.has(r.bot)) throw new Error(`El bot ${r.bot} tiene «pedidos» en dos routines: ${conPedidos.get(r.bot)} y ${r.nombre}`);
      conPedidos.set(r.bot, r.nombre);
    }
  }
  // Dos routines no pueden dar el mismo nombre en Grok (la de consulta lleva « · evento»).
  const nombres = new Set();
  for (const r of rutinas) {
    for (const n of [r.cron ? r.nombre : null, (r.eventos ?? []).length ? nombreConsulta(r) : null].filter(Boolean)) {
      const k = `${r.bot}/${n}`;
      if (nombres.has(k)) throw new Error(`Dos routines se llaman igual en Grok: ${k}`);
      nombres.add(k);
    }
  }
}
