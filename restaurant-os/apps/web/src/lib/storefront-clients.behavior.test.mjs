import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import {
  React,
  act,
  click,
  flush,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * CLIENTES E PROMOCOES E A PREVIA (Agente C, R2) — comportamento real.
 *
 * Os blocos de cupom, Clube, avaliacoes e LGPD montam sozinhos (sem gaveta):
 * as abas ficam empilhadas e os botoes de salvar ficam no proprio bloco, com
 * o mesmo rotulo do rodape da gaveta. O que se prova aqui e o que vai para o
 * servidor (corpo exato, sem cache para dado pessoal, confirmacao antes do
 * gesto que nao volta) e o que o celular da previa mostra para cada perfil e
 * cada simulacao. Herdados de `storefront-admin.behavior.test.mjs` (os testes
 * dos blocos antigos) e reescritos para a casa nova.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const t = (key, values) =>
  values && "count" in values ? `${key}#${values.count}` : key;
const i18n = { __esModule: true, default: { t } };
const formatting = loadComponent("ui/formatters.ts", { "../i18n": i18n });
formatting.configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const translation = {
  useTranslation: () => ({ t, i18n: { language: "pt-BR" } }),
};
const user = (branch = "A", permissions) => ({
  id: "operator",
  tenantId: "network",
  branchId: branch,
  roles: ["owner"],
  permissions: permissions ?? [
    "branch.manage",
    "tenant.manage",
    "customer.manage",
    "product.view",
  ],
});
const auth = { user: user(), sessionVersion: 1, authorizationIdentity: 1 };
const byText = (root, text) =>
  [...root.querySelectorAll("button, a")].find(
    (node) => node.textContent.trim() === text,
  );
const fieldInput = (root, name) =>
  root.querySelector(`[data-field="${name}"] input`);
async function blur(element) {
  assert.ok(element, "blur target exists");
  await act(async () => {
    element.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true }));
  });
  await flush();
}

async function fixture(name, handler, props = {}) {
  const calls = [];
  const transport = async (path, options) => {
    calls.push({ path, ...options });
    return handler(path, options ?? {});
  };
  const api = loadComponent("lib/storefront-admin-api.ts", {
    "./api": { apiFetch: transport },
  }).storefrontAdminApi;
  const transition = loadComponent("lib/authentication-transition.ts");
  const stubs = {
    "react-i18next": translation,
    "../../auth/use-auth": { useAuth: () => auth },
    "../../lib/api": { apiFetch: transport },
    "../../lib/storefront-admin-api": { storefrontAdminApi: api },
    "../../lib/authentication-transition": transition,
    "../../i18n": i18n,
    "../../ui/formatters": formatting,
    "../../../ui/formatters": formatting,
    "../../ui/components/StoreMediaField": {
      StoreMediaField: ({ onBusyChange }) => {
        const [busy, setBusy] = React.useState(false);
        return React.createElement(
          "button",
          {
            type: "button",
            "data-media-probe": true,
            onClick() {
              setBusy(!busy);
              onBusyChange?.(!busy);
            },
          },
          "media",
        );
      },
    },
  };
  const component = loadComponent(`components/settings/${name}.tsx`, stubs)[name];
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  const initial = {
    token: "cookie",
    canManage: true,
    canViewCatalog: true,
    canManageNetwork: true,
    storageConfigured: false,
    ...props,
  };
  const app = await mount(component, initial, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  return {
    ...app,
    client,
    calls,
    initial,
    async unmount() {
      await app.unmount();
      client.clear();
    },
  };
}

const couponPage = (data = []) => ({
  data,
  total: data.length,
  page: 1,
  limit: 100,
  capabilities: { coupon: true },
});
const savedCoupon = (patch = {}) => ({
  id: "c1",
  code: "SEXTOU15",
  type: "FIXED",
  active: true,
  isPublic: true,
  isWelcome: false,
  firstOrderOnly: false,
  headline: "R$ 15 off na sexta",
  description: null,
  percentOff: null,
  amountOffCents: 1500,
  minSubtotalCents: 8000,
  startsAt: null,
  endsAt: "2030-10-31T23:59:00Z",
  maxRedemptionsPerPhone: 1,
  appliesToPickup: true,
  appliesToDelivery: true,
  createdAt: "2026-09-01T00:00:00Z",
  updatedAt: "2026-09-01T00:00:00Z",
  status: "ACTIVE",
  usage: { redeemed: 22, cap: 100, remaining: 78 },
  ...patch,
});

test("a new welcome coupon keeps the original percentage and cent parsers and saves the whole body once", async () => {
  const app = await fixture("CouponsBlock", (_path, options) =>
    options.method === "POST" ? { id: "coupon", ...options.body } : couponPage(),
  );
  try {
    await waitFor(() => byText(app.element, "storefrontV5.panels.cupons.new"));
    await click(byText(app.element, "storefrontV5.panels.cupons.new"));
    // Sem gaveta, as quatro abas aparecem empilhadas.
    for (const tab of ["desconto", "quem", "vitrine", "quando"])
      assert.ok(app.element.querySelector(`[data-tab="${tab}"]`), `aba ${tab}`);
    await click(fieldInput(app.element, "isWelcome"));
    // Presente liga vitrine e "so no primeiro pedido" junto.
    assert.equal(fieldInput(app.element, "isPublic").checked, true);
    assert.equal(fieldInput(app.element, "firstOrderOnly").checked, true);
    await input(fieldInput(app.element, "code"), "bem vindo");
    await input(fieldInput(app.element, "percentOff"), "20");
    await input(fieldInput(app.element, "minSubtotal"), "10,00");
    await input(fieldInput(app.element, "maxRedemptions"), "50");
    await input(fieldInput(app.element, "headline"), "Primeira compra");
    await input(fieldInput(app.element, "endsAt"), "2030-10-01T12:00");
    assert.equal(app.calls.filter((call) => call.method === "POST").length, 0, "nada grava ao digitar");
    await click(byText(app.element, "storefrontV5.panels.cupons.editor.save"));
    await waitFor(() => app.calls.some((call) => call.method === "POST"));
    const body = app.calls.find((call) => call.method === "POST").body;
    assert.equal(body.code, "BEMVINDO");
    assert.equal(body.type, "PERCENT");
    assert.equal(body.percentOff, 20);
    assert.equal(body.minSubtotalCents, 1000);
    assert.equal(body.maxRedemptions, 50);
    assert.equal(body.maxRedemptionsPerPhone, 1);
    assert.equal(body.isPublic, true);
    assert.equal(body.isWelcome, true);
    assert.equal(body.firstOrderOnly, true);
    assert.equal(body.headline, "Primeira compra");
    assert.ok(Date.parse(body.endsAt));
    assert.equal(body.amountOffCents, undefined);
  } finally {
    await app.unmount();
  }
});

test("a public coupon without headline, end date or cap is refused on the field, before the network", async () => {
  const app = await fixture("CouponsBlock", () => couponPage());
  try {
    await waitFor(() => byText(app.element, "storefrontV5.panels.cupons.new"));
    await click(byText(app.element, "storefrontV5.panels.cupons.new"));
    await click(fieldInput(app.element, "isPublic"));
    await input(fieldInput(app.element, "code"), "PROMO");
    await input(fieldInput(app.element, "percentOff"), "10");
    await click(byText(app.element, "storefrontV5.panels.cupons.editor.save"));
    assert.equal(app.calls.filter((call) => call.method === "POST").length, 0);
    const errors = [...app.element.querySelectorAll('[role="alert"]')].map((node) => node.textContent);
    assert.ok(errors.includes("storefrontV5.panels.cupons.errors.publicHeadline"));
    assert.ok(errors.includes("storefrontV5.panels.cupons.errors.publicEnd"));
    assert.ok(errors.includes("storefrontV5.panels.cupons.errors.publicCap"));
    assert.ok(
      fieldInput(app.element, "headline").getAttribute("aria-invalid"),
      "o erro mora no campo",
    );
  } finally {
    await app.unmount();
  }
});

test("pausing and ending a coupon ask on the coupon itself, with the focus on keeping it", async () => {
  const app = await fixture("CouponsBlock", (path, options) =>
    options.method ? savedCoupon({ active: options.body?.active ?? true }) : couponPage([savedCoupon()]),
  );
  try {
    await waitFor(() => app.element.querySelector('[data-coupon="SEXTOU15"]'));
    await click(byText(app.element, "settings.coupons.pause"));
    assert.equal(app.calls.filter((call) => call.method).length, 0, "pausar pergunta antes");
    assert.equal(document.activeElement.textContent, "storefrontV5.panels.cupons.keep");
    const confirm = app.element.querySelector(".sfk-confirm .sfx-btn--primary");
    await click(confirm);
    await waitFor(() => app.calls.some((call) => call.method === "PUT"));
    const put = app.calls.find((call) => call.method === "PUT");
    assert.match(put.path, /\/v1\/storefront\/coupons\/c1\/active$/);
    assert.deepEqual(put.body, { active: false });
    assert.ok(put.idempotencyKey);
    await waitFor(() => app.element.querySelector('[data-coupon="SEXTOU15"]'));
    await click(app.element.querySelector('[aria-label="storefrontV5.panels.cupons.endLabel"]'));
    await click(app.element.querySelector(".sfk-confirm .sfx-btn--danger"));
    await waitFor(() => app.calls.some((call) => call.method === "PATCH"));
    // Encerrar = teto igual ao que JA foi resgatado (nunca 0, que e "sem teto").
    assert.deepEqual(app.calls.find((call) => call.method === "PATCH").body, {
      maxRedemptions: 22,
    });
  } finally {
    await app.unmount();
  }
});

test("the usage tab reads the ledger and the real refusals of one coupon only when it is opened", async () => {
  const app = await fixture("CouponsBlock", (path) =>
    path.endsWith("/refusals")
      ? { since: "2026-09-25T00:00:00Z", days: 7, total: 4, byReason: { NOT_FIRST_ORDER: 3, BELOW_MINIMUM: 1 } }
      : path.endsWith("/c1")
        ? { ...savedCoupon(), usage: { redeemed: 22, cap: 100, remaining: 78, ledger: 21, lastRedeemedAt: "2026-10-01T22:00:00Z" } }
        : couponPage([savedCoupon()]),
  );
  try {
    await waitFor(() => app.element.querySelector(".sfk-use__head"));
    assert.equal(app.calls.some((call) => call.path.endsWith("/refusals")), false, "sob demanda");
    await click(app.element.querySelector(".sfk-use__head"));
    await waitFor(() => app.element.textContent.includes("storefrontV5.welcome.refusal.NOT_FIRST_ORDER"));
    const refusals = app.calls.find((call) => call.path.endsWith("/refusals"));
    assert.deepEqual(refusals.query, { days: 7 });
    assert.equal(refusals.cache, "no-store");
    // Contador e livro divergentes aparecem para o dono.
    assert.ok(app.element.textContent.includes("settings.coupons.ledgerMismatch"));
  } finally {
    await app.unmount();
  }
});

const program = () => ({
  enabled: false,
  name: "Clube",
  pointsPerReal: 10,
  ratingBonusPoints: 50,
  maxPointsPerDay: 1000,
  pointsExpireMonths: 0,
  levels: [{ name: "Start", minPoints: 0 }],
  customerLoginResolved: false,
  rewards: [],
});

test("the club denies network reads to branch-only operators and never turns on without a working account", async () => {
  const denied = await fixture(
    "StorefrontLoyaltyBlock",
    () => {
      throw Error("must not read");
    },
    { canManageNetwork: false },
  );
  try {
    assert.equal(denied.calls.length, 0);
    assert.ok(denied.element.textContent.includes("storefrontV5.admin.networkOnly"));
  } finally {
    await denied.unmount();
  }
  const app = await fixture("StorefrontLoyaltyBlock", (path) =>
    path.endsWith("loyalty") ? program() : [],
  );
  try {
    await waitFor(() => fieldInput(app.element, "loyaltyEnabled"));
    assert.equal(fieldInput(app.element, "loyaltyEnabled").disabled, true);
    const rate = app.element.querySelector('[aria-label="storefrontV5.admin.pointsPerReal"]');
    await input(rate, "15");
    await click(byText(app.element, "storefrontV5.panels.clube.program.save"));
    await waitFor(() => app.calls.some((call) => call.method === "PUT"));
    const body = app.calls.find((call) => call.method === "PUT").body;
    assert.equal(body.enabled, false);
    assert.equal(body.pointsPerReal, 15);
    assert.deepEqual(Object.keys(body).sort(), [
      "enabled",
      "levels",
      "maxPointsPerDay",
      "name",
      "pointsExpireMonths",
      "pointsPerReal",
      "ratingBonusPoints",
    ]);
    // Salvar o programa manda os niveis GRAVADOS, nunca um rascunho de outra aba.
    assert.deepEqual(body.levels, [{ name: "Start", minPoints: 0 }]);
  } finally {
    await app.unmount();
  }
});

test("levels save in ascending order, and an inverted ladder is refused before the network", async () => {
  const app = await fixture("StorefrontLoyaltyBlock", (path, options) =>
    options.method === "PUT" ? { ...program(), ...options.body } : path.endsWith("loyalty") ? program() : [],
  );
  try {
    await waitFor(() => byText(app.element, "storefrontV5.admin.addLevel"));
    await click(byText(app.element, "storefrontV5.admin.addLevel"));
    const names = app.element.querySelectorAll(".sfk-levels li");
    assert.equal(names.length, 2);
    const second = names[1].querySelectorAll("input");
    await input(second[0], "Onda");
    await input(second[1], "0");
    await click(byText(app.element, "storefrontV5.panels.clube.levels.save"));
    assert.equal(app.calls.filter((call) => call.method === "PUT").length, 0);
    assert.ok(app.element.textContent.includes("storefrontV5.admin.levelOrder"));
    await input(second[1], "500");
    await click(byText(app.element, "storefrontV5.panels.clube.levels.save"));
    await waitFor(() => app.calls.some((call) => call.method === "PUT"));
    assert.deepEqual(app.calls.find((call) => call.method === "PUT").body.levels, [
      { name: "Start", minPoints: 0 },
      { name: "Onda", minPoints: 500 },
    ]);
  } finally {
    await app.unmount();
  }
});

test("a reward edit sends only writable DTO keys, keeping the product and the price untouched", async () => {
  const reward = {
    id: "reward",
    name: "Peixe",
    productId: "product",
    costPoints: 250,
    emoji: "🐟",
    imageUrl: null,
    active: true,
    sortOrder: 2,
  };
  const app = await fixture("StorefrontLoyaltyBlock", (path, options) =>
    options.method === "PATCH"
      ? { ...reward, ...options.body }
      : path.endsWith("loyalty")
        ? { ...program(), rewards: [reward] }
        : [],
  );
  try {
    await waitFor(() => app.element.querySelector('[data-reward="reward"]'));
    await click(app.element.querySelector('[data-reward="reward"]'));
    // O produto gravado fica escolhido mesmo fora da lista do cardapio.
    assert.ok(byText(app.element, "storefrontV5.admin.savedProduct"));
    await input(fieldInput(app.element, "rewardName"), "Porção");
    await click(byText(app.element, "storefrontV5.panels.clube.rewards.save"));
    await waitFor(() => app.calls.some((call) => call.method === "PATCH"));
    const body = app.calls.find((call) => call.method === "PATCH").body;
    assert.deepEqual(Object.keys(body).sort(), [
      "active",
      "costPoints",
      "emoji",
      "imageUrl",
      "name",
      "productId",
      "sortOrder",
    ]);
    assert.equal(body.name, "Porção");
    assert.equal(body.costPoints, 250);
    assert.equal(body.productId, "product");
  } finally {
    await app.unmount();
  }
});

const account = (patch = {}) => ({
  id: "account",
  name: "Marina Souza",
  phoneMasked: "••••1234",
  since: "2026-09-30T00:00:00Z",
  lastLoginAt: null,
  erased: false,
  marketingOptIn: true,
  marketingOptInUsable: false,
  phoneVerified: false,
  hasPassword: true,
  recoveryEmailVerified: false,
  ...patch,
});

test("account search is uncached, and erasing asks for the phone digits and a reason on the card", async () => {
  const app = await fixture("StorefrontAccountsBlock", (_path, options) =>
    options.method === "DELETE"
      ? { accountId: "account", erasedAt: "now" }
      : { accounts: [account()] },
  );
  try {
    await input(fieldInput(app.element, "exactPhone"), "11999991234");
    await act(async () =>
      app.element
        .querySelector("form")
        .dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })),
    );
    await waitFor(() => byText(app.element, "storefrontV5.panels.privacidade.erase.action"));
    assert.equal(app.calls[0].cache, "no-store");
    assert.equal(app.client.getQueryCache().getAll().length, 0, "dado pessoal nao vai para cache");
    // D5: o aceite de quem nao confirmou o telefone nao vale — e a tela diz.
    assert.ok(app.element.textContent.includes("storefrontV5.panels.privacidade.marketing.pending"));
    await click(byText(app.element, "storefrontV5.panels.privacidade.erase.action"));
    const erase = app.element.querySelector(".sfk-confirm .sfx-btn--danger");
    assert.equal(erase.disabled, true);
    await input(fieldInput(app.element, "confirmationPhone"), "1234");
    await input(fieldInput(app.element, "reason"), "Pedido do titular");
    assert.equal(erase.disabled, false);
    await click(erase);
    await waitFor(() => app.calls.some((call) => call.method === "DELETE"));
    const erased = app.calls.find((call) => call.method === "DELETE");
    assert.deepEqual(erased.body, { confirmation: "1234", reason: "Pedido do titular" });
    assert.ok(erased.idempotencyKey);
  } finally {
    await app.unmount();
  }
});

test("reset access (c1) asks first, shows a single-use link with its expiry, and never puts the token in a URL or a cache", async () => {
  const token = "abc123secret";
  const expires = new Date(Date.now() + 30 * 60_000).toISOString();
  const app = await fixture("StorefrontAccountsBlock", (path, options) =>
    options.method === "POST"
      ? { resetUrl: `https://loja.example/pedir/design#redefinir=${token}`, expiresAt: expires }
      : { accounts: [account()] },
  );
  try {
    await input(fieldInput(app.element, "exactPhone"), "(11) 99999-1234");
    await act(async () =>
      app.element
        .querySelector("form")
        .dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })),
    );
    await waitFor(() => byText(app.element, "storefrontV5.panels.privacidade.reset.action"));
    await click(byText(app.element, "storefrontV5.panels.privacidade.reset.action"));
    assert.equal(app.calls.filter((call) => call.method === "POST").length, 0, "pergunta antes");
    // Seguranca M2 da R1+R2: o link so sai com os 4 ultimos digitos que a
    // pessoa confirma e o motivo — sem eles, o botao fica desligado.
    const issue = app.element.querySelector(".sfk-confirm .sfx-btn--primary");
    assert.equal(issue.disabled, true);
    await input(fieldInput(app.element, "resetPhoneLast4"), "1234");
    assert.equal(issue.disabled, true, "sem motivo, ainda nao");
    await input(fieldInput(app.element, "resetReason"), "esqueceu a senha");
    assert.equal(issue.disabled, false);
    await click(issue);
    await waitFor(() => app.element.querySelector(".sfk-reset__url"));
    const post = app.calls.find((call) => call.method === "POST");
    assert.match(post.path, /\/v1\/storefront\/accounts\/account\/reset-access$/);
    assert.deepEqual(post.body, { phoneLast4: "1234", reason: "esqueceu a senha" });
    assert.equal(post.cache, "no-store");
    assert.equal(app.element.querySelector(".sfk-reset__url").value.endsWith(token), true);
    assert.ok(app.element.textContent.includes("storefrontV5.panels.privacidade.reset.ready#"));
    const chat = app.element.querySelector('a[href^="https://wa.me/"]');
    assert.equal(chat.getAttribute("href"), "https://wa.me/5511999991234");
    assert.equal(chat.getAttribute("href").includes(token), false, "o segredo nao vai para URL");
    assert.equal(
      JSON.stringify(app.client.getQueryCache().getAll().map((query) => query.state.data)).includes(token),
      false,
    );
    await click(byText(app.element, "storefrontV5.panels.privacidade.reset.forget"));
    assert.equal(app.element.querySelector(".sfk-reset__url"), null);
  } finally {
    await app.unmount();
  }
});

for (const name of ["StorefrontAccountsBlock", "StorefrontReviewsBlock"]) {
  test(`${name} dates follow the branch locale and time zone across a UTC day boundary`, async () => {
    const previous = formatting.getActiveFormatting();
    const instant = "2026-09-30T01:00:00Z";
    formatting.configureFormatting({
      locale: "en-GB",
      currency: "GBP",
      timeZone: "America/Los_Angeles",
    });
    const app = await fixture(
      name,
      (path) => {
        if (name === "StorefrontAccountsBlock")
          return { accounts: [account({ since: instant })] };
        return path.endsWith("summary")
          ? { average: 4, count: 1, windowDays: 30, tags: {} }
          : {
              items: [
                {
                  id: "review",
                  displayCode: "TEST",
                  rating: 4,
                  createdAt: instant,
                  tags: [],
                  comment: null,
                },
              ],
              total: 1,
            };
      },
      {
        disabled: false,
        data: { reviewsEnabled: true, ratingMinReviews: 2, reviewWindowDays: 7 },
        states: {},
        onDraft() {},
        onCommit() {},
      },
    );
    try {
      if (name === "StorefrontAccountsBlock") {
        await input(fieldInput(app.element, "exactPhone"), "11999991234");
        await act(async () =>
          app.element
            .querySelector("form")
            .dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })),
        );
      }
      await waitFor(() => app.element.querySelector("time"));
      const date = app.element.querySelector("time");
      assert.equal(date.dateTime, instant);
      assert.equal(date.textContent, "29/09/2026");
      formatting.configureFormatting({
        locale: "en-US",
        currency: "USD",
        timeZone: "Asia/Tokyo",
      });
      await app.render(app.initial);
      assert.equal(app.element.querySelector("time").textContent, "09/30/2026");
    } finally {
      await app.unmount();
      formatting.configureFormatting(previous);
    }
  });
}

test("review settings save on blur, refuse values outside the server range on the field, and toggle at once", async () => {
  const commits = [];
  const app = await fixture("StorefrontReviewsBlock", () => ({}), {
    part: "config",
    disabled: false,
    data: { reviewsEnabled: false, ratingMinReviews: 10, reviewWindowDays: 7, showRating: true },
    states: {},
    onDraft() {},
    async onCommit(patch) {
      commits.push(patch);
      return true;
    },
  });
  try {
    await click(fieldInput(app.element, "reviewsEnabled"));
    assert.deepEqual(commits[0], { reviewsEnabled: true });
    const days = fieldInput(app.element, "reviewWindowDays");
    await input(days, "45");
    await blur(days);
    assert.equal(commits.length, 1);
    assert.equal(days.getAttribute("aria-invalid"), "true");
    await input(days, "14");
    await blur(days);
    assert.deepEqual(commits[1], { reviewWindowDays: 14 });
  } finally {
    await app.unmount();
  }
});

/*
 * CONTA DO CLIENTE (c3/c6): "Exigir conta" so liga com a conta ligada, o login
 * nao desliga com a exigencia ligada, e a exigencia que nao vale aparece em
 * vermelho dizendo que os pedidos ENTRAM como visitante (a loja nao zera).
 */
function accountPanel(data, states = {}) {
  const commits = [];
  const engineCtx = loadComponent("components/settings/storefront/engine-context.ts");
  const shellCtx = loadComponent("components/settings/storefront/shell-context.ts");
  const { ContaclientePanel } = loadComponent(
    "components/settings/storefront/panels/ContaclientePanel.tsx",
    {
      "react-i18next": translation,
      "../engine-context": engineCtx,
      "../shell-context": shellCtx,
      "../../../ui/formatters": formatting,
    },
  );
  const engine = {
    data,
    view: data,
    states,
    canManage: true,
    publishedState: { capabilities: { customerLogin: data.customerLoginEnabled }, fulfillment: {} },
    async onCommit(patch) {
      commits.push(patch);
      return true;
    },
  };
  const shell = { openPanel: () => undefined };
  const wrap = (child) =>
    React.createElement(
      engineCtx.StorefrontEngineProvider,
      { value: engine },
      React.createElement(shellCtx.StorefrontShellContext.Provider, { value: shell }, child),
    );
  return { ContaclientePanel, wrap, commits };
}
const accountData = (patch = {}) => ({
  enabled: true,
  slug: "design",
  customerLoginEnabled: false,
  requireCustomerAccountBeforePayment: false,
  customerSavedCardsEnabled: false,
  ...patch,
});

test("the account requirement only turns on with the account, and the account never turns off under it", async () => {
  const off = accountPanel(accountData());
  const app = await mount(off.ContaclientePanel, {}, off.wrap);
  try {
    assert.equal(fieldInput(app.element, "requireCustomerAccountBeforePayment").disabled, true);
    assert.equal(fieldInput(app.element, "customerSavedCardsEnabled").disabled, true);
    await click(fieldInput(app.element, "customerLoginEnabled"));
    assert.deepEqual(off.commits, [{ customerLoginEnabled: true }]);
  } finally {
    await app.unmount();
  }
  const on = accountPanel(accountData({ customerLoginEnabled: true, requireCustomerAccountBeforePayment: true }));
  const second = await mount(on.ContaclientePanel, {}, on.wrap);
  try {
    assert.equal(fieldInput(second.element, "customerLoginEnabled").disabled, true);
    await click(fieldInput(second.element, "requireCustomerAccountBeforePayment"));
    assert.deepEqual(on.commits, [{ requireCustomerAccountBeforePayment: false }]);
  } finally {
    await second.unmount();
  }
});

test("a requirement that cannot hold says orders come in as guests, with the server's reason (c3/c6)", async () => {
  const blocked = accountPanel(
    accountData({
      customerLoginEnabled: true,
      requireCustomerAccountBeforePayment: true,
      requireAccountBlockedReason: "LOGIN_UNAVAILABLE",
    }),
    {
      requireCustomerAccountBeforePayment: {
        state: "error",
        message: "Ligue a conta do cliente antes de exigir conta.",
      },
    },
  );
  const app = await mount(blocked.ContaclientePanel, {}, blocked.wrap);
  try {
    const alert = app.element.querySelector('.sfx-note--bad[role="alert"]');
    assert.ok(alert, "a exigencia caida e dita em vermelho");
    assert.ok(alert.textContent.includes("storefrontV5.panels.contacliente.blocked.loginUnavailable"));
    // A frase antiga ("pedidos bloqueados") deixou de ser verdade com c6.
    assert.equal(app.element.textContent.includes("accountsRequiredUnavailable"), false);
    // O 409 do servidor aparece no proprio interruptor.
    assert.ok(app.element.textContent.includes("Ligue a conta do cliente antes de exigir conta."));
  } finally {
    await app.unmount();
  }
});

/*
 * A PREVIA (SPEC §7): o celular segue o painel, mostra o rascunho, simula o
 * horario, troca de perfil e abre o painel certo no clique.
 */
function previewHarness({ route = { area: "inicio", panel: null, tab: null, index: false }, engine: patch = {}, previewScreen = "home", previewAnchor = null } = {}) {
  const engineCtx = loadComponent("components/settings/storefront/engine-context.ts");
  const shellCtx = loadComponent("components/settings/storefront/shell-context.ts");
  const bus = loadComponent("components/settings/storefront/preview-bus.ts");
  const accent = loadComponent("components/settings/storefront/panels/preview-accent.ts");
  const Preview = loadComponent("components/settings/storefront/preview/StorefrontPreview.tsx", {
    "../panels/preview-accent": accent,
    "react-i18next": translation,
    "../engine-context": engineCtx,
    "../shell-context": shellCtx,
    "../preview-bus": bus,
    "../../preview-bus": bus,
    "../../storefront-clients-data": { usePreviewCampaigns: () => ({}) },
    "../../../ui/formatters": formatting,
  }).default;
  const opened = [];
  const data = {
    enabled: true,
    slug: "design",
    theme: "light",
    homeVariant: "CAPA",
    productVariant: "PAGE",
    checkoutVariant: "SINGLE",
    tagline: "O melhor peixe da cidade",
    networkName: "Fishop Peixaria",
    branchLabel: "Fishop",
    logoUrl: null,
    coverUrl: null,
    description: null,
    contactPhone: null,
    contactWhatsApp: false,
    notice: null,
    freeDeliveryAboveCents: null,
    acceptsPickup: true,
    acceptsDelivery: true,
    acceptsTable: false,
    showRating: false,
    reviewsEnabled: false,
    ratingMinReviews: 5,
    reviewWindowDays: 7,
    newBadgeDays: 0,
    featuredCategoryId: null,
    upsellProductIds: [],
    minOrderCents: 0,
    prepMinutesMin: 20,
    prepMinutesMax: 40,
    customerLoginEnabled: true,
    requireCustomerAccountBeforePayment: true,
    onlinePixMode: "OFFERED",
    prepayAboveCents: 0,
    cardMaxInstallments: 1,
    acceptsDebitOnDelivery: false,
    trackingShowsItems: true,
    trackingShowsCourier: false,
    trackingShowsMap: false,
    rating: { average: null, count: 0 },
    ...patch.data,
  };
  const engine = {
    token: "cookie",
    canManage: true,
    canViewCatalog: true,
    saveIdentity: "id",
    storeName: "Design",
    data,
    view: data,
    mediaPreview: {},
    campaignPreview: {},
    previewDraft: false,
    accentColor: undefined,
    publishedState: {
      capabilities: { coupon: true, customerLogin: true, reviews: false, loyalty: false, table: false, branches: false, couponsList: true },
      fulfillment: { pickup: true, delivery: true, table: false },
      banners: [],
      stories: [],
      welcomeCoupon: { id: "w", code: "BEMVINDO10", headline: "30% OFF" },
      rating: null,
    },
    paymentStates: { onlinePix: "active", onlineCard: "off", voucher: "off", cashOnDelivery: "active", cardOnDelivery: "off", pixOnDelivery: "off" },
    catalog: { data: [
      { id: "p1", name: "Traíra na brasa", priceCents: 4200, imageUrl: null, isActive: true, isAvailable: true, preparationTimeMinutes: 25, createdAt: "2026-01-01T00:00:00Z", categoryId: null },
      { id: "p2", name: "Cerveja lata", priceCents: 800, imageUrl: null, isActive: true, isAvailable: true, preparationTimeMinutes: null, createdAt: "2026-01-01T00:00:00Z", categoryId: null },
    ] },
    coupons: { data: couponPage([savedCoupon({ id: "w", code: "BEMVINDO10", type: "PERCENT", percentOff: 30, amountOffCents: null, minSubtotalCents: 2000, isWelcome: true, firstOrderOnly: true })]) },
    loyalty: { data: undefined },
    hours: { data: undefined },
    branch: { data: { timezone: "America/Sao_Paulo" } },
    // `data` ja entrou acima, fundido sobre a loja padrao.
    ...Object.fromEntries(Object.entries(patch).filter(([key]) => key !== "data")),
  };
  const shell = {
    route,
    previewScreen,
    previewAnchor,
    openPanel: (panel, tab) => opened.push([panel, tab]),
  };
  const wrap = (child) =>
    React.createElement(
      engineCtx.StorefrontEngineProvider,
      { value: engine },
      React.createElement(shellCtx.StorefrontShellContext.Provider, { value: shell }, child),
    );
  return { Preview, wrap, bus, accent, opened, engineCtx, shellCtx };
}

test("the phone shows the saved store with the draft on top, and the campaign draft reaches the banner", async () => {
  const harness = previewHarness({
    engine: {
      previewDraft: true,
      campaignPreview: { banner: { id: "draft", title: "Campanha só em rascunho", gradientKey: "sea" } },
    },
  });
  const app = await mount(harness.Preview, {}, harness.wrap);
  try {
    const root = app.element.querySelector('[data-pv-screen="home"]');
    assert.ok(root);
    assert.ok(root.querySelector(".sfv-phone__identity").textContent.includes("O melhor peixe da cidade"));
    assert.equal(root.querySelector(".sfs-banner b").textContent, "Campanha só em rascunho");
    assert.equal(root.querySelector(".sfs-draft").textContent, "storefrontV5.preview.draft");
    await click(app.element.querySelector('[aria-label="storefrontV5.preview.ctl.simAria.closed"]'));
    assert.ok(root.querySelector(".sfs-closed"), "Simular fechada muda so a previa");
    await click(root.querySelector('[data-hot="marca"][data-hot-tab="fotos"]'));
    assert.deepEqual(harness.opened[0], ["marca", "fotos"]);
    await click(app.element.querySelector('[aria-label="storefrontV5.preview.ctl.next"]'));
    assert.ok(app.element.querySelector('[data-pv-screen="welcome"]'));
    assert.ok(byText(app.element, "storefrontV5.preview.ctl.follow"));
  } finally {
    await app.unmount();
  }
});

test("the test color from the Color panel paints only this branch's phone and goes away from the preview itself", async () => {
  const harness = previewHarness();
  const app = await mount(harness.Preview, {}, harness.wrap);
  try {
    const frame = () => app.element.querySelector(".sfs");
    assert.equal(app.element.textContent.includes("storefrontV5.preview.ctl.testAccent"), false);
    // Outra filial (outra identidade) nunca pinta este celular.
    await act(async () => harness.accent.setPreviewAccent("other", "#118844"));
    assert.equal(app.element.textContent.includes("storefrontV5.preview.ctl.testAccent"), false);
    await act(async () => harness.accent.setPreviewAccent("id", "#118844"));
    assert.ok(app.element.textContent.includes("storefrontV5.preview.ctl.testAccent"));
    assert.ok(app.element.querySelector("[style*='--sfs-acc: #118844']") ?? frame()?.closest("[style*='#118844']"), "a cor de teste chega ao celular");
    await click(byText(app.element, "storefrontV5.preview.ctl.testAccentReset"));
    assert.equal(app.element.textContent.includes("storefrontV5.preview.ctl.testAccent"), false);
  } finally {
    harness.accent.setPreviewAccent("id", null);
    await app.unmount();
  }
});

test("the gift checklist fills every value its text asks for, the 30-day ticket included", async () => {
  // A dica do pedido minimo cita o ticket medio ("Abaixo do seu ticket medio
  // de {{avg}}"); sem os valores no t() a tela mostrava o "{{avg}}" cru.
  const calls = [];
  const recording = (key, values) => {
    calls.push([key, values]);
    return t(key, values);
  };
  const harness = previewHarness({
    engine: { data: { avgTicketCents30d: 4550, clientIpTrusted: true } },
  });
  const { WelcomeGift } = loadComponent(
    "components/settings/storefront/welcome/WelcomeGift.tsx",
    {
      "react-i18next": {
        useTranslation: () => ({ t: recording, i18n: { language: "pt-BR" } }),
      },
      "../engine-context": harness.engineCtx,
      "../shell-context": harness.shellCtx,
      "../preview-bus": harness.bus,
      "../../storefront-clients-data": {
        useWelcomeSwap: () => ({ busy: false, error: null, swap: async () => "done" }),
      },
      "../../../ui/formatters": formatting,
    },
  );
  const app = await mount(WelcomeGift, {}, harness.wrap);
  try {
    const hint = calls.find(([key]) =>
      key === "storefrontV5.welcome.checks.minimum.belowHint",
    );
    assert.ok(hint, "R$ 20,00 de minimo abaixo de R$ 45,50 de ticket medio");
    assert.equal(hint[1]?.avg, formatting.formatCurrency(4550));
    assert.equal(hint[1]?.min, formatting.formatCurrency(2000));
  } finally {
    await app.unmount();
  }
});

test("the new-customer test follows the step: the bag applies the gift for a guest and refuses it for an account", async () => {
  const harness = previewHarness({
    route: { area: "clientes", panel: "boasvindas", tab: "testar", index: false },
    previewScreen: "cart",
  });
  harness.bus.previewBus.set({ welcomeStep: "sacola" });
  const app = await mount(harness.Preview, {}, harness.wrap);
  try {
    await waitFor(() => app.element.querySelector('[data-pv-screen="cart"]'));
    const ok = app.element.querySelector(".sfs-coupon--ok");
    assert.ok(ok, "visitante novo ganha o presente");
    assert.ok(ok.textContent.includes("storefrontV5.preview.store.couponApplied"));
    // 30% de R$ 50,00 = R$ 15,00 (Traira 42 + Cerveja 8).
    assert.ok(app.element.textContent.includes(formatting.formatCurrency(1500)));
    await click(byText(app.element, "storefrontV5.preview.ctl.profile.memberstorefrontV5.preview.ctl.profileShort.member") ?? [...app.element.querySelectorAll(".sfx-pvseg--profile button")][1]);
    const refused = app.element.querySelector(".sfs-coupon--refused");
    assert.ok(refused, "quem tem conta ja pediu: recusa");
    assert.ok(refused.textContent.includes("storefrontV5.welcome.quotes.first"));
    harness.bus.previewBus.set({ welcomeStep: "conta" });
    await flush();
    assert.ok(app.element.querySelector('[data-pv-screen="register"]'));
  } finally {
    harness.bus.previewBus.reset();
    await app.unmount();
  }
});

test("preview model: coupon math matches the store, the bag reaches the minimum and payments follow S4", () => {
  const model = loadComponent("components/settings/storefront/preview/model.ts");
  const item = (id, priceCents) => ({ id, name: id, priceCents, imageUrl: null, minutes: null, isNew: false });
  const bag = model.previewBag([item("a", 4200), item("b", 800)], 2000, [item("s1", 1), item("s2", 1)]);
  assert.deepEqual(bag.map((line) => [line.item.id, line.quantity]), [["a", 1], ["b", 1]]);
  const raised = model.previewBag([item("a", 900)], 2000, [item("s1", 1), item("s2", 1)]);
  assert.equal(raised[0].quantity, 3, "a sacola alcanca o minimo do cupom");
  const coupon = { id: "c", active: true, code: "X", type: "PERCENT", percentOff: 30, amountOffCents: null, minSubtotalCents: 2000, isPublic: true, isWelcome: true, firstOrderOnly: true, headline: null, description: null, appliesToPickup: true, appliesToDelivery: false };
  const guest = model.couponMath({ coupon, platformOn: true, profile: "guest", bag, delivery: false });
  assert.deepEqual([guest.state, guest.discount, guest.total], ["applied", 1500, 3500]);
  assert.equal(model.couponMath({ coupon, platformOn: true, profile: "member", bag, delivery: false }).state, "refusedFirst");
  assert.equal(model.couponMath({ coupon, platformOn: true, profile: "guest", bag, delivery: true }).state, "refusedGeneric");
  assert.equal(model.couponMath({ coupon, platformOn: false, profile: "guest", bag, delivery: false }).state, "none");
  const fixed = model.couponMath({ coupon: { ...coupon, type: "FIXED", amountOffCents: 99999 }, platformOn: true, profile: "guest", bag, delivery: false });
  assert.equal(fixed.total, 0, "valor fixo nunca passa dos itens");
  const states = { onlinePix: "active", onlineCard: "pending", voucher: "off", cashOnDelivery: "unpublished", cardOnDelivery: "active", pixOnDelivery: "unverified" };
  assert.deepEqual(model.previewPayments(states, true).map((p) => p.method), ["onlinePix", "cardOnDelivery"]);
  assert.deepEqual(model.previewPayments(states, false).map((p) => p.method), ["onlinePix", "cashOnDelivery", "cardOnDelivery", "pixOnDelivery"]);
  assert.equal(model.followScreen({ panel: "boasvindas", tab: "testar", registry: "cart", welcomeStep: "pagar", couponEditing: false }), "payment");
  assert.equal(model.followScreen({ panel: "cupons", tab: "desconto", registry: "coupons", welcomeStep: "popup", couponEditing: true }), "cart");
  assert.equal(model.profileFor("clube", "niveis"), "member");
  assert.equal(model.profileFor("clube", "banner"), null);
  assert.equal(model.coverPosition({ coverFocal: { x: 140, y: -5 } }, undefined), "100% 0%");
  assert.equal(model.PREVIEW_SCREENS.length, 15);
});
