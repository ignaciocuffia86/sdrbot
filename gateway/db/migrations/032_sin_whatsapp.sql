-- WhatsApp sale del SDR (docs/35 §20): no está en el diseño v2. Se van su configuración y sus envíos.
-- El teléfono de una persona (sdr.prospecto.whatsapp) queda: es un dato de contacto que traen las
-- listas del cliente, no un canal.

drop table if exists sdr.whatsapp_envio cascade;
drop table if exists sdr.whatsapp_config cascade;
