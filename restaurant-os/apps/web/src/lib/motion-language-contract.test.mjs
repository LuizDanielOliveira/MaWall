import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * MOVIMENTO BRASA — o contrato da linguagem de movimento (docs/movimento-brasa.md).
 *
 * Cinco regras (origem, peso, brasa, pavio, fila) e uma sexta que manda em
 * todas: com movimento reduzido tudo para e o estado final fica. Este teste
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

test("os tokens da mola existem e o fallback cubic-bezier vem ANTES do linear()", () => {
  for (const token of [
    "--ros-duration-press: 90ms",
    "--ros-duration-spring: 480ms",
    "--ros-duration-drawer: 520ms",
    "--ros-stagger: 36ms",
  ]) {
    assert.match(tokens, new RegExp(token.replace(/[-()]/g, "\\$&")));
  }
  for (const ease of ["--ros-ease-spring", "--ros-ease-drawer"]) {
    const bezier = tokens.indexOf(`${ease}: cubic-bezier(`);
    const linear = tokens.indexOf(`${ease}: linear(`);
    assert.notEqual(bezier, -1, `${ease} precisa do fallback cubic-bezier`);
    assert.notEqual(linear, -1, `${ease} precisa da curva linear()`);
    assert.ok(
      bezier < linear,
      `${ease}: o cubic-bezier tem de vir antes, senao Safari 16 fica sem curva`,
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
    components.indexOf("}", components.indexOf(".ds-btn:active:not(:disabled) {")),
  );
  assert.match(press, /transform: scale\(0\.965\)/);
  assert.match(press, /var\(--ros-duration-press, 90ms\)/);
  assert.match(components, /\.ds-btn\.is-pressed::after \{\s*opacity: 1;/);
  // A brasa e um circulo cheio, nao um gradiente: este arquivo e uma
  // superficie plana auditada (check-web-design-contract.mjs).
  assert.doesNotMatch(components, /gradient\(/);
  assert.match(button, /aria-busy=\{busy \|\| undefined\}/);
  assert.match(button, /if \(busy\) \{\s*event\.preventDefault\(\);\s*return;\s*\}\s*onClick\?\.\(event\);/);
  assert.match(button, /emberPointerDown\(event\)/);
  assert.match(pressEmber, /if \(event\.button !== 0\) return;/);
  // Enquanto carrega, o rotulo fica no fluxo (largura preservada) e o anel por cima.
  assert.match(components, /\.ds-btn\.is-loading \.ds-btn-content,\s*\.ds-btn\.is-success \.ds-btn-content \{\s*opacity: 0;/);
  assert.match(components, /\.ds-btn-state \{\s*position: absolute;\s*inset: 0;/);
});

test("so o anel de espera e o esqueleto giram para sempre em components.css", () => {
  const infinite = [...components.matchAll(/animation:\s*([\w-]+)[^;]*\binfinite\b/g)].map(
    (match) => match[1],
  );
  assert.deepEqual([...new Set(infinite)].sort(), ["ds-skeleton-pulse", "ds-spin"]);
});

test("chegada em fila: o primeiro so pousa, os demais esmaecem, teto no oitavo", () => {
  assert.match(components, /\.ros-cascade > :first-child \{\s*animation-name: ros-cascade-lead;/);
  const lead = components.slice(
    components.indexOf("@keyframes ros-cascade-lead"),
    components.indexOf("}", components.indexOf("@keyframes ros-cascade-lead") + 40) + 1,
  );
  assert.doesNotMatch(lead, /opacity/, "o primeiro filho carrega o LCP: nunca nasce invisivel");
  assert.match(components, /\.ros-cascade > :nth-child\(n \+ 8\) \{ --ros-cascade-i: 7; \}/);
  assert.match(components, /animation-delay: calc\(var\(--ros-stagger, 36ms\) \* var\(--ros-cascade-i, 0\)\)/);
  // Sem movimento, TODOS os filhos param — e o bloco reduzido precisa vir
  // DEPOIS de `.ros-cascade > *`, senao perde por ordem (medido em 17/09/2026:
  // com o bloco antes, todos os filhos ainda animavam).
  const cascataReduzida = components.slice(components.indexOf(".ros-cascade > :nth-child(n + 8)"));
  assert.match(
    cascataReduzida,
    /@media \(prefers-reduced-motion: reduce\) \{\s*\.ros-cascade > \*,\s*\.ros-cascade > :first-child \{\s*animation: none;/,
  );
  for (const [screen, root] of [
    ["features/overview/OverviewSection.tsx", 'className="ros-overview-root ros-cascade"'],
    ["components/sell/SellCenter.tsx", 'className="sell-page ros-cascade"'],
    ["components/cash/CashCenter.tsx", 'className="commerce-v2 commerce-v2--cash cash-center ros-cascade"'],
  ]) {
    assert.ok(read(screen).includes(root), `${screen} chega em fila`);
  }
});

test("toast: pavio no tempo do relogio, parado com a mao em cima, mudo sem movimento", () => {
  assert.match(toastCss, /\.ros-toast-fuse \{[\s\S]*?animation: ros-toast-fuse var\(--ros-toast-duration, 3200ms\) linear forwards;/);
  assert.match(toastCss, /\.ros-toast\[data-paused\] \.ros-toast-fuse \{\s*animation-play-state: paused;/);
  const reduced = toastCss.slice(toastCss.indexOf("@media (prefers-reduced-motion: reduce)"));
  assert.match(reduced, /\.ros-toast-fuse \{\s*display: none;/);
  // A saida e a que o contrato de ciclo de vida afirma pelo estilo computado.
  assert.match(toastCss, /\.ros-toast--leaving \{\s*opacity: 0;\s*transform: translateY\(6px\);\s*pointer-events: none;/);
  assert.match(toastTsx, /data-paused=\{item\.paused \|\| undefined\}/);
  assert.match(toastTsx, /key=\{item\.armed\}/);
  assert.match(toastTsx, /"--ros-toast-duration": `\$\{item\.duration\}ms`/);
  assert.match(toastContext, /title\?: string;/);
  assert.match(toastContext, /action\?: ToastAction;/);
  // Icone por severidade vem da unica biblioteca de icones do produto.
  assert.match(toastTsx, /import \{ CircleCheck, Info, OctagonAlert, TriangleAlert, X \} from "lucide-react";/);
});

test("origem: o dialogo nasce no ultimo toque, e um toque velho nao conta", () => {
  assert.match(modal, /useLayoutEffect\(\(\) => \{\s*if \(dialogRef\.current\) applyPressOrigin\(dialogRef\.current\);\s*\}, \[\]\);/);
  assert.match(components, /transform-origin: var\(--ros-origin-x, 50%\) var\(--ros-origin-y, 50%\);/);
  assert.match(components, /\.ds-modal \{[\s\S]*?animation: ds-modal-in var\(--ros-duration-spring, 480ms\)/);
  assert.match(pressOrigin, /const ORIGIN_MAX_AGE_MS = 800;/);
  assert.match(pressOrigin, /\{ capture: true, passive: true \}/);
  assert.match(pressOrigin, /Math\.min\(100, Math\.max\(0, value\)\)/);
});

test("gaveta: mola na entrada, saida animada so quando ha movimento", () => {
  assert.match(helpCss, /\.help-drawer \{[\s\S]*?animation: help-slide-in var\(--ros-duration-drawer, 520ms\)\s*var\(--ros-ease-drawer, ease-out\) both;/);
  assert.match(helpCss, /@keyframes help-slide-out \{\s*to \{ transform: translateX\(100%\); \}/);
  assert.match(drawer, /const CLOSE_MS = 220;/);
  assert.match(drawer, /useSurfacePresence\(canRender, CLOSE_MS\)/);
  assert.match(read("ui/use-surface-presence.ts"), /prefers-reduced-motion: reduce/);
  assert.match(drawer, /className=\{`help-drawer-backdrop\$\{closing \? " is-closing" : ""\}`\}/);
  assert.match(drawer, /\{\.\.\.presence\.props\}/);
});

test("numeros vivos: acessivel pelo valor inteiro, colunas decorativas, fora do barril", () => {
  assert.match(rolling, /<span className="ros-roll-sr">\{value\}<\/span>/);
  assert.match(rolling, /className="ros-roll-word" aria-hidden="true"/);
  assert.match(rolling, /const fromRight = chars\.length - index;/);
  // Dinheiro quebra de linha como texto e nunca e cortado (varredura 03/09).
  assert.match(rolling, /value\.split\(\/\(\\s\+\)\/\)/);
  assert.doesNotMatch(rollingCss, /\.ros-roll \{[^}]*overflow: hidden/);
  assert.match(rollingCss, /@media \(prefers-reduced-motion: reduce\) \{\s*\.ros-roll-stack \{\s*transition: none;/);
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
    assert.match(read(screen), /<RollingNumber value=/, `${screen} usa numeros vivos`);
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
  assert.match(operationalMotion, /delete element\.dataset\.operationalChange;/);
  assert.match(commerce, /\.order-status-pill\[data-operational-change\]::after \{/);
  // O anel termina antes de a WAAPI de 240 ms soltar o atributo.
  assert.match(commerce, /animation: order-status-ember var\(--ros-duration-base, 220ms\)/);
});

test("cozinha: ticket chega na mola, acao tem peso e brasa, confirmacao salta", () => {
  assert.match(kdsCss, /\.kds-ticket\.is-recent \{[\s\S]*?animation: kds-arrive var\(--ros-duration-spring, 480ms\)/);
  assert.match(kdsCss, /\.kds-ticket-action:active:not\(:disabled\) \{\s*transform: scale\(0\.965\);\s*transition-duration: var\(--ros-duration-press, 90ms\)/);
  assert.match(kdsCss, /\.kds-ticket-action\.is-pressed::after \{\s*opacity: 1;/);
  assert.match(kdsCard, /onPointerDown=\{emberPointerDown\}/);
  assert.match(kdsCss, /\.kds-ticket-undo \{[\s\S]*?animation: kds-confirm-in var\(--ros-duration-spring, 480ms\)/);
  const reduced = kdsCss.slice(kdsCss.indexOf("@media (prefers-reduced-motion: reduce)"));
  for (const selector of [".kds-ticket-undo,", ".kds-ticket-action,", ".kds-ticket-action::after"]) {
    assert.ok(reduced.includes(selector), `kds reduced-motion cobre ${selector}`);
  }
});

test("mapa do salao: popover nasce na ponta da seta e a gaveta nasce na mesa tocada", () => {
  assert.match(floorCss, /\.salon-live-inspector\.is-anchored \{[\s\S]*?animation: salon-live-anchor-rise var\(--ros-duration-spring, 480ms\)/);
  // O keyframe repete o translate de centralizacao: animar so scale mataria o -50%.
  assert.match(floorCss, /@keyframes salon-live-anchor-rise \{\s*from \{\s*opacity: 0;\s*transform: translate\(-50%, calc\(-100% - 15px\)\) scale\(0\.72\);/);
  assert.match(floorCss, /\.salon-live-inspector\.is-anchored\.is-below \{[\s\S]*?animation-name: salon-live-anchor-rise-below;/);
  assert.match(floorCss, /\.salon-table-drawer \{[\s\S]*?transform-origin: var\(--ros-origin-x, 0%\) var\(--ros-origin-y, 20%\);/);
  assert.match(floorCss, /animation-name: salon-table-sheet-in;/);
  assert.match(salonView, /className="salon-table-drawer"[\s\S]{0,400}?if \(node\) applyPressOrigin\(node\);/);
});

test("caixa: um numero lidera em tinta invertida, a equacao alinha em mono, o ponto respira no compositor", () => {
  assert.match(commerce, /\.cash-metric\.is-primary \{\s*border-color: transparent;\s*background: var\(--ros-surface-inverse\);\s*color: var\(--ros-text-inverse\);/);
  assert.match(commerce, /\.cash-equation dd \{\s*font-family: var\(--ros-font-mono\);/);
  assert.match(commerce, /\.cash-equation-total dd \{\s*font-family: var\(--ros-font-display\);/);
  const breathe = commerce.slice(commerce.indexOf("@keyframes cash-open-breathe"), commerce.indexOf("}", commerce.indexOf("@keyframes cash-open-breathe") + 200) + 1);
  assert.doesNotMatch(breathe, /box-shadow|width|height/, "o anel respira so com transform e opacity");
  // Os pontos de corte do substrato (1120px / 440px) sao repetidos porque a
  // regra mais especifica venceria as media queries do styles.css.
  assert.match(commerce, /@media \(max-width: 1120px\) \{\s*\.commerce-v2 \.cash-primary-metrics \{\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.match(commerce, /@media \(max-width: 440px\) \{\s*\.commerce-v2 \.cash-primary-metrics \{\s*grid-template-columns: minmax\(0, 1fr\);/);
});

test("venda rapida: selo salta, item voa para o total, confirmar espera e confirma sem apagar", () => {
  assert.match(sell, /className="sell-grid ros-cascade"/);
  // Espacos tolerantes: o prettier quebra a tag em tres linhas quando a
  // grade esta agrupada por categoria; o que o contrato exige e o selo
  // decorativo (aria-hidden), nao a largura da linha.
  assert.match(sell, /<span\s+className="sell-product-qty"\s+aria-hidden="true"\s*>/);
  assert.match(sell, /flyTo\(origin \?\? null, totalRef\.current\);/);
  assert.match(sell, /disabled=\{!canSell && confirmState === "idle"\}/);
  assert.match(sell, /state=\{confirmState\}/);
  assert.match(sell, /window\.setTimeout\(\(\) => setJustRegistered\(false\), 1400\)/);
  assert.match(flyTo, /const FLY_MS = 520;/);
  assert.match(flyTo, /prefers-reduced-motion: reduce/);
  assert.match(flyTo, /if \(!view \|\| doc\.hidden\) return;/);
  assert.match(sellCss, /\.sell-confirm\.ds-btn \{/);
  assert.doesNotMatch(sellCss, /\.sell-confirm:disabled/, "opacidade de disabled e do ds-btn, nao daqui");
  const reduced = sellCss.slice(sellCss.indexOf("@media (prefers-reduced-motion: reduce)"));
  for (const selector of [".sell-receipt,", ".sell-product-qty,", ".sell-cart li"]) {
    assert.ok(reduced.includes(selector), `sell reduced-motion cobre ${selector}`);
  }
});
