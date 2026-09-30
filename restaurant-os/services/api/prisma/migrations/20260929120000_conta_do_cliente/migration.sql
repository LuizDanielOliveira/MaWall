-- LOJA APP V5 — A CONTA DO CLIENTE FINAL (29/09/2026, §3.1, pasta 3 de 7; D8).
--
-- Quatro tabelas novas e dois vinculos em tabelas que ja existem:
--
--   StoreCustomerAccount  a conta, DA REDE (tenant), identificada pelo celular
--                         brasileiro em E.164 e verificada por codigo. Nunca e
--                         APAGADA (ticket, cupom e razao apontam com RESTRICT):
--                         e ANONIMIZADA por inatividade (`lastLoginAt`, 24
--                         meses) ou a pedido do titular, e `erasedAt` marca.
--   StoreCustomerOtp      o desafio de login, POR FILIAL porque o teto e por
--                         filial (`publicOtpHourlyCap`): o codigo custa dinheiro
--                         no WhatsApp/SMS e o slug e publico (S-02). Guarda o
--                         HMAC do codigo, nunca o codigo. Vive 1 dia.
--   StoreCustomerSession  o bearer da conta, so o SHA-256. Vive
--                         CUSTOMER_SESSION_DAYS; apagada 30 dias depois.
--   StoreCustomerAddress  ate 5 enderecos, COPIADOS de um quoteToken ja
--                         verificado (S-17) — nunca digitados aqui.
--
--   Coupon.storeCustomerAccountId      o cupom-recompensa preso a uma conta.
--   PublicOrderTicket.storeCustomerAccountId  o pedido feito logado.
--
-- Sem enum e sem trigger de proposito; vocabulario fechado e TEXT + CHECK.
-- Nenhuma coluna `*Cents`: `pointsBalance` e EQUIVALENTE A DINHEIRO e entrou A
-- MAO no restore drill (ver o cabecalho de `..._clube_de_pontos`). Tudo volta
-- por DROP; as duas colunas novas em tabelas existentes sao anulaveis e
-- invisiveis para o cliente N-1.
--
-- DADO PESSOAL, com prazo declarado em retention-policy.ts na mesma mudanca:
-- telefone, nome e endereco (PERSONAL_INTAKE/PERSONAL_REGISTRY), IP so como
-- hash com sal. O inventario LGPD (docs/lgpd-inventario-dados-pessoais.md)
-- ganhou as quatro tabelas.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE "StoreCustomerAccount" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "phoneE164" VARCHAR(16) NOT NULL,
    "name" VARCHAR(60),
    "preferredBranchId" TEXT,
    "privacyNoticeVersion" VARCHAR(40),
    "privacyConsentAt" TIMESTAMP(3),
    "marketingOptInAt" TIMESTAMP(3),
    "pointsBalance" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastLoginAt" TIMESTAMP(3),
    "erasedAt" TIMESTAMP(3),

    CONSTRAINT "StoreCustomerAccount_pkey" PRIMARY KEY ("id"),
    -- Celular brasileiro, e so ele: +55, DDD sem zero, nono digito 9. A UNICA
    -- outra forma aceita e a LAPIDE da anonimizacao (`#` + 15 hex do id), e
    -- so com `erasedAt` preenchido: a conta nunca e apagada (RESTRICT de
    -- ticket, cupom e razao), entao o telefone precisa de um substituto unico
    -- por linha que nao seja um numero de ninguem.
    CONSTRAINT "StoreCustomerAccount_phoneE164_check" CHECK (
      "phoneE164" ~ '^\+55[1-9][0-9]9[0-9]{8}$'
      OR ("erasedAt" IS NOT NULL AND "phoneE164" ~ '^#[0-9a-f]{15}$')
    ),
    -- O resgate e CAS no `where` (D7); o banco garante que nem a concorrencia
    -- deixa o saldo negativo.
    CONSTRAINT "StoreCustomerAccount_pointsBalance_check" CHECK ("pointsBalance" >= 0)
);

CREATE UNIQUE INDEX "StoreCustomerAccount_tenantId_phoneE164_key"
  ON "StoreCustomerAccount"("tenantId", "phoneE164");
-- Alvo das FKs compostas (sessao, endereco, ticket, cupom, razao).
CREATE UNIQUE INDEX "StoreCustomerAccount_tenantId_id_key"
  ON "StoreCustomerAccount"("tenantId", "id");
-- O relogio de inatividade da anonimizacao le por aqui.
CREATE INDEX "StoreCustomerAccount_tenantId_lastLoginAt_idx"
  ON "StoreCustomerAccount"("tenantId", "lastLoginAt");

ALTER TABLE "StoreCustomerAccount"
  ADD CONSTRAINT "StoreCustomerAccount_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "StoreCustomerAccount"
  VALIDATE CONSTRAINT "StoreCustomerAccount_tenantId_fkey";
-- A filial preferida e PREFERENCIA, mas a FK composta impede que ela aponte
-- para filial de OUTRA rede (um modelo da rede guardando o id de uma filial
-- sem amarra era o furo). SET NULL nomeando a coluna (PostgreSQL 15+; a casa
-- roda 16 local/CI e 18 em producao): o SET NULL simples anularia TAMBEM o
-- "tenantId", que e NOT NULL, e apagar uma filial falharia. O Prisma modela
-- a acao como SetNull e nao le a lista de colunas, entao nao ha deriva.
ALTER TABLE "StoreCustomerAccount"
  ADD CONSTRAINT "StoreCustomerAccount_preferred_branch_fkey"
  FOREIGN KEY ("tenantId", "preferredBranchId") REFERENCES "Branch"("tenantId", "id")
  ON DELETE SET NULL ("preferredBranchId") ON UPDATE CASCADE NOT VALID;
ALTER TABLE "StoreCustomerAccount"
  VALIDATE CONSTRAINT "StoreCustomerAccount_preferred_branch_fkey";

CREATE TABLE "StoreCustomerOtp" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "phoneE164" VARCHAR(16) NOT NULL,
    "codeHash" CHAR(64) NOT NULL,
    "channel" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "consumedAt" TIMESTAMP(3),
    "supersededAt" TIMESTAMP(3),
    "sourceIpHash" CHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoreCustomerOtp_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StoreCustomerOtp_phoneE164_check" CHECK ("phoneE164" ~ '^\+55[1-9][0-9]9[0-9]{8}$'),
    CONSTRAINT "StoreCustomerOtp_codeHash_check" CHECK ("codeHash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "StoreCustomerOtp_sourceIpHash_check" CHECK ("sourceIpHash" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "StoreCustomerOtp_channel_check" CHECK ("channel" IN ('WHATSAPP', 'SMS', 'FAKE', 'NOOP')),
    -- Teto absoluto por desafio; o servico corta em 5.
    CONSTRAINT "StoreCustomerOtp_attempts_check" CHECK ("attempts" BETWEEN 0 AND 10)
);

CREATE UNIQUE INDEX "StoreCustomerOtp_tenantId_branchId_id_key"
  ON "StoreCustomerOtp"("tenantId", "branchId", "id");
-- Tetos por telefone (3/10 min, 10/24 h) e a trava de 24 h apos 3 desafios.
CREATE INDEX "StoreCustomerOtp_tenantId_phoneE164_createdAt_idx"
  ON "StoreCustomerOtp"("tenantId", "phoneE164", "createdAt");
-- Teto por filial por hora e a purga de retencao (1 dia).
CREATE INDEX "StoreCustomerOtp_tenantId_branchId_createdAt_idx"
  ON "StoreCustomerOtp"("tenantId", "branchId", "createdAt");

ALTER TABLE "StoreCustomerOtp"
  ADD CONSTRAINT "StoreCustomerOtp_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "StoreCustomerOtp"
  VALIDATE CONSTRAINT "StoreCustomerOtp_tenantId_branchId_fkey";

CREATE TABLE "StoreCustomerSession" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "rotatedFromId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoreCustomerSession_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StoreCustomerSession_tokenHash_check" CHECK ("tokenHash" ~ '^[0-9a-f]{64}$')
);

CREATE UNIQUE INDEX "StoreCustomerSession_tokenHash_key"
  ON "StoreCustomerSession"("tokenHash");
CREATE INDEX "StoreCustomerSession_tenantId_accountId_idx"
  ON "StoreCustomerSession"("tenantId", "accountId");
-- A purga (TECHNICAL_TRANSIENT, 30 dias apos vencer) corta por aqui.
CREATE INDEX "StoreCustomerSession_tenantId_expiresAt_idx"
  ON "StoreCustomerSession"("tenantId", "expiresAt");

-- Some com a conta (CASCADE): uma sessao sem conta nao autentica nada.
ALTER TABLE "StoreCustomerSession"
  ADD CONSTRAINT "StoreCustomerSession_account_scope_fkey"
  FOREIGN KEY ("tenantId", "accountId") REFERENCES "StoreCustomerAccount"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "StoreCustomerSession"
  VALIDATE CONSTRAINT "StoreCustomerSession_account_scope_fkey";

CREATE TABLE "StoreCustomerAddress" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "label" VARCHAR(24) NOT NULL,
    "postalCode" VARCHAR(8) NOT NULL,
    "street" VARCHAR(120) NOT NULL,
    "number" VARCHAR(12) NOT NULL,
    "complement" VARCHAR(60),
    "district" VARCHAR(80) NOT NULL,
    "city" VARCHAR(80) NOT NULL,
    "state" CHAR(2) NOT NULL,
    "reference" VARCHAR(140),
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "precision" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StoreCustomerAddress_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StoreCustomerAddress_label_check" CHECK ("label" <> ''),
    CONSTRAINT "StoreCustomerAddress_postalCode_check" CHECK ("postalCode" ~ '^[0-9]{8}$'),
    CONSTRAINT "StoreCustomerAddress_state_check" CHECK ("state" ~ '^[A-Z]{2}$'),
    CONSTRAINT "StoreCustomerAddress_latitude_check" CHECK ("latitude" BETWEEN -90 AND 90),
    CONSTRAINT "StoreCustomerAddress_longitude_check" CHECK ("longitude" BETWEEN -180 AND 180),
    -- O mesmo vocabulario de `GeocodePrecisionSource`, como texto.
    CONSTRAINT "StoreCustomerAddress_precision_check" CHECK (
      "precision" IN ('PIN_CONFIRMED', 'GPS', 'GEOCODE', 'CEP_CENTROID')
    )
);

CREATE INDEX "StoreCustomerAddress_tenantId_accountId_idx"
  ON "StoreCustomerAddress"("tenantId", "accountId");

ALTER TABLE "StoreCustomerAddress"
  ADD CONSTRAINT "StoreCustomerAddress_account_scope_fkey"
  FOREIGN KEY ("tenantId", "accountId") REFERENCES "StoreCustomerAccount"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "StoreCustomerAddress"
  VALIDATE CONSTRAINT "StoreCustomerAddress_account_scope_fkey";

-- O cupom preso a uma conta (a recompensa resgatada, D7). RESTRICT porque a
-- conta nunca e apagada — e anonimizada — e um cupom emitido e evidencia.
ALTER TABLE "Coupon" ADD COLUMN "storeCustomerAccountId" TEXT;
CREATE INDEX "Coupon_tenantId_storeCustomerAccountId_idx"
  ON "Coupon"("tenantId", "storeCustomerAccountId");
ALTER TABLE "Coupon"
  ADD CONSTRAINT "Coupon_account_scope_fkey"
  FOREIGN KEY ("tenantId", "storeCustomerAccountId") REFERENCES "StoreCustomerAccount"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "Coupon" VALIDATE CONSTRAINT "Coupon_account_scope_fkey";

-- O pedido feito logado: o vinculo de "Meus pedidos" e do credito de pontos.
-- Nulo em todo pedido de visitante, que continua sendo o caminho de sempre.
ALTER TABLE "PublicOrderTicket" ADD COLUMN "storeCustomerAccountId" TEXT;
-- Nome curto a mao (map: no schema): o nome gerado teria 63 caracteres, o
-- teto do PostgreSQL, e uma coluna a mais truncaria em silencio.
CREATE INDEX "PublicOrderTicket_tenantId_account_createdAt_idx"
  ON "PublicOrderTicket"("tenantId", "storeCustomerAccountId", "createdAt");
ALTER TABLE "PublicOrderTicket"
  ADD CONSTRAINT "PublicOrderTicket_account_scope_fkey"
  FOREIGN KEY ("tenantId", "storeCustomerAccountId") REFERENCES "StoreCustomerAccount"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "PublicOrderTicket" VALIDATE CONSTRAINT "PublicOrderTicket_account_scope_fkey";

COMMIT;
