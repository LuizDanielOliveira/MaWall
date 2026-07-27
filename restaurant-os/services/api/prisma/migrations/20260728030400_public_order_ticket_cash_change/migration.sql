-- Exatamente UM comando SQL neste arquivo.
--
-- Troco COMBINADO, congelado. Redundante em relacao a (tendered - total) de
-- proposito: o entregador leva o troco PROMETIDO, nao um recalculado.
ALTER TABLE "PublicOrderTicket" ADD COLUMN "cashChangeCents" INTEGER;
