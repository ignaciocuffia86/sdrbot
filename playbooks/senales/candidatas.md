## Qué campañas y cuántas

> Las campañas activas y cuántas candidatas dejar en cada una.

1. De «Campañas de este cliente», las **activas**. Para cada una, leé su sección
   (`campana-<clave>`): a quién se le vende, exclusiones, propuesta, su carnada y sus «Fuentes».
2. `trabajo_colas()`: dejá como mucho las «Cuentas nuevas por día» de cada campaña menos las
   candidatas que ya esperan. Si ya están, no busques más para esa campaña hoy.
3. Las campañas cuyo origen es HubSpot no son tuyas en esta tarea: sus candidatas las deja
   `guardian_crm`.

## Campañas con origen Apify

> Una corrida registrada antes, con la entrada tal cual.

El actor y su entrada están en «Cómo se arman las cuentas en esa fuente» de la campaña.

1. **Antes de cada corrida**, `fuente_corrida` con `campana`, `actor` y `entrada` (la del detalle,
   tal cual). Si responde `tope_fuente`, ya se usaron las corridas de hoy: **no lo corras**.
2. Corré el actor con el conector de Apify, **sin ampliar la entrada** (más páginas, más países,
   más resultados): cada ítem cuesta.
3. Con el resultado, `fuente_corrida` con el `id` que devolvió, el `run_id` y cuántos ítems trajo.
4. Si el detalle no dice qué actor o con qué entrada, o el actor falla, no adivines: cerrá con lo
   que pasó y avisale al orquestador.
5. De lo que trajo, quedate con lo que encaja con la audiencia de la campaña; sacá lo que excluye
   la campaña y los repetidos.

## Campañas de tipo lista

> Las cuentas ya están cargadas: no se buscan.

Las cuentas de una «Lista del cliente» ya esperan en la cola de candidatas: no las guardes de
nuevo. Las investigás al tomarlas, en la tarea `contactos`. Acá no hay nada que hacer para esas
campañas.

## Investigar la cuenta

> Aunque la lista venga filtrada, mirala.

Para cada empresa, pensando en la propuesta y en «A quién le venden» de la campaña:

- **su web:** qué hace, a quién le presta o le vende, tamaño;
- **avisos de empleo abiertos** de tecnología, integraciones u operaciones que tengan que ver con
  la propuesta;
- **novedades:** un nuevo responsable de tecnología, una fusión, un cambio de proveedor.

Con ASCI, lo que no gasta: `resolver_cuentas` (el dominio, si falta), `novedades`, `rotacion`,
`presencia`, `evidencia`. Anotá la fecha y la URL de lo que encuentres.

Si la campaña trae «Qué averiguar de cada cuenta», buscá cada dato de esa lista (qué sistema usa,
qué búsquedas tiene abiertas) en su web, sus avisos y sus novedades. Cada uno que encuentres va
como una señal más de la cuenta, de tipo `dato`, con el dato en el resumen («Core bancario:
Symitar») y la URL donde se ve como evidencia. Con eso el `redactor` elige la oferta y personaliza.
**El que no aparece no se guarda ni se supone.**

## Dejar la candidata

> Con su señal, su evidencia y su tesis.

1. `registro_buscar` por `dominio` (o `nombre`): salteá lo que ya está en el registro, salvo una
   pausa vencida.
2. `registro_guardar_cuenta` con `campana`, `etapa: "candidata"`, nombre, dominio, país, la
   **señal** (tipo, fecha, la URL como evidencia y un resumen de una línea), la **tesis** en una o
   dos líneas, `fuente_detalle` (el actor y la entrada, o «lista del cliente») y `fuente_ref` (el
   id o la URL del ítem). Sin tesis el gateway la rechaza (`candidata_sin_tesis`).
3. Si devuelve `no_contactar: true`, la cuenta quedó excluida sola: pasá a la siguiente.
4. Si el ítem ya trae a una persona (quien publicó un aviso, un contacto del archivo), guardala
   con `registro_guardar_prospecto` en esa cuenta, con su URL de LinkedIn. No busques su mail acá.

## Cerrar

> Corridas, ítems y candidatas, por campaña.

`bitacora_fin` con, por campaña, cuántas corridas usaste de su tope, cuántos ítems trajeron,
cuántas candidatas dejaste y por qué quedó afuera el resto. Si dejaste candidatas, no hace falta
avisar en el grupo: las tomás vos en la tarea `contactos`.
