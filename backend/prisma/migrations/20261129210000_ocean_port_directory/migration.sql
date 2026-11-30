CREATE TABLE "OceanPort" (
    "portCode" TEXT NOT NULL,
    "portNameEn" TEXT NOT NULL,
    "portName" TEXT,
    "countryCd" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "OceanPort_pkey" PRIMARY KEY ("portCode")
);
