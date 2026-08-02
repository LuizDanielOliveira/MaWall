-- CreateEnum
CREATE TYPE "OperationalView" AS ENUM ('FULL', 'STREET');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "operationalView" "OperationalView" NOT NULL DEFAULT 'FULL';
