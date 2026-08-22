-- Homologacao iFood (Catalog): preco alterado no cadastro sobe ao parceiro
-- por PATCH /items/price, sem republicar o cardapio e sem step-up. Valor
-- ABSOLUTO (reaplicar converge), por isso REPLAY_SAFE no diario.
ALTER TYPE "ProviderCommandType" ADD VALUE 'UPDATE_CATALOG_ITEM_PRICE';
