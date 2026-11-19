-- PRECO DE ANTES (Loja publica 2.0, 17/11/2026): o "De R$ X" riscado no cartao
-- do produto, com o "Economize R$ Y" ao lado.
--
-- O QUE E. Uma coluna nula em "Product". Nula e o normal: produto sem
-- promocao. O cardapio publico so publica o valor quando ele e MAIOR que o
-- preco atual, entao um "preco de antes" esquecido, abaixo do preco de hoje,
-- nunca vira um risco mentiroso na loja.
--
-- ADITIVA E SEM PADRAO. ADD COLUMN nulo sem default e so catalogo no
-- PostgreSQL: nao reescreve a tabela nem toca linha antiga. A CHECK nasce
-- NOT VALID (toda linha antiga e nula e satisfaz a regra; nada para varrer) e
-- vale para toda escrita nova.
--
-- VOLTA MANUAL (so com o binario que nao le esta coluna):
--   ALTER TABLE "Product" DROP CONSTRAINT IF EXISTS "Product_compareAtCents_check";
--   ALTER TABLE "Product" DROP COLUMN IF EXISTS "compareAtCents";
SET LOCAL lock_timeout = '5s';

ALTER TABLE "Product" ADD COLUMN "compareAtCents" INTEGER;

ALTER TABLE "Product"
  ADD CONSTRAINT "Product_compareAtCents_check"
  CHECK ("compareAtCents" IS NULL OR "compareAtCents" >= 0) NOT VALID;
