-- LOJA APP V5 — A VITRINE E O ATENDIMENTO, colunas em tabelas que ja existem
-- (29/09/2026, plano 09-plan-v1 §3.1, primeira das sete pastas).
--
-- O que muda: a rede ganha nome de marca (`Tenant.publicNetworkName`), a filial
-- ganha rotulo curto e frase (`Branch.publicStoreLabel/publicStoreTagline`),
-- e `BranchSettings` ganha as variantes de tela, a nota materializada, o
-- agendamento como politica da filial, o que o acompanhamento mostra, a
-- avaliacao, o login do cliente e o debito na porta. O cardapio ganha nota de
-- secao, etiquetas e tipo de montagem no produto, modo de preco no grupo de
-- opcoes e foto na opcao. O cupom ganha vitrine (publico, boas-vindas, primeira
-- compra, titulo e texto). O entregador ganha o consentimento para aparecer ao
-- cliente.
--
-- SEM ENUM E SEM TRIGGER DE PROPOSITO: todo vocabulario fechado e TEXT com
-- CHECK nomeado, porque um valor novo num enum do Prisma derruba o cliente N-1
-- no deploy em ondas (api + quatro workers), e um CHECK volta por DROP
-- CONSTRAINT. Nenhuma coluna `*Cents` nasce aqui. `publicRatingSum` e
-- `publicRatingCount` sao EQUIVALENTES A DINHEIRO (a nota publica vende) e
-- entraram A MAO no restore drill (scripts/lib/financial-fingerprint.mjs): a
-- catraca de `*Cents` do check:recovery-coverage nao os enxerga.
--
-- TODO DEFAULT PRESERVA A VITRINE DE HOJE: `CAPA`, `PAGE`, `SINGLE`, nota
-- escondida, distancia escondida, mesa desligada, agendamento com os mesmos
-- numeros que moravam no codigo (30 min, 7 dias), acompanhamento so com itens,
-- avaliacao e login desligados, debito na porta LIGADO (e o padrao do delivery
-- brasileiro e ja esta vendendo; nascer desligado tiraria a maquininha de toda
-- loja no deploy). No dia da migracao nenhuma loja muda de cara.
--
-- Aditiva e compativel com N-1: so colunas com default constante (metadado no
-- PostgreSQL 11+, sem reescrita), um indice unico novo em `Product`
-- (`tenantId`,`id`) que e o alvo da FK composta do clube de pontos, e um indice
-- parcial no cupom (no maximo UM cupom de boas-vindas ativo por filial) que o
-- Prisma nao sabe declarar e por isso so existe aqui. UMA ACAO POR COMANDO para
-- o planejador de rollback derivar um DROP por coluna. Rollback derivado:
-- REVERSIVEL_COM_PERDA (derrubar as colunas apaga o que o painel gravou nelas).
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- A rede e a filial na vitrine.
ALTER TABLE "Tenant" ADD COLUMN "publicNetworkName" VARCHAR(48);
ALTER TABLE "Branch" ADD COLUMN "publicStoreLabel" VARCHAR(24);
ALTER TABLE "Branch" ADD COLUMN "publicStoreTagline" VARCHAR(48);

-- Variantes de tela.
ALTER TABLE "BranchSettings" ADD COLUMN "publicHomeVariant" TEXT NOT NULL DEFAULT 'CAPA';
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_publicHomeVariant_check"
  CHECK ("publicHomeVariant" IN ('CAPA', 'PROMO'));
ALTER TABLE "BranchSettings" ADD COLUMN "publicProductVariant" TEXT NOT NULL DEFAULT 'PAGE';
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_publicProductVariant_check"
  CHECK ("publicProductVariant" IN ('PAGE', 'SHEET'));
ALTER TABLE "BranchSettings" ADD COLUMN "publicCheckoutVariant" TEXT NOT NULL DEFAULT 'SINGLE';
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_publicCheckoutVariant_check"
  CHECK ("publicCheckoutVariant" IN ('SINGLE', 'STEPS'));

-- A nota da loja: exibicao, piso e o agregado materializado (S-14).
ALTER TABLE "BranchSettings" ADD COLUMN "publicShowRating" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BranchSettings" ADD COLUMN "publicRatingMinReviews" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_publicRatingMinReviews_check"
  CHECK ("publicRatingMinReviews" BETWEEN 1 AND 1000);
ALTER TABLE "BranchSettings" ADD COLUMN "publicRatingSum" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_publicRatingSum_check"
  CHECK ("publicRatingSum" >= 0);
ALTER TABLE "BranchSettings" ADD COLUMN "publicRatingCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_publicRatingCount_check"
  CHECK ("publicRatingCount" >= 0);

-- Vitrine: distancia, seletor de filiais, selo "novo", sugestoes da sacola.
ALTER TABLE "BranchSettings" ADD COLUMN "publicShowDistance" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BranchSettings" ADD COLUMN "publicShowBranchSwitcher" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "BranchSettings" ADD COLUMN "publicNewBadgeDays" INTEGER NOT NULL DEFAULT 14;
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_publicNewBadgeDays_check"
  CHECK ("publicNewBadgeDays" BETWEEN 0 AND 90);
ALTER TABLE "BranchSettings" ADD COLUMN "publicUpsellProductIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- Atendimento: mesa pelo QR (D5) e a folga da promessa de entrega.
ALTER TABLE "BranchSettings" ADD COLUMN "publicOrderAcceptsTable" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BranchSettings" ADD COLUMN "publicDeliveryExtraMinutes" INTEGER NOT NULL DEFAULT 15;
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_publicDeliveryExtraMinutes_check"
  CHECK ("publicDeliveryExtraMinutes" BETWEEN 0 AND 120);

-- Agendamento: as constantes do codigo viram politica da filial, mesmos numeros.
ALTER TABLE "BranchSettings" ADD COLUMN "publicScheduleEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "BranchSettings" ADD COLUMN "publicScheduleMinLeadMinutes" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_publicScheduleMinLeadMinutes_check"
  CHECK ("publicScheduleMinLeadMinutes" BETWEEN 10 AND 240);
ALTER TABLE "BranchSettings" ADD COLUMN "publicScheduleMaxDays" INTEGER NOT NULL DEFAULT 7;
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_publicScheduleMaxDays_check"
  CHECK ("publicScheduleMaxDays" BETWEEN 1 AND 14);
ALTER TABLE "BranchSettings" ADD COLUMN "publicScheduleSlotMinutes" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_publicScheduleSlotMinutes_check"
  CHECK ("publicScheduleSlotMinutes" IN (15, 30, 60));
ALTER TABLE "BranchSettings" ADD COLUMN "publicScheduleSlotCapacity" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_publicScheduleSlotCapacity_check"
  CHECK ("publicScheduleSlotCapacity" BETWEEN 0 AND 500);

-- Acompanhamento (D14): o link circula em grupo de familia, entao tudo que
-- identifica alguem nasce desligado; o mapa tem teto mensal porque e cobrado.
ALTER TABLE "BranchSettings" ADD COLUMN "publicTrackingShowsItems" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "BranchSettings" ADD COLUMN "publicTrackingShowsCourier" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BranchSettings" ADD COLUMN "publicTrackingShowsMap" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BranchSettings" ADD COLUMN "publicTrackingMapMonthlyCap" INTEGER NOT NULL DEFAULT 2000;
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_publicTrackingMapMonthlyCap_check"
  CHECK ("publicTrackingMapMonthlyCap" BETWEEN 0 AND 100000);

-- Avaliacao (D10) e login do cliente (D8), com os tetos que custam dinheiro.
ALTER TABLE "BranchSettings" ADD COLUMN "publicReviewsEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BranchSettings" ADD COLUMN "publicReviewWindowDays" INTEGER NOT NULL DEFAULT 7;
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_publicReviewWindowDays_check"
  CHECK ("publicReviewWindowDays" BETWEEN 1 AND 30);
ALTER TABLE "BranchSettings" ADD COLUMN "publicCustomerLoginEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BranchSettings" ADD COLUMN "publicOtpHourlyCap" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_publicOtpHourlyCap_check"
  CHECK ("publicOtpHourlyCap" BETWEEN 1 AND 500);
ALTER TABLE "BranchSettings" ADD COLUMN "publicContactViaWhatsApp" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BranchSettings" ADD COLUMN "publicOrderAcceptsDebitOnDelivery" BOOLEAN NOT NULL DEFAULT true;

-- Cardapio: nota da secao, etiquetas e montagem do produto, modo de preco do
-- grupo (D6: meio a meio paga o maior), foto da opcao.
ALTER TABLE "Category" ADD COLUMN "publicNote" VARCHAR(160);
ALTER TABLE "Product" ADD COLUMN "tags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Product" ADD COLUMN "builderKind" TEXT NOT NULL DEFAULT 'NONE';
ALTER TABLE "Product" ADD CONSTRAINT "Product_builderKind_check"
  CHECK ("builderKind" IN ('NONE', 'HALF_AND_HALF'));
-- Alvo da FK composta de `LoyaltyReward` (tenant-wide, sem filial): sem esta
-- unicidade a recompensa poderia apontar para o produto de outra rede.
CREATE UNIQUE INDEX "Product_tenantId_id_key" ON "Product"("tenantId", "id");
ALTER TABLE "ModifierGroup" ADD COLUMN "pricingMode" TEXT NOT NULL DEFAULT 'ADDITIVE';
ALTER TABLE "ModifierGroup" ADD CONSTRAINT "ModifierGroup_pricingMode_check"
  CHECK ("pricingMode" IN ('ADDITIVE', 'MAX_OF_SELECTED'));
ALTER TABLE "Modifier" ADD COLUMN "imageUrl" VARCHAR(500);

-- Cupom na vitrine. `storeCustomerAccountId` (o cupom preso a uma conta) so
-- chega em `..._conta_do_cliente`, depois que a tabela da conta existe.
ALTER TABLE "Coupon" ADD COLUMN "isPublic" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Coupon" ADD COLUMN "isWelcome" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Coupon" ADD COLUMN "firstOrderOnly" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Coupon" ADD COLUMN "headline" VARCHAR(48);
ALTER TABLE "Coupon" ADD COLUMN "description" VARCHAR(120);
-- No maximo UM cupom de boas-vindas ATIVO por filial: o popup da primeira visita
-- mostra um cupom, e dois ativos seria o servico escolhendo por sorteio.
CREATE UNIQUE INDEX "Coupon_one_welcome_per_branch_key"
  ON "Coupon"("tenantId", "branchId")
  WHERE "isWelcome" AND "active";

-- O consentimento do ENTREGADOR para aparecer ao cliente (D14): versao do
-- aviso + instante, como o consentimento de rastreio do link dele.
ALTER TABLE "Courier" ADD COLUMN "shareWithCustomersConsentVersion" VARCHAR(40);
ALTER TABLE "Courier" ADD COLUMN "shareWithCustomersConsentAt" TIMESTAMP(3);

COMMIT;
