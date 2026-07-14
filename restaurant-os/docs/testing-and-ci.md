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

O registro da fila agora contém nove definições: projeção, deadline, carga,
alertas, outbox, Pattern, Outcome, Consolidation e Initiative. Oito são
executáveis; Initiative está catalogada para manter o contrato observável, mas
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
suspenso; um consumer Kafka produtivo ainda está fora do escopo.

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

Uma segunda prova inicia Redpanda fixado por digest, usa o relay compilado e
consumers Kafka em processos filhos. Ela exige falha → retry → `PUBLISHED` e
confirma pelo watermark do tópico `low=0`/`high=1` que existe exatamente um
record. O Child A confirma recibo e efeito na mesma transação PostgreSQL e sai
abruptamente antes de confirmar o offset. O Child B recebe a mesma linha,
obtém `duplicate`, executa zero handlers e confirma o offset. O estado final
deve conter um recibo e um efeito, sem o payload sentinela nas saídas.

O workflow desliga criação automática de tópicos, executa preflight, limita
todas as consultas/cleanups por timeout e exige `KAFKA_SSL=false` em brokers
allowlisted de loopback/CI. Isso comprova o caminho local de broker único; não
cobre TLS, multi-broker, failover, rebalanceamento, crash do relay depois do
send ou send que conclui tarde. Os children são harnesses de prova, não um
consumer Kafka produtivo.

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

O workflow `restaurant-os-ci` executa instalação com lockfile imutável, geração
do Prisma Client, contrato multitenant/operacional, validação da observabilidade,
lint sem `--fix`, typecheck, build, unitários, provas multiprocesso, integração
e E2E. A resolução terminal da DLQ também é um gate obrigatório com Redis,
BullMQ e PostgreSQL reais. A proteção de branch deve exigir o check **Static checks and test
suites** antes de merge.

No corte final local da Onda 2C.2, a matriz chegou a 137 suítes/724 testes
unitários, 16 suítes/66 testes de integração e 2 suítes/6 testes E2E, com 51
migrations aplicadas em schemas descartáveis. Lint, typecheck e build do
monorepo ficaram verdes; a prova terminal adicional cobre seis cenários reais
de descarte, redrive, concorrência, legado e retomada após crash. A prova
multiprocesso BullMQ, incluindo recuperação da
lease fantasma e watermarks de Pattern/Outcome/Consolidation, a prova Redpanda/Inbox e os
validadores de observabilidade integram o gate aprovado. Os testes de health
também provam que um watermark recente continua saudável após a retenção da fila
e que um watermark 24 horas atrasado não é mascarado pelo restart. Essas provas não
prometem preempção de jobs em execução nem exactly-once distribuído. A execução
remota correspondente no GitHub Actions e o comportamento em produção não
foram observados neste corte; o verde local não substitui a proteção de branch
nem homologação operacional.
