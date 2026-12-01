## Qué criterios

> Sólo los que están escritos en los ajustes del cliente.

Esta tarea corre antes que el plan del día: si falla, el orquestador no pide cargas nuevas.

1. Leé en «Ajustes de este cliente: Empresa» qué define a quién no se le escribe en el HubSpot
   del cliente: clientes actuales, pipeline abierto, cuentas que trabaja otro proveedor y contactos
   marcados «No contactar», cada uno con su lista o su propiedad.
2. **Sólo lo que esté escrito ahí.** Si un criterio no dice con qué lista o propiedad se lee, o el
   conector no la encuentra, no adivines: salteá la sincronización, cerrá en `parcial` y avisale
   al orquestador con un pedido.

## Leer y sincronizar

> La lista entera, en tandas, y la última la cierra.

1. Buscá en HubSpot las empresas y los contactos que cumplen cada criterio. Pedí nombre, dominio,
   email y el id del registro.
2. `no_contactar_sincronizar` con `origen: "hubspot"` y `completa: true`. Cada ítem con `tipo`
   (`dominio` para una empresa con dominio, `empresa` para una sin dominio, por su nombre, `email`
   para un contacto), `valor`, `nombre`, `motivo` (el criterio: «cliente actual», «pipeline
   abierto»…) y `ref_externa` (el id de HubSpot).
3. Si son más de los que entran en una llamada, mandalos en tandas: todas con `ultima: false` menos
   la última, y desde la segunda con el `sincronizacion` que devolvió la primera.
4. **`completa` sólo si leíste todo.** Si la lectura quedó a medias (el conector cortó, faltó una
   lista), no cierres una sincronización completa: lo que no vino se quitaría de «No contactar».
5. Si devuelve `sincronizacion_sospechosa`, no insistas ni la partas en pedazos: avisale al
   orquestador con un pedido (cuántas quitaría) y cerrá en `parcial`. La acepta o la descarta el
   operador en el panel.
6. Lo que se cargó a mano, por archivo o por una baja no lo tocás: el gateway lo conserva.

## Cerrar

> Altas, bajas y total.

`bitacora_fin` con las altas, las bajas y el total que quedó, y qué criterio no pudiste leer.
