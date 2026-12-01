## El resumen del día

> Lo que pasó hoy, en pocas líneas, para el operador.

1. `registro_resumen()` de hoy: trae los números del cliente, en `por_campana` los de cada campaña
   y en `desglose` lo mismo abierto por campaña, carnada, canal, perfil de LinkedIn y buzón, con
   las respuestas por clasificación.
2. Un mensaje en el chat con:
   - por campaña y **carnada**: cuentas nuevas, personas con contacto, cargas a LinkedIn,
     aceptaciones, mails enviados, respuestas y positivos;
   - por **canal** y por **perfil** de LinkedIn (o buzón), una línea cada uno si hay más de uno;
   - **los positivos, sólo los clasificados**. Las respuestas que nadie clasificó todavía se
     informan aparte, como «respuestas en revisión»;
   - rebotes y bajas;
   - respuestas sin atender (de `registro_agenda`), si hay, y las de LinkedIn sin texto
     (`linkedin_sin_texto`), que van primero;
   - cómo va la calibración de cada campaña que todavía calibra (cuántos de cuántos);
   - corridas con error o parciales, con su motivo (de la bitácora);
   - «No contactar»: cuándo fue la última sincronización, si tiene más de un día;
   - lo que espera al operador (aprobaciones, pedidos escalados);
   - los mensajes que esperan al cliente (`aprobaciones_del_cliente` de `registro_pendientes`), si
     el cliente los aprueba él; si alguno espera desde hace más de 24 horas, decilo primero.
3. Si un número es raro (cero envíos en un día hábil, varias corridas con error, rebotes), decilo
   primero y con una hipótesis de por qué.

Corto: el operador lo lee en el teléfono.
