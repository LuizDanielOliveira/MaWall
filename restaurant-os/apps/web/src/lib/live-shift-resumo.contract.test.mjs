import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const details = read("../components/layout/LiveShiftDetails.tsx");
const chip = read("../components/layout/LiveShiftChip.tsx");
const css = read("../components/layout/live-shift-chip.css");

test("secao so com turno aberto e valor sem persistencia", () => {
  assert.match(details, /const shiftOpen = hasOpenShift && Boolean\(shiftOpenedAt\);/);
  assert.match(details, /const totals = shiftOpen \?/);
  assert.match(details, /\{totals && \(/);
  assert.match(details, /useState\(false\)/);
  assert.doesNotMatch(details, /localStorage|sessionStorage|indexedDB/i);
  assert.match(details, /aria-pressed=\{showValues\}/);
});

test("busca por canal: chave, from da abertura, 30 s e desligada sem permissao", () => {
  assert.match(details, /queryKey: \["orders", "summary", "shift", shiftOpenedAt\]/);
  assert.match(details, /api\.ordersSummary\(sessionToken as string, \{ from: shiftOpenedAt as string \}\)/);
  assert.match(details, /staleTime: 30_000/);
  assert.match(details, /enabled: Boolean\(sessionToken && mayViewOrders && shiftOpen\)/);
  // O chip nao repassa nada: o detalhe le a sessao e os totais do turno sozinho,
  // pela mesma chave do chip (o retrato ja esta em cache).
  assert.match(details, /const sessionToken = token \?\? auth\.token;/);
  assert.match(details, /queryKey: \["shift-current"\],\n\s+queryFn: \(\) => api\.shiftCurrent\(sessionToken as string\),/);
  assert.doesNotMatch(chip, /shiftSummary/);
  // A permissao e lida dentro do detalhe (que so chega por import()), nunca
  // repassada pelo chip nem pelo painel: la, cada byte pesa em toda rota.
  assert.match(details, /const mayViewOrders = canViewOrders \?\? can\("order\.view"\);/);
  assert.doesNotMatch(chip, /canViewOrders/);
  // O detalhe continua preguicoso: o chip nao importa nada dele de forma estatica.
  assert.doesNotMatch(chip, /^import[^;]*from "\.\/LiveShiftDetails"/m);
  assert.doesNotMatch(chip, /^import[^;]*live-shift-resumo/m);
  assert.doesNotMatch(chip, /ordersSummary/);
});

test("css: barra por scaleX com tokens, sem width/opacity animados, guarda de movimento", () => {
  const block = (selector) => {
    const start = css.indexOf(`${selector} {`);
    assert.ok(start >= 0, `falta ${selector}`);
    return css.slice(start, css.indexOf("}", start));
  };
  assert.match(block(".lsc-bar"), /height: 6px;/);
  assert.match(block(".lsc-bar"), /background: var\(--ros-surface-soft\);/);
  assert.match(block(".lsc-bar-fill"), /background: var\(--ros-brand\);/);
  assert.match(css, /@keyframes lsc-bar-grow \{\s*from \{\s*transform: scaleX\(0\);\s*\}\s*\}/);
  assert.match(block(".lsc-reveal"), /min-height: 40px;/);
  assert.match(css, /@media \(max-width: 900px\) \{\s*\.lsc-reveal \{\s*min-height: 44px;/);
  assert.match(block(".lsc-reveal:focus-visible"), /outline: none;\s*box-shadow: var\(--ros-focus-ring\);/);
  assert.match(block(".lsc-num"), /font-variant-numeric: tabular-nums;/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{[^}]*\.lsc-bar-fill,/);
  const novo = css.slice(css.indexOf("/* ---- Pedidos do turno"), css.indexOf("/* ---- Ações"));
  assert.doesNotMatch(novo, /#[0-9a-f]{3,8}\b|rgba?\(|gradient/i);
  assert.doesNotMatch(novo, /transition:[^;]*(width|opacity)/);
});

const KEYS = [
  "sectionOrders",
  "ordersLine",
  "ordersCount_one",
  "ordersCount_other",
  "cancelledCount_one",
  "cancelledCount_other",
  "channelIfood",
  "channelPublicLink",
  "channelInternal",
  "channelNinetynine",
  "salesLabel",
  "valuesHidden",
  "valuesHiddenAria",
  "showValues",
  "hideValues",
  "averageTicket",
  "paymentPix",
  "paymentCredit",
  "paymentDebit",
  "paymentCash",
];

test("chaves novas existem nos dois idiomas, com texto", () => {
  // O texto do resumo mora numa parte propria, que so chega com o painel do
  // turno (`live-shift-locale.ts`): no catalogo principal pesaria em TODA rota,
  // e a de Configuracoes mora a centesimos do teto de bytes.
  const pt = loadComponent("i18n/locales/parts/pt-BR.shiftSummary.ts").default.shiftSummary;
  const en = loadComponent("i18n/locales/parts/en-US.shiftSummary.ts").default.shiftSummary;
  assert.deepEqual(Object.keys(en).sort(), Object.keys(pt).sort());
  for (const key of KEYS) {
    assert.equal(typeof pt[key], "string", `pt-BR sem shiftSummary.${key}`);
    assert.equal(typeof en[key], "string", `en-US sem shiftSummary.${key}`);
    assert.ok(pt[key].length > 0 && en[key].length > 0, key);
  }
  for (const locale of ["pt-BR", "en-US"]) {
    const main = loadComponent(`i18n/locales/${locale}.ts`).default.shell.live;
    for (const key of KEYS) assert.equal(main[key], undefined, `${locale}: ${key} voltou ao catalogo principal`);
  }
  assert.match(details, /^import "\.\/live-shift-locale";/);
  assert.equal(pt.sectionOrders, "Pedidos do turno");
  assert.equal(pt.ordersCount_one, "{{count}} pedido");
  assert.equal(pt.ordersCount_other, "{{count}} pedidos");
  assert.equal(pt.cancelledCount_other, "{{count}} cancelados");
  assert.equal(pt.channelInternal, "Balcão e mesa");
  assert.equal(pt.showValues, "Mostrar valores");
  assert.equal(pt.hideValues, "Esconder");
  assert.equal(pt.averageTicket, "Ticket médio");
  // Toda chave shiftSummary.* citada no detalhe existe nos dois idiomas.
  const cited = [...details.matchAll(/t\("shiftSummary\.(\w+)"/g)];
  assert.ok(cited.length >= 15, `so ${cited.length} chaves citadas`);
  for (const [, key] of cited) {
    const plural = key === "ordersCount" || key === "cancelledCount";
    const probe = plural ? `${key}_other` : key;
    assert.ok(probe in pt && probe in en, `shiftSummary.${key} sem texto`);
  }
});
