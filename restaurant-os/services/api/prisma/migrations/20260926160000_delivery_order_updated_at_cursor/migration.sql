-- Cursor da varredura de logistica reversa (26/09/2026).
--
-- `ChannelLogisticsReporterService` trocou a janela fixa de 15 minutos por um
-- checkpoint duravel em `BackgroundJobWatermark` e passou a paginar
-- `DeliveryOrder` por (`updatedAt`, `id`) a partir dele. A consulta antiga ja
-- lia por `updatedAt` sem indice; com o cursor a leitura acontece a cada tick e
-- a tabela so cresce. Indice composto na mesma ordem da paginacao para que a
-- retomada seja um index scan e nao um seq scan.
--
-- Aditivo e reversivel: `DROP INDEX "DeliveryOrder_updatedAt_id_idx"` desfaz.
CREATE INDEX IF NOT EXISTS "DeliveryOrder_updatedAt_id_idx"
  ON "DeliveryOrder" ("updatedAt", "id");
