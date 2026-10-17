-- A MAQUININHA COM TELA PELA API DE ORDERS DO MERCADO PAGO (Point Smart/Pro),
-- com retomada: a cobranca sobrevive a resposta perdida, ao F5, a troca de
-- celular e a duas telas na mesma conta.
--
-- Tudo aditivo. Nenhum valor de enum novo (valor de enum e irreversivel e e
-- achado bloqueante da politica de migracao do beta): o retrato da order vive
-- em colunas TEXT com CHECK. Nenhuma escrita de dado, nenhum DO, nenhuma
-- funcao. Todo carimbo e TIMESTAMP(3), como o resto do schema.
--
-- O legado (payment-intents) continua inteiro: a linha so entra no trilho novo
-- quando quem a cria grava `terminalProtocol = 'orders'`, e o aparelho so fala
-- Orders quando `PaymentTerminal.apiVersion = 'ORDERS'`.
--
-- O vocabulario ja reserva o SmartApp (o app do MaWall na propria Smart, fase
-- 2): a cobranca que o app cria grava `terminalProtocol = 'sdk'` e
-- `terminalSurface = 'TERMINAL_APP'`, e o aparelho com o app instalado e
-- `apiVersion = 'SMARTAPP'` (ele pode nao aceitar Orders ao mesmo tempo). A
-- fila da Smart grava `terminalSurface = 'QUEUE'`. Reservar agora custa quatro
-- valores; acrescenta-los depois de mesclado exigiria `DROP CONSTRAINT`, que a
-- politica do beta bloqueia. Nada da fila nem do app entra aqui: so as palavras.

-- 1. PaymentCharge: retrato da order, marcas de retomada, dado do cartao para a nota.
--
--    A fase da cobranca (RESERVED, DISPATCHING, QUEUED...) NAO e gravada: e
--    derivada destas colunas por uma funcao pura. Gravar a fase ao lado do
--    `status` abriria a porta para as duas discordarem.
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalProtocol" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalOrderStatus" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalOrderDetail" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalOrderVersion" INTEGER;
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalDispatchedAt" TIMESTAMP(3);
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalDispatchAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalCancelRequestedAt" TIMESTAMP(3);
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalCancelAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalSyncedAt" TIMESTAMP(3);
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalProviderExpiresAt" TIMESTAMP(3);
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalReviewVerdict" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalReviewedBy" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalReviewedAt" TIMESTAMP(3);
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalWatchUntil" TIMESTAMP(3);
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalSurface" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "cardPaymentType" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "cardAcquirerReference" TEXT;

-- O vocabulario que o servico grava, recusado na porta do banco se alguem
-- gravar outra coisa. Os estados da order sao os do provedor, em minusculas,
-- exatamente como ele os devolve.
ALTER TABLE "PaymentCharge" ADD CONSTRAINT "PaymentCharge_terminal_order_shape_check" CHECK (
  ("terminalProtocol" IS NULL OR "terminalProtocol" IN ('orders','sdk'))
  AND ("terminalOrderStatus" IS NULL OR "terminalOrderStatus" IN
       ('created','at_terminal','processed','failed','canceled','expired','action_required','refunded'))
  AND ("terminalOrderDetail" IS NULL OR char_length("terminalOrderDetail") <= 64)
  AND ("terminalDispatchAttempts" BETWEEN 0 AND 16)
  AND ("terminalCancelAttempts" BETWEEN 0 AND 16)
  AND ("terminalReviewVerdict" IS NULL OR "terminalReviewVerdict" IN ('approved_on_device','not_approved_on_device'))
  AND ("terminalSurface" IS NULL OR "terminalSurface" IN ('WAITER','TABLE','SELL','BILLING','CASH','QUEUE','TERMINAL_APP'))
  AND ("cardPaymentType" IS NULL OR "cardPaymentType" ~ '^[a-z_]{1,32}$')
  AND ("cardAcquirerReference" IS NULL OR char_length("cardAcquirerReference") <= 64)
) NOT VALID;
ALTER TABLE "PaymentCharge" VALIDATE CONSTRAINT "PaymentCharge_terminal_order_shape_check";

-- UMA ORDER NUNCA VIRA DUAS COBRANCAS. O webhook e a consulta acham a linha
-- por (provedor, id da order); duas linhas com o mesmo id fariam o mesmo
-- aviso liquidar duas contas.
--
-- So os trilhos novos entram (`orders` e `sdk`, o do SmartApp, que tambem
-- recebe um id do provedor por cobranca). O legado (payment-intents) nunca
-- teve essa garantia e continua como esta: estende-la ao legado faria o P2002
-- chegar DEPOIS de a intencao existir no provedor (a maquininha acesa, sem
-- linha acompanhando) e o CREATE falharia no deploy se a producao tiver alguma
-- intencao legada repetida. Nenhuma linha existente tem `terminalProtocol`.
CREATE UNIQUE INDEX "PaymentCharge_provider_terminalIntentId_key"
  ON "PaymentCharge"("provider", "terminalIntentId")
  WHERE "terminalIntentId" IS NOT NULL AND "terminalProtocol" IN ('orders','sdk');

-- UMA ORDER VIVA POR APARELHO. Duas contas mandando valor para a mesma
-- maquininha ao mesmo tempo: o provedor recusaria a segunda com 409, mas so
-- depois da rede, e a corrida entre duas telas aconteceria no provedor. Aqui
-- ela perde no banco, antes de qualquer POST, e vira 409 `TERMINAL_BUSY`.
--
-- O aparelho fica preso so enquanto a order pode ACENDER a tela dele
-- (`created`/`at_terminal`, ou ainda sem retrato). Em `action_required` o
-- cliente ja passou o cartao e a pergunta e humana; em `processed` o dinheiro
-- ja chegou e falta lancar. Nos dois casos a maquininha esta livre para a
-- proxima conta, e prende-la travaria o salao por causa de uma conferencia.
--
-- O SmartApp (`sdk`) divide o mesmo indice: o aparelho e um so, qualquer que
-- seja o protocolo que acendeu a tela dele.
--
-- O predicado usa a forma com cast do precedente
-- `TableSession_one_open_per_table_key`.
CREATE UNIQUE INDEX "PaymentCharge_one_live_order_per_device"
  ON "PaymentCharge"("tenantId", "branchId", "terminalDeviceId")
  WHERE "rail" = 'TERMINAL'::"PaymentChargeRail" AND "status" = 'PENDING'::"PaymentChargeStatus"
    AND "terminalDeviceId" IS NOT NULL AND "terminalProtocol" IN ('orders','sdk')
    AND ("terminalOrderStatus" IS NULL OR "terminalOrderStatus" IN ('created','at_terminal'));

-- A varredura (`payment.reconcile`) procura as cobrancas dos trilhos novos sem
-- consulta recente. Parcial: as linhas de Pix, de cartao online e do legado
-- nunca entram.
CREATE INDEX "PaymentCharge_terminal_orders_sweep_idx"
  ON "PaymentCharge"("tenantId", "branchId", "status", "terminalSyncedAt") WHERE "terminalProtocol" IN ('orders','sdk');

-- 2. PaymentTerminal: varias por filial, protocolo, modo real, loja e caixa do MP, posse.
--
--    `apiVersion` nasce 'LEGACY' em toda linha que existe: o aparelho pareado
--    hoje continua falando o protocolo de hoje ate alguem o reparear.
--    `inService` nasce false: so a verificacao com o aparelho em modo PDV liga.
ALTER TABLE "PaymentTerminal" ADD COLUMN "inService" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PaymentTerminal" ADD COLUMN "apiVersion" TEXT NOT NULL DEFAULT 'LEGACY';
ALTER TABLE "PaymentTerminal" ADD COLUMN "family" TEXT;
ALTER TABLE "PaymentTerminal" ADD COLUMN "homeSurface" TEXT;
ALTER TABLE "PaymentTerminal" ADD COLUMN "operatingMode" TEXT;
ALTER TABLE "PaymentTerminal" ADD COLUMN "modeRequestedAt" TIMESTAMP(3);
ALTER TABLE "PaymentTerminal" ADD COLUMN "modeCheckedAt" TIMESTAMP(3);
ALTER TABLE "PaymentTerminal" ADD COLUMN "providerStoreId" TEXT;
ALTER TABLE "PaymentTerminal" ADD COLUMN "providerPosId" TEXT;
ALTER TABLE "PaymentTerminal" ADD COLUMN "providerPosExternalId" TEXT;
ALTER TABLE "PaymentTerminal" ADD COLUMN "printOnTerminal" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PaymentTerminal" ADD COLUMN "holderUserId" TEXT;
ALTER TABLE "PaymentTerminal" ADD COLUMN "heldAt" TIMESTAMP(3);

-- Posse sem hora (ou hora sem dono) nao tem leitura possivel: a regra das
-- 12 h de posse precisa dos dois juntos.
ALTER TABLE "PaymentTerminal" ADD CONSTRAINT "PaymentTerminal_orders_shape_check" CHECK (
  "apiVersion" IN ('LEGACY','ORDERS','SMARTAPP')
  AND ("family" IS NULL OR "family" IN ('SMART','PRO'))
  AND ("homeSurface" IS NULL OR "homeSurface" IN ('FLOOR','COUNTER','CASH'))
  AND ("operatingMode" IS NULL OR "operatingMode" IN ('PDV','STANDALONE','UNDEFINED'))
  AND ("providerPosExternalId" IS NULL OR "providerPosExternalId" ~ '^[A-Za-z0-9]{1,40}$')
  AND (("holderUserId" IS NULL) = ("heldAt" IS NULL))
) NOT VALID;
ALTER TABLE "PaymentTerminal" VALIDATE CONSTRAINT "PaymentTerminal_orders_shape_check";

-- QUEM ESTA COM O APARELHO e sempre alguem do MESMO tenant. A FK composta
-- (tenantId, holderUserId) torna impossivel uma maquininha de um restaurante
-- registrar a posse de um usuario de outro. RESTRICT: o usuario e desativado,
-- nao apagado; se um dia for, o servico solta a posse antes.
ALTER TABLE "PaymentTerminal" ADD CONSTRAINT "PaymentTerminal_tenantId_holderUserId_fkey"
  FOREIGN KEY ("tenantId", "holderUserId") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "PaymentTerminal" VALIDATE CONSTRAINT "PaymentTerminal_tenantId_holderUserId_fkey";

CREATE INDEX "PaymentTerminal_tenantId_branchId_inService_idx" ON "PaymentTerminal"("tenantId", "branchId", "inService");

-- 3. Point Mini: referencia do adquirente para a nota (NSU, se a UF pedir).
ALTER TABLE "CardMachineReceipt" ADD COLUMN "acquirerReference" TEXT;
ALTER TABLE "CardMachineReceipt" ADD CONSTRAINT "CardMachineReceipt_acquirerReference_check"
  CHECK ("acquirerReference" IS NULL OR char_length("acquirerReference") <= 64) NOT VALID;
ALTER TABLE "CardMachineReceipt" VALIDATE CONSTRAINT "CardMachineReceipt_acquirerReference_check";

-- 4. Liberacao do trilho Orders por filial (usada pelo PK-20).
--
--    A capacidade global diz "o trilho existe"; esta linha diz "ESTA filial
--    pode cobrar por ele em producao", com motivo, evidencia, autor e prazo.
--    Revogar grava `revokedAt`: a linha fica como prova de quem liberou.
CREATE TABLE "TerminalOrdersGrant" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "evidenceRef" TEXT NOT NULL,
    "grantedBy" TEXT NOT NULL,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedBy" TEXT,

    CONSTRAINT "TerminalOrdersGrant_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TerminalOrdersGrant_tenantId_id_key" ON "TerminalOrdersGrant"("tenantId", "id");
CREATE INDEX "TerminalOrdersGrant_tenantId_branchId_revokedAt_idx" ON "TerminalOrdersGrant"("tenantId", "branchId", "revokedAt");

ALTER TABLE "TerminalOrdersGrant" ADD CONSTRAINT "TerminalOrdersGrant_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "TerminalOrdersGrant" VALIDATE CONSTRAINT "TerminalOrdersGrant_tenantId_branchId_fkey";

ALTER TABLE "TerminalOrdersGrant" ADD CONSTRAINT "TerminalOrdersGrant_shape_check" CHECK (
  char_length("reason") BETWEEN 3 AND 500 AND char_length("evidenceRef") BETWEEN 3 AND 300
  AND "expiresAt" > "grantedAt"
) NOT VALID;
ALTER TABLE "TerminalOrdersGrant" VALIDATE CONSTRAINT "TerminalOrdersGrant_shape_check";
