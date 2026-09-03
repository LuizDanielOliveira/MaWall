-- Homologacao iFood (Catalogo): o "86" do COMPLEMENTO.
--
-- Ate aqui o adapter so sabia pausar e reprecificar o ITEM
-- (PATCH /catalog/v2.0/merchants/{merchantId}/items/status e /items/price).
-- A homologacao do modulo Catalogo nomeia mais dois criterios — alterar o
-- STATUS e o PRECO do complemento (PATCH .../options/status e
-- .../options/price) — e sem eles acabar o bacon pausa o "X-Bacon" e deixa
-- "Adicionar bacon" vendavel dentro de todos os outros lanches.
--
-- Tres valores para dois endpoints: o par pausa/retoma e o que carrega o
-- estado publicado (`decideCatalogAvailabilityCommand` le o TIPO do ultimo
-- comando) e a epoca da chave de idempotencia conta comandos POR TIPO.
ALTER TYPE "ProviderCommandType" ADD VALUE 'PAUSE_CATALOG_OPTION';
ALTER TYPE "ProviderCommandType" ADD VALUE 'RESUME_CATALOG_OPTION';
ALTER TYPE "ProviderCommandType" ADD VALUE 'UPDATE_CATALOG_OPTION_PRICE';
