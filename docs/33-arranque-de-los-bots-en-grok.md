# Arranque de los bots del SDR en Grok

Esto es lo que se le pasa a un bot de Grok (o lo que hace el operador a mano) para dejar andando la
cuenta de Grok de un cliente. Es corto a propósito: **todo lo demás lo guía el `orquestador`** con
sus reglas publicadas (`playbooks/orquestador/alta.md`), que tienen versión y son una sola para
todos los clientes. Así este documento y las reglas no se contradicen.

Antes, en el panel: el cliente creado, el SDR activado (con su **zona horaria**: la de donde
prospecta, no la de Biguá) y los buzones cargados (`15` §1 a §6).

---

**Para el bot de Grok que arma la cuenta.** Reemplazá `<Cliente>` y `<cliente_id>` antes de
pasárselo.

> Armá la cuenta de Grok del SDR de Biguá para **<Cliente>** (cliente `<cliente_id>`). No pidas ni
> escribas secretos en el chat (claves, tokens, contraseñas, URLs de webhooks). Si algo no se puede
> hacer en Grok, no lo reemplaces por otra cosa: anotalo para el operador.
>
> 1. **El conector SDRBOT**: `https://sdrbot.bigua.lat/mcp`, sin cabeceras. Pedile al operador que
>    toque **Conectar**, entre con **su usuario de Biguá** y elija **<Cliente>**.
> 2. Llamá `reglas_alta` (bot `orquestador`, tarea `alta`). Devuelve `bots` (los cinco de `36`,
>    cada uno con el texto exacto de su descripción) y las routines de las reglas del cliente.
> 3. **Un bot por cada uno de `bots`**, con su nombre exacto y esa descripción, tal cual y nada
>    más (sin skills ni instrucciones propias).
> 4. **Los conectores**. El operador toca **Conectar** en cada uno:
>    - ASCI (`https://mcp.bigua.lat/mcp`), con el usuario de ASCI del cliente: `prospector` y
>      `enrichment`;
>    - HubSpot, con el usuario que da el cliente (no uno de Biguá): `prospector` y `followup`;
>    - Apify, con la cuenta de Biguá: `prospector`.
> 5. **El grupo «SDR · bots»** con todos los bots: por ahí se despiertan cuando se pasan trabajo.
> 6. Mandale al `orquestador`: «Hacé el alta: pedí tus reglas con reglas_manual (bot
>    orquestador, tarea alta) y seguilas». Él crea sus routines, les pide las suyas a los otros
>    bots y le da al operador la lista de lo que hace él (las reglas personalizadas para pegar, las
>    notificaciones, Privacy Mode y los despertadores).
> 7. Cuando termine, pasale al operador lo que haya quedado pendiente. Tus propias routines quedan
>    pausadas.

---

**Cómo se sabe que quedó.** En el panel, el asistente de alta del cliente marca solos «Acceso de
los bots al gateway» (al conectar), «Cuenta de Grok Bot» (cuando cada bot leyó sus reglas),
«Routines» (cuando cada routine corrió una vez) y «Despertadores» (cuando el operador cargó los
dos).

**Lo que sigue siendo manual, y por qué.**

| Paso | Por qué no se automatiza |
|---|---|
| «Conectar» en cada conector | Es una autorización: la da una persona |
| Reglas personalizadas, notificaciones, Privacy Mode | Son pantallas de Grok: los bots no las configuran |
| Grupo «SDR · bots» | Lo arma el operador en Grok con todos los bots activos: por ahí se despiertan cuando se pasan trabajo (`34` §3) |
| Despertadores | La clave del webhook de una routine no la ve el bot (probado con el `orquestador` de Crombie el 01/12/2026): la copia el operador de la app |
