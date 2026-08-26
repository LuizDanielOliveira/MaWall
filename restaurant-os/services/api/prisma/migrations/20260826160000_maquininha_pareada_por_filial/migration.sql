-- A MAQUININHA COMO PERIFERICO DO SISTEMA — o trilho em que o cartao esta presente.
--
-- O que esta migration abre e o caminho descrito em BLK-TEF-001: o garcom toca
-- "Debito" na tela do MaWall, o servidor manda uma INTENCAO para a maquininha
-- pareada com aquela filial, o aparelho acorda pedindo o cartao, e o desfecho
-- volta por webhook. Cartao presente: ha NSU, ha comprovante, e o risco do
-- chargeback fica com o emissor — o oposto do que aconteceria se o garcom
-- digitasse o cartao do cliente num tablet.
--
-- NASCE INALCANCAVEL. `BLK-TEF-001` e BLOCKED_HARDWARE e a evidencia que o fecha
-- e venda, cancelamento, queda, retomada e settlement em aparelho real. O que o
-- proprio registro do bloqueio autoriza — "protocolo tipado e terminal fake" —
-- cabe inteiro atras dessa parede, e e o que entra aqui.

-- 1. OS VALORES DE ENUM. Aditivos e irreversiveis: o PostgreSQL nao remove valor
--    de enum, e voltar exigiria recriar o tipo e reescrever toda coluna que o
--    usa. Por isso eles entram ANTES de existir qualquer escritor — nenhuma
--    linha usa os valores novos ate a primeira maquininha ser pareada.
ALTER TYPE "PaymentChargeRail" ADD VALUE IF NOT EXISTS 'TERMINAL';

-- Os dois metodos ficam FORA da conferencia de gaveta (`reconciliationMethods`),
-- junto de PIX_ONLINE e CARD_ONLINE: o dinheiro esta na conta Mercado Pago da
-- filial, e nao no caixa nem no extrato da adquirente da casa. Pedir ao operador
-- que confira isso contra um papel produziria a mesma diferenca inexistente que
-- CHANNEL_PREPAID foi criado para evitar.
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'CARD_TERMINAL_CREDIT';
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'CARD_TERMINAL_DEBIT';

-- 2. AS DUAS REFERENCIAS DA MAQUININHA NA COBRANCA.
--
--    Anulaveis e sem default: nenhuma linha existente muda, e cobranca de Pix ou
--    de cartao online continua com as duas vazias para sempre.
--
--    Sao DUAS e nao uma porque intencao e pagamento sao entidades diferentes do
--    provedor, com ciclos diferentes. Guardar o id da intencao em
--    `providerChargeId` faria a varredura de conciliacao consultar o endpoint de
--    pagamentos com um id que nao e de pagamento, receber 404 e concluir que a
--    cobranca nao existe — com o cliente ainda com o cartao na mao.
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalIntentId" TEXT;
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalDeviceId" TEXT;

-- E QUAL TRILHO o cliente encostou. Parece derivavel de `installments` e nao e:
-- 1 parcela vale para debito e para credito a vista. Errar aqui soma, na mesma
-- linha de relatorio, dinheiro que ja esta na conta (debito, D+1) com dinheiro
-- que o gateway ainda deve (credito, D+30).
ALTER TABLE "PaymentCharge" ADD COLUMN "terminalKind" TEXT;

-- 3. A TABELA DO APARELHO.
--
--    Separada de `PaymentProviderAccount` porque responde outra pergunta: a
--    conta diz PARA ONDE o dinheiro vai, esta diz POR ONDE ele entra. Uma filial
--    pode ter conta e nenhuma maquininha, ou trocar de aparelho sem tocar na
--    conta.
--
--    NAO GUARDA CREDENCIAL. O aparelho e alcancado com o mesmo token OAuth da
--    conta da filial; `deviceId` e o numero de serie impresso na etiqueta.
CREATE TABLE "PaymentTerminal" (
    "id" TEXT NOT NULL,
    "publicId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "acceptsRemoteOrders" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "lastSeenAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentTerminal_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PaymentTerminal_publicId_key" ON "PaymentTerminal"("publicId");

CREATE UNIQUE INDEX "PaymentTerminal_tenantId_id_key" ON "PaymentTerminal"("tenantId", "id");

-- O MESMO APARELHO NAO PODE ESTAR EM DUAS FILIAIS. Ele e um objeto fisico: esta
-- numa sala, e numa so. Duas linhas com o mesmo `deviceId` fariam a cobranca de
-- uma filial acender a maquininha que esta na outra, e o cliente da segunda
-- encostaria o cartao numa conta que nao e a da mesa dele.
CREATE UNIQUE INDEX "PaymentTerminal_provider_deviceId_key" ON "PaymentTerminal"("provider", "deviceId");

CREATE INDEX "PaymentTerminal_tenantId_branchId_active_idx" ON "PaymentTerminal"("tenantId", "branchId", "active");

-- UMA SO ATIVA POR FILIAL, e o indice parcial e o que torna isso impossivel de
-- violar em vez de proibido por convencao.
--
-- Sem ele, "para qual aparelho mando esta cobranca?" passaria a depender da
-- ordenacao da consulta — e a resposta mudaria entre dois deploys sem ninguem
-- tocar em nada. O Prisma nao sabe declarar indice parcial, entao ele so existe
-- aqui.
CREATE UNIQUE INDEX "PaymentTerminal_one_active_per_branch"
    ON "PaymentTerminal"("tenantId", "branchId")
    WHERE "active";

ALTER TABLE "PaymentTerminal" ADD CONSTRAINT "PaymentTerminal_tenantId_fkey"
    FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PaymentTerminal" ADD CONSTRAINT "PaymentTerminal_tenantId_branchId_fkey"
    FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- VALIDACAO EXPLICITA DA FK COMPOSTA.
--
-- O Postgres ja valida uma FK criada numa tabela vazia, entao esta linha nao
-- muda nada em runtime. Ela existe para o CONTRATO de isolamento
-- (`scripts/check-tenant-isolation.mjs`): a lista de
-- `requiredValidatedConstraints` e conferida contra o HISTORICO de migracoes, e
-- uma constraint que aparece so no ADD nao conta como provada.
--
-- Nao e burocracia. A pergunta que o contrato responde e "existe alguma aresta
-- por onde a linha de um tenant alcance a filial de outro?", e a resposta so
-- vale se vier do historico do banco em vez da leitura de um schema — que pode
-- descrever uma intencao que a migracao nao executou. Aqui a aresta e uma
-- maquininha: sem esta prova, nada impediria a linha de um aparelho apontar
-- para a filial de outro dono, e a cobranca de um restaurante acenderia o
-- aparelho que esta no salao de outro.
ALTER TABLE "PaymentTerminal"
  VALIDATE CONSTRAINT "PaymentTerminal_tenantId_branchId_fkey";
