-- MONEY-01 correcao: o AJUSTE de caixa e um DELTA, nao um valor bruto.
--
-- `CashMovement_amount_money01_check` nasceu em 20260812044000 exigindo
-- `BETWEEN 1 AND 100000000` para TODO tipo de movimento. So que
-- `CashRegistersService.createMovement` grava `amountCents` NEGATIVO quando o
-- ajuste reduz o esperado (`adjustmentDirection = 'OUT'`), e as duas somas que
-- derivam o esperado da gaveta (`calculateSummary` e
-- `calculateFinancialSnapshot`) SOMAM o ajuste com o proprio sinal. Resultado:
-- a opcao "Reduzir esperado" do dialogo de caixa morre em erro cru do
-- PostgreSQL desde 12/08/2026 — nenhuma prova jamais escreveu um ADJUSTMENT no
-- banco, so a autoridade dele era testada.
--
-- A checagem nova NAO afrouxa a regra: ela e estritamente mais forte.
--   * OPENING / IN / OUT / WITHDRAWAL / CLOSING: continua `BETWEEN 1 AND 1e8`,
--     identico a versao anterior.
--   * ADJUSTMENT: admite o sinal (que e o proprio delta) e passa a PROIBIR o
--     zero explicitamente, exatamente como a versao anterior proibia.
-- Nenhuma linha que a checagem antiga aceitava passa a ser recusada, e nenhuma
-- linha que ela recusava passa a ser aceita fora do ajuste com sinal.
--
-- O NOME e mantido de proposito: o preflight de schema (onda3-schema-preflight)
-- e a contagem de constraints MONEY-01 (money01-regionalization.integration)
-- apontam para este nome, e trocar o nome seria uma mudanca de contrato sem
-- nenhum ganho.
--
-- NOT VALID pelo mesmo motivo da migracao original: um deploy nao pode ser
-- recusado por linha historica. Como a regra nova e superset da antiga em todo
-- tipo, qualquer base ja validada continua conforme.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '10min';

ALTER TABLE "CashMovement"
  DROP CONSTRAINT IF EXISTS "CashMovement_amount_money01_check";

ALTER TABLE "CashMovement"
  ADD CONSTRAINT "CashMovement_amount_money01_check"
    CHECK (
      CASE
        WHEN "type" = 'ADJUSTMENT'
          THEN "amountCents" BETWEEN -100000000 AND 100000000
            AND "amountCents" <> 0
        ELSE "amountCents" BETWEEN 1 AND 100000000
      END
    ) NOT VALID;

COMMIT;
