-- QUANTO O GATEWAY RETEVE, E QUANDO O DINHEIRO CHEGA.
--
-- `PaymentCharge` guardava `amountCents` e mais nada sobre dinheiro. Consequencia:
-- o dono vende R$ 100, o PagSeguro deposita menos, e o sistema nao sabe quanto
-- nem quando. A receita bruta continua certa — a taxa e despesa, nao receita a
-- menos. O que era impossivel e FECHAR O MES: ninguem conseguia casar "o que o
-- PagSeguro depositou" com "o que a gente vendeu".
--
-- OS TRES NASCEM NULOS, e nulo aqui e uma afirmacao, nao um buraco: a consulta
-- de pedido que o sistema ja faz (`GET /orders/{id}`) devolve `amount.summary`
-- com total, pago e estornado — e nenhum campo de taxa ou de liquidacao. Esses
-- numeros moram no extrato do provedor, o mesmo endpoint que falta para a
-- conciliacao D+1. Ate ele existir, a conferencia e pelo extrato.
--
-- `DEFAULT 0` seria pior do que nulo: afirmaria "taxa zero", que e exatamente o
-- que `PIX_EXTERNAL` significa e o que esta cobranca nao e. Mesma regra do
-- `conversionPercent` do funil — nulo honesto vence zero mentiroso.
ALTER TABLE "PaymentCharge" ADD COLUMN "feeCents" INTEGER;
ALTER TABLE "PaymentCharge" ADD COLUMN "netCents" INTEGER;
ALTER TABLE "PaymentCharge" ADD COLUMN "settlementDate" TIMESTAMP(3);
