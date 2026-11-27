CREATE TABLE "OceanTrackingSubscription" (
    "id" TEXT PRIMARY KEY,
    "shipmentKey" TEXT NOT NULL UNIQUE,
    "containerId" TEXT,
    "type" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "carrier" TEXT NOT NULL,
    "specified" TEXT,
    "billId" TEXT UNIQUE,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "detail" JSONB,
    "sourceUpdated" TEXT,
    "position" JSONB,
    "positionTime" TEXT,
    "positionChecked" TIMESTAMP(3),
    "reconcileAfter" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "OceanTrackingSubscription_containerId_idx" ON "OceanTrackingSubscription" ("containerId");

CREATE TABLE "OceanTrackingNotice" (
    "key" TEXT PRIMARY KEY,
    "billId" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedAt" TIMESTAMP(3)
);
CREATE INDEX "OceanTrackingNotice_billId_idx" ON "OceanTrackingNotice" ("billId");
