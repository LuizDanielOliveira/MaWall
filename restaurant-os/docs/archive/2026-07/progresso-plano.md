# Progresso executivo do plano

> **HISTÓRICO** — baseline declarado: corte de 15/07/2026. Superado, como fonte de ESTADO do programa, por [`docs/program/README.md`](../../program/README.md). Continua válido como contexto e evidência. Índice completo: [`docs/archive/README.md`](../README.md).

**Data de corte:** 15 de julho de 2026

**Régua:** conclusão comprovada, não volume de código ou esforço gasto.

## Resultado do corte atual

A **Onda 3 técnica tem 100% da implementação e da evidência anterior reunidas**
pela régua de execução definida para a macrofrente. Durante a publicação deste
SHA, o fechamento formal permanece em **99%**; ele passa a **100%** somente se o
próprio SHA concluir `CI` e `Security` com sucesso e permanecer saudável no
Railway. O aceite inclui a promoção da topologia, canários Kafka com
Inbox/DLQ/restart, control plane comercial, Cockpit de Impacto, onboarding,
adapters e gates automatizados de segurança, acessibilidade e performance. A
matriz requisito por requisito está em
`docs/onda3-completion-audit-2026-07-15.md` e a prova operacional em
`docs/onda3-production-acceptance-2026-07-15.md`.

| Horizonte                                 | Peso no programa | Conclusão | Contribuição ponderada |
| ----------------------------------------- | ---------------: | --------: | ---------------------: |
| P0 — consistência e segurança fundacional |              30% |       93% |              27,9 p.p. |
| P1 — plataforma operacional e Onda 2/3    |              35% |    79,05% |             27,67 p.p. |
| P2 — produto, mercado e operação real     |              25% |       15% |              3,75 p.p. |
| P3 — estratégia de escala                 |              10% |        0% |                 0 p.p. |
| **Programa completo**                     |         **100%** |           |       **59,32% ≈ 59%** |

A fundação P0+P1, normalizada pelos seus 65 pontos de peso, está em
**85,49% ≈ 85,5%**. O programa completo não está em 100% porque homologação
PDV/fiscal, cobrança externa, pilotos, impacto real, pentest e a decisão P3 não
fazem parte do encerramento técnico da Onda 3.

### Decomposição atual do P1

| Subfrente P1                        | Peso dentro do P1 | Maturidade comprovada | Contribuição |
| ----------------------------------- | ----------------: | --------------------: | -----------: |
| CI obrigatório e testes isolados    |               15% |                   99% |   14,85 p.p. |
| Observabilidade, tracing e operação |               20% |                   80% |    16,0 p.p. |
| Workers, filas e recuperabilidade   |               15% |                   98% |    14,7 p.p. |
| Retenção e ciclo de vida            |               15% |                   50% |     7,5 p.p. |
| Design system, WCAG, rotas e mobile |               15% |                   60% |     9,0 p.p. |
| OpenAPI, webhooks e SDK             |               10% |                   85% |     8,5 p.p. |
| Evals e linguagem científica da IA  |               10% |                   85% |     8,5 p.p. |
| **P1 calculado**                    |          **100%** |                       |   **79,05%** |

O 1% aberto em CI representa controles condicionais do repositório privado. Os
2% abertos em workers representam HA do broker e drills completos de rollback,
restore e saturação, além do critério de saída técnico da Onda 3. A
observabilidade ainda não foi promovida como stack gerenciada com HA; retenção
ainda carece de KMS/object lock e restore de arquivo; WCAG manual e dispositivo
real permanecem fora do gate automatizado; OpenAPI/SDK ainda não foram
homologados por parceiro externo. Esses limites reduzem o programa, mas não
reabrem a macrofrente técnica já aceita.

## Histórico do corte de 14 de julho de 2026

O placar abaixo é preservado para mostrar a evolução anterior à promoção da Onda 3. Ele não é o percentual atual.

| Horizonte                                 | Peso no programa |    Conclusão | Contribuição ponderada |
| ----------------------------------------- | ---------------: | -----------: | ---------------------: |
| P0 — consistência e segurança fundacional |              30% |          93% |              27,9 p.p. |
| P1 — plataforma operacional e Onda 2      |              35% | 65,35% ≈ 65% |             22,87 p.p. |
| P2 — produto, mercado e operação real     |              25% |          15% |              3,75 p.p. |
| P3 — estratégia de escala                 |              10% |           0% |                 0 p.p. |
| **Programa completo**                     |         **100%** |              |       **54,52% ≈ 55%** |

A fundação técnica do último corte, considerando somente P0 e P1 com o mesmo
peso, estava em **79,175% ≈ 79%**. O programa completo estava em 55%, mas isso
não significava prontidão para produção: a parte aberta concentrava
homologação, mercado, fiscal, frontend, pentest e operação real.
Os cálculos ponderados usam a maturidade exata de P1, `65,35%`; `65%` é apenas
o headline arredondado.

A execução interna da Onda 3 está em aproximadamente **92%** pela régua
adversarial deste checkpoint. Já existem no código as lanes `critical`,
`outbound` e `analytics`, o entrypoint do consumer Kafka com Inbox, a plataforma
de adapters, a Nuvem Fiscal sandbox read-only, OpenAPI/Partner API/SDK,
webhooks, onboarding, planos, entitlements, quotas, billing e o Cockpit de
Impacto. Reconciliação, replay, staging terminal, revisão de segredo e mappings
também receberam invariantes e fluxos recuperáveis.

Esse 92% mede execução e validação local da macro-onda, não conclusão do programa
nem prontidão de produção. A matriz fechou com lint, typecheck, builds e
observabilidade verdes; 198 suítes/1.100 testes unitários, 24/124 de integração,
3/13 E2E, 37 testes web, 38 contratos de acessibilidade e seis cenários em
Chrome. A prova BullMQ multiprocesso subiu API e workers `critical`, `outbound`
e `analytics`, e a resolução terminal da DLQ passou nos seis cenários. A prova
Kafka terminou com `exit 0` usando `dist/worker.js --profile=kafka-consumer` e
comprovou crash depois do commit, restart deduplicado, republicação, poison pill
sanitizada, falha transitória sem DLQ e cleanup zero. O banco passou vazio em
78/78 migrations, upgrade real 51→78, preflights estritos e drift Prisma zero.

Os 8% restantes são fronteira de promoção e operação real. Este documento
separa deliberadamente a evidência do candidato local da evidência do SHA que
será promovido. Na última inspeção, o Railway tinha somente API, web, worker,
PostgreSQL e Redis — sem broker, consumer Kafka, worker outbound ou analytics.
Também faltavam no ambiente os segredos/variáveis
da Partner API, `SECRETS_MASTER_KEY`, `METRICS_TOKEN` e `ANTHROPIC_API_KEY`;
OTel permanece desligado, Nuvem Fiscal não foi homologada e MFA precisa ser
reativado para canários protegidos por step-up. A evidência produtiva anterior
da Onda 2C continua válida, mas não comprova a Onda 3.

No último corte fechado, uma leitura adversarial atribuía P0 85%, P1 60%, P2
15% e P3 0%: ela penalizava
RLS não universal e não converte validação local em crédito de
homologação/produção. Essa leitura resulta em **50,25% ≈ 50%** e coloca a
fundação em **72,5% ≈ 73%**. Portanto, o intervalo oficial congelado permanece
em **50–55% do programa** e **73–79% da fundação P0+P1** até o fechamento da
matriz da Onda 3. Recalcular agora converteria volume de código em crédito antes
da prova.

## Como a pontuação foi calculada

Uma frente só recebe crédito integral quando possui implementação, teste,
evidência executada e operação documentada. Código sem homologação recebe
crédito parcial; documento sem controle executável recebe pouco ou nenhum.
Piloto, pentest, integração externa e produção não contam por estarem apenas no
roadmap.

Os pesos refletem risco e valor:

- P0, 30%: consistência, autorização e isolamento;
- P1, 35%: capacidade de operar, observar, recuperar e integrar;
- P2, 25%: prova de produto, monetização e impacto real;
- P3, 10%: tese de escala escolhida após evidência.

### Decomposição do P1 no último corte fechado

| Subfrente P1                        | Peso dentro do P1 | Maturidade comprovada |     Contribuição |
| ----------------------------------- | ----------------: | --------------------: | ---------------: |
| CI obrigatório e testes isolados    |               15% |                   94% |        14,1 p.p. |
| Observabilidade, tracing e operação |               20% |                   80% |        16,0 p.p. |
| Workers, filas e recuperabilidade   |               15% |                   95% |       14,25 p.p. |
| Retenção e ciclo de vida            |               15% |                   50% |         7,5 p.p. |
| Design system, WCAG, rotas e mobile |               15% |                   30% |         4,5 p.p. |
| OpenAPI, webhooks e SDK             |               10% |        5% no baseline |         0,5 p.p. |
| Evals e linguagem científica da IA  |               10% |                   85% |         8,5 p.p. |
| **P1 calculado**                    |          **100%** |                       | **65,35% ≈ 65%** |

O ganho histórico de 55% para 65% em P1 veio de evidência local acumulada: pilha completa com
Collector, Tempo, Prometheus, Alertmanager, Blackbox e Grafana; dashboard
provisionado; 15 alertas testados; trace sintético percorrendo Collector →
Tempo; relay provado contra um broker Redpanda real; recuperação segura de
leases e dead-letter do outbox; Inbox transacional; quarentena distribuída do
publisher; extração de Pattern, Outcome e Consolidation; lease/watermark com
recuperação após reentrada; e validadores executáveis no workflow. A prova Kafka anterior
observou um único record no tópico (`low=0`, `high=1`), commit PostgreSQL seguido
de crash antes do offset, redelivery deduplicada e exatamente um recibo/efeito.
O delta da Onda 3 elimina a antiga ausência de implementação de OpenAPI,
webhooks e SDK, mas ainda não recebe crédito integral: a nova matriz, a execução
remota, a homologação compartilhada, TLS, alta disponibilidade, receivers reais
e carga sustentada não foram comprovados no corte final.

## Estado por horizonte

### P0 — 93%

Entregue ou substancialmente concluído:

- escalada de privilégio, delivery e superadmin endurecidos;
- invariantes e concorrência de mesa, caixa e pagamentos;
- multitenancy com constraints compostas e contrato executável;
- vínculo independente de tenant nos registros de eventos, outbox, Inbox e
  idempotência, além de versão de agregado serializada por advisory lock;
- ações de IA transacionais, recuperáveis e idempotentes;
- reconciliação CRUD → evento → projeção nos agregados principais;
- outbox com claim atômico, fencing, recuperação de leases expirados, ordem por
  tenant/partição, backoff limitado, dead-letter, redrive transacional e
  quarentena distribuída em timeout ambíguo;
- operações SQL críticas do outbox com `statement_timeout` transacional, limites
  Prisma e deadline externo finitos, dimensionados contra heartbeat, lease e TTL;
- Inbox com recibo minimizado, lock por `consumer/eventId`, hash canônico,
  limites de JSON e efeito PostgreSQL confirmado na mesma transação;
- testes em schema descartável;
- revalidação/revogação de sockets e remoção de `innerHTML` inseguro;
- autopilot suspenso e baseline LGPD.

“Effectively-once” aqui significa somente que uma redelivery da mesma linha do
outbox não repete efeitos gravados pelo handler na mesma transação PostgreSQL.
Não significa transporte exactly-once nem protege HTTP, e-mail ou outro efeito
externo executado diretamente pelo handler. O recibo minimizado é
`ARCHIVE_ONLY` por 1.825 dias; purge permanece proibido até replay e restore
serem provados.

Os 7% restantes representam cobertura universal, validação adversarial e
operação prolongada. RLS ainda depende de contexto transacional confiável em
todos os caminhos. O `eventId` consumido ainda é o ID atual da linha do outbox,
sem identidade estável já provada para replay histórico.

### P1 — 65% no último corte fechado

Entregue ou substancialmente concluído:

- naquele corte local, instalação imutável, Prisma, lint, typecheck, builds e
  observabilidade verdes; matriz com 198 suítes/1.100 testes unitários, 24
  suítes/124 testes de integração e 3 suítes/13 testes E2E;
- prova multiprocesso aprovada com API e workers `critical`, `outbound` e
  `analytics` separados, Redis real e schema PostgreSQL descartável; a prova de
  resolução terminal da DLQ concluiu 6/6 cenários;
- métricas, logs, readiness, correlação e OTel/OTLP em API/worker;
- shutdown de API/worker com watchdog global de 30 segundos, orçamento limitado
  para aplicação/telemetria, saída forçada em timeout e fechamento do pool
  PostgreSQL tentado em `finally`;
- spans de jobs/outbox e `traceparent` confiável até Kafka;
- stack local reproduzível de Prometheus, Alertmanager, Blackbox, Collector,
  Tempo e Grafana, com tags e digests SHA-256 imutáveis, dashboard e 16 regras
  testadas;
- prova local outbox → Redpanda com `exit 0`, usando o worker compilado no
  profile `kafka-consumer`; crash/restart, deduplicação, republicação, poison
  pill sanitizada, falha transitória de banco e cleanup final comprovados;
- endpoint operacional `/api/health/operations/outbox` fail-closed, mantendo o
  health principal restrito à dependência de banco;
- na implementação daquele corte, onze definições registradas e dez executáveis no
  BullMQ, com lanes, heartbeat, lag, DLQ e redrive manual; Initiative está
  catalogada, mas bloqueada. A regressão local final dessa topologia passou;
  promoção e canários no Railway ainda estavam abertos;
- prioridades e concorrência mínima fornecem orçamento nominal, sem preempção
  nem reserva física de faixa crítica;
- lease PostgreSQL durável não prende transação durante handlers; watermark
  impede retry antigo de alertas e DLQ v2 exige `scheduledAt` canônico no
  redrive temporal, permitindo `null` controlado apenas para jobs não temporais;
- o primeiro corte 2C.3 entrega ao handler um fence monotônico, `AbortSignal`
  disparado na perda de ownership e `assertOwnedWithin(tx)`; projeções e
  deadlines validam a lease com `FOR UPDATE` dentro da mesma transação do efeito
  e não confirmam watermark depois de abort;
- o segundo corte local propaga a capability até as transações PostgreSQL de
  carga, alertas, Pattern, Outcome, recuperação de ações e Consolidation;
  recovery de ação confirma execução, auditoria, evento e o feedback aplicável
  no mesmo commit cercado, e forecast concorrente não reutiliza transação
  abortada;
- carga, alertas, Pattern, Outcome e Consolidation sem timer global em API/worker
  de produção, com fallback inline somente em development/test e kill switch
  revalidado antes do efeito;
- scheduler v2 com `schedulerId === repeatJobKey`, epoch extraído do ID canônico
  após o prefixo calculado e `prevMillis`, quando existe, usado somente como
  cross-check; `job.timestamp` não é relógio de negócio, divergências falham
  fechado e v1 permanece somente como compatibilidade;
- carga baseada no slot canônico, ID determinístico, snapshot/evento atômicos,
  dedupe e descarte de execução superada; alertas com compare-and-set, auditoria
  transacional e falha propagada para retry/DLQ;
- reconciler de failures no startup e a cada 60 segundos, limitado a 5 × 100 por
  ciclo, com envelope sanitizado, ID determinístico, tombstone terminal por 30
  dias consultado antes/depois da escrita e journal durável; na corrida, remove
  DLQ recriada e source ainda em `failed`;
- redrive/descarte com preview vinculado a `groupKey`/`scopeRevision`, journals
  de decisão e reparo, fencing, CAS e auditoria transacional; a prova obrigatória
  usa PostgreSQL, Redis, BullMQ e Worker reais para seis cenários de sucesso,
  concorrência, legado e retomada após crash;
- rotas HTTP administrativas provadas ponta a ponta com JWT vigente, identidade
  recarregada, allowlist de superadmin, CSRF, MFA, DTO, conflito 409 e rate limit;
- Pattern, Outcome e Consolidation com ownership do worker, watermarks
  monotônicos, `stateKey`, locks/CAS tenant-filial e descarte de execução fora de
  ordem; a prova de Pattern reentra após lease fantasma, e o health usa o
  watermark PostgreSQL para medir ciclos longos além da retenção do BullMQ sem
  permitir que restart da API masque atraso real;
- Outcome não deixa falha da avaliação bloquear recuperação de ações; falha por
  item agora preserva contadores, aciona retry e registra somente referência
  opaca/fingerprint, enquanto Feedback mescla sua chave na mesma transação;
- FKs compostas para os estados de IA e snapshot operacional, backfill legado
  set-based sob lock explícito, índices online e preflight em duas fases; API executa pre-migration
  → migrate → strict, worker aguarda strict por até 180 segundos, e ambos
  repetem strict no start contra o mesmo schema/search path; strict valida o
  catálogo exato;
- retenção versionada, legal hold, archive e purge protegido;
- MFA, step-up, backup e restore drill;
- eval set versionado e gate de linguagem científica;
- primeiro endurecimento frontend e orçamento de lint;
- URLs canônicas `/app/:section` e deep link de mesa, back/forward, bloqueio de
  rota sem permissão antes do render, links semânticos, skip link, foco após
  navegação, drawer mobile com contenção de foco e estados de alerta/realtime
  acessíveis; parser/serializador possui 3 testes e o corte anterior passou em
  390 × 844 sem overflow horizontal;
- OpenAPI v1 gerado pelos controllers/DTOs reais, Partner API read-only com API
  key, cursor assinado e escopos, SDK TypeScript inicial e webhooks HMAC com
  lifecycle, replay, rotação e entrega recuperável;
- control plane com profiles e manifests separados para `critical`, `outbound`,
  `analytics` e `kafka-consumer`; naquele corte o consumer possuía Inbox
  transacional e invalidação realtime, mas ainda não havia sido promovido;
- design system compartilhado, rota canônica `/app/reports/impact`, budgets de
  bundle, baseline de segurança, 37 testes web, 38 contratos determinísticos de
  acessibilidade e seis cenários Chrome aprovados. Auditoria manual WCAG ainda é
  necessária.

Principais lacunas registradas naquele corte histórico (as marcadas como
superadas foram fechadas em 15 de julho):

- promoção da observabilidade para homologação compartilhada, storage durável,
  TLS/mTLS, HA, receiver real, error tracking, orçamento de término do
  orquestrador e carga sustentada;
- **superada parcialmente em 15/07:** a topologia Kafka/Redis foi promovida com
  broker privado, autenticação TLS/SCRAM, tópicos, DLQ e consumer no Railway;
  multi-broker, failover e tracing BullMQ/WebSocket continuam abertos;
- **superada em 15/07:** o consumer Kafka e o broker passaram a existir no
  Railway e os canários de processo, relay, restart, persistência, poison pill e
  deduplicação foram executados; alta disponibilidade multi-broker continua fora
  do aceite atual;
- métricas da Inbox ainda vivem na memória do worker não coletado e registros
  expirados da quarentena ainda não possuem cleanup operacional;
- os três ciclos Sinapse extraídos foram promovidos desligados, mas ainda não
  foram ativados/observados em produção; Initiative e autopilot permanecem
  suspensos;
- fence/`AbortSignal` alcança as escritas PostgreSQL dos handlers extraídos, mas
  efeitos externos não compartilham o commit. As lanes reservam ownership por
  processo no código, porém a capacidade real ainda precisa ser provada depois
  da promoção;
- **superada parcialmente em 15/07:** a topologia observada passou a incluir as
  lanes e o consumer Kafka; as flags Sinapse permanecem desligadas e a expansão
  do autopilot continua condicionada a evidência de consistência;
  Outcome precisa de índice/cursor para backlog histórico, e decisão/feedback
  ainda precisam de FKs compostas tenant/filial no banco;
- redrive e descarte da DLQ agora compartilham lock/tombstone terminal e journal
  PostgreSQL recuperável; provas reais cobrem descarte, redrive, decisão
  concorrente, retry, legado, reparo e retomadas `REQUESTED`/`REDIS_FENCED`.
  A execução controlada em produção resolveu os 13 grupos históricos, preservou
  a auditoria e terminou com DLQ zero, lag zero e health `200`;
- KMS/object lock, restore de arquivo e particionamento medido;
- auditoria WCAG manual sistemática, leitor de tela, cobertura ampliada de
  componentes e performance mobile em dispositivo representativo;
- estabilidade externa do OpenAPI/SDK e homologação de webhooks com parceiros;
  a implementação mínima já existe, mas ainda não há consumo externo provado.

### P2 — 15% no último corte fechado

Além da base de MFA, restore, isolamento, auditoria, filas e observabilidade, a
Onda 3 já implementou planos/versionamento, entitlements, quotas com reservas,
ledger de uso, billing idempotente, onboarding e o Cockpit com os oito
indicadores. Isso é capacidade de produto; ainda faltam os resultados que
definem esta fase:

- homologação externa do adapter Nuvem Fiscal sandbox read-only e, depois, uma
  integração PDV/fiscal produtiva brasileira;
- piloto com 3–10 restaurantes;
- medição dos oito indicadores operacionais/financeiros com dados reais e
  baseline comparável;
- validação comercial de planos/preço e integração com um provedor externo de
  cobrança; o ledger e o ingest de billing já existem no backend;
- segredos centralizados, drills de infraestrutura e pentest externo.

### P3 — 0%

A escolha entre control plane integrável e suíte fiscal/offline/hardware
continua aberta. Fechá-la antes de integração e piloto seria uma decisão sem
evidência suficiente.

## Próximos gates que mais aumentam a prontidão

1. concluir `CI`, `Security` e a verificação de saúde do SHA final deste corte;
2. executar drills de rollback, restore em volume novo, saturação por lane e
   evolução do broker single-node para uma topologia com HA;
3. configurar por referência segura Partner API, `SECRETS_MASTER_KEY`, métricas,
   Anthropic e OTel; manter cada capacidade desligada até seu preflight passar;
4. reativar MFA em uma conta operacional e executar canários privilegiados de
   integração, replay, mapping, webhook e comercial. O `StepUpGuard` não deve
   ser removido ou contornado;
5. homologar a Nuvem Fiscal exclusivamente em sandbox/read-only, com secret
   handle, sync limitado, reconciliação e ausência de segredo em logs;
6. executar auditoria WCAG manual, performance mobile e
   pentest focado em RBAC, tenant, WebSocket, Partner API, webhooks e superadmin;
7. promover observabilidade compartilhada com storage durável, receiver real e
   error tracking; completar retenção com KMS/object lock e restore de arquivo;
8. iniciar design partnership com 3–10 restaurantes, validar preço/cobrança e
   medir os oito indicadores antes de ampliar autonomia ou escolher P3.

## Regra para atualizar a porcentagem

O percentual só muda com evidência anexável: teste aprovado, drill registrado,
integração funcionando, execução de CI observada, relatório de pentest ou
métrica de piloto. Estimativa de esforço, quantidade de arquivos e expansão de
escopo não movem a régua.
