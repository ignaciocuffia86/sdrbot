-- La secuencia de canales (docs/35 §5, entrega 5): una persona, un canal activo por vez.
--
-- Una campaña con «Secuencia de canales» = LinkedIn primero (ajustes.secuencia_canales) arranca a
-- cada persona por LinkedIn; si no acepta la invitación en N días, o acepta y no responde, el
-- gateway la pausa en Dripify y recién ahí la pasa a correo. canal_activo dice por dónde se le puede
-- escribir hoy. En una campaña «juntos» (la de siempre) queda vacío y nada de esto corre.

alter table sdr.prospecto add column if not exists canal_activo text;
alter table sdr.prospecto add column if not exists canal_desde timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'prospecto_canal_activo_valido') then
    alter table sdr.prospecto add constraint prospecto_canal_activo_valido
      check (canal_activo is null or canal_activo in ('linkedin', 'mail'));
  end if;
end $$;
create index if not exists prospecto_canal_linkedin on sdr.prospecto (client_id, campana_id) where canal_activo = 'linkedin';
