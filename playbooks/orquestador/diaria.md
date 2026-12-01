## Antes de repartir

> «No contactar» al día, o hoy no hay cargas nuevas.

1. `trabajo_colas()`: en `no_contactar` está la última sincronización que hizo `guardian_crm` desde
   el HubSpot del cliente.
2. Si el cliente tiene a `guardian_crm` entre sus bots y la última sincronización completa tiene
   **más de 48 horas** (o nunca hubo una), decíselo al operador en el chat, primero que nada, y hoy
   **no despiertes a nadie para cargas nuevas**: ni a `senales`, ni al `redactor`, ni a `linkedin`
   ni a `correo` para envíos. Las respuestas se atienden igual.
3. Si la sincronización quedó frenada por sospechosa (`sincronizacion_sospechosa`), contale al
   operador cuántas quitaría: la acepta o la descarta él en el panel (Canales → No contactar).

## Armar el día

> Qué toca hoy por LinkedIn, por perfil, y qué toca por correo.

1. `registro_agenda()`: prospectos con próximo paso vencido, pedidos pendientes por bot y
   aprobaciones que esperan.
2. `registro_resumen()` de ayer (`desde` y `hasta` con la fecha de ayer) para ver cómo vino, en
   total y en cada campaña (`por_campana`).
3. Armá el plan, por campaña activa de «Campañas de este cliente», y dejalo en el resumen de la
   bitácora:
   - **LinkedIn, por perfil:** cuántas personas tienen textos listos para cargar
     (`mensajes` de `trabajo_colas`) y cuántas respuestas esperan (`linkedin_sin_atender`);
   - **correo:** cuántos mails listos esperan, cuántas personas **pasan hoy de LinkedIn a correo**
     (`secuencia` de `trabajo_colas`: las que vencieron su plazo sin aceptar o sin responder) y
     cuántas respuestas esperan (`correo_sin_atender`);
   - cuántas cuentas nuevas entran hoy: las «Cuentas nuevas por día» de la campaña, que hace
     cumplir el gateway en cada etapa.
4. **Si los buzones no dan para todo:** con `buzones()`, el cupo libre de hoy es
   `daily_send_cap − sends_today` de los buzones activos de cada campaña. Si no alcanza para lo que
   toca por correo, decíselo al operador: bajar las cuentas por día o sumar buzones es un cambio de
   la campaña en el panel.
5. Una campaña pausada o terminada no lleva trabajo nuevo. Si una campaña activa no tiene perfil de
   LinkedIn ni buzones, decíselo al operador.
6. Si hay pedidos escalados para vos, resolvelos o preguntáselos al operador.
7. **LinkedIn:** `dripify_estado(perfil)` de cada perfil con campañas activas. Si alguno no está
   listo (`problemas`), decíselo al operador en el chat con los problemas, una vez por día, y
   pedile a `linkedin` que hoy no cargue por ese perfil.

## Las colas

> Que cada etapa tenga trabajo y nada quede trabado.

La cola es:

    candidata ─(senales)─▶ con_contactos ─(redactor)─▶ con_textos ─(linkedin o correo)─▶ en_contacto

1. `trabajo_colas()`: por campaña activa, cuántas cuentas esperan en cada etapa (`candidata`,
   `con_contactos`, `con_textos`), cuántas están reservadas, cuántas pasaron hoy y el cupo que
   queda; los mensajes guardados (para aprobar, listos, enviados); y cuántas personas esperan para
   el CRM.
2. **Una etapa sin trabajo dos días seguidos** (sin candidatas, o candidatas que no pasan a
   contactos) es un problema del bot anterior: mirá su última corrida (`ultimas_corridas`) y
   decíselo al operador en una línea («la campaña … no tiene candidatas desde ayer: senales llegó
   al tope de Apify»).
3. Muchas cuentas **reservadas** en una etapa fuera de la hora de su bot son corridas que se
   cortaron: vuelven solas a la cola; si se repite, avisá.
4. **Que el trabajo fluya.** Si una etapa tiene trabajo con cupo del día y su bot no corrió en las
   últimas dos horas (`ultimas_corridas`), despertalo en el grupo «SDR · bots»: «@redactor: hay 4
   cuentas con contactos en lenders-us», «@linkedin: hay 12 textos listos en lenders-us». Una vez
   por etapa y por corrida tuya. Si en tu próxima corrida sigue igual, decíselo al operador: el
   bot no responde.
5. **Respuestas sin atender:** si `registro_agenda` muestra `correo_sin_atender` o
   `linkedin_sin_atender`, mandale un mensaje corto al bot de ese canal: «Tenés respuestas para
   atender». Si muestra `linkedin_sin_texto`, hay respuestas de LinkedIn que llevan más de cuatro
   horas hábiles sin que el gateway pueda leer lo que dijo la persona: decíselo al operador, que
   revise la conexión con Dripify (Administración → LinkedIn, «Probar»).
6. **Envíos que Dripify no pudo hacer:** te llegan como pedidos del gateway, con el motivo (falta
   una variable del mensaje, el perfil se quedó sin invitaciones, la nota es demasiado larga).
   Contáselos al operador en una línea cada uno y cerrá el pedido.
7. Una campaña de tipo lista: si su cola de candidatas está vacía y no quedan cuentas por trabajar
   (`registro_cuentas_de_lista(campana, limite: 1)` con `quedan` en 0), la lista se terminó;
   decíselo al operador una vez.

## Aprobaciones pendientes

> Si hay aprobaciones pendientes, presentalas.

Si `registro_agenda` muestra aprobaciones pendientes, seguí la tarea `aprobaciones` (pedí
`reglas_manual(orquestador, aprobaciones)`) para presentarlas al operador en el chat.

## Avisar

> Un mensaje corto en el chat, sólo si hay algo para el operador.

Si hay aprobaciones o algo para decidir, un mensaje corto en el chat: cuántas cosas esperan y que
las tiene más abajo. Si no hay nada, no escribas.
