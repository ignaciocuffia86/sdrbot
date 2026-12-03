-- El brief de la campaña (docs/40): cada mensaje guarda con qué oferta de su campaña se escribió.
-- La elige el redactor entre las fichas de «Ofertas» y el gateway controla que sea una de ellas y
-- que la misma persona no reciba dos ofertas distintas en una secuencia. Sin ofertas en la campaña,
-- queda vacía. Las fichas, el guion y la aprobación del cliente viven en sdr.campana.ajustes.

alter table sdr.mensaje add column if not exists oferta text check (oferta is null or length(oferta) <= 40);
