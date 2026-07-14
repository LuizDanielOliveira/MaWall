# Testes e CI do MaWall

## Regra de segurança

Nenhum teste que inicializa `PrismaService` pode usar `DATABASE_URL` diretamente.
Em `NODE_ENV=test`, o serviço recusa qualquer conexão sem um schema exclusivo no
formato `mawall_test_<run-id>`. Isso evita que rebuilds de projeção, truncamentos
ou limpezas de fixtures atinjam desenvolvimento, staging ou produção.

As suítes com banco exigem `TEST_DATABASE_URL`. Não existe fallback para
`DATABASE_URL`.

## Suítes

| Comando                                          | Escopo                                      | Banco                               |
| ------------------------------------------------ | ------------------------------------------- | ----------------------------------- |
| `pnpm test:unit`                                 | regras puras, serviços mockados e guards    | não                                 |
| `pnpm test:integration`                          | Prisma, projeções, Inbox e quarentena        | schema descartável                  |
| `pnpm test:e2e`                                  | aplicação Nest e endpoints HTTP             | schema descartável                  |
| `pnpm --filter api test:background-jobs:process` | API e worker separados via BullMQ           | schema + prefixo Redis descartáveis |
| `pnpm test:outbox-kafka:process`                 | relay, Kafka e redelivery pela Inbox         | schema descartável + Redpanda       |
| `pnpm observability:validate`                    | Compose, componentes, regras e testes       | não                                 |
| `pnpm ci:static`                                 | lint, typecheck, build e unitários          | não                                 |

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
O coordenador inicia o binário real do worker, aguarda o consumer ficar pronto,
inicia a API como producer-only e exige que um `deadline.scan` recorrente seja
consumido antes do timeout. A prova falha quando o worker encerra, não conecta ou
não conclui o job. Processos, schema e todas as chaves do prefixo Redis aleatório
são removidos em `finally`.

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
e E2E. A proteção de branch deve exigir o check **Static checks and test
suites** antes de merge.

No corte de 13 de julho de 2026, a matriz final foi executada localmente: 116
suítes/586 testes unitários, 9 suítes/35 testes de integração, 1 suíte/1 teste
E2E e 44 migrations em schemas descartáveis. Typecheck, lint e build da API,
build web, prova BullMQ, prova Redpanda/Inbox corrigida e validadores de
observabilidade também passaram. A execução remota correspondente no GitHub
Actions ainda precisa ser observada; o verde local não substitui a proteção de
branch.
