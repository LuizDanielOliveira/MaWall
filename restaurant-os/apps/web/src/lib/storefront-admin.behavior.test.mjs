import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import {
  React,
  act,
  click,
  deferred,
  flush,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const t = (key) => key;
const i18n = { __esModule: true, default: { t } };
const formatting = loadComponent("ui/formatters.ts", { "../i18n": i18n });
formatting.configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const user = (branch = "A") => ({
  id: "operator",
  tenantId: "network",
  branchId: branch,
  roles: ["owner"],
  permissions: [
    "branch.manage",
    "tenant.manage",
    "table.view",
    "table.manage",
    "customer.manage",
    "product.view",
  ],
});
const auth = { user: user(), sessionVersion: 1, authorizationIdentity: 1 };
const button = (root, key) =>
  [...root.querySelectorAll("button")].find(
    (x) => x.textContent === `storefrontV5.admin.${key}`,
  );
const field = (root, key) =>
  [...root.querySelectorAll("label")]
    .find(
      (x) =>
        x.querySelector("span")?.textContent === `storefrontV5.admin.${key}` ||
        x.textContent === `storefrontV5.admin.${key}`,
    )
    ?.querySelector("input,select");
async function submit(form) {
  assert.ok(form);
  await act(async () =>
    form.dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    ),
  );
  await flush();
}
async function fixture(name, handler, props = {}) {
  const calls = [];
  const transport = async (path, options) => {
    calls.push({ path, ...options });
    return handler(path, options);
  };
  const api = loadComponent("lib/storefront-admin-api.ts", {
    "./api": { apiFetch: transport },
  }).storefrontAdminApi;
  const transition = loadComponent("lib/authentication-transition.ts");
  const stubs = {
    "react-i18next": { useTranslation: () => ({ t }) },
    "../../auth/use-auth": { useAuth: () => auth },
    "../../lib/api": { apiFetch: transport },
    "../../lib/storefront-admin-api": { storefrontAdminApi: api },
    "../../lib/authentication-transition": transition,
    "../../i18n": i18n,
    "../../ui/formatters": formatting,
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
  const component = loadComponent(`components/settings/${name}.tsx`, stubs)[
    name
  ];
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
    transition,
    initial,
    async unmount() {
      await app.unmount();
      client.clear();
    },
  };
}
const banner = (id) => ({
  id,
  title: id,
  active: true,
  sortOrder: 0,
  imageUrl: null,
  gradientKey: "ember",
  emoji: "🔥",
  targetKind: "NONE",
  targetRef: null,
  createdAt: "2026-09-30T00:00:00Z",
  updatedAt: "2026-09-30T00:00:00Z",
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
test("campaign publication waits for the uploader confirmation while cancellation remains available", async () => {
  const app = await fixture("StorefrontCampaignsBlock", (path, o) =>
    o.method === "POST"
      ? banner("new")
      : path.includes("coupons")
        ? { data: [] }
        : [],
  );
  try {
    await waitFor(() => !button(app.element, "add").disabled);
    await click(button(app.element, "add"));
    await input(field(app.element, "title"), "Arte pendente");
    await click(app.element.querySelector("[data-media-probe]"));
    assert.equal(button(app.element, "save").disabled, true);
    assert.equal(button(app.element, "cancel").disabled, false);
    await submit(app.element.querySelector("form"));
    assert.equal(app.calls.filter((x) => x.method === "POST").length, 0);
    await click(app.element.querySelector("[data-media-probe]"));
    await submit(app.element.querySelector("form"));
    await waitFor(() => app.calls.some((x) => x.method === "POST"));
  } finally {
    await app.unmount();
  }
});

test("public welcome coupon metadata preserves the original percentage and cent parsers", async () => {
  const app = await fixture("CouponsBlock", (_path, options) =>
    options.method === "POST"
      ? { id: "coupon", ...options.body }
      : {
          data: [],
          total: 0,
          page: 1,
          limit: 20,
          capabilities: { coupon: true },
        },
  );
  const original = (key) =>
    [...app.element.querySelectorAll("label")]
      .find(
        (x) =>
          x.querySelector("span")?.textContent ===
          `settings.coupons.field.${key}`,
      )
      ?.querySelector("input");
  try {
    await click(
      [...app.element.querySelectorAll("button")].find(
        (x) => x.textContent === "settings.coupons.new",
      ),
    );
    await click(field(app.element, "isWelcome"));
    await input(original("code"), "bemvindo");
    await input(original("percent"), "20");
    await input(original("minSubtotal"), "10,00");
    await input(original("maxRedemptions"), "50");
    await input(original("perPhone"), "1");
    await input(field(app.element, "headline"), "Primeira compra");
    await input(field(app.element, "endsAt"), "2030-10-01T12:00");
    await click(app.element.querySelector(".coupons__form .cust-primary"));
    await waitFor(() => app.calls.some((x) => x.method === "POST"));
    const body = app.calls.find((x) => x.method === "POST").body;
    assert.equal(body.code, "BEMVINDO");
    assert.equal(body.type, "PERCENT");
    assert.equal(body.percentOff, 20);
    assert.equal(body.minSubtotalCents, 1000);
    assert.equal(body.maxRedemptions, 50);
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

test("product tags and builder metadata keep the existing price and cost unchanged", async () => {
  const { ProductForm } = loadComponent("components/menu/ProductForm.tsx", {
    "react-i18next": { useTranslation: () => ({ t }) },
    "../../i18n": i18n,
    "../../ui/formatters": formatting,
    "../../lib/image-probe": { useImageProbe: () => ({ status: "idle" }) },
    "./ProductGalleryField": { ProductGalleryField: () => null },
    "./ProductMediaUpload": { ProductMediaUpload: () => null },
  });
  let saved;
  const app = await mount(ProductForm, {
    values: {
      name: "Peixe",
      type: "SIMPLE",
      priceCents: 2500,
      costCents: 1200,
      preparationTimeMinutes: 15,
      isActive: true,
      isAvailable: true,
      tags: ["Novo"],
      builderKind: "NONE",
    },
    editing: true,
    categories: [],
    stations: [],
    saving: false,
    onSave: async (body) => {
      saved = body;
      return true;
    },
    onCancel() {},
  });
  try {
    const pick = (key) =>
      [...app.element.querySelectorAll("label")]
        .find((x) => x.textContent.startsWith(`menu.storefrontFields.${key}`))
        ?.querySelector("input,select");
    await input(pick("tags"), "Na brasa");
    await click(
      [...app.element.querySelectorAll("button")].find(
        (x) => x.textContent === "menu.storefrontFields.addTag",
      ),
    );
    await input(pick("builderKind"), "HALF_AND_HALF");
    await submit(app.element.querySelector("form"));
    assert.deepEqual(saved.tags, ["Novo", "Na brasa"]);
    assert.equal(saved.builderKind, "HALF_AND_HALF");
    assert.equal(saved.priceCents, 2500);
    assert.equal(saved.costCents, 1200);
  } finally {
    await app.unmount();
  }
});

test("modifier image removal is an explicit null while its existing price stays unchanged", async () => {
  const { ModifierForm } = loadComponent(
    "components/modifiers/ModifierForm.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t }) },
      "../../i18n": i18n,
      "../../ui/formatters": formatting,
      "../menu/ProductMediaUpload": { ProductMediaUpload: () => null },
    },
  );
  let saved;
  const app = await mount(ModifierForm, {
    modifier: {
      name: "Camarão",
      priceCents: 3490,
      imageUrl: "https://images.example/old.webp",
      sortOrder: 2,
      isActive: true,
    },
    saving: false,
    onSave: async (body) => {
      saved = body;
      return true;
    },
    onCancel() {},
  });
  try {
    await input(app.element.querySelector('input[type="url"]'), "");
    await submit(app.element.querySelector("form"));
    assert.equal(saved.imageUrl, null);
    assert.equal(saved.priceCents, 3490);
  } finally {
    await app.unmount();
  }
});

test("campaign saves compound art/destination/dates and retries an uncertain create with the same UUID", async () => {
  let attempts = 0;
  const app = await fixture("StorefrontCampaignsBlock", (path, o) => {
    if (o.method === "POST") {
      attempts++;
      if (attempts === 1) throw Error("timeout");
      return { ...banner("saved"), ...o.body };
    }
    return path.includes("coupons") ? { data: [] } : [];
  });
  try {
    await waitFor(() => !button(app.element, "add").disabled);
    await click(button(app.element, "add"));
    await input(field(app.element, "title"), "Friday");
    await submit(app.element.querySelector("form"));
    await waitFor(() => app.element.querySelector('[role="alert"]'));
    await submit(app.element.querySelector("form"));
    await waitFor(() => !app.element.querySelector("form"));
    const writes = app.calls.filter((x) => x.method === "POST");
    assert.equal(writes.length, 2);
    assert.equal(writes[0].idempotencyKey, writes[1].idempotencyKey);
    assert.equal(writes[0].body.imageUrl, null);
    assert.equal(writes[0].body.gradientKey, "ember");
    assert.equal(writes[0].body.targetRef, null);
    assert.equal(writes[0].body.startsAt, null);
    assert.ok(writes[0].signal instanceof AbortSignal);
  } finally {
    await app.unmount();
  }
});
test("campaign reordering sends the entire branch list including inactive items", async () => {
  const rows = [
    banner("one"),
    { ...banner("two"), active: false },
    banner("three"),
  ];
  const app = await fixture("StorefrontCampaignsBlock", (path, o) =>
    o.method === "PUT"
      ? rows
      : path.endsWith("banners")
        ? rows
        : path.includes("coupons")
          ? { data: [] }
          : [],
  );
  try {
    await waitFor(
      () => app.element.querySelectorAll(".sfv__records > li").length === 3,
    );
    await click(
      app.element.querySelectorAll(
        '[aria-label="storefrontV5.admin.moveDown"]',
      )[0],
    );
    await waitFor(() => app.calls.some((x) => x.method === "PUT"));
    assert.deepEqual(app.calls.find((x) => x.method === "PUT").body.ids, [
      "two",
      "one",
      "three",
    ]);
  } finally {
    await app.unmount();
  }
});
test("loyalty denies network reads to branch-only operators and blocks activation without verified login", async () => {
  const denied = await fixture(
    "StorefrontLoyaltyBlock",
    () => {
      throw Error("must not read");
    },
    { canManageNetwork: false },
  );
  try {
    assert.equal(denied.calls.length, 0);
    assert.ok(
      denied.element.textContent.includes("storefrontV5.admin.networkOnly"),
    );
  } finally {
    await denied.unmount();
  }
  const app = await fixture("StorefrontLoyaltyBlock", (path) =>
    path.endsWith("loyalty") ? program() : [],
  );
  try {
    await waitFor(() => button(app.element, "edit"));
    await click(button(app.element, "edit"));
    assert.equal(field(app.element, "enabled").disabled, true);
    await input(field(app.element, "pointsPerReal"), "15");
    await submit(app.element.querySelector("form"));
    await waitFor(() => app.calls.some((x) => x.method === "PUT"));
    const body = app.calls.find((x) => x.method === "PUT").body;
    assert.equal(body.enabled, false);
    assert.deepEqual(
      Object.keys(body).sort(),
      [
        "enabled",
        "name",
        "pointsPerReal",
        "ratingBonusPoints",
        "maxPointsPerDay",
        "pointsExpireMonths",
        "levels",
      ].sort(),
    );
  } finally {
    await app.unmount();
  }
});
test("reward edit sends only writable DTO keys, keeping price and product association", async () => {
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
  const app = await fixture("StorefrontLoyaltyBlock", (path, o) =>
    o.method === "PATCH"
      ? { ...reward, ...o.body }
      : path.endsWith("loyalty")
        ? { ...program(), rewards: [reward] }
        : [],
  );
  try {
    await waitFor(
      () => app.element.querySelectorAll(".sfv__records li").length === 1,
    );
    await click(app.element.querySelector(".sfv__records button"));
    assert.equal(
      app.element.querySelector('option[value="product"]').textContent,
      "storefrontV5.admin.savedProduct",
    );
    await input(field(app.element, "name"), "Porção");
    await submit(app.element.querySelector("form"));
    await waitFor(() => app.calls.some((x) => x.method === "PATCH"));
    const body = app.calls.find((x) => x.method === "PATCH").body;
    assert.deepEqual(
      Object.keys(body).sort(),
      [
        "name",
        "productId",
        "costPoints",
        "emoji",
        "imageUrl",
        "active",
        "sortOrder",
      ].sort(),
    );
    assert.equal(body.costPoints, 250);
    assert.equal(body.productId, "product");
  } finally {
    await app.unmount();
  }
});
test("QR timeout requires an explicit second confirmation and never silently rotates on refresh", async () => {
  const app = await fixture(
    "StorefrontTablesQrBlock",
    (_path, o) => {
      if (o.method === "POST") throw Error("timeout");
      return {
        activeCount: 1,
        tables: [
          {
            tableId: "table",
            tableLabel: "Mesa 1",
            code: "1",
            active: {
              tokenHash: "abcdef0123456789",
              createdAt: "2026-09-30T00:00:00Z",
            },
            rotatedCount: 0,
          },
        ],
      };
    },
    {
      publicLink: "https://store.example/pedir/demo",
      storeName: "Real",
      canView: true,
    },
  );
  try {
    await waitFor(() => button(app.element, "rotateQr"));
    await click(button(app.element, "rotateQr"));
    assert.equal(app.calls.filter((x) => x.method === "POST").length, 0);
    await click(button(app.element, "confirm"));
    await waitFor(() =>
      app.element.textContent.includes("storefrontV5.admin.qrUnknown"),
    );
    await click(button(app.element, "refresh"));
    assert.equal(app.calls.filter((x) => x.method === "POST").length, 1);
    assert.equal(app.element.querySelector(".sfv-qr-print"), null);
    assert.equal(
      JSON.stringify(
        app.client
          .getQueryCache()
          .getAll()
          .map((x) => x.state.data),
      ).includes("#mesa="),
      false,
    );
  } finally {
    await app.unmount();
  }
});
test("QR secret is absent from query cache and forgotten after print", async () => {
  const secret = "ONE_TIME_SECRET";
  const app = await fixture(
    "StorefrontTablesQrBlock",
    (_path, o) =>
      o.method === "POST"
        ? {
            tableId: "table",
            tableLabel: "Mesa 1",
            token: secret,
            tokenHash: "hash",
            createdAt: "2026-09-30T00:00:00Z",
            rotated: false,
            fragment: `#mesa=${secret}`,
          }
        : {
            activeCount: 0,
            tables: [
              {
                tableId: "table",
                tableLabel: "Mesa 1",
                code: "1",
                active: null,
                rotatedCount: 0,
              },
            ],
          },
    {
      publicLink: "https://store.example/pedir/demo",
      storeName: "Real",
      canView: true,
    },
  );
  try {
    await waitFor(() => button(app.element, "issueQr"));
    await click(button(app.element, "issueQr"));
    await click(button(app.element, "confirm"));
    await waitFor(() => app.element.querySelector(".sfv-qr-print img"));
    assert.equal(
      JSON.stringify(
        app.client
          .getQueryCache()
          .getAll()
          .map((x) => x.state.data),
      ).includes(secret),
      false,
    );
    await act(async () => window.dispatchEvent(new window.Event("afterprint")));
    assert.equal(app.element.querySelector(".sfv-qr-print"), null);
  } finally {
    await app.unmount();
  }
});
test("account search/export are uncached and erasure requires explicit confirmation/reason", async () => {
  const app = await fixture("StorefrontAccountsBlock", (path, o) =>
    o.method === "DELETE"
      ? { accountId: "account", erasedAt: "now" }
      : {
          accounts: [
            {
              id: "account",
              name: null,
              phoneMasked: "••••1234",
              since: "2026-09-30T00:00:00Z",
              lastLoginAt: null,
              erased: false,
            },
          ],
        },
  );
  try {
    await input(field(app.element, "exactPhone"), "11999991234");
    await submit(app.element.querySelector("form"));
    await waitFor(() => button(app.element, "erase"));
    assert.equal(app.calls[0].cache, "no-store");
    assert.equal(app.client.getQueryCache().getAll().length, 0);
    await click(button(app.element, "erase"));
    assert.equal(button(app.element, "confirm").disabled, true);
    await input(field(app.element, "confirmationPhone"), "1234");
    await input(field(app.element, "reason"), "Pedido do titular");
    await submit(app.element.querySelectorAll("form")[1]);
    await waitFor(() => app.calls.some((x) => x.method === "DELETE"));
    const erased = app.calls.find((x) => x.method === "DELETE");
    assert.deepEqual(erased.body, {
      confirmation: "1234",
      reason: "Pedido do titular",
    });
    assert.ok(erased.idempotencyKey);
  } finally {
    await app.unmount();
  }
});
for (const name of [
  "StorefrontAccountsBlock",
  "StorefrontReviewsBlock",
  "StorefrontTablesQrBlock",
]) {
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
          return {
            accounts: [
              {
                id: "account",
                name: null,
                phoneMasked: "••••1234",
                since: instant,
                lastLoginAt: null,
                erased: false,
              },
            ],
          };
        if (name === "StorefrontTablesQrBlock")
          return {
            activeCount: 1,
            tables: [
              {
                tableId: "table",
                tableLabel: "Mesa 1",
                code: "1",
                active: { tokenHash: "abcdef0123456789", createdAt: instant },
                rotatedCount: 0,
              },
            ],
          };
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
        canView: true,
        publicLink: "https://store.example/pedir/demo",
        storeName: "Real",
        disabled: false,
        data: { reviewsEnabled: true, ratingMinReviews: 2 },
          states: {},
        onDraft() {},
        onCommit() {},
      },
    );
    try {
      if (name === "StorefrontAccountsBlock") {
        await input(field(app.element, "exactPhone"), "11999991234");
        await submit(app.element.querySelector("form"));
      }
      await waitFor(() => app.element.querySelector("time"));
      const date = app.element.querySelector("time");
      assert.equal(date.dateTime, instant);
      assert.equal(
        date.textContent,
        "29/09/2026",
        "branch is still on the preceding date, with en-GB day/month order",
      );
      formatting.configureFormatting({
        locale: "en-US",
        currency: "USD",
        timeZone: "Asia/Tokyo",
      });
      await app.render(app.initial);
      assert.equal(
        app.element.querySelector("time").textContent,
        "09/30/2026",
        "branch authority changes both date and locale; browser defaults never decide",
      );
    } finally {
      await app.unmount();
      formatting.configureFormatting(previous);
    }
  });
}

test("authentication transition aborts a pending command and blocks sends until the confirmed React identity matches", async () => {
  const slow = deferred();
  let writes = 0;
  const app = await fixture("StorefrontCampaignsBlock", (path, o) => {
    if (o.method === "POST") {
      writes++;
      return slow.promise;
    }
    return path.includes("coupons") ? { data: [] } : [];
  });
  try {
    await waitFor(() => !button(app.element, "add").disabled);
    await click(button(app.element, "add"));
    await input(field(app.element, "title"), "Old draft");
    await submit(app.element.querySelector("form"));
    assert.equal(writes, 1);
    const oldSignal = app.calls.find((x) => x.method === "POST").signal;
    let epoch;
    await act(async () => {
      epoch = app.transition.beginAuthenticationTransition();
    });
    assert.equal(oldSignal.aborted, true);
    await submit(app.element.querySelector("form"));
    assert.equal(writes, 1);
    await act(async () =>
      app.transition.confirmAuthenticationIdentity(user("B"), epoch),
    );
    await submit(app.element.querySelector("form"));
    assert.equal(writes, 1);
    await act(async () => slow.resolve(banner("old-response")));
    assert.ok(
      app.element.querySelector("form"),
      "old response never acknowledges the draft",
    );
  } finally {
    await app.unmount();
  }
});
test("a /me during cookie replacement cannot release the transition, and stale generations cannot release a later transition", () => {
  const state = loadComponent("lib/authentication-transition.ts");
  const first = state.beginAuthenticationTransition();
  state.confirmAuthenticationIdentity(user());
  assert.equal(state.authenticationTransitionPending(), true);
  const second = state.beginAuthenticationTransition();
  state.confirmAuthenticationIdentity(user(), first);
  assert.equal(state.authenticationTransitionPending(), true);
  state.allowAuthenticationRevalidation(second);
  state.confirmAuthenticationIdentity(user("B"));
  assert.equal(state.authenticationContextReady(user()), false);
  assert.equal(state.authenticationContextReady(user("B")), true);
  state.confirmAuthenticationIdentity(null);
  assert.equal(state.authenticationContextReady(user("B")), false);
});
test("category public note and featured flag reach the original compound save", async () => {
  const { CategoryForm } = loadComponent("components/menu/CategoryForm.tsx", {
    "react-i18next": { useTranslation: () => ({ t }) },
  });
  let saved;
  const app = await mount(CategoryForm, {
    category: {
      name: "Peixes",
      sortOrder: 0,
      isActive: true,
      publicNote: "Old",
      isFeatured: false,
    },
    saving: false,
    onSave: async (body) => {
      saved = body;
      return true;
    },
    onCancel() {},
  });
  try {
    const note = app.element.querySelector("textarea");
    assert.equal(note.maxLength, 160);
    await input(note, "Porções para compartilhar");
    await click(app.element.querySelector('input[type="checkbox"]'));
    await submit(app.element.querySelector("form"));
    assert.equal(saved.publicNote, "Porções para compartilhar");
    assert.equal(saved.isFeatured, true);
    assert.equal(saved.name, "Peixes");
  } finally {
    await app.unmount();
  }
});
test("MAX pricing cannot save with only one selectable option", async () => {
  const { ModifierGroupForm } = loadComponent(
    "components/modifiers/ModifierGroupForm.tsx",
    { "react-i18next": { useTranslation: () => ({ t }) } },
  );
  const saves = [];
  const app = await mount(ModifierGroupForm, {
    group: {
      name: "Sabores",
      minSelected: 0,
      maxSelected: 1,
      isRequired: false,
      isActive: true,
      sortOrder: 0,
      pricingMode: "ADDITIVE",
    },
    saving: false,
    onSave: async (body) => {
      saves.push(body);
      return true;
    },
    onCancel() {},
  });
  try {
    const pricingSelect = app.element
      .querySelector('option[value="MAX_OF_SELECTED"]')
      .closest("select");
    await input(pricingSelect, "MAX_OF_SELECTED");
    await submit(app.element.querySelector("form"));
    assert.equal(saves.length, 0);
    await input(app.element.querySelectorAll('input[type="number"]')[1], "2");
    await submit(app.element.querySelector("form"));
    assert.equal(saves[0].pricingMode, "MAX_OF_SELECTED");
    assert.equal(saves[0].maxSelected, 2);
    assert.equal(saves[0].builderRole, "STANDARD");
  } finally {
    await app.unmount();
  }
});
test("the real catalog boundary clears A3 drafts across cookie replacement and same-branch authorization changes", async () => {
  const core = loadComponent("lib/authorization-session.ts");
  const transition = loadComponent("lib/authentication-transition.ts", {
    "./authorization-session": core,
  });
  const AuthContext = React.createContext(null);
  const { CatalogIdentityBoundary } = loadComponent(
    "components/menu/CatalogIdentityBoundary.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t }) },
      "../../auth/use-auth": { AuthContext },
      "../../lib/authorization-session": core,
    },
  );
  const { CategoryForm } = loadComponent("components/menu/CategoryForm.tsx", {
    "react-i18next": { useTranslation: () => ({ t }) },
    "../../lib/authorization-session": core,
  });
  const saves = [];
  const context = (actor) => ({
    user: actor,
    sessionVersion: 1,
    authorizationIdentity: 1,
  });
  function Catalog({ actor }) {
    return React.createElement(
      AuthContext.Provider,
      { value: context(actor) },
      React.createElement(
        CatalogIdentityBoundary,
        null,
        React.createElement(CategoryForm, {
          category: null,
          saving: false,
          onSave: async (body) => {
            saves.push({ branch: actor.branchId, body });
            return true;
          },
          onCancel() {},
        }),
      ),
    );
  }
  transition.confirmAuthenticationIdentity(user());
  const app = await mount(Catalog, { actor: user() });
  try {
    await input(
      app.element.querySelector(
        'input:not([type="checkbox"]):not([type="number"])',
      ),
      "Categoria anterior",
    );
    await input(app.element.querySelector("textarea"), "Rascunho da filial A");
    await click(app.element.querySelector('input[type="checkbox"]'));
    let generation;
    await act(async () => {
      generation = transition.beginAuthenticationTransition();
    });
    assert.equal(app.element.querySelector("form"), null);
    assert.equal(saves.length, 0);
    await act(async () =>
      transition.confirmAuthenticationIdentity(user("B"), generation),
    );
    assert.equal(
      app.element.querySelector("form"),
      null,
      "confirmation cannot unlock the old React actor",
    );
    await app.render({ actor: user("B") });
    assert.equal(app.element.querySelector("textarea").value, "");
    assert.equal(
      app.element.querySelector('input[type="checkbox"]').checked,
      false,
    );
    await input(app.element.querySelector("input:not([type])"), "Categoria B");
    await submit(app.element.querySelector("form"));
    assert.equal(saves.length, 1);
    assert.equal(saves[0].branch, "B");
    assert.equal(saves[0].body.publicNote, null);
    assert.equal(saves[0].body.isFeatured, false);
    await input(
      app.element.querySelector("textarea"),
      "Outro rascunho privado",
    );
    const changed = {
      ...user("B"),
      permissions: [...user("B").permissions, "product.manage"],
    };
    await act(async () => transition.confirmAuthenticationIdentity(changed));
    await app.render({ actor: changed });
    assert.equal(
      app.element.querySelector("textarea").value,
      "",
      "full authorization fingerprint fences drafts even when branch and counters stay equal",
    );
  } finally {
    await app.unmount();
  }
});

test("the A3 form rejects submission synchronously while cookie-changing HTTP is pending", async () => {
  const transition = loadComponent("lib/authentication-transition.ts");
  const { CategoryForm } = loadComponent("components/menu/CategoryForm.tsx", {
    "react-i18next": { useTranslation: () => ({ t }) },
    "../../lib/authorization-session": transition,
  });
  const saves = [];
  transition.confirmAuthenticationIdentity(user());
  const app = await mount(CategoryForm, {
    category: { name: "Peixes", sortOrder: 0, isActive: true },
    saving: false,
    onSave: async (body) => {
      saves.push(body);
      return true;
    },
    onCancel() {},
  });
  try {
    await input(app.element.querySelector("textarea"), "Texto público");
    const generation = transition.beginAuthenticationTransition();
    await submit(app.element.querySelector("form"));
    assert.equal(saves.length, 0);
    transition.confirmAuthenticationIdentity(user(), generation);
  } finally {
    await app.unmount();
  }
});
test("catalog form HTTP preserves payloads and aborts its captured signal before cookie replacement, including StrictMode", async () => {
  const core = loadComponent("lib/authorization-session.ts");
  const calls = [];
  const form = loadComponent("components/menu/catalog-form-request.ts", {
    "../../lib/authorization-session": core,
    "../../lib/api": {
      apiFetch: async (path, options) => {
        calls.push({ path, options });
        return { id: "saved" };
      },
    },
  });
  let active;
  function Probe() {
    active = form.useCatalogFormRequests();
    return null;
  }
  core.advanceAuthenticationTransition(user());
  const app = await mount(Probe, {}, (child) =>
    React.createElement(React.StrictMode, null, child),
  );
  try {
    const signal = active.current.signal;
    assert.equal(signal.aborted, false);
    const product = {
      name: "Peixe",
      priceCents: 2500,
      costCents: 1200,
      tags: ["Novo"],
      builderKind: "HALF_AND_HALF",
    };
    await form.catalogFormApi.product("cookie", null, product, signal);
    await form.catalogFormApi.product("cookie", "product", product, signal);
    await form.catalogFormApi.category(
      "cookie",
      "category",
      {
        name: "Porções",
        publicNote: null,
        isFeatured: true,
        sortOrder: 0,
        isActive: true,
      },
      signal,
    );
    await form.catalogFormApi.group(
      "cookie",
      "group",
      { name: "Sabores", pricingMode: "MAX_OF_SELECTED", maxSelected: 2 },
      signal,
    );
    await form.catalogFormApi.modifier(
      "cookie",
      "group",
      "option",
      { name: "Camarão", priceCents: 3490, imageUrl: null },
      signal,
    );
    assert.deepEqual(
      calls.map((x) => [x.path, x.options.method]),
      [
        ["/products", "POST"],
        ["/products/product", "PATCH"],
        ["/categories/category", "PATCH"],
        ["/modifier-groups/group", "PATCH"],
        ["/modifier-groups/group/modifiers/option", "PATCH"],
      ],
    );
    assert.equal(
      calls[0].options.body,
      product,
      "the complete original monetary body is forwarded without rewriting",
    );
    assert.equal(calls[4].options.body.priceCents, 3490);
    assert.equal(calls[4].options.body.imageUrl, null);
    assert.ok(calls.every((x) => x.options.signal === signal));
    const generation = core.advanceAuthenticationTransition();
    assert.equal(
      signal.aborted,
      true,
      "synchronous barrier aborts before the cookie-changing HTTP begins",
    );
    assert.throws(
      () => form.catalogFormApi.product("cookie", null, product, signal),
      { name: "AbortError" },
    );
    assert.equal(calls.length, 5);
    core.advanceAuthenticationTransition(user("B"), generation);
  } finally {
    await app.unmount();
  }
});
