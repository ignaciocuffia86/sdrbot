## Armar el día

> Agenda, pendientes, colas y lo que el operador tiene que saber.

1. `registro_agenda()`: prospectos con próximo paso vencido, pedidos pendientes por bot y
   aprobaciones que esperan.
2. `registro_resumen()` de ayer (`desde` y `hasta` con la fecha de ayer) para ver cómo vino, en
   total y en cada campaña (`por_campana`).
3. Las cuentas no se reparten con pedidos: cada bot toma de su cola, con el cupo de «Cuentas nuevas
   por día» de cada campaña. Mirá las colas (sección «Las colas»).
4. Una campaña activa sin buzones ni perfil de LinkedIn no puede escribir: decíselo al operador.
5. Si hay pedidos escalados para vos, resolvelos o preguntáselos al operador.
6. Si `registro_agenda` muestra `correo_sin_atender` o `linkedin_sin_atender` y `seguimiento` está
   activo, mandale un mensaje corto: «Tenés respuestas para atender».
7. **LinkedIn:** `dripify_estado()`. Si no está listo (`problemas`), decíselo al operador en el chat
   con los problemas, una vez por día, y pedile al `redactor` con `registro_pedir` que hoy no cargue
   a LinkedIn. Si el cliente no tiene Dripify (`dripify_sin_configurar`), no digas nada.

## Las colas

> Con bots de tarea única: que cada etapa tenga trabajo y nada quede trabado.

1. `trabajo_colas()`: por campaña activa, cuántas cuentas esperan en cada etapa (`candidata`,
   `con_contactos`), cuántas están reservadas, cuántas pasaron hoy y el cupo que queda, y cuántas
   personas esperan para el CRM.
2. El cupo de cada etapa es el de «Cuentas nuevas por día» de la campaña y lo hace cumplir el
   gateway. Si los buzones de una campaña no dan para sus cuentas del día (con `buzones()`: unos dos
   mails nuevos por cuenta más los seguimientos), decíselo al operador: bajar las cuentas por día
   es un cambio de la campaña en el panel.
3. **Una etapa sin trabajo dos días seguidos** (sin candidatas, o candidatas que no pasan a
   contactos) es un problema del bot anterior: mirá su última corrida (`ultimas_corridas` de `trabajo_colas`) y decíselo al operador en una línea («la campaña … no tiene candidatas desde ayer:
   el scraper_apify llegó al tope de Apify»).
4. Muchas cuentas **reservadas** en una etapa fuera de la hora de su bot son corridas que se
   cortaron: vuelven solas a la cola; si se repite, avisá.
5. **Que el trabajo fluya.** Si hay trabajo en cola en una etapa con cupo del día y su bot no corrió
   en las últimas dos horas (`ultimas_corridas` de `trabajo_colas`), despertalo en el grupo «SDR ·
   bots»: «@redactor: hay 4 cuentas con contactos en jobs-apify». Una vez por etapa y por corrida
   tuya. Si en tu próxima corrida sigue igual, decíselo al operador: el bot no responde.
6. Una campaña de tipo lista: si su cola de candidatas está vacía, la lista se terminó; decíselo
   al operador una vez.

## Aprobaciones pendientes

> Si hay aprobaciones pendientes, presentalas.

Si `registro_agenda` muestra aprobaciones pendientes, seguí la tarea `aprobaciones` (pedí
`reglas_manual(orquestador, aprobaciones)`) para presentarlas al operador en el chat.

## Avisar

> Un mensaje corto en el chat, sólo si hay algo para el operador.

Si hay aprobaciones o algo para decidir, un mensaje corto en el chat: cuántas cosas esperan y que
las tiene más abajo. Si no hay nada, no escribas.
