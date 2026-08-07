-- MAIL-001 (follow-up de review): fencing de reivindicacao do journal.
-- Migracao ADITIVA: uma coluna nova com default, nenhum dado existente muda.
--
-- Sem cerca, o reclaim de PENDING orfao tinha uma janela: o processo original
-- (send pendurado) podia finalizar DEPOIS que um retry reivindicou a mesma
-- linha, sobrescrevendo o desfecho do vencedor — inclusive FAILED por cima de
-- SENT, que so nao corrompia o journal porque o CHECK de shape explodia.
--
-- "claimEpoch" e o fencing token: todo reclaim incrementa a epoca, e o
-- finalize do MailService so grava quando {id, claimEpoch, status=PENDING}
-- ainda conferem. Processo que perdeu a reivindicacao escreve NADA.
ALTER TABLE "EmailDeliveryAttempt"
  ADD COLUMN "claimEpoch" INTEGER NOT NULL DEFAULT 0;
