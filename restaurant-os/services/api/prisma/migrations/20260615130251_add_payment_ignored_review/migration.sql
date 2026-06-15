-- AlterTable
ALTER TABLE "ExternalPaymentRecord" ADD COLUMN     "ignoredAt" TIMESTAMP(3),
ADD COLUMN     "ignoredBy" TEXT,
ADD COLUMN     "reviewNote" TEXT;
