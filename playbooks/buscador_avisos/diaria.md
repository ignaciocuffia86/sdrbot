## Qué campañas y cuántas

> Las campañas de avisos activas y cuántas candidatas dejar en cada una.

1. De «Campañas de este cliente», las **activas** de tipo prospección o evento cuyo origen es el de
   los avisos de ASCI (o no dice). Para cada una, leé su sección (`campana-<clave>`): ICP, cargos,
   señal, ventana y propuesta.
2. `trabajo_colas()`: para cada campaña, cuántas candidatas hay en cola. Dejá como mucho las
   «Cuentas nuevas por día» de la campaña menos las candidatas que ya esperan: si la cola tiene
   para hoy, no busques.

## Buscar cuentas con avisos

> Empresas que publicaron en los últimos días un aviso de lo que vende el cliente, que no estemos trabajando.

Todo sale de la campaña. La ventana es su «Antigüedad máxima del aviso»; si no dice, **14 días**.

1. `avisos_recientes` con `pais` (del ICP), `dias` (la ventana), `limite` 60 y la señal como dice
   «Señal en los avisos» de la campaña. Si no dice, armala con la propuesta: quien vende capacidad
   por un rol (QA, datos, soporte) va con `texto` («qa | tester | testing») y `solo_titulo: true`;
   para una marca, `fabricante`; tecnología, `categorias`; modernización,
   `ciclos_vida: ["legado", "eol"]`.
2. **Fuera lo que ya trabajamos:** `registro_buscar` por `dominio` (o `nombre`). Salteá las que
   están en el registro en cualquier estado salvo una pausa vencida.
3. **Fuera lo que no encaja:** las exclusiones de la campaña, consultoras y staffing, y el ruido de
   la búsqueda por texto (un aviso que no es del rol aunque lo nombre). `industrias` y `tamano` sólo
   filtran a las empresas con cuenta resuelta: a las demás mirá el nombre, el aviso y, si hace
   falta, su LinkedIn.
4. **Orden:** lo más nuevo primero; a igual fecha, las reposteadas y las que tienen más
   `avisos_en_ventana`.
5. Si `avisos_recientes` falla, `prospectar` con `ordenar_por: "avisos"` y, de a 10 empresas,
   `novedades(empresas, desde: hoy menos la ventana)`, quedándote con las que tienen un aviso dentro
   de la ventana.

## Dejar las candidatas

> Cada cuenta con su señal, su tesis y de dónde salió.

Para cada empresa elegida, `registro_guardar_cuenta` con:

- `campana`, `etapa: "candidata"`, nombre, dominio si lo hay, país, vertical, tamaño y `asci_id` =
  `account_id` si está resuelta;
- **señales:** el aviso más nuevo (tipo `aviso`, fecha = `publicado_en`, evidencia = su `url`,
  resumen = su `titulo`, y si es reposteo);
- la **tesis**, en una o dos líneas: por qué ese aviso importa hoy para lo que vende el cliente. El
  gateway rechaza una candidata sin tesis;
- `fuente_detalle`: la búsqueda que usaste (la señal y la ventana), y `fuente_ref`: el `job_id` del
  aviso.

Si el aviso trae `publicante`, guardalo con `registro_guardar_prospecto` en esa cuenta: nombre,
`cargo` si viene, su URL de LinkedIn (`publicante.linkedin`), `eleccion.rol_compra: "publicante"` y
en el motivo el aviso y su `job_id`. **No lo reveles**: el mail lo decide `contactos_asci`.

Si el gateway avisa que la cuenta ya estaba en curso, no la cuentes. Si no llegás a la cantidad con
avisos dentro de la ventana, **no completes con cuentas sin aviso reciente**: dejá menos.

## Cerrar

> Lo que dejaste, por campaña.

`bitacora_fin` con, por campaña, cuántas candidatas dejaste y cuántas quedaron afuera y por qué
(fuera de la ventana, ya trabajadas, exclusiones). `ventana` y `filtros` de `avisos_recientes` dicen
cuántas había: contalo así, no como «no hay más».
