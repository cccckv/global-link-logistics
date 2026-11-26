-- CreateEnum
CREATE TYPE "ContainerReturnStatus" AS ENUM ('UNFINISHED', 'PENDING', 'RETURNING', 'COMPLETED');

-- AlterTable
ALTER TABLE "ContainerMaster" ADD COLUMN     "actualReturnDate" TIMESTAMP(3),
ADD COLUMN     "destArrivedDate" TIMESTAMP(3),
ADD COLUMN     "driverName" TEXT,
ADD COLUMN     "driverPhone" TEXT,
ADD COLUMN     "extraChargeProofUrl" TEXT,
ADD COLUMN     "extraChargeReason" TEXT,
ADD COLUMN     "hasExtraCharge" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "returnAppointmentDate" TIMESTAMP(3),
ADD COLUMN     "returnStatus" "ContainerReturnStatus" NOT NULL DEFAULT 'UNFINISHED',
ADD COLUMN     "truckPlateNo" TEXT,
ADD COLUMN     "truckingDate" TIMESTAMP(3);

