-- Varios perfiles de LinkedIn por cliente (docs/21 §6.1, entrega C2; docs/32 §6.4).
--
-- Una cuenta de Dripify es un perfil de LinkedIn, y LinkedIn limita las invitaciones por perfil.
-- Hasta acá cada cliente tenía una sola cuenta (sdr.dripify_cuenta, una fila por cliente). Desde
-- acá tiene una fila por perfil: su API key, su campaña esqueleto, su cupo, su webhook y si invita
-- con nota o sin nota. La fila de hoy pasa a ser el perfil «principal».
--
-- Cada campaña del SDR elige su perfil (sdr.campana.dripify_perfil; sin elegir, el principal), y
-- cada persona cargada queda atada al perfil por el que se cargó (sdr.prospecto.dripify->>'perfil'):
-- su lead de Dripify existe sólo en esa cuenta, así que la conversación, la respuesta y el freno van
-- por ese perfil aunque la campaña cambie después.

-- ---------------------------------------------------------------- la cuenta, por perfil

alter table sdr.dripify_cuenta add column if not exists perfil text not null default 'principal';
alter table sdr.dripify_cuenta add column if not exists nombre text;
-- La campaña esqueleto de este perfil invita sin nota (mejor aceptación con perfiles con contactos
-- en común): el gateway no pide sdr_nota y el texto por persona va en el mensaje 1.
alter table sdr.dripify_cuenta add column if not exists sin_nota boolean not null default false;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'dripify_cuenta_perfil_valido') then
    alter table sdr.dripify_cuenta add constraint dripify_cuenta_perfil_valido
      check (perfil ~ '^[a-z0-9][a-z0-9-]{1,40}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'dripify_cuenta_nombre_largo') then
    alter table sdr.dripify_cuenta add constraint dripify_cuenta_nombre_largo
      check (nombre is null or char_length(nombre) between 1 and 120);
  end if;
  -- La clave pasa de (client_id) a (client_id, perfil).
  if exists (select 1 from pg_constraint where conname = 'dripify_cuenta_pkey'
               and array_length(conkey, 1) = 1) then
    alter table sdr.dripify_cuenta drop constraint dripify_cuenta_pkey;
    alter table sdr.dripify_cuenta add constraint dripify_cuenta_pkey primary key (client_id, perfil);
  end if;
end $$;

-- ---------------------------------------------------------------- el cupo de la API, por perfil

-- Dripify cuenta 60 pedidos por minuto y 5000 por día por API key: cada perfil tiene el suyo.
alter table sdr.dripify_uso add column if not exists perfil text not null default 'principal';
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'dripify_uso_pkey'
               and array_length(conkey, 1) = 1) then
    alter table sdr.dripify_uso drop constraint dripify_uso_pkey;
    alter table sdr.dripify_uso add constraint dripify_uso_pkey primary key (client_id, perfil);
  end if;
end $$;

-- ---------------------------------------------------------------- de qué perfil es cada cosa

alter table sdr.dripify_carga  add column if not exists perfil text not null default 'principal';
alter table sdr.dripify_envio  add column if not exists perfil text not null default 'principal';
alter table sdr.dripify_evento add column if not exists perfil text not null default 'principal';

-- El perfil de la campaña. Sin elegir, el principal. Elegido, además cuenta como canal para activar
-- una campaña sin buzones (sólo LinkedIn, mientras se calientan las casillas).
alter table sdr.campana add column if not exists dripify_perfil text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'campana_dripify_perfil_valido') then
    alter table sdr.campana add constraint campana_dripify_perfil_valido
      check (dripify_perfil is null or dripify_perfil ~ '^[a-z0-9][a-z0-9-]{1,40}$');
  end if;
end $$;
