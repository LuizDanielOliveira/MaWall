# Progresso executivo do plano

**Data de corte:** 13 de julho de 2026  
**Régua:** conclusão comprovada, não quantidade de código produzido.

## Resultado

| Horizonte | Peso no programa | Conclusão | Contribuição ponderada |
| --- | ---: | ---: | ---: |
| P0 — consistência e segurança fundacional | 30% | 90% | 27,0 p.p. |
| P1 — plataforma operacional e Onda 2 | 35% | 45% | 15,75 p.p. |
| P2 — produto, mercado e operação real | 25% | 15% | 3,75 p.p. |
| P3 — estratégia de escala | 10% | 0% | 0 p.p. |
| **Programa completo** | **100%** |  | **46,5% ≈ 47%** |

A fundação técnica ativa, considerando apenas P0 e P1 com o mesmo peso, está em
**67,5% ≈ 68%**. Essa segunda métrica ajuda a distinguir engenharia entregue de
validação comercial, fiscal e operacional ainda não realizada.

Uma auditoria independente mais adversarial atribuiu P0 82%, P1 45%, P2 15% e
P3 25% — dando crédito parcial à direção estratégica, mas penalizando cobertura
não universal de projeções e RLS. O resultado ponderado foi **46,6% ≈ 47%**.
Assim, 47% é estável sob as duas leituras; a fundação P0+P1 deve ser tratada como
uma faixa conservadora de **64% a 68%**.

## Como a pontuação foi calculada

Uma frente só recebe crédito integral quando possui implementação, teste,
evidência executada e operação documentada. Código sem validação recebe crédito
parcial; documento sem controle executável recebe pouco ou nenhum crédito.
Piloto, pentest, integração externa e produção não são considerados concluídos
por existirem apenas no roadmap.

Os pesos refletem risco e valor:

- P0, 30%: sem consistência, autorização e isolamento, todo o restante é frágil;
- P1, 35%: transforma a fundação em plataforma operável e observável;
- P2, 25%: prova produto, integração, monetização e impacto no mundo real;
- P3, 10%: consolida a tese de escala após evidência de mercado.

## Estado por horizonte

### P0 — 90%

Entregue ou substancialmente concluído:

- escalada de privilégio, delivery e superadmin endurecidos;
- invariantes e concorrência de mesa, caixa e pagamentos;
- isolamento multitenant com constraints compostas e contrato executável;
- ações de IA transacionais, recuperáveis e idempotentes;
- reconciliação CRUD → evento → projeção e testes em schema descartável;
- revalidação/revogação de sockets e remoção de `innerHTML` inseguro;
- autopilot suspenso e baseline LGPD criado.

Os 10% restantes representam validação independente, operação prolongada,
exercícios adversariais e fechamento de exceções antes do piloto. Em especial,
o diagnóstico CRUD → evento → projeção cobre os quatro agregados principais e
RLS ainda depende de um contexto transacional universal; não se deve ler 90%
como cobertura formal de todo caminho do schema.

### P1 — 45%

Entregue ou substancialmente concluído:

- CI com instalação imutável, lint, typecheck, build, unit, integração e E2E;
- baseline de métricas, logs, readiness e correlação HTTP;
- primeira extração de timers para BullMQ e processo worker;
- política executável de retenção, legal hold, archive e purge protegido;
- MFA, step-up, backup e restore drill;
- eval set versionado da Sinapse e gate de linguagem científica;
- primeiro endurecimento de frontend e orçamento de lint.

Principais lacunas:

- tracing distribuído OpenTelemetry/OTLP, error tracking e dashboards;
- timers restantes, operação de Redis/filas, heartbeat, alertas e DLQ;
- retenção/arquivo em homologação com KMS/object lock e particionamento medido;
- design system, WCAG, testes frontend, URLs reais e performance mobile;
- OpenAPI, webhooks e SDK.

### P2 — 15%

Existem bases técnicas úteis — MFA, restore, isolamento, auditoria, métricas e
contratos — mas ainda faltam os resultados que definem esta fase:

- integração real com um PDV/fiscal brasileiro;
- piloto com 3–10 restaurantes;
- medição dos oito indicadores operacionais e financeiros definidos;
- planos, quotas e billing;
- gestão centralizada de segredos, drills de produção e pentest externo.

### P3 — 0%

A escolha entre control plane integrável e suíte completa fiscal/offline/hardware
continua deliberadamente aberta. Fechá-la antes de integração e piloto criaria
uma decisão estratégica sem evidência suficiente.

## Próximos gates que mais aumentam a prontidão

1. observabilidade distribuída e operação de filas em homologação;
2. extração dos timers restantes e retenção exercitada com infraestrutura real;
3. OpenAPI + webhook assinado + SDK mínimo;
4. primeira fatia do design system com testes e rotas reais;
5. integração PDV/fiscal e seleção dos design partners;
6. pentest antes de qualquer autonomia ou piloto ampliado.

## Regra para atualizar a porcentagem

Os percentuais devem mudar apenas com evidência nova anexável: teste aprovado,
drill registrado, integração funcionando, relatório de pentest ou métrica de
piloto. A régua não sobe por estimativa de esforço gasto nem por expansão de
escopo.
