-- A ESCADA DO ENCERRAMENTO — a conta ganha uma vida propria.
--
-- O QUE FOI MEDIDO EM 29/08/2026. `Tenant` tinha exatamente cinco colunas:
-- id, name, slug, createdAt, updatedAt. Nao havia estado, nao havia
-- `TenantStatus`, e nao existia UM caminho para encerrar um cliente. O unico
-- caminho de remocao do repositorio inteiro e `TenantsService.rollbackProvision`,
-- e ele so aceita conta NUNCA ATIVADA (recusa se o titular ja definiu senha, se
-- ha onboarding concluido, se ha pedido ou conta). Para os 14 clientes reais,
-- nao havia botao nenhum.
--
-- O que existia era o ciclo COMERCIAL (`SubscriptionStatus`), e ele responde
-- outra pergunta: "esta pagando?". Duas razoes pelas quais ele nao serve:
--
--   1. O relogio da inadimplencia ESCREVE nele. `SubscriptionLifecycleService`
--      promove degraus e, quando uma fatura e liquidada, devolve a assinatura
--      para ACTIVE sozinho: `subscription-settlement.ts:177-183` chama
--      `assertSubscriptionTransition(statusBefore, ACTIVE)` e grava
--      `status: ACTIVE`. E `SUSPENDED -> ACTIVE` E permitido pela tabela de
--      transicao (`commercial.types.ts`). Ou seja: uma conta cortada a mao
--      seria RELIGADA por um boleto atrasado que compensou.
--
--      (E tambem o motivo de o degrau 2 gravar CANCELLED e nao SUSPENDED:
--      `CANCELLED: []` na mesma tabela e terminal, entao nenhum pagamento
--      ressuscita uma conta ja encerrada.)
--   2. Suspender pela assinatura nao tranca ninguem. O portao comercial
--      (`PosCoreGate`) barra apenas ORDER_OPEN e CASH_REGISTER_OPEN; nao ha
--      guard comercial em `app.module.ts`, o login nao consulta assinatura, a
--      sessao viva continua valida e o link publico continua aceitando pedido.
--
-- ---------------------------------------------------------------------------
-- POR QUE `User.platformSuspendedAt`
-- ---------------------------------------------------------------------------
--
-- O que o login le e `User.status` (`auth.service.ts`: `if (user.status !==
-- 'ACTIVE')`). Entao trancar a conta e levar seus usuarios para INACTIVE. Sem
-- um carimbo distinguindo QUEM foi trancado pela plataforma, a reativacao
-- devolveria acesso tambem ao funcionario que o proprio restaurante havia
-- desativado — um efeito colateral invisivel, do tipo que so aparece quando a
-- pessoa errada consegue entrar.
--
-- ---------------------------------------------------------------------------
-- O DEGRAU QUE ESTA MIGRACAO NAO CRIA: exclusao total
-- ---------------------------------------------------------------------------
--
-- Nao existe `DELETE FROM "Tenant"` viavel neste banco, e isso e uma decisao
-- ja tomada e escrita em ferro: 28 modelos apontam para `Tenant` com
-- `onDelete: Restrict` — entre eles EventStoreEntry, OutboxEvent,
-- IdempotencyKey, TenantSubscription, BillingInvoice, BillingPayment,
-- UsageEvent, DataRetentionRun e RefundIntent. O banco RECUSA a remocao, e
-- recusa exatamente onde mora a prova fiscal e financeira. Por isso a escada
-- para no degrau da ANONIMIZACAO: apaga-se o dado pessoal e preserva-se o
-- registro que a lei obriga a guardar.
--
-- ADITIVA E REVERSIVEL: cria um tipo, acrescenta seis colunas anulaveis e um
-- indice. Nenhuma linha existente muda de comportamento (`lifecycleStatus`
-- nasce ACTIVE, que e o que as 14 contas ja sao na pratica).

CREATE TYPE "TenantLifecycleStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'INACTIVE', 'ANONYMIZED');

ALTER TABLE "Tenant"
  ADD COLUMN "lifecycleStatus" "TenantLifecycleStatus" NOT NULL DEFAULT 'ACTIVE',
  ADD COLUMN "lifecycleReason" TEXT,
  ADD COLUMN "lifecycleChangedAt" TIMESTAMP(3),
  ADD COLUMN "lifecycleChangedBy" TEXT,
  ADD COLUMN "anonymizedAt" TIMESTAMP(3),
  ADD COLUMN "anonymizedPolicyVersion" TEXT;

CREATE INDEX "Tenant_lifecycleStatus_idx" ON "Tenant"("lifecycleStatus");

ALTER TABLE "User" ADD COLUMN "platformSuspendedAt" TIMESTAMP(3);

-- O CARIMBO DA ANONIMIZACAO NAO PODE SER APAGADO.
--
-- `ANONYMIZED` e terminal porque o dado que voltaria nao existe mais. Sem esta
-- restricao, um UPDATE de rota (ou um `psql` apressado) devolveria a conta para
-- ACTIVE e o sistema passaria a apresentar como viva uma conta cujo cadastro de
-- clientes foi eliminado — a tela mentiria sobre o que o banco guarda.
--
-- A regra e escrita como CHECK, e nao como codigo, pelo mesmo motivo pelo qual
-- `TenantFeatureFlagEvent` usa trigger: a garantia precisa valer para quem NAO
-- passa pelo servico.
ALTER TABLE "Tenant"
  ADD CONSTRAINT "Tenant_anonymized_is_terminal_check"
  CHECK (
    ("lifecycleStatus" = 'ANONYMIZED' AND "anonymizedAt" IS NOT NULL AND "anonymizedPolicyVersion" IS NOT NULL)
    OR ("lifecycleStatus" <> 'ANONYMIZED' AND "anonymizedAt" IS NULL AND "anonymizedPolicyVersion" IS NULL)
  );
