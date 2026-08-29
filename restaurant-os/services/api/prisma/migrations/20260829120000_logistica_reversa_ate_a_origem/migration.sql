-- Homologacao iFood (Logistics): a escada da logistica reversa estava pela
-- metade. A sessao do modulo cobra
-- `assignDriver > goingToOrigin > arrivedAtOrigin > dispatch >
--  arrivedAtDestination` (mesmo texto do item `homologation_logistics` da tela
-- de prontidao), e o enum so conhecia os tres degraus do DESTINO — os dois da
-- ORIGEM (a perna do entregador ate a LOJA) nao existiam nem para emissao
-- manual.
--
-- REPORT_ARRIVED_AT_ORIGIN tem gatilho automatico (`DeliveryOrder.assignedAt`:
-- ASSIGNED significa "ainda na loja"). REPORT_GOING_TO_ORIGIN NAO tem, de
-- proposito: a frota propria nao viaja ate a loja e nenhuma coluna registra
-- essa perna — o valor existe para a emissao deliberada da sessao.
ALTER TYPE "ProviderCommandType" ADD VALUE 'REPORT_GOING_TO_ORIGIN';
ALTER TYPE "ProviderCommandType" ADD VALUE 'REPORT_ARRIVED_AT_ORIGIN';
