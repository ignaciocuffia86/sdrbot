# Alta automatizada de un cliente

Estado: **propuesta del 30/11/2026**, después del alta de Crombie. Reemplazaría a `15` §6 a §12
cuando esté construida. Lo que depende de cómo funcionan hoy Grok Bot, Infraforge o Mailivery está
marcado **(verificar)**: esta propuesta se escribió sin poder leer su documentación oficial.

## 1. El problema

El alta de Crombie mostró que, una vez cargados los buzones, quedan unos diez pasos manuales y casi
todos son copiar un dato de un sistema y pegarlo en otro:

| Paso (`15`) | Qué se copia y pega hoy |
|---|---|
| 6 · Usuario de ASCI | Se crea a mano; su clave se pega en Grok |
| 7 · Token del gateway | Se genera en el panel; se pega en la cabecera del conector de Grok |
| 8 · Cuenta de Grok | Tres bots, dos conectores, «Allow» y «Ask first» herramienta por herramienta, Privacy Mode, notificaciones |
| 9 · Routines | Ya automático: el `orquestador` las crea con `reglas_alta` |
| 10 · Despertadores | La URL y la clave del webhook de dos routines, de Grok al panel |
| 11 / 11b · LinkedIn, CRM | La API key de Dripify y el token de HubSpot, en el panel (está bien: son secretos) |
| 12 · Comprobar | Preguntarle al bot y mirar Actividad |

Lo que ya funciona bien y no se toca: el alta del cliente (panel o `alta_cargar` desde Claude), el
alta de buzones en Infraforge y la importación del CSV (`30` §7).

## 2. Objetivo

- **Un operador, una sesión, menos de 30 minutos** de trabajo propio (más lo que tarde el DNS y el
  calentamiento, que corren solos).
- **Ningún secreto copiado a mano** entre sistemas, salvo los que el cliente trae (Dripify,
  HubSpot), que se cargan una vez en el panel.
- **El estado del alta lo dice el sistema**, no el operador: la pestaña Alta se pone en verde sola.

## 3. La propuesta

### 3.1 Los bots se conectan con OAuth, no con un token pegado

**Construida el 30/11/2026 (A1, migración `026`).** Lo que quedó: el rol `bot` en
`mailgw.admin_user`, que no entra al panel (ni a la web ni a `/mcp/panel`). **En Grok, «Conectar»
y un operador de Biguá entra con su usuario y elige el cliente**: el código sale a nombre del usuario
bot de ese cliente, que el gateway crea solo la primera vez (`bots+<cliente>@sdrbot.bigua.lat`, sin
contraseña), y queda en la auditoría quién lo conectó (`admin.bots.conectar`). También se puede crear
un usuario bot con contraseña y entrar con él. Desactivar el usuario bot (Administración → Tokens de
Grok Bot) desconecta a los bots. El servidor OAuth es el
del panel y emite según el rol de quien entra: el usuario bot recibe un token `mgb_` que sólo sirve en
`/mcp`, con `read`, `draft`, `send` y `sdr`; una persona, uno `mgp_` que sólo sirve en `/mcp/panel`.
Si el cliente manda `resource` (RFC 8707), la página no deja entrar al recurso equivocado. El 401 de
`/mcp` anuncia `/.well-known/oauth-protected-resource/mcp`. El paso «Acceso de los bots al gateway»
del alta queda hecho con una conexión viva del usuario bot o con un token. El token `mgw_` sigue
andando igual. Queda por verificar lo de abajo: que Grok renueve solo en las routines.

- `/mcp` (el MCP de los bots) acepta, además del token actual, el mismo OAuth que ya tiene el MCP
  del panel (`/mcp/panel`, `src/panel/oauth.mjs`).
- El alta crea un **usuario bot** del cliente (rol nuevo `bot`, sin acceso al panel) con los
  permisos que hoy lleva el token: `read`, `draft`, `send` y `sdr`.
- En Grok, cada bot agrega el conector `https://sdrbot.bigua.lat/mcp`, toca **Conectar** y entra
  con el usuario bot. Grok ya conecta MCP propios por OAuth: es como se conecta hoy ASCI (`15` §8).
- La URL es la misma para todos los clientes: el cliente lo define el usuario con el que se entra.
- **A verificar:** que Grok renueve el token de OAuth solo en las routines sin nadie mirando
  (con ASCI funciona), y cuánto dura la sesión.

### 3.2 ASCI pasa por el gateway

- El alta crea el usuario de ASCI del bot con la API de administración de ASCI (`crear_usuario`),
  guarda la clave cifrada en el gateway y la renueva antes de que venza.
- El gateway les ofrece a los bots las herramientas de ASCI que usa el `prospector` (las 13 de `15`
  §8), con el mismo nombre. Cada llamada va a ASCI con la clave del cliente y queda en el registro.
- Desaparecen el segundo conector y su clave. Se puede limitar qué usa el bot desde el gateway, sin
  esperar el rol `sdr_bot` de ASCI (`17` §9).

### 3.3 Los bots salen de plantillas de equipo

- Biguá mantiene en su equipo de Grok **tres plantillas privadas** (`orquestador`, `prospector`,
  `seguimiento`, más `whatsapp` cuando se use), con perfil, skills y routines.
- Las reglas no viven en la plantilla: los bots las piden al gateway (`reglas_manual`), así que una
  plantilla vieja no deja reglas viejas (`12` hallazgo 3).
- Lo que la plantilla no lleva (conectores, revisión automática, Privacy Mode): con reglas de
  equipo o la API de administración de Grok, si permite escribirlas **(verificar; puede requerir
  plan Enterprise)**. Si no, una lista de tres tildes en la pestaña Alta.
- El alta en Grok queda: crear el seat → importar las plantillas → **Conectar** en cada bot → en el
  chat del `orquestador`, «Hacé el alta».

### 3.4 Despertadores sin copiar y pegar

> Resuelto de otra manera en `36`: no hay despertadores; Grok consulta `eventos_nuevos`.

En orden de preferencia:

1. Si la API de administración de Grok devuelve la URL y la clave del webhook de una routine
   **(verificar)**, el gateway las lee solo al terminar el alta.
2. Si no, una herramienta nueva `despertador_registrar` para que el bot registre su propio webhook,
   si Grok le muestra la URL y la clave al bot **(verificar)**.
3. Si no, una sola pantalla en el panel con los dos pares de campos y un botón **Probar**, que
   dispara el webhook y espera la llamada del bot.

Sin despertadores el sistema funciona igual, con más demora en las respuestas.

### 3.5 Infraforge desde el panel

- La API de Infraforge (`https://api.infraforge.ai/public`, incluida en el plan) compra dominios,
  publica el DNS, crea buzones y los exporta (`POST /workspaces/{id}/mailboxes/export`)
  **(verificar los endpoints y si devuelve las contraseñas por API)**.
- Con la clave de API de Biguá cargada una vez en Administración, el paso **Buzones** ofrece
  «Crear en Infraforge»: dominio, cantidad, nombres y la persona de la firma. El gateway compra,
  configura, espera el DNS y crea los buzones en el gateway con sus contraseñas, sin CSV.
- El CSV queda como alternativa, para otros proveedores.
- **Mailivery:** si tiene API **(verificar)**, el mismo paso los da de alta en el calentamiento; si
  no, queda como paso manual con su tilde.

### 3.6 «Comprobar» es un botón

La pestaña Alta verifica sola y muestra verde o rojo:

- buzones conectando y dominio en «bien» (ya existe);
- cada bot llamó al gateway en la última hora (de la Actividad);
- las routines están: los bots las reportan con una herramienta nueva `routines_reportar` al
  crearlas;
- los despertadores responden (el botón Probar de 3.4);
- con LinkedIn o CRM, sus pruebas en «listo» (ya existen).

### 3.7 El negocio se carga en la llamada de inicio

`alta_cargar` ya toma Empresa y la campaña desde Claude. Se suman «No contactar» de entrada (los
clientes y la competencia, pegados en el chat) y el default **no aplica** para LinkedIn y WhatsApp
si no se definen.

## 4. Cómo queda el alta

```
1. Llamada de inicio: alta_cargar desde Claude (Empresa, campaña, No contactar, canales)
2. Correo: «Crear en Infraforge» → dominio, DNS y buzones; calentamiento en Mailivery
3. Grok: seat → plantillas → «Conectar» en cada bot → «Hacé el alta» al orquestador
4. Despertadores: solos, o una pantalla con «Probar»
5. Comprobar: la pestaña Alta en verde
```

## 5. Etapas

| Etapa | Qué | Depende de afuera |
|---|---|---|
| A1 | OAuth en `/mcp` y usuario bot | No |
| A2 | ASCI a través del gateway | API de ASCI (propia) |
| A3 | Comprobar automático y `routines_reportar` | No |
| A4 | Infraforge por API | Verificar API y plan |
| A5 | Plantillas de equipo y revisión automática | Verificar plan y API de Grok |
| A6 | Despertadores automáticos | Verificar API de Grok |

A1 a A3 se pueden empezar ya: sacan el token, la clave de ASCI, el segundo conector y la
comprobación manual. Cada una suma lo que pide `CLAUDE.md` (pestaña, asistente de alta, `29` y MCP
del panel) en su mismo PR.

## 6. A verificar antes de A4 a A6

- Plan del equipo de Grok de Biguá (Team o Enterprise) y qué escribe su API de administración:
  bots, conectores, revisión automática, reglas de equipo, webhooks de routines.
- Si las plantillas de equipo se pueden actualizar en las cuentas que ya las importaron.
- API de Infraforge: alta de buzones con nombre y apellido, entrega de contraseñas, eventos de DNS
  listo, límites.
- API de Mailivery para dar de alta buzones.
