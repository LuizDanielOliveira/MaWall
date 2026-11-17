-- PRONTO PELO TEMPO, passo 2 de 2 (15/11/2026): o relogio da comanda.
--
-- O QUE E. Seis colunas de `KitchenTicket`, todas nulas:
--   - "readyDueAt" e "readyDeadlineAt": o "deve estar pronta" e o prazo da
--     loja, CONGELADOS quando a comanda nasce (`kitchen/ready-clock.ts`). Nulos
--     = fora do relogio (mesa, balcao sem a chave, comanda de antes daqui);
--   - "readyHow": como o pronto foi dado ('KITCHEN', 'TIME_CONFIRMED' ou
--     'EARLY');
--   - "readyById": quem deu o pronto. So o id; o nome e lido de "User" na hora;
--   - "readySnoozedAt" e "readySnoozedFromAt": o +5 min e o valor que o
--     desfazer devolve.
-- Nenhuma linha antiga e reescrita: as colunas nascem nulas, sem padrao, e o
-- ADD COLUMN nulo sem padrao e so catalogo (nao reescreve a tabela).
--
-- A CHECK NASCE NOT VALID, E NAO HA PASSO PARA VALIDAR NESTE CORTE. Toda linha
-- antiga tem as seis colunas nulas e satisfaz a regra; a CHECK NOT VALID ja
-- vale para toda escrita nova. Validar varreria a tabela mais quente da
-- cozinha, e uma validacao que falhasse no deploy deixaria a migracao sem
-- resolver (o `onda3:strict` reprova a partida com `migration.unresolved`). E
-- um ponto de falha a menos.
--
-- POR QUE A REPETICAO DA TRAVA. Um so ALTER (uma so aquisicao da trava, que e
-- ACCESS EXCLUSIVE). Cada tentativa espera no maximo 2 s; sem a trava, desiste
-- (lock_not_available numa subtransacao) e tenta de novo 1 s depois. O KDS
-- pode ficar preso por ate 2 s numa tentativa, nunca por 60 s seguidos. Depois
-- de 20 tentativas a migracao falha INTEIRA, sem nada aplicado: o runbook
-- (docs/runbook-migracao-pronto-pelo-tempo.md) diz como marcar a falha como
-- desfeita e republicar num momento calmo.
--
-- SEM BEGIN/COMMIT EXPLICITOS, DE PROPOSITO (ensaio K9 de 15/11). O `prisma
-- migrate deploy` manda o arquivo inteiro numa consulta so, e o Postgres roda
-- uma consulta com varios comandos como UMA transacao implicita: tudo ou
-- nada, e o SET LOCAL vale ate o fim dela. Com BEGIN explicito, o RAISE do
-- fim abortava o bloco e descartava o COMMIT da mesma consulta; a conexao
-- ficava presa no bloco abortado, o Prisma falhava ao gravar o log da
-- migracao e mostrava "current transaction is aborted" no lugar da mensagem
-- abaixo. Sem o BEGIN, a falha desfaz a transacao implicita, a conexao volta
-- limpa, e a mensagem chega ao log do deploy e a `_prisma_migrations.logs`.
--
-- VOLTA MANUAL (so com o binario que nao le estas colunas):
--   ALTER TABLE "KitchenTicket"
--     DROP CONSTRAINT IF EXISTS "KitchenTicket_readyClock_check",
--     DROP COLUMN IF EXISTS "readySnoozedFromAt",
--     DROP COLUMN IF EXISTS "readySnoozedAt",
--     DROP COLUMN IF EXISTS "readyById",
--     DROP COLUMN IF EXISTS "readyHow",
--     DROP COLUMN IF EXISTS "readyDeadlineAt",
--     DROP COLUMN IF EXISTS "readyDueAt";
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '90s';

DO $pronto_comanda$
DECLARE
  tentativa integer;
BEGIN
  FOR tentativa IN 1..20 LOOP
    BEGIN
      ALTER TABLE "KitchenTicket"
        ADD COLUMN "readyDueAt" TIMESTAMP(3),
        ADD COLUMN "readyDeadlineAt" TIMESTAMP(3),
        ADD COLUMN "readyHow" TEXT,
        ADD COLUMN "readyById" TEXT,
        ADD COLUMN "readySnoozedAt" TIMESTAMP(3),
        ADD COLUMN "readySnoozedFromAt" TIMESTAMP(3),
        ADD CONSTRAINT "KitchenTicket_readyClock_check" CHECK (
          ("readyDueAt" IS NULL) = ("readyDeadlineAt" IS NULL)
          AND ("readyHow" IS NULL OR "readyHow" IN ('KITCHEN', 'TIME_CONFIRMED', 'EARLY'))
          AND ("readySnoozedAt" IS NULL) = ("readySnoozedFromAt" IS NULL)
        ) NOT VALID;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      PERFORM pg_sleep(1);
    END;
  END LOOP;
  RAISE EXCEPTION 'pronto_pelo_tempo: KitchenTicket ocupada em 20 tentativas';
END
$pronto_comanda$;
