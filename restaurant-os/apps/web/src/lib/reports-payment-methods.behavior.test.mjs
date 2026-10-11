import assert from "node:assert/strict";
import test from "node:test";
import i18next from "i18next";
import {
  mountReportsCenter as mount,
  overview,
} from "./testing/reports-center-harness.mjs";
import { loadCatalogWithParts } from "./locale-catalog.mjs";

/*
 * O GRAFICO DE METODOS FECHA COM O TOTAL IMPRESSO AO LADO — desenhado
 * (auditoria de testes, item 12, fase 2, continuacao).
 *
 * `reports-payment-methods-contract.test.mjs` simulava a soma: extraia do
 * texto do `ReportsCenter` os campos que viram barra e somava valores
 * inventados. Aqui o `ReportsCenter` real desenha a aba Visao geral com um
 * payload em que cada linha de metodo tem um valor primo distinto e
 * `pendingCents` tem um valor enorme: as barras impressas precisam somar,
 * ao centavo, o `totalCents`, cada linha aparecer uma vez e a pendencia
 * nenhuma. O lado do SERVIDOR ja era executado em
 * `reports-card-terminal-totals.spec` (para TODO valor do enum, a soma das
 * linhas nomeadas e o total, e cada forma tem linha propria). O cruzamento
 * por conjuntos servidor x tipo x barras continua no contrato.
 */

const PRIMES = [
  1301, 1303, 1307, 1319, 1321, 1327, 1361, 1367, 1373, 1381, 1399, 1409,
];

function payload(range) {
  const base = overview(range);
  const payments = {};
  Object.keys(base.payments)
    .filter((field) => field !== "totalCents" && field !== "pendingCents")
    .forEach((field, index) => {
      payments[field] = PRIMES[index % PRIMES.length] * (index + 1);
    });
  const totalCents = Object.values(payments).reduce(
    (sum, value) => sum + value,
    0,
  );
  return {
    ...base,
    payments: { ...payments, pendingCents: 999_999, totalCents },
  };
}

const cents = (text) => {
  const digits = text.replace(/[^\d-]/g, "");
  return Number(digits);
};

function methodBars(app) {
  const section = [...app.container.querySelectorAll(".rep-section")].find(
    (node) =>
      node.querySelector("h3")?.textContent ===
      i18next.t("reports.overview.sections.paymentsByMethod"),
  );
  assert.ok(section, "a secao de metodos esta na Visao geral");
  return [...section.querySelectorAll(".rep-bar-row")].map((row) => ({
    label: row.querySelector(".rep-bar-label").textContent,
    cents: cents(row.querySelector(".rep-bar-value").textContent),
  }));
}

for (const locale of ["pt-BR", "en-US"]) {
  test(`as barras de metodo somam o total, sem pendencia e sem repetir (${locale})`, async (t) => {
    i18next.addResourceBundle(
      locale,
      "translation",
      await loadCatalogWithParts(locale, ["reports"]),
      true,
      true,
    );
    await i18next.changeLanguage(locale);
    t.after(() => i18next.changeLanguage("pt-BR"));

    let sent = null;
    const app = await mount(t, {
      path: "/app/reports/overview",
      methods: {
        reportOverview: async (_token, range) => {
          sent = payload(range);
          return sent;
        },
      },
    });
    await app.settle(() => app.container.querySelector(".rep-bars"));
    const bars = methodBars(app);
    const { totalCents, pendingCents, ...lines } = sent.payments;

    assert.equal(
      bars.reduce((sum, bar) => sum + bar.cents, 0),
      totalCents,
      "a soma das barras e o total impresso ao lado",
    );
    assert.equal(
      bars.length,
      Object.keys(lines).length,
      "uma barra por linha somada",
    );
    for (const [field, value] of Object.entries(lines))
      assert.equal(
        bars.filter((bar) => bar.cents === value).length,
        1,
        `${field} aparece numa barra, uma vez`,
      );
    assert.equal(
      bars.some((bar) => bar.cents === pendingCents),
      false,
      "pendencia nao e dinheiro recebido",
    );

    // Rotulo resolvido e distinto: duas origens de cartao com o mesmo nome
    // fariam o dono conferir contra o extrato errado.
    const labels = bars.map((bar) => bar.label);
    assert.equal(new Set(labels).size, labels.length, labels.join(" | "));
    for (const label of labels) assert.doesNotMatch(label, /^reports\.|\{\{/);
    const terminal = [
      i18next.t("reports.methods.cardTerminalCredit"),
      i18next.t("reports.methods.cardTerminalDebit"),
    ];
    for (const label of terminal) assert.ok(labels.includes(label), label);
  });
}
