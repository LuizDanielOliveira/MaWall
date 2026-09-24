-- Medição nova da capacidade do PostgreSQL de produção — SOMENTE LEITURA.
-- Memorando: docs/releases/postgres-capacidade-decisao-pendente-2026-09-24.md
--
-- Tudo roda numa transação READ ONLY com timeouts curtos e termina em ROLLBACK.
-- Nada aqui escreve, trava para escrita ou muda configuração. Quem executa é o
-- dono (ou quem ele autorizar), com a credencial dele:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f docs/releases/evidence/postgres-capacity-readonly-queries-2026-09-24.sql
-- O volume da Railway se lê na série de métricas, não no campo `status`, que atrasa.
-- pg_ls_waldir() (Q4) exige superusuário ou o papel pg_monitor.

BEGIN TRANSACTION READ ONLY;
SET LOCAL statement_timeout = '8s';
SET LOCAL lock_timeout = '2s';
SET LOCAL TIME ZONE 'UTC';

-- Q1 bancos
SELECT datname, pg_database_size(datname) AS bytes
FROM pg_database WHERE datallowconn ORDER BY bytes DESC;

-- Q2 dez maiores tabelas
SELECT c.relname, pg_total_relation_size(c.oid) AS total, pg_table_size(c.oid) AS heap_toast,
       pg_indexes_size(c.oid) AS indices, s.n_live_tup, s.n_dead_tup, s.last_vacuum, s.last_autovacuum
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
WHERE c.relkind IN ('r', 'p')
ORDER BY total DESC LIMIT 10;

-- Q3 índices de OperationalMetricSnapshot
SELECT i.indexrelid::regclass AS indice, pg_relation_size(i.indexrelid) AS bytes, i.indisvalid,
       st.idx_scan, st.last_idx_scan
FROM pg_index i
JOIN pg_stat_user_indexes st ON st.indexrelid = i.indexrelid
WHERE i.indrelid = '"OperationalMetricSnapshot"'::regclass
ORDER BY bytes DESC;

-- Q4 WAL, parâmetros de autovacuum e reloptions da tabela
SELECT count(*) AS arquivos_wal, sum(size) AS wal_bytes FROM pg_ls_waldir();
SELECT name, setting, unit FROM pg_settings
WHERE name IN ('wal_level', 'max_wal_size', 'min_wal_size', 'checkpoint_timeout',
               'autovacuum_vacuum_scale_factor', 'autovacuum_vacuum_threshold',
               'autovacuum_vacuum_insert_scale_factor', 'autovacuum_vacuum_insert_threshold',
               'autovacuum_vacuum_max_threshold')
ORDER BY name;
SELECT reloptions FROM pg_class WHERE oid = '"OperationalMetricSnapshot"'::regclass;

-- Q5 linhas por dia (UTC) nos últimos 3 dias e hoje; depois do #318 o piso é ~4.320/dia (15 filiais)
SELECT d.dia, sum(d.linhas) AS linhas, count(*) AS filiais
FROM "Branch" b
CROSS JOIN LATERAL (
  SELECT date_trunc('day', s."capturedAt") AS dia, count(*) AS linhas
  FROM "OperationalMetricSnapshot" s
  WHERE s."tenantId" = b."tenantId" AND s."branchId" = b.id
    AND s."capturedAt" >= date_trunc('day', localtimestamp) - interval '3 days'
  GROUP BY 1
) d
GROUP BY d.dia ORDER BY d.dia;

-- Q6 linhas por hora nas últimas 48 h; piso esperado de 180/h (15 filiais x 12 heartbeats)
SELECT date_trunc('hour', x."capturedAt") AS hora, count(*) AS linhas
FROM "Branch" b
CROSS JOIN LATERAL (
  SELECT s."capturedAt" FROM "OperationalMetricSnapshot" s
  WHERE s."tenantId" = b."tenantId" AND s."branchId" = b.id
    AND s."capturedAt" >= localtimestamp - interval '48 hours'
) x
GROUP BY 1 ORDER BY 1;

-- Q7 o checkpoint do #318 está ativo?
SELECT count(*) AS filiais, min("observedAt"), max("observedAt"), min("lastSnapshotAt")
FROM "OperationalMetricCaptureCheckpoint";

-- Q9 filiais por tenant (a estimativa da retenção supõe 1 filial por tenant)
SELECT count(*) AS tenants, sum(n) AS filiais, max(n) AS max_por_tenant
FROM (SELECT "tenantId", count(*) AS n FROM "Branch" GROUP BY 1) x;

-- Q10 legal holds que alcançam OPERATIONAL_SNAPSHOT
SELECT count(*) AS holds_ativos FROM "DataRetentionHold" h
WHERE h."releasedAt" IS NULL AND h."startsAt" <= localtimestamp
  AND (h."expiresAt" IS NULL OR h."expiresAt" > localtimestamp)
  AND (h."dataClass" IS NULL OR h."dataClass" = 'OPERATIONAL_SNAPSHOT');

-- Q11 purgas da classe nas últimas 24 h
SELECT count(*) AS runs, count(DISTINCT "tenantId") AS tenants, min("startedAt"), max("startedAt")
FROM "DataRetentionRun"
WHERE "dataClass" = 'OPERATIONAL_SNAPSHOT' AND "startedAt" >= localtimestamp - interval '24 hours';

-- Q12 transações longas ou backup em curso (pré-condição de qualquer DDL)
SELECT pid, application_name, backend_type, state, now() - xact_start AS idade
FROM pg_stat_activity
WHERE xact_start IS NOT NULL AND pid <> pg_backend_pid()
ORDER BY xact_start LIMIT 10;

-- Q13 extensões disponíveis para devolver espaço sem trava exclusiva
SELECT name, installed_version FROM pg_available_extensions WHERE name IN ('pg_repack', 'pgstattuple');

-- Q8 distribuição por idade, para simular um TTL menor (varre ~1 GB; pode levar dezenas de segundos)
SET LOCAL statement_timeout = '60s';
SELECT count(*) AS total, min("capturedAt") AS mais_antigo,
       count(*) FILTER (WHERE "capturedAt" < localtimestamp - interval '7 days')  AS mais_de_7_dias,
       count(*) FILTER (WHERE "capturedAt" < localtimestamp - interval '14 days') AS mais_de_14_dias,
       count(*) FILTER (WHERE "capturedAt" < localtimestamp - interval '30 days') AS mais_de_30_dias,
       count(*) FILTER (WHERE "capturedAt" < localtimestamp - interval '60 days') AS mais_de_60_dias,
       count(*) FILTER (WHERE "capturedAt" < localtimestamp - interval '90 days') AS mais_de_90_dias
FROM "OperationalMetricSnapshot";

ROLLBACK;
