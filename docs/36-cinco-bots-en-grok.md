# Cinco bots en Grok: el gateway manda, registra y guarda las reglas

Estado: **construido** (01/12/2026), en el PR de la migración `028`. Reemplaza a `34` (catálogo de
bots de tarea única con combos y cola de trabajo) y simplifica `35`. Ningún cliente estaba en
producción: no queda un camino de antes.

## 1. La idea

Centralizar en la plataforma lo que decide cada bot nos daba una rigidez que no necesitamos. Ahora:

- **Los bots deciden en Grok**, con sus reglas. Son cinco y se coordinan entre ellos.
- **El gateway (SDRbot)** guarda las credenciales, manda (correo y Dripify), lleva el registro y
  sirve las reglas de cada bot, que Biguá escribe en el panel.
- **Sin WhatsApp.** El canal queda apagado (el monitor lo muestra «apagado»).
- **Reglas por cliente, por ahora sólo para Crombie.** Un cliente sin reglas propias lee las
  publicadas desde `playbooks/`. Cómo se hace multitenant se ve después.

Salen: la cola con reservas y cupos (`trabajo_*`), los combos, el control de la cadena de
productores y los campos de campaña que exigía el panel para activarla (ICP, cargos, quién toma a
los interesados, idioma, cuentas por día). Eso ahora está en las reglas de la campaña.

## 2. Los cinco bots

| Bot | Qué hace | Lee | Deja |
|---|---|---|---|
| `orquestador` | Plan del día, aprobaciones, resumen y memorias. Es el único que habla con el operador. Vela por que el trabajo fluya: si una etapa se traba, avisa en el grupo | Todo el registro y el grupo | Pedidos y aprobaciones |
| `prospector` | Arma las cuentas a trabajar desde las fuentes de cada campaña: HubSpot (tags del cliente), Apify (avisos), ASCI, la lista del cliente. Controla antes de dejar (no contactar, duplicados, ya en el CRM) | Las reglas de la campaña | Cuentas en `candidata` |
| `enrichment` | Para cada cuenta, a quién escribirle y su mail o LinkedIn, con ASCI | `registro_cuentas` en `candidata` | Personas y la cuenta en `con_contactos` (o `descartada`, con motivo) |
| `copywriter` | El primer contacto y los seguimientos de cada persona, con la voz de quien firma (Lara o Toti), por correo (`programar_envio`) o LinkedIn (Dripify) | `registro_cuentas` en `con_contactos` | Envíos programados y la cuenta en `en_contacto` |
| `followup` | Las respuestas (correo y LinkedIn), los positivos y el estado de cada persona en el CRM del cliente | Las respuestas y `registro_novedades_crm` | El estado en HubSpot (`crm_id`, `crm_documentado`) |

Las routines (en las reglas, `('*','rutinas')`): `prospector` a las 6, `enrichment` a las 7:30, el
plan del día del `orquestador` a las 8:45, el primer contacto del `copywriter` a las 9:15, y
`followup` a las 10, 13, 16 y 19 (además del despertador cuando entra correo) y a las 18 para el CRM.

## 3. Cómo se pasan las cuentas

Sin cola: cada cuenta tiene una **etapa** en el registro, que deja el bot que terminó su parte.

```
candidata ──enrichment──▶ con_contactos ──copywriter──▶ en_contacto
    │                         │
    └──────────▶ descartada ◀─┘   (con motivo)
```

- Cada bot lee lo suyo con `registro_cuentas` (etapa y campaña) y lo deja con
  `registro_guardar_cuenta` (la etapa nueva). Dos bots no trabajan la misma etapa, así que no hace
  falta reservar.
- **El grupo «SDR · bots»** de Grok es por donde se avisan: cuando el `prospector` deja candidatas,
  lo dice en el grupo y el `enrichment` se despierta; lo mismo hacia el `copywriter`. El
  `orquestador` mira que nada quede quieto.
- Las cuentas de una «Lista del cliente» entran como `candidata` al cargar el archivo.

## 4. Las reglas, en el panel

Administración → **Reglas de los bots** (sólo Biguá), o desde Claude con el MCP del panel:

- Un documento por bot y tarea, en Markdown partido por `## ` como los de `playbooks/`. Especiales:
  `('*','*')` lo común, `('*','rutina')` el prompt de las routines y `('*','rutinas')` las routines
  en JSON.
- **Las campañas viven en las reglas**: una sección por campaña con su ICP, fuentes, cargos,
  propuesta, voz y a quién derivar los interesados. La campaña del panel queda para lo que el
  gateway hace cumplir (buzones, perfil de LinkedIn, lista, CAN-SPAM, estado).
- Para empezar, **Copiar las publicadas** (`reglas_copiar_publicadas`) trae la versión del canal
  del cliente. Después se edita de a un documento; cada cambio queda en el historial y se puede
  volver atrás (`reglas_restaurar`).
- La versión de las reglas que ven los bots es `cliente-<n>` y cambia con cada edición.
- Tablas: `sdr.regla_doc` y `sdr.regla_doc_historial` (migración `028`).

En el alta, el paso «Reglas de los bots» queda listo solo cuando cada bot activo tiene las suyas.

## 5. Lo que hace falta del correo

- **Buzones** con su tope diario y zona horaria; el gateway los usa para mandar, leer y seguir los
  hilos.
- **Envíos repartidos** (migración `029`): el `copywriter` no manda en el momento, programa con
  `programar_envio`. El gateway le da una hora dentro de la ventana del buzón (de 9 a 17, de lunes
  a viernes, en su zona horaria), espaciada según su tope con algo de azar, y el reloj
  (`/cron/correo`, cada 5 minutos) la manda con los mismos controles de `enviar`. Lo que ya no
  tiene que salir (respondió, baja) se cancela con el motivo; `envios_programados` y
  `cancelar_envio` dejan verlo y frenarlo. El reloj reparte entre clientes (unos pocos envíos de
  cada uno por vuelta) y tiene su propio tope de tiempo, así que un servidor de correo lento no
  frena a los demás.
- **Respuestas**: el reloj lee los buzones y despierta al `followup` con su despertador.

## 6. Pasar a Crombie

Con el merge y el OK del operador:

1. Aplicar las migraciones `028` y `029`.
2. Copiarle a Crombie las reglas publicadas y escribir sus campañas en sus reglas.
3. Rearmar su cuenta de Grok con los cinco bots, el grupo y los conectores (`33`).
