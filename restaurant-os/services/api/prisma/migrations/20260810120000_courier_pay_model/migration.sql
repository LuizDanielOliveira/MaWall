-- COMO CADA ENTREGADOR GANHA — escolha por pessoa, nao por loja.
--
-- Aditiva e reversivel: nenhuma coluna existente muda de tipo, nada e apagado,
-- e todo entregador ja cadastrado nasce em UNSET. UNSET nao e "gratis": e o
-- estado que faz o sistema DIZER que nao sabe calcular, em vez de devolver
-- zero — zero calado parece um valor, e some no fim do mes.
--
-- `payZoneCents` e array e nao tabela filha porque as faixas ja sao um array
-- ordenado em `BranchSettings.deliveryConfig`: uma tabela obrigaria a manter
-- duas ordens em sincronia, e a primeira divergencia pagaria a faixa errada.

CREATE TYPE "CourierPayModel" AS ENUM (
  'UNSET',
  'FIXED_PER_DELIVERY',
  'PER_KM',
  'PER_ZONE',
  'PERCENT_OF_FEE'
);

ALTER TABLE "Courier"
  ADD COLUMN "payModel" "CourierPayModel" NOT NULL DEFAULT 'UNSET',
  ADD COLUMN "payFixedCents" INTEGER,
  ADD COLUMN "payPerKmCents" INTEGER,
  ADD COLUMN "payPercentBps" INTEGER,
  ADD COLUMN "payZoneCents" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[];

-- O banco recusa numero que nao existe no mundo. Estas travas nao substituem a
-- validacao do servico (que explica QUAL campo falta); elas garantem que
-- nenhum caminho — script, importacao, correcao manual em producao — grave
-- pagamento negativo ou percentual acima de 100%.
ALTER TABLE "Courier"
  ADD CONSTRAINT "Courier_payFixedCents_nonNegative"
    CHECK ("payFixedCents" IS NULL OR "payFixedCents" >= 0),
  ADD CONSTRAINT "Courier_payPerKmCents_nonNegative"
    CHECK ("payPerKmCents" IS NULL OR "payPerKmCents" >= 0),
  ADD CONSTRAINT "Courier_payPercentBps_range"
    CHECK ("payPercentBps" IS NULL OR ("payPercentBps" >= 0 AND "payPercentBps" <= 10000));
