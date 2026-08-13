# Onda 3 — ativação do control plane

**Estado de produção em 15/07/2026:** a topologia em lanes, os workers
`critical`, `outbound` e `analytics`, o consumer Kafka e o broker Redpanda estão
ativos no Railway. A API opera como producer/scheduler; o outbound publica o
Outbox; o consumer persiste Inbox e emite invalidações Redis. TLS,
SCRAM-SHA-512, ACLs, readiness, DLQ sanitizada, restart e deduplicação foram
comprovados no ambiente compartilhado. O aceite reproduzível está em
[`docs/onda3-production-acceptance-2026-07-15.md`](../../docs/onda3-production-acceptance-2026-07-15.md).

Partner API, observabilidade OTel externa e a homologação fiscal continuam
fora deste aceite. O broker permanece single-node para o piloto e, portanto,
não representa alta disponibilidade.

O código mantém `BACKGROUND_JOBS_TOPOLOGY=legacy` como default seguro. A troca
para lanes é deliberadamente opt-in para evitar uma janela de jobs órfãos.

O broker versionado, sua prova TLS/SASL/ACL e o procedimento de volume e PKI
estão em [`docs/onda3-kafka-broker-railway.md`](../../docs/onda3-kafka-broker-railway.md).
Ele é single-node para o piloto e não representa alta disponibilidade.

## Pré-condições

Não inicie a promoção antes de todos os itens abaixo:

1. criar commit/push do candidato validado e exigir que a matriz remota do
   mesmo commit reproduza os builds, lint, tipos, unitários, integração, E2E,
   frontend, provas multiprocesso e Kafka já verdes localmente;
2. migrations e contrato estrito do banco validados em schema descartável;
3. Redis privado/persistente compartilhado pela API e pelos três workers;
4. broker compartilhado provisionado com autenticação, `KAFKA_SSL=true`,
   tópicos canônicos e DLQ distintos, auto topic creation desabilitado e
   política de retenção definida;
5. segredos Kafka, `SECRETS_MASTER_KEY` e demais variáveis expostos por
   referência compartilhada, nunca copiados para logs ou documentação;
6. rollback conhecido e uma janela de observação com responsáveis definidos;
7. uma conta operacional com MFA válido. Remover ou desabilitar o segundo fator
   de uma conta não desativa o `StepUpGuard`; canários privilegiados não podem
   ser executados sem step-up real.

## Ordem segura no Railway

1. Atualize o serviço worker atual com `deploy/railway/worker/railway.json`.
   Ele assume a lane `critical` e continua drenando `background-v1`.
2. Crie os serviços `worker-outbound` e `worker-analytics` usando os manifests
   homônimos. Eles devem compartilhar `DATABASE_URL`, `REDIS_URL`, segredos e as
   flags funcionais da API.
3. Confirme `/health/ready` HTTP 200 nos três workers e verifique que cada
   heartbeat anuncia somente a lane esperada.
4. Na API, configure `BACKGROUND_JOBS_TOPOLOGY=lanes` e faça o deploy. A
   sincronização remove cada scheduler das filas não proprietárias e o cria na
   lane correta.
5. Confirme `/api/health/background-jobs` com `ready=true`. Mantenha
   `BACKGROUND_JOBS_DRAIN_LEGACY=true` no critical até a fila antiga zerar.
6. Observe lag, DLQ, leases, watermarks e consumo de recursos por uma janela
   completa antes de promover o consumer Kafka ou a integração fiscal.

Quando broker, consumer e outbound estiverem saudaveis, conecte o publisher em
duas etapas: primeiro habilite `KAFKA_ENABLED=true` e
`OUTBOX_RELAY_ENABLED=true` no outbound; depois aplique as mesmas flags,
brokers, CA e credenciais na API. Somente a API possui role BullMQ `producer` e
cria `outbox-relay-v1` em `background-outbound-v1`; o outbound e consumer-only e
executa o job. Configurar Kafka apenas no outbound nao cria scheduler. Critical
e analytics permanecem com Kafka/relay desligados. No rollback, desligue a API
primeiro para remover o scheduler e somente depois drene/desligue o outbound.

O frontend existente usa `deploy/railway/web/railway.json`, com build do
workspace web, watch paths completos, healthcheck `/healthz` e Node `22.23.1`
fixado no `package.json`. Aplique esse config file ao servico `web` antes do
canario visual para remover a dependencia de configuracao manual do dashboard.

Rollback operacional: volte somente a API para
`BACKGROUND_JOBS_TOPOLOGY=legacy` e mantenha o worker critical com
`BACKGROUND_JOBS_DRAIN_LEGACY=true`. O producer volta a `background-v1` e o
critical já possui ownership explícito para drená-la; os jobs iniciados nas
lanes continuam idempotentes e podem ser drenados antes de desligar os serviços
separados. Não use `start:worker` sem profile com os manifests atuais: o
preflight de produção exige ownership explícito. Rollback integral de código
usa a última revisão Railway conhecida como saudável.

## Consumer Kafka de produção

O serviço `kafka-consumer` exige, além das variáveis compartilhadas:

- `KAFKA_ENABLED=true`;
- `KAFKA_BROKERS=<brokers compartilhados allowlisted>`;
- `KAFKA_SSL=true` — obrigatório em produção;
- `KAFKA_SASL_MECHANISM`, `KAFKA_SASL_USERNAME` e `KAFKA_SASL_PASSWORD` quando
  exigidos pelo broker;
- `KAFKA_CONSUMER_ENABLED=true`;
- `KAFKA_CONSUMER_TOPICS=<tópicos separados por vírgula>`;
- `KAFKA_CONSUMER_DLQ_TOPIC=restaurant.consumer.dlq.v1`, distinto e
  provisionado previamente;
- `KAFKA_CONSUMER_CLIENT_ID=restaurant-os-consumer`;
- `KAFKA_CONSUMER_GROUP_ID=restaurant-os.realtime-v1`, ou outro ID versionado;
- `KAFKA_CONSUMER_FROM_BEGINNING=false`, definido explicitamente;
- `KAFKA_CONSUMER_UNKNOWN_FAILURE_LIMIT=3` (intervalo aceito: 2–100);
- `KAFKA_CONSUMER_SESSION_TIMEOUT_MS=30000`;
- `KAFKA_CONSUMER_HEARTBEAT_INTERVAL_MS=3000`, sempre menor que o session
  timeout;
- `KAFKA_ALLOW_AUTO_TOPIC_CREATION=false`;
- `REALTIME_REDIS_ADAPTER_ENABLED=true`;
- `REALTIME_REDIS_EMITTER_ENABLED=true`.

O offset só é confirmado depois de Inbox PostgreSQL e publicação Redis. Se o
processo cair entre esses passos, a redelivery encontra o receipt como
duplicado, repete apenas a invalidação e então confirma o offset.

Envelopes ou partition keys deterministicamente inválidos são publicados no
DLQ antes do commit do offset. O DLQ recebe somente tópico, partição, offset,
tamanhos e SHA-256; payload, key, headers e mensagens de erro nunca são
replicados. Falhas transitórias de PostgreSQL, Redis ou Kafka não vão para o DLQ
e mantêm a partição sem commit para retry.

Erros Inbox permanentes tipados (entrega inválida, conflito de envelope e FK do
receipt) vão imediatamente ao DLQ. Erros desconhecidos usam contador PostgreSQL
tenant-scoped por `consumer/topic/partition/offset` e só são encerrados ao
atingir o limite. O fingerprint não pertence à unique: bytes diferentes na
mesma posição geram conflito e quarentena, nunca uma segunda identidade. A
ordem terminal é DLQ confirmado → `QUARANTINED` → commit do offset. Se o commit
falhar, a redelivery lê `QUARANTINED` e repete somente o commit. Retenção remove
apenas `QUARANTINED` após 30 dias; `RETRYING` nunca é elegível.

Os tópicos devem usar o catálogo canônico (`orders.v1`, `billing.v1`,
`table-sessions.v1`, `production.v1`, `cash.v1`, `inventory.v1`,
`platform.v1` e `realtime.v1`), somente os efetivamente provisionados. O
consumer recalcula tópico e partition key a partir do envelope; qualquer
divergência também é poison pill e vai para DLQ, evitando perda silenciosa da
ordem por agregado.

Localmente, a prova com `dist/worker.js --profile=kafka-consumer` passou duas
vezes (`exit 0`, 47 s e 46 s), avançou o offset de 0 para 4, persistiu três
receipts e três invalidações e terminou com cleanup zero. O código, o manifest e
essa prova single-broker não substituem o canário. A promoção só é aceita depois
de comprovar conexão TLS, group join estável, receipt/effect idempotente, poison
pill sanitizado, indisponibilidade transitória sem commit, readiness, shutdown e
restart no ambiente compartilhado.

## Nuvem Fiscal

O adapter inicial da Nuvem Fiscal é intencionalmente `SHADOW_READ_ONLY`, preso
ao ambiente sandbox e limitado à leitura de documentos. Ele não emite, cancela
ou substitui documento fiscal e não deve ser anunciado como integração fiscal
produtiva.

Mantenha `NUVEM_FISCAL_ENABLED=false` até existir `SECRETS_MASTER_KEY`
compartilhada entre API e worker outbound e uma conta com step-up MFA válido. A
ativação exige
credencial sandbox válida, teste de conexão read-only, sync pequeno,
reconciliação sem drift crítico, replay controlado e verificação de que nenhum
secret em texto puro apareceu em banco, log ou UI. Essas mutações são
privilegiadas e exigem step-up MFA.

## Ownership

- `critical`: projeções, deadlines e alertas operacionais; também drena legado;
- `outbound`: relay do Outbox Kafka, entregas de webhook e sync PDV/fiscal;
- `analytics`: carga operacional e ciclos Sinapse, com concurrency inicial 1;
- `kafka-consumer`: Inbox Kafka e invalidação realtime; não executa BullMQ nem
  migrations.

As lanes sem ownership válido não iniciam. O schema e o preflight de produção
rejeitam topology ou worker lanes desconhecidos; a defesa interna do resolver
não substitui esse gate.

## Canários privilegiados

Criação/rotação de segredo, replay integral, aplicação de mapping, mudança de
assinatura/plano e operações administrativas de webhook continuam protegidos
por step-up. O canário deve:

1. reativar ou cadastrar MFA na conta operacional;
2. concluir o challenge e confirmar que a sessão possui step-up vigente;
3. executar uma mutação pequena, auditável e reversível;
4. confirmar auditoria, revisão esperada, ausência de segredo em logs e estado
   operacional saudável;
5. encerrar o step-up ou a sessão ao terminar.

Não altere guards, não injete claims e não crie exceção para superadmin como
atalho de rollout.
