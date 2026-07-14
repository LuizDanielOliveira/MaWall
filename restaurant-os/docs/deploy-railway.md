# Deploy de producao no Railway

## Objetivo

Este runbook torna o deploy do backend reproduzivel e separa dois processos do
mesmo artefato:

- `restaurant-os-api`: HTTP, WebSocket, schedulers/producers BullMQ e **unico
  dono das migrations**;
- `restaurant-os-worker`: consumers BullMQ e relay de outbox, sem dominio
  publico, sem migration e sem healthcheck HTTP ficticio.

Os manifests versionados sao:

- API: `/restaurant-os/deploy/railway/api/railway.json`;
- worker: `/restaurant-os/deploy/railway/worker/railway.json`.

As configuracoes em codigo prevalecem sobre valores equivalentes do dashboard.
Por isso, qualquer mudanca nesses manifests passa pelo mesmo review de codigo
da aplicacao.

## Incidente de 13/07/2026

O pre-deploy encontrou 41 migrations e aplicou a unica pendente,
`20260713220000_retention_controls`, terminando com sucesso. O container de
runtime iniciou em seguida, mas entrou em crash loop durante o bootstrap do
Nest porque `NODE_ENV=production` exige `MFA_ENCRYPTION_KEY` e ela estava
ausente.

A barreira criptografica se comportou corretamente: iniciar sem a chave que
decifra os envelopes TOTP seria inseguro. A lacuna estava no contrato de
configuracao do ambiente. O servico dependia de comandos mantidos somente no
dashboard e nao possuia healthcheck de deploy. Nao remova nem relaxe a validacao
para restaurar o servico. O preflight versionado agora e executado antes da
migration e novamente antes de cada processo; erro de configuracao falha cedo,
com nomes de variaveis e sem imprimir valores.

## Configuracao dos servicos

No Railway, os dois servicos devem apontar para o mesmo repositorio e branch.
Em **Settings > Source** configure exatamente:

| Campo              | API                                              | Worker                                              |
| ------------------ | ------------------------------------------------ | --------------------------------------------------- |
| Root Directory     | `/restaurant-os`                                 | `/restaurant-os`                                    |
| Custom Config File | `/restaurant-os/deploy/railway/api/railway.json` | `/restaurant-os/deploy/railway/worker/railway.json` |
| Public domain      | habilitado                                       | desabilitado                                        |

O caminho do config e absoluto a partir da raiz do repositorio; ele nao e
resolvido relativamente ao `Root Directory`. Os watch patterns tambem partem da
raiz do repositorio. Depois do primeiro deploy, confirme em **Deployment
Details** o icone de arquivo ao lado de build/start/pre-deploy/healthcheck: ele
prova que o manifest foi realmente carregado.

Use Railpack nos dois servicos e fixe a mesma major LTS com a variavel de
configuracao `RAILPACK_NODE_VERSION=22`. O pnpm ja e fixado pelo campo
`packageManager` do `package.json`; nao use `latest` em producao.

### Semantica dos manifests

- Ambos habilitam Corepack, instalam pelo lockfile imutavel, geram Prisma Client
  e compilam somente o workspace `api`.
- A API executa `deploy:preflight:api` antes de `prisma migrate deploy` e repete
  o preflight antes de `start:prod`.
- O worker executa `deploy:preflight:worker` no pre-deploy e antes de
  `start:worker`; ele **nunca** executa migration.
- A API so recebe trafego quando `GET /api/health/ready` retorna `200`.
- `ON_FAILURE` tem tres tentativas, evitando um crash loop ilimitado.
- Overlap preserva disponibilidade durante a troca. Draining concede 45 s para
  API e 60 s para worker encerrarem conexoes, telemetria e leases apos SIGTERM.

O healthcheck do Railway e um gate do rollout, nao monitoramento continuo.
Mantenha um monitor externo sobre readiness e sinais do worker.

## Variaveis e referencias

Crie os segredos que pertencem a aplicacao uma unica vez em **Project Settings /
Shared Variables**, no ambiente `production`, e compartilhe-os com API e
worker. Em cada servico, a referencia deve ter a forma
`${{ shared.NOME_DA_VARIAVEL }}`. URLs de banco/Redis devem referenciar
diretamente os respectivos servicos Railway. Isso impede copias divergentes do
mesmo segredo.

Referencias obrigatorias para os dois processos:

- `DATABASE_URL` por referencia ao PostgreSQL privado;
- `JWT_ACCESS_SECRET` e `JWT_REFRESH_SECRET`;
- `MFA_ENCRYPTION_KEY` e `MFA_ENCRYPTION_KEY_VERSION`;
- `NODE_ENV=production`;
- `RAILPACK_NODE_VERSION=22`;
- `AUTOPILOT_ENABLED=false`;
- `PATTERN_MONITOR_ENABLED=false`;
- `OUTCOME_MONITOR_ENABLED=false`;
- `CONSOLIDATION_MONITOR_ENABLED=false`;
- `INITIATIVE_MONITOR_ENABLED=false`;
- `INITIATIVE_ROLLOUT_ENABLED=false`;
- `BACKGROUND_JOBS_REDRIVE_ENABLED=false`.
- `BACKGROUND_JOBS_DISCARD_ENABLED=false`.

Para a topologia com fila:

- `REDIS_URL` deve referenciar o Redis privado e persistente;
- `BACKGROUND_JOBS_CONCURRENCY=3` nos dois serviços;
- API: `BACKGROUND_JOBS_MODE=queue` e `BACKGROUND_JOBS_ROLE=api`;
- worker: `BACKGROUND_JOBS_MODE=queue` e `BACKGROUND_JOBS_ROLE=worker`.

O entrypoint do worker reforca o papel `worker`, mas a variavel explicita torna
a intencao operacional auditavel. Nunca suba o worker sem Redis. Nao troque
`BACKGROUND_JOBS_MODE` para `inline` em producao e nao habilite o autopilot como
atalho de recuperacao.

Configure na API, conforme o dominio real, `CORS_ORIGIN`, `FRONTEND_URL`,
cookies e `TRUST_PROXY`. `METRICS_TOKEN` deve ter pelo menos 32 caracteres se
metricas estiverem expostas. Kafka continua opcional; sem brokers, o outbox
permanece persistido e o publisher externo nao liga.

OpenTelemetry e opcional e nao deve bloquear a recuperacao. Comece com
`OTEL_ENABLED=false`. Habilite apenas depois de existir um endpoint OTLP HTTPS
valido, com `OTEL_SERVICE_NAME=restaurant-os-api` na API e
`OTEL_SERVICE_NAME=restaurant-os-worker` no worker. Nunca coloque credenciais na
URL do endpoint.

## Recuperacao segura da chave MFA

### 1. Antes de gerar qualquer chave

Congele novos deploys e confirme que `AUTOPILOT_ENABLED=false`. Execute somente
uma consulta agregada de contagens e versoes; nao selecione ciphertext, IV,
auth tag, usuario ou tenant:

```sql
SELECT 'credential' AS source, "keyVersion", COUNT(*)::bigint AS envelopes
FROM "MultiFactorCredential"
GROUP BY "keyVersion"
UNION ALL
SELECT 'enrollment' AS source, "keyVersion", COUNT(*)::bigint AS envelopes
FROM "MfaEnrollment"
GROUP BY "keyVersion"
ORDER BY source, "keyVersion";
```

O helper versionado executa exatamente essa verificacao e emite somente JSON
agregado:

```powershell
$databaseService = 'Postgres'
railway run --no-local --service $databaseService --environment production pnpm --filter api exec node scripts/check-mfa-production-state.mjs
```

- Se o SQL nao retornar linhas, ou o helper informar `credentialCount=0` e
  `enrollmentCount=0`, nao existe envelope MFA persistido: uma chave inicial de
  versao `1` pode ser criada.
- Se existir qualquer linha, **pare**. Recupere do escrow a chave que corresponde
  a cada `keyVersion`. Gerar outra chave com a mesma versao tornaria os
  envelopes existentes indecifraveis; incrementar a versao tambem nao recupera
  os envelopes antigos.

### 2. Geracao e custodia

A chave tem exatamente 32 bytes aleatorios representados por 64 caracteres
hexadecimais. Gere-a em uma estacao administrativa confiavel com CSPRNG e
mantenha o valor somente em memoria durante a injecao:

```powershell
$mfaKey = [Convert]::ToHexString(
  [Security.Cryptography.RandomNumberGenerator]::GetBytes(32)
).ToLowerInvariant()
```

Nao imprima `$mfaKey`, nao a coloque na linha de comando, `.env`, commit, log,
ticket ou chat. Grave primeiro em um cofre corporativo/KMS com acesso de duas
pessoas e metadados de ambiente, versao, data, responsavel e aprovador. O ticket
do incidente guarda somente o identificador do registro no cofre e, se usado,
o fingerprint SHA-256; nunca o segredo.

Cadastre `MFA_ENCRYPTION_KEY` como shared variable de producao e
`MFA_ENCRYPTION_KEY_VERSION=1`, referencie ambas nos dois servicos e sele a
variavel secreta no Railway quando o plano/recurso estiver disponivel. O escrow
externo e obrigatorio porque uma variavel selada nao pode ser recuperada pela
UI/API/CLI. Depois da injecao, limpe a variavel de memoria e qualquer clipboard
utilizado:

```powershell
Remove-Variable mfaKey -ErrorAction SilentlyContinue
Set-Clipboard -Value ''
```

Revise as staged changes mostrando apenas nomes/presenca das variaveis. Nao use
`railway variable list -k` nem exporte o ambiente para um arquivo. Referencie a
mesma shared variable nos dois servicos e promova-os na ordem de rollout abaixo.

### 3. Rotacao

Nunca substitua a chave mantendo a versao:

1. Consulte novamente apenas contagens por `keyVersion`.
2. Copie a chave atual no cofre para a shared variable
   `MFA_ENCRYPTION_KEY_PREVIOUS` e a versao atual para
   `MFA_ENCRYPTION_KEY_PREVIOUS_VERSION`.
3. Gere uma nova chave, incremente `MFA_ENCRYPTION_KEY_VERSION` e registre ambos
   no cofre antes do deploy.
4. Compartilhe as quatro variaveis com API e worker e execute o rollout. Novos
   envelopes usam a versao nova; um TOTP valido recifra a credencial antiga.
5. Monitore a consulta agregada ate nao existir credencial nem enrollment na
   versao anterior. Usuarios que usarem apenas recovery code precisam fazer
   step-up TOTP ou novo enrollment.
6. So entao remova as duas variaveis `PREVIOUS`. Preserve o registro antigo no
   cofre conforme a politica de retencao e destrua-o com dupla aprovacao.

Rollback de codigo nao autoriza remover a chave anterior nem reutilizar numero
de versao. Durante uma rotacao, mantenha ambas as versoes ate a recuperacao e a
recifragem estarem comprovadas.

## Ordem de rollout

### Primeira ativacao da fila

O healthcheck de rollout da API comprova processo e banco; a saude BullMQ e um
gate operacional separado. Isso permite criar o primeiro worker sem desligar
silenciosamente os jobs:

1. Provisione PostgreSQL/Redis privados, backup e alertas; nao exponha Redis.
2. Configure API e worker com `BACKGROUND_JOBS_MODE=queue`, seus papeis
   explicitos e a mesma referencia `REDIS_URL`.
3. Deploy da API: preflight, migration, start e readiness devem passar. Ate o
   worker existir, `/api/health/background-jobs` deve permanecer degradado.
4. Deploy do worker; confirme nos logs o
   heartbeat e o consumer pronto.
5. Exija `GET /api/health/background-jobs` saudavel, readiness `200`, pelo menos
   um worker ativo, schedulers sincronizados, DLQ vazia e lag convergindo.

O preflight rejeita `auto`, `inline` e `off` nos dois processos de producao.
Nao aceite producao sem worker como estado final e nao reative timers inline.

### Rollout dos ciclos da Sinapse (Onda 2C.2)

O catalogo possui nove definicoes e oito executaveis. Pattern, Outcome e
Consolidation foram extraidos para a fila; Initiative esta apenas catalogada e
seu processador permanece bloqueado. `INITIATIVE_MONITOR_ENABLED` e
`INITIATIVE_ROLLOUT_ENABLED` devem continuar em `false`, assim como
`AUTOPILOT_ENABLED`.

Promova os ciclos um por vez e use os mesmos valores na API e no worker:

1. Faca o primeiro deploy com Pattern, Outcome, Consolidation e Initiative em
   `false`; confirme readiness, worker ativo, DLQ vazia, lag estavel e os jobs
   operacionais anteriores saudaveis.
2. Defina somente `PATTERN_MONITOR_ENABLED=true`, redeploy API e worker e
   observe pelo menos um intervalo completo. Exija conclusao, watermark
   monotono, ausencia de duplicacao material e SLO dos jobs criticos preservado.
3. Depois do canário de Pattern, volte `PATTERN_MONITOR_ENABLED=false`, defina
   somente `OUTCOME_MONITOR_ENABLED=true` e repita a mesma janela de observacao.
4. Depois do canário de Outcome, volte `OUTCOME_MONITOR_ENABLED=false` e ative
   somente `CONSOLIDATION_MONITOR_ENABLED=true`, com o mesmo gate.
5. Diante de regressao, volte apenas a flag do ultimo ciclo para `false`,
   redeploy os dois processos e preserve fila, banco e evidencias para analise.

Prioridade BullMQ organiza a espera, mas nao interrompe um job que ja esta em
execucao. O worker compartilhado e sua concorrencia sao um orcamento de
capacidade, nao uma lane critica garantida; durante o canary, nao ative dois
novos ciclos na mesma janela. Leases, locks, watermarks e operacoes monotonas
reduzem repeticao e sobrescrita em retry, mas nao constituem exactly-once entre
Redis, PostgreSQL e efeitos externos.

O lag de Pattern, Outcome e Consolidation usa o watermark PostgreSQL duravel,
alem das conclusoes ainda retidas no BullMQ. Portanto, a retencao curta da fila
nao apaga a ultima conclusao conhecida e um restart da API nao deve normalizar
um job atrasado. Antes da primeira conclusao persistida, vale apenas a graca
inicial baseada na sincronizacao do scheduler.

Somente depois dos três canários isolados e de medição de capacidade considere
manter dois ciclos habilitados ao mesmo tempo. O preflight limita ciclos
analíticos a `concurrency - 1`; não habilite os três com concorrência `3`.

### Deploys normais

1. Garanta migration expand/contract compativel com a versao antiga.
2. Deploy da API primeiro; ela e a unica migration owner.
3. Espere readiness e smoke tests autenticados.
4. Deploy do worker e confirme heartbeat, fila, DLQ e lag.
5. So depois remova colunas/contratos antigos em uma release posterior.

Nao dispare API e worker simultaneamente quando houver migration. O overlap
pode manter duas revisoes do mesmo processo durante a troca; locks BullMQ e
advisory locks continuam obrigatorios.

## Verificacao e rollback

Checklist minimo depois de cada deploy:

- build e preflight terminaram sem valores de secrets nos logs;
- somente o pre-deploy da API mostrou `prisma migrate deploy`;
- `GET /api/health` responde e `GET /api/health/ready` retorna `200`;
- login, refresh, CSRF e WebSocket autenticado passaram em smoke test;
- background jobs mostram producer e worker saudaveis, DLQ zero e lag estavel;
- logs nao repetem `bootstrap.failed`, `MFA_ENCRYPTION_KEY` ausente ou restart;
- tracings, se habilitados, diferenciam API de worker e nao contem PII/secrets.

Se o novo deploy falhar antes de receber trafego, preserve banco e segredos e
faça rollback para a ultima imagem saudavel. Migration ja aplicada nao e
desfeita automaticamente: corrija com uma migration forward. Se a readiness
falhar por Redis/worker, restaure essa dependencia; nao enfraqueca o endpoint.

Referencias operacionais: [config as code](https://docs.railway.com/config-as-code/reference),
[monorepos e caminhos absolutos](https://docs.railway.com/deployments/monorepo),
[healthchecks](https://docs.railway.com/deployments/healthchecks),
[shared/reference/sealed variables](https://docs.railway.com/variables) e
[Railpack Node](https://railpack.com/languages/node/).
