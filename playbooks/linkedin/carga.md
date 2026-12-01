## Qué hay para cargar

> Sólo textos listos: aprobados, o escritos fuera de calibración.

1. `registro_pendientes(linkedin)`: pedidos y aprobaciones decididas primero.
2. `mensaje_pendientes(canal: "linkedin")`: los textos `listo`, cada uno con su `prospecto_id`, su
   `mensaje_id`, su campaña y el **perfil** por el que va. Trae sólo los que entran en los topes de
   hoy; `esperan` dice cuántos quedaron y por qué.
3. `dripify_estado(perfil)` de cada perfil que tenga algo para cargar. Si no está listo
   (`problemas`), no cargues por ese perfil y avisale al orquestador con un pedido.

## Cargar

> Una carga por corrida y por campaña, con el mensaje_id de cada persona.

1. `dripify_cargar` con las personas de una campaña, cada una con `prospecto_id` y `mensaje_id`
   (no pases los textos: el gateway carga los guardados). `idempotency_key` =
   `linkedin-<AAAA-MM-DD>-<clave de la campaña>-<n>`.
2. Si responde `dripify_carga_rechazada`, `errores` dice quién y por qué: sacá a esos y volvé a
   cargar con la **misma** clave. A quien quedó afuera no lo fuerces: contalo en el cierre.
3. Cada perfil tiene un tope de personas por día. `mensaje_pendientes` ya trae sólo las que
   entran; si igual responde `tope_carga`, dice cuántas entran: cargá esas y dejá el resto para
   mañana.
4. No hace falta `trabajo_dejar`: la cuenta pasa a `en_contacto` sola cuando se carga su primera
   persona.

## Cerrar

> Cargados por perfil y rechazados.

`bitacora_fin` con cuántas personas cargaste por perfil, cuántas rechazó el gateway (y por qué) y
cuántas quedaron para mañana.
