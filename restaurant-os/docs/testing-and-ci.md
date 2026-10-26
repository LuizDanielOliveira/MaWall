# Testes e CI do MaWall

## Regra de segurança

Nenhum teste que inicializa `PrismaService` pode usar `DATABASE_URL` diretamente.
Em `NODE_ENV=test`, o serviço recusa qualquer conexão sem um schema exclusivo no
formato `mawall_test_<run-id>`. Isso evita que rebuilds de projeção, truncamentos
ou limpezas de fixtures atinjam desenvolvimento, staging ou produção.

As suítes com banco exigem `TEST_DATABASE_URL`. Não existe fallback para
`DATABASE_URL`.

## Suítes

| Comando                                             | Escopo                                    | Banco                               |
| --------------------------------------------------- | ----------------------------------------- | ----------------------------------- |
| `pnpm test:unit`                                    | regras puras, serviços mockados e guards  | não                                 |
| `pnpm test:integration`                             | Prisma, projeções, Inbox, IA e quarentena | schema descartável                  |
| `pnpm test:e2e`                                     | aplicação Nest e endpoints HTTP           | schema descartável                  |
| `pnpm --filter api test:background-jobs:process`    | API e worker separados via BullMQ         | schema + prefixo Redis descartáveis |
| `pnpm --filter api test:background-jobs:resolution` | descarte, retry e reparo do journal/DLQ   | schema + prefixo Redis descartáveis |
| `pnpm test:outbox-kafka:process`                    | relay, Kafka e redelivery pela Inbox      | schema descartável + Redpanda       |
| `pnpm observability:validate`                       | Compose, componentes, regras e testes     | não                                 |
| `pnpm ci:static`                                    | lint, typecheck, build e unitários        | não                                 |

## Estado da matriz da Onda 3

A matriz local do corte atual está fechada:

- Prisma format/validate/generate, lockfile imutável, lint, typecheck e builds:
  verdes;
- unitários: 198 suítes e 1.100 testes;
- integração: 24 suítes e 124 testes em schema descartável;
- E2E: 3 suítes e 13 testes;
- web: 37 testes, 38 contratos determinísticos de acessibilidade e seis cenários
  reais em Chrome;
- observabilidade: Compose/parsers e 16 regras aprovados;
- BullMQ multiprocesso: `exit 0` com API e workers `critical`, `outbound` e
  `analytics`; resolução terminal da DLQ aprovada em 6/6 cenários;
- Kafka/Inbox: prova multiprocesso com `exit 0`, usando
  `dist/worker.js --profile=kafka-consumer`; cobre crash depois do commit e antes
  do offset, restart com deduplicação/republicação, poison pill sanitizada,
  falha transitória de banco sem DLQ e cleanup final zero.

As provas incluem invariantes comerciais, revisões de webhook, sugestões de
mapping, divergência de valor, staging atômico, replay e descarte terminal. Esse
verde é evidência do candidato local; não é evidência de CI remoto, homologação
ou produção até que o mesmo SHA seja promovido e observado.

O executor das suítes de integração:

1. valida que `TEST_DATABASE_URL` é local ou identifica explicitamente um banco
   de teste;
2. cria um schema aleatório `mawall_test_*`;
3. aplica todas as migrations nesse schema;
4. executa o Jest em série;
5. remove o schema com `DROP SCHEMA ... CASCADE`, inclusive quando a suíte falha.

No GitHub Actions, cada job recebe ainda um container PostgreSQL 16 exclusivo.
Assim existem dois limites de isolamento: container efêmero e schema por suíte.

O CI também fornece Redis 7 e, depois do build, executa uma prova multiprocesso.
O coordenador inicia o binário real do worker, aguarda o consumer ficar pronto
e inicia a API como producer-only. A prova exige o consumo de `deadline.scan`,
executa Pattern, Outcome e Consolidation em processos reais, verifica seus
watermarks e simula
uma lease fantasma no Pattern: a primeira ativação não executa efeitos e a
reativação do mesmo job espera a lease expirar antes de concluir. A prova falha
quando o worker encerra, não conecta, perde o retry ou não avança os watermarks.
Processos, schema e todas as chaves do prefixo Redis aleatório são removidos em
`finally`.

O registro da fila contém onze definições: projeção, deadline, carga, alertas,
outbox, entrega de webhook, sync de integração, Pattern, Outcome, Consolidation
e Initiative. Dez são executáveis; Initiative está catalogada para manter o
contrato observável, mas
seu processador permanece bloqueado e exige também um rollout explícito que o
preflight de produção recusa. Testes focados verificam que API e worker não
iniciam timers globais de IA em produção, que o fallback inline fica restrito a
development/test e que o kill switch é revalidado pelo processador.

O contrato de scheduler v2 foi provado contra BullMQ 5.78. A identidade deve
ser `data.schedulerId === job.repeatJobKey`, e `job.name` precisa corresponder à
definição registrada para o scheduler. Em scheduler `{ every }`, o slot é
extraído estritamente do sufixo epoch de `job.id` depois do prefixo calculado
`repeat:${schedulerId}:`; isso continua correto quando `schedulerId` contém
`:`, e não depende de `opts.prevMillis`, que o Lua não persiste nesse modo. Se
`opts.prevMillis` existir, como em cron, ele precisa confirmar o mesmo epoch.
`job.timestamp` nunca é aceito como slot v2. Ausência, formato não canônico ou
divergência falham fechado; v1 permanece coberto somente para jobs não
temporais, e envelopes manuais v1 de jobs baseados em slot são recusados.

A captura de carga é testada com ID determinístico, commit atômico do snapshot e
de `overload.detected`, retorno `deduplicated` no retry e `superseded` quando uma
execução antiga chega depois de uma nova. Alertas exercitam compare-and-set,
auditoria na mesma transação e propagação fail-fast para retry/DLQ. A suíte de
integração aplica a migration `20260714003000_ai_state_idempotency` e cobre
`stateKey`, slot first-writer-wins de forecast e consolidação concorrente. A
Onda 2C.2 comprova a extração de Pattern, Outcome e Consolidation para jobs
duráveis. Initiative permanece intencionalmente bloqueada e o autopilot continua
suspenso. O consumer Kafka possui entrypoint próprio preparado para o profile de
produção e continua desligado quando `KAFKA_CONSUMER_ENABLED` não é
explicitamente habilitado. Ele ainda não foi promovido.

A DLQ v2 também cobre a perda do listener `failed`: o worker reconcilia no
startup e a cada 60 segundos, limita cada ciclo a cinco páginas de 100 failures,
usa ID determinístico, não persiste mensagem/stack e normaliza o erro antes do
fingerprint. Testes verificam deduplicação, retomada do cursor e a consulta do
tombstone terminal antes e depois da escrita. O tombstone expira em 30 dias e
impede que uma falha já resolvida reapareça durante a retenção da fila principal.
O redrive v2 exige `scheduledAt` ISO-8601 canônico para carga/alertas. Jobs não
temporais podem usar `null` e recebem timestamp manual controlado; envelope v1
temporal incompleto permanece apenas legível e falha fechado para redrive. Se o
tombstone surgir depois do `add`, o reconciler remove a DLQ recriada e o source
job ainda em `failed`.
Redrive e descarte compartilham lock terminal, tombstones e um journal
PostgreSQL único por grupo. A integração exercita criação concorrente,
`REQUESTED -> REDIS_FENCED -> COMPLETED`, lookup por ambos os IDs v1/v2 e
auditorias de intenção/conclusão sem duplicação. Os testes unitários cobrem o
par legado/v2, remoção da falha fonte, retry terminal, flag fail-closed e
compatibilidade do tombstone legado. A prova `test:background-jobs:resolution`
usa PostgreSQL, Redis e BullMQ reais: falha um source job, cria o par v1/v2,
valida o preview e o escopo, descarta o grupo, repete sem efeito e simula rollback
dos tombstones com envelope restaurado. O journal concluído precisa reparar o
Redis, remover o artefato e auditar o executor sem reenfileirar. PostgreSQL e
Redis continuam stores distintos, mas o journal torna cada fronteira retomável
e impede resultados terminais contraditórios.

As provas PostgreSQL novas não mockam `$transaction`: dois pools independentes
demonstram rollback conjunto de snapshot/evento/outbox, ausência de duplicação,
rollback de status/auditoria e a ordem T1 falha → T2 conclui → retry T1
`superseded`. Uma fixture pré-migration preserva histórico e escolhe vencedores
determinísticos; testes negativos reais exigem `23503`, `23505` e `23514` para
FKs compostas, alerta ativo duplicado e drift legado. A coordenação de jobs
também é mantida além do TTL inicial por heartbeat sem efeitos simultâneos.

A prova versionada usa o broker Redpanda previamente provisionado pelo executor
com imagem fixada por digest, o relay compilado e o entrypoint real
`dist/worker.js --profile=kafka-consumer`. Seu contrato exige
falha → retry → `PUBLISHED`, um único record no tópico e cobre os quatro limites
operacionais: banco confirmado seguido de falha Redis sem offset; restart com
deduplicação e republicação; poison pill em DLQ sanitizada; e indisponibilidade
transitória do banco sem DLQ nem commit. O estado final não pode expor o payload
sentinela nas saídas.

O P1 de poison-pill acrescenta provas unitárias para os erros permanentes
tipados, transientes estruturados, contador desconhecido abaixo/no limite,
falhas Redis/DLQ/commit e conflito de fingerprint. A integração
`kafka-inbox-attempt.integration.spec.ts` usa dois pools PostgreSQL reais para
demonstrar incremento serializado em uma única posição, rejeição de bytes
divergentes sem segunda linha e `QUARANTINED` idempotente. A política de retenção
é testada com predicado terminal; `RETRYING` não possui caminho de purge.
Execute a prova isolada com
`pnpm --filter api test:kafka-inbox:integration`; ela exige
`TEST_DATABASE_URL` e sempre cria/remove um schema descartável.

O coordenador do corte final terminou com `exit 0`: uma publicação falhou e foi
retomada, duas tentativas chegaram a `PUBLISHED`, houve uma única entrega
correspondente e três receipts da Inbox. O processo real compilado comprovou
crash/restart, deduplicação, republicação, quarentena sanitizada e propagação de
`traceparent`, sem payload sentinela nos erros. Isso comprova o processo local e
sua recuperação determinística; não comprova homologação ou produção. A prova
continua limitada a broker single-node em loopback. Broker compartilhado,
autenticação/TLS, multi-broker, failover e canário no Railway permanecem
pendentes.

O workflow desliga criação automática de tópicos, executa preflight, limita
todas as consultas/cleanups por timeout e exige `KAFKA_SSL=false` em brokers
allowlisted de loopback/CI. Isso comprova o caminho local de broker único; não
cobre TLS, multi-broker, failover, rebalanceamento, crash do relay depois do
send ou send que conclui tarde. Também não substitui o canário do serviço no
Railway.

O gate de banco reproduz o contrato de deploy em duas fases. A API executa
`pre-migration`, aplica migrations e exige `strict`; o start da API repete
`strict`. O worker aguarda `strict` por no máximo 180 segundos no predeploy e o
repete no start. O modo estrito valida o catálogo exato, e o teste garante que
raw SQL e ORM usam o mesmo schema/search path. Enquanto o catálogo for
legado/parcial, Pattern, Consolidation, Outcome, Initiative, alertas e deadlines
devem ficar em `false` durante a migration. Um catálogo já integralmente
`strict` não exige essa quiescência permanente. No primeiro deploy da Onda
2C.2, os ciclos Sinapse começam em `false` e são promovidos isoladamente:
Pattern, depois Outcome e por último Consolidation, desligando o anterior e
observando uma janela completa entre canários. Initiative, seu rollout e
Autopilot permanecem em `false`.

As provas do outbox também devem falhar de forma limitada quando o PostgreSQL
fica lento: lease, claim, quarentena e heartbeat aplicam `statement_timeout`
local à transação, `timeout`/`maxWait` finitos no Prisma e deadline externo. O
default de `OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS` é 5.000 ms, com faixa validada
de 1.000 a 30.000 ms; intervalos de heartbeat, lease e TTL precisam acomodar esse
orçamento. O helper continua observando uma rejeição tardia após o deadline; um
teste dedicado impede regressão para `unhandledRejection` no processo. A prova
de integração também executa `pg_sleep(10)`, confirma cancelamento por
`statement_timeout` e reutiliza a conexão depois, demonstrando que a configuração
local não contaminou o pool.

O teste focado de shutdown cobre API e worker com um orçamento global padrão de
30 segundos. `application.close()` recebe dois terços; o flush de telemetria, o
terço restante. Se uma etapa expira, o watchdog permanece referenciado até
marcar código de saída 1 e chamar `exit(1)` no limite global. A Promise tardia
continua observada para não gerar `unhandledRejection`. O teardown do Prisma
tenta `pgPool.end()` em `finally`, mesmo quando `$disconnect()` rejeita. Essa
prova unitária não substitui observar o grace period do orquestrador em
homologação.

A propriedade comprovada é “effectively-once” somente para a redelivery da
mesma linha e efeitos que usam o `TransactionClient` recebido pela Inbox. Não é
exactly-once de transporte e não protege efeitos externos executados diretamente
pelo handler. O `eventId` ainda deriva do ID da linha atual do outbox, portanto
replay histórico com identidade estável permanece fora do escopo.

Antes dos testes de aplicação, `pnpm observability:validate` verifica o modelo
final do Compose, configuração/regras/testes do Prometheus e os parsers oficiais
do Collector, Alertmanager, Tempo e Blackbox. Uma tag de imagem não é aceita
pelo contrato operacional: serviços de observabilidade e o Redpanda do CI devem
estar fixados por `@sha256`.

## Execução local

Suba apenas o Postgres local:

```powershell
docker compose up -d postgres
$env:TEST_DATABASE_URL = "postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os"
pnpm test:integration
pnpm test:e2e
```

O banco `restaurant_os` não é limpo pelo teste. Somente o schema aleatório criado
pelo executor pode ser acessado por `PrismaService` em modo de teste.

Para repetir localmente a prova multiprocesso com um Redis descartável:

```powershell
docker run --rm --detach --name mawall-bg-proof-redis --publish 127.0.0.1:6389:6379 redis:7-alpine
try {
  $env:TEST_DATABASE_URL = "postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os"
  $env:REDIS_URL = "redis://127.0.0.1:6389"
  pnpm --filter api build
  pnpm --filter api test:background-jobs:process
} finally {
  docker stop mawall-bg-proof-redis
}
```

Para a prova terminal específica, use o mesmo PostgreSQL e Redis locais:

```powershell
$env:TEST_DATABASE_URL = "postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os"
$env:TEST_REDIS_URL = "redis://127.0.0.1:6389"
pnpm --filter api test:background-jobs:resolution
```

O container Redis é removido pelo `--rm`. O coordenador da prova ainda usa um
prefixo aleatório e verifica que não deixou chaves antes de encerrar.

Para a prova do outbox, disponibilize um Redpanda local em
`127.0.0.1:19092`, gere o artefato e execute:

```powershell
$env:TEST_DATABASE_URL = "postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os"
$env:KAFKA_BROKERS = "127.0.0.1:19092"
$env:KAFKA_SSL = "false"
pnpm --filter api build
pnpm test:outbox-kafka:process
```

O script usa schema, tópico e consumer groups aleatórios, inicia os dois children
da Inbox e preserva nos logs apenas referências sanitizadas. O broker é
responsabilidade do executor; esta prova falha fechado se TLS for solicitado e
não deve ser usada fora de loopback. As métricas da Inbox permanecem na memória
desses processos de prova e não são coletadas pelo Prometheus.

Para validar a observabilidade sem iniciar toda a aplicação:

```powershell
pnpm observability:validate
```

O procedimento completo de subida, canary e fault injection está em
[observabilidade local e de homologação](./observabilidade-homologacao.md).

### Portão local em Windows e macOS: `ACTIONLINT_BIN` e `CHROME_BIN`

Duas etapas do `pnpm gate:local` dependem de ferramenta fora do workspace.
Até 26/09/2026 a etapa 11 só rodava em Linux (baixava sempre o asset
`linux_amd64`) e a etapa 40 só conhecia caminhos de Chrome de Linux e macOS.
As duas seguem a mesma regra: "não consegui medir" reprova, nunca sai como
verde.

**Etapa 11, lint de workflows (`scripts/check-workflow-lint.mjs`).** Exige o
actionlint na versão pinada em `.github/workflows/ci.yml` (`ACTIONLINT_VERSION`)
e o shellcheck do sistema (`SHELLCHECK_BIN` ou PATH; sem ele o actionlint pula a
checagem de shell em silêncio, por isso a ausência reprova).

- `ACTIONLINT_BIN`: caminho de um actionlint já instalado. Se responder a
  `--version`, é usado e nada é baixado; se a variável estiver escrita mas o
  caminho não executar, a etapa reprova citando a variável, sem cair para o
  PATH nem para o download. A versão precisa ser a do CI.
- Sem a variável e sem `actionlint` no PATH, a etapa baixa a release pinada
  para `node_modules/.cache/actionlint/<versão>/`. O asset é escolhido pela
  plataforma e arquitetura do Node (`linux_amd64`, `linux_arm64`,
  `darwin_amd64`, `darwin_arm64`, `windows_amd64`) e o sha256 conferido é o
  pinado por asset em `scripts/lib/actionlint-asset.mjs`, obtido do
  `actionlint_<versão>_checksums.txt` da release; o de `linux_amd64` tem de ser
  igual ao `ACTIONLINT_SHA256` do CI, e essa igualdade é conferida em toda
  plataforma. Asset sem digest pinado (por exemplo `windows_arm64`), digest que
  não bate ou download que falha reprovam — nunca baixa sem conferir. Ao subir
  a versão no CI, traga os digests novos para a tabela.
- Extração: o `.tar.gz` sai pelo `tar` do sistema (Linux/macOS, como no CI); o
  `.zip` do Windows é lido pelo leitor estrito do repositório
  (`scripts/lib/strict-zip.mjs`), que grava só `actionlint.exe` — não depende
  de `tar.exe` nem de PowerShell.

**Etapa 40, salão 3D no navegador (`scripts/check-salon-studio-console.mjs`).**
Sobe o showroom num Chromium com WebGL por software. O executável é procurado
nesta ordem, em `scripts/lib/headless-browser.mjs`:

- `CHROME_BIN`: caminho do executável (Chrome, Chromium ou Edge). Um valor sem
  separador de caminho é procurado no PATH. Vem sempre primeiro.
- Linux/macOS: `/opt/pw-browsers/chromium`, `/usr/bin/google-chrome[-stable]`,
  `/usr/bin/chromium[-browser]` e o `Google Chrome.app` de `/Applications`.
- Windows: `chrome.exe` e `msedge.exe` em `Program Files`,
  `Program Files (x86)` e `LocalAppData` (`Google\Chrome\Application` e
  `Microsoft\Edge\Application`).

Sem navegador em nenhum desses lugares a etapa reprova com
`HEADLESS_BROWSER_NOT_FOUND`, citando `CHROME_BIN` e os caminhos olhados.

```powershell
$env:ACTIONLINT_BIN = 'C:\tools\actionlint\actionlint.exe'   # opcional
$env:CHROME_BIN = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
pnpm gate:local
```

## Como classificar novos testes

- Use um teste unitário quando todas as fronteiras externas puderem ser mockadas.
- Qualquer teste que importe `DatabaseModule`, inicialize `PrismaService` ou
  valide migrations/event store pertence à configuração de integração.
- Um fluxo que inicializa `AppModule` ou verifica o contrato HTTP/WebSocket
  pertence ao E2E.
- Novos testes com banco devem ser adicionados a `test/jest-integration.json` ou
  `test/jest-e2e.json`; executar Jest diretamente fará o guard recusar schemas
  compartilhados.

## Política do branch principal

**Desde 09/10/2026 o projeto funciona sem GitHub Actions** (decisão do dono:
[`releases/ci-local-decisao-do-dono-2026-10-09.md`](releases/ci-local-decisao-do-dono-2026-10-09.md)).
O gate de merge passa a ser a atestação local (`pnpm gate:attest`, verificada
por `pnpm gate:verify-attestation` e guardada pelo `pre-push` de
`pnpm hooks:install`); o protocolo está em `CONTRIBUTING.md`, na raiz. O texto
abaixo descreve o CI antigo, que continua versionado como especificação: as
faixas locais de segurança reproduzem as mesmas imagens, regras e flags, e a
decisão lista o que ficou sem cobertura.

O workflow `restaurant-os-ci` executa instalação com lockfile imutável, geração
do Prisma Client, contrato multitenant/operacional, validação da observabilidade,
lint sem `--fix`, typecheck, build, unitários, provas multiprocesso, integração
e E2E. A resolução terminal da DLQ também é um gate obrigatório com Redis,
BullMQ e PostgreSQL reais. A proteção de branch deve exigir o check **Static checks and test
suites** antes de merge.

O SAST obrigatório e portátil é o check **Portable Semgrep SAST**. Ele usa o
Semgrep OSS 1.162.0 fixado pelo digest OCI, somente regras locais versionadas em
`.github/security/semgrep.yml` e o repositório montado como somente leitura. O
container executa sem rede, sem capabilities, com `no-new-privileges`, usuário
não privilegiado e filesystem imutável; achado, regra inválida, timeout, erro do
scanner ou falha ao obter a imagem encerram o job. As regras de alto sinal
bloqueiam avaliação dinâmica de JavaScript, sinks HTML/React diretos,
desativação da validação TLS e execução de child process por shell. Antes de
examinar o produto, o próprio job exige que a fixture insegura acione todas as
regras e que a fixture segura passe sem achados; uma alteração nas regras ou nas
fixtures também dispara o workflow.

CodeQL permanece como defesa complementar, mas não é o único SAST. Ele roda
automaticamente em repositório público; em repositório privado, somente quando
a variável de Actions `GH_CODE_SECURITY_ENABLED` for exatamente `true`, pois o
upload de resultados exige GitHub Code Security habilitado. Assim, ausência de
licença não derruba o pipeline nem remove o gate Semgrep obrigatório; definir a
variável sem a licença correspondente faz o CodeQL falhar fechado.

O workflow `restaurant-os-security` separa os dois controles de dependências.
Em pull requests públicos — ou privados com GitHub Code Security explicitamente
habilitado por `GH_CODE_SECURITY_ENABLED=true` — **Dependency vulnerability
review** bloqueia vulnerabilidades novas de severidade moderada ou superior sem
repetir uma auditoria completa. Em PR privado sem essa licença, **Locked
dependency vulnerability audit** é o fallback fail-closed. Esse mesmo audit é
obrigatório em push direto para `main`, no agendamento semanal e em execução
manual: instala `pnpm` 11.26.0 e Node.js 22.23.4, exige o `pnpm-lock.yaml`
imutável com scripts de lifecycle desativados e audita todo o grafo travado com
limiar `moderate`. O job possui somente `contents: read` e não usa
`--ignore-registry-errors`: indisponibilidade ou resposta inválida do registry,
timeout, lockfile divergente e advisory dentro do limiar encerram o gate com
falha. A proteção operacional deve tratar esse check como obrigatório para o
estado de segurança da `main`; o agendamento detecta advisories publicados
depois do merge mesmo quando o repositório não mudou.

Arquivos incrementais `*.tsbuildinfo` são artefatos locais, estão ignorados e não
devem ser versionados. Os artefatos anteriormente rastreados de API e frontend
foram removidos do índice para que builds e typechecks não gerem diff persistente.

O corte local da Onda 3 fechou em 198 suítes/1.100 testes unitários, 24
suítes/124 testes de integração e 3 suítes/13 testes E2E. Frontend, contratos,
lint, tipos, builds, observabilidade, BullMQ/Redis, resolução DLQ e Kafka também
passaram conforme a matriz acima.

Essa contagem pertence ao candidato local validado. A execução remota
correspondente no GitHub Actions, o broker/TLS compartilhado e o comportamento
da nova topologia em produção só recebem crédito depois que o SHA promovido e
os canários forem registrados na evidência de release.
