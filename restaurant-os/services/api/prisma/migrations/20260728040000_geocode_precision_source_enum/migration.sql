-- Exatamente UM comando SQL neste arquivo.
--
-- De onde veio a coordenada. PIN_CONFIRMED vence tudo porque foi um humano
-- olhando o mapa e dizendo "a porta e aqui"; CEP_CENTROID serve para calcular
-- taxa, nunca para achar a casa.
CREATE TYPE "GeocodePrecisionSource" AS ENUM ('PIN_CONFIRMED', 'GPS', 'GEOCODE', 'CEP_CENTROID');
