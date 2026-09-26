# Entregas V2 — matriz de rastreabilidade

## 1. Cadeia real (produtores e consumidores) na base `6dfcae92`

| Etapa | Entrada | Decisão | Escrita | Propagação | Consumo | Exibição |
| --- | --- | --- | --- | --- | --- | --- |
| Despacho | `POST /delivery/:id/dispatch` (`delivery.dispatch`) | `DeliveryService.dispatch`: corrida = ASSIGNED do entregador em `routeSeq`; roteirizador por perna; volta só na última; **desde 26/09 cria a `DeliveryRun` na mesma transação e grava `runId` nas paradas** | `DeliveryOrder` (status DISPATCHED, `dispatchedAt` igual em todas, `routeGeometry` = perna, `returnGeometry`/`returnRouteDurationSec` só na última, `etaMinutes` cumulativo, `runId`); `DeliveryRun`; `Courier.status = ON_ROUTE`; auditoria por parada | `delivery.updated` (`announce 'dispatch'`) + `delivery.run.updated` na sala da filial/permissão | `map-snapshot`, `overview`, `summary`, portal (`readRun`), tracking público, logistics reporter (iFood) | mapa (uma moto por corrida), doca (cartão da corrida), portal (paradas em ordem) |
| Entrega física | `POST /run/:token/stops/:id/delivered` (guard do link) | `CourierLinkService.reportDelivered`: código da porta; CAS `DISPATCHED && courierReportedDeliveredAt null`; **aceita a declaração `{ paymentMethod?, tenderedCents? }`** | `status DELIVERED`, `deliveredAt`, `arrivedAt ?? now`, `courierReportedDeliveredAt`, `courierDeclared*`, `version++`; `returnDueAt` na última parada (também em `DeliveryRun`); **nunca `settledAt`** | `announceCourierReport` → `delivery.updated` | mapa/doca (`completionStamp`), portal (`canDeliver=false`, próxima parada), tracking (`ENTREGUE`), stats (`awaitingSettlement`) | moto avança para a perna seguinte a partir do fato (Inc. 2) |
| Recolher (novo) | `POST /delivery/runs/:runId/collect` (`delivery.deliver` **e** `delivery.return`; `Idempotency-Key`; `If-Match`) | `DeliveryRunService.collect`: journal `delivery.run.collect`; travas conta→entrega→caixa; releitura; `summaryVersion`; bloqueios `STOP_PENDING`/`CODE_PENDING`/`ALREADY_COLLECTED`/`PAYMENT_UNKNOWN`; diferença só com motivo | baixa parada a parada pelo núcleo único (`settleDeliveryWithin`); retorno em todas as entregues e na corrida (`returnSource COLLECT`); recibo único; `settlementPendingReason`; `closedAt`; `version++` | `delivery.updated` por parada + `delivery.run.updated` | caixa, relatórios, doca (`collect` no snapshot), `GET runs/:id/receipt` | botão "Recolher R$ X" no cartão da corrida (Inc. 5a) |
| Baixa (legado) | `POST /delivery/:id/deliver` (`delivery.deliver`, journal `delivery.complete`) | `settleDelivery`: locks conta→entrega→caixa; CAS `settledAt null`; pagamento por parcela; `closeBillWithin`; recalcula o fechamento da corrida | `settledAt`, `paymentStatus`, `amountReceivedCents`, `changeCents`, `settlementPaymentId`; `ExternalPaymentRecord`; `Bill` fechada | `announce 'settle'` + `delivery.run.updated` | caixa, relatórios, portal (`settled`), doca | exceção atrás de "Mais" no inspetor ("Acertar só esta parada") |
| Retorno (legado) | `POST /delivery/:id/return` (`delivery.return`) | `confirmReturn`: **deixou de exigir `settledAt`**; CAS por `version`; helper comum de retorno | `returnedAt`, `returnDistanceMeters`, `totalTravelMeters`; `releaseCourierIfIdle` | `announce 'return'` + `delivery.run.updated` | disponibilidade do entregador, histórico, remuneração | exceção no inspetor |
| Relato "Voltei" | `POST /run/:token/return` | `reportReturn`: recusa com parada sem "Entreguei" (409) | `courierReportedReturnAt` em todas as pendentes e na `DeliveryRun` | `announceCourierReport` | doca (`courierReportState`, fase `AT_STORE` também no grupo legado desde 26/09), portal | "voltou · recolher" |
| Posição | `POST /run/:token/position` | `reportPosition` | `CourierRunToken.lastLatitude/Longitude/PositionAt` | `courier.position` (na base o roteador do painel **não** reconhecia o evento: a posição só entrava no poll de 30 s; desde 26/09 invalida só `map-snapshot` + `couriers`, coalescido em 250 ms) | mapa (marcador ao vivo substitui a simulação quando fresca, ≤3 min), ficha do entregador | anel "ao vivo" |
| Acompanhamento do cliente | `GET` público do pedido (allow-list) | `public-order-tracking.ts#trackingStatus`: com corrida, `DELIVERED → ENTREGUE`, `DISPATCHED → SAIU_PARA_ENTREGA`; a projeção não lê `settledAt`/`returnedAt` | — | — | página pública do pedido | "Entregue" no fato físico, sem esperar recolhimento (U20 verificado por leitura + spec existente `public-order-tracking.spec.ts`) |
| Logística do parceiro | varredura `ChannelLogisticsReporterService` (checkpoint durável) | `arrivedAtOriginBasis`: atribuído ≠ chegou; `transitionFacts` na ordem da escada | comandos no diário do provedor (idempotentes por tipo) | — | iFood (assign/arrivedAtOrigin/goingToDestination/arrivedAtDestination) | rastreio do cliente do parceiro |
| Cancelamento | `POST /delivery/:id/cancel` | `cancelDeliveryWithin` (regra de dinheiro) | `CANCELLED`, `cancelledAt`, `ROUTE_LEG_RESET` | `announce 'cancel'` | corrida (parada sai do encadeamento), retorno | — |

Autoridade por campo: `deliveredAt`/`status DELIVERED` → portal (toque) ou baixa (preserva);
`settledAt` → apenas acerto financeiro da loja (unitário ou Recolher); `returnedAt` → apenas quem
recebe o entregador na loja (unitário ou Recolher); `courierReported*`/`courierDeclared*` → apenas
o portal; `returnDueAt` → servidor, no relato da última parada.

## 2. Requisito → implementação → consumidores → prova

Regra desta tabela: um ID só aparece como "PASS" quando existe um teste executado nesta sessão
que o **cita pelo ID** ou cujo título descreve exatamente o cenário; blocos sem teste nomeado
ficam como "mapeado por bloco" ou "sem prova nomeada". Contagem em 26/09 (após o lote 2): 46
IDs citados por teste (A01–A05, A07, B01–B12, C07, C09, C10, D01, D03, E01–E05, M01, M05, M06,
M13, U01–U03, U05–U11, U13, U14, U18–U20, U23, F01–F03 por título).

| ID | Cenário | Implementação | Consumidores atualizados | Prova | Resultado | Pendência |
| --- | --- | --- | --- | --- | --- | --- |
| A01 | Duas paradas; A entregue pelo portal → A→B ativa sem baixa | `geo-sim.ts` `startsAt`/`completionStamp` | Mapbox/Leaflet (assinatura), doca | `a-perna-seguinte-nasce-do-fato.test.mjs` | PASS | prova em navegador real com Mapbox pendente (sem rede) |
| A02 | A antes/depois do previsto → B reancorada | idem | idem | idem (2 casos + simSpeed) | PASS | — |
| A03 | Três paradas, uma moto | idem | idem | idem | PASS | — |
| A04 | Só Cheguei em A | inalterado (`haltReason arrived`) | — | idem | PASS | — |
| A05 | Última entrega inicia retorno sem acerto | `movementStart` volta por `completionStamp`; doca sem `settledAt` | ActiveRow / RunCard | idem; suíte web | PASS | — |
| A06 | ETA vencido não inventa fatos | `timerReturnSpent` | ActiveRow, i18n | `o-selo-de-eta-nao-vence-cedo`; suíte web | PASS | — |
| A07 | Primeira parada oculta por filtro | `planRuns` lê o instantâneo inteiro | — | idem (A baixada continua origem de B) | PASS | — |
| A08 | F5 / recarga mantém a moto na perna certa | ancoragem no fato persistido (não em estado local) | — | coberto indiretamente por A01–A03 (o cálculo é puro sobre o snapshot) | mapeado por bloco | teste nomeado pendente |
| A09 | Reconexão do tempo real | `delivery-query-invalidation` coalescida; doca diz a idade e oferece reconectar (M13) | doca | `delivery-run-dock.behavior.test.mjs` (M13) | PASS (pela doca) | prova de reconexão do socket em si pendente |
| A10 | Mapbox indisponível → Leaflet com selo, sem refetch escondido | `onMapboxFail` + `rd-map-degraded`; motores como alternativas | RoutesDeliveries | `delivery-map-loading.test.mjs`; gate de navegador (sem token) | PASS | — |
| A11 | GPS fresco substitui a simulação; velho não | `couriersWithLivePosition` (≤3 min); `courier.position` invalida só snapshot+couriers | mapa, ficha | `delivery-query-invalidation.test.mjs` (4); engine lifecycle (GPS não recria o Map) | PASS (parcial) | cenário de troca fresco→simulado sem teste nomeado |
| A12 | Dois tablets / fora de ordem | fatos vêm do servidor; CAS por `version`; realtime por corrida | doca | integração de concorrência do Recolher (B04/B05) | PASS (backend) | dois clientes simultâneos na UI sem teste |
| B01 | Um despacho e um recolhimento; nenhuma baixa por parada | `dispatch` cria `DeliveryRun`; `DeliveryRunService.collect` | snapshot `runs[]`, portal, auditoria, realtime | integração (caminho normal); U03 (nenhum botão por parada) | PASS | — |
| B02 | Sem modal extra de confirmar retorno/valor | resumo pré-calculado (`collect`) e `summaryVersion` | doca | U06 (sem modal) + unit do módulo | PASS | — |
| B03 | Duplo clique/timeout após commit → um recibo | journal `delivery.run.collect`; `recoverCollect` | doca (chave por gesto) | integração (mesma chave → mesmo recibo); U06 (duplo envio morre); U10a | PASS | — |
| B04 | Dois operadores, chaves diferentes | CAS por `version` + `ALREADY_COLLECTED` | doca (`alreadyCollected`) | integração (chave nova → 409) | PASS | — |
| B05 | Concorre com caixa/pagamento | travas conta→entrega→caixa FOR SHARE; releitura sob trava | doca (U07: 409 com valor novo) | integração (pagamento parcial → `SUMMARY_CHANGED`; concorrência) | PASS | — |
| B06 | Tudo pré-pago | sem recebimento em zero; sem exigir caixa | doca (U05: "sem dinheiro em espécie") | unit do módulo e do serviço | PASS | integração dedicada pendente |
| B07 | Fundo de troco 30/70/100/50 | `buildCollectSummary` | — | `delivery-run-collect.spec.ts` | PASS | — |
| B08 | Pagamento parcial/online durante a viagem | saldo relido sob trava | — | integração | PASS | — |
| B09 | Cartão/Pix externo não comprovado | `electronic` separado; intenção não confirmada → `unknown`; portal declara a forma | doca (U08 resolve inline) | unit; portal 227 testes | PASS | — |
| B10 | Diferença real | `DIFFERENCE_UNRESOLVED` sem motivo; receita nunca ajustada; auditoria `delivery.run.difference` | doca (U09) | unit do serviço; U09 | PASS | integração dedicada pendente |
| B11 | Caixa fechado | `200 PENDING`, retorno registrado, zero pagamento, corrida aberta | doca (U11) | integração; U11 | PASS | — |
| B12 | Duas corridas do mesmo motoboy | recolher uma não toca a outra | — | integração | PASS | — |
| C01–C06, C08, C11 | Cadeia produtor→consumidor por evento | inventário da cadeia (§1); realtime por parada e por corrida | todos | leitura + testes de invalidação (4) | mapeado por bloco | sem prova nomeada por ID |
| C07 | Reserva com motoboy na rua → atribuído não é chegou | `arrivedAtOriginBasis`; `DeliveryRun.returnedAt` conta como volta | iFood | unit (8 casos) + integração (COALESCE real) | PASS | validado com parceiro pendente |
| C09 | Worker parado 40 min | checkpoint em `BackgroundJobWatermark`; sem janela fixa | iFood | unit (4) + integração (watermark real) | PASS | — |
| C10 | 300 entregas / 1.200 comandos | paginação por `(updatedAt, id)`, lotes de 200, dedupe pelo diário | iFood | unit (4) + integração (900 comandos, 2+ páginas, escada por pedido) | PASS | — |
| D01 | Token de outra pessoa/filial | portal escopado por tenant/branch/courier; declaração no mesmo CAS | — | `courier-link.integration.spec.ts` (14) | PASS | — |
| D02 | Quem pode recolher | `delivery.deliver` **e** `delivery.return` no guard e na doca | doca (U13) | U13 + inventário de autoridade de rotas | PASS (por U13) | ID não citado no teste |
| D03 | Código correto/errado/limite | inalterado; `CODE_PENDING` bloqueia o recolhimento | — | unit | PASS | — |
| D04 | Evidência/auditoria | `delivery.settled` (`via RUN_COLLECT`), `delivery.run.returned/collected/difference`; registro de decisão redigido | — | unit do serviço; `decision-log.spec.ts` | mapeado por bloco | ID não citado |
| D05 | Privacidade | código da porta não viaja; PII fora do registro de decisão; fixtures sem dados reais | — | `decision-log.spec.ts` (redação `customer*`) | mapeado por bloco | ID não citado |
| E01 | Matriz direcional (mão única); dois pedidos prontos e um entregador → sair agora com os dois | `directional-matrix.ts`, `run-planner.ts`; `ArrivalService.deriveSuggestion` | API `GET /delivery/sinapse/departures`; doca (cartão); KDS (dicas) | `run-planner.spec.ts` (E01) + oráculo; `arrival.integration.spec.ts` (E01 DEPART_NOW) | PASS | ponta a ponta em ASSIST com dados reais na tela pendente |
| E02 | Restrições duras nunca são silenciosas; um pronto e um previsto → esperar, dizendo por quem | violações nomeadas; `WAIT_FOR_READY` com `waitingForStopIds`; `blocking` na dica da cozinha | idem | `run-planner.spec.ts` (E02); `arrival.integration.spec.ts` (E02 + hints) | PASS | idem |
| E03 | Replan preserva o prefixo executado; sem entregador → `NO_COURIER` sem sumir parada | `replanRemaining`; `deriveSuggestion` | idem | `run-planner.spec.ts` (E03); `arrival.integration.spec.ts` (E03) | PASS | idem |
| E04 | Arco ausente não vira custo inventado | `MISSING_ARC`, `dataQuality.missingArcs`; matriz `estimate`/`mixed` declarada | doca mostra a fonte da matriz sempre | `run-planner.spec.ts` (E04); `sinapse-departures.test.mjs` | PASS | matriz do provedor pendente (sem API de matriz) |
| E05 | Registro de decisão redigido, com ação do operador e dedupe | `decision-log.ts`; `ArrivalService` → `AiDecisionLog`; `POST .../decisions/:id/action` | doca ("Preparar despacho" / "Agora não" com motivo) | `decision-log.spec.ts`; `arrival.integration.spec.ts` (E05); `sinapse-departure-card.behavior.test.mjs` | PASS | `outcome` ainda não alimentado |
| E06–E07 | Previsão de preparo e capacidade/qualidade nos modos observar/assistir | `prep-forecast`, `arrival-estimate`, `capacity-evaluator`, `arrival-quality`; modo por `SINAPSE_ARRIVAL_MODE` (OBSERVE registra sem mostrar) | doca (OBSERVE = sem cartão; UNKNOWN = "sem dado") | 83 testes puros; `arrival.integration.spec.ts` (OBSERVE); `sinapse-departures.test.mjs` | PASS (mapeado por bloco) | IDs não citados; perfis de qualidade não cadastrados (sempre UNKNOWN) |
| F01 | Compatibilidade com servidor anterior (sem `runs[]`) | corrida legada por `courierId@dispatchedAt`; sem código nem valor inventado | doca | `delivery-run-dock.behavior.test.mjs` (M01c) | PASS | — |
| F02 | Visual sem regressão | gates de design/a11y/tokens; gate de navegador em 6 viewports (H1) e `/app/delivery` hoje | — | PASS 19 / 68 / OK; navegador PASS | PASS | Mapbox real pendente |
| F03 | Carga (pico/estresse) | fixtures 250/1000 paradas; bench geo-sim e doca | — | `bench/geo-sim.md`, `bench/dock.md` | medido em laboratório | fluidez sob gesto no pico não cumprida (rAF p95 84 ms) |
| U01 | Quatro vistas; "Na rua" e "Recolher" contam corridas com unidade | `delivery-dock-views.ts` | doca | U01 | PASS | — |
| U02 | Cartão é uma moto: cabeçalho, progresso, fase, linha ligada à seleção | `RunCard.tsx`, `RunLine.tsx` | doca/mapa | U02 | PASS | — |
| U03 | Nenhum botão por parada; exceção atrás de "Mais"; Escape devolve o foco | `RunInspector.tsx` | doca | U03 | PASS | — |
| U04 | (sem teste nomeado) | — | — | — | sem prova nomeada | — |
| U05 | Botão diz compromisso e valor do servidor; zero é "sem dinheiro em espécie" | `run-collect.ts#collectCta` | doca | U05 | PASS | — |
| U06 | Um clique, um POST com `If-Match`, `summaryVersion`, chave do gesto; sem modal; duplo envio morre | `run-collect.ts`, `api.deliveryRunCollect` | doca | U06 | PASS | — |
| U07 | 409 `SUMMARY_CHANGED` volta ao mesmo cartão com valor novo e outra chave | idem | doca | U07 | PASS | — |
| U08 | Sem forma de pagamento não há número; resolver inline | `resolutions` no POST | doca | U08 | PASS | — |
| U09 | Registrar diferença pede valor e motivo no mesmo POST | idem | doca | U09 | PASS | — |
| U10 | Timeout → "Confirmando…"; releitura decide; mesma chave na retentativa | `RunCollectUiState uncertain` | doca | U10a/U10b | PASS | — |
| U11 | Caixa fechado: retorno registrado, acerto pendente, "Acertar agora" | `settlementPendingReason` | doca | U11 | PASS | — |
| U12 | (sem teste nomeado) | — | — | — | sem prova nomeada | — |
| U13 | Recolher exige as duas permissões; sem elas o resumo aparece e o botão não nasce | RBAC na doca | doca | U13 | PASS | — |
| U14 | Consulta que falha com dados na tela trava o comando e diz a idade | estados honestos | doca | U14 | PASS | — |
| U15–U17 | (sem teste nomeado) | — | — | — | sem prova nomeada | — |
| U18 | Motoboy entrega A → portal mostra B com foco, sem voltar ao topo | `app.ts`/`render.ts` | portal | `journey-app.test.ts`, `render.test.ts` | PASS | aparelho físico pendente |
| U19 | Portal com rede ruim: rascunho sobrevive; mesma chave na retentativa | `state.ts`, `api.ts` | portal | `state.test.ts`, `api.test.ts` | PASS | — |
| U20 | Cliente vê "Entregue" no fato físico | `public-order-tracking.ts` (inalterado) | página pública | spec existente + leitura | PASS (por leitura) | — |
| U21, U22, U24 | (sem teste nomeado) | — | — | — | sem prova nomeada | — |
| U23 | Setas/Home/End movem o foco; Enter abre o inspetor; Escape fecha; nenhuma tecla comanda | teclado da doca | doca | U23 | PASS | — |
| M01 | Antes do instantâneo "Carregando operação"; falha é a única coisa na doca; servidor anterior → corrida legada | estados honestos | doca | M01a/b/c | PASS | — |
| M02–M04, M07–M12, M14–M16 | Movimento do mapa com orçamento | cadência 8 passos/s e posição 4 Hz; `lite` 250/500 ms; veículo paint-only; câmera só por intenção; `reduced motion`; vidro desligado sob ocupação | mapa | `delivery-map-performance.test.mjs` (14), `delivery-map-camera.test.mjs` (9), `map-quality.test.mjs` (13) | PASS (mapeado por bloco) | IDs não citados nos testes |
| M05/M06 | Com cartão selecionado a ordem congela; novos entram no fim como "N novas" | `anchorOrder` | doca | M05/M06 | PASS | — |
| M13 | Tempo real caído: a doca diz a idade e oferece reconectar, sem esconder a lista | estados honestos | doca | M13 | PASS | — |
| P01 | Baseline de build e suíte | bundle por rota, suíte web | — | `check-web-bundle-budget` (delivery 397,87 / 400 KiB), suíte 3.352 | medido em laboratório | — |
| P02–P40 | Desempenho do mapa e da doca | uma instância; 12 pinos ricos; DP progressiva com cache; qualidade adaptativa; Mapbox sob demanda; assinatura da corrida por hash exato (planRuns frio 41 → 10,5 ms no pico) | mapa/doca | `bench/geo-sim.md`, `bench/dock.md`; H2.1/H2.3/H2.8/H2.9; leaflet lifecycle; `a-assinatura-da-corrida-nao-mente.test.mjs` | medido em laboratório (mapeado por bloco) | IDs não citados; fluidez sob gesto no pico não cumprida (remedido na árvore final: rAF p95 83 ms, 27 long tasks); GPU/Mapbox real pendente |
