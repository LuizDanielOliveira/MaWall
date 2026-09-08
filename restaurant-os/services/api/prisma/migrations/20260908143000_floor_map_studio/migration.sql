-- The optional 3D layout is independent of classic FloorMap data and objects.
CREATE TABLE "FloorMapStudio" (
    "floorMapId" TEXT NOT NULL,
    "layout" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "FloorMapStudio_pkey" PRIMARY KEY ("floorMapId")
);

ALTER TABLE "FloorMapStudio" ADD CONSTRAINT "FloorMapStudio_floorMapId_fkey"
    FOREIGN KEY ("floorMapId") REFERENCES "FloorMap"("id") ON DELETE CASCADE ON UPDATE CASCADE;
