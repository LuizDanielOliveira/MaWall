import assert from "node:assert/strict";
import test from "node:test";
import i18next from "i18next";
import ptBRReports from "../i18n/locales/parts/pt-BR.reports.ts";
import enUSReports from "../i18n/locales/parts/en-US.reports.ts";
import { mountReportsCenter as mount } from "./testing/reports-center-harness.mjs";

/**
 * R4-3 (16/11/2026): Relatorios > Producao numa filial "Nao tenho tela na
 * cozinha". O servidor tira da media de preparo as comandas confirmadas na
 * Tela de Tudo (`TIME_CONFIRMED` e `EARLY`: decisao aprovada, plano-final.md
 * linha 419, "aparecem so na contagem") e manda `readyHowCounts`. A tela nao
 * lia o campo: "Criados no periodo: 7", "Sem amostra" e "0 amostras · 0 sem
 * tempo concluido", e as 7 comandas nao entravam em numero nenhum. Agora a
 * contagem chega a tela, num cartao proprio, e a conta fecha.
 */

function production(readyHowCounts) {
  return {
    period: { from: "2026-11-16", to: "2026-11-16" },
    cohort: "created-in-period",
    observedUntil: "2026-11-16T23:00:00.000Z",
    summary: {
      ticketsCreated: 7,
      ticketsDelivered: 0,
      avgPrepMinutes: null,
      avgToReadyMinutes: null,
      avgToDeliverMinutes: null,
      prepSampleCount: 0,
      prepExcludedCount: 0,
      toReadySampleCount: 0,
      toReadyExcludedCount: 0,
      toDeliverSampleCount: 0,
      toDeliverExcludedCount: 7,
    },
    ...(readyHowCounts ? { readyHowCounts } : {}),
    stations: [],
  };
}

async function metricsFor(t, readyHowCounts) {
  const app = await mount(t, {
    path: "/app/reports/production",
    methods: { reportProduction: async () => production(readyHowCounts) },
  });
  await app.settle(() => app.container.querySelectorAll(".rep-metric").length >= 4);
  return [...app.container.querySelectorAll(".rep-metric")].map((card) => ({
    label: card.querySelector(".rep-metric-top span")?.textContent.trim(),
    value: card.querySelector("strong")?.textContent.trim(),
    hint: card.querySelector("small")?.textContent.trim() ?? null,
  }));
}

const onTudo = (metrics) => metrics.find((m) => m.label === "reports.production.onTudo");

test("R4-3: as comandas confirmadas na Tela de Tudo aparecem na Producao, fora da media de preparo", async (t) => {
  const metrics = await metricsFor(t, { kitchen: 0, timeConfirmed: 5, early: 2, legacy: 0 });
  const card = onTudo(metrics);
  assert.ok(card, `cartao das confirmadas na Tela de Tudo: ${JSON.stringify(metrics)}`);
  assert.ok(card.value === "7", `5 pelo tempo + 2 marcadas antes = 7, medido ${card.value}`);
  assert.ok(card.hint === "reports.production.onTudoHintEarly", `dica com as marcadas antes, medido ${card.hint}`);
  const labels = metrics.map((m) => m.label);
  assert.ok(
    labels.indexOf("reports.production.onTudo") === labels.indexOf("reports.production.avgPrep") + 1,
    `o cartao vem logo depois do preparo, que ele explica: ${labels.join(" | ")}`,
  );
});

test("R4-3: so pelo tempo, a dica diz que fica fora da media", async (t) => {
  const card = onTudo(await metricsFor(t, { kitchen: 2, timeConfirmed: 3, early: 0, legacy: 0 }));
  assert.ok(card && card.value === "3", `3 pelo tempo, medido ${JSON.stringify(card)}`);
  assert.ok(card.hint === "reports.production.onTudoHint");
});

test("R4-3: cozinha com tela (nenhuma confirmada na Tela de Tudo): sem cartao novo", async (t) => {
  const comTela = await metricsFor(t, { kitchen: 4, timeConfirmed: 0, early: 0, legacy: 1 });
  assert.ok(onTudo(comTela) === undefined, JSON.stringify(comTela));
  assert.ok(comTela.length === 4);
});

test("R4-3: servidor antigo, sem readyHowCounts: a tela segue como antes", async (t) => {
  const antigo = await metricsFor(t, null);
  assert.ok(onTudo(antigo) === undefined, JSON.stringify(antigo));
  assert.ok(antigo.length === 4);
});

test("R4-3: os textos existem nos dois idiomas, com o plural, e cabem em 2 linhas", async () => {
  for (const [lng, part] of [["pt-BR", ptBRReports], ["en-US", enUSReports]]) {
    const i18n = i18next.createInstance();
    await i18n.init({ lng, resources: { [lng]: { translation: part } } });
    const p = part.reports.production;
    for (const key of ["onTudo", "onTudoHint", "onTudoHintEarly_one", "onTudoHintEarly_other"]) {
      assert.ok(typeof p[key] === "string" && p[key].length > 0, `${lng}: reports.production.${key}`);
    }
    const one = i18n.t("reports.production.onTudoHintEarly", { count: 1 });
    const many = i18n.t("reports.production.onTudoHintEarly", { count: 2 });
    assert.ok(one.includes("1") && many.includes("2"), `${lng}: ${one} / ${many}`);
    if (lng === "pt-BR") assert.ok(one === "Fora da média · 1 marcado antes", one);
    // A dica do preparo de hoje tem 34 caracteres; a nova nao passa de 40.
    for (const text of [p.onTudoHint, one, many]) {
      assert.ok(text.length <= 40, `${lng}: "${text}" tem ${text.length} caracteres`);
    }
    assert.ok(p.onTudo.length <= 32, `${lng}: rotulo "${p.onTudo}"`);
  }
});
