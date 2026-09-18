-- O PORTAL DO ENTREGADOR POR LINK (18/09/2026).
--
-- Aditiva por inteiro: so colunas novas, todas nulaveis ou com default.
-- Nenhuma coluna existente muda de tipo, nome ou significado; um deploy que
-- rode esta migracao e volte atras nao deixa residuo em nada que ja funcionava.

-- O envio do link. Um link vivo por entregador, renovado a cada envio sem
-- trocar o token; `sentVia` distingue WA_ME (hoje) de CLOUD_API (depois).
ALTER TABLE "CourierRunToken" ADD COLUMN "sentAt" TIMESTAMP(3);
ALTER TABLE "CourierRunToken" ADD COLUMN "sentVia" TEXT;
ALTER TABLE "CourierRunToken" ADD COLUMN "sentCount" INTEGER NOT NULL DEFAULT 0;

-- O que o entregador RELATA pelo link. Relato, nunca baixa: `deliveredAt`,
-- `settledAt` e `returnedAt` continuam sendo escritos so pelo operador.
ALTER TABLE "DeliveryOrder" ADD COLUMN "courierReportedDeliveredAt" TIMESTAMP(3);
ALTER TABLE "DeliveryOrder" ADD COLUMN "courierReportedReturnAt" TIMESTAMP(3);
-- Retorno previsto: relato da ultima parada + volta medida no despacho.
ALTER TABLE "DeliveryOrder" ADD COLUMN "returnDueAt" TIMESTAMP(3);
