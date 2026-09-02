# Onda 3 — Cockpit de Impacto

O Cockpit de Impacto é a leitura executiva e auditável de oito resultados operacionais. O endpoint `GET /api/impact/cockpit?from=YYYY-MM-DD&to=YYYY-MM-DD` exige `report.view`, aplica o tenant e a filial da sessão e usa o timezone IANA da filial. A janela aceita no máximo 93 dias e é comparada a uma baseline imediatamente anterior com a mesma quantidade de dias de calendário.

Datas futuras são rejeitadas. Quando a janela atual ainda está em andamento, a baseline é cortada no mesmo tempo decorrido, inclusive através de mudanças de offset do timezone. A resposta expõe `dataCoverage.currentEndExclusiveAt`, `baselineEndExclusiveAt`, `isCurrentPartial` e `comparisonBasis: MATCHED_ELAPSED_TIME`; o frontend mostra esse recorte em vez de comparar um dia parcial com um dia completo.

## Contrato dos indicadores

| Indicador | Fórmula atual | Fonte canônica | Limite declarado |
| --- | --- | --- | --- |
| Atraso de produção | prazos de `OrderItem` violados / prazos vencidos | `OperationalDeadline` | depende da cobertura dos prazos operacionais |
| Giro de mesa | média de `closedAt - openedAt` | `TableSession` | considera apenas sessões encerradas |
| Ruptura de estoque | ingredientes ativos com saldo <= 0 | `Ingredient` | fotografia atual; não mede duração histórica |
| Cancelamentos | pedidos cancelados / pedidos enviados | `Order` | qualidade do motivo é informada separadamente |
| Divergência de caixa | soma absoluta das divergências / soma do esperado | `CashRegister` | somente caixas fechados e conciliáveis |
| Atraso de delivery | entregas após promessa / entregas com promessa | `DeliveryOrder` | prioriza `promisedDeadlineAt`; ETA legado reduz a qualidade |
| Aceitação da IA | aceitas / expostas com decisão | `AiInterventionExposure` | coorte usa `eligibleAt`; decisões tardias podem amadurecer o histórico, limitando a grade a `GOOD`; feedback isolado é fallback `LIMITED` |
| Valor estimado da Sinapse | valor heurístico associado aos desfechos - custo de IA | `AiDecisionLog`, `Bill`, `AiPromptLog` | associação observacional; não é causalidade nem receita incremental comprovada |

Cada métrica retorna valor, unidade, numerador, denominador, amostra, cobertura, grade e score de qualidade, versão da fórmula, método de atribuição, baseline, tendência, evidências e breakdown. A leitura é agregada no PostgreSQL em uma única instrução parametrizada: independentemente do volume das tabelas, somente duas linhas de resumo e no máximo vinte rótulos de ruptura atravessam para o processo Node. Não existe mais materialização de milhares de registros por request nem valor parcial por limite de memória. Os índices compostos de tenant, filial e data mantêm as janelas de até 93 dias indexáveis. `ImpactMetricRollup` permanece como contrato de persistência versionada para séries e jobs futuros, mas não é necessário para a escalabilidade da leitura online.

## Qualidade e interpretação

A qualidade combina cobertura (55 pontos) e tamanho de amostra até 30 observações (45 pontos). A grade pode ser limitada pela natureza do dado: ruptura pontual e valor estimado da Sinapse nunca ultrapassam `LIMITED`; delivery com ETA legado não ultrapassa `GOOD`; fallback de aceitação baseado apenas em feedback não ultrapassa `LIMITED`.

O frontend usa sempre o rótulo “estimativa/associação observacional”. Nenhuma comparação é apresentada como efeito causal. A URL canônica é `/app/reports/impact`, com navegação preservada em refresh, voltar e avançar.

O cockpit já torna os oito indicadores calculáveis e auditáveis dentro do
produto. Isso não equivale a resultado de piloto: sem uma coorte real de
restaurantes, baseline operacional estável e acompanhamento financeiro, os
valores continuam observações do tenant e não prova de impacto comercial da
Sinapse.

## Operação

- A API precisa registrar `ImpactModule` no módulo raiz antes do deploy.
- A leitura resolve `impact.analytics` antes de consultar a filial ou qualquer fonte e responde `403` quando a capacidade está desabilitada.
- O endpoint aceita no máximo 6 leituras por minuto por chave do throttler global.
- Cada leitura roda em transação com `statement_timeout` de 8 segundos, `maxWait` de 2 segundos e timeout total de 10 segundos, falhando sem resultado em vez de empilhar scans ilimitados.
- A consulta usa apenas parâmetros vinculados para tenant, filial e janelas; não interpola identificadores recebidos do cliente.
- O Cockpit não executa LLM nem escreve no banco durante a leitura.
- O CSV neutraliza células iniciadas por `=`, `+`, `-` ou `@`, inclusive depois de espaços, para impedir execução de fórmulas em planilhas.
- Novas versões de fórmula devem trocar `formulaVersion`; nunca reinterpretar silenciosamente uma série antiga.

## Evidência de validação

A instrução extraída diretamente de `ImpactAggregationService` foi executada em PostgreSQL 16 descartável, primeiro sem dados e depois com fixtures de todas as fontes. Ela retornou exatamente duas janelas, respeitou o timeout transacional, preservou percentis discretos do contrato anterior e produziu os numeradores/denominadores esperados sem carregar linhas-fonte no Node.

Essa evidência focada agora integra a matriz final da Onda 3, junto de build,
tipos, lint, unitários, integração, E2E e browser dinâmico no workflow
obrigatório. O aceite técnico está registrado em
`docs/archive/2026-07/onda3-completion-audit-2026-07-15.md`. Os oito indicadores ainda precisam
ser observados em 3–10 restaurantes para que a leitura deixe de ser apenas
capacidade técnica e se torne evidência de produto.
