## Leitura feita

`delivery.service.ts` (1745 linhas), `delivery-zones.ts`, `routing-provider.ts`, `geocoding-provider.ts`, `delivery.controller.ts`, `RoutesDeliveries.tsx`, `MapboxDeliveryMap.tsx`, `NewDeliveryModal.tsx`, todo o `public-store/`, `apps/menu/`, `direct-order.service.ts`, o gate de isolamento, o contrato de rotas públicas e o schema.

Antes do desenho, três fatos que mudam tudo:

**A taxa de entrega hoje é calculada em linha reta.** `delivery.service.ts:1508` (create) e `:1633` (quote) usam `haversineMeters`. A rota de rua só aparece no despacho, em `delivery.service.ts:1048`. O restaurante cobra por 2,1 km e o entregador roda 3,4 km. Não é um detalhe do link — é um erro que já existe e que o link vai multiplicar.

**`PublicOrderTicket` já tem as colunas de entrega e ninguém as preenche.** `schema.prisma:659-665`: `addressLabel`, `addressNumber`, `addressComplement`, `latitude`, `longitude`, `distanceMeters`, `deliveryFeeCents`. Quem escreveu o modelo previu esta frente. Falta o resto.

**Duas armadilhas de uma linha cada.** `public-order.service.ts:163` grava `channel: OrderChannel.TAKEAWAY` fixo, e `public-order-inbox.service.ts:104` aceita com `channel: 'TAKEAWAY'` fixo. Se a entrega for adicionada sem tocar nesses dois pontos, **todo pedido de entrega do link vira retirada** — o cliente espera em casa e o pedido está no balcão. E `publicOrderAcceptsDelivery` (`schema.prisma:791`) existe, está no preflight, e não é lido por nenhum código: o `create` só consulta `publicOrderAcceptsPickup` (`public-order.service.ts:96`).

---

# 1. A captura do endereço

## Restrição que decide o desenho

`apps/menu` tem 66,9 KB gz, sem router e sem i18next. Mapbox GL JS são ~200 KB gz. **Mapa interativo no checkout público está fora de questão** — triplicaria o bundle de uma página que precisa abrir em 3G com o cliente com fome.

A saída: **Static Images API renderizada como um `<img>` só**, e o "ajustar pino" implementado como arrasto da imagem sob uma mira fixa, com a conversão pixel→lat/lng em Web Mercator (~20 linhas puras, zero dependência). Precisão de rooftop, custo de bundle ~0.

## Ordem dos campos

O primeiro toque não é um campo, é uma escolha:

```
[ Retirar na loja ]  [ Receber em casa ]     ← segmentado, ANTES do carrinho fechar
```

Isso vem primeiro porque muda o total, muda o formulário e muda a resposta a "vocês entregam aqui?". Hoje `CheckoutScreen.tsx:118-133` já mostra a linha de taxa mesmo zerada ("a ausência dela faz o cliente desconfiar") — o mesmo raciocínio: a escolha explícita evita a surpresa.

Se "Receber em casa", os campos, nesta ordem:

| # | Campo | Teclado / autocomplete | Obrigatório | Por quê nesta posição |
|---|---|---|---|---|
| 1 | **CEP** — 8 dígitos | `inputMode=numeric`, `autocomplete="postal-code"` | sim | 8 toques respondem "atende meu bairro?" antes de qualquer outra coisa. É o campo mais barato e o mais informativo. |
| 2 | *(auto)* Rua, bairro, cidade | preenchido, editável | — | Volta do CEP. Editável porque CEP único de logradouro grande erra. |
| 3 | **Número** | `inputMode=numeric` | sim | **Campo separado, nunca dentro da rua.** Geocoder interpola número: "Rua X, 1400" numa rua que vai até 900 cai no meio do quarteirão. Separado, dá para validar e dá para exibir na comanda em destaque. |
| 4 | **Complemento** — apto, bloco, portão | texto | não | Não vai para o geocoder. Vai para o entregador. |
| 5 | **Ponto de referência** | texto, 140 ch | não | "portão verde, ao lado da farmácia". É o que salva a entrega quando o GPS erra 40 m. Hoje não existe coluna para isso em `DeliveryOrder`. |
| 6 | **Confirmação do pino** (seção 2) | — | condicional | Ver regra de obrigatoriedade abaixo. |
| 7 | Telefone, nome | como hoje, `CheckoutScreen.tsx:139-161` | sim | Depois do endereço: quem descobre que está fora da área não deve ter digitado nome e telefone à toa. |
| 8 | Pagamento + troco | — | sim | Outra frente. |

Sem "estado" e sem "país": o geocoder já está travado em `br` (`geocoding-provider.ts:26`) e o CEP resolve UF.

## GPS

**Nunca no carregamento.** Prompt de permissão sem gesto do usuário é recusado por reflexo, e a recusa no navegador é *pegajosa*: negou uma vez, o segundo toque não abre prompt nenhum, falha em silêncio. Uma decisão errada aqui queima a permissão para sempre naquele dispositivo.

O botão aparece **acima do campo de CEP**, como atalho:

```
📍 Usar minha localização        ← opcional, sempre
────────── ou ──────────
CEP  [ _____-___ ]
```

Fluxo de negação, em ordem:

1. Recusou → **não repergunta**. O botão vira secundário e o foco vai para o CEP. Grava `sessionStorage` para não reinsistir na volta.
2. `PERMISSION_DENIED` no segundo toque (bloqueio pegajoso) → texto honesto: *"Seu navegador bloqueou a localização para este site. Preencha o CEP — funciona igual."* Não ensinar a mexer em configuração; o cliente está com fome.
3. `POSITION_UNAVAILABLE` / `TIMEOUT` (7 s) → cai no CEP sem drama.
4. Aceitou, mas `coords.accuracy > 100 m` (torre de celular, não GPS) → **usa como centro do mapa, não como endereço**. Precisão de 800 m colocaria o pino na quadra errada com toda a confiança do mundo.

O reverse-geocode da posição roda **no servidor** (seção 7), nunca no navegador contra a Mapbox.

---

# 2. Confirmação visual do ponto

## Quando é obrigatória

Esta é a regra mais valiosa do documento inteiro, porque direciona o atrito exatamente onde a entrega vai dar errado:

| Qualidade do geocode | Passo do pino |
|---|---|
| `rooftop` / `parcel` (ponto do imóvel) | Mostra o mapa, botão "Confirmar" já habilitado. 1 toque. |
| `interpolated` (número estimado no quarteirão) | Mapa + **exige** um toque em "É aqui" ou um ajuste. |
| `street` / `place` (só a rua, ou só o bairro) | **Obrigatório arrastar.** Botão "Confirmar" desabilitado até o pino se mover ou o cliente tocar explicitamente em "É aqui mesmo". |
| Sem resultado | Mapa centrado no CEP, arrasto obrigatório. |

`GeocodingProvider` hoje usa Nominatim com `limit=1&addressdetails=0` (`geocoding-provider.ts:32`) e **não devolve nenhum sinal de confiança**. Mapbox Geocoding v6 devolve `match_code` com `confidence` e `accuracy`. Como o `MAPBOX_TOKEN` já é o provedor preferido de rota (`routing-provider.ts:63`), a recomendação é: **`GeocodingProvider` ganha um caminho Mapbox primário com `accuracy`, e o Nominatim vira fallback com `accuracy: 'unknown'`** — que por definição cai na faixa "arrasto obrigatório". Fallback degradado que pede confirmação é honesto; fallback degradado que finge certeza é o que mata a entrega.

## A tela

```
┌──────────────────────────────────┐
│   [ imagem estática do mapa ]    │
│              ✛                   │   ← mira FIXA no centro
│        (arraste o mapa)          │
└──────────────────────────────────┘
   Rua das Palmeiras, 412 — Centro
   [  É aqui  ]      [ Ajustar ]
```

A mira é fixa e o mapa se move — não o contrário. Pino arrastável em tela de 5 polegadas fica embaixo do dedo justamente no momento em que o cliente precisa vê-lo.

Ao soltar: novo `<img>` recentrado (uma requisição, cacheável), e o rótulo textual **não é atualizado por reverse-geocode a cada arrasto** — seria um pedido por dedada. Reverse-geocode só uma vez, ao confirmar, e só para exibir.

## O que fica gravado

Três coisas, não uma:

- `geocodedLat/Lng` — o que o geocoder disse
- `pinLat/Lng` — o que o **cliente confirmou** ← esta é a que o entregador usa
- `pinAdjustedMeters` — a distância entre as duas

`pinAdjustedMeters` é o dado mais barato e mais útil do sistema todo:

- `> 150 m` → o geocoder errou. A taxa é recalculada a partir do pino, não do geocode.
- Ao longo de semanas, um agrupamento de ajustes grandes na mesma rua diz que aquele CEP está errado na base. É material para a Sinapse, do mesmo tipo do `zoneNote` em `delivery.service.ts:320-330`.
- Vira selo de confiança na Central de Rotas (seção 6).

**Teto rígido: pino a mais de 2 km do geocode é recusado.** Não é erro de dedo — é alguém cotando um endereço perto e arrastando o pino para longe depois de ver a taxa.

## Por que isso evita o erro mais caro

O erro caro não é "endereço não encontrado" — esse falha cedo e barato. É **o endereço encontrado no lugar errado**, que passa por todo o fluxo com aparência de correto: a cozinha produz, a taxa é cobrada pela distância errada, o entregador sai, chega, ninguém atende, ele liga, volta. O prejuízo é comida + duas viagens + o cliente perdido. A confirmação visual é o único ponto do fluxo em que **alguém que conhece o endereço de verdade** olha para o ponto. Custa um toque e é o único controle de qualidade real que existe.

---

# 3. Área de entrega — dizer "não" cedo

Três níveis, do mais barato ao mais caro:

### Nível 0 — zero digitação

`GET /public/v1/s/:storeSlug` (`public-store.controller.ts:56`) passa a devolver:

```jsonc
"delivery": {
  "enabled": true,          // publicOrderAcceptsDelivery — hoje ignorado
  "maxKm": 8,
  "bands": [ { "toKm": 3, "feeCents": 500 }, { "toKm": 6, "feeCents": 800 } ],
  "etaMinutes": { "min": 45, "max": 70 }   // prepMinutes + viagem típica
}
```

Sem coordenada da loja e **sem o polígono da isochrone** (seção 8). O cabeçalho já mostra "Entregamos até 8 km · taxa a partir de R$ 5". Metade dos "vocês entregam aqui?" morre antes do primeiro toque.

### Nível 1 — só o CEP (8 dígitos)

Assim que o 8º dígito entra, uma chamada resolve o **centroide do CEP** e responde. É o veredito cedo que o dono pediu. Sem número, sem nome, sem telefone.

Margem: se o centroide passa de `maxKm` mas por menos de 1 km, **não recusa** — CEP de logradouro longo tem centroide a centenas de metros do número. Nesse caso: *"Estamos no limite da sua região. Confirme o número para eu ver certinho."*

### Nível 2 — endereço completo + pino

Cotação autoritativa, por rota, contra o pino confirmado. É esta que congela no ticket.

### Isochrone × raio

`isochrone()` (`delivery.service.ts:1598`) já existe, chama `routing.isochrone` (`routing-provider.ts:80`), tem cache de 10 min (`:92`) e devolve `null` sem token. Falta **teste de ponto em polígono** — `delivery-zones.ts` só sabe raio.

Proposta: módulo puro novo `delivery-area.ts`, irmão de `delivery-zones.ts` (mesmo padrão: determinístico, testável, sem I/O):

```ts
export type AreaMode = 'RADIUS' | 'ISOCHRONE';
export function pointInContour(p: LatLng, geojson, minutes: number): boolean  // ray casting
export function bandForPoint(p, origin, cfg, iso): { inArea, bandIndex, feeCents, basis }
```

Política: `ISOCHRONE` quando há token e o polígono responde; queda automática para `RADIUS` (`feeForDistance`, `delivery-zones.ts:65`) quando não há. O campo `basis` na resposta mantém a honestidade que o resto do módulo já pratica (`routeSource` em `delivery.service.ts:245`).

`areaMode` entra em `DeliveryConfig` (`delivery-zones.ts:12`) e `normalizeConfig` (`:34`) o normaliza com default `RADIUS` — a config antiga continua válida sem migração.

### A mensagem

Nunca "endereço inválido". O endereço existe; o problema é do restaurante.

> **Ainda não chegamos aí.**
> Seu endereço fica a cerca de 11 km e hoje entregamos até 8 km.
> Sua sacola está guardada — você pode **retirar na loja** (pronto em 25–40 min) ou pedir de novo quando abrirmos entrega na sua região.
>
> [ Mudar para retirada ]   [ Trocar o endereço ]

Três decisões nessa tela: (a) a distância é dita, para o cliente entender que não é capricho; (b) **a sacola não é apagada** — trocar para retirada não pode custar a montagem do pedido; (c) "ainda não" e "hoje", não "não atendemos".

---

# 4. Taxa por distância de rota

## Onde cada parte mora

| Parte | Arquivo | Estado |
|---|---|---|
| Faixa → taxa (puro) | `delivery-zones.ts:65` `feeForDistance` | existe, testado, **não muda** — só passa a receber km de rota |
| Ponto em área (puro) | `delivery-area.ts` | **novo** |
| Distância de rota + cache | `routing-provider.ts:107` `route()`, TTL 3 min (`:60`) | existe |
| Endereço → coordenada | `geocoding-provider.ts` | existe, precisa de `accuracy` |
| Cotação pública | `public-store.controller.ts` | **rota nova** (ver contrato abaixo) |
| Congelamento | `PublicOrderTicket` | colunas em `schema.prisma:662-665` + novas |
| Reconferência | `public-order-inbox.service.ts` | **novo `assertDeliveryQuoteUnchanged`** |
| Cobrança | `direct-order.service.ts:267-280` `extraFeeCents` → BillItem "Taxa de entrega" | existe |

## A troca do haversine

`quoteRoute(origin, dest)`:

1. `routing.route()` (`routing-provider.ts:107`) → Mapbox `driving-traffic`, senão OSRM, senão reta × 1,3 (`:263`).
2. `feeForDistance(routeMeters / 1000, cfg)`.
3. Devolve `basis: 'mapbox' | 'osrm' | 'straight'`.

Quando `basis === 'straight'`, a taxa é **estimativa**: os provedores caíram. Duas opções honestas — cobrar a faixa e marcar `feeEstimated: true` no ticket para o operador ver, ou recusar a entrega até a rota voltar. Recomendo a primeira: recusar pedido porque o OSRM público piscou é pior do que uma taxa ocasionalmente imprecisa que o operador enxerga marcada.

Mesma troca em `DeliveryService.create` (`:1508`) e `quote` (`:1633`), senão o pedido do balcão e o do link cobram taxas diferentes pelo mesmo endereço — e o cliente que faz os dois percebe.

O `zoneStats` do overview (`delivery.service.ts:315`) continua em haversine de propósito: ele existe para casar com os **anéis desenhados no mapa**, que são círculos. Trocar por rota faria a contagem discordar do desenho.

## Congelamento e reconferência

No ticket (além das colunas que já existem):

```
deliveryRouteMeters   Int?      // rota, não reta
deliveryEtaMinutes    Int?
deliveryFeeBasis      String?   // 'mapbox' | 'osrm' | 'straight'
deliveryAreaBasis     String?   // 'ISOCHRONE' | 'RADIUS'
deliveryConfigHash    String?   // hash da DeliveryConfig vigente na cotação
addressReference      String?
addressAccuracy       String?   // rooftop | interpolated | street | unknown
pinAdjustedMeters     Int?
```

`deliveryConfigHash` é o que permite a reconferência ser **exata em vez de heurística**: se o hash bate, a config não mudou e não há o que reconferir. É o mesmo papel que `menuEtag` (`schema.prisma:672`) já cumpre para o cardápio.

No aceite, espelhando `assertPricesUnchanged` (`public-order-inbox.service.ts:205-236`) — inclusive o formato do `ConflictException` com o diff em `:227`:

```
recalcula fee a partir do PINO CONFIRMADO e da config vigente
  fee igual e ainda na área  → segue
  fee mudou                  → 409 { message, taxaPedido, taxaAtual, motivo }
  saiu da área               → 409 { message: 'A área de entrega mudou...' }
```

Nunca cobrar mais do que o cliente viu sem um humano decidir. É literalmente a doutrina escrita em `public-order-inbox.service.ts:66-74`.

---

# 5. Cada efeito do aceite de um pedido de entrega

Ordem real de execução. Os itens **novos** estão marcados.

**Antes da transação**

1. Ticket carregado com `status = PENDING_REVIEW` e escopo `tenantId`+`branchId` (`public-order-inbox.service.ts:77-88`). Se já revisado → 409 (`:91`).
2. `assertPricesUnchanged` — preço, `isActive`, `isAvailable` de cada linha (`:205`).
3. **`assertDeliveryQuoteUnchanged`** — área + taxa a partir do pino congelado (seção 4).
4. Dentro de `DirectOrderService.create`: produtos existem e são da filial (`direct-order.service.ts:92`), disponíveis (`:108`), categoria ativa (`:111`), praça de produção definida e ativa (`:114`, `:119`), sem grupo de complemento obrigatório (`:122`), e **`blockSaleWithoutStock`** (`:132`) — que pode reprovar o aceite por falta de ingrediente.

**Dentro da transação** (`direct-order.service.ts:144-402`)

5. **`Order` com `channel: DELIVERY`** — hoje é `'TAKEAWAY'` fixo em `public-order-inbox.service.ts:104`. Deve ler `ticket.channel`.
6. `status = IN_PREPARATION` (há produção) — `:167`.
7. Código `#D-XXXXXX`, prefixo `D` de delivery (`:174`, `:469`). Hoje sairia `#R-` de retirada.
8. `subtotalCents` dos itens; **`totalCents = subtotal + extraFeeCents`** (`:149`) — a taxa **precisa** ser passada como `extraFeeCents`, senão nunca chega à conta.
9. Um `OrderItem` por linha, `IN_PREPARATION`, `sentAt` (`:187-203`).
10. `KitchenTicket` + `KitchenTicketItem` por praça (`:221-238`).
11. `Bill` `PAYMENT_REQUESTED` com o total já com taxa (`:242`).
12. `BillItem` por linha **+ a linha "Taxa de entrega"** (`:267-280`).
13. **Baixa de estoque** `ON_ORDER_SENT` (`:284`) — o motivo exato de o anônimo não criar nada sozinho (`public-order.service.ts:44-53`).
14. Eventos de domínio: `order.created`, `order.item.added` ×N, `order.sent`, `bill.opened`, `bill.payment_requested` (`:291-390`).
15. **`DeliveryOrder` criado pelo callback `extend`** (`:400`), **na mesma transação**. Hoje o aceite chama `create` sem callback (`public-order-inbox.service.ts:102`); `DeliveryService.create` usa (`delivery.service.ts:1536`). **Se ficar fora da transação, uma falha entre os dois passos produz um pedido DELIVERY sem `DeliveryOrder`: comida pronta, invisível na Central de Rotas, ninguém para rotear.** Campos: `status: PENDING`, `latitude/longitude` = **pino confirmado**, `addressLine`, `addressNumber`, `addressComplement`, **`addressReference`**, `neighborhood`, `deliveryFeeCents`, `distanceMeters` = rota, `etaMinutes`, `items`, `totalCents`, `code`, `orderId`, **`source: 'PUBLIC_LINK'`**, **`declaredPaymentMethod`**, **`changeForCents`**, **`pinAdjustedMeters`**, **`addressAccuracy`**.
16. **`promisedAt` / `promisedDeadlineAt` preenchidos** (`schema.prisma:1389-1390`). Hoje **nenhum código escreve essas colunas** — `impact-aggregation.service.ts:165` faz `COALESCE` para o ETA legado e `:421` reclama por escrito: *"prefira promisedDeadlineAt imutável"*. Aqui existe pela primeira vez uma promessa real feita ao cliente. Gravá-la significa que "no prazo" passa a medir **o que o cliente ouviu**, não o que a rota disse no despacho.
17. **`declaredPaymentMethod` é coluna nova, não reaproveita `paymentMethod`.** `paymentMethod` é o que foi **recebido**, gravado na baixa (`delivery.service.ts:1257`) e somado na conciliação (`:758-773`). Misturar intenção com recebimento corrompe o relatório do entregador.

**Depois da transação**

18. Ticket reivindicado com `updateMany` filtrando por `status` (`public-order-inbox.service.ts:116-129`): dois gerentes clicando, o segundo recebe 409 sem duplicar.
19. Auditoria: `order.direct_created` (`direct-order.service.ts:404`), `public_order.accepted` (`:135`) e **`delivery.created_from_public`**.
20. Realtime: `order.sent` na filial, `kitchen.queue_updated` / `bar.queue_updated` por tipo de praça (`direct-order.service.ts:424-443`), `public_order.accepted` (`:145`) e **`delivery.created`** para a Central de Rotas acender sem F5.
21. A tela do cliente vira `ACCEPTED` no próximo poll de 15 s (`DoneScreen.tsx:33-42`).

**O que o aceite NÃO faz, de propósito**

- Não atribui entregador, não calcula rota, não despacha. A geometria só é traçada no despacho (`delivery.service.ts:1044-1075`), com trânsito **daquele momento**. Traçar no aceite gastaria uma chamada Mapbox por pedido e entregaria trânsito vencido.
- Não fura o portão de despacho: `delivery.service.ts:1029-1038` exige `READY` ou `DELIVERED` no pedido. O pedido do link herda isso sem nenhuma alteração — e é o que impede que saia comida crua.

---

# 6. Na Central de Rotas e no mapa

**Não existe lista separada.** O pedido do link vira `DeliveryOrder` e cai em `pending` (`RoutesDeliveries.tsx:917`) como qualquer outro. Uma segunda fila seria uma segunda chance de esquecer alguém.

O que muda:

**`DeliveryRow`** (`:1460-1535`) — hoje mostra `código · cliente`, `bairro · total · km`. Ganha:

- **Selo de origem** "do link". O operador precisa saber que o endereço foi digitado por um cliente, não por um atendente treinado. A confiança é diferente e a ação é diferente.
- **Selo de qualidade do ponto**, derivado de `addressAccuracy` + `pinAdjustedMeters`:
  - pino ajustado pelo cliente → ✔ verde, *"cliente confirmou no mapa"*
  - `accuracy: street` sem ajuste → ⚠ âmbar, *"endereço aproximado — confirme antes de despachar"*
- **Referência** (`addressReference`) na segunda linha. É o campo que salva a entrega e hoje não tem onde morar.
- **Forma de pagamento declarada** + troco. *"Dinheiro · troco para R$ 100"* precisa aparecer **antes** do despacho: o entregador sai com dinheiro no bolso. Hoje o método só é perguntado na baixa, no `DeliverySettlementModal` (`:1570`) — tarde demais.

**`DeliveryDto`** (`delivery.service.ts:47-88`) ganha `source`, `addressReference`, `addressAccuracy`, `pinAdjustedMeters`, `declaredPaymentMethod`, `changeForCents`, `promisedDeadlineAt`.

**No mapa** (`MapboxDeliveryMap.tsx`) — os pinos são reconciliados por assinatura (`:352-353`), então basta a assinatura incluir a qualidade:

- Ponto de baixa confiança: anel tracejado em vez de sólido. Comunica incerteza sem inventar um símbolo novo.
- Popup do pino: número em destaque, complemento, referência, forma de pagamento. É o que o operador dita no telefone.
- Pino ajustado pelo cliente pode mostrar, ao lado, o ponto original em cinza claro quando `pinAdjustedMeters > 150`. Ver que o geocoder errou 300 m ensina o operador a confiar no pino.

**Antes de despachar**, a linha do pedido do link com selo âmbar mostra a ação óbvia: *"Ligar para confirmar"* com o telefone. Uma ligação de 20 s é mais barata que uma viagem perdida.

---

# 7. Segurança e LGPD

## O que muda de natureza

Endereço + geolocalização de consumidor anônimo é dado pessoal (LGPD art. 5º, I). Base legal: **art. 7º, V — execução de contrato**. Não precisa de consentimento para *entregar*, mas:

- a finalidade tem de estar escrita na tela, uma linha, sem link para política de 4 000 palavras;
- **qualquer outro uso exige base própria.** Alimentar o assistente de IA com o endereço é finalidade nova. `sanitize.ts:12-15` já registra que `core-ai/common/ai-privacy.ts` redige endereço "quando há palavra de via" — colunas novas de latitude/longitude **não têm palavra de via** e passariam limpas. É preciso verificar essa redação contra os campos novos, ou coordenada de cliente entra em prompt.

## O buraco que já existe

`public-order.service.ts:154` grava `expiresAt` (6 h, `:26`) e o comentário do schema diz *"Ticket nao revisado vira EXPIRED por job"* (`schema.prisma:677`). **Não existe esse job** — `grep` por `PublicOrderTicketStatus.EXPIRED` em `src/` não retorna nada fora de `usage-reservations`. Hoje isso significa lixo acumulado; com endereço e coordenada dentro, significa **base de dados de onde as pessoas moram, retida indefinidamente, sem prazo e sem dono**.

Job necessário, duas fases:

1. **Expiração** (a cada 15 min): `PENDING_REVIEW` com `expiresAt < now` → `EXPIRED`. Já era devido.
2. **Minimização** (diária): tickets terminais (`ACCEPTED`/`REJECTED`/`EXPIRED`) com mais de **90 dias** → zera `addressLabel`, `addressNumber`, `addressComplement`, `addressReference`, `latitude`, `longitude`, `customerPhone`, `customerName`. Preserva `distanceMeters`, `deliveryFeeCents`, totais, `deliveryAreaBasis` — que é o que os relatórios precisam. O ticket é a **mesa de recepção**; o registro fiscal duradouro é `Order`/`DeliveryOrder`. Guardar o endereço em dois lugares é guardar o risco em dobro.

`sourceIpHash` (`public-order.service.ts:243-253`) já é o padrão certo — hash com sal por filial, reconhece repetidor sem guardar endereço. O mesmo raciocínio se aplica ao telefone depois da minimização.

## A tela de acompanhamento

`public-store.controller.ts:137-139` já escreve a regra: *"A resposta é mínima de propósito — sem endereço, sem telefone, sem nome do entregador. O link circula em grupo de família."* A entrega põe essa regra sob pressão, porque todo mundo quer ver a motinha andando.

**Não mostrar a moto.** O que **não pode** aparecer:

| Nunca | Por quê |
|---|---|
| Endereço completo / número / complemento | Quem tem o link descobre onde a pessoa mora. O link vai para o grupo da família, o grupo do prédio, o print no status. |
| Coordenadas / pino no mapa | Idem, com precisão de metro. |
| Telefone do cliente | Vazamento direto. |
| Nome, telefone, placa, foto do entregador | Dado pessoal de **funcionário**. Ele não consentiu em ser identificado para estranhos. |
| **Posição ao vivo do entregador** | É rastreamento de trabalhador exposto a qualquer portador do link. Enquanto ele carrega 4 entregas, a posição revela a rota — e portanto os outros clientes. |
| Lista de itens | Revela consumo (bebida, quantidade, hábito) para quem pegou o link. |

O que **pode**: status, **janela** de ETA ("entre 19h40 e 20h10" — janela, não cronômetro decrescente ao segundo), total, nome da loja, e o estado `saiu para entrega` como **estado**, não como posição.

O token é 32 bytes aleatórios, hash em repouso (`public-order.service.ts:260-267`), comparação em tempo constante (`:270`) — está correto. Falta **prazo**: passadas 2 h da entrega, `track` devolve estado terminal e para de refletir qualquer coisa. Um link que continua vivo por semanas é um link que vaza por semanas.

## O token do Mapbox e o referer

`routing-provider.ts:71` só expõe token `pk.` — correto. Mas colocar a Static Images API direto no `<img>` da página pública significa: token público na fonte da página, **e as coordenadas do cliente na URL enviada à Mapbox**, com o `Referer` da loja. Recomendo **proxy pelo próprio backend** (`GET /public/v1/s/:slug/pin.png?...` com parâmetros assinados de curta validade): o token não aparece na página, as coordenadas não saem para terceiro com contexto de loja, e o endpoint é limitável. Custa um salto; compra controle.

Mesma razão para o reverse-geocode do GPS rodar no servidor.

---

# 8. Abuso

### a) Endereço falso / trote

O custo é uma viagem. Defesas que não punem cliente real, em ordem de custo:

1. **Primeiro pedido daquele telefone fica marcado na caixa de entrada.** Zero custo, zero atrito, e o operador ganha o contexto que hoje não tem (`StorefrontInbox.tsx:126-148` não distingue cliente novo de recorrente).
2. **Par telefone+pino com entrega já concluída = confiável.** Marca verde. O operador aceita sem pensar.
3. Telefone hoje só é validado por contagem de dígitos (`sanitize.ts:71`). **Código por SMS/WhatsApp só no primeiro pedido de entrega** acima de um valor — não em todo pedido, não na retirada.
4. Acima de um teto configurável, **exigir pré-pagamento** (PIX). Enlaça com a frente de pagamento: trote não paga antes.

### b) Pedido para endereço distante

Coberto pela área (seção 3), reconferido no aceite (seção 4) — a config pode ter encolhido entre a cotação e o aceite. Mais o **teto de 2 km de deslocamento do pino** (seção 2), que fecha o caminho "cotar perto, arrastar longe".

### c) Endpoint de cotação como geocoder grátis — o risco real

Um `POST` público que recebe texto e devolve coordenada **é um geocoder gratuito**, custa dinheiro por chamada e viola a política de uso do Nominatim quando martelado. Camadas, da mais decisiva para a menos:

**1. A cotação pública não devolve coordenada nem endereço formatado.** Só:

```json
{ "inArea": true, "feeCents": 800, "etaMinutes": {"min":45,"max":70},
  "band": 2, "addressToken": "opaco-assinado-15min" }
```

Um geocoder que não devolve coordenada não serve como geocoder. Esta única decisão remove quase todo o valor do abuso.

O `addressToken` é opaco, assinado, curto (15 min), e é o que o cliente devolve no `POST /orders`. **O servidor resolve texto → coordenada; o cliente nunca segura o resultado.** As únicas coordenadas que o navegador conhece são as que ele mesmo produziu (GPS próprio, delta de arrasto) — nunca uma que o servidor descobriu a partir de texto. É o mesmo princípio já aplicado ao preço: *"o corpo da requisição nunca informa valor: se informasse, o cliente escolheria quanto pagar"* (`public-order.service.ts:105-107`). Aqui: se o corpo informasse a coordenada, o cliente escolheria a taxa.

**2. Resposta em faixa, não em metro.** `band: 2`, não `distanceKm: 4.7`. Sondar a fronteira da área passa a exigir muitas chamadas para pouca resolução.

**3. Limite bem mais apertado.** Cardápio tem 120/min (`public-store.controller.ts:55`), pedido tem 5/10 min (`:121`). Cotação: **~20/10 min por IP**, mais teto agregado por filial — para o qual **`publicOrderHourlyCap` já existe no schema (`:799`) e não é lido por nenhum código** (só aparece em `onda3-schema-preflight.ts:196`). Esta frente é o momento de ligá-lo.

**4. Cache que absorve sondagem.** CEP normalizado e endereço normalizado são chave. Repetir a mesma consulta custa zero chamada externa.

**Porém, dois caches não limitados alimentados por entrada de usuário:** `GeocodingProvider.cache` (`geocoding-provider.ts:19`) e as três `Map` do `RoutingProvider` (`:55`, `:56`, `:102`) crescem sem teto e sem despejo. Hoje só o operador autenticado os alimenta. **No dia em que um endpoint público os alimentar, viram vetor de esgotamento de memória:** endereços aleatórios distintos, uma entrada cada, processo cresce até morrer. Precisam virar LRU com teto **antes** de a cotação pública subir. É o achado mais concreto desta leitura.

**5. CEP antes de texto livre.** Resolver CEP contra base postal em cache é mais barato e menos abusável que geocoding de texto livre. Texto livre pode ser reservado para depois de o cliente já ter itens na sacola — sem virar pré-requisito da resposta "atende meu bairro?", que continua vindo do CEP.

**6. Os mesmos sinais anti-robô do pedido.** Isca `website` e `elapsedMs` (`public-order.service.ts:238-241`) valem para a cotação: requisição com a isca preenchida ou <1,5 s de página recebe resposta **plausível e inútil** — nunca um erro, que ensinaria a contornar. Exatamente a doutrina de `:71-79`.

### d) Mapear a cobertura do concorrente

Por isso o polígono da isochrone **nunca vai para o cliente**. O teste roda no servidor; o cliente recebe booleano. Isso mais a resposta em faixa e o limite por IP tornam o mapeamento caro e de baixa resolução.

### e) Enxurrada de pedidos

Já coberto: 5/10 min (`:121`), mínimo e máximo de valor (`public-order.service.ts:144-151`), teto de itens (`:133`), turno aberto obrigatório (`:227-236`).

---

# Contratos de CI que esta frente obriga a tocar

Não é opcional — cada um deixa o CI vermelho se esquecido.

1. **`route-authentication-contract.spec.ts:41-69`** — comparação de **conjunto** (`:102`). Toda rota pública nova (`POST .../delivery-quote`, `GET .../pin.png`) precisa entrar em `EXPECTED_PUBLIC_ROUTES`. E rotas de escrita precisam de motivo casando com `/assinatura|token|chave|...|teto de|uso unico|re-consulta/i` (`:111-126`) — o motivo da cotação deve citar **teto de** taxa e **token** opaco, ou o teste falha.

2. **`check-public-store-isolation.mjs`** — baseline zero. O `tx.deliveryOrder.create` do aceite roda dentro de `src/public-store/**` e o receptor `tx` casa com `RECEIVER_RE` (`:72`), então **é escaneado**. Precisa de `tenantId` e `branchId` **literais** no argumento (`:159-166`) — a verificação é textual e não enxerga spread — e **nenhum `include:`** (`:172-184`). `DeliveryOrder` está em `branchRequired` no contrato (`tenant-isolation.contract.json:47`), então está no radar.

3. **`onda3-schema-preflight.ts`** — colunas novas de `DeliveryOrder`/`PublicOrderTicket` entram na lista de preflight, como `promisedAt` está em `:163`.

---

# O que eu mudaria de ordem

Se a v1 tem que sair, esta é a sequência por valor entregue sobre risco removido:

1. **Rota em vez de reta na taxa** (`delivery.service.ts:1508`, `:1633`). Corrige prejuízo que já está acontecendo hoje, no balcão, sem link nenhum.
2. **LRU nos caches de geocoding e roteamento.** Antes de qualquer endpoint público tocá-los.
3. **Job de expiração + minimização de `PublicOrderTicket`.** Já é devido; vira obrigatório com endereço dentro.
4. **CEP → veredito de área** + segmentado retirada/entrega. É o passo que faz a entrega existir para o cliente.
5. **Pino confirmado com obrigatoriedade por `accuracy`.** O controle de qualidade que evita o erro caro.
6. **Aceite criando `DeliveryOrder` dentro da transação**, com `channel: DELIVERY` e `promisedDeadlineAt`.
7. Selos de origem/confiança na Central de Rotas.

E os dois `'TAKEAWAY'` fixos — `public-order.service.ts:163` e `public-order-inbox.service.ts:104` — corrigidos junto do item 6, no mesmo commit, porque separados eles produzem exatamente o bug silencioso que ninguém encontra: o pedido de entrega que chega como retirada.