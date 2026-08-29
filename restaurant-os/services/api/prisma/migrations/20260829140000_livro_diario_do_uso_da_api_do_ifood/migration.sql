-- LIVRO DIARIO DO USO DA API DO IFOOD — a prova que evaporava.
--
-- O QUE ESTAVA ERRADO. O gravador de uso indevido guarda tudo em memoria, com
-- espelho no Redis de ~25 h, e cada flush SOBRESCREVE a chave do processo. Um
-- deploy no meio do dia apagava as 24 h anteriores. A politica de uso indevido
-- do iFood manda e-mail "com tipo de infracao, evidencias e prazo" sobre a
-- medicao das ULTIMAS 24 HORAS — e do nosso lado nao havia como conferir a
-- taxa de ontem. Sem isto, a unica resposta possivel a um e-mail do parceiro
-- seria acreditar nele.
--
-- Atende de uma vez o criterio do modulo Shipping da homologacao: "registrar
-- todas as operacoes criticas ... manter logs por minimo 30 dias". A retencao
-- decidida e de 90 dias.
--
-- GRAO: dia x aplicacao x conexao x familia de endpoint.
--
-- `applicationRef` NAO e o Client ID. E a impressao digital SHA-256 truncada
-- (`ifoodApplicationRef`): o clientId e credencial, viaja no mesmo corpo do
-- clientSecret no POST /oauth/token, e nunca pode aparecer em linha de banco,
-- metrica, log ou tela.
--
-- SEM CHAVE ESTRANGEIRA PARA "IntegrationConnection", de proposito: um
-- ON DELETE CASCADE destruiria a evidencia junto com a conexao, e e justamente
-- depois de desligar uma integracao problematica que alguem precisa dela.

CREATE TABLE "IfoodApiUsageDaily" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "applicationRef" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "family" TEXT NOT NULL,
    "windowStartAt" TIMESTAMP(3) NOT NULL,
    "windowEndAt" TIMESTAMP(3) NOT NULL,
    "requests" INTEGER NOT NULL DEFAULT 0,
    "successes" INTEGER NOT NULL DEFAULT 0,
    "status400" INTEGER NOT NULL DEFAULT 0,
    "status401" INTEGER NOT NULL DEFAULT 0,
    "status403" INTEGER NOT NULL DEFAULT 0,
    "status404" INTEGER NOT NULL DEFAULT 0,
    "status429" INTEGER NOT NULL DEFAULT 0,
    "errors4xx" INTEGER NOT NULL DEFAULT 0,
    "errors5xx" INTEGER NOT NULL DEFAULT 0,
    "transportFailures" INTEGER NOT NULL DEFAULT 0,
    "eventsReceived" INTEGER NOT NULL DEFAULT 0,
    "eventsAcknowledged" INTEGER NOT NULL DEFAULT 0,
    "redeliveredEvents" INTEGER NOT NULL DEFAULT 0,
    "orderDetailMaxReads" INTEGER NOT NULL DEFAULT 0,
    "pollingMinIntervalMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IfoodApiUsageDaily_pkey" PRIMARY KEY ("id")
);

-- A CHAVE QUE FAZ A ESCRITA SER IDEMPOTENTE. A varredura roda a cada minuto em
-- varias replicas; a gravacao do dia usa INSERT ... ON CONFLICT DO NOTHING
-- contra este indice, entao a primeira replica do dia grava e as outras nao
-- reescrevem (a linha do dia nao pode ser sobrescrita por uma janela mais
-- recente, senao ela deixaria de descrever o dia que nomeia).
CREATE UNIQUE INDEX "IfoodApiUsageDaily_scope_day_family_key" ON "IfoodApiUsageDaily"("tenantId", "branchId", "connectionId", "day", "family");

CREATE INDEX "IfoodApiUsageDaily_tenantId_branchId_day_idx" ON "IfoodApiUsageDaily"("tenantId", "branchId", "day");

-- A leitura por APLICACAO e a que responde o e-mail do iFood: ele mede o
-- aplicativo inteiro, nao a loja.
CREATE INDEX "IfoodApiUsageDaily_tenantId_applicationRef_day_idx" ON "IfoodApiUsageDaily"("tenantId", "applicationRef", "day");

-- A poda da retencao varre por dia, sem tenant.
CREATE INDEX "IfoodApiUsageDaily_day_idx" ON "IfoodApiUsageDaily"("day");
