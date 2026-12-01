## Qué campañas y cuántas

> Las campañas de Apify activas y cuántas candidatas dejar en cada una.

1. De «Campañas de este cliente», las **activas** cuyo origen es Apify. Para cada una, leé su
   sección (`campana-<clave>`): ICP, exclusiones, propuesta y sus «Fuentes» (el actor y su entrada
   en «Cómo se arman las cuentas en esa fuente»).
2. `trabajo_colas()`: si la cola de candidatas de la campaña ya tiene sus «Cuentas nuevas por día»,
   no corras el actor hoy para ella.

## Correr el actor

> Una corrida registrada antes, con la entrada tal cual.

1. **Antes de cada corrida**, `fuente_corrida` con `campana`, `actor` y `entrada` (la del detalle,
   tal cual). Si responde `tope_fuente`, ya se usaron las corridas de hoy: **no lo corras** y
   trabajá con lo que haya.
2. Corré el actor con el conector de Apify, **sin ampliar la entrada** (más páginas, más países,
   más resultados): cada ítem cuesta.
3. Con el resultado, `fuente_corrida` con el `id` que devolvió, el `run_id` y cuántos ítems trajo.
4. Si el detalle no dice qué actor o con qué entrada, o el actor falla, no adivines: cerrá con lo
   que pasó y avisale al orquestador.

## Dejar las candidatas

> De lo que trajo el actor, lo que encaja, con su señal y su tesis.

1. Quedate con lo que encaja con la audiencia de la campaña; sacá consultoras, staffing, lo que
   excluye la campaña y los repetidos.
2. Para cada empresa, `registro_buscar` por `dominio` (o `nombre`): salteá lo que ya está en el
   registro, salvo una pausa vencida.
3. Hasta las cuentas del día de la campaña: `registro_guardar_cuenta` con `campana`,
   `etapa: "candidata"`, nombre, dominio, país, una **señal** (tipo `aviso` si es un aviso de
   empleo, o lo que sea lo que trajo el actor) con su fecha, la URL como evidencia y el título como
   resumen, la **tesis** en una o dos líneas, `fuente_detalle` (el actor y la entrada) y
   `fuente_ref` (el id o la URL del ítem).
4. Si el ítem trae quién publicó, guardalo con `registro_guardar_prospecto` en esa cuenta, con su
   URL de LinkedIn y `eleccion.rol_compra: "publicante"`. No busques su mail.

## Cerrar

> Corridas, ítems y candidatas, por campaña.

`bitacora_fin` con, por campaña, cuántas corridas usaste de su tope, cuántos ítems trajeron y
cuántas candidatas dejaste (y por qué quedó afuera el resto).
