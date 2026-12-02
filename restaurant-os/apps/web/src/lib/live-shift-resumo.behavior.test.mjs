import assert from "node:assert/strict";
import test from "node:test";
import { click, loadComponent, mount } from "./test-support/component-harness.mjs";

const OPENED_AT = "2026-11-27T13:00:00.000Z";
/** As permissoes de quem esta logado: o detalhe as le quando a prop nao vem. */
const permissions = new Set();

function fixture({ channelResult } = {}) {
  const queries = [];
  const apiCalls = [];
  const stubs = {
    // O texto do resumo viaja com o detalhe (`live-shift-locale.ts`); o t() daqui devolve a chave.
    "./live-shift-locale": {},
    "../../auth/use-auth": { useAuth: () => ({ token: null }) },
    "../../auth/permissions": {
      usePermissions: () => ({ can: (permission) => permissions.has(permission) }),
    },
    // Devolve a chave com as opcoes: o teste ve QUAL texto foi pedido.
    "react-i18next": {
      useTranslation: () => ({
        t: (key, options) =>
          options && "count" in options ? `${key}:${options.count}` : key,
      }),
    },
    "@tanstack/react-query": {
      useQuery: (options) => {
        queries.push(options);
        return channelResult ?? { isSuccess: false, isError: false, data: undefined };
      },
    },
    "../../lib/api": {
      api: {
        ordersSummary: (token, query) => {
          apiCalls.push({ token, query });
          return Promise.resolve({ byOrigin: {} });
        },
      },
    },
    "../../ui/formatters": {
      formatCurrency: (cents) => `BRL ${cents}`,
      formatTime: () => "10:00",
      formatTimeWithSeconds: () => "10:00:01",
      minutesSince: () => 12,
      formatElapsed: () => "12min",
    },
  };
  const LiveShiftDetails = loadComponent(
    "components/layout/LiveShiftDetails.tsx",
    stubs,
  ).default;
  return { LiveShiftDetails, queries, apiCalls };
}

const summary = {
  shift: { status: "OPEN", openedAt: OPENED_AT },
  period: { openedAt: OPENED_AT },
  payments: {
    PIX_EXTERNAL: { count: 2, amountCents: 3000 },
    CASH: { count: 1, amountCents: 1000 },
  },
  totals: {
    grossPaymentsCents: 4000,
    closedBillsCount: 3,
    salesCents: 4000,
    discountsCents: 0,
    ordersCount: 5,
    cancelledOrdersCount: 1,
    cashRegistersCount: 1,
    cashDifferenceCents: 0,
  },
  cashRegisters: [],
};

function props(overrides = {}) {
  return {
    hasOpenShift: true,
    shiftOpenedAt: OPENED_AT,
    openedByName: null,
    openRegistersCount: 1,
    cashStatusLabel: null,
    connection: "connected",
    stateLabel: "Sincronizado",
    lastEventAt: null,
    transport: null,
    isDown: false,
    disconnectReason: null,
    syncBusy: false,
    handleSyncNow: async () => {},
    closePopover() {},
    onViewActivity() {},
    onReconnect() {},
    canCloseShift: false,
    shiftKnown: true,
    onGoToCash() {},
    token: "tok",
    canViewOrders: true,
    shiftSummary: summary,
    ...overrides,
  };
}

const sectionOf = (root) =>
  root.querySelector('[aria-label="shiftSummary.sectionOrders"]');

test("a secao de pedidos so aparece com turno aberto, entre turno e conexao", async () => {
  const f = fixture();
  const app = await mount(f.LiveShiftDetails, props());
  try {
    const sections = [...app.element.querySelectorAll("section")].map((s) =>
      s.getAttribute("aria-label"),
    );
    assert.deepEqual(sections.slice(0, 3), [
      "shell.live.sectionShift",
      "shiftSummary.sectionOrders",
      "shell.live.sectionConnection",
    ]);
    assert.ok(sectionOf(app.element).querySelector(".lsc-orders-line"));

    await app.render(props({ hasOpenShift: false }));
    assert.ok(sectionOf(app.element) === null, "turno fechado: sem secao");

    await app.render(props({ shiftOpenedAt: null }));
    assert.ok(sectionOf(app.element) === null, "sem abertura: sem secao");
  } finally {
    await app.unmount();
  }
});

test("valor nasce escondido, o botao alterna com aria-pressed e mostra metodos e ticket", async () => {
  const f = fixture();
  const app = await mount(f.LiveShiftDetails, props());
  try {
    const section = sectionOf(app.element);
    assert.match(section.textContent, /shiftSummary.valuesHidden/);
    assert.doesNotMatch(section.textContent, /BRL/);
    const button = section.querySelector(".lsc-reveal");
    assert.equal(button.getAttribute("aria-pressed"), "false");
    assert.match(button.textContent, /shiftSummary.showValues/);

    await click(button);
    const open = sectionOf(app.element);
    assert.equal(open.querySelector(".lsc-reveal").getAttribute("aria-pressed"), "true");
    assert.match(open.querySelector(".lsc-reveal").textContent, /shiftSummary.hideValues/);
    assert.match(open.textContent, /BRL 4000/);
    assert.match(open.textContent, /shiftSummary.paymentPix/);
    assert.match(open.textContent, /shiftSummary.paymentCash/);
    assert.doesNotMatch(open.textContent, /shiftSummary.paymentCredit/, "linha zerada some");
    // 4000 / (5 - 1) = 1000
    assert.match(open.textContent, /shiftSummary.averageTicket\s*BRL 1000/);

    await click(open.querySelector(".lsc-reveal"));
    assert.doesNotMatch(sectionOf(app.element).textContent, /BRL/);
  } finally {
    await app.unmount();
  }

  // Remontar (o painel fechou e abriu) volta escondido.
  const again = await mount(f.LiveShiftDetails, props());
  try {
    assert.doesNotMatch(sectionOf(again.element).textContent, /BRL/);
  } finally {
    await again.unmount();
  }
});

test("busca por canal usa a chave e o from da abertura e fica desligada sem permissao", async () => {
  const f = fixture({
    channelResult: { isSuccess: true, isError: false, data: { byOrigin: { IFOOD: 3, PUBLIC_LINK: 5, INTERNAL: 0 } } },
  });
  const app = await mount(f.LiveShiftDetails, props());
  try {
    const last = f.queries.at(-1);
    assert.deepEqual(last.queryKey, ["orders", "summary", "shift", OPENED_AT]);
    assert.equal(last.staleTime, 30_000);
    assert.equal(last.enabled, true);
    await last.queryFn();
    assert.deepEqual(f.apiCalls.at(-1), { token: "tok", query: { from: OPENED_AT } });
    const names = [...app.element.querySelectorAll(".lsc-channel-name")].map((n) => n.textContent);
    assert.deepEqual(names, ["shiftSummary.channelPublicLink", "shiftSummary.channelIfood"]);

    await app.render(props({ canViewOrders: false }));
    assert.equal(f.queries.at(-1).enabled, false);
    assert.equal(app.element.querySelectorAll(".lsc-channel").length, 0);
    assert.ok(app.element.querySelector(".lsc-orders-line"), "contagem continua");

    // Sem a prop vale a permissao de quem esta logado: sem `order.view`, desligado.
    await app.render(props({ canViewOrders: undefined }));
    assert.equal(f.queries.at(-1).enabled, false, "sem order.view fica desligado");
    permissions.add("order.view");
    try {
      await app.render(props({ canViewOrders: undefined }));
      assert.equal(f.queries.at(-1).enabled, true, "com order.view liga sozinho");
      assert.equal(app.element.querySelectorAll(".lsc-channel").length, 2);
    } finally {
      permissions.clear();
    }
  } finally {
    await app.unmount();
  }
});

test("erro na busca por canal omite as barras em silencio", async () => {
  const f = fixture({ channelResult: { isSuccess: false, isError: true, data: undefined } });
  const app = await mount(f.LiveShiftDetails, props());
  try {
    assert.equal(app.element.querySelectorAll(".lsc-channel").length, 0);
    assert.ok(app.element.querySelector(".lsc-orders-line"));
    assert.ok(app.element.querySelector('[role="alert"]') === null);
  } finally {
    await app.unmount();
  }
});
