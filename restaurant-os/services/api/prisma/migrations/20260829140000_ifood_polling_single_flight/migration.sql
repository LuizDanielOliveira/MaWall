-- P0 de homologacao iFood: uma unica execucao ativa por conexao + stream.
--
-- O scheduler antigo fazia COUNT e CREATE em escritas separadas. Duas
-- replicas podiam observar zero ao mesmo tempo e criar dois pollings. O lock
-- consultivo no codigo fecha a janela entre os escritores conhecidos; este
-- indice e a garantia do BANCO para qualquer escritor, inclusive durante
-- rolling deploy.
--
-- A tabela fica sem escrita somente durante a quarentena e a criacao do
-- indice. E deliberado: CREATE INDEX CONCURRENTLY deixaria uma janela em que
-- uma duplicata nova poderia nascer entre a limpeza e a validacao.
BEGIN;

LOCK TABLE "IntegrationSyncRun" IN SHARE ROW EXCLUSIVE MODE;

WITH ranked AS (
  SELECT
    "id",
    row_number() OVER (
      PARTITION BY "connectionId", "stream"
      ORDER BY
        CASE
          WHEN "status" = 'RUNNING'::"IntegrationSyncRunStatus"
            AND "leaseUntil" > CURRENT_TIMESTAMP THEN 0
          WHEN "status" = 'RUNNING'::"IntegrationSyncRunStatus" THEN 1
          ELSE 2
        END,
        "createdAt" ASC,
        "id" ASC
    ) AS position
  FROM "IntegrationSyncRun"
  WHERE "status" IN (
    'PENDING'::"IntegrationSyncRunStatus",
    'RUNNING'::"IntegrationSyncRunStatus"
  )
)
UPDATE "IntegrationSyncRun" AS run
SET
  "status" = 'FAILED'::"IntegrationSyncRunStatus",
  "errorCode" = 'INTEGRATION_SYNC_DUPLICATE_QUARANTINED',
  "errorMessage" = 'Execucao ativa duplicada isolada ao ativar o single-flight por conexao e stream.',
  "finishedAt" = CURRENT_TIMESTAMP,
  "leaseToken" = NULL,
  "leaseUntil" = NULL,
  "updatedAt" = CURRENT_TIMESTAMP
FROM ranked
WHERE run."id" = ranked."id"
  AND ranked.position > 1;

CREATE UNIQUE INDEX "IntegrationSyncRun_one_active_connection_stream"
  ON "IntegrationSyncRun" ("connectionId", "stream")
  WHERE "status" IN (
    'PENDING'::"IntegrationSyncRunStatus",
    'RUNNING'::"IntegrationSyncRunStatus"
  );

COMMIT;

-- Rollback operacional, se necessario:
-- DROP INDEX "IntegrationSyncRun_one_active_connection_stream";
