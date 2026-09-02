# Plano da Loja Pública Confiável — antifraude, pagamento, identidade e tela

```yaml
escopo: o que o link público precisa para ser confiável — não ser usado como arma
        contra o restaurante, poder cobrar antes, parecer da loja e ser fácil de usar
verificado_contra_o_codigo_em: 2026-08-10
leitor: quem abrir este arquivo sem nenhum contexto da conversa que o gerou
```

> **Este é o terceiro de três documentos.** Os outros dois já existem e **não são
> repetidos aqui**:
>
> - [`plano-entregas-e-link-publico.md`](archive/2026-08/plano-entregas-e-link-publico.md) — 14 frentes
>   de entregas (frota, rota, despacho, acerto financeiro).
> - [`plano-link-publico.md`](plano-link-publico.md) — 14 frentes do link (costura com
>   entregas, acompanhamento do cliente, decisões da loja, vender melhor).
>
> Este cobre as **quatro frentes que não estão em nenhum dos dois**: antifraude,
> pagamento online, personalização da loja e UI/UX. A §8 diz exatamente onde os três
> se tocam, e traz **duas correções** que este plano faz nos outros dois — leia a §8
> antes de executar qualquer frente que pareça duplicada.

---

## 0. Como este documento se sustenta sozinho

Cada frente tem quatro linhas obrigatórias: **problema concreto**, **mudança**,
**onde no código**, **como se prova**. Nenhuma frente é "melhorar X".

Três regras de contexto que o executor precisa saber e não vai descobrir sozinho:

1. **Não existe proteção de branch, e não vai existir.** O dono recusou GitHub Pro por
   decisão própria. Nenhuma prova deste plano pode depender de required checks, review
   obrigatório ou merge queue. Prova aqui é **comando que roda na máquina** e falha
   antes / passa depois.
2. **Nenhum número novo foi inventado.** Todo valor citado (120/h, R$ 500, 30 itens,
   240 cotações/h, 6 h de TTL, 3 s de preenchimento) está no `schema.prisma` ou no
   código, com a linha. Onde um limiar novo é necessário, este plano diz **como
   derivá-lo da distribuição real da filial** em vez de cravar um número.
3. **O storefront público (`apps/menu`) não tem gate de navegador.** O gate
   `check:web:browser` mira `apps/web` (`scripts/check-web-browser-quality.mjs:107`
   navega para `/app/menu`, que é a tela de cardápio do **admin**). O único teste do
   app do cliente é `node --test ./src/state/*.test.ts` (3 arquivos puros). Isso é o
   motivo de **UX0** existir e vir antes de qualquer outra frente de tela.

**Comandos de prova usados neste documento:**

| Comando | O que cobre |
| --- | --- |
| `pnpm --filter api test` | Jest unitário da API (`test/jest-unit.json`) |
| `pnpm --filter api test:integration` | Suíte com banco (`test/run-db-suite.mjs`) |
| `pnpm --filter api test:quote-quota:redis` | Cota de cotação contra Redis real |
| `pnpm --filter @restaurant-os/menu test` | Módulos puros de estado do storefront |
| `pnpm --filter @restaurant-os/menu typecheck` | Tipos do app do cliente |

Rodar por **PowerShell**, não por Git Bash: `git stash`/`checkout` no Windows converte
LF→CRLF e infla o substrato legado sem uma linha nova — o `git status` mostra limpo e
só o contador de bytes denuncia.

---

## 1. Estado real das quatro frentes

### 1.1 Antifraude — o que já funciona

| Defesa | Estado | Arquivo:linha |
| --- | --- | --- |
| Teto por IP no envio de pedido — 5 / 10 min | Funciona | `public-store.controller.ts:278` |
| Teto por IP na cotação — 20 / 10 min | Funciona | `public-store.controller.ts:177` |
| Teto por IP nas leituras — 120/min; 60/min no acompanhamento | Funciona | `public-store.controller.ts:70,117,133,298` |
| Throttler global 100/min por IP, tracker = `req.ip`, storage Redis | Funciona | `rate-limit/redis-throttler.storage.ts:152-159`; `app.module.ts:78-79,143` |
| Cota agregada de cotação por filial (240/h), **reserva atômica em Lua** antes do geocoder | Funciona | `quote-quota.service.ts:100-144`; `quote-quota.store.ts:164-188` |
| Idempotência por `clientRequestId` (unique tenant+branch+id), P2002 retoma o ticket | Funciona | `public-order.service.ts:347-357,386-438`; `schema.prisma:847` |
| Expiração de ticket em 6 h, com prazo dentro do CAS do aceite + job de 5 em 5 min | Funciona | `public-order.service.ts:43,284`; `public-order-inbox.service.ts:324`; `public-order-expiry.service.ts:107-121` |
| Teto de valor **por pedido** (R$ 500 sobre o subtotal) e de itens (30 un.) | Funciona | `public-order.service.ts:238-259`; `schema.prisma:949-950` |
| Teto de troco por pedido (R$ 100) e agregado/hora (R$ 300), **este filtra status** | Funciona | `public-order.service.ts:527-557`; `payment-intent.ts:65-78` |
| Aceite humano obrigatório: a rota anônima grava **uma linha**, nunca `Order`/`Bill`/estoque | Funciona | `public-order.service.ts:72-84,287-313`; `public-order-inbox.controller.ts:39-43` |
| Aceite automático proibido junto com entrega (regra avalia o estado resultante) | Funciona | `storefront-admin.service.ts:266-281` |
| Janela operacional: exige `Shift` OPEN e a modalidade habilitada | Funciona | `public-order.service.ts:142-163,567-576` |
| Cotação assinada HMAC-SHA256, TTL 30 min, presa a (tenant, branch) — taxa nunca vem do corpo | Funciona | `delivery-quote.service.ts:17,419-469`; `public-order.service.ts:461-485` |
| Preço e disponibilidade sempre do cardápio do servidor + reconferência no aceite | Funciona | `public-order.service.ts:167-235`; `public-order-inbox.service.ts:471-505` |
| Sanitização do texto do estranho: C0/C1 (ESC/GS que abrem gaveta de impressora), bidi, URL, delimitador de prompt | Funciona | `sanitize.ts:34-61` |
| Portões de exposição: `PUBLIC_STORE_ENABLED`, `publicOrderingEnabled` default false, 404 uniforme, `TRUST_PROXY` obrigatório no boot | Funciona | `public-store.guard.ts:40-75`; `env.schema.ts:972-985` |
| Token de acompanhamento opaco (32 bytes, SHA-256 no banco, 404 uniforme) | Funciona | `public-order.service.ts:644-651`; `public-store.controller.ts:311-322` |
| Contrato de rotas públicas: uma sétima rota anônima **quebra o build** | Funciona | `auth/route-authentication-contract.spec.ts:88-101,175` |

### 1.1b Antifraude — o que é esqueleto ou está furado

| Buraco | Estado | Arquivo:linha |
| --- | --- | --- |
| Anti-robô é **opt-in do cliente**: omitir `website` e `elapsedMs` desliga os dois filtros | Furado | `public-order.service.ts:578-581`; `dto/create-public-order.dto.ts:150-165` |
| Teto de 120 tickets/h é **check-then-act** (`count` em :165, `create` em :287) | Furado | `public-order.service.ts:500-518` |
| O mesmo teto **conta ticket de qualquer status** — trote barrado ocupa a cota | Furado | `public-order.service.ts:503-509` |
| `sourceIpHash` é gravado em todo ticket e **nunca lido** por nada | Esqueleto | escrita em `public-order.service.ts:310`; zero leitura em `src/` |
| Nenhum limite por telefone, nome, aparelho ou sessão — só IP e filial | Não existe | contagens em `redis-throttler.storage.ts:152-158` e `public-order.service.ts:500-557` |
| Nenhum teto **agregado de valor** por hora (só por pedido) | Não existe | — |
| Nenhum dos tetos é **gravável** por rota alguma | Furado | `storefront-admin.service.ts:333-355` grava 7 chaves; nenhuma é teto |
| Zero métrica e zero alerta de enxurrada no link | Não existe | `src/operational-alerts/` sem regra de `public_order`; `/metrics` só tem séries da cota de **cotação** (`metrics.service.ts:339-353,520-536`) |
| Throttler por IP degrada para memória do processo quando o Redis cai, **sem métrica** | Furado | `redis-throttler.storage.ts:114-126` |
| Verificação de telefone | Não existe | só formato, `sanitize.ts:71-79` |
| Caminho de autoaceite **sem teto próprio**, `fire-and-forget` | Furado | `public-order.service.ts:338-340`; `public-order-inbox.service.ts:145-170` |

### 1.2 Pagamento online

| Peça | Estado | Arquivo:linha |
| --- | --- | --- |
| Gateway PagSeguro/PagBank real: criar QR Pix, consultar, **estornar** | Funciona (desligado por falta de credencial) | `payments/pagseguro.client.ts:18-19,95-153,159-232,248-318` |
| Liquidação exactly-once: webhook nunca é confiado, quem decide é a re-consulta autenticada | Funciona | `payment-charges.service.ts:357-445` |
| Estorno amarrado a `PaymentReversal`, provedor-primeiro, comprovante validado **por centavo** | Funciona | `payment-charges.service.ts:459-680`; `pagseguro.client.ts:306-316` |
| Reconciliador de cobrança travada, com dupla trava default-off | Funciona | `pix-charge-reconciler.monitor.ts:20-70`; `payment-charges.service.ts:693-773` |
| Pagamento Pix liquidado entra no **caixa** como `PIX_EXTERNAL` e aparece no fechamento | Funciona | `bills.service.ts:1295-1300,1472-1486`; `CashCenter.tsx:799` |
| Trava contra dupla cobrança na mesma conta | Funciona | `bills.service.ts:1286-1293` |
| Harness de contrato com PagSeguro falso + 10 goldens (prova sem credencial) | Funciona | `test/provider-harness/fake-pagseguro-transport.ts`; `test/fixtures/providers/pagseguro/` |
| **`PIX_ONLINE` recusado por constante literal no call site** | Esqueleto declarado | `public-order.service.ts:272` (`onlinePixEnabled: false`); `payment-intent.ts:33-41` |
| **`PaymentCharge.billId` é obrigatório** e o ticket anônimo não tem `Bill` | Bloqueio estrutural | `schema.prisma` (model `PaymentCharge`, ~:2242); `payment-charges.service.ts:108-114` |
| Cartão online: **portas existem, provider não** (`TefPaymentAdapter`, `BillingChargeProviderPort`) | Esqueleto sem provider | `payments/regulated-payment-rail.ts:56-113`; `commercial/billing-charge.port.ts` |
| Intenção de pagamento **morre no aceite**: `paymentMethod` do `DeliveryOrder` nunca é setado | Furado | `public-order-inbox.service.ts:186-208` (select), `:354-395` (create); coluna em `schema.prisma:1691` |
| Conciliação D+1 contra extrato do provedor | Não existe | `pagseguro.client.ts` tem 3 chamadas e nenhuma de extrato |

> **Correção importante:** o comentário de `schema.prisma:743-745` afirma que "o cliente
> PagSeguro não tem `refund`". **Está desatualizado** — `refundPixCharge` existe e está
> completo em `pagseguro.client.ts:248-318`, com validação por centavo. A justificativa
> escrita para manter `PIX_ONLINE` desligado não é mais verdadeira; o bloqueio real é o
> acoplamento `PaymentCharge → Bill` (§3.3). Quem executar §3 **precisa atualizar esse
> comentário**, senão a próxima sessão volta a acreditar nele.

### 1.3 Personalização

| Peça | Estado | Arquivo:linha |
| --- | --- | --- |
| Nome, moeda e slug da loja | Funciona | `public-store.controller.ts:88,91`; `App.tsx:163` |
| Aviso no topo (200 chars), preparo min–max, pedido mínimo, teto de troco, modalidades | Funciona | `public-store.controller.ts:95-113`; `StorefrontPanel.tsx:261-300` |
| Publicar/despublicar e endereço do link (slug global, aposentado redireciona 308) | Funciona | `public-store-resolver.service.ts:60,90`; `storefront-admin.service.ts:127` |
| Complementos com a regra escrita pela **mesma função que valida** | Funciona | `public-menu.service.ts:187` (`describeRule`) |
| Foto de produto (campo de **texto** com URL colada, fallback de iniciais) | Parcial | `public-menu.service.ts:230`; `ProductForm.tsx:263-265`; `ProductCard.tsx:105-133` |
| **Logo:** backend inteiro (DTO, escrita, leitura, tipo) e **zero campo na tela** | Furado | `update-storefront.dto.ts:69`; `storefront-admin.service.ts:107,319-330`; grep `logo` em `apps/web/src/components/settings/`: vazio |
| Cor da marca atravessa, mas pinta **2 de 5 tokens** | Furado | `App.tsx:155-160` × `accent-runtime.ts:68-80` |
| Capa/banner da loja | Não existe | nenhum campo no schema, payload ou app |
| Descrição da loja ("sobre") | Não existe | `notice` é aviso do dia, não identidade |
| Endereço físico, telefone/WhatsApp, `timezone` no payload público | Não existe | `Branch.addressLabel:631`, `timezone` resolvido em `public-store-resolver.service.ts:100` e **descartado** |
| Upload de imagem (qualquer uma) | Não existe | zero `multer`/`FileInterceptor`/`type="file"` no repositório |
| Ordem de produto dentro da categoria | Não existe | `Product` sem `sortOrder`; `public-menu.service.ts:107` ordena por nome |
| Identidade de compartilhamento (og:image, og:title, favicon, theme-color) | Não existe | `apps/menu/index.html` (17 linhas, `<title>Peça online</title>`) |
| Tetos do pedido (valor máximo, itens) no payload público | Não existe | cliente descobre no envio |

### 1.4 UI/UX

| Peça | Estado | Arquivo:linha |
| --- | --- | --- |
| Fluxo sem conta em 4 passos; retirada = **6 ações, 2 campos digitados** | Funciona | `App.tsx:32` |
| Sacola persistida por slug, com validação defensiva e fallback em aba anônima | Funciona | `state/cart.ts:56-98` |
| Identidade da sacola estável entre tentativas, trocada só após sucesso | Funciona | `App.tsx:121,259` |
| Esqueleto com a forma real dos cards, aviso de lentidão aos 6 s | Funciona | `MenuScreen.tsx:247-270`; `CheckoutScreen.tsx:126-133` |
| Estados vazios em toda superfície, com ação | Funciona | `MenuScreen.tsx:149-156`; `OrderPanel.tsx:42-54` |
| Erro de envio mapeado por status, incluindo `status 0` que **não afirma falha** | Funciona | `CheckoutScreen.tsx:182-203` |
| Camada acessível (foco, Tab circular, Escape, retorno de foco, sem rolagem atrás) | Funciona | `Sheet.tsx:39-79` |
| Live region, rótulos nomeados no stepper, `aria-invalid` + `role=alert`, foco no 1º inválido | Funciona | `OrderPanel.tsx:187`; `CheckoutScreen.tsx:149-156,346-373` |
| Mapa estático arrastável por dedo **e por teclado**, degradação limpa sem token | Funciona | `AddressStep.tsx:610-646` |
| Fora de área / cota estourada oferecem "mudar para retirada" sem perder a sacola | Funciona | `AddressStep.tsx:388-420`; `App.tsx:417-423` |
| **Reconciliação compara preço da LINHA com preço BASE** → alerta falso e total rebaixado | Furado | `App.tsx:184-189`; `state/cart.ts:225,233` |
| Honeypot com rótulo `Website`: autofill → **sucesso falso com total R$ 0,00** | Furado | `CheckoutScreen.tsx:427-438`; `public-order.service.ts:105-113` |
| "Desfazer" (z-index 50) atrás da camada da sacola (z-index 60) | Furado | `shop-v2.css:1417` × `:964` |
| Alvos de correção abaixo de 44 px: Editar/Remover com `padding: 0` e 0.4rem entre si | Furado | `shop-v2.css:759-775` |
| CTA "Continuar" não fixo no drawer (o `Sheet` já suporta `footer`) | Furado | `App.tsx:489` × `Sheet.tsx:122` |
| Pill de bloqueio é `<p>` inerte com cara de botão | Furado | `CheckoutScreen.tsx:471-474`; `AddressStep.tsx:438-445` |
| Loja fechada: card não responde ao toque e nada explica | Furado | `ProductCard.tsx:40,52` |
| Nenhuma requisição tem timeout ou retry | Furado | `api.ts:154-167` |
| Rolagem/foco não restaurados na troca de passo; zero `pushState` (Voltar sai do site) | Furado | `App.tsx:404,499-502` |
| Checkout somente leitura: sem stepper, sem remover | Furado | `CheckoutScreen.tsx:208-223` |
| Acompanhamento sem estado de erro; polling infinito | Furado | `DoneScreen.tsx:91` |
| Nome/telefone/endereço nunca lembrados (só a sacola é) | Furado | `CheckoutScreen.tsx:71-73`; `App.tsx:102` |
| `--ros-ink-faint` mede ~2,8:1 (reprova até o mínimo de texto grande) | Furado | `shop.css:28`, usado em `shop-checkout.css:475`, `shop-v2.css:326-329` |
| Busca do cabeçalho é botão morto fora do cardápio (2 dos 4 passos) | Furado | `App.tsx:344-347`; `StoreIdentity.tsx:122-130` |
| Alça do bottom sheet é decorativa (afordância que mente) | Furado | `Sheet.tsx:96` |
| `screens/PaymentPicker.tsx` é tela morta com regra de troco **divergente** | Furado | `PaymentPicker.tsx:12-17` × `PaymentSelector.tsx:186` |

### 1.5 Achados checados e DESCARTADOS (não gaste tempo aqui)

Três coisas que parecem defeito, foram medidas contra o código e **não são**:

1. **"O erro de cotação mostra 'Digite o número' em vermelho assim que o CEP é
   digitado."** O gatilho não existe. O ramo do cliente é condicional a um **400 do
   servidor** (`AddressStep.tsx:133-134`), e a rota de cotação não devolve 400 para
   número vazio: `PublicQuoteDto` valida `number` só com `@IsString()` + `@MaxLength(12)`
   e string vazia passa no `ValidationPipe`. O auto-disparo com número vazio responde
   200 com cotação do centro do CEP.
2. **"Cartão online não tem nem esqueleto."** Tem: `regulated-payment-rail.ts:56-113`
   define `TefPaymentAdapter` com `authorize`/`refund` e `commercial/billing-charge.port.ts`
   define `BillingChargeProviderPort`. São portas sem provider, mas existem — e moram
   exatamente na pasta onde um módulo novo entraria.
3. **"`publicOrderAutoAccept` é um botão que não faz nada."** Faz. `public-order.service.ts:338-340`
   chama `inbox.aceitarAutomaticamente`, que lê a flag em `public-order-inbox.service.ts:151-154`
   e chama o **mesmo** `aceitarTicket`. Isto contradiz a §C2 do
   [`plano-link-publico.md`](plano-link-publico.md) — ver §8.2.

Um item de limpeza, sem consequência prática: `trackingTokenMatches`
(`public-order.service.ts:654-658`), a única função com `timingSafeEqual`, é **código
morto** — o caminho vivo busca por hash em índice único. Apagar ou usar; hoje o
comentário promete comparação em tempo constante que não acontece.

---

## 2. ANTIFRAUDE — primeiro, porque é a que custa dinheiro do dono

### 2.1 A ameaça, modelada: a sequência que funciona hoje

Nada abaixo depende de condição especial. A única precondição é a **operação normal de
uma loja viva**: `PUBLIC_STORE_ENABLED=true`, filial publicada, turno aberto.

**Passo 1 — Raspar o cardápio (uma chamada).**

```
GET /api/public/v1/s/<slug>/menu
```

Rota pública, 120/min. Devolve todo `productId`, `priceCents`, `available` e os grupos
de complemento com `id`/`priceCents` por opção (`public-menu.service.ts:181-198,226-233`).
Uma leitura entrega tudo que o atacante precisa para sempre.

**Passo 2 — Enviar o pedido falso.**

```
POST /api/public/v1/s/<slug>/orders
{
  "clientRequestId": "<randomUUID novo a cada envio>",
  "customerName": "Joao",
  "customerPhone": "11999999999",
  "fulfillment": "PICKUP",
  "paymentIntent": "CASH_ON_DELIVERY",
  "items": [{ "productId": "<do passo 1>", "quantity": 1 }]
}
```

Cada escolha desarma uma defesa **existente**:

| Escolha do atacante | Defesa que ela desarma | Evidência |
| --- | --- | --- |
| `clientRequestId` novo a cada envio | Idempotência (o id vem do navegador; é ele que escolhe) | `dto:69-71`; `public-order.service.ts:347-357` |
| Telefone com 11 dígitos quaisquer | Não há verificação — só formato | `sanitize.ts:71-79` |
| `fulfillment: PICKUP` | Dispensa `quoteToken`, dispensa geocoder, dispensa cota de cotação | `public-order.service.ts:158` |
| `CASH_ON_DELIVERY` **sem** `cashTenderedCents` | Troco vira `null` → os **dois** tetos de troco não rodam | `payment-intent.ts:57-59`; `public-order.service.ts:275` |
| **Omitir** `website` **e** `elapsedMs` | Anti-robô inteiro: `looksAutomated` devolve `false` nas duas condições | `public-order.service.ts:578-581`; `dto:150-165` |
| `curl` sem `Origin` e sem cookie | `CsrfOriginGuard` passa direto | `csrf-origin.guard.ts:46-58,61-67` |
| Rota sem `Idempotency-Key` | `@SkipHttpIdempotency` na própria rota | `public-store.controller.ts:279` |

**Passo 3 — Repetir.** 5 envios por IP a cada 10 minutos. Rotacionando IP (CGNAT, /64
IPv6, proxy residencial) o teto por IP deixa de existir, porque o balde é **só** o IP
(`getTracker` = `req.ip`, `redis-throttler.storage.ts:152-158`).

**Resultado:** o único freio restante é o teto agregado de **120 tickets por hora por
filial** (`public-order.service.ts:500-518`). E ele é `count` seguido de `create` sem
transação nem lock — uma salva paralela de ~30 IPs ultrapassa os 120 de uma vez, porque
todas leem o mesmo contador antes de qualquer uma escrever.

Custo do atacante: zero. Identidade exigida: nenhuma. Desafio a resolver: nenhum.

### 2.2 Os quatro desfechos do mesmo ataque

**(a) Fila envenenada, sem sinal para o operador.** A caixa de entrada ordena do mais
antigo, `take: 100` (`public-order-inbox.service.ts:73-79`). 120 trotes/hora com nome e
telefone plausíveis, e o operador **não tem nenhum sinal** para separar falso de
verdadeiro: telefone não é verificado, não há histórico, não há score, e a única marca
de reincidência que o sistema coleta — `sourceIpHash` — é gravada e nunca lida. Cada
aceite dele é comida produzida sem pagamento, porque **nenhum pedido do link pode nascer
pago** (§3).

**(b) Negação de venda — a defesa virando arma.** O teto de 120/h **não filtra status**
(`:503-509`): trote recusado pelo operador e trote expirado continuam ocupando a cota.
120 pedidos falsos às 19h fecham a loja para o cliente **real** até as 20h, com 503 "A
loja recebeu muitos pedidos agora". O prejuízo deixa de ser só comida e vira venda
perdida — e o restaurante não fica sabendo, porque não há métrica nem alerta (§1.1b). O
teto de troco, ao lado, **já faz certo**: filtra `PENDING_REVIEW`/`ACCEPTED` com o motivo
escrito no comentário (`:539-547`).

**(c) Com autoaceite ligado, o trote vira produção.** A combinação retirada + autoaceite
é **permitida** (só entrega + autoaceite é proibida, `storefront-admin.service.ts:273-281`),
e o caminho automático é real (§1.5, item 3). Cada ticket falso vira `Order` +
`KitchenTicket` + `Bill` + baixa de estoque + impressão, sem humano, até R$ 500 de
subtotal cada. A baixa de estoque passa por `stock.service.ts:534`, que aplica
`autoMarkProductUnavailableWithoutStock` — ou seja, **o trote pode apagar produtos do
cardápio de quem está sentado na mesa**. É exatamente o dano que o comentário de
`public-order.service.ts:72-84` diz que a arquitetura existe para impedir; o autoaceite
reabre a porta. E a chamada é `void ... .catch(() => undefined)`: 120 aceites por hora
sem serialização e sem teto próprio.

**Aritmética do pior caso, com os defaults de hoje:** 120 tickets/h × R$ 500 de subtotal
= R$ 60.000 de comida em uma hora, sem violar **nenhum** limite individual.

**(d) Ataque de custo puro, que não cria ticket nenhum.**

```
POST /api/public/v1/s/<slug>/quote   (CEP válido, 20/IP/10 min, IP rotacionado)
```

A rota não grava nada, então escapa de todos os tetos de pedido. Cada chamada aceita
gasta **um geocode e uma rota pagos** da Mapbox (`public-geocoding.service.ts:183-203`;
`delivery-quote.service.ts:386-391`), até os 240/h da filial. Duas perdas ao mesmo tempo:
a fatura queima, e quando a cota fecha **todo cliente legítimo de entrega** recebe 503
pelo resto da hora — a loja vira só-retirada sem ninguém ter decidido isso. Precondição:
a filial precisa estar com entrega ligada (vem desligada por padrão, `schema.prisma:945`).

**Agravante que vale para (a)–(d):** se o Redis piscar, o throttler por IP cai
silenciosamente para memória **do processo** (`redis-throttler.storage.ts:114-126`). Com
N instâncias da API, 5 pedidos/10 min por IP vira 5×N, e nada no painel diz que
aconteceu — ao contrário da cota de cotação, que marca `degraded` e conta em
`restaurant_os_public_quote_quota_degraded_total`.

### 2.3 O princípio que calibra tudo abaixo

> O custo da fraude é **conhecido e limitado** (insumo + fila de cozinha + corrida). O
> custo do atrito é **desconhecido e ilimitado**: o pedido que nunca chegou a existir não
> aparece em relatório nenhum. Quem só mede fraude sempre conclui que precisa de mais
> defesa, e o desfecho é uma loja com fraude zero e faturamento baixo.

Por isso as camadas abaixo estão ordenadas por **atrito imposto ao cliente honesto**, do
zero para cima — e não por quanta fraude cada uma barra.

### 2.4 As camadas, com o atrito de cada uma

#### Camada 0 — Consertar o que já existe (atrito: **zero**)

Nada aqui pede nada novo do cliente. São defesas já escritas que não funcionam.

---

**AF1. O anti-robô deixa de ser opcional**

- **Problema.** `elapsedMs` é `@IsOptional` e `looksAutomated` só roda se o campo for um
  número. Omitir dois campos derruba a barreira inteira de 3 segundos e o honeypot. Como
  está, ela só pega robô de formulário genérico que preenche todo o HTML — não pega
  ninguém que leu o JSON da requisição uma vez.
- **Mudança.** `elapsedMs` passa a ser **obrigatório**, e ausente é tratado como
  automatizado (mesma resposta opaca de hoje). Idem para `website`: ausente = suspeito.
  O risco é recusar telas antigas em cache — e ele é pequeno e mensurável: o cliente vivo
  **sempre** envia `elapsedMs` (`App.tsx:237`, incondicional, calculado de `openedAt` em
  `:122`). Amortecer com uma janela: aceitar ausente por N dias emitindo métrica de
  "cliente antigo", e só então fechar.
- **Onde.** `dto/create-public-order.dto.ts:162-165` (tirar `@IsOptional`);
  `public-order.service.ts:578-581` (ausente ⇒ `true`).
- **Como se prova.** Caso novo em `public-store.integration.spec.ts`: `POST /orders` sem
  `elapsedMs` → resposta 202 com token que **não resolve** em `GET /t/:token` e **zero**
  linhas em `publicOrderTicket`. Hoje esse teste falha (o ticket é gravado); é a definição
  de pronto. Comando: `pnpm --filter api test:integration`.

---

**AF2. O teto horário vira reserva atômica**

- **Problema.** `assertWithinHourlyCap` é chamado em `:165` e o `create` acontece em
  `:287`, sem transação e sem lock. Requisições simultâneas leem todas o mesmo contador
  e passam todas. Com 5/IP/10 min, ~30 IPs disparando juntos estouram os 120 numa salva —
  e o excedente já está gravado quando alguém percebe.
- **Mudança.** Trocar `count + create` por **reserva condicional**, com o desenho que já
  existe neste mesmo módulo: script Lua que lê, compara e incrementa numa operação só
  (`quote-quota.store.ts:164-188`). A reserva acontece antes do `create`; se o `create`
  falhar, a reserva é devolvida. O limite conhecido da janela fixa (~2× na virada) já está
  documentado no próprio código (`:158-162`) e é aceitável pelo mesmo motivo declarado lá.
- **Onde.** `public-order.service.ts:500-518`, reusando `QuoteQuotaStore` (extraído para
  um contador genérico por chave) em vez de duplicar o Lua.
- **Como se prova.** `pnpm --filter api test:quote-quota:redis` estendido: disparar
  `cap + 20` criações **em paralelo** (`Promise.all`) contra Redis real → exatamente `cap`
  tickets gravados. Hoje esse teste falha.

---

**AF3. A cota da hora para de contar o trote que ela mesma barrou**

- **Problema.** O `where` do teto horário tem só tenant, filial e `createdAt`. Ticket
  `REJECTED` e `EXPIRED` continuam ocupando a cota. É o desfecho (b) da §2.2: a defesa
  vira negação de venda.
- **Mudança.** Filtrar `status: { in: [PENDING_REVIEW, ACCEPTED] }`, exatamente como o
  teto de troco já faz em `:539-547` — com o mesmo comentário explicando o porquê, para
  as duas contagens vizinhas não voltarem a divergir.
- **Onde.** `public-order.service.ts:503-509`.
- **Como se prova.** Spec: criar `cap` tickets, rejeitar todos, criar mais um → **201**,
  não 503. Hoje devolve 503.

---

**AF4. O sinal de reincidência que já está gravado passa a ser lido**

- **Problema.** `sourceIpHash` é escrito em todo ticket (`:310`) e as únicas outras
  ocorrências no repositório são a coluna no schema e um fixture de teste. O comentário
  do schema promete "permite bloquear repetidor sem guardar o endereço" — não existe
  bloqueio, contagem ou alerta baseado nele. É o único sinal de reincidência que o
  sistema coleta, e ele morre no banco.
- **Mudança em duas metades, porque elas têm atritos diferentes:**
  - **(a) Marcar, não barrar (atrito zero).** A fila do operador passa a mostrar "N
    pedidos deste mesmo remetente na última hora" e "N deste mesmo telefone". O operador
    ganha o sinal que hoje não tem, e nada é recusado automaticamente.
  - **(b) Barrar por remetente (atrito baixo, mas real).** Teto por `sourceIpHash` na
    janela de uma hora, **acima** do teto por IP do throttler — ele existe para pegar o
    caso "mesmo IP, `clientRequestId` sempre novo", que o throttler já pegaria, e o caso
    "mesmo IP através de uma janela maior". Falso positivo atinge exatamente a família
    que pede duas vezes, o escritório e o Wi-Fi compartilhado; por isso a recusa **nunca é
    seca**: cai para revisão humana com selo, não para 4xx.
- **Onde.** (a) `public-order-inbox.service.ts:67-111` (o `select` da fila);
  (b) `public-order.service.ts:287-313`, junto da reserva de AF2.
- **Como se prova.** (a) Spec: três tickets com o mesmo `sourceIp` → `GET /v1/storefront/orders`
  devolve `repeatCount: 3` nos três. (b) Spec: `cap+1` tickets do mesmo IP hasheado → o
  último nasce marcado para revisão, e um ticket de IP diferente na mesma hora nasce
  normal.

---

**AF5. Teto agregado de VALOR por hora (o teto que fala a língua do dono)**

- **Problema.** Existe teto de valor **por pedido** (R$ 500) e teto de **quantidade** por
  hora (120), e nenhum teto de **dinheiro** por hora. A conta 120 × R$ 500 = R$ 60.000
  respeita todos os limites individuais. O dono não pensa em "tickets por hora"; ele pensa
  em "quanto de comida eu posso perder numa hora ruim".
- **Mudança.** Novo `publicOrderHourlyValueCapCents` em `BranchSettings`, somando
  `totalCents` dos tickets `PENDING_REVIEW`+`ACCEPTED` da hora (mesmo filtro de status de
  AF3), na mesma reserva atômica de AF2. `0` desliga, igual aos vizinhos — a semântica de
  `0` já é uniforme neste módulo e o comentário de `quote-quota.service.ts:95-99` explica
  por quê.
- **Limiar.** **Não cravar número.** Derivar da própria filial: rodar sobre `Order` dos
  últimos 30 dias a soma por hora, pegar o pico observado e multiplicar por uma folga
  declarada. O valor nasce como campo configurável (AF6), com o default = `0` (desligado),
  para não quebrar loja nenhuma na migração.
- **Onde.** `schema.prisma` (`BranchSettings`) + migração; `public-order.service.ts:500-518`.
- **Como se prova.** Spec: com teto de valor `V`, criar pedidos até `V - 1` → passa;
  o próximo que cruza `V` → 503 com a mesma frase de capacidade; um pedido rejeitado não
  consome o valor.

---

**AF6. O dono ganha os botões que hoje não existem**

- **Problema.** Nenhum teto é **gravável** por rota alguma. `publicOrderHourlyCap`,
  `publicOrderMaxTotalCents`, `publicOrderMaxItems`, `publicOrderMaxChangeCents`,
  `publicOrderChangeHourlyCapCents` e `publicQuoteHourlyCap` são apenas lidos pelo código;
  o `settingsPatch` de `storefront-admin.service.ts:333-355` grava sete chaves e nenhuma é
  teto. (Ressalva: `publicQuoteHourlyCap` **já é legível** — sai como `quoteQuota` no
  `GET`, com consumo da hora corrente, `storefront-admin.service.ts:27-45,94-97`. Ler já
  dá; escrever não.) Durante um ataque o dono não consegue baixar 120/h para 10/h, nem
  baixar o teto por pedido, nem subir o mínimo. **A única ação disponível é despublicar o
  link** — ou seja, o atacante escolhe quando a loja sai do ar.
- **Mudança.** Expor os seis tetos no `PUT` que **já existe**, já exige `branch.manage` e
  já é auditado, com faixa mínima/máxima validada por campo. Mais um gesto único de
  pânico: **"modo defensivo"**, que aplica um conjunto conservador de uma vez (tetos
  baixos + autoaceite desligado + revisão humana obrigatória) e é reversível por um
  clique, com auditoria nominal de quem ligou e quando.
- **Onde.** `storefront-admin.service.ts:214-382`; `dto/update-storefront.dto.ts`;
  `apps/web/src/components/settings/StorefrontPanel.tsx` (bloco novo).
- **Como se prova.** Spec: `PUT` com `hourlyCap: 10` → o 11º pedido da hora recebe 503;
  `PUT` com valor fora da faixa → 400; toda escrita gera linha de auditoria com o autor.

---

**AF7. O ataque acende alguma coisa antes de a cozinha descobrir**

- **Problema.** Zero observabilidade. Nenhuma regra em `src/operational-alerts` cita
  `public_order`, e o `/metrics` só tem as séries da cota de **cotação**
  (`metrics.service.ts:339-353,520-536`) — nada de ticket criado, recusado por teto, ou
  taxa de rejeição por operador. O 503 do teto, que é o sinal mais forte que o sistema
  tem, não vira métrica nem alerta. O ataque só é percebido pela cozinha, quando a comida
  já foi feita.
- **Mudança.** Três coisas, no padrão que já existe:
  - contadores em `/metrics`: tickets criados, recusados por teto (por motivo), rejeitados
    pelo operador, e **degradação do throttler por IP** (hoje inexistente — espelhar
    `observeQuoteQuotaDegraded`);
  - regra de alerta operacional "enxurrada no link público", disparada por recusa por teto
    e por taxa de rejeição do operador acima do normal da filial;
  - **cardinalidade:** a filial vai para o log hasheado (`opaqueOperationalRef`), **não**
    para o rótulo da série — a razão está escrita em `quote-quota.service.ts:120-130` e
    `metrics.service.spec.ts` afirma que este `/metrics` não carrega identificador de
    cliente. O número por filial já tem casa: o `GET /v1/storefront/config` autenticado.
- **Onde.** `public-order.service.ts:511-517`; `observability/metrics.service.ts`;
  `rate-limit/redis-throttler.storage.ts:114-126`; regra nova em `src/operational-alerts/`.
- **Como se prova.** Spec de métrica: estourar o teto → a série de recusa incrementa e o
  corpo do `/metrics` **não contém** `tenantId` nem `branchId` (asserção negativa, no
  mesmo estilo de `metrics.service.spec.ts`). Spec do alerta: N recusas na janela → uma
  linha de alerta, e a segunda janela não duplica.

---

**AF8. O caminho automático ganha teto próprio, mais baixo que o humano**

- **Problema.** Com autoaceite ligado, o freio agregado é o mesmo do caminho humano — e
  o dano é muito maior, porque não há olho nenhum entre o trote e a produção (desfecho (c)
  da §2.2), incluindo a baixa de estoque que pode tirar produto do ar para o salão.
- **Mudança.** Teto próprio (pedidos/hora **e** valor/hora) para o caminho automático,
  necessariamente ≤ o teto da fila humana; quando ele fecha, o ticket **não é recusado** —
  cai para revisão humana. Isto é uma trava do autoaceite; a implementação do autoaceite
  em si é da §C2 do plano do link, mas **aquele texto está desatualizado** (§8.2): o
  autoaceite já funciona hoje, então esta trava é urgente e não pode esperar C2.
- **Onde.** `public-order.service.ts:338-340`; `public-order-inbox.service.ts:145-170`.
- **Como se prova.** Spec: com `autoAccept=true`, retirada e teto automático `k`, criar
  `k+1` pedidos → `k` viram `Order`, o último fica `PENDING_REVIEW` com log explicando a
  trava; nenhum é rejeitado.

---

**AF9. A cotação para de ser um ralo silencioso**

- **Problema.** O ataque (d) da §2.2. A cota já existe, já é atômica e já mede — falta o
  **aviso** e falta uma barreira barata de identidade. E quando a cota fecha, quem paga é
  o cliente honesto de entrega.
- **Mudança.** (a) A recusa por cota dispara o mesmo alerta de AF7 ("a loja está sem
  cotação de entrega até HH:MM"), que hoje só existe como `logger.warn`; (b) a cotação
  passa a exigir vínculo com uma **sessão de carrinho** já emitida pelo servidor — o app
  já tem o conceito (`state/quote-session.ts`), então é amarrar o que existe, não inventar
  identidade nova; (c) a resposta 429/503 informa o tempo real de espera (§UX3), porque
  hoje ela manda "aguarde alguns segundos" contra uma janela de dez minutos.
- **Onde.** `public-store.controller.ts:181-271`; `quote-quota.service.ts:118-130`;
  `apps/menu/src/state/quote-session.ts`.
- **Como se prova.** Spec: cota estourada → uma linha de alerta e `Retry-After` coerente
  com o `resetInMs` da reserva. Spec do vínculo: `POST /quote` sem sessão válida → 400,
  com sessão → 200; e `pnpm --filter @restaurant-os/menu test` cobrindo a emissão da
  sessão no módulo puro.

---

#### Camada 1 — Identidade leve (atrito: **baixo**, e recai só sobre quem é novo)

**AF10. Pré-pagamento seletivo — a única defesa que muda a economia do ataque**

Está descrita inteira na §3, porque é ao mesmo tempo defesa e produto. O resumo aqui:
enquanto nenhum pedido do link puder nascer pago, **toda** defesa contra "produz e
ninguém paga" é comportamental (teto, isca, olho do operador). Exigir pagamento — mesmo
que só acima de um valor, ou só a partir do segundo pedido do mesmo remetente na hora —
é o que faz o ataque custar alguma coisa. Atrito: exclui quem não tem meio digital ou não
confia em pagar antes, e a perda é **silenciosa**. Por isso é seletivo, nunca universal.

**AF11. Confirmação humana por contato de volta (atrito: alto, mas só no caso raro)**

- **Problema.** O pedido estranho que nenhuma regra classifica bem: valor muito acima do
  padrão daquela filial, composição atípica, endereço confuso.
- **Mudança.** Nenhuma rota nova e nenhuma credencial: o selo de reincidência de AF4(a) e
  o teto de valor de AF5 já marcam o ticket; o operador liga com o telefone dele. O que o
  sistema acrescenta é **o botão que monta a mensagem** — e esse botão é a Camada 1 da
  §B4 do plano do link (`wa.me` com texto pronto). **Não construir duas vezes.**
- **Atrito.** Cliente honesto pode ler como desconfiança, e consome pessoa no pico, que é
  quando o pedido suspeito aparece. Não escala, e por isso nunca vira rotina.

---

#### Camada 2 — Desafio (atrito: **médio a alto**; ver §2.6 antes de construir)

Verificação de telefone por código (SMS/OTP), captcha e proof-of-work moram aqui. Estado
real: **não existe nenhum provedor de captcha no repositório** (grep por
captcha/turnstile/hcaptcha/recaptcha/altcha em `services/api`: vazio) e nenhuma chave
correspondente em `src/config/env.schema.ts`. OTP depende do mesmo gateway de mensagem
que a §B4-camada-2 do plano do link já lista como parede externa.

### 2.5 A escada, e não a pilha

As camadas acima **não devem ser somadas**. Cada mecanismo aplicado a todo mundo é um
imposto sobre o cliente honesto; somados viram um checkout que ninguém termina. O desenho
correto é uma escada aplicada **uma vez por pedido**:

```
passa direto  →  marca na fila (AF4a)  →  revisão humana obrigatória (AF8/AF11)
              →  exige pagamento antecipado (AF10)  →  recusa
```

O degrau é escolhido pelos sinais que **já existem ou nascem barato**: primeiro pedido
daquele remetente, valor contra a distribuição da filial, modalidade, reincidência de
IP hasheado e de telefone, velocidade. Nunca por acumulação de todos.

### 2.6 O que ligar PRIMEIRO — recomendação explícita

**Ligar já, nesta ordem, e é tudo código puro sem nenhuma credencial:**

1. **AF1** — uma linha no DTO e uma no serviço. Restaura a única barreira por requisição
   que existe entre um script de 20 linhas e a caixa de entrada. Atrito ao cliente
   honesto: **zero** (o app já envia o campo sempre).
2. **AF3** — impede que a defesa vire negação de venda. Sem isso, quanto mais o sistema se
   defende, mais o restaurante perde. Atrito: **zero**.
3. **AF4(a)** — dar ao operador o sinal de reincidência que o banco já guarda. É a maior
   melhora de decisão por menor esforço do documento inteiro. Atrito: **zero**.
4. **AF6** — tirar do atacante o poder de decidir quando a loja sai do ar. Enquanto o
   único botão for "despublicar", toda a §2 é teórica no dia do ataque.
5. **AF2** — atomicidade. Vem depois de 1–4 porque o padrão já está escrito ao lado e a
   janela de exploração exige rajada simultânea, não um script sequencial.
6. **AF7** — sem métrica, ninguém sabe se 1–5 funcionaram. É o que transforma as próximas
   decisões em medição em vez de argumento.

**Ligar em seguida:** AF5 e AF8 (o teto que fala em dinheiro e a trava do caminho
automático), depois AF9.

**Só depois:** AF10 (§3), porque envolve migração de schema e uma decisão do dono.

### 2.7 O que é EXAGERO para o tamanho deste negócio

Dito de forma direta, para ninguém gastar semana nisso:

| Mecanismo | Por que é exagero **aqui** |
| --- | --- |
| **Captcha ou proof-of-work no envio** | Custa uma rota pública nova (que quebra `route-authentication-contract.spec.ts` até ser declarada), um provedor externo ou um verificador próprio, e **não** para um atacante determinado — para o script de 20 linhas, AF1+AF2+AF4 já param, com zero atrito. Reavaliar **só** se as métricas de AF7 mostrarem enxurrada sobrevivendo às camadas 0. |
| **Verificação de telefone (OTP) em todo primeiro pedido** | É o atrito mais subestimado do fluxo: sai do app, espera a mensagem, volta, digita — em rede ruim derruba pedido. Tem custo por mensagem, depende de credencial que não existe, e números virtuais descartáveis reduzem a eficácia. Só faz sentido **escalonado**, no degrau de risco, e depois que AF10 existir. |
| **Lista de bloqueio (telefone/IP/endereço)** | Pior perfil de erro do conjunto: o falso positivo bane um cliente honesto **de forma invisível** — ele some e a loja nunca fica sabendo. Identificadores são reciclados (telefone reatribuído, endereço muda de morador). Se um dia entrar, entra com motivo registrado, autor e **prazo de expiração** — nunca uma lista que só cresce. |
| **Fingerprint de dispositivo** | Impreciso por natureza, degrada com as proteções de privacidade dos navegadores, e adiciona uma superfície de dado pessoal para justificar sob LGPD. O `sourceIpHash` já entrega o mesmo sinal com uma fração do custo e sem guardar endereço. |
| **Antifraude por machine learning** | Não há volume para treinar nada, e a decisão precisa ser **explicável ao operador** no momento do aceite. Um contador legível vence um score opaco quando quem decide é uma pessoa com a cozinha lotada. |

---

## 3. Pagamento online — defesa e produto ao mesmo tempo

### 3.1 A situação, sem folclore

O gateway Pix **existe, está completo e está desligado**. Criar QR, consultar, estornar
com validação por centavo, liquidação exactly-once que não confia no webhook,
reconciliador de cobrança travada, integração com o caixa: tudo escrito e coberto por
harness de contrato com PagSeguro falso e 10 goldens. O que falta não é maturidade de
código — é (a) credencial e (b) **um caminho de dados para cobrar um pedido que ainda não
tem conta**.

`PIX_ONLINE` é recusado por uma constante literal no call site
(`public-order.service.ts:272`), e o app do cliente nem consegue emitir o valor: o tipo
`PaymentIntent` em `apps/menu/src/api.ts:54-57` exclui `PIX_ONLINE`.

### 3.2 O bloqueio estrutural real

`PaymentCharge.billId` é **obrigatório** e `createPixCharge` abre com `lockBillForUpdate`.
O ticket anônimo não cria `Bill` — cria uma linha de `PublicOrderTicket`. Logo **não
existe caminho de dados** para uma cobrança nascer antes do aceite. Consequência em
cadeia: `refundSettledCharge` exige `status === 'SETTLED'`, que exige liquidação numa
`Bill` — então também não há devolução possível para um cliente do link.

Isto, e **não** a ausência de `refund` no cliente do provedor (§1.2), é o que sustenta a
decisão de manter `PIX_ONLINE` desligado.

### 3.3 O que dá para fazer SEM credencial de parceiro

Tudo abaixo é código puro, provável contra o `FakePagSeguroTransport` que já existe.

---

**PG1. Desacoplar a cobrança da conta**

- **Problema.** §3.2.
- **Mudança.** `PaymentCharge.billId` vira opcional e ganha irmão `publicOrderTicketId`,
  com invariante de que **exatamente um** dos dois é não nulo (constraint no banco, não só
  no código). `createPixCharge` passa a aceitar os dois alvos; quando o alvo é ticket, não
  há `lockBillForUpdate` — há CAS no status do ticket. No aceite, a cobrança liquidada
  **migra** para a `Bill` recém-criada, e é aí que ela entra no caixa pelo caminho
  canônico que já funciona (`bills.service.ts:1295-1300,1472-1486`).
- **Onde.** `schema.prisma` (model `PaymentCharge`, ~:2242) + migração;
  `payments/payment-charges.service.ts:89-312`; `public-store/public-order-inbox.service.ts`
  (a migração da cobrança no aceite).
- **Como se prova.** `pix-charge-lifecycle.integration.spec.ts` estendido com o alvo
  ticket: criar cobrança sobre ticket → pagar (fake) → aceitar → a `Bill` nasce com o
  pagamento `PIX_EXTERNAL` já registrado e o caixa aberto vinculado; e a asserção de
  invariante: cobrança com os dois alvos preenchidos → erro do banco.

---

**PG2. Estorno automático quando a loja recusa um pedido pago**

- **Problema.** É a razão declarada para não ligar pré-pagamento: recusar um pedido já
  pago viraria estorno manual no painel do provedor, com o cliente no telefone. Com PG1
  feito, o caminho existe — e `refundPixCharge` já está completo.
- **Mudança.** Rejeitar um ticket com cobrança liquidada dispara o estorno pelo caminho
  canônico (provedor-primeiro, marcadores `REFUND_ATTEMPT`/`REFUND_UNSETTLED`, validação
  por centavo). A expiração do ticket em 6 h faz o mesmo. O cliente vê no acompanhamento
  que o estorno foi solicitado, com o prazo declarado por método.
- **Onde.** `payment-charges.service.ts:516-520` (a trava de `SETTLED`, que passa a
  aceitar o alvo ticket); `public-order-inbox.service.ts` (rejeição e expiração).
- **Como se prova.** Spec com transporte falso: pagar → rejeitar → uma chamada de refund
  com `idempotencyKey` derivada da cobrança; rejeitar duas vezes → **uma** chamada;
  comprovante com valor diferente → `PAGSEGURO_REFUND_MISMATCH` e nada é marcado como
  devolvido.

---

**PG3. A regra de quando o pagamento é exigido (o elo com a §2)**

- **Problema.** Ligar pré-pagamento para todo mundo troca fraude por faturamento — e a
  perda é invisível. Ligar para ninguém deixa a §2 inteira sem a única defesa que muda a
  economia do ataque.
- **Mudança.** `onlinePixEnabled` deixa de ser literal e vira **política por filial** em
  `BranchSettings`, com três estados: desligado (hoje), **oferecido** (o cliente escolhe) e
  **exigido por regra**. A regra é composta pelos sinais que a §2 já produz: acima de um
  valor derivado da filial, ou a partir do segundo pedido do mesmo remetente na hora
  (AF4), ou quando o teto de valor (AF5) está próximo de fechar. Cliente que já pediu e
  foi entregue nunca vê a exigência.
- **Onde.** `public-order.service.ts:269-273`; `payment-intent.ts:33-41`;
  `apps/menu/src/api.ts:54-57` e `components/PaymentSelector.tsx:30-49` (a opção nova);
  tela de QR/status no fluxo de `screens/CheckoutScreen.tsx`.
- **Como se prova.** Spec de política: com regra "exigido acima de V", pedido abaixo de V
  aceita `CASH_ON_DELIVERY`; acima de V recusa e só aceita `PIX_ONLINE`; com a política
  desligada, `PIX_ONLINE` continua devolvendo 400 (o comportamento de hoje não regride).
  Do lado do cliente: `pnpm --filter @restaurant-os/menu test` cobrindo o módulo puro que
  decide quais formas aparecem.

---

**PG4. A intenção de pagamento para de morrer no aceite**

- **Problema.** A fila do operador **já vê** o troco (`public-order-inbox.service.ts:103-106`
  seleciona `paymentIntent`, `cashTenderedCents`, `cashChangeCents`), mas o `select` do
  **aceite** (`:186-208`) omite os três, e o `tx.deliveryOrder.create` (`:354-395`) não
  seta `paymentMethod` — coluna que existe em `schema.prisma:1691`. O troco que o servidor
  calculou e congelou justamente para o entregador não ser pego de surpresa não chega ao
  entregador, e o operador re-seleciona o método na liquidação.
- **Mudança.** Incluir os três campos no `select` do aceite e mapear `paymentIntent` →
  `PaymentMethod` na criação do `DeliveryOrder`, com o troco visível para quem sai com a
  comida.
- **Onde.** `public-order-inbox.service.ts:186-208,354-395`.
- **Como se prova.** `delivery-journey.integration.spec.ts`: aceitar ticket com
  `CASH_ON_DELIVERY` e troco → o `DeliveryOrder` nasce com `paymentMethod` correspondente
  e o troco legível na Central. Hoje esse teste falha.

### 3.4 O que ESPERA por credencial ou decisão do dono

| Item | Parede | Quem destrava | O que já fica pronto antes |
| --- | --- | --- | --- |
| **Pix online em produção** | `BLK-PIX-001` (`docs/program/blockers.md:131-137`) — `BLOCKED_EXTERNAL_TOKEN`. Sem `PAGSEGURO_TOKEN` o gateway responde `ServiceUnavailable`, o reconciliador é no-op e não há chamada de rede (`env.schema.ts:875-876`; `pagseguro.client.ts:84-92`). O default é `sandbox`; produção exige opt-in explícito | Dono/Finance: confirmar provider, concluir KYC, colocar a credencial no cofre | PG1–PG4 inteiros, provados contra o transporte falso e os goldens |
| **Conciliação D+1 contra o extrato** | Mesma `BLK-PIX-001`: "evidência que fecha: charge limitada, callback perdido, refund e **reconciliação D+1**". Não há endpoint de extrato em `pagseguro.client.ts` (só create/consult/refund), e sem credencial real não existe extrato para bater | Dono/Finance | O desenho do serviço irmão e o formato do relatório de divergência |
| **Cartão online** | `BLK-CARD-001` (`blockers.md:163-169`) — `BLOCKED_EXTERNAL_CONTRACT`: aprovar provider/modelo, KYC, 3DS, antifraude e **escopo PCI** | Dono/Payments/Legal | Nada além do adapter token-only que as portas já sugerem. **Não começar** antes da decisão: é escopo regulatório, não feature incremental |
| **Política de exigência de pré-pagamento** | Decisão de produto, não credencial: quanto de faturamento o dono aceita perder para fechar o trote | Dono | PG3 inteiro, com a política default = desligada |

> **Observação de risco que o dono precisa ler antes de decidir:** pré-pagamento por
> **cartão** elimina o trote e **aumenta** a exposição a estorno — a loja entrega e o
> dinheiro volta depois via contestação, com produto perecível já consumido. Pré-pagamento
> por **Pix** fecha os dois riscos, e é o instrumento que já está construído aqui. Confundir
> os dois é o erro mais comum nesta decisão.

---

## 4. Personalização — o que a loja mostra do jeito dela

Hoje duas lojas diferentes abrem com o **mesmo cabeçalho de texto**, e a única diferença
possível é um logo de 3,25rem — que **nenhum dono consegue configurar**, porque o campo
não existe na tela. O próprio código admite: "Sem capa real, não inventamos fotografia de
comida" (`StoreIdentity.tsx:19-21`).

---

**PZ1. O logo ganha o campo que falta (o backend inteiro já está pronto)**

- **Problema.** `logoUrl` existe no DTO (`update-storefront.dto.ts:69`), na escrita
  (`storefront-admin.service.ts:319-330`), na leitura (`:107`) e no tipo do front
  (`apps/web/src/lib/api.ts:8503,8523`) — e `StorefrontPanel.tsx` não tem um único input
  para ele. Grep por `logo` em `apps/web/src/components/settings/`: vazio. Na prática,
  pôr logo hoje exige chamar o `PUT` na mão. A personalização visual que existe é
  **inalcançável**.
- **Mudança.** Uma `<section className="sfp__block">` nova, entre o bloco de preparo
  (`:261`) e o bloco de aviso (`:294`), com pré-visualização do que o cliente vai ver e o
  mesmo fallback de iniciais do storefront, para o dono não descobrir o fallback pelo
  cliente.
- **Onde.** `apps/web/src/components/settings/StorefrontPanel.tsx`.
- **Como se prova.** Teste do gate de navegador do admin (`check:web:browser`, que **já**
  cobre `apps/web`): salvar uma URL de logo, recarregar e ver o valor persistido; e o
  `GET /v1/storefront/config` devolvendo o mesmo valor.

---

**PZ2. A cor da filial pinta a paleta inteira (é bug de acessibilidade, não estética)**

- **Problema.** `App.tsx:155-160` seta só `--ros-brand-action` e `--ros-brand`. Ficam com
  o terracota padrão: `--ros-on-brand` (a cor do **texto sobre o accent**, 12 usos nos CSS
  do storefront), `--ros-brand-soft` (17 usos, incluindo o fundo do aviso do topo) e
  `--ros-brand-strong` (4 usos). Uma filial que escolher amarelo ou lima recebe **texto
  branco sobre ele** — ilegível — e um aviso de topo cor-de-rosa que não combina com nada.
  O próprio `shop.css:9-14` mede e avisa: "BRANCO sobre coral 2,82:1 REPROVA".
- **Mudança.** Portar `accentBlock`/`onBrand` de `apps/web/src/design-system/v2/accent-runtime.ts:68-80`
  — que já calcula luminância WCAG e deriva `strong`/`soft`/`on-brand` — para um módulo
  compartilhado consumido pelos dois apps. É a mesma matemática, já escrita e testada do
  outro lado.
- **Onde.** `apps/menu/src/App.tsx:155-160`; extração de `accent-runtime.ts:55-95`.
- **Como se prova.** Teste puro no módulo extraído (`node --test`): para uma tabela de
  accents (claro, escuro, saturado), `onBrand` devolve a cor cujo contraste contra o
  accent é ≥ 4,5:1 — asserção com a fórmula WCAG calculada no teste, não olhada na tela.

---

**PZ3. O payload da loja passa a carregar a identidade (uma extensão, sete campos)**

- **Problema.** Sete dados existem e **não viajam** para o cliente:
  - **endereço físico** — `Branch.addressLabel:631` existe; a retirada vem ligada por
    padrão e o app diz "Retirada no balcão" / "Você busca no restaurante" (`strings.ts:24,143`)
    **sem nunca dizer qual balcão**. O cliente termina o pedido e procura o restaurante no
    Google;
  - **telefone/WhatsApp** — quatro frases mandam o cliente falar com a loja sem dar como
    (`strings.ts:39,265,300,316`): quatro becos sem saída;
  - **`timezone`** — é resolvido (`public-store-resolver.service.ts:100`) e **descartado**;
    `DoneScreen.tsx:191` formata a hora do pedido no fuso do **aparelho**;
  - **tetos do pedido** (`publicOrderMaxTotalCents`, `publicOrderMaxItems`) — o cliente
    monta R$ 600 de sacola, digita nome, telefone e endereço, e só então leva "O pedido
    passou do limite aceito pelo link" (`strings.ts:299`). É exatamente o erro de UX que o
    payload **já corrigiu** para o troco, com o motivo escrito em
    `public-store.controller.ts:101-102`;
  - **descrição da loja** ("sobre") — não existe; `notice` é aviso do dia, some quando
    limpo, e não diz o que a casa faz para quem chegou pelo Instagram;
  - **capa/banner** — não existe campo em lugar nenhum.
- **Mudança.** Estender o retorno de `public-store.controller.ts:87-114` com
  `addressLabel`, `contactPhone`, `timezone`, `maxTotalCents`, `maxItems`, `description` e
  `coverUrl`; campos novos em `Branch`/`BranchSettings` ao lado dos que já existem; e o
  consumo nas telas — cabeçalho, `DoneScreen` (endereço da retirada, hora no fuso da
  filial), sacola (teto antes de digitar), telas de erro (caminho para falar com a loja).
- **Onde.** `schema.prisma` (`Branch` ~:657 e `BranchSettings` ~:938) + migração;
  `public-store-resolver.service.ts:5-13,80-101`; `public-store.controller.ts:87-114`;
  `storefront-admin.service.ts:17-46` e `StorefrontPanel.tsx`; `apps/menu/src/components/StoreIdentity.tsx`,
  `screens/DoneScreen.tsx:137-191`, `components/OrderPanel.tsx`, `state/menu-view.ts`.
- **Como se prova.** Spec do storefront com **asserção de conjunto** sobre as chaves da
  resposta (o mesmo estilo que a §B2.3 do plano do link fixa para `GET /t/:token`) — chave
  a mais quebra o teste, o que impede alargamento por conveniência. Teste puro:
  `minimumOrderState` e o novo `maximumOrderState` bloqueiam o CTA **antes** do checkout.

---

**PZ4. Ordem da vitrine (hoje a vitrine é alfabética)**

- **Problema.** `Product` **não tem** `sortOrder` (`schema.prisma:1768-1809`) e o cardápio
  público ordena por nome (`public-menu.service.ts:107`). O restaurante não consegue pôr o
  carro-chefe em primeiro. `Category` tem `sortOrder` e `isActive`, e é toda a curadoria
  que existe.
- **Mudança.** `sortOrder` em `Product` (default derivado da ordem alfabética atual, para
  a migração não embaralhar nada), o `orderBy` do cardápio público passa a usá-lo, e a
  tela de produtos do admin ganha reordenação.
- **Onde.** `schema.prisma:1768` + migração; `public-menu.service.ts:107`;
  `apps/web/src/components/menu/`.
- **Como se prova.** Spec: dois produtos com `sortOrder` invertido em relação ao nome →
  `GET /menu` devolve na ordem do `sortOrder`; migração aplicada em base com produtos
  existentes → a ordem devolvida é idêntica à de antes.

---

**PZ5. Upload de imagem — a parede que faz o cardápio ficar sem foto**

- **Problema.** **Não existe upload em lugar nenhum do sistema.** Greps por
  `FileInterceptor`, `multer`, `multipart/form-data`, `@UploadedFile`, `type="file"`,
  `presign`, `putObject`: zero em `services/api/src`, `apps/web/src` e `apps/menu/src`.
  Todo caminho de imagem é uma **string de URL colada** (`ProductForm.tsx:263-265`). O dono
  precisa hospedar as fotos em outro lugar antes de usar o sistema — é essa barreira que
  faz o card cair no fallback de iniciais.
- **Mudança.** Módulo de mídia novo, com upload por URL pré-assinada (o navegador manda
  direto para o storage; a API assina e registra), limite de tamanho e tipo, e derivação de
  tamanhos para não servir foto de 4 MB em rede móvel.
- **Depende de decisão do dono.** Qual storage (S3 / R2 / volume no Railway). É parede de
  **infraestrutura**, não de código. Nota útil: a CSP da loja **já** permite
  `img-src 'self' data: https:` (`apps/menu/vite.config.ts:160`), então qualquer host HTTPS
  já funciona hoje — o que trava é o dono não ter onde hospedar.
- **Como se prova.** Depois da decisão: spec de assinatura (tipo não permitido → 400;
  tamanho acima do teto → 400) e teste de ponta a ponta com storage falso.

---

**PZ6. Identidade de compartilhamento (o link circula como card branco)**

- **Problema.** `apps/menu/index.html` tem 17 linhas: `<title>Peça online</title>`
  genérico, `theme-color` fixo em `#f3efe7`/`#171719`, **nenhum** `og:image`, `og:title`
  ou `<link rel="icon">`. O título só é corrigido depois que o JS roda (`App.tsx:163`). O
  link é feito para circular no WhatsApp e no Instagram — e circula sem foto, sem nome de
  restaurante e sem ícone. A cor da barra do navegador também ignora o accent da filial.
- **Mudança.** O HTML deixa de ser o mesmo bytes-a-bytes para toda loja: `serve.mjs` passa
  a injetar `og:title`, `og:image` (a capa de PZ3), `theme-color` (o accent de PZ2) e
  favicon **por slug**, com cache curto. É injeção de meta tags no servidor estático, não
  SSR do app.
- **Onde.** `apps/menu/serve.mjs`; `apps/menu/index.html`.
- **Depende de PZ2 e PZ3** (não há o que injetar antes deles).
- **Como se prova.** Teste do próprio `serve.mjs`: requisitar `/pedir/<slug>` de duas
  lojas diferentes → os dois HTMLs têm `og:title` diferentes e `theme-color` igual ao
  accent de cada uma; requisitar slug inexistente → o mesmo 404 uniforme de hoje, sem
  vazar existência.

---

**Duas coisas de personalização que este plano NÃO cobre porque já têm dono:**

- **Horário de funcionamento** (hoje "aberto" = existe turno de caixa aberto) → é a §C1 do
  [`plano-link-publico.md`](plano-link-publico.md). PZ3 e PZ6 dependem dela para dizer
  "reabre às HH:MM"; **não implementar aqui**.
- **Cardápio próprio do link** (preço/foto separados do interno) → recusado
  explicitamente na §6 daquele plano, pelo motivo certo: duas verdades de preço é como o
  aceite passa a divergir do que o cliente viu.

---

## 5. UI/UX — o que muda, em qual tela, e como se mede

### 5.0 A régua, antes de qualquer mudança

**UX0. Criar o instrumento de medição (esta frente vem primeiro, sem exceção)**

- **Problema.** O storefront **não tem gate de navegador**. `check:web:browser` mira
  `apps/web`. O único teste de `apps/menu` é `node --test ./src/state/*.test.ts` (três
  módulos puros: `menu-view`, `modifiers`, `quote-session`). Sem instrumento, toda
  afirmação da §5 é argumento — e neste repositório argumento plausível com verde local já
  produziu vermelho no CI três vezes na mesma sessão.
- **Mudança.** Um gate determinístico para `apps/menu`, no mesmo padrão do de `apps/web`,
  medindo **três números por percurso** e um conjunto de invariantes:
  - **passos até concluir** (interações do primeiro toque ao pedido enviado);
  - **campos digitados**;
  - **pontos de abandono**: controle que não responde ao toque, CTA fora da dobra, alvo
    abaixo de 44 px em controle destrutivo, e contraste abaixo de 4,5:1 em texto.
  Determinismo é requisito, não desejo: o gate de `apps/web` já reprovou **por sorteio**
  uma vez, e a causa era socket reconectando para sempre onde não havia servidor. O gate do
  storefront não tem socket, mas tem `setInterval` de status (60 s) e de acompanhamento
  (15 s) — ambos precisam ser controlados pelo harness.
- **Baseline a congelar no primeiro run** (medido no código, hoje):
  | Percurso | Passos | Campos digitados |
  | --- | --- | --- |
  | Retirada, item sem complemento | 6 | 2 (telefone, nome) |
  | Entrega, item sem complemento | 8 obrigatórios (+2 se ajustar o pino) | 4 (telefone, nome, CEP, número) |
  | Item com complemento | +2 toques, +1 por grupo obrigatório | 0 |
- **Onde.** `restaurant-os/scripts/` (irmão de `check-web-browser-quality.mjs`); script
  novo em `package.json` da raiz; `apps/menu/package.json` (alvo de preview).
- **Como se prova.** O gate roda, congela o baseline acima e **falha** quando um número
  piora. Rodar por **PowerShell** — o gate irmão tem essa restrição documentada.

### 5.1 As frentes de tela

---

**UX1. O total do botão nunca pode ser diferente do total confirmado**

- **Tela.** Cardápio (reconciliação) e confirmação.
- **Problema.** Dois defeitos que produzem a mesma falha, e é a mais cara de todas porque
  acontece **depois** do commit do cliente:
  1. A reconciliação compara o preço da **linha** (que já inclui complementos, `cart.ts:6`)
     com o preço **base** do cardápio (`App.tsx:184-189` monta o Map só com `item.priceCents`).
     Toda linha com complemento pago é marcada como "mudou de preço" e é **rebaixada** ao
     base (`cart.ts:225,233`). Cliente que monta um lanche com bacon, fecha a aba e volta
     leva um alerta falso ("passou de R$ 38,00 para R$ 32,00" — uma queda que a loja nunca
     fez), a sacola passa a somar **menos** do que o servidor vai cobrar, e a divergência só
     aparece na confirmação, onde o total vem do servidor.
  2. O honeypot é um input com rótulo literal **`Website`** fora da tela
     (`CheckoutScreen.tsx:427-438`). Se qualquer autofill o preencher, o servidor devolve
     **sucesso falso** com token que não resolve e `totalCents: 0` — e o cliente fica
     esperando comida que nunca foi pedida, olhando "Total R$ 0,00".
- **Mudança.** (1) A reconciliação recalcula `extraCents(item, fromChoices(line.modifiers))`
  antes de comparar, e só marca mudança real. (2) O campo-isca perde o nome que atrai
  autofill e ganha `autocomplete="off"` real; e a tela **recusa** exibir confirmação quando
  `totalCents === 0`, mostrando falha em vez de sucesso. A resposta opaca do servidor é
  proposital contra robôs e **não muda** — a defesa possível é toda no cliente.
- **Onde.** `App.tsx:184-189`; `state/cart.ts:211-241`; `CheckoutScreen.tsx:427-438`;
  `screens/DoneScreen.tsx`.
- **Como se mede.** Teste puro em `state/cart.test.ts` (novo): linha com complemento pago,
  cardápio inalterado → `reconcile` devolve `[]` e o `priceCents` não muda. Hoje devolve
  `repriced`. E invariante no gate UX0: **zero** telas de confirmação com total zerado.

---

**UX2. Corrigir o pedido sem perder o pedido**

- **Tela.** Camada da sacola (celular) e checkout.
- **Problema.** Quatro defeitos que se somam num único desfecho — "quero tirar o
  refrigerante" vira "perdi o lanche":
  1. No celular o painel lateral está escondido (`< 62rem`), então **Remover só existe
     dentro do drawer**; e o "Desfazer" (`z-index: 50`, `shop-v2.css:1417`) é renderizado
     **atrás** da camada (`z-index: 60`, `:964`) e some sozinho em 6 s. Remoção é
     irreversível no celular.
  2. Editar e Remover são texto de 0.75rem com `padding: 0` e 0.4rem entre si
     (`shop-v2.css:759-775`): alvo real de ~16 px, um deles destrutivo. O stepper tem 36 px
     (`:857-861`), contra 44 px dos alvos principais.
  3. O CTA "Continuar" **não é fixo** no drawer: fica no fim do corpo rolável
     (`App.tsx:489` não passa a prop `footer`, que o `Sheet` já suporta em `Sheet.tsx:122` e
     que o `ProductConfigurator` já usa). Com 6–8 itens — o pedido de família, o de maior
     ticket — o botão nasce abaixo da dobra.
  4. O checkout é **somente leitura** (`CheckoutScreen.tsx:208-223`: `<li>` com três
     `<span>`, nenhum controle). Corrigir uma quantidade exige voltar dois passos.
- **Mudança.** Undo acima da camada (ou dentro dela); alvos de 44 px nos controles de
  correção, com Remover afastado de Editar; `footer` no `Sheet` da sacola; e o `OrderPanel`
  (que **já tem** stepper) reusado no resumo do checkout.
- **Onde.** `shop-v2.css:964,1417,759-775,857-861`; `App.tsx:489,508-521`;
  `screens/CheckoutScreen.tsx:208-223`.
- **Como se mede.** No gate UX0: **passos para corrigir uma quantidade a partir do
  checkout** cai de 5 (voltar → abrir sacola → ajustar → Continuar → rolar) para 1; zero
  alvos abaixo de 44 px em controle destrutivo; CTA da sacola visível sem rolar com 8
  itens.

---

**UX3. Todo bloqueio se explica no ponto do toque**

- **Tela.** Checkout, endereço e cardápio de loja fechada.
- **Problema.** O app tem uma doutrina boa — bloqueio explicado no lugar do CTA — e três
  lugares que a violam:
  1. O pill de bloqueio é um `<p>` **inerte** com cara exata de botão desabilitado
     (`CheckoutScreen.tsx:471-474`; `AddressStep.tsx:438-445`, `cursor: default` em
     `shop.css:423-431`). Numa loja que só entrega, o cliente lê "Informe o endereço para
     enviar", toca, **nada acontece**, e o único caminho é um botão no meio da página até
     onde ele não rolou.
  2. Loja fechada: o card fica com aparência **normal** (a classe `is-soldout` só entra
     quando o item está indisponível, `ProductCard.tsx:45`) e o botão interno está
     `disabled` — tocar não faz nada e nada explica. O aviso "A loja está fechada agora"
     fica só no topo e rola embora. Quem chega pelo Instagram conclui que o site quebrou.
  3. O 429 da cotação diz "Aguarde alguns segundos e toque de novo" (`strings.ts:202-203`)
     contra uma janela de **dez minutos** (`public-store.controller.ts:177`). O cliente
     obedece, falha de novo, e desiste achando que o site está quebrado. Pior: o disparo
     **não foi dele** — a cotação roda sozinha a cada 420 ms de pausa no CEP, no número, no
     GPS e a cada confirmação de pino (`AddressStep.tsx:185-201`), então corrigir o número
     duas vezes já queima o orçamento.
- **Mudança.** (1) O pill vira `<button>` que leva ao passo que falta. (2) Loja fechada
  aplica estado visual ao card e responde ao toque com a explicação e o próximo horário
  (que vem da §C1 do plano do link). (3) Cotar no **blur** do número em vez de a cada
  pausa, debounce maior, e a frase de espera passa a usar o `Retry-After` real (AF9).
- **Onde.** `CheckoutScreen.tsx:471-474`; `AddressStep.tsx:185-201,438-445`;
  `ProductCard.tsx:40-52`; `strings.ts:202-203`.
- **Como se mede.** No gate UX0: **zero** controles com aparência de ação que não
  respondem ao toque (invariante). E a contagem de chamadas a `/quote` por endereço
  completo cai de ~4 (CEP, número em duas pausas, pino) para 1–2, medida no harness.

---

**UX4. A rede pode falhar sem a tela mentir**

- **Tela.** Cardápio (carga) e acompanhamento.
- **Problema.** Nenhuma requisição tem timeout ou retry: `api.ts:157` faz `await fetch`
  sem `signal`, sem `AbortSignal.timeout` e sem laço de retentativa. Em 3G ruim ou túnel, a
  promessa que nunca resolve deixa o esqueleto piscando **para sempre** — o fallback com
  "Tentar de novo" só aparece quando o fetch **rejeita**. E o acompanhamento engole falhas
  (`DoneScreen.tsx:91`, `.catch(() => undefined)`) e continua o polling de 15 s
  indefinidamente: token inválido ou pedido apagado ficam indistinguíveis de "a loja está
  demorando". Contraste que mostra que a casa já sabe fazer isso: o backend **tem** timeout
  no lugar equivalente (`AbortController` de 4 s no ViaCEP, `brazilian-address.ts:88-91`).
- **Mudança.** `AbortSignal.timeout` em toda requisição, com retry de uma tentativa nos
  métodos idempotentes (nunca no `POST /orders`, que já tem a garantia por
  `clientRequestId`); e estado de erro real no acompanhamento, com parada do polling após
  N falhas consecutivas e botão de tentar de novo.
- **Onde.** `apps/menu/src/api.ts:154-182`; `App.tsx:130,174`; `screens/DoneScreen.tsx:82-94`.
- **Como se mede.** No gate UX0, com a rede estrangulada pelo harness: o esqueleto vira
  estado de erro acionável em ≤ o timeout configurado, em vez de permanecer indefinidamente.

---

**UX5. Cada passo tem endereço (e o Voltar do celular volta)**

- **Tela.** Todas as transições de passo.
- **Problema.** Não há **nenhum** `pushState`/`replaceState`/`popstate` em `apps/menu/src`.
  Consequências: (a) o botão Voltar do Android no checkout **sai do site**; (b) a rolagem
  não é restaurada — o cliente rola até o meio do cardápio, toca "Continuar", e o checkout
  monta com o mesmo `scrollY`, jogando-o para o fim da página sem ver o CTA; (c) o foco de
  teclado cai no `body`, porque o `Sheet` devolve foco a um botão já desmontado
  (`Sheet.tsx:77`); (d) a lupa da barra reduzida é um botão morto em 2 dos 4 passos — o
  `searchRef` aponta para um input desmontado (`App.tsx:344-347`).
- **Mudança.** Um `pushState` por passo com `popstate` mapeado de volta; `scrollTo(0,0)` +
  foco no `<h1>` na troca; e a lupa só é renderizada onde a busca existe.
- **Onde.** `App.tsx:32,344-347,404,499-502`; `components/StoreIdentity.tsx:122-130`.
- **Como se mede.** No gate UX0: Voltar do navegador no checkout retorna ao cardápio (não
  sai do site); a posição de rolagem após a troca de passo é o topo; o elemento focado após
  a troca é o `<h1>` do passo novo.
- **Toca outro plano.** A **rota do token** (`/pedir/:slug/p/:token`) é a §B1 do
  [`plano-link-publico.md`](plano-link-publico.md) / §F2 do plano de entregas. UX5
  constrói o **roteador de passos**; B1 acrescenta a rota do pedido a esse roteador. Fazer
  UX5 primeiro faz B1 virar duas linhas; fazer B1 primeiro obriga a refazer o roteador.

---

**UX6. O cliente que volta não redigita**

- **Tela.** Checkout e endereço.
- **Problema.** Nome, telefone e rascunho de endereço vivem só em `useState`
  (`CheckoutScreen.tsx:71-73`; `App.tsx:102`) e o componente é desmontado a cada troca de
  passo — ir ao endereço e voltar já zera os campos. A única chamada de `localStorage` em
  todo `apps/menu/src` é a da sacola. É uma assimetria estranha: a sacola é persistida
  corretamente e a identidade não. O cliente recorrente — o que sustenta o restaurante —
  redigita telefone, nome, CEP e número em **todo** pedido.
- **Mudança.** Guardar nome, telefone e último endereço no dispositivo, com a mesma
  validação defensiva e o mesmo `try/catch` silencioso da sacola (aba anônima), e um gesto
  visível de "esquecer meus dados".
- **Depende de decisão do dono.** É PII no dispositivo do cliente: exige uma linha na
  base LGPD do produto (o repositório já tem `docs/lgpd-baseline-operacional.md`). É
  decisão, não credencial, e a mudança técnica é pequena.
- **Onde.** `apps/menu/src/state/` (store novo); `CheckoutScreen.tsx:71-73`; `App.tsx:102`.
- **Como se mede.** No gate UX0: o **segundo** pedido do mesmo dispositivo cai de 2 campos
  digitados para 0 na retirada, e de 4 para 2 na entrega (o número da casa continua sendo
  confirmado de propósito).
- **Toca outro plano.** A metade **servidor** disto — upsert em `Customer` no aceite — é a
  §D3 do plano do link. UX6 é só a metade do **dispositivo**, sem rota nova e sem PII nova
  no servidor.

---

**UX7. Acabamento medido**

- **Tela.** Confirmação, cardápio, camada.
- **Problema.** Três itens pequenos e verificados:
  1. `--ros-ink-faint` é `rgba(32,28,24,0.45)` (`shop.css:28`). O blend dá **2,84:1** sobre
     branco e **2,77:1** sobre o canvas — reprova até o mínimo de texto grande, e esses usos
     são de 0.75rem. É o estilo de "Guarde este link para acompanhar."
     (`shop-checkout.css:475`), a instrução **mais importante** da tela de confirmação, e
     dos contadores de item por categoria (`shop-v2.css:326-329`). O cabeçalho do CSS
     afirma contraste "medido, não estimado" para o par de marca — ninguém mediu o faint.
  2. A alça do bottom sheet é decorativa: `<div className="shop-sheet__grab" aria-hidden>`
     **sem nenhum handler** (`Sheet.tsx:96`). É o sinal universal de "arraste para baixo"; o
     cliente tenta, nada acontece, e precisa achar o X. Afordância que mente custa uma
     tentativa frustrada em cada abertura de produto.
  3. `screens/PaymentPicker.tsx` implementa um seletor de pagamento e troco completo, com
     `parseBrl` próprio, e **não é importado por ninguém** (grep retorna só a definição). O
     caminho vivo é `components/PaymentSelector.tsx` com `parseMoneyToCents`. Duas verdades
     sobre "como o cliente paga": a próxima correção de regra de troco tem 50% de chance de
     não chegar ao cliente.
- **Mudança.** Recalibrar `--ros-ink-faint` até passar 4,5:1 nos dois fundos (claro e
  escuro, `shop.css:28,64`); implementar o arrastar-para-fechar ou remover a alça; apagar
  `PaymentPicker.tsx`.
- **Onde.** `shop.css:28,64`; `components/Sheet.tsx:96`; `screens/PaymentPicker.tsx`.
- **Como se mede.** Invariante no gate UX0: nenhum texto abaixo de 4,5:1 — calculado pela
  fórmula WCAG no harness, não julgado a olho. E `grep PaymentPicker` volta vazio.

---

## 6. O que NÃO vai ser feito, e por quê

1. **Captcha, proof-of-work ou qualquer desafio no envio.** Custa uma rota pública nova
   (que quebra `route-authentication-contract.spec.ts:175` até ser declarada com
   justificativa de 40+ caracteres), não para atacante determinado, e as camadas 0 da §2
   param o script de 20 linhas com **zero** atrito. Reavaliar apenas se as métricas de AF7
   mostrarem enxurrada sobrevivendo — decisão por medição, não por medo.
2. **Verificação de telefone (OTP) universal.** Depende de credencial que não existe, tem
   custo por mensagem, é o passo onde mais gente desiste, e números virtuais descartáveis
   reduzem a eficácia. Se um dia entrar, entra **escalonada** e nunca no primeiro pedido de
   todo mundo.
3. **Lista de bloqueio.** Falso positivo bane cliente honesto de forma invisível e
   identificadores são reciclados. Sem prazo de expiração, motivo registrado e caminho de
   contestação, uma lista que só cresce vira faturamento perdido que ninguém percebe.
4. **Fingerprint de dispositivo.** Impreciso, degrada com as proteções dos navegadores, e
   cria superfície de dado pessoal nova para justificar. `sourceIpHash` já entrega o sinal.
5. **Cartão online.** `BLK-CARD-001` é `BLOCKED_EXTERNAL_CONTRACT`: provider, KYC, 3DS,
   antifraude e **escopo PCI** precisam ser aprovados com o dono antes da primeira linha.
   Começar antes é construir passivo regulatório.
6. **Conta com senha no storefront.** Já recusado na §6 do plano do link, pelo motivo
   certo; repetido aqui porque é a "solução" que sempre reaparece na conversa de
   antifraude. Barra pouca fraude (o fraudador cria conta) e barra muito cliente real.
7. **Tema e tipografia por filial.** `shop.css:18-19` crava as duas famílias e o
   claro/escuro segue o SO do visitante. Personalizar isso multiplica as combinações de
   contraste a garantir por filial, e o contraste **já está reprovando** com uma paleta só
   (UX7). Primeiro medir uma, depois pensar em N.
8. **Idioma configurável.** `strings.ts:1-14` declara "a página pública é pt-BR e ponto".
   Traduzir é um projeto, não um campo — e a moeda por filial já funciona
   (`schema.prisma:570`), então o caso real (loja em BRL) está atendido. O locale fixo em
   `strings.ts:329` só vira problema quando existir a segunda moeda.
9. **Antifraude por modelo estatístico.** Sem volume para treinar e sem explicabilidade
   para quem decide com a cozinha lotada.

---

## 7. Ordem de execução, com dependências reais

| Onda | Frentes | Por que nesta ordem |
| --- | --- | --- |
| **0 — Régua** | **UX0** | Sem instrumento, toda a §5 é argumento. É a única frente que bloqueia um bloco inteiro. Não depende de nada. |
| **1 — Parar a sangria (código puro, zero atrito)** | **AF1 → AF3 → AF4(a) → AF6 → AF2 → AF7** | AF1 e AF3 são uma linha cada e valem mais que tudo o que vem depois. AF4(a) dá ao operador o sinal que o banco já guarda. AF6 tira do atacante o poder de decidir quando a loja sai do ar. AF2 é atomicidade e reusa o Lua que já existe. AF7 fecha a onda porque é o que prova que ela funcionou. |
| **2 — Tetos que falam em dinheiro** | **AF5 → AF8 → AF4(b) → AF9** | AF5 depende de AF2 (a reserva atômica é o mesmo ponto de escrita) e de AF6 (o campo precisa ser configurável para nascer desligado). AF8 depende de AF5 (usa o mesmo teto de valor, mais baixo). AF4(b) só depois de AF7, porque barrar sem medir é como o falso positivo fica invisível. |
| **3 — Tela: o que causa perda de pedido** | **UX1 → UX2 → UX3 → UX4** | Todas dependem de UX0 (a régua). UX1 primeiro porque total errado é a única falha que acontece **depois** do commit do cliente. UX3 depende da §C1 do plano do link para a frase "reabre às HH:MM" — a parte do pill e do toque não depende de nada. |
| **4 — Identidade da loja** | **PZ1 → PZ2 → PZ3 → PZ4** | PZ1 é só tela sobre backend pronto. PZ2 é bug de acessibilidade e precisa vir antes de PZ3/PZ6, que injetam cor. PZ3 é uma migração e uma extensão de payload; PZ4 é outra migração e sai junto para não fazer duas. |
| **5 — Tela: o que causa retrabalho** | **UX5 → UX6 → UX7** | UX5 antes da §B1 do plano do link (a rota do token entra no roteador que UX5 cria). UX6 depende de decisão LGPD do dono. |
| **6 — Pagamento** | **PG1 → PG2 → PG4 → PG3** | PG1 é a migração que destrava tudo; PG2 depende dela; PG4 é independente e pequeno, entra aqui porque toca o mesmo `select` do aceite; PG3 por último porque é a política, e política sem estorno funcionando (PG2) é risco de reputação. |
| **7 — Preso em parede externa** | Pix em produção, conciliação D+1, PZ5, PZ6, cartão | Não começar sem: credencial no cofre (`BLK-PIX-001`), decisão de storage (PZ5), PZ2+PZ3 feitos (PZ6), aprovação de escopo PCI (`BLK-CARD-001`). |

**Definição de pronto, para toda frente:** o teste descrito na linha "Como se prova"
existe, **falha antes** da mudança e **passa depois** — verificado pelo comando, não pelo
argumento.

**Duas frentes que podem ser feitas por qualquer um a qualquer momento, sem dependência:**
AF1 e PZ1.

---

## 8. Onde este plano toca os outros dois

### 8.1 Fronteiras — quem faz o quê

| Assunto | Este plano faz | O outro plano faz | Regra para não duplicar |
| --- | --- | --- | --- |
| **Roteamento de passos no app do cliente** | UX5 cria `pushState`/`popstate` por passo + restauração de rolagem e foco | §B1 do link / §F2 de entregas acrescentam `/pedir/:slug/p/:token` | UX5 **antes**. B1 vira duas linhas depois dele. |
| **Loja fechada** | UX3 faz o card responder ao toque com explicação | §C1 do link cria `BranchOpeningHours` e devolve `nextOpenAt` | UX3 consome `reason`/`nextOpenAt`; **não** modelar horário aqui. |
| **Aviso ao cliente** | AF11 usa o botão como ferramenta de triagem do operador | §B4-camada-1 do link constrói o botão (`wa.me` com texto pronto) | O botão é **um só**. AF11 só define quando ele é usado como defesa. |
| **Autoaceite** | AF8 põe teto próprio no caminho automático | §C2 do link trata da política do autoaceite | Ver §8.2: a premissa de C2 está errada. AF8 é urgente e independente. |
| **Cliente recorrente** | UX6 guarda nome/telefone/endereço **no dispositivo** | §D3 do link faz upsert em `Customer` **no servidor**, no aceite | Metades separadas de propósito. Nenhuma PII nova no servidor por UX6. |
| **Pagamento no pedido do link** | PG1–PG4 (desacoplar, estornar, política, fiação do troco) | §5 do link lista a parede; §F10 de entregas trata de "metade Pix, metade dinheiro" no acerto | Este plano é o dono do **pré-pagamento**; entregas é dono do **acerto na porta**. |
| **Cupom / frete grátis** | Nada | §D1 do link | Não construir desconto aqui. Mas: quando D1 existir, o teto de valor de **AF5** precisa somar `totalCents` **após** desconto, ou o cupom vira um jeito de furar o teto. |
| **Cotação** | AF9 (alerta, vínculo de sessão) e UX3 (frequência de disparo e frase) | §A4 do link unifica a fórmula do balcão com a do link | AF9/UX3 mexem em **quantas vezes** e **o que a tela diz**; A4 mexe em **quanto custa**. |

### 8.2 Duas correções que este plano faz nos outros dois

Foram medidas contra o código em 10/08/2026. **Onde contradizem, vale o que está aqui.**

1. **A §C2 do [`plano-link-publico.md`](plano-link-publico.md) diz que
   `publicOrderAutoAccept` "é gravado, lido de volta para a tela e não muda nada no envio",
   com a justificativa de que `PublicOrderService.create` lê 8 campos de `BranchSettings` e
   esse não está entre eles.** A premissa está certa e a conclusão está errada: o
   autoaceite **não é lido naquele `select`** porque é lido **em outro lugar** —
   `public-order.service.ts:338-340` dispara `inbox.aceitarAutomaticamente`, que faz o
   próprio `findFirst` em `public-order-inbox.service.ts:151-154` e chama o mesmo
   `aceitarTicket`. **O autoaceite funciona hoje.** Isso muda duas coisas: (a) C2 é uma
   frente de *política e travas*, não de *implementar do zero*; (b) o desfecho (c) da §2.2
   deste plano é uma exposição **atual**, não hipotética — e é por isso que AF8 está na
   onda 2 e não na 6.
2. **A §5 do plano do link e o comentário de `schema.prisma:743-745` dizem que "o cliente
   PagSeguro não tem `refund`".** Não é mais verdade: `refundPixCharge` existe completo em
   `pagseguro.client.ts:248-318`, com validação por centavo e marcadores de crash. A
   justificativa escrita para `PIX_ONLINE` estar desligado precisa ser reescrita como o que
   ela realmente é: **`PaymentCharge.billId` obrigatório** (§3.2). Quem executar PG1 deve
   corrigir o comentário do schema no mesmo commit.

### 8.3 Um risco de merge mecânico

Três frentes deste plano e três dos outros dois escrevem no **mesmo arquivo**:

- `public-order.service.ts` — AF1/AF2/AF3/AF5 (aqui) × §C2 e §D1 (link);
- `public-order-inbox.service.ts` — AF4(a)/AF8/PG4 (aqui) × §A1/§A3/§D3 (link);
- `public-store.controller.ts:87-114` — PZ3 (aqui) × §C1 e §B2 (link).

O conflito não é conceitual, é textual. Ordem sugerida para minimizá-lo: fazer as ondas
1 e 2 **inteiras** antes de abrir §C2/§D1, porque as travas mudam o mesmo bloco que a
política vai ler.

---

## 9. Régua de prova comum

Toda frente deste plano fecha com um **comando**, e nenhuma com um argumento:

| Tipo de frente | Comando que fecha |
| --- | --- |
| Regra de servidor (AF1, AF3, AF5, AF6, AF8, PG3, PZ3, PZ4) | `pnpm --filter api test:integration` |
| Lógica pura de servidor (AF7 métricas, PG2 com fake) | `pnpm --filter api test` |
| Contador atômico (AF2, AF9) | `pnpm --filter api test:quote-quota:redis` |
| Módulo puro do cliente (UX1, PZ2, parte de UX6) | `pnpm --filter @restaurant-os/menu test` + `typecheck` |
| Comportamento de tela (UX2–UX5, UX7) | O gate novo de **UX0**, rodado por PowerShell |
| Tela do admin (PZ1) | `pnpm check:web:browser` (já cobre `apps/web`) |

Três armadilhas de ambiente que custaram tempo antes e vão custar de novo:

- **Rodar gates por PowerShell, nunca por Git Bash.** `git stash`/`checkout` no Windows
  converte LF→CRLF, infla o substrato legado sem uma linha nova, e o `git status` mostra
  limpo — só o contador de bytes denuncia.
- **Screenshot do preview trava.** Validar tela por avaliação de DOM/CSS no harness, não
  por captura de imagem.
- **A API roda de `dist/main` compilado.** Mudança em `services/api/src` que precisa ser
  vista pela tela exige **rebuild + restart**, não só salvar o arquivo.
