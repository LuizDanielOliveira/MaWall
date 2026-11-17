import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  PASSTHROUGH,
  React,
  act,
  click,
  flush,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { SETTINGS_CROSS_RULES } from "./settings-cross-rules.js";

// The page editors retain the legacy SettingsCenter behavior. Only the
// network and browser connectivity are replaced; the engine, shell, drawer,
// draft acknowledgement, cross-rules, help and inputs all run as shipped.
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const h = React.createElement;
const t = (key, values) => (values ? `${key}|${JSON.stringify(values)}` : key);
const { settingGroups } = loadComponent(
  "components/settings/settings.config.ts",
);
const model = loadComponent("components/settings/branch-tabs/branch-model.ts");
let server;
let online = true;
// O pedaco preguicoso do Pronto do pedido (`BranchReadyExtras`) "fora do ar":
// o getter lanca como o import() de um pedaco que nao chegou.
let readyChunkDown = false;
const formatting = {
  formatCurrency: (cents) =>
    (cents / 100).toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
    }),
  formatTime: () => "12:00",
  formatDateTime: () => "12:00",
  formatRelativeTime: () => "now",
};
const BranchSettingsTab = loadComponent(
  "components/settings/branch-tabs/BranchSettingsTab.tsx",
  {
    "react-i18next": {
      useTranslation: () => ({ t, i18n: { language: "pt-BR" } }),
    },
    "../../../lib/api": {
      api: {
        branchSettings: async () => {
          server.reads++;
          if (server.error) throw server.error;
          return structuredClone(server.settings);
        },
        updateBranchSettings: async (_token, patch) => {
          server.patches.push(structuredClone(patch));
          if (server.writeError) throw server.writeError;
          server.settings = { ...server.settings, ...patch };
          return structuredClone(server.settings);
        },
      },
    },
    "../../../lib/operator-error": {
      operatorErrorMessage: (error) => error.message,
    },
    "../../../ui/formatters": formatting,
    "../../ui/formatters": formatting,
    "../../remote-data/use-online-status": { useOnlineStatus: () => online },
    // O pedaco preguicoso do Pronto do pedido registra o proprio texto na
    // instancia padrao do i18next, que este teste nao inicializa.
    i18next: { addResourceBundle: () => {} },
    get "./BranchReadyExtras"() {
      if (readyChunkDown)
        throw new Error("Failed to fetch dynamically imported module");
      return PASSTHROUGH;
    },
  },
).default;

function baseSettings() {
  const data = Object.fromEntries(
    settingGroups.flatMap((group) =>
      group.rows.map((field) => [
        field.key,
        field.type === "toggle"
          ? false
          : field.type === "number"
            ? Math.min(field.max ?? Infinity, Math.max(field.min ?? 0, 10))
            : (field.options?.[0]?.value ?? ""),
      ]),
    ),
  );
  return {
    ...data,
    lateOrderThresholdMinutes: 15,
    criticalOrderThresholdMinutes: 30,
    // O tempo de preparo mora na Loja: o Pronto do pedido so o le.
    publicStorePrepMinutesMin: 40,
    publicStorePrepMinutesMax: 60,
    publicDeliveryExtraMinutes: 15,
  };
}

let sequence = 0;
async function open(group = "financial", options = {}) {
  online = true;
  server = {
    settings: baseSettings(),
    reads: 0,
    patches: [],
    ...options.server,
  };
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const state = { session: options.session ?? null, group, mounted: true };
  const scope = `branch-test-${++sequence}`;
  function Host() {
    const [session, setSession] = React.useState(state.session);
    const [active, setActive] = React.useState(group);
    const [mounted, setMounted] = React.useState(true);
    state.session = session;
    state.group = active;
    state.setGroup = setActive;
    state.setMounted = setMounted;
    return mounted
      ? h(BranchSettingsTab, {
          key: active,
          token: "test-token",
          group: settingGroups.find((item) => item.id === active),
          canView: options.canView ?? true,
          canManage: options.canManage ?? true,
          session,
          onSessionChange: setSession,
          sessionScope: scope,
          printerRoutes: h(
            "div",
            { "data-printer-routes": true },
            "printer controls",
          ),
          onOpenStorefront: options.onOpenStorefront,
        })
      : null;
  }
  const view = await mount(Host, {}, (child) =>
    h(QueryClientProvider, { client }, child),
  );
  const visible = (element) => !element.closest("[hidden], [inert]");
  const q = (selector) =>
    [...view.element.querySelectorAll(selector)].find(visible) ?? null;
  const button = (text) =>
    [...view.element.querySelectorAll("button")].find(
      (node) => visible(node) && node.textContent === text,
    ) ?? null;
  const control = (key) =>
    q(
      `[data-setting-key="${key}"] [role="switch"], [data-setting-key="${key}"] input, [data-setting-key="${key}"] select`,
    );
  return {
    view,
    client,
    state,
    q,
    button,
    control,
    async panel(id) {
      await waitFor(() => q(`[data-panel-link="${id}"]`));
      await click(q(`[data-panel-link="${id}"]`));
      await waitFor(() => q(`[data-panel-host="${id}"]`));
    },
    async group(id) {
      await act(async () => state.setGroup(id));
      await flush();
    },
    async remount() {
      await act(async () => state.setMounted(false));
      await act(async () => state.setMounted(true));
      await flush();
    },
    async close() {
      await view.unmount();
      client.clear();
      online = true;
    },
  };
}

// 53 de antes + os 3 do pronto pelo tempo (readyAuthority, readyClockCounter
// e readyOverdueAlert, na tarefa "ready" de Producao).
test("all 56 fields appear exactly once and coupled rules belong to one task", () => {
  let count = 0;
  for (const group of settingGroups.filter((item) => item.id !== "general")) {
    const tasks = model.tasksFor(group);
    const keys = tasks.flatMap((task) => task.fields);
    assert.deepEqual(
      [...keys].sort(),
      group.rows.map((field) => field.key).sort(),
      group.id,
    );
    assert.equal(keys.length, new Set(keys).size);
    count += keys.length;
    for (const rule of SETTINGS_CROSS_RULES.filter(
      (item) => item.group === group.id,
    ))
      assert.ok(
        tasks.some((task) =>
          rule.fields.every((key) => task.fields.includes(key)),
        ),
        rule.id,
      );
  }
  assert.equal(count, 56);
  assert.deepEqual(
    model.BRANCH_TASKS.production.map((task) => task.id),
    ["deadlines", "ready", "flow"],
    "o Pronto do pedido fica entre o Atraso e as Etapas do KDS",
  );
  for (const locale of ["pt-BR", "en-US"]) {
    const catalog = loadComponent(
      `i18n/locales/parts/${locale}.settings-branches.ts`,
    ).default;
    for (const group of Object.keys(model.BRANCH_TASKS)) {
      assert.ok(
        catalog[group].preview.title.trim(),
        `${locale}.${group}.preview.title`,
      );
      assert.ok(
        catalog[group].areas.inicio.label.trim(),
        `${locale}.${group}.areas.inicio.label`,
      );
    }
    for (const [group, tasks] of Object.entries(model.BRANCH_TASKS))
      for (const task of tasks)
        for (const key of ["title", "question", "where", "what", "impact"])
          assert.ok(
            catalog[group].panels[task.id][key]?.trim(),
            `${locale}.${group}.${task.id}.${key}`,
          );
  }
});

test("draft survives another tab and remount without being applied", async () => {
  const env = await open();
  try {
    await env.panel("service");
    await input(env.control("serviceFeePercent"), "12");
    await env.group("production");
    await env.panel("deadlines");
    await input(env.control("lateOrderThresholdMinutes"), "20");
    await env.group("financial");
    await waitFor(() => env.control("serviceFeePercent"));
    assert.equal(env.control("serviceFeePercent").value, "12");
    await env.remount();
    await waitFor(() => env.control("serviceFeePercent"));
    assert.equal(env.control("serviceFeePercent").value, "12");
    assert.deepEqual(env.state.session.draft, {
      serviceFeePercent: 12,
      lateOrderThresholdMinutes: 20,
    });
    assert.deepEqual(server.patches, []);
  } finally {
    await env.close();
  }
});

test("saving a task sends only its changed keys and retains drafts from other tasks", async () => {
  const baseline = baseSettings();
  const env = await open("financial", {
    session: {
      baseline,
      draft: { lateOrderThresholdMinutes: 20, allowDiscounts: true },
    },
  });
  try {
    env.client.setQueryData(["branch-regionalization"], { currency: "BRL" });
    env.client.setQueryData(["settings"], {});
    await env.panel("service");
    await input(env.control("serviceFeePercent"), "12");
    await click(env.button("settings.branches.common.saveTask"));
    await waitFor(
      () =>
        server.patches.length === 1 &&
        !Object.hasOwn(env.state.session?.draft ?? {}, "serviceFeePercent"),
    );
    assert.deepEqual(server.patches, [{ serviceFeePercent: 12 }]);
    assert.deepEqual(env.state.session.draft, {
      lateOrderThresholdMinutes: 20,
      allowDiscounts: true,
    });
    assert.equal(
      env.client.getQueryState(["branch-regionalization"]).isInvalidated,
      true,
    );
    assert.equal(env.client.getQueryState(["settings"]).isInvalidated, true);
    assert.match(
      env.q(".skit-foot").textContent,
      /settings.kit.footer.savedAt/,
    );
  } finally {
    await env.close();
  }
});

test("the illustration previews only the open task and never labels another section's draft as its own", async () => {
  const env = await open("financial", {
    session: {
      baseline: baseSettings(),
      draft: { lateOrderThresholdMinutes: 20, serviceFeePercent: 12 },
    },
  });
  try {
    await waitFor(() => env.q(".gbr-overview .gbr-scenario"));
    const overview = env.q(".gbr-overview .gbr-scenario");
    assert.equal(overview.querySelector(".bex-money--total strong").textContent, formatting.formatCurrency(11000));
    assert.match(overview.textContent, /financial\.service\|\{"percent":10\}/);
    assert.equal(overview.querySelector(".skit-pill--warn"), null);
    await env.panel("discounts");
    const preview = () => env.q(".gbr-preview .gbr-scenario");
    const revealPreview = async () => {
      if (!preview()) {
        await click(env.button("settings.kit.preview.show"));
        await waitFor(preview);
      }
    };
    await revealPreview();
    assert.ok(preview());
    assert.equal(preview().querySelector(".skit-pill--warn"), null);
    assert.equal(preview().getAttribute("data-example-task"), "discounts");
    assert.equal(preview().textContent.includes("financial.service"), false, "discount example does not inherit another task's service draft");
    assert.equal(preview().textContent.includes("production"), false, "financial example does not inherit another section's production draft");
    assert.equal(preview().querySelectorAll(".bex-money strong")[1].textContent, "10%");
    const closePreview = env.q('[aria-label="settings.kit.preview.close"]');
    if (closePreview) await click(closePreview);
    await env.panel("service");
    await revealPreview();
    assert.equal(preview().getAttribute("data-example-task"), "service");
    assert.equal(preview().querySelector(".bex-money--total strong").textContent, formatting.formatCurrency(11200));
    assert.match(preview().textContent, /financial\.service\|\{"percent":12\}/);
    assert.match(
      preview().querySelector(".skit-pill--warn").textContent,
      /previewDraft/,
    );
    await input(env.control("serviceFeePercent"), "10");
    assert.equal(preview().querySelector(".bex-money--total strong").textContent, formatting.formatCurrency(11000));
    assert.equal(
      preview().querySelector(".skit-pill--warn"),
      null,
      "returning to the baseline removes the draft state",
    );
    assert.deepEqual(server.patches, []);
    assert.equal(env.state.session.draft.lateOrderThresholdMinutes, 20);
  } finally {
    await env.close();
  }
});

test("a remote change keeps the baseline draft and shows its conflict until explicit save", async () => {
  const env = await open();
  try {
    await env.panel("service");
    await input(env.control("serviceFeePercent"), "12");
    server.settings = { ...server.settings, serviceFeePercent: 12 };
    await act(async () => {
      await env.client.refetchQueries({ queryKey: ["branch-settings"] });
    });
    await flush();
    assert.equal(env.control("serviceFeePercent").value, "12");
    assert.equal(env.state.session.baseline.serviceFeePercent, 10);
    assert.match(
      env.q('[data-panel-host="service"]').textContent,
      /settings.conflict/,
    );
    assert.match(
      env.q('[data-panel-host="service"]').textContent,
      /settings.branches.common.currentValue/,
    );
    assert.equal(
      env.button("settings.branches.common.saveTask").disabled,
      false,
    );
    await click(env.button("settings.branches.common.saveTask"));
    await waitFor(
      () => env.state.session === null,
      "explicit save acknowledges an already converged draft",
    );
    assert.deepEqual(server.patches, []);
  } finally {
    await env.close();
  }
});

test("empty and out-of-range numbers stay a draft, explain the error and never PATCH", async () => {
  const env = await open("production");
  try {
    await env.panel("deadlines");
    await input(env.control("lateOrderThresholdMinutes"), "");
    assert.equal(env.state.session.draft.lateOrderThresholdMinutes, null);
    assert.equal(
      env.control("lateOrderThresholdMinutes").getAttribute("aria-invalid"),
      "true",
    );
    assert.equal(
      env.button("settings.branches.common.saveTask").disabled,
      true,
    );
    const ids = env
      .control("lateOrderThresholdMinutes")
      .getAttribute("aria-describedby")
      .split(" ");
    assert.ok(
      ids.some((id) =>
        document
          .getElementById(id)
          ?.textContent.includes("settings.fieldErrors.empty"),
      ),
    );
    await click(env.button("settings.branches.common.saveTask"));
    await input(env.control("lateOrderThresholdMinutes"), "241");
    assert.equal(
      env.button("settings.branches.common.saveTask").disabled,
      true,
    );
    assert.match(
      env.q('[data-panel-host="deadlines"]').textContent,
      /settings.fieldErrors.aboveMax/,
    );
    assert.deepEqual(server.patches, []);
  } finally {
    await env.close();
  }
});

for (const [group, panel, key, value, rule] of [
  [
    "production",
    "deadlines",
    "criticalOrderThresholdMinutes",
    "10",
    "criticalBelowLate",
  ],
  [
    "reservations",
    "timing",
    "reservationNoShowAfterMinutes",
    "5",
    "noShowBelowTolerance",
  ],
  ["stock", "availability", "allowNegativeStock", true, "negativeStockVsBlock"],
  [
    "print",
    "kitchen",
    "autoPrintKitchenOnOrderSent",
    true,
    "autoPrintKitchenWithoutPrint",
  ],
  ["print", "bar", "autoPrintBarOnOrderSent", true, "autoPrintBarWithoutPrint"],
])
  test(`cross-rule ${rule} blocks save and is associated with the controls`, async () => {
    const settings = baseSettings();
    if (group === "stock") settings.blockSaleWithoutStock = true;
    const env = await open(group, { server: { settings } });
    try {
      await env.panel(panel);
      if (value === true) await click(env.control(key));
      else await input(env.control(key), value);
      assert.equal(
        env.button("settings.branches.common.saveTask").disabled,
        true,
      );
      const related = SETTINGS_CROSS_RULES.find(
        (item) => item.id === rule,
      ).fields;
      for (const field of related) {
        const node = env.control(field);
        assert.equal(node.getAttribute("aria-invalid"), "true");
        assert.ok(
          node
            .getAttribute("aria-describedby")
            .split(" ")
            .some((id) =>
              document
                .getElementById(id)
                ?.textContent.includes(`settings.rules.${rule}`),
            ),
        );
      }
      await click(env.button("settings.branches.common.saveTask"));
      assert.deepEqual(server.patches, []);
    } finally {
      await env.close();
    }
  });

test("discard requires confirmation and clears only the open task", async () => {
  const baseline = baseSettings();
  const env = await open("financial", {
    session: {
      baseline,
      draft: { serviceFeePercent: 12, allowDiscounts: true },
    },
  });
  try {
    await env.panel("service");
    await click(env.button("settings.kit.footer.discard"));
    assert.equal(env.control("serviceFeePercent").value, "12");
    await waitFor(() => env.button("settings.kit.footer.keepEditing"));
    await click(env.button("settings.kit.footer.keepEditing"));
    assert.equal(env.state.session.draft.serviceFeePercent, 12);
    await click(env.button("settings.kit.footer.discard"));
    await click(env.button("settings.kit.footer.discardConfirm"));
    assert.deepEqual(env.state.session.draft, { allowDiscounts: true });
    assert.deepEqual(server.patches, []);
  } finally {
    await env.close();
  }
});

test("coupled rules can be changed together in one valid request", async () => {
  const env = await open("print", {
    server: {
      settings: {
        ...baseSettings(),
        printKitchenTickets: true,
        autoPrintKitchenOnOrderSent: true,
      },
    },
  });
  try {
    await env.panel("kitchen");
    await click(env.control("printKitchenTickets"));
    assert.equal(
      env.button("settings.branches.common.saveTask").disabled,
      true,
    );
    await click(env.control("autoPrintKitchenOnOrderSent"));
    assert.equal(
      env.button("settings.branches.common.saveTask").disabled,
      false,
    );
    await click(env.button("settings.branches.common.saveTask"));
    await waitFor(() => env.state.session === null);
    assert.deepEqual(server.patches, [
      { printKitchenTickets: false, autoPrintKitchenOnOrderSent: false },
    ]);
  } finally {
    await env.close();
  }
});

test("a snapshot older than five minutes cannot save until refreshed", async () => {
  const env = await open();
  try {
    await env.panel("service");
    await input(env.control("serviceFeePercent"), "12");
    await act(async () => {
      env.client.setQueryData(
        ["branch-settings"],
        { ...server.settings },
        { updatedAt: Date.now() - 6 * 60_000 },
      );
    });
    await flush();
    assert.equal(env.control("serviceFeePercent").disabled, true);
    assert.equal(
      env.button("settings.branches.common.saveTask").disabled,
      true,
    );
    assert.equal(env.control("serviceFeePercent").value, "12");
    assert.deepEqual(server.patches, []);
    await act(async () => {
      await env.client.refetchQueries({ queryKey: ["branch-settings"] });
    });
    await flush();
    assert.equal(env.control("serviceFeePercent").disabled, false);
    assert.equal(
      env.button("settings.branches.common.saveTask").disabled,
      false,
    );
  } finally {
    await env.close();
  }
});

test("read-only and stale snapshots cannot write; an expired snapshot preserves edits", async () => {
  const readonly = await open("financial", { canManage: false });
  try {
    await readonly.panel("courtesy");
    assert.equal(readonly.control("allowCourtesy").disabled, true);
    await click(readonly.control("allowCourtesy"));
    assert.equal(readonly.state.session, null);
    assert.deepEqual(server.patches, []);
    assert.equal(readonly.button("settings.branches.common.saveTask"), null);
  } finally {
    await readonly.close();
  }
  const env = await open();
  try {
    await env.panel("service");
    await input(env.control("serviceFeePercent"), "12");
    online = false;
    await act(async () => {
      env.client.setQueryData(["branch-settings"], { ...server.settings });
    });
    await flush();
    assert.equal(env.control("serviceFeePercent").disabled, true);
    assert.equal(env.control("serviceFeePercent").value, "12");
    assert.equal(
      env.button("settings.branches.common.saveTask").disabled,
      true,
    );
    await click(env.button("settings.branches.common.saveTask"));
    assert.deepEqual(server.patches, []);
  } finally {
    await env.close();
  }
});

test("help, descriptions, sensitive warnings and server errors remain available at each field", async () => {
  const env = await open("financial", {
    server: { writeError: new Error("Save refused") },
  });
  try {
    await env.panel("courtesy");
    const node = env.control("allowCourtesy");
    const row = node.closest("[data-setting-key]");
    const ids = node.getAttribute("aria-describedby").split(" ");
    assert.ok(
      ids.some(
        (id) =>
          document.getElementById(id)?.textContent ===
          "settings.config.fields.allowCourtesy.description",
      ),
    );
    assert.ok(
      ids.some(
        (id) =>
          document.getElementById(id)?.textContent ===
          "settings.config.warnings.financial",
      ),
    );
    const help = row.querySelector("button[aria-expanded]");
    await click(help);
    assert.equal(help.getAttribute("aria-expanded"), "true");
    assert.match(
      document.getElementById(help.getAttribute("aria-controls")).textContent,
      /settings.branches.financial.panels.courtesy.where/,
    );
    await click(node);
    await click(env.button("settings.branches.common.saveTask"));
    await waitFor(() => node.getAttribute("aria-invalid") === "true");
    assert.ok(
      node
        .getAttribute("aria-describedby")
        .split(" ")
        .some(
          (id) => document.getElementById(id)?.textContent === "Save refused",
        ),
    );
    assert.equal(env.state.session.draft.allowCourtesy, true);
  } finally {
    await env.close();
  }
});

test("discard after a refused save clears that task's error and never retries implicitly", async () => {
  const env = await open("financial", {
    server: { writeError: new Error("Save refused") },
  });
  try {
    await env.panel("service");
    await input(env.control("serviceFeePercent"), "12");
    await click(env.button("settings.branches.common.saveTask"));
    await waitFor(() => env.button("settings.kit.footer.retry"));
    assert.equal(server.patches.length, 1);
    await click(env.button("settings.kit.footer.discard"));
    await click(env.button("settings.kit.footer.discardConfirm"));
    assert.equal(env.state.session, null);
    assert.equal(env.control("serviceFeePercent").value, "10");
    assert.notEqual(
      env.control("serviceFeePercent").getAttribute("aria-invalid"),
      "true",
    );
    assert.equal(env.button("settings.kit.footer.retry"), null);
    assert.doesNotMatch(
      env.q('[data-panel-host="service"]').textContent,
      /Save refused/,
    );
    assert.equal(server.patches.length, 1, "discard sends no network request");
  } finally {
    await env.close();
  }
});

test("printer devices remain reachable when branch settings cannot be read", async () => {
  const env = await open("print", {
    server: { error: new Error("settings unavailable") },
  });
  try {
    const nav = () =>
      [...env.view.element.querySelectorAll("button")].find((node) =>
        node.textContent.includes(
          "settings.branches.print.panels.devices.title",
        ),
      );
    await waitFor(nav);
    await click(nav());
    await env.panel("devices");
    assert.ok(env.q("[data-printer-routes]"));
    assert.deepEqual(server.patches, []);
  } finally {
    await env.close();
  }
});

/*
 * PRONTO DO PEDIDO (15/11/2026). Os campos ficam no `BranchTaskPanel`; as
 * notas, o tempo da Loja, as 4 partes do celular e a cena chegam pelo pedaco
 * preguicoso `BranchReadyExtras`. O primeiro teste roda com o pedaco fora do
 * ar: precisa vir antes de qualquer outro que o carregue, porque um pedaco
 * que chegou fica no cache do harness (como no navegador).
 */
const readyForm = (env) => env.q('[data-panel-host="ready"] form.gbr-task');
const readyRadio = (env, value) =>
  env.q(`[data-setting-key="readyAuthority"] input[value="${value}"]`);
/** Os ids que algum aria-describedby do formulario cita e que nao existem. */
const missingDescribedIds = (form) =>
  [...form.querySelectorAll("[aria-describedby]")].flatMap((node) =>
    node
      .getAttribute("aria-describedby")
      .split(/\s+/)
      .filter((id) => id && !document.getElementById(id))
      .map((id) => `${node.tagName.toLowerCase()}#${id}`),
  );

test("sem o pedaco preguicoso o Pronto do pedido ainda salva, nenhuma parte some, e Tentar novamente traz o resto", async () => {
  readyChunkDown = true;
  const env = await open("production");
  try {
    await env.panel("ready");
    await waitFor(() =>
      env.q('[data-panel-host="ready"] .gbr-ready-fail button'),
    );
    const form = readyForm(env);
    assert.equal(
      form.hasAttribute("data-ready-part"),
      false,
      "sem a troca de partes, o celular mostra tudo",
    );
    assert.equal(env.q(".gbr-ready-parts"), null);
    // H5b-6 (16/11/2026): a dica de cada cartao mora no pedaco. Sem ele, o
    // radio nao cita id que nao existe.
    assert.deepEqual(missingDescribedIds(readyForm(env)), []);
    for (const value of ["KITCHEN_SCREEN", "TIME_CONFIRM"])
      assert.equal(
        readyRadio(env, value).hasAttribute("aria-describedby"),
        false,
        `${value} sem a dica nao tem aria-describedby`,
      );
    for (const key of [
      "readyAuthority",
      "readyClockCounter",
      "readyOverdueAlert",
    ])
      assert.ok(env.q(`[data-setting-key="${key}"]`), key);
    assert.match(
      env.q('[data-panel-host="ready"] .gbr-ready-fail').textContent,
      /common\.loadFailed/,
    );
    await click(readyRadio(env, "TIME_CONFIRM"));
    await click(env.button("settings.branches.common.saveTask"));
    await waitFor(() => server.patches.length === 1);
    assert.deepEqual(server.patches, [{ readyAuthority: "TIME_CONFIRM" }]);
    readyChunkDown = false;
    await click(env.q('[data-panel-host="ready"] .gbr-ready-fail button'));
    await waitFor(() => env.q(".gbr-ready-parts"));
    assert.equal(env.q('[data-panel-host="ready"] .gbr-ready-fail'), null);
    assert.equal(readyForm(env).getAttribute("data-ready-part"), "who");
    // De volta, o pedaco traz a dica, e o radio passa a cita-la.
    await waitFor(
      () =>
        readyForm(env).querySelectorAll(".gbr-choice__hint").length === 2,
    );
    assert.deepEqual(missingDescribedIds(readyForm(env)), []);
    for (const value of ["KITCHEN_SCREEN", "TIME_CONFIRM"])
      assert.equal(
        document.getElementById(
          readyRadio(env, value).getAttribute("aria-describedby"),
        )?.textContent,
        `settingsReady.cards.${value}`,
      );
  } finally {
    readyChunkDown = false;
    await env.close();
  }
});

test("a tarefa Pronto do pedido salva so os 3 campos e guarda o rascunho das outras tarefas", async () => {
  const baseline = baseSettings();
  const env = await open("production", {
    session: { baseline, draft: { lateOrderThresholdMinutes: 20 } },
  });
  try {
    await env.panel("ready");
    const group = env.q(
      '[data-setting-key="readyAuthority"] [role="radiogroup"]',
    );
    assert.ok(group, "readyAuthority e um radiogroup de cartoes");
    const labelId = group.getAttribute("aria-labelledby");
    assert.equal(
      document.getElementById(labelId)?.textContent,
      "settings.config.fields.readyAuthority.label",
    );
    assert.equal(readyRadio(env, "KITCHEN_SCREEN").checked, true);
    assert.equal(
      readyRadio(env, "KITCHEN_SCREEN")
        .closest(".gbr-choice")
        .getAttribute("data-on"),
      "true",
    );
    await click(readyRadio(env, "TIME_CONFIRM"));
    assert.equal(readyRadio(env, "TIME_CONFIRM").checked, true);
    assert.equal(
      readyRadio(env, "KITCHEN_SCREEN")
        .closest(".gbr-choice")
        .hasAttribute("data-on"),
      false,
    );
    await click(env.control("readyClockCounter"));
    await input(env.control("readyOverdueAlert"), "AFTER_5");
    assert.deepEqual(
      [...env.control("readyOverdueAlert").options].map((item) => item.value),
      ["AT_DEADLINE", "AFTER_5", "AFTER_10", "OFF"],
    );
    await click(env.button("settings.branches.common.saveTask"));
    await waitFor(() => server.patches.length === 1);
    assert.deepEqual(server.patches, [
      {
        readyAuthority: "TIME_CONFIRM",
        readyClockCounter: true,
        readyOverdueAlert: "AFTER_5",
      },
    ]);
    await waitFor(
      () => !Object.hasOwn(env.state.session?.draft ?? {}, "readyAuthority"),
    );
    assert.deepEqual(env.state.session.draft, {
      lateOrderThresholdMinutes: 20,
    });
  } finally {
    await env.close();
  }
});

test("as 4 partes do celular trocam por data-part, sem medir tamanho, e os cartoes ganham a dica", async () => {
  const env = await open("production");
  try {
    await env.panel("ready");
    await waitFor(() => env.q(".gbr-ready-parts"));
    const form = readyForm(env);
    assert.equal(form.getAttribute("data-ready-part"), "who");
    const parts = () =>
      Object.fromEntries(
        [...form.children]
          .filter((node) => node.hasAttribute("data-part"))
          .map((node) => [
            node.getAttribute("data-setting-key") ??
              node.className.split(" ").find((name) => name.startsWith("gbr-")),
            node.getAttribute("data-part"),
          ]),
      );
    await waitFor(() =>
      [...form.children].some(
        (node) => node.getAttribute("data-part") === "time",
      ),
    );
    assert.deepEqual(parts(), {
      "gbr-task-intro": "who",
      "gbr-ready-callout": "who",
      readyAuthority: "who",
      "gbr-ready-time": "time",
      readyClockCounter: "more",
      readyOverdueAlert: "more",
      "gbr-ready-scene": "scene",
    });
    const pressed = () =>
      [...env.q(".gbr-ready-parts").querySelectorAll("button")]
        .filter((node) => node.getAttribute("aria-pressed") === "true")
        .map((node) => node.textContent);
    assert.deepEqual(pressed(), ["settingsReady.parts.who"]);
    for (const [label, part] of [
      ["settingsReady.parts.time", "time"],
      ["settingsReady.parts.more", "more"],
      ["settingsReady.parts.scene", "scene"],
      ["settingsReady.parts.who", "who"],
    ]) {
      await click(env.button(label));
      assert.equal(form.getAttribute("data-ready-part"), part);
      assert.deepEqual(pressed(), [label]);
    }
    await waitFor(
      () =>
        env
          .q('[data-setting-key="readyAuthority"]')
          .querySelectorAll(".gbr-choice__hint").length === 2,
    );
    for (const value of ["KITCHEN_SCREEN", "TIME_CONFIRM"]) {
      const hint = document.getElementById(
        readyRadio(env, value).getAttribute("aria-describedby"),
      );
      assert.equal(hint?.textContent, `settingsReady.cards.${value}`);
    }
    assert.match(
      env.q('[data-setting-key="readyClockCounter"]').textContent,
      /settingsReady\.counter\.always/,
    );
    assert.match(
      env.q('[data-setting-key="readyOverdueAlert"]').textContent,
      /settingsReady\.who/,
    );
    assert.deepEqual(server.patches, [], "trocar de parte nunca grava");
  } finally {
    await env.close();
  }
});

test("o Mudar na Loja so existe para quem abre a Loja (branch.manage) e o tempo de preparo e so lido", async () => {
  const without = await open("production");
  try {
    await without.panel("ready");
    await waitFor(() => without.q(".gbr-ready-time"));
    assert.match(
      without.q(".gbr-ready-time").textContent,
      /settingsReady\.time\.fact\|\{"min":40,"max":60\}/,
    );
    assert.equal(without.button("settingsReady.time.change"), null);
    assert.equal(
      without.q('[data-setting-key="publicStorePrepMinutesMin"]'),
      null,
      "o campo mora na Loja e nao e duplicado aqui",
    );
  } finally {
    await without.close();
  }
  const opened = [];
  const env = await open("production", {
    onOpenStorefront: () => opened.push("storefront"),
  });
  try {
    await env.panel("ready");
    await waitFor(() => env.button("settingsReady.time.change"));
    assert.match(
      env.q(".gbr-ready-time").textContent,
      /settingsReady\.time\.range\|\{"min":55,"max":75\}/,
      "a regua mostra a faixa do cliente da entrega (a loja soma 15 min)",
    );
    await click(env.button("settingsReady.time.change"));
    assert.deepEqual(opened, ["storefront"]);
    assert.deepEqual(server.patches, []);
  } finally {
    await env.close();
  }
});
