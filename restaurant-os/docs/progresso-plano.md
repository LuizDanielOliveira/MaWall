# Progresso executivo do plano

**Data de corte:** 13 de julho de 2026  
**Régua:** conclusão comprovada, não volume de código ou esforço gasto.

## Resultado

| Horizonte                                 | Peso no programa | Conclusão | Contribuição ponderada |
| ----------------------------------------- | ---------------: | --------: | ---------------------: |
| P0 — consistência e segurança fundacional |              30% |       93% |              27,9 p.p. |
| P1 — plataforma operacional e Onda 2      |              35% |       62% |              21,7 p.p. |
| P2 — produto, mercado e operação real     |              25% |       15% |              3,75 p.p. |
| P3 — estratégia de escala                 |              10% |        0% |                 0 p.p. |
| **Programa completo**                     |         **100%** |           |       **53,35% ≈ 53%** |

A fundação técnica ativa, considerando somente P0 e P1 com o mesmo peso, está
em **77,5% ≈ 78%**. O programa completo chegou a 53%, mas isso não significa
que o produto está pronto para produção: a parte ainda aberta concentra
homologação, integração, mercado, fiscal, frontend, pentest e operação real.

Uma leitura adversarial atribui P0 85%, P1 58%, P2 15% e P3 0%: ela penaliza
RLS não universal e não converte validação local em crédito de
homologação/produção. Essa leitura resulta em **49,6% ≈ 50%** e coloca a
fundação em **71,5% ≈ 72%**. Portanto, a posição honesta é **50–53% do
programa** e **72–78% da fundação P0+P1**.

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

| Subfrente P1                        | Peso dentro do P1 | Maturidade comprovada | Contribuição |
| ----------------------------------- | ----------------: | --------------------: | -----------: |
| CI obrigatório e testes isolados    |               15% |                   92% |    13,8 p.p. |
| Observabilidade, tracing e operação |               20% |                   80% |    16,0 p.p. |
| Workers, filas e recuperabilidade   |               15% |                   82% |    12,3 p.p. |
| Retenção e ciclo de vida            |               15% |                   50% |     7,5 p.p. |
| Design system, WCAG, rotas e mobile |               15% |                   20% |     3,0 p.p. |
| OpenAPI, webhooks e SDK             |               10% |                    5% |     0,5 p.p. |
| Evals e linguagem científica da IA  |               10% |                   85% |     8,5 p.p. |
| **P1 calculado**                    |          **100%** |                       | **61,6% ≈ 62%** |

O ganho de 55% para 62% em P1 vem de evidência local nova: pilha completa com
Collector, Tempo, Prometheus, Alertmanager, Blackbox e Grafana; dashboard
provisionado; 15 alertas testados; trace sintético percorrendo Collector →
Tempo; relay provado contra um broker Redpanda real; recuperação segura de
leases e dead-letter do outbox; Inbox transacional; quarentena distribuída do
publisher; e validadores executáveis no workflow. A prova Kafka corrigida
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

### P1 — 62%

Entregue ou substancialmente concluído:

- CI com instalação imutável, lint, typecheck e build verdes; matriz local com
  116 suítes/586 testes unitários, 9/35 de integração e 1/1 E2E;
- prova multiprocesso com Redis real e schema PostgreSQL descartável;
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
- três ciclos extraídos para BullMQ, heartbeat, lag, DLQ e redrive manual;
- retenção versionada, legal hold, archive e purge protegido;
- MFA, step-up, backup e restore drill;
- eval set versionado e gate de linguagem científica;
- primeiro endurecimento frontend e orçamento de lint.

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
- timers de carga, alert engine e monitores da Sinapse;
- KMS/object lock, restore de arquivo e particionamento medido;
- design system, WCAG, testes frontend, URLs reais e performance mobile;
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

1. executar a Onda 2C: ownership exclusivo dos timers e consumer Kafka
   produtivo usando a Inbox transacional;
2. promover observabilidade e Redis/Kafka para homologação compartilhada, com
   TLS, receivers reais, retenção durável e falhas exercitadas;
3. extração dos timers restantes e retenção real com KMS/object lock;
4. OpenAPI + webhook assinado + SDK mínimo;
5. design system, WCAG, testes frontend, rotas reais e performance;
6. integração PDV/fiscal e design partners;
7. pentest antes de autonomia ou piloto ampliado.

## Regra para atualizar a porcentagem

O percentual só muda com evidência anexável: teste aprovado, drill registrado,
integração funcionando, execução de CI observada, relatório de pentest ou
métrica de piloto. Estimativa de esforço, quantidade de arquivos e expansão de
escopo não movem a régua.
