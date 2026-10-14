CREATE TABLE "ShiftHandoff" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "createdBy" TEXT NOT NULL,
  "receivedBy" TEXT,
  "receivedAt" TIMESTAMP(3),
  "snapshot" JSONB NOT NULL,
  "snapshotHash" TEXT NOT NULL,
  "notes" JSONB NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ShiftHandoff_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "ShiftHandoff" ADD CONSTRAINT "ShiftHandoff_branch_scope_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ShiftHandoff" ADD CONSTRAINT "ShiftHandoff_created_by_scope_fkey" FOREIGN KEY ("tenantId", "createdBy") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShiftHandoff" ADD CONSTRAINT "ShiftHandoff_received_by_scope_fkey" FOREIGN KEY ("tenantId", "receivedBy") REFERENCES "User"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ShiftHandoff" ADD CONSTRAINT "ShiftHandoff_shape_check" CHECK (
    jsonb_typeof("snapshot") = 'object'
    AND jsonb_typeof("notes") = 'array'
    AND jsonb_array_length("notes") <= 6
    AND "snapshotHash" ~ '^[a-f0-9]{64}$'
    AND ("receivedBy" IS NULL) = ("receivedAt" IS NULL)
    AND "expiresAt" > "createdAt"
);
CREATE INDEX "ShiftHandoff_tenantId_branchId_createdAt_id_idx" ON "ShiftHandoff" ("tenantId", "branchId", "createdAt", "id");

-- Explicit validation receipts are required by the repository isolation gate.
ALTER TABLE "ShiftHandoff" VALIDATE CONSTRAINT "ShiftHandoff_branch_scope_fkey";
ALTER TABLE "ShiftHandoff" VALIDATE CONSTRAINT "ShiftHandoff_created_by_scope_fkey";
ALTER TABLE "ShiftHandoff" VALIDATE CONSTRAINT "ShiftHandoff_received_by_scope_fkey";
ALTER TABLE "ShiftHandoff" VALIDATE CONSTRAINT "ShiftHandoff_shape_check";
