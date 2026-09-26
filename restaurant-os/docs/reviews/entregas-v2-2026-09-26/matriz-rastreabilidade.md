# Entregas V2 — matriz de rastreabilidade

## 1. Cadeia real (produtores e consumidores) na base `6dfcae92`

| Etapa | Entrada | Decisão | Escrita | Propagação | Consumo | Exibição |
| --- | --- | --- | --- | --- | --- | --- |
| Despacho | `POST /delivery/:id/dispatch` (`delivery.dispatch`) | `DeliveryService.dispatch`: corrida = ASSIGNED do entregador em `routeSeq`; roteirizador por perna; volta só na última | `DeliveryOrder` (status DISPATCHED, `dispatchedAt` igual em todas, `routeGeometry` = perna, `returnGeometry`/`returnRouteDurationSec` só na última, `etaMinutes` cumulativo); `Courier.status = ON_ROUTE`; auditoria por parada | `delivery.updated` (`announce 'dispatch'`) na sala da filial/permissão | `map-snapshot`, `overview`, `summary`, portal (`readRun`), tracking público, logistics reporter (iFood) | mapa (uma moto por corrida), doca (pilha da corrida), portal (paradas em ordem) |
| Entrega física | `POST /run/:token/stops/:id/delivered` (guard do link) | `CourierLinkService.reportDelivered`: código da porta; CAS `DISPATCHED && courierReportedDeliveredAt null` | `status DELIVERED`, `deliveredAt`, `arrivedAt ?? now`, `courierReportedDeliveredAt`, `version++`; `returnDueAt` na última parada; **nunca `settledAt`** | `announceCourierReport` → `delivery.updated` | mapa/doca (`completionStamp`), portal (`canDeliver=false`, próxima parada), tracking (`ENTREGUE`), stats (`awaitingSettlement`) | moto avança para a perna seguinte a partir do fato (Inc. 2) |
| Baixa (legado) | `POST /delivery/:id/deliver` (`delivery.deliver`, journal `delivery.complete`) | `settleDelivery`: locks conta→entrega→caixa; CAS `settledAt null`; pagamento por parcela; `closeBillWithin`; estoque/conclusão do pedido da loja | `settledAt`, `paymentStatus`, `amountReceivedCents`, `changeCents`, `settlementPaymentId`; `ExternalPaymentRecord`; `Bill` fechada | `announce 'settle'` | caixa, relatórios, portal (`settled`), doca | botão "Entregar" por parada — a ser substituído pelo Recolher por corrida (Inc. 3/5) |
| Retorno (legado) | `POST /delivery/:id/return` (`delivery.return`) | `confirmReturn`: exige `DELIVERED && settledAt`; CAS por `version` | `returnedAt`, `returnDistanceMeters`, `totalTravelMeters`; `releaseCourierIfIdle` | `announce 'return'` | disponibilidade do entregador, histórico, remuneração | botão "Confirmar retorno" por parada — a ser substituído (Inc. 3/5) |
| Relato "Voltei" | `POST /run/:token/return` | `reportReturn`: recusa com parada sem "Entreguei" (409) | `courierReportedReturnAt` em todas as pendentes | `announceCourierReport` | doca (`courierReportState`), portal | "motoboy disse que voltou" |
| Posição | `POST /run/:token/position` | `reportPosition` | `CourierRunToken.lastLatitude/Longitude/PositionAt` | `courier.position` (na base o roteador do painel **não** reconhecia o evento: a posição só entrava no poll de 30 s; desde 26/09 invalida só `map-snapshot` + `couriers`, coalescido em 250 ms) | mapa (marcador ao vivo substitui a simulação quando fresca, ≤3 min), ficha do entregador | anel "ao vivo" |
| Acompanhamento do cliente | `GET` público do pedido (allow-list) | `public-order-tracking.ts#trackingStatus`: com corrida, `DELIVERED → ENTREGUE`, `DISPATCHED → SAIU_PARA_ENTREGA`; a projeção não lê `settledAt`/`returnedAt` (não fazem parte da entrada) | — | — | página pública do pedido | "Entregue" no fato físico, sem esperar recolhimento (U20 verificado por leitura + spec existente `public-order-tracking.spec.ts`) |
| Cancelamento | `POST /delivery/:id/cancel` | `cancelDeliveryWithin` (regra de dinheiro) | `CANCELLED`, `cancelledAt`, `ROUTE_LEG_RESET` | `announce 'cancel'` | corrida (parada sai do encadeamento), retorno | — |

Autoridade por campo: `deliveredAt`/`status DELIVERED` → portal (toque) ou baixa (preserva);
`settledAt` → apenas acerto financeiro da loja; `returnedAt` → apenas quem recebe o entregador na
loja; `courierReported*` → apenas o portal; `returnDueAt` → servidor, no relato da última parada.

## 2. Requisito → implementação → consumidores → prova

| ID | Cenário | Implementação | Consumidores atualizados | Prova | Resultado | Pendência |
| --- | --- | --- | --- | --- | --- | --- |
| A01 | Duas paradas; A entregue pelo portal → A→B ativa sem baixa | `geo-sim.ts` `startsAt`/`completionStamp` | Mapbox/Leaflet (assinatura), doca | `a-perna-seguinte-nasce-do-fato.test.mjs` | PASS | prova em navegador real pendente |
| A02 | A antes/depois do previsto → B reancorada | idem | idem | idem (2 casos + simSpeed) | PASS | — |
| A03 | Três paradas, uma moto | idem | idem | idem | PASS | — |
| A04 | Só Cheguei em A | inalterado (`haltReason arrived`) | — | idem | PASS | — |
| A05 | Última entrega inicia retorno sem acerto | `movementStart` volta por `completionStamp`; doca sem `settledAt` | ActiveRow | idem; suíte web | PASS | — |
| A06 | ETA vencido não inventa fatos | `timerReturnSpent` | ActiveRow, i18n | `o-selo-de-eta-nao-vence-cedo`; suíte web | PASS | — |
| A07 | Primeira parada oculta por filtro | `planRuns` lê o instantâneo inteiro | — | idem (A baixada continua origem de B) | PASS | — |
| A08–A12 | F5/reconexão/Mapbox indisponível/GPS/dois tablets/fora de ordem | a implementar | — | — | não iniciado | — |
| B01–B12 | Recolher | a implementar (Inc. 3/5) | — | — | não iniciado | — |
| C01–C11 | Cadeia/integrações | a implementar | — | — | não iniciado | — |
| D01–D05 | Permissões/privacidade | a implementar | — | — | não iniciado | — |
| E01–E07 | Sinapse | a implementar | — | — | não iniciado | — |
| F01–F03 | Compatibilidade/visual/carga | a implementar | — | — | não iniciado | — |
| U01–U24 | UX | a implementar | — | — | não iniciado | — |
| M01–M16 | Movimento | a implementar | — | — | não iniciado | — |
| P01–P40 | Desempenho | P01 parcial (baseline) | — | build + suíte web | parcial | fluidez real pendente |
