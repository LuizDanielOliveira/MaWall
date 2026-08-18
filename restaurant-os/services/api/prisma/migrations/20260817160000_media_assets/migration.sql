-- A IMAGEM ENVIADA, em vez do endereco colado a mao.
--
-- Ate aqui logo, capa e foto de produto eram campos de TEXTO onde o dono colava
-- uma URL de outro lugar da internet: sem validacao de esquema, sem garantia de
-- que o endereco continuaria existindo amanha, e sem nenhuma forma de o sistema
-- saber o tamanho do que a tela do cliente ia baixar.
--
-- Aditiva por inteiro: tipo novo e tabela nova, nenhuma coluna existente
-- alterada ou removida. Os campos de URL colada continuam intactos e continuam
-- funcionando — esta migracao nao os substitui, so abre a alternativa. Um
-- deploy que rode isto e volte atras nao deixa residuo em nada que ja servia.
CREATE TYPE "MediaAssetKind" AS ENUM ('STORE_LOGO', 'STORE_COVER', 'PRODUCT_PHOTO');

CREATE TABLE "MediaAsset" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "kind" "MediaAssetKind" NOT NULL,
    -- Sempre `tenants/<tenantId>/branches/<branchId>/...`. O prefixo e a unica
    -- coisa que separa a logo de uma loja da logo de outra dentro do bucket.
    "storageKey" TEXT NOT NULL,
    -- Endereco https de leitura, GRAVADO e nao derivado: trocar o dominio
    -- publico depois nao pode apagar a imagem que ja esta no ar.
    "publicUrl" TEXT NOT NULL,
    -- Tipo e tamanho REAIS do objeto gravado, lidos do armazenamento no
    -- confirm — nunca o que o cliente declarou ao pedir a URL assinada.
    "contentType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    -- Ponto focal em 0..1: mantem o prato dentro do corte quando a mesma foto
    -- aparece quadrada na lista e panoramica na capa.
    "focalX" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    "focalY" DOUBLE PRECISION NOT NULL DEFAULT 0.5,
    -- ETag do objeto (md5 hex num PUT simples).
    "checksum" TEXT,
    "uploadedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaAsset_pkey" PRIMARY KEY ("id")
);

-- Unico: confirmar duas vezes a mesma chave devolve a linha existente em vez
-- de duplicar a imagem. O sufixo aleatorio da chave torna a colisao entre
-- inquilinos impossivel na pratica, e este indice a torna impossivel de gravar.
CREATE UNIQUE INDEX "MediaAsset_storageKey_key" ON "MediaAsset"("storageKey");

-- Cobre a pergunta quente da tela: as imagens DESTE uso, nesta filial, mais
-- recentes primeiro. Comeca por (tenantId, branchId) como todo modelo com
-- escopo de filial neste schema.
CREATE INDEX "MediaAsset_tenantId_branchId_kind_createdAt_idx" ON "MediaAsset"("tenantId", "branchId", "kind", "createdAt");

-- Alimenta a retencao: varrer imagem orfa antiga sem escanear a tabela.
CREATE INDEX "MediaAsset_createdAt_idx" ON "MediaAsset"("createdAt");
