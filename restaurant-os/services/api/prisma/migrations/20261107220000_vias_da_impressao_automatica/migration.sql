-- Vias da impressao automatica (07/11/2026). Quantas comandas e quantas vias
-- do entregador saem quando a comanda e impressa sozinha. 1 e 1 e o que
-- sempre saiu; a via do entregador aceita 0 (sem via).
ALTER TABLE "BranchSettings" ADD COLUMN "autoPrintTicketCopies" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "BranchSettings" ADD COLUMN "autoPrintCourierCopies" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_autoPrintTicketCopies_check"
  CHECK ("autoPrintTicketCopies" BETWEEN 1 AND 5);
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_autoPrintCourierCopies_check"
  CHECK ("autoPrintCourierCopies" BETWEEN 0 AND 5);
