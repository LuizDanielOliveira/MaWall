-- LOJA PUBLICA CONFIAVEL — uma migracao para o plano inteiro.
--
-- POR QUE UMA SO. Os campos abaixo nascem de frentes diferentes (antifraude,
-- pagamento, personalizacao), e duas migracoes da mesma tabela em branches
-- paralelos e conflito garantido. Todas as adicoes sao ADITIVAS e com default:
-- nenhuma loja existente muda de comportamento no dia em que isto roda.

-- ── Personalizacao: a loja passa a parecer com ela mesma ───────────────────
-- Ate aqui duas lojas diferentes abriam com o mesmo cabecalho de texto.
ALTER TABLE "Branch" ADD COLUMN IF NOT EXISTS "publicStoreCoverUrl" TEXT;
ALTER TABLE "Branch" ADD COLUMN IF NOT EXISTS "publicStoreDescription" VARCHAR(280);
ALTER TABLE "Branch" ADD COLUMN IF NOT EXISTS "publicStoreContactPhone" VARCHAR(24);

-- ── Ordem da vitrine ──────────────────────────────────────────────────────
-- `0` para todos: com empate o desempate continua sendo o nome, entao a ordem
-- de uma base existente e IDENTICA a de antes no instante da migracao.
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "sortOrder" INTEGER NOT NULL DEFAULT 0;

-- ── Tetos novos, todos desligados ou conservadores no nascimento ──────────
ALTER TABLE "BranchSettings"
  ADD COLUMN IF NOT EXISTS "publicOrderHourlyValueCapCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "publicOrderAutoAcceptHourlyCap" INTEGER NOT NULL DEFAULT 20,
  ADD COLUMN IF NOT EXISTS "publicOrderPrepayAboveCents" INTEGER NOT NULL DEFAULT 0;

-- ── Politica de pre-pagamento ─────────────────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'PublicOrderOnlinePixMode') THEN
    CREATE TYPE "PublicOrderOnlinePixMode" AS ENUM ('DISABLED', 'OFFERED', 'REQUIRED');
  END IF;
END $$;

ALTER TABLE "BranchSettings"
  ADD COLUMN IF NOT EXISTS "publicOrderOnlinePixMode" "PublicOrderOnlinePixMode" NOT NULL DEFAULT 'DISABLED';

-- ── Cobranca desacoplada da conta ─────────────────────────────────────────
-- O bloqueio estrutural que mantinha `PIX_ONLINE` desligado: nao havia caminho
-- de dados para cobrar um pedido que ainda nao tem `Bill`.
ALTER TABLE "PaymentCharge" ALTER COLUMN "billId" DROP NOT NULL;
ALTER TABLE "PaymentCharge" ADD COLUMN IF NOT EXISTS "publicOrderTicketId" TEXT;

-- O ticket precisa da chave composta para receber a FK escopada por filial.
-- Sem ela, uma cobranca poderia apontar para ticket de OUTRA filial.
CREATE UNIQUE INDEX IF NOT EXISTS "PublicOrderTicket_tenantId_branchId_id_key"
  ON "PublicOrderTicket"("tenantId", "branchId", "id");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'PaymentCharge_publicTicket_scope_fkey'
  ) THEN
    ALTER TABLE "PaymentCharge"
      ADD CONSTRAINT "PaymentCharge_publicTicket_scope_fkey"
      FOREIGN KEY ("tenantId", "branchId", "publicOrderTicketId")
      REFERENCES "PublicOrderTicket"("tenantId", "branchId", "id")
      ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "PaymentCharge_tenantId_branchId_publicOrderTicketId_idx"
  ON "PaymentCharge"("tenantId", "branchId", "publicOrderTicketId");

-- A INVARIANTE MORA NO BANCO, e nao no servico.
--
-- Exatamente um alvo preenchido. Uma cobranca com os dois seria contada duas
-- vezes no fechamento; uma sem nenhum seria dinheiro sem dono. Escrever esta
-- regra so em TypeScript a faria sobreviver ate a primeira rota nova que
-- esquecesse dela — e a rota nova nao quebra, ela grava errado em silencio.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'PaymentCharge_exactly_one_target'
  ) THEN
    ALTER TABLE "PaymentCharge"
      ADD CONSTRAINT "PaymentCharge_exactly_one_target"
      CHECK (("billId" IS NOT NULL) <> ("publicOrderTicketId" IS NOT NULL));
  END IF;
END $$;
