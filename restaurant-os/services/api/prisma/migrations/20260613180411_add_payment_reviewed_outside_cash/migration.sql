-- AlterTable
ALTER TABLE "ExternalPaymentRecord" ADD COLUMN     "reviewedOutsideCashAt" TIMESTAMP(3),
ADD COLUMN     "reviewedOutsideCashBy" TEXT;
