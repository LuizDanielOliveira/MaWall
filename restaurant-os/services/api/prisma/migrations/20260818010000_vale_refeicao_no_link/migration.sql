-- VALE-REFEICAO NO LINK PUBLICO.
--
-- `PaymentMethod.VOUCHER` existe desde o comeco e ja e consumido pela conta
-- (`bill-payment-authority.ts`), pelo fechamento de caixa, pelo relatorio de
-- formas de pagamento e pelo payload fiscal. A unica superficie que nao
-- oferecia era o link publico: o cliente que ia pagar com Sodexo/Alelo/VR/
-- Ticket abria o cardapio, nao encontrava a forma que ele tem, e fechava a aba.
--
-- Essa perda e invisivel por construcao — o pedido que nao aconteceu nao entra
-- em relatorio nenhum —, e no almoco de dia util no Brasil ela e a maior parte
-- do publico de delivery.
--
-- DUAS MUDANCAS, as duas ADITIVAS. Nenhuma linha existente muda de valor e
-- nenhum comportamento atual se altera enquanto a filial nao ligar o campo.

-- ── 1. O vocabulario da INTENCAO do cliente ganha um valor ────────────────
--
-- Nao ha `DEFAULT` novo: e um valor a mais no enum. O mapa
-- `intencao -> PaymentMethod` de `public-order-inbox.service.ts` traduz este
-- valor para `VOUCHER` no aceite, e a traducao NAO e ambigua como a do cartao
-- (que vira `null` porque so quem ve a maquininha sabe se saiu credito ou
-- debito): vale-refeicao nao se desdobra em duas modalidades.
--
-- `ADD VALUE` de enum NAO roda dentro de transacao no Postgres < 12; a partir
-- do 12 roda, mas o valor novo so pode ser USADO depois do commit. Por isso
-- este arquivo apenas o declara — nenhuma linha abaixo o referencia.
ALTER TYPE "PublicOrderPaymentIntent" ADD VALUE IF NOT EXISTS 'VOUCHER_ON_DELIVERY';

-- ── 2. A politica da filial, DESLIGADA no nascimento ──────────────────────
--
-- `false` e a unica opcao honesta: a loja que nao tem credenciamento com a
-- operadora e anunciasse vale mandaria o entregador ate a porta para descobrir
-- la que a maquininha recusa — com a comida ja na mao do cliente.
--
-- Booleano e nao enum de tres estados como `publicOrderOnlinePixMode`: nao
-- existe "exigir vale". Exigir uma bandeira de beneficio excluiria quem nao
-- trabalha com carteira assinada, e nao ha pre-pagamento a orquestrar — a
-- maquininha ja sai com o entregador de qualquer forma.
--
-- Fora do `BranchSettings_public_money_money01_check`: o campo nao guarda
-- dinheiro. Incluir um booleano naquela restricao faria a guarda de dinheiro
-- vigiar uma coisa que nao e dinheiro, e a proxima leitura dela ficaria menos
-- clara do que e hoje.
ALTER TABLE "BranchSettings"
  ADD COLUMN IF NOT EXISTS "publicOrderAcceptsVoucher" BOOLEAN NOT NULL DEFAULT false;
