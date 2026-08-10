# Plano de Entregas — frota própria, link público e canal

```yaml
baseline_sha: b077fa5595cea610ab73679046784b35008a4dc2
baseline_branch: main
escrito_em: 2026-08-10
natureza: plano de execução (nenhuma linha de produto foi alterada ao escrevê-lo)
```

> **De onde este plano parte.** O sistema de entregas está em produção e o ciclo
> operacional inteiro já funciona. Este documento **não** redesenha o módulo: ele
> lista o que falta, na ordem em que o restaurante sente a falta, com o ponto
> exato do código onde cada mudança entra e como cada uma se prova.
>
> Relação com os documentos existentes: [`plano-delivery-apex.md`](./plano-delivery-apex.md)
> e [`plano-operacional-delivery-360.md`](./plano-operacional-delivery-360.md)
> continuam válidos como **arquitetura e princípio**; boa parte do que eles
> pediam já foi executada (a seção 1 mostra quais). Este plano os substitui como
> **fila de trabalho**. A autoridade sobre *estado provado* do programa continua
> sendo [`docs/program/README.md`](program/README.md).

---

## 1. O que já funciona hoje (estado real, com evidência)

| Capacidade | Onde | Evidência de que está de pé |
| --- | --- | --- |
| Ciclo completo `PENDING → ASSIGNED → DISPATCHED → DELIVERED` + retorno | `delivery.service.ts:1039-1652`, `delivery.controller.ts:180-272` | toda transição é `updateMany` com o estado esperado no `WHERE`; o perdedor da corrida recebe 409 `DELIVERY_ALREADY_SETTLED` (`:1507-1528`) |
| Baixa na porta = recebimento + fechamento canônico da conta | `delivery.service.ts:1269-1500` | uma transação: claim atômico → `lockBillForUpdate` → exige caixa aberto → `ExternalPaymentRecord` → `closeBillWithin` (não pula o gatilho de estoque); `Idempotency-Key` com journal permanente |
| Prova em banco real da jornada de entrega | `journey/delivery-journey.integration.spec.ts` (12 casos), `delivery-settlement-concurrency.integration.spec.ts` (3), `delivery-close-hook.integration.spec.ts` (6) | schema descartável `mawall_test_*`; cobre replay da mesma chave, claim único e fechamento de caixa sem resto |
| Roteirização de rua real com trânsito, alternativas e perna de volta | `routing-provider.ts:120-258`, `delivery.service.ts:1148-1174` | Mapbox `driving-traffic` → OSRM → reta; o despacho persiste 12 campos, incluindo `returnDistanceMeters` e `totalTravelMeters` |
| Planejador de rota antes de despachar (3 opções, delta em minutos, preview no mapa) | `RoutesDeliveries.tsx:1368-1497`, `delivery.service.ts:1219-1252` | opções com `role="radio"`, congestionamento traduzido, confirmação explícita; recusa depois do despacho |
| Endereço de verdade: CEP (ViaCEP) + geocoder em cadeia + pino arrastável | `address-search.service.ts:161-276`, `AddressPicker.tsx`, `delivery.service.ts:1793-1810` | Mapbox v6 → Nominatim, precisão declarada por candidato; pino arrastado (10 m) vence o geocoder; busca é `POST` para o endereço não virar query string |
| Zonas e taxa por faixa de distância, com exceção auditável fora do raio | `delivery-zones.ts:34-81`, `delivery.service.ts:1823-1846` | núcleo puro determinístico; fora do raio exige motivo, cobra a faixa mais distante e o motivo viaja no `fulfillmentNote` do pedido |
| Conciliação por entregador (dia, período ou sessão de caixa) | `delivery.service.ts:553-958`, `CourierOperationsModal.tsx:475-862` | recebimentos por método, km ida/volta/total, pendências e `reconciliationDifferenceCents`; insight só com evidência |
| RBAC por ação de entrega | `delivery.controller.ts` + `rbac-catalog.ts:111-143` | 8 chaves separadas (`view/create/assign/dispatch/deliver/return/config.manage/courier.manage`) + `delivery.manage` para logística de terceiros |
| Mapa novo: Mapbox GL v3 Standard, tema claro/escuro, fallback Leaflet | `MapboxDeliveryMap.tsx:105-174,414,628-630`, `RoutesDeliveries.tsx:992` | `lightPreset` trocado sem recriar o mapa; **todos** os efeitos Leaflet abrem com `if (mapboxToken) return;` |
| Simulação honesta do trajeto, server-synced e rotulada | `geo-sim.ts`, `delivery.service.ts:402`, `RoutesDeliveries.tsx:62-67` | posição = tempo decorrido / ETA sobre a rota real; `serverNow` evita skew; o cabeçalho declara que não é GPS |
| Link público ponta a ponta: cardápio → sacola → endereço → envio | `apps/menu`, `public-store.controller.ts:49-58`, `public-order.service.ts:71-336` | 6 rotas públicas listadas nominalmente no contrato de CI (`route-authentication-contract.spec.ts:92-101`), guardadas por `PublicStoreGuard` |
| Pedido anônimo grava **intenção**, nunca pedido | `public-order.service.ts:283-309` | `PublicOrderTicket` com snapshot congelado; quem materializa é o operador autenticado (`public-order-inbox.service.ts:110-326`), reconferindo preço e criando pedido+conta+comanda+entrega numa transação |
| Taxa do link vem de cotação assinada por HMAC, com distância de **rua** | `delivery-quote.service.ts:386-403,472-481` | `measure()` usa `routing.route()` e só cai em haversine marcando `estimated`; token com TTL de 30 min carrega taxa, distância e `withinRange` |
| Anti-abuso em camadas na superfície anônima | `public-order.service.ts:101-109,478-535` | isca + tempo mínimo de preenchimento, tetos por IP diferenciados por custo, teto agregado por filial e teto de troco em espécie; IP só como hash com sal |
| Sob Demanda (entregador do iFood) cotado, chamado, cancelado e rastreado | `channel-shipping.service.ts`, `IfoodDriverModal.tsx` | `ChannelDriverRequest.deliveryOrderId @unique` impede duas corridas; a Central recusa atribuir entregador da casa com corrida viva (`delivery.service.ts:1055-1077`) |
| Logística reversa: entrega da frota própria aparece no app do cliente do iFood | `channel-logistics-reporter.service.ts` | enfileira `REPORT_DRIVER_ASSIGNED/DISPATCHED/ARRIVED` no diário idempotente; sonda de 31/07/2026 confirmou 202 no parceiro |

### 1.1 Quatro coisas que se repetem sobre este módulo e estão erradas

Registradas aqui para ninguém gastar sprint reconstruindo o que existe:

1. **"A taxa nunca usa distância de rua."** Falso no link público: `delivery-quote.service.ts:386-403` cota por rua e só degrada para reta marcando `estimated`. Quem cota por linha reta é o **balcão** — é uma divergência entre dois caminhos, não uma ausência (frente **F3**).
2. **"Não existe lote."** O lote existe como sugestão: `intel.batches` agrupa pendentes num raio de 1500 m (`delivery.service.ts:960-998`) e a tela tem o botão "Atribuir lote" (`RoutesDeliveries.tsx:1178-1206`). O que não existe é lote **persistido** e resultado por item (frente **F6**).
3. **"Não existe página pública de acompanhamento."** Existe: `GET /public/v1/s/:slug/t/:token` + `DoneScreen`. Ela é pobre (projeta só `status`, `totalCents`, `placedAt`) e o token não vive na URL (frente **F2**).
4. **"Nenhuma posição real de entregador chega ao front."** A posição do entregador do **iFood** já chega: `fetchChannelOrderTracking` devolve `latitude/longitude` e `OrderDetailPanel.tsx:1329-1341` a mostra como texto. Falta plotar, não conquistar o dado.

---

## 2. A ordem — pelo que o restaurante sente primeiro

| # | Frente | Quem sente, e com que frequência | Natureza |
| ---: | --- | --- | --- |
| F1 | Cancelar entrega e trocar entregador | operador do balcão, **todo dia** — hoje não há saída no sistema | código |
| F2 | O cliente do link perde o pedido ao fechar a aba | atendente que atende o telefone, **todo dia** | código |
| F3 | Dois preços para o mesmo endereço (balcão × link) | dono, no fechamento; cliente, na hora | código |
| F4 | O otimizador apaga a distância que foi **cobrada** | ninguém percebe — e é justamente esse o problema | código |
| F5 | Promessa inexistente: pontualidade mede ETA contra ETA | dono, quando cobra o entregador errado | código |
| F6 | A Central não deixa operar no pico | operador, **em todo pico** | código |
| F7 | Dois tablets não convergem (nenhum evento em tempo real) | operador com mais de uma tela | código |
| F8 | Despacho cego (sem coordenada / roteirizador caído) | ninguém vê acontecer; a conta chega depois | código |
| F9 | Aceite automático do link é botão que não faz nada | gerente que ligou o toggle | código + decisão |
| F10 | Metade PIX, metade dinheiro na porta | entregador e caixa, semanalmente | código |
| F11 | Pedido do iFood não chega ao caixa | dono, no fechamento | código + decisão |
| F12 | Pedido destravado tarde fica sem estoque e sem rota | cozinha produz, Central não vê | código |
| F13 | Mapa cai junto com a CDN; raio real calculado e jogado fora | operador quando a rede da loja bloqueia | código |
| F14 | Duas consultas de entregador sem escopo de tenant | ninguém — é disciplina e é barato | código |

Tudo acima é **trabalho puro de código**. As paredes externas estão na seção 5 e não bloqueiam nenhuma destas frentes.

---

## 3. Régua de prova comum

Nenhuma frente é considerada feita por inspeção visual. O mínimo que toda frente entrega:

```powershell
pnpm --filter api test:unit          # specs unitários (testRegex *.spec.ts, exclui *.integration.spec.ts)
pnpm test:integration                # exige DATABASE_URL e TEST_DATABASE_SCHEMA=mawall_test_*
pnpm typecheck
pnpm lint:check
pnpm check:tenant-query-scoping      # catraca de escopo por tenant (baseline em scripts/baselines/)
```

Regras que valem para todas as frentes:

- **Spec de integração novo só conta se estiver em `services/api/test/jest-integration.json`** — o `testMatch` é uma lista nominal, arquivo fora dela não roda.
- **Consulta nova sai escopada por `tenantId`/`branchId`.** A baseline registra hoje 12 violações conhecidas em `services/api/src/delivery/delivery.service.ts`; o número pode **cair** (F14), nunca subir.
- **Rota pública nova (se houver) entra em `auth/route-authentication-contract.spec.ts:92-101`** — a comparação é por conjunto inteiro, então esquecer reprova.
- **Texto novo de UI entra nos DOIS catálogos** (`apps/web/src/i18n/locales/pt-BR.ts` e `en-US.ts`); `pnpm check:web:i18n` não aceita regressão.
- **Frente que mexe na tela roda o gate de navegador por PowerShell** (`pnpm check:web:browser`), nunca por Git Bash.
- **Coluna nova no schema** = migration em `services/api/prisma/migrations/<timestamp>_<nome>` + entrada em `database/onda3-schema-preflight.ts` quando a coluna passa a ser lida por produção.

---

## 4. As frentes

### F1 — Entrega presa: cancelar e trocar entregador

**Problema.** `DeliveryStatus.CANCELLED` existe no enum (`schema.prisma:1585`) e **não tem um único escritor** em `src`. `courierId: null` nunca é escrito fora de fixture de teste. E `assign` só aceita entregas em `PENDING`/`ASSIGNED` (`delivery.service.ts:1078-1082`). Consequência prática: cliente desiste, endereço não existe, moto quebra em rota — a entrega fica em `stats.pending` e em `awaitingSettlement` para sempre, e a única saída é a baixa, que **exige receber dinheiro e fechar a conta**. Não existe "entrega que voltou com a mercadoria". Pior: o próprio código do parceiro manda o operador "tirar a atribuição antes de chamar o entregador do iFood" (`channel-shipping.service.ts:1395-1402`) — uma instrução que a API não permite cumprir.

**Mudança.**

1. `cancelDelivery(user, id, { reason })`: `updateMany` condicionado a `status IN (PENDING, ASSIGNED, DISPATCHED)` → `CANCELLED`, gravando `cancelledAt` e `cancelReason` (colunas novas). Recusa se `settledAt != null` (entrega baixada não cancela — estorno é outro caminho e está fora deste plano). Recusa com o mesmo código `DELIVERY_PARTNER_DRIVER_LIVE` quando existe `ChannelDriverRequest` em `REQUESTED/ASSIGNED`: cancela-se a corrida do parceiro primeiro.
2. `unassign`: rota irmã `POST :id/unassign` (não reaproveitar `assign` com nulo — `AssignDeliveryDto` é `@IsNotEmpty`). `updateMany` condicionado a `status IN (ASSIGNED, DISPATCHED)`, gravando `courierId: null`, `assignedAt: null`; se estava `DISPATCHED`, volta para `ASSIGNED` **preservando a geometria já calculada** (origem e destino não mudaram).
3. Nos dois casos, a liberação do entregador reusa exatamente a regra que `confirmReturn` já aplica (`:1613-1630`): só volta a `AVAILABLE` quem não tem outra entrega ativa nem retorno pendente.
4. Permissão nova `delivery.cancel` no catálogo — cancelar é decidir perder venda, não pode herdar de `delivery.deliver`.

**Onde.** `services/api/src/delivery/delivery.service.ts` (métodos novos ao lado de `completeDelivery`), `delivery.controller.ts` (duas rotas), `delivery.dto.ts`, `auth/rbac-catalog.ts:111-143`, `prisma/schema.prisma` (model `DeliveryOrder`) + migration, `apps/web/src/components/delivery/RoutesDeliveries.tsx:1565-1602` (linha pendente) e `:1925-1959` (linha ativa), catálogos i18n.

**Prova.**
- Unit `delivery-cancel.spec.ts`: cancelar `DISPATCHED` devolve o entregador; cancelar entrega já baixada → 409; cancelar sem motivo → 400; cancelar com corrida do parceiro viva → 409 com o código existente.
- Integração (caso novo em `journey/delivery-journey.integration.spec.ts`): a entrega cancelada some de `stats.pending`, some de `awaitingSettlement`, o `Courier` volta a `AVAILABLE` e o fechamento de caixa continua sem resto.
- 403 sem `delivery.cancel` (mesmo padrão dos demais testes de rota do módulo).

---

### F2 — O cliente do link perde o pedido ao fechar a aba

**Problema.** O token de acompanhamento é o **único comprovante** de um cliente sem conta, e ele nunca entra na URL: `DoneScreen.tsx:203-209` copia `window.location.href`, que é `/pedir/:slug`; não há `history.replaceState` em todo `apps/menu/src`; o estado `placed` é `useState` (`App.tsx:90-95`) enquanto a sacola é persistida em `localStorage`. Um F5 apaga o pedido. Além disso, o acompanhamento morre em `ACCEPTED`: `GET /t/:token` projeta apenas `{status, totalCents, placedAt}` (`public-store.controller.ts:311-328`), o polling para quando sai de `PENDING_REVIEW` (`DoneScreen.tsx:82-94`), e o motivo da recusa — que é obrigatório e fica gravado em `rejectReason` — nunca chega a quem foi recusado. O `orderId` do ticket já está preenchido no aceite (`public-order-inbox.service.ts:255`) e a `DeliveryOrder` já está ligada ao `Order`: o dado existe e não é projetado.

**Mudança.**

1. `apps/menu`: após o 202, `history.replaceState` para `/pedir/:slug/p/:token`; no boot, a extração de rota (`App.tsx:51-56`) passa a reconhecer o token e hidratar a tela de acompanhamento direto do `GET /t/:token`. O botão "copiar link" passa a copiar essa URL — que só então vira comprovante de verdade.
2. Backend: a rota de acompanhamento projeta a **jornada**, derivada de `PublicOrderTicket.orderId → Order/KitchenTicket → DeliveryOrder`, num vocabulário público fechado: `RECEBIDO | ACEITO | EM_PREPARO | SAIU_PARA_ENTREGA | ENTREGUE | RECUSADO`, mais a janela prometida (F5) e, quando recusado, o motivo. **Nada de endereço, telefone, nome do entregador ou coordenada** — a razão está escrita no próprio arquivo (`:294-297`: o link circula em grupo de família) e continua valendo.
3. O polling passa a seguir até estado terminal, com intervalo maior (30 s) depois do aceite.
4. A tradução de estado interno → vocabulário público mora num **módulo puro** (`public-store/public-order-tracking.ts`), sem Prisma, para ser testável e para que nenhum campo novo do domínio vaze por acidente numa refatoração futura.

**Onde.** `apps/menu/src/App.tsx:51-56,90-95,207-266`; `apps/menu/src/screens/DoneScreen.tsx:12-17,27-43,82-94,203-209`; `services/api/src/public-store/public-store.controller.ts:298-329`; módulo puro novo.

**Prova.**
- Unit do mapeador: tabela entrada→saída cobrindo pedido de retirada (sem `DeliveryOrder`), entrega despachada, entrega concluída, ticket expirado e ticket recusado.
- Integração em `public-store/public-store.integration.spec.ts` (34 casos hoje): token de outra loja continua devolvendo o **mesmo** 404; resposta de um ticket com entrega `DISPATCHED` **não contém** as chaves `addressLine`, `phone`, `latitude`, `longitude`, `courier` (asserção de ausência, não de valor); ticket recusado devolve o motivo.
- `pnpm check:public-store-isolation` verde; contrato de rotas públicas inalterado.
- Manual: enviar pedido → F5 → o pedido reaparece.

---

### F3 — Dois preços para o mesmo endereço

**Problema.** O link público cota por rua (`delivery-quote.service.ts:386-403`); o balcão cota por linha reta em três lugares — `create` (`delivery.service.ts:1815-1822`), `quote` (`:2014-2022`) e `searchAddress` (`:1958-1967`). O mesmo endereço custa valores diferentes conforme quem digita, e endereço separado por rio, viaduto ou via de mão única sai barato demais no balcão. Não é uma ausência de capacidade: é uma divergência entre dois caminhos que usam a mesma `feeForDistance`.

**Mudança.** Extrair o `measure()` do storefront para um serviço compartilhado (`delivery/delivery-distance.service.ts`) e usá-lo no balcão. Decisão de custo declarada: cotar por rua **apenas o candidato confirmado** (no `quote` e no `create`); a lista de candidatos do `searchAddress` continua em haversine, porque cotar por rua cada candidato multiplica as chamadas ao roteirizador por resultado digitado. O selo `estimated` (já existente no storefront) aparece no `AddressPicker` quando a rota não respondeu — o operador vê que aquele número é aproximado.

**Onde.** Origem: `services/api/src/public-store/delivery-quote.service.ts:386-403`. Destino: `services/api/src/delivery/delivery.service.ts:1812-1833`, `:1988-2032`, `:1939-1979`. Tela: `apps/web/src/components/delivery/AddressPicker.tsx`.

**Prova.** Spec unitário novo `delivery-fee-parity.spec.ts` (sem banco), com `RoutingProvider` stub: (a) rota responde → `estimated: false` e a distância é a da rota; (b) rota degrada para `straight` → `estimated: true` e a distância é a de haversine; (c) **paridade**: o mesmo par (origem, destino) produz a mesma `feeCents` pelos dois caminhos — o teste falha hoje e passa depois.

---

### F4 — O otimizador apaga a distância que foi cobrada

**Problema.** `assign` chama `optimizeCourierRoute` no final (`delivery.service.ts:1109`), e o otimizador grava `distanceMeters = leg.legMeters` — haversine puro — sem nenhuma condição sobre o valor anterior (`:1687-1698`). Só que o link público **congelou** nesse mesmo campo a distância que foi cobrada do cliente, com o comentário explícito de que "este número é o que foi COBRADO" (`public-order-inbox.service.ts:297-300`), vinda de rota real. Ou seja: a prova do que o cliente pagou é destruída na primeira atribuição, em silêncio — e `courierSummary` soma exatamente essa coluna como km de ida (`:739-742`).

**Mudança.** Separar **planejamento** de **cobrança/medição**:

- colunas novas `plannedLegMeters` e `plannedEtaMinutes`, escritas pelo otimizador;
- `distanceMeters` passa a ser imutável depois de preenchido (o despacho continua podendo escrever quando está `null` — é ele quem mede a rota real de ida);
- `courierSummary` soma `distanceMeters ?? plannedLegMeters` e rotula a origem do número no detalhamento.

**Onde.** `prisma/schema.prisma` (model `DeliveryOrder`) + migration; `delivery.service.ts:1687-1698` e `:739-762`; `RoutesDeliveries.tsx` continua exibindo a ordem por `routeSeq` (`:1908`), sem mudança.

**Prova.** Unit: `optimizeCourierRoute` não altera `distanceMeters` já preenchido e escreve `plannedLegMeters` em todas as paradas. Integração (`delivery-journey`): cotar pelo link → aceitar → atribuir → `distanceMeters` continua **idêntico** ao da cotação assinada. O teste falha no código atual.

---

### F5 — A promessa não existe: pontualidade mede ETA contra ETA

**Problema.** `promisedDeadlineAt` tem coluna, tem índice dedicado (`schema.prisma:1658,1678`), é preferida como fonte de verdade por `impact-metrics.ts:487-491` e por `impact-aggregation.service.ts:164-176` — e **não tem escritor**. Varredura em `services/api/src`: só leitura, preflight, specs e migrations. Resultado: 100 % da amostra é sempre "legado" e o próprio código emite a ressalva "prefira `promisedDeadlineAt` imutável". Em paralelo, `courierSummary` calcula atraso como `deliveredAt > dispatchedAt + etaMinutes` (`:698-703`, `:816-820`) e a overview deriva `deadlineAt` do mesmo jeito (`:331-336`): o denominador nasce **no despacho**, então todo o tempo perdido na cozinha e na bancada desaparece da conta — e é esse número que alimenta o insight de "concentração de atrasos" que aponta o dedo para um entregador (`:893`).

**Mudança.**

1. Módulo puro `delivery/delivery-promise.ts` com uma fórmula única: `deadline = agora + preparo máximo da filial + tempo estimado de rota + folga da zona`, devolvendo `promisedAt` e `promisedDeadlineAt`. Sem banco, testável em tabela.
2. Escrever os dois campos **na criação**, nos três criadores: balcão (`delivery.service.ts:1852-1879`), link público (`public-order-inbox.service.ts:280-303`, que já tem `publicStorePrepMinutesMax` em `BranchSettings`) e canal (`channel-order-review.service.ts:541,760,969,2273`, onde `promisedAt` já é gravado e falta a deadline).
3. A promessa é **congelada**: o despacho continua calculando `etaMinutes`, e não reescreve a deadline.
4. `courierSummary` e a overview passam a medir contra `promisedDeadlineAt` quando existe, mantendo o fallback legado e o rótulo honesto que o cockpit de impacto já emite.
5. Barato e opcional na mesma transação: registrar a deadline em `OperationalDeadline` (`schema.prisma:3266`), modelo que a cozinha já usa — assim o monitor existente passa a enxergar entrega **em risco** antes do estouro, em vez de só `delivery_late` depois.

**Onde.** Acima, mais `delivery.service.ts:331-336,698-703,816-820`.

**Prova.**
- Unit da fórmula (inclui o caso "filial sem coordenada": sem tempo de rota, a promessa usa só preparo e é marcada).
- Integração: entrega criada pelos três caminhos nasce com `promisedDeadlineAt != null`; a agregação de impacto passa a reportar `frozen > 0` (hoje é sempre 0) — asserção direta em cima de `impact-aggregation`.
- Regressão de comportamento: entrega despachada 40 min atrasada da cozinha aparece como **atrasada**; hoje aparece pontual.

---

### F6 — A Central não deixa operar no pico

**Problema (cinco cortes na mesma tela).**

1. Sem busca, filtro ou ordenação: as listas saem de dois `filter` por status (`RoutesDeliveries.tsx:934-942`) na ordem que o backend mandou. Achar o pedido do cliente que acabou de ligar é rolar a lista com o olho.
2. Reatribuição só existe na linha **pendente**; a linha ativa (`:1925-1959`) só oferece rota/entregar/retorno. Entregador que furou o turno não tem clique.
3. O dropdown só lista `AVAILABLE` (`:944`): empilhar uma segunda parada em quem já está na rua — o ganho que o otimizador promete — é impossível pela tela.
4. "Atribuir lote" dispara N `mutate` em laço, sem `await`, sem transação e sem erro por item (`:945-948`): se a terceira de cinco falhar, o lote fica meio atribuído e a tela não diz quais entraram.
5. O card de entrega atrasada é texto puro (`:1168-1177`) enquanto o card de lote, menos urgente, tem botão.

**Mudança.** Campo de busca (código, cliente, telefone) + filtro por entregador + ordenação por atraso, tudo em estado local. `<select>` de entregador na linha ativa (a mutation e o endpoint já existem; com F1 o mesmo controle também tira o entregador). O dropdown passa a listar `ON_ROUTE` num grupo separado, com a carga ao lado ("2 ativas" — `activeCount` já vem da overview). `assignBatch` vira `mutateAsync` + `Promise.allSettled` com resumo por item ("3 de 5 atribuídas — 2 falharam: conflito de status"). O card de atraso ganha as ações do card de lote: focar no mapa, reatribuir e cancelar.

**Onde.** `apps/web/src/components/delivery/RoutesDeliveries.tsx:934-948,1162-1209,1268-1324,1565-1602,1816-1959`; catálogos i18n.

**Prova.** `pnpm check:web:i18n` sem regressão; `pnpm check:web:a11y` e `pnpm check:web:design` verdes; `pnpm check:web:browser` (por PowerShell) sem regressão de baseline. Roteiro manual descrito no PR, com 6 passos: achar um pedido por telefone numa lista de 40; reatribuir uma entrega em rota; empilhar parada em entregador `ON_ROUTE`; lote parcial mostrando o resumo; agir a partir do card de atraso; cancelar pela linha ativa.

---

### F7 — Dois tablets não convergem

**Problema.** `DeliveryService` não emite nada em tempo real: nenhuma referência a realtime/gateway/emit em todo o módulo fora de mocks de spec, e `delivery.module.ts:20-21` importa só `Auth`, `Orders` e `Bills`. Duas telas na mesma filial só convergem no próximo `GET /delivery/overview` — a consulta mais cara do módulo (`:205-429`).

**Mudança.** Importar `RealtimeModule` e emitir `delivery.updated` (pós-commit) nas quatro transições — `assign :1100`, `dispatch :1199`, `settle :1482`, `confirmReturn :1632` — mais o cancelar/desatribuir da F1. **O nome do evento não é novo e o front já está pronto**: `channel-order-review.service.ts:2317` e `channel-shipping.service.ts:1282` já emitem `delivery.updated`, e o roteador do cliente invalida as raízes `["delivery"]` e `["channel-shipping"]` para qualquer evento `delivery.*` (`realtime-query-router.ts:143,218-223`). Falta apenas o backend falar.

**Onde.** `services/api/src/delivery/delivery.service.ts` (quatro pontos), `delivery.module.ts:20-21`.

**Prova.** Unit com `RealtimeService` mockado exigindo emissão nas quatro transições e **depois** do commit (mesmo padrão de `integration-sync.service.spec.ts:2239`). Manual: duas abas, atribuir numa e ver a outra mudar sem F5.

---

### F8 — Despacho cego

**Problema (dois).**

*(a) Filial sem coordenada despacha em silêncio.* Em `dispatch`, `routeData` só é preenchido dentro do `if (branch?.latitude != null && ...)` (`delivery.service.ts:1144-1175`); fora dele, o update grava apenas `status` e `dispatchedAt`. A entrega fica sem geometria, sem ETA, sem deadline, fora do cálculo de atrasadas e com `totalTravelMeters` nulo no relatório. Duas rotas do **mesmo arquivo** recusam explicitamente esse caso ("Filial sem coordenadas de origem", `:1232-1234` e `:1664-1666`) — o despacho é a exceção que passa.

*(b) Queda do roteirizador é invisível.* `routes()` encadeia `mapbox ?? osrm ?? [straight]` (`routing-provider.ts:140-145`), então o `throw` de "Nenhuma rota disponível" do dispatch é praticamente inalcançável; `getJson` devolve `null` em `!res.ok` **sem log nenhum** e loga exceção em `logger.debug` (`:260-274`). O próprio cabeçalho do arquivo avisa que um token público usado no servidor toma 403 e que "o sintoma seria taxa de entrega e área de cobertura piorando sem nenhum log". `routeSource` é persistido (`:1162`) e ninguém o consome.

**Mudança.** (a) Recusar o despacho sem coordenada, com a mesma mensagem das rotas vizinhas — despachar sem prazo é o que produz a entrega que ninguém cobra. (b) Subir `!res.ok` para `logger.warn` com status e host, contar quedas por provedor, e criar uma regra em `src/operational-alerts` que dispara quando a fração de despachos com `routeSource='straight'` passa de um limiar na janela.

**Onde.** `services/api/src/delivery/delivery.service.ts:1140-1175`; `services/api/src/delivery/routing-provider.ts:260-274`; `services/api/src/operational-alerts`.

**Prova.** Unit: dispatch sem coordenada → 400 e nenhuma escrita. Unit do provider com `fetch` stub devolvendo 403 → `warn` emitido com o status e contador incrementado. Integração: caso novo em `operational-alerts/alerts-engine.integration.spec.ts` (já listado no `jest-integration.json`) provando que N despachos em `straight` acendem o alerta e que o alerta se auto-resolve quando a fração volta.

---

### F9 — Aceite automático do link é um botão que não faz nada

**Problema.** `publicOrderAutoAccept` é gravado (`storefront-admin.service.ts:335`), lido para a tela (`:108`) e lido para a regra de coerência que proíbe autoaceite junto com entrega (`:266-281`) — e **não tem efeito operacional nenhum**. `PublicOrderService.create` lê 8 campos de `BranchSettings` (`:117-129`) e este não está entre eles; nenhum job aceita ticket sozinho. O gerente liga, o toggle persiste, volta ligado depois do reload, e todo pedido continua esperando um humano. É pior que não ter a opção.

**Mudança.** Uma das duas, executada até o fim — não meio-termo:

- **Ligar:** no pós-commit do ticket, quando `publicOrderAutoAccept === true` **e** o pedido é retirada (a regra já existente recusa a combinação com entrega), chamar o **mesmo** `PublicOrderInboxService.accept` com um ator de sistema explícito e auditado. Não duplicar a lógica do aceite: o aceite é quem reconfere preço contra o cardápio vigente e faz o CAS dentro da transação.
- **Ou remover** o toggle da tela e o campo da resposta de configuração, deixando a coluna morta documentada.

**Onde.** `services/api/src/public-store/public-order.service.ts:283-318`; `public-order-inbox.service.ts:110-326`; `storefront-admin.service.ts:266-281`; `apps/web/src/components/settings/StorefrontPanel.tsx`.

**Prova.** Integração em `public-store.integration.spec.ts`: com toggle ligado e retirada, o ticket sai de `PENDING_REVIEW` sozinho, e `Order`/`Bill`/`KitchenTicket` nascem com `createdBy` de sistema e linha de auditoria; com entrega, continua exigindo humano; preço divergente do cardápio vigente continua **recusando** o autoaceite (não pode ser um caminho mais frouxo que o humano).

**Decisão do dono embutida.** Ligar autoaceite tira o humano do circuito de preço e estoque. A escolha é por filial e é do dono; o código apenas passa a respeitá-la. Enquanto a decisão não vier, a frente entrega a **segunda** opção (remover), porque um toggle que mente é pior que um recurso ausente.

---

### F10 — Metade PIX, metade dinheiro na porta

**Problema.** `CompleteDeliveryDto` tem um `paymentMethod` escalar (`delivery.dto.ts:154-170`) e `settleDelivery` exige que o recebido cubra o saldo **inteiro** (`:1379-1383`), criando exatamente um `ExternalPaymentRecord` (`:1414-1431`). O caso comum "metade no PIX, metade em dinheiro" não tem representação — e a saída de campo é fechar por outro caminho, deixando a entrega inconsistente.

**Mudança.** O DTO passa a aceitar lista de recebimentos `[{ method, amountCents, tenderedCents? }]`, mantendo o campo escalar aceito por compatibilidade (um método = lista de um). `settleDelivery` vira laço **dentro da mesma transação já travada** (claim atômico, conta travada, caixa travado): a soma tem que cobrir o saldo; troco continua só em `CASH` e só sobre a parcela em dinheiro; um `ExternalPaymentRecord` por parcela, todos com o **mesmo** `idempotencyKeyId`.

**Onde.** `services/api/src/delivery/delivery.dto.ts:154-170`; `services/api/src/delivery/delivery.service.ts:1369-1431,1460-1470`.

**Prova.** Casos novos nos dois specs de integração que já existem: soma menor que o saldo → 400 e **nada** gravado; PIX + dinheiro fecha a conta uma vez só e o caixa fecha sem resto; replay com a mesma `Idempotency-Key` devolve a **mesma** baixa com as duas parcelas, sem duplicar pagamento; duas requisições concorrentes continuam produzindo um vencedor e um 409.

---

### F11 — O pedido do iFood não chega ao caixa

**Problema.** Os únicos dois pontos que criam `Bill` em `src` são `direct-order.service.ts:411` e `table-sessions.service.ts:359`. `writeChannelOrder` (`integration-sync.service.ts:3694-3871`) cria `Order`, `OrderItem`, `KitchenTicket` e a linha `ACCEPT_ORDER` do diário — e nada mais. A decisão `mayCreateBilling` é resolvida, exposta na tela e desligável pelo kill switch, mas **não tem um consumidor**: é configuração que o dono liga e que não faz nada. O caixa não vê a venda do iFood como vê a do balcão, da mesa e do link público.

**Mudança.** Sob `decision.mayCreateBilling`, criar a conta na **mesma transação** de `writeChannelOrder`, ao lado do bloco de comandas (`:3799-3840`): pedido prepago no parceiro nasce fechado, com `ExternalPaymentRecord` de origem de canal; pedido a receber nasce `PAYMENT_REQUESTED`. Sem a concessão, o comportamento não muda em nada — o default `MIRROR_ONLY` continua sendo espelho.

**Onde.** `services/api/src/integrations/integration-sync.service.ts:3799-3840`; `integration-authority.ts:180-198`.

**Prova.** Integração: com política sem `ownsBilling`, zero `Bill` criada (asserção de contagem); com `ownsBilling`, exatamente uma `Bill` por pedido e **nenhuma duplicada no replay** do mesmo evento; o relatório de caixa passa a somar a venda de canal no período. Rodar o ciclo de sync duas vezes seguidas não altera as contagens.

**Decisão do dono embutida.** Conceder `ownsBilling` a uma conexão muda o que aparece no fechamento do dia. A matriz já existe e o default é espelho; a frente entrega o consumidor, não a concessão.

---

### F12 — Pedido destravado tarde fica sem estoque e sem rota

**Problema.** Quando o operador corrige o vínculo de produto **depois** que o parceiro já avançou para `RTP`/`DSP`, `materializePendingLinks` (`integration-sync.service.ts:3422-3488`) materializa o pedido já em `SENT` e empurra o id apenas para `materializedSink`; `partnerConfirmedSink` só é alimentado no laço de registros e apenas para `CFM`/`CONFIRMED` (`:3354-3362`, `PARTNER_CONFIRMED_STATUS` em `:2688`). O auto-aceite desiste porque `status !== DRAFT` (`channel-order-review.service.ts:884`) e a varredura de recuperação filtra os mesmos dois status (`:2769`). Resultado: a comanda abre, a cozinha produz, **o estoque não baixa e não existe `DeliveryOrder`** — a entrega não aparece na Central e ninguém descobre até o cliente ligar ou até o inventário fechar errado.

**Mudança.** Quando `writeChannelOrder` materializa já em `SENT`, empurrar o id também para `partnerConfirmedSink` — ou chamar `backfillPartnerConfirmedEffects` diretamente. A função já existe, já é idempotente e já sabe completar estoque pendente (`:2232-2236,2282-2290`) e rota faltante (`:2249-2279`) sem refazer o que existe. Alternativa equivalente: alargar o filtro da varredura para todos os status que `STATUS_MAP` mapeia para `SENT`.

**Onde.** `services/api/src/integrations/integration-sync.service.ts:3403-3409,3422-3488,2761-2797`; `channel-order-review.service.ts:2193-2310`.

**Prova.** Integração em `channel-order-review.integration.spec.ts`: vínculo em `RTP` sem mapeamento → operador mapeia → estoque consumido **uma** vez e `DeliveryOrder` criada **uma** vez; rodar o ciclo duas vezes não duplica nada; o mesmo cenário em `DSP`.

---

### F13 — O mapa cai junto com a CDN; o raio real é calculado e jogado fora

**Problema (dois).**

*(a)* Com token configurado e `api.mapbox.com` inacessível (rede da loja, bloqueio corporativo, CDN fora), `MapboxDeliveryMap` guarda a falha em estado local (`:348`, `:374-383`) e pinta um overlay de erro; o pai escolhe o motor olhando **apenas** para a existência do token (`RoutesDeliveries.tsx:992`). O Leaflet, vendido no cabeçalho do arquivo como "fallback permanente", só entra quando o token é **nulo** — então o operador perde o mapa inteiro no meio do despacho, e a única saída seria remover a variável do servidor. O padrão certo já existe no repositório: `AddressMiniMap.tsx:59-72` recebe `onFail` e cai para o croqui.

*(b)* O isochrone é real, custa cota Mapbox, é servido em `GET /delivery/isochrone` — e busca por "isochrone" em `apps/web/src` retorna **zero**. O operador decide aceitar ou recusar pedido de borda olhando círculos de raio fixo (`MapboxDeliveryMap.tsx:495-505`) que ignoram rio, ponte, viaduto e mão única.

**Mudança.** (a) Adicionar `onFail` à interface de props do mapa e, no pai, cair para o Leaflet quando o filho falhar. (b) Método no cliente (`apps/web/src/lib/api.ts`) + camada opcional "alcance real (10/20/30 min)" desenhada no source/layer que `ensureZoneLayers` já cria (`:838-856`), com selo honesto de indisponível quando o backend responde `available: false` (é o que ele já faz sem token).

**Onde.** `apps/web/src/components/delivery/MapboxDeliveryMap.tsx:49-70,348,374-383,825-828,838-856`; `RoutesDeliveries.tsx:992-1015`; `apps/web/src/lib/api.ts`.

**Prova.** Cenário de CDN bloqueada no gate de navegador (`pnpm check:web:browser`, por PowerShell): com o script do Mapbox bloqueado, o mapa Leaflet aparece e a tela continua operável — hoje não aparece. Para o isochrone: sem token, a camada não é oferecida (o backend já responde `{available:false, geojson:null}`) e a tela não mente sobre cobertura.

---

### F14 — Duas consultas de entregador sem escopo de tenant

**Problema.** `confirmReturn` (`delivery.service.ts:1614-1623`) e `assertCourierWithoutActiveDeliveries` (`:2084-2091`) contam `DeliveryOrder` apenas por `courierId`. Como `courierId` é UUID, a colisão prática é improvável — mas as duas rompem a disciplina que **todas** as outras consultas do arquivo seguem, e a decisão que elas tomam é sobre disponibilidade de pessoas.

**Mudança.** Acrescentar `tenantId`/`branchId` ao `where`. Os chamadores (`updateCourier`, `updateCourierStatus`, `confirmReturn`) já têm o contexto em mãos e já validaram o entregador por `findCourier`, que é escopado.

**Onde.** `services/api/src/delivery/delivery.service.ts:1614-1623,2083-2098`.

**Prova.** `pnpm check:tenant-query-scoping`: a entrada de `services/api/src/delivery/delivery.service.ts` na baseline cai de **12** para **10**. A prova é o número menor no relatório do script — não o `--update-baseline`.

---

## 5. O que depende de gente de fora

Nada aqui bloqueia as 14 frentes acima. Cada linha diz exatamente o que destrava e o que continua sendo feito enquanto isso.

| Parede | Quem decide / fornece | O que exatamente destrava | O que NÃO espera por ela |
| --- | --- | --- | --- |
| **Notificar o cliente** (aceite, recusa com motivo, "saiu para entrega") | provedor de mensageria: número WhatsApp Business homologado ou gateway de SMS | qualquer envio ativo — não há uma linha de envio em `src/public-store` hoje | F2 entrega o comprovante persistente e o motivo da recusa **dentro** do acompanhamento; o ponto de emissão fica pronto ao lado do `realtime.emitToBranch` de accept/reject (`public-order-inbox.service.ts:318-323,368-373`), atrás de flag default-off |
| **Pagamento online no link** (PIX na hora do pedido) | dono + limitação declarada no código: cliente PagSeguro sem `refund` e `PaymentCharge.billId` obrigatório enquanto o ticket anônimo não tem conta (`payment-intent.ts:35-40`, `schema.prisma:743-748`) | cobrança antecipada, fim do troco em espécie e do teto de troco | **nada** — não construir meio caminho de pagamento |
| **Webhook do iFood** | infraestrutura: URL pública HTTPS registrada no Portal + allowlist de IP | tirar o item de prontidão de `ACTION_REQUIRED` | o polling de 1 s (`integration.sync`) continua trazendo todos os pedidos; a porta HMAC já está escrita e testada, apenas nasce desligada |
| **Homologações iFood Order e Logistics** | conta com CNPJ no Portal do Desenvolvedor; Order permite 1 tentativa a cada 4 h; Logistics exige sessão agendada de 45–60 min | operar em produção com o parceiro | todo o código de confirmar/cancelar/despachar/concluir e de logística reversa já existe e é exercitado |
| **Homologação Financial do iFood** | mesma conta CNPJ + formulário próprio | comissão e repasse **reais** | o financeiro do pedido continua declarando `financeSource: 'ESTIMATE'` — honesto, e nunca apresentado como apuração |
| **Primeira chamada completa do Sob Demanda** | janela combinada com o parceiro/loja: o endpoint mobiliza entregador físico de verdade | fechar a última validação (falta exatamente `customer.name`; o resto do corpo já foi exercitado e o parceiro respondeu 400 nominal) | o fluxo cotar → chamar → cancelar → rastrear já está inteiro, com exclusão mútua contra o entregador da casa |
| **Acerto financeiro com o entregador** | **dono**: a regra de remuneração não existe em lugar nenhum — fixo por entrega, por km, por faixa de zona ou % da taxa? | modelar repasse e transformar `courierSummary` em fechamento que **grava** | o relatório já aponta `reconciliationDifferenceCents`; sem a regra, qualquer schema seria chute |
| **Geocoding persistente** | dono: Mapbox Permanent (pago) ou Nominatim self-hosted | cache que sobrevive a restart — hoje são `Map` em memória por processo, e a política do Nominatim é 1 req/s por aplicação | o cache atual (TTL 7 dias, teto 5.000) continua servindo; nenhuma frente acima depende disso |
| **Zonas por polígono** | dono: desenhar as zonas e definir preço por zona | preço por bairro nominal em vez de faixa por distância | F3 corrige a maior parte da injustiça da taxa (rua em vez de reta) por uma fração do trabalho |

---

## 6. O que **não** vai ser feito, e por quê

1. **GPS ao vivo do entregador e app/PWA do entregador.** `Courier` não tem vínculo com `User` nem campo de posição; construir isso é criar identidade, autenticação, dispositivo e política de rastreamento de pessoa (LGPD) — um produto, não uma frente. O que fica no lugar: promessa confiável (F5), simulação rotulada como simulação e prova no fechamento.
2. **Prova de entrega com foto e assinatura.** Depende do item 1. Hoje a baixa é dada por alguém **dentro da loja** (`delivery.deliver`): uma foto tirada ali não prova entrega — prova o balcão. Sem app do entregador, essa "prova" seria pior que nenhuma.
3. **Matriz OSRM `/table` no otimizador multi-parada.** O ganho conhecido (10–25 % de km) só aparece em lote com 3+ paradas, e a premissa de que "é só trocar a fonte" é falsa: `twoOptImprove` e `routeDistanceMeters` (`core-ai/routing/route-optimizer.ts:102-179`) não têm parâmetro de matriz, então muda-se a assinatura do núcleo puro e todos os seus specs. Revisitar quando a busca/telemetria da F6 mostrar com que frequência lotes de 3+ realmente acontecem.
4. **Lote persistido no servidor (`POST /delivery/batches`).** O lote já existe como sugestão + N atribuições. O que dói hoje é ele falhar em silêncio, e isso a F6 resolve. Modelar entidade de lote antes de saber se o operador usa o lote é inventar tabela.
5. **Segundo marketplace (Rappi, 99Food, Uber Eats).** A arquitetura de adapters aceita — os quatro registrados hoje provam isso — mas não há credencial nem sandbox. Escrever adapter sem sandbox é escrever ficção que passa em teste próprio.
6. **Emissão fiscal do pedido de canal.** Só existe `DisabledFiscalEmitter`, sem chamador de produção, e o Nuvem Fiscal está travado em sandbox read-only. Exige certificado digital do CNPJ e adapter homologado.
7. **Spool de impressão no servidor.** A impressão automática do pedido de canal é do navegador (feed `GET /orders/auto-print-candidates`), e o `EdgePrintSpoolService` é em memória **por decisão declarada**. Mover para o servidor exige agente na máquina da loja — hardware e decisão do dono. Enquanto isso, a regra operacional é explícita: a aba da Central fica aberta no tablet do balcão.
8. **Recusa automática de pedido de canal.** Ausente de propósito no código. Recusar sozinho é decidir perder cliente.
9. **Identidade e histórico do cliente do link ("meus pedidos", "pedir de novo").** É plano de CRM, não de entregas, e cria base de dados pessoais que hoje não existe (`customerName`/`customerPhone` são texto solto, sem FK). A F2 devolve o comprovante persistente, que é a maior parte do valor percebido, sem criar essa base.
10. **Cupom, frete grátis acima de X e pedido agendado no link.** Alavancas comerciais: sem política definida pelo dono, não há o que codificar. Pertencem ao plano comercial do storefront.

---

## 7. Dependências reais entre as frentes

São poucas, e nenhuma é de plataforma — todas são de ordem de execução:

- **F1 → F6**: o botão de cancelar/desatribuir na tela só existe depois que a rota existe.
- **F5 → F2**: a janela prometida só aparece no acompanhamento do cliente depois que a promessa é escrita.
- **F5 → relatório**: medir pontualidade contra a promessa exige a promessa escrita antes; até lá, o rótulo honesto de "ETA legado" continua.
- **F3 → F4**: fazer o balcão cotar por rua antes de congelar `distanceMeters` evita congelar um número ruim.
- **F1 e F7** se encostam: as emissões de tempo real das novas transições entram junto com elas, não depois.

Fora dessas cinco arestas, as frentes são independentes e podem ser abertas em qualquer ordem por qualquer pessoa que clone o repositório amanhã.
