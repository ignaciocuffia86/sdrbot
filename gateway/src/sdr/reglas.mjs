// Las reglas de los bots, por cliente (docs/36, migración 028): Biguá las escribe en el panel y los
// bots las leen con reglas_manual. Un documento por bot y tarea, en Markdown partido por «## »
// (como playbooks/), más dos especiales: el prompt de las routines y las routines (JSON).
// Un cliente sin reglas propias lee las publicadas desde el repo (sdr.playbook_*).

import { asOwner } from '../store.mjs';
import { GatewayError } from '../errors.mjs';
import { parseSecciones } from './playbooks.mjs';
import { BOTS } from './bots.mjs';

export const PLANTILLA = { bot: '*', tarea: 'rutina' };
export const RUTINAS = { bot: '*', tarea: 'rutinas' };
const NOMBRE = /^[a-z][a-z0-9_]{1,40}$/;
const invalido = (msg) => new GatewayError('invalid_request', msg, 400);

const esEspecial = (bot, tarea) => bot === '*' && (tarea === 'rutina' || tarea === 'rutinas');
const titulo = (bot, tarea) => (bot === '*' && tarea === '*' ? 'Común a todos los bots'
  : bot === '*' && tarea === 'rutina' ? 'Prompt de las routines'
    : bot === '*' && tarea === 'rutinas' ? 'Routines (JSON)'
      : tarea === '*' ? `${bot}: rol` : `${bot}: tarea «${tarea}»`);

// Revisa un documento antes de guardarlo: que se parta en secciones, o que las routines sean un JSON
// con lo que necesita cada una. Devuelve un resumen (secciones o routines).
export function validar(bot, tarea, contenido) {
  if (bot !== '*' && !NOMBRE.test(bot)) throw invalido(`Bot inválido: «${bot}».`);
  if (tarea !== '*' && !NOMBRE.test(tarea)) throw invalido(`Tarea inválida: «${tarea}».`);
  const texto = String(contenido ?? '').trim();
  if (!texto) throw invalido('El documento está vacío.');
  if (bot === '*' && tarea === 'rutina') {
    for (const k of ['{bot}', '{tarea}']) if (!texto.includes(k)) throw invalido(`El prompt de las routines tiene que tener ${k}.`);
    return { tipo: 'plantilla' };
  }
  if (bot === '*' && tarea === 'rutinas') {
    let rutinas;
    try { rutinas = JSON.parse(texto); } catch (e) { throw invalido(`Las routines no son un JSON válido: ${e.message}`); }
    if (!Array.isArray(rutinas) || !rutinas.length) throw invalido('Las routines son una lista con al menos una.');
    for (const r of rutinas) {
      for (const k of ['bot', 'nombre', 'tarea', 'cron', 'descripcion']) if (!r?.[k]) throw invalido(`Una routine sin ${k}: ${JSON.stringify(r)}`);
      if (String(r.cron).trim().split(/\s+/).length !== 5) throw invalido(`Cron inválido en ${r.bot}/${r.nombre}: ${r.cron}`);
      if (r.disparo && !['horario', 'webhook', 'horario_y_webhook'].includes(r.disparo)) throw invalido(`Disparo inválido en ${r.bot}/${r.nombre}.`);
    }
    return { tipo: 'rutinas', rutinas: rutinas.length };
  }
  let secciones;
  try { secciones = parseSecciones(texto, { bot, tarea }); } catch (e) { throw invalido(e.message); }
  if (!secciones.length) throw invalido('El documento no tiene secciones: cada una empieza con «## Título».');
  return { tipo: 'secciones', secciones: secciones.map((s) => s.titulo) };
}

// ---------------------------------------------------------------- lo que leen los bots (en su transacción)

// Las reglas propias del cliente, o null si no tiene. Con la versión (cambia con cada edición).
export async function delCliente(c, clientId) {
  const { rows } = await c.query(`select bot, tarea, contenido, version from sdr.regla_doc where client_id = $1`, [clientId]);
  if (!rows.length) return null;
  const { rows: [h] } = await c.query(`select coalesce(max(id), 0)::int as n from sdr.regla_doc_historial where client_id = $1`, [clientId]);
  const secciones = [];
  for (const r of rows.filter((x) => !esEspecial(x.bot, x.tarea))) {
    try { secciones.push(...parseSecciones(r.contenido, { bot: r.bot, tarea: r.tarea })); } catch { /* se validó al guardar */ }
  }
  const plantilla = rows.find((x) => x.bot === '*' && x.tarea === 'rutina')?.contenido ?? null;
  let rutinas = [];
  try { rutinas = JSON.parse(rows.find((x) => x.bot === '*' && x.tarea === 'rutinas')?.contenido ?? '[]'); } catch { rutinas = []; }
  return { version: `cliente-${h.n}`, secciones, plantilla, rutinas, docs: rows };
}

// ---------------------------------------------------------------- el panel (Biguá)

export async function listar(clientId, botsActivos = BOTS) {
  return asOwner(async (c) => {
    const { rows } = await c.query(
      `select bot, tarea, version, actualizado_por, actualizado_at, char_length(contenido) as largo
         from sdr.regla_doc where client_id = $1 order by (bot = '*') desc, bot, (tarea = '*') desc, tarea`, [clientId]);
    const tienen = new Set(rows.filter((r) => r.bot !== '*' && r.tarea === '*').map((r) => r.bot));
    return {
      docs: rows.map((r) => ({ ...r, titulo: titulo(r.bot, r.tarea) })),
      propias: rows.length > 0,
      faltan: rows.length ? botsActivos.filter((b) => !tienen.has(b)) : [],
      sin_rutinas: rows.length > 0 && !rows.some((r) => r.bot === '*' && r.tarea === 'rutinas'),
    };
  });
}

export async function ver(clientId, bot, tarea) {
  return asOwner(async (c) => {
    const { rows } = await c.query(`select * from sdr.regla_doc where client_id = $1 and bot = $2 and tarea = $3`, [clientId, bot, tarea]);
    const { rows: historial } = await c.query(
      `select id, version, por, nota, at, contenido is null as borrado from sdr.regla_doc_historial
        where client_id = $1 and bot = $2 and tarea = $3 order by id desc limit 20`, [clientId, bot, tarea]);
    return { bot, tarea, titulo: titulo(bot, tarea), doc: rows[0] ?? null, historial };
  });
}

// Guarda un documento (o lo borra con contenido null). Con simular, sólo valida y dice qué cambia.
export async function guardar(clientId, bot, tarea, contenido, { por, nota, simular = false } = {}) {
  const resumen = contenido === null ? { tipo: 'borrar' } : validar(bot, tarea, contenido);
  return asOwner(async (c) => {
    const { rows: [actual] } = await c.query(
      `select contenido, version from sdr.regla_doc where client_id = $1 and bot = $2 and tarea = $3 for update`, [clientId, bot, tarea]);
    const nuevo = contenido === null ? null : String(contenido).trim();
    const cambia = (actual?.contenido ?? null) !== nuevo;
    const out = { bot, tarea, titulo: titulo(bot, tarea), ...resumen, cambia, version_actual: actual?.version ?? null };
    if (simular || !cambia) return { ...out, simulado: Boolean(simular) };
    const version = (actual?.version ?? 0) + 1;
    if (nuevo === null) {
      await c.query(`delete from sdr.regla_doc where client_id = $1 and bot = $2 and tarea = $3`, [clientId, bot, tarea]);
    } else {
      await c.query(
        `insert into sdr.regla_doc (client_id, bot, tarea, contenido, version, actualizado_por, actualizado_at)
         values ($1, $2, $3, $4, $5, $6, now())
         on conflict (client_id, bot, tarea) do update set contenido = excluded.contenido, version = excluded.version,
           actualizado_por = excluded.actualizado_por, actualizado_at = now()`, [clientId, bot, tarea, nuevo, version, por ?? null]);
    }
    await c.query(
      `insert into sdr.regla_doc_historial (client_id, bot, tarea, version, contenido, por, nota) values ($1, $2, $3, $4, $5, $6, $7)`,
      [clientId, bot, tarea, version, nuevo, por ?? null, nota ?? null]);
    return { ...out, version };
  });
}

// Vuelve un documento a una versión del historial.
export async function restaurar(clientId, bot, tarea, historialId, { por, simular = false } = {}) {
  const { rows } = await asOwner((c) => c.query(
    `select contenido, version from sdr.regla_doc_historial where client_id = $1 and bot = $2 and tarea = $3 and id = $4`,
    [clientId, bot, tarea, historialId]));
  if (!rows.length) throw new GatewayError('not_found', 'No existe esa versión en el historial de este documento.', 404);
  return guardar(clientId, bot, tarea, rows[0].contenido, { por, nota: `Vuelta a la versión ${rows[0].version}`, simular });
}

// Copia las reglas publicadas (la versión del canal del cliente) como reglas propias del cliente,
// para empezar a editarlas. Sólo si todavía no tiene.
export async function sembrar(clientId, { por, simular = false } = {}) {
  return asOwner(async (c) => {
    const { rows: ya } = await c.query(`select count(*)::int as n from sdr.regla_doc where client_id = $1`, [clientId]);
    if (ya[0].n) throw new GatewayError('ya_tiene_reglas', 'El cliente ya tiene reglas propias: se editan de a una.', 409);
    const { rows: cfg } = await c.query(`select canal, version_fija from sdr.cliente_config where client_id = $1`, [clientId]);
    const version = cfg[0]?.version_fija ?? (await c.query(`select version from sdr.playbook_canal where canal = $1`,
      [cfg[0]?.canal ?? 'estable'])).rows[0]?.version;
    if (!version) throw new GatewayError('sin_reglas', 'No hay reglas publicadas para copiar.', 503);
    const { rows: secciones } = await c.query(
      `select bot, tarea, orden, titulo, resumen, contenido from sdr.playbook_seccion where version = $1 order by bot, tarea, orden`, [version]);
    const { rows: rutinas } = await c.query(
      `select bot, nombre, tarea, cron, timing, disparo, descripcion from sdr.playbook_rutina where version = $1 order by bot, nombre`, [version]);
    const docs = new Map();
    for (const s of secciones) {
      const k = `${s.bot}|${s.tarea}`;
      const md = s.bot === '*' && s.tarea === 'rutina' ? s.contenido
        : `## ${s.titulo}\n\n${s.resumen ? `> ${s.resumen}\n\n` : ''}${s.contenido}`;
      docs.set(k, docs.has(k) && !(s.bot === '*' && s.tarea === 'rutina') ? `${docs.get(k)}\n\n${md}` : md);
    }
    docs.set('*|rutinas', JSON.stringify(rutinas.map((r) => ({ bot: r.bot, nombre: r.nombre, tarea: r.tarea, cron: r.cron,
      ...(r.timing && r.timing !== 'flexible' ? { timing: r.timing } : {}), ...(r.disparo && r.disparo !== 'horario' ? { disparo: r.disparo } : {}),
      descripcion: r.descripcion })), null, 2));
    const lista = [...docs.entries()].map(([k, contenido]) => { const [bot, tarea] = k.split('|'); return { bot, tarea, contenido }; });
    if (simular) return { desde: version, docs: lista.map(({ bot, tarea }) => ({ bot, tarea, titulo: titulo(bot, tarea) })), simulado: true };
    for (const d of lista) {
      await c.query(
        `insert into sdr.regla_doc (client_id, bot, tarea, contenido, version, actualizado_por) values ($1, $2, $3, $4, 1, $5)`,
        [clientId, d.bot, d.tarea, d.contenido, por ?? null]);
      await c.query(
        `insert into sdr.regla_doc_historial (client_id, bot, tarea, version, contenido, por, nota) values ($1, $2, $3, 1, $4, $5, $6)`,
        [clientId, d.bot, d.tarea, d.contenido, por ?? null, `Copiadas de la versión ${version}`]);
    }
    return { desde: version, docs: lista.map(({ bot, tarea }) => ({ bot, tarea, titulo: titulo(bot, tarea) })) };
  });
}
