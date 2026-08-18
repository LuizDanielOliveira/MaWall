-- COSTURA DO CARTAO ONLINE — o trilho da cobranca e a politica da filial.
--
-- A migracao anterior (20260818020000) declarou o VOCABULARIO: o metodo de
-- pagamento, a intencao do link e o retrato do cartao. Faltavam as duas coisas
-- sem as quais nada disso e alcancavel por um dono de restaurante:
--
--   1. COMO a liquidacao sabe que aquele dinheiro veio de cartao (e nao de Pix);
--   2. ONDE a filial diz "aceito cartao no meu link, em ate N parcelas".
--
-- Continua sem ligar cartao para ninguem. `PUBLIC_CARD_ONLINE` nasce desligada
-- e e bloqueada em producao ate BLK-CARD-001 (provider, KYC, 3DS, antifraude e
-- escopo PCI) ser aprovado por gente — docs/program/blockers.md.
--
-- E CONTINUA SEM UMA COLUNA CAPAZ DE CONTER PAN. Nada aqui guarda numero de
-- cartao, validade ou CVV, em nenhuma forma. O blob cifrado pelo navegador
-- atravessa o processo e vai para o provedor; ele nao e persistido, nao entra
-- no journal de idempotencia (`canonicalIdempotencyRequest` o remove) e nao
-- entra em log.

-- ── 1. O TRILHO DA COBRANCA ───────────────────────────────────────────────
--
-- POR QUE UMA COLUNA, E NAO UMA INFERENCIA. `settleIfPaid` registra o pagamento
-- na `Bill` com um `PaymentMethod` — e ate agora esse metodo era a CONSTANTE
-- 'PIX_ONLINE', porque cobranca de Pix era a unica que existia. Com cartao no
-- link, a constante gravaria toda venda de cartao como se fosse Pix: o
-- relatorio somaria no balde errado, o fechamento conferiria contra o extrato
-- errado, e a taxa (MDR de cartao, maior que a do Pix e variavel por parcela)
-- entraria como taxa de Pix. Nada disso apareceria como erro — apareceria como
-- um mes que nao fecha.
--
-- Da para adivinhar o trilho por `qrText IS NOT NULL` ou por `installments IS
-- NOT NULL`, e as duas adivinhacoes erram exatamente onde doi: uma cobranca de
-- cartao que morreu ANTES da resposta do provedor nao tem retrato nenhum, e
-- adivinhar "Pix" nela e o pior desfecho possivel. Quem sabe o trilho e quem
-- criou a linha.
--
-- `DEFAULT 'PIX'` descreve o passado com exatidao: toda linha existente nasceu
-- do unico caminho que existia, que e Pix. Nao ha backfill a fazer.
CREATE TYPE "PaymentChargeRail" AS ENUM ('PIX', 'CARD');

ALTER TABLE "PaymentCharge"
  ADD COLUMN IF NOT EXISTS "rail" "PaymentChargeRail" NOT NULL DEFAULT 'PIX';

-- ── 2. A GUARDA DE TRILHO NO BANCO ────────────────────────────────────────
--
-- Cobranca de cartao com QR de Pix e uma linha que pede para ser paga DUAS
-- vezes: o cliente ja pagou no cartao e a tela ainda mostraria um codigo para
-- copiar. O CHECK torna esse estado impossivel de gravar, e nao apenas
-- improvavel — a regra que mora so no servico sobrevive ate a primeira rota
-- nova que esquece dela (o mesmo raciocinio de
-- `PaymentCharge_exactly_one_target`).
--
-- NOT VALID + VALIDATE pelo precedente de MONEY-01: o Postgres passa a exigir a
-- condicao de toda linha nova e alterada no instante do `ADD CONSTRAINT`, e o
-- `VALIDATE` confere o historico sem segurar ACCESS EXCLUSIVE durante a
-- varredura. Aqui o historico e trivialmente valido (toda linha e 'PIX'), e o
-- par fica porque e a forma correta neste repositorio — uma forma diferente
-- seria um segundo jeito de fazer a mesma coisa.
ALTER TABLE "PaymentCharge"
  ADD CONSTRAINT "PaymentCharge_card_rail_has_no_qr"
    CHECK ("rail" <> 'CARD' OR ("qrText" IS NULL AND "qrImageUrl" IS NULL)) NOT VALID;

ALTER TABLE "PaymentCharge" VALIDATE CONSTRAINT "PaymentCharge_card_rail_has_no_qr";

-- ── 3. A POLITICA DA FILIAL ───────────────────────────────────────────────
--
-- Tres colunas, e as tres nascem no lado seguro:
--
--  - `publicOrderAcceptsOnlineCard = false`: a loja que nunca ouviu falar
--    disto continua exatamente como estava. Booleano e nao enum de tres
--    estados como o Pix porque NAO EXISTE "exigir cartao" — quem quer dinheiro
--    antes de produzir usa o Pix, que e mais barato para a loja e nao pode
--    virar contestacao meses depois;
--  - `publicOrderCardMaxInstallments = 1` (so a vista): parcelamento e uma
--    decisao de venda com custo real (antecipacao, repasse por parcela) e
--    ninguem deve herda-lo por default;
--  - `publicOrderCardMinInstallmentCents = 500`: a convencao de mercado de
--    R$ 5,00 por parcela. Sem piso, um pedido de R$ 30 vira 12 parcelas de
--    R$ 2,50 que custam mais em taxa do que rendem.
ALTER TABLE "BranchSettings"
  ADD COLUMN IF NOT EXISTS "publicOrderAcceptsOnlineCard" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "publicOrderCardMaxInstallments" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "publicOrderCardMinInstallmentCents" INTEGER NOT NULL DEFAULT 500;

-- ── 4. AS FAIXAS, NO BANCO ────────────────────────────────────────────────
--
-- O teto de 12 nao e limite do provedor (ele aceita 24) e sim o ponto em que
-- "parcelar" deixa de ser decisao de venda e vira erro de digitacao: 24x de um
-- almoco nao e uma politica, e um zero a mais. O piso de parcelas em 1 impede
-- o valor que o codigo leria como "nenhuma forma de pagar" — a mesma armadilha
-- que `publicOrderMaxTotalCents = 0` ja produziu neste schema, onde o zero
-- FECHA A LOJA em vez de desligar o teto.
--
-- `>= 0` no piso por parcela porque zero e uma politica legitima ("parcele o
-- que quiser"), diferente do teto acima. Negativo nao significa nada.
ALTER TABLE "BranchSettings"
  ADD CONSTRAINT "BranchSettings_publicOrderCardMaxInstallments_check"
    CHECK ("publicOrderCardMaxInstallments" >= 1 AND "publicOrderCardMaxInstallments" <= 12) NOT VALID,
  ADD CONSTRAINT "BranchSettings_publicOrderCardMinInstallmentCents_check"
    CHECK ("publicOrderCardMinInstallmentCents" >= 0) NOT VALID;

ALTER TABLE "BranchSettings" VALIDATE CONSTRAINT "BranchSettings_publicOrderCardMaxInstallments_check";
ALTER TABLE "BranchSettings" VALIDATE CONSTRAINT "BranchSettings_publicOrderCardMinInstallmentCents_check";
