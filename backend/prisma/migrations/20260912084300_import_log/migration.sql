-- CreateTable
CREATE TABLE "ImportLog" (
    "id" TEXT NOT NULL,
    "importType" TEXT NOT NULL,
    "fileName" TEXT,
    "totalCount" INTEGER NOT NULL DEFAULT 0,
    "successCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "detailsJson" TEXT,
    "successWaybills" TEXT,
    "operatorId" TEXT,
    "operatorName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ImportLog_importType_createdAt_idx" ON "ImportLog"("importType", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "ImportLog_operatorId_idx" ON "ImportLog"("operatorId");

