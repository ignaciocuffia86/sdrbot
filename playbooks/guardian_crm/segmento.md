## Qué campañas y cuántas

> Las campañas de HubSpot activas y cuántas candidatas dejar en cada una.

1. De «Campañas de este cliente», las **activas** cuyo origen de cuentas es HubSpot. Para cada
   una, leé su sección (`campana-<clave>`): a quién se le vende, exclusiones, propuesta y el
   segmento en «Cómo se arman las cuentas en esa fuente».
2. `trabajo_colas()`: dejá como mucho las «Cuentas nuevas por día» de la campaña menos las
   candidatas que ya esperan.

## Leer el segmento

> Sólo lo que dice el detalle. El criterio lo define el cliente.

1. Buscá las empresas (o los contactos, si el detalle habla de contactos, y de ahí sus empresas)
   que cumplen el criterio. Pedí nombre, dominio, país, industria, tamaño y las propiedades que
   nombre el detalle.
2. Para remarketing vale lo mismo: el criterio es el que escribió el cliente; no lo armes vos.
3. Si el detalle no se entiende o el conector no encuentra la propiedad o la lista, no adivines:
   cerrá con lo que pasó y avisale al orquestador.

## Dejar las candidatas

> Cada empresa del segmento que no estemos trabajando, con su tesis.

1. Para cada empresa, en orden: `registro_buscar` por `dominio` (o `nombre`); salteá lo que ya está
   en el registro, salvo una pausa vencida. Las exclusiones de la campaña valen igual; «No
   contactar» lo hace cumplir el gateway.
2. Hasta las cuentas del día: `registro_guardar_cuenta` con `campana`, `etapa: "candidata"`, nombre,
   dominio, país, vertical y tamaño si HubSpot los tiene, una **señal** de tipo `segmento` (fecha =
   hoy, evidencia = el criterio del detalle, resumen = por qué está en el segmento si HubSpot lo
   dice), la **tesis** (sale de la propuesta de la campaña y de lo que HubSpot dice de la empresa),
   `fuente_detalle` (el criterio) y `fuente_ref` (el id de la empresa en HubSpot).
3. Si el segmento trae contactos, guardalos con `registro_guardar_prospecto` en esa cuenta (nombre,
   cargo, email, LinkedIn si está) con `eleccion.motivo: "contacto en el HubSpot del cliente"`: ya
   los tiene el cliente, no hace falta revelarlos.

## Cerrar

> Lo que dejaste, por campaña.

1. `bitacora_fin` con, por campaña, cuántas empresas tenía el segmento, cuántas candidatas dejaste
   y por qué quedó afuera el resto.
2. Si dejaste candidatas, una línea en el grupo: «@senales: dejé 8 candidatas en <campaña>».
