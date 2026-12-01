-- «No contactar» con origen (docs/35 §8.1, entrega 6).
--
-- Hasta acá la lista se cargaba a mano o por archivo. Desde acá el bot guardian_crm la refresca a
-- diario desde el HubSpot del cliente (no_contactar_sincronizar), sin pisar lo cargado a mano, y las
-- bajas que detecta el gateway entran solas. Cada entrada dice de dónde viene: es un conjunto, no un
-- valor, porque la clave de la tabla es (client_id, valor) y una misma empresa puede estar a mano y
-- en HubSpot a la vez. Una sincronización completa le saca «hubspot» a lo que HubSpot ya no trae; la
-- entrada se va recién cuando se queda sin orígenes.

alter table sdr.no_contactar add column if not exists origenes text[] not null default '{manual}';
alter table sdr.no_contactar add column if not exists ref_externa text;
alter table sdr.no_contactar add column if not exists sincronizado_at timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'no_contactar_origenes_validos') then
    -- Lo que ya estaba: «archivo» si entró con un lote, «manual» si no.
    update sdr.no_contactar set origenes = '{archivo}' where lote_id is not null and origenes = '{manual}';
    alter table sdr.no_contactar add constraint no_contactar_origenes_validos
      check (cardinality(origenes) >= 1 and origenes <@ array['manual', 'archivo', 'hubspot', 'baja']::text[]);
    alter table sdr.no_contactar add constraint no_contactar_ref_externa_largo check (ref_externa is null or length(ref_externa) <= 200);
  end if;
end $$;

-- Quien pide la baja por LinkedIn sin mail en el registro entra por la URL de su perfil.
alter table sdr.no_contactar drop constraint if exists no_contactar_tipo_check;
alter table sdr.no_contactar add constraint no_contactar_tipo_check check (tipo in ('dominio', 'email', 'empresa', 'linkedin'));
alter table sdr.no_contactar drop constraint if exists no_contactar_linkedin_check;
alter table sdr.no_contactar add constraint no_contactar_linkedin_check
  check (tipo <> 'linkedin' or valor ~ '^https://www\.linkedin\.com/in/[^/]+$');

-- La aplicación (el rol con el que corren las herramientas de los bots) sigue sin poder escribir la
-- lista: sólo la lee. Lo único que agrega es la baja de una persona de su cliente, por esta función.
-- Es security definer por eso; para que no sirva para otra cosa, sólo acepta al cliente de la sesión
-- y toma el valor de la ficha de la persona, no de quien llama. La sincronización desde el CRM la
-- escribe el gateway con el rol dueño (gateway/src/sdr/no_contactar_sync.mjs).
create or replace function sdr.no_contactar_baja(p_cliente text, p_prospecto uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if mailgw.current_client() is not null and mailgw.current_client() <> p_cliente then
    raise exception 'no_contactar_baja: el cliente no es el de la sesión' using errcode = '42501';
  end if;
  insert into sdr.no_contactar (client_id, valor, tipo, motivo, por_email, origenes)
  select p.client_id, coalesce(p.email, p.linkedin_url), case when p.email is not null then 'email' else 'linkedin' end,
         'pidió la baja', 'gateway', '{baja}'
    from sdr.prospecto p
   where p.client_id = p_cliente and p.id = p_prospecto and coalesce(p.email, p.linkedin_url) is not null
  on conflict (client_id, valor) do update
    set origenes = case when 'baja' = any(sdr.no_contactar.origenes) then sdr.no_contactar.origenes
                        else sdr.no_contactar.origenes || 'baja'::text end;
end $$;
revoke all on function sdr.no_contactar_baja(text, uuid) from public;
grant execute on function sdr.no_contactar_baja(text, uuid) to mailgw_app;

-- ---------------------------------------------------------------- la sincronización de cada origen

-- La última sincronización (o la que está en curso) de cada origen de un cliente. Una sincronización
-- puede venir en tandas; la última la cierra. «sospechosa»: completa, pero habría quitado demasiado
-- de una vez: las altas entraron y las bajas esperan a que un operador de Biguá las acepte en el panel.
create table if not exists sdr.no_contactar_sync (
  client_id      text not null references mailgw.client on delete cascade,
  origen         text not null check (origen in ('hubspot')),
  sincronizacion uuid not null default gen_random_uuid(),
  estado         text not null default 'abierta' check (estado in ('abierta', 'cerrada', 'sospechosa')),
  completa       boolean not null default false,
  iniciada_at    timestamptz not null default now(),
  cerrada_at     timestamptz,
  tandas         int not null default 0,
  resultado      jsonb not null default '{}'::jsonb,
  bot            text,
  primary key (client_id, origen)
);
alter table sdr.no_contactar_sync enable row level security;
-- La aplicación y el portal la leen; la escribe el gateway con el rol dueño.
grant select on sdr.no_contactar_sync to mailgw_app, mailgw_portal;
drop policy if exists por_cliente on sdr.no_contactar_sync;
create policy por_cliente on sdr.no_contactar_sync for select to mailgw_app
  using (client_id = mailgw.current_client());
drop policy if exists portal_por_cliente on sdr.no_contactar_sync;
create policy portal_por_cliente on sdr.no_contactar_sync for select to mailgw_portal
  using (client_id = mailgw.current_client());
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on sdr.no_contactar_sync from anon, authenticated;
  end if;
end $$;
