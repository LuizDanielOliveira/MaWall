-- Comandos de disponibilidade de item no catalogo do parceiro.
--
-- Fecham a metade que faltava da sincronizacao de disponibilidade: a blindagem
-- local ja pausa o produto aqui quando o insumo acaba; sem estes comandos o
-- item seguia a venda no marketplace.
ALTER TYPE "ProviderCommandType" ADD VALUE 'PAUSE_CATALOG_ITEM';
ALTER TYPE "ProviderCommandType" ADD VALUE 'RESUME_CATALOG_ITEM';
