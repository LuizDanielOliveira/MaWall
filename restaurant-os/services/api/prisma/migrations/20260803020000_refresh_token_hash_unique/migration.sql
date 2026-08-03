-- "RefreshToken"."tokenHash" nao tinha indice nenhum.
--
-- `AuthService.refresh()` procura o token pelo hash e SO pelo hash: o cliente
-- apresenta o token cru e mais nada, entao nao ha userId no WHERE. O unico
-- indice do modelo era @@index([userId]), que essa consulta nao usa — cada
-- renovacao de sessao virava Seq Scan na tabela inteira. E a tabela nao e
-- pequena por desenho: a rotacao MARCA revokedAt em vez de apagar (a marca e a
-- unica evidencia de reuso de token roubado) e a limpeza e per-user, entao
-- cada linha vive ate expirar. As duas irmas do mesmo padrao,
-- MfaLoginChallenge e AccountActionToken, ja nasceram com @unique.
--
-- Um unico comando, sem SET e sem IF NOT EXISTS: CONCURRENTLY e recusado em
-- bloco transacional, e IF NOT EXISTS aceitaria em silencio um indice que
-- ficou INVALID por queda de conexao durante o build. O runbook de recuperacao
-- esta em docs/deploy-railway.md. O preflight de duplicata roda na migration
-- imediatamente anterior.

CREATE UNIQUE INDEX CONCURRENTLY "RefreshToken_tokenHash_key" ON "RefreshToken"("tokenHash");
