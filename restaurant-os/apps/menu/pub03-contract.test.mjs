import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("sheet modal isola fundo, contem foco e restaura o acionador", () => {
  const source = read("./src/components/Sheet.tsx");
  for (const proof of [
    'role="dialog"',
    'aria-modal="true"',
    "sibling.inert = true",
    "document.addEventListener('focusin'",
    "event.key === 'Escape'",
    "event.key !== 'Tab'",
    "opener.focus({ preventScroll: true })",
  ])
    assert.match(
      source,
      new RegExp(proof.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    );
});

test("escolhas importantes usam fieldset, legend e radios nativos", () => {
  const fulfillment = read("./src/screens/FulfillmentPicker.tsx");
  const payment = read("./src/components/PaymentSelector.tsx");
  assert.match(fulfillment, /<fieldset[\s\S]*<legend[\s\S]*type="radio"/);
  assert.doesNotMatch(fulfillment, /role="radio(?:group)?"/);
  assert.match(payment, /<fieldset className="shop-change"[\s\S]*type="radio"/);
  assert.doesNotMatch(payment, /aria-pressed/);
});

test("movimento reduzido governa CSS e chamadas JS", () => {
  const css = read("./src/shop-accessibility.css");
  const motion = read("./src/state/motion.ts");
  const sources = [
    read("./src/App.tsx"),
    read("./src/components/CategoryNav.tsx"),
    read("./src/components/ProductConfigurator.tsx"),
    read("./src/screens/MenuScreen.tsx"),
  ].join("\n");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(motion, /prefers-reduced-motion: reduce/);
  assert.match(sources, /preferredScrollBehavior/);
  assert.doesNotMatch(sources, /behavior:\s*["']smooth["']/);
});

test("alvos, tipografia, foco, reflow estreito e alto contraste sao invariantes", () => {
  const css = read("./src/shop-accessibility.css");
  /*
   * O ALVO DE 44px E PISO, E SO PISO (E4, 02/09/2026). A camada `a11y` e a
   * ULTIMA da cascata declarada: um `min-block-size: 2.75rem` escrito aqui
   * vence toda folha de componente mesmo quando ela pedia MAIS — era piso E
   * teto, e encolheu seis controles ("bigbtn") de 60/58/54/52/48px para 44px.
   * A forma que resta piso e `max(2.75rem, var(--store-target-*, 0px))`: quem
   * quer um alvo maior declara o token. css-cascade.test.mjs cobra que TODA
   * declaracao de 2.75rem nesta folha tenha essa forma.
   */
  assert.match(
    css,
    /min-(?:inline-size|block-size): max\(2\.75rem, var\(--store-target-(?:inline|block), 0px\)\)/,
    "o piso de 44px da camada a11y precisa ser max() com o token, ou vira teto",
  );
  /*
   * TIPOGRAFIA E PAPEL, NAO NUMERO (E4, 02/09/2026). O corpo e os campos de
   * formulario apontam para o degrau body dos tokens (16px — o piso do zoom do
   * iOS); o piso de 14px por TAG com `!important` saiu daqui, porque dentro da
   * ultima camada ele era piso e teto ao mesmo tempo e matava a escala. O piso
   * agora e garantido pelos tokens e pelo teste css-cascade.test.mjs.
   */
  assert.match(css, /\.shop \{[^}]*font-size: var\(--store-text-body\)/);
  assert.match(
    css,
    /\.shop select \{[^}]*font-size: var\(--store-text-body\)/,
    "campo de formulario em body: abaixo de 16px o iOS da zoom no foco",
  );
  assert.doesNotMatch(
    css,
    /font-size:[^;]*!important/,
    "tamanho de fonte com !important e piso E teto — o piso vive nos tokens",
  );
  assert.doesNotMatch(
    css,
    /:where\(p, li[^)]*\)\s*\{[^}]*font-size/,
    "piso por tag mata qualquer tamanho declarado em p/li/label pelas folhas de componente",
  );
  assert.match(css, /outline: 3px solid/);
  assert.match(css, /@media \(max-width: 22rem\)/);
  assert.match(css, /overflow-wrap: anywhere/);
  assert.match(css, /@media \(forced-colors: active\)/);
  assert.match(css, /\.shop-co__main[\s\S]*safe-area-inset-bottom/);
  assert.match(
    css,
    /\.shop-co__privacy-link[\s\S]*min-block-size: max\(2\.75rem,/,
  );
  assert.match(css, /\.shop \.shop-state-dot[\s\S]*var\(--store-text-label\)/);
  assert.match(css, /\.shop-cats__list[\s\S]*inline-size: 100%/);
  assert.match(css, /\.shop-layout[\s\S]*overflow-x: clip/);
});

/**
 * O PISO DE 16px DOS CAMPOS ALCANCA TODO TIPO DE `input`.
 *
 * Ate 02/09/2026 quem garantia isso era uma regra por TAG
 * (`.shop :where(p, li, ..., input, textarea, select) { font-size: 1rem }`).
 * Ela saiu junto com o piso tipografico que matava a escala — e levou o piso
 * dos campos consigo para radio e checkbox, que a regra sobrevivente excluia
 * com `:not([type="radio"]):not([type="checkbox"])`. Sem regra nenhuma, os
 * dois voltam aos 13,3px do agente do usuario, e a varredura PUB-03 mede
 * `input:not([type="hidden"])` SEM excecao
 * (`scripts/check-menu-browser-quality.mjs:1756`): o gate reprovou o checkout
 * nas quatro janelas com "campos abaixo de 16px".
 *
 * A exclusao continua valendo para o ALVO de 44px — o radio do troco e o
 * checkbox de "lembrar meus dados" tem caixa propria de 20/24px e delegam o
 * toque ao `<label>` de 44px que os envolve (shop-paridade.css:1193,1202).
 * O que nao pode ter excecao e o TAMANHO.
 */
test("o piso de 16px dos campos alcanca radio e checkbox tambem", () => {
  const css = read("./src/shop-accessibility.css").replace(
    /\/\*[\s\S]*?\*\//g,
    " ",
  );
  const fieldRule = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(
    (rule) =>
      /(?:^|,)\s*\.shop input/.test(rule[1]) &&
      /font-size:\s*var\(--store-text-body\)/.test(rule[2]),
  );
  assert.ok(
    fieldRule,
    "nenhuma regra da camada a11y da tamanho de fonte a `.shop input`",
  );
  assert.doesNotMatch(
    fieldRule[1],
    /:not\(/,
    "excluir radio/checkbox do piso os devolve aos 13,3px do agente do usuario — a varredura PUB-03 mede `input` sem excecao",
  );
});

test("identidade domina, capa reserva espaco e Sobre existe sem esconder MaWall", () => {
  const identity = read("./src/components/StoreIdentity.tsx");
  const app = read("./src/App.tsx");

  /*
   * O TOPO SO EXISTE NO CARDAPIO — medido, nao estimado.
   *
   * `<StoreIdentity>` era renderizado fora de qualquer condicional de passo, e
   * com ele iam capa, logo, nome, estado, aviso e "Sobre o restaurante" para o
   * fechamento e para a confirmacao: 532px em 375x812, 66% do viewport, de
   * apresentacao repetida antes do primeiro campo do pagamento.
   *
   * A assercao anterior era `primary ? (<h1`, uma BANDEIRA que o chamador podia
   * passar errado — e passava, porque `primary` so governava o nivel do titulo,
   * nunca a presenca do bloco. As tres abaixo guardam a propriedade real:
   * o hero carrega o `<h1>` no cardapio e no fundo da folha de produto; a barra compacta,
   * que vive em todos os passos, nunca carrega um segundo `<h1>`.
   */
  assert.match(
    identity,
    /export function StoreHero\(\{[\s\S]*?<h1/,
    "o hero e quem carrega o <h1> do cardapio",
  );
  assert.match(
    app,
    /const catalogVisible = step === "menu" \|\| \(step === "address" && addressReturnStep\.current === "menu"\) \|\| \(step === "product" && \(wideViewport \|\| store\?\.variants\?\.product !== "PAGE"\)\);/,
    'cardapio, sua folha de endereco e produto em folha conservam o fundo da vitrine; produto PAGE, builder e fechamento tem o cabecalho deles',
  );
  assert.match(app, /\{catalogVisible \? \([\s\S]{0,400}<StoreHero/, "o hero obedece a mesma visibilidade comprovada do catalogo");
  const bar = identity.slice(identity.indexOf("export function StoreBar"));
  assert.doesNotMatch(
    bar,
    /<h1/,
    "a barra compacta aparece em varios passos: um <h1> nela daria dois titulos de pagina ao leitor de tela",
  );

  /*
   * "Sobre" e o credito da plataforma continuam EXISTINDO — mudaram de lugar,
   * nao sumiram. Estavam entre o cabecalho e o cardapio (146px medidos) e agora
   * moram na gaveta de informacoes, atras de um botao.
   */
  const info = read("./src/components/StoreInfoDrawer.tsx");
  assert.match(info, /store\.description/);
  assert.match(info, /t\.store\.aboutTitle/);
  assert.match(info, /t\.store\.platformCredit/);
  assert.match(
    info,
    /export function StoreInfoDrawer[\s\S]*<Sheet/,
    "a gaveta reusa o Sheet: uma segunda implementacao de modal foi historicamente o motivo de o Escape fechar uma camada e nao a outra",
  );

  assert.match(identity, /IntersectionObserver/);
  assert.doesNotMatch(identity, /failed \|\| compact/);
  assert.match(identity, /width=\{1200\}[\s\S]*height=\{630\}/);
  assert.match(identity, /fetchPriority="high"/);
  assert.match(identity, /referrerPolicy="no-referrer"/);
});

test("como o pedido chega e escolhido ANTES do cardapio, nao no fechamento", () => {
  /*
   * O seletor de modalidade vivia so dentro do `CheckoutScreen`. E ele decide o
   * PRECO (taxa), o prazo e quais campos a proxima tela vai pedir — quem so
   * descobre no fim que escolheu errado refaz o caminho inteiro.
   *
   * A regra de invalidacao tem de ser UMA: modalidade nova derruba o token de
   * cotacao e o cupom, que foram assinados para a modalidade anterior e seriam
   * recusados pelo servidor no envio. Com dois seletores e duas copias da
   * regra, a primeira correcao deixaria uma das duas para tras.
   */
  const menu = read("./src/screens/MenuScreen.tsx");
  const checkout = read("./src/screens/CheckoutScreen.tsx");
  const app = read("./src/App.tsx");

  assert.match(menu, /<FulfillmentPicker/);
  assert.match(checkout, /<FulfillmentPicker/);
  assert.match(app, /const changeFulfillment = useCallback/);
  const handler = app.slice(
    app.indexOf("const changeFulfillment = useCallback"),
  );
  const body = handler.slice(0, handler.indexOf("];") + 2);
  assert.match(body, /setQuote\(null\)/, "modalidade nova invalida a cotacao");
  assert.match(body, /setCouponCode\(""\)/, "modalidade nova invalida o cupom");
  // Os dois seletores tem de chegar no MESMO callback.
  assert.equal(
    (app.match(/onFulfillmentChange=\{changeFulfillment\}/g) ?? []).length,
    2,
    "cardapio e fechamento precisam compartilhar a regra de invalidacao",
  );
});

test("o historico do aparelho nao ocupa o lugar do cardapio", () => {
  /*
   * O bloco de pedidos anteriores media 492px em 375x812 — mais de meia tela —
   * entre o cabecalho e o primeiro produto, e servia apenas a quem ja tinha
   * pedido. Quem chegava pela primeira vez pagava o custo inteiro sem ver nada.
   *
   * Agora sao duas superficies: UMA faixa no cardapio (o ultimo pedido, que e o
   * que o cliente que volta quer de novo) e a lista completa na aba Pedidos da
   * v5. As duas compartilham os mesmos dois callbacks — reabrir pelo token e
   * remontar a sacola com o cardapio de HOJE.
   *
   * R3 (C5, 03/10/2026): a terceira copia, dentro da gaveta de Informacoes,
   * saiu — a lei v5 nao a tem. Este contrato agora afirma que ela NAO volta.
   */
  const app = read("./src/App.tsx");
  const recent = read("./src/components/RecentOrders.tsx");
  const info = read("./src/components/StoreInfoDrawer.tsx");

  assert.match(app, /<RecentOrderStrip/);
  assert.match(app, /<OrdersScreen[\s\S]*?onTrack=\{trackPastOrder\}[\s\S]*?onReorder=\{reorderPastOrder\}/);
  assert.doesNotMatch(app, /<RecentOrderList/, "a lista inteira mora na aba Pedidos, nao na gaveta");
  assert.doesNotMatch(info, /children/, "a gaveta de Informacoes nao recebe historico de fora");
  assert.match(app, /const reorderPastOrder = useCallback/);
  assert.match(app, /const trackPastOrder = useCallback/);

  // A faixa mostra UM pedido. Uma lista ali dentro reconstruiria o bloco antigo.
  assert.match(recent, /export function RecentOrderStrip/);
  assert.doesNotMatch(
    recent,
    /\.map\(/,
    "a faixa do cardapio mostra um pedido so — iterar aqui traz de volta os 492px",
  );

  // Preco vem do cardapio de hoje: restaurar preco do historico somaria uma
  // sacola de marco e receberia a conta de agosto.
  assert.match(app, /rebuildCart\(order, available\)/);
});

test("rota tem skip link, main unico por tela e ErrorBoundary preserva o pedido", () => {
  const main = read("./src/main.tsx");
  const menu = read("./src/screens/MenuScreen.tsx");
  const address = read("./src/screens/AddressStep.tsx");
  const checkout = read("./src/screens/CheckoutScreen.tsx");
  const done = read("./src/screens/DoneScreen.tsx");
  const boundary = read("./src/components/PublicErrorBoundary.tsx");
  // A afirmacao e o ELEMENTO, nao a formatacao dele: `\s+` porque o prettier
  // quebra atributos em linhas assim que um terceiro entra no mesmo `<a>`, e
  // um contrato de acessibilidade que morre por causa de uma quebra de linha
  // afirma o formatador, e nao o skip link.
  assert.match(main, /className="shop-skip"\s+href="#conteudo-principal"/);
  for (const source of [menu, checkout, done, boundary]) {
    assert.match(source, /id="conteudo-principal"/);
  }
  // O endereco so existe dentro de folha desde a R3 (C8): ele nunca e o
  // `main` da tela — o da tela de baixo continua unico — e o formulario tem
  // nome acessivel proprio.
  assert.doesNotMatch(address, /conteudo-principal|role="main"/);
  assert.match(address, /aria-label=\{t\.address\.title\}/);
  assert.match(
    boundary,
    /Seu pedido e os dados já preenchidos continuam guardados/,
  );
});

test("endereco oferece sem numero e pino tem alternativa textual, setas e reset", () => {
  const source = read("./src/screens/AddressStep.tsx");
  assert.match(source, /withoutNumber/);
  assert.match(source, /type="checkbox"/);
  assert.match(source, /<output[\s\S]*pinValue/);
  assert.match(
    source,
    /ArrowUp[\s\S]*ArrowDown[\s\S]*ArrowLeft[\s\S]*ArrowRight/,
  );
  assert.match(source, /pinReset/);
  assert.doesNotMatch(source, /role="application"/);
});

test("total visual e anunciado nasce da mesma string autoritativa", () => {
  const source = read("./src/screens/CheckoutScreen.tsx");
  assert.equal((source.match(/const formattedTotal =/g) ?? []).length, 1);
  assert.match(
    source,
    /<output aria-live="polite" aria-atomic="true">[\s\S]*formattedTotal/,
  );
  assert.match(source, /const summaryTotals = [\s\S]*formattedTotal/);
  assert.match(source, /shop-checkout-receipt[\s\S]*\{summaryTotals\}/);
  assert.match(source, /type="submit"[\s\S]*formattedTotal/);
});

test("tracking pausa oculto/offline, aplica backoff, nao regride e anuncia marcos reais", () => {
  const done = read("./src/screens/DoneScreen.tsx");
  const poll = read("./src/state/serial-poll.ts");
  assert.match(done, /visibilitychange/);
  assert.match(done, /!online \|\|[\s\S]*!visible/);
  assert.match(done, /Math\.min\(120_000,[\s\S]*2 \*\* failures\.current\)/);
  assert.match(done, /advanceJourney/);
  // O degrau de AGORA anunciado ao leitor de tela mora no acompanhamento que o
  // cliente ve (`TrackingScreen`) desde que o render antigo do DoneScreen,
  // que ninguem montava, saiu (correcao da R1+R2, C1): a prova segue o render real.
  assert.match(
    read("./src/screens/TrackingScreen.tsx"),
    /aria-current=\{rung\.state === 'now' \? 'step'/,
  );
  assert.match(done, /document\.title =/);
  for (const milestone of [
    "pixFiveMinutes",
    "pixOneMinute",
    "pixExpiredAnnouncement",
  ])
    assert.match(done, new RegExp(milestone));
  assert.doesNotMatch(done, /secondsLeft[\s\S]{0,120}role="status"/);
  assert.match(poll, /await task\(\)[\s\S]*scheduler\.set/);
});

test("clipboard e compartilhamento nunca falham em silencio", () => {
  const done = read("./src/screens/DoneScreen.tsx");
  const copy = read("./src/state/copy-text.ts");
  assert.match(done, /copyText\(charge\.qrCodeText\)/);
  assert.match(done, /copyText\(window\.location\.href\)/);
  // Falha de copia continua INLINE e persistente (carrega a instrucao do
  // caminho manual); o sucesso e a falha transitoria do compartilhar viraram
  // toasts na Rodada 2 (B-02) — a prova mudou de forma, nao de substancia.
  assert.match(done, /copyError === "pix"[\s\S]*role="alert"/);
  assert.match(done, /copyError === "link"[\s\S]*role="alert"/);
  assert.match(done, /navigator\.share/);
  assert.match(done, /showToast\("ok", t\.track\.linkCopied\)/);
  assert.match(done, /showToast\("bad", t\.track\.shareFailed\)/);
  assert.match(copy, /document\.execCommand\('copy'\)/);
});

test("midia remota tem dimensoes, decode e politica de referenciador", () => {
  for (const path of [
    "./src/components/ProductCard.tsx",
    "./src/components/ProductMedia.tsx",
    "./src/components/StoreIdentity.tsx",
    "./src/screens/DoneScreen.tsx",
  ]) {
    const source = read(path);
    assert.match(source, /width=\{/);
    assert.match(source, /height=\{/);
    assert.match(source, /decoding="async"/);
    assert.match(source, /referrerPolicy="no-referrer"/);
  }
});

test("copy financeira nao promete estorno pendente nem pagamento na entrega", () => {
  const strings = read("./src/strings.ts");
  assert.match(strings, /O pagamento foi devolvido pelo mesmo Pix/);
  // Pix indisponivel: pagar de outro jeito exige cancelar ANTES (frase mais
  // curta e menos imperativa desde a revisao de UX da R3, m8; o fato e o mesmo).
  assert.match(strings, /Pix indisponível\. Para pagar de outro jeito, cancele antes\./);
  assert.doesNotMatch(strings, /Seu pedido entrou e o pagamento pode ser combinado/);
  assert.doesNotMatch(strings, /O pagamento está sendo devolvido/);
  assert.doesNotMatch(strings, /pagamento pode ser combinado na entrega/);
});

test("gate real certifica matriz PUB-03 sem promover capacidades hard-off", () => {
  const gate = read("../../scripts/check-menu-browser-quality.mjs");
  for (const proof of [
    "mobile-320",
    "width: 320, height: 568",
    "mobile-360",
    "width: 360, height: 800",
    "mobile-390",
    "width: 390, height: 844",
    "width: 1280, height: 800",
    "mobile-390-text-200",
    "mobile-360-android-slow",
    "forced-colors",
    "100 itens sem foto, nomes longos, sacola com oito itens",
    "largestContentfulPaintMs: 2_500",
    "interactionToNextPaintMs: 200",
    "cumulativeLayoutShift: 0.1",
    "Accessibility.getFullAXTree",
    "auditSkipLink",
    'globalThis.location.hash === "#conteudo-principal"',
    "scrollIntoView",
    "nao alcancou a janela depois de scrollIntoView",
  ]) {
    assert.match(
      gate,
      new RegExp(proof.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    );
  }
  assert.match(
    gate,
    /fulfillment: \{ pickup: true, delivery: false \}[\s\S]*capabilities: \{ coupon: false, addressMap: false \}/,
  );
  assert.match(gate, /--include-conditional-delivery/);
  assert.match(gate, /participatesInBetaPass: false/);
  assert.doesNotMatch(gate, /--skip-pub03/);
});

test("midia arbitraria nao recebe srcset fabricado sem contrato de variantes", () => {
  const gate = read("../../scripts/check-menu-browser-quality.mjs");
  const components = [
    read("./src/components/ProductCard.tsx"),
    read("./src/components/ProductConfigurator.tsx"),
    read("./src/components/StoreIdentity.tsx"),
  ].join("\n");
  assert.match(gate, /imageUrl arbitraria/);
  assert.match(gate, /nao e seguro fabricar AVIF\/WebP\/srcset/);
  assert.doesNotMatch(components, /replace\([^\n]+\.(?:avif|webp)/i);
});

test("catraca registra somente os passos explicitamente aprovados", () => {
  const gate = read("../../scripts/check-menu-browser-quality.mjs");
  const baseline = JSON.parse(
    read("../../scripts/baselines/menu-browser-quality.json"),
  );
  const decision = baseline.safetyDecisions?.find(
    (entry) => entry.id === "explicit-cash-change-2026-08-13",
  );
  assert.deepEqual(decision?.entries, [
    "desktop:modifier-item",
    "desktop:pickup-simple",
    "mobile:modifier-item",
    "mobile:pickup-simple",
  ]);
  assert.equal(decision?.metric, "steps");
  assert.equal(decision?.delta, 1);
  assert.match(decision?.rationale ?? "", /ticket financeiro ambiguo/);
  /*
   * O ACEITE DO AVISO DE PRIVACIDADE (03/09/2026) E O SEGUNDO PASSO APROVADO.
   *
   * Os quatro numeros abaixo subiram de 8/6/9/7 para 9/7/10/8 porque o
   * checkout passou a recusar o envio sem o aceite: o passo existe para todo
   * mundo que conclui um pedido. Ele e afirmado aqui junto do passo de troco
   * porque excecao que ninguem guarda deixa de ser excecao e vira porta
   * aberta — e todo percurso que paga o passo do troco paga tambem o do
   * aceite, porque os dois moram no mesmo checkout.
   */
  /*
   * APOSENTADO NA ONDA R4 (03/10/2026). O aviso de privacidade 2026-10-02
   * (onda R1) tirou do fechamento o toque de aceite — o envio registra a
   * APRESENTACAO do aviso, sem inventar consentimento —, e o passo saiu de
   * todo percurso. A decisao de 03/09 fica no historico da baseline, com
   * `retiredAt`, e este teste passa a exigir o contrario do que exigia:
   * NENHUMA entrada carrega mais o toque (um aceite que voltasse sem decisao
   * nova reprova aqui), e os quatro numeros abaixo cairam um passo — a melhora
   * que a integracao da R3 registrou e nao gravou, gravada pelo procedimento
   * documentado (`pnpm check:menu:browser:update`), so com numeros que desceram.
   */
  const privacy = baseline.safetyDecisions?.find(
    (entry) => entry.id === "privacy-notice-consent-2026-09-03",
  );
  assert.equal(privacy?.metric, "steps");
  assert.equal(privacy?.delta, 1);
  assert.match(privacy?.rationale ?? "", /requisito explicito do checkout/);
  assert.equal(privacy?.retiredAt, "2026-10-03");
  assert.match(privacy?.retiredReason ?? "", /aviso de privacidade 2026-10-02/);
  // A ULTIMA PENDENCIA CAIU NA ONDA R5 (03/10/2026): o ajuste do pino foi
  // re-medido num artefato com o token do Mapbox, e a lista saiu do arquivo.
  // Ela nao volta: TODA entrada fica sem o toque de aceite, sem excecao.
  assert.equal(privacy?.pendingRemeasure, undefined, "a pendencia do pino ja foi re-medida");
  assert.equal(privacy?.remeasuredAt, "2026-10-03");
  assert.match(privacy?.remeasureNote ?? "", /VITE_MAPBOX_PUBLIC_TOKEN/);
  for (const key of ["desktop:delivery-pin-adjust", "mobile:delivery-pin-adjust"]) {
    assert.ok(
      baseline.entries[key].evidence.interactions.includes("tap: Conferi a rua e o numero (posicao aproximada)"),
      `${key} re-medido com o aceite da posicao aproximada`,
    );
  }
  for (const [key, entry] of Object.entries(baseline.entries)) {
    assert.ok(
      !entry.evidence.interactions.includes(privacy.interaction),
      `${key} voltou a pagar o toque do aceite sem decisao nova`,
    );
  }
  assert.equal(baseline.entries["desktop:modifier-item"].numbers.steps, 8);
  assert.equal(baseline.entries["desktop:pickup-simple"].numbers.steps, 6);
  assert.equal(baseline.entries["mobile:modifier-item"].numbers.steps, 9);
  assert.equal(baseline.entries["mobile:pickup-simple"].numbers.steps, 7);
  for (const key of decision.entries) {
    assert.ok(
      baseline.entries[key].evidence.interactions.includes(
        decision.interaction,
      ),
    );
  }
  assert.match(gate, /Levo o valor exato \(decisao explicita de troco\)/);
});

/*
 * A REGRA DAS DUAS LINHAS NAO SOME CALADA (pedido do dono, 03/10/2026). O gate
 * de navegador mede, a 360 e 390 px, que toda mensagem da loja cabe em duas
 * linhas e que rotulo de botao nao quebra — nas telas que os percursos e o
 * PUB-03 visitam e nos quatro estados das capturas do dono. Este contrato
 * prende a fiacao: a sonda, o limite, as larguras, os estados e o veredito que
 * reprova (e nao uma catraca que se acostuma).
 */
test("gate mede a regra das duas linhas a 360 e 390 px, nos percursos e nos estados do dono", () => {
  const gate = read("../../scripts/check-menu-browser-quality.mjs");
  for (const proof of [
    "function messageLinesProbe(",
    "maxLines = 2",
    "minTextInsetPx = 8",
    "minEdgeGapPx = 12",
    "[360, 390].includes(viewport.width)",
    'id: "fechada-hoje"',
    'id: "mesa-nao-achada"',
    'id: "boas-vindas"',
    'id: "sacola-no-topo"',
    // Loja 2.0 (17/11/2026): o pop-up de boas-vindas virou a faixa "Presente da
    // casa"; a medida passa a ser a faixa na regra das duas linhas.
    "ready: \".shop-gift\"",
    "\".shop-gift__text\",",
    "duas linhas: ${violation}",
    "--only-message-states",
    // As lacunas que a revisao de UX da R3 achou (M3): o aviso contra a
    // borda da tela, os estados que nenhum percurso visita e a recusa do
    // emissor medida a 360 e 390.
    "aviso a ${Math.round(edge)} px da borda da tela",
    'id: "cupom-vencido"',
    'id: "boas-vindas-tres-condicoes"',
    'id: "conta-exigida-unica"',
    'id: "fotos-reserva"',
    'id: "card-online-declined"',
    'probeMessagesAtWidth(360, "checkout (cartao recusado)")',
    // Correcoes da R4: o banner campo a campo (m5), com um estado que de
    // fato tem banner e o Clube padrao (M3), e a sonda que exige ter medido.
    '".shop-banner__copy > strong"',
    '".shop-club-teaser__description"',
    "COMPOSITE_BUTTON",
    'id: "vitrine-banner"',
    'id: "clube-padrao"',
    "a regra das duas linhas nao mediu",
    // Onda R5 (achados A1-A5 da galeria final): o aviso do topo em cada etapa
    // do pedido (o dublê do acompanhamento ANDA: `sequence`), a Conta com o
    // Clube fora do ar, o codigo do cupom, o checkout a 200% com o cartao
    // online sem rolagem lateral, e a linha de lista medida contra o cartao.
    "id: `aviso-${id}`",
    '["saiu-para-entrega"',
    "sequence[gate.trackingAdvanced ? sequence.length - 1 : 0]",
    "advanceTracking: true",
    "id: `acompanhamento-${id}`",
    "...TRACKING_FRESHNESS_STATES,",
    'id: "conta-clube-fora"',
    'id: "cupons-codigo"',
    'id: "checkout-200-cartao"',
    "noHorizontalScroll: true",
    "a pagina rola para o lado",
    "a regra dos botoes nao mediu",
    "const listRowCard = (button, rect) =>",
    // Revisao de UX da R5: os Cupons a 200% (a pagina rolava e o "Aplicar"
    // saia cortado; o codigo saia uma letra por linha), a linha "Cartao
    // pronto" a 100% (3 linhas a 360 px) e o dinheiro e o selo de pago sem
    // palavra partida a 200%.
    'id: "cupons-codigo-200"',
    'wholeControls: [".shop-coupons__actions button"]',
    'unbrokenText: [".shop-coupons__details-toggle code"]',
    'id: "checkout-100-cartao"',
    'expectMeasured: [".shop-cardpay__confirmed"]',
    'id: "selo-pago-200"',
    'wholeWords: [".shop-order__paid"]',
    "function textIntegrityProbe({ whole, unbroken, words })",
    "o controle esta cortado em",
    "o texto partiu no meio",
    "partiu no meio:",
  ]) {
    assert.ok(gate.includes(proof), `gate perdeu: ${proof}`);
  }
  // Sem excecao para texto do servidor: a recusa do cartao (P0) era a unica e
  // saiu quando a tabela da API caiu para 50 caracteres (integracao da R3).
  assert.doesNotMatch(gate, /SERVER_COPY/);
  assert.ok(!gate.includes(".shop-co__cardrefusal\"].join"), "a recusa do cartao voltou a ser excecao");
});

/*
 * A FRASE DO DUBLÊ E A DO SERVIDOR SAO A MESMA (revisao de pagamento da R3,
 * m3). O percurso `card-online-refused` confere a frase INTEIRA da recusa na
 * criacao, e `card-online-declined` a mais longa da recusa do emissor — mas
 * as duas eram copias soltas no gate: o servidor podia mudar a frase e o gate
 * seguir afirmando outra, verde. Aqui as copias ficam presas a tabela da API:
 * mudar uma sem a outra reprova. E a regra das duas linhas tambem vale na
 * fonte: toda frase do emissor comeca por "Nada foi cobrado: " e tem no maximo
 * 46 caracteres (revisao de UX da R3, B1).
 */
test("a frase da recusa no gate e copia literal da tabela da API, e o emissor mede a mais longa", () => {
  const gate = read("../../scripts/check-menu-browser-quality.mjs");
  const charges = read("../../services/api/src/payments/payment-charges.service.ts");
  const card = read("../../services/api/src/payments/mercadopago-card.client.ts");
  const serverAmount = charges.match(/MENSAGEM_DE_RECUSA_NA_CRIACAO[\s\S]*?\bAMOUNT: '([^']+)'/)?.[1];
  const gateAmount = gate.match(/CARD_CREATION_REFUSAL_4037[\s\S]*?\b4037: "([^"]+)"/)?.[1];
  assert.ok(serverAmount, "a tabela da criacao perdeu a frase AMOUNT");
  assert.equal(gateAmount, serverAmount, "a frase do percurso card-online-refused divergiu da API");
  // O percurso do DADO (correcoes da R4): o CPF recusado, com a frase da API.
  const serverDocument = charges.match(/MENSAGEM_DE_RECUSA_NA_CRIACAO[\s\S]*?\bPAYER_DOCUMENT: '([^']+)'/)?.[1];
  const gateDocument = gate.match(/CARD_CREATION_REFUSAL_PAYER_DOCUMENT[\s\S]*?\b2067: "([^"]+)"/)?.[1];
  assert.ok(serverDocument, "a tabela da criacao perdeu a frase PAYER_DOCUMENT");
  assert.equal(gateDocument, serverDocument, "a frase do percurso card-online-refused-data divergiu da API");

  const table = card.match(/const CARD_DECLINE_MESSAGES[^=]*=\s*\{([\s\S]*?)\n\};/)?.[1] ?? "";
  const issuer = [...table.matchAll(/:\s*'([^']+)'/g)].map((match) => match[1]);
  assert.ok(issuer.length >= 6, "a tabela do emissor sumiu ou mudou de forma");
  for (const phrase of issuer) {
    assert.match(phrase, /^Nada foi cobrado: /, phrase);
    assert.ok(phrase.length <= 46, `frase do emissor com ${phrase.length} caracteres: ${phrase}`);
  }
  const longest = Math.max(...issuer.map((phrase) => phrase.length));
  const gateIssuer = gate.match(/CARD_ISSUER_DECLINE_LONGEST[\s\S]*?\bCARD_DATA: "([^"]+)"/)?.[1];
  assert.ok(gateIssuer && issuer.includes(gateIssuer), "a frase do percurso card-online-declined nao e da tabela do emissor");
  assert.equal(gateIssuer.length, longest, "card-online-declined precisa medir a frase MAIS LONGA do emissor");
});

/*
 * O MOTIVO DA RECUSA E O CARTAO RECUSADO NO ACOMPANHAMENTO (onda R4, contratos
 * k1 e k2). As duas pontas sao fontes separadas — a lista fechada de motivos
 * mora na API (`CARD_REFUSAL_REASONS`) e o espelho na loja; o `CARD_REFUSED`
 * so chega a quem pede com `paymentView=v2`. Nenhum typecheck cruza servicos,
 * entao aqui elas ficam presas: um motivo novo de um lado sem o outro reprova,
 * e o gate tem de exercitar os dois (a saida da recusa por valor e o estado do
 * acompanhamento recusado, medido pela regra das duas linhas).
 */
test("o motivo do 402 e o CARD_REFUSED do acompanhamento sao o mesmo contrato nas duas pontas e no gate", () => {
  const charges = read("../../services/api/src/payments/payment-charges.service.ts");
  const api = read("./src/api.ts");
  const gate = read("../../scripts/check-menu-browser-quality.mjs");
  const quoted = (block) => [...(block ?? "").matchAll(/['"]([A-Z_]+)['"]/g)].map((match) => match[1]);
  const server = quoted(charges.match(/export const CARD_REFUSAL_REASONS[^=]*=\s*Object\.freeze\(\s*\[([\s\S]*?)\]/)?.[1]);
  const shop = quoted(api.match(/export const CARD_REFUSAL_REASONS[^=]*=\s*\[([\s\S]*?)\]/)?.[1]);
  assert.ok(server.includes("AMOUNT") && server.includes("ISSUER_DECLINED"), `lista da API lida errado: ${server}`);
  assert.deepEqual([...shop].sort(), [...server].sort(), "o espelho dos motivos da loja divergiu da API");

  // A loja declara o vocabulario novo SO pela leitura nova; o `track`
  // congelado (que serve a confirmacao do envio) segue sem o parametro.
  assert.match(api, /trackOrder:[\s\S]{0,200}\?view=v5&paymentView=v2/);
  assert.match(api, /track: \(slug[\s\S]{0,160}\?view=v5`/);
  assert.match(read("./src/screens/DoneScreen.tsx"), /\.trackOrder\(slug, token/);

  // O gate: a 4037 e AMOUNT (a saida "Usar outro cartao" some), o emissor e
  // ISSUER_DECLINED (ela fica), o dublê manda o motivo no 402 e so diz
  // CARD_REFUSED para paymentView=v2, e o estado do acompanhamento recusado
  // roda na guarda das duas linhas.
  for (const proof of [
    'reason: "AMOUNT"',
    'reason: "ISSUER_DECLINED"',
    "cardRefusalReason: refusal.reason",
    'refusal.includes("Digitar de novo") === (second === "Digitar de novo")',
    'refusal.includes("Corrigir dados") === (second === "Corrigir dados")',
    // Correcoes da R4 (UX M1/m1): o rodape nao repete a recusa por valor ou
    // dado, e "Corrigir dados" mantem o que foi digitado, com o foco no campo.
    "MENU_CARD_REFUSAL_FOOTER_LOOP",
    'id: "card-online-refused-data"',
    "MENU_CARD_FIX_LOST_DATA",
    'reason: "PAYER_DOCUMENT"',
    // Correcoes da R4 (UX M2, m3, m4): a filial sem Pix, o total e o codigo
    // semeados e o pedido morto sem compartilhar, copiar ou cancelar.
    'id: "acompanhamento-recusado-sem-pix"',
    "expectCta: /^Pedir de novo$/",
    "Copiar link do pedido|Compartilhar pedido|Guarde este link|Cancelar pedido",
    'url.searchParams.get("paymentView") === "v2"',
    'id: "acompanhamento-cartao-recusado"',
    '".shop-order__ending > h2 + p"',
    "forbid: /prazo de pagamento terminou|A loja não pôde aceitar|",
  ]) {
    assert.ok(gate.includes(proof), `gate perdeu: ${proof}`);
  }
});

/*
 * O TEXTO PADRAO DO CLUBE E O MESMO NAS TRES PONTAS (correcoes da R4; revisao
 * de UX da R4, M3). O padrao e NOSSO e cabe em 2 linhas a 360 px: o antigo
 * dava 3 e a linha "No celular" da aba mandava o dono encurtar um texto que
 * ele nunca escreveu. API, loja e painel guardam copias; o estado
 * `clube-padrao` do gate mede a da loja na regra das duas linhas.
 */
test("o texto padrao do Clube e o mesmo na API, na loja e no painel, e o gate o mede", () => {
  const api = read("../../services/api/src/public-store/storefront-loyalty-teaser.ts");
  const shop = read("./src/loyalty-teaser.ts");
  const admin = read("../web/src/i18n/locales/parts/pt-BR.storefrontV5.ts");
  const gate = read("../../scripts/check-menu-browser-quality.mjs");
  const fromApi = api.match(/DEFAULT_LOYALTY_TEASER[\s\S]*?description: '([^']+)'/)?.[1];
  const fromShop = shop.match(/DEFAULT_LOYALTY_TEASER[\s\S]*?description: '([^']+)'/)?.[1];
  assert.ok(fromApi, "o padrao da API sumiu");
  assert.equal(fromShop, fromApi, "o padrao da loja divergiu da API");
  assert.ok(admin.includes(`description: "${fromApi}"`), "o padrao do painel divergiu da API");
  assert.ok(gate.includes(fromApi.replace(/\./g, "\\.")), "o estado do gate nao mede o padrao atual");
});
