-- CreateEnum
CREATE TYPE "AddressType" AS ENUM ('DOMESTIC_SENDER', 'OVERSEAS_RECIPIENT');

-- CreateEnum
CREATE TYPE "ShipmentType" AS ENUM ('SEA_LCL', 'AIR', 'SEA_FCL', 'LAND');

-- CreateEnum
CREATE TYPE "WaybillStatus" AS ENUM ('DRAFT', 'INBOUND', 'LOADED', 'IN_TRANSIT', 'CUSTOMS', 'DISPATCHING', 'DELIVERED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CurrencyType" AS ENUM ('CNY', 'PHP', 'USD');

-- CreateEnum
CREATE TYPE "FeeDirection" AS ENUM ('RECEIVABLE', 'PAYABLE');

-- CreateEnum
CREATE TYPE "AttachmentType" AS ENUM ('PICKUP_SCREENSHOT', 'CUSTOMS_SLIP', 'SIGN_IMAGE', 'BILL_OF_LADING', 'CERT_OF_ORIGIN', 'PAYMENT_PROOF', 'OTHER');

-- CreateEnum
CREATE TYPE "ContainerStatus" AS ENUM ('LOADING', 'SAILING', 'ARRIVED', 'CUSTOMS', 'DISPATCHING', 'COMPLETED');

-- CreateEnum
CREATE TYPE "ContainerFeeSubject" AS ENUM ('BOOKING_FEE', 'PORT_SURCHARGE', 'TRUCKING_FEE', 'CUSTOMS_FEE', 'CLEARANCE_FEE', 'THC_OVERSTAY_FEE', 'DEST_TRUCKING_FEE', 'HOLIDAY_TIP', 'CLIENT_QUOTATION', 'OTHER_FEE');

-- CreateEnum
CREATE TYPE "ChannelCategory" AS ENUM ('SEA_LCL', 'AIR', 'FCL_BOOKING', 'FCL_CUSTOMS', 'FCL_CLEARANCE', 'FCL_TRUCKING');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "UserRoleEnum" ADD VALUE 'SALES';
ALTER TYPE "UserRoleEnum" ADD VALUE 'FINANCE';

-- AlterTable
-- Preserve existing container type values while converting the enum to text.
ALTER TABLE "OrderContainer"
ALTER COLUMN "containerType" TYPE TEXT USING "containerType"::TEXT;

-- AlterTable
ALTER TABLE "User"
ADD COLUMN "shippingMarks" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ALTER COLUMN "phone" SET NOT NULL;

-- DropEnum
DROP TYPE "ContainerType";

-- CreateTable
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "clientCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "company" TEXT,
    "destinationCountry" TEXT,
    "destinationPort" TEXT,
    "defaultWarehouse" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerAddress" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "addressType" "AddressType" NOT NULL DEFAULT 'OVERSEAS_RECIPIENT',
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "company" TEXT,
    "country" TEXT,
    "region" TEXT,
    "address" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerAddress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Waybill" (
    "id" TEXT NOT NULL,
    "waybillNo" TEXT NOT NULL,
    "orderType" "ShipmentType" NOT NULL,
    "status" "WaybillStatus" NOT NULL DEFAULT 'DRAFT',
    "customerId" TEXT,
    "userMark" TEXT NOT NULL,
    "operatorId" TEXT,
    "originWarehouse" TEXT,
    "destinationCountry" TEXT NOT NULL,
    "destinationPort" TEXT,
    "expressNo" TEXT,
    "customsType" TEXT,
    "forwarderChannel" TEXT,
    "voyageNumber" TEXT,
    "airWaybillNo" TEXT,
    "note" TEXT,
    "recipientName" TEXT,
    "recipientPhone" TEXT,
    "recipientCompany" TEXT,
    "recipientAddress" TEXT,
    "recipientRegion" TEXT,
    "overseasName" TEXT,
    "overseasPhone" TEXT,
    "overseasCompany" TEXT,
    "overseasAddress" TEXT,
    "overseasRegion" TEXT,
    "inboundDate" TIMESTAMP(3),
    "loadingDate" TIMESTAMP(3),
    "sailingDate" TIMESTAMP(3),
    "eta" TIMESTAMP(3),
    "clearanceDate" TIMESTAMP(3),
    "signedDate" TIMESTAMP(3),
    "containerId" TEXT,
    "totalPieces" INTEGER NOT NULL DEFAULT 0,
    "totalPayableCbm" DECIMAL(12,4),
    "totalReceivableCbm" DECIMAL(12,4),
    "totalWeightKg" DECIMAL(12,3),
    "receivableAmount" DECIMAL(12,2),
    "payableAmount" DECIMAL(12,2),
    "profitAmount" DECIMAL(12,2),
    "isFixedPrice" BOOLEAN NOT NULL DEFAULT false,
    "fixedPriceAmount" DECIMAL(12,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Waybill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaybillItem" (
    "id" TEXT NOT NULL,
    "waybillId" TEXT NOT NULL,
    "itemIndex" INTEGER NOT NULL DEFAULT 1,
    "trackingNumber" TEXT,
    "productName" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "estimatedQuantity" INTEGER,
    "estimatedLength" DECIMAL(8,2),
    "estimatedWidth" DECIMAL(8,2),
    "estimatedHeight" DECIMAL(8,2),
    "estimatedWeight" DECIMAL(10,3),
    "estimatedVolume" DECIMAL(10,4),
    "length" DECIMAL(8,2),
    "width" DECIMAL(8,2),
    "height" DECIMAL(8,2),
    "payableVolume" DECIMAL(10,4),
    "receivableVolume" DECIMAL(10,4),
    "unitWeight" DECIMAL(10,3),
    "totalWeight" DECIMAL(10,3),
    "receivableCurrency" "CurrencyType" NOT NULL DEFAULT 'CNY',
    "receivableUnitPrice" DECIMAL(10,2),
    "payableCurrency" "CurrencyType" NOT NULL DEFAULT 'CNY',
    "payableUnitPrice" DECIMAL(10,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WaybillItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaybillFee" (
    "id" TEXT NOT NULL,
    "waybillId" TEXT NOT NULL,
    "feeName" TEXT NOT NULL,
    "feeDirection" "FeeDirection" NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "currency" "CurrencyType" NOT NULL DEFAULT 'CNY',
    "exchangeRate" DECIMAL(8,4) NOT NULL DEFAULT 1.0,
    "amountInCny" DECIMAL(10,2) NOT NULL,
    "isPaid" BOOLEAN NOT NULL DEFAULT false,
    "paidAt" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WaybillFee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaybillAttachment" (
    "id" TEXT NOT NULL,
    "waybillId" TEXT NOT NULL,
    "attachmentType" "AttachmentType" NOT NULL DEFAULT 'OTHER',
    "fileUrl" TEXT NOT NULL,
    "fileName" TEXT,
    "fileSize" INTEGER,
    "fileType" TEXT,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WaybillAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContainerMaster" (
    "id" TEXT NOT NULL,
    "containerNo" TEXT NOT NULL,
    "containerType" TEXT,
    "blNumber" TEXT,
    "carrier" TEXT,
    "vesselVoyage" TEXT,
    "mmsi" TEXT,
    "imo" TEXT,
    "originPort" TEXT,
    "destinationPort" TEXT,
    "bookingChannel" TEXT,
    "customsChannel" TEXT,
    "clearanceChannel" TEXT,
    "truckingChannel" TEXT,
    "loadingDate" TIMESTAMP(3),
    "sailingDate" TIMESTAMP(3),
    "eta" TIMESTAMP(3),
    "clearanceDate" TIMESTAMP(3),
    "totalShippingDays" INTEGER,
    "inspectStatus" TEXT,
    "status" "ContainerStatus" NOT NULL DEFAULT 'LOADING',
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContainerMaster_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContainerFee" (
    "id" TEXT NOT NULL,
    "containerId" TEXT NOT NULL,
    "feeSubject" "ContainerFeeSubject" NOT NULL,
    "feeDirection" "FeeDirection" NOT NULL DEFAULT 'PAYABLE',
    "amount" DECIMAL(10,2) NOT NULL,
    "currency" "CurrencyType" NOT NULL DEFAULT 'CNY',
    "exchangeRate" DECIMAL(8,4) NOT NULL DEFAULT 1.0,
    "amountInCny" DECIMAL(10,2) NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContainerFee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContainerAttachment" (
    "id" TEXT NOT NULL,
    "containerId" TEXT NOT NULL,
    "fileUrl" TEXT NOT NULL,
    "fileName" TEXT,
    "fileType" TEXT,
    "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContainerAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ShippingChannel" (
    "id" TEXT NOT NULL,
    "category" "ChannelCategory" NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "contactPerson" TEXT,
    "contactPhone" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShippingChannel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OriginWarehouse" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "shortName" TEXT NOT NULL,
    "contactName" TEXT NOT NULL,
    "contactPhone" TEXT NOT NULL,
    "province" TEXT,
    "city" TEXT,
    "address" TEXT NOT NULL,
    "receivingHours" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OriginWarehouse_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Customer_clientCode_key" ON "Customer"("clientCode");

-- CreateIndex
CREATE INDEX "CustomerAddress_customerId_addressType_isDefault_idx" ON "CustomerAddress"("customerId", "addressType", "isDefault");

-- CreateIndex
CREATE UNIQUE INDEX "Waybill_waybillNo_key" ON "Waybill"("waybillNo");

-- CreateIndex
CREATE INDEX "Waybill_orderType_status_createdAt_idx" ON "Waybill"("orderType", "status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "Waybill_userMark_idx" ON "Waybill"("userMark");

-- CreateIndex
CREATE INDEX "Waybill_containerId_idx" ON "Waybill"("containerId");

-- CreateIndex
CREATE INDEX "WaybillItem_waybillId_idx" ON "WaybillItem"("waybillId");

-- CreateIndex
CREATE INDEX "WaybillItem_trackingNumber_idx" ON "WaybillItem"("trackingNumber");

-- CreateIndex
CREATE INDEX "WaybillFee_waybillId_feeDirection_idx" ON "WaybillFee"("waybillId", "feeDirection");

-- CreateIndex
CREATE INDEX "WaybillAttachment_waybillId_attachmentType_idx" ON "WaybillAttachment"("waybillId", "attachmentType");

-- CreateIndex
CREATE UNIQUE INDEX "ContainerMaster_containerNo_key" ON "ContainerMaster"("containerNo");

-- CreateIndex
CREATE INDEX "ContainerMaster_containerNo_idx" ON "ContainerMaster"("containerNo");

-- CreateIndex
CREATE INDEX "ContainerMaster_status_idx" ON "ContainerMaster"("status");

-- CreateIndex
CREATE INDEX "ContainerFee_containerId_feeSubject_idx" ON "ContainerFee"("containerId", "feeSubject");

-- CreateIndex
CREATE INDEX "ContainerAttachment_containerId_idx" ON "ContainerAttachment"("containerId");

-- CreateIndex
CREATE INDEX "ShippingChannel_category_isActive_idx" ON "ShippingChannel"("category", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "OriginWarehouse_code_key" ON "OriginWarehouse"("code");

-- CreateIndex
CREATE INDEX "OriginWarehouse_isActive_idx" ON "OriginWarehouse"("isActive");

-- AddForeignKey
ALTER TABLE "CustomerAddress" ADD CONSTRAINT "CustomerAddress_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Waybill" ADD CONSTRAINT "Waybill_containerId_fkey" FOREIGN KEY ("containerId") REFERENCES "ContainerMaster"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Waybill" ADD CONSTRAINT "Waybill_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Waybill" ADD CONSTRAINT "Waybill_operatorId_fkey" FOREIGN KEY ("operatorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WaybillItem" ADD CONSTRAINT "WaybillItem_waybillId_fkey" FOREIGN KEY ("waybillId") REFERENCES "Waybill"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WaybillFee" ADD CONSTRAINT "WaybillFee_waybillId_fkey" FOREIGN KEY ("waybillId") REFERENCES "Waybill"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WaybillAttachment" ADD CONSTRAINT "WaybillAttachment_waybillId_fkey" FOREIGN KEY ("waybillId") REFERENCES "Waybill"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContainerFee" ADD CONSTRAINT "ContainerFee_containerId_fkey" FOREIGN KEY ("containerId") REFERENCES "ContainerMaster"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContainerAttachment" ADD CONSTRAINT "ContainerAttachment_containerId_fkey" FOREIGN KEY ("containerId") REFERENCES "ContainerMaster"("id") ON DELETE CASCADE ON UPDATE CASCADE;
