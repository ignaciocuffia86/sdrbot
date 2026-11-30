// Lectura de buzones desde la exportación de un proveedor (src/admin/buzones_csv.mjs), sin base.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leerBuzones } from '../src/admin/buzones_csv.mjs';

const csv = (s) => Buffer.from(s.trim() + '\n');

// El formato de Infraforge y Mailivery (el de Instantly), con contraseñas inventadas.
const INFRAFORGE = `Email,First Name,Last Name,IMAP Username,IMAP Password,IMAP Host,IMAP Port,SMTP Username,SMTP Password,SMTP Host,SMTP Port,Email Per Day,Response Rate,With Rampup,Rampup Speed
ana@envios.test,Ana,Pérez,ana@envios.test,clave-1,mail.proveedor.test,993,ana@envios.test,clave-1,mail.proveedor.test,465,10,10,true,normal
beto@envios.test,Beto,Gómez,beto@envios.test,"clave,2",mail.proveedor.test,993,beto@envios.test,"clave,2",mail.proveedor.test,587,10,10,true,normal`;

test('exportación de Infraforge: nombre, usuario, servidores y seguridad por el puerto', () => {
  const r = leerBuzones(csv(INFRAFORGE));
  assert.equal(r.filas.length, 2);
  assert.deepEqual(r.filas[0].buzon, {
    email: 'ana@envios.test', password: 'clave-1', username: 'ana@envios.test', display_name: 'Ana Pérez',
    imap_host: 'mail.proveedor.test', imap_port: 993, imap_security: 'tls',
    smtp_host: 'mail.proveedor.test', smtp_port: 465, smtp_security: 'tls', avisos: [],
  });
  assert.equal(r.filas[1].buzon.password, 'clave,2', 'una coma entre comillas es parte de la contraseña');
  assert.equal(r.filas[1].buzon.smtp_security, 'starttls');
  assert.match(r.huella, /^[0-9a-f]{64}$/);
});

test('formato de Smartlead, con punto y coma, y seguridad declarada', () => {
  const r = leerBuzones(csv(`from_name;from_email;user_name;password;smtp_host;smtp_port;imap_host;imap_port;imap_security
Ana Pérez;ANA@Envios.test;ana;secreta;smtp.p.test;2525;imap.p.test;993;SSL`));
  const b = r.filas[0].buzon;
  assert.equal(b.email, 'ana@envios.test');
  assert.equal(b.username, 'ana');
  assert.equal(b.display_name, 'Ana Pérez');
  assert.equal(b.imap_security, 'tls');
  assert.equal(b.smtp_security, 'tls');
  assert.equal(b.avisos.length, 1, 'el puerto SMTP raro lleva aviso');
});

test('cada fila con su error; el resto se carga', () => {
  const r = leerBuzones(csv(`Email,IMAP Password,SMTP Password,IMAP Host,IMAP Port,SMTP Host,SMTP Port,IMAP Username,SMTP Username
ok@e.test,x,x,h.test,993,h.test,465,,
no-es-mail,x,x,h.test,993,h.test,465,,
distintas@e.test,x,y,h.test,993,h.test,465,,
sinclave@e.test,,,h.test,993,h.test,465,,
usuarios@e.test,x,x,h.test,993,h.test,465,uno,otro
puerto@e.test,x,x,h.test,abc,h.test,465,,
host@e.test,x,x,"mal host",993,h.test,465,,
OK@e.test,x,x,h.test,993,h.test,465,,`));
  const err = Object.fromEntries(r.filas.filter((f) => f.error).map((f) => [f.renglon, f.error]));
  assert.ok(r.filas[0].buzon);
  assert.match(err[3], /no es un email/);
  assert.match(err[4], /contraseñas de IMAP y de SMTP son distintos/i);
  assert.match(err[5], /Falta la contraseña/);
  assert.match(err[6], /usuarios de IMAP y de SMTP/i);
  assert.match(err[7], /no es un número/);
  assert.ok(err[8], 'un servidor con espacios no pasa');
  assert.match(err[9], /Repetido/);
  assert.equal(r.filas.find((f) => f.renglon === 9).email, 'ok@e.test');
});

test('sin las columnas mínimas, el archivo entero se rechaza', () => {
  assert.throws(() => leerBuzones(csv('Nombre,Clave\nAna,x')), /columna «Email»/);
  assert.throws(() => leerBuzones(csv('Email,Password\na@e.test,x')), /IMAP Host/);
  assert.throws(() => leerBuzones(csv('Email,IMAP Host\na@e.test,h.test')), /contraseña/);
  assert.throws(() => leerBuzones(Buffer.alloc(0)), /vacío/);
});
