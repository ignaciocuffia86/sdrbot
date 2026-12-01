## Qué campañas y cuántas

> Las campañas activas y cuántas candidatas dejar en cada una.

1. De «Campañas de este cliente», las **activas**; de cada una, lo suyo en «Las campañas».
2. `registro_cuentas(etapa: "candidata", campana)`: cuántas esperan (`total`). Dejá como mucho las
   cuentas por día de la campaña menos las que ya esperan: si hay para hoy, no busques.
3. Una campaña de la lista del cliente no lleva trabajo tuyo: sus cuentas entran solas al cargar el
   archivo.

## Cuentas desde HubSpot

> El segmento que dice la campaña, en el HubSpot del cliente. Sólo leés.

1. Con el conector de HubSpot del cliente, las empresas (o los contactos, y de ahí sus empresas)
   que cumplen el criterio de la campaña: una lista, una propiedad y su valor.
2. Pedí las propiedades que hacen falta para la tesis: nombre, dominio, país, industria, tamaño y
   las que nombre la campaña.
3. Si no encontrás la propiedad o la lista, no adivines: cerrá con lo que pasó y avisale al
   orquestador.
4. **En HubSpot sólo leés**: no creás, editás, borrás, combinás ni exportás nada.

## Cuentas desde Apify

> El actor que dice la campaña, con su entrada tal cual.

1. Como máximo las corridas por día que dice la campaña (si no dice, una): cada corrida cuesta.
2. Corré el actor con el conector de Apify y la entrada de la campaña, **sin ampliarla** (más
   páginas, más países, más resultados).
3. Si el actor falla o la campaña no dice qué actor o con qué entrada, no adivines: cerrá con lo
   que pasó y avisale al orquestador.

## Cuentas desde avisos de ASCI

> Empresas que publicaron hace pocos días un aviso de lo que vende el cliente.

1. `avisos_recientes` con el país, la ventana (si no dice, 14 días), `limite` 60 y la señal de la
   campaña. Si no dice, armala con la propuesta: quien vende capacidad por un rol va con `texto`
   («qa | tester | testing») y `solo_titulo: true`.
2. Lo más nuevo primero; a igual fecha, los reposteos y las que tienen más avisos en la ventana.
3. Sin un aviso dentro de la ventana, la cuenta no es candidata.

## Antes de dejar una cuenta

> Que no la estemos trabajando, que se pueda tocar y que encaje.

1. **¿Ya la trabajamos?** `registro_buscar` por dominio (o nombre): salteá lo que ya está en el
   registro, salvo una pausa vencida.
2. **¿La podemos tocar?** Si el cliente tiene HubSpot, buscala ahí (lectura): si es cliente, tiene
   un negocio abierto o está marcada como no contactar, guardala con `estado: "descartada"` y el
   motivo, y no la dejes como candidata. «No contactar» del panel lo hace cumplir el gateway.
3. **¿Encaja?** El ICP y las exclusiones de la campaña; fuera consultoras, staffing y repetidos.

## Dejar las candidatas

> Cada cuenta con su señal, su tesis y de dónde salió.

`registro_guardar_cuenta` con `campana`, `etapa: "candidata"`, nombre, dominio, país, vertical y
tamaño si los tenés, y:

- **señales:** tipo (`aviso`, `segmento` u otro), fecha, evidencia (la URL o el criterio) y
  resumen;
- la **tesis**, en una o dos líneas: por qué esta cuenta hoy, para lo que vende el cliente;
- `fuente_detalle` (la búsqueda, el segmento o la entrada del actor) y `fuente_ref` (el id del
  aviso, de la empresa en HubSpot o del ítem).

Si la fuente trae personas (quien publicó el aviso, contactos del HubSpot del cliente), guardalas
con `registro_guardar_prospecto` en esa cuenta, con su URL de LinkedIn o su mail y
`eleccion.rol_compra` («publicante») o `eleccion.motivo` («contacto en el HubSpot del cliente»).
**No las reveles.**

Al final, en el grupo: «@enrichment: dejé N candidatas en <campaña>».

## Cerrar

> Lo que dejaste, por campaña.

`bitacora_fin` con, por campaña, cuántas candidatas dejaste, de qué fuente, y cuántas quedaron
afuera y por qué (ya trabajadas, descartadas contra HubSpot, fuera del ICP).
