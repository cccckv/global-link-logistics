CREATE TABLE "OceanCarrierEntry" (
    "code" TEXT PRIMARY KEY,
    "name" TEXT NOT NULL,
    "nameEn" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "syncedAt" TIMESTAMP(3) NOT NULL
);
