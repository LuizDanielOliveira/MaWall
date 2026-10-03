-- Onda R1 da Loja App v5 (02/10/2026). SO ADITIVA: tres colunas novas com
-- default ou nulas e dois CHECKs novos, validados na mesma migration. Nenhuma
-- coluna existente muda de tipo, nenhum dado e reescrito, nenhuma constraint
-- e removida.
--
-- 1. O PONTO FOCAL DA CAPA (0-100 em X e Y, centro por padrao): a loja usa
--    como `object-position` e o painel o arrasta sobre a foto. 50/50 e o
--    mesmo enquadramento que toda capa ja tem hoje.
ALTER TABLE "BranchSettings"
 ADD COLUMN "publicStoreCoverFocalX" INTEGER NOT NULL DEFAULT 50,
 ADD COLUMN "publicStoreCoverFocalY" INTEGER NOT NULL DEFAULT 50;
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_cover_focal_range_check"
CHECK ("publicStoreCoverFocalX" BETWEEN 0 AND 100 AND "publicStoreCoverFocalY" BETWEEN 0 AND 100) NOT VALID;
ALTER TABLE "BranchSettings" VALIDATE CONSTRAINT "BranchSettings_cover_focal_range_check";

-- 2. O LINK DE "REDEFINIR ACESSO" EMITIDO PELA EQUIPE (X9). Mesmo token de
--    256 bits, mesma finalidade PASSWORD_RESET e mesmo consumo de uso unico;
--    a coluna so diz que quem o emitiu foi a equipe da loja (que conferiu a
--    pessoa) e nao o e-mail confirmado — e e isso que dispensa o e-mail na
--    troca. So PASSWORD_RESET pode ser emitido pela equipe.
ALTER TABLE "StoreCustomerAuthToken" ADD COLUMN "staffIssued" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StoreCustomerAuthToken" ADD CONSTRAINT "StoreCustomerAuthToken_staff_issued_kind_check"
CHECK (NOT "staffIssued" OR "kind" = 'PASSWORD_RESET') NOT VALID;
ALTER TABLE "StoreCustomerAuthToken" VALIDATE CONSTRAINT "StoreCustomerAuthToken_staff_issued_kind_check";

-- 3. O AVISO DE INATIVIDADE (aviso de privacidade 2026-10-02): a conta com
--    senha parada ha 24 meses e apagada; quem tem e-mail confirmado recebe UM
--    aviso antes. A coluna guarda quando o aviso saiu, para nao repetir no
--    mesmo ciclo de inatividade.
ALTER TABLE "StoreCustomerAccount" ADD COLUMN "inactivityNoticeSentAt" TIMESTAMP(3);
