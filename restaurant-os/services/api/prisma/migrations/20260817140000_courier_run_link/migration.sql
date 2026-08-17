-- A CORRIDA do entregador, aberta por link no celular dele.
--
-- Aditiva por inteiro: tabela nova, nenhuma coluna existente alterada ou
-- removida. Um deploy que rode esta migracao e volte atras nao deixa residuo
-- em nada que ja funcionava.
CREATE TABLE "CourierRunToken" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "courierId" TEXT NOT NULL,
    -- SHA-256 do token opaco; o valor cru so existe no link do motoboy.
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "revokedBy" TEXT,
    "lastLatitude" DOUBLE PRECISION,
    "lastLongitude" DOUBLE PRECISION,
    "lastPositionAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3),
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CourierRunToken_pkey" PRIMARY KEY ("id")
);

-- Unico: o mesmo token nunca abre duas corridas.
CREATE UNIQUE INDEX "CourierRunToken_tokenHash_key" ON "CourierRunToken"("tokenHash");

CREATE INDEX "CourierRunToken_tenantId_branchId_idx" ON "CourierRunToken"("tenantId", "branchId");

-- Cobre a pergunta quente: a corrida VIVA deste entregador.
CREATE INDEX "CourierRunToken_courierId_revokedAt_expiresAt_idx" ON "CourierRunToken"("courierId", "revokedAt", "expiresAt");

ALTER TABLE "CourierRunToken" ADD CONSTRAINT "CourierRunToken_courierId_fkey"
    FOREIGN KEY ("courierId") REFERENCES "Courier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- PONTO do "cheguei". A coluna `arrivedAt` JA EXISTIA e nao e recriada aqui —
-- mas ate agora ela era um MARCADOR: `deliver()` a gravava no mesmo instante
-- que `deliveredAt`, porque nao havia ninguem na porta para reportar. Com o
-- link do entregador ela vira a hora real da chegada, e a diferenca entre as
-- duas passa a medir o TEMPO DE PORTA. Hora sem lugar nao prova chegada.
ALTER TABLE "DeliveryOrder" ADD COLUMN "arrivedLatitude" DOUBLE PRECISION;
ALTER TABLE "DeliveryOrder" ADD COLUMN "arrivedLongitude" DOUBLE PRECISION;

-- A FOTO da prova de entrega, no proprio banco. Ver o comentario do modelo:
-- a esse tamanho (40-120 KB, ja reduzida no aparelho) um bucket externo cobra
-- credencial, custo e um modo de falha novo para resolver o que o Postgres
-- resolve sozinho. Tabela separada para nao engordar a linha que o mapa le.
CREATE TABLE "DeliveryProofPhoto" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "deliveryOrderId" TEXT NOT NULL,
    "bytes" BYTEA NOT NULL,
    "contentType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeliveryProofPhoto_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DeliveryProofPhoto_deliveryOrderId_key" ON "DeliveryProofPhoto"("deliveryOrderId");
CREATE INDEX "DeliveryProofPhoto_tenantId_branchId_idx" ON "DeliveryProofPhoto"("tenantId", "branchId");
CREATE INDEX "DeliveryProofPhoto_createdAt_idx" ON "DeliveryProofPhoto"("createdAt");

ALTER TABLE "DeliveryProofPhoto" ADD CONSTRAINT "DeliveryProofPhoto_deliveryOrderId_fkey"
    FOREIGN KEY ("deliveryOrderId") REFERENCES "DeliveryOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
