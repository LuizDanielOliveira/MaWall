import assert from "node:assert/strict";
import test from "node:test";
import ptBRSettings from "../i18n/locales/parts/pt-BR.settings.ts";
import {
  act,
  click,
  deferred,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const translate = (key) =>
  key.split(".").reduce((part, segment) => part?.[segment], ptBRSettings) ??
  key;
const { NativePrinterRoutesPanel } = loadComponent(
  "components/settings/NativePrinterRoutesPanel.tsx",
  { "react-i18next": { useTranslation: () => ({ t: translate }) } },
);

function fixture(overrides = {}) {
  const saves = [];
  let routes = { kitchen: "KitchenDriver" };
  let prints = 0;
  const bridge = {
    version: "1",
    platform: "win32",
    printing: {
      listPrinters: async () => [
        {
          name: "KitchenDriver",
          displayName: "Cozinha",
          isDefault: false,
          status: 0,
        },
        { name: "BarDriver", displayName: "Bar", isDefault: true, status: 0 },
      ],
      getRoutes: async () => routes,
      setRoute: async (role, printerName) => {
        saves.push([role, printerName]);
        routes = { ...routes, [role]: printerName ?? undefined };
        return routes;
      },
      printEscPos: async () => {
        prints++;
      },
      openSettings: async () => {},
      ...overrides,
    },
  };
  return {
    bridge,
    saves,
    get prints() {
      return prints;
    },
  };
}

const row = (ui, role) =>
  ui.element.querySelector(`[data-printer-role="${role}"]`);
const select = (ui, role) => row(ui, role).querySelector("select");
const save = (ui, role) => row(ui, role).querySelector("button");

test("each role has its own saved route; selection requires explicit save and never prints", async (t) => {
  const f = fixture();
  const ui = await mount(NativePrinterRoutesPanel, { bridge: f.bridge });
  t.after(() => ui.unmount());
  assert.equal(ui.element.querySelectorAll("select").length, 3);
  assert.equal(select(ui, "kitchen").value, "KitchenDriver");
  assert.equal(
    select(ui, "bar").value,
    "",
    "Windows default must not silently become a route",
  );
  assert.equal(save(ui, "kitchen").disabled, true);
  await input(select(ui, "bar"), "BarDriver");
  assert.deepEqual(f.saves, []);
  await click(save(ui, "bar"));
  assert.deepEqual(f.saves, [["bar", "BarDriver"]]);
  assert.match(row(ui, "bar").textContent, /Rota salva neste computador/);
  assert.equal(select(ui, "kitchen").value, "KitchenDriver");
  await input(select(ui, "bar"), "");
  await click(save(ui, "bar"));
  assert.deepEqual(
    f.saves[1],
    ["bar", null],
    "clearing is also an explicit persisted action",
  );
  assert.equal(f.prints, 0);
});

test("a disconnected saved driver remains visible instead of selecting another printer", async (t) => {
  const f = fixture({ getRoutes: async () => ({ kitchen: "RemovedDriver" }) });
  const ui = await mount(NativePrinterRoutesPanel, { bridge: f.bridge });
  t.after(() => ui.unmount());
  assert.equal(select(ui, "kitchen").value, "RemovedDriver");
  assert.match(row(ui, "kitchen").textContent, /indisponível/);
  assert.equal(save(ui, "kitchen").disabled, true);
  assert.deepEqual(f.saves, []);
  await input(select(ui, "kitchen"), "KitchenDriver");
  assert.equal(save(ui, "kitchen").disabled, false);
});

test("pending native save locks all rows; failure retains the draft without false success", async (t) => {
  const request = deferred();
  const f = fixture({ setRoute: () => request.promise });
  const ui = await mount(NativePrinterRoutesPanel, { bridge: f.bridge });
  t.after(() => ui.unmount());
  await input(select(ui, "bar"), "BarDriver");
  await click(save(ui, "bar"));
  assert.equal(select(ui, "kitchen").disabled, true);
  assert.match(save(ui, "bar").textContent, /Salvando/);
  assert.equal(ui.element.querySelector('[role="status"]'), null);
  const diagnostic = "WriteFile failed: private internal spool diagnostic";
  await act(async () => request.reject(new Error(diagnostic)));
  assert.equal(select(ui, "bar").value, "BarDriver");
  assert.equal(select(ui, "kitchen").value, "KitchenDriver");
  assert.equal(save(ui, "bar").disabled, false);
  assert.match(
    row(ui, "bar").querySelector('[role="alert"]').textContent,
    /Não foi possível salvar/,
  );
  assert.doesNotMatch(row(ui, "bar").textContent, /Rota salva/);
  assert.equal(row(ui, "bar").textContent.includes(diagnostic), false);
});

test("failed native discovery cannot be mistaken for an empty or ready printer configuration", async (t) => {
  const f = fixture({
    listPrinters: async () => {
      throw new Error("Private internal printer discovery diagnostic");
    },
  });
  const ui = await mount(NativePrinterRoutesPanel, { bridge: f.bridge });
  t.after(() => ui.unmount());
  assert.match(
    ui.element.querySelector('[role="alert"]').textContent,
    /Não foi possível carregar as impressoras/,
  );
  assert.doesNotMatch(ui.element.textContent, /Private internal/);
  assert.doesNotMatch(ui.element.textContent, /Nenhuma impressora instalada/);
  for (const control of ui.element.querySelectorAll("select"))
    assert.equal(control.disabled, true);
  assert.deepEqual(f.saves, []);
});
