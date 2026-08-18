# Loja Online (Storefront V2) — plano de execução

Estado: **plano aprovado para execução por blocos**. Escrito em 2026-08-17 a
partir de leitura do código e de **medição no navegador**, não do brief.

O brief que originou este plano está resumido em "O que o dono pediu" abaixo.
Este documento existe para dizer a coisa que o brief não podia dizer: **o que
disso já existe, o que custa quanto, e o que impede o quê** neste repositório.

---

## 1. Diagnóstico — o que foi MEDIDO

Medido em `http://127.0.0.1:5176/pedir/resta` contra API + Postgres reais,
perfil de aparelho 375×812, loja com capa e descrição preenchidas e cliente
recorrente com 3 pedidos no aparelho.

| Bloco | Topo (px) | Altura |
| --- | --- | --- |
| Capa | 0 | 208 |
| Identidade (logo, nome, estado, prazo) | 208 | 190 |
| Sobre o restaurante | 399 | 146 |
| Pedidos anteriores | 553 | **492** |
| Título da 1ª categoria | 1210 | 201 |
| **1º produto** | **1263** | 138 |

**1,56 viewports de rolagem até o primeiro produto.** O maior ofensor não é a
capa (208px): é **"Pedidos anteriores" com 492px** — mais de meia tela de um
bloco que serve a uma minoria dos acessos.

No checkout (`/pedir/resta/fechar`), a mesma medição:

| Bloco | Topo (px) | Altura |
| --- | --- | --- |
| Capa | 0 | 208 |
| Identidade | 208 | 178 |
| Sobre o restaurante | 387 | 146 |
| Início do checkout | 533 | — |

**532px — 66% do viewport — de hero repetido antes de "Finalizar pedido".**

A causa é uma linha: `<StoreIdentity>` é renderizado em `App.tsx:1348`, **fora
de qualquer condicional de passo**. Ele aparece no cardápio, no checkout e na
confirmação. `StoreIdentity` por sua vez emite capa + cabeçalho + **"Sobre o
restaurante"** (`StoreIdentity.tsx:163-173`) — por isso o "Sobre" precede o
cardápio em todas as telas.

**O tema escuro não é escolha da marca.** `shop.css:70` aplica a paleta escura
por `@media (prefers-color-scheme: dark)`. Medido: `body` renderiza
`rgb(23,23,25)` porque o navegador está em escuro. Nenhuma filial pode optar por
claro. É por isso que "todas as filiais parecem um MaWall escuro com a logo do
restaurante" — é literalmente o mesmo `:root` do admin, copiado
(`shop.css:1-8` declara a cópia).

---

## 2. O que o brief pede que JÁ EXISTE (não reconstruir)

O núcleo é melhor do que o brief supõe. Reescrever isto seria destruir valor:

- **Card horizontal de produto** com fallback digno sem foto (iniciais em campo
  de cor derivado do nome) — `ProductCard.tsx`. O brief pede exatamente isso.
- **Desfazer na remoção** em vez de confirmação — já existe (`App.tsx:164`).
- **Layout de 3 zonas no desktop** (trilha de categorias + catálogo + pedido),
  container de **84rem = 1344px**, grid responsivo — `MenuScreen.tsx:139-257`,
  `shop-v2.css:263-305`. O brief pede 1280–1360px: já está lá.
- **Categoria ativa acompanhando a rolagem**, medida por `rAF` e não por
  `IntersectionObserver` (a regra certa) — `MenuScreen.tsx:104-132`.
- **Quantidade no card** ("1 no pedido") — `ProductCard.tsx:109-113`.
- **Barra compacta ao rolar**, com busca e sacola — `StoreIdentity.tsx:177-218`.
- **Modelo real de horário de funcionamento**, com exceções por data, pausa
  manual, virada de meia-noite e DST — `branch-opening-hours.ts`. Inclui
  **agendamento** provado ponta a ponta
  (`public-order-agendado-e-prepagamento.spec.ts`).
- **Pedido mínimo com barra de progresso**, tetos de valor/itens mostrados no
  cardápio e não no envio — `menu-view.ts`, `MenuScreen.tsx:75-87`.
- **Compra sem conta, persistência local, acompanhamento por token**, retomada
  em outro aparelho pelo link — tudo pronto.
- **Motor de preço no servidor**: a taxa nunca vem do corpo, vem de um
  `quoteToken` HMAC de 30 min. Cupom é recalculado no envio contra o cardápio
  real — tela mentindo `subtotalCents` não aumenta desconto
  (`public-order-cupom.spec.ts:422`).
- **Meta social por slug** já injetada no `serve.mjs` (OG, canonical, favicon
  gerado, `noindex` na tela de acompanhamento) com 40+ invariantes testadas.

**Conclusão:** o trabalho é de **arquitetura da informação, identidade visual e
superfície de configuração** — não de motor.

---

## 3. As paredes reais (o que molda todo o resto)

Estas cinco descobertas mudam o plano do brief. Nenhuma é opinião.

### 3.1 O orçamento de JS — RESOLVIDO em 2026-08-17 `[FEITO]`

O pacote foi dividido: `CheckoutScreen`, `AddressStep` e `DoneScreen` viram
pedaços sob demanda, com **pré-carregamento no primeiro item da sacola**.

| | Antes (pacote único) | Depois (dividido) |
| --- | --- | --- |
| **Entrada** (o que espera quem abre o link) | 91.907 B | **84.647 B (−7,9%)** |
| Total (soma dos pedaços) | 91.907 B | 96.207 B |

O orçamento virou **dois números** (`performance-budget.test.mjs`), porque somar
tudo passou a medir a coisa errada — ele reprovaria justamente a mudança que
deixou a loja mais rápida:

- `entryJs: 88 KiB` — **mais apertado** que os 90 KiB de antes, no número que
  decide o LCP. Folga hoje: 5.465 B.
- `totalJs: 104 KiB` — herda a proteção antiga contra crescimento sem freio.
  Folga hoje: 10.289 B.

Um segundo teste conta os pedaços: um `import` estático acidental funde a tela
de volta na entrada sem quebrar nada visível, e foi exatamente o que
`EMPTY_ADDRESS_FORM` (um VALOR dentro de `AddressStep.tsx`) fazia antes de ser
movido para `state/address-form.ts`.

A objeção documentada em `vite.config.ts:336` — "dividir custa mais em
ida-e-volta de rede" — foi respondida, não ignorada: `prefetchCheckout()` busca
o fechamento quando o primeiro item entra na sacola, minutos antes do toque em
"Continuar". **Verificado no navegador:** zero pedaços antes de adicionar, o
pedaço do fechamento buscado logo após o primeiro item, checkout renderizando
sem passar por esqueleto.

**O gate de navegador PASSA (exit 0), sem re-baseline.** Rodado por PowerShell
em 17/08/2026. Ele pegou uma regressão real do Bloco 1: o botão "Informações" do
cabeçalho causava **133px de transbordo horizontal em 390px com o texto a 200%**
— a página inteira rolava de lado, que é falha de reflow da WCAG e não detalhe
estético. A causa era uma fileira flex sem quebra: o botão não tinha para onde
ir e empurrava o cabeçalho para fora da tela. Corrigido com `flex-wrap` no
cabeçalho e `flex: 1 1 10rem` no bloco de texto — **o número foi consertado, não
re-baselineado.**

### 3.1b Como o problema apareceu (mantido para a próxima frente)
`apps/menu/performance-budget.test.mjs:9`: **90 KiB de JS e 40 KiB de CSS**,
Brotli-11, somando **todos** os arquivos. `cssCodeSplit: false` e
`manualChunks: undefined` — uma folha, um pacote.

**Medição de 2026-08-17, com `main` intocado:**

| | Medido | Teto | Folga |
| --- | --- | --- | --- |
| JS Brotli-11 | **91.907 B** | 92.160 B | **253 B (0,27%)** |
| CSS Brotli-11 | 10.515 B | 40.960 B | 30.445 B (74%) |

**O CSS tem folga de sobra; o JS tem 253 bytes.** Isso não é um limite que
"quase" cabe: é um limite já consumido. Qualquer frente de produto — Bloco 3,
4, 5, qualquer uma — estoura. O Bloco 1+2 custou ~310 B e reprova por ~60.

E não existe caminho de "raspar um pouco": nesta escala o Brotli varia ±50 B
entre builds por mudanças de dicionário. Foi medido — remover código de verdade
(um bloco inteiro da gaveta, um rótulo duplicado, 18 chaves de tradução mortas)
moveu o número **para cima** em duas das tentativas.

**O conserto estrutural é dividir o pacote.** `CheckoutScreen` (970 linhas),
`AddressStep` (982) e `DoneScreen` (822) somam **2.774 linhas que ninguém baixa
antes de escolher comida**. O comentário em `vite.config.ts:336` proíbe dividir
— "nesta escala, dividir custa mais em ida-e-volta de rede do que economiza em
bytes" — e isso era verdade quando o pacote tinha 66 KB. Com 92 KB e um fluxo de
três telas onde duas só existem depois do cardápio, deixou de ser.

A objeção do comentário (uma ida à rede no pior momento) morre com
**pré-carregamento por intenção**: buscar o pedaço do fechamento assim que o
primeiro item entra na sacola. Quando a pessoa toca "Ver pedido", ele já chegou.

Caminho escolhido: **dividir com pré-carregamento** — ver §3.1.

### 3.2 `pub03-contract.test.mjs` é um congelamento de UI
Ele lê o TSX como TEXTO e casa nomes de arquivo, nomes de classe, declarações
CSS e frases em português literais — ~14 arquivos nominalmente. Qualquer
reestruturação o quebra.

**A regra deste plano:** toda asserção dele é um **requisito a reexpressar**,
nunca a apagar. O contrato protege coisas reais (foco preso no bottom sheet,
`fieldset/legend` nativo em vez de `role="radio"`, `behavior:"smooth"` proibido,
alvo de 2.75rem, `safe-area-inset-bottom`). O V2 mantém as propriedades e
reescreve os localizadores.

Idem `order-transaction-contract.test.mjs` (localiza `sendFrozen` em `App.tsx`
por string) e `storefront-meta.test.mjs` (congela os 4 marcadores do
`index.html`).

### 3.3 Em produção a loja é SÓ RETIRADA, hoje
`config/release-capabilities.ts:99-110` força `PUBLIC_DELIVERY=false` e
`PUBLIC_PIX_ONLINE=false` quando `NODE_ENV=production`, e daí re-deriva
`PUBLIC_COUPON` e `PUBLIC_ADDRESS_MAP`. Com as flags da filial ligadas, a
produção continua entregando pickup sem cupom e sem mapa.

**Consequência:** o seletor de recebimento, o passo de endereço, o cupom e o
mapa precisam nascer **honestos por capability** — a tela lê
`store.capabilities` e `store.fulfillment` e não oferece o que a release não
autoriza. Isso já é o comportamento de `FulfillmentPicker`; o V2 estende a
regra às seções novas.

### 3.4 Não existe upload de imagem em lugar nenhum
Zero `multer`, zero S3/R2, zero modelo `Media`. `Product.imageUrl`,
`publicStoreLogoUrl` e `publicStoreCoverUrl` são strings coladas, **sem validação
de esquema** no backend. O admin diz isso ao dono em
`pt-BR.ts:358` ("O sistema ainda não hospeda imagem…").

O pipeline de imagens do brief é **backend novo do zero** — é o item mais caro
do P0 e o único que não tem nenhum precedente no repositório.

### 3.5 Não existe funil de analytics
Nada antes de `POST /orders` é registrado. Existem contadores Prometheus
(`created|accepted|cancelled|rejected|refused`) deliberadamente **sem rótulo de
filial**, e `AuditLog` por pedido. Visita, visualização de produto, adição ao
carrinho e abandono **não existem** como conceito.

---

## 4. Decisões que precisam do dono

| # | Decisão | Recomendação | Por quê |
| --- | --- | --- | --- |
| D1 | Domínio público | `pedir.mawall.com.br/pedir/<slug>` | Hoje é `storefront-production-aa20.up.railway.app`. **O prefixo `/pedir/` fica** — o regex de slug, o fallback de SPA e o endurecimento `noindex` da tela de acompanhamento dependem dele, e mudá-lo invalidaria todo QR Code já impresso. Precisa de DNS que só o dono controla + `STOREFRONT_PUBLIC_ORIGIN` no serviço, senão `og:url` e canonical ficam relativos. **Parede externa.** |
| D2 | Onde as imagens moram | Cloudflare R2 (S3-compatível) | Railway não tem volume compartilhado entre réplicas; disco local perde no redeploy. R2 não cobra egress. **Precisa de credencial.** |
| D3 | Tema escuro | Escolha da filial (claro / escuro / automático), padrão **claro quente** | Hoje o SO decide. Dark obrigatório é a maior causa de "parece backoffice". |
| D4 | Templates | Começar com **2** (Express e Visual), não 4 | Cada template custa CSS dentro de 40 KiB. Editorial e Essencial entram quando houver folga medida. |
| D5 | "Loja online" como módulo | **Sim**, seção de topo `/app/storefront` | Custa mexer em 5 arquivos + literal `21` em `section-access.test.mjs:31`. Mas a aba de Configurações é o motivo de a configuração parecer técnica. |

---

## 5. Blocos de execução

Ordem é dependência real, não preferência. Cada bloco termina **provado** (teste
ou medição), nunca "pronto para testar".

### Bloco 0 — Higiene visível `[FEITO 2026-08-17]`
- `settings.tabs.orders` faltava nos **dois** catálogos e vazava cru duas vezes
  (`SettingsCenter.tsx:205` e `:419`). Corrigido.
- Guarda criada: `apps/web/src/lib/settings-i18n-contract.test.mjs` — deriva as
  chaves de `settingGroups`, exige rótulo nos dois catálogos, proíbe rótulo
  órfão e exige paridade pt-BR ↔ en-US. **Provado que reprova sem a chave.**

### Bloco 1 — Arquitetura da informação `[FEITO 2026-08-17]`

Medido no navegador, mesmo cenário de §1 (375×812, loja com capa e descrição,
cliente com 3 pedidos no aparelho):

| Medida | Antes | Depois |
| --- | --- | --- |
| Até o primeiro produto | 1263px (**1,56 viewport**) | **756px (0,93)** |
| Hero repetido no checkout | 532px (66% do viewport) | **0px** |
| Bloco de pedidos anteriores | 492px | 132px (faixa) |
| "Sobre o restaurante" no caminho | 146px | 0 (gaveta) |
| `<h1>` por tela | 1 | 1 |

`StoreIdentity` virou três superfícies (`StoreHero`, `StoreBar`,
`StoreInfoDrawer`); o hero só nasce sob `step === "menu"`; o histórico virou
faixa + lista na gaveta; `FulfillmentPicker` subiu para o topo da loja e passou
a compartilhar `changeFulfillment` com o fechamento (a regra de invalidação de
cotação e cupom é uma só). A gaveta reusa o `Sheet` — foco preso, Escape fecha,
`inert` atrás — verificado no navegador. Em 320px: sem rolagem horizontal, sem
alvo abaixo de 44px.

Três asserções do `pub03-contract.test.mjs` foram **reexpressas, não apagadas**:
a bandeira `primary ? (<h1` virou a propriedade estrutural (hero tem o `h1`,
barra não tem, hero só sob `step === "menu"`), mais dois testes novos para o
seletor de modalidade e para o histórico.

### Bloco 1 — detalhe do que mudou
Sem CSS novo. Só ordem e condicionalidade.
1. Quebrar `StoreIdentity` em `StoreHero` (só no cardápio), `StoreBar` (compacta,
   todos os passos) e `StoreInfoDrawer` ("Sobre", endereço, horário, telefone,
   políticas — em gaveta).
2. Checkout e confirmação passam a usar **só** `StoreBar`.
3. "Pedidos anteriores" (492px) vira **faixa compacta** de pedido ativo +
   fileira curta "Pedir de novo"; histórico completo vai para a gaveta.
4. `FulfillmentPicker` sobe do checkout para o topo da loja.
5. Aviso vira banner contextual, **um por vez**.

**Prova:** primeiro produto acima de **1,0 viewport** em 375×812 com loja cheia e
cliente recorrente; hero repetido no checkout = **0px**. Mesma medição de §1.

### Bloco 2 — Tema como escolha da marca `[FEITO 2026-08-17]`

O maior sintoma de "parece um MaWall escuro com a logo do restaurante" não era a
paleta: era **quem decidia**. `shop.css` aplicava o escuro por
`@media (prefers-color-scheme: dark)`, então toda loja aberta num celular no
modo escuro virava o painel administrativo, e filial nenhuma podia optar.

Agora são três estados, e o **claro quente é o padrão**:

| `data-theme` | Resultado |
| --- | --- |
| ausente (JS desligado, bundle carregando) | claro — o estado seguro |
| `light` | claro, **mesmo com o sistema no escuro** |
| `dark` | escuro |
| `auto` | segue o aparelho |

Verificado num navegador com o **sistema em modo escuro**: a loja renderiza
`rgb(243,239,231)` (marfim) em vez de `rgb(23,23,25)` (grafite). Os quatro
blocos de `@media (prefers-color-scheme: dark)` do CSS e a folha de accent
injetada em runtime seguem o mesmo seletor — o accent precisa empatar em
especificidade com o base (`:root[data-theme='dark']`, 0-2-0), senão a cor da
marca perde para o terracota padrão só para quem usa o celular no escuro.
19 testes em `state/accent.test.ts`.

**Bloco 2 fechado ponta a ponta em 2026-08-17.** `BranchSettings.publicStoreTheme`
(enum `PublicStoreTheme`, migração aditiva, default `LIGHT`), exposto como
`theme` minúsculo no payload público, gravável por `UpdateStorefrontDto` e
escolhível no painel (radios em "A cara da loja").

Medido contra API + Postgres reais, com o **sistema operacional em modo escuro**:

| Filial escolheu | Payload | Loja renderizou |
| --- | --- | --- |
| `LIGHT` | `"light"` | `rgb(243,239,231)` marfim |
| `DARK` | `"dark"` | `rgb(23,23,25)` grafite |
| `AUTO` | `"auto"` | segue o aparelho |

Junto veio o conserto de um campo morto pela metade: `publicOrderOnlinePixMode`
e `publicOrderPrepayAboveCents` eram **lidos** em quatro pontos do serviço de
pedidos e não tinham caminho de escrita nenhum — o dono só ligava Pix com SQL
direto. Agora são graváveis, **sem que a loja passe a mentir**: com
`OFFERED` no banco e a capacidade de release desligada, o payload medido devolve
`pix: "disabled"`.

O teste de validação pegou um defeito que a varredura textual não pegaria:
`@IsOptional()` também deixa `null` passar, e `input.theme !== undefined` +
`.toUpperCase()` viraria 500. Os três campos usam `@ValidateIf(v !== undefined)`.

### Bloco 2b — Design system público `[FEITO 2026-08-17]`

`apps/menu/src/shop-tokens.css`: a loja ganhou **vocabulário próprio**
(`--store-*`) e deixou de vestir os tokens do sistema de gestão.

A decisão que economizou o risco: os `--ros-*` são consumidos em **505**
declarações. Renomear os 505 seria um diff enorme com ganho visual zero — o que
fazia a loja parecer backoffice eram os VALORES e a gramática, não os nomes.
Então cada `--ros-*` passou a **derivar** de um `--store-*`. Trocar um valor
repinta a vitrine inteira de uma vez.

| | Antes | Depois |
| --- | --- | --- |
| Papel | `#f3efe7` (do admin) | `#f7f3ed` quente, da loja |
| Níveis de superfície | difusos | **3**: papel → cartão → elevado |
| Borda comum | 0,12 de opacidade em tudo | 0,07 — separa por superfície |
| Elementos com borda | — | **23 de 157** medidos na página |
| Escala tipográfica | 7 tamanhos quase iguais | saltos que se distinguem a um metro |

**Contraste medido, não estimado.** Cada cor tem a razão WCAG escrita ao lado.
Dois tons foram descartados por medição e ficam registrados: `#857a6f` como
terceiro degrau claro dá 3,79:1 e `#968b7e` como escuro dá 4,42:1 — não existe
um terceiro nível mais apagado que passe. O silêncio do texto terciário tem de
vir do tamanho e do peso.

**O accent da filial continua vencendo a ponte** — o risco real desta mudança.
Medido: com a filial em azul, `--ros-brand` = `#2563a8` enquanto
`--store-brand` segue no terracota padrão. Se a ponte tivesse ganhado
especificidade, toda loja apareceria terracota **só no tema escuro**.

**Seis referências órfãs achadas por varredura** (`var(--x)` contra `--x:`).
Uma eu tinha acabado de quebrar (`--shop-bar-height`, que quatro folhas usam
para reservar espaço sob a barra fixa). **Três eram defeito silencioso antigo:**
`--ros-line`, `--ros-text-muted` e `--shop-surface` não tinham valor de
reserva, então a declaração inteira era inválida e o navegador a descartava — a
borda não desenhava, a cor não aplicava, o fundo ficava transparente. Nada
quebrava visivelmente o bastante para virar bug. Todas consertadas.

Gate de navegador **exit 0** depois da troca de paleta: a medição de contraste
em página passou nos 11 cenários (320px, 360, 390, 1280, escuro,
`forced-colors`, texto 200%, Android lento).
### (antigo) Design system público (`--store-*`)
Tokens próprios, claro quente por padrão, escuro como **escolha da filial**
(D3), templates por `data-template` (D4). Substitui `shop.css` + `shop-v2.css`;
não soma. Contraste **medido** por token, como já se faz hoje.

**Prova:** ≤40 KiB CSS Brotli-11; `check:menu:browser` sem regressão de
`lowContrastText` nos 11 cenários (320px, 360, 390, 1280, escuro,
`forced-colors`, texto 200%, Android lento).

### Bloco 3 — Cardápio e descoberta `[BACKEND FEITO 2026-08-17]`

O payload do cardápio ganhou os quatro campos que faltavam. Medido contra API +
Postgres reais na filial `resta`:

| Campo | O que resolve | Medido |
| --- | --- | --- |
| `priceFromCents` | O card anunciava o preço-base de um item cujo tamanho é grupo **obrigatório**; o cliente descobria o valor real dentro do modal | `Burger Duplo` base 4200 → 4200 (o grupo obrigatório "Ponto da carne" custa 0, e o **opcional** "Adicionais" de R$5 é corretamente ignorado) |
| `popularity` | "Mais pedidos" | `1. Cerveja Brahma · 2. Onion Rings · 3. Brownie` |
| `prepMinutes` | "Prontos mais rápido" | 5 min na cerveja |
| `Category.isFeatured` | Coleções antes das categorias comuns | ao destacar Sobremesas, ela **passou para a frente** do array |

Três decisões que valem registrar:

- **`popularity` é POSIÇÃO, não contagem** (`1` = mais pedido, ordena crescente,
  só os 20 primeiros, `null` = sem posto). Publicar volume de vendas por produto
  numa rota anônima entregaria o faturamento do restaurante a qualquer um com o
  link.
- **O ranking é calculado entre os produtos que a vitrine mostra.** Senão um
  produto retirado ontem seguraria o posto 1 e o selo nunca apareceria.
- **Sem índice novo em `OrderItem`.** Janela de 30 dias + cache por filial de
  10 min que guarda a *promessa* (cem visitantes simultâneos no vencimento
  compartilham uma agregação). Dá 6 consultas/hora na filial mais movimentada —
  trade melhor que um `CREATE INDEX` que trava escrita na tabela mais quente.

**Correção de um erro meu:** eu afirmei duas vezes que
`public-response-schemas.ts` é allowlist estrita e que um campo novo derrubaria a
loja. É falso — `exactKeys()` só é chamado em `status`, `cancel` e
`trackedOrder`. O payload da loja e o do cardápio validam campo a campo e chave
desconhecida passa em silêncio. Os comentários que repetiam essa justificativa
errada foram reescritos.

### Bloco 3 — frontend `[FEITO 2026-08-17]`

Medido no navegador contra API + Postgres reais:

| | Antes | Depois |
| --- | --- | --- |
| Coleção "Mais pedidos" | não existia | **6 itens, primeira seção, destacada** |
| Categorias no celular | rolavam embora | **fixas** (52px após rolar 1400px) |
| Preço com grupo obrigatório pago | anunciava o base | selo "a partir de" |

As categorias eram `sticky` **só a partir de 75rem** — ou seja, só no desktop.
No celular a pessoa rolava dez telas e perdia a única forma de pular de
categoria; a saída era voltar ao topo, que é exatamente o que o plano proíbe.

Três regras que a coleção respeita, e que valem registrar:

- **Some quando há busca.** A coleção responde a quem NÃO sabe o que quer; quem
  digitou já sabe, e mantê-la empurraria o resultado para baixo — o mesmo
  defeito de arquitetura desta frente, só que dentro do próprio cardápio.
- **Menos de 3 itens = não existe.** Dois produtos sob "Mais pedidos" é vitrine
  vazia com nome pomposo, e ainda ocupa altura.
- **Esgotado não entra.** Abrir a loja com a coleção cheia de indisponível é
  pior que não ter a seção.

O selo "a partir de" só aparece quando `priceFromCents > priceCents`. No caso
comum os dois batem (grupo obrigatório de "ponto da carne" que não cobra), e a
frase seria ruído sobre um preço exato — medido: **0 selos** nesta loja, o que
está correto.

**O gate de navegador registrou MELHORA de contraste** com o design system novo:
texto com contraste ruim caiu de 6→5 no desktop e 4→3 no celular, em quatro
percursos. Baseline recongelado com os números melhores; os 12 percursos seguem
registrados.

**Gotcha que custou tempo:** o Vite serviu um transform VELHO do `MenuScreen` —
a lista de import não tinha o símbolo recém-adicionado, enquanto a fonte tinha e
o `tsc --noEmit` passava. O sintoma é `ReferenceError` de algo que você acabou
de importar, e **recarga forçada não resolve**: só reiniciar o servidor de dev.

### Bloco 3 — o que ainda falta (frontend)
Categorias fixas com busca, coleções ("Mais pedidos", "Combos"), estados de
produto completos, layout adaptativo por cobertura fotográfica.

**Depende de backend:** o payload do menu hoje não tem tag, popularidade,
preço-a-partir-de nem tempo de preparo. `Product.preparationTimeMinutes` e
`kitchenStationId` **existem no schema** e não são selecionados
(`public-menu.service.ts`). Popularidade precisa de consulta nova.

### Bloco 4 — Carrinho e CTA `[FEITO 2026-08-17]`

**A barra e a gaveta não aparecem mais juntas.** Medido em 375×812 com a sacola
aberta: o painel da gaveta termina em 718px e a barra começava em **725px** — ela
não ficava atrás do painel, ficava no vão de 94px abaixo dele, coberta só por um
véu de 52%. Dois totais do mesmo pedido na tela, um deles meio apagado e sem
resposta ao toque. Agora a barra não é renderizada enquanto a gaveta está aberta.

**"Faltam R$ 12,00" ganhou o COMO.** A barra de progresso dizia o quanto falta e
mandava o cliente voltar ao cardápio caçar sozinho um item que coubesse. Agora
vem "Complete com:" e até três sugestões que fecham a conta num toque. Medido:
faltando R$ 32,00, oferece Burger Duplo (R$ 42) e Burger da Casa (R$ 50) — os
dois resolvem, mais barato primeiro, alvos de 44px.

Regras que a sugestão respeita: só disponível e fora da sacola; o mais barato
que RESOLVE sozinho (empurrar R$ 40 para fechar R$ 12 troca um problema de UX por
uma venda cancelada no checkout); e usa `priceFloorOf`, senão sugerir uma pizza
"de R$ 30" que sai por R$ 50 faria a sugestão mentir no número que ela existe
para consertar.

**A CTA do checkout parou de ser ambígua.** "Enviar pedido" virou **"Enviar para
confirmação"**, ou **"Pagar"** quando é Pix online. São duas e não as três do
brief de propósito: o payload público não traz `autoAccept`, então a tela não
sabe se um humano vai revisar. "Confirmar pedido" prometeria aceite imediato que
a loja pode não dar — e a tela seguinte diz "Aguardando a confirmação da loja".

#### Dois defeitos que só o gate de navegador pegou

**1. Hook depois de retorno antecipado.** Coloquei um `useMemo` abaixo do
`if (step === "done") return` do `App.tsx`. Naquele caminho o hook não roda, a
contagem diverge entre renders, e o React derrubou a **tela de acompanhamento
inteira** no error boundary. `tsc --noEmit` passava e os 282 testes unitários
passavam. Virou cálculo simples.

**2. Contraste da marca sobre o fundo suave da marca.** `--store-brand` sobre
`--store-brand-soft` mede **4,49:1** — reprova. E não era regressão: o valor
anterior media 4,28:1, ou seja, o par nunca passou. Não há fundo suave que
resolva (escurecer derruba o texto comum, clarear piora a marca). Quem resolve é
o tom FORTE, 5,72:1.

**Resultado: a dívida de contraste do gate foi a ZERO** — de 3 (mobile) e 5
(desktop) para 0 em todos os percursos.

⚠️ **`--update-baseline` apaga os 4 percursos de entrega toda vez** (eles não
rodam com `PUBLIC_DELIVERY` off, e o gate simplesmente não os regrava). Confira
sempre que `entries` tem 12 chaves e devolva as que faltarem.

### (referência) Bloco 4 — Produto, carrinho e checkout
Três fluxos (adição rápida ✓ existe, bottom sheet ✓ existe, **configurador em
tela cheia com etapas** = novo); barra inferior some com a gaveta aberta; upsell
para atingir o mínimo; checkout com cabeçalho compacto, campos condicionais e
CTA honesta (`Pagar R$ X` / `Confirmar pedido · R$ X` / `Enviar para
confirmação · R$ X` conforme o fluxo real — hoje é sempre "Enviar pedido",
`strings.ts:173`).

### Bloco 5 — Acompanhamento `[FEITO 2026-08-17]`

O diagnóstico do dono: *"'Copiar', 'Compartilhar' e 'Fazer outro pedido' possuem
quase a mesma importância. A ação primária deve depender do estado real do
pedido."* Estava certo — eram **quatro botões `ghost` em fileira** (cancelar,
copiar, compartilhar, fazer outro), todos com o mesmo peso, numa tela que a
pessoa abre ansiosa perguntando "cadê minha comida?".

**A descoberta:** a decisão já existia. `state/journey.ts` tem
`primaryActionFor(step, { hasContact, hasPickupAddress })`, escrita, comentada
e cobrindo todos os casos — **e a tela nunca a chamava** (zero usos). Não faltava
lógica, faltava ligação.

Agora há UMA ação primária, e ela muda com o estado:

| Estado | Ação primária |
| --- | --- |
| Pronto para retirar, com endereço | **Como chegar** |
| Entregue ou expirado | **Fazer outro pedido** |
| Mau desfecho, com telefone | **Falar com o restaurante** |
| Em andamento, com telefone | **Falar com o restaurante** |
| Sem telefone, degrau não-terminal | **Atualizar agora** |

Duas regras que a função já protegia e que agora valem na tela:

- **`hasPickupAddress` só em RETIRADA.** Mandar quem espera entrega "como
  chegar" até o restaurante é o conselho oposto ao certo. Quando a modalidade
  não veio (link colado, sem memória de sessão), não se oferece — errar para o
  lado de não oferecer é mais barato que mandar o cliente sair de casa.
- **`refresh` nunca em degrau terminal.** Ali o acompanhamento já parou de
  perguntar, e um "Atualizar agora" que não atualiza nada ensina o cliente a
  ignorar botões.

`hasPublishedPhone` foi extraído de `StoreContact` e exportado, em vez de
duplicar a regra dos 8 dígitos: duas respostas para "esta filial tem telefone?"
divergiriam, e a errada só apareceria na filial sem telefone — dando destaque a
um botão que não existe e deixando a tela com **zero** ações.

**O que o backend NÃO tem, e por isso a tela não promete:** o payload de
acompanhamento tem exatamente 8 chaves e **nenhum código de pedido**. O brief
pede "Pedido #MW-1842"; derivar um código do token seria inventar um número que
o restaurante não conhece — inútil justamente na hora de citá-lo no telefone.
Fica registrado como pendência de backend, não como texto fabricado na tela.

### (referência) Bloco 5 — Acompanhamento
Número do pedido, previsão em destaque, contato, instruções, linha do tempo,
ação primária dependente do estado. O backend já entrega os 10 estados e a
janela prometida.

### Bloco 6 — "Loja online" `[PARCIAL 2026-08-17]`

**Feito:** a aba deixou de se chamar "Link público" e virou **"Loja online"**
nos dois catálogos, e as 2.432 linhas que rolavam numa página só viraram
**cinco assuntos navegáveis**: Visão geral, Aparência, Atendimento, Pagamento,
Capacidade e segurança.

São cinco e não os dez do brief porque só existem cinco com conteúdo real hoje.
Aba vazia com nome bonito ("Marketing", "SEO", "Analytics") é promessa que a tela
não cumpre — o dono clica, encontra o nada, e passa a desconfiar das outras nove.

**Pagamento é seção nova, e fecha um buraco que esta frente abriu:**
`publicOrderOnlinePixMode` e `publicOrderPrepayAboveCents` viraram graváveis no
backend e continuavam sem NENHUM controle na tela. Agora o dono escolhe entre não
aceitar / oferecer / exigir acima de um valor — com o aviso, escrito, de que a
loja só passa a oferecer Pix quando a release liberar. Sem essa frase o dono liga
a chave, não vê Pix na vitrine e conclui que o sistema quebrou.

**Uma objeção anterior foi respeitada, não atropelada.** Quem escreveu o bloco de
defesa deixou registrado que ele era o segundo da página de propósito, porque
"durante um ataque ninguém rola a tela lendo seção por seção". Continua verdade —
e a navegação melhora isso: o modo defensivo passou a estar a **um clique** de
qualquer ponto, contra rolar por cima de quatro blocos.

#### Dois detalhes que mordem

**O CSS esconde os INATIVOS, não mostra o ativo.** `.sfp__block` é
`display: grid`; um `display: block` no ativo achataria o layout de todos os
blocos. Verificado no navegador com DOM sintético: cada seção mostra só o seu
bloco, o cabeçalho (e o aviso de falha de salvamento) aparece sempre, e o grid
sobrevive.

**`check-i18n-adoption` conta ACENTO em `apps/web/src/**`** como proxy de texto
de UI cravado no componente — e não distingue comentário de JSX. Meus comentários
em português levaram o arquivo de 13 para 129 acentos e reprovaram o gate, mesmo
com todas as strings em `t()`. É por isso que a convenção da casa é comentar sem
acento nos `.tsx` do admin. `apps/menu` fica fora do alcance (o gate só varre
`apps/web/src`), e por isso a loja pode ter comentários acentuados.

#### O que NÃO foi feito

- **Promover a um módulo de topo** (`/app/storefront` no rail). Exige tocar 5
  arquivos de registro — `dashboard-route.js`, `dashboard-route.d.ts`,
  `section-access.js`, `AppShell.tsx`, `OperationalDashboard.tsx` — mais
  `nav.<id>.label/desc` nos dois catálogos e o literal `21` cravado em
  `section-access.test.mjs:31`.
- **Prévia ao vivo.** Seria a primeira infra de iframe first-party do admin, e
  cross-origin (a loja é outra origem de propósito). O único precedente é
  `ChannelWidgetSlot.tsx`, com `sandbox` sem `allow-same-origin`.
- **Rascunho / publicar / rollback.** Hoje cada campo grava no `blur`; não há
  versionamento de configuração.

### (referência) Bloco 6 — Módulo "Loja online" no admin (D5)
Seção de topo com subseções (Visão geral, Aparência, Página, Cardápio, Entrega,
Checkout, Capacidade, Marketing, SEO) + **prévia ao vivo**.

**Atenção:** a prévia é **cross-origin** (a loja é outra origem, de propósito).
O único precedente de iframe é `ChannelWidgetSlot.tsx`, com
`sandbox` sem `allow-same-origin`.

Aqui também entram dois defeitos achados: `publicOrderOnlinePixMode` e
`publicOrderPrepayAboveCents` **são lidos e não têm caminho de escrita** — o dono
não consegue ligar Pix pela interface. E `accentColor` é escrito por outra tela
(Personalização), não pela da loja.

### Bloco 7 — Pipeline de imagens (D2)
Backend novo: adaptador de storage, rota de upload, recorte, ponto focal,
variantes, WebP/AVIF, CDN, biblioteca de mídia. Substitui o aviso "ainda não
hospeda imagem".

### Bloco 8 — Funil `[PARCIAL 2026-08-17]`

O dono não tinha **como** saber se o link vende. Os contadores existentes
começavam no ticket criado — quantos abriram a loja e fecharam a aba era
invisível, e sem a metade de cima não existe conversão.

**Agora existe**, medido contra API + Postgres reais: 5 aberturas da loja
levaram o contador de 1 para 6, num único balde de hora.

#### Três decisões de projeto que valem mais que o recurso

**Conta-se o que não tem registro; deriva-se o que já tem.** Visita virou
`StorefrontHourlyVisit`; pedido é `count()` na tabela de tickets. Um contador
próprio de pedidos seria uma segunda verdade sobre o mesmo número, e a errada
apareceria no dia em que o dono comparasse o funil com a caixa de entrada.

**Agregado por hora, não uma linha por visita.** Uma tabela de pageview cresce
sem teto para responder uma pergunta que ninguém faz ("quem abriu a loja às
19h04?"). O balde responde a que se faz de verdade com uma linha por filial por
hora. E não guarda **nada** do visitante — sem IP, sem identificador de aparelho.

**O número por filial vive no endpoint autenticado, nunca em rótulo Prometheus.**
Não é preferência minha: é a decisão que já estava escrita no código do
`quoteQuota` — uma série rotulada por filial cresceria com o número de clientes
da plataforma e colocaria identificador de cliente na telemetria.

#### Honestidade do número

`conversionPercent` é **nulo, não zero**, quando não houve visita. Zero por cento
afirma que ninguém que entrou comprou; sem visitas não houve quem entrasse, e o
número mentiria para baixo em toda loja recém-publicada — que é justamente
quando o dono olha. A tela mostra um traço.

E a conversão **pode passar de 100%** sem ser mascarada: acontece quando alguém
abre a loja uma vez e pede duas (a segunda pelo histórico, sem passar por
`GET /s/:slug`). Cortar em 100 esconderia o sinal de que a contagem de visita
está incompleta.

#### O que mordeu

**Dependência nova no meio de um construtor posicional quebrou 21 testes.** Os
specs deste controller constroem por posição; inserir `funnel` antes de `config`
deslocou tudo e produziu `this.config` indefinido. Movê-lo para antes de
`idempotency` ainda quebrava um spec que passa `idempotency` por último. A
correção é ser o **último de todos**, e `@Optional()` — contar visita é
observabilidade, e um controller que não sobe por falta do contador seria a
observabilidade derrubando a coisa observada.

**O contrato de isolamento exige o par `NOT VALID` + `VALIDATE CONSTRAINT`.**
`check-tenant-isolation.mjs` procura o `VALIDATE` na história de migrações. A
tabela nasce vazia e a diferença é teórica aqui — mas escrever diferente
ensinaria o padrão errado para a próxima tabela, que não vai nascer vazia.
Agora são **56** relações críticas compostas e **110** constraints validadas.

#### O que NÃO foi feito

Os 18 eventos de cliente do brief (`item_view`, `cart_view`,
`checkout_started`, `search_no_results`…). Eles exigem uma **oitava rota
pública** — e a superfície anônima tem sete rotas declaradas nominalmente no
contrato de CI, cada uma com justificativa própria. Também custariam bytes no
pacote de entrada, que tem ~5 KB livres. O funil server-side entrega
visita → pedido → conversão sem nada disso.

### (referência) Bloco 8 — Analytics de funil
Taxonomia de eventos, ingestão anônima, agregação por filial, painel de funil.
Cuidado deliberado: os contadores atuais **não têm rótulo de filial** por
decisão de privacidade documentada — o funil novo precisa justificar a
granularidade.

### Bloco 9 — Domínio e prévia social (D1)
`STOREFRONT_PUBLIC_ORIGIN`, links de marca e de filial, deep links, prévia do
WhatsApp no painel, JSON-LD `Restaurant`.

---

## 6. Custo honesto

| Bloco | Tamanho | Parede |
| --- | --- | --- |
| 0 Higiene | ✅ feito | — |
| 1 Arquitetura da informação | médio | reexpressar `pub03-contract` |
| 2 Design system | grande | 40 KiB CSS |
| 3 Cardápio e descoberta | grande | payload do menu (backend) |
| 4 Produto/carrinho/checkout | grande | `order-transaction-contract` |
| 5 Acompanhamento | médio | — |
| 6 Módulo admin | grande | 5 arquivos de registro + iframe cross-origin |
| 7 Imagens | grande | **credencial de storage (D2)** |
| 8 Analytics | médio | decisão de privacidade |
| 9 Domínio | pequeno | **DNS do dono (D1)** |

O P0 do brief inteiro **não cabe numa sessão**. Blocos 1 e 2 juntos são o que
muda a percepção de "módulo administrativo com uma capa" para "loja" — e são os
que não dependem de nenhuma credencial externa.

---

## 7. Critérios de pronto (do brief, com o número deste repositório)

- Primeiro produto **acima de 1,0 viewport** em 375×812 com loja cheia. *(hoje:
  1,56)*
- Hero repetido no checkout **= 0px**. *(hoje: 532px, 66% do viewport)*
- Nada quebra em **320px** — já coberto por `check:menu:browser`.
- Alvos ≥ **44×44px** — o gate já mede e há **1 destrutivo subdimensionado** no
  baseline atual.
- LCP ≤ 2,5s · INP ≤ 200ms · CLS ≤ 0,1 — já é orçamento do gate.
- JS ≤ 90 KiB · CSS ≤ 40 KiB Brotli-11.
- Tema é escolha da filial, não do sistema operacional.
- Nenhuma chave de tradução crua na tela — **guardado por teste** desde o Bloco 0.
