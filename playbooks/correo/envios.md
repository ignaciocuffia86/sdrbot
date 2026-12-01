## Qué hay para mandar

> Sólo textos listos, con el buzón que les toca.

1. `registro_pendientes(correo)`: pedidos y aprobaciones decididas primero.
2. `mensaje_pendientes(canal: "mail")`: los textos `listo`, cada uno con su `prospecto_id`, su
   `mensaje_id`, su `paso` (`mail-1`, `mail-2`, `mail-3`) y el **buzón** por el que sale: el de su
   hilo si es un seguimiento, o el de la campaña al que más le queda hoy. Trae sólo los que entran
   en los topes de hoy; `esperan` dice cuántos quedaron y por qué.

## Mandar

> El texto guardado, por el buzón que dice el mensaje.

1. Para cada uno, `enviar` con `mensaje_id`, `mailbox` (el buzón que trae el mensaje),
   `prospecto_id`, `bot`, `tarea`, `corrida` e `idempotency_key` = `<id del prospecto>:<paso>`. No
   pases asunto ni texto: el gateway manda lo guardado, con la firma del buzón y, si la campaña lo
   pide, la dirección postal y la baja.
2. **Los seguimientos salen por el mismo buzón que el mail 1**, en el mismo hilo: lo arma el
   gateway.
3. Si el gateway frena, seguí la tabla «Cuando el gateway frena» y pasá al siguiente.

## Dejar el próximo paso

> Para que el redactor sepa cuándo escribir el siguiente.

Con `registro_guardar_prospecto`, después de cada envío:

- después de **mail 1**: `proximo_paso: "seguimiento mail 2"`, `proximo_canal: "mail"`,
  `proximo_fecha` a 4 días hábiles;
- después de **mail 2**: `proximo_paso: "seguimiento mail 3"`, igual, a 4 días hábiles;
- después de **mail 3**: estado `sin_respuesta` y `proximo_fecha` a 90 días.

No hace falta `trabajo_dejar`: la cuenta pasa a `en_contacto` sola cuando sale su primer mensaje.

## Cerrar

> Enviados por buzón y frenados con su motivo.

`bitacora_fin` con cuántos mails salieron por cada buzón y cuáles frenó el gateway, con su motivo.
