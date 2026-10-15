-- NOTA FISCAL (NFC-e), PASSO F1: O CADASTRO FISCAL (16/10/2026).
--
-- Tres tabelas NOVAS, e nenhuma coluna nova em Branch, Category ou Product, de
-- proposito: um UPDATE de Product dispara o gatilho de reconciliacao do iFood;
-- coluna nova em modelo lido pelos workers pede barreira no preflight do
-- schema; e a API anterior recusa campo desconhecido com 400. Tabela nova nao
-- toca nenhum leitor de hoje.
--
--   BranchFiscalProfile  1:1 com a filial: o emitente da nota (CNPJ, IE,
--                        regime, endereco com codigo IBGE), a serie, o
--                        ambiente da SEFAZ, a empresa na Focus NFe, a validade
--                        e a impressao digital do certificado (NUNCA o arquivo
--                        nem a senha) e a regra das linhas sem produto.
--   CategoryFiscalCode   1:1 com a categoria: os codigos que o contador
--                        confirma uma vez por categoria (D7).
--   ProductFiscalCode    1:1 com o produto: a excecao. Coluna nula herda da
--                        categoria, campo a campo.
--
-- A NOTA E OPCIONAL. A filial opera sem nenhuma destas linhas, e as colunas do
-- emitente nascem nulas para que o cadastro seja salvo aos poucos. O que as
-- torna obrigatorias e LIGAR a nota: `issuanceEnabledAt` so pode existir com o
-- emitente completo (BranchFiscalProfile_enabled_check), e so o assistente do
-- passo F6 grava essa coluna, dentro do teto global `NFCE_ISSUANCE_*` (D9).
--
-- O MaWall NAO calcula imposto, e a Focus tambem nao: os codigos sao os que o
-- contador manda. As CHECKs abaixo conferem FORMATO (o que a SEFAZ recusaria
-- de cara), nunca a escolha tributaria.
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
-- 1. O emitente da filial
-- ---------------------------------------------------------------------------
CREATE TABLE "BranchFiscalProfile" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "cnpj" CHAR(14),
    "stateRegistration" VARCHAR(14),
    "taxRegime" INTEGER,
    "legalName" VARCHAR(60),
    "tradeName" VARCHAR(60),
    "addressStreet" VARCHAR(60),
    "addressNumber" VARCHAR(60),
    "addressComplement" VARCHAR(60),
    "addressDistrict" VARCHAR(60),
    "addressPostalCode" CHAR(8),
    "cityIbgeCode" CHAR(7),
    "cityName" VARCHAR(60),
    "state" CHAR(2),
    "nfceSeries" INTEGER NOT NULL DEFAULT 1,
    "sefazEnvironment" TEXT NOT NULL DEFAULT 'HOMOLOGACAO',
    "issuerProvider" TEXT NOT NULL DEFAULT 'FOCUS_NFE',
    "issuerCompanyRef" VARCHAR(64),
    "certificateValidUntil" TIMESTAMP(3),
    "certificateFingerprint" CHAR(64),
    "issuanceEnabledAt" TIMESTAMP(3),
    "serviceFeeMode" TEXT NOT NULL DEFAULT 'OMIT',
    "deliveryFeeMode" TEXT NOT NULL DEFAULT 'OTHER_EXPENSES',
    "residualLineMode" TEXT NOT NULL DEFAULT 'OTHER_EXPENSES',
    "nonProductLineCodes" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BranchFiscalProfile_pkey" PRIMARY KEY ("id")
);

-- Um emitente por filial.
CREATE UNIQUE INDEX "BranchFiscalProfile_tenantId_branchId_key"
  ON "BranchFiscalProfile"("tenantId", "branchId");

ALTER TABLE "BranchFiscalProfile"
  ADD CONSTRAINT "BranchFiscalProfile_branch_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "BranchFiscalProfile"
  VALIDATE CONSTRAINT "BranchFiscalProfile_branch_scope_fkey";

-- O CNPJ ALFANUMERICO (IN RFB 2.229/2024, CNPJ novo desde julho de 2026): doze
-- posicoes de digito ou letra maiuscula e dois digitos verificadores. O digito
-- e o modulo 11 de sempre, com cada posicao valendo o codigo ASCII menos 48 (o
-- digito vale ele mesmo; "A" vale 17). `(11 - soma % 11) % 11 % 10` e o "resto
-- menor que 2 vira 0, senao 11 menos o resto", sem funcao. O CNPJ so de
-- digitos continua valido pela mesma conta. Catorze caracteres iguais passam no
-- modulo 11 e nao sao CNPJ: recusados a parte.
ALTER TABLE "BranchFiscalProfile"
  ADD CONSTRAINT "BranchFiscalProfile_cnpj_check" CHECK (
    "cnpj" IS NULL OR (
      "cnpj" ~ '^[0-9A-Z]{12}[0-9]{2}$'
      AND "cnpj" !~ '^(.)\1{13}$'
      AND (11 - (
          (ascii(substr("cnpj", 1, 1)) - 48) * 5 + (ascii(substr("cnpj", 2, 1)) - 48) * 4
        + (ascii(substr("cnpj", 3, 1)) - 48) * 3 + (ascii(substr("cnpj", 4, 1)) - 48) * 2
        + (ascii(substr("cnpj", 5, 1)) - 48) * 9 + (ascii(substr("cnpj", 6, 1)) - 48) * 8
        + (ascii(substr("cnpj", 7, 1)) - 48) * 7 + (ascii(substr("cnpj", 8, 1)) - 48) * 6
        + (ascii(substr("cnpj", 9, 1)) - 48) * 5 + (ascii(substr("cnpj", 10, 1)) - 48) * 4
        + (ascii(substr("cnpj", 11, 1)) - 48) * 3 + (ascii(substr("cnpj", 12, 1)) - 48) * 2
      ) % 11) % 11 % 10 = ascii(substr("cnpj", 13, 1)) - 48
      AND (11 - (
          (ascii(substr("cnpj", 1, 1)) - 48) * 6 + (ascii(substr("cnpj", 2, 1)) - 48) * 5
        + (ascii(substr("cnpj", 3, 1)) - 48) * 4 + (ascii(substr("cnpj", 4, 1)) - 48) * 3
        + (ascii(substr("cnpj", 5, 1)) - 48) * 2 + (ascii(substr("cnpj", 6, 1)) - 48) * 9
        + (ascii(substr("cnpj", 7, 1)) - 48) * 8 + (ascii(substr("cnpj", 8, 1)) - 48) * 7
        + (ascii(substr("cnpj", 9, 1)) - 48) * 6 + (ascii(substr("cnpj", 10, 1)) - 48) * 5
        + (ascii(substr("cnpj", 11, 1)) - 48) * 4 + (ascii(substr("cnpj", 12, 1)) - 48) * 3
        + (ascii(substr("cnpj", 13, 1)) - 48) * 2
      ) % 11) % 11 % 10 = ascii(substr("cnpj", 14, 1)) - 48
    )
  ) NOT VALID;
ALTER TABLE "BranchFiscalProfile"
  VALIDATE CONSTRAINT "BranchFiscalProfile_cnpj_check";

-- IE so de digitos (a Focus a recebe como numero; o emitente da NFC-e e
-- contribuinte do ICMS, entao "ISENTO" nao cabe). Regime = CRT: 1 Simples, 2
-- Simples com excesso de sublimite, 3 regime normal, 4 MEI. Razao social com
-- pelo menos 2 caracteres uteis, como o leiaute pede.
ALTER TABLE "BranchFiscalProfile"
  ADD CONSTRAINT "BranchFiscalProfile_identity_check" CHECK (
    ("stateRegistration" IS NULL OR "stateRegistration" ~ '^[0-9]{2,14}$')
    AND ("taxRegime" IS NULL OR "taxRegime" BETWEEN 1 AND 4)
    AND ("legalName" IS NULL OR char_length(btrim("legalName")) >= 2)
    AND ("tradeName" IS NULL OR char_length(btrim("tradeName")) >= 1)
  ) NOT VALID;
ALTER TABLE "BranchFiscalProfile"
  VALIDATE CONSTRAINT "BranchFiscalProfile_identity_check";

-- O endereco estruturado que o leiaute exige (o `Branch.addressLabel` de hoje e
-- texto livre e nao serve). CEP de 8 digitos, codigo IBGE do municipio de 7.
ALTER TABLE "BranchFiscalProfile"
  ADD CONSTRAINT "BranchFiscalProfile_address_check" CHECK (
    ("addressStreet" IS NULL OR char_length(btrim("addressStreet")) >= 2)
    AND ("addressNumber" IS NULL OR char_length(btrim("addressNumber")) >= 1)
    AND ("addressComplement" IS NULL OR char_length(btrim("addressComplement")) >= 1)
    AND ("addressDistrict" IS NULL OR char_length(btrim("addressDistrict")) >= 2)
    AND ("addressPostalCode" IS NULL OR "addressPostalCode" ~ '^[0-9]{8}$')
    AND ("cityIbgeCode" IS NULL OR "cityIbgeCode" ~ '^[0-9]{7}$')
    AND ("cityName" IS NULL OR char_length(btrim("cityName")) >= 2)
    AND ("state" IS NULL OR "state" IN (
      'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA',
      'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'
    ))
  ) NOT VALID;
ALTER TABLE "BranchFiscalProfile"
  VALIDATE CONSTRAINT "BranchFiscalProfile_address_check";

-- O municipio pertence a UF: os dois primeiros digitos do codigo IBGE sao o
-- codigo da UF. Um CEP de Sao Paulo com UF "RJ" seria rejeitado pela SEFAZ na
-- primeira nota; aqui ele e recusado no cadastro.
ALTER TABLE "BranchFiscalProfile"
  ADD CONSTRAINT "BranchFiscalProfile_city_state_check" CHECK (
    "state" IS NULL OR "cityIbgeCode" IS NULL OR substr("cityIbgeCode", 1, 2) = CASE "state"
      WHEN 'RO' THEN '11' WHEN 'AC' THEN '12' WHEN 'AM' THEN '13' WHEN 'RR' THEN '14'
      WHEN 'PA' THEN '15' WHEN 'AP' THEN '16' WHEN 'TO' THEN '17' WHEN 'MA' THEN '21'
      WHEN 'PI' THEN '22' WHEN 'CE' THEN '23' WHEN 'RN' THEN '24' WHEN 'PB' THEN '25'
      WHEN 'PE' THEN '26' WHEN 'AL' THEN '27' WHEN 'SE' THEN '28' WHEN 'BA' THEN '29'
      WHEN 'MG' THEN '31' WHEN 'ES' THEN '32' WHEN 'RJ' THEN '33' WHEN 'SP' THEN '35'
      WHEN 'PR' THEN '41' WHEN 'SC' THEN '42' WHEN 'RS' THEN '43' WHEN 'MS' THEN '50'
      WHEN 'MT' THEN '51' WHEN 'GO' THEN '52' WHEN 'DF' THEN '53'
      ELSE ''
    END
  ) NOT VALID;
ALTER TABLE "BranchFiscalProfile"
  VALIDATE CONSTRAINT "BranchFiscalProfile_city_state_check";

-- Serie da NFC-e: 890 a 999 sao reservadas (nota avulsa e contingencia SCAN).
-- Ambiente nasce em homologacao. Provedor: so a Focus NFe (D2); a referencia
-- da empresa e o id que a API de empresas da Focus devolve.
ALTER TABLE "BranchFiscalProfile"
  ADD CONSTRAINT "BranchFiscalProfile_nfce_check" CHECK (
    "nfceSeries" BETWEEN 0 AND 889
    AND "sefazEnvironment" IN ('HOMOLOGACAO', 'PRODUCAO')
    AND "issuerProvider" = 'FOCUS_NFE'
    AND ("issuerCompanyRef" IS NULL OR "issuerCompanyRef" ~ '^[A-Za-z0-9_-]{1,64}$')
  ) NOT VALID;
ALTER TABLE "BranchFiscalProfile"
  VALIDATE CONSTRAINT "BranchFiscalProfile_nfce_check";

-- Do certificado A1 o MaWall guarda so a validade e o SHA-256 (hex minusculo);
-- os dois vem do mesmo envio e andam juntos.
ALTER TABLE "BranchFiscalProfile"
  ADD CONSTRAINT "BranchFiscalProfile_certificate_check" CHECK (
    ("certificateFingerprint" IS NULL OR "certificateFingerprint" ~ '^[0-9a-f]{64}$')
    AND (("certificateValidUntil" IS NULL) = ("certificateFingerprint" IS NULL))
  ) NOT VALID;
ALTER TABLE "BranchFiscalProfile"
  VALIDATE CONSTRAINT "BranchFiscalProfile_certificate_check";

-- AS LINHAS DA CONTA QUE NAO SAO PRODUTO: a taxa de servico
-- (`Bill.serviceFeeCents`), a taxa de entrega (BillItem sem pedido) e a linha
-- residual do canal ("Outros valores do canal"). Cada uma:
--   OMIT            fica fora da nota (a gorjeta nao e venda de mercadoria);
--   OTHER_EXPENSES  entra como "outras despesas acessorias", rateada nos itens;
--   ITEM            entra como item proprio, com os codigos guardados em
--                   `nonProductLineCodes` sob SERVICE_FEE, DELIVERY_FEE ou
--                   RESIDUAL.
-- Escolha de ITEM sem os codigos daquela linha e recusada.
ALTER TABLE "BranchFiscalProfile"
  ADD CONSTRAINT "BranchFiscalProfile_line_mode_check" CHECK (
    "serviceFeeMode" IN ('OMIT', 'OTHER_EXPENSES', 'ITEM')
    AND "deliveryFeeMode" IN ('OMIT', 'OTHER_EXPENSES', 'ITEM')
    AND "residualLineMode" IN ('OMIT', 'OTHER_EXPENSES', 'ITEM')
    AND ("nonProductLineCodes" IS NULL OR jsonb_typeof("nonProductLineCodes") = 'object')
    AND ("serviceFeeMode" <> 'ITEM'
      OR coalesce(jsonb_typeof("nonProductLineCodes" -> 'SERVICE_FEE'), '') = 'object')
    AND ("deliveryFeeMode" <> 'ITEM'
      OR coalesce(jsonb_typeof("nonProductLineCodes" -> 'DELIVERY_FEE'), '') = 'object')
    AND ("residualLineMode" <> 'ITEM'
      OR coalesce(jsonb_typeof("nonProductLineCodes" -> 'RESIDUAL'), '') = 'object')
  ) NOT VALID;
ALTER TABLE "BranchFiscalProfile"
  VALIDATE CONSTRAINT "BranchFiscalProfile_line_mode_check";

-- LIGAR EXIGE O EMITENTE COMPLETO. Nome fantasia e complemento sao opcionais
-- no leiaute; o resto, e a empresa cadastrada na Focus com certificado, nao.
ALTER TABLE "BranchFiscalProfile"
  ADD CONSTRAINT "BranchFiscalProfile_enabled_check" CHECK (
    "issuanceEnabledAt" IS NULL OR (
      "cnpj" IS NOT NULL
      AND "stateRegistration" IS NOT NULL
      AND "taxRegime" IS NOT NULL
      AND "legalName" IS NOT NULL
      AND "addressStreet" IS NOT NULL
      AND "addressNumber" IS NOT NULL
      AND "addressDistrict" IS NOT NULL
      AND "addressPostalCode" IS NOT NULL
      AND "cityIbgeCode" IS NOT NULL
      AND "cityName" IS NOT NULL
      AND "state" IS NOT NULL
      AND "issuerCompanyRef" IS NOT NULL
      AND "certificateValidUntil" IS NOT NULL
    )
  ) NOT VALID;
ALTER TABLE "BranchFiscalProfile"
  VALIDATE CONSTRAINT "BranchFiscalProfile_enabled_check";

-- ---------------------------------------------------------------------------
-- 2. Os codigos da categoria (D7)
-- ---------------------------------------------------------------------------
CREATE TABLE "CategoryFiscalCode" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "ncm" CHAR(8),
    "cfop" CHAR(4),
    "csosn" CHAR(3),
    "cstIcms" CHAR(2),
    "cest" CHAR(7),
    "origin" INTEGER,
    "unit" VARCHAR(6),
    "cClassTrib" CHAR(6),
    "cstIbsCbs" CHAR(3),
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "confirmedAt" TIMESTAMP(3),
    "confirmedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CategoryFiscalCode_pkey" PRIMARY KEY ("id")
);

-- Uma linha por categoria.
CREATE UNIQUE INDEX "CategoryFiscalCode_tenantId_branchId_categoryId_key"
  ON "CategoryFiscalCode"("tenantId", "branchId", "categoryId");

-- A categoria e da mesma filial e do mesmo tenant (a chave composta nasceu na
-- migracao anterior, 20261016140000). Some com a categoria.
ALTER TABLE "CategoryFiscalCode"
  ADD CONSTRAINT "CategoryFiscalCode_category_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "categoryId")
  REFERENCES "Category"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "CategoryFiscalCode"
  VALIDATE CONSTRAINT "CategoryFiscalCode_category_scope_fkey";

-- O FORMATO DE CADA CODIGO, nunca a escolha: NCM de 8 digitos; CFOP de saida
-- interna (a NFC-e e sempre operacao dentro da UF, entao 5xxx); CSOSN e CST do
-- ICMS nas listas do leiaute; CEST de 7; origem 0 a 8; unidade comercial de
-- ate 6; cClassTrib de 6 e CST do IBS/CBS de 3 (reforma tributaria). Coluna
-- nula = ainda nao informado.
ALTER TABLE "CategoryFiscalCode"
  ADD CONSTRAINT "CategoryFiscalCode_codes_check" CHECK (
    ("ncm" IS NULL OR "ncm" ~ '^[0-9]{8}$')
    AND ("cfop" IS NULL OR "cfop" ~ '^5[0-9]{3}$')
    AND ("csosn" IS NULL OR "csosn" IN ('101', '102', '103', '201', '202', '203', '300', '400', '500', '900'))
    AND ("cstIcms" IS NULL OR "cstIcms" IN ('00', '02', '10', '15', '20', '30', '40', '41', '50', '51', '53', '60', '61', '70', '90'))
    AND ("cest" IS NULL OR "cest" ~ '^[0-9]{7}$')
    AND ("origin" IS NULL OR "origin" BETWEEN 0 AND 8)
    AND ("unit" IS NULL OR "unit" ~ '^[A-Za-z0-9]{1,6}$')
    AND ("cClassTrib" IS NULL OR "cClassTrib" ~ '^[0-9]{6}$')
    AND ("cstIbsCbs" IS NULL OR "cstIbsCbs" ~ '^[0-9]{3}$')
  ) NOT VALID;
ALTER TABLE "CategoryFiscalCode"
  VALIDATE CONSTRAINT "CategoryFiscalCode_codes_check";

-- De onde vieram os codigos: digitados (MANUAL), da tabela de sugestoes do
-- MaWall (SUGGESTED, "a confirmar pelo contador") ou do CSV do contador
-- (CSV_IMPORT). Confirmacao e quando + quem, sempre juntos.
ALTER TABLE "CategoryFiscalCode"
  ADD CONSTRAINT "CategoryFiscalCode_source_check" CHECK (
    "source" IN ('MANUAL', 'SUGGESTED', 'CSV_IMPORT')
    AND (("confirmedAt" IS NULL) = ("confirmedBy" IS NULL))
    AND ("confirmedBy" IS NULL OR char_length("confirmedBy") BETWEEN 1 AND 64)
  ) NOT VALID;
ALTER TABLE "CategoryFiscalCode"
  VALIDATE CONSTRAINT "CategoryFiscalCode_source_check";

-- ---------------------------------------------------------------------------
-- 3. A excecao do produto
-- ---------------------------------------------------------------------------
CREATE TABLE "ProductFiscalCode" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "ncm" CHAR(8),
    "cfop" CHAR(4),
    "csosn" CHAR(3),
    "cstIcms" CHAR(2),
    "cest" CHAR(7),
    "origin" INTEGER,
    "unit" VARCHAR(6),
    "cClassTrib" CHAR(6),
    "cstIbsCbs" CHAR(3),
    "gtin" VARCHAR(14),
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "confirmedAt" TIMESTAMP(3),
    "confirmedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductFiscalCode_pkey" PRIMARY KEY ("id")
);

-- Uma linha por produto.
CREATE UNIQUE INDEX "ProductFiscalCode_tenantId_branchId_productId_key"
  ON "ProductFiscalCode"("tenantId", "branchId", "productId");

ALTER TABLE "ProductFiscalCode"
  ADD CONSTRAINT "ProductFiscalCode_product_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "productId")
  REFERENCES "Product"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "ProductFiscalCode"
  VALIDATE CONSTRAINT "ProductFiscalCode_product_scope_fkey";

-- Os mesmos formatos da categoria, mais o GTIN (8, 12, 13 ou 14 digitos; sem
-- codigo de barras fica nulo, e a nota leva "SEM GTIN").
ALTER TABLE "ProductFiscalCode"
  ADD CONSTRAINT "ProductFiscalCode_codes_check" CHECK (
    ("ncm" IS NULL OR "ncm" ~ '^[0-9]{8}$')
    AND ("cfop" IS NULL OR "cfop" ~ '^5[0-9]{3}$')
    AND ("csosn" IS NULL OR "csosn" IN ('101', '102', '103', '201', '202', '203', '300', '400', '500', '900'))
    AND ("cstIcms" IS NULL OR "cstIcms" IN ('00', '02', '10', '15', '20', '30', '40', '41', '50', '51', '53', '60', '61', '70', '90'))
    AND ("cest" IS NULL OR "cest" ~ '^[0-9]{7}$')
    AND ("origin" IS NULL OR "origin" BETWEEN 0 AND 8)
    AND ("unit" IS NULL OR "unit" ~ '^[A-Za-z0-9]{1,6}$')
    AND ("cClassTrib" IS NULL OR "cClassTrib" ~ '^[0-9]{6}$')
    AND ("cstIbsCbs" IS NULL OR "cstIbsCbs" ~ '^[0-9]{3}$')
    AND ("gtin" IS NULL OR "gtin" ~ '^([0-9]{8}|[0-9]{12,14})$')
  ) NOT VALID;
ALTER TABLE "ProductFiscalCode"
  VALIDATE CONSTRAINT "ProductFiscalCode_codes_check";

ALTER TABLE "ProductFiscalCode"
  ADD CONSTRAINT "ProductFiscalCode_source_check" CHECK (
    "source" IN ('MANUAL', 'SUGGESTED', 'CSV_IMPORT')
    AND (("confirmedAt" IS NULL) = ("confirmedBy" IS NULL))
    AND ("confirmedBy" IS NULL OR char_length("confirmedBy") BETWEEN 1 AND 64)
  ) NOT VALID;
ALTER TABLE "ProductFiscalCode"
  VALIDATE CONSTRAINT "ProductFiscalCode_source_check";

COMMIT;
