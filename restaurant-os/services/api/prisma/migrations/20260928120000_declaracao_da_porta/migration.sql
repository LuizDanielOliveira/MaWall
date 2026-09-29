-- A DECLARACAO DA PORTA, REVISAO A REVISAO (Entregas V3, subpasso 4.1).
--
-- O QUE FALTAVA. O "Entreguei" guardava a declaracao do motoboy em tres
-- colunas da propria entrega ("courierDeclaredPaymentMethod",
-- "courierDeclaredTenderedCents", "courierDeclaredAt"): uma forma e uma nota,
-- a primeira escrita valendo para sempre. Nao cabiam pagamento dividido,
-- pagamento parcial, "nao recebi" nem "nao sei a forma", e nenhuma correcao
-- tinha identidade, revisao ou autor.
--
-- GRAO: uma linha por DECLARACAO de uma porta, na tentativa em que ela
-- aconteceu. A correcao do motoboy (D2) e uma linha NOVA que aponta para a
-- anterior; nada aqui e reescrito. E DECLARACAO, NAO RECEBIMENTO: nenhuma linha
-- desta tabela move dinheiro — quem grava pagamento e o recolhimento.
--
-- Aditiva e compativel com N-1: a versao anterior da aplicacao ignora a
-- tabela, e as colunas antigas da entrega continuam sendo escritas como
-- projecao de compatibilidade. Sem funcao, sem gatilho e sem bloco DO: a
-- revisao do portal do entregador sobe porque toda escrita desta tabela
-- acontece na MESMA transacao de uma escrita de coluna observada da entrega
-- (`recordDoorDeclarationWithin`, provado em
-- `door-declaration.integration.spec.ts`).
--
-- Rollback derivado: derrubar a tabela. Perde-se so o historico das
-- declaracoes novas; o que o recolhimento ja gravou (pagamento, conta,
-- parada) nao vive aqui.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15min';

CREATE TABLE "DeliveryDoorDeclaration" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "deliveryId" TEXT NOT NULL,
    "runId" TEXT,
    "attemptNo" INTEGER NOT NULL,
    "courierId" TEXT,
    "revision" INTEGER NOT NULL,
    "supersedesId" TEXT,
    "source" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "intentId" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "reasonCode" TEXT,
    "parts" JSONB NOT NULL,
    "receivedCents" INTEGER NOT NULL,
    "cashAmountCents" INTEGER NOT NULL,
    "cashTenderedCents" INTEGER,
    "changeCents" INTEGER NOT NULL,
    "basisDueCents" INTEGER,
    "basisState" TEXT NOT NULL,
    "basisRevision" INTEGER,
    "dueAtAcceptCents" INTEGER,
    "incidentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeliveryDoorDeclaration_pkey" PRIMARY KEY ("id")
);

-- Uma declaracao nunca aponta para a entrega de outra loja: chave composta, e
-- RESTRICT — ela e evidencia do que aconteceu com dinheiro numa porta.
ALTER TABLE "DeliveryDoorDeclaration"
  ADD CONSTRAINT "DeliveryDoorDeclaration_tenantId_branchId_deliveryId_fkey"
  FOREIGN KEY ("tenantId", "branchId", "deliveryId")
  REFERENCES "DeliveryOrder"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "DeliveryDoorDeclaration"
  VALIDATE CONSTRAINT "DeliveryDoorDeclaration_tenantId_branchId_deliveryId_fkey";

-- NULL NAO PASSA. Uma CHECK que da NULL e aceita pelo PostgreSQL (logica de
-- tres valores): toda comparacao abaixo e guardada por um `IS NOT NULL AND`
-- ou por um `IS NULL OR` explicito, mesmo nas colunas NOT NULL — a CHECK nao
-- pode depender de o NOT NULL continuar la.
--
-- O QUE ACONTECEU NA PORTA, e o dinheiro que isso implica. "Nao recebi" e o
-- unico desfecho com recebido zero, e todo outro recebe algo (a igualdade de
-- booleanos amarra os dois lados).
ALTER TABLE "DeliveryDoorDeclaration"
  ADD CONSTRAINT "DeliveryDoorDeclaration_outcome_check"
  CHECK (
    "outcome" IS NOT NULL
    AND "outcome" IN ('RECEIVED', 'PARTIAL', 'NOT_RECEIVED', 'METHOD_UNKNOWN')
    AND "receivedCents" IS NOT NULL
    AND "receivedCents" >= 0
    AND (("outcome" = 'NOT_RECEIVED') = ("receivedCents" = 0))
  ) NOT VALID;
ALTER TABLE "DeliveryDoorDeclaration"
  VALIDATE CONSTRAINT "DeliveryDoorDeclaration_outcome_check";

-- QUEM ESCREVEU. So o motoboy no incremento 4; o operador fica nomeado.
ALTER TABLE "DeliveryDoorDeclaration"
  ADD CONSTRAINT "DeliveryDoorDeclaration_source_check"
  CHECK (
    "source" IS NOT NULL
    AND "source" IN ('COURIER', 'OPERATOR')
    AND "actor" IS NOT NULL
    AND char_length(btrim("actor")) BETWEEN 1 AND 200
    AND "intentId" IS NOT NULL
    AND char_length("intentId") BETWEEN 8 AND 128
  ) NOT VALID;
ALTER TABLE "DeliveryDoorDeclaration"
  VALIDATE CONSTRAINT "DeliveryDoorDeclaration_source_check";

-- O MOTIVO so existe em "nao recebi" e "recebi uma parte", e e da lista.
ALTER TABLE "DeliveryDoorDeclaration"
  ADD CONSTRAINT "DeliveryDoorDeclaration_reason_check"
  CHECK (
    "reasonCode" IS NULL
    OR (
      "reasonCode" IN (
        'CUSTOMER_REFUSED', 'CARD_DECLINED', 'CUSTOMER_CLAIMS_PAID_ONLINE',
        'PAY_LATER', 'NO_CHANGE', 'OTHER'
      )
      AND "outcome" IS NOT NULL
      AND "outcome" IN ('NOT_RECEIVED', 'PARTIAL')
    )
  ) NOT VALID;
ALTER TABLE "DeliveryDoorDeclaration"
  VALIDATE CONSTRAINT "DeliveryDoorDeclaration_reason_check";

-- AS PARTES: uma lista, de zero a quatro. Sem recebimento de forma conhecida
-- ("nao recebi", "nao sei a forma") a lista e vazia; recebendo, ha ao menos
-- uma. O `CASE` protege o `jsonb_array_length` de um valor que nao e lista
-- (a ordem de avaliacao de um `AND` nao e garantida).
ALTER TABLE "DeliveryDoorDeclaration"
  ADD CONSTRAINT "DeliveryDoorDeclaration_parts_check"
  CHECK (
    "parts" IS NOT NULL
    AND jsonb_typeof("parts") = 'array'
    AND (CASE WHEN jsonb_typeof("parts") = 'array'
              THEN jsonb_array_length("parts") ELSE -1 END) BETWEEN 0 AND 4
    AND "outcome" IS NOT NULL
    AND (
      ("outcome" IN ('NOT_RECEIVED', 'METHOD_UNKNOWN'))
      = ((CASE WHEN jsonb_typeof("parts") = 'array'
               THEN jsonb_array_length("parts") ELSE -1 END) = 0)
    )
  ) NOT VALID;
ALTER TABLE "DeliveryDoorDeclaration"
  VALIDATE CONSTRAINT "DeliveryDoorDeclaration_parts_check";

-- A ESPECIE. O dinheiro recebido nunca passa do total recebido; a nota, quando
-- dita, cobre o dinheiro; o troco e SEMPRE nota - dinheiro, e zero sem nota.
ALTER TABLE "DeliveryDoorDeclaration"
  ADD CONSTRAINT "DeliveryDoorDeclaration_cash_check"
  CHECK (
    "cashAmountCents" IS NOT NULL
    AND "cashAmountCents" >= 0
    AND "receivedCents" IS NOT NULL
    AND "cashAmountCents" <= "receivedCents"
    AND "changeCents" IS NOT NULL
    AND "changeCents" >= 0
    AND (
      (
        "cashTenderedCents" IS NULL
        AND "changeCents" = 0
      )
      OR (
        "cashTenderedCents" IS NOT NULL
        AND "cashAmountCents" > 0
        AND "cashTenderedCents" >= "cashAmountCents"
        AND "changeCents" = "cashTenderedCents" - "cashAmountCents"
      )
    )
  ) NOT VALID;
ALTER TABLE "DeliveryDoorDeclaration"
  VALIDATE CONSTRAINT "DeliveryDoorDeclaration_cash_check";

-- A REVISAO: 1..n por tentativa, e so a primeira nao substitui ninguem.
ALTER TABLE "DeliveryDoorDeclaration"
  ADD CONSTRAINT "DeliveryDoorDeclaration_revision_check"
  CHECK (
    "revision" IS NOT NULL
    AND "revision" >= 1
    AND (("revision" = 1) = ("supersedesId" IS NULL))
    AND "attemptNo" IS NOT NULL
    AND "attemptNo" >= 0
  ) NOT VALID;
ALTER TABLE "DeliveryDoorDeclaration"
  VALIDATE CONSTRAINT "DeliveryDoorDeclaration_revision_check";

-- A BASE QUE O MOTOBOY VIU e o saldo lido sob a trava: estado da lista,
-- centavos nunca negativos.
ALTER TABLE "DeliveryDoorDeclaration"
  ADD CONSTRAINT "DeliveryDoorDeclaration_basis_check"
  CHECK (
    "basisState" IS NOT NULL
    AND "basisState" IN (
      'DUE', 'ONLINE_PENDING', 'PAID', 'COURTESY', 'PARTNER', 'UNKNOWN'
    )
    AND ("basisDueCents" IS NULL OR "basisDueCents" >= 0)
    AND ("basisRevision" IS NULL OR "basisRevision" >= 1)
    AND ("dueAtAcceptCents" IS NULL OR "dueAtAcceptCents" >= 0)
  ) NOT VALID;
ALTER TABLE "DeliveryDoorDeclaration"
  VALIDATE CONSTRAINT "DeliveryDoorDeclaration_basis_check";

-- DUAS VERDADES COLIDEM AQUI: duas revisoes com o mesmo numero na mesma
-- tentativa, ou a mesma intencao duas vezes. A segunda transacao volta inteira.
-- O prefixo do primeiro indice tambem serve a busca por entrega.
CREATE UNIQUE INDEX "DeliveryDoorDeclaration_revision_key"
  ON "DeliveryDoorDeclaration"("tenantId", "branchId", "deliveryId", "attemptNo", "revision");

CREATE UNIQUE INDEX "DeliveryDoorDeclaration_intent_key"
  ON "DeliveryDoorDeclaration"("tenantId", "branchId", "intentId");

COMMENT ON TABLE "DeliveryDoorDeclaration" IS
  'Declaracao do motoboy na porta, revisao a revisao: declaracao, nao recebimento';

COMMIT;
