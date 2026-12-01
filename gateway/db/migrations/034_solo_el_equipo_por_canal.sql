-- Queda sólo el diseño v2 (docs/35 §20): un equipo por canal, y las campañas del piloto.
--
-- 1. Bots. Se van los del equipo por etapa (prospector, buscador_avisos, scraper_apify,
--    segmentador_hubspot, contactos_asci, seguimiento, documentador_crm). Un cliente que tenía alguno
--    queda con el equipo por canal; sus despertadores de bots que ya no existen se borran.
-- 2. Campañas. Quedan dos tipos: «prospeccion» (cuentas desde Apify o desde HubSpot) y «lista» (las
--    del archivo del cliente). Se van «evento» y «reactivacion», el origen «avisos_asci» y sus
--    ajustes (senal_avisos, dias_aviso). Una campaña que dependía de algo de eso queda pausada: no
--    se activa de nuevo hasta que tenga su fuente cargada.
-- 3. Las funciones que pasaban a las campañas lo que una versión vieja de los ajustes traía a
--    Empresa (migraciones 014 y 024) ya no hacen falta.

alter table sdr.cliente_config alter column bots_activos set default '{orquestador,senales,redactor,linkedin,correo}';

update sdr.cliente_config
   set bots_activos = '{orquestador,senales,redactor,linkedin,correo}', actualizado_at = now()
 where bots_activos && '{prospector,buscador_avisos,scraper_apify,segmentador_hubspot,contactos_asci,seguimiento,documentador_crm}'::text[];

delete from sdr.despertador
 where bot not in ('orquestador', 'senales', 'guardian_crm', 'redactor', 'linkedin', 'correo', 'vocero');

update sdr.campana
   set estado = 'pausada', actualizado_at = now()
 where estado = 'activa'
   and (tipo in ('evento', 'reactivacion')
        or (tipo = 'prospeccion' and coalesce(ajustes->>'origen_cuentas', 'avisos_asci') = 'avisos_asci'));

update sdr.campana set tipo = 'prospeccion', actualizado_at = now() where tipo in ('evento', 'reactivacion');

update sdr.campana
   set ajustes = (ajustes - 'senal_avisos' - 'dias_aviso')
                 - case when ajustes->>'origen_cuentas' = 'avisos_asci' then 'origen_cuentas' else '' end,
       actualizado_at = now()
 where ajustes ?| array['senal_avisos', 'dias_aviso'] or ajustes->>'origen_cuentas' = 'avisos_asci';

alter table sdr.campana drop constraint if exists campana_tipo_check;
alter table sdr.campana add constraint campana_tipo_check check (tipo in ('prospeccion', 'lista'));

drop function if exists sdr.migrar_empresa_014(text);
drop function if exists sdr.migrar_empresa_024(text, boolean);
