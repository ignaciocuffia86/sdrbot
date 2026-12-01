-- Respuestas de LinkedIn (docs/35 §7 y §22, entrega 3).
--
-- 1. Tope de personas cargadas por día y por perfil de Dripify (§10). Vacío: sin tope.
-- 2. La barrida de actividad: el gateway le pregunta a la API de Dripify qué pasó con cada persona
--    cargada (invitación, aceptación, mensaje, respuesta, error de envío), sin depender del webhook.
--    Por perfil se guarda cuándo fue la última.

alter table sdr.dripify_cuenta add column if not exists tope_carga_dia int check (tope_carga_dia is null or tope_carga_dia between 1 and 500);
alter table sdr.dripify_cuenta add column if not exists barrida_at timestamptz;

-- La barrida la hace el gateway con el rol de la aplicación: anota cuándo fue, y nada más de la cuenta.
grant update (barrida_at) on sdr.dripify_cuenta to mailgw_app;
