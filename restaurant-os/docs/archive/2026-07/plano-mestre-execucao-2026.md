# MaWall / Restaurant OS — Plano Mestre de Execução 2026

> **HISTÓRICO** — baseline declarado: 13/07/2026. Superado, como fonte de ESTADO do programa, por [`docs/program/README.md`](../../program/README.md). Continua válido como contexto e evidência. Índice completo: [`docs/archive/README.md`](../README.md).

> Versão inicial: 13/07/2026  
> Horizonte: início imediato, fundação em 30 dias, validação comercial em 90 dias, decisão estratégica em até 6 meses  
> Estado: plano executivo para decomposição em épicos, issues, responsáveis e releases

## 0. Diagnóstico de partida

O MaWall está em um ponto incomum: **visão e amplitude de produto acima da maturidade operacional que hoje consegue sustentar com segurança**. Isso é uma oportunidade real, mas também o principal risco.

### Leitura executiva

- a proposta de coordenar salão, produção, delivery, estoque, caixa e IA em um único plano operacional é mais ambiciosa que a de muitos PDVs brasileiros;
- a Sinapse, se conectar evidência → decisão → execução → outcome, pode ser o principal diferencial;
- a base atual ainda não autoriza posicionar o sistema como infraestrutura crítica pronta para escala;
- escalada de privilégio, tenancy, concorrência financeira, gaps de evento/projeção, testes e autonomia tornam **confiança** o primeiro produto a ser entregue;
- o melhor caminho comercial é complementar sistemas instalados e provar ROI antes de assumir fiscal, TEF, offline e hardware.

### Scorecard interno inicial

Escala de 0 a 5. É uma avaliação de planejamento baseada na análise atual do repositório, não certificação independente nem pesquisa de cliente concluída.

| Dimensão                     | Agora | Alvo para piloto pago | Leitura                                              |
| ---------------------------- | ----: | --------------------: | ---------------------------------------------------- |
| visão e amplitude funcional  |   4,0 |                   4,2 | forte, mas precisa limitar WIP                       |
| diferenciação da Sinapse     |   3,2 |                   4,0 | arquitetura promissora; falta prova/eval/outcome     |
| integridade de domínio/dados |   1,8 |                   4,0 | locks, constraints e reconciliação são bloqueadores  |
| segurança e multitenancy     |   1,7 |                   4,2 | risco P0 antes de dados reais multiempresa           |
| confiabilidade/recuperação   |   1,8 |                   4,0 | testes isolados, workers, tracing e drills pendentes |
| UI/UX operacional            |   3,0 |                   4,0 | boa riqueza; falta sistema único, mobile e recovery  |
| acessibilidade/performance   |   2,0 |                   3,8 | precisa virar critério de CI e DoD                   |
| integrações/ecossistema      |   1,3 |                   3,0 | um adapter reconciliável já permite validar a tese   |
| prontidão comercial          |   1,5 |                   3,5 | ICP, oferta, pricing e pilotos ainda são hipóteses   |
| fiscal/offline/hardware      |   0,8 |                   1,5 | deliberadamente fora do wedge inicial                |

### Comparação por categoria competitiva

| Categoria                                         | Onde costuma ser forte                                                    | Onde o MaWall pode vencer                                            | Lacuna atual do MaWall                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------- |
| PDVs brasileiros, como Consumer/Goomer            | fiscal, pedido, cardápio, canais, preço acessível e implantação conhecida | coordenação multiárea, fila de exceções, explicação e outcome        | homologação, ecossistema, offline, suporte e confiança   |
| suítes nacionais enterprise, como TOTVS/Linx      | ERP, fiscal, backoffice, escala e integrações                             | velocidade de produto, experiência focada e inteligência operacional | certificação, profundidade administrativa e distribuição |
| plataformas globais, como Toast/Square/Lightspeed | pagamentos, hardware, marketplace, dados e distribuição                   | adaptação ao contexto brasileiro e control plane independente de PDV | capital, volume de dados, integrações e marca            |
| copilotos/BI genéricos                            | dashboards e geração de texto                                             | fechar o ciclo recomendação → ação → resultado no fluxo real         | evals, confiança calibrada e evidência longitudinal      |

**Posição atual:** protótipo/plataforma avançada com tese diferenciada, ainda em fase de hardening e validação, não uma suíte pronta para substituir os incumbentes.

**Posição possível em 6 meses:** control plane confiável em 15–30 unidades, com um adapter repetível, pilotos pagos, métricas de impacto e Sinapse em modo assistido.

**Posição possível em 18 meses:** camada de decisão operacional integrável e reconhecida no nicho, ou base comprovada para financiar a expansão a uma suíte completa. A escolha depende das evidências descritas no Gate G4.

## 1. Decisão executiva

O produto deve começar agora em cinco trilhas paralelas:

1. **Confiança:** segurança, autorização, multitenancy, privacidade e auditoria.
2. **Verdade operacional:** concorrência, eventos, projeções, testes e confiabilidade.
3. **Sinapse:** grounding, avaliação, custo, autonomia e comprovação de resultado.
4. **Produto e design:** arquitetura de informação, design system, WCAG, mobile e desempenho.
5. **Mercado:** entrevistas, design partners, integrações, pilotos, oferta e modelo comercial.

Todas começam no Dia 0. O que muda entre elas é a autorização para avançar:

- comercial pode entrevistar, demonstrar e obter cartas de intenção imediatamente;
- integração pode começar em modo somente leitura;
- pilotos usam dados sintéticos ou shadow mode até o Gate de Confiança;
- recomendações podem aparecer em modo `OBSERVE/SUGGEST` após consistência medida;
- ações autônomas não avançam enquanto tenancy, projeções, auditoria e rollback não estiverem verdes.

### Tese recomendada

Posicionar o MaWall inicialmente como um **Restaurant Operations Control Plane AI-native**, integrado ao PDV, fiscal e pagamentos que o restaurante já utiliza.

O produto assume a coordenação de:

- salão, produção e fulfillment;
- prazos, alertas e exceções;
- estoque, desperdício e previsão;
- delivery e capacidade operacional;
- análise, recomendação, acompanhamento e aprendizado.

O primeiro movimento não é substituir Consumer, TOTVS ou Linx. É tornar a operação que já usa esses sistemas mais visível, coordenada e inteligente.

### Alternativa estratégica

A suíte completa — fiscal, TEF, offline, hardware, marketplaces e canais de cliente — permanece como opção. Ela só deve ser escolhida após um gate explícito, quando houver:

- retenção e ROI comprovados nos pilotos;
- demanda repetida por substituição do PDV;
- capital e equipe para certificação, suporte e contingência;
- parceiro fiscal/adquirente ou competência interna dedicada.

Não executar simultaneamente a estratégia de control plane e a construção integral de um novo PDV fiscal.

## 2. North Star e resultado de 12 meses

### North Star

> Cada turno começa com o restaurante sabendo o que exige ação, cada recomendação mostra por que existe, e cada ação produz um resultado observável e auditável.

### Resultado de produto

Em 12 meses, o MaWall deve ser capaz de conectar-se a uma operação existente, construir uma visão confiável em menos de sete dias e demonstrar impacto mensurável em pelo menos dois destes resultados:

- redução de atraso de produção;
- aumento de giro de mesas;
- redução de ruptura/desperdício;
- redução de cancelamentos;
- redução de divergência de caixa;
- melhoria do SLA de delivery;
- redução do tempo gerencial gasto em exceções.

### Resultado de negócio

- 3–10 operações em design partnership/piloto;
- pelo menos 3 pilotos pagos;
- ao menos 2 clientes convertidos para contrato recorrente;
- implantação control plane em até 7 dias;
- margem bruta alvo acima de 75%;
- custo de LLM inferior a 10% da receita recorrente da conta;
- retenção de pilotos de 90 dias acima de 80%;
- ROI demonstrável, não apenas satisfação declarada.

## 3. Princípios não negociáveis

1. **Segurança é pré-condição de autonomia.** Nenhuma ação autônoma é promovida com P0 aberto.
2. **A API é autoridade.** UI, realtime e IA não podem criar uma verdade paralela.
3. **Todo fato crítico possui tenant, filial, ator, correlação e auditoria.**
4. **Acessibilidade é segurança operacional.** Teclado, toque, contraste e leitor de tela fazem parte do DoD.
5. **Degradação é explícita.** Offline, fallback, modelo indisponível e projeção atrasada aparecem na interface.
6. **IA não é decoração.** Cada módulo de IA precisa de evidência, ação possível, resultado e métrica econômica.
7. **Monólito modular primeiro.** Extrair workers e contratos; não iniciar microserviços sem gargalo medido.
8. **Nenhum piloto depende de promessa futura escondida.** O que for simulação, heurística ou associação deve ser rotulado.
9. **Sem feature factory.** Trabalho novo precisa proteger receita, reduzir risco ou provar uma hipótese comercial.
10. **Release reversível.** Flag, rollback, migração segura e observabilidade são parte da entrega.

## 4. Gates de evolução

```mermaid
flowchart LR
  D0["Dia 0: cinco trilhas iniciadas"] --> G0["G0: baseline reproduzível"]
  G0 --> G1["G1: confiança e isolamento"]
  G1 --> SP["Shadow pilot: somente leitura"]
  SP --> G2["G2: verdade operacional medida"]
  G2 --> AP["Assist pilot: sugestão + confirmação"]
  AP --> G3["G3: ROI e operação confiável"]
  G3 --> PP["Paid pilot"]
  PP --> G4["G4: escala ou suíte completa"]
```

### G0 — baseline reproduzível

- build, typecheck e testes executam em ambiente documentado;
- banco de teste é descartável e isolado;
- CI inicial existe;
- inventário de riscos P0 possui owner e critério de aceite;
- métricas básicas de release e incidentes estão definidas.

### G1 — confiança e isolamento

- zero escalada de privilégio conhecida;
- permissões de delivery separadas;
- superadmin com identidade/step-up e impersonação atribuível;
- testes cross-tenant obrigatórios;
- WebSocket revalida expiração/revogação;
- nenhum `innerHTML` com dado operacional;
- inventário LGPD e subprocessadores documentados.

### G2 — verdade operacional

- invariantes de mesa, caixa e pagamento protegidas no banco;
- projeções usadas pela IA reconciliam com o CRUD;
- lag e divergência possuem métrica e alarme;
- apply da IA é transacional, idempotente e recuperável;
- shadow pilot demonstra cobertura de dados maior que 95%.

### G3 — piloto pago

- zero P0/P1 de segurança sem mitigação;
- SLOs e runbooks definidos;
- pelo menos uma métrica operacional melhora de forma repetível;
- onboarding e suporte são mensurados;
- custo por conta é conhecido;
- contrato, DPA/LGPD e política de incidentes estão prontos.

### G4 — decisão estratégica

Escolher entre:

- escalar o control plane com conectores e parceiros; ou
- investir na suíte fiscal/offline/hardware.

A decisão deve usar receita, retenção, demanda dos clientes, custo de suporte e vantagem competitiva — não preferência técnica.

## 5. Plano de negócio

### 5.1 ICP inicial

Priorizar operações com:

- 1 a 20 unidades, começando por grupos de 1 a 10 ou uma unidade de alta complexidade;
- 80–500 pedidos/comandas por dia e por unidade;
- salão + delivery, múltiplas praças ou produção com gargalos;
- PDV/fiscal já implantado;
- gerente ou diretor de operações responsável por resultado;
- dor visível em atraso, ruptura, retrabalho, comunicação ou divergência;
- disposição para compartilhar dados e participar de revisão semanal.

Segmentos de entrada sugeridos:

1. restaurantes full-service com salão e delivery;
2. redes fast casual com produção distribuída;
3. hamburguerias/pizzarias com alto volume e modificadores;
4. dark kitchens com múltiplos canais e SLA;
5. pequenos grupos regionais sem time próprio de dados.

### 5.2 Anti-ICP inicial

Não priorizar no primeiro ciclo:

- operação de baixíssimo volume escolhendo apenas por menor preço;
- cliente que exige substituir o fiscal/TEF no primeiro dia;
- enterprise acima de 50 unidades exigindo certificações ainda inexistentes;
- operação sem sponsor executivo ou acesso a dados;
- piloto sem baseline ou sem autorização para medir resultado.

### 5.3 Compradores e usuários

| Papel                | Dor                           | Promessa                      | Evidência necessária                   |
| -------------------- | ----------------------------- | ----------------------------- | -------------------------------------- |
| Proprietário/CEO     | margem e falta de controle    | visão da operação e impacto   | ROI, receita protegida, tempo poupado  |
| Diretor de operações | inconsistência entre unidades | padrões, alertas e comparação | SLA, variação entre filiais, aderência |
| Gerente              | excesso de exceções           | prioridade e ação agora       | tempo até resolução, alertas úteis     |
| Cozinha/bar          | fila e comunicação ruim       | ordem clara e prazo           | atraso, retrabalho, throughput         |
| Garçom               | navegação e espera            | fluxo rápido e orientado      | tempo por tarefa, erros, giro          |
| TI/segurança         | integração e risco            | isolamento, API e auditoria   | arquitetura, testes, DPA e SLO         |

### 5.4 Proposta de valor

**Mensagem principal:**

> O MaWall mostra o que exige ação agora, coordena salão, cozinha, estoque e delivery, e comprova o resultado de cada decisão — sem obrigar o restaurante a trocar seu PDV no primeiro dia.

**Pilares:**

1. **Perceber:** consolida fatos e identifica exceções.
2. **Priorizar:** ordena o que realmente muda o turno.
3. **Coordenar:** conecta equipes e estados operacionais.
4. **Explicar:** mostra evidência, confiança e limite.
5. **Aprender:** observa o desfecho e reduz ruído.

### 5.5 Posicionamento competitivo

Não competir pelo menor preço do PDV. Em julho de 2026, planos públicos de soluções brasileiras ficam aproximadamente entre R$ 59 e R$ 300/mês para PDV, cardápio e automação. Essa faixa é uma âncora de mercado, não o preço correto para um control plane multiunidade.

O MaWall deve competir por:

- redução mensurável de perdas e atrasos;
- coordenação em tempo real;
- inteligência explicável;
- velocidade de implantação sobre sistemas existentes;
- confiança e governança da autonomia.

### 5.6 Oferta e packaging — hipóteses a validar

Os valores abaixo são hipóteses de entrevistas e pilotos, não preços publicados.

| Oferta           | Cliente              | Escopo                                            |                                   Hipótese de preço |
| ---------------- | -------------------- | ------------------------------------------------- | --------------------------------------------------: |
| Design Partner   | 3–5 operações        | 90 dias, shadow mode, co-design e revisão semanal | R$ 490/filial/mês; onboarding de R$ 1.500 por grupo |
| Ops Visibility   | unidade complexa     | ingestão, dashboard, alertas e relatórios         |                               R$ 399–499/filial/mês |
| Sinapse Assist   | operação com sponsor | visibility + recomendações + resultados           |                               R$ 699–899/filial/mês |
| Multiunit Govern | grupos 5–20 lojas    | console, benchmark, governança e SLA              |            R$ 999–1.299/filial/mês ou base + filial |
| Enterprise       | redes maiores        | SSO, DPA, integrações e suporte                   |                                 proposta sob medida |

Taxa de implantação pode variar inicialmente entre R$ 1.500 e R$ 7.500 por grupo quando houver integração, saneamento de dados, treinamento ou configuração. Ela não deve esconder um onboarding manual impossível de escalar. Piloto gratuito deve ser exceção, condicionado a contrapartida extraordinária de dados, acesso operacional, co-design e autorização de estudo de caso.

### 5.7 Experimentos de preço

Em 15 entrevistas de compra:

- medir disposição a pagar sem revelar primeiro o preço;
- testar preço por filial versus por volume;
- testar garantia vinculada ao piloto;
- comparar mensalidade com custo de gerente, desperdício e atraso;
- registrar objeção principal: integração, confiança, preço, mudança ou ROI;
- não oferecer plano gratuito permanente antes de conhecer custo de suporte.

### 5.8 Movimento comercial

1. **Founder-led sales:** proprietário/diretor fala diretamente com produto.
2. **Design partners:** 3–5 operações com dor e dados acessíveis.
3. **Piloto estruturado:** baseline, hipótese, shadow, assist, medição e decisão.
4. **Case study:** publicar apenas resultado verificável e autorizado.
5. **Parcerias:** consultores de food service, integradores de PDV, contabilidade e ERPs.
6. **Land and expand:** começar em uma filial e expandir com evidência.

### 5.9 Funil alvo para os primeiros 90 dias

- 50 contas mapeadas;
- 25 conversas qualificadas;
- 15 entrevistas profundas;
- 8 demonstrações com dados de exemplo;
- 5 cartas de intenção/design partners;
- 3 shadow pilots;
- 2 assist pilots;
- 1–3 pilotos pagos.

### 5.10 Unit economics e limites

Medir por conta e por filial:

- receita recorrente;
- custo de infraestrutura e LLM;
- horas de onboarding;
- horas de suporte;
- custo de integração;
- margem bruta;
- CAC e payback;
- churn e expansão;
- tempo até primeiro valor.

Metas iniciais:

- margem bruta > 75%;
- LLM < 10% da receita da conta;
- onboarding recuperado em até 3 meses;
- CAC payback < 9 meses após existir canal repetível;
- tempo até primeiro insight < 24 horas após dados válidos;
- tempo até operação assistida < 7 dias.

## 6. Sistema de execução

### 6.1 Trilhas paralelas

| Trilha                | Missão                                         | Gate que libera |
| --------------------- | ---------------------------------------------- | --------------- |
| Trust                 | impedir abuso, vazamento e ambiguidade de ator | G1              |
| Operational truth     | garantir invariantes e consistência            | G2              |
| Sinapse               | provar grounding, segurança e impacto          | G2/G3           |
| Product & design      | reduzir tempo, erro e carga cognitiva          | G2/G3           |
| Platform & SRE        | tornar release e incidente controláveis        | G0/G3           |
| Market & integrations | provar dor, dados, compra e implantação        | G3/G4           |

### 6.2 Governança

- reunião diária de 15 minutos apenas para bloqueios e riscos;
- revisão técnica de P0 duas vezes por semana;
- demo semanal com produto funcionando;
- gate de release semanal com checklist;
- revisão quinzenal com design partners;
- revisão mensal de estratégia, burn e métricas;
- ADR para decisões arquiteturais irreversíveis;
- registro de hipótese para cada experimento comercial ou de IA.

### 6.3 Definition of Done global

Uma entrega só está pronta quando:

- possui critério funcional e de erro;
- aplica tenant/filial e teste cross-tenant quando relevante;
- verifica autorização e menor privilégio;
- registra auditoria quando crítica;
- tem métrica e log sem PII desnecessária;
- possui teste proporcional ao risco;
- é acessível por teclado/toque quando há UI;
- possui flag/rollback para risco alto;
- atualiza contrato/documentação;
- não piora os SLOs definidos.

## 7. Sequência executiva

### Hoje — Dia 0

1. Nomear responsáveis pelas seis trilhas.
2. Congelar novas ações do autopilot e claims públicos de causalidade.
3. Abrir o board único com IDs, prioridade, owner, dependência e critério de aceite.
4. Definir os cinco fluxos críticos:
   - abrir mesa e enviar pedido;
   - receber, produzir e finalizar ticket;
   - solicitar conta, pagar e reconciliar caixa;
   - identificar e tratar entrega atrasada;
   - recomendar, aprovar, executar e medir uma ação da Sinapse.
5. Agendar as primeiras dez entrevistas com restaurantes.
6. Mapear 50 contas e dois possíveis parceiros de PDV.
7. Definir as fórmulas das métricas de piloto.
8. Criar o registro de riscos P0 e o checklist de release.

### Primeiras 72 horas

#### Trust

- formalizar matriz de cargos, permissões e teto de privilégio;
- separar permissões de delivery;
- definir política de superadmin e impersonação;
- inventariar eventos WebSocket e audiência;
- mapear PII, subprocessadores e retenção;
- remover o padrão inseguro de `innerHTML` dos fluxos operacionais.

#### Operational truth

- desenhar invariantes de mesa, caixa e pagamento;
- definir estratégia de lock/constraint por invariante;
- mapear todos os comandos que não fecham CRUD → evento → projeção;
- bloquear testes contra banco não descartável;
- definir verificador de consistência e projection lag.

#### Produto/design

- inventariar rotas, telas, estados, componentes e CSS;
- definir arquitetura de marca e nomenclatura;
- desenhar URLs restauráveis;
- medir baseline Lighthouse, axe, contraste e teclado;
- prototipar os cinco fluxos críticos.

#### Sinapse

- catalogar todos os caminhos LLM e seus guards;
- registrar quais claims são heurísticos, observacionais ou calibrados;
- definir schema do eval set;
- criar política de `OBSERVE/SUGGEST` durante o hardening;
- definir recibo de ação e resultado.

#### Mercado

- publicar roteiro de discovery;
- definir ICP/anti-ICP;
- criar scorecard de parceiros;
- preparar demo de sete minutos;
- preparar minuta de design partner, piloto e DPA.

### Dias 4–7

- primeira versão do CI;
- primeira suíte cross-tenant e de concorrência;
- RBAC redesenhado com testes negativos;
- banco de teste descartável;
- rotas e componentes críticos especificados;
- taxonomia de analytics aprovada;
- dez entrevistas realizadas ou agendadas;
- três candidatos a design partner qualificados;
- primeiro adaptador de dados definido, inicialmente read-only.

### Semana 2

- invariantes críticas implantadas e testadas;
- revogação de WebSocket e permissionamento deny-by-default;
- state machine da ação IA definida/implementada;
- reconciliação CRUD/projeção disponível;
- CI com build, typecheck, testes e security checks;
- componentes fundamentais do design system em uso no login/shell;
- modo shadow preparado;
- pelo menos duas cartas de intenção.

### Semanas 3–4

- Gate G1 executado formalmente;
- zero P0 de autorização conhecido;
- tenant isolation test suite verde;
- observabilidade mínima e data-health dashboard;
- cinco fluxos críticos instrumentados;
- UX mobile e KDS validada com usuários;
- shadow pilot com dados anonimizados ou reais sob DPA;
- preço, contrato e suporte do design partner testados.

### Dias 31–90

- ampliar CI para E2E, performance, acessibilidade e migrações;
- extrair timers/workers prioritários;
- implantar tracing e SLOs;
- consolidar design system e URLs;
- lançar assist pilot com aprovação obrigatória;
- homologar um conector prioritário;
- executar evals e painel de outcomes;
- ampliar de três para até dez unidades somente após gates;
- converter pelo menos um piloto em contrato recorrente.

### Meses 4–6

- 5–10 clientes e 15–30 unidades como meta de aprendizado;
- integração repetível com ao menos um sistema do ICP;
- onboarding inferior a oito horas por unidade;
- case com metodologia e autorização;
- MFA, gestão de segredos, pentest e restore drill;
- packaging v1;
- decisão formal control plane versus suíte completa.

### Meses 6–18

Se control plane:

- ampliar conectores, webhooks, benchmarking e governança multiunidade;
- construir ecossistema de parceiros;
- avançar autonomia por tipo de ação e mérito comprovado.

Se suíte completa:

- criar programa separado para fiscal, TEF, offline, impressão e hardware;
- contratar competência regulatória e suporte 24/7;
- não misturar esse programa com a squad responsável pela Sinapse/control plane.

## 8. Arquitetura-alvo

### 8.1 Forma da plataforma

Manter o monólito modular, com quatro boundaries operacionais:

1. **API transacional:** comandos, consultas, autorização e invariantes.
2. **Workers:** projeções, outbox, alertas, IA batch, retenção e reconciliação.
3. **Integration gateway:** adapters, webhooks, importações e modelo canônico.
4. **Web/PWA:** experiências por função e contratos versionados.

Microserviços só são considerados quando houver:

- ownership independente;
- necessidade de escala diferente;
- boundary de dados claro;
- SLO próprio;
- custo de coordenação justificado.

### 8.2 Camadas de tenancy

Aplicar defesa em profundidade:

1. identidade autenticada contém tenant/filial autorizados;
2. guard recarrega estado e permissões atuais;
3. contexto tenant-aware obrigatório no acesso a dados;
4. FKs/constraints compostas impedem relações cruzadas;
5. RLS protege tabelas críticas;
6. testes automáticos tentam acesso cruzado;
7. logs e alertas detectam violações.

Não ativar RLS de uma vez em todas as tabelas sem plano de migração. Começar por usuários, roles, pedidos, sessões, contas, pagamentos, delivery e dados de IA.

### 8.3 Event journal e projeções

Decisão: tratar o Event Store como **journal transacional e spine operacional**, sem declarar event sourcing total até a adoção estar completa.

Obrigatório:

- cada comando crítico define evento esperado;
- evento/outbox nascem na transação da mudança;
- projeções leem versões conhecidas;
- eventos possuem versionamento/upcaster quando mudam;
- reconciliação compara CRUD e read model;
- poison event vai para quarentena;
- checkpoint não pode regredir;
- projection lag alimenta health e kill switch da IA.

### 8.4 Realtime durável

Evolução recomendada:

`commit → outbox → consumer → Socket.IO → invalidation/refetch`

O envelope deve possuir:

- event id;
- tenant/branch;
- sequence/cursor;
- entity/type;
- occurredAt;
- schema version;
- audience/permission class.

Realtime continua sendo notificação; a consulta HTTP permanece autoridade.

### 8.5 Integrações

Criar modelo canônico independente do fornecedor:

- `CanonicalOrder`;
- `CanonicalOrderItem`;
- `CanonicalPayment`;
- `CanonicalProduct`;
- `CanonicalStockMovement`;
- `CanonicalOperationalEvent`.

Cada adapter precisa de:

- versão;
- cursor/checkpoint;
- idempotência;
- replay;
- data-health;
- mapeamento de identidade;
- dead letter;
- limites/rate limit;
- contrato de dados e retenção.

Fallbacks de entrada: webhook, API incremental, exportação agendada e CSV controlado. CSV é ponte de validação, não arquitetura definitiva.

## 9. Backlog P0 detalhado

| ID       | Resultado                               | Critério de aceite                                                                      | Dependência         |
| -------- | --------------------------------------- | --------------------------------------------------------------------------------------- | ------------------- |
| SEC-001  | impedir autoelevação e takeover interno | testes negativos para manager/owner; hierarquia no servidor; sessões afetadas revogadas | matriz RBAC         |
| SEC-002  | permissions específicas de delivery     | create, assign, dispatch, deliver, return e config separados; garçom sem admin          | SEC-001             |
| SEC-003  | superadmin seguro                       | usuário recarregado; MFA/step-up; motivo; expiração; ator preservado na impersonação    | auth design         |
| SEC-004  | realtime deny-by-default                | todo evento possui audience; socket expira/revoga; teste de vazamento por cargo         | matriz de eventos   |
| SEC-005  | eliminar HTML operacional inseguro      | nenhum dado externo/operacional escrito por `innerHTML`; testes XSS                     | inventário UI       |
| DATA-001 | uma sessão aberta por mesa              | constraint/lock; teste com requests concorrentes; erro idempotente                      | migration plan      |
| DATA-002 | invariantes de caixa/pagamento          | constraints e locks; testes de duplo pagamento/fechamento                               | regras financeiras  |
| DATA-003 | tenancy defensiva                       | constraints/RLS nas tabelas críticas; suíte cross-tenant verde                          | SEC-001             |
| EVT-001  | fechar gaps do spine                    | edição, desconto, transferência e customer change reconciliam                           | catálogo de eventos |
| EVT-002  | verificador de consistência             | métrica por projeção/tenant; drill-down e alerta                                        | EVT-001             |
| AI-001   | ação IA recuperável                     | estados, idempotência, retry, timeout, recoverer e recibo                               | DATA-001/EVT-002    |
| AI-002   | autopilot protegido                     | default off; kill switch por filial; bloqueio automático por lag/divergência            | AI-001              |
| TEST-001 | banco de teste descartável              | testes recusam URL não-test; isolamento por suíte; cleanup seguro                       | CI base             |
| TEST-002 | branch verde                            | 100% das suítes P0 e projeções passam de forma repetível                                | TEST-001            |
| PRIV-001 | baseline LGPD                           | inventário, finalidade/base, retenção, subprocessador, DSR e incidente                  | jurídico/produto    |

### Critério de saída do P0

- zero achado crítico conhecido sem mitigação;
- todas as histórias P0 com teste negativo e observabilidade;
- testes P0 verdes três vezes consecutivas em CI;
- migration/rollback testados;
- review de segurança independente;
- shadow pilot autorizado formalmente.

## 10. Backlog P1 detalhado

| ID      | Resultado                    | Critério de aceite                                                                 |
| ------- | ---------------------------- | ---------------------------------------------------------------------------------- |
| CI-001  | pipeline obrigatório         | generate, migration check, lint sem fix, typecheck, unit, integration, E2E e build |
| OBS-001 | telemetria distribuída       | request/correlation trace, métricas RED/USE, error tracking e dashboards           |
| OBS-002 | SLO operacional              | API, projection lag, outbox age, socket, adapter freshness e LLM definidos         |
| WRK-001 | workers independentes        | timers prioritários fora do processo HTTP; lease/lock; retries e DLQ               |
| RET-001 | retenção e particionamento   | política para EventStore, outbox, audit, snapshots e AI logs; job observável       |
| API-001 | contrato público             | OpenAPI versionado, erros padronizados, webhooks assinados e SDK inicial           |
| DS-001  | design system canônico       | tokens e componentes críticos; catálogo; axe e visual regression                   |
| UX-001  | URLs restauráveis            | entidade/filial/filtros preservados; back/refresh/deep link testados               |
| UX-002  | performance budget           | CI falha acima do orçamento; login < 200 KB de imagem; chunks por rota             |
| AI-003  | eval set versionado          | factualidade, grounding, custo, latência, refusal e segurança em cada release      |
| AI-004  | linguagem científica honesta | UI/docs usam associação observada até gate experimental                            |
| SEC-006 | security program             | SAST, secret scan, dependency review, SBOM e DAST baseline                         |

## 11. Produto, marca e design

### 11.1 Arquitetura de marca

Adotar uma hierarquia única e remover gradualmente a competição entre nomes:

- **MaWall:** empresa e marca principal;
- **MaWall OS:** plataforma operacional;
- **Sinapse by MaWall:** camada de inteligência e decisão;
- **módulos:** Operação, Produção, Entrega, Estoque, Financeiro, Clientes, Inteligência e Administração.

`Restaurant OS` e `NexMesa` podem permanecer temporariamente como nomes técnicos ou históricos, mas não devem disputar visibilidade com MaWall na experiência do cliente.

**Posicionamento em uma frase:**

> O MaWall é o sistema de comando operacional do restaurante: conecta equipe, produção, salão e delivery e transforma sinais dispersos em decisões explicáveis e resultados medidos.

**Narrativa comercial curta:**

> Veja antes. Aja com segurança. Meça o resultado.

### 11.2 Arquitetura de informação e URLs

Toda seção e entidade deve ter URL real, restaurável, compartilhável e protegida por autorização. Estrutura proposta:

```text
/app/:branchId/overview
/app/:branchId/operation/floor
/app/:branchId/operation/tables/:tableId
/app/:branchId/operation/orders/:orderId
/app/:branchId/production/kds
/app/:branchId/production/tickets/:ticketId
/app/:branchId/delivery
/app/:branchId/delivery/orders/:deliveryId
/app/:branchId/inventory
/app/:branchId/inventory/items/:itemId
/app/:branchId/customers/:customerId
/app/:branchId/finance/cash
/app/:branchId/finance/bills/:billId
/app/:branchId/sinapse
/app/:branchId/sinapse/recommendations/:recommendationId
/app/admin/users
/app/admin/roles
/app/admin/integrations
/app/admin/privacy
```

Regras:

- filial, entidade, aba, filtros e período sobrevivem a refresh e navegação voltar/avançar;
- seleção temporária usa query string; identidade da entidade usa path;
- rota sem permissão não revela existência do objeto;
- deep link inválido oferece recuperação contextual;
- mobile não recebe uma árvore de navegação diferente, apenas uma apresentação adaptada.

### 11.3 Modelo de navegação por trabalho

A interface de negócio deve responder continuamente a três perguntas:

1. **Agora:** o que exige ação neste turno?
2. **Hoje:** onde a operação está saindo do esperado?
3. **Aprendizado:** o que mudou, qual ação foi tomada e qual resultado foi observado?

O dashboard não deve ser um mural de gráficos. A ordem é:

1. exceções acionáveis;
2. fila priorizada;
3. estado e capacidade;
4. explicação/evidência;
5. tendências e análise.

### 11.4 Design system único

Fundação mínima:

- tokens semânticos de cor, tipografia, espaçamento, raio, elevação, motion e z-index;
- temas claro/escuro apenas após contraste AA comprovado;
- estados operacionais canônicos: normal, atenção, atraso, bloqueado, offline, desatualizado e concluído;
- componentes únicos para Button, IconButton, Input, Select, Combobox, Dialog, Drawer, Toast, Tabs, Table, EmptyState, Skeleton, StatusBadge, CommandBar e ConfirmAction;
- catálogo visual com exemplos, estados, teclado e contrato de acessibilidade;
- axe automatizado, regressão visual e teste de interação para componentes críticos.

Padrões obrigatórios:

- conteúdo operacional com pelo menos 14 px; inputs mobile com 16 px;
- alvo de toque mínimo de 44 × 44 px;
- foco visível e ordem de tab lógica;
- foco preso/restaurado em modais;
- informação nunca depende apenas de cor;
- animação respeita `prefers-reduced-motion`;
- erro informa problema, consequência e próxima ação;
- loading, vazio, offline, sem permissão e dado desatualizado são estados desenhados, não exceções tardias.

### 11.5 Fluxos críticos e critérios de experiência

#### Garçom/mobile

- abrir mesa, localizar itens, aplicar modificadores e enviar pedido com uma mão;
- pedido de três itens em até 45 segundos na mediana;
- confirmação do servidor em até 2 segundos no p95;
- erro de lançamento abaixo de 1%;
- nenhuma perda ou duplicação após reconexão;
- redução de 30% no tempo mediano das tarefas do baseline;
- conflito de mesa/sessão aparece como estado recuperável, nunca como sucesso falso.

#### KDS/produção

- ticket visível até 2 segundos após commit no p95;
- ordenação por risco e prazo, sem esconder contexto de praça/modificador;
- bump com uma ação e undo entre 5 e 10 segundos;
- ticket nunca desaparece sem recibo de transição;
- socket indisponível marca a tela como desatualizada e aciona reconciliação/refetch;
- acessibilidade por teclado e contraste em ambiente de cozinha.

#### Caixa/pagamento

- total, valor pago, pendência e troco sempre visíveis;
- segunda submissão mostra o mesmo recibo idempotente;
- conflito concorrente explica que o estado mudou e força releitura;
- fechamento de caixa exige reconciliação clara e registra ator;
- ação destrutiva ou irreversível exige confirmação proporcional ao risco.

#### Sinapse

Cada recomendação exibe:

- o que mudou e por que apareceu agora;
- evidência, janela temporal e frescor dos dados;
- qualidade/confiança sem falsa precisão;
- ação sugerida, impacto esperado e possíveis efeitos colaterais;
- pessoas/áreas afetadas;
- aprovar, editar, rejeitar ou adiar;
- recibo da ação executada;
- resultado observado após janela definida.

Usar **“associação observada”** onde não houver experimento robusto. Não usar “a Sinapse causou” apenas porque uma métrica mudou depois da recomendação.

### 11.6 Performance budget

Metas iniciais para experiência web:

- LCP ≤ 2,5 s no p75;
- INP ≤ 200 ms no p75;
- CLS ≤ 0,1;
- JavaScript inicial preferencialmente ≤ 250 KB gzip;
- CSS crítico ≤ 100 KB;
- imagem de entrada ≤ 200 KB;
- code splitting por domínio e rota;
- nenhum 3D ou biblioteca visual pesada no bundle operacional inicial;
- queries críticas com skeleton estável e cancelamento de requisição obsoleta.

O CI deve registrar regressão de bundle e Web Vitals. Exceção exige justificativa e prazo de correção.

## 12. Sinapse: inteligência, avaliação e autonomia

### 12.1 Camadas de inteligência

A Sinapse deve ser tratada como um sistema composto, não como uma chamada isolada ao modelo:

1. **Percepção:** dados operacionais, freshness, qualidade e cobertura.
2. **Detecção:** regras, estatística, anomalias e padrões.
3. **Interpretação:** contexto, evidência e limites.
4. **Recomendação:** opção, prioridade, custo e risco.
5. **Política:** permissão, tenant, kill switch, quotas e necessidade de aprovação.
6. **Execução:** comando transacional, idempotente e recuperável.
7. **Outcome:** observação do resultado e feedback.
8. **Avaliação:** factualidade, segurança, latência, custo e utilidade.

Não usar LLM para aquilo que constraints, regras determinísticas ou consultas resolvem com maior segurança.

### 12.2 State machine de ações

Criar `AiActionExecution` separada da recomendação:

```text
PENDING → CLAIMED → EXECUTING → SUCCEEDED
                    ├────────→ FAILED_RETRYABLE → CLAIMED
                    ├────────→ FAILED_TERMINAL
                    ├────────→ CANCELLED
                    └────────→ EXPIRED
```

Campos mínimos:

- `executionKey` único;
- recomendação, action key e versão do schema;
- tenant, filial, alvo e ator;
- hash/snapshot das precondições;
- versão da política;
- timestamps de claim, heartbeat e conclusão;
- tentativas e erro sanitizado;
- IDs do resultado e dos eventos de domínio.

A recomendação só pode virar `APPLIED` depois do commit do efeito operacional, evento, outbox, auditoria e estado `SUCCEEDED` na mesma transação. Watchdog recupera claims abandonados; reexecução encontra a chave única e não duplica efeito.

### 12.3 Níveis de autonomia

| Nível           | Comportamento                                  | Gate                                       |
| --------------- | ---------------------------------------------- | ------------------------------------------ |
| L0 Observe      | identifica e mede sem mostrar ação             | baseline de dados                          |
| L1 Suggest      | recomenda e explica                            | G2                                         |
| L2 Confirm      | usuário aprova comando específico              | G2 + executor recuperável                  |
| L3 Guarded auto | executa ações de baixo risco sob política      | canário, fault injection e G3              |
| L4 Delegated    | opera por objetivo dentro de orçamento/limites | evidência longitudinal e governança madura |

O produto fica em L0/L1 durante o hardening. Nenhuma ação financeira entra no autopilot. A promoção é por `actionKey`, filial e coorte; nunca global.

### 12.4 Eval set versionado

Cada release relevante executa um conjunto congelado e versionado com:

- factualidade e aderência aos dados;
- grounding e citação de evidências;
- detecção de dado ausente/desatualizado;
- recusa segura e escalonamento humano;
- vazamento cross-tenant e exposição de PII;
- prompt injection em conteúdo externo;
- seleção correta da action/tool;
- autorização e precondições;
- custo, tokens e latência;
- consistência entre execuções;
- utilidade avaliada por gerente/operador.

Manter três conjuntos:

1. **golden:** casos estáveis e invariantes;
2. **adversarial:** abuso, injection, tenancy e dados contraditórios;
3. **production replay:** amostra sanitizada de falhas e casos reais.

Toda alteração de prompt, modelo, ferramenta, schema ou política registra versão e comparação com o baseline. Regressão de segurança bloqueia release; regressão de custo/latência acima do orçamento exige aprovação.

### 12.5 Gate para reativar autopilot

- zero execução `SUCCEEDED` sem evento/efeito correspondente;
- zero recomendação `APPLIED` sem commit operacional;
- fault injection cobre crash antes do commit, depois do commit e claim órfão;
- drift crítico de projeções igual a zero;
- permissão revogada e kill switch interrompem execução pendente;
- taxa de falha e falsos positivos dentro do limite por ação;
- uma ação de baixo risco liberada em uma filial canário;
- rollback e suporte testados.

## 13. Segurança, cibersegurança e privacidade

### 13.1 Modelo de ameaça prioritário

Atacantes e falhas consideradas:

- usuário de tenant tentando acessar outro tenant;
- manager tentando elevar a si ou terceiros;
- conta administrativa comprometida;
- token revogado ainda ativo em socket;
- replay ou duplicação de pagamento/comando;
- evento enviado a audiência ampla;
- integração externa comprometida ou com payload malicioso;
- prompt injection e exfiltração por ferramenta da IA;
- operador interno acessando PII sem necessidade;
- erro de migration/worker corrompendo projeções;
- segredo exposto em código, log ou CI.

### 13.2 Identidade e RBAC

Decompor permissões por capacidade, impor teto de concessão e proteger explicitamente owner/admin. Regras mínimas:

- ator só concede capacidade que possui;
- manager não atribui owner/admin nem altera credencial/status de papel superior;
- ninguém remove o último owner ativo;
- alteração do próprio papel privilegiado exige outro owner;
- ações privilegiadas falham se auditoria estiver indisponível;
- `authVersion/sessionEpoch` é incrementado em senha, papel, permissão, status e revogação;
- HTTP, refresh e WebSocket validam a versão atual.

Superadmin deve usar identidade separada, MFA, step-up, token curto, claim explícito e conta break-glass. Impersonação registra ator original, alvo, motivo, sessão e expiração; exibe banner persistente e bloqueia operações de alto risco por padrão.

### 13.3 Multitenancy

Sequência segura:

1. criar `TenantContext` obrigatório para HTTP, socket e workers;
2. auditar e corrigir relações inconsistentes;
3. adicionar uniques/FKs compostas nos agregados críticos;
4. testar pooling e IDs cruzados;
5. ativar RLS progressivamente com `SET LOCAL` dentro de transação;
6. usar role da aplicação sem `BYPASSRLS` e role distinta para migration;
7. manter scan automatizado de cobertura de policy/justificativa.

O banco deve rejeitar sessão, pedido, conta, pagamento, cliente, delivery ou evidência IA ligados a tenant/filial incompatível, mesmo que o serviço de aplicação erre.

### 13.4 Realtime

- validar `exp` e `authVersion` no handshake;
- agendar disconnect na expiração;
- emitir `auth.revoked` e desconectar `user:{id}` em todos os pods;
- usar catálogo deny-by-default de evento, schema, audiência e permissão;
- evento desconhecido falha e alerta em produção;
- payload leva IDs e dados mínimos; cliente refaz consulta autorizada;
- remover token de query string;
- proibir sala genérica de receber PII, finanças, KDS ou dados de plataforma.

SLO inicial de revogação: menos de 60 segundos; reduzir após medir custo e arquitetura.

### 13.5 Segurança de aplicação e supply chain

- remover `innerHTML` e renderizar DOM/React com escaping; se HTML for requisito, sanitizador allowlist e CSP;
- CSP restritiva, cookies `HttpOnly`, `Secure` e `SameSite` adequados;
- CSRF para autenticação por cookie;
- rate limit por identidade/tenant/ação sensível;
- validação de schema em toda borda;
- assinatura HMAC, timestamp e proteção de replay em webhooks;
- SAST, dependency review, secret scan, SBOM e DAST no CI;
- gestão central de segredos e rotação;
- patch SLA: crítico 24 h, alto 7 dias, médio 30 dias;
- pentest externo antes da escala, focado em RBAC, tenant, WebSocket, superadmin e integrações.

### 13.6 Baseline LGPD

O baseline técnico e operacional inclui:

1. inventário de campos, finalidade, base legal, origem, controlador/operador, acesso e retenção;
2. mapa de fluxos para clientes, funcionários, entregadores, localização, reservas, auditoria, prompts e integrações;
3. minimização e redação de PII antes de LLM/telemetria;
4. política hot/archive/delete por categoria e legal hold quando aplicável;
5. processo para localizar, exportar, corrigir, anonimizar/excluir e justificar retenção obrigatória;
6. inventário e contratos de subprocessadores, regiões e transferências;
7. canal de privacidade, responsáveis e playbook de incidente;
8. logs de acesso a PII e revisão periódica;
9. política de privacidade e DPA para piloto;
10. tabletop de incidente e teste de exportação/anonimização.

LGPD não é um checkbox jurídico. A aprovação para piloto exige mapa de dados, retenção codificada, subprocessadores documentados e fluxo de incidente ensaiado.

## 14. Integridade operacional, eventos e observabilidade

### 14.1 Invariantes de banco

| Agregado  | Invariante                                                | Mecanismo                                        |
| --------- | --------------------------------------------------------- | ------------------------------------------------ |
| Mesa      | no máximo uma sessão aberta por mesa                      | índice parcial + `FOR UPDATE`                    |
| Caixa     | no máximo um caixa/turno aberto por filial conforme regra | índice parcial + lock                            |
| Pagamento | não duplicar nem superar saldo                            | chave idempotente única + lock da conta + checks |
| Tenant    | relação nunca cruza tenant/filial                         | FK/unique composta + RLS progressiva             |
| Evento    | versão cresce sem lacuna inválida                         | unique de agregado/versão                        |
| Projeção  | checkpoint não regride                                    | compare-and-set/advisory lock                    |
| IA        | uma execução por chave/efeito                             | unique `executionKey` + transação                |

Testes de concorrência devem provar, com pelo menos 100 tentativas simultâneas nos cenários críticos, que há exatamente um resultado válido e recibos determinísticos.

### 14.2 Matriz comando → evento → projeção

Criar matriz versionada para `Order`, `OrderItem`, `TableSession`, `Bill`, `Payment` e `CashRegister`. Nenhuma mutação que afeta read model faz commit sem evento correspondente. O contrato contém:

- schema e `eventVersion`;
- aggregate version;
- tenant, filial e ator;
- correlation/causation;
- timestamp de negócio;
- payload suficiente para replay;
- upcaster para versões antigas.

Tabelas operacionais permanecem fonte de verdade neste ciclo. Event Store é journal transacional obrigatório; projeções são derivadas e reconstruíveis. O produto não deve se declarar integralmente event-sourced enquanto essa condição não for verdadeira.

### 14.3 Reconciliador

Comparar periodicamente fonte operacional e projeção por estado, totais, itens, mesa/cliente, status e timestamps. Publicar:

- divergências por tipo/tenant/filial;
- idade da divergência;
- lag em sequência e tempo;
- último evento/checkpoint;
- evento defeituoso e tentativas;
- alerta e runbook.

Evento incompatível não é pulado silenciosamente. Vai para estado explícito de poison/dead letter. Rebuild usa lock, autorização, runbook e, em alto volume, tabela sombra com swap.

### 14.4 Workers e filas

Separar runtime HTTP do runtime de background. Filas sugeridas:

- `domain-outbox`;
- `projections`;
- `operational-deadlines`;
- `alerts`;
- `ai-actions`;
- `ai-outcomes`;
- `retention`;
- `integration-inbox`;
- `integration-outbox`.

Jobs têm ID determinístico, tenant/filial, retry/backoff por tipo, dead letter, replay administrativo, shutdown gracioso e métricas de depth/idade. Nenhum `setInterval` operacional crítico permanece acoplado ao processo HTTP.

### 14.5 SLOs e dashboards

| Indicador                       | Meta inicial |
| ------------------------------- | -----------: |
| vazamento cross-tenant          |         zero |
| pagamento duplicado             |         zero |
| ação IA aplicada sem efeito     |         zero |
| lag de projeção crítica p95     |        < 5 s |
| idade de outbox crítica p95     |       < 30 s |
| revogação de socket             |       < 60 s |
| recuperação de claim IA órfão   |       < 60 s |
| completude de dados para piloto |        ≥ 95% |
| uptime de piloto                |      ≥ 99,5% |

OpenTelemetry deve ligar request, Prisma/Postgres, Redis, fila, evento, projeção, socket, integração e chamada LLM pelo mesmo correlation ID. Dashboards mínimos:

1. saúde do produto/release;
2. integridade e tenancy;
3. caixa/pagamentos;
4. outbox/projeções/filas;
5. realtime e revogação;
6. IA: estado, custo, latência, grounding e resultado;
7. data health por restaurante;
8. SLOs e incidentes.

Cada alerta tem owner, severidade, janela, ação e runbook. Métrica sem decisão associada não deve virar painel permanente.

## 15. Pilotos, analytics e prova de valor

### 15.1 Oferta de 90 dias

**Prova Operacional MaWall:**

- conexão read-only ou importação controlada;
- quatro semanas de baseline quando houver histórico insuficiente;
- painel de turno e fila de exceções;
- briefing diário;
- recomendações explicadas;
- revisão semanal com sponsor;
- relatório final de impacto;
- nenhuma ação autônoma de alto risco.

Fases:

1. **Semana 0:** contrato, DPA, responsáveis, dados e hipótese.
2. **Semanas 1–2/4:** baseline e qualidade de dados.
3. **Semanas 3–4:** shadow; sistema mede sem influenciar.
4. **Semanas 5–8:** recomendações visíveis e aprovação humana.
5. **Semanas 9–12:** repetição, avaliação de ROI e decisão de conversão.

Começar com três unidades. Expandir para 4–7 e depois até 10 somente após gates de dados, segurança, suporte e adoção.

### 15.2 Métricas e fórmulas

Definir dicionário, fonte, timezone, unidade, exclusões e owner antes da coleta:

| Resultado            | Fórmula inicial                                                       |
| -------------------- | --------------------------------------------------------------------- |
| atraso de produção   | `readyAt - expectedReadyAt`, p50/p90 e % acima do SLA                 |
| giro de mesa         | `closedAt - openedAt`, separando limpeza quando disponível            |
| ruptura              | indisponibilidades por estoque / 100 pedidos                          |
| cancelamento         | pedidos/itens cancelados / 100 pedidos, por motivo                    |
| divergência de caixa | valor absoluto e percentual entre esperado e apurado                  |
| atraso delivery      | `deliveredAt - promisedAt`, p50/p90 e % atrasado                      |
| aceitação            | recomendações aprovadas/aplicadas / recomendações elegíveis exibidas  |
| impacto Sinapse      | mudança observada, custo evitado/receita protegida e método declarado |

Eventos de analytics mínimos:

- `operational_signal_detected`;
- `recommendation_viewed`;
- `recommendation_understood`;
- `recommendation_approved|edited|rejected|deferred`;
- `action_execution_started|succeeded|failed`;
- `operational_issue_acknowledged|resolved`;
- `projection_stale_seen`;
- `offline_mode_entered|recovered`;
- `critical_flow_completed|abandoned`.

North Star operacional:

> tempo entre um sinal operacional qualificado e sua resolução verificada, sem aumentar erros ou carga da equipe.

North Star econômica:

> perda operacional verificada evitada por filial por mês.

### 15.3 Gates do piloto

#### Dados e confiança

- completude ≥ 95%;
- divergência crítica igual a zero e divergência total < 1%;
- atualização operacional p95 < 2 minutos para integração read-only;
- zero incidente crítico de tenant, auth ou privacidade;
- uptime ≥ 99,5%.

#### Adoção e utilidade

- gerente ativo semanalmente ≥ 70%;
- pelo menos 30% das recomendações avaliadas;
- aceitação inicial ≥ 25%;
- falsos alertas < 20%;
- três semanas consecutivas de uso sem depender do fundador em cada turno;
- ≥ 70% dos usuários dizem compreender o motivo das recomendações.

#### Resultado

Melhorar ao menos dois indicadores, usando baseline comparável:

- atraso de produção ≥ 10%;
- giro de mesa ≥ 5%;
- ruptura ≥ 15%;
- cancelamentos ≥ 10%;
- atraso de delivery ≥ 10%;
- divergência de caixa ≥ 20%;
- tempo administrativo do gerente ≥ 3 horas/semana.

Esses valores são hipóteses de decisão, não promessas comerciais. Ajustar após baseline e registrar sazonalidade, mix, volume e intervenções externas.

#### Economia e compra

- benefício estimado ≥ 3× a mensalidade projetada;
- 2 de 3 design partners dispostos a pagar;
- pelo menos uma indicação qualificada;
- onboarding ≤ 8 horas por unidade;
- suporte variável ≤ 15% da receita;
- cloud + LLM ≤ 12% da receita.

## 16. Integrações e plataforma de parceiros

### 16.1 Boundary canônico

Antes de escolher fornecedor, modelar:

- Restaurant/Branch;
- Menu/Product/Modifier;
- Order/OrderItem;
- Bill/Payment;
- Customer;
- Inventory;
- FiscalDocument;
- IntegrationMapping;
- IntegrationInbox/Outbox;
- SyncCursor;
- ReconciliationIssue.

Contrato do adapter: autenticação, importação inicial, incremental sync, webhook, retry, idempotência, rate limit, reconciliação, health, versão e desligamento seguro.

### 16.2 Escolha do primeiro PDV/fiscal

Usar scorecard, não preferência de marca:

| Critério                               | Peso |
| -------------------------------------- | ---: |
| presença no ICP/design partners        |  25% |
| qualidade e cobertura da API           |  20% |
| webhook, sandbox e homologação         |  15% |
| portabilidade e reconciliação de dados |  15% |
| interesse comercial/parceria           |  15% |
| suporte e SLA                          |  10% |

Shortlist inicial pode incluir sistemas já presentes nos restaurantes entrevistados. A decisão final só acontece depois das dez primeiras entrevistas e de uma prova técnica read-only.

### 16.3 API pública

- OpenAPI versionado e gerado a partir dos contratos reais;
- erros, paginação, idempotência e rate limit padronizados;
- webhooks assinados com retry, replay e portal de entregas;
- SDK TypeScript inicial;
- sandbox e fixtures de contrato;
- scopes por aplicação/tenant;
- auditoria e métricas por integração.

## 17. Organização, capacidade e finanças

### 17.1 Equipe recomendada

Para executar todas as trilhas em paralelo:

- 1 tech lead/arquiteto;
- 2 engenheiros backend/domain/data;
- 1 engenheiro security/identity;
- 1 platform/SRE;
- 1 QA automation;
- 1 frontend;
- 1 product designer/researcher;
- 1 AI/data engineer;
- 1 product owner com vivência de restaurante;
- 1 responsável por parcerias/vendas;
- DPO/jurídico e pentest externos.

Núcleo de produto/engenharia: 8–10 pessoas. Se a equipe atual for menor, o risco não diminui; limita-se WIP. Ordem de capacidade:

1. segurança/tenant;
2. dinheiro e concorrência;
3. testes/CI;
4. eventos/IA;
5. observabilidade/workers;
6. produto/design;
7. integrações/expansão.

### 17.2 Modelo operacional de squads

- **Trust:** SEC, tenant, privacidade e realtime;
- **Core:** mesa, pedido, conta, caixa, eventos e projeções;
- **Platform/Quality:** CI, ambientes, observabilidade e workers;
- **Product/Sinapse:** UX, design system, evals e outcomes;
- **Market/Integrations:** discovery, pilotos, adapters, pricing e contratos.

Com equipe pequena, usar uma única squad com faixas de WIP protegidas: 50% Trust/Core, 20% Quality, 20% Product/Sinapse e 10% Market/Integration discovery.

### 17.3 Cenários financeiros de validação

Não criar orçamento fictício sem conhecer equipe e caixa. Usar três envelopes e preencher no Dia 0:

| Envelope    | Perfil                           | Objetivo                                         |
| ----------- | -------------------------------- | ------------------------------------------------ |
| Lean        | fundadores + 3–5 pessoas         | G1/G2, três pilotos, um adapter                  |
| Base        | núcleo de 8–10                   | trilhas paralelas, G3 em 90–120 dias             |
| Accelerated | núcleo + especialistas e suporte | 10+ unidades, segurança e integração antecipadas |

O forecast mensal deve separar:

- pessoas e encargos;
- cloud, banco, observabilidade e LLM;
- jurídico/DPO, pentest e seguros;
- hardware/viagens/suporte de piloto;
- vendas e parceiros;
- contingência de 15–20%.

Revisar runway, burn e custo por piloto mensalmente. Contratação é liberada por gargalo comprovado e gate, não por organograma desejado.

### 17.4 Metas econômicas

- margem bruta ≥ 75%;
- cloud + LLM ≤ 12% da receita;
- suporte variável ≤ 15%;
- onboarding ≤ 8 horas/unidade;
- time-to-value ≤ 7 dias;
- CAC payback ≤ 9 meses após canal repetível;
- NRR > 105% após coorte suficiente;
- benefício do cliente ≥ 3× o preço.

## 18. Backlog P2/P3 e gates estratégicos

### P2 — validação e operação de mercado

| ID        | Resultado                             | Gate de aceite                                      |
| --------- | ------------------------------------- | --------------------------------------------------- |
| INT-001   | primeiro adapter PDV/fiscal read-only | sync/replay/reconciliação ≥ 95%; contract tests     |
| PILOT-001 | três unidades em shadow               | G1/G2, DPA, baseline e suporte                      |
| PILOT-002 | 3–10 unidades em assist               | gates de adoção, dados e incidente                  |
| BILL-001  | planos/entitlements/quotas            | ledger de uso, limites e override auditado          |
| SEC-007   | MFA e gestão de segredos              | cobertura privilegiada, rotação e recovery          |
| DR-001    | backups e restore drill               | RPO/RTO medidos; restauração comprovada             |
| PENT-001  | pentest externo                       | críticos/altos corrigidos ou mitigados e retestados |
| CASE-001  | prova de valor publicável             | metodologia, autorização e resultado verificável    |

### P3 — decisão de 6 a 18 meses

Escalar como control plane quando:

- clientes desejam preservar PDV/fiscal;
- adapters fornecem dados suficientes e reconciliáveis;
- implantação é rápida e suporte controlado;
- Sinapse melhora KPIs e produz retenção/expansão;
- integrações viram canal e vantagem de distribuição.

Considerar suíte completa somente quando:

- mais de 70% das oportunidades qualificadas exigem substituição;
- ausência de fiscal/offline/hardware é causa comprovada de perda;
- integrações não atingem confiabilidade necessária;
- disposição a pagar supera aproximadamente R$ 1.200 por filial/mês;
- há capital, equipe regulatória, homologação e suporte 24/7;
- segurança, restore e operação já são maduros.

A decisão é registrada em ADR com scorecard de receita, retenção, TTV, margem, custo de suporte, cobertura de integração e diferenciação.

## 19. Registro de riscos

| Risco                             | Probabilidade/impacto | Indicador                       | Mitigação                                         |
| --------------------------------- | --------------------- | ------------------------------- | ------------------------------------------------- |
| pressa reativa autopilot          | alta/crítico          | pedido de bypass de gate        | gate codificado e default off                     |
| constraint encontra dado inválido | alta/alto             | auditoria pré-migration         | quarentena, `NOT VALID`, validação gradual        |
| RLS quebra worker/pooling         | média/crítico         | erros cross-tenant/sem contexto | TenantContext primeiro e rollout tabela a tabela  |
| correção RBAC bloqueia owners     | média/alto            | nenhuma conta recuperável       | break-glass com MFA e runbook                     |
| evento novo quebra replay         | média/alto            | poison event/drift              | versão, upcaster e golden streams                 |
| worker duplica efeito             | média/crítico         | recibos duplicados              | chave única, lock, idempotência e outbox          |
| teste apaga banco não-test        | baixa/crítico         | URL não descartável             | Testcontainers e guard duro                       |
| telemetria/LLM vaza PII           | média/crítico         | atributo fora da allowlist      | redaction, minimização e testes                   |
| amostra pequena gera claim causal | alta/alto             | linguagem causal                | associação observacional e método explícito       |
| integração domina roadmap         | alta/alto             | adapter custom por cliente      | modelo canônico e um parceiro inicial             |
| piloto vira consultoria           | alta/alto             | onboarding/suporte crescentes   | escopo fixo, horas medidas e produto reutilizável |
| design inconsistente persiste     | alta/médio            | componentes duplicados          | catálogo canônico e bloqueio de novos padrões     |
| custos de IA corroem margem       | média/alto            | LLM > 12% da receita            | cache, routing, modelos menores, quotas e budget  |
| suíte completa cedo demais        | média/crítico         | fiscal/hardware no P0           | gate P3 e programa separado                       |

## 20. Sprint 0 — board para começar agora

### Objetivo

Em sete dias, transformar risco difuso em baseline reproduzível, testes que falham pelos motivos certos, decisões arquiteturais explícitas e demanda comercial qualificada.

### Faixa A — bloqueadores imediatos

| Ordem | Item       | Entregável                                 | Aceite                                                     |
| ----: | ---------- | ------------------------------------------ | ---------------------------------------------------------- |
|     1 | AI-002a    | autopilot default off e catálogo congelado | ausência de config mantém off; teste automatizado          |
|     2 | TEST-001a  | guard contra banco real                    | suite aborta antes de qualquer reset perigoso              |
|     3 | SEC-001a   | reproduções de escalada                    | testes negativos falham no estado atual e documentam vetor |
|     4 | DATA-AUDIT | consulta de inconsistências                | relatório por tenant/filial sem alterar dados              |
|     5 | EVT-MATRIX | catálogo comando-evento                    | gaps classificados por risco e agregado                    |
|     6 | PRIV-MAP   | inventário inicial LGPD                    | campos, finalidade, acesso, retenção e terceiro            |

### Faixa B — fundação técnica em paralelo

| Frente          | Entregável no Sprint 0                                         |
| --------------- | -------------------------------------------------------------- |
| Auth            | nova matriz de capacidades e capability ceiling aprovado       |
| Tenant          | contrato de `TenantContext` e plano de constraints             |
| Concorrência    | DDL/ADR de mesa, caixa e pagamento; testes de corrida          |
| IA              | schema `AiActionExecution` e fault-injection plan              |
| Realtime        | catálogo de eventos/rooms e desenho de `authVersion`           |
| Quality         | CI com install imutável, lint sem fix, typecheck, unit e build |
| Observabilidade | taxonomia de correlation ID, SLOs e painel de baseline         |

### Faixa C — produto e mercado

| Frente    | Entregável no Sprint 0                                            |
| --------- | ----------------------------------------------------------------- |
| UX        | inventário de rotas/componentes/estados e baseline axe/Lighthouse |
| Protótipo | cinco fluxos críticos e estados de erro/recovery                  |
| Marca     | decisão MaWall OS / Sinapse e nomenclatura de módulos             |
| Analytics | dicionário dos oito resultados e eventos principais               |
| Discovery | 10 entrevistas agendadas, 50 contas mapeadas                      |
| Oferta    | one-pager da Prova Operacional de 90 dias                         |
| Parceiro  | shortlist de dois PDVs usando scorecard                           |

### Saída do Sprint 0

- riscos críticos reproduzidos e priorizados;
- CI mínimo executável;
- banco de teste protegido;
- decisões de fonte de verdade, tenancy e autonomia registradas;
- board P0 estimado por dependência, não por data arbitrária;
- primeiro protótipo navegável dos fluxos críticos;
- ao menos cinco conversas comerciais confirmadas;
- nenhuma nova feature de autopilot ou fluxo financeiro fora do plano.

## 21. Cadência e scorecard executivo

### Diário

- P0 abertos/bloqueados;
- CI e deploy status;
- incidentes e riscos novos;
- drift/outbox/queue health;
- entrevistas/pilotos do dia;
- decisões necessárias do owner.

### Semanal

| Dimensão    | Pergunta                                                   |
| ----------- | ---------------------------------------------------------- |
| Trust       | alguma ação, dado ou socket atravessa limite indevido?     |
| Truth       | CRUD, evento e projeção concordam?                         |
| Reliability | falhas são detectadas, recuperadas e explicadas?           |
| Product     | tempo/erro/carga cognitiva melhoraram nos fluxos críticos? |
| Sinapse     | recomendações são corretas, compreendidas e úteis?         |
| Market      | a dor é urgente e existe disposição a pagar?               |
| Economics   | custo de onboarding, suporte e IA cabe no preço?           |

### Mensal

- burn e runway;
- unidade econômica por piloto;
- avanço de gates;
- adoção e resultados por coorte;
- riscos de segurança/privacidade;
- decisão de contratar, pausar, expandir ou matar experimento;
- evolução do scorecard control plane versus suíte.

## 22. Fontes e referências de mercado

O plano usa preços públicos apenas como contexto competitivo, não como validação de willingness-to-pay:

- [Consumer — planos e preços](https://loja.consumer.com.br/?p=12)
- [Goomer — planos](https://goomer.com.br/planos)
- [TOTVS Food Service](https://www.totvs.com/varejo/food-service/)
- [iFood Developer — fundamentos de pedidos](https://developer.ifood.com.br/pt-BR/docs/guides/modules/order/fundamentals/)
- [ANPD — perguntas frequentes](https://www.gov.br/anpd/pt-br/acesso-a-informacao/perguntas-frequentes/perguntas-frequentes)
- [Abrasel — faturamento do setor em 2025](https://rmc.abrasel.com.br/noticias/noticias/bares-e-restaurantes-faturaram-mais-em-2025-diz-pesquisa-de-servicos260319114043/)
- [Abrasel — situação financeira em janeiro de 2026](https://odp.abrasel.com.br/noticias/noticias/situacao-financeira-de-bares-e-restaurantes-volta-a-piorar-em-janeiro260306014352/)

## 23. Decisões que precisam de owner no Dia 0

1. Quem tem autoridade final sobre segurança/release?
2. Quantas pessoas e qual runway estão realmente disponíveis?
3. Quais três operações podem ser design partners?
4. Qual é a regra de negócio definitiva de caixa/turno por filial?
5. Quais ações atuais da Sinapse existem e quais estão efetivamente desligadas?
6. Qual fornecedor aparece com maior frequência no ICP?
7. Qual ambiente será usado para shadow pilot e quem atende incidentes?
8. Qual DPO/jurídico valida o baseline LGPD e os contratos?

Essas decisões não impedem o Sprint 0. Elas devem ser resolvidas durante ele e tornam o plano executável sem transformar pressa em risco invisível.
