-- NOTA FISCAL (NFC-e), PASSO F3: O endToEndId DO PIX NA COBRANCA (16/10/2026).
--
-- Na NFC-e, o Pix do QR dinamico (`tPag` 17) leva o grupo de cartao, e a
-- autorizacao dele e o endToEndId da transacao (NT 2023.004; fatos externos
-- E4). Ate aqui nenhum trilho guardava esse identificador: a nota do Pix saia
-- como pagamento nao integrado (`tipo_integracao` 2), certa, mas sem a prova
-- que a SEFAZ cruza com o PSP. A coluna nova mora na propria cobranca de Pix
-- (`PaymentCharge`, trilho PIX), ao lado do codigo de autorizacao do cartao.
--
-- Aditivo e reversivel: uma coluna NULA, sem DEFAULT, sem escrita de dado,
-- sem funcao nem gatilho. As linhas historicas ficam nulas de proposito (o
-- identificador nao foi lido na hora, e inventar seria pior). A forma e
-- conferida na porta do banco: "E", o ISPB (8 digitos), data e hora (12
-- digitos) e 11 alfanumericos, e so na cobranca de Pix. Volta por DROP.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE "PaymentCharge" ADD COLUMN "pixEndToEndId" VARCHAR(32);

ALTER TABLE "PaymentCharge"
  ADD CONSTRAINT "PaymentCharge_pix_end_to_end_shape_check" CHECK (
    "pixEndToEndId" IS NULL
    OR (
      "rail" = 'PIX'
      AND "pixEndToEndId" ~ '^E[0-9]{8}[0-9]{12}[A-Za-z0-9]{11}$'
    )
  ) NOT VALID;
ALTER TABLE "PaymentCharge"
  VALIDATE CONSTRAINT "PaymentCharge_pix_end_to_end_shape_check";

COMMIT;
