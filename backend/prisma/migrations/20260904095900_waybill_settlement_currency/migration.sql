-- AlterTable
ALTER TABLE "Waybill" ADD COLUMN     "phpRate" DECIMAL(10,4),
ADD COLUMN     "rawReceivableAmount" DECIMAL(12,2),
ADD COLUMN     "settlementCurrency" "CurrencyType" NOT NULL DEFAULT 'CNY',
ADD COLUMN     "usdRate" DECIMAL(10,4);

