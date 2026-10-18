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
import { loadCatalogWithParts } from "./locale-catalog.mjs";

/*
 * O PAINEL DA CONTA QUE RECEBE — montado (auditoria de testes, item 12, fase
 * 2, continuacao).
 *
 * `payment-account-panel-contract.test.mjs` lia o painel, o `api.ts`, o
 * servico e o controller do OAuth e os catalogos como texto. O SERVIDOR ja
 * era executado em `mercadopago-oauth.service.spec` (a regua da vitrine entra
 * no status; conta suspensa recusa antes de escrever; pendente apaga a linha
 * em vez de gravar REVOKED) e agora tambem o controller (suspensa sai com
 * codigo proprio). Aqui o `PaymentAccountPanel` real roda com o react-query
 * real e o tradutor de erro real:
 *
 *   - o cracha nunca e verde sobre conta de teste nem sobre autorizacao
 *     vencida;
 *   - "conta vinculada" nao afirma Pix/cartao que a loja nao oferece;
 *   - trocar a conta que recebe pede confirmacao mostrando a conta atual;
 *     vincular a primeira vai direto;
 *   - suspensa nao tem botao, e a recusa do servidor sai traduzida;
 *   - o retorno do provedor aparece mesmo com a consulta falhando, e so e
 *     "vinculada" quando o status confirma;
 *   - desvincular abre a confirmacao com foco no motivo e invalida a
 *     maquininha; pendente se cancela sem confirmacao;
 *   - "vence hoje" e plural pelo i18next, sem "dia(s)".
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const i18next = require("i18next");

// jsdom nao tem `scrollIntoView`; os navegadores tem.
window.HTMLElement.prototype.scrollIntoView ??= function scrollIntoView() {};

const keyT = (key, values) =>
  values && typeof values === "object"
    ? `${key} ${Object.values(values)
        .filter((value) => typeof value !== "object")
        .join(" ")}`
    : key;

const http = loadComponent("lib/http-contract.ts");
const errors = loadComponent("lib/api-error.ts", {
  "./http-contract.ts": http,
});
const operator = loadComponent("lib/operator-error.ts", {
  "./api-error.ts": errors,
});

const ACTIVE = {
  configured: true,
  linked: true,
  cardReady: true,
  state: "ACTIVE",
  accountPublicId: "pub-1",
  accountRef: "1234567890",
  environment: "production",
  displayName: "Casa do Ze",
  authorizedAt: "2026-08-01T12:00:00Z",
  expiresAt: "2027-01-01T12:00:00Z",
  revokedAt: null,
  lastErrorCode: null,
  renewalDueInDays: 90,
  storefront: { pixMode: "offered", cardOffered: true },
};
const NEVER = {
  ...ACTIVE,
  linked: false,
  cardReady: false,
  state: "NEVER_LINKED",
  accountPublicId: null,
  accountRef: null,
  displayName: null,
  authorizedAt: null,
  expiresAt: null,
  renewalDueInDays: null,
  storefront: { pixMode: "disabled", cardOffered: false },
};

async function panel({
  status = ACTIVE,
  translate = keyT,
  url = "/settings",
  api: overrides = {},
  mfaEnabled = true,
} = {}) {
  window.history.replaceState(null, "", url);
  const calls = [];
  const record =
    (name, answer) =>
    async (_token, ...args) => {
      calls.push([name, ...args]);
      return answer(...args);
    };
  const api = {
    mfaStatus: async () => ({ enabled: mfaEnabled }),
    paymentAccount: {
      mercadoPagoStatus: record("status", () => status),
      linkMercadoPago: record("link", () => ({
        authorizationUrl: "http://localhost/settings#mp-autorizacao",
      })),
      unlinkMercadoPago: record("unlink", () => ({
        ...NEVER,
        state: "REVOKED",
      })),
      ...overrides,
    },
  };
  const { PaymentAccountPanel } = loadComponent(
    "components/settings/PaymentAccountPanel.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: translate }) },
      "../../lib/api": { api },
      "../../lib/operator-error": operator,
      "../../ui/formatters": { formatDateTime: (iso) => iso },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  // A maquininha le a mesma linha: o painel precisa invalida-la.
  client.setQueryData(["payment-terminals"], { terminals: [] });
  const view = await mount(
    PaymentAccountPanel,
    { token: "fixture", canManage: true },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  const q = (selector) => view.element.querySelector(selector);
  const button = (text, root = view.element) =>
    [...root.querySelectorAll("button")].find(
      (node) => node.textContent.trim() === text,
    ) ?? null;
  return {
    ...view,
    calls,
    client,
    q,
    button,
    names: () => calls.map(([name]) => name),
    badge: () => q(".pac__badge"),
    terminalsInvalidated: () =>
      client.getQueryState(["payment-terminals"])?.isInvalidated === true,
    async ready() {
      await waitFor(() => q(".pac__card") || q(".pac__failure"));
    },
    async cleanup() {
      await view.unmount();
      client.clear();
      window.history.replaceState(null, "", "/");
    },
  };
}

async function translator(locale) {
  const i18n = i18next.createInstance();
  await i18n.init({
    lng: locale,
    resources: {
      [locale]: {
        translation: await loadCatalogWithParts(locale, ["settings"]),
      },
    },
    interpolation: { escapeValue: false },
  });
  return i18n.t.bind(i18n);
}

/* --------------------------------- o cracha --------------------------------- */

for (const [name, status, badgeClass, stateKey, explainKey] of [
  [
    "conta de teste",
    { ...ACTIVE, environment: "sandbox" },
    "sandbox_linked",
    "VINCULADA_SANDBOX",
    "VINCULADA_SANDBOX",
  ],
  [
    "autorizacao vencida",
    { ...ACTIVE, renewalDueInDays: -2 },
    "vencida",
    "VINCULADA_VENCIDA",
    "VINCULADA",
  ],
]) {
  test(`o cracha nao fica verde sobre ${name}`, async () => {
    const view = await panel({ status });
    try {
      await view.ready();
      const badge = view.badge();
      assert.ok(
        badge.classList.contains(`pac__badge--${badgeClass}`),
        badge.className,
      );
      assert.equal(
        badge.textContent,
        `settings.paymentAccount.state.${stateKey}`,
      );
      assert.equal(
        badge.querySelector("svg").getAttribute("class").includes("triangle"),
        true,
        "icone de alerta, nao o de ok",
      );
      assert.equal(
        view.q(".pac__explain").textContent,
        `settings.paymentAccount.explain.${explainKey}`,
      );
    } finally {
      await view.cleanup();
    }
  });
}

test("conta vinculada em producao e valida: o cracha e o de recebendo", async () => {
  const view = await panel();
  try {
    await view.ready();
    assert.ok(view.badge().classList.contains("pac__badge--vinculada"));
    assert.equal(
      view.badge().textContent,
      "settings.paymentAccount.state.VINCULADA",
    );
    assert.equal(
      view
        .badge()
        .querySelector("svg")
        .getAttribute("class")
        .includes("triangle"),
      false,
    );
  } finally {
    await view.cleanup();
  }
});

/* ------------------------- o que a loja oferece de fato ------------------------- */

test("resumo distingue a conta vinculada dos canais efetivamente oferecidos", async () => {
  for (const [storefront, expected] of [
    [undefined, ["unread", "unread"]],
    [{ pixMode: "disabled", cardOffered: false }, ["no", "no"]],
    [{ pixMode: "required", cardOffered: true }, ["yes", "yes"]],
  ]) {
    const view = await panel({ status: { ...ACTIVE, storefront } });
    try {
      await view.ready();
      const values = [...view.element.querySelectorAll(".pws-facts dd")].map(
        (node) => node.textContent,
      );
      assert.deepEqual(
        values.slice(1),
        expected.map(
          (value) => `settings.personalWorkspace.receiving.${value}`,
        ),
      );
      assert.equal(
        view.element.querySelector('[aria-current="step"]').textContent,
        "1settings.personalWorkspace.receiving.account",
      );
      assert.equal(
        view.calls.some((call) => Array.isArray(call) && call[0] === "link"),
        false,
      );
    } finally {
      await view.cleanup();
    }
  }
});

test("vinculada nao afirma Pix nem cartao que a loja nao oferece", async () => {
  const warnings = async (storefront, cardReady = true) => {
    const view = await panel({ status: { ...ACTIVE, cardReady, storefront } });
    try {
      await view.ready();
      return [...view.element.querySelectorAll(".pac__warn")].map(
        (node) => node.textContent,
      );
    } finally {
      await view.cleanup();
    }
  };
  assert.deepEqual(
    await warnings({ pixMode: "offered", cardOffered: true }),
    [],
  );
  assert.deepEqual(await warnings({ pixMode: "disabled", cardOffered: true }), [
    "settings.paymentAccount.storefront.pixOff",
  ]);
  assert.deepEqual(
    await warnings({ pixMode: "required", cardOffered: false }),
    ["settings.paymentAccount.storefront.cardOff"],
  );
  assert.deepEqual(
    await warnings({ pixMode: "offered", cardOffered: false }, false),
    ["settings.paymentAccount.cardPending"],
    "sem cartao pronto o aviso e outro: nada a desligar",
  );
});

/* ----------------------------- trocar a conta ----------------------------- */

test("trocar a conta que recebe pede confirmacao com a conta atual; o botao nao redireciona", async () => {
  const view = await panel();
  try {
    await view.ready();
    const relink = view.button("settings.paymentAccount.actions.relink");
    assert.equal(relink.getAttribute("aria-expanded"), "false");
    await click(relink);
    assert.deepEqual(
      view.names(),
      ["status"],
      "um clique nao redireciona o dinheiro",
    );
    const confirm = view.q(`#${relink.getAttribute("aria-controls")}`);
    assert.ok(confirm, "a confirmacao e a que o botao controla");
    assert.equal(relink.getAttribute("aria-expanded"), "true");
    assert.ok(
      document.activeElement === confirm,
      "a confirmacao recebe o foco",
    );
    assert.match(
      confirm.textContent,
      /settings\.paymentAccount\.relink\.body 1234567890/,
    );
    await click(view.button("settings.paymentAccount.relink.cancel", confirm));
    assert.equal(confirm.hasAttribute("inert"), true);
    assert.equal(confirm.getAttribute("aria-hidden"), "true");
    assert.equal(relink.getAttribute("aria-expanded"), "false");
    await click(view.button("settings.paymentAccount.relink.confirm", confirm));
    assert.deepEqual(view.names(), ["status"]);

    await click(relink);
    assert.notEqual(
      view.q("#pac-relink-confirm"),
      confirm,
      "reopening starts a fresh confirmation",
    );
    await click(
      view.button(
        "settings.paymentAccount.relink.confirm",
        view.q("#pac-relink-confirm"),
      ),
    );
    await waitFor(() => window.location.hash === "#mp-autorizacao");
    assert.deepEqual(view.calls.at(-1), ["link", "production"]);
  } finally {
    await view.cleanup();
  }
});

test("a primeira conta vincula direto, sem confirmacao de troca", async () => {
  const view = await panel({ status: NEVER });
  try {
    await view.ready();
    await click(view.button("settings.paymentAccount.actions.link"));
    await waitFor(() => view.names().includes("link"));
    assert.equal(view.q("#pac-relink-confirm") == null, true);
  } finally {
    await view.cleanup();
  }
});

/* -------------------------------- suspensa -------------------------------- */

test("suspensa nao tem botao; a recusa de suspensa do servidor sai traduzida", async () => {
  const suspended = await panel({
    status: { ...NEVER, state: "SUSPENDED", accountRef: "1234567890" },
  });
  try {
    await suspended.ready();
    assert.equal(suspended.q(".pac__link-options") == null, true);
    assert.ok(suspended.button("settings.paymentAccount.actions.link") == null);
  } finally {
    await suspended.cleanup();
  }

  const view = await panel({
    status: NEVER,
    api: {
      linkMercadoPago: async () => {
        throw new errors.ApiError("Conflict", 409, {
          code: "MERCADOPAGO_ACCOUNT_SUSPENDED",
          message: "O vinculo desta filial esta suspenso.",
        });
      },
    },
  });
  try {
    await view.ready();
    await click(view.button("settings.paymentAccount.actions.link"));
    await waitFor(() => view.q(".pac__failure"));
    assert.equal(
      view.q(".pac__failure").textContent,
      "settings.paymentAccount.errors.suspended",
    );
  } finally {
    await view.cleanup();
  }
});

/* ------------------------------ volta do provedor ------------------------------ */

test("o retorno do provedor aparece mesmo com a consulta falhando, e nao afirma vinculo", async () => {
  const view = await panel({
    url: "/settings?mercadopago=vinculado",
    api: {
      mercadoPagoStatus: async () => {
        throw new errors.ApiError("Service Unavailable", 503, null);
      },
    },
  });
  try {
    await view.ready();
    const callback = view.q(".pac__callback");
    assert.ok(callback, "o retorno nao e engolido pelo ramo de falha");
    assert.equal(
      callback.textContent,
      "settings.paymentAccount.callback.linkedUnverified",
    );
    assert.ok(callback.classList.contains("pac__callback--warn"));
    assert.ok(view.q(".pac__failure"), "a falha de carga continua dita");
    assert.equal(window.location.search, "", "o parametro sai da URL");
    assert.equal(
      view.terminalsInvalidated(),
      true,
      "a maquininha e reconsultada",
    );
  } finally {
    await view.cleanup();
  }
});

test("o retorno 'vinculado' so vira ok quando o status confirma", async () => {
  const view = await panel({ url: "/settings?mercadopago=vinculado" });
  try {
    await view.ready();
    await waitFor(() =>
      /callback\.linked$/.test(view.q(".pac__callback")?.textContent ?? ""),
    );
    assert.ok(view.q(".pac__callback").classList.contains("pac__callback--ok"));
  } finally {
    await view.cleanup();
  }
});

/* -------------------------------- desvincular -------------------------------- */

test("desvincular abre a confirmacao com foco no motivo e reconsulta a maquininha", async () => {
  const view = await panel();
  try {
    await view.ready();
    const unlink = view.button("settings.paymentAccount.actions.unlink");
    assert.equal(unlink.getAttribute("aria-expanded"), "false");
    await click(unlink);
    const confirm = view.q(`#${unlink.getAttribute("aria-controls")}`);
    assert.ok(confirm);
    assert.equal(unlink.getAttribute("aria-expanded"), "true");
    const reason = confirm.querySelector("input");
    assert.ok(document.activeElement === reason, "o foco vai ao motivo");
    await input(reason, "conta pessoal");
    assert.equal(view.terminalsInvalidated(), false);
    await click(view.button("settings.paymentAccount.unlink.confirm", confirm));
    await waitFor(() => view.names().includes("unlink"));
    assert.deepEqual(view.calls.at(-1), ["unlink", "conta pessoal"]);
    await waitFor(() => view.terminalsInvalidated());
    await waitFor(() =>
      /unlink\.done/.test(view.q(".pac__callback--ok")?.textContent ?? ""),
    );
  } finally {
    await view.cleanup();
  }
});

test("pendente nao e vinculo: cancela direto, sem o desvincular", async () => {
  const view = await panel({
    status: { ...NEVER, state: "PENDING_AUTHORIZATION" },
  });
  try {
    await view.ready();
    assert.ok(view.button("settings.paymentAccount.actions.unlink") == null);
    await click(view.button("settings.paymentAccount.actions.cancelPending"));
    await waitFor(() => view.names().includes("unlink"));
    assert.equal(view.q("#pac-unlink-confirm") == null, true);
  } finally {
    await view.cleanup();
  }
});

/* ------------------------- renovacao, frescor e idiomas ------------------------- */

test("vence hoje tem frase propria; o estado e reconsultado na cadencia do painel vizinho", async () => {
  const view = await panel({ status: { ...ACTIVE, renewalDueInDays: 0 } });
  try {
    await view.ready();
    assert.equal(
      view.q(".pac__warn").textContent,
      "settings.paymentAccount.renewal.today",
    );
    const query = view.client
      .getQueryCache()
      .find({ queryKey: ["payment-account", "mercadopago"] });
    assert.equal(query.options.refetchInterval, 150_000);
    assert.match(
      view.q(".pac__updated").textContent,
      /settings\.paymentAccount\.updatedAt/,
    );
  } finally {
    await view.cleanup();
  }
});

for (const locale of ["pt-BR", "en-US"]) {
  test(`frases do painel resolvem nos dois idiomas, com plural de verdade (${locale})`, async () => {
    const t = await translator(locale);
    const texts = async (status, act) => {
      const view = await panel({ status, translate: t });
      try {
        await view.ready();
        if (act) await act(view);
        return view.element.textContent;
      } finally {
        await view.cleanup();
      }
    };
    const raw = /settings\.paymentAccount|\{\{|dia\(s\)|day\(s\)/;
    const one = await texts({ ...ACTIVE, renewalDueInDays: 1 });
    const many = await texts({ ...ACTIVE, renewalDueInDays: 5 });
    assert.doesNotMatch(one, raw);
    assert.doesNotMatch(many, raw);
    assert.notEqual(
      t("settings.paymentAccount.renewal.soon", { count: 1 }),
      t("settings.paymentAccount.renewal.soon", { count: 5 }).replace("5", "1"),
      "singular e plural sao frases diferentes",
    );
    for (const status of [
      { ...ACTIVE, environment: "sandbox" },
      { ...ACTIVE, renewalDueInDays: -1 },
      {
        ...ACTIVE,
        renewalDueInDays: 0,
        storefront: { pixMode: "disabled", cardOffered: false },
      },
      { ...NEVER, state: "PENDING_AUTHORIZATION" },
    ])
      assert.doesNotMatch(await texts(status), raw);
    const unlinkWarning = await texts(ACTIVE, async (view) => {
      await click(view.button(t("settings.paymentAccount.actions.unlink")));
    });
    assert.doesNotMatch(unlinkWarning, raw);
    // O aviso de desvincular lista as TRES formas que param juntas.
    assert.match(
      unlinkWarning,
      locale === "pt-BR"
        ? /Pix no link, cartão no link e a maquininha Point/
        : /Pix in the link, card in the link and the Point terminal/,
    );
  });
}
