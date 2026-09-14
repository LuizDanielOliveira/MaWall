import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const { JSDOM } = require("jsdom");
const ts = require("typescript");
const source = readFileSync(
  new URL("../../../../scripts/check-web-browser-quality.mjs", import.meta.url),
  "utf8",
);
const journeySource = readFileSync(
  new URL("../../../../scripts/check-web-journey-smoke.mjs", import.meta.url),
  "utf8",
);

function findNode(text, predicate) {
  const file = ts.createSourceFile(
    "probe.mjs",
    text,
    ts.ScriptTarget.Latest,
    true,
  );
  let found;
  const visit = (node) => {
    if (predicate(node)) found = node;
    if (!found) ts.forEachChild(node, visit);
  };
  visit(file);
  assert.ok(found, "a sonda real precisa existir");
  return found;
}

function interaction(path) {
  return findNode(
    source,
    (node) =>
      ts.isIfStatement(node) &&
      node.expression.getText() === `pathname === ${JSON.stringify(path)}`,
  ).thenStatement.getText();
}

// Execute the real probe, including its failure assertions. The DOM and HTTP
// effects below are probe fixtures, not claims of browser or backend coverage.
async function runProbe(path, html, setup) {
  const dom = new JSDOM(html, { url: `http://localhost${path}` });
  const { window } = dom;
  const { document } = window;
  const requests = [];
  const isVisible = (element) => {
    if (!(element instanceof window.HTMLElement)) return false;
    for (
      let parent = element.parentElement;
      parent;
      parent = parent.parentElement
    ) {
      if (parent instanceof window.HTMLDetailsElement && !parent.open) {
        if (!parent.querySelector(":scope > summary")?.contains(element))
          return false;
      }
    }
    return true;
  };
  setup({ window, document, requests });
  const context = vm.createContext({
    document,
    window,
    HTMLElement: window.HTMLElement,
    HTMLButtonElement: window.HTMLButtonElement,
    HTMLDetailsElement: window.HTMLDetailsElement,
    __waiterQuality: { requests },
    result: { checks: [] },
    failures: [],
    isVisible,
    settle: async () => {},
    waitFor: async (predicate) => predicate(),
  });
  try {
    await vm.runInContext(`(async () => ${interaction(path)})()`, context);
    return JSON.parse(
      JSON.stringify({
        failures: context.failures,
        check: context.result.checks[0],
        requests,
      }),
    );
  } finally {
    window.close();
  }
}

const orderPath = "/waiter/tables/quality-waiter-table-3/order";
function orderProbe(options = {}) {
  return runProbe(
    orderPath,
    `
    <details class="wt-cart-review" ${options.initiallyOpen ? "open" : ""}>
      <summary>Revisar</summary><div class="wt-cart-item">Risoto</div>
    </details>
    <button class="wt-product">Risoto</button><button class="wt-product">Água</button>
    <div class="wt-cartbar"><button class="wt-cartbar-info">Revisar</button>
      <button class="wt-btn-primary">Enviar</button></div>
  `,
    ({ document, requests }) => {
      const panel = document.querySelector("details");
      if (options.brokenSummary)
        panel.querySelector("summary").onclick = (event) =>
          event.preventDefault();
      document.querySelectorAll(".wt-product")[1].onclick = () => {
        if (!options.missingAddRequest)
          requests.push({
            method: "POST",
            path: "/api/orders/draft/items",
            status: 201,
            ok: true,
          });
        if (!options.missingAddedItem) {
          const item = document.createElement("div");
          item.className = "wt-cart-item";
          item.textContent = "Água";
          panel.append(item);
        }
        if (options.autoExpand) panel.open = true;
      };
      document.querySelector(".wt-cartbar-info").onclick = () => {
        if (!options.brokenReviewButton) panel.open = true;
      };
      document.querySelector(".wt-btn-primary").onclick = () => {
        if (!options.missingSendRequest) {
          for (
            let index = 0;
            index < (options.duplicateSend ? 2 : 1);
            index++
          ) {
            requests.push({
              method: "PATCH",
              path: "/api/orders/draft/send",
              status: 200,
              ok: true,
            });
          }
        }
        const receipt = document.createElement("div");
        receipt.className = "wt-order-receipt is-sent";
        receipt.textContent = "Enviado";
        document.body.append(receipt);
      };
    },
  );
}

test("sonda real abre/recolhe revisão, mantém adição fechada e envia exatamente uma vez", async () => {
  const result = await orderProbe();
  assert.deepEqual(result.failures, []);
  for (const key of [
    "cartInitiallyClosed",
    "cartOpenedBySummary",
    "cartCollapsedBeforeAdd",
    "cartStayedCollapsedAfterAdd",
    "cartOpenedByBar",
  ]) {
    assert.equal(result.check[key], true, key);
  }
  assert.equal(result.check.initialCartItems, 1);
  assert.equal(result.check.cartItemsAfterAdd, 2);
  assert.deepEqual(
    result.requests.map(({ method, path }) => `${method} ${path}`),
    ["POST /api/orders/draft/items", "PATCH /api/orders/draft/send"],
  );
  assert.equal(result.check.sentReceiptVisible, true);
  assert.equal(result.check.sendCount, 1);
});

for (const [option, expectedFailure] of [
  ["initiallyOpen", "summary"],
  ["brokenSummary", "summary"],
  ["autoExpand", "automatically"],
  ["brokenReviewButton", "cart bar"],
  ["missingAddedItem", "added product"],
  ["missingAddRequest", "product interaction"],
  ["missingSendRequest", "send interaction"],
  ["duplicateSend", "2 send requests"],
]) {
  test(`sonda reprova ${option} sem aceitar só uma mudança visual`, async () => {
    const result = await orderProbe({ [option]: true });
    assert.ok(
      result.failures.some((failure) => failure.includes(expectedFailure)),
      JSON.stringify(result),
    );
  });
}

function detailProbe(options = {}) {
  return runProbe(
    "/waiter/tables/quality-waiter-table-5",
    `
    <section class="wt-now-action"><button class="wt-primary-cta">Entregar</button></section>
    <details class="wt-timeline-panel"><summary>Histórico</summary>
      ${Array.from({ length: options.missingStep ? 5 : 6 }, () => '<div class="wt-timeline-row">Etapa</div>').join("")}
    </details>
    <details class="wt-secondary-actions"><summary>Mais ações</summary><button>Conta</button></details>
  `,
    ({ document, requests }) => {
      if (options.brokenSummary)
        document.querySelector(".wt-timeline-panel summary").onclick = (
          event,
        ) => event.preventDefault();
      document.querySelector(".wt-primary-cta").onclick = () => {
        if (!options.missingDelivery)
          requests.push({
            method: "PATCH",
            path: "/api/table-sessions/quality-waiter-session-5/tickets/quality-waiter-ticket-5/deliver",
            status: 200,
            ok: true,
          });
        const toast = document.createElement("div");
        toast.className = "wt-toast-info";
        toast.setAttribute("role", "status");
        toast.textContent = "Entregue";
        document.body.append(toast);
      };
    },
  );
}

test("sonda real abre histórico naturalmente e ainda exige entrega e seis marcos", async () => {
  const result = await detailProbe();
  assert.deepEqual(result.failures, []);
  assert.equal(result.check.timelineInitiallyClosed, true);
  assert.equal(result.check.timelineOpened, true);
  assert.equal(result.check.timelineSteps, 6);
  assert.equal(result.check.secondaryOpened, true);
  assert.equal(result.check.actionSucceeded, true);
});

for (const [option, expectedFailure] of [
  ["brokenSummary", "summary"],
  ["missingStep", "instead of 6"],
  ["missingDelivery", "did not complete successfully"],
]) {
  test(`histórico não mascara ${option}`, async () => {
    const result = await detailProbe({ [option]: true });
    assert.ok(
      result.failures.some((failure) => failure.includes(expectedFailure)),
      JSON.stringify(result),
    );
  });
}

function journeyStep(id) {
  return findNode(
    journeySource,
    (node) =>
      ts.isCallExpression(node) &&
      node.expression.getText() === "step" &&
      node.arguments[1]?.text === id,
  ).arguments[3].body;
}

function taps(body) {
  const values = [];
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.expression.getText() === "tap")
      values.push(node.arguments[1]?.text);
    ts.forEachChild(node, visit);
  };
  visit(body);
  return values;
}

test("jornada toca revisão antes dos itens e distingue o comando de envio", () => {
  assert.deepEqual(taps(journeyStep("04-add-item")), [
    ".wt-product-list .wt-product:nth-of-type(1)",
    ".wt-cartbar-info",
    ".wt-cart-review > summary",
  ]);
  assert.deepEqual(taps(journeyStep("05-send-order")), [
    ".wt-cartbar .wt-btn-primary",
  ]);
  assert.deepEqual(taps(journeyStep("empty-04-empty-draft")), [
    ".wt-now-action .wt-primary-cta",
    ".wt-product-list .wt-product:nth-of-type(1)",
    ".wt-cartbar-info",
    ".wt-cart-quantity .is-remove",
  ]);
});

test("resumo financeiro da jornada rejeita saldo errado e mantém três valores exatos", async () => {
  const declaration = findNode(
    journeySource,
    (node) =>
      ts.isFunctionDeclaration(node) &&
      node.name?.text === "assertSummaryMoney",
  ).getText();
  const context = vm.createContext({
    evaluate: async () => ["R$ 48,90", "R$ 20,00", "R$ 28,90"],
    moneyCents: (value) => Number(value.replace(/\D/g, "")),
    assertEqual: assert.equal,
  });
  vm.runInContext(declaration, context);
  await context.assertSummaryMoney(
    {},
    { total: 4890, paid: 2000, remaining: 2890 },
  );
  await assert.rejects(
    context.assertSummaryMoney({}, { total: 4890, paid: 2000, remaining: 0 }),
    /a receber/,
  );
  context.evaluate = async () => ["R$ 48,90", "R$ 20,00"];
  await assert.rejects(
    context.assertSummaryMoney(
      {},
      { total: 4890, paid: 2000, remaining: 2890 },
    ),
    /SUMMARY_ROWS_MISSING/,
  );
});
