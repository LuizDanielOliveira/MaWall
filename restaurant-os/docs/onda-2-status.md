# Onda 2 — segurança, observabilidade e recuperabilidade

**Data de corte:** 14 de julho de 2026

**Estado:** corte final local da Onda 2C.1 aprovado; a recuperação da API no
Railway pertence ao corte anterior. Esta fatia ainda não foi observada em
produção e precisa ser promovida e exercitada em homologação compartilhada.

## Resultado executivo

A Onda 2 agora possui, em ambiente local descartável, uma cadeia operacional
comprovada entre API, PostgreSQL, Redis, worker, broker compatível com Kafka e
uma pilha de observabilidade completa. Projeções, deadlines e relay de outbox
têm caminho recuperável; a operação enxerga heartbeat, profundidade, idade,
falhas, lag, leases expirados e dead-letter; API e worker podem produzir traces
redigidos por OTLP. Uma Inbox transacional agora deduplica redelivery da mesma
linha do outbox para efeitos confirmados no mesmo PostgreSQL. API e worker agora
também possuem shutdown globalmente limitado, inclusive quando banco ou
telemetria deixam Promises pendentes. Carga operacional e alertas agora também
são jobs do worker, sem timers globais na API/worker de produção. A fundação de
idempotência da Sinapse ganhou estado singleton, slot canônico de previsão e
consolidação serializada, embora seus quatro timers ainda não tenham sido
extraídos. O contrato temporal do BullMQ agora usa identidade e ID canônicos do
scheduler, e a DLQ ganhou reconciliação periódica e tombstone de redrive.

Na régua conservadora do programa, o corte fica em P0 93%, P1 62%, P2 15% e
P3 0%: **53% do programa** e **78% da fundação P0+P1**. A faixa adversarial
permanece em 50–53% do programa e 72–78% da fundação, pois evidência local não
equivale a homologação ou produção.

Internamente, a Onda 2C está em aproximadamente **35%**: dois dos seis timers
globais restantes foram extraídos e a base transacional dos quatro monitores de
IA foi endurecida. Essa leitura de execução não altera os percentuais oficiais
antes de CI, Railway e homologação.

Os incrementos mais recentes acrescentaram vinte e quatro capacidades ao corte
anterior:

1. prova real com API produtora e worker consumidor em PIDs separados, Redis
   real, PostgreSQL em schema descartável e limpeza automática;
2. heartbeat distribuído, snapshot fail-closed, métricas Prometheus e readiness
   operacional do BullMQ;
3. redrive manual da DLQ com superadmin, MFA/step-up, CSRF, rate limit, lock,
   confirmação exata, job idempotente e auditoria antes do enqueue;
4. extração de `outbox.relay` para o worker, sem manter transação de banco
   aberta durante I/O com Kafka;
5. OpenTelemetry iniciado antes do framework na API e no worker, com spans de
   HTTP/Express/PostgreSQL/jobs/outbox e propagação confiável até o Kafka;
6. preflight de produção sanitizado antes de migrations e start, manifests
   separados de API/worker, readiness de banco e contrato executável no CI;
7. claim atômico do outbox com `SKIP LOCKED`, fencing, recuperação de leases
   expirados, backoff limitado, ordem por tenant/partição e dead-letter;
8. listagem sanitizada e redrive transacional do dead-letter do outbox, com
   confirmação exata, superadmin vigente, MFA/step-up, rate limit e auditoria;
9. FKs independentes de tenant para Event Store, outbox e idempotência, além de
   versão de agregado protegida por lock transacional;
10. stack local de Collector, Tempo, Prometheus, Alertmanager, Blackbox e
    Grafana, com dashboard, regras testadas e canary sintético de trace;
11. Inbox com recibo minimizado, lock por `consumer/eventId`, hash canônico,
    validação de JSON limitada a 64 níveis, 10.000 nós e 1 MiB, além de retenção
    `ARCHIVE_ONLY` por 1.825 dias;
12. quarentena distribuída do publisher, criada junto com `markFailed` na mesma
    transação, heartbeat singleflight, claim revalidado no banco e ciclos
    pausados de forma explícita em todas as réplicas;
13. prova Kafka multiprocesso determinística: `low=0`, `high=1`, um único record,
    commit PostgreSQL no Child A seguido de crash sem commit do offset e
    redelivery no Child B como duplicata, com handler zero, offset confirmado,
    um recibo, um efeito e nenhum payload nos logs;
14. shutdown idempotente de API e worker com watchdog global de 30 segundos:
    `application.close()` recebe dois terços do orçamento, telemetria recebe o
    restante, timeout mantém o timer referenciado e força `exit(1)`, rejeições
    tardias permanecem observadas e o pool PostgreSQL é encerrado em `finally`;
15. `operational-load.capture` e `operational-alerts.scan` movidos para BullMQ,
    usando slot canônico do scheduler, kill switch revalidado no worker e
    fallback inline restrito a development/test;
16. carga com ID determinístico, snapshot/evento atômicos, dedupe e descarte de
    execução superada; alertas com compare-and-set, auditoria transacional e
    falha propagada para retry/DLQ; Sinapse com `stateKey`, slot de previsão e
    consolidação idempotente na migration `20260714003000_ai_state_idempotency`;
17. faixa crítica de BullMQ protegida por prioridades e concorrência mínima `3`,
    com duas conexões do pool reservadas para controle/health;
18. lease PostgreSQL durável com heartbeat, expiração e fencing, watermark de
    alertas e redrive DLQ v2 preservando o `scheduledAt` canônico;
19. Pattern e Consolidation monotônicos: retry antigo nunca regride `computedAt`
    nem incrementa recorrência depois de um estado mais novo;
20. FKs compostas tenant/filial para `AiInsight`, `AiForecast` e snapshot
    operacional, com preflight fail-closed e índices únicos online;
21. logs novos sem mensagem/stack/IDs crus e provas PostgreSQL com dois pools,
    rollback real, concorrência, backfill legado e execução fora de ordem;
22. scheduler v2 fail-closed: `schedulerId` igual a `repeatJobKey`, epoch
    extraído do ID `repeat:<schedulerId>:<epoch>` e `prevMillis`, quando existe,
    usado somente como cross-check; `job.timestamp` deixou de ser relógio de
    negócio;
23. reconciler da fila principal no startup e a cada 60 segundos, limitado a
    5 × 100 failures por ciclo, com IDs determinísticos, envelope sanitizado e
    tombstone de redrive por 30 dias verificado antes/depois da escrita;
24. rollout recovery-safe em duas fases: API faz pre-migration → migrate →
    strict, worker espera strict por até 180 segundos, e ambos repetem strict no
    start contra o mesmo schema/search path.

Isso **não equivale a prontidão de produção**. Collector/backend, dashboard,
alertas e um broker real foram exercitados somente no notebook local, em
topologia single-node e com receiver de alertas nulo. Homologação compartilhada,
TLS/mTLS, armazenamento durável, alta disponibilidade, error tracking e carga
sustentada continuam pendentes. Retenção com KMS/object lock, os quatro timers
da Sinapse, RLS universal, OpenAPI/webhooks/SDK, design system/WCAG, pentest e pilotos
continuam sendo gates. Também não há consumer Kafka produtivo: os dois children
da prova são um harness, não um serviço implantável. O autopilot permanece
suspenso.

## Controles acumulados

### Identidade, autorização e recuperação

- MFA TOTP e códigos de recuperação Argon2id;
- desafios opacos, replay bloqueado e step-up em mutações privilegiadas;
- superadmin e impersonação endurecidos;
- revogação por `authVersion` e refresh tokens;
- auditoria fail-closed nas alterações críticas;
- backup verificável e restore drill em banco temporário.

Runbooks: [MFA TOTP](./mfa-totp-operacao.md) e
[backup e restore](./backup-e-restore.md).

### Isolamento multitenant e consistência

- inventário de 84 models Prisma;
- 40 relações críticas protegidas por chaves compostas;
- 47 constraints verificadas por contrato executável;
- testes PostgreSQL reais que rejeitam relações cruzadas entre tenants;
- locks/invariantes para mesa, caixa, pagamentos e execução de ações de IA;
- reconciliação de eventos e projeções nos agregados operacionais principais.

RLS continua condicionada a contexto transacional universal com `SET LOCAL`
em API, worker, jobs e superadmin. Ativá-la parcialmente criaria isolamento
inconsistente. Matriz: [isolamento multitenant](./matriz-isolamento-multitenant.md).

### Background jobs e outbox

- processo `worker` dedicado e BullMQ para `projection.catch-up`,
  `deadline.scan`, `operational-load.capture`, `operational-alerts.scan` e
  `outbox.relay`;
- scheduler e IDs estáveis, retry/backoff, locks e DLQ v2 sanitizada;
- worker fixa papel, modo, timers e `service.name` antes de carregar AppModule;
- heartbeat efêmero com TTL e remoção do próprio membro no shutdown;
- sinais `SIGTERM`/`SIGINT` compartilham um único shutdown limitado a 30
  segundos; timeout força código de saída 1 depois de tentar aplicação,
  telemetria e fechamento do pool;
- readiness falha fechado por ausência de worker, snapshot expirado, DLQ, lag
  ou producer indisponível;
- redrive exclusivamente manual e desabilitado por padrão;
- outbox reivindica um evento atomicamente com `FOR UPDATE SKIP LOCKED`,
  fencing por lease, recuperação de `PROCESSING` expirado e publicação fora da
  transação;
- ordem é preservada por tenant/partição; dead-letter bloqueia sucessores até
  reconciliação e redrive manual transacional, desabilitado por padrão;
- timeout de resultado ambíguo grava quarentena e falha do evento na mesma
  transação; todas as réplicas revalidam essa pausa no banco antes do claim;
- heartbeat da quarentena é singleflight e ciclos pausados retornam
  `paused=publisher_quarantined`, sem transformar pausa operacional em exceção;
- transações críticas de lease, claim, quarentena e heartbeat aplicam
  `statement_timeout` local, limites Prisma e deadline externo finitos; o
  orçamento precisa caber nos intervalos e TTLs validados;
- Inbox cria o recibo minimizado antes do handler, confirma `processedAt` com
  `clock_timestamp()` depois do efeito e faz rollback de ambos em qualquer falha;
- o scheduler v2 exige `data.schedulerId === job.repeatJobKey`, extrai o epoch
  do ID depois do prefixo calculado com o scheduler ID completo e usa
  `opts.prevMillis`, quando presente, apenas para confirmar igualdade;
- `job.timestamp` é horário de enqueue e não participa do slot v2; v1 existe
  somente como compatibilidade e qualquer divergência temporal falha fechado;
- carga usa slot canônico, ID determinístico por filial/execução, transação única
  para snapshot/evento e resultados explícitos `deduplicated`/`superseded`;
- alertas usam compare-and-set e auditoria na mesma transação; falha parcial
  volta ao BullMQ para retry/DLQ; watermark durável impede retry temporal antigo;
- a lease global é uma linha renovável com `ownerToken` e fencing; não mantém
  transação/conexão PostgreSQL aberta durante handlers;
- redrive usa envelope v2 e exige `scheduledAt` canônico para carga/alertas;
  jobs não temporais aceitam `null` com timestamp manual controlado, enquanto
  jobs temporais v1 sem identidade/instante canônicos são recusados;
- failures finais são reconciliados no startup e a cada 60 segundos, no máximo
  5 × 100 por ciclo, com ID determinístico e erro sanitizado;
- tombstone Redis de 30 dias é consultado antes/depois da escrita para que o
  reconciler não ressuscite uma DLQ redirigida; se perder a corrida, remove a
  DLQ recriada e o source ainda em `failed`;
- os kill switches de carga e alertas são revalidados antes do efeito;
- produção sem Redis nunca cai silenciosamente para timers na API; o fallback
  inline de carga e alertas existe somente em development/test.

Essa garantia é “effectively-once” apenas para redelivery da mesma linha do
outbox e efeitos que usam o `TransactionClient` da mesma transação PostgreSQL.
Ela não torna o Kafka exactly-once, não cancela sends já em voo e não protege
efeitos externos executados diretamente pelo handler.

Os quatro timers da Sinapse continuam fora da fila. Runbook:
[background jobs](./background-jobs-operacao.md).

### Observabilidade e tracing

- request ID seguro, W3C Trace Context e contexto assíncrono mínimo;
- logs HTTP estruturados sem body, query, credenciais, usuário ou tenant;
- métricas de HTTP, processo, PostgreSQL, BullMQ, outbox e Inbox;
- `/api/health/background-jobs` retorna 503 quando a fila está degradada ou a
  produção ficou sem Redis/tentou usar `inline` bloqueado;
- `/api/health/operations/outbox` força refresh e falha fechado para operação;
  `/api/health/ready` continua medindo somente a dependência de banco para não
  acoplar disponibilidade HTTP ao broker;
- OTel/OTLP na API e no worker, desabilitado por padrão;
- instrumentação HTTP/Express/`pg`, spans de jobs e `outbox.publish`;
- allowlist final remove URL, IP, SQL, parâmetros, mensagens, stacks, host e
  argumentos do processo antes da rede;
- `traceparent` gerado pelo servidor segue HTTP → outbox → Kafka; valor
  fornecido pelo chamador é removido do envelope confiável;
- composição local com Collector, Tempo, Prometheus, Alertmanager, Blackbox e
  Grafana; tags e digests SHA-256 imutáveis, filesystem endurecido, dashboard
  provisionado e 15 regras de alerta testadas.

BullMQ não recebe contexto externo nesta fatia e WebSocket ainda não propaga
trace. As métricas da Inbox são mantidas em memória pelo worker do consumer de
prova, que ainda não possui endpoint Prometheus coletado. Baselines:
[observabilidade](./observabilidade-baseline.md) e
[OpenTelemetry/OTLP](./opentelemetry-otlp.md).

### Retenção, LGPD e Sinapse

- política `2026-07-13.v1`, dry-run, legal hold, archive AES-256-GCM, manifest e
  SHA-256;
- purge limitado, serializado e protegido por opt-in/confirmação;
- eventos, auditoria e decisões de IA sem exclusão destrutiva automática;
- recibos minimizados da Inbox em `ARCHIVE_ONLY` por 1.825 dias; purge proibido
  até o horizonte de replay e o restore serem comprovados;
- baseline LGPD com papéis, inventário, incidentes, direitos e gates jurídicos;
- eval set sintético/versionado com nove cenários de grounding, recusa, prompt
  injection e isolamento entre tenants;
- gate offline para segurança, factualidade, custo e latência;
- linguagem de “associação observacional” no lugar de causalidade indevida;
- estado singleton de perfil/hipóteses protegido por `stateKey`, previsão de
  ocupação first-writer-wins por slot canônico e consolidação serializada com
  retry da mesma execução idempotente.

Ainda faltam ratificação jurídica, infraestrutura KMS/object lock, shadow
traffic, red team, extração dos quatro timers da Sinapse e dados representativos
de restaurantes reais. O autopilot permanece suspenso.

### CI e frontend

- workflow com instalação imutável, gates de tenant/MFA/IA/linguagem,
  observabilidade, lint, typecheck, build, unitários, integração e E2E;
- Redis e Redpanda efêmeros, prova API ↔ worker e prova outbox → broker → Inbox
  após o build, com consumers em PIDs separados e offset manual no workflow;
- quatro pacotes passam no lint, typecheck aplicável e build;
- MFA responsivo e orçamento explícito para warnings históricos.

O workflow foi atualizado, mas a execução remota do GitHub Actions ainda não
foi observada neste corte. O frontend continua sem design system único, WCAG
sistemático, cobertura especializada e URLs reais por entidade.

## Evidência executada sobre o estado combinado

| Barreira                              |                                                      Resultado |
| ------------------------------------- | -------------------------------------------------------------: |
| Instalação `--frozen-lockfile`        |                                                       aprovada |
| Auditoria de dependências de produção |                              nenhuma vulnerabilidade conhecida |
| Contrato multitenant                  |                       84 models / 40 relações / 47 constraints |
| Runtime MFA                           |                   geração, verificação, replay e URI aprovados |
| Eval offline da Sinapse               |                                     9/9; 0 falhas de segurança |
| Linguagem científica                  |                                                  gate aprovado |
| Lint do monorepo                      |                                          4/4 pacotes aprovados |
| Typecheck do monorepo                 |                                                       aprovado |
| Build do monorepo                     |                        API, worker, web, admin e bar aprovados |
| Testes unitários da API               |                              125 suítes / 647 testes aprovados |
| Watchdog de shutdown                  |          30 s global; 2/3 aplicação; 1/3 telemetria; `exit(1)` |
| Preflight de deploy                   |                                 2 suítes / 24 testes aprovados |
| Contrato Railway estático             |          migration owner, readiness e worker isolado aprovados |
| Testes de integração                  |                                14 suítes / 60 testes aprovados |
| Timeout SQL real do outbox            |         `pg_sleep(10)` cancelado; conexão reutilizável no pool |
| E2E                                   |                                     1 suíte / 1 teste aprovado |
| Banco descartável                     |                               50 migrations; schemas removidos |
| API + worker + Redis locais           |                      PIDs separados; `deadline.scan` concluído |
| Jobs de carga e alertas               |    slot v2 canônico; kill switch; retry/DLQ e dedupe aprovados |
| Reconciliação da DLQ                  |   startup + 60 s; 5 × 100/ciclo; ID determinístico e tombstone |
| Idempotência de estado da Sinapse     | `stateKey`, forecast slot e consolidação concorrente aprovados |
| Limpeza da prova                      |               13 chaves, 2 PIDs e schema descartável removidos |
| Outbox + broker Redpanda local        |                falha → retry → `PUBLISHED`; `low=0` / `high=1` |
| Inbox Kafka multiprocesso             |  Child A crash sem offset; Child B duplicate; 1 receipt/effect |
| Privacidade da prova Kafka            |                           payload sentinela ausente das saídas |
| Deadline absoluto do publish          |    quarentena inicial + `markFailed` atômicos; ciclos pausados |
| Compatibilidade KafkaJS/Node 24       |                    patch mínima; prova real sem timer negativo |
| Validadores de observabilidade        |        6 componentes por parsers oficiais; 15 regras aprovadas |
| Stack local de observabilidade        |        serviços/targets internos saudáveis; dashboard presente |
| Canary OTLP local                     |            Collector 200; span encontrado no Tempo na 1ª busca |
| Smoke OTel com config inválida        |                    health 200; tracing desligado com segurança |
| Smoke OTel com collector indisponível |                         health 200 antes/depois; processo vivo |
| Privacidade do smoke OTel             |            segredo, e-mail, token e endpoint ausentes dos logs |

As suítes e a stack de observabilidade não tocaram produção. Separadamente, o
incidente do Railway confirmou a aplicação da migration aditiva
`20260713220000_retention_controls`; o redeploy corrigido terminou `SUCCESS` e
liveness/readiness responderam `200`.
Nenhum purge real foi executado. As migrations
`20260713234000_outbox_recovery_invariants`,
`20260713235500_transactional_inbox` e
`20260713235900_distributed_outbox_quarantine` pertencem ao commit `a768a887`;
o usuário confirmou push e deploy Railway sem crash. Isso comprova o plano de
deploy, mas ainda não substitui sinais de API + worker, lag convergente e DLQ
vazia. Nenhuma execução em produção da Onda 2C.1 foi observada neste corte. A
primeira promoção falha fechado se encontrar vínculos legados entre tenants.
As migrations `20260714003000` a `20260714004100` foram aplicadas somente nos
schemas descartáveis desta fatia. Elas adicionam chaves opcionais, FKs compostas,
coordenação durável e índices online sem converter os quatro monitores da
Sinapse em jobs. No próximo deploy, a API executa automaticamente
`pre-migration` → migrations → `strict` e repete `strict` no start. O worker
espera `strict` por até 180 segundos no predeploy e o repete no start. Antes
disso, `PATTERN_MONITOR_ENABLED`, `CONSOLIDATION_MONITOR_ENABLED`,
`OUTCOME_MONITOR_ENABLED`, `INITIATIVE_MONITOR_ENABLED`,
`ALERTS_ENGINE_ENABLED` e `DEADLINE_MONITOR_ENABLED` devem estar em `false`.
Depois do sucesso, alertas/deadlines podem voltar; os quatro writers da Sinapse
permanecem desligados. O modo estrito valida o catálogo exato e raw SQL/ORM
usam o mesmo schema/search path.

Se `CREATE INDEX CONCURRENTLY` for interrompido e deixar índice inválido, a
recuperação é: `DROP INDEX CONCURRENTLY IF EXISTS <índice>`,
`prisma migrate resolve --rolled-back <migration>` e novo deploy. Não se marca
a migration como aplicada para contornar catálogo parcial.
A prova de processo exercitou Redis/BullMQ/PostgreSQL, dois children consumidores
e um Redpanda single-node, mas não failover, TLS, carga, Redis multi-host ou
Kafka multi-broker. O efeito usado pela Inbox é sintético, não um consumer de
domínio implantado. O canary
OTLP comprovou o pipeline local e um span sintético sem dados pessoais; ainda
falta uma inspeção representativa em homologação compartilhada.

## Riscos residuais explícitos

- observabilidade restrita a composição local single-node, sem TLS, HA,
  armazenamento durável, receiver real, SSO ou error tracking;
- propagação distribuída ainda incompleta em BullMQ e WebSocket;
- watchdog de shutdown passou no teste focado, mas o grace period efetivo do
  orquestrador ainda precisa ser observado em homologação;
- Kafka/Redpanda provado somente em broker local único; falha prolongada,
  multi-broker, TLS e rebalanceamento ainda não;
- a Inbox comprovou redelivery da mesma linha e efeitos no mesmo PostgreSQL,
  mas não existe consumer Kafka produtivo nem identidade de evento estável para
  replay histórico; hoje o `eventId` é o ID da linha do outbox;
- crash do relay depois do send e send que conclui tarde continuam sem prova;
  a quarentena pausa novos ciclos, mas não cancela sends já em voo;
- métricas da Inbox estão na memória do worker não coletado e registros
  expirados da quarentena ainda não têm cleanup;
- os quatro timers da Sinapse ainda não foram extraídos; `stateKey`, slot de
  previsão e consolidação transacional são fundação, não ownership de worker;
- redrive de background cruza Redis e PostgreSQL sem transação distribuída:
  tombstone/IDs fecham retries e corridas conhecidas, mas não existe journal DB
  crash-atômico nesta fatia;
- Redis de rate limit/realtime e Anthropic sem probes operacionais completos;
- retenção sem KMS/object lock, scheduler/alertas e restore de arquivo em
  homologação; particionamento depende de medição;
- RLS depende de contexto transacional universal;
- recuperação administrativa de MFA ainda sem dupla aprovação;
- CSS global em aproximadamente 621 kB, chunk principal em 504 kB e Three.js em
  732 kB;
- faltam OpenAPI estável, webhook assinado, SDK, billing, PDV/fiscal, pentest e
  pilotos reais.

## Próximo incremento imediato

1. continuar a Onda 2C, hoje em aproximadamente 35%: extrair os quatro timers da
   Sinapse e implantar um consumer Kafka produtivo apoiado na Inbox;
2. promover a fatia com as seis flags de writers em `false`, respeitar a ordem
   pre-migration → migrate → strict, recuperar eventual índice inválido pelo
   runbook e monitorar API/worker no Railway sem mutação silenciosa;
3. levar a stack de observabilidade para homologação compartilhada com rede
   privada, TLS/mTLS, storage durável, receiver real, SSO/RBAC e error tracking;
4. provar outbox/Kafka em topologia de homologação, incluindo indisponibilidade
   prolongada, multi-broker, crash-after-send, tardy-send e reconciliação;
5. exercer retenção com KMS/object lock e restore de arquivo;
6. publicar OpenAPI, primeiro webhook assinado e SDK mínimo;
7. iniciar design system, rotas reais, testes frontend, WCAG e orçamento de
   performance mobile;
8. preparar pentest e selecionar 3–10 design partners.

## Critério de passagem

A passagem para piloto exige observabilidade exercitada fora da máquina local,
Redis/Kafka operados com runbooks e alertas, retenção/restauração em
homologação, integração observável ponta a ponta e fluxo crítico de frontend
testado. Autonomia só pode abrir em canário com kill switch, responsável de
incidente e métricas financeiras previamente definidas.
