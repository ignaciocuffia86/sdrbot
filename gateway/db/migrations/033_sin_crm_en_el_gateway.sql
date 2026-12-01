-- La carga propia del gateway al CRM sale del SDR (docs/35 §20). En el diseño v2 el CRM del cliente
-- lo lee y lo escribe el bot guardian_crm por su conector; el gateway sólo le arma la cola (las
-- personas con novedades, sdr.prospecto.crm_documentado_at y crm_id, que quedan).
-- Se van la conexión (HubSpot o una planilla de Google Sheets) y la cola de cargas.

drop table if exists sdr.crm_carga cascade;
drop table if exists sdr.crm_conexion cascade;
