import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  click,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { loadCatalogCore } from "./locale-catalog.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * O ESTORNO MORTO TEM SAIDA, E O TOAST NAO MENTE — montado (auditoria de
 * testes, item 12, fase 2, continuacao).
 *
 * `estorno-morto-tem-botao.test.mjs` provava isto lendo o `AlertsCenter.tsx` e
 * o `api.ts` como texto (`onSuccess:\s*\(data,\s*input\)`, `kind: "close"[\s\S]
 * {0,200}destructive: true`...). Aqui a central real e montada com o
 * react-query real e o cliente HTTP real (`api.ts`, com o `fetch` trocado por
 * um servidor de mentira): o que se afirma e o que o operador ve, o que vai
 * pela rede e o que o toast diz depois que o servidor responde.
 *
 * O outro lado do fio fica onde ja estava provado por execucao: o servidor
 * recusa confirmacao de outra linha e encerra com a do proprio id
 * (`services/api/src/payments/estorno-morto-tem-saida.spec.ts`), e toda rota
 * que o cliente chama existe num controller (`api-routes-exist-contract`).
 */

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const i18next = require("i18next");

const keyT = (key, options) =>
  typeof options === "string"
    ? key
    : options
      ? `${key} ${Object.values(options).join(" ")}`
      : key;

const formatting = loadComponent("ui/formatters.ts", {
  "../i18n": { __esModule: true, default: { t: keyT } },
});
formatting.configureFormatting({
  locale: "en-US",
  currency: "USD",
  timeZone: "UTC",
});

function realClient() {
  const http = loadComponent("lib/http-contract.ts");
  const errors = loadComponent("lib/api-error.ts", {
    "./http-contract.ts": http,
  });
  return loadComponent("lib/api.ts", {
    "./config": { config: { apiUrl: "http://fixture.invalid" } },
    "../i18n": { __esModule: true, default: { t: (key) => key } },
    "./payment-intent-idempotency.js": {},
    "./cursor-page.js": {},
    "./auth-refresh-policy.js": {},
    "./http-contract": http,
    "./api-error.ts": errors,
  });
}
const apiModule = realClient();

const minutesAgo = (minutes) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

function alert(overrides = {}) {
  return {
    id: "al-refund",
    severity: "CRITICAL",
    status: "OPEN",
    type: "PAYMENT_REFUND_DEAD_LETTER",
    title: "Estorno parado",
    message: "A devolucao esgotou as tentativas",
    entity: "RefundIntent",
    entityId: "ri-77",
    metadata: { refundRef: "digest-irreversivel" },
    module: "SYSTEM",
    target: { section: "alerts", label: "Ocorrencias" },
    createdAt: minutesAgo(5),
    acknowledgedAt: null,
    acknowledgedBy: null,
    resolvedAt: null,
    resolvedBy: null,
    assignedTo: null,
    assignedAt: null,
    snoozedUntil: null,
    snoozedBy: null,
    note: null,
    resolvedReason: null,
    autoResolved: false,
    ...overrides,
  };
}

/** O servidor de mentira: responde pelo caminho e grava o que chegou. */
function fakeServer({ alerts, resolveResult = true }) {
  const sent = [];
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  async function fetch(url, init = {}) {
    const { pathname } = new URL(String(url));
    const method = init.method ?? "GET";
    sent.push({
      method,
      path: pathname,
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    const byId = (id) => alerts.find((row) => row.id === id);
    let match;
    if (method === "GET" && pathname === "/operational-alerts") {
      const status = new URL(String(url)).searchParams.get("status");
      return json(status === "RESOLVED" ? [] : alerts);
    }
    if (
      method === "GET" &&
      pathname === "/operational-alerts/assignable-users"
    ) {
      return json([]);
    }
    if (
      method === "GET" &&
      (match = /^\/operational-alerts\/([^/]+)\/context$/.exec(pathname))
    ) {
      const row = byId(match[1]);
      return json({
        alert: row,
        conditionActive: true,
        target: row.target,
        message: row.message,
        details:
          row.type === "PAYMENT_REFUND_DEAD_LETTER"
            ? { amountCents: 4200, attempts: 6, deadLetteredAt: minutesAgo(30) }
            : {},
      });
    }
    if (
      method === "PATCH" &&
      (match = /^\/operational-alerts\/([^/]+)\/resolve$/.exec(pathname))
    ) {
      const row = byId(match[1]);
      return json({
        alert: row,
        conditionActive: !resolveResult,
        target: row.target,
        message: row.message,
        details: {},
        resolved: resolveResult,
      });
    }
    if (
      method === "POST" &&
      /^\/payments\/refund-intents\/[^/]+\/(redrive|close)$/.test(pathname)
    ) {
      return json({ refundIntent: { id: "ri-77", status: "PENDING" } });
    }
    return json(
      { message: `rota de mentira ausente: ${method} ${pathname}` },
      404,
    );
  }
  return { sent, fetch };
}

async function central({
  alerts = [alert()],
  permissions = ["alert.view", "alert.manage", "bill.payment.reverse"],
  resolveResult = true,
  translate = keyT,
} = {}) {
  const server = fakeServer({ alerts, resolveResult });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = server.fetch;
  const toasts = [];
  const { AlertsCenter } = loadComponent("components/alerts/AlertsCenter.tsx", {
    "react-i18next": { useTranslation: () => ({ t: translate }) },
    "../../lib/api": apiModule,
    "./api": apiModule,
    "../../auth/use-auth": {
      useAuth: () => ({ token: "fixture", user: { id: "u-1", permissions } }),
    },
    "../../realtime/use-realtime": { useRealtime: () => ({ connected: true }) },
    "../../ui/components": {
      useToast: () => ({
        success: (message) => toasts.push(["success", message]),
        danger: (message) => toasts.push(["danger", message]),
      }),
    },
    "../../ui/formatters": formatting,
    // A borda de dado remoto nao e o assunto aqui: deixa o conteudo passar.
    "../remote-data/RemoteDataBoundary": {
      RemoteDataBoundary: ({ children }) => children,
    },
    "../remote-data/use-online-status": { useOnlineStatus: () => true },
  });
  const client = new QueryClient({
    defaultOptions: {
      // gcTime infinito: sem ele o cache agenda um timer de 5 min por
      // mutacao e o processo do teste nao termina.
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(
    AlertsCenter,
    {
      token: "fixture",
      canView: true,
      canManage: permissions.includes("alert.manage"),
      canViewShift: false,
      focusedAlertId: alerts[0]?.id ?? null,
      onNavigate() {},
    },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  const buttons = () => [...view.element.querySelectorAll("button")];
  return {
    ...view,
    sent: server.sent,
    toasts,
    button: (text) =>
      buttons().find((node) => node.textContent.trim() === text),
    trigger: (key) =>
      [...view.element.querySelectorAll(".atw-refund-trigger")].find((node) =>
        node.textContent.includes(key),
      ),
    async ready() {
      await waitFor(
        () =>
          view.element.querySelector(".atw-refund") ||
          buttons().some((node) =>
            node.textContent.includes("alerts.actions.resolve"),
          ),
        "a central nao carregou a ocorrencia",
      );
    },
    async cleanup() {
      await view.unmount();
      client.clear();
      globalThis.fetch = originalFetch;
    },
  };
}

test("resolver que o servidor recusa avisa que NAO resolveu, em vez de comemorar", async () => {
  const view = await central({
    alerts: [
      alert({ id: "al-caixa", type: "CASH_DIFFERENCE", entityId: null }),
    ],
    resolveResult: false,
  });
  try {
    await view.ready();
    await click(view.button("alerts.actions.resolve"));
    await waitFor(
      () => view.toasts.length > 0,
      "nenhum toast depois de resolver",
    );
    assert.deepEqual(view.toasts, [["danger", "alerts.toasts.resolveRefused"]]);
    assert.ok(
      view.sent.some(
        (call) =>
          call.method === "PATCH" &&
          call.path === "/operational-alerts/al-caixa/resolve",
      ),
    );
  } finally {
    await view.cleanup();
  }
});

test("resolver que o servidor confirma ganha o toast de sucesso", async () => {
  const view = await central({
    alerts: [
      alert({ id: "al-caixa", type: "CASH_DIFFERENCE", entityId: null }),
    ],
    resolveResult: true,
  });
  try {
    await view.ready();
    await click(view.button("alerts.actions.resolve"));
    await waitFor(
      () => view.toasts.length > 0,
      "nenhum toast depois de resolver",
    );
    assert.equal(view.toasts.length, 1);
    assert.equal(view.toasts[0][0], "success");
    assert.match(view.toasts[0][1], /^alerts\.toasts\.resolved/);
  } finally {
    await view.cleanup();
  }
});

test("o estorno morto tem as duas saidas na tela, e encerrar sem devolver parece destrutivo", async () => {
  const view = await central();
  try {
    await view.ready();
    await waitFor(() => view.element.querySelector(".atw-refund"));
    const redrive = view.trigger("alerts.refundDeadLetter.redrive");
    const close = view.trigger("alerts.refundDeadLetter.close");
    assert.ok(redrive, "falta a acao de tentar devolver de novo");
    assert.ok(close, "falta a acao de encerrar sem devolver");
    assert.match(close.className, /ds-btn-danger-outline/);
    assert.doesNotMatch(redrive.className, /danger/);

    // Encerrar: aviso de irreversibilidade EM TEXTO, botao de perigo.
    await click(close);
    const form = view.element.querySelector(".atw-refund-choice.is-open");
    const warning = form.querySelector(".atw-refund-warning");
    assert.ok(warning, "o aviso de que nao se desfaz precisa estar escrito");
    assert.equal(warning.getAttribute("role"), "alert");
    assert.match(warning.textContent, /alerts\.refundDeadLetter\.closeWarning/);
    const confirmClose = [...form.querySelectorAll("button")].find((node) =>
      node.textContent.includes("alerts.refundDeadLetter.closeConfirm"),
    );
    assert.match(confirmClose.className, /\bds-btn-danger\b/);

    // Tentar de novo: nada de vermelho, nada de aviso de irreversivel.
    await click(view.trigger("alerts.refundDeadLetter.redrive"));
    const redriveForm = view.element.querySelector(
      ".atw-refund-choice.is-open",
    );
    assert.equal(
      redriveForm.querySelector(".atw-refund-warning") == null,
      true,
    );
    const confirmRedrive = [...redriveForm.querySelectorAll("button")].find(
      (node) =>
        node.textContent.includes("alerts.refundDeadLetter.redriveConfirm"),
    );
    assert.match(confirmRedrive.className, /\bds-btn-primary\b/);
  } finally {
    await view.cleanup();
  }
});

for (const [kind, rota, confirmacao, extra] of [
  ["redrive", "redrive", "REDRIVE:REFUND:ri-77", {}],
  ["close", "close", "CLOSE:REFUND:ri-77", { closeReason: "SEM_CAPTURA" }],
]) {
  test(`${kind}: motivo com piso, rota do RefundIntent e confirmacao derivada do id da linha`, async () => {
    const view = await central();
    try {
      await view.ready();
      await waitFor(() => view.element.querySelector(".atw-refund"));
      await click(view.trigger(`alerts.refundDeadLetter.${kind}`));
      const form = () =>
        view.element.querySelector(".atw-refund-choice.is-open");
      const confirmar = () =>
        [...form().querySelectorAll("button")].find((node) =>
          node.textContent.includes(`alerts.refundDeadLetter.${kind}Confirm`),
        );
      await input(form().querySelector("textarea"), "curto");
      assert.equal(
        confirmar().disabled,
        true,
        "motivo abaixo do piso do servidor",
      );
      await input(
        form().querySelector("textarea"),
        "  Cliente pediu de novo  ",
      );
      assert.equal(confirmar().disabled, false);
      await click(confirmar());
      await waitFor(() =>
        view.sent.some((call) =>
          call.path.startsWith("/payments/refund-intents/"),
        ),
      );
      const call = view.sent.find((row) =>
        row.path.startsWith("/payments/refund-intents/"),
      );
      assert.equal(call.method, "POST");
      // O id e o do RefundIntent (entityId), nunca o do alerta nem o digest.
      assert.equal(call.path, `/payments/refund-intents/ri-77/${rota}`);
      assert.deepEqual(call.body, {
        confirmation: confirmacao,
        reason: "Cliente pediu de novo",
        ...extra,
      });
      await waitFor(() => view.toasts.length > 0);
      assert.equal(view.toasts[0][0], "success");
    } finally {
      await view.cleanup();
    }
  });
}

test("sem bill.payment.reverse a central nao oferece mexer no dinheiro", async () => {
  const view = await central({ permissions: ["alert.view", "alert.manage"] });
  try {
    await view.ready();
    await waitFor(() => view.element.querySelector(".atw-refund"));
    assert.equal(view.trigger("alerts.refundDeadLetter.redrive") == null, true);
    assert.equal(view.trigger("alerts.refundDeadLetter.close") == null, true);
  } finally {
    await view.cleanup();
  }
});

/*
 * As chaves das duas saidas sao montadas numa tabela (`labelKey`, `confirmKey`)
 * e passam por `t(action.labelKey)`: a varredura global de `t("...")` nao as
 * enxerga. Aqui a central e montada com o i18next real e o catalogo real, nos
 * dois idiomas, e nenhum texto da secao pode sair como chave crua.
 */
registerTsxHooks();
for (const locale of ["pt-BR", "en-US"]) {
  test(`a secao do estorno morto fala ${locale}, sem chave crua`, async () => {
    const catalog = await loadCatalogCore(locale);
    const i18n = i18next.createInstance();
    await i18n.init({
      lng: locale,
      resources: { [locale]: { translation: catalog } },
      interpolation: { escapeValue: false },
    });
    const view = await central({ translate: i18n.t.bind(i18n) });
    try {
      await waitFor(() => view.element.querySelector(".atw-refund"));
      // Abre uma saida de cada vez (a segunda e encerrar, com o aviso).
      for (const trigger of view.element.querySelectorAll(
        ".atw-refund-trigger",
      )) {
        await click(trigger);
        const section = view.element.querySelector(".atw-refund").textContent;
        assert.doesNotMatch(section, /alerts\.refundDeadLetter\.|\{\{/);
      }
      const warning = view.element.querySelector(".atw-refund-warning");
      assert.ok(warning, "o formulario de encerrar ficou aberto");
      assert.ok(warning.textContent.trim().length > 0);
    } finally {
      await view.cleanup();
    }
  });
}
