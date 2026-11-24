import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * MOVIMENTO BRASA — o contrato da linguagem de movimento (docs/movimento-brasa.md).
 *
 * Cinco regras (origem, peso, brasa, pavio, fila) e uma sexta que manda em
 * todas: com movimento reduzido tudo para e o estado final fica. A Brasa v2
 * (15/10/2026, maquininha) somou TRANSITO (o sentido do voo diz quem manda) e
 * FOLEGO (espera humana respira tres vezes e para; so a rede gira). Este teste
 * fixa o que faz a lingua ser UMA: os tokens existem e batem entre CSS e JS,
 * toda folha com keyframe tem a guarda de movimento reduzido, o botao e o
 * toast usam os tokens em vez de numeros proprios, e o que abre nasce no
 * gatilho. Ele nao mede beleza; mede se alguem quebrou a gramatica.
 *
 * CRLF normalizado na leitura, como os demais contratos deste diretorio.
 */

const lib = dirname(fileURLToPath(import.meta.url));
const src = join(lib, "..");
const read = (relativePath) =>
  readFileSync(join(src, relativePath), "utf8").replace(/\r\n/g, "\n");

function walk(dir, filter, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, filter, out);
    else if (filter.test(full)) out.push(full);
  }
  return out;
}

const tokens = read("design-system/v2/tokens.css");
const motionConfig = read("design-system/v2/motion-config.ts");
const components = read("ui/components.css");
const toastCss = read("ui/components/toast.css");
const toastTsx = read("ui/components/Toast.tsx");
const toastContext = read("ui/components/toast-context.ts");
const button = read("ui/components/Button.tsx");
const modal = read("ui/components/Modal.tsx");
const drawer = read("components/ui/Drawer.tsx");
const helpCss = read("components/help/help.css");
const pressOrigin = read("ui/press-origin.ts");
const pressEmber = read("ui/press-ember.ts");
const rolling = read("ui/components/RollingNumber.tsx");
const rollingCss = read("ui/components/rolling-number.css");
const barrel = read("ui/components/index.ts");
const operationalMotion = read("ui/operational-motion.ts");
const commerce = read("features/commerce/commerce-v2.css");
const ordersList = read("components/orders/OrdersList.tsx");
/** A folha da rota de Pedidos: e nela que mora todo o movimento da lista. */
const ordersSheet = read("components/orders/orders-v3.css");
const kdsCss = read("kds/kds.css");
const kdsCard = read("kds/KdsTicketCard.tsx");
const floorCss = read("features/floor/floor-v2.css");
const salonView = read("components/floor-map/SalonView.tsx");
const sell = read("components/sell/SellCenter.tsx");
const sellCss = read("components/sell/sell.css");
const flyTo = read("ui/fly-to.ts");

test("toda folha com @keyframes tem a guarda de movimento reduzido", () => {
  const offenders = walk(src, /\.css$/)
    .map((file) => ({
      file: relative(src, file).replaceAll("\\", "/"),
      css: readFileSync(file, "utf8"),
    }))
    .filter(({ css }) => /@keyframes\s/.test(css))
    .filter(({ css }) => !/prefers-reduced-motion:\s*reduce/.test(css))
    .map(({ file }) => file);
  assert.deepEqual(
    offenders,
    [],
    "folha anima sem dizer o que acontece quando a pessoa pediu menos movimento",
  );
});

test("os tokens da mola existem: cubic-bezier no bloco base, linear() SO dentro do @supports", () => {
  for (const token of [
    "--ros-duration-press: 90ms",
    "--ros-duration-spring: 480ms",
    "--ros-duration-drawer: 520ms",
    "--ros-stagger: 36ms",
  ]) {
    assert.match(tokens, new RegExp(token.replace(/[-()]/g, "\\$&")));
  }
  // Variavel CSS nao "cai" para a declaracao anterior: a ultima sempre vence,
  // e no Safari 16.4-17.1 o linear() invalida a transicao inteira. O linear()
  // so pode existir dentro de @supports (transition-timing-function: linear(0, 1)).
  const supports = /@supports \(transition-timing-function: linear\(0, 1\)\) \{\s*\[data-ui-version="2"\] \{/.exec(tokens);
  assert.ok(supports, "o linear() da mola precisa do @supports com o mesmo seletor do bloco base");
  let depth = 1;
  let close = -1;
  for (let i = supports.index + supports[0].length; i < tokens.length; i += 1) {
    if (tokens[i] === "{") depth += 1;
    if (tokens[i] === "}") depth -= 1;
    if (depth === 0) {
      close = i;
      break;
    }
  }
  assert.ok(close > supports.index, "o @supports da mola nao fecha");
  for (const ease of ["--ros-ease-spring", "--ros-ease-drawer"]) {
    const bezier = [...tokens.matchAll(new RegExp(`${ease}: cubic-bezier\\(`, "g"))].map((m) => m.index);
    const linear = [...tokens.matchAll(new RegExp(`${ease}: linear\\(`, "g"))].map((m) => m.index);
    assert.equal(bezier.length, 1, `${ease} precisa de UM fallback cubic-bezier`);
    assert.equal(linear.length, 1, `${ease} precisa de UMA curva linear()`);
    assert.ok(bezier[0] < supports.index, `${ease}: o cubic-bezier mora no bloco base, fora do @supports`);
    assert.ok(
      linear[0] > supports.index && linear[0] < close,
      `${ease}: linear() fora do @supports deixa o Safari 16.4-17.1 sem transicao`,
    );
  }
});

test("CSS e JS descrevem a MESMA mola e o mesmo passo de fila", () => {
  assert.match(
    motionConfig,
    /brasa: \{ type: "spring" as const, stiffness: 380, damping: 22, mass: 0\.8 \}/,
  );
  assert.match(
    motionConfig,
    /drawer: \{ type: "spring" as const, stiffness: 300, damping: 26, mass: 1 \}/,
  );
  assert.match(tokens, /k 380, c 22, m 0,8/);
  assert.match(tokens, /k 300, c 26, m 1 /);
  const cssStagger = Number(/--ros-stagger:\s*(\d+)ms/.exec(tokens)[1]);
  const jsStagger = Number(/stagger:\s*([\d.]+),/.exec(motionConfig)[1]);
  assert.equal(cssStagger, jsStagger * 1000);
  const cssPress = Number(/--ros-duration-press:\s*(\d+)ms/.exec(tokens)[1]);
  const jsPress = Number(/press:\s*([\d.]+),/.exec(motionConfig)[1]);
  assert.equal(cssPress, jsPress * 1000);
});

test("botao: peso pelos tokens, brasa so enquanto apertado, estados sem disabled", () => {
  const press = components.slice(
    components.indexOf(".ds-btn:active:not(:disabled) {"),
    components.indexOf(
      "}",
      components.indexOf(".ds-btn:active:not(:disabled) {"),
    ),
  );
  assert.match(press, /transform: scale\(0\.965\)/);
  assert.match(press, /var\(--ros-duration-press, 90ms\)/);
  assert.match(components, /\.ds-btn\.is-pressed::after \{\s*opacity: 1;/);
  // A brasa e um circulo cheio, nao um gradiente: este arquivo e uma
  // superficie plana auditada (check-web-design-contract.mjs).
  assert.doesNotMatch(components, /gradient\(/);
  assert.match(button, /aria-busy=\{busy \|\| undefined\}/);
  assert.match(
    button,
    /if \(busy\) \{\s*event\.preventDefault\(\);\s*return;\s*\}\s*onClick\?\.\(event\);/,
  );
  assert.match(button, /emberPointerDown\(event\)/);
  assert.match(pressEmber, /if \(event\.button !== 0\) return;/);
  // Enquanto carrega, o rotulo fica no fluxo (largura preservada) e o anel por cima.
  assert.match(
    components,
    /\.ds-btn\.is-loading \.ds-btn-content,\s*\.ds-btn\.is-success \.ds-btn-content \{\s*opacity: 0;/,
  );
  assert.match(
    components,
    /\.ds-btn-state \{\s*position: absolute;\s*inset: 0;/,
  );
});

test("so o anel de espera e o esqueleto giram para sempre em components.css", () => {
  const infinite = [
    ...components.matchAll(/animation:\s*([\w-]+)[^;]*\binfinite\b/g),
  ].map((match) => match[1]);
  assert.deepEqual([...new Set(infinite)].sort(), [
    "ds-skeleton-pulse",
    "ds-spin",
  ]);
});

test("chegada em fila: o primeiro so pousa, os demais esmaecem, teto no oitavo", () => {
  assert.match(
    components,
    /\.ros-cascade > :first-child \{\s*animation-name: ros-cascade-lead;/,
  );
  const lead = components.slice(
    components.indexOf("@keyframes ros-cascade-lead"),
    components.indexOf(
      "}",
      components.indexOf("@keyframes ros-cascade-lead") + 40,
    ) + 1,
  );
  assert.doesNotMatch(
    lead,
    /opacity/,
    "o primeiro filho carrega o LCP: nunca nasce invisivel",
  );
  assert.match(
    components,
    /\.ros-cascade > :nth-child\(n \+ 8\) \{ --ros-cascade-i: 7; \}/,
  );
  assert.match(
    components,
    /animation-delay: calc\(var\(--ros-stagger, 36ms\) \* var\(--ros-cascade-i, 0\)\)/,
  );
  // Sem movimento, TODOS os filhos param — e o bloco reduzido precisa vir
  // DEPOIS de `.ros-cascade > *`, senao perde por ordem (medido em 17/09/2026:
  // com o bloco antes, todos os filhos ainda animavam).
  const cascataReduzida = components.slice(
    components.indexOf(".ros-cascade > :nth-child(n + 8)"),
  );
  assert.match(
    cascataReduzida,
    /@media \(prefers-reduced-motion: reduce\) \{\s*\.ros-cascade > \*,\s*\.ros-cascade > :first-child \{\s*animation: none;/,
  );
  for (const [screen, root] of [
    [
      "features/overview/OverviewSection.tsx",
      'className="ros-overview-root ros-cascade"',
    ],
    ["components/sell/SellCenter.tsx", 'className="sell-page ros-cascade"'],
    [
      "components/cash/CashCenter.tsx",
      'className="commerce-v2 commerce-v2--cash cash-center ros-cascade"',
    ],
  ]) {
    assert.ok(read(screen).includes(root), `${screen} chega em fila`);
  }
});

test("toast: pavio no tempo do relogio, parado com a mao em cima, mudo sem movimento", () => {
  assert.match(
    toastCss,
    /\.ros-toast-fuse \{[\s\S]*?animation: ros-toast-fuse var\(--ros-toast-duration, 3200ms\) linear forwards;/,
  );
  assert.match(
    toastCss,
    /\.ros-toast\[data-paused\] \.ros-toast-fuse \{\s*animation-play-state: paused;/,
  );
  const reduced = toastCss.slice(
    toastCss.indexOf("@media (prefers-reduced-motion: reduce)"),
  );
  assert.match(reduced, /\.ros-toast-fuse \{\s*display: none;/);
  // A saida e a que o contrato de ciclo de vida afirma pelo estilo computado.
  assert.match(
    toastCss,
    /\.ros-toast--leaving \{\s*opacity: 0;\s*transform: translateY\(6px\);\s*pointer-events: none;/,
  );
  assert.match(toastTsx, /data-paused=\{item\.paused \|\| undefined\}/);
  assert.match(toastTsx, /key=\{item\.armed\}/);
  assert.match(toastTsx, /"--ros-toast-duration": `\$\{item\.duration\}ms`/);
  assert.match(toastContext, /title\?: string;/);
  assert.match(toastContext, /action\?: ToastAction;/);
  // Icone por severidade vem da unica biblioteca de icones do produto.
  assert.match(
    toastTsx,
    /import \{ CircleCheck, Info, OctagonAlert, TriangleAlert, X \} from "lucide-react";/,
  );
});

test("origem: o dialogo nasce no ultimo toque, e um toque velho nao conta", () => {
  assert.match(
    modal,
    /useLayoutEffect\(\(\) => \{\s*if \(dialogRef\.current\) applyPressOrigin\(dialogRef\.current\);\s*\}, \[\]\);/,
  );
  assert.match(
    components,
    /transform-origin: var\(--ros-origin-x, 50%\) var\(--ros-origin-y, 50%\);/,
  );
  assert.match(
    components,
    /\.ds-modal \{[\s\S]*?animation: ds-modal-in var\(--ros-duration-spring, 480ms\)/,
  );
  assert.match(pressOrigin, /const ORIGIN_MAX_AGE_MS = 800;/);
  assert.match(pressOrigin, /\{ capture: true, passive: true \}/);
  assert.match(pressOrigin, /Math\.min\(100, Math\.max\(0, value\)\)/);
});

test("gaveta: mola na entrada, saida animada so quando ha movimento", () => {
  assert.match(
    helpCss,
    /\.help-drawer \{[\s\S]*?animation: help-slide-in var\(--ros-duration-drawer, 520ms\)\s*var\(--ros-ease-drawer, ease-out\) both;/,
  );
  assert.match(
    helpCss,
    /@keyframes help-slide-out \{\s*to \{ transform: translateX\(100%\); \}/,
  );
  assert.match(drawer, /const CLOSE_MS = 220;/);
  assert.match(drawer, /useSurfacePresence\(canRender, CLOSE_MS\)/);
  assert.match(
    read("ui/use-surface-presence.ts"),
    /prefers-reduced-motion: reduce/,
  );
  assert.match(
    drawer,
    /className=\{`help-drawer-backdrop\$\{closing \? " is-closing" : ""\}`\}/,
  );
  assert.match(drawer, /\{\.\.\.presence\.props\}/);
});

test("numeros vivos: acessivel pelo valor inteiro, colunas decorativas, fora do barril", () => {
  assert.match(rolling, /<span className="ros-roll-sr">\{value\}<\/span>/);
  assert.match(rolling, /className="ros-roll-word" aria-hidden="true"/);
  assert.match(rolling, /const fromRight = chars\.length - index;/);
  // Dinheiro quebra de linha como texto e nunca e cortado (varredura 03/09).
  assert.match(rolling, /value\.split\(\/\(\\s\+\)\/\)/);
  assert.doesNotMatch(rollingCss, /\.ros-roll \{[^}]*overflow: hidden/);
  assert.match(
    rollingCss,
    /@media \(prefers-reduced-motion: reduce\) \{\s*\.ros-roll-stack \{\s*transition: none;/,
  );
  assert.doesNotMatch(
    barrel,
    /RollingNumber/,
    "exportar pelo barril levaria rolling-number.css para o CSS do entry",
  );
  for (const screen of [
    "features/overview/OverviewSection.tsx",
    "components/sell/SellCenter.tsx",
    "components/cash/CashCenter.tsx",
  ]) {
    assert.match(
      read(screen),
      /<RollingNumber value=/,
      `${screen} usa numeros vivos`,
    );
  }
});

test("pedidos: cartoes em fila e anel de brasa so enquanto o status muda de verdade", () => {
  /*
   * 11/09/2026: a CASCATA COMPARTILHADA saiu da lista de Pedidos.
   *
   * `.ros-cascade` da a TODO filho um `animation` com atraso escalonado — e o
   * shorthand dispara a cada montagem, troca de filtro e troca de pagina, que
   * e exatamente o que a regra R1 ("so anima em evento real") proibe. Pior: o
   * mesmo shorthand em `order-motion.css` zerava o `animation-delay` do
   * vizinho, entao os dois donos brigavam pela mesma propriedade.
   *
   * A chegada agora vale por ID NOVO, descoberto depois da primeira leitura
   * autoritativa, e viaja como dado (`isNew`) ate a linha.
   */
  assert.doesNotMatch(
    ordersList,
    /ros-cascade/,
    "a lista de Pedidos nao pode voltar a animar todo filho a cada render",
  );

  /*
   * A REGRA, e nao o nome da variavel. Este contrato afirmava
   * `isNew={newOrderIds` — um regex sobre o texto-fonte que quebra em qualquer
   * renomeacao e, pior, VOLTA A PASSAR com o defeito de volta assim que a
   * variavel mudar de nome. O que precisa valer e o invariante R1: nesta folha
   * NENHUMA animacao dispara por montagem — toda `animation` mora atras de
   * `[data-operational-change]`, o atributo que a WAAPI publica e retira num
   * evento REAL de mudanca de status.
   */
  const declaracoes = [
    ...ordersSheet
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .matchAll(/([^{}]+)\{([^{}]*)\}/g),
  ]
    .filter(([, , corpo]) => /(^|[\s;])animation:/.test(corpo))
    .map(([, seletor]) => seletor.trim().replace(/\s+/g, " "));

  assert.ok(declaracoes.length > 0, "a folha de Pedidos perdeu o movimento");
  for (const seletor of declaracoes) {
    assert.match(
      seletor,
      /\[data-operational-change\]|animation:\s*none/,
      `anima sem evento real: ${seletor}`,
    );
  }
  // E a guarda de movimento reduzido continua desligando os dois.
  assert.match(ordersSheet, /@media \(prefers-reduced-motion: reduce\)/);
  // O anel vive num pseudo-elemento ligado a um dado que a WAAPI publica e
  // retira: sem movimento a WAAPI nao roda e o atributo nunca existe.
  assert.match(operationalMotion, /element\.dataset\.operationalChange = "";/);
  assert.match(
    operationalMotion,
    /delete element\.dataset\.operationalChange;/,
  );
  assert.match(
    commerce,
    /\.order-status-pill\[data-operational-change\]::after \{/,
  );
  // O anel termina antes de a WAAPI de 240 ms soltar o atributo.
  assert.match(
    commerce,
    /animation: order-status-ember var\(--ros-duration-base, 220ms\)/,
  );
});

test("cozinha: ticket chega na mola, acao tem peso e brasa, confirmacao salta", () => {
  assert.match(
    kdsCss,
    /\.kds-ticket\.is-recent \{[\s\S]*?animation: kds-arrive var\(--ros-duration-spring, 480ms\)/,
  );
  assert.match(
    kdsCss,
    /\.kds-ticket-action:active:not\(:disabled\) \{\s*transform: scale\(0\.965\);\s*transition-duration: var\(--ros-duration-press, 90ms\)/,
  );
  assert.match(
    kdsCss,
    /\.kds-ticket-action\.is-pressed::after \{\s*opacity: 1;/,
  );
  assert.match(kdsCard, /onPointerDown=\{emberPointerDown\}/);
  assert.match(
    kdsCss,
    /\.kds-ticket-undo \{[\s\S]*?animation: kds-confirm-in var\(--ros-duration-spring, 480ms\)/,
  );
  const reduced = kdsCss.slice(
    kdsCss.indexOf("@media (prefers-reduced-motion: reduce)"),
  );
  for (const selector of [
    ".kds-ticket-undo,",
    ".kds-ticket-action,",
    ".kds-ticket-action::after",
  ]) {
    assert.ok(
      reduced.includes(selector),
      `kds reduced-motion cobre ${selector}`,
    );
  }
});

test("mapa do salao: popover nasce na ponta da seta e a gaveta nasce na mesa tocada", () => {
  assert.match(
    floorCss,
    /\.salon-live-inspector\.is-anchored \{[\s\S]*?animation: salon-live-anchor-rise var\(--ros-duration-spring, 480ms\)/,
  );
  // O keyframe repete o translate de centralizacao: animar so scale mataria o -50%.
  assert.match(
    floorCss,
    /@keyframes salon-live-anchor-rise \{\s*from \{\s*opacity: 0;\s*transform: translate\(-50%, calc\(-100% - 15px\)\) scale\(0\.72\);/,
  );
  assert.match(
    floorCss,
    /\.salon-live-inspector\.is-anchored\.is-below \{[\s\S]*?animation-name: salon-live-anchor-rise-below;/,
  );
  assert.match(
    floorCss,
    /\.salon-table-drawer \{[\s\S]*?transform-origin: var\(--ros-origin-x, 0%\) var\(--ros-origin-y, 20%\);/,
  );
  assert.match(floorCss, /animation-name: salon-table-sheet-in;/);
  assert.match(
    salonView,
    /className="salon-table-drawer"[\s\S]{0,400}?if \(node\) applyPressOrigin\(node\);/,
  );
});

test("caixa: um numero lidera em tinta invertida, a equacao alinha em mono, o ponto respira no compositor", () => {
  assert.match(
    commerce,
    /\.cash-metric\.is-primary \{\s*border-color: transparent;\s*background: var\(--ros-surface-inverse\);\s*color: var\(--ros-text-inverse\);/,
  );
  assert.match(
    commerce,
    /\.cash-equation dd \{\s*font-family: var\(--ros-font-mono\);/,
  );
  assert.match(
    commerce,
    /\.cash-equation-total dd \{\s*font-family: var\(--ros-font-display\);/,
  );
  const breathe = commerce.slice(
    commerce.indexOf("@keyframes cash-open-breathe"),
    commerce.indexOf(
      "}",
      commerce.indexOf("@keyframes cash-open-breathe") + 200,
    ) + 1,
  );
  assert.doesNotMatch(
    breathe,
    /box-shadow|width|height/,
    "o anel respira so com transform e opacity",
  );
  // Os pontos de corte do substrato (1120px / 440px) sao repetidos porque a
  // regra mais especifica venceria as media queries do styles.css.
  assert.match(
    commerce,
    /@media \(max-width: 1120px\) \{\s*\.commerce-v2 \.cash-primary-metrics \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/,
  );
  assert.match(
    commerce,
    /@media \(max-width: 440px\) \{\s*\.commerce-v2 \.cash-primary-metrics \{\s*grid-template-columns: minmax\(0, 1fr\);/,
  );
});

test("venda rapida: selo salta, item voa para o total, confirmar espera e confirma sem apagar", () => {
  assert.match(sell, /className="sell-grid ros-cascade"/);
  // Espacos tolerantes: o prettier quebra a tag em tres linhas quando a
  // grade esta agrupada por categoria; o que o contrato exige e o selo
  // decorativo (aria-hidden), nao a largura da linha.
  assert.match(
    sell,
    /<span\s+className="sell-product-qty"\s+aria-hidden="true"\s*>/,
  );
  assert.match(sell, /flyTo\(origin \?\? null, totalRef\.current\);/);
  // Success preserves the confirmation animation, but an unfinished paid bill
  // or an active receipt must still block registering another sale.
  assert.match(
    sell,
    /disabled=\{\s*completionBusy\s*\|\|\s*lastSale\?\.bill\?\.status === "PAID"\s*\|\|\s*\(!canSell && confirmState === "idle"\)\s*\}/,
  );
  assert.match(sell, /state=\{confirmState\}/);
  assert.match(
    sell,
    /window\.setTimeout\(\(\) => setJustRegistered\(false\), 1400\)/,
  );
  // O voo do Vender nao muda: sem opcoes, `ros-fly` e 520 ms (provado pelo
  // comportamento no bloco do Transito, abaixo).
  assert.match(flyTo, /prefers-reduced-motion: reduce/);
  assert.match(flyTo, /if \(!view \|\| doc\.hidden\) return;/);
  assert.match(sellCss, /\.sell-confirm\.ds-btn \{/);
  assert.doesNotMatch(
    sellCss,
    /\.sell-confirm:disabled/,
    "opacidade de disabled e do ds-btn, nao daqui",
  );
  const reduced = sellCss.slice(
    sellCss.indexOf("@media (prefers-reduced-motion: reduce)"),
  );
  for (const selector of [
    ".sell-receipt,",
    ".sell-product-qty,",
    ".sell-cart li",
  ]) {
    assert.ok(
      reduced.includes(selector),
      `sell reduced-motion cobre ${selector}`,
    );
  }
});
/*
 * BRASA V2 (15/10/2026, maquininha; especificacao.md §7.1).
 *
 * Cinco numeros que ja viviam soltos viram token, e o token tem de dizer a
 * mesma coisa nas quatro fontes que alguem le: o CSS (tokens.css), o espelho
 * em JS (rosMotion), o mockup aprovado (lei visual) e a pagina da linguagem.
 * O espelho JS e lido EXECUTANDO o modulo, nao por regex: renomear a chave ou
 * mudar o valor reprova aqui.
 */

const docs = join(src, "..", "..", "..", "docs");
const readDoc = (relativePath) =>
  readFileSync(join(docs, relativePath), "utf8").replace(/\r\n/g, "\n");
const brasaDoc = readDoc("movimento-brasa.md");
const mockup = readDoc("design/maquininha/mockup.html");

const BRASA_V2 = [
  { token: "--ros-duration-hold", mirror: "hold", ms: 1400 },
  { token: "--ros-duration-breath", mirror: "breath", ms: 2400 },
  { token: "--ros-duration-fly", mirror: "fly", ms: 520 },
  { token: "--ros-duration-arm", mirror: "arm", ms: 300 },
];

/** Todas as declaracoes de um token num texto CSS, com o valor cru. */
function declarations(css, token) {
  const escaped = token.replace(/-/g, "\\-");
  return [...css.matchAll(new RegExp(`${escaped}:\\s*([^;]+);`, "g"))].map(
    (match) => ({
      value: match[1].trim(),
      index: match.index,
    }),
  );
}

/**
 * O bloco base `[data-ui-version="2"] { ... }` recortado ate a chave que o
 * fecha: [inicio, fim). Nao basta "antes do tema escuro": o bloco compacto
 * tambem vem antes dele e nao e o lugar de um token de movimento.
 */
function blocoBase(css) {
  const abertura = /(?:^|\n)[ \t]*\[data-ui-version="2"\] \{/.exec(css);
  assert.ok(abertura, "o bloco base do tokens.css mudou de forma");
  const inicio = abertura.index + abertura[0].length;
  let profundidade = 1;
  for (let i = inicio; i < css.length; i += 1) {
    if (css[i] === "{") profundidade += 1;
    if (css[i] === "}") profundidade -= 1;
    if (profundidade === 0) return { inicio, fim: i };
  }
  throw new Error("o bloco base do tokens.css nao fecha");
}

test("[Brasa v2] o recorte do bloco base deixa o bloco compacto e o escuro de fora", () => {
  const base = blocoBase(tokens);
  const compacto = tokens.indexOf(
    '[data-ui-version="2"][data-density="compact"]',
  );
  const escuro = tokens.indexOf('[data-theme="dark"] [data-ui-version="2"]');
  assert.ok(compacto > base.fim && escuro > base.fim);
  // Um token plantado no bloco compacto (antes do escuro) cai fora do recorte.
  const ancora = '[data-ui-version="2"] [data-density="compact"] {';
  assert.ok(tokens.includes(ancora), "o bloco compacto mudou de forma");
  const plantado = tokens.replace(
    ancora,
    `${ancora}\n    --ros-duration-arm: 300ms;`,
  );
  const recorte = blocoBase(plantado);
  const fora = declarations(plantado, "--ros-duration-arm").filter(
    ({ index }) => index > recorte.fim,
  );
  assert.equal(
    fora.length,
    1,
    "o plantio no bloco compacto fica fora do bloco base",
  );
  assert.ok(
    fora[0].index <
      plantado.indexOf('[data-theme="dark"] [data-ui-version="2"]'),
  );
});

test("[Brasa v2] os cinco tokens: um valor so, no bloco base, valendo nos dois temas", () => {
  const darkBlock = tokens.indexOf('[data-theme="dark"] [data-ui-version="2"]');
  assert.notEqual(darkBlock, -1, "o bloco do tema escuro mudou de forma");
  const darkCss = tokens.slice(darkBlock);
  const base = blocoBase(tokens);
  const dentroDoBase = ({ index }) => index > base.inicio && index < base.fim;
  for (const { token, ms } of BRASA_V2) {
    const found = declarations(tokens, token);
    assert.deepEqual(
      found.map(({ value }) => value),
      [`${ms}ms`],
      `${token} declarado uma vez, com ${ms}ms`,
    );
    assert.ok(dentroDoBase(found[0]), `${token} mora no bloco base`);
    assert.equal(
      declarations(darkCss, token).length,
      0,
      `${token} nao muda com o tema`,
    );
  }
  const count = declarations(tokens, "--ros-breath-count");
  assert.deepEqual(
    count.map(({ value }) => value),
    ["3"],
  );
  assert.ok(dentroDoBase(count[0]), "--ros-breath-count mora no bloco base");
  assert.equal(declarations(darkCss, "--ros-breath-count").length, 0);
});

test("[Brasa v2] paridade: CSS, espelho JS, mockup aprovado e a pagina da linguagem", () => {
  const { rosMotion } = loadComponent("design-system/v2/motion-config.ts");
  // O bloco base do mockup acaba onde comeca a camera lenta (so do mockup).
  const slow = mockup.indexOf(':root[data-slow="on"]');
  assert.notEqual(slow, -1, "o mockup mudou de forma");
  const mockupRoot = mockup.slice(0, slow);
  for (const { token, mirror, ms } of BRASA_V2) {
    const css = Number(
      /^(\d+)ms$/.exec(declarations(tokens, token)[0].value)[1],
    );
    assert.equal(css, ms);
    assert.equal(
      Math.round(rosMotion.duration[mirror] * 1000),
      css,
      `rosMotion.duration.${mirror} espelha ${token}`,
    );
    assert.deepEqual(
      declarations(mockupRoot, token).map(({ value }) => value),
      [`${ms}ms`],
      `o mockup aprovado declara ${token} com o mesmo valor`,
    );
    assert.ok(
      brasaDoc.includes(`| \`${token}\` | ${ms} ms |`),
      `docs/movimento-brasa.md documenta ${token} com ${ms} ms`,
    );
  }
  assert.equal(rosMotion.breathCount, 3);
  assert.equal(
    Number(declarations(tokens, "--ros-breath-count")[0].value),
    rosMotion.breathCount,
  );
  assert.deepEqual(
    declarations(mockupRoot, "--ros-breath-count").map(({ value }) => value),
    ["3"],
  );
  assert.ok(brasaDoc.includes("| `--ros-breath-count` | 3 |"));
  // As duas regras novas estao escritas na tabela das regras, nao so citadas.
  assert.match(
    brasaDoc,
    /\| \*\*Trânsito\*\* \| [^|]*o sentido do voo diz quem manda/,
  );
  assert.match(
    brasaDoc,
    /\| \*\*Fôlego\*\* \| Espera humana respira três vezes e para/,
  );
  assert.match(brasaDoc, /^## Trânsito: o sentido do voo diz quem manda$/m);
  assert.match(
    brasaDoc,
    /^## Fôlego: espera humana respira três vezes e para$/m,
  );
});

/*
 * TRANSITO. O voo e executado de verdade (WAAPI dublada no no que voa) num
 * palco sem layout: os retangulos, o `matchMedia` e o estilo computado vem do
 * palco, e o `<body>` e um no real do jsdom, para provar que o ponto entra e
 * sai.
 */
function palco({
  reduced = false,
  hidden = false,
  cssTokens = {},
  recusa = () => false,
} = {}) {
  const voos = [];
  const body = document.createElement("div");
  const view = {
    matchMedia: (query) => ({
      matches: reduced && query === "(prefers-reduced-motion: reduce)",
    }),
    getComputedStyle: () => ({
      getPropertyValue: (name) => cssTokens[name] ?? "",
    }),
  };
  const doc = {
    hidden,
    defaultView: view,
    body,
    createElement(tag) {
      const node = document.createElement(tag);
      node.animate = (frames, timing) => {
        if (recusa(timing.easing))
          throw new TypeError(`easing invalido: ${timing.easing}`);
        const voo = { node, frames, timing, onfinish: null, oncancel: null };
        voos.push(voo);
        return voo;
      };
      return node;
    },
  };
  const caixa = (left, top) => ({
    ownerDocument: doc,
    getBoundingClientRect: () => ({ left, top, width: 40, height: 20 }),
  });
  return { voos, body, from: caixa(10, 300), to: caixa(210, 40) };
}

const { flyTo: voar } = loadComponent("ui/fly-to.ts");

test("[Transito] sem opcoes o voo do Vender e o de antes: ros-fly, 520 ms, a mesma curva", () => {
  const { voos, body, from, to } = palco();
  voar(from, to);
  assert.equal(voos.length, 1);
  const [voo] = voos;
  assert.equal(voo.node.className, "ros-fly");
  assert.equal(voo.node.getAttribute("aria-hidden"), "true");
  assert.equal(voo.timing.duration, 520);
  // Sem o token na arvore, a curva e o fallback que o Vender sempre usou.
  assert.equal(voo.timing.easing, "cubic-bezier(0.2, 0, 0, 1)");
  assert.equal(voo.timing.fill, "forwards");
  // Parte do centro da origem e termina no centro do destino.
  assert.equal(voo.node.style.left, "30px");
  assert.equal(voo.node.style.top, "310px");
  assert.match(
    voo.frames.at(-1).transform,
    /calc\(-50% \+ 200px\), calc\(-50% \+ -260px\)/,
  );
  assert.equal(body.children.length, 1, "o ponto voa no <body>");
  voo.onfinish();
  assert.equal(body.children.length, 0, "e sai quando pousa");
});

test("[Transito] a classe diz quem voa e a curva vem do token lido na partida", () => {
  const { voos, body, from, to } = palco({
    cssTokens: { "--ros-ease-standard": "cubic-bezier(0.3, 0, 0.1, 1)" },
  });
  voar(from, to, { className: "maq-fly", durationMs: 700 });
  const [voo] = voos;
  assert.equal(voo.node.className, "maq-fly");
  assert.equal(voo.timing.duration, 700);
  assert.equal(voo.timing.easing, "cubic-bezier(0.3, 0, 0.1, 1)");
  voo.oncancel();
  assert.equal(body.children.length, 0, "cancelado tambem sai");
});

test("[Transito] duracao que nao e tempo de verdade volta ao token", () => {
  for (const durationMs of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const { voos, from, to } = palco();
    voar(from, to, { durationMs });
    assert.equal(voos[0].timing.duration, 520, `durationMs ${durationMs}`);
  }
});

test("[Transito] o voo nao tem numero proprio: segue o espelho rosMotion", () => {
  // Outro espelho, outros numeros: se a duracao ou a curva fossem literais no
  // fly-to.ts, este voo ainda sairia com 520 ms e cubic-bezier(0.2, 0, 0, 1).
  const { flyTo: voarComOutroEspelho } = loadComponent("ui/fly-to.ts", {
    "../design-system/v2/motion-config": {
      rosMotion: {
        duration: { fly: 0.9 },
        ease: { standard: [0.1, 0.2, 0.3, 0.4] },
      },
    },
  });
  const { voos, from, to } = palco();
  voarComOutroEspelho(from, to);
  assert.equal(voos[0].timing.duration, 900);
  assert.equal(voos[0].timing.easing, "cubic-bezier(0.1, 0.2, 0.3, 0.4)");
});

test("[Transito] silencio vence: movimento reduzido, aba oculta e lado ausente nao voam", () => {
  for (const options of [{ reduced: true }, { hidden: true }]) {
    const { voos, body, from, to } = palco(options);
    voar(from, to, { className: "maq-fly" });
    assert.equal(voos.length, 0);
    assert.equal(body.children.length, 0);
  }
  const semLado = palco();
  voar(semLado.from, null);
  assert.equal(semLado.voos.length, 0);
});

test("[Transito] curva do token que o motor recusa: o voo sai com a curva do espelho", () => {
  const tentativas = [];
  const { voos, body, from, to } = palco({
    cssTokens: { "--ros-ease-standard": "linear(0, 0.4 30%, 1)" },
    recusa: (easing) => {
      tentativas.push(easing);
      return easing.startsWith("linear(");
    },
  });
  voar(from, to, { className: "maq-fly" });
  assert.deepEqual(tentativas, [
    "linear(0, 0.4 30%, 1)",
    "cubic-bezier(0.2, 0, 0, 1)",
  ]);
  assert.equal(voos.length, 1, "o Transito voa, nao some");
  assert.equal(voos[0].timing.easing, "cubic-bezier(0.2, 0, 0, 1)");
  assert.equal(voos[0].node.className, "maq-fly");
  assert.equal(body.children.length, 1);
  voos[0].onfinish();
  assert.equal(body.children.length, 0);
});

test("[Transito] motor que recusa toda curva nao deixa o ponto preso na tela", () => {
  const tentativas = [];
  const { voos, body, from, to } = palco({
    cssTokens: { "--ros-ease-standard": "mola-que-nao-existe" },
    recusa: (easing) => tentativas.push(easing) > 0,
  });
  assert.doesNotThrow(() => voar(from, to, { className: "maq-fly" }));
  // Tenta o token e o espelho, uma vez cada, e desiste sem erro.
  assert.deepEqual(tentativas, [
    "mola-que-nao-existe",
    "cubic-bezier(0.2, 0, 0, 1)",
  ]);
  assert.equal(voos.length, 0);
  assert.equal(body.children.length, 0);
});

/*
 * FOLEGO. Duas metades medidas na arvore inteira de folhas:
 *
 * 1. Toda respiracao (keyframe com "breath" no nome, ou animacao no tempo
 *    --ros-duration-breath) respira no maximo 3 vezes (ou
 *    var(--ros-breath-count)) e para. Uma vez so e contagem (o respiro da
 *    fila, espec v2 §7.9 O), e tambem para. A conta e por CAMADA: o atalho
 *    com varias animacoes e partido nas virgulas de topo, e os longhands
 *    (animation-name, -iteration-count, -direction, -duration) do mesmo
 *    bloco sao lidos como o navegador le, camada a camada. Ida e volta
 *    (`alternate`) e meia respiracao: `6 alternate` sao as 3 do cm-breathe
 *    aprovado (v2 §7.8). Contagem que o teste nao sabe ler (uma var ou calc
 *    que nao e tempo nem curva, no atalho ou no longhand) reprova: quem
 *    respira escreve o numero ou o token. A divida antiga e a heranca abaixo
 *    valem so no lugar onde estao (folha, e seletor na heranca). Esta metade
 *    mede as folhas do painel (apps/web/src) e as da pagina publica
 *    (apps/menu/src), onde mora o cm-breathe da Conta na Mesa.
 * 2. "So a rede gira": a contagem de `infinite` por folha do painel (uma por
 *    camada, e uma por propriedade personalizada que guarde `infinite`, como
 *    `--x: infinite` usado depois na contagem) tem TETO no que existia em
 *    15/10/2026. Folha nova nasce com zero. A catraca so reprova quando sobe:
 *    o pacote que apaga um giro antigo (o PK-15 apaga o
 *    card-machine-link-picker.css; quem troca um giro pelo ds-spin) nao
 *    precisa tocar este arquivo, e a folga aparece no diagnostico do teste
 *    para o integrador baixar o mapa. O unico giro sem fim que uma
 *    superficie nova usa e o `ds-spin` do Button em loading, que ja mora em
 *    ui/components.css. Os giros da pagina publica (tokens --store-* e giros
 *    proprios da loja) sao medidos pela prova do PK-47, nao por este mapa.
 */
const INFINITE_POR_FOLHA_EM_15_10 = {
  "admin.css": 1,
  "auth/mfa-step-up.css": 1,
  "components/alerts/alerts-control.css": 1,
  "components/billing/billing-v2.css": 1,
  "components/billing/card-machine-link-picker.css": 1,
  "components/boot/restaurant-boot-screen.css": 5,
  "components/brain/brain-chat.css": 40,
  "components/brain/brain-legacy.css": 2,
  "components/brain/shift-command.css": 5,
  "components/commercial/commercial.css": 1,
  "components/delivery/delivery-v2.css": 1,
  "components/floor-map/studio-arcade-avatar.css": 4,
  "components/help/help.css": 1,
  "components/layout/live-shift-chip.css": 1,
  "components/menu/menu-workspace.css": 2,
  "components/remote-data/remote-data-boundary.css": 1,
  "components/settings/storefront/storefront-shell.css": 1,
  "components/table-action/payment-panel.css": 1,
  "components/table-action/table-operation-v2.css": 1,
  "features/floor/editor-v2.css": 1,
  "features/floor/floor-v2.css": 1,
  "kds/kds.css": 2,
  "login.css": 1,
  "styles.css": 19,
  "theme-command.css": 4,
  "theme-ember.css": 5,
  "ui/components.css": 2,
  "waiter/waiter-service.css": 1,
};
/**
 * Respiracoes antigas que giram para sempre: divida anterior a regra. A
 * isencao vale so na folha onde a divida mora e so para o giro sem fim; o
 * mesmo nome numa folha nova, ou com contagem finita acima de 3, reprova.
 */
const RESPIRACAO_SEM_FIM_ANTIGA = new Map([
  ["bchat-breathe", ["components/brain/brain-chat.css"]],
  ["bchat-char-breathe", ["components/brain/brain-chat.css"]],
  ["bchat-char-ground-breathe", ["components/brain/brain-chat.css"]],
  ["bchat-char-petal-breathe", ["components/brain/brain-chat.css"]],
  ["rd-route-breathe", ["styles.css"]],
  ["ember-breathe", ["theme-command.css", "theme-ember.css"]],
]);
const eDividaAntiga = ({ file, nome, vezes }) =>
  vezes === Number.POSITIVE_INFINITY &&
  (RESPIRACAO_SEM_FIM_ANTIGA.get(nome) ?? []).includes(file);
/**
 * Bloco que troca so o NOME da camada e herda a contagem de uma regra menos
 * especifica (a cascata, que um teste estatico nao resolve). A heranca vale
 * so no seletor nomeado (espacos normalizados); outro bloco da mesma folha
 * que cite o nome sem contagem reprova. Respiracao nova escreve a contagem no
 * proprio bloco.
 */
const CONTAGEM_HERDADA = [
  // O lead de defeito troca a cascata pelo lead e herda `bil-breathe ... 3`
  // do atalho de .bil-queue .bil-row[data-reason].
  {
    file: "components/billing/billing-v2.css",
    seletor:
      '.bil-queue .bil-row[data-cascade="lead"][data-reason="forgotten"], .bil-queue .bil-row[data-cascade="lead"][data-reason="overpaid"]',
    nome: "bil-breathe",
  },
];
const herdaContagem = ({ file, seletor, nome }) =>
  CONTAGEM_HERDADA.some(
    (heranca) =>
      heranca.file === file &&
      heranca.seletor === seletor &&
      heranca.nome === nome,
  );
const PALAVRAS_DO_ATALHO =
  /^(none|both|forwards|backwards|infinite|linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end|alternate|alternate-reverse|reverse|normal|running|paused)$/;
/** Token que, pelo nome, guarda um tempo ou uma curva (nunca uma contagem). */
const TOKEN_DE_TEMPO_OU_CURVA =
  /var\(--[\w-]*(duration|dur|delay|ease|curve|spring|stagger)/;

const lerFolhas = (raiz, prefixo) =>
  walk(raiz, /\.css$/).map((file) => ({
    file: `${prefixo}${relative(raiz, file).replaceAll("\\", "/")}`,
    css: readFileSync(file, "utf8")
      .replace(/\r\n/g, "\n")
      .replace(/\/\*[\s\S]*?\*\//g, ""),
  }));
const folhas = lerFolhas(src, "");
/** A pagina publica (apps/menu/src): a Conta na Mesa tambem respira tres vezes. */
const folhasDaLoja = lerFolhas(
  join(src, "..", "..", "menu", "src"),
  "menu/src/",
);

/** Divide um valor no separador dado, so no topo (fora de parenteses). */
function dividirNoTopo(valor, separador) {
  const partes = [];
  let profundidade = 0;
  let atual = "";
  for (const ch of valor.trim()) {
    if (ch === "(") profundidade += 1;
    if (ch === ")") profundidade -= 1;
    if (separador.test(ch) && profundidade === 0) {
      if (atual.trim()) partes.push(atual.trim());
      atual = "";
    } else atual += ch;
  }
  if (atual.trim()) partes.push(atual.trim());
  return partes;
}
const camadas = (valor) => dividirNoTopo(valor.replace(/!important/g, ""), /,/);
const palavras = (camada) => dividirNoTopo(camada, /\s/);

/** Parte do atalho que e um tempo ou uma curva, escrita solta ou por token. */
function eTempoOuCurva(parte) {
  if (/^-?\d*\.?\d+m?s$/.test(parte)) return true;
  if (/^(cubic-bezier|steps|linear)\(/.test(parte)) return true;
  if (/^var\(/.test(parte)) return TOKEN_DE_TEMPO_OU_CURVA.test(parte);
  return (
    /^calc\(/.test(parte) &&
    (/\d(ms|s)\b/.test(parte) || TOKEN_DE_TEMPO_OU_CURVA.test(parte))
  );
}

/**
 * Uma camada do atalho `animation:` lida nas suas partes. Uma var ou calc
 * que nao e tempo nem curva ocupa a posicao da contagem e sai como contagem
 * desconhecida (a medida a le como NaN e reprova), como no longhand.
 */
function camadaDoAtalho(camada) {
  const partes = palavras(camada);
  const nome = partes.find(
    (parte) => /^[a-z][\w-]*$/i.test(parte) && !PALAVRAS_DO_ATALHO.test(parte),
  );
  const contagem = partes.find(
    (parte) =>
      /^\d+(\.\d+)?$/.test(parte) ||
      parte === "infinite" ||
      parte === "var(--ros-breath-count)",
  );
  const desconhecida = partes.find(
    (parte) => /^(var|calc)\(/.test(parte) && !eTempoOuCurva(parte),
  );
  const direcao = partes.find((parte) =>
    /^(alternate|alternate-reverse)$/.test(parte),
  );
  return {
    nome,
    contagem: contagem ?? desconhecida ?? "1",
    direcao: direcao ?? "normal",
    tempoDeRespiro: camada.includes("var(--ros-duration-breath"),
  };
}

/**
 * Le os blocos de declaracao de uma folha como o navegador le um bloco: o
 * atalho zera as listas, o longhand troca a sua lista, e a camada i usa o
 * item i (mod tamanho) de cada lista. Devolve as respiracoes com o seletor
 * do bloco e quantas vezes respiram (Infinity para sem fim, NaN para
 * contagem que o teste nao le, null para sem contagem no bloco).
 */
function medirRespiracoes(lista) {
  const respiracoes = [];
  for (const { file, css } of lista) {
    for (const [, cabeca, corpo] of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
      const seletor = cabeca.replace(/\s+/g, " ").trim();
      let nomes = null;
      let contagens = null;
      let direcoes = null;
      let respiroNoTempo = null;
      for (const declaracao of corpo.split(";")) {
        const par =
          /^\s*(animation(?:-name|-iteration-count|-direction|-duration)?)\s*:\s*([\s\S]+)$/.exec(
            declaracao,
          );
        if (!par) continue;
        const [, propriedade, valor] = par;
        const lidas = camadas(valor);
        if (propriedade === "animation") {
          const atalho = lidas.map(camadaDoAtalho);
          nomes = atalho.map(({ nome }) => nome);
          contagens = atalho.map(({ contagem }) => contagem);
          direcoes = atalho.map(({ direcao }) => direcao);
          respiroNoTempo = atalho.map(({ tempoDeRespiro }) => tempoDeRespiro);
        } else if (propriedade === "animation-name") nomes = lidas;
        else if (propriedade === "animation-iteration-count") contagens = lidas;
        else if (propriedade === "animation-direction") direcoes = lidas;
        else
          respiroNoTempo = lidas.map((tempo) =>
            tempo.includes("var(--ros-duration-breath"),
          );
      }
      if (!nomes) continue;
      nomes.forEach((nome, i) => {
        const doIndice = (valores) =>
          valores ? valores[i % valores.length] : undefined;
        const respira =
          (nome !== undefined && /breath/i.test(nome)) ||
          doIndice(respiroNoTempo) === true;
        if (!respira) return;
        const contagem = doIndice(contagens);
        const idaEVolta = /^alternate/.test(doIndice(direcoes) ?? "normal");
        let vezes;
        if (contagem === undefined) vezes = null;
        else if (contagem === "infinite") vezes = Number.POSITIVE_INFINITY;
        else if (contagem === "var(--ros-breath-count)") vezes = 3;
        else
          vezes = /^\d+(\.\d+)?$/.test(contagem)
            ? Number(contagem)
            : Number.NaN;
        if (vezes !== null && idaEVolta) vezes /= 2;
        respiracoes.push({
          file,
          seletor,
          nome,
          contagem: contagem ?? "(sem contagem no bloco)",
          vezes,
        });
      });
    }
  }
  return respiracoes;
}

/** As respiracoes que nao param em ate tres vezes (fora a divida no seu lugar). */
function foraDoFolego(respiracoes) {
  return respiracoes
    .filter((respiracao) => !eDividaAntiga(respiracao))
    .filter((respiracao) =>
      respiracao.vezes === null
        ? !herdaContagem(respiracao)
        : !(respiracao.vezes <= 3),
    )
    .map(({ file, nome, contagem }) => `${file}: ${nome} ${contagem}`);
}

test("[Folego] a medida le cada camada: atalho multiplo, longhand e ida e volta", () => {
  const sintetica = (css) =>
    foraDoFolego(medirRespiracoes([{ file: "maq.css", css }]));
  // A respiracao escondida atras de outra animacao no mesmo atalho.
  assert.deepEqual(
    sintetica(
      ".a { animation: maq-rise 300ms both, maq-breathe var(--ros-duration-breath) ease 6; }",
    ),
    ["maq.css: maq-breathe 6"],
  );
  // Contagem acima de tres reprova, nao so `infinite`.
  assert.deepEqual(sintetica(".a { animation: maq-breathe 2.4s ease 4; }"), [
    "maq.css: maq-breathe 4",
  ]);
  // Pelo tempo do token, mesmo sem "breath" no nome.
  assert.deepEqual(
    sintetica(
      ".a { animation: maq-pulse var(--ros-duration-breath) ease infinite; }",
    ),
    ["maq.css: maq-pulse infinite"],
  );
  // Longhands: o nome cita a respiracao e a contagem vem da mesma posicao.
  assert.deepEqual(
    sintetica(
      ".a { animation-name: maq-rise, maq-breathe; animation-iteration-count: 1, 6; }",
    ),
    ["maq.css: maq-breathe 6"],
  );
  // Longhand sem contagem no bloco: a contagem viria da cascata, nao vale.
  assert.deepEqual(sintetica(".a { animation-name: maq-breathe; }"), [
    "maq.css: maq-breathe (sem contagem no bloco)",
  ]);
  // O longhand depois do atalho troca so a sua lista.
  assert.deepEqual(
    sintetica(
      ".a { animation: maq-breathe 2.4s ease 3; animation-iteration-count: infinite; }",
    ),
    ["maq.css: maq-breathe infinite"],
  );
  // Ida e volta e meia respiracao: 6 alternate = 3; 8 alternate = 4.
  assert.deepEqual(
    sintetica(".a { animation: cm-breathe 1.2s ease 6 alternate; }"),
    [],
  );
  assert.deepEqual(
    sintetica(
      ".a { animation-name: maq-breathe; animation-iteration-count: 8; animation-direction: alternate; }",
    ),
    ["maq.css: maq-breathe 8"],
  );
  // O que respira certo passa; o giro da outra camada e da regra 2.
  assert.deepEqual(
    sintetica(
      ".a { animation: ds-spin 0.8s linear infinite, maq-breathe var(--ros-duration-breath) ease var(--ros-breath-count); }",
    ),
    [],
  );
  // Contagem por variavel ou conta que o teste nao le reprova, no atalho e
  // no longhand do mesmo jeito (calc do token x 2 sao 6 respiracoes).
  assert.deepEqual(
    sintetica(
      ".a { animation: maq-breathe var(--ros-duration-breath) ease var(--maq-n); }",
    ),
    ["maq.css: maq-breathe var(--maq-n)"],
  );
  assert.deepEqual(
    sintetica(
      ".a { animation: maq-breathe var(--ros-duration-breath) ease calc(var(--ros-breath-count) * 2); }",
    ),
    ["maq.css: maq-breathe calc(var(--ros-breath-count) * 2)"],
  );
  assert.deepEqual(
    sintetica(
      ".a { animation-name: maq-breathe; animation-iteration-count: calc(var(--ros-breath-count) * 2); }",
    ),
    ["maq.css: maq-breathe calc(var(--ros-breath-count) * 2)"],
  );
  // Tempo e curva por token nao sao lidos como contagem.
  assert.deepEqual(
    sintetica(
      ".a { animation: cm-breathe var(--store-dur-hero) var(--store-ease) 6 alternate, maq-breathe calc(var(--ros-duration-breath) * 1.5) var(--ros-ease-standard, ease) both; }",
    ),
    [],
  );
});

test("[Folego] a divida e a heranca valem so no lugar onde estao", () => {
  const medir = (file, css) => foraDoFolego(medirRespiracoes([{ file, css }]));
  // A divida antiga gira para sempre so na folha onde mora.
  assert.deepEqual(
    medir(
      "theme-ember.css",
      ".a { animation: ember-breathe 2.2s ease-in-out infinite; }",
    ),
    [],
  );
  assert.deepEqual(
    medir(
      "maq.css",
      ".a { animation: ember-breathe 2.2s ease-in-out infinite; }",
    ),
    ["maq.css: ember-breathe infinite"],
  );
  // Na propria folha, o nome antigo com contagem finita acima de 3 reprova.
  assert.deepEqual(
    medir(
      "theme-ember.css",
      ".a { animation: ember-breathe 2.2s ease-in-out 10; }",
    ),
    ["theme-ember.css: ember-breathe 10"],
  );
  // A heranca vale no seletor do lead, nao em qualquer bloco da folha.
  const [heranca] = CONTAGEM_HERDADA;
  assert.deepEqual(
    medir(
      heranca.file,
      `${heranca.seletor} { animation-name: ros-cascade-lead, bil-breathe; }`,
    ),
    [],
  );
  assert.deepEqual(
    medir(heranca.file, ".bil-row--nova { animation-name: bil-breathe; }"),
    [`${heranca.file}: bil-breathe (sem contagem no bloco)`],
  );
});

test("[Folego] toda respiracao respira no maximo tres vezes e para (fora a divida antiga)", () => {
  const respiracoes = medirRespiracoes(folhas);
  // A regra so vale se mede algo: hoje ha respiracoes no Caixa, na Conta,
  // nas Entregas, nas Mesas e no Brain, inclusive no atalho multiplo da fila
  // do Caixa.
  assert.ok(
    respiracoes.length >= 7,
    `respiracoes encontradas: ${respiracoes.length}`,
  );
  assert.ok(
    respiracoes.some(
      ({ file, nome, contagem }) =>
        file === "components/billing/billing-v2.css" &&
        nome === "bil-breathe" &&
        contagem === "3",
    ),
    "o atalho multiplo da fila do Caixa e medido",
  );
  assert.deepEqual(
    foraDoFolego(respiracoes),
    [],
    "espera humana respira tres vezes e para",
  );
  // A heranca nomeada existe de verdade no seletor nomeado.
  for (const heranca of CONTAGEM_HERDADA) {
    assert.ok(
      respiracoes.some(
        ({ file, seletor, nome, vezes }) =>
          vezes === null &&
          file === heranca.file &&
          seletor === heranca.seletor &&
          nome === heranca.nome,
      ),
      `${heranca.file} ${heranca.nome}: a heranca saiu do lugar, tire da lista`,
    );
  }
  // A divida antiga e de verdade: cada nome dela ainda gira em cada folha listada.
  for (const [nome, arquivos] of RESPIRACAO_SEM_FIM_ANTIGA) {
    for (const file of arquivos) {
      assert.ok(
        respiracoes.some(
          (respiracao) =>
            respiracao.file === file &&
            respiracao.nome === nome &&
            eDividaAntiga(respiracao),
        ),
        `${nome} saiu da divida em ${file}: tire da lista`,
      );
    }
  }
});

test("[Folego] a pagina publica tambem respira tres vezes e para", () => {
  // A loja nao usa o token --ros-duration-breath: a respiracao e achada pelo
  // nome (o cm-breathe da Conta na Mesa, `6 alternate`, quando a folha existir).
  assert.ok(folhasDaLoja.length > 0, "as folhas da loja sao lidas");
  assert.deepEqual(
    foraDoFolego(medirRespiracoes(folhasDaLoja)),
    [],
    "espera humana na pagina publica respira tres vezes e para",
  );
});

/**
 * Quantos `infinite` cada folha declara hoje: um por camada de `animation` e
 * `animation-iteration-count`, e um por propriedade personalizada que guarde
 * `infinite` (o giro escondido atras de var() na contagem).
 */
function infinitePorFolha(lista) {
  const medido = {};
  const contar = (valor) =>
    camadas(valor).filter((camada) => /\binfinite\b/.test(camada)).length;
  for (const { file, css } of lista) {
    let total = 0;
    for (const [, valor] of css.matchAll(
      /(?<!--[\w-]*)animation(?:-iteration-count)?\s*:([^;{}]*)/g,
    )) {
      total += contar(valor);
    }
    for (const [, valor] of css.matchAll(/(?<![\w-])--[\w-]+\s*:([^;{}]*)/g)) {
      total += contar(valor);
    }
    if (total > 0) medido[file] = total;
  }
  return medido;
}

test("[Folego] a contagem de infinite e por camada, nao por declaracao", () => {
  assert.deepEqual(
    infinitePorFolha([
      {
        file: "maq.css",
        css: ".a { animation: maq-a 1s infinite, maq-b 2s infinite; } .b { animation-iteration-count: 1, infinite; }",
      },
    ]),
    { "maq.css": 3 },
  );
  // O giro escondido numa propriedade personalizada conta uma vez, e o nome
  // dela nao e lido como mais uma declaracao de animation.
  assert.deepEqual(
    infinitePorFolha([
      {
        file: "maq.css",
        css: ".a { --maq-iter: infinite; animation: maq-pulse 1s ease var(--maq-iter); } .b { --maq-animation: maq-pulse 1s infinite; }",
      },
    ]),
    { "maq.css": 2 },
  );
});

test("[Folego] so a rede gira: nenhuma folha ganha infinite (a catraca so reprova quando sobe)", (t) => {
  const medido = infinitePorFolha(folhas);
  const arquivos = [
    ...new Set([
      ...Object.keys(medido),
      ...Object.keys(INFINITE_POR_FOLHA_EM_15_10),
    ]),
  ].sort();
  const cresceu = [];
  const folga = [];
  for (const file of arquivos) {
    const agora = medido[file] ?? 0;
    const antes = INFINITE_POR_FOLHA_EM_15_10[file] ?? 0;
    if (agora > antes) cresceu.push(`${file}: ${antes} -> ${agora}`);
    if (agora < antes) folga.push(`${file}: ${antes} -> ${agora}`);
  }
  assert.deepEqual(
    cresceu,
    [],
    "giro sem fim novo: espera humana respira, so a rede gira (ds-spin)",
  );
  // Baixar nao reprova: o pacote que apaga um giro antigo nao precisa tocar
  // este arquivo. A folga fica escrita para o integrador baixar o teto.
  for (const linha of folga)
    t.diagnostic(`teto com folga (baixe o mapa): ${linha}`);
  // O giro da rede continua onde sempre esteve.
  assert.match(components, /animation:\s*ds-spin[^;]*\binfinite\b/);
});
