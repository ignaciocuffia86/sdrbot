// Panel /admin del gateway de correo. Sin dependencias ni compilación.
// Todo lo que viene del servidor se inserta como texto (textContent), nunca como HTML.

'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const main = $('#main');
const dlg = $('#dlg');
const dlgForm = $('#dlg-form');
let me = null;

// ---------------------------------------------------------------- utilidades

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

async function api(method, path, body) {
  const res = await fetch(`/admin/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: { 'x-mailgw-admin': '1', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* sin cuerpo */ }
  if (!res.ok || !json?.ok) {
    const err = new ApiError(res.status, json?.error?.code ?? 'error', json?.error?.message ?? `Error ${res.status}`);
    if (res.status === 401 && path !== '/login' && path !== '/activate' && path !== '/me/password') {
      me = null;
      renderLogin(err.message);
    }
    throw err;
  }
  return json.data;
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}

const fmtDate = (v) => (v ? new Date(v).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const enc = encodeURIComponent;

function statusBadge(s) {
  const map = { active: ['activo', 'b-ok'], paused: ['pausado', 'b-mute'], auth_error: ['bloqueado: contraseña', 'b-err'] };
  const [label, cls] = map[s] ?? [s, 'b-mute'];
  return h('span', { class: `badge ${cls}` }, label);
}

// Ejecuta una acción de un botón: lo deshabilita mientras corre y muestra el error.
async function busy(btn, fn, errEl) {
  btn.disabled = true;
  if (errEl) errEl.textContent = '';
  try { return await fn(); } catch (e) {
    if (errEl) errEl.textContent = e.message; else toast(e.message);
    return undefined;
  } finally { btn.disabled = false; }
}

// ---------------------------------------------------------------- diálogo

function openDialog(title, body, { submit, submitLabel = 'Guardar', danger = false, cancelLabel = 'Cancelar' } = {}) {
  const err = h('p', { class: 'err', role: 'alert' });
  const ok = submit ? h('button', { type: 'submit', class: danger ? 'danger' : 'primary', value: 'ok' }, submitLabel) : null;
  dlgForm.oninput = null;
  dlgForm.replaceChildren(
    h('h2', {}, title),
    body,
    err,
    h('div', { class: 'dlg-actions' },
      h('button', { type: 'button', onclick: () => dlg.close() }, submit ? cancelLabel : 'Cerrar'),
      ok),
  );
  dlgForm.onsubmit = submit ? async (ev) => {
    ev.preventDefault();
    const done = await busy(ok, () => submit(new FormData(dlgForm)), err);
    if (done !== undefined && done !== false) dlg.close();
  } : null;
  dlg.showModal();
  const first = dlgForm.querySelector('input:not([type=hidden]), select');
  if (first) first.focus();
}

// Muestra un secreto que no se vuelve a ver.
function showSecret(title, value, explanation) {
  const input = h('input', { readonly: true, value });
  openDialog(title, h('div', {},
    h('p', {}, explanation),
    h('div', { class: 'secret' }, input,
      h('button', { type: 'button', onclick: async () => {
        try { await navigator.clipboard.writeText(value); toast('Copiado.'); } catch { input.select(); }
      } }, 'Copiar')),
    h('p', { class: 'note' }, 'Se muestra una sola vez: la base guarda sólo el hash. Si se pierde, hay que generar otro.')));
  input.select();
}

const activationLink = (token) => `${location.origin}/admin#activar=${token}`;

// La ayuda de un campo: queda a la vista la primera oración; el resto se abre con «?» (y aparece
// entero al pasar el mouse). Así una pantalla con muchos campos se lee de corrido.
function field(label, input, hint) {
  const m = typeof hint === 'string' ? /^(.{20,}?\.)\s+(?=[A-ZÁÉÍÓÚÑ«¿])/s.exec(hint) : null;
  if (!m) return h('div', {}, h('label', {}, label), input, hint ? h('div', { class: 'small muted' }, hint) : null);
  const resto = h('div', { class: 'small ayuda-mas', hidden: true }, hint.slice(m[0].length));
  const btn = h('button', { type: 'button', class: 'ayuda-btn', title: hint, 'aria-label': 'Más ayuda', 'aria-expanded': 'false',
    onclick: () => { resto.hidden = !resto.hidden; btn.setAttribute('aria-expanded', String(!resto.hidden)); } }, '?');
  return h('div', {}, h('div', { class: 'campo-cab' }, h('label', {}, label), btn), input, h('div', { class: 'small muted' }, m[1]), resto);
}

// Los campos marcados «opcional» (ajustes.mjs) van plegados en «Más opciones», abiertos si alguno
// ya tiene valor o espera una definición: lo que hace falta para activar queda primero.
const conValor = (v) => !(v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && !v.length));
function partirOpcionales(campos, valorDe, armar, abrir = () => false) {
  const op = campos.filter((c) => c.opcional);
  if (!op.length) return campos.map(armar);
  return [...campos.filter((c) => !c.opcional).map(armar),
    h('details', { class: 'mas-opciones', open: op.some((c) => conValor(valorDe(c)) || abrir(c)) || null },
      h('summary', {}, `Más opciones (${op.length})`, h('span', { class: 'small muted' }, ` · ${op.map((c) => c.titulo).join(', ')}`)),
      op.map(armar))];
}

// ---------------------------------------------------------------- sesión

function renderShell() {
  const logged = Boolean(me);
  $('#nav').hidden = !logged || me.role !== 'bigua_admin';
  $('#who').hidden = !logged;
  if (logged) $('#who-name').textContent = `${me.name} · ${me.role === 'bigua_admin' ? 'Biguá' : me.client_id}`;
}

function renderLogin(message) {
  me = null;
  renderShell();
  const err = h('p', { class: 'err', role: 'alert' }, message ?? '');
  const btn = h('button', { type: 'submit', class: 'primary' }, 'Ingresar');
  const form = h('form', { class: 'card narrow' },
    h('h1', {}, 'Ingresar'),
    h('p', { class: 'sub' }, 'Panel del SDR Bot.'),
    field('Email', h('input', { name: 'email', type: 'email', autocomplete: 'username', required: true })),
    field('Contraseña', h('input', { name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
    err,
    h('div', { class: 'row' }, btn));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(form);
    const r = await busy(btn, () => api('POST', '/login', { email: fd.get('email'), password: fd.get('password') }), err);
    if (r) { me = r.me; route(); }
  });
  main.replaceChildren(form);
  $('input', form).focus();
}

function renderActivate(token) {
  me = null;
  renderShell();
  const err = h('p', { class: 'err', role: 'alert' });
  const btn = h('button', { type: 'submit', class: 'primary' }, 'Activar cuenta');
  const form = h('form', { class: 'card narrow' },
    h('h1', {}, 'Elegí tu contraseña'),
    h('p', { class: 'sub' }, 'Mínimo 12 caracteres. Con esto queda activada tu cuenta del panel.'),
    field('Contraseña nueva', h('input', { name: 'p1', type: 'password', autocomplete: 'new-password', required: true, minlength: 12 })),
    field('Repetirla', h('input', { name: 'p2', type: 'password', autocomplete: 'new-password', required: true, minlength: 12 })),
    err,
    h('div', { class: 'row' }, btn));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(form);
    if (fd.get('p1') !== fd.get('p2')) { err.textContent = 'Las contraseñas no coinciden.'; return; }
    const r = await busy(btn, () => api('POST', '/activate', { token, password: fd.get('p1') }), err);
    if (r) {
      history.replaceState(null, '', '/admin#/');
      renderLogin();
      toast(`Cuenta ${r.email} activada. Ya podés ingresar.`);
    }
  });
  main.replaceChildren(form);
  $('input', form).focus();
}

$('#btn-logout').addEventListener('click', async () => {
  try { await api('POST', '/logout'); } catch { /* igual se sale */ }
  me = null;
  history.replaceState(null, '', '/admin#/');
  renderLogin();
});

$('#btn-password').addEventListener('click', () => {
  openDialog('Cambiar contraseña', h('div', {},
    field('Contraseña actual', h('input', { name: 'current', type: 'password', autocomplete: 'current-password', required: true })),
    field('Contraseña nueva', h('input', { name: 'next', type: 'password', autocomplete: 'new-password', required: true, minlength: 12 }),
      'Mínimo 12 caracteres.')), {
    submit: async (fd) => {
      await api('POST', '/me/password', { current: fd.get('current'), next: fd.get('next') });
      toast('Contraseña cambiada.');
      return true;
    },
  });
});

// Las conexiones de Claude con el MCP del panel (docs/24 §3.4): cada una es un cliente OAuth que
// autorizó una persona. Se ven y se desconectan acá; un operador de Biguá ve las de todos.
async function conexionesDialog() {
  const { conexiones } = await api('GET', '/me/conexiones');
  const bigua = me.role === 'bigua_admin';
  const lista = conexiones.length
    ? h('table', {}, h('thead', {}, h('tr', {},
      h('th', {}, 'Cliente'), bigua ? h('th', {}, 'Usuario') : null, h('th', {}, 'Conectada'), h('th', {}, 'Último uso'), h('th', {}, ''))),
    h('tbody', {}, conexiones.map((x) => h('tr', {},
      h('td', {}, x.cliente_oauth), bigua ? h('td', { class: 'small' }, x.email, x.client_id ? h('span', { class: 'muted' }, ` · ${x.client_id}`) : null) : null,
      h('td', { class: 'small' }, fmtDate(x.creada_at)), h('td', { class: 'small' }, fmtDate(x.usada_at)),
      h('td', {}, h('button', { type: 'button', class: 'danger', onclick: async (ev) => {
        await busy(ev.currentTarget, async () => {
          await api('POST', `/me/conexiones/${enc(x.id)}/revocar`);
          toast('Conexión desconectada.');
          dlg.close();
          await conexionesDialog();
        });
      } }, 'Desconectar'))))))
    : h('p', { class: 'muted' }, 'No hay conexiones activas.');
  openDialog('Conexiones con Claude', h('div', {},
    h('p', {}, 'Para gestionar el SDR desde Claude, agregá un conector con ', h('span', { class: 'mono' }, `${location.origin}/mcp/panel`),
      ' y entrá con tu usuario del panel.'),
    lista,
    h('p', { class: 'small muted' }, 'Si Claude muestra el conector conectado pero sin herramientas: Desconectar y Conectar en la tarjeta del conector.')));
}

$('#btn-conexiones').addEventListener('click', () => { conexionesDialog().catch((e) => toast(e.message)); });

// ---------------------------------------------------------------- clientes

async function renderClients() {
  const { clients } = await api('GET', '/clients');
  if (me.role !== 'bigua_admin') { location.hash = `#/c/${enc(me.client_id)}`; return; }
  const list = clients.length
    ? h('div', { class: 'grid' }, clients.map((c) => h('a', { class: 'card client-card', href: `#/c/${enc(c.id)}` },
      h('strong', {}, c.name), h('div', { class: 'mono muted' }, c.id),
      h('div', { class: 'small muted' }, `${c.mailboxes} buzón(es) · ${c.users} usuario(s)`))))
    : h('div', { class: 'card empty' }, 'Todavía no hay clientes.');
  main.replaceChildren(
    h('div', { class: 'row spread' },
      h('div', {}, h('h1', {}, 'Clientes'), h('p', { class: 'sub' }, 'Cada cliente tiene sus buzones, sus usuarios y sus tokens; nada se cruza entre clientes.')),
      h('button', { class: 'primary', onclick: newClientDialog }, 'Nuevo cliente')),
    await tableroCard(),
    list);
}

// Lo que pide atención hoy en todos los clientes (docs/38, G1): lo mismo que tablero en Claude.
const DESTINO_ATENCION = { aprobaciones: 'aprobaciones', correo_sin_atender: 'prospectos', linkedin_sin_atender: 'prospectos',
  bots_con_error: 'actividad', bots_sin_correr: 'actividad', buzones: 'canales', dominios: 'canales', campana_lista: 'campanas',
  campana_trabada: 'campanas', campana_quieta: 'campanas', no_contactar_sync: 'canales', pedidos_escalados: 'actividad' };
async function tableroCard() {
  let t;
  try { t = await api('GET', '/tablero'); } catch (e) { return h('p', { class: 'err' }, e.message); }
  if (!t.clientes.length) return h('section', { class: 'card' }, h('h2', { class: 'first' }, 'Para hoy'), h('p', { class: 'muted' }, 'Nada pide atención.'));
  return h('section', { class: 'card' }, h('h2', { class: 'first' }, 'Para hoy'),
    t.clientes.map((c) => h('div', { class: 'stack-sm' },
      h('strong', {}, h('a', { href: `#/c/${enc(c.cliente)}` }, c.nombre)),
      h('ul', { class: 'avisos' }, c.atencion.map((a) => h('li', {},
        h('span', {}, a.detalle),
        h('a', { class: 'small', href: `#/c/${enc(c.cliente)}/${DESTINO_ATENCION[a.que] ?? 'resumen'}` }, 'Ver')))))),
    t.sin_novedades.length ? h('p', { class: 'small muted' }, `Sin novedades: ${t.sin_novedades.join(', ')}.`) : null);
}

function newClientDialog() {
  openDialog('Nuevo cliente', h('div', {},
    field('Nombre', h('input', { name: 'name', required: true, maxlength: 120, placeholder: 'BairesQA' })),
    field('Identificador', h('input', { name: 'id', required: true, pattern: '[a-z0-9][a-z0-9\\-]{1,40}', placeholder: 'bairesqa' }),
      'Minúsculas, números y guiones. No se puede cambiar después.')), {
    submit: async (fd) => {
      const { client } = await api('POST', '/clients', { id: fd.get('id'), name: fd.get('name') });
      location.hash = `#/c/${enc(client.id)}/alta`;
      return true;
    },
  });
}

// ---------------------------------------------------------------- un cliente

// La ficha de un cliente (docs/21 §3): Resumen, Empresa, Canales y Actividad; Administración
// aparte, sólo para Biguá. Las direcciones de las pestañas viejas llevan a su lugar nuevo.
const VIEJAS = { sdr: ['empresa'], buzones: ['canales'], dominios: ['canales'], usuarios: ['admin', 'usuarios'], tokens: ['admin', 'tokens'] };
const TABS = [['resumen', 'Resumen'], ['aprobaciones', 'Aprobaciones'], ['campanas', 'Campañas'], ['prospectos', 'Prospectos'], ['empresa', 'Empresa'],
  ['canales', 'Canales'], ['actividad', 'Actividad']];

// La pestaña Campañas la ven también los clientes desde que las reglas leen la campaña (docs/21
// §7.2, paso 5). Qué puede tocar cada uno lo decide el gateway (ajustes.mjs).
const CAMPANAS_PARA_CLIENTES = true;

async function renderClient(clientId, tab, sub, resto = []) {
  if (VIEJAS[tab]) [tab, sub = sub] = VIEJAS[tab];
  const data = await api('GET', `/clients/${enc(clientId)}`);
  const bigua = data.can_manage_access;
  const tabs = TABS.filter(([k]) => k !== 'campanas' || bigua || CAMPANAS_PARA_CLIENTES);
  if (!tabs.some(([k]) => k === tab) && !(bigua && (tab === 'admin' || tab === 'alta'))) tab = 'resumen';
  const base = `#/c/${enc(clientId)}`;
  const body = h('div');
  main.replaceChildren(
    ...(bigua ? [h('a', { href: '#/', class: 'small' }, '← Clientes')] : []),
    h('h1', {}, data.client.name),
    h('p', { class: 'sub mono' }, data.client.id),
    h('nav', { class: 'tabs' },
      tabs.map(([k, label]) => h('a', { href: `${base}/${k}`, class: k === tab ? 'on' : '' }, label)),
      bigua ? h('a', { href: `${base}/alta`, class: `gear${tab === 'alta' ? ' on' : ''}` }, 'Alta') : null,
      bigua ? h('a', { href: `${base}/admin`, class: tab === 'admin' ? 'on' : '' }, '⚙ Administración') : null),
    body);
  const v = { clientId, data, bigua, base, reload: () => renderClient(clientId, tab, sub, resto) };
  if (tab === 'resumen') body.append(await resumenView(v));
  if (tab === 'aprobaciones') body.append(await aprobacionesView(v));
  if (tab === 'campanas') {
    body.append(await (!sub ? campanasView(v) : resto[0] === 'asistente' ? campanaAsistenteView(v, sub, resto[1]) : campanaView(v, sub)));
  }
  if (tab === 'prospectos') {
    body.append(await (sub === 'p' ? prospectoView(v, resto[0]) : sub === 'cuenta' ? cuentaView(v, resto[0])
      : prospectosView(v, sub === 'campana' ? resto[0] : undefined)));
  }
  if (tab === 'alta') body.append(await altaView(v, sub));
  if (tab === 'empresa') body.append(await empresaView(v));
  if (tab === 'canales') body.append(await canalesView(v));
  if (tab === 'actividad') body.append(await monitorView(clientId));
  if (tab === 'admin') body.append(await adminView(v, sub));
}

// ----- aprobaciones (docs/24 §5): los mensajes que los bots quieren mandar. El cliente los decide si
// Biguá lo habilitó (Administración → Operación); si no, los ve y los decide Biguá en el chat.

const TIPO_APROBACION = {
  calibracion_mail: 'Primer contacto', respuesta_positivo: 'Respuesta a un positivo',
  otro: 'Otra',
};
const QUIEN_APRUEBA = {
  bigua: 'Los mensajes los aprueba Biguá en el chat del orquestador. Acá los ves.',
  cliente_y_bigua: 'Los mensajes los podés aprobar vos o Biguá: vale la primera decisión.',
  cliente: 'Los mensajes los aprobás vos. Biguá sólo puede frenarlos.',
};

function contenidoAprobacion(k) {
  const fila = (t, v) => (v ? h('div', {}, h('span', { class: 'small muted' }, `${t}: `), v) : null);
  return h('div', {},
    fila('Canal', k.canal), fila('Desde', k.buzon), fila('Para', k.destinatario),
    fila('Copia', Array.isArray(k.cc) && k.cc.length ? `${k.cc.join(', ')} (se le deriva el interesado)` : null), fila('Asunto', k.asunto),
    k.texto ? h('pre', { class: 'mensaje' }, k.texto) : null,
    k.linkedin ? h('div', {}, h('div', { class: 'small muted' }, 'LinkedIn'),
      h('pre', { class: 'mensaje' }, `Nota: ${k.linkedin.nota}\n\n1) ${k.linkedin.mensaje1}\n\n2) ${k.linkedin.mensaje2}`)) : null,
    k.contexto ? h('details', {}, h('summary', { class: 'small' }, 'Contexto'), h('pre', { class: 'mensaje small' }, k.contexto)) : null);
}

function decidirDialog(v, a, decision) {
  const k = a.contenido ?? {};
  const aprobar = decision === 'aprobada';
  const campos = aprobar ? [
    k.asunto !== undefined ? field('Asunto', h('input', { name: 'asunto', value: k.asunto ?? '', maxlength: 500 })) : null,
    k.texto !== undefined ? field('Texto', h('textarea', { name: 'texto', rows: 10, maxlength: 20000 }, k.texto ?? '')) : null,
    k.destinatario ? h('p', { class: 'small muted' }, `Va a ${k.destinatario}. El destinatario no se cambia desde acá: si no es la persona, rechazalo con una nota.`) : null,
    Array.isArray(k.cc) && k.cc.length ? h('p', { class: 'small muted' }, `Va con copia a ${k.cc.join(', ')}: desde ahí la conversación sigue con esa persona. La copia no se cambia desde acá: si no es la correcta, rechazalo con una nota.`) : null,
  ] : [];
  openDialog(aprobar ? 'Aprobar el mensaje' : 'Rechazar el mensaje', h('div', {},
    ...campos,
    field(aprobar ? 'Nota (opcional)' : 'Por qué se rechaza', h('textarea', { name: 'nota', rows: 3, maxlength: 2000, required: !aprobar }))), {
    submitLabel: aprobar ? 'Aprobar' : 'Rechazar', danger: !aprobar,
    submit: async (fd) => {
      const body = { decision, confirmar: true };
      const nota = String(fd.get('nota') ?? '').trim();
      if (nota) body.nota = nota;
      if (aprobar) {
        for (const c of ['asunto', 'texto']) {
          const x = fd.get(c);
          if (x !== null && String(x) !== String(k[c] ?? '')) body[c] = String(x);
        }
      }
      await api('POST', `/clients/${enc(v.clientId)}/aprobaciones/${enc(a.id)}/decidir`, body);
      toast(aprobar ? 'Aprobado. El bot lo manda en su próxima pasada.' : 'Rechazado.');
      v.reload();
      return true;
    },
  });
}

async function aprobacionesView(v) {
  const { aprueba, aprobaciones } = await api('GET', `/clients/${enc(v.clientId)}/aprobaciones`);
  const lista = aprobaciones.length ? aprobaciones.map((a) => h('div', { class: 'card' },
    h('div', { class: 'row spread' },
      h('div', {}, h('strong', {}, TIPO_APROBACION[a.tipo] ?? a.tipo),
        h('div', { class: 'small muted' }, [a.prospecto_nombre, a.cuenta].filter(Boolean).join(' · ') || '—',
          ` · pidió ${a.pedida_por} · ${fmtDate(a.creado_at)}`)),
      h('div', { class: 'row' },
        a.puede?.rechazar ? h('button', { type: 'button', onclick: () => decidirDialog(v, a, 'rechazada') }, 'Rechazar') : null,
        a.puede?.aprobar ? h('button', { type: 'button', class: 'primary', onclick: () => decidirDialog(v, a, 'aprobada') }, 'Aprobar') : null)),
    contenidoAprobacion(a.contenido ?? {}),
    a.puede && !a.puede.aprobar && a.puede.motivo ? h('p', { class: 'small muted' }, a.puede.motivo) : null))
    : [h('div', { class: 'card empty' }, 'No hay aprobaciones pendientes.')];
  return h('div', {}, h('p', { class: 'sub' }, QUIEN_APRUEBA[aprueba] ?? ''), ...lista);
}

// ----- prospectos (docs/38, G1 y G2): los leads del cliente con su embudo, cada persona con lo que
// le mandamos y lo que contestó, y cada cuenta con sus personas. Se suma una persona suelta, se
// corrige y se cambia su estado o el de su cuenta, siempre con vista previa: el primer clic muestra
// qué cambia y qué se frena; el segundo confirma. Lo que escribió un prospecto se muestra como texto,
// nunca como HTML.

const ESTADO_PROSPECTO = {
  investigado: ['Investigado', 'b-mute'], en_contacto: ['En contacto', 'b-mute'], sin_respuesta: ['Sin respuesta', 'b-mute'],
  respondio: ['Respondió', 'b-warn'], positivo: ['Positivo', 'b-ok'], derivo: ['Derivó', 'b-ok'], negativo: ['Negativo', 'b-mute'],
  en_pausa: ['En pausa', 'b-mute'], baja: ['Baja', 'b-err'], descartado: ['Descartado', 'b-mute'],
};
const estadoProspecto = (e) => { const [t, c] = ESTADO_PROSPECTO[e] ?? [e, 'b-mute']; return h('span', { class: `badge ${c}` }, t); };
const CANAL = { mail: 'Mail', linkedin: 'LinkedIn' };
const CLASIFICADA = { positivo: 'positiva', pregunta: 'pregunta', objecion: 'objeción', mas_adelante: 'más adelante', derivo: 'derivó',
  no_interesa: 'no le interesa', baja: 'pidió la baja', fuera_de_oficina: 'fuera de oficina', rebote: 'rebote', otro: 'otra' };
// Los filtros de la lista, por cliente, mientras dure la sesión del panel.
const filtrosProspectos = new Map();

async function prospectosView(v, campanaDeLaRuta) {
  const { clientId } = v;
  const base = v.base;
  const previos = filtrosProspectos.get(clientId) ?? {};
  const f = campanaDeLaRuta ? { campana: campanaDeLaRuta } : { ...previos };
  filtrosProspectos.set(clientId, f);
  const { campanas } = await api('GET', `/clients/${enc(clientId)}/sdr/campanas`);
  const resultado = h('div', { class: 'stack' });
  const sel = (name, opciones, valor) => h('select', { name },
    opciones.map(([v, t]) => h('option', { value: v, ...(String(valor ?? '') === v ? { selected: true } : {}) }, t)));
  const form = h('form', { class: 'card row filtros', onsubmit: (ev) => { ev.preventDefault(); leerFiltros(); cargar(1); } },
    sel('campana', [['', 'Todas las campañas'], ...campanas.filter((k) => k.estado !== 'borrador').map((k) => [k.id, k.nombre])], f.campana),
    sel('estado', [['', 'Todos los estados'], ...Object.entries(ESTADO_PROSPECTO).map(([k, [t]]) => [k, t])], f.estado),
    sel('canal', [['', 'Todos los canales'], ['mail', 'Mail'], ['linkedin', 'LinkedIn']], f.canal),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'sin_atender', ...(f.sin_atender ? { checked: true } : {}) }),
      ' Respondieron y nadie atendió'),
    h('input', { name: 'texto', type: 'search', maxlength: 120, placeholder: 'Nombre, mail, cargo, empresa', value: f.texto ?? '' }),
    h('button', { type: 'submit', class: 'primary' }, 'Buscar'));
  function leerFiltros() {
    const fd = new FormData(form);
    for (const k of ['campana', 'estado', 'canal', 'texto']) {
      const val = String(fd.get(k) ?? '').trim();
      if (val) f[k] = val; else delete f[k];
    }
    if (fd.get('sin_atender')) f.sin_atender = true; else delete f.sin_atender;
  }
  async function cargar(pagina) {
    resultado.replaceChildren(h('p', { class: 'muted' }, 'Cargando…'));
    try {
      const r = await api('POST', `/clients/${enc(clientId)}/sdr/prospectos`, { ...f, pagina });
      resultado.replaceChildren(...listaProspectos(r, base, (estado) => {
        if (f.estado === estado) delete f.estado; else f.estado = estado;
        form.elements.estado.value = f.estado ?? '';
        cargar(1);
      }, cargar));
    } catch (e) {
      resultado.replaceChildren(h('p', { class: 'err' }, e.message));
    }
  }
  await cargar(1);
  return h('div', { class: 'stack' },
    h('div', { class: 'row spread' },
      h('p', { class: 'sub' }, 'Cada persona que el SDR investigó o contactó, con su estado. Desde Claude: prospectos_listar, prospecto_ver y prospecto_agregar.'),
      h('button', { type: 'button', onclick: () => sumarPersona(v, campanas) }, 'Sumar una persona')),
    form, resultado);
}

function listaProspectos(r, base, porEstado, cargar) {
  const embudo = h('div', { class: 'stats' }, r.embudo.map((e) => h('button', { type: 'button', class: 'stat stat-boton',
    title: 'Filtrar por este estado', onclick: () => porEstado(e.estado) }, h('strong', {}, String(e.n)), h('span', {}, e.titulo))));
  if (!r.prospectos.length) return [r.embudo.length ? embudo : null, h('div', { class: 'card empty' }, 'No hay personas con estos filtros.')];
  const tabla = h('table', {},
    h('thead', {}, h('tr', {}, ['Persona', 'Cuenta', 'Campaña', 'Estado', 'Canal', 'Última interacción'].map((x) => h('th', {}, x)))),
    h('tbody', {}, r.prospectos.map((p) => h('tr', {},
      h('td', {}, h('a', { href: `${base}/prospectos/p/${p.id}` }, p.nombre ?? '—'), p.cargo ? h('div', { class: 'small muted' }, p.cargo) : null),
      h('td', {}, p.cuenta_id ? h('a', { href: `${base}/prospectos/cuenta/${p.cuenta_id}` }, p.cuenta ?? p.dominio ?? '—') : '—'),
      h('td', { class: 'small' }, p.campana_nombre ?? '—'),
      h('td', {}, estadoProspecto(p.estado), p.sin_atender ? h('div', {}, h('span', { class: 'badge b-err' }, 'sin atender')) : null),
      h('td', { class: 'small' }, CANAL[p.canal_activo] ?? '—'),
      h('td', { class: 'small' }, fmtDate(p.ultima_interaccion_at))))));
  const desde = (r.pagina - 1) * r.por_pagina + 1;
  const pie = h('div', { class: 'row spread small muted' },
    h('span', {}, `${desde}–${desde + r.prospectos.length - 1} de ${r.total}`),
    h('div', { class: 'row' },
      r.pagina > 1 ? h('button', { type: 'button', onclick: () => cargar(r.pagina - 1) }, 'Anterior') : null,
      r.hay_mas ? h('button', { type: 'button', onclick: () => cargar(r.pagina + 1) }, 'Siguiente') : null));
  return [embudo, h('div', { class: 'card' }, tabla, pie)];
}

// Lo que escribió otra persona: texto, marcado como suyo.
// Una línea de la historia: los cambios a mano dicen quién y qué.
const queEvento = (e) => (e.tipo === 'operador.cambio'
  ? `${e.datos?.por ?? 'Una persona'}: ${e.datos?.que ?? 'cambio a mano'}${e.datos?.motivo ? ` (${e.datos.motivo})` : ''}` : e.tipo);
const textoDeTercero = (t) => (t ? h('pre', { class: 'nota' }, t) : h('p', { class: 'small muted' }, 'Sin el texto.'));

// Un cambio con vista previa: el primer clic la pide (previa: true) y la muestra; el segundo confirma
// con lo que devolvió (la huella, en los cambios de estado). Si se toca un campo, vuelve a pedirla.
function dialogoConPrevia(titulo, campos, { pedir, mostrar, listo, etiqueta = 'Ver qué cambia', confirmar = 'Confirmar', danger = false }) {
  const previa = h('div', { class: 'stack-sm' });
  let ultima = null;
  const boton = () => dlgForm.querySelector('button[type=submit]');
  openDialog(titulo, h('div', { class: 'stack' }, campos, previa), {
    submitLabel: etiqueta, danger,
    submit: async (fd) => {
      if (!ultima) {
        ultima = await pedir(fd, null);
        previa.replaceChildren(h('div', { class: 'card bloque' }, h('strong', {}, 'Vista previa: todavía no cambió nada.'), ...mostrar(ultima)));
        boton().textContent = confirmar;
        return false;
      }
      listo(await pedir(fd, ultima));
      return true;
    },
  });
  dlgForm.oninput = () => {
    if (!ultima) return;
    ultima = null;
    previa.replaceChildren();
    boton().textContent = etiqueta;
  };
}
const lineas = (titulo, items) => (items?.length ? [h('div', { class: 'small muted' }, titulo), h('ul', {}, items.map((x) => h('li', {}, x)))] : []);
const valorDe = (fd, k) => { const v = String(fd.get(k) ?? '').trim(); return v || null; };
const TITULO_ACCION = { descartar: 'Descartar', pausar: 'Pausar', reanudar: 'Reanudar', positivo: 'Marcar positivo', derivo: 'Marcar «derivó»', reabrir: 'Reabrir' };
const AYUDA_ACCION = {
  descartar: 'No se le escribe más: sus textos sin enviar se descartan, sus aprobaciones pendientes se cierran y LinkedIn se frena.',
  pausar: 'No le sale nada por ningún canal hasta reanudarla. Sus textos quedan guardados; LinkedIn se frena.',
  reanudar: 'Vuelve al estado que tenía antes de la pausa y sigue la secuencia.',
  positivo: 'Está interesado (una reunión también se marca así). Su secuencia se corta y el orquestador lo sigue.',
  derivo: 'Derivó a otra persona. Su secuencia se corta.',
};
const AYUDA_CUENTA = {
  pausar: 'No se le escribe a nadie de esta empresa hasta reabrirla: sus personas en la secuencia quedan en pausa.',
  descartar: 'No va: sus personas que seguían en la secuencia quedan descartadas, con sus textos y aprobaciones cerrados.',
  reabrir: 'Vuelven las personas que se pausaron o se descartaron con la cuenta.',
};
const estadoTexto = (e) => ESTADO_PROSPECTO[e]?.[0] ?? e;
const estadoCuenta = (e) => ESTADO_CUENTA[e] ?? e ?? '—';

function cambiarEstadoPersona(v, p, accion) {
  const motivo = h('textarea', { name: 'motivo', required: true, maxlength: 300, rows: 2,
    placeholder: accion === 'positivo' ? 'Por ejemplo: reunión el martes' : 'Por qué: queda en su historia y lo leen los bots' });
  dialogoConPrevia(`${TITULO_ACCION[accion]}: ${p.nombre ?? ''}`, h('div', { class: 'stack' },
    h('p', { class: 'small' }, AYUDA_ACCION[accion]),
    field('Motivo', motivo),
    accion === 'descartar' && p.email ? h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'no_contactar' }),
      ` Sumar ${p.email} a No contactar`) : null), {
    danger: accion === 'descartar',
    pedir: (fd, previa) => api('POST', `/clients/${enc(v.clientId)}/sdr/prospectos/${enc(p.id)}/estado`, {
      accion, motivo: valorDe(fd, 'motivo') ?? '', ...(fd.get('no_contactar') ? { no_contactar: true } : {}),
      ...(previa ? { huella: previa.huella } : { previa: true }) }),
    mostrar: (r) => [h('div', {}, `${estadoTexto(r.antes)} → ${estadoTexto(r.despues)}`), ...lineas('Se frena:', r.efectos),
      ...lineas('Además:', [...(r.avisos ?? []), r.no_contactar].filter(Boolean))],
    listo: (r) => { toast(`${p.nombre ?? 'La persona'} quedó ${estadoTexto(r.despues).toLowerCase()}.`); v.reload(); },
  });
}

function editarPersona(v, p) {
  const campo = (name, label, valor, extra = {}) => field(label, h('input', { name, value: valor ?? '', ...extra }));
  dialogoConPrevia(`Corregir: ${p.nombre ?? ''}`, h('div', { class: 'stack' },
    campo('nombre', 'Nombre', p.nombre, { required: true, maxlength: 120 }),
    campo('cargo', 'Cargo', p.cargo, { maxlength: 120 }),
    campo('email', 'Mail', p.email, { type: 'email', maxlength: 254 }),
    campo('linkedin_url', 'LinkedIn', p.linkedin_url, { maxlength: 300, placeholder: 'linkedin.com/in/…' }),
    field('Nota', h('textarea', { name: 'nota', maxlength: 1000, rows: 2 }, p.eleccion?.nota_operador ?? ''), 'Por qué está: la leen los bots.')), {
    etiqueta: 'Ver los cambios',
    pedir: (fd, previa) => {
      const antes = { nombre: p.nombre, cargo: p.cargo, email: p.email, linkedin_url: p.linkedin_url, nota: p.eleccion?.nota_operador };
      const body = {};
      for (const k of Object.keys(antes)) if (valorDe(fd, k) !== (antes[k] ?? null)) body[k] = valorDe(fd, k);
      if (!Object.keys(body).length) throw new Error('No cambiaste nada.');
      return api('PUT', `/clients/${enc(v.clientId)}/sdr/prospectos/${enc(p.id)}`, previa ? body : { ...body, previa: true });
    },
    mostrar: (r) => (r.cambios.length ? r.cambios.map((x) => h('div', { class: 'small' }, `${x.campo}: ${x.antes ?? '—'} → ${x.despues ?? '—'}`))
      : [h('p', { class: 'small muted' }, r.aviso)]).concat(lineas('Ojo:', r.avisos)),
    listo: () => { toast('Datos corregidos.'); v.reload(); },
  });
}

function cambiarEstadoCuenta(v, k, accion) {
  dialogoConPrevia(`${TITULO_ACCION[accion]} la cuenta: ${k.nombre ?? k.dominio ?? ''}`, h('div', { class: 'stack' },
    h('p', { class: 'small' }, AYUDA_CUENTA[accion]),
    field('Motivo', h('textarea', { name: 'motivo', required: true, maxlength: 300, rows: 2, placeholder: 'Por qué: queda en su historia y lo leen los bots' }))), {
    danger: accion === 'descartar',
    pedir: (fd, previa) => api('POST', `/clients/${enc(v.clientId)}/sdr/cuentas/${enc(k.id)}/estado`, {
      accion, motivo: valorDe(fd, 'motivo') ?? '', ...(previa ? { huella: previa.huella } : { previa: true }) }),
    mostrar: (r) => [h('div', {}, `${estadoCuenta(r.antes)} → ${estadoCuenta(r.despues)}`),
      ...lineas('Personas que cambian:', r.personas.map((x) => `${x.nombre ?? '—'}: ${estadoTexto(x.antes)} → ${estadoTexto(x.despues)}`)),
      ...lineas('Se frena:', r.efectos)],
    listo: (r) => { toast(`La cuenta quedó ${estadoCuenta(r.despues)}.`); v.reload(); },
  });
}

// Sumar una persona suelta: a una cuenta que ya está (cuenta) o, si no, por empresa y dominio.
function sumarPersona(v, campanas, cuenta = null) {
  const abiertas = campanas.filter((k) => k.estado !== 'terminada');
  if (!abiertas.length) { toast('No hay una campaña abierta donde sumarla.'); return; }
  const campo = (name, label, extra = {}, ayuda) => field(label, h('input', { name, ...extra }), ayuda);
  dialogoConPrevia(cuenta ? `Sumar una persona a ${cuenta.nombre ?? cuenta.dominio}` : 'Sumar una persona', h('div', { class: 'stack' },
    h('p', { class: 'small' }, 'Alguien que conocés o te pasaron. Entra con los mismos controles que lo que trae el SDR (duplicados, '
      + 'bajas, No contactar) y el redactor le escribe en su próxima corrida, por los canales de la campaña.'),
    cuenta ? null : field('Campaña', h('select', { name: 'campana_id', required: true },
      abiertas.map((k) => h('option', { value: k.id }, `${k.nombre}${k.estado === 'activa' ? '' : ` (${k.estado})`}`)))),
    campo('nombre', 'Nombre y apellido', { required: true, maxlength: 120 }),
    campo('cargo', 'Cargo', { maxlength: 120 }),
    campo('email', 'Mail', { type: 'email', maxlength: 254 }, 'Su mail o su LinkedIn: al menos uno.'),
    campo('linkedin_url', 'LinkedIn', { maxlength: 300, placeholder: 'linkedin.com/in/…' }),
    cuenta ? null : campo('empresa', 'Empresa', { maxlength: 200 }),
    cuenta ? null : campo('dominio', 'Dominio de la empresa', { maxlength: 253, placeholder: 'empresa.com' }, 'Si ya hay una cuenta con ese dominio, entra ahí.'),
    field('Nota', h('textarea', { name: 'nota', maxlength: 1000, rows: 2 }), 'De dónde salió o qué se sabe: la leen los bots.')), {
    etiqueta: 'Ver cómo queda', confirmar: 'Sumar',
    pedir: (fd, previa) => {
      const body = { campana_id: cuenta ? cuenta.campana_id : valorDe(fd, 'campana_id'), nombre: valorDe(fd, 'nombre') ?? '' };
      if (cuenta) body.cuenta_id = cuenta.id;
      for (const k of ['cargo', 'email', 'linkedin_url', 'empresa', 'dominio', 'nota']) if (valorDe(fd, k)) body[k] = valorDe(fd, k);
      return api('POST', `/clients/${enc(v.clientId)}/sdr/prospectos/agregar`, previa ? body : { ...body, previa: true });
    },
    mostrar: (r) => [h('div', {}, `${r.prospecto.nombre} en ${r.cuenta.nombre ?? r.cuenta.dominio}${r.cuenta.nueva ? ' (cuenta nueva)' : ''}, campaña ${r.campana.nombre}.`),
      ...lineas('Qué pasa después:', r.que_pasa)],
    listo: (r) => { toast(`${r.prospecto.nombre} quedó sumada.`); location.hash = `${v.base}/prospectos/p/${r.prospecto.id}`; },
  });
}

// Pedirle algo a un bot (docs/38, G3): sobre una persona, una cuenta o una campaña. Entra en la cola
// del bot como pedido de esta persona; el bot lo lee como un pedido del operador, no como una regla.
function pedirAUnBot(clientId, bots, sobre, titulo, despues) {
  dialogoConPrevia(`Pedirle algo a un bot · ${titulo}`, h('div', { class: 'stack' },
    h('p', { class: 'small' }, 'Le llega al bot en su próxima vuelta. Lo lee como un pedido tuyo, no como una regla: no saltea la '
      + 'calibración, las aprobaciones ni los controles. Contesta en el pedido.'),
    field('A quién', h('select', { name: 'para_bot', required: true },
      bots.map((b) => h('option', { value: b.bot, title: b.que_hace }, `${b.bot} · ${b.que_hace}`)))),
    field('Qué le pedís', h('textarea', { name: 'que', required: true, minlength: 3, maxlength: 2000, rows: 3,
      placeholder: 'Por ejemplo: rehacé el mail con el caso de Acme' })),
    field('Por qué', h('textarea', { name: 'por_que', maxlength: 1000, rows: 2 }), 'Opcional: el contexto que le sirve al bot.')), {
    etiqueta: 'Ver a quién le llega', confirmar: 'Pedir',
    pedir: (fd, previa) => {
      const body = { para_bot: valorDe(fd, 'para_bot'), que: valorDe(fd, 'que') ?? '', ...sobre };
      if (valorDe(fd, 'por_que')) body.por_que = valorDe(fd, 'por_que');
      return api('POST', `/clients/${enc(clientId)}/sdr/pedidos/nuevo`, previa ? body : { ...body, previa: true });
    },
    mostrar: (r) => [
      h('div', {}, h('strong', {}, r.a_quien.bot), `: ${r.a_quien.que_hace ?? ''}`),
      h('div', { class: 'small' }, r.en_cola.abiertos ? `Tiene ${r.en_cola.abiertos} pedido(s) abierto(s)${r.en_cola.desde ? `, desde ${fmtDate(r.en_cola.desde)}` : ''}.` : 'No tiene pedidos abiertos.'),
      h('div', { class: 'small' }, r.despierta),
      h('div', { class: 'small muted' }, [r.sobre.persona?.nombre, r.sobre.cuenta?.nombre, r.sobre.campana?.nombre].filter(Boolean).join(' · ')),
    ],
    listo: (r) => { toast(`Pedido enviado a ${r.pedido.para_bot}.`); despues?.(); },
  });
}
const quienPide = (x) => (x.origen === 'persona' ? x.por_email ?? 'una persona' : x.origen === 'aviso' ? 'el panel' : x.de_bot);

async function prospectoView(v, id) {
  const { clientId, base } = v;
  const d = await api('GET', `/clients/${enc(clientId)}/sdr/prospectos/${enc(id)}`);
  const p = d.prospecto;
  const acciones = h('div', { class: 'row' },
    h('button', { type: 'button', onclick: () => editarPersona(v, p) }, 'Corregir datos'),
    d.pedir_a?.length ? h('button', { type: 'button', onclick: () => pedirAUnBot(clientId, d.pedir_a, { prospecto: p.id }, p.nombre ?? 'esta persona', v.reload) },
      'Pedirle algo a un bot') : null,
    ...(d.acciones ?? []).map((a) => h('button', { type: 'button', class: a === 'descartar' ? 'danger' : '', onclick: () => cambiarEstadoPersona(v, p, a) },
      TITULO_ACCION[a])));
  const dato = (titulo, valor) => (valor ? h('div', {}, h('span', { class: 'small muted' }, `${titulo}: `), valor) : null);
  const seccion = (titulo, contenido, vacio) => h('section', { class: 'card' }, h('h2', { class: 'first' }, titulo),
    ...(contenido.length ? contenido : [h('p', { class: 'small muted' }, vacio)]));
  return h('div', { class: 'stack' },
    h('a', { href: `${base}/prospectos`, class: 'small' }, '← Prospectos'),
    h('div', { class: 'row spread' },
      h('div', {}, h('h2', { class: 'first' }, p.nombre ?? '—', ' ', estadoProspecto(p.estado)),
        h('div', { class: 'small muted' }, [p.cargo, d.cuenta?.nombre].filter(Boolean).join(' · '))), acciones),
    h('section', { class: 'card bloque' },
      dato('Mail', p.email ? h('span', { class: 'mono' }, p.email) : null),
      dato('LinkedIn', p.linkedin_url ? h('a', { href: p.linkedin_url, target: '_blank', rel: 'noopener noreferrer' }, p.linkedin_url) : null),
      dato('Cuenta', d.cuenta ? h('a', { href: `${base}/prospectos/cuenta/${d.cuenta.id}` }, d.cuenta.nombre ?? d.cuenta.dominio) : null),
      dato('Campaña', d.campana ? h('a', { href: `${base}/campanas/${d.campana.id}` }, d.campana.nombre) : null),
      dato('Canal', CANAL[p.canal_activo] ?? null),
      dato('Próximo paso', p.proximo_paso ? `${p.proximo_paso}${p.proximo_fecha ? ` · ${String(p.proximo_fecha).slice(0, 10)}` : ''}` : null),
      dato('Derivado a', p.derivado_a ? h('span', { class: 'mono' }, p.derivado_a) : null)),
    seccion('Lo que respondió', d.respuestas.map((r) => h('div', { class: 'stack-sm' },
      h('div', { class: 'small muted' }, `${CANAL[r.canal]} · ${fmtDate(r.at)}${r.clasificacion ? ` · ${CLASIFICADA[r.clasificacion] ?? r.clasificacion}` : ''}`,
        r.estado === 'nuevo' ? [' ', h('span', { class: 'badge b-err' }, 'sin atender')] : null),
      r.asunto ? h('strong', {}, r.asunto) : null, textoDeTercero(r.texto))), 'Todavía no respondió.'),
    seccion('Lo que le mandamos', d.mensajes.map((m) => h('div', { class: 'stack-sm' },
      h('div', { class: 'small muted' }, `${CANAL[m.canal]} · ${m.paso} · ${m.estado}${m.enviado_at ? ` · ${fmtDate(m.enviado_at)}` : ''}`),
      m.asunto ? h('strong', {}, m.asunto) : null,
      h('pre', { class: 'nota' }, m.texto ?? [m.linkedin?.nota && `Nota: ${m.linkedin.nota}`, m.linkedin?.mensaje1, m.linkedin?.mensaje2]
        .filter(Boolean).join('\n\n')))), 'No hay mensajes guardados.'),
    seccion('Historia', d.eventos.length ? [h('table', {}, h('tbody', {}, d.eventos.map((e) => h('tr', {},
      h('td', { class: 'small' }, fmtDate(e.at)), h('td', {}, queEvento(e)), h('td', { class: 'small muted' }, [e.canal, e.bot].filter(Boolean).join(' · '))))))] : [],
    'Sin eventos.'),
    d.aprobaciones.length || d.pedidos.length ? seccion('Aprobaciones y pedidos', [
      ...d.aprobaciones.map((a) => h('div', { class: 'small' }, `${TIPO_APROBACION[a.tipo] ?? a.tipo} · ${a.estado} · ${fmtDate(a.creado_at)}`,
        a.decision_nota ? h('div', { class: 'muted' }, `Nota: ${a.decision_nota}`) : null)),
      ...d.pedidos.map((x) => h('div', { class: 'small' }, `Pedido de ${quienPide(x)} a ${x.para_bot} · ${x.estado}: ${x.que}`,
        x.resultado ? h('div', { class: 'muted' }, `Respuesta: ${x.resultado}`) : null)),
    ], '') : null);
}

async function cuentaView(v, id) {
  const { clientId, base } = v;
  const d = await api('GET', `/clients/${enc(clientId)}/sdr/cuentas/${enc(id)}`);
  const k = d.cuenta;
  const delCliente = k.datos_del_cliente;
  const abierta = k.uso !== 'semilla' && ['en_investigacion', 'en_contacto'].includes(k.estado) && d.campana && d.campana.estado !== 'terminada';
  return h('div', { class: 'stack' },
    h('a', { href: `${base}/prospectos`, class: 'small' }, '← Prospectos'),
    h('div', { class: 'row spread' },
      h('h2', { class: 'first' }, k.nombre ?? k.dominio ?? '—'),
      h('div', { class: 'row' },
        abierta ? h('button', { type: 'button', onclick: () => sumarPersona(v, [d.campana], k) }, 'Sumar una persona') : null,
        d.pedir_a?.length ? h('button', { type: 'button', onclick: () => pedirAUnBot(clientId, d.pedir_a, { cuenta: k.id }, k.nombre ?? k.dominio ?? 'esta cuenta', v.reload) },
          'Pedirle algo a un bot') : null,
        ...(d.acciones ?? []).map((a) => h('button', { type: 'button', class: a === 'descartar' ? 'danger' : '', onclick: () => cambiarEstadoCuenta(v, k, a) },
          TITULO_ACCION[a])))),
    h('section', { class: 'card bloque' },
      k.dominio ? h('div', { class: 'mono' }, k.dominio) : null,
      d.campana ? h('div', {}, h('span', { class: 'small muted' }, 'Campaña: '), h('a', { href: `${base}/campanas/${d.campana.id}` }, d.campana.nombre)) : null,
      h('div', {}, h('span', { class: 'small muted' }, 'Etapa: '), k.etapa ?? '—', h('span', { class: 'small muted' }, ' · Estado: '), estadoCuenta(k.estado)),
      k.origen ? h('div', {}, h('span', { class: 'small muted' }, 'De dónde salió: '), k.origen) : null,
      k.tesis ? h('div', {}, h('span', { class: 'small muted' }, 'Por qué: '), k.tesis) : null,
      delCliente?.nota ? h('div', {}, h('span', { class: 'small muted' }, 'Nota del archivo del cliente: '), delCliente.nota) : null),
    h('section', { class: 'card' }, h('h2', { class: 'first' }, 'Personas'),
      d.prospectos.length ? h('table', {}, h('tbody', {}, d.prospectos.map((p) => h('tr', {},
        h('td', {}, h('a', { href: `${base}/prospectos/p/${p.id}` }, p.nombre ?? '—'), p.cargo ? h('div', { class: 'small muted' }, p.cargo) : null),
        h('td', {}, estadoProspecto(p.estado)), h('td', { class: 'small' }, fmtDate(p.ultima_interaccion_at))))))
        : h('p', { class: 'small muted' }, 'Todavía sin personas.')),
    h('section', { class: 'card' }, h('h2', { class: 'first' }, 'Historia'),
      d.eventos.length ? h('table', {}, h('tbody', {}, d.eventos.map((e) => h('tr', {},
        h('td', { class: 'small' }, fmtDate(e.at)), h('td', {}, queEvento(e)), h('td', { class: 'small muted' }, e.bot ?? '')))))
        : h('p', { class: 'small muted' }, 'Sin eventos.')));
}

// ----- resumen

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

// Los números de los últimos 30 días abiertos por campaña y carnada, perfil de LinkedIn y buzón
// (docs/35 §8.4). Sin actividad en el período, no se muestra.
const CLASIFICACION = { positivo: 'positivas', pregunta: 'preguntas', objecion: 'objeciones', mas_adelante: 'más adelante', derivo: 'derivó',
  no_interesa: 'no interesa', baja: 'bajas', fuera_de_oficina: 'fuera de oficina', rebote: 'rebotes', otro: 'otras', sin_clasificar: 'sin clasificar' };
async function metricasCard(clientId) {
  const m = await api('POST', `/clients/${enc(clientId)}/sdr/metricas`, {});
  const t = m.total;
  if (!(t.cargados + t.correos + t.respuestas + t.positivos)) return null;
  const clases = (o) => Object.entries(o ?? {}).map(([k, n]) => `${n} ${CLASIFICACION[k] ?? k}`).join(' · ') || '—';
  const tabla = (titulo, primera, filas, nombre, columnas) => (filas.length ? h('div', {},
    h('h3', {}, titulo),
    h('table', {}, h('thead', {}, h('tr', {}, [primera, ...columnas.map(([, x]) => x), 'Respuestas, por qué fueron'].map((x) => h('th', {}, x)))),
      h('tbody', {}, filas.map((f) => h('tr', {}, h('td', {}, nombre(f)), columnas.map(([k]) => h('td', {}, String(f[k]))),
        h('td', { class: 'small' }, clases(f.respuestas_por_clasificacion))))))) : null);
  const li = [['cargados', 'Cargados'], ['invitaciones', 'Invitaciones'], ['aceptaciones', 'Aceptaron'], ['mensajes', 'Mensajes'], ['respuestas', 'Respuestas'], ['positivos', 'Positivos']];
  const todo = [['cargados', 'LinkedIn'], ['aceptaciones', 'Aceptaron'], ['correos', 'Correos'], ['respuestas', 'Respuestas'], ['positivos', 'Positivos'], ['derivados', 'Derivados']];
  return h('section', { class: 'card' },
    h('h2', { class: 'first' }, 'Métricas'),
    h('p', { class: 'small muted' }, `Del ${m.desde} al ${m.hasta}. Un positivo cuenta cuando el bot lo registra, no cuando llega la respuesta. Las reuniones las registra el cliente.`),
    tabla('Por campaña', 'Campaña', m.por_campana, (f) => h('span', {}, f.nombre ?? f.campana ?? '—', f.carnada ? h('span', { class: 'small muted' }, ` · ${f.carnada}`) : null), todo),
    m.por_carnada.length > 1 ? tabla('Por carnada', 'Carnada', m.por_carnada, (f) => f.carnada, todo) : null,
    tabla('Por perfil de LinkedIn', 'Perfil', m.por_perfil, (f) => f.perfil, li),
    tabla('Por buzón', 'Buzón', m.por_buzon, (f) => h('span', { class: 'mono' }, f.buzon), [['correos', 'Correos'], ['respuestas', 'Respuestas'], ['positivos', 'Positivos'], ['derivados', 'Derivados']]));
}

async function resumenView({ clientId, bigua, base }) {
  const [r, alta] = await Promise.all([api('GET', `/clients/${enc(clientId)}/resumen`),
    bigua ? api('GET', `/clients/${enc(clientId)}/asistente/alta`) : Promise.resolve(null)]);
  const avisos = [];
  const aviso = (nivel, texto, href, accion) => avisos.push({ nivel, texto, href, accion });
  if (alta && alta.listos < alta.total) {
    aviso(alta.esperando ? 'warn' : 'mute', `Alta: ${alta.listos} de ${alta.total} pasos listos` +
      `${alta.esperando ? ` · ${plural(alta.esperando, 'espera', 'esperan')} una definición` : ''}.`, `${base}/alta`, 'Seguir con el alta');
  }
  if (!r.sdr_activo) {
    aviso('mute', bigua ? 'El SDR no está activado para este cliente.' : 'El SDR todavía no está activado. Lo activa Biguá.',
      bigua ? `${base}/admin` : null, 'Activar');
  }
  if (!r.buzones.length) aviso('warn', 'Todavía no hay buzones: el SDR no puede mandar mails.', `${base}/canales`, 'Cargar un buzón');
  for (const b of r.buzones) {
    if (b.status === 'auth_error') aviso('err', `${b.email} está bloqueado: el servidor rechazó la contraseña.`, `${base}/canales`, 'Cargar la contraseña');
    else if (b.status === 'paused') aviso('mute', `${b.email} está pausado: el SDR no lo usa.`, `${base}/canales`, 'Ver');
  }
  for (const d of r.dominios) {
    if (d.status === 'error') aviso('err', `${d.domain} tiene SPF, DKIM o DMARC mal: los mails pueden ir a spam.`, `${base}/canales`, 'Ver cómo arreglarlo');
  }
  if (r.sdr_activo) {
    if (r.revisar_descripcion) {
      aviso('warn', 'Revisar la descripción de la empresa: arrancó como una copia de la oferta. Contá qué hace la empresa en general; lo de cada campaña va en su propuesta.',
        `${base}/empresa`, 'Revisarla');
    }
    if (r.aprobaciones_pendientes) {
      const delCliente = r.aprobaciones_del_cliente ?? 0;
      aviso('warn', delCliente && !bigua
        ? `${plural(delCliente, 'mensaje espera', 'mensajes esperan')} tu aprobación.`
        : `${plural(r.aprobaciones_pendientes, 'aprobación espera', 'aprobaciones esperan')}${r.aprueba === 'bigua' ? ' en el chat del orquestador' : ''}.`,
      `${base}/aprobaciones`, 'Ver');
    }
    const sinAtender = r.correo_sin_atender + r.linkedin_sin_atender;
    if (sinAtender) aviso('warn', `${plural(sinAtender, 'respuesta de un prospecto espera', 'respuestas de prospectos esperan')} al bot de su canal.`);
    if (r.dripify?.ultimo_error) aviso('err', `LinkedIn · Dripify: ${r.dripify.ultimo_error}`, bigua ? `${base}/admin/integraciones` : `${base}/canales`, 'Ver');
    for (const s of r.no_contactar_sync ?? []) {
      if (s.estado === 'sospechosa') aviso('err', `La sincronización de «No contactar» desde ${s.origen} habría quitado demasiadas entradas de una vez y no quitó ninguna.`, `${base}/empresa#no-contactar`, 'Revisar');
      else aviso('err', `«No contactar» no se sincroniza desde ${s.origen} hace más de 48 horas${s.ultima_at ? ` (última: ${fmtDate(s.ultima_at)})` : ''}: los bots no cargan personas nuevas.`, `${base}/empresa#no-contactar`, 'Ver');
    }
    const nunca = (r.rutinas_consulta ?? []).filter((x) => x.estado === 'nunca');
    if (nunca.length) {
      aviso('mute', `${plural(nunca.length, 'routine por consulta todavía no consultó', 'routines por consulta todavía no consultaron')} ` +
        `(${nunca.map((x) => `${x.nombre} de ${x.bot}`).join(', ')}): esos bots corren sólo en su horario. Se crean desde el chat de cada bot en Grok.`, `${base}/admin/bots`, 'Ver');
    }
    for (const x of (r.rutinas_consulta ?? []).filter((y) => y.estado === 'atrasada')) {
      aviso('err', `«${x.nombre}» de ${x.bot} no consulta desde ${fmtDate(x.ultima_at)}, dentro de su franja: revisá la routine en Grok.`, `${base}/admin/bots`, 'Ver');
    }
    for (const c of r.corridas_con_error ?? []) {
      aviso('err', `${c.bot} · ${c.tarea} terminó con error (${fmtDate(c.inicio)})${c.resumen ? `: ${c.resumen}` : ''}.`);
    }
  }
  const atencion = h('section', { class: 'card' },
    h('h2', { class: 'first' }, 'Necesita atención'),
    avisos.length
      ? h('ul', { class: 'avisos' }, avisos.map((a) => h('li', {}, h('span', { class: `dot d-${a.nivel}`, 'aria-hidden': 'true' }),
        h('span', { class: 'aviso-texto' }, a.texto), a.href ? h('a', { href: a.href }, a.accion) : null)))
      : h('p', { class: 'muted' }, 'Nada pendiente.'));

  const stat = (n, label) => h('div', { class: 'stat' }, h('strong', {}, String(n)), h('span', {}, label));
  const semana = r.sdr_activo ? h('section', { class: 'card' },
    h('h2', { class: 'first' }, 'Últimos 7 días'),
    h('div', { class: 'stats' }, stat(r.semana.enviados, 'mails enviados'), stat(r.semana.linkedin, 'cargados en LinkedIn'),
      stat(r.semana.respuestas, 'respuestas'), stat(r.semana.positivos, 'positivos')),
    r.calibracion.total > r.calibracion.usados
      ? h('p', { class: 'small muted' }, `Calibración: ${r.calibracion.usados} de ${r.calibracion.total} mails aprobados y enviados. ` +
        'Hasta terminarla, cada mail nuevo se aprueba en el chat del orquestador.')
      : h('p', { class: 'small muted' }, 'Calibración terminada: los mails nuevos salen sin aprobación previa.')) : null;

  const activos = r.buzones.filter((b) => b.status === 'active');
  const envios = activos.reduce((n, b) => n + b.envios_hoy, 0);
  const tope = activos.reduce((n, b) => n + b.daily_send_cap, 0);
  const dom = r.dominios.length ? r.dominios.map((d) => `${d.domain} ${{ ok: 'bien', warn: 'revisar', error: 'mal' }[d.status] ?? 'sin verificar'}`).join(' · ')
    : 'Dominio sin verificar';
  const d = r.dripify;
  const li = !d?.cargado ? ['b-mute', 'sin cargar'] : !d.activo ? ['b-mute', 'apagado'] : d.ultimo_error ? ['b-err', 'con error'] : ['b-ok', 'cargado'];
  const canal = (titulo, [cls, estado], ...lineas) => h('a', { class: 'card canal-card', href: `${base}/canales` },
    h('div', { class: 'row spread' }, h('strong', {}, titulo), h('span', { class: `badge ${cls}` }, estado)),
    lineas.map((x) => h('div', { class: 'small muted' }, x)));
  const canales = h('div', { class: 'grid' },
    canal('Correo', activos.length ? (activos.length < r.buzones.length ? ['b-warn', 'revisar'] : ['b-ok', 'activo']) : ['b-err', 'sin buzones'],
      `${plural(activos.length, 'buzón activo', 'buzones activos')} · ${envios} de ${tope} envíos hoy`, dom),
    canal('LinkedIn · Dripify', li, d?.ultimo_ok_at ? `Última respuesta buena: ${fmtDate(d.ultimo_ok_at)}` : 'Va con la campaña de Dripify del cliente'),
    h('a', { class: 'card canal-card', href: `${base}/empresa#no-contactar` },
      h('div', { class: 'row spread' }, h('strong', {}, 'No contactar'), h('span', { class: 'badge b-mute' }, String(r.no_contactar.dominios + r.no_contactar.emails + (r.no_contactar.empresas ?? 0)))),
      h('div', { class: 'small muted' }, `${plural(r.no_contactar.dominios, 'dominio', 'dominios')} y ${plural(r.no_contactar.emails, 'mail', 'mails')} a los que el SDR no les escribe`)));
  // Las campañas activas y en pausa, con sus números de la semana (docs/21 §3.1). Mientras la pestaña
  // Campañas sea sólo de Biguá, el bloque también.
  const verCampanas = r.sdr_activo && (r.campanas?.length ?? 0) > 0 && (bigua || CAMPANAS_PARA_CLIENTES);
  const estadoCamp = { activa: ['b-ok', 'activa'], pausada: ['b-mute', 'en pausa'] };
  const calibTexto = (x) => (x.total > x.usados ? `${x.usados} de ${x.total}` : 'terminada');
  const campanas = verCampanas ? h('section', { class: 'card' },
    h('h2', { class: 'first' }, 'Campañas · últimos 7 días'),
    h('table', { class: 'campanas' },
      h('thead', {}, h('tr', {}, ['Campaña', 'Estado', 'Cuentas por día', 'Mails', 'LinkedIn', 'Respuestas', 'Positivos', 'Calibración']
        .map((x) => h('th', {}, x)))),
      h('tbody', {}, r.campanas.map((k) => {
        const [cls, txt] = estadoCamp[k.estado] ?? ['b-mute', k.estado];
        return h('tr', {},
          h('td', {}, h('a', { href: `${base}/campanas` }, k.nombre)),
          h('td', {}, h('span', { class: `badge ${cls}` }, txt)),
          h('td', {}, String(k.cuentas_por_dia)),
          h('td', {}, String(k.semana.enviados)), h('td', {}, String(k.semana.linkedin)),
          h('td', {}, String(k.semana.respuestas)), h('td', {}, String(k.semana.positivos)),
          h('td', {}, calibTexto(k.calibracion)));
      })))) : null;
  const metricas = r.sdr_activo ? await metricasCard(clientId) : null;
  return h('div', { class: 'stack' }, atencion, semana, campanas, metricas, h('h2', {}, 'Canales'), canales);
}

// ----- empresa: los ajustes que leen los bots

function campoInput(c, valor) {
  const dis = !c.editable;
  if (c.tipo === 'parrafo') return h('textarea', { name: c.clave, rows: 4, maxlength: c.max, disabled: dis }, valor ?? '');
  if (c.tipo === 'lista') {
    return h('textarea', { name: c.clave, rows: Math.min(8, Math.max(3, (valor?.length ?? 0) + 1)), disabled: dis },
      Array.isArray(valor) ? valor.join('\n') : (valor ?? ''));
  }
  // Textos de varios renglones (docs/37): uno por bloque, separados por una línea «---».
  if (c.tipo === 'textos') {
    return h('textarea', { name: c.clave, rows: valor?.length ? 12 : 5, disabled: dis, class: 'textos',
      placeholder: `[LinkedIn · abrió la conversación · tuvo respuesta]\nHola [nombre], …\n${SdrEjemplos.SEPARADOR}\n[Mail]\nAsunto: …\n…` },
    Array.isArray(valor) ? SdrEjemplos.unir(valor) : (valor ?? ''));
  }
  if (c.tipo === 'fichas') return fichasInput(c, valor);
  if (c.tipo === 'numero') return h('input', { name: c.clave, type: 'number', min: c.min, max: c.max, value: valor ?? '', disabled: dis });
  if (c.tipo === 'si_no') {
    return h('label', { class: 'check' }, h('input', { name: c.clave, type: 'checkbox', checked: valor === true, disabled: dis }), 'Sí');
  }
  if (c.tipo === 'url') return h('input', { name: c.clave, type: 'url', maxlength: c.max, value: valor ?? '', disabled: dis, placeholder: 'https://…' });
  if (c.tipo === 'email') return h('input', { name: c.clave, type: 'email', maxlength: c.max, value: valor ?? '', disabled: dis, placeholder: 'ana@empresa.com' });
  if (c.tipo === 'opcion') {
    return h('select', { name: c.clave, disabled: dis },
      h('option', { value: '', selected: !valor }, '(sin elegir)'),
      c.opciones.map((o) => h('option', { value: o, selected: o === valor }, c.etiquetas?.[o] ?? o)));
  }
  return h('input', { name: c.clave, maxlength: c.max, value: valor ?? '', disabled: dis });
}

// Un campo de fichas (docs/40): una tarjeta por ficha, con sus campos, «Quitar» y «Agregar».
function fichasInput(c, valor) {
  const lista = h('div', { class: 'stack-sm' });
  const cabeza = c.campos[0];
  const tarjeta = (f = {}, abierta = false) => {
    const titulo = h('span', {}, f[cabeza.clave] ? (cabeza.etiquetas?.[f[cabeza.clave]] ?? f[cabeza.clave]) : `(nueva)`);
    const cuerpo = c.campos.map((s) => {
      const input = campoInput({ ...s, clave: `${c.clave}·${s.clave}`, editable: c.editable }, f[s.clave]);
      input.dataset.sub = s.clave;
      if (s === cabeza) input.addEventListener('input', () => { titulo.textContent = input.selectedOptions?.[0]?.textContent ?? (input.value || '(nueva)'); });
      return field(s.requerido ? `${s.titulo} *` : s.titulo, input, s.ayuda);
    });
    const quitar = c.editable ? h('button', { type: 'button', class: 'sm link', onclick: () => card.remove() }, 'Quitar') : null;
    const card = h('details', { class: 'ficha', open: abierta }, h('summary', {}, titulo), h('div', { class: 'stack-sm' }, cuerpo, quitar));
    return card;
  };
  for (const f of valor ?? []) lista.append(tarjeta(f));
  const agregar = c.editable ? h('button', { type: 'button', class: 'sm', onclick: () => {
    if (lista.children.length >= c.maxItems) return toast(`Hasta ${c.maxItems}.`);
    lista.append(tarjeta({}, true));
  } }, '+ Agregar') : null;
  return h('div', { class: 'fichas', 'data-fichas': c.clave }, lista,
    !(valor ?? []).length && !c.editable ? h('div', { class: 'small muted' }, '(ninguna)') : null, agregar);
}
function leerFichas(form, c) {
  const cont = form.querySelector(`[data-fichas="${c.clave}"]`);
  if (!cont) return undefined;
  return [...cont.querySelectorAll('details.ficha')].map((card) => {
    const f = {};
    for (const el of card.querySelectorAll('[data-sub]')) if (el.value.trim()) f[el.dataset.sub] = el.value.trim();
    return f;
  }).filter((f) => Object.keys(f).length);
}

function leerCampos(form, campos) {
  const out = {};
  for (const c of campos) {
    if (!c.editable) continue;
    if (c.tipo === 'fichas') { const v = leerFichas(form, c); if (v) out[c.clave] = v; continue; }
    const el = form.elements[c.clave];
    if (!el) continue;
    if (c.tipo === 'si_no') out[c.clave] = el.checked;
    else if (c.tipo === 'lista') out[c.clave] = el.value.split('\n').map((x) => x.trim()).filter(Boolean);
    else if (c.tipo === 'textos') out[c.clave] = SdrEjemplos.partir(el.value);
    else if (c.tipo === 'numero') out[c.clave] = el.value === '' ? null : Number(el.value);
    else if (c.tipo === 'opcion') out[c.clave] = el.value || null;
    else out[c.clave] = el.value;
  }
  return out;
}

const conCandado = (c) => (c.editable ? c.titulo : h('span', {}, c.titulo, ' ', h('span', { class: 'lock' }, '🔒 lo cambia Biguá')));

function historialTabla(clientId, sdr, reload) {
  if (!sdr.historial.length) return h('p', { class: 'muted small' }, 'Todavía no hay cambios registrados.');
  return h('table', {}, h('thead', {}, h('tr', {}, ['Cuándo', 'Quién', 'Qué cambió', 'Nota', ''].map((x) => h('th', {}, x)))),
    h('tbody', {}, sdr.historial.map((v, i) => h('tr', {},
      h('td', { class: 'small' }, fmtDate(v.at)),
      h('td', { class: 'small' }, v.por_email ?? (v.por_rol === 'cli' ? 'CLI de Biguá' : '—')),
      h('td', { class: 'small' }, v.cambios_titulos.join(', ') || '—'),
      h('td', { class: 'small' }, v.nota ?? ''),
      h('td', {}, i === 0 ? h('span', { class: 'badge b-ok' }, 'vigente') : h('button', { class: 'sm', onclick: (ev) => {
        const b = ev.currentTarget;
        openDialog('Volver a esta versión', h('p', {}, `Los ajustes vuelven a como estaban el ${fmtDate(v.at)}. Queda en el historial y se puede deshacer.`), {
          submitLabel: 'Volver a esta versión',
          submit: async () => {
            const r = await api('POST', `/clients/${enc(clientId)}/sdr/historial/${v.id}/restaurar`);
            toast(r.cambios.length ? 'Listo: ajustes restaurados.' : 'Ya estaban así.');
            reload();
            return true;
          },
        });
        b.blur();
      } }, 'Volver a esta'))))));
}

async function empresaView({ clientId, bigua, base, reload }) {
  const sdr = await api('GET', `/clients/${enc(clientId)}/sdr`);
  if (!sdr.activo) {
    return h('div', { class: 'card empty' },
      h('p', {}, bigua ? 'El SDR no está activado para este cliente.' : 'El SDR todavía no está activado para esta cuenta. Lo activa Biguá.'),
      bigua ? h('a', { class: 'btn primary', href: `${base}/admin` }, 'Activarlo en Administración') : null);
  }
  const notaModo = 'A quién se le escribe, la propuesta, el volumen y los buzones son de cada campaña: se editan en su campaña. Esto vale para las campañas que no digan otra cosa.';
  const err = h('p', { class: 'err', role: 'alert' });
  const btn = h('button', { type: 'submit', class: 'primary' }, 'Guardar ajustes');
  const nota = h('input', { name: '_nota', maxlength: 300, placeholder: 'Opcional: por qué el cambio' });
  const form = h('form', { class: 'stack' },
    sdr.bloques.map((b) => h('section', { class: 'card bloque' },
      h('h2', { class: 'first' }, b.titulo),
      h('p', { class: 'muted small' }, b.ayuda),
      b.clave === 'operacion' ? h('p', { class: 'small' }, notaModo) : null,
      partirOpcionales(sdr.campos.filter((c) => c.bloque === b.clave), (c) => sdr.ajustes[c.clave], (c) => field(conCandado(c), campoInput(c, sdr.ajustes[c.clave]), c.ayuda)))),
    h('div', { class: 'card guardar' },
      field('Nota del cambio', nota),
      err,
      h('div', { class: 'row' }, btn, h('span', { class: 'small muted' }, bigua
        ? 'Los cambios valen desde la próxima corrida de cada bot.'
        : 'Los cambios valen desde la próxima corrida de cada bot, y le avisamos al operador de Biguá.'))));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const body = { ajustes: leerCampos(form, sdr.campos), ...(nota.value.trim() ? { nota: nota.value.trim() } : {}) };
    const r = await busy(btn, () => api('PUT', `/clients/${enc(clientId)}/sdr/ajustes`, body), err);
    if (r) { toast(r.cambios.length ? 'Ajustes guardados.' : 'No había cambios.'); reload(); }
  });
  const otros = Object.keys(sdr.ajustes).filter((k) => !sdr.campos.some((c) => c.clave === k));
  const vista = h('section', { class: 'card' },
    h('h2', { class: 'first' }, 'Así lo leen los bots'),
    h('pre', { class: 'record preview' }, sdr.vista_previa ?? ''),
    otros.length ? h('p', { class: 'small muted' }, `Además hay ajustes cargados por Biguá fuera del formulario: ${otros.join(', ')}.`) : null);
  const nc = await noContactarCard(clientId);
  const out = h('div', { class: 'stack' },
    h('div', { class: 'sdr-grid' }, form, h('div', { class: 'stack sticky' }, vista)),
    nc,
    h('section', {}, h('h2', {}, 'Historial de cambios'), historialTabla(clientId, sdr, reload)));
  if (location.hash.endsWith('#no-contactar')) setTimeout(() => nc.scrollIntoView(), 0);
  return out;
}

// ----- campañas (docs/21 §3.2; etapa C1)

const ESTADO_CAMPANA = { borrador: ['borrador', 'b-mute'], activa: ['activa', 'b-ok'], pausada: ['pausada', 'b-warn'], terminada: ['terminada', 'b-mute'] };
const estadoBadge = (e) => { const [label, cls] = ESTADO_CAMPANA[e] ?? [e, 'b-mute']; return h('span', { class: `badge ${cls}` }, label); };

async function campanasView({ clientId, bigua, base, reload }) {
  let d;
  try { d = await api('GET', `/clients/${enc(clientId)}/sdr/campanas`); } catch (e) {
    if (e.status !== 404) throw e;
    return h('div', { class: 'card empty' }, h('p', {}, 'El SDR no está activado para este cliente.'),
      bigua ? h('a', { class: 'btn primary', href: `${base}/admin` }, 'Activarlo en Administración') : null);
  }
  const tipoDe = Object.fromEntries(d.tipos.map((t) => [t.clave, t.titulo]));
  const nueva = () => {
    const nombre = h('input', { name: 'nombre', required: true, maxlength: 120, placeholder: 'Por ejemplo: Webinar de automatización (28/11)' });
    const tipo = h('select', { name: 'tipo' }, d.tipos.map((t) => h('option', { value: t.clave }, t.titulo)));
    openDialog('Nueva campaña', h('div', {},
      field('Nombre', nombre), field('Tipo', tipo, 'Una vez activada, el tipo no cambia.'),
      h('p', { class: 'small muted' }, 'Arranca en borrador: se activa cuando no le falta nada.')), {
      submitLabel: 'Crear',
      submit: async (fd) => {
        const r = await api('POST', `/clients/${enc(clientId)}/sdr/campanas`, { nombre: fd.get('nombre'), tipo: fd.get('tipo') });
        location.hash = `${base}/campanas/${r.id}/asistente/objetivo`;
        return true;
      },
    });
  };
  const tope = d.tope_cuentas_dia;
  const volumen = tope === null
    ? `Las activas suman ${plural(d.cuentas_activas, 'cuenta nueva', 'cuentas nuevas')} por día. Sin tope cargado: puede haber una sola activa.`
    : `Las activas suman ${d.cuentas_activas} de ${tope} cuentas nuevas por día (el tope del cliente).`;
  const filas = d.campanas.map((k) => h('tr', {},
    h('td', {}, h('a', { href: `${base}/campanas/${k.id}` }, k.nombre), h('div', { class: 'small muted' }, tipoDe[k.tipo] ?? k.tipo,
      k.inicio || k.fin ? ` · ${k.inicio ?? '…'} → ${k.fin ?? '…'}` : '')),
    h('td', {}, estadoBadge(k.estado)),
    h('td', { class: 'small' }, k.buzones_emails.length ? k.buzones_emails.join(', ') : h('span', { class: 'muted' }, 'sin buzones')),
    h('td', { class: 'num' }, String(k.cuentas_por_dia)),
    h('td', { class: 'num' }, String(k.prospectos)),
    h('td', { class: 'num' }, String(k.respondieron)),
    h('td', {}, k.pendientes ? h('span', { class: 'badge b-warn' }, plural(k.pendientes, 'pendiente', 'pendientes')) : h('span', { class: 'muted small' }, '—'))));
  return h('div', { class: 'stack' },
    h('div', { class: 'row spread' },
      h('p', { class: 'muted small m0' }, volumen,
        d.puede_activar ? '' : ' Este cliente lo opera Biguá: el cliente arma borradores y Biguá los activa.'),
      h('button', { class: 'primary', onclick: nueva }, 'Nueva campaña')),
    h('table', { class: 'campanas' },
      h('thead', {}, h('tr', {}, ['Campaña', 'Estado', 'Buzones', 'Cuentas por día', 'Personas', 'Respondieron', 'Para activar'].map((x) => h('th', {}, x)))),
      h('tbody', {}, filas)));
}

const valorTexto = (v) => (v === undefined || v === null || v === '' ? '(vacío)'
  : Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? (x.nombre ?? x.paso ?? JSON.stringify(x)) : x)).join(' · ') : typeof v === 'boolean' ? (v ? 'Sí' : 'No') : String(v));

// Un campo de la campaña. Los que se heredan de Empresa (si se aceptan mails deducidos) muestran el
// valor de Empresa hasta que se cambian para esta campaña. Lo demás es sólo de la campaña.
function campoCampana(c, valor, d) {
  const empresa = d.empresa[c.clave];
  const input = campoInput({ ...c, tipo: ['urls', 'derivacion'].includes(c.tipo) ? 'lista' : c.tipo }, valor);
  if (c.hereda) {
    const propio = valor !== undefined;
    const wrap = h('div', { class: 'hereda', 'data-campo': c.clave, 'data-modo': propio ? 'propio' : 'empresa' });
    const deEmpresa = h('div', { class: 'small muted de-empresa' }, `De Empresa: ${valorTexto(empresa)}`);
    const cambiar = h('button', { type: 'button', class: 'sm', onclick: () => {
      wrap.dataset.modo = 'propio';
      if (c.tipo === 'si_no') input.querySelector('input').checked = empresa === true;
      else if (!input.value) input.value = Array.isArray(empresa) ? empresa.join('\n') : (empresa ?? '');
      pintar();
    } }, 'Cambiar para esta campaña');
    const volver = h('button', { type: 'button', class: 'sm link', onclick: () => { wrap.dataset.modo = 'empresa'; pintar(); } }, 'Usar lo de Empresa');
    const pintar = () => {
      const p = wrap.dataset.modo === 'propio';
      input.hidden = !p; volver.hidden = !p || !c.editable; cambiar.hidden = p || !c.editable; deEmpresa.hidden = p;
    };
    wrap.append(deEmpresa, input, h('div', { class: 'row' }, cambiar, volver));
    pintar();
    return field(conCandado(c), wrap, c.ayuda);
  }
  if (c.clave === 'ejemplos_mensajes' && c.editable) {
    const traer = h('button', { type: 'button', class: 'sm', onclick: () => ejemplosDialog(input, c) }, 'Traer de un archivo…');
    return field(conCandado(c), h('div', { class: 'stack-sm' }, input, h('div', { class: 'row' }, traer)), c.ayuda);
  }
  return field(conCandado(c), input, c.ayuda);
}

// «Traer de un archivo…» de los ejemplos (docs/37): el archivo se lee acá, en el navegador
// (ejemplos.js). Al gateway llegan sólo los ejemplos elegidos, cuando se guarda la campaña.
function ejemplosDialog(textarea, c) {
  const archivo = h('input', { type: 'file', multiple: true, accept: '.zip,.csv,.mbox,.mbx,.eml,.txt' });
  const err = h('p', { class: 'err', role: 'alert' });
  const cuerpo = h('div', { class: 'stack' });
  let leido = null;
  let elegidos = new Set();
  const yaHay = () => SdrEjemplos.partir(textarea.value).length;
  const lugar = () => c.maxItems - yaHay();

  function pintar() {
    if (!leido) return cuerpo.replaceChildren();
    const { mensajes, remitentes, fuentes, avisos } = leido;
    const firma = leido.firmaElegida;
    const { candidatos, descartados, de_mas } = SdrEjemplos.candidatos(mensajes, { firma, nombreFirma: leido.perfil });
    leido.candidatos = candidatos;
    elegidos = new Set([...elegidos].filter((i) => i < candidatos.length));
    const quien = remitentes.length > 1 ? field('Quién firma (sólo se toman sus mensajes)', h('select', { onchange: (ev) => {
      leido.firmaElegida = ev.currentTarget.value; elegidos = new Set(); pintar();
    } }, remitentes.slice(0, 30).map((r) => h('option', { value: r.de, selected: r.de === firma || null },
      `${r.nombre}${r.nombre !== r.de ? ` <${r.de}>` : ''} · ${r.conversaciones} conversaciones`)))) : null;
    const contador = h('p', { class: 'small muted' });
    const contar = () => { contador.textContent = `Elegidos: ${elegidos.size}. Entran ${Math.max(0, lugar())} más (hay ${yaHay()} cargados, el máximo es ${c.maxItems}).`; };
    contar();
    const lista = candidatos.map((x, i) => h('label', { class: 'ejemplo-candidato' },
      h('input', { type: 'checkbox', checked: elegidos.has(i) || null, onchange: (ev) => {
        if (ev.currentTarget.checked) {
          if (elegidos.size >= lugar()) { ev.currentTarget.checked = false; toast(`Entran hasta ${c.maxItems} ejemplos.`); return; }
          elegidos.add(i);
        } else elegidos.delete(i);
        contar();
      } }),
      h('pre', { class: 'mensaje' }, x.ejemplo)));
    cuerpo.replaceChildren(
      h('p', { class: 'small muted m0' }, `Leído: ${fuentes.join(', ') || '—'}. ${candidatos.length} candidatos de quien firma`
        + `${descartados ? `; ${descartados} muy cortos, repetidos o largos` : ''}${de_mas ? `; ${de_mas} más que no se muestran` : ''}.`),
      ...avisos.map((a) => h('p', { class: 'note small' }, a)),
      quien,
      h('p', { class: 'note small' }, 'Ya se sacaron los nombres de las personas, los mails, los teléfonos y los links. Las empresas y otros '
        + 'datos no siempre se detectan: revisá cada ejemplo en la campaña antes de guardar. Elegí los que suenan como querés que suene la campaña; '
        + 'los primeros abrieron una conversación y tuvieron respuesta.'),
      contador,
      candidatos.length ? h('div', { class: 'stack-sm ejemplos-lista' }, lista) : h('p', {}, 'No hay mensajes de quien firma para mostrar.'));
  }

  archivo.addEventListener('change', async () => {
    err.textContent = '';
    leido = null;
    elegidos = new Set();
    cuerpo.replaceChildren(h('p', { class: 'small muted' }, 'Leyendo…'));
    try {
      leido = await SdrEjemplos.leerArchivos([...archivo.files]);
      leido.firmaElegida = leido.firma;
      if (!leido.mensajes.length) throw new Error('El archivo no tiene mensajes.');
      pintar();
    } catch (e) {
      cuerpo.replaceChildren();
      err.textContent = e.esDelArchivo ? e.message : `No se pudo leer el archivo: ${e.message}`;
    }
  });

  openDialog('Ejemplos desde un archivo', h('div', { class: 'stack' },
    h('p', { class: 'small' }, 'Se lee en tu navegador: el archivo no se sube. Sirven el export de LinkedIn (el .zip entero o su messages.csv; '
      + 'LinkedIn → Configuración → Privacidad de datos → Obtener una copia de tus datos → Mensajes), un .mbox de Gmail (Google Takeout, '
      + 'la etiqueta «Enviados»), mails sueltos .eml o un CSV con una columna «texto» (y, si querés, «asunto», «canal» y «respuesta»).'),
    field('Archivos', archivo),
    err, cuerpo), {
    submitLabel: 'Sumar los elegidos',
    submit: async () => {
      if (!elegidos.size) throw new Error('Elegí al menos un ejemplo.');
      const nuevos = [...elegidos].sort((a, b) => a - b).map((i) => leido.candidatos[i].ejemplo);
      textarea.value = SdrEjemplos.unir([...SdrEjemplos.partir(textarea.value), ...nuevos]);
      textarea.rows = 12;
      toast(`Sumados ${nuevos.length}. Revisalos y guardá la campaña.`);
      return true;
    },
  });
  dlg.classList.add('ancho');
  dlg.addEventListener('close', () => dlg.classList.remove('ancho'), { once: true });
}

function leerCampana(form, campos) {
  const out = {};
  for (const c of campos) {
    if (!c.editable) continue;
    if (c.hereda && form.querySelector(`[data-campo="${c.clave}"]`)?.dataset.modo === 'empresa') { out[c.clave] = null; continue; }
    Object.assign(out, leerCampos(form, [{ ...c, tipo: ['urls', 'derivacion'].includes(c.tipo) ? 'lista' : c.tipo }]));
  }
  return out;
}

// La ayuda de una columna de la campaña que depende de otros datos.
function pistaColumna(c, d) {
  if (c.clave === 'cuentas_por_dia' && d.tope_cuentas_dia !== null) {
    return `Las demás activas suman ${d.otras_activas}; el tope del cliente es ${d.tope_cuentas_dia}.`;
  }
  if (c.clave === 'dripify_perfil') {
    return 'Por qué perfil de LinkedIn sale, si la campaña va por LinkedIn (Canales y secuencia, arriba). Sin elegir, el principal.';
  }
  // Como lo que se hereda de Empresa: vacío, vale la de la cuenta de Dripify.
  if (c.clave === 'dripify_campana_id' && d.dripify_defecto !== undefined) {
    return d.dripify_defecto
      ? `Vacío: usa la campaña por defecto de la cuenta de Dripify (${d.dripify_defecto}). Se cambia sólo si esta campaña va a otra campaña de Dripify.`
      : 'La cuenta de Dripify no tiene campaña por defecto (Administración → LinkedIn): sin una acá, esta campaña no carga a nadie en LinkedIn.';
  }
  return null;
}

function columnaInput(c, k, d) {
  const v = k[c.clave];
  const dis = !c.editable;
  if (c.clave === 'tipo') {
    return h('select', { name: 'tipo', disabled: dis }, d.tipos.map((t) => h('option', { value: t.clave, selected: t.clave === v }, t.titulo)));
  }
  if (c.clave === 'dripify_perfil' && d.dripify_perfiles) {
    return h('select', { name: 'dripify_perfil', disabled: dis },
      h('option', { value: '', selected: !v }, 'Sin elegir: el principal'),
      d.dripify_perfiles.map((p) => h('option', { value: p.perfil, selected: p.perfil === v },
        `${p.nombre ? `${p.nombre} (${p.perfil})` : p.perfil}${p.sin_nota ? ' · sin nota' : ''}${p.listo ? '' : ' · sin configurar'}`)));
  }
  if (c.tipo === 'fecha') return h('input', { name: c.clave, type: 'date', value: v ?? '', disabled: dis });
  if (c.tipo === 'ids') {
    if (!d.buzones_disponibles.length) return h('p', { class: 'small muted' }, 'El cliente no tiene buzones: se cargan en Canales.');
    const sel = new Set(v ?? []);
    return h('div', { class: 'opciones', 'data-col': 'buzones' }, d.buzones_disponibles.map((b) => h('label', { class: 'check' },
      h('input', { type: 'checkbox', value: b.id, checked: sel.has(b.id), disabled: dis }), b.email,
      b.status !== 'active' ? h('span', { class: 'small muted' }, ` (${b.status === 'paused' ? 'pausado' : 'bloqueado'})`) : null)));
  }
  return campoInput({ ...c, editable: !dis }, v);
}

function leerColumnas(form, columnas) {
  const out = {};
  for (const c of columnas) {
    if (!c.editable || c.clave === 'estado') continue;
    if (c.tipo === 'ids') {
      const box = form.querySelector('[data-col="buzones"]');
      if (box) out.buzones = [...box.querySelectorAll('input:checked')].map((x) => x.value);
      continue;
    }
    const el = form.elements[c.clave];
    if (!el) continue;
    if (c.tipo === 'numero') out[c.clave] = el.value === '' ? null : Number(el.value);
    else if (c.tipo === 'fecha') out[c.clave] = el.value || null;
    else out[c.clave] = el.value;
  }
  return out;
}

// ----- canales y secuencia de la campaña (docs/39): el diagrama

// Los campos que se editan sobre el dibujo y no como campos sueltos.
const CAMPOS_SECUENCIA = ['canales', 'mails_secuencia', 'dias_entre_mails', 'dias_sin_aceptar', 'dias_sin_responder'];
const DEFECTO_SECUENCIA = { mails_secuencia: 3, dias_entre_mails: 4, dias_sin_aceptar: 7, dias_sin_responder: 7 };
const OPCIONES_CANALES = [
  { clave: 'correo', titulo: 'Sólo correo', ayuda: 'Una secuencia de mails, en el mismo hilo.', iconos: ['mail'] },
  { clave: 'linkedin', titulo: 'Sólo LinkedIn', ayuda: 'Invitación y dos mensajes, por Dripify.', iconos: ['li'] },
  { clave: 'linkedin_luego_correo', titulo: 'LinkedIn y después correo', ayuda: 'Un canal por vez: si no acepta o no responde, pasa a correo.', iconos: ['li', 'luego', 'mail'] },
  { clave: 'juntos', titulo: 'Los dos a la vez', ayuda: 'LinkedIn y correo en paralelo con cada persona.', iconos: ['li', 'mas', 'mail'] },
];
const DIAS_REINTENTO = 90;

const icono = (x) => ({
  mail: h('span', { class: 'ic ic-mail', 'aria-hidden': 'true' }, '✉'),
  li: h('span', { class: 'ic ic-li', 'aria-hidden': 'true' }, 'in'),
  gw: h('span', { class: 'ic ic-gw', 'aria-hidden': 'true' }, '⏸'),
  luego: h('span', { class: 'ic-sep', 'aria-hidden': 'true' }, '→'),
  mas: h('span', { class: 'ic-sep', 'aria-hidden': 'true' }, '+'),
}[x]);

// Una columna del flujo: entre cada paso, la línea que los une.
const serie = (...items) => items.flat().filter(Boolean).flatMap((x, i) => (i ? [h('div', { class: 'flujo-linea', 'aria-hidden': 'true' }), x] : [x]));
const flujoNodo = (canal, titulo, detalle, ...extra) => h('div', { class: `flujo-nodo n-${canal}` },
  h('div', { class: 'flujo-nodo-cab' }, icono(canal), h('strong', {}, titulo)),
  detalle ? h('div', { class: 'small muted' }, detalle) : null, ...extra);
const flujoEspera = (...contenido) => h('div', { class: 'flujo-espera' }, h('span', { 'aria-hidden': 'true' }, '⏱'), ...contenido);
const flujoFin = (tipo, texto) => h('div', { class: `flujo-fin f-${tipo}` }, texto);
const flujoAviso = (texto) => h('div', { class: 'flujo-aviso' }, texto);
// Una bifurcación: cada columna con su etiqueta y su serie. Con unir, las ramas se juntan abajo.
const flujoRama = (cols, { unir = false } = {}) => h('div', { class: `flujo-rama${unir ? ' unir' : ''}` },
  cols.map(([etiqueta, ...items]) => h('div', { class: 'flujo-col' }, h('div', { class: 'flujo-etiqueta' }, etiqueta), ...serie(...items),
    unir ? h('div', { class: 'flujo-relleno', 'aria-hidden': 'true' }) : null)));

// El editor: las tarjetas de los canales y el dibujo de la secuencia, con las esperas editables ahí
// mismo. Escribe los campos del formulario de la campaña (canales, mails_secuencia, …), así se guarda
// con el botón de siempre, con su historial y sus permisos.
function secuenciaEditor(campos, k, d) {
  const def = Object.fromEntries(campos.map((c) => [c.clave, c]));
  const v = Object.fromEntries(CAMPOS_SECUENCIA.map((x) => [x, k.ajustes[x] ?? null]));
  const puede = (x) => Boolean(def[x]?.editable);
  const caja = h('div', { class: 'secuencia' });
  const dibujo = h('div', { class: 'flujo-caja' });
  const valor = (x) => v[x] ?? DEFECTO_SECUENCIA[x];

  const tarjetas = h('div', { class: 'canales-opciones', role: 'radiogroup', 'aria-label': 'Canales de la campaña' },
    OPCIONES_CANALES.map((o) => h('label', { class: 'canal-opcion' },
      h('input', { type: 'radio', name: 'canales', value: o.clave, checked: v.canales === o.clave || null, disabled: !puede('canales') || null,
        onchange: () => { v.canales = o.clave; pintar(); } }),
      h('span', { class: 'canal-iconos' }, o.iconos.map(icono)),
      h('strong', {}, o.titulo),
      h('span', { class: 'small muted' }, o.ayuda))));

  // Un número de días sobre el dibujo: el campo del formulario, una sola vez; las otras veces que
  // aparece el mismo valor, un eco que se actualiza al escribir.
  const ecos = new Map();
  const dias = (clave, { eco = false } = {}) => {
    if (eco) {
      const span = h('strong', { class: `eco-${clave}` }, String(valor(clave)));
      ecos.set(clave, [...(ecos.get(clave) ?? []), span]);
      return span;
    }
    const c = def[clave];
    return h('input', { type: 'number', class: 'dias', name: clave, min: c?.min, max: c?.max, value: v[clave] ?? '',
      placeholder: String(DEFECTO_SECUENCIA[clave]), disabled: !puede(clave) || null, 'aria-label': c?.titulo ?? clave,
      oninput: (ev) => {
        v[clave] = ev.currentTarget.value === '' ? null : Number(ev.currentTarget.value);
        for (const span of ecos.get(clave) ?? []) span.textContent = String(valor(clave));
      } });
  };

  const buzonesElegidos = () => {
    const box = caja.closest('form')?.querySelector('[data-col="buzones"]');
    return box ? box.querySelectorAll('input:checked').length : (k.buzones ?? []).length;
  };
  const perfil = d.dripify_perfiles?.find((p) => p.perfil === (k.dripify_perfil ?? 'principal'));

  function correo({ previo = false } = {}) {
    const n = valor('mails_secuencia');
    const items = [];
    for (let i = 1; i <= n; i += 1) {
      if (i === 2) items.push(flujoEspera(dias('dias_entre_mails'), ' días hábiles sin respuesta'));
      else if (i > 2) items.push(flujoEspera(dias('dias_entre_mails', { eco: true }), ' días hábiles sin respuesta'));
      const detalle = i === 1
        ? `${previo ? 'Menciona lo que ya pasó por LinkedIn. ' : ''}Asunto y texto, por un buzón de la campaña.`
        : 'Corto, con un ángulo nuevo, en el mismo hilo y por el mismo buzón.';
      items.push(flujoNodo('mail', `Mail ${i}`, detalle,
        i === 1 && !buzonesElegidos() ? flujoAviso(previo ? 'Sin buzones, quien pasa a correo espera hasta que la campaña tenga uno.' : 'Falta elegir al menos un buzón (abajo).') : null,
        i === n && n > 1 && puede('mails_secuencia')
          ? h('button', { type: 'button', class: 'sm link', onclick: () => { v.mails_secuencia = n - 1; pintar(); } }, 'Quitar este mail') : null));
    }
    if (n < 3 && puede('mails_secuencia')) {
      items.push(h('button', { type: 'button', class: 'sm flujo-agregar', onclick: () => { v.mails_secuencia = n + 1; pintar(); } }, '+ Agregar un mail'));
    }
    items.push(flujoFin('sin', `Si no responde: queda sin respuesta y se vuelve a intentar a los ${DIAS_REINTENTO} días.`));
    return items;
  }

  function linkedin(modo) {
    const plazo = modo !== 'juntos';
    const nota = perfil ? `Perfil ${perfil.nombre ?? perfil.perfil}, ${perfil.sin_nota ? 'sin nota' : 'con una nota corta'}.` : 'Con o sin nota, según el perfil de LinkedIn de la campaña.';
    const sinPerfil = d.dripify_perfiles && (!perfil || !perfil.listo) ? flujoAviso('El perfil de LinkedIn no está listo: se configura en Administración → LinkedIn.') : null;
    const cierre = {
      linkedin: () => flujoFin('sin', `Se frena en Dripify: sin respuesta, nuevo intento a los ${DIAS_REINTENTO} días.`),
      linkedin_luego_correo: () => flujoFin('pasa', 'Pasa a correo'),
      juntos: () => flujoFin('sin', 'Termina lo de LinkedIn.'),
    }[modo];
    return [
      flujoNodo('li', 'Invitación a conectar', nota, sinPerfil),
      flujoRama([
        ['Acepta',
          flujoNodo('li', 'Mensaje 1', 'Gracias, la tesis en dos o tres líneas y una pregunta.'),
          flujoEspera('los días que programa la campaña de Dripify'),
          flujoNodo('li', 'Mensaje 2', 'Si no contestó: un ángulo nuevo.'),
          plazo ? flujoEspera(dias('dias_sin_responder'), ' días sin respuesta') : null,
          cierre()],
        plazo ? ['No acepta', flujoEspera(dias('dias_sin_aceptar'), ' días sin aceptar'), cierre()]
          : ['No acepta', flujoFin('sin', 'La invitación queda pendiente en Dripify.')],
      ], { unir: modo === 'linkedin_luego_correo' }),
    ];
  }

  function pintar() {
    ecos.clear();
    const modo = v.canales;
    const inicio = (t) => h('div', { class: 'flujo-inicio' }, t);
    let cuerpo;
    if (!modo) cuerpo = [h('p', { class: 'muted small m0' }, 'Elegí por dónde sale la campaña para ver y ajustar su secuencia.')];
    else if (modo === 'correo') cuerpo = serie(inicio('Persona nueva, con mail'), ...correo());
    else if (modo === 'linkedin') cuerpo = serie(inicio('Persona nueva, con LinkedIn'), ...linkedin(modo));
    else if (modo === 'linkedin_luego_correo') {
      cuerpo = serie(inicio('Persona nueva: con LinkedIn arranca por LinkedIn; sin LinkedIn, directo al mail 1'), ...linkedin(modo),
        flujoNodo('gw', 'Se frena en Dripify', 'El gateway la pausa en LinkedIn y recién ahí libera el correo.'), ...correo({ previo: true }));
    } else {
      cuerpo = serie(inicio('Persona nueva'), flujoRama([['LinkedIn', ...linkedin(modo)], ['Correo', ...correo()]]));
    }
    dibujo.replaceChildren(...[
      h('div', { class: 'flujo' }, cuerpo),
      modo ? h('p', { class: 'small muted flujo-pie' }, 'En cualquier paso, si la persona responde, sale de la secuencia por todos los canales y la atiende el bot del canal por el que respondió.') : null,
      // El valor de los mails viaja en un campo oculto: lo cambian «+ Agregar» y «Quitar».
      h('input', { type: 'hidden', name: 'mails_secuencia', value: v.mails_secuencia ?? '' })].filter(Boolean));
  }
  caja.repintar = pintar;
  pintar();
  caja.append(tarjetas, dibujo);
  return caja;
}

// En el formulario de la campaña: el dibujo avisa si faltan buzones mientras se tildan.
function conSecuencia(form) {
  form.addEventListener('change', (ev) => {
    if (ev.target.closest?.('[data-col="buzones"]')) form.querySelector('.secuencia')?.repintar();
  });
  return form;
}

// Lo del bloque «Canales y ritmo»: primero los canales y la secuencia, dibujados, y después lo demás.
function camposRitmo(cols, campos, k, d, envolver = (el) => el, abrir = () => false) {
  const sec = campos.filter((c) => CAMPOS_SECUENCIA.includes(c.clave));
  const resto = campos.filter((c) => !CAMPOS_SECUENCIA.includes(c.clave));
  const candado = sec.some((c) => !c.editable) ? h('span', { class: 'lock' }, ' 🔒 lo cambia Biguá') : null;
  const enAjustes = new Set(resto);
  return [
    sec.length ? h('div', {}, h('label', {}, 'Canales y secuencia', candado), secuenciaEditor(sec, k, d)) : null,
    ...partirOpcionales([...cols, ...resto], (c) => (enAjustes.has(c) ? k.ajustes[c.clave] : k[c.clave]),
      (c) => (enAjustes.has(c) ? envolver(campoCampana(c, k.ajustes[c.clave], d), c) : field(conCandado(c), columnaInput(c, k, d), pistaColumna(c, d))), abrir),
  ];
}

// Una línea por sección, para leer la campaña entera sin abrir nada (docs/21 §3.2).
function resumenBloque(b, k, d) {
  const a = k.ajustes;
  const tipo = d.tipos.find((t) => t.clave === k.tipo)?.titulo ?? k.tipo;
  const corto = (t, n = 70) => (t && t.length > n ? `${t.slice(0, n)}…` : t);
  switch (b) {
    case 'objetivo': return [tipo, k.inicio || k.fin ? `${k.inicio ?? '…'} → ${k.fin ?? '…'}` : null].filter(Boolean).join(' · ');
    case 'propuesta': return corto(a.propuesta) ?? 'Sin propuesta';
    case 'audiencia': return [corto(a.icp, 40), a.roles_objetivo?.length ? plural(a.roles_objetivo.length, 'cargo', 'cargos') : null].filter(Boolean).join(' · ') || 'Sin audiencia';
    case 'mensajes': return corto(d.efectivos.valores.llamado_accion);
    case 'respuestas': return a.positivos?.length ? plural(a.positivos.length, 'positivo definido', 'positivos definidos') : 'Sin positivos propios';
    case 'ritmo': {
      const canales = OPCIONES_CANALES.find((o) => o.clave === a.canales)?.titulo ?? 'Sin canales';
      const li = a.canales && a.canales !== 'correo';
      return [canales, a.canales && a.canales !== 'linkedin' ? (k.buzones.length ? plural(k.buzones.length, 'buzón', 'buzones') : 'sin buzones') : null,
        `${k.cuentas_por_dia} cuentas por día`, li && k.dripify_perfil ? `perfil ${k.dripify_perfil}` : null,
        li && k.dripify_campana_id ? `Dripify ${k.dripify_campana_id}` : li && d.dripify_defecto ? `Dripify por defecto (${d.dripify_defecto})` : null].filter(Boolean).join(' · ');
    }
    case 'avanzado': return `Calibra ${k.calibracion_mails} mails`;
    default: return '';
  }
}

const ORIGEN = { empresa: 'de Empresa', campana: 'de la campaña', tipo: 'del tipo' };

async function campanaView({ clientId, bigua, base, reload }, id) {
  const path = `/clients/${enc(clientId)}/sdr/campanas/${enc(id)}`;
  const d = await api('GET', path);
  const k = d.campana;
  const err = h('p', { class: 'err', role: 'alert' });
  const errEstado = h('p', { class: 'err', role: 'alert' });
  const puedeEstado = d.columnas.find((c) => c.clave === 'estado')?.editable;
  const faltanEn = new Set(d.faltantes.map((f) => f.bloque));

  const cambiarEstado = (estado, btn) => busy(btn, async () => {
    const r = await api('PUT', path, { estado });
    toast({ activa: 'Campaña activada.', pausada: 'Campaña pausada.', terminada: 'Campaña terminada.' }[estado] ?? 'Listo.');
    reload();
    return r;
  }, errEstado);
  const acciones = [];
  if (puedeEstado && (k.estado === 'borrador' || k.estado === 'pausada')) {
    acciones.push(h('button', { class: 'primary', disabled: d.faltantes.length > 0,
      title: d.faltantes.length ? 'Falta completar lo que está marcado' : '', onclick: (ev) => cambiarEstado('activa', ev.currentTarget) }, 'Activar'));
  }
  if (puedeEstado && k.estado === 'activa') acciones.push(h('button', { onclick: (ev) => cambiarEstado('pausada', ev.currentTarget) }, 'Pausar'));
  if (puedeEstado && (k.estado === 'activa' || k.estado === 'pausada')) {
    acciones.push(h('button', { class: 'danger', onclick: () => openDialog('Terminar la campaña', h('p', {},
      `«${k.nombre}» deja de prospectar y no se puede reactivar: para repetirla, se duplica.`), {
      submitLabel: 'Terminar', danger: true,
      submit: async () => { await api('PUT', path, { estado: 'terminada' }); toast('Campaña terminada.'); reload(); return true; },
    }) }, 'Terminar'));
  }
  if (k.estado !== 'terminada') acciones.unshift(h('a', { class: 'btn', href: `${base}/campanas/${k.id}/asistente` }, 'Asistente'));
  if (k.estado !== 'borrador') acciones.unshift(h('a', { class: 'btn', href: `${base}/prospectos/campana/${k.id}` }, 'Prospectos'));
  if (d.pedir_a?.length && k.estado !== 'terminada') {
    acciones.push(h('button', { onclick: () => pedirAUnBot(clientId, d.pedir_a, { campana: k.id }, k.nombre, reload) }, 'Pedirle algo a un bot'));
  }
  acciones.push(h('button', { onclick: () => {
    const nombre = h('input', { name: 'nombre', maxlength: 120, value: `${k.nombre} (copia)` });
    openDialog('Duplicar la campaña', h('div', {}, field('Nombre de la copia', nombre),
      h('p', { class: 'small muted' }, 'Se copian los ajustes, los buzones, el tipo y el volumen, en un borrador nuevo. Las fechas y la campaña de Dripify no.')), {
      submitLabel: 'Duplicar',
      submit: async (fd) => { const r = await api('POST', `${path}/duplicar`, { nombre: fd.get('nombre') }); location.hash = `${base}/campanas/${r.id}`; return true; },
    });
  } }, 'Duplicar'));

  const terminada = k.estado === 'terminada';
  const nota = h('input', { name: '_nota', maxlength: 300, placeholder: 'Opcional: por qué el cambio' });
  const btn = h('button', { type: 'submit', class: 'primary' }, 'Guardar');
  // Se abre sola la primera sección a la que le falta algo; las demás se leen por su resumen.
  const abierta = d.bloques.find((b) => faltanEn.has(b.clave))?.clave;
  const secciones = d.bloques.map((b) => {
    const cols = d.columnas.filter((c) => c.bloque === b.clave && c.clave !== 'estado');
    const campos = d.campos.filter((c) => c.bloque === b.clave);
    if (!cols.length && !campos.length) return null;
    return h('details', { class: 'card bloque campana-sec', open: b.clave === abierta || null },
      h('summary', {}, h('strong', {}, b.titulo), faltanEn.has(b.clave) ? h('span', { class: 'dot d-warn', title: 'Falta completar' }) : null,
        h('span', { class: 'small muted resumen-sec' }, resumenBloque(b.clave, k, d))),
      h('p', { class: 'muted small' }, b.ayuda),
      b.clave === 'ritmo' ? camposRitmo(cols, campos, k, d) : partirOpcionales([...cols, ...campos],
        (c) => (cols.includes(c) ? k[c.clave] : k.ajustes[c.clave]),
        (c) => (cols.includes(c) ? field(conCandado(c), columnaInput(c, k, d), pistaColumna(c, d)) : campoCampana(c, k.ajustes[c.clave], d))));
  });
  const form = conSecuencia(h('form', { class: 'stack' }, secciones,
    terminada ? null : h('div', { class: 'card guardar' }, field('Nota del cambio', nota), err,
      h('div', { class: 'row' }, btn, h('span', { class: 'small muted' }, bigua ? '' : 'Le avisamos al operador de Biguá.')))));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const body = { ...leerColumnas(form, d.columnas), ajustes: leerCampana(form, d.campos), ...(nota.value.trim() ? { nota: nota.value.trim() } : {}) };
    const r = await busy(btn, () => api('PUT', path, body), err);
    if (r) { toast(r.cambios.length ? 'Campaña guardada.' : 'No había cambios.'); reload(); }
  });

  const faltan = d.faltantes.length ? h('section', { class: 'card' },
    h('h2', { class: 'first' }, 'Para activarla falta'),
    h('ul', { class: 'avisos' }, d.faltantes.map((f) => h('li', {}, h('span', { class: 'dot d-warn', 'aria-hidden': 'true' }),
      h('span', { class: 'aviso-texto' }, f.mensaje), f.bloque === 'empresa' ? h('a', { href: `${base}/empresa` }, 'Ir a Empresa') : null)))) : null;
  const vista = h('section', { class: 'card' },
    h('h2', { class: 'first' }, 'Así la van a leer los bots'),
    h('dl', { class: 'efectivos' }, Object.entries(d.efectivos.valores).map(([clave, v]) => [
      h('dt', {}, d.efectivos.titulos?.[clave] ?? clave, ' ', h('span', { class: 'small muted' }, `(${ORIGEN[d.efectivos.origen[clave]] ?? ''})`)),
      h('dd', {}, valorTexto(v))])));
  const volver = (v) => (ev) => {
    const b = ev.currentTarget;
    openDialog('Volver a esta versión', h('p', {}, `Los ajustes de la campaña vuelven a como estaban el ${fmtDate(v.at)}. ` +
      'El estado, el volumen y los buzones no cambian. Queda en el historial y se puede deshacer.'), {
      submitLabel: 'Volver a esta versión',
      submit: async () => {
        const r = await api('POST', `${path}/historial/${v.id}/restaurar`);
        toast(r.cambios.length ? 'Listo: campaña restaurada.' : 'Ya estaba así.');
        reload();
        return true;
      },
    });
    b.blur();
  };
  const historial = d.historial.length
    ? h('table', {}, h('thead', {}, h('tr', {}, ['Cuándo', 'Quién', 'Qué cambió', 'Nota', ''].map((x) => h('th', {}, x)))),
      h('tbody', {}, d.historial.map((v, i) => h('tr', {}, h('td', { class: 'small' }, fmtDate(v.at)),
        h('td', { class: 'small' }, v.por_email ?? (v.por_rol === 'cli' ? 'CLI de Biguá' : '—')), h('td', { class: 'small' }, v.cambios_titulos.join(', ') || '—'),
        h('td', { class: 'small' }, v.nota ?? ''),
        h('td', {}, i === 0 ? h('span', { class: 'badge b-ok' }, 'vigente')
          : terminada ? null : h('button', { class: 'sm', onclick: volver(v) }, 'Volver a esta'))))))
    : h('p', { class: 'muted small' }, 'Todavía no hay cambios registrados.');

  const semillas = await semillasCard({ clientId, path, k, terminada });
  const guardados = await mensajesCard(path);
  return h('div', { class: 'stack' },
    h('a', { href: `${base}/campanas`, class: 'small' }, '← Campañas'),
    h('div', { class: 'row spread' },
      h('div', {}, h('h2', { class: 'first' }, k.nombre, ' ', estadoBadge(k.estado)),
        h('p', { class: 'small muted mono m0' }, k.clave)),
      h('div', { class: 'row' }, acciones)),
    terminada ? h('p', { class: 'note' }, `Terminada el ${fmtDate(k.terminada_at)}. No se edita ni se reactiva: para repetirla, duplicala.`) : null,
    errEstado,
    h('div', { class: 'sdr-grid' }, form, h('div', { class: 'stack sticky' }, faltan, vista)),
    semillas,
    guardados,
    h('section', {}, h('h2', {}, 'Historial de cambios'), historial));
}

// Las cuentas de la campaña que vienen de un archivo (docs/27): en una «Lista del cliente», las que
// el SDR prospecta en el orden del archivo; en cualquier campaña, las semillas del ICP (empresas
// modelo que no reciben nada).
// Las cargas de un destino, con su informe (30 días) y el botón para deshacerlas (docs/27 §4.1).
function resumenCarga(x) {
  const r = x.resumen ?? {};
  if (x.destino === 'no_contactar') {
    return [plural(r.nuevas ?? 0, 'fila nueva en la lista', 'filas nuevas en la lista'),
      r.ya_estaban ? `${plural(r.ya_estaban, 'ya estaba', 'ya estaban')}` : null].filter(Boolean).join(', ');
  }
  return [r.prospectar ? plural(r.prospectar, 'cuenta para prospectar', 'cuentas para prospectar') : null,
    semillasDe(r) ? plural(semillasDe(r), 'semilla', 'semillas') : null,
    r.personas ? plural(r.personas, 'persona', 'personas') : null,
    r.ya_en_registro ? `${plural(r.ya_en_registro, 'ya estaba', 'ya estaban')} en el registro` : null]
    .filter(Boolean).join(', ') || 'nada nuevo';
}

function tablaCargas(clientId, cargas, { vacio, alDeshacer }) {
  if (!cargas.length) return h('p', { class: 'muted small' }, vacio);
  const informe = (x) => async (ev) => {
    const r = await busy(ev.currentTarget, () => api('GET', `/clients/${enc(clientId)}/cargas/${enc(x.id)}/informe`));
    if (!r) return;
    const url = URL.createObjectURL(new Blob([r.csv], { type: 'text/csv;charset=utf-8' }));
    const a = h('a', { href: url, download: r.nombre });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const deshacer = (x) => () => openDialog('Deshacer la carga', h('div', {},
    h('p', {}, x.destino === 'no_contactar'
      ? `Las filas que «${x.archivo}» agregó a No contactar salen de la lista. Lo que ya hicieron (cuentas excluidas, LinkedIn frenado) no vuelve atrás.`
      : `Las cuentas y personas que creó «${x.archivo}» salen del registro. Sólo se puede mientras nadie las haya trabajado ` +
        '(ningún mail, LinkedIn, aprobación ni próximo paso).'),
    h('p', { class: 'small muted' }, 'No se puede volver a hacer: para cargarlas de nuevo, se sube el archivo otra vez.')), {
    submitLabel: 'Deshacer', danger: true,
    submit: async () => {
      const r = await api('POST', `/clients/${enc(clientId)}/cargas/${enc(x.id)}/deshacer`);
      const d = r.deshecho;
      toast(d.destino === 'no_contactar' ? `Listo: ${plural(d.filas, 'fila salió', 'filas salieron')} de la lista.`
        : `Listo: ${plural(d.cuentas, 'cuenta salió', 'cuentas salieron')} del registro.`);
      alDeshacer?.(r);
      return true;
    },
  });
  return h('table', {}, h('thead', {}, h('tr', {}, ['Archivo', 'Cuándo', 'Quién', 'Resultado', ''].map((t) => h('th', {}, t)))),
    h('tbody', {}, cargas.map((x) => h('tr', {},
      h('td', {}, x.archivo, x.hoja ? h('div', { class: 'small muted' }, `hoja «${x.hoja}»`) : null),
      h('td', { class: 'small' }, fmtDate(x.creado_at)), h('td', { class: 'small' }, x.por_email),
      h('td', { class: 'small' }, x.estado === 'deshecho'
        ? [h('span', { class: 'badge b-mute' }, 'deshecha'), h('div', { class: 'muted' }, `${fmtDate(x.deshecho_at)}${x.deshecho_por ? ` · ${x.deshecho_por}` : ''}`)]
        : resumenCarga(x)),
      h('td', { class: 'acciones-carga' },
        x.tiene_informe ? h('button', { class: 'sm', type: 'button', onclick: informe(x) }, 'Informe') : null,
        x.estado === 'deshecho' ? null : h('button', { class: 'sm', type: 'button', onclick: deshacer(x) }, 'Deshacer'))))));
}

// Los lotes de la etapa 1 sólo traían semillas, contadas en «nuevas».
const semillasDe = (r) => r.semillas ?? (r.prospectar === undefined ? r.nuevas ?? 0 : 0);

// Los mensajes guardados de la campaña (docs/35 §6): en un cliente con un bot por canal, lo que
// escribió el redactor y en qué quedó. Si la campaña no tiene ninguno, no se muestra nada.
const ESTADO_MENSAJE = { borrador: ['borrador', 'b-mute'], para_aprobar: ['para aprobar', 'b-warn'], listo: ['listo para salir', 'b-ok'],
  enviado: ['enviado', 'b-ok'], descartado: ['descartado', 'b-mute'] };
async function mensajesCard(path) {
  const { resumen, mensajes } = await api('GET', `${path}/mensajes`);
  if (!mensajes.length) return null;
  const suma = (x) => x.mail + x.linkedin;
  const texto = (m) => (m.canal === 'mail' ? [m.asunto ? `Asunto: ${m.asunto}` : null, m.texto]
    : [m.linkedin?.nota ? `Nota: ${m.linkedin.nota}` : null, `Mensaje 1: ${m.linkedin?.mensaje1 ?? ''}`, `Mensaje 2: ${m.linkedin?.mensaje2 ?? ''}`])
    .filter(Boolean).join('\n\n');
  return h('section', { class: 'card' },
    h('h2', { class: 'first' }, 'Mensajes'),
    h('p', { class: 'muted small' }, 'Lo que escribió el redactor para esta campaña. Lo envía el bot de cada canal, tal cual: si hay que corregir un texto, se corrige en su aprobación.'),
    h('ul', { class: 'carga-totales' },
      [[suma(resumen.para_aprobar), 'para aprobar'], [suma(resumen.listos), 'listo para salir', 'listos para salir'],
        [resumen.enviados.linkedin, 'enviado por LinkedIn', 'enviados por LinkedIn'], [resumen.enviados.mail, 'enviado por correo', 'enviados por correo'],
        [suma(resumen.descartados), 'descartado', 'descartados']]
        .map(([n, uno, varios]) => h('li', {}, h('strong', {}, String(n)), ' ', n === 1 || !varios ? uno : varios))),
    h('table', {}, h('thead', {}, h('tr', {}, ['Escrito', 'Persona', 'Paso', 'Estado', 'Texto'].map((x) => h('th', {}, x)))),
      h('tbody', {}, mensajes.map((m) => h('tr', {},
        h('td', { class: 'small' }, fmtDate(m.creado_at)),
        h('td', {}, m.prospecto, m.cuenta ? h('span', { class: 'small muted' }, ` · ${m.cuenta}`) : null),
        h('td', { class: 'small' }, m.paso === 'linkedin' ? 'LinkedIn' : m.paso.replace('mail-', 'mail ')),
        h('td', {}, h('span', { class: `badge ${ESTADO_MENSAJE[m.estado]?.[1] ?? 'b-mute'}` }, ESTADO_MENSAJE[m.estado]?.[0] ?? m.estado),
          m.enviado_at ? h('div', { class: 'small muted' }, fmtDate(m.enviado_at)) : null,
          m.descartado_motivo ? h('div', { class: 'small muted' }, m.descartado_motivo) : null),
        h('td', {}, h('details', {}, h('summary', { class: 'small' }, 'Ver'), h('pre', { class: 'small pre-wrap' }, texto(m)))))))),
    mensajes.length >= 50 ? h('p', { class: 'small muted' }, 'Se muestran los últimos 50.') : null);
}

async function semillasCard({ clientId, path, k, terminada }) {
  const card = h('section', { class: 'card' });
  const lista = h('div');
  const esLista = k.tipo === 'lista';
  const estado = h('div');
  const pintarEstado = async () => {
    if (!esLista) return;
    const { lista: x } = await api('GET', `${path}/lista`);
    estado.replaceChildren(...[h('ul', { class: 'carga-totales' },
      [[x.sin_trabajar, 'sin trabajar'], [x.en_curso, 'en curso'], [x.cerradas, 'excluida o descartada', 'excluidas o descartadas'],
        [x.semillas, 'semilla', 'semillas']]
        .map(([n, uno, varios]) => h('li', {}, h('strong', {}, String(n)), ' ', n === 1 || !varios ? uno : varios))),
    x.cargadas && !x.sin_trabajar ? h('p', { class: 'note' }, 'La lista se terminó: cargá más cuentas o terminá la campaña.') : null]
      .filter(Boolean));
  };
  const pintarLotes = async () => {
    const { cargas } = await api('GET', `/clients/${enc(clientId)}/cargas`);
    lista.replaceChildren(tablaCargas(clientId, cargas.filter((x) => x.campana_id === k.id), {
      vacio: 'Todavía no se cargó ningún archivo en esta campaña.', alDeshacer: () => { pintarLotes(); pintarEstado(); },
    }));
  };
  const subir = h('button', { type: 'button', disabled: terminada || null, onclick: () => cargaArchivoDialog({
    titulo: esLista ? `Subir cuentas a «${k.nombre}»` : `Subir semillas a «${k.nombre}»`, path: `${path}/cargas`, destino: 'campana',
    ayuda: esLista
      ? 'Cada fila es una empresa que el SDR va a prospectar, en el orden del archivo, con la persona de la fila si la trae (si no, busca a ' +
        'quien decide). La nota para el bot es el motivo del primer mail. Con la columna «Uso» en «semilla», la fila es una empresa modelo y ' +
        'no recibe nada. Una empresa que ya está en el registro no se mueve. Nada se guarda hasta confirmar.'
      : 'Empresas que son el modelo de lo que busca esta campaña (clientes o empresas ideales). Quedan en el registro con su rubro, tamaño ' +
        'y nota, marcadas como semillas: el SDR no les escribe. Una empresa que ya está en el registro no se toca. Nada se guarda hasta confirmar.',
    alTerminar: () => { pintarLotes(); pintarEstado(); },
  }) }, 'Subir Excel o CSV');
  card.append(
    h('div', { class: 'row spread' }, h('h2', { class: 'first' }, esLista ? 'Cuentas de la lista' : 'Semillas del ICP'), subir),
    h('p', { class: 'small muted' }, esLista
      ? 'Las empresas que esta campaña prospecta, cargadas desde un archivo. Para que el SDR no toque a una empresa en ninguna campaña ' +
        '(un cliente o un referido), va a Empresa → No contactar.'
      : 'Las cuentas modelo de esta campaña, cargadas desde un archivo. Para prospectar una lista dada, la campaña tiene que ser de tipo ' +
        '«Lista del cliente». Para que el SDR no toque a una empresa en ninguna campaña, va a Empresa → No contactar.'),
    estado, lista);
  await Promise.all([pintarLotes(), pintarEstado()]);
  return card;
}

// ----- carga de un archivo (docs/27): el mismo paso a paso para la lista de no contactar y para
// las semillas de una campaña. El archivo se lee en el servidor; la confirmación lo vuelve a mandar
// con la huella de la vista previa, así se aplica exactamente lo que se vio.

const MAX_ARCHIVO = 3 * 1024 * 1024;

function aBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const RESULTADO_CARGA = {
  nueva: ['entra', 'b-ok'], ya_estaba: ['ya estaba', 'b-mute'], repetida: ['repetida en el archivo', 'b-mute'],
  ya_en_registro: ['ya está en el registro', 'b-warn'], ya_era_semilla: ['ya era semilla', 'b-mute'],
  suma_contacto: ['otra persona de la misma empresa', 'b-ok'], suma_a_existente: ['ya estaba: suma el contacto', 'b-ok'],
  ya_existe: ['la persona ya está', 'b-mute'], no_contactar: ['en no contactar', 'b-err'], suprimida: ['pidió la baja', 'b-err'],
};
const USO_CARGA = { prospectar: 'prospectar', semilla: 'semilla' };
const resultadoBadge = (r) => { const [label, cls] = RESULTADO_CARGA[r] ?? [r ?? '—', 'b-mute']; return h('span', { class: `badge ${cls}` }, label); };
const ENTRA_COMO = { dominio: 'dominio', empresa: 'nombre', email: 'mail' };
const ESTADO_CUENTA = { en_investigacion: 'en investigación', en_contacto: 'en contacto', en_pausa: 'en pausa', excluida: 'excluida', descartada: 'descartada' };

// opciones: { titulo, path (sin /previa), destino: 'no_contactar' | 'campana', ayuda, alTerminar(r) }
function cargaArchivoDialog({ titulo, path, destino, ayuda, alTerminar }) {
  let estado = null; // { archivo, nombre, hoja, mapeo, previa }
  const errLocal = h('p', { class: 'err', role: 'alert' });
  const pasos = h('div', { class: 'stack' });
  const archivo = h('input', { type: 'file', accept: '.xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

  const cuerpo = () => ({ archivo: estado.archivo, nombre: estado.nombre, ...(estado.hoja ? { hoja: estado.hoja } : {}),
    ...(estado.mapeo ? { mapeo: estado.mapeo } : {}) });

  async function previa() {
    errLocal.textContent = '';
    pasos.replaceChildren(h('p', { class: 'muted small' }, 'Leyendo el archivo…'));
    try {
      estado.previa = await api('POST', `${path}/previa`, cuerpo());
      estado.hoja = estado.previa.hoja;
      estado.mapeo = estado.previa.mapeo;
      pintar();
    } catch (e) { pasos.replaceChildren(); errLocal.textContent = e.message; }
  }

  archivo.addEventListener('change', async () => {
    const f = archivo.files?.[0];
    if (!f) return;
    if (f.size > MAX_ARCHIVO) { errLocal.textContent = 'El archivo pasa los 3 MB: partilo en dos o guardá sólo la hoja que se carga.'; return; }
    estado = { archivo: aBase64(await f.arrayBuffer()), nombre: f.name, hoja: null, mapeo: null, previa: null };
    await previa();
  });

  function mapeoUI(p) {
    const ejemplo = (i) => p.muestra.map((f) => f[i]).find((x) => x) ?? '';
    const filas = p.campos.map((c) => {
      const sel = h('select', { 'aria-label': c.titulo },
        c.obligatorio ? null : h('option', { value: '' }, '— no usar —'),
        p.encabezados.map((e, i) => h('option', { value: String(i), selected: p.mapeo[c.clave] === i || null },
          `${e}${ejemplo(i) ? ` (ej.: ${String(ejemplo(i)).slice(0, 40)})` : ''}`)));
      if (p.mapeo[c.clave] === undefined && !c.obligatorio) sel.value = '';
      sel.addEventListener('change', () => {
        const m = { ...estado.mapeo };
        if (sel.value === '') delete m[c.clave]; else m[c.clave] = Number(sel.value);
        // Una columna va a un solo campo: se saca de donde estaba.
        for (const [k, v] of Object.entries(m)) if (k !== c.clave && v === m[c.clave]) delete m[k];
        estado.mapeo = m;
        previa();
      });
      return field(`${c.titulo}${c.obligatorio ? ' *' : ''}`, sel);
    });
    const hoja = p.hojas.length > 1 ? field('Hoja', (() => {
      const sel = h('select', {}, p.hojas.map((x) => h('option', { value: x, selected: x === p.hoja || null }, x)));
      sel.addEventListener('change', () => { estado.hoja = sel.value; estado.mapeo = null; previa(); });
      return sel;
    })()) : null;
    return h('details', { class: 'card', open: true }, h('summary', {}, h('strong', {}, 'Columnas'),
      h('span', { class: 'small muted' }, ' · propuestas por el encabezado; corregilas si hace falta')),
    h('div', { class: 'carga-mapeo' }, hoja, filas));
  }

  function totalesUI(p) {
    const t = p.totales;
    const items = destino === 'no_contactar'
      ? [[t.nuevas, 'entra a la lista', 'entran a la lista'], [t.por_dominio, 'por dominio'], [t.por_nombre, 'por nombre, sin dominio'],
        [t.mails, 'mail de un contacto', 'mails de contactos'], [t.ya_estaban, 'ya estaba', 'ya estaban'],
        [t.repetidas, 'repetida en el archivo', 'repetidas en el archivo'], [t.invalidas, 'fila con errores', 'filas con errores']]
      : [[t.prospectar, 'cuenta para prospectar', 'cuentas para prospectar'], [t.semillas, 'semilla nueva', 'semillas nuevas'],
        [t.personas, 'persona nueva', 'personas nuevas'], [t.sin_dominio, 'sin dominio'],
        [t.suma_a_existente, 'ya estaba en investigación (suma sus contactos)', 'ya estaban en investigación (suman sus contactos)'],
        [t.ya_en_registro, 'ya está en el registro (no se toca)', 'ya están en el registro (no se tocan)'],
        [t.ya_eran_semilla, 'ya era semilla', 'ya eran semillas'], [t.repetidas, 'repetida en el archivo', 'repetidas en el archivo'],
        [t.personas_ya_existen, 'persona ya estaba', 'personas ya estaban'],
        [t.personas_bloqueadas, 'persona en no contactar o con baja', 'personas en no contactar o con baja'],
        [t.en_no_contactar, 'también en no contactar'], [t.invalidas, 'fila con errores', 'filas con errores']];
    const efecto = p.efecto && (p.efecto.cuentas_excluidas || p.efecto.cuentas_en_marcha || p.efecto.frenos) ? h('div', { class: 'note' },
      h('strong', {}, 'Al confirmar: '),
      [p.efecto.cuentas_excluidas ? `${plural(p.efecto.cuentas_excluidas, 'cuenta en investigación queda excluida', 'cuentas en investigación quedan excluidas')}` : null,
        p.efecto.cuentas_en_marcha ? `${plural(p.efecto.cuentas_en_marcha, 'cuenta ya en contacto deja', 'cuentas ya en contacto dejan')} de recibir mensajes nuevos` : null,
        p.efecto.frenos ? `${plural(p.efecto.frenos, 'persona cargada en Dripify se frena', 'personas cargadas en Dripify se frenan')}` : null]
        .filter(Boolean).join('; '), '.',
      p.efecto.cuentas?.length ? h('div', { class: 'small muted' }, p.efecto.cuentas.map((k) => `${k.nombre} (${ESTADO_CUENTA[k.estado] ?? k.estado})`).join(', ')) : null)
      : null;
    return h('div', { class: 'stack' },
      h('p', {}, `${plural(t.filas, 'fila', 'filas')} en «${estado.nombre}»${p.hoja ? `, hoja «${p.hoja}»` : ''}${p.campana ? `, para la campaña «${p.campana.nombre}»` : ''}.`),
      h('ul', { class: 'carga-totales' }, items.filter(([n]) => n).map(([n, uno, varios]) => h('li', {}, h('strong', {}, String(n)), ' ', n === 1 || !varios ? uno : varios))),
      efecto);
  }

  function filasUI(p) {
    const problemas = [...p.invalidas.map((x) => `renglón ${x.renglon}: ${x.motivo}`),
      ...p.avisos.map((x) => `renglón ${x.renglon}: ${x.avisos.join('; ')}`)];
    const cabeza = destino === 'no_contactar' ? ['Renglón', 'Empresa', 'Entra como', 'Motivo'] : ['Renglón', 'Empresa', 'Dominio', 'Uso', 'Contacto', 'Qué pasa'];
    const fila = (f) => (destino === 'no_contactar'
      ? h('tr', {}, h('td', { class: 'small' }, String(f.renglon)), h('td', {}, f.empresa ?? '—'),
        h('td', { class: 'small' }, f.error ? h('span', { class: 'badge b-err' }, f.error)
          : f.entradas.map((e) => h('div', {}, `${ENTRA_COMO[e.tipo]}: `, h('span', { class: 'mono' }, e.valor), ' ', resultadoBadge(e.resultado)))),
        h('td', { class: 'small' }, f.motivo ?? '—'))
      : h('tr', {}, h('td', { class: 'small' }, String(f.renglon)),
        h('td', {}, f.empresa ?? '—', f.vertical ? h('div', { class: 'small muted' }, f.vertical) : null), h('td', { class: 'small mono' }, f.dominio ?? '—'),
        h('td', { class: 'small' }, USO_CARGA[f.uso] ?? '—'),
        h('td', { class: 'small' }, f.persona ? [h('div', {}, f.persona.nombre, f.persona.cargo ? ` · ${f.persona.cargo}` : ''),
          f.persona.email ? h('div', { class: 'mono' }, f.persona.email) : null, f.persona.resultado ? resultadoBadge(f.persona.resultado) : null] : '—'),
        h('td', { class: 'small' }, f.error ? h('span', { class: 'badge b-err' }, f.error) : resultadoBadge(f.resultado),
          f.existente ? h('div', { class: 'muted' }, `${ESTADO_CUENTA[f.existente.estado] ?? f.existente.estado}${f.existente.campana ? `, campaña «${f.existente.campana}»` : ''}`) : null,
          f.en_no_contactar ? h('div', { class: 'muted' }, 'está en no contactar') : null)));
    return h('div', { class: 'stack' },
      problemas.length ? h('details', {}, h('summary', { class: 'small' }, `${plural(problemas.length, 'renglón para revisar', 'renglones para revisar')}`),
        h('ul', { class: 'small' }, problemas.slice(0, 50).map((x) => h('li', {}, x)))) : null,
      h('div', { class: 'carga-tabla' }, h('table', {}, h('thead', {}, h('tr', {}, cabeza.map((x) => h('th', {}, x)))),
        h('tbody', {}, p.filas.map(fila)))),
      p.totales.filas > p.filas.length ? h('p', { class: 'small muted' }, `Se muestran las primeras ${p.filas.length} filas.`) : null);
  }

  function pintar() {
    const p = estado.previa;
    pasos.replaceChildren(mapeoUI(p), totalesUI(p), filasUI(p));
  }

  dlg.classList.add('ancho');
  dlg.addEventListener('close', () => dlg.classList.remove('ancho'), { once: true });
  openDialog(titulo, h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, ayuda),
    field('Archivo (Excel .xlsx o CSV, hasta 2.000 filas)', archivo),
    errLocal, pasos), {
    submitLabel: 'Confirmar la carga',
    submit: async () => {
      if (!estado?.previa) throw new Error('Elegí un archivo y revisá la vista previa antes de confirmar.');
      const r = await api('POST', path, { ...cuerpo(), huella: estado.previa.huella });
      toast(`Listo: ${plural(r.lote.resumen.nuevas, 'fila cargada', 'filas cargadas')}.`);
      alTerminar?.(r);
      return true;
    },
  });
}

// ----- no contactar

const ORIGEN_NC = { manual: 'a mano', archivo: 'archivo', hubspot: 'HubSpot', baja: 'pidió la baja' };
async function noContactarCard(clientId) {
  const card = h('section', { class: 'card', id: 'no-contactar' });
  const path = `/clients/${enc(clientId)}/no-contactar`;
  const salida = h('div', { class: 'small', role: 'status' });
  let lista = [];
  const filtro = h('input', { type: 'search', placeholder: 'Buscar en la lista', 'aria-label': 'Buscar en la lista' });
  const cuerpo = h('div');
  const pintarLista = () => {
    const q = filtro.value.trim().toLowerCase();
    const vistas = (q ? lista.filter((x) => x.valor.includes(q) || (x.nombre ?? '').toLowerCase().includes(q) || (x.motivo ?? '').toLowerCase().includes(q)) : lista);
    const muestra = vistas.slice(0, 200);
    cuerpo.replaceChildren(!lista.length ? h('p', { class: 'muted small' }, 'La lista está vacía.') : h('div', {},
      h('table', {}, h('thead', {}, h('tr', {}, ['Empresa, dominio o mail', 'Motivo', 'Cargado', ''].map((x) => h('th', {}, x)))),
        h('tbody', {}, muestra.map((x) => h('tr', {},
          h('td', {}, x.tipo === 'empresa' ? h('span', {}, x.nombre ?? x.valor) : h('span', { class: 'mono' }, x.valor),
            h('div', { class: 'small muted' }, { dominio: 'dominio y sus subdominios', email: 'mail', empresa: 'empresa por nombre, con cualquier forma societaria', linkedin: 'perfil de LinkedIn' }[x.tipo] ?? x.tipo)),
          h('td', { class: 'small' }, x.motivo ?? '—'),
          h('td', { class: 'small' }, fmtDate(x.at), x.por_email ? h('div', { class: 'muted' }, x.por_email) : null,
            x.lote_archivo ? h('div', { class: 'muted' }, `desde «${x.lote_archivo}»`) : null,
            h('div', { class: 'muted' }, (x.origenes ?? ['manual']).map((o) => ORIGEN_NC[o] ?? o).join(' · '))),
          // Lo que viene sólo del CRM o de una baja no se quita a mano: el CRM lo saca cuando deje de traerlo.
          h('td', {}, (x.origenes ?? ['manual']).some((o) => o === 'manual' || o === 'archivo') ? h('button', { class: 'sm', type: 'button', onclick: async (ev) => {
            const r = await busy(ev.currentTarget, () => api('POST', `${path}/quitar`, { valores: [x.valor] }));
            if (r) { pintar(r); toast(r.quitados ? `${x.valor} salió de la lista.` : `${x.valor} sigue en la lista por otro origen.`); }
          } }, 'Quitar') : null))))),
      vistas.length > muestra.length ? h('p', { class: 'small muted' }, `Se muestran ${muestra.length} de ${vistas.length}: buscá para encontrar el resto.`) : null));
  };
  filtro.addEventListener('input', pintarLista);
  const totales = h('span', { class: 'badge b-mute' });
  // La sincronización desde el CRM: cuándo fue la última y, si quedó sospechosa, las bajas que esperan.
  const sync = h('div');
  const pintarSync = (ss) => sync.replaceChildren(...(ss ?? []).map((s) => h('div', { class: s.estado === 'sospechosa' || s.atrasada ? 'note' : 'small muted' },
    `Desde ${ORIGEN_NC[s.origen] ?? s.origen}: `, s.ultima_at ? `última sincronización el ${fmtDate(s.ultima_at)}` : 'todavía no terminó ninguna sincronización',
    s.atrasada ? ' (hace más de 48 horas: los bots no cargan personas nuevas hasta que se sincronice)' : '', '. ',
    s.estado === 'sospechosa' ? h('span', {}, `Habría quitado ${s.sospechosa?.quitaria ?? '?'} de ${s.sospechosa?.de ?? '?'} entradas de una vez y no quitó ninguna. `,
      h('button', { class: 'sm', type: 'button', onclick: async (ev) => {
        const v = await busy(ev.currentTarget, () => api('POST', `${path}/sincronizacion/aceptar`, { origen: s.origen, previa: true }));
        if (!v) return;
        if (!window.confirm(`Salen ${v.quitaria.length} entradas de la lista (${v.siguen_por_otro_origen} siguen por otro origen). ¿Aceptar las bajas?`)) return;
        const r = await busy(ev.currentTarget, () => api('POST', `${path}/sincronizacion/aceptar`, { origen: s.origen }));
        if (r) { pintar(r); toast(`${plural(r.quitadas, 'entrada salió', 'entradas salieron')} de la lista.`); }
      } }, 'Ver y aceptar las bajas')) : null)));
  const pintar = (r) => {
    lista = r.no_contactar;
    pintarSync(r.sincronizacion);
    totales.textContent = `${plural(r.totales.dominios, 'dominio', 'dominios')} · ${plural(r.totales.emails, 'mail', 'mails')} · ${plural(r.totales.empresas ?? 0, 'empresa', 'empresas')}`;
    filtro.hidden = lista.length < 15;
    pintarLista();
  };
  const informar = (r) => {
    const partes = [`${plural(r.agregados, 'agregado', 'agregados')}`];
    if (r.ya_estaban) partes.push(`${r.ya_estaban} ya estaban`);
    salida.replaceChildren(h('p', {}, `${partes.join(', ')}.`),
      r.invalidas?.length ? h('div', { class: 'err' }, `${plural(r.invalidas.length, 'renglón no tiene', 'renglones no tienen')} un dominio, un mail o un nombre válido: `,
        r.invalidas.slice(0, 5).map((x) => `renglón ${x.renglon} («${x.texto}»)`).join(', '), r.invalidas.length > 5 ? '…' : '') : null);
  };
  const informarEfecto = (e) => {
    if (!e || !(e.cuentas_excluidas || e.cuentas_en_marcha || e.frenos)) return;
    salida.append(h('p', { class: 'small' }, [
      e.cuentas_excluidas ? plural(e.cuentas_excluidas, 'cuenta en investigación quedó excluida', 'cuentas en investigación quedaron excluidas') : null,
      e.cuentas_en_marcha ? `${plural(e.cuentas_en_marcha, 'cuenta en contacto ya no recibe', 'cuentas en contacto ya no reciben')} nada nuevo` : null,
      e.frenos ? `${plural(e.frenos, 'persona se frena', 'personas se frenan')} en Dripify en la próxima vuelta` : null].filter(Boolean).join('; ') + '.'));
  };
  const err = h('p', { class: 'err', role: 'alert' });
  const valor = h('input', { id: 'nc-valor', required: true, maxlength: 300, placeholder: 'empresa.com, persona@empresa.com o el nombre de la empresa' });
  const motivo = h('input', { id: 'nc-motivo', maxlength: 200, placeholder: 'Cliente actual, competidor, pidió que no…' });
  const agregar = h('button', { type: 'submit', class: 'primary' }, 'Agregar');
  const alta = h('form', { class: 'nc-alta' }, field('Dominio, mail o empresa', valor), field('Motivo', motivo), agregar);
  alta.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const r = await busy(agregar, () => api('POST', path, { valor: valor.value, ...(motivo.value.trim() ? { motivo: motivo.value.trim() } : {}) }), err);
    if (r) { pintar(r); informar(r); informarEfecto(r.efecto); valor.value = ''; motivo.value = ''; valor.focus(); }
  });
  const lotes = h('div');
  const pintarLotes = async () => {
    const { cargas } = await api('GET', `/clients/${enc(clientId)}/cargas`);
    const deLista = cargas.filter((x) => x.destino === 'no_contactar');
    lotes.replaceChildren(...(deLista.length ? [h('details', {}, h('summary', { class: 'small' }, `Cargas desde archivo (${deLista.length})`),
      tablaCargas(clientId, deLista, { alDeshacer: async () => { pintar(await api('GET', path)); pintarLotes(); } }))] : []));
  };
  const subir = h('button', { type: 'button', onclick: () => cargaArchivoDialog({
    titulo: 'Subir un Excel a no contactar', path: `${path}/cargas`, destino: 'no_contactar',
    ayuda: 'Clientes, referidos, partners: cada fila es una empresa que el SDR no toca en ninguna campaña. Con sitio web entra por dominio; ' +
      'sin sitio, por el nombre (sin importar la forma societaria). El motivo queda a la vista en la lista. Nada se guarda hasta confirmar.',
    alTerminar: (r) => { pintar(r); informarEfecto(r.efecto); pintarLotes(); },
  }) }, 'Subir Excel o CSV');
  const pegar = h('button', { type: 'button', onclick: () => openDialog('Pegar una lista', h('div', {},
    h('p', { class: 'small muted' }, 'Un dominio, un mail o el nombre de una empresa por renglón. Después de una coma, el motivo (opcional).'),
    h('textarea', { name: 'csv', rows: 10, required: true, placeholder: 'empresa.com, Cliente actual\npersona@otra.com, Pidió que no\nAgrícola Ortiz, Referido de Juan' })), {
    submitLabel: 'Agregar',
    submit: async (fd) => { const r = await api('POST', path, { csv: fd.get('csv') }); pintar(r); informar(r); informarEfecto(r.efecto); return true; },
  }) }, 'Pegar una lista');
  card.append(
    h('div', { class: 'row spread' }, h('h2', { class: 'first' }, 'No contactar'), totales),
    sync,
    h('p', { class: 'small muted' }, 'Empresas y personas a las que el SDR no les escribe nunca, de ninguna campaña ni canal: clientes actuales, ' +
      'partners, competidores, quien pidió que no. El gateway la hace cumplir: una empresa de la lista queda excluida y nadie de ella ' +
      'recibe mails ni invitaciones de LinkedIn. Un dominio cubre también sus subdominios; una empresa por nombre vale con cualquier forma ' +
      'societaria («Ortiz y Cía. Ltda.» es «Ortiz»). Si alguien de esa empresa ya está en marcha, se frena.'),
    alta, err,
    h('div', { class: 'row' }, subir, pegar,
      h('span', { class: 'small muted' }, 'Un Excel con la columna de la empresa (y, si hay, sitio web, motivo y mail del contacto).')),
    salida, lotes, filtro, cuerpo);
  pintar(await api('GET', path));
  await pintarLotes();
  return card;
}

// ----- canales

// Canales (docs/29 §Pestañas): lo que el cliente conecta y ve. El correo se carga acá; de
// LinkedIn se ve el estado, y su configuración técnica es de Biguá (Administración).
async function canalesView({ clientId, data, bigua, base, reload }) {
  const resumen = await api('GET', `/clients/${enc(clientId)}/resumen`);
  const configurar = bigua ? h('a', { class: 'btn', href: `${base}/admin/integraciones` }, 'Configurar') : null;
  const d = resumen.dripify;
  const linkedin = h('section', { class: 'card' },
    h('div', { class: 'row spread' }, h('h2', { class: 'first' }, 'LinkedIn · Dripify'),
      h('div', { class: 'row' }, !d?.cargado ? h('span', { class: 'badge b-mute' }, 'sin cargar') : d.ultimo_error ? h('span', { class: 'badge b-err' }, 'con error')
        : h('span', { class: 'badge b-ok' }, 'cargado'), configurar)),
    h('p', { class: 'small muted' }, bigua
      ? 'La cuenta de Dripify del cliente y su campaña: la API key, la campaña y el webhook se configuran en Administración.'
      : 'La cuenta de Dripify del cliente y su campaña. La conecta Biguá: si querés sumar LinkedIn, pedíselo.'),
    d?.ultimo_ok_at ? h('p', { class: 'small' }, `Última respuesta buena de Dripify: ${fmtDate(d.ultimo_ok_at)}`) : null,
    d?.ultimo_error ? h('p', { class: 'small err' }, d.ultimo_error) : null);
  const pronto = (titulo, texto) => h('div', { class: 'card' },
    h('div', { class: 'row spread' }, h('strong', {}, titulo), h('span', { class: 'badge b-mute' }, 'próximamente')),
    h('p', { class: 'small muted' }, texto));
  return h('div', { class: 'stack' },
    h('section', { class: 'stack' }, h('h2', { class: 'first' }, 'Correo'), mailboxesView(data, reload),
      h('h3', {}, 'Dominios'), await domainsView(clientId, reload)),
    h('section', { class: 'stack' }, h('h2', {}, 'LinkedIn'), linkedin));
}

// ----- administración (sólo Biguá)

function sdrTecnico(clientId, sdr, reload) {
  const t = sdr.tecnico;
  const modo = t?.modo ?? 'operado';
  const form = h('form', { class: 'card' },
    h('h2', { class: 'first' }, t ? 'Configuración del SDR' : 'Activar el SDR'),
    h('div', { class: 'cols2' },
      field('Canal de reglas', h('select', { name: 'canal' },
        ['estable', 'canario'].map((x) => h('option', { value: x, selected: t?.canal === x }, x)))),
      field('Zona horaria', h('input', { name: 'zona_horaria', value: t?.zona_horaria ?? 'America/Argentina/Buenos_Aires' }))),
    field('Calibración: mails nuevos que se aprueban en el chat', h('input', { name: 'calibracion_mails', type: 'number', min: 0, max: 500, value: t?.calibracion_mails ?? 20 }),
      t ? `Van ${t.calibracion_usadas} aprobados y enviados. En 0, los mails salen sin aprobación previa.` : 'Por defecto, 20.'),
    h('label', {}, 'Bots activos'),
    h('p', { class: 'small muted' }, 'El equipo es uno por canal (docs/35): el orquestador (Director), senales, redactor, y linkedin y correo según los canales de las campañas; guardian_crm si el cliente tiene HubSpot. El vocero vive en otra cuenta de Grok.'),
    h('div', { class: 'stack' }, sdr.bots.map((b) => h('label', { class: 'check', title: sdr.bots_catalogo?.[b]?.descripcion ?? '' },
      h('input', { type: 'checkbox', name: 'bot', value: b, checked: t ? t.bots_activos.includes(b) : (sdr.bots_por_defecto ?? []).includes(b),
        disabled: Boolean(sdr.bots_catalogo?.[b]?.sin_reglas) && !t?.bots_activos.includes(b) }),
      h('span', {}, h('b', {}, b), sdr.bots_catalogo?.[b] ? h('span', { class: 'small muted' }, ` · ${sdr.bots_catalogo[b].sin_reglas ? 'todavía sin reglas publicadas · ' : ''}${sdr.bots_catalogo[b].descripcion}`) : null)))),
    h('fieldset', {}, h('legend', {}, 'Modo de operación'),
      h('label', { class: 'check' }, h('input', { type: 'radio', name: 'modo', value: 'operado', checked: modo === 'operado' }),
        'Operado por Biguá: el volumen, los buzones y los mails extrapolados los decide Biguá'),
      h('label', { class: 'check' }, h('input', { type: 'radio', name: 'modo', value: 'autogestionado', checked: modo === 'autogestionado' }),
        'Autogestionado: los decide el cliente'),
      field('Tope de cuentas nuevas por día para el cliente', h('input', { name: 'tope_cuentas_dia', type: 'number', min: 0, max: 100, value: t?.tope_cuentas_dia ?? '' }),
        'Sólo cuenta en modo autogestionado. Vacío: sin tope (hasta 100).')),
    h('fieldset', {}, h('legend', {}, 'Quién aprueba los mensajes'),
      [['bigua', 'Biguá, en el chat del orquestador'], ['cliente_y_bigua', 'El cliente o Biguá: vale la primera decisión'],
        ['cliente', 'Sólo el cliente: Biguá puede rechazar, no aprobar']].map(([x, label]) => h('label', { class: 'check' },
        h('input', { type: 'radio', name: 'aprueba', value: x, checked: (t?.aprueba ?? 'cliente_y_bigua') === x }), label)),
      h('p', { class: 'small muted' }, 'Vale para los mails de primer contacto, y las respuestas a positivos. Lo demás lo aprueba siempre Biguá.')),
    t?.version_fija ? h('p', { class: 'note' }, `Este cliente está fijado a la versión ${t.version_fija} de las reglas (se cambia por la CLI).`) : null);
  const err = h('p', { class: 'err', role: 'alert' });
  const btn = h('button', { type: 'submit', class: 'primary' }, t ? 'Guardar configuración' : 'Activar el SDR');
  form.append(err, h('div', { class: 'row' }, btn));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(form);
    const tope = String(fd.get('tope_cuentas_dia') ?? '').trim();
    const body = {
      canal: fd.get('canal'), zona_horaria: String(fd.get('zona_horaria')).trim(),
      calibracion_mails: Number(fd.get('calibracion_mails')), bots_activos: fd.getAll('bot'),
      modo: fd.get('modo') ?? 'operado', tope_cuentas_dia: tope === '' ? null : Number(tope),
      aprueba: fd.get('aprueba') ?? 'cliente_y_bigua',
    };
    const guardar = () => api('PUT', `/clients/${enc(clientId)}/sdr/config`, body);
    if (!t) {
      const r = await busy(btn, guardar, err);
      if (r) { toast('SDR activado. Ahora cargá los ajustes en Empresa.'); reload(); }
      return;
    }
    // Primero la vista previa: qué cambia para los bots, campo por campo (docs/38 §5.4).
    const previa = await busy(btn, () => api('PUT', `/clients/${enc(clientId)}/sdr/config`, { ...body, previa: true }), err);
    if (!previa) return;
    if (!previa.cambios.length) { toast('No hay cambios para guardar.'); return; }
    const valor = (x) => (x === null || x === undefined ? 'sin valor' : Array.isArray(x) ? x.join(', ') || '—' : String(x));
    openDialog('Cambiar la configuración del SDR', h('div', { class: 'stack' },
      h('p', { class: 'small muted' }, 'Vista previa: todavía no cambió nada.'),
      ...previa.cambios.map((c) => h('div', { class: 'card bloque' },
        h('strong', {}, c.titulo), h('div', { class: 'small' }, `${valor(c.antes)} → ${valor(c.despues)}`),
        h('ul', {}, c.que_cambia.map((x) => h('li', { class: 'small' }, x)))))), {
      submitLabel: 'Guardar configuración',
      submit: async () => { await guardar(); toast('Configuración guardada.'); reload(); return true; },
    });
  });
  return form;
}

// Las routines por consulta de los bots activos (docs/36): Grok consulta eventos_nuevos dentro de su
// franja y despierta al bot cuando hay algo nuevo. Se crean desde el chat de cada bot en Grok; acá se
// ve cuándo consultaron por última vez.
function rutinasConsultaCard(sdr) {
  const rs = sdr.rutinas_consulta ?? [];
  const estado = (x) => x.estado === 'nunca' ? h('span', { class: 'badge b-mute' }, 'todavía no consultó')
    : x.estado === 'atrasada' ? h('span', { class: 'badge b-err' }, 'no consulta') : h('span', { class: 'badge b-ok' }, 'consulta');
  return h('section', { class: 'card stack' },
    h('h2', { class: 'first' }, 'Routines por consulta'),
    h('p', { class: 'small muted' }, 'Grok consulta eventos_nuevos dentro de la franja de cada una y despierta al bot cuando hay algo nuevo. ',
      'Se crean desde el chat de cada bot en Grok (el archivo para Grok dice el mensaje). Mientras no consulten, el bot corre sólo en su horario.'),
    rs.length ? h('table', {},
      h('thead', {}, h('tr', {}, ['Bot', 'Routine', 'Se despierta cuando', 'Franja', 'Última consulta', ''].map((x) => h('th', {}, x)))),
      h('tbody', {}, rs.map((x) => h('tr', {},
        h('td', {}, x.bot), h('td', {}, x.nombre), h('td', { class: 'small' }, x.eventos.join('; ')),
        h('td', {}, h('code', {}, x.franja)),
        h('td', { class: 'small' }, x.ultima_at ? `${fmtDate(x.ultima_at)} · ${x.items} en la lista` : '—'),
        h('td', {}, estado(x))))))
      : h('p', { class: 'small muted' }, 'Ninguna routine de los bots activos se despierta por consulta.'));
}

// LinkedIn por Dripify: un perfil de LinkedIn por cuenta de Dripify (docs/32 §6.4). El principal es
// el de siempre; se pueden sumar más (cada campaña elige el suyo en Canales y ritmo).
function dripifyPerfiles(clientId, sdr, reload) {
  const perfiles = sdr.dripify_perfiles?.length ? sdr.dripify_perfiles : [null];
  const sumar = h('div', { class: 'stack' });
  const abrir = h('button', { type: 'button', onclick: () => {
    abrir.hidden = true;
    sumar.replaceChildren(dripifyCard(clientId, null, reload, { nuevo: true, cancelar: () => { sumar.replaceChildren(); abrir.hidden = false; } }));
  } }, 'Sumar otro perfil de LinkedIn');
  return h('div', { class: 'stack' },
    perfiles.map((d) => dripifyCard(clientId, d, reload)),
    sdr.dripify_perfiles?.length ? h('div', {}, abrir) : null, sumar);
}

// Un perfil: la API key (no se muestra), la campaña esqueleto, si invita sin nota, probar y el webhook.
function dripifyCard(clientId, d, reload, { nuevo = false, cancelar = null } = {}) {
  const perfil = d?.perfil ?? 'principal';
  const estado = nuevo ? null : !d?.api_key ? h('span', { class: 'badge b-mute' }, 'sin cargar')
    : !d.activo ? h('span', { class: 'badge b-mute' }, 'apagado')
      : d.ultimo_error ? h('span', { class: 'badge b-err' }, 'con error') : h('span', { class: 'badge b-ok' }, 'cargado');
  const titulo = nuevo ? 'Nuevo perfil de LinkedIn'
    : `LinkedIn · ${d?.nombre ? `${d.nombre} (${perfil})` : perfil === 'principal' ? 'Dripify' : perfil}`;
  const sinNota = h('input', { type: 'checkbox', name: 'sin_nota', checked: Boolean(d?.sin_nota) });
  const form = h('form', { class: 'card' },
    h('div', { class: 'row spread' }, h('h2', { class: 'first' }, titulo), estado),
    h('p', { class: 'muted small' }, 'Una cuenta de Dripify es un perfil de LinkedIn, con su campaña esqueleto (nota de invitación, mensaje 1 al aceptar y ' +
      'mensaje 2 después) y los campos sdr_nota, sdr_mensaje1 y sdr_mensaje2. Los textos los escribe el bot para cada persona.'),
    d?.ultimo_error ? h('p', { class: 'small err' }, d.ultimo_error) : null,
    d?.ultimo_ok_at ? h('p', { class: 'small' }, `Última respuesta buena de Dripify: ${fmtDate(d.ultimo_ok_at)}`) : null,
    nuevo ? field('Clave del perfil', h('input', { name: 'perfil', required: true, pattern: '[a-z0-9][a-z0-9-]{1,40}', placeholder: 'lara' }),
      'En minúsculas, números y guiones. Es como lo eligen las campañas y no se cambia.') : null,
    field('De quién es', h('input', { name: 'nombre', maxlength: 120, value: d?.nombre ?? '', placeholder: 'Lara Schujovitzky' }),
      'La persona dueña del perfil de LinkedIn.'),
    field('API key de Dripify', h('input', { name: 'api_key', type: 'password', autocomplete: 'off', required: !d?.api_key, minlength: 10 }),
      d?.api_key ? 'Dejala vacía para conservar la guardada. Se guarda cifrada y no se vuelve a mostrar.'
        : 'En Dripify: Settings → Integrations → Open API. Se guarda cifrada y no se vuelve a mostrar.'),
    h('div', { class: 'cols2' },
      field('Campaña por defecto', h('input', { name: 'campana_id', type: 'number', min: 1, required: true, value: d?.campana_id ?? '' }),
        'El número de la URL de la campaña en Dripify. La usan las campañas del SDR de este perfil que no eligen una propia (en cada campaña, Canales y ritmo).'),
      field('Largo máximo de la nota', h('input', { name: 'nota_max', type: 'number', min: 100, max: 300, value: d?.nota_max ?? 300 }),
        '300 con LinkedIn Premium, 200 sin.')),
    field('Personas por día', h('input', { name: 'tope_carga_dia', type: 'number', min: 1, max: 500, value: d?.tope_carga_dia ?? '', placeholder: 'sin tope' }),
      'Como mucho, cuántas personas se cargan por día en Dripify por este perfil. Lo que no entra queda para el día siguiente. Vacío: sin tope.'),
    field('Invitación', h('label', { class: 'check' }, sinNota, ' Invita sin nota'),
      'Si la campaña esqueleto de este perfil invita sin nota: el bot no escribe nota y lo personal va en el mensaje 1, y Dripify no necesita el campo sdr_nota.'));
  const err = h('p', { class: 'err', role: 'alert' });
  const salida = h('div', {});
  const btn = h('button', { type: 'submit', class: 'primary' }, nuevo ? 'Sumar perfil' : d?.api_key ? 'Guardar' : 'Cargar Dripify');
  const probar = d?.api_key ? h('button', { type: 'button', onclick: async (ev) => {
    const r = await busy(ev.currentTarget, () => api('POST', `/clients/${enc(clientId)}/sdr/dripify/probar`, { perfil }), err);
    if (!r) return;
    const e = r.estado;
    salida.replaceChildren(h('div', { class: 'small' },
      h('p', {}, e.listo ? h('span', { class: 'badge b-ok' }, 'listo') : h('span', { class: 'badge b-err' }, 'falta algo'),
        e.campana ? ` Campaña «${e.campana.nombre}» (${e.campana.estado}).` : ''),
      e.problemas?.length ? h('ul', {}, e.problemas.map((x) => h('li', { class: 'err' }, x))) : null,
      e.campanas?.length ? h('p', { class: 'muted' }, 'Campañas con una campaña de Dripify propia: ',
        e.campanas.map((x) => `«${x.nombre}» → ${x.dripify_nombre ? `«${x.dripify_nombre}» (${x.dripify_estado})` : `${x.dripify} (no existe)`}`).join(' · ')) : null,
      e.estadisticas ? h('p', { class: 'muted' }, `Prospectos: ${e.estadisticas.prospectos ?? '—'} · contactados: ${e.estadisticas.contactados ?? '—'}` +
        ` · aceptación: ${e.estadisticas.aceptacion ?? '—'} · respuesta: ${e.estadisticas.respuesta ?? '—'}`) : null,
      e.carga ? h('p', { class: 'muted' }, `Personas cargadas hoy: ${e.carga.hoy}${e.carga.tope === null ? ' (sin tope)' : ` de ${e.carga.tope}`}.`) : null,
      e.cupo ? h('p', { class: 'muted' }, `Pedidos a la API hoy: ${e.cupo.dia} de ${e.cupo.tope_dia}.`) : null));
  } }, 'Probar') : null;
  const hook = h('button', { type: 'button', onclick: async (ev) => {
    if (d?.webhook && !window.confirm('Ya hay una URL de webhook. Si generás otra, la anterior deja de andar y hay que cambiarla en Dripify. ¿Seguir?')) return;
    const r = await busy(ev.currentTarget, () => api('POST', `/clients/${enc(clientId)}/sdr/dripify/webhook`, { perfil }), err);
    if (!r) return;
    const url = `${window.location.origin}${r.ruta}`;
    const campo = h('input', { readonly: true, value: url, class: 'mono', onfocus: (e) => e.currentTarget.select() });
    salida.replaceChildren(h('div', { class: 'small' },
      h('p', {}, 'URL del webhook (se muestra una sola vez). En las campañas de Dripify de este perfil: Webhooks, una por disparador, ' +
        'agregando al final ?e=invitacion, ?e=conexion, ?e=mensaje o ?e=respuesta según el disparador:'), campo));
    campo.focus();
  } }, d?.webhook ? 'Generar otra URL del webhook' : 'Generar URL del webhook');
  form.append(err, h('div', { class: 'row' }, btn, probar, d?.api_key ? hook : null,
    cancelar ? h('button', { type: 'button', class: 'link', onclick: cancelar }, 'Cancelar') : null), salida);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(form);
    const body = {
      perfil: nuevo ? String(fd.get('perfil')).trim() : perfil,
      campana_id: Number(fd.get('campana_id')), nota_max: Number(fd.get('nota_max')), sin_nota: sinNota.checked,
      tope_carga_dia: fd.get('tope_carga_dia') ? Number(fd.get('tope_carga_dia')) : null,
      ...(String(fd.get('nombre') ?? '').trim() ? { nombre: String(fd.get('nombre')).trim() } : {}),
      ...(fd.get('api_key') ? { api_key: String(fd.get('api_key')).trim() } : {}),
    };
    const r = await busy(btn, () => api('PUT', `/clients/${enc(clientId)}/sdr/dripify`, body), err);
    if (r) { toast(nuevo ? 'Perfil sumado. Probalo y generá su webhook.' : 'Dripify guardado. Probalo para ver si la campaña y los campos están.'); reload(); }
  });
  return form;
}

const ADMIN = [['operacion', 'Operación'], ['bots', 'Bots y routines'], ['integraciones', 'LinkedIn'], ['usuarios', 'Usuarios'], ['tokens', 'Tokens de Grok Bot']];

async function adminView({ clientId, data, base, reload }, sub) {
  if (!ADMIN.some(([k]) => k === sub)) sub = 'operacion';
  const nav = h('nav', { class: 'sidenav', 'aria-label': 'Administración' },
    ADMIN.map(([k, label]) => h('a', { href: `${base}/admin/${k}`, class: k === sub ? 'on' : '' }, label)));
  let contenido;
  if (sub === 'usuarios') contenido = usersView(data, reload);
  else if (sub === 'tokens') contenido = tokensView(data, reload);
  else {
    const sdr = await api('GET', `/clients/${enc(clientId)}/sdr`);
    if (sub === 'operacion') {
      contenido = h('div', { class: 'stack' },
        sdr.activo ? null : h('p', { class: 'muted' }, 'Este cliente no tiene el SDR activado. Elegí la configuración y activalo; después cargá los ajustes en Empresa.'),
        sdrTecnico(clientId, sdr, reload));
    } else if (!sdr.activo) {
      contenido = h('div', { class: 'card empty' }, sub === 'integraciones'
        ? 'Activá el SDR en Operación para configurar LinkedIn.' : 'Activá el SDR en Operación para configurar los bots.');
    } else if (sub === 'integraciones') {
      // Lo técnico de los canales que opera Biguá (docs/29 §Pestañas); el cliente ve su estado en Canales.
      const r = await api('GET', `/clients/${enc(clientId)}/resumen`);
      contenido = h('div', { class: 'stack' },
        h('p', { class: 'small muted' }, 'La configuración técnica de LinkedIn. El cliente ve su estado en Canales.'),
        dripifyPerfiles(clientId, sdr, reload));
    } else {
      const activos = sdr.tecnico.bots_activos;
      contenido = h('div', { class: 'stack' },
        h('p', { class: 'small muted' }, `Bots activos: ${activos.join(', ')}. Se cambian en Operación.`),
        rutinasConsultaCard(sdr));
    }
  }
  return h('div', { class: 'side' }, nav, h('div', { class: 'stack' }, contenido));
}

// ----- buzones

function mailboxesView(data, reload) {
  const cid = data.client.id;
  const add = h('div', { class: 'actions' },
    h('button', { onclick: () => importarBuzonesDialog(cid, reload) }, 'Importar archivo'),
    h('button', { class: 'primary', onclick: () => mailboxDialog(cid, null, reload) }, 'Agregar buzón'));
  if (!data.mailboxes.length) {
    return h('div', {}, h('div', { class: 'card empty' }, h('p', {}, 'Este cliente todavía no tiene buzones.'),
      h('p', { class: 'small muted' }, 'Se cargan de a uno o todos juntos con el archivo que exporta el proveedor (Infraforge, Instantly, Mailivery).'), add));
  }
  const rows = data.mailboxes.map((m) => h('tr', {},
    h('td', {}, h('strong', {}, m.email), m.display_name ? h('div', { class: 'small muted' }, m.display_name) : null,
      h('div', { class: 'small muted' }, m.firma ? 'Firma propia' : 'Firma por defecto (Empresa)')),
    h('td', { class: 'small' },
      h('div', {}, `IMAP ${m.imap_host}:${m.imap_port} (${m.imap_security})`),
      h('div', {}, `SMTP ${m.smtp_host}:${m.smtp_port} (${m.smtp_security})`)),
    h('td', {}, statusBadge(m.status),
      m.last_error ? h('div', { class: 'small err' }, m.last_error) : null,
      h('div', { class: 'small muted' }, `último OK: ${fmtDate(m.last_ok_at)}`)),
    h('td', { class: 'small' }, `${m.sends_today} / ${m.daily_send_cap}`),
    h('td', {}, h('div', { class: 'actions' },
      h('button', { class: 'sm', onclick: (ev) => checkMailbox(ev.currentTarget, cid, m, reload) }, 'Probar'),
      h('button', { class: 'sm', onclick: () => mailboxDialog(cid, m, reload) }, 'Editar'),
      h('button', { class: 'sm', onclick: () => passwordDialog(cid, m, reload) }, 'Contraseña'),
      m.status === 'paused' || m.status === 'auth_error'
        ? (m.status === 'paused' ? h('button', { class: 'sm', onclick: (ev) => setStatus(ev.currentTarget, cid, m, 'active', reload) }, 'Reactivar') : null)
        : h('button', { class: 'sm', onclick: (ev) => setStatus(ev.currentTarget, cid, m, 'paused', reload) }, 'Pausar'),
      data.can_manage_access ? h('button', { class: 'sm danger', onclick: () => deleteMailbox(cid, m, reload) }, 'Eliminar') : null))));
  return h('div', {},
    h('div', { class: 'row spread' }, h('p', { class: 'muted small' },
      'Las contraseñas se guardan cifradas y no se vuelven a mostrar. Un buzón bloqueado por contraseña se reactiva cargando la correcta.'), add),
    h('table', {}, h('thead', {}, h('tr', {}, ['Buzón', 'Servidores', 'Estado', 'Envíos hoy', ''].map((t) => h('th', {}, t)))), h('tbody', {}, rows)));
}

const PRESETS = { tls: { imap: 993, smtp: 465 }, starttls: { imap: 143, smtp: 587 } };

function mailboxDialog(clientId, m, reload) {
  const isNew = !m;
  const v = m ?? { imap_security: 'tls', smtp_security: 'tls', imap_port: 993, smtp_port: 465, timezone: 'America/Argentina/Buenos_Aires', daily_send_cap: 40, append_sent: true };
  const sec = (name, value) => h('select', { name }, h('option', { value: 'tls', selected: value === 'tls' }, 'TLS'), h('option', { value: 'starttls', selected: value === 'starttls' }, 'STARTTLS'));
  const imapSec = sec('imap_security', v.imap_security);
  const smtpSec = sec('smtp_security', v.smtp_security);
  const imapPort = h('input', { name: 'imap_port', type: 'number', min: 1, max: 65535, required: true, value: v.imap_port });
  const smtpPort = h('input', { name: 'smtp_port', type: 'number', min: 1, max: 65535, required: true, value: v.smtp_port });
  imapSec.addEventListener('change', () => { imapPort.value = PRESETS[imapSec.value].imap; });
  smtpSec.addEventListener('change', () => { smtpPort.value = PRESETS[smtpSec.value].smtp; });
  const imapHost = h('input', { name: 'imap_host', required: true, value: v.imap_host ?? '', placeholder: 'mail.dominio.com' });
  const smtpHost = h('input', { name: 'smtp_host', required: true, value: v.smtp_host ?? '', placeholder: 'mail.dominio.com' });
  imapHost.addEventListener('change', () => { if (!smtpHost.value) smtpHost.value = imapHost.value; });
  const email = h('input', { name: 'email', type: 'email', required: isNew, disabled: !isNew, value: v.email ?? '' });
  const username = h('input', { name: 'username', value: v.username ?? '', placeholder: 'igual al email' });

  const body = h('div', {},
    h('div', { class: 'cols2' },
      field('Email del buzón', email, isNew ? null : 'El email no se cambia: para otro, crear otro buzón.'),
      field('Nombre que ve el destinatario', h('input', { name: 'display_name', value: v.display_name ?? '', placeholder: 'Ana Pérez' }))),
    h('div', { class: 'cols2' },
      field('Usuario de login', username, 'Casi siempre es el email.'),
      isNew ? field('Contraseña del buzón', h('input', { name: 'password', type: 'password', required: true, autocomplete: 'new-password' }),
        'Se guarda cifrada; no se vuelve a mostrar.') : h('div')),
    field('Firma', h('textarea', { name: 'firma', rows: 3, maxlength: 600, placeholder: 'Ana Pérez · Directora Comercial · Empresa' }, v.firma ?? ''),
      'Va al pie de cada mail que sale de este buzón. Vacía: la firma por defecto de Empresa.'),
    h('fieldset', {}, h('legend', {}, 'Entrada (IMAP)'),
      h('div', { class: 'cols' }, field('Servidor', imapHost), field('Seguridad', imapSec), field('Puerto', imapPort))),
    h('fieldset', {}, h('legend', {}, 'Salida (SMTP)'),
      h('div', { class: 'cols' }, field('Servidor', smtpHost), field('Seguridad', smtpSec), field('Puerto', smtpPort))),
    h('fieldset', {}, h('legend', {}, 'Comportamiento'),
      h('div', { class: 'cols2' },
        field('Tope de envíos por día', h('input', { name: 'daily_send_cap', type: 'number', min: 0, max: 1000, required: true, value: v.daily_send_cap })),
        field('Zona horaria', h('input', { name: 'timezone', required: true, value: v.timezone }))),
      h('div', { class: 'cols2' },
        field('Carpeta de enviados', h('input', { name: 'sent_folder', value: v.sent_folder ?? '', placeholder: 'automática' })),
        field('Carpeta de borradores', h('input', { name: 'drafts_folder', value: v.drafts_folder ?? '', placeholder: 'automática' }))),
      h('label', { class: 'check' }, h('input', { name: 'append_sent', type: 'checkbox', checked: v.append_sent }),
        'Guardar copia de lo enviado en la carpeta de enviados')));

  openDialog(isNew ? 'Agregar buzón' : `Editar ${m.email}`, body, {
    submitLabel: isNew ? 'Agregar' : 'Guardar',
    submit: async (fd) => {
      const payload = {
        display_name: fd.get('display_name').trim() || null,
        username: fd.get('username').trim() || undefined,
        imap_host: fd.get('imap_host').trim(), imap_port: Number(fd.get('imap_port')), imap_security: fd.get('imap_security'),
        smtp_host: fd.get('smtp_host').trim(), smtp_port: Number(fd.get('smtp_port')), smtp_security: fd.get('smtp_security'),
        daily_send_cap: Number(fd.get('daily_send_cap')), timezone: fd.get('timezone').trim(),
        sent_folder: fd.get('sent_folder').trim() || null, drafts_folder: fd.get('drafts_folder').trim() || null,
        append_sent: fd.get('append_sent') === 'on',
        firma: String(fd.get('firma') ?? '').trim() || null,
      };
      if (isNew) {
        payload.email = fd.get('email').trim();
        payload.password = fd.get('password');
        if (!payload.username) delete payload.username;
        await api('POST', `/clients/${enc(clientId)}/mailboxes`, payload);
        toast(`Buzón ${payload.email} agregado. Probá la conexión.`);
      } else {
        if (!payload.username) delete payload.username;
        await api('PATCH', `/clients/${enc(clientId)}/mailboxes/${enc(m.email)}`, payload);
        toast('Cambios guardados.');
      }
      reload();
      return true;
    },
  });
}

// Buzones desde la exportación del proveedor (Infraforge, Instantly, Mailivery, Smartlead): vista
// previa sin contraseñas y, con el OK, se cargan los nuevos. Los que ya están no se tocan.
const ESTADO_IMPORTACION = { nuevo: ['se carga', 'b-ok'], ya_existe: ['ya está: no se toca', 'b-mute'], error: ['no se carga', 'b-err'] };

function importarBuzonesDialog(clientId, reload) {
  let estado = null; // { archivo, nombre, previa }
  const archivo = h('input', { type: 'file', accept: '.csv,.txt,.xlsx,text/csv' });
  const tope = h('input', { name: 'daily_send_cap', type: 'number', min: 0, max: 1000, required: true, value: 10 });
  const copia = h('input', { name: 'append_sent', type: 'checkbox', checked: true });
  const vista = h('div', { class: 'stack' });
  const errLocal = h('p', { class: 'err', role: 'alert' });
  const opciones = () => ({ daily_send_cap: Number(tope.value), append_sent: copia.checked });

  function pintar(p) {
    const t = p.totales;
    const filas = p.filas.map((f) => {
      const [label, cls] = ESTADO_IMPORTACION[f.estado];
      return h('tr', {},
        h('td', { class: 'small' }, String(f.renglon)),
        h('td', {}, h('strong', {}, f.email ?? '—'), f.display_name ? h('div', { class: 'small muted' }, f.display_name) : null),
        h('td', { class: 'small' }, f.estado === 'error' ? '—' : [
          h('div', {}, `IMAP ${f.imap_host}:${f.imap_port} (${f.imap_security})`),
          h('div', {}, `SMTP ${f.smtp_host}:${f.smtp_port} (${f.smtp_security})`)]),
        h('td', { class: 'small' }, h('span', { class: `badge ${cls}` }, label),
          f.error ? h('div', { class: 'err' }, f.error) : null,
          f.avisos?.length ? h('div', { class: 'muted' }, f.avisos.join('; ')) : null));
    });
    vista.replaceChildren(
      h('p', {}, `${plural(t.filas, 'fila', 'filas')} en «${p.nombre}»: `,
        h('strong', {}, plural(t.nuevos, 'buzón nuevo', 'buzones nuevos')),
        t.ya_existen ? `, ${plural(t.ya_existen, 'ya cargado', 'ya cargados')}` : '',
        t.errores ? `, ${plural(t.errores, 'con error', 'con errores')}` : '', '.'),
      h('table', {}, h('thead', {}, h('tr', {}, ['Renglón', 'Buzón', 'Servidores', 'Qué pasa'].map((x) => h('th', {}, x)))),
        h('tbody', {}, filas)));
  }

  async function previa() {
    errLocal.textContent = '';
    vista.replaceChildren(h('p', { class: 'muted small' }, 'Leyendo el archivo…'));
    try {
      estado.previa = await api('POST', `/clients/${enc(clientId)}/mailboxes/importar/previa`,
        { archivo: estado.archivo, nombre: estado.nombre, ...opciones() });
      pintar(estado.previa);
    } catch (e) { estado.previa = null; vista.replaceChildren(); errLocal.textContent = e.message; }
  }

  archivo.addEventListener('change', async () => {
    const f = archivo.files?.[0];
    if (!f) return;
    if (f.size > MAX_ARCHIVO) { errLocal.textContent = 'El archivo pasa los 3 MB.'; return; }
    estado = { archivo: aBase64(await f.arrayBuffer()), nombre: f.name, previa: null };
    await previa();
  });

  openDialog('Importar buzones', h('div', { class: 'stack' },
    h('p', { class: 'muted' }, 'El archivo que exporta el proveedor de los buzones (Infraforge, Instantly, Mailivery, Smartlead), en CSV o Excel, con columnas como Email, First Name, Last Name, IMAP Username, IMAP Password, IMAP Host, IMAP Port, SMTP Host y SMTP Port. Los que ya están cargados no se tocan.'),
    field('Archivo', archivo, 'Las contraseñas se cifran al cargar y no se vuelven a mostrar. Después de cargar, borrá el archivo de tu computadora.'),
    h('div', { class: 'cols2' },
      field('Tope de envíos por día', tope, 'Para todos los buzones del archivo. Bajo mientras se calientan; se cambia después en cada uno.'),
      h('label', { class: 'check' }, copia, 'Guardar copia de lo enviado en la carpeta de enviados')),
    errLocal, vista), {
    submitLabel: 'Cargar buzones',
    submit: async () => {
      if (!estado?.previa) throw new Error('Elegí el archivo y revisá la vista previa.');
      if (!estado.previa.totales.nuevos) throw new Error('No hay ningún buzón nuevo para cargar.');
      const r = await api('POST', `/clients/${enc(clientId)}/mailboxes/importar`,
        { archivo: estado.archivo, nombre: estado.nombre, huella: estado.previa.huella, ...opciones() });
      toast(`${plural(r.creados.length, 'buzón cargado', 'buzones cargados')}. Probá la conexión de cada uno.`);
      reload();
      return true;
    },
  });
}

function passwordDialog(clientId, m, reload) {
  openDialog(`Contraseña de ${m.email}`, h('div', {},
    h('p', { class: 'muted' }, 'Reemplaza la guardada y, si el buzón estaba bloqueado por contraseña, lo reactiva.'),
    field('Contraseña nueva del buzón', h('input', { name: 'password', type: 'password', required: true, autocomplete: 'new-password' }))), {
    submit: async (fd) => {
      await api('POST', `/clients/${enc(clientId)}/mailboxes/${enc(m.email)}/password`, { password: fd.get('password') });
      toast('Contraseña actualizada. Probá la conexión.');
      reload();
      return true;
    },
  });
}

async function checkMailbox(btn, clientId, m, reload) {
  const label = btn.textContent;
  btn.textContent = 'Probando…';
  const r = await busy(btn, () => api('POST', `/clients/${enc(clientId)}/mailboxes/${enc(m.email)}/check`));
  btn.textContent = label;
  if (!r) { reload(); return; }
  const line = (name, v) => h('li', {}, h('strong', {}, `${name}: `), v === 'ok' ? h('span', { class: 'badge b-ok' }, 'conecta') : h('span', { class: 'err' }, v));
  openDialog(`Prueba de ${m.email}`, h('div', { class: 'result' },
    h('ul', {}, line('IMAP (leer)', r.imap), line('SMTP (enviar)', r.smtp)),
    r.folders.length ? h('div', {}, h('p', { class: 'muted small' }, 'Carpetas:'),
      h('ul', { class: 'small' }, r.folders.map((f) => h('li', {}, f.path, f.special_use ? h('span', { class: 'muted' }, ` ${f.special_use}`) : null,
        f.messages !== null ? h('span', { class: 'muted' }, ` · ${f.messages} msj.`) : null)))) : null));
  reload();
}

async function setStatus(btn, clientId, m, status, reload) {
  const r = await busy(btn, () => api('POST', `/clients/${enc(clientId)}/mailboxes/${enc(m.email)}/status`, { status }));
  if (r) { toast(status === 'paused' ? 'Buzón pausado: el bot no lo usa hasta reactivarlo.' : 'Buzón reactivado.'); reload(); }
}

function deleteMailbox(clientId, m, reload) {
  openDialog(`Eliminar ${m.email}`, h('div', {},
    h('p', {}, 'Se borra el buzón del gateway con su contraseña cifrada y su historial de envíos. El correo en el servidor no se toca.'),
    h('p', { class: 'note' }, 'Para dejar de usarlo un tiempo, mejor pausarlo.')), {
    submitLabel: 'Eliminar', danger: true,
    submit: async () => {
      await api('DELETE', `/clients/${enc(clientId)}/mailboxes/${enc(m.email)}`);
      toast('Buzón eliminado.');
      reload();
      return true;
    },
  });
}

// ----- usuarios

function userRows(users, reload) {
  return users.map((u) => h('tr', {},
    h('td', {}, h('strong', {}, u.name), h('div', { class: 'small muted' }, u.email)),
    h('td', {}, !u.active ? h('span', { class: 'badge b-mute' }, 'desactivado')
      : u.activated ? h('span', { class: 'badge b-ok' }, 'activo') : h('span', { class: 'badge b-warn' }, 'falta activar')),
    h('td', { class: 'small' }, fmtDate(u.last_login_at)),
    h('td', {}, h('div', { class: 'actions' },
      h('button', { class: 'sm', onclick: async (ev) => {
        const r = await busy(ev.currentTarget, () => api('POST', `/users/${enc(u.id)}/reset`));
        if (r) showSecret(`Enlace para ${u.email}`, activationLink(r.setup_token),
          'Mandale este enlace por un canal seguro. Sirve 24 horas, una vez, para elegir una contraseña nueva.');
      } }, u.activated ? 'Nueva contraseña' : 'Nuevo enlace'),
      u.id === me.id ? null : h('button', { class: 'sm', onclick: async (ev) => {
        const r = await busy(ev.currentTarget, () => api('POST', `/users/${enc(u.id)}/status`, { active: !u.active }));
        if (r) reload();
      } }, u.active ? 'Desactivar' : 'Activar')))));
}

function newUserDialog(title, path, reload) {
  openDialog(title, h('div', {},
    field('Nombre', h('input', { name: 'name', required: true, maxlength: 120 })),
    field('Email', h('input', { name: 'email', type: 'email', required: true }))), {
    submitLabel: 'Crear',
    submit: async (fd) => {
      const r = await api('POST', path, { name: fd.get('name').trim(), email: fd.get('email').trim() });
      reload();
      setTimeout(() => showSecret(`Enlace de activación para ${r.user.email}`, activationLink(r.setup_token),
        'Mandale este enlace por un canal seguro. Sirve 24 horas y una sola vez: con él elige su contraseña.'), 0);
      return true;
    },
  });
}

function usersView(data, reload) {
  const add = h('button', { class: 'primary', onclick: () => newUserDialog(`Nuevo usuario de ${data.client.name}`, `/clients/${enc(data.client.id)}/users`, reload) }, 'Agregar usuario');
  // El usuario bot (de los bots de Grok) está en Tokens de Grok Bot.
  const personas = data.users.filter((u) => u.role !== 'bot');
  return h('div', {},
    h('div', { class: 'row spread' }, h('p', { class: 'muted small' },
      'Los usuarios de un cliente sólo ven y administran los buzones de ese cliente.'), add),
    personas.length
      ? h('table', {}, h('thead', {}, h('tr', {}, ['Usuario', 'Estado', 'Último ingreso', ''].map((t) => h('th', {}, t)))), h('tbody', {}, userRows(personas, reload)))
      : h('div', { class: 'card empty' }, 'Sin usuarios todavía.'));
}

// Los bots de Grok se conectan al gateway por OAuth (docs/31 §3.1): en la cuenta de Grok del cliente,
// el conector https://sdrbot.bigua.lat/mcp → «Conectar» → un operador de Biguá entra con su usuario y
// elige este cliente. El gateway usa por detrás el usuario bot del cliente (sin contraseña, no entra
// al panel). Desactivarlo desconecta a los bots.
function botsOauthCard(data, reload) {
  const bots = data.users.filter((u) => u.role === 'bot');
  const filas = bots.map((u) => h('tr', {},
    h('td', {}, h('strong', {}, u.name), h('div', { class: 'small muted' }, u.email)),
    h('td', {}, u.active ? h('span', { class: 'badge b-ok' }, 'activo') : h('span', { class: 'badge b-mute' }, 'desactivado')),
    h('td', {}, h('button', { class: `sm${u.active ? ' danger' : ''}`, onclick: async (ev) => {
      if (u.active && !window.confirm('Los bots de Grok de este cliente quedan desconectados en el acto. ¿Seguir?')) return;
      const r = await busy(ev.currentTarget, () => api('POST', `/users/${enc(u.id)}/status`, { active: !u.active }));
      if (r) reload();
    } }, u.active ? 'Desconectar los bots' : 'Volver a habilitar'))));
  return h('div', { class: 'card' },
    h('h2', { class: 'first' }, 'Conectar los bots'),
    h('ol', { class: 'small' },
      h('li', {}, 'En la cuenta de Grok del cliente, agregá el conector ', h('span', { class: 'mono' }, 'https://sdrbot.bigua.lat/mcp'), ' sin cabeceras.'),
      h('li', {}, 'Tocá ', h('strong', {}, 'Conectar'), ' y entrá con tu usuario de Biguá.'),
      h('li', {}, `Elegí ${data.client.name} y tocá `, h('strong', {}, 'Conectar'), '.')),
    h('p', { class: 'muted small' }, 'No hay token que copiar ni que renovar. Las conexiones se ven en «Conexiones».'),
    bots.length
      ? h('table', {}, h('thead', {}, h('tr', {}, ['Usuario de los bots', 'Estado', ''].map((t) => h('th', {}, t)))), h('tbody', {}, filas))
      : h('p', { class: 'small muted' }, 'Todavía no se conectaron.'));
}

// ----- tokens

function tokensView(data, reload) {
  const cid = data.client.id;
  const add = h('button', { class: 'primary', onclick: () => {
    openDialog('Nuevo token para Grok Bot', h('div', {},
      field('Nombre', h('input', { name: 'name', required: true, placeholder: 'grok-bot SDR' })),
      h('label', {}, 'Permisos'),
      ['read', 'draft', 'send', 'manage', 'sdr'].map((s) => h('label', { class: 'check' },
        h('input', { type: 'checkbox', name: 'scopes', value: s, checked: s !== 'manage' }),
        { read: 'read — leer y sincronizar', draft: 'draft — crear borradores', send: 'send — enviar y responder', manage: 'manage — marcar, mover, crear carpetas', sdr: 'sdr — reglas, registro, pedidos y aprobaciones (bots del SDR v2)' }[s])),
      field('Vence en (días)', h('input', { name: 'days', type: 'number', min: 1, max: 730, value: 120, required: true }))), {
      submitLabel: 'Generar',
      submit: async (fd) => {
        const r = await api('POST', `/clients/${enc(cid)}/tokens`, { name: fd.get('name').trim(), scopes: fd.getAll('scopes'), days: Number(fd.get('days')) });
        reload();
        setTimeout(() => showSecret(`Token ${r.token.name}`, r.secret,
          'Cargalo como secreto en la cuenta de Grok Bot del cliente (cabecera Authorization: Bearer). No lo pegues en chats ni en el repo.'), 0);
        return true;
      },
    });
  } }, 'Generar token');
  const rows = data.tokens.map((t) => {
    const expired = t.expires_at && new Date(t.expires_at) < new Date();
    const state = t.revoked_at ? h('span', { class: 'badge b-mute' }, 'revocado')
      : expired ? h('span', { class: 'badge b-warn' }, 'vencido') : h('span', { class: 'badge b-ok' }, 'vigente');
    return h('tr', {},
      h('td', {}, h('strong', {}, t.name), h('div', { class: 'mono muted' }, t.id.slice(0, 8))),
      h('td', { class: 'small' }, t.scopes.join(', ')),
      h('td', {}, state),
      h('td', { class: 'small' }, `vence ${fmtDate(t.expires_at)}`, h('div', { class: 'muted' }, `último uso ${fmtDate(t.last_used_at)}`)),
      h('td', {}, t.revoked_at ? null : h('button', { class: 'sm danger', onclick: () => openDialog(`Revocar ${t.name}`,
        h('p', {}, 'El bot que use este token deja de tener acceso en el acto.'), {
          submitLabel: 'Revocar', danger: true,
          submit: async () => { await api('POST', `/clients/${enc(cid)}/tokens/${enc(t.id)}/revoke`); reload(); return true; },
        }) }, 'Revocar')));
  });
  return h('div', { class: 'stack' }, botsOauthCard(data, reload), h('div', {},
    h('h2', {}, 'Tokens'),
    h('div', { class: 'row spread' }, h('p', { class: 'muted small' },
      'La otra forma: un token que se pega en la cabecera del conector (Authorization: Bearer). Sólo ve los buzones de este cliente.'), add),
    rows.length
      ? h('table', {}, h('thead', {}, h('tr', {}, ['Token', 'Permisos', 'Estado', 'Vigencia', ''].map((x) => h('th', {}, x)))), h('tbody', {}, rows))
      : h('div', { class: 'card empty' }, 'Sin tokens todavía.')));
}

// ----- dominios

const LEVEL = { ok: ['bien', 'b-ok'], warn: ['revisar', 'b-warn'], error: ['mal', 'b-err'] };
const levelBadge = (s) => {
  const [label, cls] = LEVEL[s] ?? ['sin verificar', 'b-mute'];
  return h('span', { class: `badge ${cls}` }, label);
};
const ICON = { ok: '✓', info: 'i', warn: '!', error: '✕' };

function copyButton(value) {
  return h('button', { type: 'button', class: 'sm', onclick: async (ev) => {
    try { await navigator.clipboard.writeText(value); toast('Copiado.'); } catch {
      const r = document.createRange(); r.selectNodeContents(ev.currentTarget.previousSibling);
      getSelection().removeAllRanges(); getSelection().addRange(r);
    }
  } }, 'Copiar');
}

// Qué hacer con un aviso: pasos, el registro listo para publicar y la guía del proveedor.
function hintBox(hint) {
  const r = hint.record;
  return h('details', { class: 'hint' },
    h('summary', {}, 'Cómo arreglarlo'),
    h('ol', {}, hint.steps.map((step) => h('li', {}, step))),
    r ? h('div', { class: 'hint-record' },
      h('div', { class: 'small' },
        h('strong', {}, 'Registro a publicar'), ` · tipo ${r.type} · nombre «${r.host}»`,
        r.host !== '@' && r.fqdn !== r.host ? h('span', { class: 'muted' }, ` (en algunos paneles va completo: ${r.fqdn})`) : null,
        r.host === '@' ? h('span', { class: 'muted' }, ` (el dominio raíz; algunos paneles piden dejarlo vacío o poner ${r.fqdn})`) : null),
      r.value
        ? h('div', { class: 'secret' }, h('pre', { class: 'record' }, r.value), copyButton(r.value))
        : h('p', { class: 'small muted' }, 'El valor lo genera el proveedor de correo al activar DKIM: copiarlo de ahí.')) : null,
    hint.links?.length ? h('p', { class: 'small' }, hint.links.map((l) => h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer' }, `${l.label} ↗`))) : null);
}

function checkList(checks) {
  return h('ul', { class: 'checks' }, (checks ?? []).map((c) => h('li', { class: `c-${c.level}` },
    h('span', { class: 'c-icon', 'aria-hidden': 'true' }, ICON[c.level]),
    h('div', { class: 'c-body' }, h('span', {}, c.text), c.hint ? hintBox(c.hint) : null))));
}

function section(title, part, extra) {
  if (!part) return null;
  return h('div', { class: 'dns-part' },
    h('div', { class: 'row spread' }, h('strong', {}, title), levelBadge(part.status)),
    part.record ? h('pre', { class: 'record' }, part.record) : null,
    extra ?? null,
    checkList(part.checks));
}

function domainCard(clientId, d, reload) {
  const r = d.result;
  const selInput = h('input', { value: (d.dkim_selectors ?? []).join(', '), placeholder: 'ej.: default, selector1' });
  const saveSel = h('button', { class: 'sm', type: 'button', onclick: async (ev) => {
    const selectors = selInput.value.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
    const ok = await busy(ev.currentTarget, () => api('PUT', `/clients/${enc(clientId)}/domains/${enc(d.domain)}/selectors`, { selectors }));
    if (ok) toast('Selectores guardados. Verificá de nuevo para usarlos.');
  } }, 'Guardar');
  const recheck = h('button', { class: 'sm', type: 'button', onclick: async (ev) => {
    ev.currentTarget.textContent = 'Verificando…';
    const ok = await busy(ev.currentTarget, () => api('POST', `/clients/${enc(clientId)}/domains/check`, { domain: d.domain }));
    if (ok) reload();
  } }, 'Verificar');
  const dkimSelectors = r?.dkim?.selectors?.length
    ? h('div', { class: 'small muted' }, 'Selectores probados: ', r.dkim.selectors.map((s) => `${s.selector} (${s.source}${s.found ? '' : ', no existe'})`).join(' · '))
    : null;
  return h('div', { class: 'card domain' },
    h('div', { class: 'row spread' },
      h('div', {}, h('h2', { class: 'domain-name' }, d.domain),
        h('div', { class: 'small muted' }, `${d.mailboxes.length} buzón(es) · ${d.checked_at ? `verificado ${fmtDate(d.checked_at)}` : 'sin verificar'}`
          + (r?.provider ? ` · correo en ${r.provider}` : ''))),
      h('div', { class: 'row' }, levelBadge(d.status), recheck)),
    r?.checks?.length ? checkList(r.checks) : null,
    r && r.resolvable !== false ? h('div', { class: 'dns-grid' },
      section('SPF', r.spf),
      section('DKIM', r.dkim, dkimSelectors),
      section('DMARC', r.dmarc),
      section('MX', r.mx ? { ...r.mx, record: r.mx.records?.join('\n') || null } : null))
      : r ? null : h('p', { class: 'muted' }, 'Todavía no se verificó. «Verificar» consulta el DNS y busca la firma DKIM en los últimos mails del buzón.'),
    h('div', { class: 'selectors' },
      h('label', {}, 'Selectores DKIM propios (si el proveedor usa uno que no se detecta solo)'),
      h('div', { class: 'secret' }, selInput, saveSel)));
}

async function domainsView(clientId, reload) {
  const { domains } = await api('GET', `/clients/${enc(clientId)}/domains`);
  if (!domains.length) return h('div', { class: 'card empty' }, 'Los dominios salen de los buzones: cargá un buzón primero.');
  const all = h('button', { class: 'primary', onclick: async (ev) => {
    ev.currentTarget.textContent = 'Verificando…';
    const ok = await busy(ev.currentTarget, () => api('POST', `/clients/${enc(clientId)}/domains/check`, {}));
    if (ok) reload();
  } }, domains.length > 1 ? 'Verificar todos' : 'Verificar');
  return h('div', {},
    h('div', { class: 'row spread' }, h('p', { class: 'muted small' },
      'SPF, DKIM y DMARC deciden si los mails del bot llegan a la bandeja o a spam. Se consultan por DNS; nada se cambia.'), all),
    domains.map((d) => domainCard(clientId, d, reload)));
}

// ----- actividad

const OPS = {
  'admin.mailbox.create': 'alta de buzón', 'admin.mailbox.update': 'edición de buzón', 'admin.mailbox.password': 'cambio de contraseña',
  'admin.mailbox.check': 'prueba de conexión', 'admin.mailbox.pause': 'pausa', 'admin.mailbox.activate': 'reactivación',
  'admin.mailbox.delete': 'baja de buzón', 'admin.client.create': 'alta del cliente', 'admin.user.create': 'alta de usuario', 'admin.user.bot': 'alta del usuario bot',
  'admin.token.create': 'token generado', 'admin.token.revoke': 'token revocado',
  'admin.domain.check': 'verificación de dominio', 'admin.domain.selectors': 'selectores DKIM',
  'admin.sdr.ajustes': 'cambio de ajustes del SDR', 'admin.sdr.campana.crear': 'campaña creada',
  'admin.sdr.campana.guardar': 'campaña cambiada', 'admin.sdr.campana.duplicar': 'campaña duplicada', 'admin.sdr.restaurar': 'ajustes vueltos a una versión anterior',
  'admin.sdr.config': 'configuración técnica del SDR', 'admin.sdr.despertador': 'despertador',
  'admin.sdr.despertador.apagar': 'despertador apagado',
  'admin.sdr.dripify': 'cuenta de Dripify', 'admin.sdr.dripify.webhook': 'URL del webhook de Dripify',
  'admin.sdr.no_contactar': 'alta en no contactar', 'admin.sdr.no_contactar.quitar': 'baja de no contactar',
};

async function activityView(clientId) {
  const { activity } = await api('GET', `/clients/${enc(clientId)}/activity`);
  if (!activity.length) return h('div', { class: 'card empty' }, 'Sin actividad registrada.');
  return h('table', {}, h('thead', {}, h('tr', {}, ['Cuándo', 'Qué', 'Buzón', 'Quién', 'Resultado'].map((t) => h('th', {}, t)))),
    h('tbody', {}, activity.map((a) => h('tr', {},
      h('td', { class: 'small' }, fmtDate(a.at)),
      h('td', {}, OPS[a.op] ?? a.op),
      h('td', { class: 'small' }, a.mailbox ?? a.detail?.mailbox ?? a.detail?.domain ?? (a.detail?.domains ? Object.keys(a.detail.domains).join(', ') : '—')),
      h('td', { class: 'small' }, a.actor ?? 'bot'),
      h('td', {}, a.ok ? h('span', { class: 'badge b-ok' }, 'ok') : h('span', { class: 'badge b-err' }, a.error_code ?? 'error'))))));
}

// ----- monitor: a la izquierda los canales con su modo; a la derecha, lo que pasó hoy

const ICONO = { ok: '✓', espera: '◐', error: '✕' };
const MODO = { supervisado: 'Supervisado', autonomo: 'Autónomo' };

async function monitorView(clientId) {
  const reloj = h('span', {});
  const procesos = h('div', { class: 'mon-procesos' });
  const lista = h('div', { class: 'mon-lista', role: 'log', 'aria-live': 'polite' });
  const espera = h('span', {});
  const caja = h('section', { class: 'monitor' },
    h('div', { class: 'mon-izq' },
      h('div', { class: 'mon-cab' }, h('span', {}, 'Canales'), h('span', {}, 'Modo')),
      procesos),
    h('div', { class: 'mon-der' },
      h('div', { class: 'mon-cab' }, reloj,
        h('span', { class: 'mon-leyenda' }, h('span', {}, '✓ ejecutado'), h('span', {}, '◐ espera OK'), espera)),
      h('div', { class: 'mon-marco' }, lista)));
  let ultimo = '';
  async function pintar() {
    const r = await api('GET', `/clients/${enc(clientId)}/monitor`);
    const hora = (v, seg = true) => new Date(v).toLocaleTimeString('es-AR', { timeZone: r.zona_horaria, hour: '2-digit', minute: '2-digit',
      ...(seg ? { second: '2-digit' } : {}), hourCycle: 'h23' });
    reloj.textContent = `Hoy · ${hora(r.ahora, false)}`;
    espera.textContent = r.esperando_ok ? `${r.esperando_ok} esperando` : '';
    procesos.replaceChildren(...(r.canales.length ? r.canales.map((p) => h('div', { class: `mon-proc${p.modo === 'apagado' ? ' off' : ''}` },
      h('div', { class: 'mon-proc-txt' },
        h('div', { class: 'mon-proc-nombre' }, p.titulo, p.pausado ? h('span', { class: 'mon-pausa' }, 'en pausa') : null),
        h('div', { class: 'mon-ruta' }, p.ruta),
        h('div', { class: 'mon-det' }, p.detalle)),
      p.modo === 'apagado'
        ? h('span', { class: 'mon-off' }, 'apagado')
        : h('div', { class: 'mon-seg', role: 'img', 'aria-label': `Modo: ${MODO[p.modo]}` },
          ['supervisado', 'autonomo'].map((m) => h('span', { class: m === p.modo ? 'on' : '' }, MODO[m])))))
      : [h('p', { class: 'mon-vacio' }, 'El SDR no está activado.')]));
    const firma = JSON.stringify(r.eventos.map((e) => [e.at, e.estado, e.texto]));
    if (firma === ultimo) return;
    ultimo = firma;
    const abajo = lista.scrollHeight - lista.scrollTop - lista.clientHeight < 40;
    lista.replaceChildren(...(r.eventos.length ? r.eventos.map((e) => h('div', { class: `mon-ev ev-${e.estado}` },
      h('span', { class: 'mon-hora' }, hora(e.at)),
      h('span', { class: 'mon-ico', 'aria-label': e.estado }, ICONO[e.estado]),
      h('span', { class: 'mon-canal' }, e.canal),
      h('span', { class: 'mon-texto' }, e.texto)))
      : [h('p', { class: 'mon-vacio' }, 'Todavía no pasó nada hoy.')]));
    if (abajo || !lista.dataset.listo) { lista.scrollTop = lista.scrollHeight; lista.dataset.listo = '1'; }
  }
  await pintar();
  // Se actualiza solo cada 30 segundos mientras la pestaña esté a la vista.
  const timer = setInterval(() => {
    if (!caja.isConnected) { clearInterval(timer); return; }
    if (!document.hidden) pintar().catch(() => {});
  }, 30_000);
  const registro = h('details', { class: 'mon-registro' }, h('summary', {}, 'Registro completo del panel'));
  registro.addEventListener('toggle', async () => {
    if (registro.open && registro.children.length === 1) registro.append(await activityView(clientId));
  });
  return h('div', { class: 'stack' }, caja, registro);
}

// ---------------------------------------------------------------- equipo de Biguá

async function renderTeam() {
  const { users } = await api('GET', '/team');
  const reload = () => renderTeam();
  main.replaceChildren(
    h('div', { class: 'row spread' },
      h('div', {}, h('h1', {}, 'Equipo Biguá'), h('p', { class: 'sub' }, 'Operadores con acceso a todos los clientes.')),
      h('button', { class: 'primary', onclick: () => newUserDialog('Nuevo operador de Biguá', '/team', reload) }, 'Agregar operador')),
    h('table', {}, h('thead', {}, h('tr', {}, ['Usuario', 'Estado', 'Último ingreso', ''].map((t) => h('th', {}, t)))), h('tbody', {}, userRows(users, reload))));
}

// ---------------------------------------------------------------- asistentes (docs/29)
//
// El alta de un cliente (la hace Biguá en la llamada de inicio) y el armado de cada campaña, paso a
// paso. Cada paso usa los mismos formularios y tarjetas del resto del panel y guarda donde ya se
// guardaba; el asistente sólo agrega el orden, qué falta y la pausa: un paso o un campo puede quedar
// «esperando una definición», con qué falta y quién lo define.

const ESTADO_PASO = {
  listo: ['✓', 'listo', 'b-ok'], esperando: ['◐', 'espera una definición', 'b-warn'],
  no_aplica: ['–', 'no aplica', 'b-mute'], por_hacer: ['○', 'por hacer', 'b-mute'],
};
const pasoBadge = (e) => { const [, t, cls] = ESTADO_PASO[e] ?? ESTADO_PASO.por_hacer; return h('span', { class: `badge ${cls}` }, t); };
const pasoIcono = (e) => h('span', { class: `paso-ico p-${e}`, 'aria-hidden': 'true' }, (ESTADO_PASO[e] ?? ESTADO_PASO.por_hacer)[0]);

const marcarPaso = (clientId, ambito, paso, body) => api('PUT', `/clients/${enc(clientId)}/asistente/${enc(ambito)}/${enc(paso)}`, body);

// «Lo definimos después»: qué falta y quién lo define. antes() guarda lo que se estaba cargando.
function pausaDialog(clientId, ambito, paso, titulo, { antes, despues }) {
  openDialog(`Lo definimos después: ${titulo}`, h('div', {},
    field('Qué falta definir', h('textarea', { name: 'que', required: true, maxlength: 500, rows: 3,
      placeholder: 'Por ejemplo: quién toma a los interesados de Chile' })),
    field('Quién lo define', h('input', { name: 'quien', maxlength: 120, placeholder: 'El cliente, Augusto, Biguá…' })),
    h('p', { class: 'small muted' }, 'Queda en el resumen del alta (o de la campaña) hasta que se defina. Lo demás se puede seguir cargando.')), {
    submitLabel: 'Dejarlo pendiente',
    submit: async (fd) => {
      if (antes) await antes();
      await marcarPaso(clientId, ambito, paso, { estado: 'esperando', que: String(fd.get('que')).trim(), quien: String(fd.get('quien')).trim() });
      toast('Queda pendiente.');
      despues();
      return true;
    },
  });
}

const textoPendiente = (x) => `${x.que}${x.quien ? ` · lo define ${x.quien}` : ''}`;

// Un campo con su «lo definimos después» (o su pendiente, si ya lo tiene).
function campoConPausa(nodo, c, pendiente, { clientId, ambito, antes, despues }) {
  const pie = pendiente
    ? h('p', { class: 'note small pendiente' }, h('strong', {}, 'Pendiente: '), textoPendiente(pendiente), ' ',
      h('button', { type: 'button', class: 'sm link', onclick: async (ev) => {
        const ok = await busy(ev.currentTarget, async () => { if (antes) await antes(); return marcarPaso(clientId, ambito, `campo:${c.clave}`, { estado: null }); });
        if (ok) despues();
      } }, 'Ya está definido'))
    : h('button', { type: 'button', class: 'sm link pausa', onclick: () => pausaDialog(clientId, ambito, `campo:${c.clave}`, c.titulo, { antes, despues }) },
      'Lo definimos después');
  return h('div', { class: `campo-asistente${pendiente ? ' con-pendiente' : ''}` }, nodo, pie);
}

// La barra de un paso: estado, lo que espera, y las acciones de pausa.
function cabeceraPaso({ etapa, n, total, titulo, estado, guia, necesita, partes, falta, espera, acciones }) {
  return h('section', { class: 'card paso-cab' },
    h('div', { class: 'small muted' }, `${etapa} · paso ${n} de ${total}`),
    h('div', { class: 'row spread' }, h('h2', { class: 'first m0' }, titulo), pasoBadge(estado)),
    guia ? h('p', { class: 'guia' }, guia) : null,
    necesita?.length ? h('div', { class: 'necesita' }, h('strong', {}, 'Qué necesitás tener a mano'),
      h('ul', {}, necesita.map((x) => h('li', {}, x)))) : null,
    partes?.length ? h('ul', { class: 'partes' }, partes.map((x) => h('li', { class: x.hecho ? 'ok' : '' },
      h('span', { class: `badge ${x.hecho ? 'b-ok' : 'b-mute'}` }, x.hecho ? 'listo' : 'falta'), ' ', h('strong', {}, x.titulo),
      !x.hecho && x.falta ? h('span', { class: 'small muted' }, ` · ${x.falta}`) : null))) : null,
    falta && !partes?.length && estado !== 'listo' && estado !== 'no_aplica' ? h('p', { class: 'small falta' }, falta) : null,
    espera ? h('p', { class: 'note' }, h('strong', {}, 'Espera una definición: '), textoPendiente(espera)) : null,
    acciones?.length ? h('div', { class: 'row' }, acciones) : null);
}

function pieNavegacion(anterior, siguiente, extra = []) {
  return h('div', { class: 'row spread asistente-pie' },
    anterior ? h('a', { class: 'btn', href: anterior }, '← Anterior') : h('span'),
    h('div', { class: 'row' }, extra, siguiente ? h('a', { class: 'btn primary', href: siguiente.href }, siguiente.label ?? 'Siguiente →') : null));
}

// ----- el alta de un cliente

// Para qué es cada paso, en una o dos líneas.
const GUIA_ALTA = {
  cliente: 'Activa el SDR para este cliente y dice quién es la empresa. Con eso alcanza para empezar: lo demás (cómo habla, qué ofrece, a quién le escribe) se define en cada campaña.',
  correo: 'Las casillas desde las que salen los mails y el estado de sus dominios. Si la primera campaña va sólo por LinkedIn, este paso puede esperar.',
  linkedin: 'Los perfiles de LinkedIn por los que se contacta, cada uno con su cuenta de Dripify. Si el cliente no usa LinkedIn, «No aplica».',
  exclusiones: 'A quién no se le escribe nunca, desde ninguna campaña: clientes actuales, competidores, bajas. Si el cliente tiene HubSpot, también de dónde se lee eso allá.',
  bots: 'Los bots viven en una cuenta de Grok Bot. Descargás un archivo con todo lo que hay que crear ahí, se lo pasás a Grok y este paso se va marcando solo a medida que los bots empiezan a trabajar.',
  usuario: 'Si alguien del cliente va a entrar al panel (para ver cómo va o aprobar mensajes). Recibe un enlace de un solo uso para elegir su contraseña.',
};
// Lo que conviene tener antes de sentarse a cargar cada paso.
const NECESITA_ALTA = {
  cliente: ['El nombre con el que la empresa se presenta y una descripción corta de lo que hace.',
    'En qué zona horaria trabaja el equipo comercial del cliente.',
    'Quién aprueba los primeros mensajes: Biguá, el cliente, o cualquiera de los dos.',
    'Si le va a escribir a EE.UU.: su nombre legal y su dirección postal (los pide la ley CAN-SPAM al pie de cada mail).'],
  correo: ['Las casillas de los dominios secundarios, cada una a nombre de una persona real, con su contraseña y su firma. Se cargan de a una o con el archivo que exporta Infraforge, Instantly o Mailivery.',
    'Acceso al DNS de esos dominios, por si falta SPF, DKIM o DMARC: el panel dice qué registro cargar.'],
  linkedin: ['Una cuenta de Dripify por perfil de LinkedIn, con su API key (Dripify → Settings → Integrations → API Key).',
    'En Dripify, una campaña activa con la secuencia armada: invitación, mensaje al aceptar y un seguimiento, con el texto tomado de los campos sdr_mensaje1 y sdr_mensaje2.',
    'El número de esa campaña (está en su URL) y cuántas personas por día se cargan por perfil.'],
  exclusiones: ['La lista de empresas o personas a las que no se les escribe (se puede pegar o subir en un archivo).',
    'Si el cliente tiene HubSpot: con qué listas o propiedades marca clientes actuales, pipeline abierto y «no contactar».'],
  bots: ['Una cuenta de Grok Bot para este cliente y un usuario de Biguá para conectarla al gateway.',
    'Las claves de los conectores que usen los bots (ASCI, Apify, HubSpot). Las pega una persona en Grok: nunca van por chat ni en el archivo.',
    'Unos minutos al final para escribirle a cada bot en su chat de Grok que cree sus routines por consulta y las pruebe.'],
  usuario: ['El nombre y el mail de la persona del cliente.'],
};
// Los pasos que un cliente puede no usar.
const PUEDE_NO_APLICAR = new Set(['usuario', 'exclusiones', 'linkedin', 'correo']);

function navAlta(alta, base, actual) {
  const nav = h('nav', { class: 'sidenav pasos', 'aria-label': 'Pasos del alta' },
    h('a', { href: `${base}/alta`, class: actual ? '' : 'on' }, 'Resumen del alta'));
  for (const p of alta.pasos) {
    nav.append(h('a', { href: `${base}/alta/${p.clave}`, class: p.clave === actual ? 'on' : '' }, pasoIcono(p.estado), p.titulo));
  }
  return nav;
}

function progreso(listos, total, esperando) {
  // El ancho va por el CSSOM: la política del panel no deja estilos en línea.
  const barra = h('span');
  barra.style.width = `${Math.round((listos / Math.max(total, 1)) * 100)}%`;
  return h('div', { class: 'progreso-wrap' },
    h('div', { class: 'progreso', role: 'progressbar', 'aria-valuenow': listos, 'aria-valuemin': 0, 'aria-valuemax': total }, barra),
    h('div', { class: 'small muted' }, `${listos} de ${total} pasos listos`, esperando ? ` · ${plural(esperando, 'espera', 'esperan')} una definición` : ''));
}

async function altaView(v, sub) {
  const { clientId, base } = v;
  const [alta, sdr] = await Promise.all([
    api('GET', `/clients/${enc(clientId)}/asistente/alta`), api('GET', `/clients/${enc(clientId)}/sdr`)]);
  const i = alta.pasos.findIndex((p) => p.clave === sub);
  const contenido = i < 0 ? await altaResumen(v, alta, sdr) : await altaPaso(v, alta, sdr, i);
  return h('div', { class: 'side asistente' }, navAlta(alta, base, i < 0 ? null : sub), h('div', { class: 'stack' }, contenido));
}

async function altaResumen({ clientId, base }, alta, sdr) {
  const esperan = alta.pasos.filter((p) => p.estado === 'esperando');
  const porHacer = alta.pasos.filter((p) => p.estado === 'por_hacer');
  const seguir = esperan[0] ?? porHacer[0];
  const item = (p, texto) => h('li', {}, pasoIcono(p.estado), h('span', { class: 'aviso-texto' }, h('strong', {}, p.titulo), texto ? ` · ${texto}` : ''),
    h('a', { href: `${base}/alta/${p.clave}` }, 'Ir'));
  const pendientes = esperan.flatMap((p) => [
    ...(p.que ? [item(p, textoPendiente(p))] : []),
    ...p.campos_pendientes.map((x) => item(p, `${x.titulo}: ${textoPendiente(x)}`)),
  ]);
  let campana = null;
  if (!seguir && sdr.activo) {
    const { campanas } = await api('GET', `/clients/${enc(clientId)}/sdr/campanas`);
    campana = campanas.find((k) => k.estado === 'borrador') ?? null;
  }
  return [
    h('section', { class: 'card' },
      h('h2', { class: 'first' }, 'Alta del cliente'),
      h('p', { class: 'muted small' }, 'Seis pasos. Cada uno dice para qué es y qué necesitás tener a mano antes de empezar. ',
        'Lo que no se pueda definir en el momento queda pendiente y se retoma desde acá; lo que el cliente no usa se marca «No aplica».'),
      progreso(alta.listos, alta.total, alta.esperando),
      h('div', { class: 'row' }, seguir
        ? h('a', { class: 'btn primary', href: `${base}/alta/${seguir.clave}` }, alta.listos ? `Seguir: ${seguir.titulo}` : 'Empezar')
        : h('span', { class: 'badge b-ok' }, 'Alta completa'),
      !seguir && campana ? h('a', { class: 'btn primary', href: `${base}/campanas/${campana.id}/asistente` }, `Armar la campaña «${campana.nombre}»`) : null,
      !seguir && !campana ? h('a', { class: 'btn', href: `${base}/campanas` }, 'Ir a Campañas') : null)),
    h('section', { class: 'card' },
      h('h2', { class: 'first' }, 'Esperan una definición'),
      pendientes.length ? h('ul', { class: 'avisos' }, pendientes) : h('p', { class: 'muted small' }, 'Nada pendiente de definir.')),
    porHacer.length ? h('section', { class: 'card' },
      h('h2', { class: 'first' }, 'Por hacer'),
      h('ul', { class: 'avisos' }, porHacer.map((p) => item(p, p.falta)))) : null,
  ];
}

async function altaPaso(v, alta, sdr, i) {
  const { clientId, base, reload } = v;
  const p = alta.pasos[i];
  const ir = (k) => `${base}/alta/${k}`;
  const siguiente = i + 1 < alta.pasos.length ? { href: ir(alta.pasos[i + 1].clave) } : { href: `${base}/alta`, label: 'Terminar →' };
  const accion = (label, body, cls = '') => h('button', { class: `sm ${cls}`, onclick: async (ev) => {
    const ok = await busy(ev.currentTarget, () => marcarPaso(clientId, 'alta', p.clave, body));
    if (ok) reload();
  } }, label);
  const formulario = {};
  const contenido = await contenidoAlta(v, alta, sdr, p, siguiente, formulario);
  const acciones = [];
  if (p.estado === 'esperando' && p.que) acciones.push(accion('Ya está definido', { estado: null }));
  if (p.estado !== 'esperando' && p.estado !== 'no_aplica') {
    // Si el paso tiene formulario, lo que se cargó se guarda antes de pausar.
    acciones.push(h('button', { class: 'sm', onclick: () => pausaDialog(clientId, 'alta', p.clave, p.titulo,
      { antes: () => formulario.guardar?.(), despues: reload }) }, 'Lo definimos después'));
  }
  if (PUEDE_NO_APLICAR.has(p.clave)) acciones.push(p.estado === 'no_aplica' ? accion('Vuelve a aplicar', { estado: null }) : accion('No aplica', { estado: 'no_aplica' }));
  const total = alta.pasos.length;
  const cab = cabeceraPaso({ etapa: 'Alta', n: i + 1, total, titulo: p.titulo, estado: p.estado, guia: GUIA_ALTA[p.clave],
    necesita: p.estado === 'listo' ? null : NECESITA_ALTA[p.clave], partes: p.partes,
    falta: p.falta, espera: p.que ? p : null, acciones });
  const extra = [];
  if (p.manual && !p.campos.length) {
    extra.push(p.estado === 'listo' ? accion('Desmarcar', { estado: null }) : accion('Marcar hecho', { estado: 'listo' }, 'primary'));
  }
  return [cab, contenido, pieNavegacion(i ? ir(alta.pasos[i - 1].clave) : `${base}/alta`, siguiente, extra)];
}

const faltaSdr = (base) => h('div', { class: 'card empty' }, h('p', {}, 'Primero hay que activar el SDR.'),
  h('a', { class: 'btn primary', href: `${base}/alta/cliente` }, 'Ir a «El cliente»'));

// Un bloque plegado, para lo que casi nunca hace falta tocar.
const plegado = (titulo, ...contenido) => h('details', { class: 'card plegado' }, h('summary', {}, titulo), h('div', { class: 'stack' }, contenido));

// Activar el SDR con lo recomendado: se elige sólo lo que cambia de un cliente a otro.
function activarSdr(clientId, sdr, reload) {
  const form = h('form', { class: 'card stack' },
    h('h2', { class: 'first' }, 'Activar el SDR'),
    h('p', { class: 'small muted' }, 'Arranca con lo recomendado: el equipo de bots completo (', (sdr.bots_por_defecto ?? []).join(', '),
      '), los primeros 20 mails de cada campaña con aprobación, y operado por Biguá. Todo se puede cambiar después en «Opciones avanzadas».'),
    field('Zona horaria del cliente', h('input', { name: 'zona_horaria', required: true, value: 'America/Argentina/Buenos_Aires' }),
      'En esta zona corren las routines de los bots y se cuentan los topes del día. Por ejemplo America/Chicago o America/Argentina/Buenos_Aires.'),
    h('fieldset', {}, h('legend', {}, 'Quién aprueba los mensajes'),
      [['cliente_y_bigua', 'El cliente o Biguá: vale la primera decisión (recomendado)'], ['bigua', 'Sólo Biguá, en el chat del Director'],
        ['cliente', 'Sólo el cliente: Biguá puede rechazar, no aprobar']].map(([x, label]) => h('label', { class: 'check' },
        h('input', { type: 'radio', name: 'aprueba', value: x, checked: x === 'cliente_y_bigua' }), label))));
  const err = h('p', { class: 'err', role: 'alert' });
  const btn = h('button', { type: 'submit', class: 'primary' }, 'Activar el SDR');
  form.append(err, h('div', { class: 'row' }, btn));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(form);
    const r = await busy(btn, () => api('PUT', `/clients/${enc(clientId)}/sdr/config`,
      { zona_horaria: String(fd.get('zona_horaria')).trim(), aprueba: fd.get('aprueba') }), err);
    if (r) { toast('SDR activado. Ahora, quién es la empresa.'); reload(); }
  });
  return form;
}

// El kit para Grok: un .md con todo lo que hay que crear en la cuenta de Grok Bot del cliente.
function kitGrokCard(clientId) {
  const err = h('p', { class: 'err', role: 'alert' });
  const pedir = () => api('GET', `/clients/${enc(clientId)}/sdr/kit-grok`);
  const bajar = h('button', { class: 'primary', onclick: async (ev) => {
    const r = await busy(ev.currentTarget, pedir, err);
    if (!r) return;
    const url = URL.createObjectURL(new Blob([r.markdown], { type: 'text/markdown;charset=utf-8' }));
    const a = h('a', { href: url, download: r.archivo });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`Descargado ${r.archivo}.`);
  } }, 'Descargar el archivo para Grok (.md)');
  const copiar = h('button', { onclick: async (ev) => {
    const r = await busy(ev.currentTarget, pedir, err);
    if (!r) return;
    try { await navigator.clipboard.writeText(r.markdown); toast('Copiado.'); } catch { err.textContent = 'No se pudo copiar: descargá el archivo.'; }
  } }, 'Copiar');
  return h('section', { class: 'card stack' },
    h('h2', { class: 'first' }, 'El archivo para Grok'),
    h('p', { class: 'small' }, 'Trae, con los datos de este cliente: los conectores, las reglas personalizadas de la cuenta, cada bot con su nombre, su rol y su contexto, ',
      'el grupo, las routines que tienen que quedar y cómo comprobar que todo anda. ', h('strong', {}, 'No trae ninguna clave.')),
    h('ol', { class: 'lista-alta' },
      h('li', {}, 'Descargá el archivo.'),
      h('li', {}, 'En la cuenta de Grok Bot del cliente, adjuntalo y pedí: «Configurá esta cuenta de Grok Bot siguiendo el archivo adjunto, en orden. Lo que no puedas hacer vos, listámelo al final».'),
      h('li', {}, 'Lo que Grok no pueda hacer (pegar una clave, conectar un conector) hacelo vos con el mismo archivo: cada paso dice dónde.'),
      h('li', {}, 'En el chat de cada bot con routines por consulta, pedile que las cree y las pruebe (el archivo trae el mensaje). ',
        'Este paso se marca solo cuando los bots leen sus reglas, corren sus routines y consultan.')),
    err, h('div', { class: 'row' }, bajar, copiar));
}


async function contenidoAlta(v, alta, sdr, p, siguiente, formulario = {}) {
  const { clientId, data, base, reload } = v;
  switch (p.clave) {
    case 'cliente':
      if (!sdr.activo) return h('div', { class: 'stack' }, activarSdr(clientId, sdr, reload), plegado('Opciones avanzadas', sdrTecnico(clientId, sdr, reload)));
      return h('div', { class: 'stack' }, camposAlta(v, alta, sdr, p, siguiente, formulario),
        plegado('Opciones avanzadas: bots activos, calibración, canal de reglas y modo de operación', sdrTecnico(clientId, sdr, reload)));
    case 'correo':
      return h('div', { class: 'stack' }, h('section', { class: 'card' }, mailboxesView(data, reload)),
        h('section', { class: 'card' }, await domainsView(clientId, reload)));
    case 'linkedin': return sdr.activo ? dripifyPerfiles(clientId, sdr, reload) : faltaSdr(base);
    case 'exclusiones':
      if (!sdr.activo) return faltaSdr(base);
      return h('div', { class: 'stack' }, camposAlta(v, alta, sdr, p, siguiente, formulario), await noContactarCard(clientId));
    case 'bots':
      if (!sdr.activo) return faltaSdr(base);
      return h('div', { class: 'stack' }, kitGrokCard(clientId), rutinasConsultaCard(sdr),
        plegado('Si el conector no se puede conectar con «Conectar»: un token', h('p', { class: 'small' },
          'Un token «GrokBot <Cliente>» con read, draft, send y sdr (sin manage), 120 días, que se pega en la cabecera del conector SDRBOT.'),
        tokensView(data, reload)));
    case 'usuario': return h('section', { class: 'card' }, usersView(data, reload));
    default: return h('div');
  }
}

// Los ajustes de Empresa de un paso, cada uno con su «lo definimos después».
function camposAlta(v, alta, sdr, p, siguiente, formulario = {}) {
  const { clientId, reload } = v;
  const campos = sdr.campos.filter((c) => p.campos.includes(c.clave));
  const pend = new Map(alta.campos_pendientes.map((x) => [x.clave, x]));
  const err = h('p', { class: 'err', role: 'alert' });
  const form = h('form', { class: 'card stack' });
  const guardar = async () => {
    const r = await api('PUT', `/clients/${enc(clientId)}/sdr/ajustes`, { ajustes: leerCampos(form, campos), nota: `Alta: ${p.titulo}` });
    return r;
  };
  formulario.guardar = guardar;
  const ctx = { clientId, ambito: 'alta', antes: guardar, despues: reload };
  form.append(...partirOpcionales(campos, (c) => sdr.ajustes[c.clave],
    (c) => campoConPausa(field(conCandado(c), campoInput(c, sdr.ajustes[c.clave]), c.ayuda), c, pend.get(c.clave), ctx), (c) => pend.has(c.clave)));
  const btnGuardar = h('button', { type: 'submit', value: 'guardar' }, 'Guardar');
  const btnSeguir = h('button', { type: 'submit', value: 'seguir', class: 'primary' }, 'Guardar y seguir');
  form.append(err, h('div', { class: 'row' }, btnSeguir, btnGuardar));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const seguir = ev.submitter?.value === 'seguir';
    const r = await busy(seguir ? btnSeguir : btnGuardar, async () => {
      const x = await guardar();
      // Un paso sin campos obligatorios (exclusiones) queda listo al guardarlo, salvo que
      // espere una definición.
      if (p.manual && !p.que) await marcarPaso(clientId, 'alta', p.clave, { estado: 'listo' });
      return x;
    }, err);
    if (!r) return;
    toast(r.cambios.length ? 'Guardado.' : 'No había cambios.');
    if (seguir) location.hash = siguiente.href; else reload();
  });
  return form;
}

// ----- el armado de una campaña

const PASOS_CAMPANA = [
  { clave: 'objetivo', titulo: 'Objetivo', bloques: ['objetivo'],
    guia: 'Qué se busca con esta campaña: prospectar por una señal o trabajar una lista de cuentas del cliente. El nombre y, si tiene, las fechas.' },
  { clave: 'audiencia', titulo: 'Para quién', bloques: ['audiencia'],
    guia: 'A quién se le escribe: país, industrias, tamaño, los cargos y la señal que dispara el primer contacto. Qué tipos de empresa y cargos se evitan en esta campaña (las empresas puntuales van en «No contactar», en Empresa, y valen para todas). En «Más opciones», qué averiguar de cada cuenta para elegir la oferta y personalizar el mensaje.' },
  { clave: 'fuentes', titulo: 'Fuentes', bloques: ['fuentes'],
    guia: 'De dónde salen las cuentas (un actor de Apify o el HubSpot del cliente; hace falta para activarla) y los contactos. El detalle va con los nombres del cliente: su lista, propiedad o valor en HubSpot, o el actor y la búsqueda de Apify. Lo carga Biguá.' },
  // Las cuentas que vienen de un archivo (docs/27): en una «Lista del cliente», las que se prospectan
  // (obligatorio); en las demás, las cuentas modelo del ICP (opcional).
  { clave: 'cuentas', titulo: 'Cuentas', bloques: ['lista'], archivo: true,
    guia: 'Las empresas que el cliente ya tiene identificadas, desde un Excel o un CSV.' },
  { clave: 'propuesta', titulo: 'Qué ofrecemos', bloques: ['propuesta'],
    guia: 'Qué se ofrece en esta campaña, para qué sirve y por qué ahora, y los casos y datos que se pueden citar, con su fuente. Si otra campaña ya los tiene, conviene duplicarla. Si la campaña vende más de una cosa (docs/40), en «Más opciones» va una ficha por oferta, cuál es la de entrada y, cuando el cliente aprobó todo, quién lo aprobó y cuándo.' },
  { clave: 'mensajes', titulo: 'Mensaje y llamado a la acción', bloques: ['mensajes'],
    guia: 'En qué idioma y con qué tono se escribe en esta campaña (el idioma hace falta para activarla), qué se le pide al prospecto al final del primer mail, qué links pueden ir y, si va a EE.UU., el pie de CAN-SPAM (dirección postal y baja, en el idioma de la campaña). En «Más opciones»: el primer paso que se puede ofrecer (una demo, un assessment), el guion de la secuencia y el vocabulario del rubro.' },
  { clave: 'respuestas', titulo: 'Respuestas e interesados', bloques: ['respuestas'],
    guia: 'Qué cuenta como positivo en esta campaña, las objeciones con su respuesta y quién toma a los interesados: su nombre y su casilla del dominio principal, que va en copia (docs/26), y el link de agenda. Si depende del interesado (un AM por país, por vertical), cada responsable con su condición en «Otros responsables».' },
  { clave: 'canales', titulo: 'Canales y ritmo', bloques: ['ritmo', 'avanzado'],
    guia: 'Por dónde sale la campaña (sólo correo, sólo LinkedIn, LinkedIn y después correo, o los dos a la vez) y cómo es su secuencia: cuántos mails, cuántos días entre uno y otro, y cuánto se espera en LinkedIn antes de pasar a correo. Después, por qué buzones sale, el perfil de LinkedIn, la campaña de Dripify si no usa la del perfil y cuántas cuentas nuevas por día.' },
];

function navCampana(pasos, base, actual, revisar) {
  return h('nav', { class: 'sidenav pasos', 'aria-label': 'Pasos de la campaña' },
    pasos.map((p) => h('a', { href: `${base}/${p.clave}`, class: p.clave === actual ? 'on' : '' }, pasoIcono(p.estado), p.titulo)),
    h('a', { href: `${base}/revisar`, class: actual === 'revisar' ? 'on' : '' }, pasoIcono(revisar), 'Revisar y activar'));
}

async function campanaAsistenteView(v, id, pasoPedido) {
  let sub = pasoPedido;
  const { clientId, bigua, base, reload } = v;
  const path = `/clients/${enc(clientId)}/sdr/campanas/${enc(id)}`;
  const ambito = `campana:${id}`;
  const [d, asis] = await Promise.all([api('GET', path), api('GET', `/clients/${enc(clientId)}/asistente/${enc(ambito)}`)]);
  const k = d.campana;
  const baseA = `${base}/campanas/${id}/asistente`;
  const filas = new Map(asis.pasos.map((r) => [r.paso, r]));
  const camposDe = (p) => d.campos.filter((c) => p.bloques.includes(c.bloque));
  const columnasDe = (p) => d.columnas.filter((c) => p.bloques.includes(c.bloque) && c.clave !== 'estado');
  const esLista = k.tipo === 'lista';
  const pasos = PASOS_CAMPANA.map((p) => (p.clave !== 'cuentas' ? p : {
    ...p, titulo: esLista ? 'Lista de cuentas' : 'Cuentas modelo (opcional)',
    guia: esLista
      ? 'Las empresas que esta campaña prospecta, en el orden del archivo, con la persona de cada fila si la trae. Sin la lista no se activa.'
      : 'Si el cliente tiene clientes o empresas ideales para tomar de modelo, se cargan acá como semillas del ICP: el SDR no les escribe.',
  })).map((p) => {
    const pendientes = camposDe(p).filter((c) => filas.get(`campo:${c.clave}`)).map((c) => ({ ...filas.get(`campo:${c.clave}`), clave: c.clave, titulo: c.titulo }));
    const faltan = d.faltantes.filter((f) => p.bloques.includes(f.bloque));
    const fila = filas.get(p.clave);
    const estado = fila?.estado === 'esperando' || pendientes.length ? 'esperando' : faltan.length ? 'por_hacer' : fila?.estado === 'listo' ? 'listo' : 'por_hacer';
    return { ...p, estado, faltan, pendientes, espera: fila?.estado === 'esperando' ? fila : null };
  });
  const listos = pasos.filter((p) => p.estado === 'listo').length;
  const revisar = d.faltantes.length ? 'por_hacer' : k.estado === 'activa' ? 'listo' : 'por_hacer';
  if (!sub) sub = pasos.find((p) => p.estado !== 'listo')?.clave ?? 'revisar';
  const i = pasos.findIndex((p) => p.clave === sub);
  const cabecera = h('div', { class: 'stack' },
    h('a', { href: `${base}/campanas/${id}`, class: 'small' }, '← Ver la campaña entera'),
    h('div', { class: 'row spread' }, h('h2', { class: 'first m0' }, k.nombre, ' ', estadoBadge(k.estado)),
      progreso(listos, pasos.length, pasos.filter((p) => p.estado === 'esperando').length)));
  let cuerpo;
  if (sub === 'revisar' || i < 0) cuerpo = campanaRevisar(v, d, pasos, baseA, path);
  else cuerpo = await campanaPaso(v, d, pasos, i, { baseA, path, ambito, camposDe, columnasDe });
  return h('div', { class: 'stack' }, cabecera,
    h('div', { class: 'side asistente' }, navCampana(pasos, baseA, i < 0 ? 'revisar' : sub, revisar), h('div', { class: 'stack' }, cuerpo)));
}

async function campanaPaso(v, d, pasos, i, { baseA, path, ambito, camposDe, columnasDe }) {
  const { clientId, reload } = v;
  const p = pasos[i];
  const k = d.campana;
  const siguiente = { href: `${baseA}/${pasos[i + 1]?.clave ?? 'revisar'}` };
  if (p.archivo) return campanaPasoArchivo(v, d, pasos, i, { baseA, path, ambito, siguiente });
  const cols = columnasDe(p);
  // «Acepta los mails del archivo» es sólo de una «Lista del cliente».
  const campos = camposDe(p).filter((c) => c.clave !== 'acepta_mails_del_cliente' || k.tipo === 'lista');
  const err = h('p', { class: 'err', role: 'alert' });
  const form = conSecuencia(h('form', { class: 'card stack' }));
  const guardar = () => api('PUT', path, { ...leerColumnas(form, cols), ajustes: leerCampana(form, campos), nota: `Asistente: ${p.titulo}` });
  const pend = new Map(p.pendientes.map((x) => [x.clave, x]));
  const ctx = { clientId, ambito, antes: guardar, despues: reload };
  if (p.clave === 'canales') {
    form.append(...camposRitmo(cols, campos, k, d, (el, c) => campoConPausa(el, c, pend.get(c.clave), ctx), (c) => pend.has(c.clave)).filter(Boolean));
  }
  else {
    form.append(...partirOpcionales([...cols, ...campos], (c) => (cols.includes(c) ? k[c.clave] : k.ajustes[c.clave]),
      (c) => (cols.includes(c) ? field(conCandado(c), columnaInput(c, k, d), pistaColumna(c, d))
        : campoConPausa(campoCampana(c, k.ajustes[c.clave], d), c, pend.get(c.clave), ctx)), (c) => pend.has(c.clave)));
  }
  if (p.clave === 'canales') {
    form.append(h('p', { class: 'small muted' }, 'Los buzones se cargan y se prueban en Canales; acá se elige cuáles usa esta campaña.'));
  }
  const terminada = k.estado === 'terminada';
  const btnSeguir = h('button', { type: 'submit', value: 'seguir', class: 'primary' }, 'Guardar y seguir');
  const btnGuardar = h('button', { type: 'submit', value: 'guardar' }, 'Guardar');
  if (!terminada) form.append(err, h('div', { class: 'row' }, btnSeguir, btnGuardar));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const seguir = ev.submitter?.value === 'seguir';
    const r = await busy(seguir ? btnSeguir : btnGuardar, async () => {
      const x = await guardar();
      // El paso queda listo cuando no le falta nada; si espera una definición, sigue esperando.
      if (!p.espera) await marcarPaso(clientId, ambito, p.clave, { estado: 'listo' });
      return x;
    }, err);
    if (!r) return;
    toast(r.cambios.length ? 'Guardado.' : 'No había cambios.');
    if (seguir) location.hash = siguiente.href; else reload();
  });
  const acciones = [];
  if (p.espera) {
    acciones.push(h('button', { class: 'sm', onclick: async (ev) => {
      if (await busy(ev.currentTarget, () => marcarPaso(clientId, ambito, p.clave, { estado: null }))) reload();
    } }, 'Ya está definido'));
  } else if (!terminada) {
    acciones.push(h('button', { class: 'sm', onclick: () => pausaDialog(clientId, ambito, p.clave, p.titulo, { antes: guardar, despues: reload }) }, 'Lo definimos después'));
  }
  const cab = cabeceraPaso({ etapa: 'Campaña', n: i + 1, total: pasos.length + 1, titulo: p.titulo, estado: p.estado, guia: p.guia,
    falta: p.faltan.map((f) => f.mensaje).join(' ') || null, espera: p.espera, acciones });
  return [cab, form, pieNavegacion(i ? `${baseA}/${pasos[i - 1].clave}` : null, siguiente)];
}

// El paso de las cuentas: la misma tarjeta de carga de la campaña (docs/27), y «Listo» a mano porque
// no hay un formulario que guardar. En una lista, queda por hacer mientras no haya cuentas cargadas.
async function campanaPasoArchivo(v, d, pasos, i, { baseA, path, ambito, siguiente }) {
  const { clientId, reload } = v;
  const p = pasos[i];
  const k = d.campana;
  const terminada = k.estado === 'terminada';
  const acciones = [];
  if (p.espera) {
    acciones.push(h('button', { class: 'sm', onclick: async (ev) => {
      if (await busy(ev.currentTarget, () => marcarPaso(clientId, ambito, p.clave, { estado: null }))) reload();
    } }, 'Ya está definido'));
  } else if (!terminada) {
    acciones.push(h('button', { class: 'sm', onclick: () => pausaDialog(clientId, ambito, p.clave, p.titulo, { despues: reload }) }, 'Lo definimos después'));
  }
  const cab = cabeceraPaso({ etapa: 'Campaña', n: i + 1, total: pasos.length + 1, titulo: p.titulo, estado: p.estado, guia: p.guia,
    falta: p.faltan.map((f) => f.mensaje.replace(' (Subir Excel o CSV, abajo)', '')).join(' ') || null, espera: p.espera, acciones });
  const listo = terminada ? [] : [h('button', { class: 'primary', onclick: async (ev) => {
    const ok = await busy(ev.currentTarget, async () => (p.espera ? true : marcarPaso(clientId, ambito, p.clave, { estado: 'listo' })));
    if (ok) location.hash = siguiente.href;
  } }, 'Listo, seguir →')];
  return [cab, await semillasCard({ clientId, path, k, terminada }), pieNavegacion(i ? `${baseA}/${pasos[i - 1].clave}` : null, null, listo)];
}

function campanaRevisar(v, d, pasos, baseA, path) {
  const { base, reload } = v;
  const k = d.campana;
  const pasoDe = (bloque) => pasos.find((p) => p.bloques.includes(bloque));
  const errEstado = h('p', { class: 'err', role: 'alert' });
  const puedeEstado = d.columnas.find((c) => c.clave === 'estado')?.editable;
  const pendientes = pasos.flatMap((p) => [
    ...(p.espera ? [{ p, texto: textoPendiente(p.espera) }] : []),
    ...p.pendientes.map((x) => ({ p, texto: `${x.titulo}: ${textoPendiente(x)}` }))]);
  const faltan = d.faltantes.length ? h('ul', { class: 'avisos' }, d.faltantes.map((f) => {
    const p = pasoDe(f.bloque);
    return h('li', {}, h('span', { class: 'dot d-warn', 'aria-hidden': 'true' }), h('span', { class: 'aviso-texto' }, f.mensaje),
      f.bloque === 'empresa' ? h('a', { href: `${base}/empresa` }, 'Ir a Empresa') : p ? h('a', { href: `${baseA}/${p.clave}` }, 'Ir') : null);
  })) : h('p', { class: 'small' }, 'No le falta nada para activarla.');
  const activar = puedeEstado && ['borrador', 'pausada'].includes(k.estado)
    ? h('button', { class: 'primary', disabled: d.faltantes.length > 0, onclick: async (ev) => {
      const r = await busy(ev.currentTarget, () => api('PUT', path, { estado: 'activa' }), errEstado);
      if (r) { toast('Campaña activada.'); reload(); }
    } }, 'Activar la campaña') : null;
  return [
    cabeceraPaso({ etapa: 'Campaña', n: pasos.length + 1, total: pasos.length + 1, titulo: 'Revisar y activar',
      estado: d.faltantes.length ? 'por_hacer' : k.estado === 'activa' ? 'listo' : 'por_hacer',
      guia: 'Cómo la van a leer los bots, lo que falta para activarla y lo que quedó pendiente de definir.' }),
    h('section', { class: 'card' }, h('h2', { class: 'first' }, 'Para activarla'), faltan,
      pendientes.length ? h('div', {}, h('h3', {}, 'Esperan una definición'),
        h('ul', { class: 'avisos' }, pendientes.map((x) => h('li', {}, pasoIcono('esperando'),
          h('span', { class: 'aviso-texto' }, h('strong', {}, x.p.titulo), ` · ${x.texto}`), h('a', { href: `${baseA}/${x.p.clave}` }, 'Ir'))))) : null,
      errEstado,
      h('div', { class: 'row' }, activar,
        k.estado === 'activa' ? h('span', { class: 'badge b-ok' }, 'Activa') : null,
        !puedeEstado && k.estado !== 'activa' ? h('span', { class: 'small muted' }, 'La activa Biguá.') : null)),
    h('section', { class: 'card' },
      h('h2', { class: 'first' }, 'Así la van a leer los bots'),
      h('dl', { class: 'efectivos' }, Object.entries(d.efectivos.valores).map(([clave, val]) => [
        h('dt', {}, d.efectivos.titulos?.[clave] ?? clave, ' ', h('span', { class: 'small muted' }, `(${ORIGEN[d.efectivos.origen[clave]] ?? ''})`)),
        h('dd', {}, valorTexto(val))]))),
    pieNavegacion(`${baseA}/${pasos.at(-1).clave}`, null),
  ];
}

// ---------------------------------------------------------------- navegación

async function route() {
  const hash = location.hash;
  const act = /^#activar=([A-Za-z0-9_-]+)$/.exec(hash);
  if (act) return renderActivate(act[1]);
  if (!me) {
    try { me = (await api('GET', '/me')).me; } catch { return; }
  }
  renderShell();
  const parts = hash.replace(/^#\/?/, '').split('#')[0].split('/').filter(Boolean).map(decodeURIComponent);
  for (const a of document.querySelectorAll('nav a')) a.classList.toggle('on', a.dataset.nav === (parts[0] === 'equipo' ? 'equipo' : 'clientes'));
  main.replaceChildren(h('p', { class: 'muted' }, 'Cargando…'));
  try {
    if (parts[0] === 'c' && parts[1]) await renderClient(parts[1], parts[2], parts[3], parts.slice(4));
    else if (parts[0] === 'equipo' && me.role === 'bigua_admin') await renderTeam();
    else await renderClients();
  } catch (e) {
    if (e.status !== 401) main.replaceChildren(h('div', { class: 'card empty' }, h('p', { class: 'err' }, e.message), h('a', { href: '#/' }, 'Volver')));
  }
}

window.addEventListener('hashchange', route);
route();
