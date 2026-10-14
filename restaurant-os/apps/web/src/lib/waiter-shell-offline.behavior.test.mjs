import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  click,
  deferred,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { loadCjs } from "./testing/load-cjs.mjs";

/*
 * O SHELL DO GARCOM DIZ A VERDADE SOBRE A FILA — montado (auditoria de
 * testes, item 12, fase 2, continuacao).
 *
 * `waiter-offline-contract.test.mjs` procurava no texto do `WaiterShell` a
 * ordem do ternario de estados, o `registerOfflineFlushToken`, o listener de
 * `offline`, o `.filter(... "server_rejected")`, o `canRetry`, o
 * `await flushOfflineQueue` do logout e o `role="alertdialog"`. Aqui o
 * `WaiterShell` real roda sobre uma fila dublada (o kernel tem prova propria
 * em `packages/offline-sync`): aparelho que nao grava vem antes de
 * "pendente"; o evento `offline` muda o selo; falha lista item a item o que o
 * SERVIDOR recusou e nao promete replay; acao velha e dita como velha; a
 * confirmacao de sincronizado vem do contador do servidor, nao da fila
 * vazia; sair com fila espera o flush e decide pelo snapshot relido; e a
 * fila de outro operador aparece.
 */
let model;
const calls = [];
const translate = (key, values) =>
  values && Object.keys(values).length > 0
    ? `${key}${JSON.stringify(values)}`
    : key;
const user = {
  id: "u1",
  tenantId: "t1",
  branchId: "b1",
  name: "Ana",
  email: "ana@example.test",
  permissions: [],
};
const scope = { tenantId: "t1", branchId: "b1", userId: "u1" };
const entry = (id, labelKey = "waiter.offline.addItem") => ({
  id,
  labelKey,
  idempotencyKey: `key-${id}`,
  createdAt: "2026-10-11T12:00:00.000Z",
  attempts: 0,
  spec: { path: "/orders/order-1/items", method: "POST", body: {} },
});
const snapshot = (overrides = {}) => ({
  pending: [],
  flushing: false,
  droppedCount: 0,
  dropped: [],
  conflictCount: 0,
  staleCount: 0,
  appliedCount: 0,
  storageBlocked: false,
  ...overrides,
});

window.scrollTo = () => {};
window.confirm = () => {
  throw new Error("o PWA nao decide perda de pedido com confirm nativo");
};

const { WaiterShell } = loadCjs("waiter/WaiterShell.tsx", {
  define: { "import.meta.env.DEV": "false" },
  stubs: {
    "react-i18next": { useTranslation: () => ({ t: translate }) },
    "react-router-dom": {
      NavLink: ({ children, to }) =>
        React.createElement("a", { href: to }, children),
      Outlet: () => null,
      useLocation: () => ({ pathname: "/tables" }),
    },
    "../auth/use-auth": {
      useAuth: () => ({
        user,
        token: "tok",
        logout: () => calls.push(["logout"]),
      }),
    },
    "../lib/retryable-lazy": { retryableLazyComponent: () => () => null },
    "../lib/haptics": {
      haptic() {},
      hapticsEnabled: () => true,
      setHapticsEnabled() {},
    },
    "../lib/keyboard-inset": { watchKeyboardInset: () => () => {} },
    "../realtime/use-realtime": { useRealtime: () => model.realtime },
    "../components/help/StandaloneHelpEntry": {
      StandaloneHelpEntry: () => null,
    },
    "./offline-queue": {
      clearDroppedCount: (value) => calls.push(["clear", value]),
      flushOfflineQueue: async (token, value) => {
        calls.push(["flush", token, value]);
        if (model.flushGate) await model.flushGate.promise;
      },
      offlineQueueScopeFor: (value) =>
        value
          ? {
              tenantId: value.tenantId,
              branchId: value.branchId,
              userId: value.id,
            }
          : null,
      offlineQueueSnapshot: () => model.offline,
      orphanOfflineQueues: () => model.orphans,
      registerOfflineFlushToken: (token, value) =>
        calls.push(["register", token, value]),
      useOfflineQueue: () => model.offline,
    },
    "./waiter-demo-data": {
      useWaiterDemo: () => ({ demoMode: false, enterDemo() {}, exitDemo() {} }),
    },
    "./waiter-data": {
      isWaiterOnly: () => false,
      prioritiesFromTables: () => [],
      useWaiterClock: () => 0,
      useWaiterTables: () => ({ data: [] }),
    },
  },
});

async function open(offline, extra = {}) {
  calls.length = 0;
  model = {
    offline: snapshot(offline),
    realtime: {
      connected: true,
      connecting: false,
      reconnect: () => calls.push(["reconnect"]),
    },
    orphans: { operators: 0, items: 0, oldestAt: null },
    flushGate: null,
    ...extra,
  };
  const view = await mount(WaiterShell);
  return {
    view,
    badge: () => view.element.querySelector(".wt-offline-badge"),
    notice: () => view.element.querySelector(".wt-connection-notice"),
    button: (text) =>
      [...view.element.querySelectorAll("button")].find((node) =>
        node.textContent.includes(text),
      ) ?? null,
    async publish(offline) {
      model.offline = snapshot(offline);
      await view.render({});
    },
  };
}
const named = (kind) => calls.filter((call) => call[0] === kind);

test("aparelho que nao grava vem antes de 'pendente': nada a re-tentar", async () => {
  const env = await open({ storageBlocked: true, pending: [entry("e1")] });
  try {
    assert.match(env.badge().className, /is-blocked/);
    assert.equal(
      env.badge().getAttribute("aria-label"),
      "waiter.shell.storageBlocked",
    );
    assert.equal(env.badge().disabled, true);
    assert.equal(env.notice().getAttribute("role"), "alert");
    assert.match(env.notice().textContent, /waiter\.shell\.storageBlockedBody/);
    assert.ok(
      env.notice().querySelector("button") == null,
      "sem replay a prometer",
    );
  } finally {
    await env.view.unmount();
  }
});

test("pendente: o shell registra token e identidade e o repetir drena a fila", async () => {
  const env = await open({ pending: [entry("e1"), entry("e2")] });
  try {
    assert.deepEqual(named("register")[0], ["register", "tok", scope]);
    assert.match(env.badge().className, /is-pending/);
    assert.equal(
      env.badge().getAttribute("aria-label"),
      'waiter.offline.pending{"count":2}',
    );
    const flushesOnMount = named("flush").length;
    await click(env.button("waiter.shell.retry"));
    assert.equal(named("flush").length, flushesOnMount + 1);
    assert.deepEqual(named("flush").at(-1), ["flush", "tok", scope]);
  } finally {
    await env.view.unmount();
  }
});

test("o evento offline muda o selo, e offline nao promete repetir", async () => {
  const env = await open({ pending: [entry("e1")] });
  try {
    await act(async () => {
      window.dispatchEvent(new window.Event("offline"));
    });
    assert.match(env.badge().className, /is-offline/);
    assert.equal(
      env.badge().getAttribute("aria-label"),
      'waiter.offline.offlinePending{"count":1}',
    );
    assert.ok(env.notice().querySelector("button") == null);
    await act(async () => {
      window.dispatchEvent(new window.Event("online"));
    });
    assert.match(env.badge().className, /is-pending/);
  } finally {
    await env.view.unmount();
  }
});

test("recusa do servidor: alerta com o que caiu, item a item, sem replay; dispensar limpa", async () => {
  const env = await open({
    droppedCount: 2,
    staleCount: 1,
    dropped: [
      {
        reason: "server_rejected",
        status: 422,
        labelKey: "waiter.offline.addItem",
        summary: "1x Picanha · Mesa 12",
      },
      { reason: "stale", labelKey: "waiter.offline.sendOrder" },
    ],
  });
  try {
    assert.match(env.badge().className, /is-failed/);
    const notice = env.notice();
    assert.equal(notice.getAttribute("role"), "alert");
    assert.match(notice.textContent, /waiter\.shell\.failedBody\{"count":2\}/);
    assert.deepEqual(
      [...notice.querySelectorAll("li")].map((node) => node.textContent),
      ['waiter.shell.rejectedItem{"item":"1x Picanha · Mesa 12"}'],
    );
    assert.ok(
      env.button("waiter.shell.retry") == null,
      "falha nao promete um replay que nao existe",
    );
    const dismiss = notice.querySelector(
      'button[aria-label^="waiter.offline.droppedAria"]',
    );
    await click(dismiss);
    assert.deepEqual(named("clear"), [["clear", scope]]);
  } finally {
    await env.view.unmount();
  }
});

test("acao retirada por idade e dita como velha, nao como recusada", async () => {
  const env = await open({
    droppedCount: 1,
    staleCount: 1,
    dropped: [{ reason: "stale", labelKey: "waiter.offline.sendOrder" }],
  });
  try {
    assert.match(
      env.notice().textContent,
      /waiter\.shell\.staleBody\{"count":1\}/,
    );
    assert.doesNotMatch(env.notice().textContent, /failedBody/);
  } finally {
    await env.view.unmount();
  }
});

test("'sincronizado' vem do contador do servidor; fila que esvazia sozinha nao confirma nada", async () => {
  const env = await open({ pending: [entry("e1"), entry("e2")] });
  try {
    // Uma saiu da fila por recusa: a fila encolheu, nada foi aplicado.
    await env.publish({
      pending: [entry("e2")],
      droppedCount: 1,
      dropped: [
        { reason: "server_rejected", labelKey: "waiter.offline.addItem" },
      ],
    });
    assert.ok(env.view.element.querySelector(".wt-sync-confirmation") == null);
    // A outra o servidor aplicou.
    await env.publish({ pending: [], appliedCount: 1 });
    await waitFor(() =>
      env.view.element.querySelector(".wt-sync-confirmation"),
    );
    assert.equal(
      env.view.element.querySelector(".wt-sync-confirmation").textContent,
      'waiter.shell.actionsSynced{"count":1}',
    );
  } finally {
    await env.view.unmount();
  }
});

test("sair com fila espera o flush e decide pelo snapshot RELIDO", async () => {
  const gate = deferred();
  const env = await open({ pending: [entry("e1")] }, { flushGate: gate });
  try {
    await click(env.button("waiter.shell.logout"));
    assert.ok(
      env.button("waiter.shell.logoutFlushing")?.disabled,
      "o botao diz que esta enviando",
    );
    assert.deepEqual(named("logout"), [], "ninguem sai com a passada no meio");
    // O flush drenou a fila: o snapshot relido esta vazio, o do render nao.
    model.offline = snapshot({ pending: [] });
    await act(async () => gate.resolve());
    await waitFor(() => named("logout").length === 1, "sai depois do flush");
    assert.ok(env.view.element.querySelector('[role="alertdialog"]') == null);
  } finally {
    await env.view.unmount();
  }
});

test("flush que nao esvazia: pergunta em alertdialog, com o que fica e as duas saidas", async () => {
  const env = await open({
    pending: [
      entry("e1"),
      entry("e2"),
      entry("e3", "waiter.offline.sendOrder"),
    ],
  });
  try {
    await click(env.button("waiter.shell.logout"));
    await waitFor(
      () => env.view.element.querySelector('[role="alertdialog"]'),
      "a pergunta aparece",
    );
    const dialog = env.view.element.querySelector('[role="alertdialog"]');
    assert.match(dialog.textContent, /waiter\.shell\.logoutPendingWarning/);
    assert.deepEqual(
      [...dialog.querySelectorAll("li")].map((node) => node.textContent),
      ["waiter.offline.addItem · 2", "waiter.offline.sendOrder · 1"],
    );
    assert.deepEqual(named("logout"), [], "sair com fila nunca e silencioso");
    const oldConfirm = env.button("waiter.shell.logoutAnyway");
    await click(env.button("waiter.shell.logoutStay"));
    assert.ok(dialog.closest('[inert][aria-hidden="true"]'));
    await click(oldConfirm);
    assert.deepEqual(named("logout"), []);
    await click(env.button("waiter.shell.logout"));
    await waitFor(() => env.button("waiter.shell.logoutAnyway"));
    assert.notEqual(env.view.element.querySelector('[role="alertdialog"]'), dialog);
    await click(env.button("waiter.shell.logoutAnyway"));
    assert.equal(named("logout").length, 1);
  } finally {
    await env.view.unmount();
  }
});

test("fila presa na chave de outro operador aparece para quem entrou", async () => {
  const env = await open(
    {},
    {
      orphans: { operators: 1, items: 3, oldestAt: "2026-10-11T10:00:00.000Z" },
    },
  );
  try {
    const alert = [...env.view.element.querySelectorAll('[role="alert"]')].find(
      (node) => node.textContent.includes("waiter.shell.orphanQueueBody"),
    );
    assert.ok(alert, "o aviso de fila alheia");
    assert.match(alert.textContent, /"count":3/);
  } finally {
    await env.view.unmount();
  }
});

test("a navegacao de baixo tem so Mesas e Agora, e a raiz do shell e escopo V2", async () => {
  const env = await open({});
  try {
    const nav = env.view.element.querySelector("nav.wt-bottomnav");
    assert.deepEqual(
      [...nav.querySelectorAll("a")].map((link) => link.getAttribute("href")),
      ["/tables", "/orders"],
    );
    // A raiz do shell e um escopo V2: sem ele os tokens --ros-* nao resolvem
    // (flat-surface-contract procurava o atributo no texto).
    assert.equal(
      env.view.element
        .querySelector(".wt-app")
        ?.getAttribute("data-ui-version"),
      "2",
    );
  } finally {
    await env.view.unmount();
  }
});

test("socket caido com a fila vazia: o selo diz 'reconectando' e repetir reconecta o tempo real", async () => {
  const env = await open({});
  try {
    model.realtime = {
      connected: false,
      connecting: false,
      reconnect: () => calls.push(["reconnect"]),
    };
    await env.view.render({});
    assert.match(env.badge().className, /is-degraded/);
    assert.equal(
      env.badge().getAttribute("aria-label"),
      "waiter.shell.reconnecting",
    );
    assert.match(env.notice().textContent, /waiter\.shell\.realtimeBody/);
    await click(env.button("waiter.shell.retry"));
    assert.deepEqual(named("reconnect"), [["reconnect"]]);
    assert.deepEqual(named("flush"), [], "fila vazia: nada a drenar");
  } finally {
    await env.view.unmount();
  }
});
