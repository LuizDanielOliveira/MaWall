import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * RELATORIOS: DUAS PORTAS, E O DETALHE ATRAS DELAS (08/09/2026).
 *
 * A tela abria com dezesseis abas de mesmo peso e oito ladrilhos antes de
 * qualquer frase. Agora abre em "O dia" — o recado, com o veredito e o que
 * pede acao — e tem "Perguntar" ao lado. Os quinze relatorios continuam
 * INTEIROS, agrupados por assunto atras de um botao.
 *
 * Este contrato fixa as tres coisas que, quebradas, desfazem a tela em
 * silencio — e as tres ja quebraram durante a construcao.
 */

const lib = dirname(fileURLToPath(import.meta.url));
const src = join(lib, "..");
const read = (relativePath) =>
  readFileSync(join(src, relativePath), "utf8").replace(/\r\n/g, "\n");

const center = read("components/reports/ReportsCenter.tsx");
const css = read("reports.css");
const route = read("lib/dashboard-route.js");

test("a raiz de /app/reports e o recado do dia, e a Visao geral tem URL propria", () => {
  assert.match(
    route,
    /return reportId === "day"\s*\?\s*dashboardSectionPath\("reports"\)/,
    "quem abre Relatorios sem pedir nada tem de cair no recado do dia",
  );
  assert.match(center, /return "day";/, "o padrao da tela acompanha o da rota");
  // Nenhum relatorio saiu do produto: os quinze continuam na lista.
  for (const id of [
    "overview",
    "full",
    "impact",
    "reconciliation",
    "consistency",
    "payments",
    "gateway",
    "channels",
    "products",
    "cash",
    "tables",
    "production",
    "inventory",
    "customers",
    "reservations",
  ]) {
    assert.match(
      center,
      new RegExp(`id: "${id}", labelKey: "reports\\.tabs\\.`),
      `o relatorio "${id}" tem de continuar na barra de detalhe`,
    );
  }
});

test("a gaveta do detalhe some quando fechada", () => {
  /*
   * `[hidden]` do navegador e regra de USER-AGENT: qualquer `display`
   * declarado pelo autor ganha dela. Sem esta linha, `.rep-groups` fica
   * `display: grid` com o atributo posto e a gaveta nasce ABERTA — foi
   * exatamente o que a primeira renderizacao da tela mostrou.
   */
  assert.match(
    css,
    /\.rep-groups\[hidden\]\s*\{\s*display:\s*none;\s*\}/,
    "sem o guarda de [hidden], o display do autor mantem a gaveta aberta",
  );
  assert.match(css, /\.rep-groups \{\s*\n\s*display: grid;/);
});

test("os quinze relatorios aparecem UMA vez: a barra tem as portas e o ativo", () => {
  /*
   * A primeira versao punha todo relatorio no `tablist` quando a gaveta abria,
   * e a gaveta repetia os mesmos quinze logo abaixo: dezessete chips com os
   * nomes duplicados na mesma tela. A barra passa a mostrar as duas portas
   * mais o relatorio ATIVO — que precisa estar la para `aria-selected` cair
   * sobre algo que se ve — e os links da gaveta sao navegacao, nao abas.
   */
  assert.match(
    center,
    /const visibleTabs = \[\s*\.\.\.primaryTabs,\s*\.\.\.detailTabs\.filter\(\(item\) => item\.id === tab\),\s*\];/,
    "a barra e: as duas portas + o relatorio aberto",
  );
  const gaveta = center.slice(
    center.indexOf('id="report-detail-groups"'),
    center.indexOf('id="report-panel"'),
  );
  assert.ok(gaveta.length > 0, "a gaveta de grupos tem de existir");
  assert.doesNotMatch(
    gaveta,
    /role="tab"/,
    "os links da gaveta sao navegacao; marca-los como aba duplica os destinos",
  );
  assert.match(gaveta, /href=\{dashboardReportPath\(id\)\}/, "e URL de verdade");
});
