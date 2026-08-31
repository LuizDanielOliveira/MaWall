-- A PURGA SEM TENANT, E OS INDICES QUE SUSTENTAM AS PURGAS DECLARADAS HOJE.
--
-- =====================================================================
-- PARTE 1 — A EVIDENCIA DA PURGA DE ESCOPO GLOBAL
-- =====================================================================
--
-- `SignupAttempt` guarda e-mail, nome do dono e nome do restaurante de quem
-- TENTOU se cadastrar e nunca virou cliente: o dado pessoal com a
-- justificativa de guarda mais fraca do sistema. Ele nao tinha prazo porque o
-- motor de retencao e escopado por tenant e essa tabela nao tem tenant.
--
-- POR QUE UMA TABELA NOVA, E NAO `DataRetentionRun` ANULAVEL. Medido, nao
-- suposto: `prisma/tenant-isolation.contract.json` classifica
-- `DataRetentionRun` como `branchOptional`, e o gate
-- `scripts/check-tenant-isolation.mjs` exige, para essa classe, `tenantId` NAO
-- OPCIONAL (`requireField(name, "tenantId", false)`). Alem disso,
-- `DataRetentionRun_tenantId_branchId_fkey` esta em `criticalRelations` E em
-- `requiredValidatedConstraints` — duas listas que o gate confere contra o
-- historico de migracoes. Anular aquele `tenantId` derrubaria as tres coisas
-- ao mesmo tempo.
--
-- Esta tabela nasce sem `tenantId` e sem `branchId` de proposito: e a forma que
-- o contrato ja reconhece como `global`, a mesma de `SignupAttempt` e
-- `EmailSuppression`. E sem chave estrangeira nenhuma, para que o registro de
-- um ato da plataforma nao possa sumir em cascata.

CREATE TABLE "PlatformRetentionRun" (
    "id" TEXT NOT NULL,
    "policyVersion" TEXT NOT NULL,
    "dataClass" TEXT,
    "mode" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "requestedBy" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "report" JSONB,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlatformRetentionRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PlatformRetentionRun_startedAt_idx" ON "PlatformRetentionRun"("startedAt");

CREATE INDEX "PlatformRetentionRun_status_startedAt_idx" ON "PlatformRetentionRun"("status", "startedAt");

-- =====================================================================
-- PARTE 2 — OS INDICES DAS PURGAS QUE FALTAVAM
-- =====================================================================
--
-- A consulta que a purga faz (retention.service.ts, `deleteResourceBatch`):
--
--   WHERE t."tenantId" = $1 AND ($2::text IS NULL OR t."branchId" = $2)
--     AND t.<colunaDeTempo> < $3
--   ORDER BY t.<colunaDeTempo> ASC, t."id" ASC
--
-- POR QUE AGORA, E NAO QUANDO DOER. Esta e a janela, e ela fecha sozinha.
-- Medido em producao (somente leitura, 30/08/2026): estas tabelas tem entre 0
-- e 1 linha. `CREATE INDEX` sobre tabela vazia e instantaneo e nao bloqueia
-- ninguem. Com a tabela cheia, o mesmo comando toma um `SHARE` lock e SEGURA
-- toda escrita ate terminar — e a saida usual, `CREATE INDEX CONCURRENTLY`,
-- NAO existe aqui: migracao do Prisma roda dentro de uma transacao, e o
-- Postgres proibe `CONCURRENTLY` em transacao. Ou seja: o custo de fazer isto
-- hoje e zero, e o de adiar e uma janela de manutencao.
--
-- POR QUE `id` NAO ENTRA NOS INDICES. O `ORDER BY` tem `id` como desempate, e
-- ele so importa entre linhas com o MESMO carimbo de tempo — o que, em tabelas
-- que recebem uma linha por evento do parceiro ou por e-mail enviado, nao
-- acontece na pratica. O lote e limitado a 200 linhas, entao qualquer
-- ordenacao residual e trivial e limitada; incluir o uuid custaria ~37 bytes
-- por entrada, em toda escrita, para sempre. O precedente
-- `Order_scope_created_id_idx` inclui `id` por outro motivo: ali o cursor da
-- TELA e exatamente `(createdAt, id)` e pagina a tabela inteira. Aqui nao ha
-- cursor no caminho quente.

-- Corta por `createdAt` e nao por `publishedAt`, que e anulavel: `NULL < corte`
-- nunca e verdadeiro e o prazo nao alcancaria as avaliacoes sem data.
CREATE INDEX "ChannelReview_scope_created_idx" ON "ChannelReview"("tenantId", "branchId", "createdAt");

-- O indice existente comeca por `status`: igualdade na frente da faixa impede
-- o planner de usa-lo para o corte por tempo.
CREATE INDEX "ChannelDriverRequest_scope_created_idx" ON "ChannelDriverRequest"("tenantId", "branchId", "createdAt");

-- `EmailDeliveryAttempt_tenantId_template_createdAt_idx` PARECE cobrir e nao
-- cobre: `template` esta entre o tenant e a faixa de tempo. Sem filial porque
-- a tabela nao tem filial.
CREATE INDEX "EmailDeliveryAttempt_tenant_created_idx" ON "EmailDeliveryAttempt"("tenantId", "createdAt");

-- A poda de escopo global corta por `createdAt` puro: os dois indices
-- existentes tem `status` e `email` na frente.
CREATE INDEX "SignupAttempt_created_idx" ON "SignupAttempt"("createdAt");
