## Armar el día

> Agenda, pendientes, etapas y lo que el operador tiene que saber.

1. `registro_agenda()`: prospectos con próximo paso vencido, pedidos pendientes por bot y
   aprobaciones que esperan.
2. `registro_resumen()` de ayer (`desde` y `hasta` con la fecha de ayer) para ver cómo vino, en
   total y en cada campaña (`por_campana`).
3. Las cuentas no se reparten con pedidos: cada bot toma las de su etapa en el registro. Mirá las
   etapas (sección «Las etapas»).
4. Una campaña activa sin buzones ni perfil de LinkedIn no puede escribir: decíselo al operador.
5. Si hay pedidos escalados para vos, resolvelos o preguntáselos al operador.
6. Si `registro_agenda` muestra `correo_sin_atender` o `linkedin_sin_atender` y `followup` está
   activo, mandale un mensaje corto: «Tenés respuestas para atender».
7. **LinkedIn:** `dripify_estado()`. Si no está listo (`problemas`), decíselo al operador en el chat
   con los problemas, una vez por día, y pedile al `copywriter` con `registro_pedir` que hoy no cargue
   a LinkedIn. Si el cliente no tiene Dripify (`dripify_sin_configurar`), no digas nada.

## Las etapas

> Que cada etapa tenga trabajo y nada quede trabado.

1. Por campaña activa, cuántas cuentas hay en cada etapa: `registro_cuentas(etapa, campana,
   limite: 1)` da el `total` de `candidata`, `con_contactos` y `en_contacto`.
2. **Una etapa vacía dos días seguidos** (sin candidatas, o candidatas que no pasan a contactos) es
   un problema del bot anterior: mirá su última corrida (`ultimas_corridas` de `registro_resumen`)
   y decíselo al operador en una línea («la campaña … no tiene candidatas desde ayer: el prospector
   no encontró el segmento en HubSpot»).
3. **Que el trabajo fluya.** Si hay cuentas en una etapa y su bot no corrió en las últimas dos
   horas, despertalo en el grupo «SDR · bots»: «@copywriter: hay 4 cuentas con contactos en
   lenders». Una vez por etapa y por corrida tuya. Si en tu próxima corrida sigue igual, decíselo al
   operador: el bot no responde.
4. Si los buzones de una campaña no dan para sus cuentas del día (con `buzones()`: unos dos mails
   nuevos por cuenta más los seguimientos), decíselo al operador.
5. Una campaña de la lista del cliente sin candidatas: la lista se terminó; decíselo al operador una
   vez.

## Aprobaciones pendientes

> Si hay aprobaciones pendientes, presentalas.

Si `registro_agenda` muestra aprobaciones pendientes, seguí la tarea `aprobaciones` (pedí
`reglas_manual(orquestador, aprobaciones)`) para presentarlas al operador en el chat.

## Avisar

> Un mensaje corto en el chat, sólo si hay algo para el operador.

Si hay aprobaciones o algo para decidir, un mensaje corto en el chat: cuántas cosas esperan y que
las tiene más abajo. Si no hay nada, no escribas.
