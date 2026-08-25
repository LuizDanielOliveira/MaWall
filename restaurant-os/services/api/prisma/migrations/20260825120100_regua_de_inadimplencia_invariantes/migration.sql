-- REGUA DE INADIMPLENCIA, parte 2: os invariantes que dependem dos valores novos.
--
-- POR QUE EM ARQUIVO SEPARADO. No PostgreSQL um valor de enum recem-adicionado
-- NAO pode ser usado na mesma transacao que o adicionou ("unsafe use of new value
-- of enum type"). O Prisma roda cada migracao numa transacao, entao o `ALTER TYPE`
-- da parte 1 e tudo que MENCIONA 'LIMITED'/'SUSPENSION_SCHEDULED' precisam estar
-- em arquivos distintos. Nao e organizacao — e a unica forma que funciona.

-- 1. A DATA E HORA PROMETIDA AO RESTAURANTE.
--
-- A politica diz "D+25: aviso formal com data e hora da suspensao". Nao existia
-- coluna nenhuma para isso: `graceEndsAt` e o fim da carencia (D+7 da regua antiga),
-- `nextChargeAt` e a proxima tentativa de cobranca, `cancelledAt` e o fim do
-- contrato. Sem esta coluna, `SUSPENSION_SCHEDULED` prometeria ao cliente uma data
-- que o banco nao guarda — e a promessa viraria "quando o job resolver rodar".
ALTER TABLE "TenantSubscription"
  ADD COLUMN IF NOT EXISTS "suspensionScheduledFor" TIMESTAMP(3);

-- 2. UMA ASSINATURA VIVA POR CONTA — a regra nao pode ter buraco novo.
--
-- O indice parcial existente lista os status vivos um a um, e os dois estados
-- novos SAO vivos: a assinatura esta em curso, a operacao continua, a cobranca
-- segue aberta. Deixa-los de fora permitiria uma linha LIMITED e uma ACTIVE
-- convivendo no mesmo tenant — e o desempate do painel passaria a depender de
-- ordenacao por data, que nao e regra nenhuma.
--
-- `DROP` + `CREATE` na mesma transacao mantem a garantia continua: em nenhum
-- instante existe janela sem indice.
DROP INDEX IF EXISTS "TenantSubscription_one_current_per_tenant_key";
CREATE UNIQUE INDEX "TenantSubscription_one_current_per_tenant_key"
  ON "TenantSubscription"("tenantId")
  WHERE "status" IN (
    'TRIAL'::"SubscriptionStatus",
    'ACTIVE'::"SubscriptionStatus",
    'PAST_DUE'::"SubscriptionStatus",
    'LIMITED'::"SubscriptionStatus",
    'SUSPENSION_SCHEDULED'::"SubscriptionStatus",
    'SUSPENDED'::"SubscriptionStatus"
  );

-- 3. ESTADO QUE PROMETE DATA TEM DE TER DATA.
--
-- O `state_check` existente ja exige `trialEndsAt` para TRIAL, `graceEndsAt` para
-- PAST_DUE e `cancelledAt` para CANCELLED — o padrao da casa e: estado cujo nome
-- afirma um fato carrega a coluna que prova o fato. `SUSPENSION_SCHEDULED` sem
-- `suspensionScheduledFor` e um aviso sem data, que e pior do que nenhum aviso.
--
-- LIMITED nao ganha exigencia propria: ele nao promete data, promete um limite.
ALTER TABLE "TenantSubscription"
  DROP CONSTRAINT IF EXISTS "TenantSubscription_suspension_schedule_check";
ALTER TABLE "TenantSubscription"
  ADD CONSTRAINT "TenantSubscription_suspension_schedule_check" CHECK (
    "status" <> 'SUSPENSION_SCHEDULED'::"SubscriptionStatus"
    OR "suspensionScheduledFor" IS NOT NULL
  );

-- 4. OS INDICES DE VARREDURA DO RELOGIO.
--
-- O tick procura por (status, data-limite). Sem indice para a data nova, a fase
-- D+30 varreria a tabela inteira a cada minuto — e a varredura que suspende
-- restaurante e a que menos pode ficar lenta.
CREATE INDEX IF NOT EXISTS "TenantSubscription_status_suspensionScheduledFor_idx"
  ON "TenantSubscription"("status", "suspensionScheduledFor");
