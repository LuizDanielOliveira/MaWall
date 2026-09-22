# Pré-requisitos locais do release — 22/09/2026

Inspeção local, sem executar `release:preflight` ou `release:verify`, instalar
dependências, iniciar serviços, conectar à produção ou aplicar migrations.
O [registro sanitizado](release-local-prerequisites-2026-09-22.json) contém o
horário, os caminhos, os resultados e os hashes exatos das instruções SQL.
O HEAD da análise final foi `7cb4bd45401f52ddefacbdf771296427c7e50353`, na branch
`codex/release-proof-20260922`; o checkout ainda recebia documentação de fechamento.

## Runtimes observados

| Dependência | Resultado observado | Consequência para a execução |
| --- | --- | --- |
| Node | Padrão do PATH: 24.16.0; binário 22.23.2 disponível e versão conferida | Colocar o Node 22.23.2 no PATH antes dos comandos oficiais |
| pnpm | 11.26.0, versão conferida | Toolchain exigida disponível |
| PostgreSQL | `psql`, `pg_dump`, `pg_restore` e `postgres` 18.6 disponíveis fora do PATH | Clientes disponíveis; nenhum servidor foi iniciado ou acessado |
| Chrome / Edge | Binários 153.0.8010.53 / 153.0.4234.48 presentes | Caminhos reconhecidos pelo gate; nenhum browser smoke nesta inspeção |
| Firefox | Portátil 153.0.4 presente em `Documents/mawall-tools/firefox` | O próprio gate reconhece esse caminho; nenhuma execução Gecko nesta inspeção |
| Docker | CLI 29.5.2 e contexto `desktop-linux`; processos Desktop presentes | `docker version` e `docker ps` expiraram após 8 s cada; daemon e containers não foram confirmados |
| PostgreSQL / Redis / Kafka de teste | Variáveis de conexão ausentes no shell; nenhuma escuta nas portas locais verificadas | Harness ainda não configurado/disponível para este shell |

As portas verificadas foram 5432, 5433, 55432, 55433, 55434, 6379, 6380, 9092,
19092 e 9644. Isso não exclui serviços em outras portas ou configurações de outros
shells. Não houve tentativa de conexão a banco ou broker. A consulta inicial
`docker info` também não respondeu; somente seu cliente e shell de inspeção
foram encerrados, sem reiniciar o Docker Desktop.

Os runners exigem `TEST_DATABASE_URL` explicitamente; não usam `DATABASE_URL`
como substituto. Os canários de processo e a jornada de conta nova também exigem
`REDIS_URL`; o outbox exige `KAFKA_BROKERS` local e `KAFKA_SSL=false`.
`TEST_REDIS_URL` é exigido pelas suítes específicas de Redis, não pela integração
e E2E genéricas. Todas essas variáveis estavam ausentes nesta inspeção.

O `docker-compose.yml` local declara PostgreSQL e Redis, sem Kafka. O setup
descartável de Redpanda usado pelo CI está em `.github/workflows/ci.yml`; o
contrato do canário também está em `docs/testing-and-ci.md`. Nenhum deles foi
iniciado aqui. A ausência de `redis-cli`, `rpk` ou Java no PATH não é requisito
adicional: os testes usam seus clientes JavaScript e o broker pode ser container.

## Caminhos disponíveis

Preparação de PATH e seleção de browsers, sem iniciar nenhum serviço:

```powershell
$nodeBin = 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.2-win-x64'
$postgresBin = 'C:\Users\Luiz\.codex\worktrees\checkout-publico-20260922\MaWall\.tmp\restore-drill-20260922\postgresql-18.6\runtime\pgsql\bin'
$env:PATH = "$nodeBin;$postgresBin;" + $env:PATH
$env:CHROME_BIN = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
$env:FIREFOX_BIN = 'C:\Users\Luiz\Documents\mawall-tools\firefox\firefox.exe'
```

pnpm: `C:\Users\Luiz\AppData\Local\pnpm\bin\pnpm.ps1`.
Os caminhos de PostgreSQL são arquivos locais de um worktree de ensaio, não uma
instalação global garantida. A disponibilidade deve ser preservada até a execução.

## Política de migrations

Foram chamadas somente as funções puras de seleção e análise oficiais
`candidateMigrationFiles` e `migrationPolicyFindings`, lendo os blobs Git da
janela `1dcb53badf370fe3274e380974d97daae2b584f4..7cb4bd45401f52ddefacbdf771296427c7e50353`.
São **66 migrations novas na janela**, sem alteração, remoção ou renomeação
detectada de migration já presente na base.

Após aplicar as exceções exatas já existentes, restam **28 findings em 17
migrations**:

| Regra | Instruções |
| --- | ---: |
| `alter-type-add-value` | 14 |
| `data-write` | 9 |
| `drop-constraint` | 3 |
| `function-or-procedure` | 2 |

O JSON anexo preserva cada caminho, regra, motivo e SHA-256 da instrução, sem SQL
bruto. Os casos incluem enumerações e backfills históricos; duas funções no livro
de repasses; e a substituição de dois CHECKs de retenção na migration de 22/09.
Esses últimos são removidos e recriados dentro de uma transação para ampliar as
classes admitidas. A classificação estática não prova perda de dados nem defeito
em produção, mas a política vigente exige revisão explícita desses efeitos e
da compatibilidade N-1.

Não se alterou SQL histórico, `baseSha`, flags ou lista de exceções. Se as fases
anteriores passarem, esses findings impedem `candidate-migration-policy`, a quinta
fase do preflight e da bateria completa. O primeiro bloqueio efetivo no SHA final
só será registrado pela execução oficial; esta inspeção não é um PASS nem um
resultado inventado dessa execução.

## Verificações diretas já executadas

Às 18:46 UTC, `check-recovery-readiness.mjs --coverage-only` passou com 41 tabelas,
94 colunas de centavos e cobertura integral; `check-fixture-credentials.mjs`
passou com zero achados. Os ratchets históricos do gate local não representam
dívidas atuais desses dois verificadores. Seus resultados sanitizados também
estão no JSON. Nenhum scanner ou baseline foi relaxado.
