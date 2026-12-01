-- Sin el prospector (docs/34, etapa B6): los bots de tarea única son el único camino.
--
-- El prospector hacía de punta a punta lo que ahora hacen el productor de cada fuente,
-- contactos_asci y el redactor. Ningún cliente estaba en producción (01/12/2026), así que no queda
-- un camino de antes: cada cliente que lo tenía pasa al combo «Señal en avisos de ASCI»
-- (buscador_avisos, contactos_asci y redactor en su lugar), y el combo por defecto es ese.

alter table sdr.cliente_config
  alter column bots_activos set default '{orquestador,buscador_avisos,contactos_asci,redactor,seguimiento}';

update sdr.cliente_config
   set bots_activos = (select array_agg(distinct b order by b) from unnest(
         array_remove(bots_activos, 'prospector') || '{buscador_avisos,contactos_asci,redactor}'::text[]) as b),
       actualizado_at = now()
 where 'prospector' = any(bots_activos);
