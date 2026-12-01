-- Clasificación de las respuestas y carnada de los mensajes (docs/35 §7.7 y §8.4, entrega 7).
--
-- Clasificación: lo que el bot entendió de cada respuesta, con valores fijos para poder contarla.
-- La pasa al marcarla como atendida (correo_atendido, linkedin_atendido); «resultado» sigue siendo
-- texto libre. Una respuesta sin clasificar no cuenta en ningún indicador que dependa de ella.
--
-- Carnada: la propuesta con la que sale una campaña («solucion», «capacidad»). Se mide por separado;
-- cada mensaje guarda la carnada de su campaña al escribirse, por si la campaña la cambia después.

alter table sdr.correo add column if not exists clasificacion text;
alter table sdr.linkedin_respuesta add column if not exists clasificacion text;
do $$
declare t text;
begin
  foreach t in array array['correo', 'linkedin_respuesta'] loop
    if not exists (select 1 from pg_constraint where conname = t || '_clasificacion_valida') then
      execute format(
        'alter table sdr.%I add constraint %I check (clasificacion is null or clasificacion in '
        || '(''positivo'', ''pregunta'', ''objecion'', ''mas_adelante'', ''derivo'', ''no_interesa'', ''baja'', ''fuera_de_oficina'', ''rebote'', ''otro''))',
        t, t || '_clasificacion_valida');
    end if;
  end loop;
end $$;

alter table sdr.mensaje add column if not exists carnada text check (carnada is null or length(carnada) <= 40);
