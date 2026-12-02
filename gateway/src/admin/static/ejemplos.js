// «Ejemplos de cómo escribimos» (docs/37): lee en el navegador un export de LinkedIn (el .zip o su
// messages.csv / Invitations.csv), mails (.mbox de Google Takeout, .eml) o un CSV con los textos, y
// arma los candidatos: sólo lo que mandó quien firma, sin nombres, mails, teléfonos ni links. Nada
// de esto sale del navegador: al gateway llegan sólo los ejemplos que la persona elige, como un
// campo más de la campaña.
//
// Sin dependencias ni DOM: corre igual en el navegador (script clásico, antes de app.js) y en Node
// (test/ejemplos.test.mjs), que lo importa y lo encuentra en globalThis.SdrEjemplos.
// Sin expresiones regulares sobre un documento entero que puedan trabarse: los separadores se
// recorren con indexOf y las búsquedas son de un renglón o de un texto ya acotado.

(() => {
  const MAX_EJEMPLO = 1200; // el máximo de cada ejemplo en ajustes.mjs (ejemplos_mensajes)
  const MAX_CANDIDATOS = 300;
  const MIN_TEXTO = 40; // menos que esto («gracias!», «dale») no muestra un tono
  const MAX_ARCHIVO = 80 * 1024 * 1024; // un .mbox o un .csv más grande se exporta por partes
  const SEPARADOR = '---';

  const error = (msg) => Object.assign(new Error(msg), { esDelArchivo: true });

  // ------------------------------------------------------------------ CSV

  // RFC 4180 con comillas, renglones dentro de comillas, CRLF, BOM, y coma o punto y coma (Excel en
  // español guarda con punto y coma). Devuelve una lista de filas (listas de celdas).
  function leerCsv(texto) {
    let t = String(texto);
    if (t.charCodeAt(0) === 0xfeff) t = t.slice(1);
    const sep = separadorCsv(t);
    const filas = [];
    let fila = [];
    let celda = '';
    let comillas = false;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (comillas) {
        if (ch === '"') {
          if (t[i + 1] === '"') { celda += '"'; i++; } else comillas = false;
        } else celda += ch;
      } else if (ch === '"' && celda === '') comillas = true;
      else if (ch === sep) { fila.push(celda); celda = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && t[i + 1] === '\n') i++;
        fila.push(celda); celda = '';
        if (fila.length > 1 || fila[0] !== '') filas.push(fila);
        fila = [];
      } else celda += ch;
    }
    if (celda !== '' || fila.length) { fila.push(celda); filas.push(fila); }
    return filas;
  }

  function separadorCsv(t) {
    let comas = 0;
    let puntos = 0;
    let comillas = false;
    for (let i = 0; i < t.length && i < 4000; i++) {
      const ch = t[i];
      if (ch === '"') comillas = !comillas;
      else if (!comillas && (ch === '\n' || ch === '\r')) break;
      else if (!comillas && ch === ',') comas++;
      else if (!comillas && ch === ';') puntos++;
    }
    return puntos > comas ? ';' : ',';
  }

  // Las filas como objetos, con los encabezados en minúsculas y sin espacios de más.
  function comoObjetos(filas) {
    if (!filas.length) return { columnas: [], filas: [] };
    const columnas = filas[0].map((x) => String(x).trim().toLowerCase());
    return {
      columnas,
      filas: filas.slice(1).map((f) => Object.fromEntries(columnas.map((c, i) => [c, f[i] ?? '']))),
    };
  }

  // ------------------------------------------------------------------ limpieza

  const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

  // HTML a texto: los saltos de <br> y </p>, sin etiquetas, con las entidades comunes.
  function sinHtml(t) {
    let s = String(t);
    if (s.indexOf('<') < 0 && s.indexOf('&') < 0) return s;
    s = s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li)>/gi, '\n').replace(/<[^<>]{0,500}>/g, '');
    return s.replace(/&(#?\w{1,8});/g, (m, e) => {
      const k = e.toLowerCase();
      if (ENTIDADES[k] !== undefined) return ENTIDADES[k];
      if (/^#\d+$/.test(k)) return String.fromCodePoint(Number(k.slice(1)));
      return m;
    });
  }

  const escaparRegex = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Saca lo que identifica a alguien: los nombres que se conocen (el destinatario, quien firma),
  // mails, links y teléfonos. Las empresas no se pueden detectar con certeza: la persona revisa cada
  // ejemplo antes de guardarlo (el texto queda editable).
  function anonimizar(texto, { nombres = [], firma = [] } = {}) {
    let s = String(texto);
    s = s.replace(/[\w.+'-]{1,64}@[\w-]{1,63}(\.[\w-]{1,63}){1,8}/g, '[mail]');
    s = s.replace(/\b(https?:\/\/|www\.)[^\s<>"')\]]{1,500}/gi, '[link]');
    s = s.replace(/(\+?\d[\d\s().-]{6,18}\d)/g, (m) => (m.replace(/\D/g, '').length >= 8 ? '[teléfono]' : m));
    const reemplazar = (lista, marca) => {
      const partes = new Set();
      for (const n of lista) {
        const limpio = String(n ?? '').trim();
        if (!limpio) continue;
        partes.add(limpio);
        for (const p of limpio.split(/\s+/)) if (p.length >= 3) partes.add(p);
      }
      // Lo más largo primero: «Ana María Pérez» antes que «Ana».
      for (const p of [...partes].sort((a, b) => b.length - a.length)) {
        s = s.replace(new RegExp(`(^|[^\\p{L}\\p{N}])${escaparRegex(p)}(?=$|[^\\p{L}\\p{N}])`, 'giu'), `$1${marca}`);
      }
    };
    reemplazar(nombres, '[nombre]');
    reemplazar(firma, '[quien firma]');
    return s;
  }

  // Espacios y renglones vacíos de más.
  const prolijo = (t) => String(t).replace(/\r\n?/g, '\n').replace(/[ \t ]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

  // ------------------------------------------------------------------ LinkedIn

  const col = (o, ...nombres) => { for (const n of nombres) if (o[n] !== undefined) return o[n]; return ''; };
  const esLinkedinMensajes = (cols) => cols.includes('conversation id') && cols.includes('content') && cols.includes('from');
  const esLinkedinInvitaciones = (cols) => cols.includes('direction') && cols.includes('message') && cols.includes('from');

  // messages.csv: CONVERSATION ID, CONVERSATION TITLE, FROM, SENDER PROFILE URL, TO,
  // RECIPIENT PROFILE URLS, DATE, SUBJECT, CONTENT, FOLDER.
  function deLinkedinMensajes(filas) {
    return filas.map((f) => ({
      canal: 'linkedin',
      conversacion: col(f, 'conversation id'),
      de: col(f, 'from').trim(),
      para: col(f, 'to').split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean),
      fecha: col(f, 'date'),
      asunto: col(f, 'subject'),
      texto: sinHtml(col(f, 'content')),
      carpeta: col(f, 'folder').toUpperCase(),
    })).filter((m) => m.de && m.texto && m.carpeta !== 'SPAM');
  }

  // Invitations.csv: From, To, Sent At, Message, Direction (OUTGOING o INCOMING).
  function deLinkedinInvitaciones(filas) {
    return filas.filter((f) => col(f, 'direction').toUpperCase() === 'OUTGOING' && col(f, 'message').trim())
      .map((f) => ({
        canal: 'linkedin', tipo: 'invitacion', conversacion: null,
        de: col(f, 'from').trim(), para: [col(f, 'to').trim()].filter(Boolean),
        fecha: col(f, 'sent at'), asunto: '', texto: sinHtml(col(f, 'message')), respuesta: false,
      }));
  }

  // Profile.csv: First Name, Last Name.
  function deLinkedinPerfil(filas) {
    const f = filas[0];
    if (!f) return null;
    const n = `${col(f, 'first name')} ${col(f, 'last name')}`.trim();
    return n || null;
  }

  // ------------------------------------------------------------------ mails

  // Un .mbox en mensajes: cada uno empieza con un renglón «From » al principio del archivo o
  // después de un renglón vacío; «>From » adentro es un «From » escapado.
  function partirMbox(texto) {
    const t = String(texto).replace(/\r\n?/g, '\n');
    const out = [];
    let inicio = t.startsWith('From ') ? 0 : -1;
    let i = 0;
    while (true) {
      const j = t.indexOf('\n\nFrom ', i);
      if (j < 0) break;
      if (inicio >= 0) out.push(t.slice(inicio, j + 1));
      inicio = j + 2;
      i = j + 2;
    }
    if (inicio >= 0) out.push(t.slice(inicio));
    return out.map((m) => {
      const nl = m.indexOf('\n');
      return m.slice(nl + 1).replace(/^>(>*From )/gm, '$1');
    });
  }

  // Cabeceras y cuerpo de un mail (o de una parte de un multipart).
  function partirMail(texto) {
    const t = String(texto).replace(/\r\n?/g, '\n');
    let corte = t.indexOf('\n\n');
    if (corte < 0) corte = t.length;
    const cab = {};
    let ultima = null;
    for (const r of t.slice(0, corte).split('\n')) {
      if (/^[ \t]/.test(r) && ultima) { cab[ultima] += ` ${r.trim()}`; continue; }
      const dos = r.indexOf(':');
      if (dos <= 0) continue;
      ultima = r.slice(0, dos).trim().toLowerCase();
      cab[ultima] = cab[ultima] === undefined ? r.slice(dos + 1).trim() : cab[ultima];
    }
    return { cab, cuerpo: t.slice(corte + 2) };
  }

  const parametro = (valor, nombre) => {
    const m = new RegExp(`(?:^|;)\\s*${nombre}\\s*=\\s*("([^"]{0,200})"|[^;\\s]{1,200})`, 'i').exec(String(valor ?? ''));
    return m ? (m[2] ?? m[1]) : null;
  };

  function bytesDeBinario(s) {
    const b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
    return b;
  }

  function decodificar(bytes, charset) {
    try { return new TextDecoder(charset || 'utf-8').decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
  }

  function deBase64(s) {
    const limpio = String(s).replace(/[^A-Za-z0-9+/=]/g, '');
    try { return bytesDeBinario(atob(limpio)); } catch { return new Uint8Array(); }
  }

  function deQuotedPrintable(s) {
    const t = String(s).replace(/=\n/g, '');
    const out = [];
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (ch === '=' && /^[0-9A-Fa-f]{2}$/.test(t.slice(i + 1, i + 3))) { out.push(parseInt(t.slice(i + 1, i + 3), 16)); i += 2; } else {
        const c = t.charCodeAt(i);
        if (c < 128) out.push(c); else out.push(...new TextEncoder().encode(ch));
      }
    }
    return new Uint8Array(out);
  }

  // =?utf-8?B?…?= y =?iso-8859-1?Q?…?= en las cabeceras (RFC 2047).
  function cabeceraLegible(v) {
    return String(v ?? '').replace(/=\?([^?\s]{1,40})\?([BbQq])\?([^?\s]{0,1000})\?=(\s+(?==\?))?/g, (m, cs, enc, txt) => {
      const bytes = enc.toUpperCase() === 'B' ? deBase64(txt) : deQuotedPrintable(txt.replace(/_/g, ' '));
      return decodificar(bytes, cs);
    });
  }

  // El texto de un mail: la primera parte text/plain (o text/html sin etiquetas), decodificada.
  function textoDeMail({ cab, cuerpo }, profundidad = 0) {
    const tipo = String(cab['content-type'] ?? 'text/plain').toLowerCase();
    if (tipo.startsWith('multipart/') && profundidad < 5) {
      const borde = parametro(cab['content-type'], 'boundary');
      if (!borde) return '';
      const partes = cuerpo.split(`--${borde}`).slice(1).filter((p) => !p.startsWith('--'));
      const leidas = partes.map((p) => partirMail(p.replace(/^\n/, '')));
      const plano = leidas.find((p) => String(p.cab['content-type'] ?? 'text/plain').toLowerCase().startsWith('text/plain'));
      const elegida = plano ?? leidas.find((p) => String(p.cab['content-type'] ?? '').toLowerCase().startsWith('text/html'))
        ?? leidas.find((p) => String(p.cab['content-type'] ?? '').toLowerCase().startsWith('multipart/'));
      return elegida ? textoDeMail(elegida, profundidad + 1) : '';
    }
    if (!tipo.startsWith('text/')) return '';
    const cte = String(cab['content-transfer-encoding'] ?? '').toLowerCase();
    const charset = parametro(cab['content-type'], 'charset');
    let texto;
    if (cte === 'base64') texto = decodificar(deBase64(cuerpo), charset);
    else if (cte === 'quoted-printable') texto = decodificar(deQuotedPrintable(cuerpo), charset);
    else texto = charset && !/utf-?8|us-ascii/i.test(charset) ? decodificar(bytesDeBinario(cuerpo), charset) : cuerpo;
    return tipo.startsWith('text/html') ? sinHtml(texto) : texto;
  }

  // Lo que escribió quien manda, sin la cita del mail anterior ni la firma de «-- ».
  function sinCita(texto) {
    const out = [];
    for (const r of String(texto).split('\n')) {
      const t = r.trim();
      if (t === '--' || t === '-- ') break;
      if (/^-{2,}\s*(original message|mensaje original|forwarded message|mensaje reenviado)/i.test(t)) break;
      if (/^(on|el|em|le)\s.{0,300}(wrote|escribió|escreveu|a écrit)\s*:$/i.test(t)) break;
      if (/^(from|de):\s.{0,300}$/i.test(t) && out.length) {
        // Una cita al estilo Outlook: «De: … / Enviado: …».
        break;
      }
      if (t.startsWith('>')) continue;
      out.push(r);
    }
    return out.join('\n');
  }

  const direccion = (v) => {
    const s = cabeceraLegible(v);
    const m = /<([^<>\s]{1,254})>/.exec(s);
    return (m ? m[1] : s.trim().split(/\s+/).pop() ?? '').toLowerCase();
  };
  const nombreDe = (v) => {
    const s = cabeceraLegible(v).replace(/<[^<>]{0,254}>/g, '').replace(/"/g, '').trim();
    return s.includes('@') ? '' : s;
  };
  const ids = (v) => (String(v ?? '').match(/<[^<>\s]{1,300}>/g) ?? []).map((x) => x.toLowerCase());

  function deMail(crudo) {
    const m = partirMail(crudo);
    const para = String(m.cab.to ?? '').split(',').map((x) => nombreDe(x)).filter(Boolean);
    return {
      canal: 'mail',
      conversacion: null,
      de: direccion(m.cab.from),
      deNombre: nombreDe(m.cab.from),
      para,
      fecha: m.cab.date ?? '',
      asunto: cabeceraLegible(m.cab.subject ?? ''),
      texto: sinCita(textoDeMail(m)),
      id: ids(m.cab['message-id'])[0] ?? null,
      responde: [...ids(m.cab['in-reply-to']), ...ids(m.cab.references)],
    };
  }

  // ------------------------------------------------------------------ CSV genérico

  const COLS_TEXTO = ['texto', 'mensaje', 'cuerpo', 'contenido', 'body', 'content', 'message', 'text'];
  const COLS_ASUNTO = ['asunto', 'subject'];
  const COLS_CANAL = ['canal', 'channel'];
  const COLS_RESPUESTA = ['respuesta', 'tuvo respuesta', 'respondió', 'respondio', 'replied', 'reply'];

  function deCsvGenerico({ columnas, filas }) {
    const de = (lista) => columnas.find((c) => lista.includes(c));
    const cTexto = de(COLS_TEXTO);
    if (!cTexto) throw error(`El CSV necesita una columna con el texto (${COLS_TEXTO.slice(0, 4).join(', ')}…). Tiene: ${columnas.join(', ').slice(0, 200)}.`);
    const cAsunto = de(COLS_ASUNTO);
    const cCanal = de(COLS_CANAL);
    const cResp = de(COLS_RESPUESTA);
    return filas.map((f) => {
      const canal = /linked/i.test(f[cCanal] ?? '') ? 'linkedin' : (cCanal && f[cCanal] ? String(f[cCanal]).trim().toLowerCase() : 'mail');
      return {
        canal, tipo: 'cargado', de: '(archivo)', para: [], fecha: '', asunto: cAsunto ? f[cAsunto] : '', texto: sinHtml(f[cTexto] ?? ''),
        respuesta: cResp ? /^(s[ií]|yes|true|1|x)$/i.test(String(f[cResp]).trim()) : null,
      };
    });
  }

  // ------------------------------------------------------------------ armar los candidatos

  const fechaMs = (f) => { const n = Date.parse(f); return Number.isNaN(n) ? 0 : n; };

  // Quién firma: el que aparece en más conversaciones (en un export de LinkedIn, el dueño está en
  // todas). Devuelve la lista para que la persona elija si no es el primero.
  function remitentes(mensajes) {
    const por = new Map();
    for (const m of mensajes) {
      if (!m.de || m.de === '(archivo)') continue;
      const x = por.get(m.de) ?? { de: m.de, nombre: m.deNombre || m.de, conversaciones: new Set(), mensajes: 0 };
      x.conversaciones.add(m.conversacion ?? m.id ?? Math.random());
      x.mensajes++;
      por.set(m.de, x);
    }
    return [...por.values()].map((x) => ({ de: x.de, nombre: x.nombre, conversaciones: x.conversaciones.size, mensajes: x.mensajes }))
      .sort((a, b) => b.conversaciones - a.conversaciones || b.mensajes - a.mensajes);
  }

  // A cada mensaje de quien firma, qué es en su conversación (abrió, siguió sin respuesta, contestó)
  // y si después le respondieron.
  function marcarConversaciones(mensajes, firma) {
    const porConv = new Map();
    for (const m of mensajes) {
      if (m.canal !== 'linkedin' || !m.conversacion) continue;
      if (!porConv.has(m.conversacion)) porConv.set(m.conversacion, []);
      porConv.get(m.conversacion).push(m);
    }
    for (const lista of porConv.values()) {
      lista.sort((a, b) => fechaMs(a.fecha) - fechaMs(b.fecha));
      lista.forEach((m, i) => {
        if (m.de !== firma) return;
        const antes = lista.slice(0, i);
        m.tipo = !antes.length ? 'primero' : antes[antes.length - 1].de === firma ? 'seguimiento' : 'contesta';
        m.respuesta = lista.slice(i + 1).some((x) => x.de !== firma);
        // El nombre de la otra persona de la conversación, aunque no esté en «To».
        m.otros = [...new Set(lista.filter((x) => x.de !== firma).map((x) => x.de))];
      });
    }
    // Mails: respondido si otro remitente contesta a su Message-ID.
    const respondidos = new Set();
    for (const m of mensajes) if (m.canal === 'mail' && m.de !== firma) for (const r of m.responde ?? []) respondidos.add(r);
    for (const m of mensajes) {
      if (m.canal !== 'mail' || m.de !== firma) continue;
      m.tipo = m.responde?.length ? 'contesta' : 'primero';
      m.respuesta = m.id ? respondidos.has(m.id) : null;
    }
  }

  const ORDEN_TIPO = { primero: 0, invitacion: 1, seguimiento: 2, cargado: 2, contesta: 3 };

  // Los candidatos de quien firma, limpios y ordenados: primero los que abrieron una conversación y
  // tuvieron respuesta, después los más recientes.
  function candidatos(mensajes, { firma, nombreFirma = null } = {}) {
    marcarConversaciones(mensajes, firma);
    let descartados = 0;
    const vistos = new Set();
    const out = [];
    for (const m of mensajes) {
      if (m.de !== firma && m.de !== '(archivo)') continue;
      const nombres = [...(m.para ?? []), ...(m.otros ?? [])];
      const deFirma = [nombreFirma, m.deNombre].filter(Boolean);
      const texto = prolijo(anonimizar(m.texto, { nombres, firma: deFirma }));
      const asunto = m.asunto ? prolijo(anonimizar(m.asunto, { nombres, firma: deFirma })).slice(0, 150) : '';
      if (texto.length < MIN_TEXTO) { descartados++; continue; }
      const clave = texto.toLowerCase().replace(/\s+/g, ' ');
      if (vistos.has(clave)) { descartados++; continue; }
      vistos.add(clave);
      const ejemplo = armarEjemplo({ ...m, texto, asunto });
      if (ejemplo.length > MAX_EJEMPLO) { descartados++; continue; }
      out.push({ canal: m.canal, tipo: m.tipo ?? 'cargado', respuesta: m.respuesta ?? null, fecha: m.fecha, ejemplo });
    }
    out.sort((a, b) => (ORDEN_TIPO[a.tipo] ?? 9) - (ORDEN_TIPO[b.tipo] ?? 9)
      || Number(b.respuesta === true) - Number(a.respuesta === true)
      || fechaMs(b.fecha) - fechaMs(a.fecha));
    return { candidatos: out.slice(0, MAX_CANDIDATOS), descartados, de_mas: Math.max(0, out.length - MAX_CANDIDATOS) };
  }

  const TIPO_TEXTO = {
    primero: 'abrió la conversación', seguimiento: 'seguimiento sin respuesta previa', contesta: 'contestó al otro',
    invitacion: 'nota de invitación', cargado: null,
  };

  // Un ejemplo como se guarda: un renglón entre corchetes con qué es, y el texto.
  function armarEjemplo(m) {
    const partes = [m.canal === 'linkedin' ? 'LinkedIn' : m.canal === 'mail' ? 'Mail' : (m.canal || 'Mensaje')];
    if (TIPO_TEXTO[m.tipo]) partes.push(TIPO_TEXTO[m.tipo]);
    if (m.respuesta === true) partes.push('tuvo respuesta');
    if (m.respuesta === false && m.tipo !== 'invitacion') partes.push('sin respuesta');
    const cab = `[${partes.join(' · ')}]`;
    return [cab, m.asunto ? `Asunto: ${m.asunto}` : null, m.texto].filter(Boolean).join('\n');
  }

  // Los ejemplos escritos en el panel: separados por una línea que es sólo «---» (como partirTextos
  // en ajustes.mjs).
  const partir = (t) => String(t ?? '').replace(/\r\n?/g, '\n').split(/^[ \t]*-{3,}[ \t]*$/m).map((x) => x.trim()).filter(Boolean);
  const unir = (lista) => (lista ?? []).join(`\n${SEPARADOR}\n`);

  // ------------------------------------------------------------------ ZIP

  // Lee del .zip sólo las entradas que hacen falta, con Blob.slice: el export entero no se carga en
  // memoria. Sin ZIP64 ni cifrado (los exports de LinkedIn no los usan).
  async function entradasZip(blob, quiere) {
    const u32 = (v, o) => v.getUint32(o, true);
    const u16 = (v, o) => v.getUint16(o, true);
    const colaLargo = Math.min(blob.size, 65557);
    const cola = new DataView(await blob.slice(blob.size - colaLargo).arrayBuffer());
    let eocd = -1;
    for (let i = colaLargo - 22; i >= 0; i--) if (u32(cola, i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw error('No es un .zip válido.');
    const total = u16(cola, eocd + 10);
    const cdTam = u32(cola, eocd + 12);
    const cdPos = u32(cola, eocd + 16);
    if (cdPos === 0xffffffff || cdTam === 0xffffffff) throw error('Ese .zip es demasiado grande (ZIP64): subí el messages.csv suelto.');
    const cd = new DataView(await blob.slice(cdPos, cdPos + cdTam).arrayBuffer());
    const out = {};
    let p = 0;
    for (let n = 0; n < total && p + 46 <= cd.byteLength; n++) {
      if (u32(cd, p) !== 0x02014b50) throw error('El .zip está dañado.');
      const flags = u16(cd, p + 8);
      const metodo = u16(cd, p + 10);
      const comp = u32(cd, p + 20);
      const largoNombre = u16(cd, p + 28);
      const extra = u16(cd, p + 30);
      const coment = u16(cd, p + 32);
      const local = u32(cd, p + 42);
      const nombre = new TextDecoder().decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, largoNombre));
      p += 46 + largoNombre + extra + coment;
      const base = nombre.split('/').pop().toLowerCase();
      const clave = quiere.find((q) => q === base);
      if (!clave || out[clave]) continue;
      if (flags & 1) throw error('El .zip tiene contraseña: descargalo de nuevo sin cifrar.');
      if (comp > MAX_ARCHIVO) throw error(`${nombre} es demasiado grande para leerlo en el navegador.`);
      const lh = new DataView(await blob.slice(local, local + 30).arrayBuffer());
      if (u32(lh, 0) !== 0x04034b50) throw error('El .zip está dañado.');
      const desde = local + 30 + u16(lh, 26) + u16(lh, 28);
      const datos = blob.slice(desde, desde + comp);
      let bytes;
      if (metodo === 0) bytes = await datos.arrayBuffer();
      else if (metodo === 8) bytes = await new Response(datos.stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
      else throw error(`${nombre} usa una compresión que el navegador no lee.`);
      out[clave] = new TextDecoder('utf-8').decode(bytes);
    }
    return out;
  }

  // ------------------------------------------------------------------ archivos

  // Lee los archivos que eligió la persona. Devuelve { mensajes, remitentes, firma, fuentes, avisos }:
  // firma es quien firma según el archivo (el perfil del export o el remitente más presente).
  async function leerArchivos(archivos) {
    const mensajes = [];
    const fuentes = [];
    const avisos = [];
    let perfil = null;
    const csv = (texto, nombre) => {
      const { columnas, filas } = comoObjetos(leerCsv(texto));
      if (esLinkedinMensajes(columnas)) { mensajes.push(...deLinkedinMensajes(filas)); fuentes.push(`${nombre} (mensajes de LinkedIn)`); } else if (esLinkedinInvitaciones(columnas)) {
        mensajes.push(...deLinkedinInvitaciones(filas)); fuentes.push(`${nombre} (invitaciones de LinkedIn)`);
      } else if (columnas.includes('first name') && columnas.includes('last name')) perfil = deLinkedinPerfil(filas) ?? perfil;
      else { mensajes.push(...deCsvGenerico({ columnas, filas })); fuentes.push(nombre); }
    };
    for (const a of archivos) {
      const nombre = a.name ?? 'archivo';
      const ext = nombre.toLowerCase().split('.').pop();
      if (a.size > MAX_ARCHIVO && ext !== 'zip') {
        throw error(`${nombre} pesa más de ${MAX_ARCHIVO / 1024 / 1024} MB: exportá sólo una etiqueta (por ejemplo «Enviados» o la de una campaña).`);
      }
      if (ext === 'zip') {
        const e = await entradasZip(a, ['messages.csv', 'invitations.csv', 'profile.csv']);
        if (!e['messages.csv'] && !e['invitations.csv']) throw error(`${nombre} no tiene messages.csv: pedí a LinkedIn el archivo con «Mensajes».`);
        if (e['profile.csv']) csv(e['profile.csv'], 'Profile.csv');
        if (e['messages.csv']) csv(e['messages.csv'], 'messages.csv');
        if (e['invitations.csv']) csv(e['invitations.csv'], 'Invitations.csv');
      } else if (ext === 'csv') csv(await a.text(), nombre);
      else if (ext === 'eml') { mensajes.push(deMail(await a.text())); fuentes.push(nombre); } else if (ext === 'mbox' || ext === 'txt' || ext === 'mbx') {
        const texto = await a.text();
        const partes = partirMbox(texto);
        if (!partes.length) throw error(`${nombre} no parece un .mbox (no empieza con «From »).`);
        mensajes.push(...partes.map(deMail));
        fuentes.push(`${nombre} (${partes.length} mails)`);
      } else throw error(`${nombre}: se leen .zip y .csv de LinkedIn, .mbox, .eml y .csv.`);
    }
    const lista = remitentes(mensajes);
    let firma = lista[0]?.de ?? null;
    if (perfil) {
      const delPerfil = lista.find((r) => r.de.toLowerCase() === perfil.toLowerCase());
      if (delPerfil) firma = delPerfil.de; else avisos.push(`El perfil del export es ${perfil}, pero no aparece como remitente.`);
    }
    return { mensajes, remitentes: lista, firma, perfil, fuentes, avisos };
  }

  globalThis.SdrEjemplos = {
    MAX_EJEMPLO, SEPARADOR,
    leerCsv, comoObjetos, sinHtml, anonimizar, partirMbox, deMail, deLinkedinMensajes, deLinkedinInvitaciones,
    deCsvGenerico, remitentes, candidatos, armarEjemplo, partir, unir, entradasZip, leerArchivos,
  };
})();
