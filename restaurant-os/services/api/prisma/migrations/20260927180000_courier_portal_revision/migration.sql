-- A REVISAO DO PORTAL DO ENTREGADOR E A TENTATIVA DA PARADA (Entregas V3 3.1,
-- 27/09/2026). PARTE 1 DE 2: a tabela e a coluna. As funcoes e os gatilhos
-- que sobem a revisao vem na migration seguinte,
-- `20260927180100_courier_portal_revision_triggers`.
--
-- O QUE FALTAVA. Nenhuma coluna existente ordena a vista do portal:
-- `DeliveryRun.version` so sobe no recolhimento, `DeliveryOrder.version` nao
-- sobe com chegada, codigo nem relato de volta, e `Bill` nao tem versao. Um GET
-- que comecou antes de um "Entreguei" e terminou depois dele devolvia a parada
-- antiga sem nada que dissesse que ela era mais velha (V3-SYN01/SYN03).
--
-- O QUE ENTRA AQUI, tudo aditivo e sem reescrever linha nenhuma:
--
--   1. `CourierPortalRevision`: UM contador por entregador (tenant, filial,
--      entregador). Int, e nao BIGINT, para o Prisma nunca devolver um BigInt
--      que o JSON do portal nao serializa.
--   2. `DeliveryOrder.attemptNo`: quantas vezes a entrega saiu da loja. Default
--      0 = LEGADO; nenhum backfill (o despacho soma 1 dali em diante).
--
-- POR QUE SOZINHA. Acrescentar a coluna segura ACCESS EXCLUSIVE em
-- "DeliveryOrder" ate o COMMIT, e essa trava bloqueia ate leitura. Na mesma
-- transacao dos gatilhos ela ficaria de pe enquanto o `CREATE TRIGGER` de outra
-- tabela esperasse a propria trava, e toda leitura de entrega esperaria junto.
-- Sozinha, a coluna (default constante: so catalogo, sem reescrever a tabela)
-- commita logo. Se outra sessao segurar "DeliveryOrder", a espera pela trava vai
-- no maximo ate o `lock_timeout` abaixo (5 s, o mesmo das outras migrations do
-- repositorio): leituras novas ficam na fila no maximo esse tempo, e depois o
-- deploy falha com 55P03 sem mudar nada.
--
-- IDEMPOTENTE: tabela e coluna com IF NOT EXISTS.
--
-- VOLTA MANUAL (sem perder fato): primeiro a volta da migration dos gatilhos;
-- depois DROP TABLE "CourierPortalRevision". A coluna `attemptNo` pode ficar:
-- tem default e o codigo anterior simplesmente nao a le.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- CreateTable
CREATE TABLE IF NOT EXISTS "CourierPortalRevision" (
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "courierId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CourierPortalRevision_pkey" PRIMARY KEY ("tenantId","branchId","courierId")
);

-- AlterTable
ALTER TABLE "DeliveryOrder" ADD COLUMN IF NOT EXISTS "attemptNo" INTEGER NOT NULL DEFAULT 0;

COMMIT;
