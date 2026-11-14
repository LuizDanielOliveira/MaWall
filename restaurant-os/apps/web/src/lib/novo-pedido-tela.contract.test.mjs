import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * O ACABAMENTO DA TELA DO NOVO PEDIDO (revisao W0-W3, achados 40, 62, 63,
 * 66, 68, 70, 71 e celular L2-3/L2-5): o que o jsdom nao mede e nao pode
 * voltar sem alguem ver.
 */
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const SHEETS = {
  modal: read("../features/novo-pedido/novo-pedido.css"),
  entrega: read("../features/novo-pedido/entrega/novo-pedido-entrega.css"),
  mesa: read("../features/novo-pedido/mesa/novo-pedido-mesa.css"),
  // As folhas do desenho novo (>= 1280 px, Comanda viva, 13/11/2026): o
  // cardapio, a casca e a montagem em folha (que substituiu o Quadro).
  cardapio: read("../features/novo-pedido/novo-pedido-cardapio.css"),
  casca: read("../features/novo-pedido/novo-pedido-casca.css"),
  montagem: read("../features/novo-pedido/novo-pedido-montagem.css"),
  // A comanda da direita e a moldura das folhas (Comanda viva, 13/11/2026).
  comanda: read("../features/novo-pedido/novo-pedido-comanda.css"),
};
const css = SHEETS.modal;

const rule = (sheet, selector) => {
  const at = sheet.indexOf(`\n${selector} {`);
  assert.ok(at >= 0, `sem a regra ${selector}`);
  return sheet.slice(sheet.indexOf("{", at) + 1, sheet.indexOf("}", at));
};

/** Regras com o contexto de @ de cada uma (parser minimo, sem comentarios). */
function rulesOf(sheet) {
  const text = sheet.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [];
  const keyframes = new Map();
  const stack = [];
  let buffer = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "{") {
      const head = buffer.trim();
      buffer = "";
      let depth = 1;
      let end = index + 1;
      for (; end < text.length && depth > 0; end += 1) {
        if (text[end] === "{") depth += 1;
        else if (text[end] === "}") depth -= 1;
      }
      const body = text.slice(index + 1, end - 1);
      if (head.startsWith("@keyframes")) {
        keyframes.set(head.split(/\s+/)[1], body);
        index = end - 1;
      } else if (head.startsWith("@")) {
        stack.push(head);
      } else {
        const selectors = head.split(",").map((part) => part.replace(/\s+/g, " ").trim());
        rules.push({ selectors, body, context: stack.join(" ") });
        index = end - 1;
      }
    } else if (char === "}") {
      stack.pop();
      buffer = "";
    } else {
      buffer += char;
    }
  }
  return { rules, keyframes };
}

const LITE = 'html[data-ros-power="lite"] ';

test("71: movimento reduzido e modo leve cobrem TODA animacao com movimento, transicao de transform e aperto", () => {
  for (const [name, sheet] of Object.entries(SHEETS)) {
    const { rules, keyframes } = rulesOf(sheet);
    // Uma animacao tambem pode usar o keyframe de outra folha do modal (np-fade mora na principal).
    const allFrames = new Map([...rulesOf(SHEETS.modal).keyframes, ...keyframes]);
    const moving = (frame) => /transform/.test(allFrames.get(frame) ?? "");
    const reduced = new Map();
    const lite = new Map();
    for (const { selectors, body, context } of rules) {
      for (const selector of selectors) {
        if (/prefers-reduced-motion/.test(context)) reduced.set(selector, `${reduced.get(selector) ?? ""}${body}`);
        else if (selector.startsWith(LITE)) lite.set(selector.slice(LITE.length), `${lite.get(selector.slice(LITE.length)) ?? ""}${body}`);
      }
    }
    const covered = (selector, what, check) => {
      for (const [mode, map] of [["reduzido", reduced], ["leve", lite]]) {
        assert.ok(map.has(selector), `${name}: ${selector} (${what}) fora do modo ${mode}`);
        assert.match(map.get(selector), check, `${name}: ${selector} no modo ${mode} ainda se move`);
      }
    };
    for (const { selectors, body, context } of rules) {
      if (/prefers-reduced-motion/.test(context) || selectors.some((selector) => selector.startsWith(LITE))) continue;
      const animation = body.match(/(?:^|;)\s*animation:\s*([\w-]+)/)?.[1];
      const transition = body.match(/(?:^|;)\s*transition:\s*([^;]+)/)?.[1] ?? "";
      const pressed = /(?:^|;)\s*transform:\s*(?!none)/.test(body);
      for (const selector of selectors) {
        if (animation && moving(animation)) {
          covered(selector, `anima ${animation}`, /animation-name: (np-fade|np-fuse-fade)|animation: none/);
        }
        if (/\b(transform|width)\b/.test(transition)) {
          covered(selector, "transicao com movimento", /transition-property: opacity, background-color, border-color|transition: none/);
        }
        if (pressed && /:active/.test(selector)) covered(selector, "aperto", /transform: none/);
      }
    }
    // O que entra no lugar so apaga e acende.
    for (const map of [reduced, lite]) {
      for (const body of map.values()) {
        const frame = body.match(/animation-name: ([\w-]+)/)?.[1];
        if (frame) assert.ok(!moving(frame), `${name}: ${frame} no modo reduzido/leve ainda se move`);
      }
    }
  }
  // O pavio do Desfazer nao some no leve (o padrao do Mac do dono): vira um fade de 6 s.
  assert.match(rule(css, "@keyframes np-fuse-fade"), /to \{\s*opacity: 0;/);
  assert.match(rule(css, `${LITE}.np-fuse`), /animation-name: np-fuse-fade;/);
});

test("62: o anel de foco dos campos e o da casa (como a Tela de Tudo), e a observacao tem anel", () => {
  for (const selector of [".np-input:focus", ".np-search:focus-within", ".np-note textarea:focus"]) {
    assert.match(rule(css, selector), /box-shadow: var\(--ros-focus-ring\);/, selector);
  }
  assert.doesNotMatch(css, /0 0 0 3px var\(--ros-brand-soft\)/, "o halo a mao voltou");
  assert.match(rule(SHEETS.entrega, ".np-check:has(input:focus-visible)"), /box-shadow: var\(--ros-focus-ring\);/);
  // Um anel so: o quadradinho nao ganha o anel global por dentro.
  assert.match(rule(SHEETS.entrega, ".np-check input:focus-visible"), /outline: none;\s*box-shadow: none;/);
});

test("M4 (critico): todo `small` do modal tem tamanho proprio; o 'smaller' do navegador dava 10 px", () => {
  const smalls = [];
  for (const sheet of Object.values(SHEETS)) {
    for (const { selectors, body } of rulesOf(sheet).rules) {
      for (const selector of selectors) {
        // O atalho `font: 650 0.75rem/1 ...` tambem da o tamanho (as folhas do desenho novo usam ele).
        const sized = /font-size:/.test(body) || /(?:^|[;\s])font:\s*[^;]*\d(?:\.\d+)?(?:rem|px|em)\b/.test(body);
        if (/(^|[\s>])small$/.test(selector)) smalls.push({ selector, sized });
      }
    }
  }
  const sized = smalls.filter((item) => item.sized).map((item) => item.selector);
  // Variante de contexto ou de estado herda o tamanho da regra de base
  // (".np-addrlist .np-pop-item small" de ".np-pop-item small").
  const base = (selector) => selector.replace(/\[[^\]]*\]/g, "");
  const bare = smalls.filter(
    (item) => !item.sized && !sized.some((other) => base(item.selector).endsWith(base(other))),
  );
  assert.deepEqual(bare.map((item) => item.selector), [], "small sem tamanho");
  assert.match(rule(css, ".np-cf-h small"), /font-size: var\(--ros-text-xs\);/);
});

test("M5 (critico): o 'Desfazer' da Tela de Tudo nunca espreme o topo; o icone nunca encolhe", () => {
  const tudo = read("../features/tudo/tudo.css");
  const top = read("../features/tudo/TudoTop.tsx");
  // Botoes, pilula da loja e caixa inteiros; quem cede e a busca, ate 150 px.
  assert.match(rule(tudo, ".tudo-top > .tudo-btn,\n.tudo-top > .tudo-stat,\n.tudo-store-wrap,\n.tudo-store"), /flex-shrink: 0;/);
  assert.match(rule(tudo, ".tudo-btn > svg"), /flex-shrink: 0;/);
  assert.match(rule(tudo, ".tudo-search"), /flex: 0 1 auto;[\s\S]*min-width: 150px;/);
  // O desfazer e curto, com o nome inteiro no rotulo, e so o icone (44 px)
  // na barra estreita.
  assert.match(top, /className="tudo-btn tudo-undo"[\s\S]*?aria-label=\{t\("tudo\.top\.undoDiscard"\)\}[\s\S]*?\{t\("tudo\.top\.undoShort"\)\}/);
  const narrow = tudo.slice(tudo.indexOf("@media (max-width: 1180px) {"), tudo.indexOf("@media (max-width: 900px) {"));
  assert.match(narrow, /\.tudo-undo \.tudo-btn-label \{\s*display: none;\s*\}/);
});

/** Especificidade (ids, classes/atributos/pseudo-classes, elementos) de um seletor. */
function specificity(selector) {
  const ids = (selector.match(/#[\w-]+/g) ?? []).length;
  const classes = (selector.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[\w-]+/g) ?? []).length;
  const elements = (selector.replace(/\[[^\]]+\]/g, "").match(/(^|[\s>+~])[a-z][\w-]*/gi) ?? []).length;
  return [ids, classes, elements];
}

function compareSpecificity(a, b) {
  for (let index = 0; index < 3; index += 1) if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1;
  return 0;
}

test("M5 (critico, 1024 px): o Desfazer so com o icone vence o padding do lg, e o icone nao segue o max-width do reset", () => {
  // A 1024 o Desfazer tinha 44 px mas seguia com o padding de 20 px do
  // `data-size="lg"` (especificidade maior que a da regra estreita): sobravam
  // 2 px de caixa, e o svg (que recebe `max-width: 100%` de um reset) ficava
  // com 2 px, um ponto no lugar do icone.
  const { rules } = rulesOf(read("../features/tudo/tudo.css"));
  const icon = rules.find(({ selectors, context }) => !context && selectors.includes(".tudo-btn > svg"));
  assert.ok(icon, "sem a regra do icone de botao");
  assert.match(icon.body, /max-width: none;/, "o icone de botao ainda encolhe com a caixa");
  const lgSelector = '.tudo-btn[data-size="lg"]';
  const lgIndex = rules.findIndex(({ selectors, context }) => !context && selectors.includes(lgSelector));
  assert.ok(lgIndex >= 0 && /padding: 0 20px;/.test(rules[lgIndex].body));
  const narrowIndex = rules.findIndex(
    ({ selectors, body, context }) =>
      /max-width: 1180px/.test(context) && selectors.some((one) => /\.tudo-undo$/.test(one)) && /padding: 0;/.test(body),
  );
  assert.ok(narrowIndex >= 0, "sem a regra estreita do Desfazer");
  assert.match(rules[narrowIndex].body, /width: 44px;/);
  const narrowSelector = rules[narrowIndex].selectors.find((one) => /\.tudo-undo$/.test(one));
  const verdict = compareSpecificity(specificity(narrowSelector), specificity(lgSelector));
  assert.ok(verdict > 0 || (verdict === 0 && narrowIndex > lgIndex), `${narrowSelector} perde o padding para ${lgSelector}`);
});

test("63: todo botao com `disabled` no modal tem cara de desabilitado", () => {
  const root = fileURLToPath(new URL("../features/novo-pedido/", import.meta.url));
  const files = [];
  (function walk(dir) {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else if (path.endsWith(".tsx")) files.push(path);
    }
  })(root);
  const sheets = Object.values(SHEETS).join("\n");
  const found = new Set();
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    for (const [, attributes] of source.matchAll(/<button\b((?:[^>]|=>)*?)\sdisabled=\{/g)) {
      const first = attributes.match(/className="([^" ]+)/)?.[1];
      if (!first) continue;
      found.add(first);
      assert.ok(
        sheets.includes(`.${first}:disabled`) || sheets.includes(`.${first}[aria-disabled`),
        `.${first} desabilitado parece pronto`,
      );
    }
  }
  for (const name of ["np-link", "np-recent-i"]) assert.ok(found.has(name), `${name} saiu da varredura`);
  assert.match(rule(css, '.np-link:disabled,\n.np-link[aria-disabled="true"]'), /color: var\(--ros-text-muted\);\s*text-decoration-color: transparent;/);
  assert.match(rule(SHEETS.entrega, ".np-recent-i:disabled"), /opacity: 0\.55;/);
});

test("68: a observacao cresce com o texto (a lista repagina antes) e o rodape nunca sai da tela", () => {
  const body = rule(css, ".np-note textarea");
  assert.match(body, /flex: 0 1 auto;\s*min-height: 72px;/);
  assert.match(body, /field-sizing: content;/);
  assert.doesNotMatch(body, /(?:^|\s)height:/, "altura fixa: o texto passa e rola por dentro");
  assert.doesNotMatch(body, /max-height/);
  // A caixa so cede com a coluna cheia: a lista da sacola cede antes, ate a ultima linha.
  assert.match(rule(css, ".np-note"), /flex: 0 1 auto;[\s\S]*min-height: 0;/);
  assert.match(rule(css, ".np-cart .np-lines"), /flex-shrink: 1000;\s*min-height: 49px;/);
});

test("L2-3: no celular o rodape da montagem quebra a linha e o botao encolhe por dentro", () => {
  assert.match(rule(css, '.np-modal[data-mode="phone"] .np-build-foot'), /flex-wrap: wrap;/);
  assert.match(rule(css, '.np-modal[data-mode="phone"] .np-build-foot .np-falta'), /flex: 1 1 100%;/);
  // O "Falta" numa linha so: o rodape nunca muda de altura (a divisao dos grupos conta com ele).
  assert.match(rule(css, '.np-modal[data-mode="phone"] .np-build-foot .np-falta .np-one'), /-webkit-line-clamp: 1;/);
  assert.match(rule(css, '.np-modal[data-mode="phone"] .np-build-foot #np-build-add'), /flex: 1 1 0;\s*min-width: 0;/);
  assert.match(rule(css, '.np-modal[data-mode="phone"] .np-build-foot #np-build-add[data-next] > svg'), /display: none;/);
  assert.match(rule(css, ".np-cut"), /min-width: 0;\s*overflow: hidden;\s*text-overflow: ellipsis;/);
  const builder = read("../features/novo-pedido/ui/Builder.tsx");
  assert.match(builder, /data-next=""/);
  assert.match(builder, /<span className="np-cut">\{next\.text\}<\/span>/);
});

test("L2-5: no celular a pizza e uma coluna so e Inteira | Meio a meio nunca e cortado", () => {
  assert.match(rule(css, '.np-modal[data-mode="phone"] .np-build-body.is-pizza'), /grid-template-columns: minmax\(0, 1fr\);/);
  // Como o prototipo (medido a 360 x 740: sem isso nao sobrava nenhuma linha de sabor).
  assert.match(
    rule(
      css,
      '.np-modal[data-mode="phone"] .np-disc > svg,\n.np-modal[data-mode="phone"] .np-disc .np-rule,\n.np-modal[data-mode="phone"] .np-disc .np-inote,\n.np-modal[data-mode="phone"] .np-flvgroup > .np-sec-h',
    ),
    /display: none;/,
  );
  assert.match(rule(css, '.np-modal[data-mode="phone"] .np-legend'), /flex-direction: row;/);
  assert.match(rule(css, '.np-modal[data-mode="phone"] .np-flvq,\n.np-modal[data-mode="phone"] .np-split'), /flex: 1 1 100%;/);
  // Em qualquer largura: a busca encolhe e o interruptor desce inteiro.
  assert.match(rule(css, ".np-flv-head"), /flex-wrap: wrap;/);
  assert.match(rule(css, ".np-flvq"), /min-width: 0;/);
});

test("66: o chip '+N' das categorias nao tem aria-checked e o grupo de radios so tem radios", () => {
  const catalog = read("../features/novo-pedido/ui/Catalog.tsx");
  const more = catalog.slice(catalog.indexOf('id="np-cats-more"') - 200, catalog.indexOf('id="np-cats-more"') + 400);
  assert.doesNotMatch(more, /aria-checked/);
  assert.match(more, /data-on=\{hiddenSelected \? "" : undefined\}/);
  assert.match(catalog, /<div className="np-cats-in" role="radiogroup"/);
  assert.match(rule(css, ".np-cats-in"), /display: contents;/);
  assert.match(css, /\.np-chip\[data-on\] \{/);
});

test("70: a foto de interacao de Pedidos sai com o Novo pedido aberto", () => {
  const gate = read("../../../../scripts/check-web-browser-quality.mjs");
  const orders = gate.slice(gate.indexOf('if (pathname === "/app/orders")'), gate.indexOf('if (pathname === "/app/sell")'));
  // Depois do ciclo da Mesa (que fecha com o Esc dela), o "Novo pedido" reabre
  // para a foto.
  const afterTable = orders.slice(orders.indexOf("result.checks.push(tableCheck);"));
  assert.match(afterTable, /if \(!document\.querySelector\("\.np-modal"\) && orderOpener\?\.isConnected\) \{\s*orderOpener\.click\(\);/);
  assert.match(afterTable, /return dialog && isVisible\(dialog\) \? dialog : null;/);
});

test("Mesa 59: o Esc da Entrega parte da Entrega; a Mesa tem ciclo, Esc e volta do foco proprios", () => {
  const gate = read("../../../../scripts/check-web-browser-quality.mjs");
  const orders = gate.slice(gate.indexOf('if (pathname === "/app/orders")'), gate.indexOf('if (pathname === "/app/sell")'));
  const firstEsc = orders.indexOf('key: "Escape"');
  const deliveryRecord = orders.indexOf('name: "order-delivery-step"');
  const tableClick = orders.indexOf("tableTrigger.click();");
  assert.ok(firstEsc > 0 && firstEsc < deliveryRecord && deliveryRecord < tableClick, "o Esc da Entrega vem antes da Mesa");
  assert.ok(orders.indexOf('const tableTrigger = tableDialog?.querySelector(') > deliveryRecord, "a Mesa abre no dialogo reaberto");
  assert.match(orders, /tableCheck\.closed = Boolean\(await waitFor\(\(\) => !document\.querySelector\("\.np-modal"\) \|\| null\)\);/);
  assert.match(orders, /tableCheck\.focusRestored = document\.activeElement === orderOpener/);
  assert.match(orders, /tableCheck\.transitionBodyLocked = getComputedStyle\(document\.body\)\.overflow === "hidden";/);
  assert.match(orders, /failures\.push\("order dialog on the table step does not close and restore its launcher"\)/);
});

test("Mesa 52: o portao mede a grade de verdade, o corte, as paginas e o filtro com 40 mesas", () => {
  const gate = read("../../../../scripts/check-web-browser-quality.mjs");
  const orders = gate.slice(gate.indexOf('if (pathname === "/app/orders")'), gate.indexOf('if (pathname === "/app/sell")'));
  // Sem a aba com o dono da fixture: reprova, nao pula.
  assert.match(orders, /if \(!tableCheck\.present\) \{\s*failures\.push\("order intake hides the table channel from the fixture owner"\);/);
  // A variante de 40 mesas vale DESDE O CARREGAMENTO, so em Pedidos abaixo de
  // 1366 px: a regra mora na fixture, antes do fetch dela, e a passada da Mesa
  // so le o mesmo valor. Ligar no clique da aba era tarde: o painel ja le
  // /api/tables ao abrir a rota (o selo de cobranca), e o relogio congelado
  // mantinha a lista de 8 para a aba.
  const manyRule = gate.slice(gate.indexOf("// MESAS DE SOBRA (order-table-step, revisao da Mesa 52): em Pedidos"));
  const definition = manyRule.slice(0, manyRule.indexOf("});") + 3);
  assert.match(definition, /Object\.defineProperty\(globalThis, "__restaurantOsQualityManyTables", \{/);
  assert.match(definition, /get: \(\) => globalThis\.location\.pathname === "\/app\/orders" && globalThis\.innerWidth < 1366,/);
  // No roteiro das paginas autenticadas, antes do fetch que ele troca.
  const fixtureScript = gate.slice(gate.indexOf("function authenticatedQualityFixtureScript() {"));
  const fixtureFetch = fixtureScript.indexOf("globalThis.fetch = (input, init = {}) => {");
  assert.ok(
    fixtureScript.indexOf(definition) > 0 && fixtureScript.indexOf(definition) < fixtureFetch,
    "a regra vem antes do fetch da fixture",
  );
  assert.match(orders, /const manyTables = globalThis\.__restaurantOsQualityManyTables === true;/);
  // O contexto do pedido manual vem da fixture: sem ele a faixa "Sem contato"
  // entrava segundos depois de abrir e mexia na grade no meio das medidas.
  assert.match(gate, /"\/api\/orders\/intake-context": \{ features: \[\], store: null, prepMinutes: null, brands: \[\] \},/);
  assert.doesNotMatch(orders, /__restaurantOsQualityManyTables = /, "a passada nao liga a variante tarde");
  for (const field of [
    "gridVisible", "alerts", "focusOnGrid", "stablePage", "tilesClipped", "boxOverflow", "sideContained",
    "lowContrast", "pagesOk", "filterOk", "filterEscClears", "gridStableOnPick", "cardContained", "cardOverflow",
  ]) {
    assert.match(orders, new RegExp(`tableCheck\\.${field}`), field);
  }
  // A variante e inerte, da pagina (nao do sessionStorage) e so de GET /api/tables;
  // a fixture compartilhada das mesas continua com 8.
  const variant = gate
    .slice(
      gate.indexOf("// MESAS DE SOBRA (order-table-step, revisao da Mesa 52). So em Pedidos"),
      gate.indexOf("const value = activeFixtures[url.pathname];"),
    )
    .replace(/^\s*\/\/.*$/gm, "");
  assert.ok(variant.length > 100, "o trecho da resposta mudou de lugar");
  // O rascunho em espera da mesa escolhida sai antes da foto: senao vazava para
  // o caso seguinte de Pedidos ("Retomar" a mais, so em alguns tamanhos).
  const afterTable = orders.slice(orders.indexOf("result.checks.push(tableCheck);"));
  assert.ok(
    afterTable.indexOf('key.startsWith("mawall:novo-pedido:v1:")') > 0 &&
      afterTable.indexOf('key.startsWith("mawall:novo-pedido:v1:")') < afterTable.indexOf("orderOpener.click();"),
    "a limpeza do rascunho em espera saiu de antes da foto",
  );
  assert.match(variant, /globalThis\.__restaurantOsQualityManyTables === true/);
  assert.match(variant, /url\.pathname === "\/api\/tables"/);
  assert.doesNotMatch(variant, /sessionStorage/);
  assert.doesNotMatch(variant, /`|\$\{/, "o trecho vive dentro de um modelo de texto");
  const shared = gate.slice(gate.indexOf("const operationalTables = ["), gate.indexOf("].map(([id, code, status, currentSessionId], index) => ({"));
  assert.equal((shared.match(/\["quality-table-\d+"/g) ?? []).length, 8);
});

test("40: a marca sem produto diz 'Nenhum produto' (pt conta 0 como singular)", async () => {
  const require = createRequire(import.meta.url);
  const i18next = require("i18next");
  const ptBR = loadComponent("i18n/locales/parts/pt-BR.novoPedido.ts").default;
  const enUS = loadComponent("i18n/locales/parts/en-US.novoPedido.ts").default;
  const instance = i18next.createInstance();
  await instance.init({
    lng: "pt-BR",
    fallbackLng: false,
    resources: { "pt-BR": { translation: ptBR }, "en-US": { translation: enUS } },
    interpolation: { escapeValue: false },
  });
  assert.equal(instance.t("novoPedido.brand.products", { count: 0 }), "Nenhum produto");
  assert.equal(instance.t("novoPedido.brand.products", { count: 1 }), "1 produto");
  assert.equal(instance.t("novoPedido.brand.products", { count: 3 }), "3 produtos");
  assert.equal(instance.t("novoPedido.brand.products", { count: 0, lng: "en-US" }), "No products");
});

test("critico A, B2: 'Cobra o sabor mais caro' na sacola e no Conferir alinha a esquerda, como as outras notas do item", () => {
  const note = rule(css, ".np-ch.np-rule");
  assert.match(note, /text-align: left;/);
  assert.match(note, /font-weight: 650;/);
  // O `.np-rule` da montagem continua centralizado (a regra embaixo do disco).
  assert.match(rule(css, ".np-rule"), /text-align: center;/);
});

test("critico A, B5: ate 1300 px (1024 e 1280) o chip de tamanho da pizza e justo, e os sabores ganham a linha", () => {
  const block = css.slice(css.indexOf("/* Largo ate 1300 px (1024 e 1280): o chip de tamanho mais justo"));
  const media = block.slice(block.indexOf("@media (max-width: 1300px) {"), block.indexOf("\n}\n") + 2);
  assert.ok(media.startsWith("@media (max-width: 1300px) {"), "a regra da pizza saiu de lugar");
  assert.match(media, /\.np-modal\[data-mode="wide"\] \.np-pz \.np-pzsize \{\s*column-gap: 4px;/);
  assert.match(media, /\.np-modal\[data-mode="wide"\] \.np-pzsize \.np-opts \{\s*gap: 4px;/);
  assert.match(media, /\.np-modal\[data-mode="wide"\] \.np-pzsize \.np-chip \{\s*padding: 0 7px;/);
  // O chip continua com o alvo de 44 de altura.
  assert.doesNotMatch(media, /min-height|height:/);
});
