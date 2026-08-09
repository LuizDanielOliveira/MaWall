-- DESTINO DO ALERTA
--
-- Ate aqui o motor de alertas detectava, gravava e mostrava na Central. Nao
-- havia saida: sem ninguem com a tela aberta, o alerta ficava sozinho. Esta
-- migracao cria o que falta para avisar um humano fora da tela — sem depender de
-- provedor de e-mail ou WhatsApp, que ainda nao existem.

-- Politica POR FILIAL. O padrao e CRITICAL porque aviso que toca o tempo todo
-- deixa de ser aviso; quem quiser mais barulho sobe o nivel de propósito.
ALTER TABLE "BranchSettings"
  ADD COLUMN "alertDeliveryMinSeverity" "AlertSeverity" NOT NULL DEFAULT 'CRITICAL',
  ADD COLUMN "alertQuietHoursStart" INTEGER,
  ADD COLUMN "alertQuietHoursEnd" INTEGER;

-- Aparelho inscrito. `endpoint` e UNICO globalmente porque e o identificador que
-- o proprio navegador emite: o mesmo aparelho reinscrito devolve o mesmo valor, e
-- duas linhas fariam a pessoa receber o alerta em duplicata.
CREATE TABLE "PushSubscription" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "endpoint" TEXT NOT NULL,
  "p256dh" TEXT NOT NULL,
  "auth" TEXT NOT NULL,
  "deviceLabel" TEXT,
  "lastSuccessAt" TIMESTAMP(3),
  "failureCount" INTEGER NOT NULL DEFAULT 0,
  "lastFailureAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");
CREATE INDEX "PushSubscription_tenantId_branchId_idx" ON "PushSubscription"("tenantId", "branchId");
CREATE INDEX "PushSubscription_userId_idx" ON "PushSubscription"("userId");

ALTER TABLE "PushSubscription"
  ADD CONSTRAINT "PushSubscription_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PushSubscription"
  ADD CONSTRAINT "PushSubscription_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- O carimbo de "este alerta ja interrompeu esta pessoa".
--
-- Sem ele, a varredura que roda a cada poucos segundos reencontra o mesmo alerta
-- aberto e acorda a pessoa de novo, e de novo. O unico inclui a GRAVIDADE: se o
-- alerta escalar de WARNING para CRITICAL, isso e informacao nova e interrompe
-- outra vez.
CREATE TABLE "AlertNotification" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "alertId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "severity" "AlertSeverity" NOT NULL,
  "channel" TEXT NOT NULL DEFAULT 'WEB_PUSH',
  "deliveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "deviceCount" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "AlertNotification_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AlertNotification_alertId_userId_severity_key"
  ON "AlertNotification"("alertId", "userId", "severity");
CREATE INDEX "AlertNotification_tenantId_branchId_deliveredAt_idx"
  ON "AlertNotification"("tenantId", "branchId", "deliveredAt");
