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

-- ---------------------------------------------------------------- deshacer una carga de archivo

-- Deshacer un lote de «No contactar» saca lo que el lote puso: el origen «archivo». Una entrada que
-- además viene del CRM, de una baja o de una carga a mano sigue en la lista por ese origen y sólo
-- pierde el vínculo con el lote; antes se borraba la fila entera, y con ella esa otra protección.
-- El resto de la función es la de la migración 021, sin cambios.
create or replace function sdr.deshacer_lote(p_lote uuid, p_por text) returns jsonb
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_cliente text := mailgw.current_client();
  v_lote record;
  v_en_uso int;
  v_cuentas int := 0;
  v_personas int := 0;
  v_filas int := 0;
  v_siguen int := 0;
begin
  if v_cliente is null or v_cliente = '' then
    raise exception 'deshacer_lote sin cliente fijado' using errcode = '42501';
  end if;
  select id, destino, estado into v_lote from sdr.lote_carga where id = p_lote and client_id = v_cliente for update;
  if not found then return jsonb_build_object('error', 'no_existe'); end if;
  if v_lote.estado = 'deshecho' then return jsonb_build_object('error', 'ya_deshecho'); end if;

  if v_lote.destino = 'campana' then
    select count(*) into v_en_uso
      from sdr.prospecto p
     where p.client_id = v_cliente
       and (p.lote_id = p_lote or p.cuenta_id in (select k.id from sdr.cuenta k where k.client_id = v_cliente and k.lote_id = p_lote))
       and (p.estado <> 'investigado' or p.proximo_paso is not null or p.dripify is not null
            or exists (select 1 from sdr.aprobacion a where a.client_id = p.client_id and a.prospecto_id = p.id)
            or exists (select 1 from sdr.evento e where e.client_id = p.client_id and e.prospecto_id = p.id
                         and e.tipo in ('mail.enviado', 'linkedin.cargado', 'whatsapp.enviado', 'respuesta')));
    v_en_uso := v_en_uso + (select count(*) from sdr.cuenta k
                             where k.client_id = v_cliente and k.lote_id = p_lote and k.estado in ('en_contacto', 'en_pausa'));
    if v_en_uso > 0 then return jsonb_build_object('error', 'en_uso', 'en_uso', v_en_uso); end if;
    delete from sdr.prospecto p
     where p.client_id = v_cliente and p.lote_id = p_lote
       and p.cuenta_id not in (select k.id from sdr.cuenta k where k.client_id = v_cliente and k.lote_id = p_lote);
    get diagnostics v_personas = row_count;
    v_personas := v_personas + (select count(*) from sdr.prospecto p
                                 where p.client_id = v_cliente
                                   and p.cuenta_id in (select k.id from sdr.cuenta k where k.client_id = v_cliente and k.lote_id = p_lote));
    delete from sdr.cuenta k where k.client_id = v_cliente and k.lote_id = p_lote;
    get diagnostics v_cuentas = row_count;
  else
    update sdr.no_contactar n set origenes = array_remove(n.origenes, 'archivo'), lote_id = null
     where n.client_id = v_cliente and n.lote_id = p_lote and n.origenes <> array['archivo']::text[]
       and cardinality(array_remove(n.origenes, 'archivo')) >= 1;
    get diagnostics v_siguen = row_count;
    delete from sdr.no_contactar n where n.client_id = v_cliente and n.lote_id = p_lote;
    get diagnostics v_filas = row_count;
  end if;

  update sdr.lote_carga set estado = 'deshecho', deshecho_at = now(), deshecho_por = left(p_por, 254)
   where id = p_lote and client_id = v_cliente;
  return jsonb_build_object('cuentas', v_cuentas, 'personas', v_personas, 'filas', v_filas, 'siguen_por_otro_origen', v_siguen);
end $$;

revoke all on function sdr.deshacer_lote(uuid, text) from public;
grant execute on function sdr.deshacer_lote(uuid, text) to mailgw_app;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function sdr.deshacer_lote(uuid, text) from anon, authenticated;
  end if;
end $$;
