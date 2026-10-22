import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import {
  React,
  click,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const {
  QueryClient,
  QueryClientProvider,
  timeoutManager,
} = require("@tanstack/react-query");
// Removed active queries can retain their normal five-minute GC timer outside
// the cache. Own these library timers so test teardown also cleans those up.
const queryTimers = new Set();
timeoutManager.setTimeoutProvider({
  setTimeout(callback, delay) {
    const timer = setTimeout(() => {
      queryTimers.delete(timer);
      callback();
    }, delay);
    queryTimers.add(timer);
    return timer;
  },
  clearTimeout(timer) {
    queryTimers.delete(timer);
    clearTimeout(timer);
  },
  setInterval,
  clearInterval,
});
test.after(() => {
  for (const timer of queryTimers) clearTimeout(timer);
  queryTimers.clear();
  window.close();
});
const { ApiError } = loadComponent("lib/api-error.ts");
const prefix = "integrations.center.publication.";
const publicId = "catalog-connection";
const item = {
  action: "UPDATE",
  localProductId: "product",
  externalCode: "product",
  partnerItemId: "remote-product",
  name: "Existing product",
  description: null,
  priceCents: 1200,
  priceSource: "CHANNEL",
  status: "AVAILABLE",
  localCategoryId: "category",
  categoryName: "Menu",
  priceDeltaCents: 200,
  optionGroups: [],
  imageUrl: null,
};
function preview() {
  return {
    connection: {
      publicId,
      provider: "ifood",
      status: "ACTIVE",
      displayName: "Test",
      adapterVersion: 1,
    },
    catalogId: "catalog",
    planFingerprint: "a".repeat(64),
    readAt: new Date().toISOString(),
    connectionBlockers: [],
    itemsOverCap: 0,
    publishable: true,
    categoriesToCreate: [],
    plan: {
      categories: [],
      items: [item],
      orphans: [],
      blockers: [],
      warnings: [],
      preview: {
        categoriesToCreate: 0,
        itemsToCreate: 0,
        itemsToUpdate: 1,
        itemsUnchanged: 0,
        itemsPublishedPaused: 0,
        priceIncreases: 1,
        priceDecreases: 0,
        largestPriceSwingCents: 200,
        orphans: 0,
      },
    },
  };
}
const button = (view, key) =>
  [...view.element.querySelectorAll("button")].find(
    (element) => element.textContent.trim() === prefix + key,
  );
async function open({
  publishError = null,
  outcomes = ["UNKNOWN"],
  categoryOutcome = null,
  allowed = true,
  connectionBlockers = [],
  unchanged = false,
} = {}) {
  const calls = [],
    invalidations = [];
  let reads = 0;
  const api = {
    integrationCatalogPreview: async () => {
      reads += 1;
      const plan = preview();
      if (unchanged) {
        plan.plan.items[0] = {
          ...item,
          action: "UNCHANGED",
          priceDeltaCents: 0,
        };
        plan.plan.preview.itemsToUpdate = 0;
        plan.plan.preview.itemsUnchanged = 1;
        plan.plan.preview.priceIncreases = 0;
      }
      return {
        ...plan,
        connectionBlockers,
        publishable: connectionBlockers.length === 0,
      };
    },
    publishIntegrationCatalog: async (...args) => {
      calls.push(args);
      if (publishError) throw publishError;
      return {
        connectionPublicId: publicId,
        catalogId: "catalog",
        planFingerprint: "a".repeat(64),
        categories: categoryOutcome
          ? [{ outcome: categoryOutcome, name: "New category" }]
          : [],
        items: outcomes.map((outcome, index) => ({
          ...item,
          localProductId: "product-" + index,
          outcome,
          error: null,
          detail: null,
          outcomeKey: null,
          photoWarning: null,
        })),
        summary: {
          published: outcomes.filter((value) => value === "PUBLISHED").length,
          queued: outcomes.filter((value) => value === "QUEUED").length,
          partial: outcomes.filter((value) => value === "PARTIAL").length,
        },
        requiresReview:
          outcomes.some(
            (value) =>
              value === "UNKNOWN" || value === "QUEUED" || value === "PARTIAL",
          ) || categoryOutcome === "UNCONFIRMED",
      };
    },
  };
  const { CatalogPublicationPanel } = loadComponent(
    "components/integrations/CatalogPublicationPanel.tsx",
    {
      "../../lib/api": { api, ApiError },
      "../../lib/operator-error": {
        operatorErrorMessage: (_error, _t, fallback) => fallback,
      },
      "../../lib/dashboard-route": {
        dashboardSectionPath: (key) => "/app/" + key,
      },
      "../../ui/formatters": {
        formatCurrency: (value) => String(value),
        formatTime: String,
      },
      "react-i18next": {
        useTranslation: () => ({
          t: (key, values) =>
            key + (values?.count === undefined ? "" : ":" + values.count),
        }),
      },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  const invalidate = client.invalidateQueries.bind(client);
  client.invalidateQueries = (options) => {
    invalidations.push(options.queryKey);
    return invalidate(options);
  };
  const view = await mount(
    CatalogPublicationPanel,
    {
      token: "session",
      connection: { publicId, status: "ACTIVE", provider: "ifood" },
      canPublishMenu: allowed,
      onPublished: () => {},
    },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  await click(button(view, "review"));
  await waitFor(() =>
    view.element.textContent.includes(
      unchanged ? prefix + "nothingTitle" : "Existing product",
    ),
  );
  return {
    view,
    calls,
    invalidations,
    reads: () => reads,
    close: async () => {
      await view.unmount();
      client.clear();
    },
  };
}
async function submit(harness) {
  await input(
    harness.view.element.querySelector('input:not([type="checkbox"])'),
    publicId,
  );
  await input(
    harness.view.element.querySelector("textarea"),
    "Reviewed the catalog changes before publication",
  );
  for (const checkbox of harness.view.element.querySelectorAll(
    'input[type="checkbox"]',
  ))
    await click(checkbox);
  assert.equal(button(harness.view, "publish").disabled, false);
  await click(button(harness.view, "publish"));
  await waitFor(() => harness.calls.length === 1);
}

test("unknown results remain distinct from rejected and published items, without claiming the old price", async () => {
  const h = await open({ outcomes: ["UNKNOWN", "REJECTED", "PUBLISHED"] });
  try {
    await submit(h);
    await waitFor(() =>
      h.view.element.textContent.includes(prefix + "result.hasUnconfirmed"),
    );
    const text = h.view.element.textContent;
    assert.ok(text.includes(prefix + "result.unconfirmed:1"));
    assert.ok(text.includes(prefix + "result.failed:1"));
    assert.ok(text.includes(prefix + "result.published:1"));
    assert.ok(!text.includes(prefix + "result.hasFailures"));
    assert.ok(!text.includes(prefix + "result.allOk"));
    assert.ok(
      h.view.element.querySelector(".catalog-publication__result.is-partial"),
    );
    assert.ok(
      h.invalidations.some(
        (key) =>
          key[0] === "catalog-command-resolutions" && key[1] === publicId,
      ),
    );
    assert.equal(h.calls.length, 1);
    assert.equal(h.reads(), 1);
  } finally {
    await h.close();
  }
});

test("a plan without changes still explains preserved remote group and option pauses", async () => {
  const h = await open({ unchanged: true });
  try {
    assert.ok(h.view.element.textContent.includes(prefix + "preservedPauses"));
    assert.ok(h.view.element.textContent.includes(prefix + "nothingTitle"));
    assert.equal(button(h.view, "publish"), undefined);
    assert.equal(h.calls.length, 0);
  } finally {
    await h.close();
  }
});

test("a blocked uncertain command is not described as a stale catalog and cannot be resubmitted", async () => {
  const h = await open({
    publishError: new ApiError(
      "blocked",
      409,
      {},
      "conflict",
      "CATALOG_COMMAND_OUTCOME_UNKNOWN",
    ),
  });
  try {
    await submit(h);
    await waitFor(() =>
      h.view.element.textContent.includes(prefix + "uncertainTitle"),
    );
    assert.ok(h.view.element.querySelector('[role="alert"]'));
    assert.ok(!h.view.element.textContent.includes(prefix + "staleTitle"));
    assert.equal(button(h.view, "publish"), undefined);
    assert.equal(h.view.element.querySelector("textarea"), null);
    assert.ok(
      h.invalidations.some((key) => key[0] === "catalog-command-resolutions"),
    );
    assert.equal(h.calls.length, 1);
  } finally {
    await h.close();
  }
});

test("a genuine stale-preview conflict still requires another review", async () => {
  const h = await open({
    publishError: new ApiError(
      "stale",
      409,
      {},
      "conflict",
      "CATALOG_PLAN_STALE",
    ),
  });
  try {
    await submit(h);
    await waitFor(() =>
      h.view.element.textContent.includes(prefix + "staleTitle"),
    );
    assert.ok(!h.view.element.textContent.includes(prefix + "uncertainTitle"));
    assert.equal(button(h.view, "publish"), undefined);
    assert.equal(h.calls.length, 1);
  } finally {
    await h.close();
  }
});

test("an unconfirmed category prevents an all-success message even when item outcomes succeeded", async () => {
  const h = await open({
    outcomes: ["PUBLISHED"],
    categoryOutcome: "UNCONFIRMED",
  });
  try {
    await submit(h);
    await waitFor(() =>
      h.view.element.textContent.includes(
        prefix + "result.unconfirmedCategories:1",
      ),
    );
    assert.ok(
      h.view.element.textContent.includes(prefix + "result.hasUnconfirmed"),
    );
    assert.ok(!h.view.element.textContent.includes(prefix + "result.allOk"));
  } finally {
    await h.close();
  }
});

test("existing-item price changes remain reviewable and authorized confirmed publication still works", async () => {
  const h = await open({ outcomes: ["PUBLISHED"] });
  try {
    assert.ok(h.view.element.textContent.includes("1200"));
    assert.ok(h.view.element.textContent.includes("1000"));
    await submit(h);
    await waitFor(() =>
      h.view.element.textContent.includes(prefix + "result.allOk"),
    );
    assert.equal(h.calls[0][2].planFingerprint, "a".repeat(64));
    assert.equal(h.calls[0][2].confirm, publicId);
    assert.equal(h.calls.length, 1);
  } finally {
    await h.close();
  }
});

test("menu permission is still required to offer the publishing confirmation", async () => {
  const h = await open({ allowed: false });
  try {
    assert.ok(h.view.element.textContent.includes(prefix + "permissionTitle"));
    assert.equal(h.view.element.querySelector("textarea"), null);
    assert.equal(button(h.view, "publish"), undefined);
    assert.equal(h.calls.length, 0);
  } finally {
    await h.close();
  }
});

test("confirmed metadata with queued price or status is never presented as a completed publication", async () => {
  const h = await open({ outcomes: ["QUEUED", "PUBLISHED"] });
  try {
    await submit(h);
    await waitFor(() =>
      h.view.element.textContent.includes(prefix + "result.hasQueued"),
    );
    const text = h.view.element.textContent;
    assert.ok(text.includes(prefix + "result.queued:1"));
    assert.ok(text.includes(prefix + "result.published:1"));
    assert.ok(text.includes(prefix + "result.failed:0"));
    assert.ok(!text.includes(prefix + "result.allOk"));
    assert.ok(!text.includes(prefix + "result.noReason"));
    assert.ok(
      h.view.element.querySelector(".catalog-publication__result.is-partial"),
    );
    assert.ok(h.view.element.querySelector("li.is-queued"));
    assert.equal(h.calls.length, 1);
  } finally {
    await h.close();
  }
});

test("an existing uncertain command blocks publication while keeping the proposed product changes visible", async () => {
  const blocker =
    "Resolve the earlier catalog command before another publication.";
  const h = await open({ connectionBlockers: [blocker] });
  try {
    assert.ok(h.view.element.textContent.includes(blocker));
    assert.ok(h.view.element.textContent.includes("Existing product"));
    assert.ok(h.view.element.textContent.includes("1200"));
    assert.equal(h.view.element.querySelector("textarea"), null);
    assert.equal(button(h.view, "publish"), undefined);
    assert.equal(h.calls.length, 0);
    assert.equal(h.reads(), 1);
  } finally {
    await h.close();
  }
});

test("an unsent remaining step is partial and does not promise automatic processing or complete success", async () => {
  const h = await open({ outcomes: ["PARTIAL", "PUBLISHED"] });
  try {
    await submit(h);
    await waitFor(() =>
      h.view.element.textContent.includes(prefix + "result.hasPartial"),
    );
    const text = h.view.element.textContent;
    assert.ok(text.includes(prefix + "result.partial:1"));
    assert.ok(text.includes(prefix + "result.published:1"));
    assert.ok(text.includes(prefix + "result.failed:0"));
    assert.ok(!text.includes(prefix + "result.allOk"));
    assert.ok(!text.includes(prefix + "result.hasQueued"));
    assert.ok(!text.includes(prefix + "result.noReason"));
    assert.ok(h.view.element.querySelector("li.is-partial"));
    assert.equal(h.calls.length, 1);
  } finally {
    await h.close();
  }
});
