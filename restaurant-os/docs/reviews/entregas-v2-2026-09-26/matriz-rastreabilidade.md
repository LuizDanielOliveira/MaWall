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

## 2. Os 130 cenários do roteiro (§25), um por linha

Refeita em 26/09 à noite a partir do texto do roteiro. A versão anterior contava rótulos de teste
como se fossem IDs do roteiro — os testes da doca usam numeração própria (o "U01" da doca prova
"quatro vistas contam corridas"; o U01 do roteiro é "primeira abertura com API lenta") — e
descrevia alguns IDs com o cenário errado (E05 é "plano expirado / duas aceitações"). Aqui a
prova citada é a que demonstra o **resultado exigido**, pelo conteúdo do teste, não pelo rótulo.
Nível: o mais alto alcançado com evidência nesta execução, no vocabulário do roteiro; "(parcial)"
quando a prova cobre só parte do resultado exigido.

Contagem por nível: testado automaticamente: 100; medido em laboratório: 11; integrado: 3; testado automaticamente (parcial): 3; não iniciado: 3; medido em laboratório (parcial): 3; validado visualmente (parcial): 2; validado visualmente: 2; implementado: 2; testado automaticamente (API): 1.

| ID | Cenário e resultado exigido | Prova | Nível | Pendência |
| --- | --- | --- | --- | --- |
| A01 | Duas paradas; A entregue pelo portal → A→B ativa sem baixa, sem F5, sem escrita de dinheiro | `a-perna-seguinte-nasce-do-fato.test.mjs`; `uma-moto-por-corrida.contract.test.mjs`; `reportDelivered` nunca grava `settledAt` (`courier-link.integration.spec.ts`) | testado automaticamente | navegador com Mapbox real (sem rede) |
| A02 | A entregue antes/depois do previsto → próxima perna reancorada ao fato | `a-perna-seguinte-nasce-do-fato.test.mjs` (antes, depois, `simSpeed` 10, fato antes da saída) | testado automaticamente | — |
| A03 | Três paradas → loja→A→B→C→loja, uma moto | `a-perna-seguinte-nasce-do-fato.test.mjs`; `uma-moto-por-corrida.contract.test.mjs` | testado automaticamente | — |
| A04 | Só "Cheguei" em A → espera; não declara entrega nem pula para B | `a-perna-seguinte-nasce-do-fato.test.mjs`; `mapa-obedece-o-relato-do-motoboy.test.mjs` | testado automaticamente | — |
| A05 | Última entrega → retorno estimado sem acerto financeiro | `a-perna-seguinte-nasce-do-fato.test.mjs` (volta só com a corrida inteira concluída, no maior carimbo) | testado automaticamente | — |
| A06 | ETA vencido → não inventa entrega, retorno ou recebimento | `o-selo-de-eta-nao-vence-cedo.contract.test.mjs`; rótulo `timerReturnSpent`; doca sem `settledAt` como presença | testado automaticamente | — |
| A07 | Primeira parada oculta por filtro → corrida e origem da perna seguinte preservadas | `planRuns` lê o instantâneo inteiro — `a-perna-seguinte-nasce-do-fato.test.mjs` | testado automaticamente | — |
| A08 | F5, reconexão, outro tablet → mesmo estado e relógio do servidor | `a-doca-reconstroi-do-servidor.behavior.test.mjs` (A08: mesmo snapshot remontado com o relógio local 7 min adiantado e após `resyncOperationalQueries` — corrida, fase, perna e posição simulada iguais) | testado automaticamente | — |
| A09 | Mapbox indisponível → fallback coerente | `delivery-map-loading.test.mjs`; Leaflet como alternativa medida pelo orçamento; selo "mapa simplificado"; gate de navegador roda sem token | testado automaticamente | — |
| A10 | GPS atual, velho e ausente → rótulos certos, sem moto duplicada nem estimativa como observação | posição ao vivo só ≤3 min (`couriersWithLivePosition`); `a-idade-da-posicao-e-legivel.test.mjs`; `delivery-honest-states-contract.test.mjs`; H2.1 (GPS não recria o mapa) | testado automaticamente | transição fresco→velho→ausente sem teste nomeado único |
| A11 | Dois tablets observando → convergem após a ação do portal | `a-doca-reconstroi-do-servidor.behavior.test.mjs` (A11: dois QueryClients recebem o mesmo `delivery.updated` pelo roteador real e mostram o mesmo estado) | testado automaticamente | — |
| A12 | Respostas/eventos fora de ordem → estado terminal não regride; lacunas recuperadas | `snapshot-monotonic.test.mjs` + `a-doca-reconstroi-do-servidor.behavior.test.mjs` (A12: entregue + réplica atrasada não regride; evento perdido recuperado pelo poll real de 30 s) | testado automaticamente | — |
| B01 | Corrida com valores conhecidos → um despacho e um recolhimento | `delivery-run-collect.integration.spec.ts` (caminho normal); doca: nenhum botão por parada | testado automaticamente | — |
| B02 | Recolhimento normal → sem modal extra | doca: "um clique, um POST com If-Match… sem modal" | testado automaticamente | — |
| B03 | Duplo clique/timeout após commit → um recibo | integração "mesma chave → mesmo recibo, UM recebimento"; doca: releitura pós-timeout | testado automaticamente | — |
| B04 | Dois operadores, chaves diferentes → invariante impede o segundo | integração "chave nova → 409" e "dois recolhimentos concorrentes"; unit "tela velha recebe ALREADY_COLLECTED" | testado automaticamente | — |
| B05 | Recolhimento concorre com caixa/pagamento | integração "pagamento parcial durante a viagem" + concorrência; travas conta→entrega→caixa→ingredientes; `delivery-run-stock-lock.integration.spec.ts` (duas corridas de ingredientes cruzados sem 40P01) | testado automaticamente | — |
| B06 | Todos pré-pagos → nenhum recebimento na porta | unit do módulo e do serviço ("tudo pre-pago nao pede caixa") | testado automaticamente | integração dedicada |
| B07 | Fundo de troco do exemplo → recolher 100, venda 70, fundo 30 | `delivery-run-collect.spec.ts`; integração do caminho normal | testado automaticamente | — |
| B08 | Pagamento parcial/online durante a viagem | integração (esperado menor + `SUMMARY_CHANGED`) | testado automaticamente | — |
| B09 | Cartão/Pix externo não comprovado → não vira dinheiro nem confirmação | pré-pago é o comprovado; `NOT_RECEIVED` sem pagamento inventado (unit + integração "pix online nao confirmado") | testado automaticamente | — |
| B10 | Diferença real → exceção auditada, receita intacta | unit do serviço; integração "contagem curta no caixa fechado" | testado automaticamente | — |
| B11 | Caixa fechado → acerto pendente explícito | integração "caixa fechado: 200 PENDENTE…"; doca "retorno registrado · acerto pendente"; corrida pendente continua no painel | testado automaticamente | — |
| B12 | Duas corridas do mesmo motoboy | integração "duas corridas do mesmo motoboy" | testado automaticamente | — |
| C01 | Balcão/link/iFood → origem, modalidade, financeiro e logística preservados | despacho e baixa mantêm o núcleo existente; `channel-shipping-contract.test.mjs` (base) | integrado | caminhos de canal não reavaliados um a um nesta execução |
| C02 | Agendado futuro → não preparar/despachar antes da janela | despacho: 409 `DELIVERY_SCHEDULED_NOT_DUE` fora da janela da política existente (`o-despacho-respeita-agenda-e-parceiro.spec.ts`); Sinapse: agendado fora do plano (`stops:scheduled:<n>`, unit + integração) | testado automaticamente | — |
| C03 | Pedido ainda na cozinha → não embarcar como pronto; explicar | fila de Saídas mostra "Na cozinha"/"Pronto para sair" do fato (`queue-readiness.test.mjs`, U04 na doca); Sinapse `WAIT_FOR_READY` + selo no KDS | testado automaticamente | o despacho manual continua permitido (decisão do operador), agora com o motivo visível |
| C04 | Endereço alterado após prévia → plano revisado | lat/lng na chave da prévia de rota; prévia velha some e o índice volta à primeira opção (C04 na doca); assinatura da corrida com lat/lng | testado automaticamente | — |
| C05 | Parada cancelada → remanescente e retorno corretos | unit "cancelada nao cobra e nao devolve nada"; geo-sim trata cancelada como concluída para a volta | testado automaticamente | estorno no domínio próprio não reavaliado |
| C06 | Entrega física versus estoque → um efeito, não dois | recolhimento baixa pelo núcleo único; pré-trava global de ingredientes (unit + `delivery-run-stock-lock.integration.spec.ts`: um movimento por item) | testado automaticamente | a baixa unitária não recebeu a pré-trava (follow-up registrado) |
| C07 | Reserva com motoboy na rua → não reportar chegada à origem | `arrivedAtOriginBasis` (unit 8 + integração com `DeliveryRun.returnedAt`) | testado automaticamente | validado com parceiro pendente (sem sandbox) |
| C08 | Entregador externo ativo → sem atribuição conflitante | 409 `DELIVERY_PARTNER_LOGISTICS` em atribuição, troca e despacho (`o-despacho-respeita-agenda-e-parceiro.spec.ts`); Sinapse exclui a entrega do plano e das dicas (mesma regra, `stops:partner-logistics:<n>`) | testado automaticamente | — |
| C09 | Worker parado > 15 min → intenções recuperáveis | checkpoint em `BackgroundJobWatermark` (unit + integração) | testado automaticamente | — |
| C10 | Mais de 200 transições → sem perda por janela | paginação por `(updatedAt, id)` (unit + integração com 900 comandos) | testado automaticamente | — |
| C11 | Parceiro aceitou, resposta perdida → sem contratação duplicada | `integration-provider-command-replay.integration.spec.ts` (base) | integrado | não reexecutado nesta sessão; sem sandbox |
| D01 | Token de outra pessoa/filial/tenant | `courier-link.integration.spec.ts` (14) | testado automaticamente | — |
| D02 | Link revogado e comando offline antigo → rejeitado | `courier-link.guard.spec.ts` (mesmo 404 para revogado/vencido); portal: "Entreguei" offline reenviado após revogação recebe 404, rascunho descartado, nada vai ao link novo (`journey-app.test.ts`, D02) | testado automaticamente | — |
| D03 | Código correto/errado/limite/retry | unit do portal; `CODE_PENDING` bloqueia o recolhimento | testado automaticamente | — |
| D04 | Troca de filial/sessão → nenhum cache anterior | `queryClient.clear()` na troca; a doca remonta por empresa+filial (D04 na doca: nada de A aparece depois de trocar para B) | testado automaticamente | — |
| D05 | Cliente público não vê outros clientes | `public-order-tracking.spec.ts` (treze campos fixos, allow-list) | testado automaticamente | — |
| E01 | Matriz dirigida com mão única | `run-planner.spec.ts` (E01) + oráculo; integração `arrival` (DEPART_NOW) | testado automaticamente | ponta a ponta em ASSIST na tela |
| E02 | Capacidade/prazos/produção → plano viável ou impossibilidade explicada | `run-planner.spec.ts` (E02); integração `arrival` (WAIT_FOR_READY + dicas) | testado automaticamente | — |
| E03 | Prefixo já executado → histórico intacto | `run-planner.spec.ts` (E03) | testado automaticamente | replan não está ligado a um gatilho da doca |
| E04 | Sem dados/roteador/timeout → fallback honesto, operação manual preservada | `run-planner.spec.ts` (E04); `run-planner.budget.spec.ts` (PARTIAL/TIME_BUDGET); OBSERVE não mostra nada; despacho manual intacto | testado automaticamente | — |
| E05 | Plano expirado / duas aceitações simultâneas → sem superalocação | 409 `SINAPSE_PLAN_EXPIRED` e `SINAPSE_STOPS_ALREADY_ACCEPTED` sob trava por filial (unit + integração: duas aceitações simultâneas, só uma passa); painel trata os dois sem erro genérico e só prepara após aceito | testado automaticamente | — |
| E06 | Previsão versus promessa → atraso não some | `promisedDeadlineAt` congelado; `run-planner.spec.ts` (atraso contado contra a promessa); geo-sim: promessa não vence cedo | testado automaticamente | — |
| E07 | Qualidade sem amostra → regra ou indisponível | `arrival-quality.spec.ts` (UNKNOWN sem perfil/amostra; taxa só com amostra mínima); doca: "sem dado" | testado automaticamente | perfis de qualidade não cadastrados (sempre UNKNOWN) |
| F01 | Clientes antigos e novos → contratos compatíveis | doca "servidor anterior (sem runs) — corrida legada, nada inventado"; migrations aditivas; chave `legacy:` | testado automaticamente | ensaio de rollout com dois clientes |
| F02 | Regressão visual e acessibilidade | `check-web-design-contract` 19, `check-web-accessibility-contract` 68, gate de navegador (6 viewports na doca; `/app/delivery` na árvore final) | validado visualmente (parcial) | comparação de capturas antes/depois; leitor de tela real |
| F03 | Carga representativa | `bench/geo-sim.md`, `bench/dock.md` | medido em laboratório | sem GPU/Mapbox; sem 30 min (P05) |
| U01 | Primeira abertura com API lenta → sem zero falso | doca: "antes do instantaneo 'Carregando operacao' — nenhum zero" | testado automaticamente | — |
| U02 | Vazio confirmado versus consulta falha | doca: "sem instantaneo E com falha, o erro e a unica coisa"; `delivery-honest-states-contract.test.mjs` | testado automaticamente | — |
| U03 | Corrida com 2/3 paradas → um card e uma linha; unidade explícita | doca: "quatro vistas… contam corridas com a unidade", "o cartao e uma moto" | testado automaticamente | — |
| U04 | Pronto, cozinha e reserva futura → motivos úteis na fila | `kitchenState`/`kitchenReadyAt`/`scheduledFor` no DTO (`a-cozinha-e-a-agenda-no-painel.spec.ts`); fila de Saídas: "Pronto para sair", "Na cozinha", "Agendado HH:MM", nada por ausência (`queue-readiness.test.mjs`, U04 na doca) | testado automaticamente | — |
| U05 | Despacho com composição conhecida → mesmos pedidos da prévia | fluxo de despacho da base; prévia de rota (`a-lupa-simula-e-nao-cria.contract.test.mjs`) | integrado | não reavaliado contra a corrida nova |
| U06 | Recolhimento normal → um gesto | doca: "um clique, um POST… sem modal" | testado automaticamente | — |
| U07 | Valor muda durante a interação → não confirma versão não mostrada | doca: 409 `SUMMARY_CHANGED`; releitura com outra versão/resumo fecha a chave | testado automaticamente | — |
| U08 | Lista reordena durante pointerdown → clique na mesma corrida | ordem congela com ponteiro, seleção ou inspetor (`useAnchoredOrder`); doca: "a ordem congela" | testado automaticamente | — |
| U09 | Card selecionado recebe atualização → seleção e foco preservados | `key` = id da corrida; doca: ordem ancorada e "N novas" | testado automaticamente | — |
| U10 | Valores/endereços longos → sem corte essencial | dinheiro nunca cortado; nome/endereço em 2 linhas com texto integral em `title` e no inspetor (U10 na doca: endereço de 200 caracteres e R$ 12.345,67) | testado automaticamente | clamp de 2 linhas ainda não visto em navegador real |
| U11 | Seleção mapa↔lista | doca: "linha da corrida ligada a selecao"; `o-clique-no-card-responde.contract.test.mjs` | testado automaticamente | — |
| U12 | Pan manual após acompanhar → câmera não é tomada | `delivery-map-camera.test.mjs` (câmera só por intenção); "never takes the camera during overview updates" | testado automaticamente | — |
| U13 | Inspetor e bottom sheet não escondem CTA; sem modais empilhados | U13 no viewport estreito: folha com foco, doca inerte por baixo, no máximo um modal, foco volta ao "Mais" do mesmo cartão | testado automaticamente | — |
| U14 | Teclado e leitor de tela | doca: setas/Home/End/Enter/Escape; lista textual dos pinos leves com rótulo; gate de acessibilidade 68 | testado automaticamente | leitor de tela real |
| U15 | Temas claro/escuro | `leaflet-map-theme.behavior.test.mjs`; contratos de design | testado automaticamente (parcial) | capturas nos dois temas |
| U16 | Tablet e notebook baixo | gate de navegador em 6 viewports (doca) | validado visualmente | — |
| U17 | Celular, teclado virtual e zoom 200% | gate de navegador inclui celular | validado visualmente (parcial) | zoom 200% e teclado virtual |
| U18 | Motoboy entrega A → portal mostra B | `journey-app.test.ts`, `render.test.ts` | testado automaticamente | aparelho físico |
| U19 | Portal com rede ruim | `state.test.ts`, `api.test.ts` | testado automaticamente | aparelho físico |
| U20 | Cliente vê o fato físico sem esperar dinheiro | `public-order-tracking.ts` não lê `settledAt`/`returnedAt` (leitura + spec) | testado automaticamente | — |
| U21 | KDS/expedição recebem previsão compacta sem reordenar | `kds-departure-hints.test.mjs` (selo; a fila não reordena; hora ilegível não entra) | testado automaticamente | ponta a ponta em ASSIST |
| U22 | Histórico/caixa após recolhimento → mesmo recibo | `GET /delivery/runs/:id/receipt` (unit "o recibo"); pagamentos pelo núcleo único | testado automaticamente (API) | tela financeira do recibo por corrida |
| U23 | Busca local não vira consulta externa | bench da doca: 8 teclas, 0 chamadas fora da allowlist; busca da lupa enquanto digita | medido em laboratório | — |
| U24 | Plano Sinapse expirado/incompleto → condição explícita | `sinapse-departures.test.mjs` (expirado, `expiresAt` ilegível); 409 de plano expirado na aceitação; status PARTIAL/INFEASIBLE e contagens de `missing` exibidos | testado automaticamente | — |
| M01 | Refetch sem mudança → não pisca nem remonta | H2.1 (`map-engine-lifecycle.test.mjs`); cartões com `key` estável | testado automaticamente | — |
| M02 | A antes/depois da previsão → B nasce no fato durante a transição | `a-perna-seguinte-nasce-do-fato.test.mjs` | testado automaticamente | — |
| M03 | Animação interrompida/desativada → comandos corretos | comandos não dependem de `transitionend`; sinais saem em `animationend`/`animationcancel` sem timer (contrato de paridade) | testado automaticamente | — |
| M04 | Última entrega → volta correta, não antes | `a-perna-seguinte-nasce-do-fato.test.mjs` (fora de ordem: nada volta antes de todas) | testado automaticamente | — |
| M05 | Falha do recolhimento → nenhum sucesso falso | doca: timeout, 5xx, releitura que falha ("conferir de novo") | testado automaticamente | — |
| M06 | Sucesso do recolhimento → feedback curto, recibo acessível | doca: recibo acessível; "Ver recibo" só com id do servidor | testado automaticamente | — |
| M07 | Movimento reduzido → mesmas ações sem voo | `delivery-map-camera.test.mjs` (reduced motion nunca anima) | testado automaticamente | — |
| M08 | Troca rápida de seleção → movimento anterior cancelado | `o-mapa-mostra-agora.behavior.test.mjs` e Leaflet real: 5 seleções em rajada, no máximo uma câmera ativa, nada agendado | testado automaticamente | — |
| M09 | GPS recente→velho→novo → sem moto duplicada nem percurso inventado | `o-mapa-mostra-agora.behavior.test.mjs` (um veículo em fresco→velho→novo; nenhuma fonte desenha as posições observadas; defeito do trecho simulado sob o marcador real corrigido no Mapbox) | testado automaticamente | caso "ao vivo + relato no mesmo snapshot" testado só no Mapbox |
| M10 | Aba suspensa e retomada → mostra agora, sem replay | `o-mapa-mostra-agora.behavior.test.mjs` e `o-mapa-leaflet-mostra-agora.behavior.test.mjs` (5 min ocultos: um quadro direto no agora, sem "burst" de chegada escondida — defeito corrigido nos dois motores) | testado automaticamente | — |
| M11 | Card saindo durante interação → sem alvo fantasma | M11 na doca: pointerdown no Recolher, a corrida sai no refetch, pointerup na vizinha não dispara nada | testado automaticamente | — |
| M12 | Inspetor abre/fecha sem resize do canvas por quadro | inspetor sobreposto; contador `resizes` (5 aberturas/fechamentos = 0 resize nos dois motores; uma mudança real = 1) | testado automaticamente | confirmação em navegador real pelo diagnóstico |
| M13 | Dinheiro atualiza → valor final exato, sem intermediários | doca: "o botao diz o compromisso e o valor final do servidor"; valor tabular nunca animado | testado automaticamente | — |
| M14 | Eventos duplicados → efeito não se repete | sinais trocados só na transição; ping só em veículo novo (contrato de paridade) | testado automaticamente | — |
| M15 | Moto e rótulo no motor do mapa → não quebram o wrapper | "mapbox vehicle animation is paint-only" (`delivery-map-performance.test.mjs`) | testado automaticamente | — |
| M16 | Teste visual separado do temporal | gate de navegador (composição) e bench da doca (quadros, long tasks) | medido em laboratório | capturas determinísticas antes/depois |
| P01 | Baseline antes/depois | bench geo-sim (antes/depois da assinatura) e bench da doca (antes/depois do lote 2) | medido em laboratório | — |
| P02 | Pico com pan/zoom e GPS | bench da doca no pico (gestos) | medido em laboratório | **não cumprido**: rAF p95 83 ms; rajada de GPS não incluída |
| P03 | Buscar enquanto o mapa move | bench: 8 teclas durante o roteiro; 0 chamadas externas | medido em laboratório | — |
| P04 | Despachar/recolher com mapa ocupado | `bench/cenario-comandos.md` (pico, mapa parado e em movimento, latência 0/800/3000 ms, 36 toques, 0 falhas): recolher toque→quadro 108–135 ms (mediana), confirmar despacho 85–229 ms, abrir o planejador 113–194 ms; versão/`If-Match` e "em andamento" corretos em todos. Sete causas de renderização corrigidas no caminho (`entregas-memo-estavel.contract.test.mjs`); antes: 250–580 ms no recolher e até 1.270 ms no planejador | medido em laboratório | **não cumprido** no orçamento §23.2: resposta visual p95 ≤ 100 ms não atingida; interação ≤ 200 ms no limite (máximos 203–247 ms). Restante: `busy` das mutações renderiza as linhas no confirmar; vidro (`backdrop-filter`) caro sem GPU |
| P05 | 30 min de operação | — | não iniciado | teste de permanência não executado |
| P06 | 20 montagens/desmontagens | H2.9 (`map-engine-lifecycle.test.mjs`); `leaflet-engine-lifecycle.test.mjs` | testado automaticamente | — |
| P07 | GPS sem mudança de rota | H2.1 (GPS não reescreve rotas) | testado automaticamente | — |
| P08 | Tick do ETA não rerenderiza a página | "the clock subscribes only time-dependent leaves" | testado automaticamente | — |
| P09 | Hover/seleção localizado | fonte de rotas escrita só por plano, seleção ou nível | testado automaticamente | — |
| P10 | Fonte dinâmica limitada e versionada | `routesCollection` por assinatura; `setDataCalls` no diagnóstico | testado automaticamente | — |
| P11 | Mil paradas sintéticas | bench geo-sim estresse (planRuns frio 19,9 ms); `bench/estresse/dock.md` (1.000 entregas, 318 corridas, 3 execuções): doca em 1,5 s, DOM limitado (13,4 mil nós, 127 cartões, 12 marcadores ricos + 988 leves na lista textual), heap 94 MiB estável, 0 erros | medido em laboratório | **não cumprido** no orçamento de bloqueios: parado 23 long tasks/10 s (maior 105 ms), gestos rAF p95 217 ms e maior tarefa 600–720 ms, sem GPU |
| P12 | Rotas com muitos vértices | `geometria-progressiva.test.mjs` | testado automaticamente | — |
| P13 | Simplificação não altera valor/distância | "a simplificacao e do DESENHO" (moto mede a perna cheia) | testado automaticamente | — |
| P14 | Muitos motoboys → um agendador | contrato: dois rAF de sempre; laço por timer | testado automaticamente | — |
| P15 | CPU-bound no planejador | `run-planner.budget.spec.ts` (orçamento e cancelamento) | testado automaticamente | — |
| P16 | Plano obsoleto descartado por versão | `newerDepartures` por `computedAt` no painel (resposta mais velha não substitui a exibida); registro reutilizado devolve o plano gravado | testado automaticamente | — |
| P17 | Rajada de eventos | `delivery-query-invalidation.test.mjs` (coalescência sem perda) | testado automaticamente | — |
| P18 | Snapshot atrasado após evento novo | `snapshot-monotonic.ts`: versão estritamente maior vence por corrida e por entrega; poll que saiu antes do 409 não sobrescreve (P18 na doca) | testado automaticamente | — |
| P19 | Mudança financeira isolada | "a assinatura do plano ignora dinheiro, baixa, conta e versao" | testado automaticamente | — |
| P20 | Troca de tema | H2.1 (tema não recria o mapa) | testado automaticamente | — |
| P21 | Abrir doca/inspetor repetidamente | `bench/cenario-inspetor.md`: 20 ciclos do inspetor + 20 da vista por execução (3 execuções), 20/20 ok, foco devolvido 20/20, 0 erros, sem resize (M12); bench da doca: heap estável em 3 ciclos | medido em laboratório | nós DOM sobem durante os ciclos em 2 de 3 execuções e voltam ao remontar a vista — investigado no A/B/permanência (ver registro) |
| P22 | Sem intenção de câmera | `delivery-map-camera.test.mjs` | testado automaticamente | — |
| P23 | Snapshot leve | bytes medidos por perfil (bench geo-sim); histórico só com `includeReturned` | medido em laboratório | — |
| P24 | Portal envia posição sem recálculo amplo | `courier.position` invalida só snapshot e entregadores | testado automaticamente | — |
| P25 | CDN/tiles/estilo falham | gate de navegador e bench sem tiles; selo de mapa simplificado | validado visualmente | — |
| P26 | Perda/restauração WebGL | H2.8 | testado automaticamente | GPU real |
| P27 | Automático detecta carga sustentada | `map-quality.test.mjs` (histerese, pausa de câmera) | testado automaticamente | — |
| P28 | Modo leve: mesmos comandos, melhora medida | `bench/cenario-qualidade.md` (pico, 3 execuções por modo): 206 comandos habilitados, mesmos rótulos em completo, leve e automático; modo registrado (`lastQuality`) | medido em laboratório | **melhora não demonstrada** neste ambiente: long tasks dos gestos 1.233 ms (leve) × 1.541 ms (completo), rAF p95 ≈ 83–100 ms nos dois — o custo dominante é da doca, não do desenho do mapa |
| P29 | Aba oculta 5 min | `bench/cenario-aba-oculta.md`: aba oculta de verdade 5 min (rAF parado, 2 leituras no período); na volta o instantâneo é relido, primeiro quadro em 37 ms, 0 long tasks nos 5 s, motos direto na posição do relógio (p95 62 px) sem animar o atraso (200 ms → 2 s: p95 0,25 px); `markGap` na visibilidade (teste) | medido em laboratório | — |
| P30 | Histórico de 10 mil registros | bench geo-sim perfil histórico | medido em laboratório | — |
| P31 | Sessão/filial muda | doca remonta por empresa+filial; `queryClient.clear()` na troca (D04 na doca) | testado automaticamente | — |
| P32 | Vários componentes observam a operação | consultas compartilhadas por chave (TanStack Query) | implementado | sem contagem de conexões |
| P33 | Cálculo pesado de distância | geometria em cache; matriz da Sinapse no servidor sem provedor | implementado | sem medição dedicada |
| P34 | Leitura de snapshot em carga | `delivery-snapshot-load.integration.spec.ts`: mesmo número de statements com 10 e 60 entregas (sem N+1); medianas 30,2→47,9 ms (snapshot) e 23→36,7 ms (overview) em Postgres local | medido em laboratório | CPU do servidor sob carga concorrente não medida |
| P35 | Long tasks e frame pacing | bench da doca (long tasks + intervalos de rAF) | medido em laboratório | — |
| P36 | Responsividade versus rede | `bench/cenario-comandos.md`: toque→quadro, "em andamento" e Event Timing separados da conclusão; com latência 0 / 800 / 3000 ms o "em andamento" fica em 63–276 ms sem crescer com a rede, e só a conclusão acompanha (≈ latência + 60–400 ms) | medido em laboratório | a medida de toque→quadro é da página (ouvinte em captura + rAF), não o INP de campo; os valores absolutos herdam o desvio de P04 |
| P37 | Máquina de referência limitada | bench em 4 vCPUs sem GPU, declarado não equivalente | medido em laboratório | validado em aparelho pendente |
| P38 | Bundle/SDK sob demanda | Mapbox e Leaflet sob demanda; catálogo de entregas fora do núcleo e painel do iFood como parte própria; `check-web-bundle-budget` PASS (delivery 398,80, settings 390,03 KiB) | testado automaticamente | — |
| P39 | Telemetria de performance limitada | `map-diagnostics.test.mjs` (buffer limitado, desligado é no-op) | testado automaticamente | overhead não medido |
| P40 | Sem mapa, backend saudável | doca funciona com o mapa ausente (testes montam sem motor); fallback Leaflet | testado automaticamente (parcial) | — |

Invariantes do §25.1 (testes além da tabela): tempo sozinho não movimenta dinheiro (A06, `o-selo-de-eta-nao-vence-cedo`); entrega física não depende de recolhimento (A01, A05); recolhimento não duplica fatos físicos (retorno first-write, `collectedAt` first-write); nenhuma parada pula de tentativa por retry antigo (CAS por versão; D02 parcial); nenhum trajeto observado é inventado em lacuna de GPS (A10/M09 parcial).
