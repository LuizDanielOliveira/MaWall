-- Exatamente UM comando SQL neste arquivo. Tabela NOVA.
--
-- A UNICA tabela que a superficie anonima escreve. Um pedido do link nao cria
-- Order, KitchenTicket, Bill nem movimento de estoque: grava intencao, e o
-- aceite autenticado do operador materializa o pedido.
CREATE TABLE "PublicOrderTicket" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "clientRequestId" TEXT NOT NULL,
  "trackingTokenHash" TEXT NOT NULL,
  "status" "PublicOrderTicketStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  "channel" "OrderChannel" NOT NULL,
  "customerName" TEXT NOT NULL,
  "customerPhone" TEXT NOT NULL,
  "customerNote" TEXT,
  "addressLabel" TEXT,
  "addressNumber" TEXT,
  "addressComplement" TEXT,
  "latitude" DOUBLE PRECISION,
  "longitude" DOUBLE PRECISION,
  "distanceMeters" INTEGER,
  "deliveryFeeCents" INTEGER NOT NULL DEFAULT 0,
  "itemsSnapshot" JSONB NOT NULL,
  "subtotalCents" INTEGER NOT NULL,
  "totalCents" INTEGER NOT NULL,
  "menuEtag" TEXT NOT NULL,
  "orderId" TEXT,
  "rejectReason" TEXT,
  "reviewedBy" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "sourceIpHash" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PublicOrderTicket_pkey" PRIMARY KEY ("id")
);
