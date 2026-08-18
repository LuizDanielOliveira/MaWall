-- CARTAO ONLINE NO LINK PUBLICO — VOCABULARIO E RETRATO, SEM UM CENTAVO AINDA.
--
-- Esta migracao NAO liga cartao para ninguem. Ela declara o vocabulario e as
-- colunas de que a cobranca vai precisar, para que os `Record<PaymentMethod, …>`
-- do codigo forcem cada consumidor (fechamento de caixa, relatorio, autoridade
-- de pagamento, busca, rotulo) a DECIDIR o que fazer com o valor novo antes de
-- existir o primeiro centavo. A porta continua fechada por
-- `PUBLIC_CARD_ONLINE`, que nasce desligada e e bloqueada em producao ate
-- BLK-CARD-001 (provider, KYC, 3DS, antifraude e escopo PCI) ser aprovado por
-- gente — docs/program/blockers.md.
--
-- QUATRO MUDANCAS, TODAS ADITIVAS. Nenhuma linha existente muda de valor e
-- nenhum comportamento atual se altera.
--
-- `ADD VALUE` de enum roda dentro de transacao no Postgres >= 12, mas o valor
-- novo so pode ser USADO depois do commit. Por isso nenhum comando abaixo
-- referencia os valores declarados nos passos 1 e 2.

-- ── 1. A FORMA DE PAGAMENTO: onde o dinheiro esta ─────────────────────────
--
-- `CREDIT_MACHINE` e `DEBIT_MACHINE` significam um fato fisico: o cartao
-- encostou numa maquininha que esta na loja, e existe um comprovante em papel
-- com NSU que o operador confere no fechamento do turno. O cartao do link nunca
-- passou por maquininha nenhuma: cai na conta do PagSeguro, chega liquido de
-- MDR (maior que o do Pix e variavel por parcela), e o deposito e D+1 no debito
-- e D+30 — ou por parcela — no credito.
--
-- Reusar os valores da maquininha pediria ao operador que conferisse, contra um
-- papel que nao existe e contra um extrato da adquirente onde a venda nunca vai
-- aparecer, dinheiro que ele nunca tocou. O fechamento nasceria com a mesma
-- diferenca inexistente que `CHANNEL_PREPAID` (iFood) e `PIX_ONLINE` (Pix do
-- gateway) ja existem para evitar.
--
-- Consequencia direta e deliberada: `CARD_ONLINE` fica FORA de
-- `reconciliationMethods` (`cash-registers.service.ts`) e ganha linha propria em
-- `reports.service.ts` (`cardOnlineCents`). A conferencia dele e contra o
-- extrato do PagSeguro.
--
-- NADA DE BACKFILL, e aqui nem havia o que reescrever: nao existe cobranca de
-- cartao no sistema. As vendas de maquininha ja registradas continuam sendo o
-- que sempre foram.
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'CARD_ONLINE';

-- ── 2. A INTENCAO do cliente do link ──────────────────────────────────────
--
-- Separada de `CARD_ON_DELIVERY` porque descreve outro momento do dinheiro:
-- "vou pagar com cartao na porta" e uma promessa que so a maquininha do
-- entregador resolve (e que vira `null` no mapa intencao -> metodo, porque so
-- quem ve o comprovante sabe se saiu credito ou debito); "paguei com cartao no
-- link" e um fato ja consumado quando o pedido chega a caixa de entrada.
--
-- Esta intencao tambem cai no `null` daquele mapa, mas pelo motivo oposto: nao
-- ha nada a receber na entrega. Traduzi-la para qualquer metodo faria o
-- entregador cobrar de novo na porta.
ALTER TYPE "PublicOrderPaymentIntent" ADD VALUE IF NOT EXISTS 'CARD_ONLINE';

-- ── 3. O RETRATO DO CARTAO em `PaymentCharge` ─────────────────────────────
--
-- O QUE NAO EXISTE AQUI E A PARTE IMPORTANTE: nao ha coluna para o numero do
-- cartao, nem para validade, nem para CVV — nem cifrada, nem em hash, nem
-- "temporaria". O PAN e cifrado NO NAVEGADOR com a chave publica do PagBank e
-- chega ao servidor como blob opaco que segue direto para o provedor; ele nao
-- entra em DTO persistido, nao entra em log e nao entra em banco. E isso, e
-- somente isso, que mantem a empresa FORA do escopo PCI-DSS.
--
-- As cinco colunas abaixo sao os dados que um humano precisa para RECONHECER e
-- CONTESTAR uma cobranca — todos permitidos por PCI. Todas NULAVEIS: uma
-- cobranca Pix nao tem nenhuma delas, e uma de cartao pode chegar com parte
-- ausente conforme o que o provedor devolver. `DEFAULT` aqui seria mentira:
-- afirmaria bandeira, parcela ou autenticacao que ninguem confirmou.
ALTER TABLE "PaymentCharge" ADD COLUMN IF NOT EXISTS "cardBrand" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN IF NOT EXISTS "cardLast4" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN IF NOT EXISTS "installments" INTEGER;
ALTER TABLE "PaymentCharge" ADD COLUMN IF NOT EXISTS "threeDSStatus" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN IF NOT EXISTS "authorizationCode" TEXT;

-- ── 4. A GUARDA DE PAN NO BANCO ───────────────────────────────────────────
--
-- `cardLast4` guarda EXATAMENTE quatro digitos. O CHECK nao esta aqui por
-- higiene de formato: e a ultima barreira contra o unico erro que transforma
-- este repositorio em ambiente PCI. Um dia alguem vai escrever
-- `cardLast4: cartao.numero` num mapeamento novo — typecheck aceita (os dois
-- sao `string`), revisao pode nao pegar, e a partir dali o banco guarda PAN
-- completo em claro, em backup, em replica e em dump. Com esta restricao esse
-- INSERT falha na primeira tentativa, em desenvolvimento, em vez de vazar em
-- silencio por meses.
--
-- `installments >= 1` e o par barato: parcela zero ou negativa nao existe, e um
-- numero desses so entra por erro de mapeamento. NAO ha teto — inventar "ate 12"
-- ou "ate 24" congelaria uma politica comercial que nao e nossa.
--
-- NOT VALID + VALIDATE seguindo o precedente de MONEY-01: o Postgres ja exige as
-- duas condicoes de toda linha nova e alterada no instante do `ADD CONSTRAINT`,
-- e o `VALIDATE` confirma o historico sem travar a tabela em ACCESS EXCLUSIVE
-- durante a varredura. Como as colunas nasceram nulas nesta mesma migracao, o
-- historico e trivialmente valido — o par fica pelo mesmo motivo que o resto do
-- repositorio o usa: e a forma correta, e uma forma diferente aqui seria um
-- segundo jeito de fazer a mesma coisa.
ALTER TABLE "PaymentCharge"
  ADD CONSTRAINT "PaymentCharge_cardLast4_pci_check"
    CHECK ("cardLast4" IS NULL OR "cardLast4" ~ '^[0-9]{4}$') NOT VALID,
  ADD CONSTRAINT "PaymentCharge_installments_check"
    CHECK ("installments" IS NULL OR "installments" >= 1) NOT VALID;

ALTER TABLE "PaymentCharge" VALIDATE CONSTRAINT "PaymentCharge_cardLast4_pci_check";
ALTER TABLE "PaymentCharge" VALIDATE CONSTRAINT "PaymentCharge_installments_check";
