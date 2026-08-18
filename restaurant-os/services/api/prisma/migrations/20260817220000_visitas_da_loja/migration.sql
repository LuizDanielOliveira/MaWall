-- VISITAS DA LOJA PUBLICA, agregadas por hora.
--
-- A visita e a unica etapa do funil que nao deixava registro nenhum: o pedido ja
-- e linha em "PublicOrderTicket", entao a conversao (pedidos / visitas) era
-- incalculavel por falta da METADE DE CIMA.
--
-- Aditiva por inteiro: tabela nova, nenhuma coluna existente alterada. Um deploy
-- que rode isto e volte atras nao deixa residuo em nada que ja funcionava.
--
-- AGREGADO por hora, e nao uma linha por visita. Uma tabela de pageview cresce
-- sem teto para responder uma pergunta que ninguem faz. E nao ha NADA do
-- visitante aqui — sem IP, sem identificador de aparelho. E uma contagem.
CREATE TABLE "StorefrontHourlyVisit" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    -- Truncado na hora, em UTC. O fuso da filial e aplicado na LEITURA: gravar
    -- no fuso local faria o balde mudar de tamanho na virada do horario de
    -- verao, e duas filiais em fusos diferentes deixariam de ser somaveis.
    "hourStartsAt" TIMESTAMP(3) NOT NULL,
    "visits" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StorefrontHourlyVisit_pkey" PRIMARY KEY ("id")
);

-- A chave do upsert atomico: uma linha por filial por hora. Sem ela, duas
-- requisicoes simultaneas criariam dois baldes da mesma hora e a contagem
-- passaria a depender de quem chegou primeiro.
CREATE UNIQUE INDEX "StorefrontHourlyVisit_tenantId_branchId_hourStartsAt_key"
    ON "StorefrontHourlyVisit"("tenantId", "branchId", "hourStartsAt");

CREATE INDEX "StorefrontHourlyVisit_tenantId_branchId_hourStartsAt_idx"
    ON "StorefrontHourlyVisit"("tenantId", "branchId", "hourStartsAt");

-- FK COMPOSTA para (tenantId, id) da filial, e nao so para o id: e o mesmo
-- padrao das outras tabelas escopadas deste schema, e e o que impede uma linha
-- apontar para filial de outro tenant.
--
-- `NOT VALID` seguido de `VALIDATE` e o par que o resto deste schema usa: o ADD
-- sozinho pede um lock de tabela inteira para conferir as linhas existentes, e
-- numa tabela grande isso e uma janela de indisponibilidade no deploy. Aqui a
-- tabela nasce vazia e a diferenca e teorica — mas o contrato de isolamento
-- EXIGE o par (`check-tenant-isolation.mjs` procura o `VALIDATE`), e escrever
-- diferente aqui ensinaria o padrao errado para a proxima tabela, que nao vai
-- nascer vazia.
ALTER TABLE "StorefrontHourlyVisit"
    ADD CONSTRAINT "StorefrontHourlyVisit_tenantId_branchId_fkey"
    FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id")
    ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;

ALTER TABLE "StorefrontHourlyVisit"
    VALIDATE CONSTRAINT "StorefrontHourlyVisit_tenantId_branchId_fkey";
