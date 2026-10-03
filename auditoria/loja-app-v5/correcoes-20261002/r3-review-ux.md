# R3: revisão de desenho e UX (03/10/2026, ~03:00–03:40)

Revisor de desenho e UX da onda R3. Só li o código: não editei nada do produto, não fiz commit e não toquei na Railway. Escrevi só este arquivo e as capturas em `r3-review-ux/`.

## Base da revisão

**Árvore:** `fix/loja-v5-r3` (8a4c7355) com a R3 inteira não commitada (A, B, C e o polimento).

**Build medido:** `scratchpad/polish-dist-4`, o "build final" do `r3-polish.md`. Depois dele não mudou nenhum arquivo de produto da vitrine. Mudaram só a API, testes e o gate:
- 02:59, `payment-charges.service.ts`: tabela de recusa encurtada;
- 03:00, `check-menu-browser-quality.mjs`: saiu a exceção `SERVER_COPY`.

**Lei:** `docs/mockups/loja-app-v5/Loja App.dc.html` (citada como L:n).

**Método:**
- Diff completo da vitrine, da aba Loja pública e da API de pagamento.
- Duas sondas de navegador, com os dublês do próprio gate, a 360 e 390 px e em claro e escuro. Os scripts e os logs estão em `r3-review-ux/`: `ux-probe.mjs`, `ux-probe2.mjs`, `ux-probe-run*.txt`, `ux-probe*.json` e 38 capturas.
- Cada sessão de navegador rodou com o semáforo `r3-browser.lock`, das 03:12 às 03:21. A trava foi liberada no fim.
- O Chrome rodou só em duas janelas: 03:12:16–03:13:06 e 03:16:37–03:17:02 (horário de Brasília). A trava do integrador é das 03:17:48, então as medições de INP e LCP dele não cruzaram com as minhas.
- Usei a própria `messageLinesProbe` do gate e uma contagem de linhas sem exceções.

## Veredito

**Não mescla como está: 1 bloqueador.** Os quatro estados que o dono fotografou estão consertados e medidos: 2 linhas, botões inteiros e sacola fora da borda. As remoções de SMS e agendamento não deixam beco sem saída. O cartão recusado agora tem desfecho e saídas reais.

Mas a regra do dono ("mensagem com no máximo 2 linhas, botão nunca apertado") **ainda é violada em dois lugares** que nenhum percurso nem estado do gate visita:
- a recusa do cartão **pelo banco**, com 3 a 4 linhas (o bloqueador);
- o aviso novo do cupom que saiu da sacola, encostado na borda da tela.

O resto são maiores e menores com conserto de poucas linhas.

| Severidade | Quantos |
|---|---|
| Bloqueador | 1 |
| Maior | 3 |
| Menor | 10 |

---

## 1. Achados

### B1 [BLOQUEADOR] A recusa do cartão pelo banco ocupa 3–4 linhas a 360/390, contra a regra do dono

- **Evidência medida.** Usei o mesmo bloco `.shop-co__cardrefusal` e o mesmo 402 `PUBLIC_ORDER_CARD_DECLINED`, com a frase que o servidor manda na recusa **do emissor**: `CARD_DECLINE_MESSAGES`, em `services/api/src/payments/mercadopago-card.client.ts:109-124`. Essa tabela não foi encurtada.

  | Caso | Largura | Caracteres | Linhas | Captura |
  |---|---|---|---|---|
  | `INSUFFICIENT_FUNDS` | 360 | 134 | **4** | — |
  | `CALL_ISSUER` | 360 | 162 | **4** | `20-emissor-ligar-banco-360.png` |
  | `ANTIFRAUD` | 390 | 132 | **3** | — |
  | Recusa na criação (`4037`, tabela já encurtada às 02:59) | 360 e 390 | 80 | **2** ✓ | `08-recusa-com-pix-360-claro.png` |

  A frase de `ANTIFRAUD` ainda repete o título: "Não foi possível pagar com cartão. Não foi possível concluir a compra…".
- **Por que bloqueia.** A recusa pelo banco (sem limite, ligar para o banco, antifraude) é a recusa **mais comum** com cartão real, e o teste real é o próximo passo do dono (S33). A guarda nova não pega o caso: nenhum percurso do gate passa por recusa do emissor, e o único dublê é o da criação (`CARD_CREATION_REFUSAL_4037`).
- **Conserto.**
  1. Encurtar `CARD_DECLINE_MESSAGES` para ≤ 46 caracteres, no mesmo molde da tabela da criação (`payment-charges.service.ts:534-540`). O título mais a frase de 80 caracteres já cabem em 2 linhas a 298 px. A saída sai da frase porque os botões já a oferecem. Proposta:
     - `INSUFFICIENT_FUNDS`: "Nada foi cobrado: o cartão está sem limite."
     - `CARD_DATA`: "Nada foi cobrado: confira os dados do cartão."
     - `AUTHENTICATION`: "Nada foi cobrado: confirme no app do banco."
     - `ANTIFRAUD` e `GENERIC`: "Nada foi cobrado: este cartão não passou."
     - `ISSUER_UNAVAILABLE`: "Nada foi cobrado: o banco não respondeu."
     - `CALL_ISSUER`: "Nada foi cobrado: libere a compra no banco."
  2. Na mesma passada, a reserva `CARD_DECLINED_FALLBACK_MESSAGE` (`payment-charges.service.ts:255-257`) está **sem acento** ("Nao foi possivel… cartao"). Trocar por "Nada foi cobrado: este cartão não passou."
  3. Se o PagBank ainda tem rota viva, fazer o mesmo em `pagseguro.client.ts:334`.
  4. Re-pinar o `PAYMENTS_MANIFEST` (`payment-rail-freeze.spec.ts`), com o motivo ao lado, como foi feito com a tabela da criação. A revisão de pagamento confere.
  5. Prender o caso no gate: um estado em `MESSAGE_STATES` (ou uma variante do dublê de recusa) com a frase mais longa da tabela do emissor, medida a 360 e 390. Assim a regra fica viva para a família inteira.
- **Dono:** API/pagamento (fora das posses A, B e C). Pedido ao integrador.

### M1 [MAIOR] O aviso novo "cupom saiu da sacola" encosta na borda da tela e solta o foco no `body`

- **Evidência.**
  - **Borda.** A 360 px a caixa vai de x=0 até 15 px da direita, por causa da barra de rolagem do Chrome headless (`ux-probe2.json`, `cupom-vencido-borda-360`). Os irmãos `.shop-cart__items` e `.shop-cart__coupon` têm 16 px de cada lado. No celular, com barra sobreposta, ela fica de ponta a ponta. Ver `24-cupom-vencido-360.png` e `11-cupom-vencido-sacola-390-claro.png`. É exatamente a queixa do dono ("totalmente apertada, muito na borda").
    - Causa: `CouponExpiredNotice` (`CartScreen.tsx:73-74`) é filho direto de `.shop-cart__scroll`, sem o invólucro com margem que o `CouponChip` tem.
  - **Foco.**
    - Por teclado, "Dispensar" leva o foco ao `<body>` (`ux-probe.json`, `cupom-vencido-390-claro.afterDismiss`).
    - "Aplicar de novo" também (`ux-probe2.json`, `afterReapply`).
    - O botão some e o próximo Tab recomeça do topo do documento. É o mesmo defeito que a R3 consertou no pop-up de boas-vindas.
  - **Anúncio.** O `role="status"` nasce junto com o texto, na montagem. O leitor de tela em geral não anuncia uma região viva que nasce já cheia. A pessoa só acha o aviso navegando.
- **Conserto.**
  - **Borda:** envolver o aviso em `<div className="shop-cart__coupon">` (o mesmo respiro do chip), ou CSS de posse B: `.shop-cart__scroll > .shop-coupon-refusal { margin-inline: 1rem; }`.
  - **Foco:** depois de dispensar ou reaplicar, focar o gatilho do `CouponChip` com `preventScroll`, num `requestAnimationFrame`, ou o próprio chip em "Conferindo cupom…".
  - **Texto:** hoje diz "Saiu da sacola" duas vezes (no selo e na frase). Sugestão: selo "Expirou" e frase "Ficou 6 h na sacola sem pedido."
  - **Guarda:**
    - acrescentar à `messageLinesProbe` a regra "aviso a ≥ 12 px da borda da janela", já que hoje ela mede o botão dentro do aviso, mas não o aviso contra a tela;
    - acrescentar o estado `cupom-vencido` a `MESSAGE_STATES`. O semeador está em `ux-probe2.mjs`: `sessionStorage['shop:coupon-choice:v1:<slug>']` com `at` 6 h + 1 min atrás.
- **Dono:** B (`CartScreen.tsx`, `CouponRefusalNotice.tsx`, `shop-coupon-refusal.css`, gate).

### M2 [MAIOR] O produto sem foto tem o coração por cima do disco das iniciais e a letra-fantasma vazando da foto

- **Evidência medida** (cardápio padrão do gate, todos os cartões de lista, loja aberta e fechada; `ux-probe.json` `thumbs` e `ux-probe2.json` `fotos-reserva-aberta-*`):
  - **Coração sobre o disco:** `.shop-card__save` (44 px) cobre **456 px²** do `.shop-card__disc` (54 px) em todo cartão, a 360 e a 390.
    - Medidas a 390: coração em x 307–351, y 363–407; disco em x 265–319, y 369–423.
    - O disco está alinhado ao **topo** da foto, e não ao centro, e o coração fica no canto superior direito.
  - **Fantasma vazando:** `.shop-card__ghost` (84 px, `position:absolute`) passa 8 px da borda direita da foto e 20 px da de baixo.
    - Medidas: foto em x 239–345, y 369–475; fantasma em x 307–353, y 411–495.
    - O `overflow:hidden` está na `.shop-card__thumb`, mas o fantasma usa como bloco de contenção a `.shop-card__media` (`overflow: visible`), porque a foto não é posicionada.
  - **Capturas:** `22-fotos-reserva-aberta-360.png` e `13b-cartoes-foto-reserva-390-claro.png`, e também as capturas `depois-sacola-no-topo-*` do próprio polimento.
  - **Escopo:** a lei (L:171-179) não tem coração no cartão de lista. O defeito vem de antes da R3, mas mora no cartão que a R3 refez (m26/m27) e aparece em todo produto sem foto. O código diz que esse é o caso comum em restaurante pequeno (`ProductCard.tsx:244-250`).
- **Conserto** (CSS de posse C, `shop-app.css`, dentro do bloco do cartão de lista):

  ```css
  .shop-app .shop-card__thumb.is-fallback { position: relative; place-items: end start; padding: .5rem; }
  ```

  - O `position: relative` faz o `overflow:hidden` da foto cortar o fantasma.
  - O disco vai para o canto inferior esquerdo: x 247–301, y 413–467 a 390. Não toca o coração (canto superior direito) nem o "+" (inferior direito, que sai 7 px para fora como na L:179).
  - Prova: na sonda, sobreposição coração × disco = 0 e retângulo do fantasma ⊆ retângulo da foto, a 360 e 390. Vale entrar na bancada do gate.
- **Dono:** C.

### M3 [MAIOR] Duas lacunas da guarda deixaram passar M1 e B1

- **O que a guarda já faz bem.** `messageLinesProbe` com `MESSAGE_STATES` e a medição por caixas de linha estão corretas. Reproduzi os 4 estados do dono e todos dão 2 linhas ou menos, sem violação.
- **Onde ela é cega:**
  1. **Recusa do emissor.** Nenhum estado nem percurso a exercita (ver B1).
  2. **Aviso contra a janela.** A regra 3 mede o botão dentro do aviso (≥ 12 px), mas nunca o próprio aviso contra a janela (ver M1).
  3. **Telas da R3 que nenhum percurso visita:**
     - a sacola com cupom vencido;
     - a página única com conta exigida e a linha "Entre na sua conta para pagar com cartão";
     - a tela "Conta indisponível".
- **Conserto:** os três itens de "Guarda" descritos em B1 e M1, mais um estado `conta-exigida-unica` (cartão escolhido) em `MESSAGE_STATES`. A linha de entrar mede 2 linhas mais o botão, e está ok hoje (`06-conta-exigida-cartao-360.png`). É para continuar ok.
- **Dono:** B (gate).

### m1 [MENOR] m33: o subtítulo da página única perdeu o nome da rede (regressão contra a lei)

- **Lei:** L:431 desenha `{{ ck.stepLabel }}` e L:1302 define `stepLabel: 'MaWall Peixaria · ' + br.label`, ou seja, **rede · filial**.
- **Antes da R3:** o código fazia exatamente isso (`network?.name ?? name` + `· branchLabel`).
- **Depois:** `CheckoutScreen.tsx:1409` virou `store.branchLabel ?? store.name`, e a captura mostra só "Centro" (`01-checkout-unica-topo-390-claro.png`).
- **A premissa do plano estava errada.** O plano dizia que a página única era a única tela que escrevia o nome da rede. Mas a L:1302 também escreve a rede, como a entrada (L:906), que a própria R3 acertou com `EntryHero`.
- **O que causava o caso "Fishop".** O problema real era o dado (C-12).
- **Conserto:** voltar a `{(store.network?.name ?? store.name) + (store.branchLabel ? ' · ' + store.branchLabel : '')}`, a mesma expressão de `EntryHero` (`PasswordLogin.tsx:185`).
- **Dono:** B.

### m2 [MENOR] O cartão fechado guarda 56 px vazios abaixo da explicação

- **Evidência:** `shop-experience.css:151-153` mantém `padding-bottom: 3.5rem`, da v4, com o comentário "Keep the bottom-anchored favorite below every line of the notice". Na v5 o favorito fica no topo. Medi `deadPx: 56` a 390 (`ux-probe2.json`, `cartao-fechado-espaco-390`, e `23-cartao-fechado-390.png`). É a mesma família da sobra que o m26 zerou no corpo do cartão.
- **Conserto** (C, `shop-app.css`): `.shop-app .shop-card:not(.shop-card--story) > .shop-card__blocked { padding: 0 .875rem .875rem; }`.

### m3 [MENOR] O aviso de fechada diz "Fechada" e o selo ao lado diz "Fechado"

- **Na mesma tela, com 40 px de distância:**
  - o selo diz "Fechado" (`strings.ts:18`, `closedNow`);
  - o aviso diz "Fechada · abre hoje às 18:00" (`strings.ts`, `closedOpens`);
  - a lista de filiais diz "Fechada agora".
- **A lei é masculina nos dois:** "Fechado agora · abre hoje às 18h" e o selo "Fechado · abre às 18h" (L:1229-1230).
- **Conserto:** `closedOpens: (when) => \`Fechado · abre ${when}\`` e `closedBanner: "Fechado agora"`. "Loja fechada agora" também serve, desde que o padrão seja um só. O teste `home-presentation` e o `expect` de `MESSAGE_STATES` acompanham. Cabe em 1 linha a 360, porque "domingo" é a manchete mais longa e foi medida.
- **Dono:** A (frases) e B (gate).

### m4 [MENOR] Mesa não achada: a mesma instrução aparece duas vezes seguidas

- **Evidência:** logo acima do aviso "**Não achamos esta mesa.** Leia o QR de novo ou chame a equipe.", a nota do seletor diz "Leia o QR code da mesa para pedir." (`depois-mesa-nao-achada-*`). O segmento "Na mesa" continua selecionado com a mesa não resolvida.
- **Conserto:** esconder `shop-fulfillment__note` (o `ta.table.hint`) quando `table.state === "unavailable"`. A nota é para quem ainda não leu o QR; quem leu e falhou já tem o aviso com a saída.
- **Dono:** A (App/HomeContent).

### m5 [MENOR] Boas-vindas: com três condições, "31/10" fica sozinho na 2ª linha e o painel passa do aceite do m30

- **Evidência:** com um título que não fala de "primeiro" (texto livre do dono, como "Ganhe 10% de desconto"), aparecem as três condições: "mínimo R$ 40,00 · só no 1º pedido · vale até 31/10".
  - Ficam 2 linhas, o que está dentro da regra, mas a quebra cai dentro da condição: "vale até / 31/10".
  - O painel mede **469 px a 390**, contra o aceite do m30 (≤ 460).
  - Captura: `12-boasvindas-titulo-sem-1o-pedido.png`.
  - O caso do gate (título com "primeiro") dá 1 linha e 449 px. ✓
- **Conserto:**
  - **A:** montar `terms` como `<span>` por condição, unidos por " · ".
  - **C:** `.shop-welcome__terms > span { white-space: nowrap; }`, para a quebra só cair entre condições.
  - Encurtar `ta.welcome.first` para "1º pedido". A linha fica "mínimo R$ 40,00 · 1º pedido · até 31/10" (39 caracteres) e cabe em 1 linha a 282 px.
  - Acrescentar a `MESSAGE_STATES` uma variante `boas-vindas-tres-condicoes`.
- **Desvio da lei, aceito:** a lei põe as condições à direita do código (L:1019). O dono pediu o fim do aperto, e a regra dele vence a lei.

### m6 [MENOR] O "Pagar com Pix" da recusa não paga: só troca a forma

- **Evidência:** tocar "Pagar com Pix" (no aviso) marca `PIX_ONLINE`, fecha a recusa e põe o foco no rodapé, que **também** diz "Pagar com Pix" (`ux-probe.json`, `recusa-com-pix-360-claro.afterPix`; `09b-recusa-pix-360-claro.png`). São dois botões iguais em sequência, e o primeiro promete uma ação que não faz.
- **Conserto:** rótulo "Trocar para Pix" (`strings-checkout.ts`, `payWithPix`). Ajustar `tapByText` no percurso `card-online-refused`.
- **Dono:** B.

### m7 [MENOR] Recusa por valor (4037): "Usar outro cartão" é beco sem saída

- **Evidência:** com `AMOUNT`, qualquer cartão recebe a mesma recusa pelo mesmo valor. O aviso oferece "Usar outro cartão" e o rodapé continua "Pagar com cartão". O cliente só sabe o motivo pela frase. O motivo não viaja no 402 (`cobrarCartaoSeNecessario` manda só `code` e `message`).
- **Conserto:**
  - Na próxima passada com revisor de pagamento, que já repina o arquivo (ver B1), mandar `reason` no 402.
  - Com `AMOUNT`, esconder "Usar outro cartão" e trocar o verbo do rodapé.
  - Até lá, a frase curta atual ("valor não aceito no cartão") é aceitável.
- **Dono:** API/pagamento e B.

### m8 [MENOR] Frases encurtadas que perderam sentido ou ficaram ásperas

- **`tooManyAttemptsOpenOrderHint`** (`strings.ts:812-813`): "Esta não foi cobrada: pague pelo pedido em andamento."
  - "Esta" fica sem substantivo.
  - O `wait` é ignorado.
  - A ordem "pague pelo pedido em andamento" é **errada** quando o pedido ativo é em dinheiro ou já foi pago: `hasActiveOrder` é qualquer pedido ativo (`checkout-failure.ts:132`).
  - Proposta: "Esta tentativa não foi cobrada. Confira o pedido em andamento." (63 caracteres).
- **`payUnavailable`:** "Pix indisponível: cancele este pedido antes de tentar outra forma de pagamento."
  - Virou uma ordem para cancelar e sumiu o "acompanhe por aqui".
  - Proposta: "Pix indisponível. Para pagar de outro jeito, cancele antes." (≤ 60).
- **A família "Não abrimos / Não criamos / Não guardamos / Não atualizamos"** (`PasswordLogin.tsx`, `AccountLoyalty.tsx`, `AccountCardPaymentForm.tsx`, `strings-account.ts` `unavailableBody`). Em pt-BR soa como recusa deliberada ("nós decidimos não abrir"), e não como falha.
  - Proposta: "Não deu para …". Por exemplo: "Não deu para abrir o campo seguro.", "Não deu para criar a conta."
  - A tela "Conta indisponível" fica "Não deu para abrir a conta agora. Tente de novo em instantes."
- **"Acesso foi confirmado, mas a conta não carregou."** (`PasswordLogin.tsx:128`): falta o artigo. Proposta: "Acesso confirmado, mas a conta não carregou. Tente de novo."
- **Dono:** A (`strings.ts`) e C (conta e entrada).

### m9 [MENOR] Aba Loja pública: frase órfã do SMS em Clientes

- **Evidência:** `clients.pt-BR.ts:332` (`marketing`) ainda diz "Novidades e promoções só valem para quem confirmou o telefone **por código**…". O link "Códigos por SMS: limite em Avançado", que explicava o código, saiu (`ContaclientePanel.tsx`), e o SMS saiu da aba. O dono lê uma condição que nenhum caminho cumpre.
- **Conserto:** "Novidades e promoções ficam guardadas até a loja confirmar o telefone do cliente. Hoje não há confirmação por SMS." Fazer o mesmo no `en-US`.
- **Dono:** dono do R2 (`apps/web`).

### m10 [MENOR, de antes da R3, mesma tela] Bloco "Como receber" com uma modalidade só nasce com ~28 px vazios no topo

- **Evidência:** `.shop-fulfillment__solo { margin-top: 1.75rem }` (`shop-checkout.css:860-862`) foi escrito para um bloco que tinha título acima. Na v5, com uma modalidade só, a frase é o primeiro filho do cartão (`01-checkout-unica-topo-390-claro.png`).
- **Conserto** (B): `.shop-co--v5 .shop-checkout-receive > .shop-fulfillment__solo { margin-top: 0 }`.

---

## 2. Conferência item a item

### 2.1 Os quatro estados do dono e a regra das 2 linhas

Medi de novo no build final (`r3-polish/depois-*` e as minhas sondas):

| Estado | 360 | 390 | Botão | Veredito |
|---|---|---|---|---|
| Mesa não achada | 2 linhas | 2 linhas | "Tentar novamente": linha própria, 44 px, rótulo em 1 linha | ✓ (m4 é redundância, não aperto) |
| Sacola do topo, 15 itens | pílula de 74×44, "15" a 15 px da borda dela, pílula a 16 px da tela (31 com a barra do headless) | igual | — | ✓ |
| Loja fechada, 7 variantes | 2 linhas | 2 linhas | sem botão (o "Agendar" saiu com a D-R3-2) | ✓ (m3 é gênero) |
| Pop-up de boas-vindas | condições em 1 linha, painel 446 | 1 linha, 449 | "Usar este cupom" e "Agora não" com 44 px | ✓ no caso do gate; m5 no caso de três condições |
| Cartão de produto com a loja fechada | 2 linhas | 2 linhas | — | ✓ (m2 é o vão) |
| Recusa na criação (4037) | 2 linhas | 2 linhas | 2 botões de 44 px, empilhados a 360 e lado a lado a 390 | ✓ |
| Recusa do emissor | **4** | **3** | ok | ✗ **B1** |
| Cupom vencido na sacola | 1 linha mais o código e o selo em 2 | igual | "Aplicar de novo" com 44 px | ✗ **M1** (borda) |
| Conta exigida, linha do cartão | 2 linhas mais "Entrar" (44 px, 14 px de respiro) | 2 linhas mais o botão | ok | ✓ |

**A guarda funciona no que mede.** Ela acusou 61 violações → 0 no recibo do polimento, e eu reproduzi 0 em todas as minhas telas com a mesma função. As lacunas estão em M3.

**A exceção `SERVER_COPY` já não existe** (gate de 03:00), e a tabela da criação foi encurtada às 02:59, com o spec prendendo ≤ 50 caracteres. O `r3-polish.md` §2 ("Exceção, uma só") e a pendência §6.1 estão **desatualizados**. O integrador não precisa refazer; precisa registrar no recibo final.

### 2.2 m26 a m36 contra a lei

| Item | Resultado | Evidência |
|---|---|---|
| m26: densidade do cartão | ✓ 134–140 px sem etiqueta e 159 com etiqueta (≤ 142 e ≤ 160) | `r3-c-bench.json` `listCards` |
| m27: "Novo" cortado | ✓ `scrollWidth = clientWidth` em toda etiqueta | `r3-c-bench.json` `tagSpans` |
| m28: "Na mesa" sem QR | ✓ só Retirada e Entrega | `ux-probe.json` `mesa-sem-qr` |
| m29: logo e filial na entrada | ✓ `StoreMark` de 60 px (`IMG` com logo e iniciais sem logo), "Rede · Filial", o degradê da marca sobre a faixa sólida | `14-entrada-*`, `r3-c-bench.json` `entrada-*` |
| m30: pop-up | ✓ 446/449 no caso do gate (lei ~440) | ver m5 para três condições |
| m31: título do montador | ✓ nome do produto a 21 px. "Travessa de peixe meio a meio" (29 caracteres) dá 2 linhas, fora do aceite de 28 | `r3-c-bench.json` |
| m32: chips na borda | ✓ primeiro chip em x=16, sem rolagem horizontal a 320/360/390 | `r3-c-bench.json` `chips` |
| m33: filial no lugar da rede | ✗ regressão no cabeçalho da página única (**m1**); ✓ na entrada | L:431/L:1302 |
| m34: anel no `h1` programático | ✓ `h1` sem anel; botões com 3 px; depois de fechar o pop-up o foco vai ao `h1` da home e o Tab seguinte vai a "Informações" | `ux-probe.json` `boasvindas-*` |
| m35: contraste do banner | ✓ 8,22:1 no claro e 16,24:1 no escuro, sobre `background-color` sólido | `r3-c-bench.json` |
| m36: etapas forçadas pela conta | ✓ a página única continua página única; rodapé "Entrar para fazer o pedido"; Cartão não abre a página do cartão e mostra "Entre na sua conta para pagar com cartão. [Entrar]"; a entrada vem sem "visitante"; as etapas continuam iguais | `05/06/07-conta-exigida-*`, `04-etapas-*` |

**Observação sobre o m36 (não é achado):** com a conta exigida e sem conta, o bloco "Seus dados" ainda pede telefone e nome, que a entrada vai pedir de novo. Vale um próximo passo: com `accountMissing`, recolher o bloco num "Seus dados vêm da sua conta".

### 2.3 Sobras da R0

| Item | Resultado |
|---|---|
| UX m6: pop-up para conta que já pediu | ✓ no código. Espera a conta restaurada (`accountLoading`), confere a elegibilidade em ≤ 2 s e não mostra se falhar. A jornada de cupom está 11/11 no recibo do polimento. |
| UX m10: prazo de 6 h | Função ✓ (aparece uma vez e some). Desenho e foco ✗ (**M1**). |
| UX m12: numeração | ✓ o contador conta só blocos com caixa. Página única: "1 Pagamento", "2 Seus dados e resumo" (o "Como receber" de uma modalidade só não tem título, então não conta). Etapas sem número. A revisão das etapas mostra Receber e Pagamento, sem "Quando". |
| UX m12: foco ao fechar o pop-up | ✓ |
| UX m7 | Já estava na R1+R2 (`App.tsx:2524` `couponFloors`). Nada a revisar. |

### 2.4 Remoção do SMS e do agendamento (loja e aba)

| Lugar | Resultado |
|---|---|
| Loja: entrada | ✓ sem "SMS" nem "código" em nenhuma das duas portas. Com senha, a entrada abre; sem senha, o visitante preenche o perfil neste aparelho. Com conta exigida e sem senha, a API já não exige a conta (`store-account-requirement.ts`: só a senha conta), então "Conta indisponível" só aparece com versão defasada, e ela tem "Voltar para a sacola" (o texto está no m8). |
| Loja: "Sair da conta" | ✓ não cita mais o SMS. |
| Loja: agendamento | ✓ nenhum "agend" na home fechada, na sacola, no rodapé ou no checkout (`ux-probe.json` `loja-fechada-*`: `agendar:false`). O pedido antigo agendado continua com "Agendado para…" no acompanhamento. As frases de recusa de horário que o `submit` congelado ainda traduz ficaram. ✓ |
| Loja: produto com a loja fechada | ✓ "Dá para escolher agora e enviar quando ela reabrir" saiu. Ela prometia o que a tela não deixa fazer. |
| Aba: SMS | ✓ painel, cartão, linha do índice, sinônimos de busca, ícone e `en-US` saíram. O registro de painéis e o contrato (31 painéis) acompanham. ✗ uma frase órfã em Clientes (**m9**). |
| Aba: agendados | ✓ a chave saiu. O cartão "Indisponível" e o painel com uma frase dizem onde ficam os agendados antigos ("na fila, em Agendados", que existe em Pedidos como `queueScheduled`). O índice e o celular mostram "indisponível", qualquer que seja a coluna (15 de 16 filiais tinham "Ligado"). Sem beco: a busca por "agendar" leva a esse painel, e ele explica. |

### 2.5 Recusa do cartão (P0): clareza, tom e saídas

- **Desfecho:** fica no checkout, com `role="alert"`, título e motivo. Nunca "verificando". As saídas são reais:
  - Pix (só quando a filial recebe Pix) ou "Escolher outra forma de pagamento";
  - "Usar outro cartão", que remonta o formulário limpo e abre a página do cartão com o foco no `h2` dela (`ux-probe.json` `otherCard`).
- **Foco:** vai à primeira saída só quando ela pode recebê-lo. Medido a 360 e 390, claro e escuro (`focus: BUTTON "Pagar com Pix"`).
  - Sem Pix, "Escolher outra forma" leva o foco ao rádio marcado do bloco de pagamento.
  - A recusa achada pela recuperação usa a frase própria da loja, dita uma vez por transação.
- **Tom:** pt-BR gentil. "Nada foi cobrado" está sempre presente.
- **Restos:** B1 (tabela do emissor), m6 (rótulo) e m7 (`AMOUNT`).

### 2.6 X16 (F1)

✓ "Adicionar observação" traz o campo para a vista e o foca (`afterNoteOpen: TEXTAREA, inViewport`). O INP de 40 ms a 360 e 390 está no recibo do polimento. Não medi de novo: a máquina estava com outro agente.

## 3. Fora do escopo, no mesmo diff (só registro)

- **Botão flutuante da Sinapse desligado** (`AppShell.tsx`, `SINAPSE_FLOATING_LAUNCHER = false`) e retirada do `sinapse-launcher-yield`. O código cita uma decisão do dono de 03/10, que contradiz a S47 ("Sinapse visível com canto reservado"). O integrador precisa citar a mensagem do dono no recibo, porque não é item da R3.
- **`r3-polish.md` §2 e §6.1 estão desatualizados.** A exceção e a pendência da tabela da criação já foram resolvidas às 02:59–03:00.

## 4. Pedidos por dono de arquivo (para o corretor)

| Dono | Itens |
|---|---|
| API/pagamento (com revisor de pagamento e re-pino) | B1 (tabela do emissor, reserva sem acento e PagBank, se vivo); m7 (`reason` no 402, na próxima passada) |
| B | M1 (invólucro com margem, foco, selo e frase); M3 (estados novos e a regra da borda na guarda); m1 (subtítulo rede · filial); m6 (rótulo "Trocar para Pix"); m10 |
| C | M2 (`.shop-card__thumb.is-fallback` com `position: relative`, disco no canto inferior esquerdo); m2 (o vão do cartão fechado); m5 (CSS `nowrap` por condição); m8 (frases de conta e entrada) |
| A | m3 (gênero de "Fechado"); m4 (nota duplicada da mesa); m5 (`<span>` por condição e "1º pedido"); m8 (`strings.ts`) |
| R2 / `apps/web` | m9 |

## 5. Prova pedida depois dos consertos

- `--only-message-states` com os estados novos (emissor mais longo, cupom vencido, conta exigida com cartão, boas-vindas com três condições), a 360 e 390, com 0 violações.
- Sonda dos cartões sem foto: sobreposição 0 e fantasma dentro da foto.
- `payment-rail-freeze` verde com o re-pino comentado.
- Percurso `card-online-refused` verde com o rótulo novo.

Rodar tudo pelo semáforo, com a máquina quieta.
