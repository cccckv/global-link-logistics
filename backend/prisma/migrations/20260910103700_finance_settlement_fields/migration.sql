-- AlterTable
ALTER TABLE "ContainerFee" ADD COLUMN     "isPaid" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "paidAt" TIMESTAMP(3),
ADD COLUMN     "paidBy" TEXT,
ADD COLUMN     "paymentMethod" TEXT,
ADD COLUMN     "paymentNote" TEXT;

-- AlterTable
ALTER TABLE "Waybill" ADD COLUMN     "freightPaymentMethod" TEXT,
ADD COLUMN     "freightPaymentNote" TEXT,
ADD COLUMN     "freightSettledAt" TIMESTAMP(3),
ADD COLUMN     "freightSettledBy" TEXT,
ADD COLUMN     "isFreightSettled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "WaybillFee" ADD COLUMN     "paidBy" TEXT,
ADD COLUMN     "paymentMethod" TEXT,
ADD COLUMN     "paymentNote" TEXT;

