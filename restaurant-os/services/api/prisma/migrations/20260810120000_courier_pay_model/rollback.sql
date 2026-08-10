-- Reversao completa: as colunas sao aditivas e nada le fora do modulo de
-- entregas. Perde-se a configuracao de pagamento de cada entregador, que
-- precisa ser redigitada — por isso o rollback e manual e nao automatico.
ALTER TABLE "Courier"
  DROP CONSTRAINT IF EXISTS "Courier_payFixedCents_nonNegative",
  DROP CONSTRAINT IF EXISTS "Courier_payPerKmCents_nonNegative",
  DROP CONSTRAINT IF EXISTS "Courier_payPercentBps_range",
  DROP COLUMN IF EXISTS "payModel",
  DROP COLUMN IF EXISTS "payFixedCents",
  DROP COLUMN IF EXISTS "payPerKmCents",
  DROP COLUMN IF EXISTS "payPercentBps",
  DROP COLUMN IF EXISTS "payZoneCents";

DROP TYPE IF EXISTS "CourierPayModel";
