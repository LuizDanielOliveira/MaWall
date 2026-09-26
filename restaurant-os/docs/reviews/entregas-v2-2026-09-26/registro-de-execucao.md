# Entregas V2 — registro de execução

Base revalidada: `main@6dfcae9271d515e532e73ec30d98add7d90fc4b2` (26/09/2026), branch de
trabalho `permis/gracious-albattani-ej9gob`. Este registro é atualizado por incremento; os
níveis de cada requisito estão em [`checklist-mestre.md`](checklist-mestre.md) e a
cadeia entrada→escrita→evento→consumo→prova em [`matriz-rastreabilidade.md`](matriz-rastreabilidade.md).

Vocabulário dos níveis (nunca cumulativos): `não iniciado` · `implementado` · `integrado` ·
`testado automaticamente` · `validado visualmente` · `medido em laboratório` ·
`validado em aparelho` · `validado com parceiro` · `validado em produção`.

## Ambiente desta execução

| Item | Valor |
| --- | --- |
| Node / pnpm | v22.22.2 / 11.26.0 (o manifesto pede 22.23.2; `pnpm install --frozen-lockfile` avisa e segue) |
| Postgres | 16.13 local, cluster descartável em `/var/lib/postgresql/mawall`, usuário `restaurant` |
| Redis | 7 local, sem persistência |
| Navegador | Chromium 1194 (Playwright) em `/opt/pw-browsers`; sem GPU dedicada; sem acesso a tiles/SDK externos |
| Aparelho físico / sandbox iFood / produção | não disponíveis nesta sessão — provas marcadas como pendentes |

## Incremento 1 — inventário, reprodução e baseline (26/09)

- **Inventário** da cadeia (produtores/consumidores) registrado na matriz. Pontos de entrada
  confirmados: `courier-link.service.ts#reportDelivered` já grava `DELIVERED` + `deliveredAt`
  sem `settledAt` (19/09); `confirmReturn` ainda exige `settledAt`; `geo-sim.ts#movementStart`
  ancorava a perna k>1 em `saída + soma das pernas planejadas`; `readOverview` envia
  `routeDurationSec` nulo para parada não-`DISPATCHED`; não existe identidade persistente de
  corrida (`runKeyOf = courierId@dispatchedAt`).
- **Reprodução do defeito A→B** em teste executável:
  `apps/web/src/lib/a-perna-seguinte-nasce-do-fato.test.mjs`. Na base, 5 de 8 cenários falham:
  B parte às 20:10 (plano) com A entregue às 20:07 ou 20:18 (fato); com `simSpeed` 10 a moto
  fica parada em A porque o offset planejado não era escalado.
- **Baseline** (build de produção do painel, mesma máquina, sem GPU):
  `RoutesDeliveries` 101,63 kB (29,50 kB gzip); `LeafletDeliveryMap` 165,56 kB (49,16 kB gzip);
  CSS da rota 111,4 kB bruto; `pnpm check:web:bundle` PASS em todas as rotas. Suíte web:
  3.283 testes em 78 s. Smoke da suíte de integração contra o Postgres local: OK (schema
  descartável criado, migrations aplicadas).
- **Limitações registradas**: sem acesso de rede aos provedores de mapa (Mapbox/tiles), o
  benchmark de fluidez com o renderizador real depende de fixtures locais; sem aparelho físico,
  toda meta "em aparelho" fica pendente.

## Incremento 2 — A→B→retorno pelo fato (26/09)

- `geo-sim.ts`: novo `RunStop.startsAt` e `completionStamp()`; `movementStart` ancora a perna k>1
  no fato aceito da anterior e mantém `startedAt − offsetSec = saída da loja` para a promessa; a
  volta nasce da conclusão da última parada, nunca de `settledAt`; o fato entra na assinatura
  da corrida (reconcile dos dois motores).
- `RoutesDeliveries.tsx` (ActiveRow): cronômetro da volta conta da conclusão, sem exigir
  `settledAt`; "voltou" por ETA vencido foi removido — o rótulo passou a ser
  `timerReturnSpent` ("volta prevista passou").
- `uma-moto-por-corrida.contract.test.mjs`: o cenário que fixava o plano foi substituído pelo
  contrato novo, com explicação.
- Comentários contraditórios atualizados (`courier-run.ts`, `api.ts`).
- Prova: 8/8 no teste novo; suíte web completa 3.283/3.283.

## Incremento 3 — corrida persistente, Recolher em um comando, declaração no portal (26/09)

Executado por duas frentes paralelas (backend da corrida; portal do motoboy) e integrado nesta
árvore. CI remoto não executa nesta data (ver seção "CI"); toda prova abaixo é local.

- **Despacho** cria a `DeliveryRun` na mesma transação que carimba `DISPATCHED` e grava `runId`
  em todas as paradas embarcadas; `changeFundCents` opcional no `DispatchDeliveryDto`; `unassign`
  zera `runId`. Entrega sem entregador continua sem corrida (nulo é nulo).
- **Módulo puro** `delivery-run-collect.ts`: espécie esperada, composição (vendas em dinheiro,
  fundo devolvido, eletrônicos, pré-pagos, já acertados, desconhecidos), bloqueios
  (`STOP_PENDING`, `CODE_PENDING`, `ALREADY_COLLECTED`, `PAYMENT_UNKNOWN`), fase derivada e
  `summaryVersion` (sha256 das entradas). Exemplo do roteiro provado: fundo 30 + A dinheiro 70
  com nota 100 + B 50 online → espécie 100, receita em dinheiro 70, fundo 30, pré-pago 50.
- **Comando** `POST /delivery/runs/:runId/collect` (`delivery.deliver` **e** `delivery.return`,
  `Idempotency-Key` obrigatório, `If-Match` com a versão): journal de domínio
  `delivery.run.collect` (escopo registrado em `money-command-scopes.ts`, expiração permanente);
  uma transação: travas conta→entrega ordenadas por id → materialização do grupo legado → releitura
  → versão/resumo/bloqueios → caixa `FOR SHARE` só com dinheiro a acertar → baixa parada a parada
  pelo **mesmo núcleo** da baixa unitária (`settleDeliveryWithin`) → retorno em todas as paradas
  entregues e na corrida (`returnSource COLLECT`, relato do motoboy preservado) → recibo único,
  composição, `settlementPendingReason`, `closedAt`, `version++` por CAS → auditoria
  (`delivery.settled` por parada com `via RUN_COLLECT`, `delivery.run.returned`,
  `delivery.run.collected`, `delivery.run.difference`). Caixa fechado = `200` com `settlement
  PENDING` e nenhum pagamento gravado; a segunda chamada acerta e fecha.
- **Leituras**: `GET /delivery/runs/:runId`, `GET /delivery/runs/:runId/receipt`; `map-snapshot`
  e `overview` passam a trazer `runs[]` (persistidas e legadas por `courierId+dispatchedAt`) e
  `runId`/`courierDeclared*` por entrega.
- **Legado**: `confirmReturn` deixa de exigir `settledAt` e passa pelo helper comum de retorno;
  baixa unitária e retorno unitário recalculam o fechamento da corrida
  (`refreshRunClosureWithin`); ambos emitem `delivery.run.updated`.
- **Portal**: `POST /run/:token/stops/:id/delivered` aceita a declaração
  `{ paymentMethod?, tenderedCents? }` (recusa em pré-pago; nota só com dinheiro), gravada no
  mesmo CAS do `DELIVERED`; `payment.declared`/`needsDeclaration` na view; seletor segmentado no
  cartão ativo (alvos 48 px) só quando a forma é desconhecida; após "Entreguei": "Próxima: código ·
  bairro" com foco no próximo cartão, sem voltar ao topo; resumo curto na última parada.
  `DeliveryRun.returnDueAt` e `courierReportedReturnAt` carimbados pelo portal quando há `runId`.
- **Inventários**: autoridade de rotas, idempotência HTTP e DI atualizados; `check:tenant-query-scoping`
  OK (uma melhoria, baseline não apertada); `check:tenant-isolation` OK.
- **Provas (locais)**: API typecheck OK; unit `src/delivery` + inventários + grafo: 51 suítes /
  593 testes (frente) e 50 suítes / 557 testes (re-execução do orquestrador após integrar);
  integração Postgres real `delivery/`: 7 suítes / 60 testes (inclui
  `delivery-run-collect.integration.spec.ts`, 9 cenários: caminho normal, mesma chave → mesmo
  recibo e um recebimento, chave nova → 409, caixa fechado → pendente → acerto posterior, parada em
  rota → 409, If-Match velho, pagamento parcial na viagem, legado materializado, duas corridas do
  mesmo motoboy, concorrência); portal: 227 testes (+23) e typecheck OK.
- **Follow-up aplicado**: `journey-harness.ts` apaga `DeliveryRun` antes de `Courier` (FK RESTRICT).

## Incremento 5a — a doca por corrida (26/09)

- Três vistas de trabalho (**Saídas**, **Na rua**, **Recolher**) sobre os eixos do domínio
  (`delivery-dock-views.ts`: `projectDockRuns`, `viewOf` sem `settledAt`, contadores com unidade
  "N corridas · M paradas"); cartão de corrida (`RunCard.tsx`, key = `run.id`, `data-phase`),
  linha da corrida (`RunLine.tsx`: nós de 44 px, estados por contraste **e** padrão, ligada à
  seleção do mapa), inspetor único não modal (`RunInspector.tsx`, foco devolvido ao gatilho).
- Recolher em um gesto: resumo do próprio snapshot (`collect`), CTA "Recolher R$ X" com valor
  tabular e nunca animado; `Idempotency-Key` por gesto (reaproveitada em rede/timeout, trocada só
  em sucesso/recusa nomeada) e `If-Match` com a versão; estados `collecting → confirming →
  uncertain/conflict/stopsPending/paymentUnknown/alreadyCollected/differenceUnresolved/pending/done`
  (`run-collect.ts`, puro); 409 com `current` aplicado ao cache sem refetch; caixa fechado mostra
  "Retorno registrado · acerto pendente" e nunca "recolhido"; baixa/retorno por parada viram exceção
  atrás de "Mais" no inspetor.
- Estados honestos: skeleton só de opacidade, erro, dados velhos com idade, vazio confirmado
  distinto de consulta falha; refetch não remonta cartões; reordenação ancorada com "N novas".
- Seletor de qualidade do mapa (Automático/Completo/Leve, `localStorage rd-map-quality`) passa
  `qualityMode`/`onEffectiveQualityChange` aos dois motores.
- Provas: `delivery-run-dock.behavior.test.mjs` (19 casos: U01–U03, U05–U11, U13, U14, U23, M01,
  M05, M06, M13, caixa fechado), `run-collect.test.mjs`, `delivery-dock-views.test.mjs`; typecheck
  OK; build OK; `check-web-design-contract` PASS; `check-token-adoption` OK;
  `check-web-accessibility-contract` PASS 68; gate de navegador `--route=/app/delivery` em 6
  viewports sem falhas nem erros de runtime.
- **Bloqueio (fechado no Incremento 4/6)**: `check-web-bundle-budget` reprovava a rota
  `/app/delivery` em 410,35 KiB (teto 400): a rota tinha ~3,7 KiB de folga na base; a doca somou
  ≈7 KiB e os motores de mapa ≈6,9 KiB. Tratamento aplicado: invólucro do Mapbox sob demanda e
  gate medindo os dois motores como alternativas (ver abaixo); o teto não mudou.
- Follow-ups registrados: `DELIVERY_RUN_SPLIT` cai no ramo genérico; prontidão de cozinha não
  viaja no DTO (frases "Aguardando cozinha"/"Pronto para sair" dependem disso).

## Incremento 4/6 — motores de mapa: instância estável, geometria progressiva, qualidade adaptativa (26/09)

Executado pela frente dos motores (H2) e integrado nesta árvore.

- **Uma instância por motor**: refetch, dinheiro, seleção, tema, GPS e relógio não recriam o
  `Map` nem reescrevem rotas (`map-engine-lifecycle.test.mjs` H2.1); a fonte de rotas só é
  escrita por plano+cor, seleção ou nível de detalhe — o laço de animação nunca lê dinheiro
  (`a-fonte-de-rotas-so-muda-por-plano.contract.test.mjs`). Contexto WebGL perdido: recria na
  mesma câmera até duas vezes, na terceira desiste **uma** vez (H2.8). 20 montagens/desmontagens
  não deixam Map, listener, marcador, timer, observador nem DOM — nos dois motores (H2.9 e
  `leaflet-engine-lifecycle.test.mjs`).
- **Geometria progressiva** (`geo-sim.ts`): Douglas-Peucker com âncoras obrigatórias nas
  emendas da corrida (as paradas), nível por zoom preso a [9, 18] com tolerância de meio pixel,
  cache por chave limitado e recente-primeiro; a simplificação é só do **desenho** — a
  posição da moto mede a perna cheia (`geometria-progressiva.test.mjs`).
- **Pinos**: no máximo 12 pinos ricos (selecionado e focado sempre; depois os mais próximos do
  centro); os demais viram camada leve (canvas no Leaflet, círculo GL no Mapbox) com **lista
  textual** equivalente para Tab e leitor de tela (H2.3).
- **Qualidade adaptativa** (`map-quality.ts`): nasce `full`; três janelas ruins seguidas pelo
  p95 do passo previsto (ou tarefas longas acima do limite) baixam para `lite`; volta a `full`
  só após dez janelas boas seguidas; a preferência explícita do operador (Automático/Completo/
  Leve, `localStorage rd-map-quality`) vence o medidor. Em `lite`: laço a 250 ms, posição a
  500 ms (`map-animation.ts`), vidro sem blur pela razão `quality` (`map-busy.ts`), 3D e rótulos
  secundários fora, atributo na raiz escrito só na transição (H2.6).
- **Diagnóstico opcional** `window.__mawallMapDiag` (ligado por `data-map-diag="on"` ou
  `localStorage mawall.mapDiag=on`; desligado é no-op): contadores de criação/destruição,
  laços vivos, `setData`, reconstruções de geometria, reconciles, marcadores ricos/leves,
  qualidade vigente — é o que o benchmark da doca lê.
- **Fechamento cruzado (orquestrador)**: `RoutesDeliveries.tsx` passa a carregar o invólucro do
  Mapbox por `lazy()` (sem token ele nunca monta); `check-web-bundle-budget.mjs` mede
  `/app/delivery` com **cada** motor e cobra o maior — a rota volta a 397,87 KiB com o teto
  intacto; lista dos pinos leves com `aria-label` (`delivery.map.lightPinsList`) nos dois
  motores; comentário do canvas reescrito para o gate de i18n não o ler como texto JSX;
  arquivos formatados com o Prettier do repositório.
- **Provas (locais)**: suíte web 3.352/3.352 (duas execuções); typecheck e lint budget OK;
  `check-web-bundle-budget` PASS (todas as rotas); `check-i18n-adoption` OK;
  `check-web-design-contract` PASS 19; `check-web-accessibility-contract` PASS 68;
  `check-token-adoption` OK; gate de navegador `check-web-browser-quality --route=/app/delivery`
  PASS com o Chromium local (`CHROME_BIN`), 0 erros de runtime.

## Incremento 7 (núcleo) — Sinapse Chegada: planejador, previsão, capacidade, qualidade, registro (26/09)

Duas frentes puras (D e E), integradas e validadas; a **ligação** à API, à doca e ao KDS está
em execução (lote 2) e só entra neste registro quando validada.

- **Planejador de corridas** (`core-ai/routing/`): matriz **direcional** (mão única; fonte
  `provider`/`estimate`/`mixed`; arco ausente é contado, nunca custo inventado — E04); contrato
  do plano com `FEASIBLE`/`PARTIAL`/`INFEASIBLE`, violações nomeadas com número legível
  (`CAPACITY`, `MAX_STOPS`, `NOT_READY`, `NO_COURIER`, `MISSING_ARC`, `TIME_BUDGET` — E02),
  até 3 alternativas e `dataQuality`; busca com orçamento de tempo e cancelamento devolvendo o
  melhor-até-ali como `PARTIAL`; `replanRemaining` preserva o prefixo executado (E03); a corrida
  só sai quando todas as paradas estão prontas e a espera aparece como `idle`/`waitSec`;
  atraso vence viagem. Oráculo por força bruta até 7 paradas: viável sempre e dentro de 10% do
  ótimo em viagem na distribuição observada. 64 testes.
- **Chegada** (`core-ai/arrival/`): previsão de preparo por estação/paralelismo com fila à
  frente **medida** (sem medição não vira zero calado), quantis observados a partir de 20
  amostras e regra configurada abaixo disso, fallback rotulado; estimativa de chegada em que
  o **fato** (`readyAt`) vence a previsão e trajeto ausente vira `null` + `missing`; avaliador
  de capacidade em `OBSERVE`/`RECOMMEND` com `canPromise: null` quando falta dado e limitante
  nomeado (`KITCHEN`/`FLEET`/`DISTANCE`/`DATA`), recomendação `COLLECT_DATA` em vez de prazo
  inventado; indicador de qualidade por perfil configurado + taxa observada + incompatibilidades;
  registro de decisão com id determinístico, redação de PII (`name`, `phone*`, `address*`,
  `customer*`, documentos), digest das entradas, `operatorAction`/`overrideReason`, `outcome`
  e cobertura P80. 83 testes. Gate `check-scientific-language` PASS (nenhuma frase causal).
- Provas (locais): unit `core-ai/routing` + `core-ai/arrival` + `integrations/channel-logistics`
  = 13 suítes / 195 testes; API typecheck OK.

## Incremento 8a — integrações: atribuído não é chegou; varredura durável (26/09)

- `arrivedAtOriginBasis`: `REPORT_ARRIVED_AT_ORIGIN` sai no `assignedAt` **somente** se o
  entregador não tinha outra entrega despachada e não retornada naquele instante; com ele na rua,
  o degrau sai no `dispatchedAt` desta entrega (criado antes dele, na ordem da escada); sem
  despacho, nada é reportado. `DeliveryRun.returnedAt` conta como volta observada (C07).
- Varredura por **checkpoint** em `BackgroundJobWatermark` (paginação por `(updatedAt, id)`,
  lotes de 200, teto de 2.000 linhas por tick, sobreposição de 2 min, idade máxima 24 h,
  dedupe pelo diário em qualquer status). `REPORT_WINDOW_MS` (15 min) removido: worker parado
  40 min não perde transição (C09); 300 entregas / 1.200 comandos, nenhum perdido nem repetido,
  escada por pedido (C10).
- Fechamento: `BackgroundJobWatermarkService` registrado em `IntegrationsModule`; spec de
  integração na `testMatch` oficial; índice `DeliveryOrder_updatedAt_id_idx` (migration
  aditiva, reversível); comentários alinhados; valor de enum inexistente
  (`SYSTEM_OF_RECORD`) removido de um spec.
- Provas (locais): unit 55/55; integração 5/5 pela suíte oficial; `check:tenant-query-scoping`
  OK e catraca apertada (1 melhoria); `check:tenant-isolation` OK; `prisma validate` OK;
  `migrate diff` sem drift novo (o único drift em `DeliveryOrder` — índice `cancelledAt` da
  migration de 11/08 sem par no schema — precede esta branch e fica registrado, não corrigido
  aqui).

## Bancada — fixtures sintéticos e benchmarks (26/09)

- **Fixtures** (`apps/web/src/lib/testing/delivery-fixtures.mjs`): instantâneos determinísticos
  no formato exato de `GET /delivery/map-snapshot` (perfis vazio 0/3, pequeno 10/3, operação
  60/15, pico 250/60, estresse 1000/200, histórico 10 + 10.000 retornadas), com `runs[]` pelo
  contrato de `buildDeliveryRunDto`, dados obviamente sintéticos e prova contra o `geo-sim.ts`
  real transpilado. Uma assimetria do servidor apontada pela frente (fase `RETURNING` para
  corrida legada cujo motoboy já relatou a volta) foi **corrigida no servidor** e o fixture
  passou a espelhar a regra corrigida.
- **geo-sim** (`pnpm bench:delivery:geo`, semente 1, 2 aquecimentos + 5 medidas, p50):
  `planRuns` frio 0,59 / 8,6 / 41,0 / 144 ms (pequeno / operação / pico / estresse), quente
  0,12 / 0,72 / 6,6 / 34,9 ms; `indexRunStops` ≤ 0,6 ms; `movementStart` de todas ≤ 1,2 ms;
  assinatura da corrida a frio 0,51 / 4,9 / 23,6 / 95,2 ms (~60% do custo frio de `planRuns` —
  otimização em curso no lote 2, sem amostragem). JSON: 88,5 KiB / 474 KiB / 2,0 MiB / 7,9 MiB.
- **Doca em Chromium real** (`pnpm bench:delivery:dock`, 1 aquecimento + 3 execuções, 1440×900,
  Leaflet sem tiles, renderização por software em 4 vCPUs; `bench/dock.md`): doca com cartões
  em 594 / 600 / 735 ms (pequeno / operação / pico, medianas); aba "Na rua" → primeiro cartão
  330–340 ms; **parado 10 s: 0 long tasks e rAF p95 16,8 ms nos três perfis**; roteiro de
  gestos: 1 / 9 / 27 long tasks e rAF p95 33 / 33 / 84 ms — no pico a qualidade adaptativa caiu
  para `lite` e o p95 de 84 ms mostra que a meta de fluidez sob gesto **não** está cumprida em
  CPU compartilhada sem GPU; heap sem crescimento após 3 ciclos; 0 erros de runtime; 0
  endpoints fora da allowlist. Ambiente e limitações (sem Mapbox/tiles, sem GPU) estão no
  próprio relatório.

## Incremento 7b/7c — Sinapse ligada: API, doca e KDS; assinatura da corrida por hash (26/09, lote 2)

Três frentes paralelas (K: API; L: doca e KDS; N: `geo-sim.ts`), integradas, formatadas e
revalidadas nesta árvore. Detalhes da ligação em [`sinapse-chegada.md`](sinapse-chegada.md).

- **API** (`core-ai/arrival/arrival*.ts`): `ArrivalDataService` traduz a filial para o núcleo
  declarando **fato / previsão / ausência** por campo (prontidão observada só com todos os
  tickets da cozinha prontos; previsão por `forecastPrep`; sem dado → `null` + `missing`;
  entregador sem hora de disponibilidade fica **fora** do plano em vez de virar "agora"; matriz
  por estimativa geodésica fundida com a perna loja→parada já medida, sem chamar o provedor).
  `ArrivalService` planeja com orçamento de 150 ms, deriva a sugestão por regra fechada
  (`DEPART_NOW` / `WAIT_FOR_READY` / `NO_COURIER`), persiste o `DecisionRecord` redigido em
  `AiDecisionLog` com dedupe por `inputsDigest` e lê o modo de `SINAPSE_ARRIVAL_MODE` (só
  `ASSIST` liga; default `OBSERVE` calcula e registra sem mostrar; `AUTO` não existe). Rotas:
  `GET /delivery/sinapse/departures`, `POST /delivery/sinapse/decisions/:id/action`
  (idempotência REQUIRED) e `GET /kitchen/departure-hints` (vazio fora de ASSIST).
- **Doca** (`SinapseDepartureCard.tsx`, sob demanda na vista Saídas): "Sair agora com X · N
  pedidos" / "Sair às HH:MM" com o que se espera / "sem entregador disponível"; fonte da matriz e
  paradas sem prontidão sempre visíveis; "Ver plano"; "Preparar despacho" registra `ACCEPTED` e
  leva o foco à primeira parada — **não despacha** (não existe despacho em lote na doca; ver
  follow-up); "Agora não" registra `OVERRIDDEN` com motivo em código estável ou `IGNORED`. Plano
  expirado nunca aparece como atual. O cartão só consulta a API com a capacidade
  `DELIVERY_ENABLED` ligada.
- **KDS**: selo discreto no ticket de delivery ("Sai às HH:MM · pronto até HH:MM"; "a corrida
  espera este pedido" quando é o que segura a saída); some ao expirar; **nunca reordena a fila**
  (testado); falha da rota = sem selo.
- **Vocabulário em pedidos** (auditoria, sem mudança): a tela do pedido mostra só o eixo do pedido
  e não lê `settledAt`/`returnedAt`/ETA; `ticket.deliveredAt` é o eixo da cozinha e permanece.
- **Assinatura da corrida** (`routeGeometrySignature`): hash exato de 64 bits sobre os bits das
  coordenadas, sem string e **sem amostragem** (qualquer vértice, ordem ou contagem muda a
  assinatura; 800 variantes testadas); `appendLeg` para de copiar pares. Verificado que o refetch
  do painel preserva referências (structural sharing), então o custo frio só é pago em mudança
  real.
- **Provas (árvore integrada, após formatação)** — API: typecheck OK; unit `core-ai/*` +
  `integrations/channel-logistics` + `delivery/delivery-run*` + inventários 22 suítes / 307
  testes; integração Postgres real 3 suítes / 20 testes (`arrival` 6: E01, E02 com dicas e
  `blocking`, E03, OBSERVE registra sem sugerir, E05 registro redigido + ação do operador +
  dedupe, isolamento por filial; `run-collect` 9; `channel-logistics-reporter` 5); lint budget
  PASS; `check-tenant-query-scoping` OK; `check-scientific-language` PASS;
  `check-integration-specs-registered` OK. Web: typecheck OK; lint budget PASS; suíte
  **3.388/3.388** (36 testes novos); fixtures 7/7; build OK; `check-web-bundle-budget` PASS em
  todas as rotas (`/app/delivery` 398,97 / 400 KiB; `/app/settings` 398,62 — as ~70 chaves
  `delivery.sinapse.*` entraram no catálogo núcleo e pesam em todas as rotas, ver follow-up);
  `check-i18n-adoption` OK; `check-web-design-contract` PASS 19;
  `check-web-accessibility-contract` PASS 68; `check-token-adoption` OK; gate de navegador
  `/app/delivery` PASS (0 erros de runtime). Benchmark oficial do geo-sim regenerado:
  `planRuns` frio p50 0,15 / 1,05 / 10,51 / 19,91 ms (pequeno / operação / pico / estresse;
  antes 0,59 / 8,6 / 41,0 / 144).
- **Doca remedida na árvore final** (`bench/dock.md`, fixture respondendo a Sinapse em OBSERVE —
  a primeira remedição caiu num 503 dessa rota e media um cartão de erro, por isso foi refeita):
  doca com cartões 584 / 626 / 736 ms (pequeno / operação / pico); parado 10 s: 0 long tasks nos
  três perfis; gestos: 1 / 13 / 27 long tasks e rAF p95 33 / 33 / 83 ms; heap estável; 0 erros de
  runtime; 0 endpoints fora da allowlist. Igual ao medido antes do lote 2 dentro do ruído: o
  cartão da Sinapse em OBSERVE não existe na tela e não pesa; a meta de fluidez sob gesto no pico
  continua **não cumprida** sem GPU.
- **Não exercitado**: a ponta a ponta em `ASSIST` com dados reais na tela (a doca e o KDS foram
  testados com stubs do contrato; a API com Postgres real); resultado (`outcome`) das decisões
  ainda não é alimentado por nenhum job.
- **Follow-ups registrados**: modo por filial (chave tipada em `feature-flags.constants.ts`);
  perfis de qualidade e paralelismo/capacidade como cadastro em vez de constantes; API de matriz
  no `RoutingProvider`; job de `outcome` das decisões; `"sinapse"` em
  `DELIVERY_OPERATIONAL_QUERY_KEYS`; parte de catálogo própria para `delivery.*` (folga para todas
  as rotas); pré-seleção de despacho em lote quando existir.

## Incremento 8b — revisão transversal e correções (26/09, noite)

Três revisões adversariais somente leitura sobre a árvore integrada (caminho do dinheiro; doca,
Sinapse no painel e KDS; geo-sim, motores, medidor e Sinapse na API). **Nenhum achado crítico**;
39 achados (1 alto, 15 médios, 23 baixos), detalhados em
[`revisao-transversal.md`](revisao-transversal.md) com o destino de cada um.

- **35 corrigidos**, cada um com teste nomeado. Os mais relevantes: a corrida com acerto pendente
  deixou de sumir do painel; um segundo recolhimento não reescreve mais o que foi contado; "pago
  online" passou a ser o **comprovado**, e a parada não recebida fica devendo sem pagamento
  inventado; o KDS não cai com hora ilegível; timeout, 5xx de gateway e base alterada não rodam
  mais a chave de idempotência na hora errada; um entregador na rua com retorno previsto vencido
  não é mais sugerido como "disponível agora"; entrega fora de ordem não desenha volta antes da
  hora; arrastar a câmera não derruba mais o mapa para o modo leve.
- **4 follow-ups** com motivo: consumo de estoque por corrida (muda a API do estoque), frases do
  servidor em códigos + catálogo, CTA com resumo nulo (teórico), cache e teto de custo da Sinapse
  por filial.
- **Incidente de execução, registrado por inteiro**: as três frentes de correção pararam por limite
  do modelo durante a própria validação e deixaram cadeias de teste órfãs que levaram a máquina a
  carga 31 em 4 vCPUs; os processos foram encerrados e a sessão seguiu com outro modelo. Um script
  de mutação deixou `RunCard.tsx` mutado no snapshot `cdc3a1d` (rotulado "não validado"); os
  backups do script batem byte a byte com os arquivos atuais e o commit seguinte restaura o
  código. O orquestrador conferiu cada achado no diff, corrigiu um teste com expectativa de ordem
  errada e atualizou dois pinos de fonte do laço do Leaflet (mesma intenção, código novo).
- **Provas (árvore final)** — API: typecheck OK; unit 150 suítes / 1.340 testes; integração
  Postgres real 12 suítes / 113 testes; lint budget, `check-tenant-query-scoping`,
  `check-tenant-isolation`, `check-scientific-language` e `check-integration-specs-registered`
  OK. Portal: 227/227 e typecheck OK. Web: typecheck e lint budget OK; suíte **3.420/3.420**;
  fixtures 7/7; build OK; `check-web-bundle-budget` PASS em todas as rotas (`/app/delivery`
  399,57 / 400 KiB — folga de 0,43 KiB: o próximo acréscimo à doca precisa vir por código sob
  demanda; tirar `delivery.*` do catálogo núcleo daria folga às outras rotas, não a esta); i18n, design (19), acessibilidade (68) e tokens OK; gate de navegador `/app/delivery`
  PASS com 0 erros de runtime.

## CI remoto

Todos os runs do GitHub Actions desta branch — e da `main` desde ~18/09 — terminam em
`startup_failure` sob o pseudo-workflow "BuildFailed", antes de qualquer job. Não é deste diff
(`.github/workflows` intocado; o problema precede a branch e está registrado em
`docs/program/current-state.md`). Comentário único no PR #375 explica; a validação segue local.
