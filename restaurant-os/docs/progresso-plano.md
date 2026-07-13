# Progresso executivo do plano

**Data de corte:** 13 de julho de 2026  
**Régua:** conclusão comprovada, não volume de código ou esforço gasto.

## Resultado

| Horizonte                                 | Peso no programa | Conclusão | Contribuição ponderada |
| ----------------------------------------- | ---------------: | --------: | ---------------------: |
| P0 — consistência e segurança fundacional |              30% |       92% |              27,6 p.p. |
| P1 — plataforma operacional e Onda 2      |              35% |       61% |             21,35 p.p. |
| P2 — produto, mercado e operação real     |              25% |       15% |              3,75 p.p. |
| P3 — estratégia de escala                 |              10% |        0% |                 0 p.p. |
| **Programa completo**                     |         **100%** |           |        **52,7% ≈ 53%** |

A fundação técnica ativa, considerando somente P0 e P1 com o mesmo peso, está
em **76,5% ≈ 77%**. O programa completo chegou a 53%, mas isso não significa
que o produto está pronto para produção: a parte ainda aberta concentra
homologação, integração, mercado, fiscal, frontend, pentest e operação real.

Uma leitura adversarial atribui P0 85%, P1 58%, P2 15% e P3 0%: ela penaliza
RLS não universal e não converte validação local em crédito de
homologação/produção. Essa leitura resulta em **49,6% ≈ 50%** e coloca a
fundação em **71,5% ≈ 72%**. Portanto, a posição honesta é **50–53% do
programa** e **72–77% da fundação P0+P1**.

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
| Workers, filas e recuperabilidade   |               15% |                   78% |    11,7 p.p. |
| Retenção e ciclo de vida            |               15% |                   50% |     7,5 p.p. |
| Design system, WCAG, rotas e mobile |               15% |                   20% |     3,0 p.p. |
| OpenAPI, webhooks e SDK             |               10% |                    5% |     0,5 p.p. |
| Evals e linguagem científica da IA  |               10% |                   85% |     8,5 p.p. |
| **P1 calculado**                    |          **100%** |                       |    **61,0%** |

O ganho de 55% para 61% em P1 vem de evidência local nova: pilha completa com
Collector, Tempo, Prometheus, Alertmanager, Blackbox e Grafana; dashboard
provisionado; 15 alertas testados; trace sintético percorrendo Collector →
Tempo; relay provado contra um broker Redpanda real; recuperação segura de
leases e dead-letter do outbox; e validadores executáveis no workflow. O
crédito permanece parcial porque a execução remota deste corte, a homologação
compartilhada, TLS, alta disponibilidade, receivers reais e carga sustentada
ainda não foram comprovados.

## Estado por horizonte

### P0 — 92%

Entregue ou substancialmente concluído:

- escalada de privilégio, delivery e superadmin endurecidos;
- invariantes e concorrência de mesa, caixa e pagamentos;
- multitenancy com constraints compostas e contrato executável;
- vínculo independente de tenant nos registros de eventos, outbox e
  idempotência, além de versão de agregado serializada por advisory lock;
- ações de IA transacionais, recuperáveis e idempotentes;
- reconciliação CRUD → evento → projeção nos agregados principais;
- outbox com claim atômico, fencing, recuperação de leases expirados, ordem por
  tenant/partição, backoff limitado, dead-letter e redrive transacional;
- testes em schema descartável;
- revalidação/revogação de sockets e remoção de `innerHTML` inseguro;
- autopilot suspenso e baseline LGPD.

Os 8% restantes representam cobertura universal, validação adversarial e
operação prolongada. RLS ainda depende de contexto transacional confiável em
todos os caminhos.

### P1 — 61%

Entregue ou substancialmente concluído:

- CI com instalação imutável, lint, typecheck, build, unit, integração e E2E;
- prova multiprocesso com Redis real e schema PostgreSQL descartável;
- métricas, logs, readiness, correlação e OTel/OTLP em API/worker;
- spans de jobs/outbox e `traceparent` confiável até Kafka;
- stack local reproduzível de Prometheus, Alertmanager, Blackbox, Collector,
  Tempo e Grafana, com imagens imutáveis, dashboard e 15 regras testadas;
- prova local outbox → broker Redpanda, incluindo falha, retry e publicação
  única observada pelo consumidor;
- três ciclos extraídos para BullMQ, heartbeat, lag, DLQ e redrive manual;
- retenção versionada, legal hold, archive e purge protegido;
- MFA, step-up, backup e restore drill;
- eval set versionado e gate de linguagem científica;
- primeiro endurecimento frontend e orçamento de lint.

Principais lacunas:

- promoção da observabilidade para homologação compartilhada, storage durável,
  TLS/mTLS, HA, receiver real, error tracking e carga sustentada;
- Kafka/Redis de homologação, topologia multi-broker, TLS, failover e tracing
  BullMQ/WebSocket;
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

1. promover observabilidade e Redis/Kafka para homologação compartilhada, com
   TLS, receivers reais, retenção durável e falhas exercitadas;
2. extração dos timers restantes e retenção real com KMS/object lock;
3. OpenAPI + webhook assinado + SDK mínimo;
4. design system, WCAG, testes frontend, rotas reais e performance;
5. integração PDV/fiscal e design partners;
6. pentest antes de autonomia ou piloto ampliado.

## Regra para atualizar a porcentagem

O percentual só muda com evidência anexável: teste aprovado, drill registrado,
integração funcionando, execução de CI observada, relatório de pentest ou
métrica de piloto. Estimativa de esforço, quantidade de arquivos e expansão de
escopo não movem a régua.
