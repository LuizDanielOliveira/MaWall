-- Exatamente UM comando SQL neste arquivo.
--
-- A FK simples sai para dar lugar a composta. Sem este DROP as duas coexistiriam
-- e a simples continuaria aceitando o vinculo que a composta rejeita.
ALTER TABLE "ProductModifierGroup" DROP CONSTRAINT "ProductModifierGroup_productId_fkey";
