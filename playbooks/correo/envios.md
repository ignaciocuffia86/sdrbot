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

## El próximo paso lo deja el gateway

> Según la secuencia de la campaña: no lo dejes a mano.

Cada campaña dice cuántos mails tiene su secuencia y cuántos días hábiles hay entre uno y otro
(«Canales y secuencia», en la sección de la campaña). Cuando sale un mail, el gateway le deja a la
persona el siguiente (`proximo_paso: "mail-2"` con su fecha) o, después del último, el estado
`sin_respuesta` con un nuevo intento a los 90 días. No lo cambies con `registro_guardar_prospecto`.

No hace falta `trabajo_dejar`: la cuenta pasa a `en_contacto` sola cuando sale su primer mensaje.

## Cerrar

> Enviados por buzón y frenados con su motivo.

`bitacora_fin` con cuántos mails salieron por cada buzón y cuáles frenó el gateway, con su motivo.
