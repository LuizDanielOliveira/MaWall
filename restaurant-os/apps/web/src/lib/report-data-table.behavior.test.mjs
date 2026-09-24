import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks({ stubs: { "/i18n/index.ts": "export default { t: key => key };" } });
const React = await import("react");
const { default: i18next } = await import("i18next");
const { initReactI18next } = await import("react-i18next");
const { ReportDataTable } = await import("../components/reports/ReportDataTable.tsx");
const { reportCellSortValue } = await import("../components/reports/report-table-values.ts");
await i18next.use(initReactI18next).init({ lng: "pt-BR", fallbackLng: "pt-BR", resources: {
  "pt-BR": { translation: { reports: { explorer: {
    searchRows: "Buscar linhas", clearSearch: "Limpar busca", resultCount: "{{count}} de {{total}}",
    scrollTable: "Tabela de resultados", noMatches: "Nenhum resultado", pageCount: "Página {{page}} de {{pages}}",
    previousPage: "Página anterior", nextPage: "Próxima página",
  } } } },
} });
const h = React.createElement;

async function mount(t, props) {
  const dom = new JSDOM('<div id="root"></div>', { url: "https://mawall.test/app/reports", pretendToBeVisual: true });
  const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const { createRoot } = await import("react-dom/client");
  const container = dom.window.document.getElementById("root");
  const root = createRoot(container);
  await React.act(async () => root.render(h(ReportDataTable, props)));
  t.after(async () => {
    await React.act(async () => root.unmount());
    dom.window.close();
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return {
    container,
    rows: () => [...container.querySelectorAll("tbody tr")],
    names: () => [...container.querySelectorAll("tbody tr")].map(row => row.cells[0].textContent),
    visibleRows: () => [...container.querySelectorAll("tbody tr:not(.rep-print-row)")],
    click: async element => { assert.ok(element); await React.act(async () => element.click()); },
    search: async value => {
      const input = container.querySelector('input[type="search"]');
      const set = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
      await React.act(async () => {
        set.call(input, value);
        input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      });
    },
    rerender: async next => React.act(async () => root.render(h(ReportDataTable, next))),
  };
}

test("localized scalar sorting recognizes currency and keeps names, malformed groups and dates intact", () => {
  assert.equal(reportCellSortValue("R$ 1.234,56", "pt-BR"), 1234.56);
  assert.equal(reportCellSortValue("−R$ 0,01", "pt-BR"), -0.01);
  assert.equal(reportCellSortValue("$1,234.56", "en-US"), 1234.56);
  assert.equal(reportCellSortValue("1\u202f234,56 €", "fr-FR"), 1234.56);
  assert.equal(reportCellSortValue("12,5%", "pt-BR"), 12.5);
  for (const value of ["Mesa 10", "SKU 100", "Pedido 2", "23/09/2026", "1.23,00", "1 2"]) {
    assert.equal(reportCellSortValue(value, "pt-BR"), value);
  }
  assert.equal(reportCellSortValue("—", "pt-BR"), null);
  assert.equal(reportCellSortValue(" ", "pt-BR"), null);
});

test("mounted table sorts refunded currency values and keeps unknown values last in both directions", async t => {
  const app = await mount(t, { columns: ["Método", "Recebido"], rows: [["Dois", "R$ 2,00"], ["Dez", "R$ 10,00"], ["Estorno", "−R$ 3,00"], ["Pendente", "—"]], empty: "Sem dados" });
  const header = app.container.querySelectorAll("thead button")[1];
  await app.click(header);
  assert.deepEqual(app.names(), ["Estorno", "Dois", "Dez", "Pendente"]);
  assert.equal(header.closest("th").getAttribute("aria-sort"), "ascending");
  await app.click(header);
  assert.deepEqual(app.names(), ["Dez", "Dois", "Estorno", "Pendente"]);
  assert.equal(header.closest("th").getAttribute("aria-sort"), "descending");
});

test("mounted table uses raw dates and numbers while preserving their formatted labels", async t => {
  const props = {
    columns: ["Nome", "Data", "Valor"],
    rows: [["Fevereiro", "01/02/2026", "R$ 10,00"], ["Janeiro", "23/01/2026", "R$ 2,00"], ["Sem leitura", "—", "—"]],
    sortKinds: ["text", "date", "number"],
    sortValues: [["Fevereiro", "2026-02-01T00:00Z", 1000], ["Janeiro", "2026-01-23T00:00Z", 200], ["Sem leitura", null, null]],
    empty: "Sem dados",
  };
  const app = await mount(t, props);
  await app.click(app.container.querySelectorAll("thead button")[1]);
  assert.deepEqual(app.names(), ["Janeiro", "Fevereiro", "Sem leitura"]);
  assert.equal(app.rows()[0].cells[1].textContent, "23/01/2026");
  await app.click(app.container.querySelectorAll("thead button")[1]);
  assert.deepEqual(app.names(), ["Fevereiro", "Janeiro", "Sem leitura"]);
  await app.click(app.container.querySelectorAll("thead button")[2]);
  assert.deepEqual(app.names(), ["Janeiro", "Fevereiro", "Sem leitura"]);
});

test("mounted text column uses natural order and stable equivalent labels without stripping prefixes", async t => {
  const app = await mount(t, { columns: ["Nome"], rows: [["Mesa 10"], ["Mesa 2"], ["Água"], ["agua"]], sortKinds: ["text"], empty: "Sem dados" });
  await app.click(app.container.querySelector("thead button"));
  assert.deepEqual(app.names(), ["Água", "agua", "Mesa 2", "Mesa 10"]);
});

test("pagination leaves every matching row in the print DOM and search resets to page one", async t => {
  const rows = Array.from({ length: 27 }, (_, index) => [`Cliente ${index + 1}`, "Pix"]);
  rows[22] = [h("strong", null, "João", h("span", null, " Silva")), h("span", null, "Cartão de crédito")];
  const app = await mount(t, { columns: ["Cliente", "Pagamento"], rows, empty: "Sem dados" });
  assert.equal(app.rows().length, 27, "all rows remain for print, including off-page rows");
  assert.equal(app.visibleRows().length, 20);
  assert.equal(app.container.querySelector('[aria-label="Página anterior"]').disabled, true);
  await app.click(app.container.querySelector('[aria-label="Próxima página"]'));
  assert.equal(app.visibleRows().length, 7);
  assert.equal(app.visibleRows()[0].cells[0].textContent, "Cliente 21");
  assert.equal(app.rows().length, 27);
  await app.search("  joao   credito ");
  assert.deepEqual(app.names(), ["João Silva"]);
  assert.equal(app.visibleRows().length, 1);
  assert.equal(app.container.querySelector('[role="status"]').textContent, "1 de 27");
  await app.click(app.container.querySelector('[aria-label="Limpar busca"]'));
  assert.equal(app.visibleRows()[0].cells[0].textContent, "Cliente 1");
  assert.equal(app.rows().length, 27);
});

test("empty search result has feedback and shrinking data clamps the active page", async t => {
  const props = { columns: ["Nome"], rows: Array.from({ length: 24 }, (_, index) => [`Item ${index + 1}`]), empty: "Sem dados" };
  const app = await mount(t, props);
  await app.click(app.container.querySelector('[aria-label="Próxima página"]'));
  await app.rerender({ ...props, rows: [["Único"]] });
  assert.equal(app.visibleRows().length, 1);
  await app.search("inexistente");
  assert.equal(app.rows().length, 0);
  assert.ok(app.container.textContent.includes("Nenhum resultado"));
  assert.equal(app.container.querySelector('[role="status"]').textContent, "0 de 1");
});
