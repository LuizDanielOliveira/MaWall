import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildRunReceiptModel,
  historyRowOf,
  isPendingState,
} from "../components/delivery/run-receipt/run-receipt-model.ts";
import ptBRRunReceipt from "../i18n/locales/parts/pt-BR.runReceipt.ts";
import enUSRunReceipt from "../i18n/locales/parts/en-US.runReceipt.ts";
import ptBRDelivery from "../i18n/locales/parts/pt-BR.delivery.ts";
import enUSDelivery from "../i18n/locales/parts/en-US.delivery.ts";
import {
  custody,
  historyItem,
  revision,
  staffReceipt,
} from "./testing/run-receipt-fixtures.mjs";

/*
 * O RECIBO CANONICO DA CORRIDA NA TELA (Entregas V3 6.3/6.4) — o que nao
 * precisa de DOM: o modelo puro (regras de texto FIN04/FIN05/FIN07, sem
 * aritmetica), o catalogo `runReceipt` nos dois idiomas e a FRONTEIRA LAZY:
 * nada do recibo pode entrar no fecho estatico da rota de entregas (que
 * encosta no teto de 400 KiB) nem no do caixa.
 */

const SRC = fileURLToPath(new URL("..", import.meta.url));
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const rel = (file) => `src/${relative(SRC, file).split(sep).join("/")}`;

const RUN_FINANCIAL_STATES = [
  "NOT_COLLECTED",
  "PENDING_REGISTER_CLOSED",
  "PENDING_NOT_RECEIVED",
  "PENDING_OTHER",
  "SETTLED",
  "SETTLED_NOTHING_TO_RECEIVE",
  "CLOSED_BY_STOP_SETTLEMENT",
];

function keyPaths(node, prefix = "") {
  if (typeof node !== "object" || node === null) return [prefix];
  return Object.keys(node).flatMap((key) =>
    keyPaths(node[key], prefix ? `${prefix}.${key}` : key),
  );
}

/** O texto que a tela desenharia, pelo catalogo pt-BR real (sem i18next). */
function render(value, catalog = ptBRRunReceipt) {
  if ("raw" in value) return value.raw;
  const path = value.key.split(".");
  let node = catalog;
  const params = value.params ?? {};
  const count = typeof params.count === "number" ? params.count : null;
  for (const [index, segment] of path.entries()) {
    const last = index === path.length - 1;
    if (last && count !== null && node[`${segment}_${count === 1 ? "one" : "other"}`]) {
      node = node[`${segment}_${count === 1 ? "one" : "other"}`];
    } else {
      node = node?.[segment];
    }
  }
  assert.equal(typeof node, "string", `chave sem texto: ${value.key}`);
  return node.replace(/\{\{(\w+)\}\}/g, (_, name) => {
    const param = params[name];
    if (param === undefined) return `{{${name}}}`;
    if (typeof param !== "object") return String(param);
    if ("money" in param) return `R$ ${(param.money / 100).toFixed(2).replace(".", ",")}`;
    if ("time" in param) return param.time;
    return render(param.text, catalog);
  });
}
const valueText = (value) =>
  value.kind === "money"
    ? `R$ ${(value.cents / 100).toFixed(2).replace(".", ",")}`
    : value.kind === "time"
      ? value.at
      : render(value.text);
const rowText = (row) =>
  [render(row.label), valueText(row.value), row.note ? render(row.note) : ""]
    .join(" ")
    .trim();
function modelText(model) {
  return [
    render(model.header.stateText),
    ...model.sections.flatMap((section) => [
      render(section.title),
      ...section.rows.map(rowText),
    ]),
    ...model.revisions.flatMap((entry) => [
      render(entry.badge),
      render(entry.kind),
      render(entry.settlement),
      ...entry.facts.map(rowText),
    ]),
    render(model.remuneration.title),
    render(model.remuneration.tag),
    ...model.remuneration.rows.map(rowText),
  ].join(" | ");
}

const RUN = "run_01HMODEL00001";
const RECEIPT = "rcpt_0000MODEL01";

test("FIN04: sem especie a contagem e FRASE — nunca 'Contado R$ 0,00'", () => {
  const nothing = custody({
    expectedCashCents: 0,
    cashSalesCents: 0,
    changeFundCents: null,
    changeFundReturnedCents: null,
    count: {
      kind: "NOT_APPLICABLE",
      countedCashCents: null,
      differenceCents: null,
      reason: null,
      hasReason: false,
      fromSeq: 1,
      fromReceiptId: RECEIPT,
    },
  });
  const projection = staffReceipt({
    runId: RUN,
    receiptId: RECEIPT,
    settled: true,
    revisions: [revision(RECEIPT, 1, { settlement: "SETTLED", pendingReason: null, custody: nothing })],
    state: {
      financial: "SETTLED_NOTHING_TO_RECEIVE",
      settlement: "SETTLED",
      pendingReason: null,
    },
  });
  projection.current = { ...projection.current, custody: nothing };
  const text = modelText(buildRunReceiptModel(projection));
  assert.match(text, /Nada a receber na porta/);
  assert.match(text, /Contagem nada em espécie para contar/);
  assert.doesNotMatch(text, /Contado R\$ 0,00/);
  // Contagem ZERO digitada contra um esperado: "nenhum dinheiro", nao R$ 0,00.
  const zero = staffReceipt({ runId: RUN, receiptId: RECEIPT });
  zero.current = {
    ...zero.current,
    custody: custody({
      count: {
        kind: "COUNTED",
        countedCashCents: 0,
        differenceCents: -10000,
        reason: "nao trouxe",
        hasReason: true,
        fromSeq: 1,
        fromReceiptId: RECEIPT,
      },
    }),
  };
  const zeroText = modelText(buildRunReceiptModel(zero));
  assert.match(zeroText, /Contado nenhum dinheiro em espécie/);
  assert.match(zeroText, /Diferença R\$ -100,00/);
  assert.doesNotMatch(zeroText, /Contado R\$ 0,00/);
  // O historico segue a mesma regra.
  const row = historyRowOf(
    historyItem({ runId: RUN, receiptId: RECEIPT, countedCashCents: null, differenceCents: null }),
  );
  assert.match(row.facts.map(rowText).join(" | "), /Contagem nada em espécie para contar/);
});

test("FIN05: corrida pendente nunca e 'acertada', 'encerrada' ou 'paga' — em nenhum estado pendente", () => {
  for (const state of RUN_FINANCIAL_STATES.filter(isPendingState)) {
    const projection = staffReceipt({ runId: RUN, receiptId: RECEIPT });
    projection.state = {
      financial: state,
      settlement: "PENDING",
      pendingReason:
        state === "PENDING_NOT_RECEIVED"
          ? "STOP_NOT_RECEIVED"
          : state === "PENDING_OTHER"
            ? "DOOR_PAYMENT_DISPUTED"
            : "CASH_REGISTER_CLOSED",
    };
    const model = buildRunReceiptModel(projection);
    assert.equal(model.header.tone, "pending", state);
    const text = modelText(model);
    assert.match(render(model.header.stateText), /acerto pendente/, state);
    for (const banned of [/Encerrada/i, /\bpag[ao]\b/i, /SETTLED/, /acertada/i, /Dinheiro acertado/]) {
      assert.doesNotMatch(text, banned, `${state}: ${banned}`);
    }
    // O motivo desconhecido aparece como codigo, nunca some.
    if (state === "PENDING_OTHER") assert.match(text, /motivo DOOR_PAYMENT_DISPUTED/);
  }
});

test("FIN07: a remuneracao e bloco IRMAO — 'calculada · nao descontada do dinheiro da loja', nunca 'paga'", () => {
  const model = buildRunReceiptModel(staffReceipt({ runId: RUN, receiptId: RECEIPT }));
  assert.equal(render(model.remuneration.tag), "calculada · não descontada do dinheiro da loja");
  const earnings = model.remuneration.rows.map(rowText).join(" | ");
  assert.doesNotMatch(earnings, /\bpag[ao]s?\b|transferid/i);
  assert.match(earnings, /Repasse não registrado no sistema/);
  assert.equal(
    model.sections.some((section) => section.rows.some((row) => row.id.startsWith("remuneration"))),
    false,
    "nenhuma linha da remuneracao mora numa secao do dinheiro da loja",
  );
});

test("o modelo nao faz aritmetica de dinheiro — so copia o que o servidor mandou", () => {
  const stripped = (source) =>
    source
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "")
      .replace(/`(?:\\.|[^`\\])*`/g, "``")
      .replace(/"(?:\\.|[^"\\])*"/g, '""')
      .replace(/'(?:\\.|[^'\\])*'/g, "''");
  const money = /\b\w*[Cc]ents\b/;
  for (const file of [
    "../components/delivery/run-receipt/run-receipt-model.ts",
    "../components/delivery/run-receipt/run-receipt-text.ts",
    "../components/delivery/run-receipt/RunReceiptView.tsx",
    "../components/delivery/run-receipt/RunHistoryList.tsx",
    "../components/delivery/run-receipt/RunHistoryRow.tsx",
    "../components/delivery/run-receipt/CashDeliveryRuns.tsx",
    // 6.5: a correcao manda o valor digitado; a diferenca e do servidor.
    "../components/delivery/run-receipt/RunCountCorrection.tsx",
    "../components/delivery/run-receipt/run-receipt-correction.ts",
  ]) {
    if (!existsSync(new URL(file, import.meta.url))) continue;
    const code = stripped(read(file));
    const offenders = code
      .split("\n")
      .filter((line) => money.test(line))
      .filter((line) =>
        /\w*[Cc]ents\b\s*[-+*/%]|[-+*/%]=?\s*[\w.?]*[Cc]ents\b|Math\.\w+\([^)]*[Cc]ents/.test(line),
      );
    assert.deepEqual(offenders, [], `${file}: aritmetica sobre dinheiro`);
  }
});

test("o catalogo runReceipt existe nos dois idiomas com as mesmas chaves, com rotulo para cada codigo do servidor", () => {
  const ptKeys = keyPaths(ptBRRunReceipt).sort();
  assert.ok(ptKeys.length > 120, `parte runReceipt pt-BR com ${ptKeys.length} chaves`);
  assert.deepEqual(keyPaths(enUSRunReceipt).sort(), ptKeys);
  assert.deepEqual(Object.keys(ptBRRunReceipt), ["runReceipt"]);
  for (const [name, part] of [
    ["pt-BR", ptBRRunReceipt.runReceipt],
    ["en-US", enUSRunReceipt.runReceipt],
  ]) {
    for (const state of RUN_FINANCIAL_STATES) {
      assert.equal(typeof part.state[state], "string", `${name}: state.${state}`);
    }
    for (const reason of ["CASH_REGISTER_CLOSED", "STOP_NOT_RECEIVED", "other"]) {
      assert.equal(typeof part.reason[reason], "string", `${name}: reason.${reason}`);
    }
    for (const kind of ["CONFIRMED_EXPECTED", "COUNTED", "NOT_APPLICABLE", "CARRIED", "CORRECTED", "NONE"]) {
      assert.equal(typeof part.countKind[kind], "string", `${name}: countKind.${kind}`);
    }
    for (const kind of ["COLLECT", "SETTLEMENT", "STOP_SETTLEMENT", "STOP_CLOSURE", "COUNT_CORRECTION"]) {
      assert.equal(typeof part.revisions.kind[kind], "string", `${name}: revisions.kind.${kind}`);
    }
    for (const stateName of ["ESTIMATED", "CALCULATED", "PARTIAL", "UNAVAILABLE", "NOT_APPLICABLE"]) {
      assert.equal(typeof part.remuneration.state[stateName], "string", `${name}: remuneration.state.${stateName}`);
    }
  }
  // FIN05 no catalogo: nenhum rotulo de estado pendente diz acertada/paga.
  for (const state of RUN_FINANCIAL_STATES.filter(isPendingState)) {
    assert.doesNotMatch(ptBRRunReceipt.runReceipt.state[state], /acertad|encerrad|\bpag[ao]\b/i);
  }
  assert.doesNotMatch(JSON.stringify(ptBRRunReceipt.runReceipt.remuneration), /\bpag[ao]s?\b/i);
});

test("as chaves do recibo sairam da parte delivery; ficam 'Ver recibo' e o botao do historico", () => {
  for (const [name, part] of [
    ["pt-BR", ptBRDelivery],
    ["en-US", enUSDelivery],
  ]) {
    assert.deepEqual(Object.keys(part.delivery.run.receipt), ["view"], name);
    assert.equal(typeof part.delivery.run.history, "string", name);
  }
});

test("a parte runReceipt e registrada e chega com o chunk que a le", () => {
  const index = read("../i18n/index.ts");
  assert.match(index, /^  "runReceipt",$/m, "runReceipt fora de LOCALE_PARTS");
  for (const locale of ["pt-BR", "en-US"]) {
    assert.ok(
      index.includes(`runReceipt: () => import("./locales/parts/${locale}.runReceipt")`),
      `loader ${locale}.runReceipt`,
    );
  }
  const routes = read("../components/delivery/RoutesDeliveries.tsx");
  // Desde o 5.6 o inspetor traz tambem a parte do replanejamento
  // (`deliveryRun`), e desde o 4.8 a das ocorrencias (`deliveryIncident`):
  // as tres chegam com o chunk.
  assert.match(
    routes,
    /const RunInspector = retryableLazyComponent\(\s*withLocalePart\(\["runReceipt", "deliveryRun", "deliveryIncident"\], \(\) =>\s*import\("\.\/RunInspector"\)/,
  );
  const inspector = read("../components/delivery/RunInspector.tsx");
  assert.match(inspector, /import\("\.\/run-receipt\/RunReceiptView"\)/);
  assert.match(inspector, /import\("\.\/run-receipt\/RunHistoryList"\)/);
  // O caixa (6.4) tambem: o painel das corridas chega com a parte.
  const cash = read("../components/cash/CashCenter.tsx");
  assert.match(
    cash,
    /withLocalePart\(\s*"runReceipt",\s*\(\) => import\("\.\.\/delivery\/run-receipt\/CashDeliveryRuns"\)/,
  );
  assert.match(cash, /releaseCapabilityQueryPolicy\(featureFlags, "DELIVERY_ENABLED"\) === "mount"/);
});

/*
 * A FRONTEIRA LAZY, NA FONTE. O fecho dos imports ESTATICOS a partir do que
 * `/app/delivery` e `/app/cash` baixam na abertura (o bootstrap, o painel e o
 * modulo da secao) nao pode alcancar o recibo, o historico nem a parte do
 * catalogo deles. O mesmo e cobrado no build por
 * `scripts/check-web-bundle-budget.mjs` (pelos nomes dos chunks).
 */
const LAZY_ONLY = [
  "src/components/delivery/run-receipt/RunReceiptView.tsx",
  "src/components/delivery/run-receipt/RunHistoryList.tsx",
  "src/components/delivery/run-receipt/RunHistoryRow.tsx",
  "src/components/delivery/run-receipt/CashDeliveryRuns.tsx",
  "src/components/delivery/run-receipt/run-receipt-model.ts",
  "src/components/delivery/run-receipt/run-receipt-api.ts",
  "src/components/delivery/run-receipt/run-receipt-text.ts",
  // 6.5: "Corrigir contagem" chega com o recibo, nunca na abertura da rota.
  "src/components/delivery/run-receipt/RunCountCorrection.tsx",
  "src/components/delivery/run-receipt/run-receipt-correction.ts",
  "src/i18n/locales/parts/pt-BR.runReceipt.ts",
  "src/i18n/locales/parts/en-US.runReceipt.ts",
];

function resolveModule(from, spec) {
  const base = resolve(dirname(from), spec);
  return (
    [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}/index.ts`, `${base}/index.tsx`].find(
      (candidate) =>
        /\.(tsx?|js)$/.test(candidate) && existsSync(candidate) && statSync(candidate).isFile(),
    ) ?? null
  );
}

function staticClosure(roots) {
  const reached = new Set();
  const pending = roots.map((root) => fileURLToPath(new URL(root, import.meta.url)));
  while (pending.length > 0) {
    const file = pending.pop();
    if (reached.has(file)) continue;
    reached.add(file);
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(
      /^(?:import|export)\s+(type\s+)?(?:[^;'"]*?\s+from\s+)?["'](\.[^"']+)["'];/gm,
    )) {
      if (match[1]) continue;
      const target = resolveModule(file, match[2]);
      if (target) pending.push(target);
    }
  }
  return new Set([...reached].map(rel));
}

test("nada do recibo no fecho estatico de /app/delivery nem de /app/cash", () => {
  for (const [route, section] of [
    ["delivery", "../components/delivery/RoutesDeliveries.tsx"],
    ["cash", "../components/cash/CashCenter.tsx"],
  ]) {
    const closure = staticClosure(["../main.tsx", "../pages/OperationalDashboard.tsx", section]);
    assert.ok(closure.has(rel(fileURLToPath(new URL(section, import.meta.url)))), `${route}: raiz`);
    assert.ok(closure.size > 50, `${route}: o fecho deve seguir os imports (${closure.size})`);
    const leaked = LAZY_ONLY.filter((file) => closure.has(file));
    assert.deepEqual(leaked, [], `${route}: o recibo vazou para a abertura da rota`);
  }
  // E a propria prova nao olha para o nada: o inspetor (sob demanda) alcanca.
  const inspector = staticClosure(["../components/delivery/run-receipt/RunReceiptView.tsx"]);
  assert.ok(inspector.has("src/components/delivery/run-receipt/run-receipt-model.ts"));
  // O formulario da correcao viaja no MESMO chunk do recibo (6.5).
  assert.ok(inspector.has("src/components/delivery/run-receipt/RunCountCorrection.tsx"));
  assert.ok(inspector.has("src/components/delivery/run-receipt/run-receipt-correction.ts"));
});

test("o limite do orcamento da rota continua cobrado pelos nomes dos chunks no build", () => {
  const budget = read("../../../../scripts/check-web-bundle-budget.mjs");
  assert.match(budget, /LAZY_RUN_RECEIPT_CHUNKS/);
  assert.match(budget, /"RunReceiptView-"/);
  assert.match(budget, /"RunHistoryList-"/);
  assert.match(budget, /"CashDeliveryRuns-"/);
});
