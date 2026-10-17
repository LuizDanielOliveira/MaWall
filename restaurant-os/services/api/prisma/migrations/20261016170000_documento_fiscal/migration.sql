-- NOTA FISCAL (NFC-e), PASSO F2: O DOCUMENTO FISCAL (16/10/2026).
--
-- Tres tabelas NOVAS, e nenhuma coluna nova em tabela que existe:
--
--   FiscalDocument         a nota: serie, numero, chave, protocolo, situacao,
--                          ambiente, total, CPF/CNPJ do destinatario, indPres,
--                          prazo de cancelamento e as referencias do XML
--                          (armazenamento PRIVADO, nunca o bucket publico de
--                          midia) e do DANFE. Presa a CONTA: toda venda do
--                          MaWall tem conta (mesa, balcao, link, delivery e
--                          canal), e o pedido de delivery e alcancado pela
--                          propria conta (`Bill.orderId`, unico). Uma segunda
--                          copia do pedido aqui poderia discordar da conta.
--   FiscalDocumentAttempt  cada ida ao provedor (emitir ou cancelar), com a
--                          chave idempotente POR CONTA e no maximo UMA viva
--                          por conta.
--   FiscalDocumentEvent    o diario da nota, so de acrescimo.
--
-- A NOTA E OPCIONAL e nada aqui emite: as tabelas nascem vazias e so o passo
-- F3 escreve nelas, dentro do teto global `NFCE_ISSUANCE_*` e da liberacao por
-- filial (D9). Guarda de 5 anos, so arquivo (retention-policy.ts); por isso
-- toda chave estrangeira e RESTRICT: apagar a conta, a filial ou o tenant nao
-- leva a nota junto, o banco recusa.
--
-- Vocabulario fechado em TEXT com CHECK, sem enum (valor de enum e
-- irreversivel na politica do beta). Sem escrita de dado, sem funcao, sem
-- gatilho. Toda FK e composta pelo tenant e pela filial, criada NOT VALID e
-- validada em seguida (recibo exigido pelo contrato de isolamento). Tudo volta
-- por DROP TABLE.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- ---------------------------------------------------------------------------
-- 1. A nota
-- ---------------------------------------------------------------------------
CREATE TABLE "FiscalDocument" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "issuerProvider" TEXT NOT NULL DEFAULT 'FOCUS_NFE',
    "providerRef" VARCHAR(64) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "sefazEnvironment" TEXT NOT NULL,
    "series" INTEGER,
    "number" INTEGER,
    "accessKey" CHAR(44),
    "authorizationProtocol" VARCHAR(20),
    "totalCents" INTEGER NOT NULL,
    "recipientTaxId" VARCHAR(14),
    "presenceIndicator" INTEGER NOT NULL,
    "statusCode" VARCHAR(64),
    "statusMessage" VARCHAR(500),
    "authorizedAt" TIMESTAMP(3),
    "cancellableUntil" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" VARCHAR(255),
    "xmlStorageKey" VARCHAR(255),
    "xmlSha256" CHAR(64),
    "cancellationXmlStorageKey" VARCHAR(255),
    "cancellationXmlSha256" CHAR(64),
    "danfeUrl" VARCHAR(1024),
    "qrCodeUrl" VARCHAR(1024),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FiscalDocument_pkey" PRIMARY KEY ("id")
);

-- Chaves candidatas das FKs compostas que apontam para a nota. A segunda leva
-- a conta junto: e por ela que a tentativa fica presa a conta da sua nota.
CREATE UNIQUE INDEX "FiscalDocument_tenantId_branchId_id_key"
  ON "FiscalDocument"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "FiscalDocument_tenantId_branchId_id_billId_key"
  ON "FiscalDocument"("tenantId", "branchId", "id", "billId");

-- O `ref` da Focus e unico na conta do MaWall inteira (uma conta para todos
-- os restaurantes, D2): dois documentos com o mesmo `ref` seriam a mesma nota
-- no provedor.
CREATE UNIQUE INDEX "FiscalDocument_issuerProvider_providerRef_key"
  ON "FiscalDocument"("issuerProvider", "providerRef");

-- A chave de acesso identifica a nota no pais inteiro.
CREATE UNIQUE INDEX "FiscalDocument_accessKey_key"
  ON "FiscalDocument"("accessKey");

-- UMA NOTA ABERTA POR CONTA (D6). Aberta e a viva (a que existe ou pode vir a
-- existir na SEFAZ: criada, enviada, autorizada ou emitida em contingencia) e
-- a REJEITADA: a recusa nao gasta o numero, e a Focus aceita reenviar o MESMO
-- `ref` depois de `erro_autorizacao`. Entao a rejeitada continua segurando a
-- conta e e ela que volta a ser enviada (REJECTED -> PROCESSING), sem nota
-- nova, sem `ref` novo e sem numero perdido a inutilizar. A denegada (o
-- numero foi gasto na SEFAZ), a cancelada e a DESCARTADA liberam a conta para
-- outra nota. Descartada e a rejeitada que nao deve mais sair (conta estornada
-- antes de autorizar, filial que desligou a nota, recusa que o reenvio do
-- mesmo `ref` nao conserta): sem ela, a rejeitada seguraria a conta para
-- sempre e ficaria pendente na lista do dia e no alerta de recusa.
CREATE UNIQUE INDEX "FiscalDocument_one_open_per_bill"
  ON "FiscalDocument"("tenantId", "branchId", "billId")
  WHERE "status" IN ('PENDING', 'PROCESSING', 'AUTHORIZED', 'CONTINGENCY', 'REJECTED');

-- A lista de notas do dia e o historico da conta.
CREATE INDEX "FiscalDocument_tenantId_branchId_createdAt_idx"
  ON "FiscalDocument"("tenantId", "branchId", "createdAt");
CREATE INDEX "FiscalDocument_tenantId_branchId_billId_idx"
  ON "FiscalDocument"("tenantId", "branchId", "billId");

ALTER TABLE "FiscalDocument"
  ADD CONSTRAINT "FiscalDocument_branch_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "FiscalDocument"
  VALIDATE CONSTRAINT "FiscalDocument_branch_scope_fkey";

-- A conta e da mesma filial e do mesmo tenant. RESTRICT: a conta com nota
-- nao some (5 anos de guarda).
ALTER TABLE "FiscalDocument"
  ADD CONSTRAINT "FiscalDocument_bill_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "billId")
  REFERENCES "Bill"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "FiscalDocument"
  VALIDATE CONSTRAINT "FiscalDocument_bill_scope_fkey";

-- O FORMATO do que o servico grava:
--   - provedor por FORMA (palavra em maiusculas), nao por lista: a lista
--     fechada (hoje so a Focus, D2) mora no vocabulario TS, com spec. Se a
--     Focus falhar na prova do fim e o emissor trocar (D2, riscos), a troca e
--     de codigo, sem DROP CONSTRAINT; `ref` opaco de 8 a 64;
--   - ambiente da SEFAZ copiado do emitente NA HORA da emissao;
--   - serie 0 a 999 e numero 1 a 999.999.999 (leiaute);
--   - chave de 44 posicoes: UF e AAMM (6 digitos), CNPJ do emitente (12
--     posicoes de digito ou letra e 2 digitos, o CNPJ alfanumerico), modelo
--     65 (NFC-e) e 22 digitos (serie, numero, tipo de emissao, codigo e
--     digito);
--   - protocolo de autorizacao de 15 digitos;
--   - dinheiro em centavos inteiros, nunca negativo;
--   - destinatario: CPF (11 digitos) ou CNPJ (alfanumerico), sem mascara;
--   - indPres da NFC-e: 1 presencial, 4 entrega em domicilio (delivery), 5
--     presencial fora do estabelecimento;
--   - XML so em caminho PRIVADO, na forma EXATA que `buildFiscalXmlKey`
--     gera, derivada das proprias colunas:
--     `fiscal-xml/<tenant>/<filial>/20AA/MM/<chave>-nfce.xml` (ou
--     `-cancelamento.xml`), com AAMM tirado da chave de acesso. Nao cabe
--     `..`, nem a pasta de outro tenant ou de outra filial, nem o XML de
--     outra nota; sem chave de acesso nao ha XML. Vem com o SHA-256 que o
--     armazenamento calculou; a chave e o hash andam juntos;
--   - DANFE so por https (servido pela Focus). O QR Code e o que a SEFAZ da
--     UF define e vem do XML autorizado (`infNFeSupl/qrCode`), sem reescrita:
--     varias UFs (PR, BA, MT, PE, AM, AL, AC...) publicam a URL em http,
--     entao o QR aceita http ou https e nenhum outro esquema.
ALTER TABLE "FiscalDocument"
  ADD CONSTRAINT "FiscalDocument_shape_check" CHECK (
    "issuerProvider" ~ '^[A-Z][A-Z0-9_]{2,31}$'
    AND "providerRef" ~ '^[A-Za-z0-9_-]{8,64}$'
    AND "sefazEnvironment" IN ('HOMOLOGACAO', 'PRODUCAO')
    AND ("series" IS NULL OR "series" BETWEEN 0 AND 999)
    AND ("number" IS NULL OR "number" BETWEEN 1 AND 999999999)
    AND ("accessKey" IS NULL OR "accessKey" ~ '^[0-9]{6}[0-9A-Z]{12}[0-9]{2}65[0-9]{22}$')
    AND ("authorizationProtocol" IS NULL OR "authorizationProtocol" ~ '^[0-9]{15}$')
    AND "totalCents" >= 0
    AND ("recipientTaxId" IS NULL OR "recipientTaxId" ~ '^([0-9]{11}|[0-9A-Z]{12}[0-9]{2})$')
    AND "presenceIndicator" IN (1, 4, 5)
    AND ("statusCode" IS NULL OR "statusCode" ~ '^[A-Za-z0-9_.-]{1,64}$')
    AND ("statusMessage" IS NULL OR char_length(btrim("statusMessage")) >= 1)
    AND ("xmlStorageKey" IS NULL OR (
      "accessKey" IS NOT NULL
      AND "xmlStorageKey" = 'fiscal-xml/' || "tenantId" || '/' || "branchId"
        || '/20' || substr("accessKey", 3, 2) || '/' || substr("accessKey", 5, 2)
        || '/' || "accessKey" || '-nfce.xml'
    ))
    AND ("xmlSha256" IS NULL OR "xmlSha256" ~ '^[0-9a-f]{64}$')
    AND (("xmlStorageKey" IS NULL) = ("xmlSha256" IS NULL))
    AND ("cancellationXmlStorageKey" IS NULL OR (
      "accessKey" IS NOT NULL
      AND "cancellationXmlStorageKey" = 'fiscal-xml/' || "tenantId" || '/' || "branchId"
        || '/20' || substr("accessKey", 3, 2) || '/' || substr("accessKey", 5, 2)
        || '/' || "accessKey" || '-cancelamento.xml'
    ))
    AND ("cancellationXmlSha256" IS NULL OR "cancellationXmlSha256" ~ '^[0-9a-f]{64}$')
    AND (("cancellationXmlStorageKey" IS NULL) = ("cancellationXmlSha256" IS NULL))
    AND ("danfeUrl" IS NULL OR "danfeUrl" ~ '^https://[^[:space:]]+$')
    AND ("qrCodeUrl" IS NULL OR "qrCodeUrl" ~ '^https?://[^[:space:]]+$')
  ) NOT VALID;
ALTER TABLE "FiscalDocument"
  VALIDATE CONSTRAINT "FiscalDocument_shape_check";

-- A SITUACAO e o que ela exige:
--   PENDING      criada, ainda nao enviada;
--   PROCESSING   enviada, sem resposta final;
--   AUTHORIZED   chave, protocolo, serie, numero, hora da autorizacao e prazo
--                de cancelamento (depois da autorizacao), sem cancelamento;
--   CONTINGENCY  emitida fora do ar da SEFAZ: ja tem chave, serie e numero,
--                e o protocolo chega na efetivacao;
--   REJECTED     recusada (o codigo da recusa e obrigatorio);
--   DENIED       denegada (idem);
--   CANCELLED    autorizada antes, cancelada com a hora e a justificativa de
--                15 a 255 caracteres que a SEFAZ exige;
--   DISCARDED    a rejeitada abandonada (REJECTED -> DISCARDED, com motivo e
--                ator no diario): guarda o codigo da recusa e nunca foi
--                autorizada (sem protocolo nem hora da autorizacao), porque
--                a recusa nao gasta o numero. Terminal, libera a conta.
-- O cancelamento e a justificativa so existem na nota cancelada. Quando a
-- chave, a serie e o numero estao gravados, a serie e o numero sao os da
-- propria chave.
ALTER TABLE "FiscalDocument"
  ADD CONSTRAINT "FiscalDocument_status_check" CHECK (
    "status" IN ('PENDING', 'PROCESSING', 'AUTHORIZED', 'CONTINGENCY', 'REJECTED', 'DENIED', 'CANCELLED', 'DISCARDED')
    AND ("status" <> 'AUTHORIZED' OR (
      "accessKey" IS NOT NULL
      AND "authorizationProtocol" IS NOT NULL
      AND "series" IS NOT NULL
      AND "number" IS NOT NULL
      AND "authorizedAt" IS NOT NULL
      AND "cancellableUntil" IS NOT NULL
      AND "cancellableUntil" > "authorizedAt"
    ))
    AND ("status" <> 'CONTINGENCY' OR (
      "accessKey" IS NOT NULL
      AND "series" IS NOT NULL
      AND "number" IS NOT NULL
    ))
    AND ("status" NOT IN ('REJECTED', 'DENIED', 'DISCARDED') OR "statusCode" IS NOT NULL)
    AND ("status" <> 'DISCARDED' OR (
      "authorizationProtocol" IS NULL
      AND "authorizedAt" IS NULL
    ))
    AND ("status" <> 'CANCELLED' OR (
      "accessKey" IS NOT NULL
      AND "authorizationProtocol" IS NOT NULL
      AND "authorizedAt" IS NOT NULL
      AND "cancelledAt" IS NOT NULL
      AND "cancelReason" IS NOT NULL
    ))
    AND (("cancelledAt" IS NULL AND "cancelReason" IS NULL) OR "status" = 'CANCELLED')
    AND ("cancelReason" IS NULL OR char_length(btrim("cancelReason")) BETWEEN 15 AND 255)
    AND ("cancelledAt" IS NULL OR "authorizedAt" IS NULL OR "cancelledAt" >= "authorizedAt")
    AND ("accessKey" IS NULL OR "series" IS NULL OR "number" IS NULL OR (
      substr("accessKey", 23, 3) = lpad("series"::text, 3, '0')
      AND substr("accessKey", 26, 9) = lpad("number"::text, 9, '0')
    ))
  ) NOT VALID;
ALTER TABLE "FiscalDocument"
  VALIDATE CONSTRAINT "FiscalDocument_status_check";

-- ---------------------------------------------------------------------------
-- 2. As tentativas
-- ---------------------------------------------------------------------------
CREATE TABLE "FiscalDocumentAttempt" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "billId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "idempotencyKey" VARCHAR(128) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requestedBy" VARCHAR(64),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "httpStatus" INTEGER,
    "outcomeCode" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FiscalDocumentAttempt_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FiscalDocumentAttempt_tenantId_branchId_id_key"
  ON "FiscalDocumentAttempt"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "FiscalDocumentAttempt_tenantId_branchId_id_documentId_key"
  ON "FiscalDocumentAttempt"("tenantId", "branchId", "id", "documentId");

-- A CHAVE IDEMPOTENTE POR CONTA: o fechamento da conta e o despacho do
-- delivery que disparam juntos chegam na MESMA chave e viram uma tentativa so.
CREATE UNIQUE INDEX "FiscalDocumentAttempt_tenantId_branchId_idempotencyKey_key"
  ON "FiscalDocumentAttempt"("tenantId", "branchId", "idempotencyKey");

-- UMA TENTATIVA VIVA POR CONTA. Emitir e cancelar a mesma conta ao mesmo
-- tempo, ou duas emissoes paralelas, perdem aqui, antes de qualquer chamada
-- ao provedor.
CREATE UNIQUE INDEX "FiscalDocumentAttempt_one_live_per_bill"
  ON "FiscalDocumentAttempt"("tenantId", "branchId", "billId")
  WHERE "status" IN ('PENDING', 'SENDING');

CREATE INDEX "FiscalDocumentAttempt_tenantId_branchId_documentId_createdAt_idx"
  ON "FiscalDocumentAttempt"("tenantId", "branchId", "documentId", "createdAt");

-- A tentativa e da nota E da conta da nota: a FK composta leva a conta, entao
-- uma tentativa nunca fica presa a uma conta e aponta para a nota de outra.
ALTER TABLE "FiscalDocumentAttempt"
  ADD CONSTRAINT "FiscalDocumentAttempt_document_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "documentId", "billId")
  REFERENCES "FiscalDocument"("tenantId", "branchId", "id", "billId")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "FiscalDocumentAttempt"
  VALIDATE CONSTRAINT "FiscalDocumentAttempt_document_scope_fkey";

-- A chave nao e texto livre: e `nfce-issue:<conta>:<n>` ou
-- `nfce-cancel:<conta>:<n>`, derivada das proprias colunas. Assim a mesma
-- chave nunca serve a duas contas, e a idempotencia e por conta por
-- construcao. Terminada (SUCCEEDED/FAILED) tem a hora do fim; viva nao tem.
ALTER TABLE "FiscalDocumentAttempt"
  ADD CONSTRAINT "FiscalDocumentAttempt_shape_check" CHECK (
    "kind" IN ('ISSUE', 'CANCEL')
    AND "sequence" BETWEEN 1 AND 100
    AND "idempotencyKey" = 'nfce-' || lower("kind") || ':' || "billId" || ':' || "sequence"::text
    AND "status" IN ('PENDING', 'SENDING', 'SUCCEEDED', 'FAILED')
    AND ("status" <> 'SENDING' OR "startedAt" IS NOT NULL)
    AND (("finishedAt" IS NULL) = ("status" IN ('PENDING', 'SENDING')))
    AND ("finishedAt" IS NULL OR "startedAt" IS NULL OR "finishedAt" >= "startedAt")
    AND ("requestedBy" IS NULL OR char_length("requestedBy") BETWEEN 1 AND 64)
    AND ("httpStatus" IS NULL OR "httpStatus" BETWEEN 100 AND 599)
    AND ("outcomeCode" IS NULL OR "outcomeCode" ~ '^[A-Za-z0-9_.-]{1,64}$')
  ) NOT VALID;
ALTER TABLE "FiscalDocumentAttempt"
  VALIDATE CONSTRAINT "FiscalDocumentAttempt_shape_check";

-- ---------------------------------------------------------------------------
-- 3. O diario da nota
-- ---------------------------------------------------------------------------
-- So de acrescimo POR CONTRATO DO SERVICO: o repositorio so tem
-- `appendEvent`, sem update nem delete. O banco nao ganha gatilho de
-- imutabilidade aqui (a migracao nao cria funcao nem gatilho); a guarda de 5
-- anos e o RESTRICT das FKs seguram a linha.
CREATE TABLE "FiscalDocumentEvent" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "attemptId" TEXT,
    "type" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT,
    "actorId" VARCHAR(64),
    "detail" JSONB,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FiscalDocumentEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "FiscalDocumentEvent_tenantId_branchId_documentId_occurredAt_idx"
  ON "FiscalDocumentEvent"("tenantId", "branchId", "documentId", "occurredAt");

ALTER TABLE "FiscalDocumentEvent"
  ADD CONSTRAINT "FiscalDocumentEvent_document_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "documentId")
  REFERENCES "FiscalDocument"("tenantId", "branchId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "FiscalDocumentEvent"
  VALIDATE CONSTRAINT "FiscalDocumentEvent_document_scope_fkey";

-- O evento que cita uma tentativa cita uma tentativa DA MESMA nota.
ALTER TABLE "FiscalDocumentEvent"
  ADD CONSTRAINT "FiscalDocumentEvent_attempt_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "attemptId", "documentId")
  REFERENCES "FiscalDocumentAttempt"("tenantId", "branchId", "id", "documentId")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "FiscalDocumentEvent"
  VALIDATE CONSTRAINT "FiscalDocumentEvent_attempt_scope_fkey";

-- O vocabulario do diario. `detail` e um objeto pequeno (codigos e valores),
-- nunca o XML nem o CPF.
ALTER TABLE "FiscalDocumentEvent"
  ADD CONSTRAINT "FiscalDocumentEvent_shape_check" CHECK (
    "type" IN (
      'CREATED', 'SUBMITTED', 'AUTHORIZED', 'REJECTED', 'DENIED', 'DISCARDED',
      'CONTINGENCY_ISSUED', 'CONTINGENCY_CONFIRMED', 'CANCEL_REQUESTED',
      'CANCELLED', 'CANCEL_REJECTED', 'XML_STORED', 'DANFE_SENT', 'RECONCILED'
    )
    AND ("fromStatus" IS NULL OR "fromStatus" IN ('PENDING', 'PROCESSING', 'AUTHORIZED', 'CONTINGENCY', 'REJECTED', 'DENIED', 'CANCELLED', 'DISCARDED'))
    AND ("toStatus" IS NULL OR "toStatus" IN ('PENDING', 'PROCESSING', 'AUTHORIZED', 'CONTINGENCY', 'REJECTED', 'DENIED', 'CANCELLED', 'DISCARDED'))
    AND ("actorId" IS NULL OR char_length("actorId") BETWEEN 1 AND 64)
    AND ("detail" IS NULL OR (jsonb_typeof("detail") = 'object' AND octet_length("detail"::text) <= 4096))
  ) NOT VALID;
ALTER TABLE "FiscalDocumentEvent"
  VALIDATE CONSTRAINT "FiscalDocumentEvent_shape_check";

COMMIT;
