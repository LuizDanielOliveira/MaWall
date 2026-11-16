import assert from "node:assert/strict";
import test from "node:test";
import {
  click,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const { settingGroups } = loadComponent(
  "components/settings/settings.config.ts",
);
const { BRANCH_TASKS } = loadComponent(
  "components/settings/branch-tabs/branch-model.ts",
);
const catalogs = Object.fromEntries(
  ["pt-BR", "en-US"].map((locale) => [
    locale,
    loadComponent(`i18n/locales/parts/${locale}.settings-branch-examples.ts`)
      .branchExampleLabels,
  ]),
);
// A cena do Pronto do pedido chega com o pedaco preguicoso e o texto dele.
const readyCatalogs = Object.fromEntries(
  ["pt-BR", "en-US"].map((locale) => [
    locale,
    loadComponent(`i18n/locales/parts/${locale}.settingsReady.ts`).default,
  ]),
);
const amount = (cents) => `¤${(cents / 100).toFixed(2)}`;
function baseline() {
  return {
    ...Object.fromEntries(
      settingGroups.flatMap((group) =>
        group.rows.map((field) => [
          field.key,
          field.type === "toggle"
            ? false
            : field.type === "number"
              ? Math.min(field.max ?? Infinity, Math.max(field.min ?? 0, 10))
              : field.options[0].value,
        ]),
      ),
    ),
    lateOrderThresholdMinutes: 15,
    criticalOrderThresholdMinutes: 30,
    defaultReservationDurationMinutes: 120,
    reservationArrivalToleranceMinutes: 15,
    reservationNoShowAfterMinutes: 30,
    // O tempo de preparo da Loja, que a cena do Pronto do pedido le.
    publicStorePrepMinutesMin: 40,
    publicStorePrepMinutesMax: 60,
    publicDeliveryExtraMinutes: 15,
  };
}
async function scene(group, props = {}, values = {}, locale = "pt-BR") {
  const catalog = catalogs[locale];
  const calls = [];
  const context = {
    props: {
      group: settingGroups.find((item) => item.id === group),
      onSessionChange: (...args) => calls.push(args),
    },
    engine: { data: { ...baseline(), ...values } },
    tasks: BRANCH_TASKS[group],
  };
  const t = (path, variables = {}) => {
    if (path === "settings.branches.common.previewDraft") return "Rascunho";
    const found = (
      path.startsWith("settingsReady.")
        ? path.split(".")
        : path.replace(/^settings\.branchExamples\./, "").split(".")
    ).reduce(
      (value, part) => value?.[part],
      path.startsWith("settingsReady.") ? readyCatalogs[locale] : catalog,
    );
    return typeof found === "string"
      ? found.replace(/\{\{(\w+)\}\}/g, (_match, name) =>
          String(variables[name]),
        )
      : path;
  };
  const { BranchScenario } = loadComponent(
    "components/settings/branch-tabs/BranchScenario.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t }) },
      "./branch-context": { useBranchTab: () => context },
      "../../../ui/formatters": { formatCurrency: amount },
      // O pedaco do Pronto do pedido registra o texto na instancia padrao.
      i18next: { addResourceBundle: () => {} },
    },
  );
  return { ...(await mount(BranchScenario, props)), calls, context, catalog };
}

for (const locale of ["pt-BR", "en-US"]) {
  // 27 de antes + o Pronto do pedido, cuja cena chega por import(): o teste
  // espera o pedaco e confere o texto dele tambem.
  test(`as 28 tarefas possuem exemplo resolvido em ${locale}, sem operacao nem rascunho por abrir`, async () => {
    let count = 0;
    for (const [group, tasks] of Object.entries(BRANCH_TASKS)) {
      for (const task of tasks) {
        count++;
        const view = await scene(group, { task: task.id }, {}, locale);
        try {
          if (task.id === "ready")
            await waitFor(() => view.element.querySelector(".bex-ready"));
          assert.equal(
            view.element.textContent.includes("settingsReady."),
            false,
            `${group}.${task.id}`,
          );
          assert.equal(
            view.element
              .querySelector(".bex-scene")
              .getAttribute("data-example-task"),
            task.id,
          );
          assert.equal(
            view.element.textContent.includes("settings.branchExamples"),
            false,
            `${group}.${task.id}`,
          );
          assert.equal(view.element.textContent.includes("NaN"), false);
          assert.equal(view.element.querySelector(".skit-pill--warn"), null);
          assert.deepEqual(view.calls, []);
        } finally {
          await view.unmount();
        }
      }
    }
    assert.equal(count, 28);
  });
}

test("vias da impressao automatica: uma folha por via, comandas antes das vias do entregador", async () => {
  const view = await scene(
    "print",
    { task: "copies" },
    { autoPrintTicketCopies: 2, autoPrintCourierCopies: 1 },
  );
  try {
    const papers = [...view.element.querySelectorAll(".bex-copies__paper")];
    assert.deepEqual(
      papers.map((paper) => paper.getAttribute("data-courier")),
      ["false", "false", "true"],
    );
    assert.equal(view.element.querySelector(".bex-invalid"), null);
    assert.match(view.element.textContent, /2×/);
    assert.match(view.element.textContent, /1×/);
  } finally {
    await view.unmount();
  }
  const none = await scene(
    "print",
    { task: "copies" },
    { autoPrintTicketCopies: 1, autoPrintCourierCopies: 0 },
  );
  try {
    assert.equal(none.element.querySelectorAll(".bex-copies__paper").length, 1);
    assert.equal(none.element.querySelector('[data-courier="true"]'), null);
    assert.doesNotMatch(none.element.textContent, /0×/);
  } finally {
    await none.unmount();
  }
});

test("overview usa servico salvo; somente compacto aplica o draft recebido", async () => {
  const view = await scene("financial", { draft: { serviceFeePercent: 12 } });
  try {
    assert.equal(
      view.element.querySelector(".bex-money--total strong").textContent,
      "¤110.00",
    );
    await view.render({
      compact: true,
      task: "service",
      draft: { serviceFeePercent: 12 },
    });
    assert.equal(
      view.element.querySelector(".bex-money--total strong").textContent,
      "¤112.00",
    );
    assert.ok(view.element.querySelector(".skit-pill--warn"));
    assert.deepEqual(view.calls, []);
  } finally {
    await view.unmount();
  }
});

test("campo numerico invalido nunca e convertido em zero nem produz conta enganosa", async () => {
  const view = await scene("financial");
  try {
    for (const value of [
      null,
      undefined,
      "",
      "  ",
      "abc",
      NaN,
      Infinity,
      -1,
      101,
      false,
    ]) {
      await view.render({
        compact: true,
        task: "service",
        draft: { serviceFeePercent: value },
      });
      assert.ok(view.element.querySelector(".bex-invalid"), String(value));
      assert.equal(view.element.querySelector(".bex-money--total"), null);
    }
    await view.render({
      compact: true,
      task: "service",
      draft: { serviceFeePercent: 0 },
    });
    assert.equal(
      view.element.querySelector(".bex-money--total strong").textContent,
      "¤100.00",
      "zero valido e diferente de campo vazio",
    );
    assert.deepEqual(view.calls, []);
  } finally {
    await view.unmount();
  }
});

test("desconto respeita limite e cortesia muda item e total sem herdar o servico", async () => {
  const view = await scene(
    "financial",
    { task: "discounts" },
    { allowDiscounts: true, defaultDiscountLimitPercent: 10 },
  );
  try {
    assert.equal(
      view.element.querySelector(".bex-money--total strong").textContent,
      "—",
    );
    await input(view.element.querySelector('input[type="range"]'), "5");
    assert.equal(
      view.element.querySelector(".bex-money--total strong").textContent,
      "¤95.00",
    );
    await view.render({
      compact: true,
      task: "discounts",
      draft: { allowDiscounts: false },
    });
    assert.equal(
      view.element.querySelector(".bex-money--total strong").textContent,
      "—",
    );
    await view.render({
      compact: true,
      task: "courtesy",
      draft: { allowCourtesy: true, requireCourtesyReason: true },
    });
    assert.equal(
      view.element.querySelector(".bex-money--total strong").textContent,
      "¤80.00",
    );
    assert.ok(
      view.element.textContent.includes(view.catalog.financial.reasonRequired),
    );
    assert.deepEqual(view.calls, []);
  } finally {
    await view.unmount();
  }
});

test("pagamento de exemplo separa saldo e excedente em dinheiro das regras permitidas", async () => {
  const view = await scene("financial", { task: "payments" });
  try {
    assert.equal(
      view.element.querySelector(".bex-money--total strong").textContent,
      "¤40.00",
    );
    assert.ok(
      view.element.textContent.includes(view.catalog.financial.partialOff),
    );
    await input(view.element.querySelector('input[type="range"]'), "120");
    assert.equal(
      view.element.querySelector(".bex-money--total strong").textContent,
      "¤20.00",
    );
    assert.ok(
      view.element.textContent.includes(view.catalog.financial.overOff),
    );
    await view.render({
      compact: true,
      task: "payments",
      draft: { allowOverpayment: true },
    });
    assert.ok(view.element.textContent.includes(view.catalog.financial.overOn));
    assert.deepEqual(view.calls, []);
  } finally {
    await view.unmount();
  }
});

test("fechamento de exemplo muda condicoes locais sem editar as regras do caixa", async () => {
  const view = await scene(
    "cash",
    { task: "closing" },
    {
      blockCashCloseWithPendingBills: true,
      requireCloseNoteOnCashDifference: true,
    },
  );
  try {
    assert.ok(
      view.element.textContent.includes(view.catalog.register.pendingBlocks),
    );
    assert.ok(
      view.element.textContent.includes(view.catalog.register.noteRequired),
    );
    await click(view.element.querySelectorAll('input[type="checkbox"]')[0]);
    assert.ok(view.element.textContent.includes(view.catalog.register.noPending));
    await click(view.element.querySelectorAll('input[type="checkbox"]')[1]);
    assert.ok(
      view.element.textContent.includes(view.catalog.register.noDifference),
    );
    assert.equal(view.context.engine.data.blockCashCloseWithPendingBills, true);
    assert.deepEqual(view.calls, []);
  } finally {
    await view.unmount();
  }
});

test("consumo destaca cada um dos quatro marcos reais do enum", async () => {
  const view = await scene("stock", { task: "consumption" });
  try {
    for (const timing of Object.keys(view.catalog.stock.stages)) {
      await view.render({
        compact: true,
        task: "consumption",
        draft: { stockConsumptionTiming: timing },
      });
      const current = view.element.querySelector(
        '.bex-stages [data-current="true"]',
      );
      assert.ok(
        current.textContent.includes(view.catalog.stock.stages[timing]),
      );
      assert.equal(
        view.element.querySelectorAll('[data-current="true"]').length,
        1,
      );
    }
    await view.render({
      compact: true,
      task: "consumption",
      draft: { stockConsumptionTiming: "INVALID" },
    });
    assert.ok(view.element.querySelector(".bex-invalid"));
  } finally {
    await view.unmount();
  }
});

test("producao usa atraso e critico em escala e muda a classificacao com idade local", async () => {
  const view = await scene("production", { task: "deadlines" });
  try {
    assert.equal(
      view.element.querySelector(".bex-result").getAttribute("data-tone"),
      "late",
    );
    const widths = [
      ...view.element.querySelectorAll(".bex-thresholds > span"),
    ].map((node) => parseFloat(node.style.width));
    assert.ok(Math.abs(widths.reduce((a, b) => a + b, 0) - 100) < 0.001);
    await input(view.element.querySelector('input[type="range"]'), "35");
    assert.equal(
      view.element.querySelector(".bex-result").getAttribute("data-tone"),
      "critical",
    );
    await view.render({
      compact: true,
      task: "deadlines",
      draft: { criticalOrderThresholdMinutes: 40 },
    });
    assert.equal(
      view.element.querySelector(".bex-result").getAttribute("data-tone"),
      "late",
    );
    await view.render({
      compact: true,
      task: "deadlines",
      draft: {
        lateOrderThresholdMinutes: 40,
        criticalOrderThresholdMinutes: 15,
      },
    });
    assert.ok(view.element.querySelector(".bex-invalid"));
    assert.equal(view.element.querySelector(".bex-thresholds"), null);
    assert.deepEqual(view.calls, []);
  } finally {
    await view.unmount();
  }
});

test("reserva usa horarios derivados, ordena marcos e explicita a virada de dia", async () => {
  const view = await scene(
    "reservations",
    { task: "timing" },
    { defaultReservationDurationMinutes: 480 },
  );
  try {
    assert.deepEqual(
      [...view.element.querySelectorAll(".bex-stages strong")].map(
        (node) => node.textContent,
      ),
      ["18:00", "18:15", "18:30", "02:00 (+1 dia)"],
    );
    await view.render({
      compact: true,
      task: "timing",
      draft: {
        defaultReservationDurationMinutes: 15,
        reservationArrivalToleranceMinutes: 30,
        reservationNoShowAfterMinutes: 60,
      },
    });
    assert.deepEqual(
      [...view.element.querySelectorAll(".bex-stages strong")].map(
        (node) => node.textContent,
      ),
      ["18:00", "18:15", "18:30", "19:00"],
    );
    await view.render({
      compact: true,
      task: "timing",
      draft: { reservationNoShowAfterMinutes: 5 },
    });
    assert.ok(view.element.querySelector(".bex-invalid"));
    await view.render({ compact: true, task: "timing", draft: { reservationArrivalToleranceMinutes: 0.5 } });
    assert.ok(view.element.querySelector(".bex-invalid"), "a regra de minutos inteiros nao e desenhada como um horario fracionado");
  } finally {
    await view.unmount();
  }
});

test("temporizadores de mesa tratam zero como desativado e mostram limites atingidos", async () => {
  const view = await scene(
    "tables",
    { task: "timers" },
    {
      occupiedTableAlertMinutes: 30,
      waitingPaymentAlertMinutes: 10,
      dirtyTableAlertMinutes: 0,
    },
  );
  try {
    assert.deepEqual(
      [...view.element.querySelectorAll(".bex-table-states > div")].map(
        (node) => node.getAttribute("data-alert"),
      ),
      ["false", "true", "false"],
    );
    assert.ok(view.element.textContent.includes(view.catalog.tables.disabled));
    await input(view.element.querySelector('input[type="range"]'), "40");
    assert.deepEqual(
      [...view.element.querySelectorAll(".bex-table-states > div")].map(
        (node) => node.getAttribute("data-alert"),
      ),
      ["true", "true", "false"],
    );
  } finally {
    await view.unmount();
  }
});

test("mapa reflete nomes reservas timers e encaixe da grade sem mover mesa real", async () => {
  const view = await scene(
    "map",
    { task: "visibility" },
    {
      showTableTimers: true,
      showReservationBadgesOnMap: true,
      showCustomerNameOnOccupiedTable: true,
      floorMapGridSize: 20,
      floorMapSnapToGrid: true,
    },
  );
  try {
    assert.ok(view.element.textContent.includes(view.catalog.map.sampleName));
    assert.ok(view.element.querySelector(".bex-reservation"));
    await input(view.element.querySelector('input[type="range"]'), "37");
    assert.equal(
      view.element.querySelector('.bex-table[data-state="occupied"] small')
        .textContent,
      "37 min",
    );
    await view.render({
      compact: true,
      task: "visibility",
      draft: {
        showTableTimers: false,
        showReservationBadgesOnMap: false,
        showCustomerNameOnOccupiedTable: false,
      },
    });
    assert.equal(view.element.querySelector(".bex-reservation"), null);
    assert.equal(
      view.element.textContent.includes(view.catalog.map.sampleName),
      false,
    );
    assert.equal(view.element.querySelector('input[type="range"]'), null);
    await view.render({ task: "grid" });
    assert.equal(
      view.element.querySelector("pattern").getAttribute("width"),
      "20",
    );
    assert.equal(
      view.element.querySelector(".bex-table--placed").style.left,
      "60px",
    );
    await view.render({
      compact: true,
      task: "grid",
      draft: { floorMapSnapToGrid: false, floorMapGridSize: 40 },
    });
    assert.equal(
      view.element.querySelector("pattern").getAttribute("width"),
      "40",
    );
    assert.equal(
      view.element.querySelector(".bex-table--placed").style.left,
      "53px",
    );
    assert.deepEqual(view.calls, []);
  } finally {
    await view.unmount();
  }
});

test("impressao mostra destino e gatilho de cada tarefa sem afirmar impressora conectada", async () => {
  const view = await scene("print", { task: "kitchen" });
  try {
    assert.equal(
      view.element.querySelector(".bex-ticket").getAttribute("data-muted"),
      "true",
    );
    await view.render({
      compact: true,
      task: "kitchen",
      draft: { printKitchenTickets: true, autoPrintKitchenOnOrderSent: true },
    });
    assert.ok(view.element.textContent.includes(view.catalog.print.automatic));
    await view.render({
      compact: true,
      task: "bar",
      draft: { printBarTickets: true, autoPrintBarOnOrderSent: false },
    });
    assert.ok(
      view.element
        .querySelector(".bex-ticket__title")
        .textContent.includes(view.catalog.print.bar),
    );
    assert.ok(view.element.textContent.includes(view.catalog.print.manual));
    await view.render({
      compact: true,
      task: "bill",
      draft: { printCustomerBill: true },
    });
    assert.ok(
      view.element
        .querySelector(".bex-ticket__title")
        .textContent.includes(view.catalog.print.bill),
    );
    assert.ok(
      view.element.textContent.includes(view.catalog.print.noDeviceClaim),
    );
    assert.deepEqual(view.calls, []);
  } finally {
    await view.unmount();
  }
});

test("sessao de exemplo respeita timeout zero e nao faz logout ao mudar inatividade", async () => {
  const view = await scene(
    "security",
    { task: "access" },
    { sessionTimeoutMinutes: 15 },
  );
  try {
    await input(view.element.querySelector('input[type="range"]'), "20");
    assert.ok(view.element.textContent.includes(view.catalog.security.expired));
    await view.render({
      compact: true,
      task: "access",
      draft: { sessionTimeoutMinutes: 0 },
    });
    assert.ok(
      view.element.textContent.includes(view.catalog.security.noTimeout),
    );
    assert.deepEqual(view.calls, []);
  } finally {
    await view.unmount();
  }
});
