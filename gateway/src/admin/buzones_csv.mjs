// Buzones desde un archivo (CSV o .xlsx): la exportación de Infraforge, Instantly, Mailivery o
// Smartlead, o una planilla propia con los mismos encabezados. Lee el archivo con el lector de las
// cargas (src/sdr/carga.mjs) y arma, fila por fila, lo mismo que pide el alta de un buzón, con el
// error o los avisos de cada una. No toca la base: eso lo hace la operación del panel.

import { createHash } from 'node:crypto';
import { leerArchivo } from '../sdr/carga.mjs';
import { validateHostSyntax, validatePort } from '../mail/net.mjs';
import { errors } from '../errors.mjs';

export const MAX_BUZONES = 200;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Encabezado normalizado (minúsculas, sin acentos, espacios, guiones ni guiones bajos) → campo.
const ALIAS = {
  email: ['email', 'emailaddress', 'mail', 'correo', 'fromemail', 'mailbox', 'buzon'],
  nombre: ['firstname', 'nombre'],
  apellido: ['lastname', 'apellido'],
  nombre_visible: ['name', 'fullname', 'fromname', 'displayname', 'sendername', 'nombrevisible', 'nombrecompleto'],
  usuario: ['username', 'user', 'login', 'usuario'],
  contrasena: ['password', 'pass', 'contrasena', 'clave'],
  imap_usuario: ['imapusername', 'imapuser', 'imaplogin'],
  imap_contrasena: ['imappassword', 'imappass'],
  imap_host: ['imaphost', 'imapserver', 'imapservidor'],
  imap_port: ['imapport', 'imappuerto'],
  imap_security: ['imapsecurity', 'imapseguridad', 'imapencryption'],
  smtp_usuario: ['smtpusername', 'smtpuser', 'smtplogin'],
  smtp_contrasena: ['smtppassword', 'smtppass'],
  smtp_host: ['smtphost', 'smtpserver', 'smtpservidor'],
  smtp_port: ['smtpport', 'smtppuerto'],
  smtp_security: ['smtpsecurity', 'smtpseguridad', 'smtpencryption'],
};
const normal = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const CAMPO = new Map(Object.entries(ALIAS).flatMap(([campo, xs]) => xs.map((x) => [x, campo])));

// Seguridad declarada en el archivo (TLS, SSL, STARTTLS) o, si no viene, la que va con el puerto.
function seguridad(valor, puerto, tipo, avisos) {
  const v = normal(valor ?? '');
  if (v === 'tls' || v === 'ssl' || v === 'ssltls') return 'tls';
  if (v === 'starttls') return 'starttls';
  if (v) throw new Error(`Seguridad ${tipo} «${String(valor).slice(0, 20)}»: tiene que ser TLS, SSL o STARTTLS.`);
  const conocidos = tipo === 'IMAP' ? { 993: 'tls', 143: 'starttls' } : { 465: 'tls', 587: 'starttls', 25: 'starttls' };
  if (conocidos[puerto]) return conocidos[puerto];
  avisos.push(`el puerto ${tipo} ${puerto} no es el habitual: se usa TLS; corregilo en el buzón si no conecta`);
  return 'tls';
}

function puerto(valor, tipo, porDefecto, avisos) {
  if (valor === '' || valor === undefined) {
    avisos.push(`sin puerto ${tipo}: se usa ${porDefecto}`);
    return porDefecto;
  }
  const n = Number(valor);
  if (!Number.isInteger(n)) throw new Error(`Puerto ${tipo} «${String(valor).slice(0, 10)}» no es un número.`);
  validatePort(n);
  return n;
}

// Dos columnas que dicen lo mismo (el usuario de IMAP y el de SMTP): el gateway guarda uno solo.
function unico(a, b, que) {
  if (a && b && a !== b) throw new Error(`${que} de IMAP y de SMTP son distintos: el gateway usa uno solo para los dos.`);
  return a || b || '';
}

function fila(celdas, columnas) {
  const v = (campo) => (columnas[campo] === undefined ? '' : String(celdas[columnas[campo]] ?? '').trim());
  const avisos = [];
  const email = v('email').toLowerCase();
  if (!email) throw new Error('Falta el email del buzón.');
  if (!EMAIL.test(email) || email.length > 254) throw new Error(`«${email.slice(0, 60)}» no es un email.`);
  // El lector recorta los espacios de las puntas de cada celda: una contraseña que empiece o
  // termine con espacio se corrige después en el buzón.
  const password = unico(v('imap_contrasena'), v('smtp_contrasena'), 'Las contraseñas') || v('contrasena');
  if (!password) throw new Error('Falta la contraseña.');
  if (password.length > 500) throw new Error('La contraseña pasa los 500 caracteres.');
  const username = (unico(v('imap_usuario'), v('smtp_usuario'), 'Los usuarios') || v('usuario') || email).slice(0, 254);
  const imapHost = v('imap_host');
  const smtpHost = v('smtp_host') || imapHost;
  if (!imapHost) throw new Error('Falta el servidor IMAP.');
  if (!v('smtp_host')) avisos.push('sin servidor SMTP: se usa el de IMAP');
  const imapPort = puerto(v('imap_port'), 'IMAP', 993, avisos);
  const smtpPort = puerto(v('smtp_port'), 'SMTP', 465, avisos);
  const nombre = v('nombre_visible') || [v('nombre'), v('apellido')].filter(Boolean).join(' ');
  return {
    email, password, username,
    display_name: nombre ? nombre.slice(0, 120) : null,
    imap_host: validateHostSyntax(imapHost), imap_port: imapPort, imap_security: seguridad(v('imap_security'), imapPort, 'IMAP', avisos),
    smtp_host: validateHostSyntax(smtpHost), smtp_port: smtpPort, smtp_security: seguridad(v('smtp_security'), smtpPort, 'SMTP', avisos),
    avisos,
  };
}

// { encabezados, columnas, filas: [{ renglon, buzon | error }], huella }. La huella resume el
// archivo: la confirmación tiene que ser del mismo que se vio en la vista previa.
export function leerBuzones(buf) {
  const libro = leerArchivo(buf);
  const columnas = {};
  libro.encabezados.forEach((e, i) => {
    const campo = CAMPO.get(normal(e));
    if (campo && columnas[campo] === undefined) columnas[campo] = i;
  });
  if (columnas.email === undefined) {
    throw errors.invalid('No hay una columna «Email»: el archivo tiene que traer encabezados como los de la exportación de Infraforge o Instantly.');
  }
  if (columnas.imap_host === undefined) throw errors.invalid('No hay una columna «IMAP Host» con el servidor IMAP.');
  if (![columnas.contrasena, columnas.imap_contrasena, columnas.smtp_contrasena].some((x) => x !== undefined)) {
    throw errors.invalid('No hay una columna con la contraseña («Password» o «IMAP Password»).');
  }
  if (libro.filas.length > MAX_BUZONES) throw errors.invalid(`El archivo tiene ${libro.filas.length} filas; el máximo es ${MAX_BUZONES} buzones por carga.`);
  const vistos = new Set();
  const filas = libro.filas.map(({ renglon, celdas }) => {
    try {
      const buzon = fila(celdas, columnas);
      if (vistos.has(buzon.email)) return { renglon, email: buzon.email, error: 'Repetido en el archivo.' };
      vistos.add(buzon.email);
      return { renglon, buzon };
    } catch (e) {
      const email = String(celdas[columnas.email] ?? '').trim().toLowerCase() || null;
      return { renglon, email, error: e.message };
    }
  });
  return { encabezados: libro.encabezados, columnas, filas, huella: createHash('sha256').update(buf).digest('hex') };
}
