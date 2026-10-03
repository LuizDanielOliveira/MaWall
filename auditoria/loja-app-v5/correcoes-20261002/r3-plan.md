# Onda R3: loja contra o desenho e dívida do JS (plano pronto para executar)

Escrito em 02/10/2026 (~14:10–15:30 de Brasília) em **modo leve**, enquanto outro agente rodava a prova completa da R1+R2 no mesmo checkout. Por isso nada foi construído nem testado aqui: nenhum `pnpm`, nenhum `node`, nenhum navegador. O trabalho foi só leitura, `grep` e `git log/diff`. Os bytes saíram de três fontes:

- recibos já gravados (`r0-final-*`, `r1r2-gate-*`);
- recortes do `apps/menu/dist` que o integrador da R1+R2 construiu às 13:28, medidos com o `brotli` CLI (q11) em arquivos de no máximo 22 KB, o que custa milissegundos de CPU. A calibração bate: o pedaço `DoneScreen` inteiro dá 6.075 B no CLI contra 6.074 no gate;
- razões de tamanho, onde não deu para recortar.

Todo número marcado **estimado** precisa ser medido de novo no SHA do merge da R1+R2 (passo 0).

Árvore lida: `restaurant-os` na branch `fix/loja-v5-r1r2`, com a R1+R2 **não commitada** sobre `1e567491`. As linhas citadas são dessa árvore. Lei visual: `restaurant-os/docs/mockups/loja-app-v5/Loja App.dc.html`, citada como **L:n**.

---

## 0. Antes de tudo: o resumo de 10 linhas

1. **A R3 começa de um de dois pontos, conforme a decisão do dono sobre a R1+R2.** A R1+R2 mediu **253.218 B** de JS total, contra o teto temporário de 252.425 (`r1r2-gate.md:13`). O integrador propôs antecipar o corte do render antigo do `DoneScreen` (−1.696 B).
   - Se o dono aceitou, a R3 parte de ~**251.522** e precisa cortar **−4.997 B**.
   - Se não aceitou, parte de **253.218** e precisa cortar **−6.693 B**.
2. **Só corte de verdade baixa o JS total.** CSS morto conta no teto de CSS, não no de JS. Passar módulo para `import()` só tira bytes da **entrada**, e ainda soma ~40–60 B por pedaço novo. O minificador já está no limite: Terser com 3 passadas e `module:true` (`vite.config.ts:703-720`; Vite `chunks/node.js:33725`).
3. **Cortes firmes, que não dependem de decisão do dono, somam ~3,4 KB.** O `DoneScreen` antigo dá −1,70 (se ainda não entrou). O resto soma ~−1,65 a −2,05 KB: chaves de dicionário que só o render antigo usa, rótulos dos schemas, o espaço reservado "nesta versão", a lista repetida de pedidos na gaveta de Informações, textos duplicados e o modo página do endereço. As correções de UX da R3 devolvem +0,3 a +0,6 KB.
4. **Dois cortes grandes são recursos dormentes, e a decisão é do dono:**
   - a entrada por SMS (OTP): **−1.192 B, medido**;
   - o agendamento na loja, fora do bloco congelado `submit`: **−1,8 a −2,3 KB, estimado**.
   Os dois ainda têm interruptor na aba nova (S47 e "SMS" no `SwitchRow`). Por isso não são código morto.
5. **Conta:** sem os dois, a R3 chega a ~249–250 KB. Com os dois e mais a varredura de cobertura (A1), chega a 246.525 ou menos. **Isto precisa ser decidido no começo da R3, não no fim.**
6. **X16 (INP de 248–264 ms) não vem de re-render do React.** A R0 já mediu:
   - a thread principal está livre;
   - com ResizeObserver e IntersectionObserver desligados, nada muda;
   - o `<details>` não controlado não muda nada;
   - a entrada do Event Timing só fecha na interação seguinte.

   A regressão está entre `6cf3c0c4` (30/09, 40 ms) e `6a7196bd`, num intervalo de 7 commits. O suspeito nº 1 é `fad1d80f`, que escondeu a barra de rolagem do scroller interno do checkout (`checkout-experience.css:258,264-265`). Ele é testável com **1 build**. A correção de UX vale de qualquer jeito: ao abrir a observação, trazer o campo para a vista e focá-lo.
7. **X17 já está corrigido na R0** (`shop-checkout.css:332-338`). Os recibos da R0 final e da R1+R2 têm 0 "obstruidos". A R3 só prova de novo, depois do m36.
8. **m26–m36 têm causa e correção exatas** (§4). A maior parte é CSS local em `shop-app.css` e 3 linhas em `CheckoutScreen.tsx`/`App.tsx`. O m26 (densidade) é **um** `padding-bottom: 2rem` da v4 (`shop-experience.css:157`) que a v5 nunca zerou, mais a etiqueta em pílula no lugar do sobretítulo da lei (L:173).
9. **Sobras da R0:**
   - IPv6 /64 (seg m10) virou relevante: o `TRUST_PROXY=100.64.0.0/10` está no ar desde 02/10 08:15, então o IP é real;
   - pop-up de boas-vindas para conta que já pediu (UX m6);
   - aviso do prazo de 6 h (UX m10);
   - numeração dos blocos e foco ao fechar o pop-up (UX m12);
   - "quanto falta para o mínimo" (UX m7).

   Todos entram, com bytes nos pedaços lazy.
10. **Divisão em 3 agentes, com posse de arquivo disjunta** (§6): A (bytes, App, acompanhamento, boas-vindas), B (checkout, X16, gate) e C (desenho da home, catálogo e entrada, CSS morto, IPv6 na API). Três é o teto seguro desta máquina (memória "Workflow derruba o app"). Os gates de navegador rodam **em série e com a máquina quieta**, porque INP mede CPU.

---

## 1. Ponto de partida medido

| Grandeza | Valor | Fonte |
|---|---|---|
| Teto do JS total na árvore | `251_401 + 1024` = 252.425 B | `apps/menu/performance-budget.test.mjs:140` |
| Teto a que a R3 volta | `238_333 + 8 * 1024` = **246.525 B** | mesmo arquivo, comentário `:129-137`; decisão D7 = "reapertar" |
| JS total da R1+R2 | **253.218 B** (vermelho por 793 B) | `r1r2-gate-local.txt` (etapa 47: `JS TOTAL Brotli 253218 > 252425`) |
| Entrada (Home) | 93.208 B, catraca de 93.715 (507 B de folga) | `r1r2-gate-local.txt`; `performance-budget.test.mjs:198-199` |
| Entrada + pré-carregados | 120.552 B | `r1r2-gate-local.txt` |
| Pedaços maiores (Brotli) | entrada 93.208 · portal do motoboy 34.666 · `store-core` 27.192 · `CheckoutScreen` 12.204 · `AccountScreen` 10.608 · `CardPaymentForm` 7.537 · `DoneScreen` 6.074 · `LoginScreen` 5.737 · `AddressStep` 4.832 | `r1r2-gate-menu-chunks-depois.txt` |
| Produção agora | `1e567491` (entrada servida em br: 92.959 B; `store-core` 28.201 B) | `curl https://pedir.mawall.com.br/version.json` e `/assets/*` (GET, 02/10 14:07) |

O teste soma **todo** `.js` do `dist`, incluindo o portal do motoboy (34,7 KB) e o `3ds.js` (`performance-budget.test.mjs:166-185`).

**Passo 0 (integrador, 10 min, no SHA do merge da R1+R2):**

1. Rodar a etapa 47 (`gate:local` ou só o build da vitrine com o teste de orçamento).
2. Gravar `r3-gate-menu-chunks-antes.txt`, no mesmo formato de `r1r2-gate-menu-chunks-depois.txt`.
3. Registrar se o C1 (`DoneScreen` antigo) entrou na R1+R2. Isso decide o cenário A (−4.997) ou B (−6.693).

---

## 2. A dívida do JS: lista de cortes

### 2.1 Regras do corte

- **O que não conta para o JS total:**
  - CSS: tem teto próprio de 96 KiB;
  - mover para `import()`: só a entrada cai;
  - comentários: o Terser já tira.
- **Nada toca os blocos e arquivos congelados:**
  - em `App.tsx`: `completePlacement` 1516–1603, `sendFrozen` 1605–1747, `recoverOrder` 1749–1792 e `submit` 1845–2151;
  - em `api.ts`, `public-response-schemas.ts` (`schemas:paymentStatus` e `schemas:acao-exactKeys`), `vite.config.ts`, `lazy-screens.ts` (`lazy:card-form`) e `serve.mjs`;
  - os 10 arquivos de `FROZEN_FILES` (`payment-rail-freeze.test.mjs:222-319`).
  - A origem dos imports congelados do App (`:327-358`) também não muda.
  - O `payment-rail-freeze.test.mjs` e o `payment-rail-freeze.spec.ts` têm de ficar verdes **sem repin**.
- **Dicionário não sofre tree-shaking.** As chaves de `t`, `ta`, `tp` etc. são propriedades de objeto: o renomeador de chaves curtas (`dictionary-keys.mjs`) encurta o nome, mas a frase continua viajando. Apagar um render obriga a apagar, no mesmo commit, as chaves que só ele lia.
- **Varredura que já fiz:** só 1 chave sem uso em `strings.ts` (`schedule.startOrder`, 34 B). Os outros dicionários estão limpos; os achados do portal são objetos-dado lidos por colchete e ficam (`KEPT`, `dictionary-keys.test.mjs:43-58`). A R0 já tirou 38 chaves. **O dicionário não é mais uma alavanca sozinho; só acompanha os cortes de render.**
- **Duplicação entre pedaços:** procurei literais longos repetidos em pedaços diferentes da loja e não há (só nomes de arquivo de pré-carga). Também não há módulo da loja vazando para o portal (0 ocorrências de `shop-` em `courier-*.js`).

### 2.2 Os cortes

| ID | O quê | Onde (árvore atual) | Bytes Brotli | Base | Decisão? |
|---|---|---|---|---|---|
| **C1** | Render antigo do `DoneScreen`, morto: o App **sempre** passa `renderView` (`App.tsx:2624`), e o `DoneScreen` retorna em `:1200-1218` antes do `return` antigo `:1220-1755`. Saem junto `PaidSeal` (`:112`), `TRAIL_LABEL`/`TRAIL_HINT`/`trailCopy` (`:124-160`), `formatCountdown` (`:89`) e o estado `arrival` | `screens/DoneScreen.tsx` | **−1.696** | Medido pelo integrador (`r1r2-gate.md:13,189`). Meu recorte só do `return` antigo: 6.075 → 4.621 B (−1.454) | não (talvez já entre na R1+R2) |
| **C2** | 27 chaves de `t` que **só** o render antigo lê: `store.pickupOnly`; `track.doorCode{Label,Hint,Aria}`, `rejectReasonLabel`, `newOrder`, `resolveBeforeNew`, `fact{Where,Store,How,Total,PlacedAt,Scheduled}`, `paidChip{,Pix,Card}`, `cancelLink`, `timelineLabel`, `orderNumber`, `backToMenu`, `stepNow`, `updatedAt`, `stale{Title,Hint,Retry}`, `waitingFreshness`, `offline` | `strings.ts:606-927` (seção `track`) e `:16-36` | **−450 a −600** | Valores somam 1.479 B (691 B Brotli isolados). Conferido que nenhuma outra tela usa essas chaves | não (confira se o −1.696 do integrador já as incluiu) |
| **C3** | Entrada por SMS (OTP): `VerifiedLogin`, `apiCustomer.requestOtp/verifyOtp` e o ramo `customerOtpLogin` | `screens/LoginScreen.tsx:18` (ramo) e o componente `b`; `api-customer.ts` | **−1.192** | Medido pelo integrador (`r1r2-gate.md` §3.1). Meu recorte do componente no pedaço `LoginScreen`: 5.738 → 4.706 (−1.032) | **dono** (o SMS ainda tem interruptor na aba nova) |
| **C4** | Rótulos de caminho dos schemas (`"store.network.name"` e afins, ~190 rótulos, 4,8 KB brutos no `store-core`), **só fora** dos blocos `schemas:*` congelados | `public-response-schemas.ts` (rótulos em `throw new Error(\`${label}:…\`)`, `:23-77`) | **−400 a −500** | Estimativa do integrador, confirmada pela contagem. Nenhum teste afirma os rótulos | não (perde parte do diagnóstico do erro; manter o último segmento do caminho) |
| **C5** | "Pedidos anteriores" dentro da gaveta de Informações (`RecentOrderList`), que repete a aba Pedidos da v5. A lei não tem essa lista | `App.tsx:3044-3053`; `components/RecentOrders.tsx:128-164`; chaves `t.orders.*` que só ela usa | **−150 a −250** | Recorte: ~430 B brutos na entrada mais 3 frases | leve (desenho) |
| **C6** | Espaço reservado da onda 0, "ainda não está disponível nesta versão" (`shop-destination`). Toda tela existe; o ramo só aparece com `store` nulo, e aí o certo é `<ScreenLoading/>` | `App.tsx:2898-2899`; `strings-app.ts:23` (`couponsPending`, `accountPending`, `screenPending`); `shop-app.css:233-234` | **−150 a −200** | ~430 B brutos na entrada mais ~170 no `store-core` | não |
| **C7** | Textos duplicados entre dicionários: 916 B brutos, por exemplo "Retirada no balcão" ×3, "Taxa de entrega" ×3, "Ver cardápio" ×3, "Pedido enviado" ×3 | `strings*.ts`, `card-strings.ts` | **−200 a −300** | Contagem de duplicatas ≥ 12 caracteres | não |
| **C8** | Miúdos: `SearchGlyph` duplicado (`MenuSearch.tsx:83` e `StoreIdentity.tsx:368`), `calendarDayIn` duplicado (`state/schedule.ts:96` e `state/next-open.ts:36`), `labelOf` (`ActiveOrders.tsx:77` e `OrdersScreen.tsx:24`), o cabeçalho do modo página do `AddressStep` (os dois usos são `embedded`: `App.tsx:2991`, `AccountAddressManager.tsx:55`; o cabeçalho em `AddressStep.tsx:512-529`) e a prop `avatar` morta (`StoreIdentity.tsx:175,182,196`) | vários | **−100 a −200** | Estimado | não |
| **C9** | Agendamento na loja, **fora** do `submit` congelado: o bloco "Quando" (`CheckoutScreen.tsx:1537-1658`), `ScheduleSlots`, `schedule-slots.ts` e as partes de `schedule.ts` que o `submit` não chama (o `submit` usa `submittedScheduleProblem`/`scheduleProblemMessage`, `App.tsx:1913-1915`, e essas ficam). Também saem `t.schedule.*` e o "Agendar pedido" com a loja fechada | `screens/CheckoutScreen.tsx`, `state/schedule*.ts`, `components/ScheduleSlots.tsx`, `strings.ts:335-385`, `MenuScreen.tsx:772` | **−1.800 a −2.300** | Estimado: ~18 KB de fonte sem comentários. Medir por recorte antes de decidir | **dono** (S25 pediu "remover o agendamento"; S47 guardou o interruptor em Avançado) |
| **C10** | O que a varredura de cobertura (A1) achar: ramos que nenhum percurso executa, do tipo do C1 (props que ninguém passa, variantes sem fixture, modo página de componente só usado embutido) | qualquer pedaço da loja; o portal em segundo plano | **meta ≥ −1.500** | Método §2.3 | por item |
| — | Bytes que a R3 **acrescenta** (m6 no pedaço lazy do pop-up ~+250; UX m10 na sacola ~+150; UX m7 ~+120; m36 ~+80; m28 ~+30; m29 ~+40) | — | **+300 a +600** | Estimado | — |

**A conta, pelos cenários do §0:**

| | Cenário A (C1 já na R1+R2: precisa −4.997) | Cenário B (precisa −6.693) |
|---|---|---|
| Firmes C2+C4+C5+C6+C7+C8 menos o que a R3 acrescenta | −1,0 a −1,7 KB | −1,0 a −1,7 KB |
| C1 | — | −1,70 |
| **Subtotal sem o dono** | **≈ −1,4 (fica em ~250,1 KB)** | **≈ −3,1 (fica em ~250,1 KB)** |
| + C3 (OTP) | −1,19 | −1,19 |
| + C9 (agendamento) | −2,0 | −2,0 |
| **Subtotal com o dono** | **≈ −4,6** | **≈ −6,3** |
| Falta para 246.525 | ~0,4 KB, que vêm da varredura C10 | ~0,4 KB, que vêm da varredura C10 |

**O que isso quer dizer:** o 246.525 só é alcançável com C3 e C9 aprovados **e** com a varredura achando pelo menos ~0,5 KB. Sem as decisões, a R3 entrega ~249,6–250,5 KB e o teto **desce** para o medido + 0 (nunca sobe). A volta final a 246.525 fica para uma R3b, depois das decisões. Ver D-R3-1 a D-R3-3 no §9.

**A linha do teto no fim da R3** (`performance-budget.test.mjs:140`, dono A): `totalJs: min(238_333 + 8 * 1024, medido_final + 1024)`, com a decisão citada no comentário. Se o medido ficar acima de 246.525: `totalJs: medido_final`, sem margem. É a catraca descendo, não subindo, e o comentário aponta a R3b. A Home continua com a catraca de 93.715 (`:198-199`).

### 2.3 A1: varredura de cobertura (o método que acha o próximo C1)

O C1 foi achado lendo código. Para achar o resto sem adivinhar:

1. **B0 (agente B, ~30 min, antes do resto):** flag opcional `--js-coverage-out=<pasta>` em `scripts/check-menu-browser-quality.mjs`. Na criação da sessão CDP: `Profiler.enable` mais `Profiler.startPreciseCoverage({ detailed: true, callCount: false })`. No fim de cada percurso: `Profiler.takePreciseCoverage`, gravado em JSON. **Não muda veredito nem baseline.**
2. **A1 (agente A):**
   - build de rascunho com mapa de fontes, fora do `dist` provado, numa pasta do scratchpad (`vite build --sourcemap --outDir …`);
   - rodar beta, `--include-conditional-online-payment`, `--include-conditional-public-link`, mais `check-menu-coupon-journey.mjs`, `check-menu-payment-recovery.mjs` e `check-menu-deploy-recovery.mjs`, se aceitarem a mesma flag (senão só os três primeiros);
   - unir os intervalos executados por pedaço, mapear para o fonte pelos mapas de fontes e listar as funções e ramos **nunca executados**, com o tamanho bruto;
   - medir cada candidato por recorte (`brotli -q 11` no pedaço sem o intervalo), como no C1.
   - O script fica em `auditoria/loja-app-v5/correcoes-20261002/r3-harness/js-coverage.mjs`, fora do produto.
3. **Triagem** (o "nunca executado" **não** é "morto"): ficam os caminhos de erro, os estados raros e os ramos de capacidade ligada em alguma filial (mesa, cupom, Clube, carteira, mapa de endereço). Sai só o que não tem quem passe a prop ou quem ligue a variante (o padrão do C1).
4. **Meta:** ≥ 1,5 KB. Prazo: 2 h. Se não achar, o resultado vai para o recibo e a decisão volta ao dono.

### 2.4 Entrada (Home): só para m16/m23, não paga a dívida do total

- A R3 tira da entrada C5 (~130 B), C6 (~120 B) e C8 (~50 B), e põe m28 (~30 B). A entrada fica em ~93,0 KB, contra a catraca de 93.715.
- **Não** pôr `ActiveOrderStrips`/`RecentOrderStrip` em `import()`: elas pintam na primeira pintura para dar CLS zero (`App.tsx:2727-2742`).
- **Não** mexer em `schedule.ts` na entrada: o `submit` congelado o usa (`App.tsx:1913`).
- **Opcional E1 (A, só se sobrar tempo):** armar o `rum.ts` (291 linhas) depois do `load`. Os observadores com `buffered: true` recebem LCP, CLS e eventos já registrados. A entrada cai ~1,2 KB e o total sobe ~50 B. Prova: `rum.test.mjs`, `telemetry.test.mjs` e PUB-03.

### 2.5 m18: extrair do `App.tsx` (higiene, não bytes)

- O `App.tsx` tem 3.118 linhas. **Extrair não muda o total.** Os ganchos chamados no render continuam com import estático e no mesmo pedaço.
- `useAccountSession` já existe como `useCustomerSession` (`App.tsx:306`).
- **Escopo seguro na R3 (A9, opcional):** `useTableSession` = o estado da mesa e os efeitos de contexto (`App.tsx:271-305` e o efeito em `:2375-2420`). `retryTableOrder` (`:1793-1844`) e `submitTable` (`:2172`) **ficam**: eles chamam as funções congeladas.
- **`useCheckoutSubmission` não entra na R3.** Ele carrega o `submit` congelado, e mover o bloco de arquivo exige repin com revisor de pagamento.
- **Sem Prettier no `App.tsx`:** ele reformataria os blocos congelados e mudaria os hashes. Prettier só nos módulos extraídos.
- O teste que recorta o App por comentário (`checkout-account-gate.adversarial.test.mjs:9-15`) passa a testar o módulo extraído por comportamento.

---

## 3. X16 (INP do checkout no celular) e X17

### 3.1 Fatos medidos (não refazer)

- **O toque lento é o `pointerdown` em `.shop-co__optional > summary`, abrindo a observação:**
  - 248/264 ms em `mobile-360-light` e `mobile-390-light`, nos 3 perfis (`r1r2-gate-menu-browser-beta.json`, `interactionToNextPaintWorst.target = "summary"`);
  - todos os outros toques ficam em ≤ 96 ms;
  - o toque que **fecha** leva 16 ms (`r0-gate.md:156`).
- **A sequência do gate:** `check-menu-browser-quality.mjs:1856-1879` toca o `summary`, espera a `textarea`, captura, preenche e toca de novo.
- **A R0 já excluiu** (`r0-gate.md:155-165`):
  - não é a thread principal: o rAF do `toggle` roda na hora;
  - não é ResizeObserver nem IntersectionObserver: com os dois desligados, nada muda;
  - não é o `<details>` controlado: não controlado, nada muda (`r0-final.md:16`).
- **Onde acontece:** só quando o checkout rola dentro de `.shop-co__grid`, com `overflow-y:auto` no celular (`checkout-experience.css:253-268`). No desktop leva 24 ms.
- **O sintoma:** a entrada do Event Timing só fecha na **próxima** interação. Os 248–264 ms "determinísticos" são, então, o tempo entre o toque e o próximo passo do próprio gate.
- **A janela da regressão:**
  - os recibos de 30/09 em `6cf3c0c4` (15:55) e `7d60349c` (15:36) têm pior toque ≤ 56 ms, sem `summary` (`ondas/wave5-menu-browser-linux-*-default.json`);
  - a regressão está num destes 7 commits (`git log 6cf3c0c4..6a7196bd -- apps/menu/src`): `fad1d80f`, `e81b1f81`, `a3cedd80`, `69fca707`, `e0b5f744`, `b83b93fe`, `b15e1671`.

### 3.2 O caminho de render no toque (o que re-renderiza o quê)

- `onToggle` faz `setNoteOpen` (`CheckoutScreen.tsx:2227`, estado local em `:385`). Isso re-renderiza **só o `CheckoutScreen` e os filhos**. O App não re-renderiza (o estado não sobe) e o `ShopShellProvider` não muda.
- Os filhos re-renderizam todos, porque não há nenhum `memo` em `apps/menu/src`: `FulfillmentPicker`, `CheckoutSteps`, `PaymentSelector`, `CouponChip`/`CouponRefusalNotice`, `CheckoutReview`, `OrderPanel` (resumo), o aviso de privacidade compacto e o `PriceTicker` da barra.
- Os efeitos de layout de `:486-490` e `:493-513` não rodam de novo: as dependências não mudam.
- O RO de `:507-508` dispara depois do layout (`.shop-co__main` cresce). O `measure` lê `getBoundingClientRect` de todos os controles e chama `setContentNeedsFlow(mesmo valor)`, o que sai cedo. A `textarea` nem entra no seletor de `:502`.
- **Custo de referência:** cada tecla na `textarea` re-renderiza App + Checkout (`setNote`, que vai para `patchDraft` em `:373-376`, depois `onDraftChange` e o `setCheckoutDraft` do App) e mede ≤ 32 ms com a CPU a 4×.

**Conclusão:** memo e estado colocado não consertam o X16. O atraso é de **apresentação do quadro**, não de script. Por isso a ordem abaixo é **medir a causa, e só depois corrigir**.

### 3.3 Plano (agente B)

1. **E1: um build só, ~15 min com a máquina livre.**
   - O `fad1d80f` acrescentou `scrollbar-width: none` e `::-webkit-scrollbar { display:none }` ao scroller interno (`checkout-experience.css:258` e `:264-265`).
   - Com a barra visível, o conteúdo que cresce abaixo da dobra mexe no polegar da barra, e isso é dano visível no quadro. Sem barra, o único dano visível pode estar recortado.
   - Tirar só essas duas regras, construir e rodar `node scripts/check-menu-browser-quality.mjs --pub03-scenario=mobile-390-light --pub03-scenario=mobile-360-light` (a flag existe: `:798-800`).
   - Se cair para ≤ 60 ms, a causa está confirmada.
2. **E2: só se o E1 der negativo.** Bisseção nos 7 commits, com o mesmo cenário (3 builds; começar por `a3cedd80`). Segundo suspeito: `69fca707`/`e0b5f744`, que trocaram o `<details>` de privacidade logo abaixo da observação por uma caixa estática. A `textarea` aberta ficou inteira abaixo da dobra do scroller.
3. **F1: correção de produto, que entra de qualquer jeito e é UX legítima.**
   - Hoje o campo aberto nasce abaixo da dobra e fica invisível. A pessoa toca "Adicionar observação" e não vê nada mudar.
   - Mudança em `CheckoutScreen.tsx:2223-2242`:

     ```tsx
     onToggle={(event) => { const open = event.currentTarget.open; setNoteOpen(open);
       if (open) requestAnimationFrame(() => { const field = noteRef.current;
         field?.scrollIntoView({ block: "nearest" }); field?.focus({ preventScroll: true }); }); }}
     ```

   - Mais `ref={noteRef}` na `textarea`. O `scroll-padding-block: 1rem` de `:262` já dá o respiro.
   - **Não** mexer em `scrollbar-width`: a lei esconde as barras (L:37, `scrollbar-width:none`).
   - **Risco:** o foco abre o teclado no celular, que é o esperado para essa ação. O `capture("checkout-observacao-aberta")` do gate segue exigindo `visibleTextareas === 1` (`:1860-1863`).
4. **F2: só se E1/E2 apontarem outra causa que o F1 não cubra.** Reverter a linha culpada, com a justificativa no comentário.
5. **Diagnóstico no gate (sem mudar veredito):** registrar no PUB-03, por interação, `processingStart − startTime`, `processingEnd − processingStart` e o atraso de apresentação, mais as entradas `long-animation-frame` que cruzam o toque (o Chrome 151 tem a API). O próximo investigador vê na hora se é script ou apresentação.
6. **Opcional e separado (não é X16):** custo por tecla.
   - `note` local no `CheckoutScreen`, gravada no rascunho no `blur`, ao fechar o `<details>`, no envio e na desmontagem. O envio já lê `payment.note` do formulário, sem tocar o `submit` congelado.
   - `memo` em `PaymentSelector`, `FulfillmentPicker`, `CheckoutReview` e `OrderPanel`, com `useCallback` nos callbacks que eles recebem.
   - Meta: tecla ≤ 24 ms. Custa ~+150 B.

**Aceite do X16:** PUB-03 `mobile-360-light` e `mobile-390-light` com **mediana de 3 rodadas ≤ 200 ms** nos três perfis (beta, online, link público). Nenhuma mudança em `PUB03_BUDGET` (`:1462`) nem em `scripts/baselines/menu-browser-quality.json`. O recibo traz o resultado do E1 (e do E2, se rodar), com o commit culpado.

### 3.4 X17 ("Fazer pedido" fora da janela a 1280×800)

- **Já corrigido na R0** (#410). Em `shop-checkout.css:332-338`, o painel lateral tem a altura da janela, o resumo rola dentro dele e o rodapé com o total e o verbo fica sempre visível.
- **Evidência:** 0 "obstruidos" em `r0-final-menu-browser-beta.txt` e em `r1r2-gate-menu-browser-{beta,online,public-link}.txt`. A falha original era `desktop-light`, com `.shop-co__addmore` e o "Fazer pedido" obstruídos (`analise-20261001/D-engenharia-loja.md:44`).
- **R3 (B2):** o m36 passa a renderizar a página única quando a filial exige conta. Por isso entra um percurso novo, `checkout-account-single`, em `desktop-light` 1280×800 e `mobile-390-light`: página única, conta exigida, sem conta. O percurso confere:
  - "Entrar para fazer o pedido" alcançável (cobertura 0);
  - o toque leva à entrada;
  - na volta, o checkout continua em página única, sem chips de etapa.

---

## 4. Fidelidade ao desenho (m26–m36, sobras do X15, m22, m25, m20)

Formato: **Lei** (o que o `.dc.html` mostra) · **Loja** (o que o código faz, com arquivo:linha) · **Mudança** · **Risco** · **Prova**. As medições de aceite usam a fixture `scripts/fixtures/storefront-design-quality.fixture.json` (R1) a 360 e 390 px, claro e escuro. Cada uma vira linha no recibo `r3-bench.json`.

**m26: densidade dos cartões de lista (agente C)**
- **Lei:** cartão com `padding:14px` (L:171) e foto de 106×106 (L:179), ou seja, 134 px. Etiqueta como sobretítulo de 10,5 px em caixa alta, sem pílula (L:173). Nome 15,5 (L:174); descrição 13 px com 2 linhas (L:175); preço com `padding-top:10px` (L:176).
- **Loja:**
  - o piso de 134 está certo (`shop-app.css:167`, `--store-target-block: 8.375rem`);
  - mas `shop-experience.css:155-158` (`.shop .shop-card__body { padding: 0 0 2rem }`, regra da v4 para um favorito ancorado embaixo que a v5 não tem: o botão de pôr na sacola fica no canto da foto, `shop-app.css:179`) **nunca é zerada** por `shop-app.css:168`. São +32 px de branco sob o preço;
  - as etiquetas são uma fileira de pílulas com borda (`shop-app.css:175-176`), ~24 px + 6 de margem;
  - a tipografia 18/15/14 é aceita (onda 0, E4, `shop-paridade.css:410-428`).
- **Mudança:**
  - `shop-app.css:168`: `.shop-app .shop-card__body { flex: 1; min-width: 0; padding: 0; }`;
  - regra nova, logo abaixo da `:176`: `.shop-app .shop-card__body > .shop-card__tags { margin-bottom: .125rem }` e `.shop-app .shop-card__body > .shop-card__tags > span { padding: 0; border: 0; background: none; color: var(--store-brand-strong); font-weight: 800; letter-spacing: var(--store-track-label); text-transform: uppercase }`. O piso de 14 px continua.
- **Risco:** baixo.
  - Trilho e promo têm regra própria, mais adiante no arquivo (`shop-app.css:198`, `:206`), e continuam vencendo.
  - O cartão fechado ou esgotado (`.shop-card__blocked`, `shop-experience.css:151-153`) precisa continuar sem sobrepor o botão.
- **Prova:**
  - altura do cartão de lista a 390: **≤ 142 px** sem etiqueta e com descrição de até 2 linhas; **≤ 160 px** com etiqueta;
  - variação ≤ 8 px entre cartões de mesma forma (antes: 172–240);
  - PUB-03 com CLS 0 e cobertura 0.

**m27: "Novo" cortado (agente C)**
- **Lei:** etiqueta no canto superior esquerdo da foto, 10 px, e o "+" no canto **inferior** direito (L:158 trilho, L:194 grade). A etiqueta tem a largura toda.
- **Loja:** `shop-app.css:177` reserva `right: 3.25rem` para um botão no topo que não existe (o de ação está embaixo, `:179`). Com foto de 106 px a 360, sobram 44 px: "No…" em 13 ocorrências (C-06).
- **Mudança:** `shop-app.css:177`, `right: .625rem`. A reticência de `:178` fica como último recurso.
- **Risco:** etiqueta longa sobre a foto. Já tem reticência.
- **Prova:** a 320, 360 e 390, todo `.shop-card__tags > span` com `scrollWidth ≤ clientWidth` para "Novo" e "Mais pedido".

**m28: "Na mesa" sem QR (agente A)**
- **Lei e plano:** 09-plan-v1, linha 23 (`09-plan-v1.md:94`): a terceira opção só aparece "com token de mesa resolvido em `sessionStorage` (`shop:table:v1:<slug>`) **e** `store.fulfillment.table`". O protótipo mostra "Na mesa" no contexto de QR (L:1231, `modeDefs`).
- **Loja:** `App.tsx:2701` e `:2849` passam `available: capabilities.table && fulfillment.table`, sem o token.
- **Mudança:** nas duas linhas, `available: store?.capabilities.table === true && store.fulfillment.table === true && (tableToken !== null || tableSelected)`, com `tableToken` de `App.tsx:274`.
- **Risco:** a mesa vinda do QR continua com o token de prova. A volta pelo histórico usa `restoredTableSelection` (`App.tsx:961`) e não muda.
- **Prova:**
  - teste de comportamento novo: sem token, 2 opções; com token vivo, 3;
  - `pub03-contract.test.mjs` (os dois `FulfillmentPicker`);
  - gate beta com a capacidade de mesa ligada: a home mostra 2.

**m29: logo da loja na tela de entrada (agente C)**
- **Lei:** L:901-906. Topo em degradê (`linear-gradient(150deg, …)` mais radial), círculo branco de 60 px com a marca, e "MaWall Peixaria · Filial {br.label}".
- **Loja:**
  - `PasswordLogin.tsx:180` desenha a inicial (`shop-entry__mark`), não o logo, com subtítulo `store.network?.name ?? store.name`;
  - o mesmo em `LoginScreen.tsx:78-79` e `:124-126`;
  - topo chapado (`shop-account.css:41`, `background: var(--store-hero-solid)`).
- **Mudança:**
  - exportar `StoreMark` de `StoreIdentity.tsx:105` (dono A: 1 linha, `export`);
  - usá-lo nos três cabeçalhos;
  - subtítulo `{network?.name ?? name}{branchLabel ? ' · ' + branchLabel : ''}`;
  - `shop-account.css:41`: `background-color: var(--store-hero-solid); background-image: radial-gradient(…), linear-gradient(150deg, var(--store-hero-a), var(--store-hero-b))`, os mesmos tokens do `.shop-welcome__hero`.
- **Risco:** contraste do texto sobre os dois extremos do degradê. O `accent.ts` garante `hero-on`.
- **Prova:** foto 1u. Com `logoUrl`, existe `img.shop-mark`. Contraste ≥ 4,5 nos dois extremos, claro e escuro.

**m30: pop-up de boas-vindas alto (A no TSX e nas frases, C no CSS, por contrato de classes)**
- **Lei:** L:1008-1023. Condições em 2 linhas curtas de 12 px, à direita do código ("vale até 31/10<br>mínimo R$ 40", L:1019). O painel tem ~440 px.
- **Loja:** `WelcomeCouponPopup.tsx` põe 3 `<p>` (fim, mínimo, 1º pedido) numa coluna de 138 px a 15 px. São 538 px (C-09). O CSS está em `shop-app.css:254-258`.
- **Mudança:**
  - **A:** um só `<p className="shop-welcome__terms">` com `ta.welcome.endsShort(dd/MM)`, `<br/>` e `ta.welcome.minimumShort(valor)`. A linha "1º pedido" sai: o `headline` já diz isso.
  - **C:** `.shop-welcome__ticket > div:first-child { flex: 1 1 auto }` e `.shop-welcome__terms { flex: 0 0 auto; text-align: end; font-size: var(--store-text-label) }`, porque 14 px é o piso da loja (`shop-tokens.css:126-130`).
- **Prova:** painel ≤ 460 px a 390×844; condições em ≤ 2 linhas; foto 1c.

**m31: título e botão do montador (agente C)**
- **Lei:** L:291, `<h2>` de 21 px "Monte sua travessa" (é o próprio nome do produto, L:1043) e subtítulo de 12 px. L:339: botão de 58 px, "Adicionar travessa" à esquerda e o preço à direita.
- **Loja:** `strings-catalog.ts:30`, `title: name => /^monte\b/i.test(name) ? name : \`Monte ${name}\``, que vira "Monte Travessa de peixe meio a meio". O h1 está a `--store-text-title`, 28 px (`shop-catalog.css:21`). O botão já é "Adicionar" com o `PriceTicker` (`BuilderScreen.tsx:50`).
- **Mudança:**
  - título = `item.name`, sem concatenar;
  - h1 do montador a `--store-text-order-header`, 1.3125rem = 21 px, já existe em `shop-tokens.css`, via `.shop-builder .shop-catalog__header h1`;
  - o substantivo do botão ("travessa") exigiria um campo novo no cadastro: fica fora.
- **Dados (dono):** tirar o prefixo "Design ·" dos grupos no cadastro.
- **Prova:** foto 1h; título em 1 linha a 390 para nomes de até 28 caracteres.

**m32: chips de categoria cortados nas bordas (agente C)**
- **Lei:** L:140. O `padding: 12px 16px 10px` fica **dentro** do trilho que rola, e os chips correm até a borda.
- **Loja:** o trilho mora dentro do respiro de 1rem do `.shop-layout`, e os chips cortam em x=16 e x=374 (C-11). `shop-app.css:152-153` tem margem e padding 0.
- **Mudança:** abaixo de 62rem, `.shop-app .shop-catrow .shop-cats { margin-inline: -1rem }` e `.shop-app .shop-cats__list { padding-inline: 1rem; scroll-padding-inline: 1rem }`.
- **Risco:** rolagem horizontal da página. O gate cobra "sem rolagem horizontal" a 320/360/390. O sublinhado do chip ativo é calculado por `offsetLeft` (`CategoryNav.tsx`).
- **Prova:**
  - primeiro chip com `left = 16` em `scrollLeft 0`;
  - último chip alcançável;
  - `document.scrollingElement.scrollWidth ≤ clientWidth`;
  - `catalog-navigation.behavior.test.ts` verde.

**m33: rede no lugar da filial (agente B no checkout, C na entrada, dono nos dados)**
- **Lei:** "MaWall {br.label} · N itens" (L:348), "Balcão MaWall {br.label}" (L:451), "Válidos na MaWall {br.label}" (L:838), "MaWall Peixaria · Filial {br.label}" (L:906).
- **Loja:**
  - a sacola, os cupons e o balcão do checkout **já** usam `branchLabel` (`CartScreen.tsx:41`, `CouponsScreen.tsx:138`, `CheckoutScreen.tsx:1504,2081`);
  - sobra no código o subtítulo da página única (`CheckoutScreen.tsx:1462`, que usa a rede) e a entrada (m29);
  - a causa na piloto é **dado**: `branchLabel = publicStoreLabel ?? store.name` (`public-store-vitrine.service.ts:306`), e a Design tem "Fishop" no rótulo (C-12).
- **Mudança:** `CheckoutScreen.tsx:1462`, `store.branchLabel ?? store.name`. O dono preenche "Nome da filial" na aba nova (R2).
- **Prova:** checagem de texto na bancada (1i, 1j, 1s, 1u).

**m34: anel de foco depois de navegação por script (agente C)**
- **Lei:** não se aplica (achado de acessibilidade C-16).
- **Loja:** `shop-accessibility.css:82-87` (`.shop [tabindex]:focus-visible`) e `:396` (alto contraste) pintam 3 px no `h1[tabindex="-1"]` que recebe foco por código.
- **Mudança:** nas duas linhas, `.shop [tabindex]:not([tabindex="-1"]):focus-visible`, mais `.shop [tabindex="-1"]:focus { outline: none }`.
- **Risco:** o revisor de acessibilidade precisa concordar. O alvo de foco programático não é operável, e a WCAG 2.4.7 vale para componentes operáveis. O gate já exclui `[tabindex="-1"]` dos controles (`check-menu-browser-quality.mjs:4173`).
- **Prova:** sonda depois de `goTo('coupons')` pelo teclado: o h1 sem `outline`; os botões com o anel (auditoria de foco do gate).

**m35: banner sem `background-color` sólido (agente C)**
- **Lei e plano:** regra B3 (`09-plan-v1.md:98`): texto do banner sobre faixa sólida em `background-color`, e degradê ou foto em camada irmã.
- **Loja:** `shop-app.css:119` `.shop-banner { background: var(--store-promo-bg) }` é claro (`#fbe7cc`, `shop-tokens.css:562`), mas o texto é `--store-hero-on`, branco (`:136`). O contraste contra o `background-color` dá 1,21:1 (C-15).
- **Mudança:** `shop-app.css:119`, `background-color: var(--store-hero-solid); color: var(--store-hero-on)`. A arte segue em `.shop-banner__art` (`z-index:-1`, `:120`).
- **Prova:** sonda de contraste `hero-on` sobre `hero-solid` ≥ 4,5 nos dois temas; foto 1a.

**m36: etapas forçadas pela exigência de conta (agente B)**
- **Lei:** variantes separadas: 1j página única e 1l–1n etapas (`Loja App - Telas.dc.html:42,48`; README, "checkout único/etapas").
- **Loja:**
  - `CheckoutScreen.tsx:326`: `steps = variants.checkout === "STEPS" || accountRequired`;
  - as travas já existem: `:330` (`changeStep`) e `:942` (`handleSubmit`), que chamam `onBeforePayment`.
- **Mudança:**
  - `:326` vira `const steps = store?.variants?.checkout === "STEPS";`;
  - na página única com `accountRequired && !customerAccount`, a barra diz "Entrar para fazer o pedido" (chave nova em `strings-checkout.ts`);
  - o bloco do cartão online (`:2021`) mostra a linha "Entre para pagar com cartão", com botão que chama `onBeforePayment`;
  - a condição de `App.tsx:2900` fica: o `stepIndex 1` depois da entrada não faz nada na página única.
- **Efeito em produção:** nenhum hoje. A Design publica `variants.checkout: "STEPS"` (relatório §2, #404).
- **Prova:**
  - `checkout-account-gate.adversarial.test.mjs`, `checkout-continuity.behavior.test.ts` e `checkout-experience.behavior.test.ts` com casos novos (página única com conta exigida);
  - `check-menu-coupon-journey.mjs` 8/8. Se a fixture dependia das etapas forçadas, declarar `STEPS` nela explicitamente;
  - percurso `checkout-account-single` (§3.4).

**Sobras do X15:** nenhuma no código. A R0 pôs o teaser em `@layer screens` com os tokens de rótulo, título e suporte (`shop-loyalty-teaser.css:11,14-23`). A legibilidade que resta no banner é o m35.

**m25: a alça da folha (agente B)**
- A alça **funciona**: arrasta e fecha a partir de `CLOSE_AFTER_PX` (`Sheet.tsx:211-238`, desde `68ca0914`).
- O "deadControls" é a sonda do gate **tocando** em vez de arrastar.
- **Mudança:** no inventário de controles mortos do gate, excluir elemento `aria-hidden="true"` com gesto de arrasto (`.shop-sheet__grab`), ou ensinar o arrasto à sonda.
- O teste com NVDA e VoiceOver é processo manual do dono.

**m22: o carrossel desliga quando o gate roda (agente B, baixa prioridade)**
- **Hoje:** `BannerCarousel.tsx:19` tem `window.__menuGate`.
- **Mudança:** apagar o ramo. O gate pausa como uma pessoa pausa, com o mouse sobre `.shop-banners` (o `onMouseEnter` já pausa) antes das capturas da home.
- **Aceite:** 3 rodadas beta seguidas com as capturas da home iguais. Se oscilar, reverter e deixar como está (a falta de pausa foi pedido do dono).

**m20: textos fora dos dicionários (A no App e em `strings-app`, C nas telas de conta e entrada; prioridade baixa)**
- São ~105 frases:
  - `App.tsx:2669-2671` (recuperação da conta);
  - `CheckoutScreen.tsx:2263` (é do B);
  - `LoginScreen.tsx` (11; somem com o C3);
  - `PasswordLogin.tsx` (17), `VerifiedAccountScreen.tsx` (37), `AccountLoyalty.tsx` (16) e `AccountWallet.tsx` (10).
- Vão para `strings-account.ts`/`strings-app.ts`. **Não mudam bytes:** a frase só muda de lugar.

---

## 5. Sobras da R0 e matriz de cobertura

### 5.1 Itens adiados pela R0 (`r0-final.md` §3)

| Item | Na R3 | Mudança exata | Prova |
|---|---|---|---|
| **seg m10: IPv6 por /64** (agente C) | **Sim.** Antes da R0 não importava: a API via o IP do proxy. Desde 02/10 08:15 o `TRUST_PROXY=100.64.0.0/10` está no ar e a sonda confirmou `kind=public, hops=2` (CONTINUAR, tabela de variáveis). As operadoras móveis no Brasil entregam IPv6 com endereços temporários dentro do /64: quem gira o endereço escapa dos tetos por IP e da regra de IP do 1º pedido | 1. `security/client-ip.ts`: `ipBucketOf(ip)`. IPv4 fica igual; IPv4 mapeado (`::ffff:a.b.c.d`) vira IPv4; IPv6 vira o prefixo /64 normalizado (`2804:1b3:a:b::/64`); inválido fica `unknown`. 2. Usar em `rate-limit/redis-throttler.storage.ts:265-271` (`getTracker`), em `public-store/checkout-attempt-guard.service.ts:252-255` (`attemptKey`), em `rate-limit/account-rate-limit.tracker.ts:62` (`hashPublicStoreIp`, usado pela conta e pelo SMS) e em `public-store/public-order.service.ts:3104` (`hashIp`, fora dos blocos congelados: a chamada fica em `:1204`, e o congelado começa em `:1289`). 3. Hash do IPv4 inalterado (compatível). Só o IPv6 muda de chave. Histórico de IPv6 por /128 com cupom de 1º pedido: ≤ 1 dia, porque a perna de IP estava cega até 08:15. Escrever isso no comentário. 4. Campo `clientIpFamily` (`v4`/`v6`) no log `http.request.completed`, sem o IP, para medir a fatia de IPv6 por 24 h | `client-ip.spec.ts`: tabela de faixas (v4, v4 mapeado, v6 completo e comprimido, com `%zona`, inválido). Spec do throttler: dois IPv6 no mesmo /64 dão a mesma chave. Spec do cupom: dois IPv6 do mesmo /64, e o 2º 1º pedido é recusado. Spec do guarda de tentativas. Integração no `gate:local`. **Revisor de segurança** |
| **UX m6: pop-up para conta que já pediu** (agente A) | **Sim**, no pedaço lazy do pop-up. A entrada não cresce | `components/WelcomeCouponPopup.tsx`: com `shell.account?.token`, chamar `apiCatalog.couponsForAccount(slug, token)` (já existe, `api-catalog.ts:48-53`) e procurar o código do pop-up. Se `couponIneligibility(c)` (`state/public-coupons.ts:65-66`) der `FIRST_ORDER_USED` ou `LIMIT_REACHED`: `markWelcomeCouponSeen` mais `dismiss()`, sem pintar. Enquanto confere: `null`, com teto de 2 s. Falha ou tempo esgotado: não mostra (melhor perder o pop-up que prometer cupom que não vale). O gatilho do App (`App.tsx:2362-2369`) não muda | Teste de comportamento: conta com 1º pedido usado não vê o pop-up; visitante vê. `check-menu-coupon-journey.mjs` 8/8 mais um caso `welcome-account-returning-no-popup` |
| **UX m10: prazo de 6 h** (agente B) | **Sim**, avisado no lugar certo: o espaço do cupom na sacola, não um aviso ao abrir a página (que a R0 julgou ruído) | `state/chosen-coupon.ts`: `readExpiredChosenCoupon(slug, storage, now)` devolve o código vencido há menos de 24 h (o prazo é `CHOSEN_COUPON_TTL_MS`, `:33`; a leitura é `:48-76`). `CartScreen.tsx`, no espaço do cupom e uma vez: "O cupom X saiu da sacola depois de 6 h · Aplicar de novo" (botão chama `setCouponCode`, depois apaga o registro vencido) | `state/coupon.test.ts`/teste novo do limite de 6 h. Comportamento: o aviso aparece uma vez e some depois de aplicar ou descartar |
| **UX m7: "quanto falta para o mínimo"** (agente B) | **Sim, para o cupom de boas-vindas**, que é o caso que importa. Outros códigos seguem genéricos | `CouponRefusalNotice.tsx`: se o motivo é `MIN_SUBTOTAL` e o código recusado é `store.welcomeCoupon.code`, usar `store.welcomeCoupon.minSubtotalCents`, que já vem na carga pública, e dizer "vale a partir de R$ 40,00 em itens; faltam R$ 8,00". Sem rede a mais | Teste de comportamento no `coupon-selection.behavior.test.ts` |
| **UX m12: números dos blocos e foco** | **Sim.** Números: B. Foco: A | **B**, `shop-checkout-v5.css:14-17` (números fixos 1 a 4, com o "Quando" escondido e pulando o 2): na página única, contador CSS (`counter-reset` em `.shop-co__main`, `counter-increment` no `::before`; bloco `hidden` não conta). Nas etapas, sem número (o seletor de etapa já dá a posição). **A**: `dismissWelcome` (`App.tsx:2340`) passa o foco ao h1 da home (`[data-step-title="menu"]`, `preventScroll`) | Bancada 1j/1l–1n. Sonda de foco: depois de fechar o pop-up, `activeElement` não é o `body` |
| seg m5 (assinar o host) | Não | Fechado pela regra escrita "um segredo por ambiente" (`r0-final.md:101`) | — |
| seg m8 (b) | Não | Fechado: opção (a) | — |
| pag F5 (teto do cupom no aceite de pedido pago) | Não (é da R1) | Implementado na R1. O merge pede 2º revisor de pagamento (`r1r2-gate.md:174`) | — |
| UX B3b | Não | De propósito (`r0-final.md:109`) | — |
| r0-gate §10.3 B4 (conta por senha cujo telefone já pediu) | Não | Decisão de privacidade pendente do dono | — |

### 5.2 Matriz: cada achado da análise de 01/10, e quem fecha

Legenda: **R0** = #410 (`1e567491`, em produção). **R1/R2** = branch `fix/loja-v5-r1r2`. **R3** = este plano (agente). **Dono** = decisão ou dado. **R4** = documentação.

| Achado | Quem fecha | Evidência ou tarefa |
|---|---|---|
| X1 canário vermelho | R0 + variáveis de 02/10 07:23 | HEALTHY desde 07:30:59 (CONTINUAR, tabela de produção) |
| X2 aba picotada | R1/R2 (R2) | SPEC §2/§13; `StorefrontWorkspace*` apagados |
| X3 carteira ligada | Dono (D1 mantida em 01/10 23:56); teste real pendente | CONTINUAR |
| X4 gates de cartão | R0 | gates exigem `tokenRequests ≥ 1`; R1/R2: recuperação PASS |
| X5 prova real de pagamento | Dono (D10: reativar a Design) | fora do código |
| X6 `gate:local` vermelho | R0 (53/53 com o teto temporário) → a R3 fecha a dívida do teto | §2 |
| X7 senhas proibidas | R1/R2 (R1) | `customer-password-blocklist.ts`, `customer-password-policy.ts` |
| X8 trava do "exigir conta" | R1/R2 (R1) | `store-account-requirement.ts` |
| X9 senha esquecida sem e-mail | R1/R2 (R1) | "Fale com a loja" e "Redefinir acesso" |
| X10 telefone não verificado | R1/R2 (R1) | opt-in inutilizável e teto por filial |
| X11 balde único de IP | R0 + variáveis (ponte 08:10, `TRUST_PROXY` 08:15, sonda 08:46) | CONTINUAR |
| X12 aviso de privacidade | R1/R2 (R1) | versão `2026-10-02`, `PrivacyNotice.tsx` |
| X13 chunk velho depois do deploy | R1/R2 (R1) | `lazy-recovery.ts`, `check-menu-deploy-recovery.mjs` 3/3 |
| X14 503 do #399 (histórico) | Canário de volta + R1 (deploy só do serviço afetado, D11) | — |
| X15 Clube em texto miúdo | R0 | `shop-loyalty-teaser.css:11` `@layer` + tokens |
| **X16 INP** | **R3 (B)** | §3 |
| X17 "Fazer pedido" a 1280 | R0 (`shop-checkout.css:332-338`) → **R3 prova de novo depois do m36 (B2)** | §3.4 |
| X18–X20, X22, X24 | R1/R2 (R2) | SPEC §7 (prévia), §3 (trilho), §11 (`settings-storefront`, 0 falha) |
| X21 textos de pagamento | R0 (lidos do estado real) + R2 | CONTINUAR, linha R0 |
| X23 Sinapse tapando | R1/R2 (R2, canto reservado, S47) | SPEC §12 |
| m1 `reflect-metadata` | R0 | — |
| m2 carteira: recusa tipada | R1/R2 (R1) | — |
| m3 `validityChange` | R1/R2 (R1) | `CardPaymentForm.tsx`, `card-payment-form.behavior.test.ts` |
| m4 rotas fora do inventário | R0 | — |
| m5 `security.js` na home | R1/R2 (R1) | `serve.mjs` repinado (`c90f9f16…`), `state/device-session.ts` |
| m6 o cadastro revela conta (409) | Dono (aceitar o risco por escrito) | sem código |
| m7 prazo de retenção e autoexclusão | R1/R2 (R1) | retenção de 24 meses e "Excluir minha conta" |
| m8 rastreio v5 às 21:00 | Verificado (o canário acompanha e cancela a cada ciclo) | CONTINUAR |
| m9 Design com produtos de demonstração | Dono (D10) | — |
| m10 imagens de terceiros na Design | Dono (subir pelo upload da aba nova) | — |
| m11 cupons de exemplo contraditórios | Dono (cadastro) | — |
| m12 Turnstile ligado junto com o #402 | Processo (D11, R1) | — |
| m13 CONTINUAR desatualizado | R4 (feito) | — |
| m14 galeria DoD20 velha | **R4, depois da R3** (fotos no SHA final da R3) | — |
| m15 atribuição e história | R4 (registrado) | — |
| m16 Home e total acima do teto | R0 (Home 93.208 ≤ 93.715) → **R3 no total** | §2 |
| m17 sonda do "Desfazer" | R0 | `check-menu-browser-quality.mjs:3688` |
| **m18 `App.tsx` gigante** | **R3 (A9, escopo limitado)** | §2.5 |
| **m19 código e CSS mortos** | R1 (`UndoToast`, `BagDrawer`, ícones `minus`/`cancel`, `.shop-co__privacylist`) + **R3 (C e B, o CSS)** | §6, tarefa C9/B9 |
| **m20 textos fora dos dicionários** | **R3 (A e C, baixa prioridade)** | §4 |
| m21 fila de avisos sem dedupe | R1/R2 (R1) | `state/toasts.ts`, `toasts.test.ts` |
| **m22 carrossel e `__menuGate`** | **R3 (B, baixa prioridade)** | §4 |
| **m23 LCP em rede lenta** | **R3 (A, entrada: C5, C6, C8; E1 opcional)** | §2.4 |
| m24 contraste do "Confirmar cartão" | R0 (`shop-checkout-v5.css:122-126`) | — |
| **m25 alça e leitor de tela** | **R3 (B, inventário do gate)** + dono (NVDA/VoiceOver manual) | §4 |
| **m26–m36** | **R3** | §4 |
| m37–m40 (aba) | R1/R2 (R2) | SPEC §3, §8, §9 |
| Pendência R0 5 (25 regressões do gate do painel, base de 24/09) | Fora da R3: rebase do painel depois de olhar as capturas (dono) | `r1r2-gate.md` |

---

## 6. Execução em paralelo: 3 agentes, posse disjunta

**Por que 3:** a memória "Workflow derruba o app" (9 agentes derrubam o app; o teto seguro são lotes de 3) e "Docker Desktop cai sob carga".

**Regras para todos:**
- worktree próprio por agente, a partir do SHA do merge da R1+R2 (memória "Rodar os gates num worktree": junction no `node_modules` e cliente Prisma emprestado, **nunca** `pnpm install` dentro do worktree);
- arquivos em LF;
- nada de `git add -A`;
- cada agente roda só os testes focados dos seus arquivos.
- **Semáforo de navegador:** só um processo de Chrome headless por vez na máquina. Arquivo de trava `scratchpad/r3-browser.lock`, com dono e hora. INP e LCP medidos com outro build ou outra suíte rodando ao lado são vermelho falso.

### Agente A: bytes, App, acompanhamento, boas-vindas (`apps/menu`)

**É dono de:**
- `src/App.tsx` (só fora dos blocos congelados), `src/screens/DoneScreen.tsx`, `src/strings.ts`, `src/strings-app.ts`;
- `src/public-response-schemas.ts` (só fora de `schemas:*`);
- `src/components/RecentOrders.tsx`, `src/components/StoreInfoDrawer.tsx`, `src/components/WelcomeCouponPopup.tsx`, `src/components/StoreIdentity.tsx`, `src/components/MenuSearch.tsx`, `src/components/ActiveOrders.tsx` (C8);
- `src/screens/AddressStep.tsx`, `src/screens/OrdersScreen.tsx` (C8: `labelOf`), `src/state/next-open.ts`;
- `src/state/schedule.ts`, `src/state/schedule-slots.ts` e `src/components/ScheduleSlots.tsx` (**só com a D-R3-2**);
- `src/api-catalog.ts`, `src/state/table-*.ts` e o novo `src/state/use-table-session.ts` (A9);
- `performance-budget.test.mjs`, `dictionary-keys.test.mjs`;
- os testes do `DoneScreen`: `src/paid-seal.behavior.test.ts`, `src/receipt-progress.behavior.test.ts`, `src/refund-pending.behavior.test.ts`, `src/scheduled-order.behavior.test.ts`, `pub03-contract.test.mjs` (partes do Done), `pix-resume-contract.test.mjs`, `3ds-challenge-origin.test.mjs`;
- `checkout-account-gate.adversarial.test.mjs` (só se fizer o A9);
- a pasta `auditoria/…/r3-harness/`.

**Tarefas, em ordem:**
1. **A0:** passo 0 do §1, com o integrador.
2. **A2:** C1, se não entrou na R1+R2. Os contratos que leem o fonte do Done por regex (`pub03-contract.test.mjs:265-353`, `paid-seal`, `refund-pending`, `scheduled-order`, `pix-resume-contract`, `3ds-challenge-origin:256-260`) passam a apontar para onde a coisa vive hoje: `TrackingScreen.tsx`/`PixScreen.tsx`/`RateScreen.tsx` recebem `id="conteudo-principal"` e `aria-current`; o `DoneScreen` mantém polling, `visibilitychange`, `copyText`, `navigator.share` e `document.title`. **Afirmações não são afrouxadas, só mudam de endereço.**
3. **A3:** C2.
4. **A5:** C5, C6, C7 (a parte de `strings.ts`/`strings-app.ts`) e C8.
5. **A4:** C4.
6. **A6:** m28.
7. **A7:** UX m6 e o foco do UX m12.
8. **A8:** m30 (TSX e frases).
9. **A1:** a varredura (depende do B0).
10. **A10:** m20 no App.
11. **C9 e C3:** se o dono aprovar. O C3 é do C, mas a frase `ta` vem do A.
12. **A9:** opcional.
13. **E1:** opcional.
14. **Linha do teto:** por último, depois da medição do integrador.

### Agente B: checkout, X16 e gate (`apps/menu` checkout e `scripts`)

**É dono de:**
- `src/screens/CheckoutScreen.tsx`, `src/screens/CartScreen.tsx`;
- `src/components/CouponRefusalNotice.tsx`, `src/components/CouponChip.tsx`, `src/components/BannerCarousel.tsx` (m22);
- `src/state/chosen-coupon.ts`, `src/strings-checkout.ts`, `src/strings-coupons.ts`;
- `src/checkout-experience.css`, `src/shop-checkout.css`, `src/shop-checkout-v5.css`, `src/shop-coupon-refusal.css`;
- `scripts/check-menu-browser-quality.mjs`, `scripts/check-menu-coupon-journey.mjs`, `scripts/fixtures/storefront-design-quality.fixture.json`;
- os testes de checkout e cupom: `src/checkout-continuity.behavior.test.ts`, `src/checkout-experience.behavior.test.ts`, `src/coupon-selection.behavior.test.ts`, `src/state/coupon.test.ts`.

**Tarefas:**
1. **B0:** flag de cobertura no gate (primeira coisa).
2. **B1:** X16, na ordem E1 → (E2) → F1 → diagnóstico. Precisa da máquina quieta (semáforo).
3. **B2:** m36 e o percurso `checkout-account-single` (X17).
4. **B3:** m33 (`:1462`).
5. **B4:** numeração do UX m12.
6. **B5:** UX m10.
7. **B6:** UX m7.
8. **B7:** m25 no gate.
9. **B9:** CSS morto nos arquivos do B: as classes sem uso `shop-co__consent`, `shop-co__mobilesummary`, `shop-co__mobiletotals`, `shop-co__toggle`, `shop-checkout-addresses`, `shop-checkout-card-open`, `shop-totals*` e `shop-line*`, onde morarem nos arquivos do B.
10. **B8:** m22 (baixa prioridade).
11. **B10:** endurecimento por tecla (opcional).

### Agente C: desenho da home, catálogo e entrada, CSS morto, IPv6 (`apps/menu` CSS e telas + `services/api`)

**É dono de:**
- `src/shop-app.css`, `src/shop.css`, `src/shop-v2.css`, `src/shop-paridade.css`, `src/shop-experience.css`, `src/shop-accessibility.css`, `src/shop-catalog.css`, `src/shop-account.css`, `src/shop-order.css`, `src/shop-rodada2.css`;
- `src/components/ProductCard.tsx`, `src/components/CategoryNav.tsx`, `src/screens/BuilderScreen.tsx`, `src/strings-catalog.ts`;
- `src/screens/PasswordLogin.tsx`, `src/screens/LoginScreen.tsx`, `src/screens/VerifiedAccountScreen.tsx`, `src/components/AccountLoyalty.tsx`, `src/components/AccountWallet.tsx`, `src/api-customer.ts` (só o C3), `src/strings-account.ts`;
- `css-cascade.test.mjs`, `src/catalog-navigation.behavior.test.ts`, `src/home-presentation.behavior.test.ts`;
- na API: `services/api/src/security/client-ip.ts`, `rate-limit/redis-throttler.storage.ts`, `rate-limit/account-rate-limit.tracker.ts`, `public-store/checkout-attempt-guard.service.ts`, `public-store/public-order.service.ts` (só `hashIp`, `:3104`), `observability/http-observability.interceptor.ts` (o campo `clientIpFamily`), mais os specs desses arquivos.

**Tarefas:**
1. **C-1:** m26.
2. **C-2:** m27.
3. **C-3:** m32.
4. **C-4:** m35.
5. **C-5:** m34.
6. **C-6:** m29 (usa o `StoreMark` que o A exporta: contrato, 1 linha).
7. **C-7:** m31.
8. **C-8:** m30 (CSS, pelo contrato de classes do §4).
9. **C-9:** CSS morto do m19 nos arquivos do C.
   - Famílias confirmadas sem nenhum uso em TS/TSX:
     - `shop-identity*` (84 linhas de regra: `shop-paridade.css` 38, `shop-v2.css` 26, `shop-experience.css:401-463` 15, `shop-accessibility.css:30,142,323-324`, `shop.css` 1);
     - `shop-header*` (`shop.css:87-115`);
     - `.shop-home-avatar` (`shop-app.css:32-33,57,68`);
     - `.shop-cart__undo` (`shop-catalog.css:120-121`);
     - `.shop-toast__time` (`shop-paridade.css:2604,2627`);
     - mais o resto da lista de 64 classes sem uso: `shop-past*`, `shop-pill*`, `shop-catnav*`, `shop-done__*`, `shop-banners__pause`, `shop-payment-approved__confetti`, `shop-ops-pill`, `shop-ops-pending`, `shop-about`, `shop-tag`, `shop-skeleton--logo`, `shop-stepper__value` e outras. A lista completa é recalculada pelo mesmo comando no recibo.
   - Regras inteiramente mortas somam ~20 KB de fonte (com comentários), algo como ~1,5–2 KB de CSS em Brotli. Isso conta no teto de **CSS** e tira peso da folha que bloqueia a primeira pintura (m23), **não** do JS.
   - Em listas de seletor mistas, sai só o seletor morto.
   - `catalog-navigation.behavior.test.ts:162` (`.shop-cart__undo` ausente) segue verde.
10. **C-10:** IPv6 /64.
11. **C-11:** m20 nas telas de conta e entrada.
12. **C3:** se a D-R3-1 for aprovada. Apaga `VerifiedLogin`, o ramo `customerOtpLogin` em `LoginScreen.tsx:18` e `requestOtp/verifyOtp` em `api-customer.ts`. Também apaga a chave "SMS" da aba nova (arquivo de R2, `apps/web`), **com o dono**, e o `release.PUBLIC_CUSTOMER_LOGIN` continua só como gate da conta.

### Sequência e relógio

| Fase | Quem | O quê | Tempo |
|---|---|---|---|
| 0 | integrador | passo 0 (bytes no SHA do merge) e decisões D-R3-1/2/3 pedidas ao dono | 15 min |
| 1 | B | B0 (flag de cobertura) | 30 min |
| 2 | A, B e C em paralelo | tarefas acima, com testes focados. Navegador só pelo semáforo (E1 do B primeiro, depois a varredura A1) | 3–4 h |
| 3 | integrador | junta os worktrees, roda a prova (§7) uma vez, com a máquina livre | ~1 h 15 |
| 4 | 3 revisores em paralelo, sobre o diff | pagamento (App/Checkout/Done: blocos congelados intocados), segurança (IPv6), desenho/UX (bancada contra a lei) | 1 h |
| 5 | corretor | achados dos revisores, prova focada de novo, merge pela "Rotina de merge" e vigia da Railway | 1 h |

**Velocidade (a pergunta do dono):**
- O que mais custa é o `gate:local --required` (32–34 min) e os gates de navegador (~25 min somados). Por isso:
  - os agentes nunca rodam o `gate:local`, só testes focados;
  - o integrador roda o `gate:local` **uma vez**, no fim;
  - os revisores começam pelo diff enquanto os gates rodam.
- Mais de 3 agentes não acelera nesta máquina: derruba o app, o Docker cai, e o INP fica falso.
- O que acelera de verdade é tirar decisões do caminho crítico. **D-R3-1/2 antes da fase 2.**

---

## 7. Lista de provas (do integrador, no fim)

Tudo pelo PowerShell, com o Node portátil 22.23.3 na frente do PATH, `DATABASE_URL=TEST_DATABASE_URL=postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os`, `REDIS_URL=redis://127.0.0.1:6379` e `WORKFLOW_LINT_DOCKER=1` (CONTINUAR, "Rotina de merge"). Recibos em `correcoes-20261002/r3-*.{txt,json}`, em LF.

1. **`pnpm gate:local -- --required`: 53/53.**
   - Etapa 47: `JS TOTAL Brotli ≤ LIMITS.totalJs`, com a linha nova do §2.2; entrada ≤ 93.715.
   - Todos os testes de contrato da vitrine verdes, incluindo `css-cascade`, `dictionary-keys` e o teste de folhas referenciadas.
   - **`payment-rail-freeze.test.mjs` e `payment-rail-freeze.spec.ts` verdes sem nenhuma constante regravada.**
   - Recibos: `r3-gate-local.txt` e `r3-gate-menu-chunks-depois.txt`.
2. **`check-menu-browser-quality.mjs` beta, `--include-conditional-online-payment` e `--include-conditional-public-link`:** 0 falha.
   - X16: mediana ≤ 200 ms em `mobile-360-light` e `mobile-390-light`.
   - X17: `desktop-light` sem obstrução, incluindo o percurso novo `checkout-account-single`.
   - CLS 0, cobertura 0, sem rolagem horizontal a 320/360/390.
   - `card-online` com `tokenRequests = 1`; `pix-online` com 1 pedido.
   - **Nenhuma baseline regravada.**
3. **`check-menu-payment-recovery.mjs`: PASS.** Pix sem reload, Pix com reload e cartão com reload; 1 pedido, 1 cobrança, mesma chave, nova tentativa sem token.
4. **`check-menu-coupon-journey.mjs`:** 8/8 mais o caso novo `welcome-account-returning-no-popup` (UX m6).
5. **`check-menu-deploy-recovery.mjs`:** 3/3.
6. **`check-courier-browser-quality`:** PASS (o portal entra no total. Se a varredura tocar nele, ele precisa continuar verde).
7. **API:** suítes focadas (`client-ip.spec.ts`, throttler, `checkout-attempt-guard`, `account-rate-limit`, cupom de 1º pedido) e depois as etapas 32 e 52 do `gate:local` (unitários; integração com Postgres).
8. **Bancada contra a lei, em `r3-bench.json`, com as fotos em `r3-shots/`:** telas 1a, 1c, 1h, 1i, 1j, 1l, 1s e 1u, a 360 e 390, claro e escuro. Os números de aceite estão no §4:
   - altura do cartão;
   - `scrollWidth` da etiqueta;
   - borda dos chips;
   - altura do pop-up;
   - logo na entrada;
   - h1 sem anel;
   - contraste do banner;
   - textos de filial.
9. **Recibo de bytes por corte** (`r3-bytes.md`): cada C com antes e depois do pedaço, e o que a varredura A1 achou e descartou.

---

## 8. Riscos e o que não fazer

- **Não** subir teto nenhum (JS, entrada, CSS, INP). Não regravar baseline para passar.
- **Não** tocar bloco congelado, nem a origem de import congelada. Não rodar Prettier no `App.tsx`.
- **Não** pôr em `import()` o que pinta na primeira pintura da home (faixas de pedido ativo e anterior): é regressão de CLS.
- **Não** julgar "não executado no gate" como morto sem triagem. Mesa, cupom, Clube, carteira e mapa de endereço estão ligados em alguma filial.
- **C3 e C9 desligam recursos dormentes que ainda têm interruptor na aba nova.** Sem a decisão escrita do dono, ficam.
- O F1 do X16 foca a `textarea`. Se o revisor de UX recusar o foco, fica só o `scrollIntoView` (o dano visível é o que importa para a apresentação do quadro).
- O m34 tira o anel do alvo de foco programático. Se o revisor de acessibilidade recusar, alternativa: anel de 2 px só com `:focus-visible` depois de teclado (`:focus-visible` no `h1` só por Tab).
- O CRLF quebra os contratos de bytes (memória "CRLF quebra a catraca de bytes"): conferir com `git diff --check` e `file` antes da prova.

---

## 9. Decisões do dono (pedir no começo da R3)

| # | Pergunta | Recomendação | Efeito |
|---|---|---|---|
| **D-R3-0** | O C1 (render antigo do `DoneScreen`, −1.696 B) entrou na R1+R2? | Sim. Ele nunca aparece em produção, e a própria R1+R2 fica verde | Decide o cenário A ou B do §2.2 |
| **D-R3-1** | Apagar a entrada por SMS (OTP) da loja e a chave "SMS" da aba? A loja já usa senha (decisão do dono, #402). Confirmar antes se há provedor de SMS ligado em alguma filial (leitura só); a verificação por Twilio (X10) é outro fluxo, futuro | Apagar. Se o SMS voltar, volta como verificação do telefone, não como entrada | −1.192 B (medido) |
| **D-R3-2** | Apagar o agendamento da loja? Hoje S25 o tirou da interface e S47 guardou o interruptor em Avançado. A parte usada pelo `submit` congelado fica | Apagar, se o agendamento não está no roteiro dos próximos 3 meses | −1,8 a −2,3 KB (estimado; medir antes) |
| **D-R3-3** | Se, mesmo com D-R3-1/2, o total ficar acima de 246.525: a R3 mescla com a catraca **descendo** até o medido (sem margem) e a volta final fica numa R3b? | Sim. As correções de desenho e de UX não ficam presas por algumas centenas de bytes | Teto desce, nunca sobe |
| D-R3-4 | m31: o botão do montador com substantivo ("Adicionar travessa") exige um campo novo no cadastro | Não agora. O título curto resolve o que mais aparece | — |
| D-R3-5 | m34: tirar o anel do `h1` que recebe foco por script | Sim (padrão de leitores de tela e da WCAG 2.4.7) | — |

---

## Adendo do orquestrador — 02/10/2026 ~18:00 UTC (decisões do dono + P0 novo)

### Decisões do dono (AskUserQuestion, 02/10)
1. **Login por código SMS: REMOVER** da loja e da aba nova. Conferido em produção (só leitura): `PUBLIC_CUSTOMER_LOGIN=false`, nenhuma variável de provedor SMS/Twilio na API; só `PUBLIC_CUSTOMER_PASSWORD_LOGIN=true`. A API mantém as rotas OTP desligadas pela capacidade (remoção do servidor fica fora da R3).
2. **Pedido agendado: REMOVER da loja** (fora do `submit` congelado). Atenção: `publicScheduleEnabled=true` em 15 de 16 filiais (default do cadastro) — a loja já não oferece o agendamento desde o pedido do dono; a aba nova deve deixar de mostrar a chave (ou mostrá-la como "indisponível") e o servidor continua aceitando `scheduledFor` (não remover do servidor nesta onda).
3. **Teto de JS:** se, com os cortes, o total ficar acima de 246.525 B, a R3 entra **baixando** o teto para o medido (+0, nunca sobe) e o restante do corte vai para uma R3b.
4. `DoneScreen` antigo: o orquestrador decide **cortar** (render nunca desenhado; `App.tsx` sempre passa `renderView`).

### P0 novo, medido no teste real do dono (02/10 17:49 UTC)
**Recusa definitiva do Mercado Pago vira "desfecho desconhecido".** Teste real: cartão de R$ 0,10 → MP respondeu 400 com causa `4037` (transaction_amount inválido). `payment-charges.service.ts:2721-2771` trata QUALQUER erro de `createCardCharge` como `unknown` → cobrança PENDING sem `providerChargeId`, ticket 202 em "verificando pagamento" sem saída; o cliente cancelou à mão às 17:50. O mesmo acontece com toda recusa de validação do MP (CPF, token, dados do cartão).
- **Correção:** um erro do provedor que PROVA que nenhum pagamento foi criado (HTTP 4xx de validação com `providerCauses`, nunca timeout/5xx/rede) vira recusa tipada: cobrança FAILED com o motivo fechado, ticket/estado do cliente "não foi possível pagar com cartão" + alternativas (Pix, outro cartão) — sem nova cobrança, sem tocar a idempotência (`idempotencyKey: charge.id`). Timeout/5xx continuam `unknown` (é o certo).
- **Tabela de causas** do MP mapeadas para mensagens pt-BR (4037 valor, CPF/documento, token/cartão), com fallback genérico.
- **Prova:** spec com o adaptador devolvendo 400+causas → FAILED + recusa; 5xx/timeout → unknown (regressão); gate de recuperação de pagamento e as jornadas de cartão verdes; revisão de pagamento obrigatória; re-pino do congelamento com o motivo.
