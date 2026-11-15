-- PRONTO PELO TEMPO, passo 1 de 2 (15/11/2026): a configuracao da filial.
--
-- O QUE E. Tres colunas de `BranchSettings` (Configuracoes > Producao):
--   - "readyAuthority": quem diz que o pedido ficou pronto. 'KITCHEN_SCREEN'
--     (padrao: a cozinha toca Pronto no KDS, o comportamento de antes) ou
--     'TIME_CONFIRM' (no tempo de preparo a Tela de Tudo pede a confirmacao);
--   - "readyClockCounter": o pedido de balcao tambem entra no relogio;
--   - "readyOverdueAlert": quando avisar o gerente na Central se ninguem
--     confirmar ('AT_DEADLINE', 'AFTER_5', 'AFTER_10' ou 'OFF').
-- Tudo aditivo: cada coluna nasce com o padrao, nenhuma linha muda de
-- comportamento. Vocabulario em TEXT com CHECK, nunca enum (o enum nao volta
-- atras sem reescrever a tabela). A CHECK ja nasce validada: a tabela tem uma
-- linha por filial e toda linha recebe o padrao, que satisfaz a regra.
--
-- POR QUE A REPETICAO DA TRAVA. O ALTER pede ACCESS EXCLUSIVE. Cada tentativa
-- espera no maximo 2 s pela trava; sem ela, desiste (lock_not_available numa
-- subtransacao) e tenta de novo 1 s depois. Ninguem fica preso atras do ALTER
-- por mais de 2 s numa tentativa. Depois de 20 tentativas a migracao falha
-- INTEIRA, sem nada aplicado, e o binario antigo continua servindo: o runbook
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
-- Uma migracao por tabela: a trava de uma nunca segura a outra.
--
-- VOLTA MANUAL (so com o binario que nao le estas colunas):
--   ALTER TABLE "BranchSettings"
--     DROP CONSTRAINT IF EXISTS "BranchSettings_readyOverdueAlert_check",
--     DROP CONSTRAINT IF EXISTS "BranchSettings_readyAuthority_check",
--     DROP COLUMN IF EXISTS "readyOverdueAlert",
--     DROP COLUMN IF EXISTS "readyClockCounter",
--     DROP COLUMN IF EXISTS "readyAuthority";
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '90s';

DO $pronto_filial$
DECLARE
  tentativa integer;
BEGIN
  FOR tentativa IN 1..20 LOOP
    BEGIN
      ALTER TABLE "BranchSettings"
        ADD COLUMN "readyAuthority" TEXT NOT NULL DEFAULT 'KITCHEN_SCREEN',
        ADD COLUMN "readyClockCounter" BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN "readyOverdueAlert" TEXT NOT NULL DEFAULT 'AT_DEADLINE',
        ADD CONSTRAINT "BranchSettings_readyAuthority_check"
          CHECK ("readyAuthority" IN ('KITCHEN_SCREEN', 'TIME_CONFIRM')),
        ADD CONSTRAINT "BranchSettings_readyOverdueAlert_check"
          CHECK ("readyOverdueAlert" IN ('AT_DEADLINE', 'AFTER_5', 'AFTER_10', 'OFF'));
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      PERFORM pg_sleep(1);
    END;
  END LOOP;
  RAISE EXCEPTION 'pronto_pelo_tempo: BranchSettings ocupada em 20 tentativas';
END
$pronto_filial$;
