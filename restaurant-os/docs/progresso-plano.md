# Progresso executivo do plano

**Data de corte:** 14 de julho de 2026

**Régua:** conclusão comprovada, não volume de código ou esforço gasto.

## Resultado

| Horizonte                                 | Peso no programa |    Conclusão | Contribuição ponderada |
| ----------------------------------------- | ---------------: | -----------: | ---------------------: |
| P0 — consistência e segurança fundacional |              30% |          93% |              27,9 p.p. |
| P1 — plataforma operacional e Onda 2      |              35% | 65,35% ≈ 65% |             22,87 p.p. |
| P2 — produto, mercado e operação real     |              25% |          15% |              3,75 p.p. |
| P3 — estratégia de escala                 |              10% |           0% |                 0 p.p. |
| **Programa completo**                     |         **100%** |              |       **54,52% ≈ 55%** |

A fundação técnica ativa, considerando somente P0 e P1 com o mesmo peso, está
em **79,175% ≈ 79%**. O programa completo chegou a 55%, mas isso não significa
que o produto está pronto para produção: a parte ainda aberta concentra
homologação, integração, mercado, fiscal, frontend, pentest e operação real.
Os cálculos ponderados usam a maturidade exata de P1, `65,35%`; `65%` é apenas
o headline arredondado.

A execução interna da Onda 2C está em aproximadamente **85%**. Carga, alertas,
Pattern, Outcome e Consolidation saíram dos timers globais de produção para o
worker; Initiative está catalogada, mas hard-blocked. O primeiro corte da Onda
2C.3 foi promovido no Railway com CI 4/4 verde e a mesma revisão na API, worker e
web. A limpeza terminal produtiva resolveu 13 grupos, 26 envelopes e 13 falhas
fonte sem replay; após dois ciclos do reconciler, DLQ e lag permaneceram em zero,
o health operacional voltou a `200` e o descarte foi restaurado para `false`.
O segundo corte está validado localmente e leva a lease até as transações
persistentes de carga, alertas, Pattern, Outcome, recuperação de ações e
Consolidation, mas ainda aguarda CI/deploy. Os canários Sinapse ainda não foram
executados. Consumer Kafka produtivo, efeitos externos cercados e fila crítica
dedicada continuam pendentes.

Uma leitura adversarial atribui P0 85%, P1 60%, P2 15% e P3 0%: ela penaliza
RLS não universal e não converte validação local em crédito de
homologação/produção. Essa leitura resulta em **50,25% ≈ 50%** e coloca a
fundação em **72,5% ≈ 73%**. Portanto, a posição honesta é **50–55% do
programa** e **73–79% da fundação P0+P1**.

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

### Decomposição do P1

| Subfrente P1                        | Peso dentro do P1 | Maturidade comprovada |     Contribuição |
| ----------------------------------- | ----------------: | --------------------: | ---------------: |
| CI obrigatório e testes isolados    |               15% |                   94% |        14,1 p.p. |
| Observabilidade, tracing e operação |               20% |                   80% |        16,0 p.p. |
| Workers, filas e recuperabilidade   |               15% |                   95% |       14,25 p.p. |
| Retenção e ciclo de vida            |               15% |                   50% |         7,5 p.p. |
| Design system, WCAG, rotas e mobile |               15% |                   30% |         4,5 p.p. |
| OpenAPI, webhooks e SDK             |               10% |                    5% |         0,5 p.p. |
| Evals e linguagem científica da IA  |               10% |                   85% |         8,5 p.p. |
| **P1 calculado**                    |          **100%** |                       | **65,35% ≈ 65%** |

O ganho de 55% para 65% em P1 vem de evidência local acumulada: pilha completa com
Collector, Tempo, Prometheus, Alertmanager, Blackbox e Grafana; dashboard
provisionado; 15 alertas testados; trace sintético percorrendo Collector →
Tempo; relay provado contra um broker Redpanda real; recuperação segura de
leases e dead-letter do outbox; Inbox transacional; quarentena distribuída do
publisher; extração de Pattern, Outcome e Consolidation; lease/watermark com
recuperação após reentrada; e validadores executáveis no workflow. A prova Kafka corrigida
observou um único record no tópico (`low=0`, `high=1`), commit PostgreSQL seguido
de crash antes do offset, redelivery deduplicada e exatamente um recibo/efeito.
O crédito permanece parcial porque a execução remota deste corte, a homologação
compartilhada, TLS, alta disponibilidade, receivers reais e carga sustentada
ainda não foram comprovados.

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

### P1 — 65%

Entregue ou substancialmente concluído:

- CI com instalação imutável, lint, typecheck e build do monorepo verdes; matriz
  local com 137 suítes/735 testes unitários, 16/66 de integração e 2 suítes/6
  testes E2E;
- prova multiprocesso aprovada com API/worker separados, Redis real, schema
  PostgreSQL descartável, Deadline e os três ciclos Sinapse extraídos;
- métricas, logs, readiness, correlação e OTel/OTLP em API/worker;
- shutdown de API/worker com watchdog global de 30 segundos, orçamento limitado
  para aplicação/telemetria, saída forçada em timeout e fechamento do pool
  PostgreSQL tentado em `finally`;
- spans de jobs/outbox e `traceparent` confiável até Kafka;
- stack local reproduzível de Prometheus, Alertmanager, Blackbox, Collector,
  Tempo e Grafana, com tags e digests SHA-256 imutáveis, dashboard e 15 regras
  testadas;
- prova local outbox → broker Redpanda, incluindo falha, retry, um único record,
  crash do primeiro consumer depois do commit PostgreSQL e redelivery na qual o
  segundo consumer não executou novamente o handler;
- endpoint operacional `/api/health/operations/outbox` fail-closed, mantendo o
  health principal restrito à dependência de banco;
- nove definições registradas e oito executáveis no BullMQ, com heartbeat, lag,
  DLQ e redrive manual; Initiative está catalogada, mas bloqueada;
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
  acessíveis; parser/serializador possui 3 testes e o corte passou em 390 × 844
  sem overflow horizontal.

Principais lacunas:

- promoção da observabilidade para homologação compartilhada, storage durável,
  TLS/mTLS, HA, receiver real, error tracking, orçamento de término do
  orquestrador e carga sustentada;
- Kafka/Redis de homologação, topologia multi-broker, TLS, failover e tracing
  BullMQ/WebSocket;
- consumer Kafka produtivo; crash do relay depois do send, send que conclui
  tarde e replay histórico com identidade estável ainda não foram provados;
- métricas da Inbox ainda vivem na memória do worker não coletado e registros
  expirados da quarentena ainda não possuem cleanup operacional;
- os três ciclos Sinapse extraídos foram promovidos desligados, mas ainda não
  foram ativados/observados em produção; Initiative e autopilot permanecem
  suspensos;
- fence/`AbortSignal` alcança as escritas PostgreSQL dos handlers extraídos, mas
  efeitos externos não compartilham o commit e a fila compartilhada não reserva
  capacidade crítica;
- o commit `fcb4e6ca` foi promovido em API, worker e web, com flags equivalentes
  fixadas como `false` na API e no worker; ainda não existe verificação cruzada
  automática entre réplicas;
  Outcome precisa de índice/cursor para backlog histórico, e decisão/feedback
  ainda precisam de FKs compostas tenant/filial no banco;
- redrive e descarte da DLQ agora compartilham lock/tombstone terminal e journal
  PostgreSQL recuperável; provas reais cobrem descarte, redrive, decisão
  concorrente, retry, legado, reparo e retomadas `REQUESTED`/`REDIS_FENCED`.
  A execução controlada em produção resolveu os 13 grupos históricos, preservou
  a auditoria e terminou com DLQ zero, lag zero e health `200`;
- KMS/object lock, restore de arquivo e particionamento medido;
- design system único, auditoria WCAG sistemática, cobertura de componentes e
  performance mobile; rotas reais e o primeiro baseline acessível já existem;
- OpenAPI estável, webhook assinado e SDK.

### P2 — 15%

Há base técnica para piloto — MFA, restore, isolamento, auditoria, filas e
observabilidade — mas faltam os resultados que definem esta fase:

- integração real com um PDV/fiscal brasileiro;
- piloto com 3–10 restaurantes;
- medição dos oito indicadores operacionais/financeiros;
- planos, quotas e billing;
- segredos centralizados, drills de infraestrutura e pentest externo.

### P3 — 0%

A escolha entre control plane integrável e suíte fiscal/offline/hardware
continua aberta. Fechá-la antes de integração e piloto seria uma decisão sem
evidência suficiente.

## Próximos gates que mais aumentam a prontidão

1. ativar Pattern isoladamente na API e no worker e observar ao menos um
   intervalo completo; desligá-lo antes do canário isolado de Outcome e desligar
   Outcome antes do canário de Consolidation. Initiative permanece desligada;
2. concluir a Onda 2C promovendo o segundo corte cercado, tratando efeitos
   externos, criando fila/worker crítico dedicado e consumer Kafka produtivo
   usando a Inbox transacional;
3. promover observabilidade e Redis/Kafka para homologação compartilhada, com
   TLS, receivers reais, retenção durável e falhas exercitadas;
4. retenção real com KMS/object lock e restore de arquivo;
5. OpenAPI + webhook assinado + SDK mínimo;
6. design system, WCAG, testes frontend, rotas reais e performance;
7. integração PDV/fiscal e design partners;
8. pentest antes de autonomia ou piloto ampliado.

## Regra para atualizar a porcentagem

O percentual só muda com evidência anexável: teste aprovado, drill registrado,
integração funcionando, execução de CI observada, relatório de pentest ou
métrica de piloto. Estimativa de esforço, quantidade de arquivos e expansão de
escopo não movem a régua.
