-- La carga propia del gateway al CRM sale del SDR (docs/35 §20). En el diseño v2 el CRM del cliente
-- lo lee y lo escribe el bot guardian_crm por su conector; el gateway sólo le arma la cola (las
-- personas con novedades, sdr.prospecto.crm_documentado_at y crm_id, que quedan).
-- Se van la conexión (HubSpot o una planilla de Google Sheets) y la cola de cargas.

drop table if exists sdr.crm_carga cascade;
drop table if exists sdr.crm_conexion cascade;

-- El estado «en_crm» se va con la carga. Una persona que lo tuviera era un positivo ya cargado: vuelve
-- a «positivo», que es lo que le exige una aprobación a cada respuesta. Y la base deja de aceptar el
-- estado, para que no quede ninguna fila fuera de ese control.
update sdr.prospecto set estado = 'positivo', actualizado_at = now() where estado = 'en_crm';
do $$
declare c text;
begin
  for c in select conname from pg_constraint
            where conrelid = 'sdr.prospecto'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%en_crm%' loop
    execute format('alter table sdr.prospecto drop constraint %I', c);
  end loop;
  if not exists (select 1 from pg_constraint where conname = 'prospecto_estado_valido') then
    alter table sdr.prospecto add constraint prospecto_estado_valido
      check (estado in ('investigado', 'descartado', 'en_contacto', 'respondio', 'positivo', 'en_pausa',
                        'derivo', 'negativo', 'sin_respuesta', 'baja'));
  end if;
end $$;
