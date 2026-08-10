# Plano do Link Público — cardápio e pedido online por filial

> **Decisão do dono (10/08/2026):** "o link público vamos mudar bastante", e ele
> precisa ser **integrado ao plano de entregas**. Um pedido que entra pelo link
> não pode ser um pedido de segunda classe: ele vira pedido interno, aparece no
> KDS, entra no caixa e vira entrega quando for o caso — pelo mesmo caminho e com
> as mesmas provas dos pedidos do balcão.
>
> Documentos irmãos: [`plano-operacional-delivery-360.md`](plano-operacional-delivery-360.md)
> (o ciclo da entrega), [`plano-delivery-apex.md`](plano-delivery-apex.md) (a
> Central de Rotas) e [`plano-ifood-integracao-completa.md`](plano-ifood-integracao-completa.md)
> (o canal do parceiro). Este plano cobre o **canal próprio**, onde não há comissão.

---

## 1. Estado real, hoje, com evidência

### 1.1 O app público (`apps/menu`)

| Peça | Estado | Evidência (arquivo:linha) |
| --- | --- | --- |
| App separado, Vite + React 19, sem router (regex sobre `/pedir/:slug`) | Existe | `apps/menu/src/App.tsx:51-56`; `apps/menu/package.json` (deps = react, react-dom) |
| Fluxo de 4 passos: cardápio → checkout → endereço → confirmação | Existe | `apps/menu/src/App.tsx:32` (`type Step`) |
| Sacola real (add/replace/remove/desfazer/reconciliar) persistida por slug | Existe | `apps/menu/src/state/cart.ts:58,80-260` |
| Complementos com grupo obrigatório | Existe | `apps/menu/src/components/ProductConfigurator.tsx`, montado em `App.tsx:447-484` |
| Endereço: CEP + pino arrastável sobre imagem estática Mapbox, re-cotação com debounce 420 ms | Existe | `apps/menu/src/screens/AddressStep.tsx:185-201, 521-701` |
| Identidade da sacola (`clientRequestId`) sorteada 1× e trocada só após envio | Existe | `apps/menu/src/App.tsx:121, 259`; `apps/menu/src/api.ts:261-263` |
| Servidor estático próprio com CSP/`frame-ancestors` por cabeçalho HTTP | Existe | `apps/menu/serve.mjs:1-21` |
| **Token de acompanhamento na URL** | **Não existe** | Zero ocorrências de `pushState`/`replaceState` em `apps/menu/src`; "copiar link" copia `window.location.href` (`screens/DoneScreen.tsx:203-209`), que é só `/pedir/:slug` |
| **Jornada além de "aceito"** | **Não existe** | `screens/DoneScreen.tsx:12-17` admite: "esses estados vivem no pedido interno, e o ticket publico nao os acompanha" |
| **Cupom, agendamento, "pedir de novo", conta do cliente** | **Não existem** | `grep coupon\|cupom\|discount\|scheduled` em `apps/menu/src` e `services/api/src/public-store` = vazio |

### 1.2 As rotas anônimas (a superfície de ataque inteira)

Seis rotas, todas sob `PublicStoreGuard` — **não são rotas sem guarda: são rotas
com outro guarda** (`public-store.controller.ts:49-58`). O guard exige
`PUBLIC_STORE_ENABLED === 'true'` (senão 404 indistinguível), resolve o slug,
faz `bindTenant` e `enforceStrictIsolation` (`public-store.guard.ts:40-76`). O
conjunto é comparado inteiro no CI: uma sétima rota deixa o build vermelho até
alguém declarar (`auth/route-authentication-contract.spec.ts:88-101`, `expect(found).toEqual(...)` em `:175`).

| Rota | O que faz | Teto por IP | Teto agregado / outras travas | Evidência |
| --- | --- | --- | --- | --- |
| `GET /public/v1/s/:slug` | Cabeçalho da loja (marca, preparo, aviso, mínimo) | 120/min | — | `public-store.controller.ts:70` |
| `GET /public/v1/s/:slug/menu` | Cardápio projetado por allow-list, com ETag | 120/min | 5 consultas separadas, todas com `tenantId+branchId`, nenhuma com `include` | `public-menu.service.ts:51-70, 81-262`; controller `:117-130` |
| `GET /public/v1/s/:slug/status` | Loja aberta? | 120/min | Hoje = `Shift.count(status:'OPEN')` | `public-store.controller.ts:133-145` |
| `POST /public/v1/s/:slug/quote` | Cotação assinada (HMAC-SHA256, TTL 30 min) | 20/10 min | `publicQuoteHourlyCap` (240/h) reservado **antes** do geocoder | `public-store.controller.ts:177, 218-249`; `delivery-quote.service.ts:17, 472, 480-481` |
| `POST /public/v1/s/:slug/orders` | Grava **intenção**, nunca pedido | 5/10 min | Isca `website` + `MIN_FILL_MS` 3 s; `publicOrderHourlyCap` (503, não 429); teto de troco por pedido e por hora; unique `(tenant,branch,clientRequestId)` | `public-order.service.ts:33, 101-109, 478-535`; `schema.prisma:847` |
| `GET /public/v1/s/:slug/t/:token` | Acompanhamento por token opaco | 60/min | Busca por SHA-256 do token **com `tenantId+branchId` no where**; projeta só `{status,totalCents,placedAt}`; 404 uniforme | `public-store.controller.ts:298-329`; `schema.prisma:766-767` |

Fatos de segurança que **já estão de pé** e que este plano não pode quebrar:

- **Dinheiro nunca vem do corpo.** Preço sai do cardápio (`public-order.service.ts:163-170`), taxa sai do token assinado (`:257-258`), troco é `tendered − total` calculado no servidor (`payment-intent.ts:72`). O DTO não tem um único campo de valor (`dto/create-public-order.dto.ts`).
- **A escrita anônima é uma tabela só.** `PublicOrderTicket` — sem `Order`, sem `KitchenTicket`, sem `Bill`, sem estoque, sem impressão (`public-order.service.ts:74-75`).
- **IP é hash com sal por filial** (LGPD), nunca o endereço (`public-order.service.ts:565-571`).
- **Rate limit é distribuído** (Redis), não por processo (`rate-limit/redis-throttler.storage.ts:140-161`).
- **Retry devolve o mesmo pedido** e rotaciona o hash do token para o token entregue agora (`public-order.service.ts:364-416`).
- **Ticket morre sozinho em 6 h** por job real, com kill switch (`public-order.service.ts:42`; `background-jobs.types.ts:30,141`; `public-order-expiry.service.ts:65`).

### 1.3 Configuração hoje (por filial)

`Branch.publicOrderingEnabled` (default **false**), `Branch.publicStoreLogoUrl`,
`Branch.deliveryConfig`; e em `BranchSettings`: `publicOrderAcceptsPickup/Delivery`,
`publicOrderMin/MaxTotalCents`, `publicOrderMaxItems`, `publicOrderHourlyCap`,
`publicStorePrepMinutesMin/Max`, `publicStoreNotice`, `publicOrderMaxChangeCents`,
`publicOrderChangeHourlyCapCents`, `publicQuoteHourlyCap`, `accentColor`
(`schema.prisma:656-657, 943-972`). Slug é `@unique` **global** e aposentado nunca
é reciclado (`schema.prisma:668-694`), com 308 preservando método e corpo.

---

## 2. A costura com entregas — o ponto que decide este plano

### 2.1 O que JÁ acontece no aceite (e está certo)

O aceite é autenticado, roda com a identidade do **operador**, e materializa
tudo numa transação só (`public-order-inbox.service.ts:110-326`):

```
POST /v1/storefront/orders/:id/accept   (JwtAuthGuard + order.create)
  └─ assertPricesUnchanged   ← reconfere contra o cardápio VIGENTE (:378-412)
  └─ DirectOrderService.create(origin: PUBLIC_LINK, channel do ticket, extraFeeCents)
       ├─ Order + OrderItem            → aparece na Central de Pedidos
       ├─ KitchenTicket por estação    → aparece no KDS (kitchen.service.ts:65-91 não filtra origem)
       ├─ Bill PAYMENT_REQUESTED       → entra no caixa, com linha "Taxa de entrega"
       │                                 (direct-order.service.ts:411-451)
       ├─ baixa de estoque
       └─ callback dentro da MESMA transação:
            ├─ CAS do ticket (status PENDING_REVIEW + expiresAt > now)  (:231-251)
            └─ DeliveryOrder PENDING, se `routable`                     (:280-304)
```

Ou seja: **as quatro pontas já estão ligadas** — pedido interno, KDS, caixa e
Central de Rotas. O plano não precisa inventar a costura; precisa fechar os seis
furos abaixo, que são o que faz o pedido do link se comportar diferente.

### 2.2 Os seis furos da costura (verificados)

| # | Furo | Consequência real | Evidência |
| --- | --- | --- | --- |
| S1 | Ticket de entrega sem coordenada → `routable = false` → pedido nasce **sem corrida**, em silêncio | Comida na cozinha e nada na Central; ninguém descobre até o cliente ligar | `public-order-inbox.service.ts:162-166` |
| S2 | `distanceMeters` congelado ("é o que foi COBRADO") é **sobrescrito por haversine** no primeiro `assign` | A prova do que foi cobrado some; `courierSummary` soma esse campo como km rodado | Congela: `public-order-inbox.service.ts:297-300`. Destrói: `delivery.service.ts:1109` (assign chama optimize) → `:1687-1698` (`distanceMeters: leg.legMeters`, haversine puro) |
| S3 | A promessa do link ("20-40 min") **não vira promessa da entrega** | `promisedDeadlineAt` nunca é escrito; a pontualidade mede o ETA contra ele mesmo | Loja promete: `public-store.controller.ts:96-97`. Coluna e índice existem e ninguém escreve: `schema.prisma:1657-1658,1678`; aviso em `impact-metrics.ts:285` |
| S4 | O cliente **não vê nada** depois de "aceito" | O passo mais ligado para a loja ("já saiu?") não tem resposta na tela | `screens/DoneScreen.tsx:12-17`; `public-store.controller.ts:324-328` projeta 3 campos |
| S5 | Taxa do link usa **rota de rua**; taxa do balcão usa **linha reta** | O mesmo endereço custa dois preços conforme quem digita | Link: `delivery-quote.service.ts:386-403` (`routing.route()` primeiro). Balcão: `delivery.service.ts:1815-1822, 2014-2022` (haversine) |
| S6 | Não há **cancelamento** de entrega em lugar nenhum | Cliente desiste depois do aceite: a corrida fica presa para sempre nos contadores | `DeliveryStatus.CANCELLED` existe (`schema.prisma:1585`) e não tem um escritor em `services/api/src` |

### 2.3 O contrato da costura (regra que este plano fixa)

> **Um pedido do link é um pedido da casa a partir do aceite.** Tudo o que o
> pedido do balcão tem, ele tem: comanda, conta, estoque, corrida, promessa
> congelada, cancelamento e prova. Tudo o que a entrega do balcão registra, ele
> registra — e o número que o cliente pagou nunca é sobrescrito por estimativa.

---

## 3. Regra de porta: como cada rota nova se protege

Toda rota anônima é superfície de ataque. Neste plano, **nenhuma rota pública
nasce sem as seis travas abaixo**, e a ausência de qualquer uma é motivo de
recusa na revisão:

1. `PublicStoreGuard` (slug ativo, tenant vinculado, isolamento estrito) — nunca `@PublicRoute` solto.
2. Entrada declarada em `EXPECTED_PUBLIC_ROUTES` com justificativa em prosa (senão o CI fica vermelho).
3. `@Throttle` explícito, dimensionado pelo **custo** da rota (ler é barato; pedir custa comida; cotar custa dinheiro de terceiro).
4. Teto **agregado por filial** sempre que a rota consumir recurso pago ou produzir efeito operacional — porque CGNAT compartilha IP e um /64 IPv6 é grátis de trocar.
5. Idempotência declarada: escrita anônima colide em `@@unique` e devolve o efeito existente; nunca cria o segundo.
6. Projeção por **allow-list** na resposta e `tenantId+branchId` no `where` — sem `include`, sem `select` implícito.

| Rota | Nova/alterada | Autorização | Teto por IP | Teto agregado | Idempotência | Projeção |
| --- | --- | --- | --- | --- | --- | --- |
| `GET /s/:slug/t/:token` | **Alterada** (§B2) | Posse do token opaco (SHA-256 no banco) | 60/min (mantém) | — | leitura | Allow-list nova e fechada (§B2.3): **sem** nome/telefone do entregador, **sem** endereço, **sem** coordenada, **sem** placa |
| `POST /s/:slug/t/:token/cancel` | **Nova** (§C3) | Posse do token + estado `PENDING_REVIEW` | 5/10 min | reusa `publicOrderHourlyCap` | CAS no status: 2º clique devolve o mesmo resultado | `{status}` e nada mais |
| `POST /s/:slug/quote` | **Alterada** (§D1) | igual hoje | 20/10 min (mantém) | `publicQuoteHourlyCap` **só quando `fulfillment=DELIVERY`** — preview de retirada não pode consumir a cota do geocoder | token HMAC de uso único por pedido | taxa/desconto/total dentro do token assinado |
| `GET /s/:slug/status` | **Alterada** (§C1) | igual hoje | 120/min (mantém) | — | leitura | `{open, reason, nextOpenAt}` — `reason` é enum fechado, nunca texto livre do banco |

**Cupom não ganha rota própria.** Ele entra no `POST /quote` já existente e sai
**dentro do token assinado**, pelo mesmo motivo da taxa: o corpo do pedido não
informa dinheiro. Uma rota `POST /coupon/validate` anônima seria um oráculo de
enumeração de códigos com resposta binária — exatamente o que não se põe no ar.

**"Meus pedidos" não ganha rota por telefone.** O próprio controller já registra
por que (`:290-296`): telefone é indexado e a varredura seria barata. A lista de
pedidos vive no **dispositivo** (§D3), com os tokens que ele já possui.

---

## 4. As frentes

### Bloco A — Costura com entregas

#### A1. Entrega sem coordenada nasce sem corrida, em silêncio

- **Problema.** `routable` exige `channel = DELIVERY` **e** latitude/longitude não nulos (`public-order-inbox.service.ts:162-166`). Ticket sem coordenada é aceito, vira comida e conta, e **não cria `DeliveryOrder`**. Ninguém é avisado. O comentário explica a escolha (não fabricar coordenada) e ela está certa — o que falta é o aviso.
- **Mudança.** (a) O aceite passa a exigir decisão explícita: ou o operador confirma o endereço na hora (reusando o `AddressPicker` que já existe na Central), ou aceita com `deliveryPending = true`; (b) a resposta do aceite devolve `{ deliveryCreated: boolean }` e a caixa de entrada mostra um selo vermelho "sem corrida — resolva na Central"; (c) alerta operacional novo alimentado por pedido `PUBLIC_LINK`+`DELIVERY` sem `DeliveryOrder` há mais de N minutos.
- **Onde.** `services/api/src/public-store/public-order-inbox.service.ts:162-166, 280-304`; `apps/web/src/features/commerce/StorefrontInbox.tsx`; regra nova em `services/api/src/operational-alerts`.
- **Prova.** Caso novo em `public-store.integration.spec.ts`: aceitar ticket `DELIVERY` com `latitude = null` → `deliveryCreated === false` **e** uma linha de alerta criada; e o caso espelho com coordenada → `deliveryCreated === true` com exatamente 1 `DeliveryOrder`.

#### A2. A distância COBRADA é sobrescrita por estimativa de linha reta

- **Problema.** O link congela `distanceMeters` da rota real e o comentário diz "este número é o que foi COBRADO" (`public-order-inbox.service.ts:297-300`). No primeiro `assign`, `optimizeCourierRoute` roda (`delivery.service.ts:1109`) e escreve `distanceMeters = leg.legMeters` — haversine puro (`:1687-1698`). A prova do preço morre no primeiro clique de atribuição, e `courierSummary` soma justamente essa coluna como quilometragem do entregador (`:739-742`).
- **Mudança.** Separar **distância cobrada** de **distância de planejamento**: nova coluna `plannedLegMeters` em `DeliveryOrder`; o otimizador escreve nela e em `routeSeq`/`etaMinutes`, e **nunca** em `distanceMeters`. `distanceMeters` passa a ter um único momento de escrita depois da criação: o despacho, que mede rota real (`:1158-1174`).
- **Onde.** `services/api/prisma/schema.prisma` (model `DeliveryOrder`) + migração; `services/api/src/delivery/delivery.service.ts:1687-1698`; leitura do relatório em `:739-762`.
- **Prova.** Spec de integração: criar entrega pelo link com `distanceMeters = 4200`, atribuir entregador, reler → `distanceMeters === 4200` e `plannedLegMeters != null`. Hoje esse teste falha; é a definição de pronto.

#### A3. A promessa do link vira a promessa da entrega

- **Problema.** A loja promete "20-40 min" na tela (`public-store.controller.ts:96-97`) e nada congela isso. `promisedAt`/`promisedDeadlineAt` existem, têm índice dedicado e **zero escritores** (`schema.prisma:1657-1658,1678`); o cockpit de impacto sempre cai no ETA legado e emite a ressalva (`impact-metrics.ts:285`). Resultado: a pontualidade mede o ETA do despacho contra ele mesmo, e todo minuto perdido na cozinha some da conta.
- **Mudança.** No aceite, gravar `promisedAt = now` e `promisedDeadlineAt = now + prepMinutesMax + etaMinutes da cotação` no `DeliveryOrder` — o mesmo número que o cliente viu, congelado no instante em que a loja assumiu o pedido. Retirada grava a promessa no pedido (janela de retirada). A partir daí, `lateCount`/`onTimeRate` passam a comparar **promessa × entrega**, não ETA × ETA.
- **Onde.** `services/api/src/public-store/public-order-inbox.service.ts:280-304`; `services/api/src/delivery/delivery.service.ts:698-703, 816-820` (o cálculo de atraso) e `:1852-1879` (o criador do balcão, para não deixar duas origens divergindo).
- **Prova.** `delivery-journey.integration.spec.ts`: pedido do link aceito → `promisedDeadlineAt` não nulo; entregar 10 min depois do prazo → `lateCount === 1` mesmo quando o ETA do despacho foi cumprido. E o contador `frozen` de `impact-aggregation.service.ts:164-176` sai de 0%.

#### A4. Um endereço, um preço (paridade link × balcão)

- **Problema.** O storefront cota por **rua** (`delivery-quote.service.ts:386-403`, com `estimated=true` declarado quando o roteador cai); o balcão cota por **linha reta** (`delivery.service.ts:1815-1822, 2014-2022`). O mesmo endereço tem dois preços conforme quem digitou, e o operador não tem como explicar a diferença ao cliente.
- **Mudança.** O balcão passa a usar o **mesmo** `measure()` do storefront (rota real com degradação declarada). Uma função de cotação, dois chamadores. Quando a medição for estimada, a Central mostra o mesmo selo que o link já mostra.
- **Onde.** `services/api/src/delivery/delivery.service.ts:1815-1833, 1988-2032, 1939-1979`, consumindo `services/api/src/public-store/delivery-quote.service.ts:386-403` (extraído para um provedor comum).
- **Prova.** Spec de paridade: para o mesmo par (origem, destino) e a mesma `deliveryConfig`, `POST /public/v1/s/:slug/quote` e `POST /delivery/quote` devolvem `feeCents` idêntico e o mesmo `estimated`.

#### A5. A Central acende sozinha quando o link vira corrida

- **Problema.** `DeliveryService` não emite nenhum evento de tempo real nas transições (nenhuma referência a `RealtimeService` em `src/delivery` fora de mocks), e `DeliveryModule` nem importa `RealtimeModule` (`delivery.module.ts:20-21`). Dois tablets na mesma filial só convergem no próximo `GET /delivery/overview`, que é a consulta mais cara do módulo.
- **Mudança.** `RealtimeModule` no `DeliveryModule` e emissão pós-commit nas quatro transições (`assign`, `dispatch`, `settle`, `confirmReturn`), mais um `delivery.created` no aceite do link. O padrão já existe do lado do storefront (`public-order.service.ts:313-318`).
- **Onde.** `services/api/src/delivery/delivery.module.ts:20-21`; `delivery.service.ts:1100, 1199, 1482, 1632`; consumo em `apps/web/src/components/delivery/RoutesDeliveries.tsx`.
- **Prova.** Teste de socket na suíte de realtime: aceitar pedido de entrega pelo link com um cliente inscrito na filial → evento `delivery.created` recebido em < 1 s, sem `refetch` manual.

---

### Bloco B — O cliente para de ficar no escuro

#### B1. O token entra na URL (o comprovante que sobrevive ao F5)

- **Problema.** O botão "copiar link" copia `window.location.href` (`DoneScreen.tsx:203-209`), que é apenas `/pedir/:slug`. Reabrir esse link mostra o cardápio, não o pedido. O comentário do schema afirma que o token cru vive "na resposta e na URL do cliente" (`schema.prisma:765-766`) — na URL ele não vive: não há um `pushState` em todo `apps/menu/src`. Fechou a aba, o pedido sumiu.
- **Mudança.** Após o 202, `history.replaceState` para `/pedir/:slug/p/:token`; no boot, a regex de rota reconhece o caminho e reidrata a tela de acompanhamento direto do `GET /t/:token`. `Referrer-Policy: origin-when-cross-origin` já está no servidor estático (`serve.mjs`), então o token não vaza no referer de terceiros.
- **Onde.** `apps/menu/src/App.tsx:51-56` (rota), `:207-266` (pós-envio), `apps/menu/src/screens/DoneScreen.tsx:203-209`.
- **Prova.** Teste de navegador pelo gate determinístico (`ros-quality-audit`, rodado por PowerShell): enviar pedido, recarregar a página, ver a tela de acompanhamento com o mesmo status — sem passar pelo cardápio.

#### B2. Jornada real no acompanhamento (a costura vista pelo cliente)

- **Problema.** `stepsFor` só distingue "enviado" de "aceito" e o polling **para** quando sai de `PENDING_REVIEW` (`DoneScreen.tsx:27-43, 82-94`). O dado existe: `PublicOrderTicket.orderId` é preenchido no aceite (`schema.prisma:827`; `public-order-inbox.service.ts:255`) e o pedido anda por KDS e Central.
- **Mudança.** `GET /t/:token` passa a projetar a jornada: `PENDING_REVIEW → ACEITO → EM PREPARO → PRONTO → SAIU PARA ENTREGA → ENTREGUE` (retirada termina em `PRONTO PARA RETIRAR`), derivada de `Order.status`/`KitchenTicket` e de `DeliveryOrder.status`. Junto vão a **janela prometida** (§A3) e, quando despachado, a **rota simulada honesta** — o mesmo núcleo `geo-sim.ts` da Central, com o mesmo selo de que não é GPS.
- **Onde.** `services/api/src/public-store/public-store.controller.ts:298-329`; `apps/menu/src/screens/DoneScreen.tsx:12-43, 82-94`.
- **Segurança (B2.3 — allow-list fechada).** Sai: `journeyStep`, `promisedWindow`, `totalCents`, `placedAt`, `rejectReason`. **Não sai:** nome/telefone/placa do entregador, endereço completo, coordenada do cliente, id interno do pedido, nome do operador. O link circula em grupo de família — a projeção mínima de hoje (`:324-328`) é a linha de base que não pode alargar por conveniência.
- **Prova.** Spec do storefront com asserção **negativa**: `expect(Object.keys(body)).toEqual([...])` — chave a mais quebra o teste. Mais um caso de jornada: aceitar → despachar → baixar, e o `GET /t` acompanha os três degraus.

#### B3. O motivo da recusa chega a quem foi recusado

- **Problema.** Recusar exige motivo (mínimo 3 caracteres) e o motivo é gravado (`public-order-inbox.service.ts:339-352`), mas `GET /t` não o projeta. O cliente fica esperando comida que ninguém vai fazer.
- **Mudança.** `rejectReason` entra na projeção (é texto escrito pelo restaurante **para** o cliente), com sanitização de saída e teto de 280 caracteres — que já é o teto de gravação.
- **Onde.** `public-store.controller.ts:324-328`; `apps/menu/src/screens/DoneScreen.tsx` (COPY de `REJECTED`).
- **Prova.** Spec: recusar com motivo → `GET /t` devolve o motivo; recusar com motivo contendo HTML → resposta sai escapada.

#### B4. Aviso ativo: um clique agora, canal oficial depois

- **Problema.** Nenhum envio de WhatsApp/SMS/e-mail existe em `services/api/src/public-store` (as únicas ocorrências são prosa em comentário). Se a aba fechou, o cliente não descobre nada — nem o aceite, nem a recusa, nem "saiu para entrega".
- **Mudança em duas camadas, honestas sobre a dependência:**
  - **Camada 1 (zero credencial, feita agora):** botão "avisar cliente" na caixa de entrada e na Central que abre `wa.me/<telefone>` com texto pronto **incluindo o link com token** (§B1). É o operador enviando pelo WhatsApp dele; o sistema só monta a mensagem. Hoje não há um único `wa.me` no repositório.
  - **Camada 2 (com credencial, §5):** os mesmos três gatilhos (aceite, recusa, despacho) publicando num `NotificationOutbox` com idempotência por `(ticketId, evento)`, drenado por job — o desenho já usado nos comandos de parceiro (`ProviderCommandJournal`).
- **Onde.** Camada 1: `apps/web/src/features/commerce/StorefrontInbox.tsx` e `apps/web/src/components/delivery/RoutesDeliveries.tsx`. Camada 2: ponto de emissão junto de `public-order-inbox.service.ts:318-323, 368-373`.
- **Prova.** Camada 1: teste de UI conferindo que o `href` contém o telefone normalizado e o token do pedido. Camada 2: spec do outbox — dois aceites do mesmo ticket geram **uma** linha.

---

### Bloco C — A loja decide

#### C1. Horário de funcionamento próprio (desacoplar do turno do PDV)

- **Problema.** `open` é literalmente `Shift.count({status:'OPEN'}) > 0` (`public-order.service.ts:545-554`; `public-store.controller.ts:136-145`), e o comentário assume: "Nao existe modelo de horario de funcionamento no schema". Esqueceu de abrir o turno → o link recusa todo mundo com a loja cheia. Esqueceu de fechar → aceita pedido às 3h.
- **Mudança.** Model novo `BranchOpeningHours` (faixas por dia da semana, fuso da filial — a regionalização já existe) + exceções por data (feriado, folga). `GET /status` passa a devolver `{ open, reason, nextOpenAt }`, com `reason` num enum fechado (`CLOSED_BY_SCHEDULE`, `CLOSED_BY_PAUSE`, `NO_SHIFT`). O turno do PDV continua sendo condição para **aceitar**, mas deixa de ser a definição de "aberto"; e uma pausa manual ("estamos lotados, 40 min") ganha botão.
- **Onde.** `services/api/prisma/schema.prisma` + migração; `services/api/src/public-store/public-order.service.ts:537-554`; `public-store.controller.ts:133-145`; `apps/menu/src/components/StoreIdentity.tsx`.
- **Prova.** Spec com relógio injetado: dentro da faixa → `open: true`; fora → `open:false, reason:'CLOSED_BY_SCHEDULE', nextOpenAt` correto no fuso da filial; e `POST /orders` fora do horário → 409 com a mesma frase da tela.

#### C2. Auto-aceite que realmente aceita

- **Problema.** `publicOrderAutoAccept` é gravado, lido de volta para a tela e **não muda nada no envio**: `PublicOrderService.create` lê 8 campos de `BranchSettings` e esse não está entre eles (`public-order.service.ts:117-129`). Pior que não ter: o gerente liga, o toggle persiste e a fila continua parada. A regra que impede auto-aceite junto com entrega (`storefront-admin.service.ts:273-281`) protege hoje um caminho inexistente.
- **Mudança.** Implementar o auto-aceite **com trava**, chamando o mesmo `PublicOrderInboxService.accept` (nunca um segundo caminho de materialização), sob identidade de sistema auditada:
  - **retirada:** auto-aceite permitido;
  - **entrega:** continua exigindo humano até §A1 estar fechado — sem coordenada confirmada, aceitar sozinho é despachar entregador para o Atlântico;
  - travas duras: dentro do horário (§C1), abaixo do teto de valor, sem troco em espécie acima do teto, respeitando `publicOrderHourlyCap`;
  - qualquer recusa da trava **cai para a fila humana**, nunca rejeita sozinho — recusa automática continua não existindo, de propósito.
- **Onde.** `services/api/src/public-store/public-order.service.ts:283-318` (gancho pós-commit) e `public-order-inbox.service.ts:110`; regra de coerência em `storefront-admin.service.ts:266-281`.
- **Prova.** Spec: com `autoAccept=true` e retirada, `POST /orders` devolve `status: ACCEPTED` e existem `Order`+`Bill`+`KitchenTicket`; com entrega, devolve `PENDING_REVIEW`; fora do horário, `PENDING_REVIEW` com auditoria explicando a trava.

#### C3. Cancelamento — pelo cliente antes, pela loja depois

- **Problema.** Cliente desiste e não tem gesto nenhum: a única saída do ticket é aceite, recusa ou expiração em 6 h. Depois do aceite é pior — `DeliveryStatus.CANCELLED` existe no enum e **não tem escritor em `src`**, então a corrida fica presa em `PENDING`/`ASSIGNED` contando em `stats.pending` e em `awaitingSettlement` para sempre.
- **Mudança.** (a) Rota pública `POST /s/:slug/t/:token/cancel`, válida **só** enquanto `PENDING_REVIEW`, CAS no status, resposta idempotente (§3); (b) cancelamento da entrega no lado autenticado: permissão nova `delivery.cancel`, motivo obrigatório, e regra de dinheiro explícita — conta já paga exige estorno pelo caminho canônico do caixa, e a entrega volta com a mercadoria em vez de exigir recebimento; (c) o cancelamento do pedido interno propaga para a corrida na mesma transação.
- **Onde.** `services/api/src/public-store/public-store.controller.ts` (rota nova, declarada no contrato); `services/api/src/delivery/delivery.service.ts` (ação nova ao lado de `dispatch`/`completeDelivery`), `delivery.controller.ts`, `auth/rbac-catalog.ts:111-143`.
- **Prova.** Specs: cancelar duas vezes → mesmo corpo, uma transição; cancelar depois do aceite → 409 com instrução de ligar para a loja; e no lado interno, entrega cancelada some de `stats.pending` e não aparece em `awaitingSettlement`.

---

### Bloco D — Vender melhor no canal onde não há comissão

#### D1. Cupom e frete grátis acima de X

- **Problema.** O link só sabe cobrar tabela cheia mais taxa por distância. Nenhuma coluna de desconto em `PublicOrderTicket` e nenhum campo no DTO. Toda promoção do canal próprio acontece fora do sistema.
- **Mudança.** Model `Coupon` por filial (código, tipo `PERCENT|FIXED|FREE_SHIPPING`, mínimo, validade, teto de usos totais e por telefone, canais permitidos). O `POST /quote` passa a aceitar `couponCode` e `fulfillment`, e devolve **dentro do token assinado** `{feeCents, discountCents, totalCents}`. `POST /orders` continua sem receber um centavo pelo corpo. Frete grátis acima de X é um cupom automático da filial, aplicado no mesmo cálculo. O desconto vira linha própria na `Bill`, pelo mesmo mecanismo da "Taxa de entrega".
- **Onde.** `schema.prisma` + migração; `services/api/src/public-store/delivery-quote.service.ts` (token e assinatura); `public-order.service.ts:250-269`; `orders/direct-order.service.ts:411-451`; `apps/menu/src/screens/CheckoutScreen.tsx`.
- **Segurança.** Sem oráculo de enumeração: código inválido e código expirado devolvem a **mesma** resposta genérica; o consumo é debitado no **aceite** (com CAS no contador), não na cotação, senão um laço de cotações zera a promoção sem vender nada. Cota por telefone normalizado, além da global.
- **Prova.** Specs: token adulterado (desconto trocado no payload) → 422; cupom usado além do teto → recusa no aceite com a conta certa; 50 cotações do mesmo cupom não movem o contador; a `Bill` fecha com `subtotal + taxa − desconto` batendo com o total do ticket.

#### D2. Pedido agendado

- **Problema.** Não há `scheduledFor` em lugar nenhum do storefront. Quem quer almoço às 12h precisa lembrar de pedir às 11h30.
- **Mudança.** Campo `scheduledFor` no ticket e no DTO, validado contra o horário de funcionamento (§C1) e contra uma janela mínima/máxima por filial. O ticket agendado **não** entra na fila de agora: entra numa aba "agendados" e é promovido para a caixa de entrada `prepMinutes` antes da hora — e o `expiresAt` passa a ser relativo à janela, não fixo em 6 h. O padrão de "não iniciar preparo antes da hora" já existe e é literal na integração de canais (`channel-order-materializer.ts:888-930`): reusar a mesma regra, não inventar uma segunda.
- **Onde.** `dto/create-public-order.dto.ts`; `schema.prisma` (`PublicOrderTicket.scheduledFor`); `public-order-expiry.service.ts` (TTL relativo); job de promoção em `background-jobs`; `apps/web/.../StorefrontInbox.tsx` (aba nova).
- **Prova.** Spec com relógio injetado: ticket agendado para +3 h não aparece em `GET /v1/storefront/orders` agora e aparece na janela; aceitá-lo antes da hora não abre comanda.

#### D3. "Pedir de novo" sem criar conta

- **Problema.** `customerName`/`customerPhone` são colunas de texto sem FK (`schema.prisma:770-771`) e o aceite repassa string para `DirectOrderService` — nada liga a `Customer`, embora o módulo exista. Sem isso não há recorrência, não há CRM, e a base do delivery próprio nunca se forma.
- **Mudança.** Duas metades separadas de propósito:
  - **No dispositivo (anônimo):** `localStorage` guarda os últimos N `{slug, token, resumo}` — a tela "meus pedidos" é local, e "pedir de novo" reconstrói a sacola a partir do `itemsSnapshot` já congelado. Zero rota nova, zero PII nova.
  - **No servidor (autenticado):** o **aceite** faz upsert em `Customer` por `(tenant, branch, telefone normalizado)` e liga o `Order`. O vínculo nasce onde já existe um humano responsável e auditoria — nunca na rota anônima, onde telefone não é verificado.
- **Onde.** `apps/menu/src/state/` (novo store) e `App.tsx`; `services/api/src/public-store/public-order-inbox.service.ts:176-180`.
- **Prova.** Spec: dois pedidos aceitos com o mesmo telefone → um `Customer`, dois `Order` ligados. Teste de navegador: enviar pedido, limpar a sacola, "pedir de novo" reconstrói as mesmas linhas com os mesmos complementos.

---

## 5. O que depende de credencial ou parceiro (não é código)

| Item | Parede | Quem destrava | O que fica pronto do nosso lado antes |
| --- | --- | --- | --- |
| **Pagamento online no checkout** (PIX/cartão) | `PIX_ONLINE` está desligado por **constante literal** no call site (`public-order.service.ts:265-269`), e o motivo é estrutural: o cliente PagSeguro não tem `refund` e `PaymentCharge.billId` é obrigatório enquanto o ticket anônimo não tem conta (`schema.prisma:743-748`; `payment-intent.ts:33-41`). Recusar pedido pago viraria estorno manual no painel do provedor | Dono: contratar provedor com estorno por API (ou aceitar o processo manual por escrito) | Modelar `PaymentCharge` sem `Bill` obrigatório e mover o flag para `BranchSettings` — a UI já tem o lugar (`PaymentSelector.tsx:24-50`) |
| **Notificação automática ao cliente** (WhatsApp/SMS) | Número WhatsApp Business homologado ou gateway de SMS | Dono | Camada 1 do §B4 (wa.me pelo operador) + `NotificationOutbox` com idempotência, drenando para um transporte fake nos specs |
| **Domínio/link curto por loja** | URL pública HTTPS e DNS | Dono/infra | Slug global e 308 de slug aposentado já funcionam (`public-store.guard.ts:55-69`) |
| **Cota de geocoder/roteador** | Mapbox cobra por chamada; Nominatim é 1 req/s por aplicação e o Mapbox v6 proíbe persistir resultado temporário | Dono: Permanent Geocoding pago **ou** Nominatim self-hosted | `publicQuoteHourlyCap` já protege a fatura; o cache continua em memória por processo (`geocoding-provider.ts:38`) até a decisão |

Tudo o mais neste plano (Blocos A, B camadas 1, C e D) é **trabalho puro de
código** — nenhuma linha depende de terceiro.

---

## 6. O que NÃO vai ser feito, e por quê

1. **Conta com senha no storefront.** Criaria uma base de credenciais anônimas para proteger (reset, lockout, vazamento) em troca de zero valor operacional: o token opaco + o dispositivo (§B1, §D3) resolvem "reabrir meu pedido" e "pedir de novo".
2. **Busca de pedido por telefone.** O telefone é enumerável e indexado — o próprio código já registra que a varredura seria barata (`public-store.controller.ts:292-296`). Um formulário "digite seu telefone" é um dump da agenda de clientes da loja.
3. **GPS ao vivo do entregador na tela do cliente.** Não existe app/PWA do entregador, `Courier` não tem vínculo com `User` nem campo de posição, e rastrear pessoa exige política LGPD que não começou. O que vai para a tela é a **simulação honesta** com selo (§B2), o mesmo contrato da Central (`RoutesDeliveries.tsx:62-67`).
4. **Impressão automática garantida no servidor para pedido do link.** O spool de `edge-print` é declaradamente em memória e o módulo não tem controller (`edge-print-spool.service.ts:25-30`; `edge-print.module.ts:5-15`). Prometer impressão sem aba aberta seria vender o que não existe; enquanto isso, o aceite é humano e a impressão sai do gesto dele.
5. **Segundo marketplace ou agregador multi-loja no link.** O slug é por filial em namespace global e resolve o caso; agregador é produto diferente, com curadoria, busca e ranking.
6. **Auto-aceite de entrega.** Fica desligado até §A1 fechar. Aceitar sozinho um endereço sem coordenada confirmada é despachar entregador para lugar nenhum — e a regra de coerência que já existe (`storefront-admin.service.ts:273-281`) passa a proteger um caminho **real**, em vez de um inexistente.
7. **Cardápio próprio do link (preço/foto/descrição separados do interno).** Duas verdades de preço é como o aceite passa a divergir do que o cliente viu; a revalidação (`assertPricesUnchanged`) existe justamente porque há **uma** fonte.

---

## 7. Ordem de execução

| Onda | Frentes | Por que nesta ordem |
| --- | --- | --- |
| **1 — Costura** | A2, A1, A3, A5 | A2 é correção de dado destruído (quanto mais tarde, mais histórico corrompido); A1 é comida sem corrida; A3 destrava a métrica de promessa que o cockpit já espera |
| **2 — Cliente** | B1, B2, B3, B4-camada-1 | Depende de A3 (janela prometida) e A5 (evento); é o que o cliente sente no mesmo dia |
| **3 — Loja** | C1, C2, C3 | C2 exige A1 e C1 fechados; C3 exige a permissão nova e toca dinheiro |
| **4 — Vender** | D1, D3, D2, A4 | Alavanca comercial só depois que a operação está honesta; A4 entra aqui porque muda preço e deve viajar junto com a comunicação de tabela |

**Definição de pronto de cada frente:** o teste descrito na linha "Prova" existe,
falha antes da mudança e passa depois — medido pelo comando, não pelo argumento.
