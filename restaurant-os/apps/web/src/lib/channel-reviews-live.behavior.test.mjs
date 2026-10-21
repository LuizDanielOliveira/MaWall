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
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
class ApiError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
    this.payload = { code, partnerStatus: status, message: code };
  }
}
const item = (id = "review-1", status = "NOT_REPLIED") => ({
  externalId: id,
  mirrorId: null,
  rating: 4,
  comment: "Review text",
  customerName: null,
  orderId: "order",
  createdAt: null,
  answered: false,
  answer: null,
  status,
  visibility: "PUBLIC",
  version: "2",
  surveyId: "survey",
  order: { id: "order", shortId: "123", createdAt: null },
  questions: [
    {
      id: "question",
      type: "CHOICE",
      title: "Food quality",
      answers: [{ id: "option", title: "Good" }],
    },
  ],
  replies: [{ from: "CUSTOMER", text: "Conversation text", createdAt: null }],
});
const key = (name) => `integrations.center.reviewsLive.${name}`;
const button = (view, label) =>
  [...view.element.querySelectorAll("button")].find(
    (node) => node.textContent.trim() === label,
  );
async function open({
  writable = false,
  rows = [item()],
  listError,
  detailError,
  answerError,
  props = {},
} = {}) {
  let canWrite = writable;
  const calls = [];
  const api = {
    channelReviewsLive: async (token, query) => {
      calls.push(["list", token, query]);
      if (listError) throw listError;
      return {
        connectionId: "connection-1",
        fetchedAt: "2026-10-21",
        page: query.page,
        pageSize: query.pageSize,
        requestedPageSize: query.pageSize,
        returnedCount: rows.length,
        total: 12,
        pageCount: 2,
        hasNextPage: query.page === 1,
        items: rows,
      };
    },
    channelReviewLiveDetail: async (
      token,
      id,
      connectionId,
      connectionPublicId,
    ) => {
      calls.push(["detail", token, id, connectionId, connectionPublicId]);
      if (detailError) throw detailError;
      return {
        connectionId: "connection-1",
        fetchedAt: "2026-10-21",
        item: rows.find((row) => row.externalId === id) ?? item(id),
      };
    },
    answerChannelReviewLive: async (token, id, text, connectionId) => {
      calls.push(["answer", token, id, text, connectionId]);
      if (answerError) throw answerError;
      return {
        ok: true,
        externalId: id,
        connectionId,
        answeredAt: "2026-10-21",
        length: text.length,
      };
    },
  };
  const { ChannelReviewsLivePanel } = loadComponent(
    "components/integrations/ChannelReviewsLivePanel.tsx",
    {
      "../../lib/api": { api, ApiError },
      "../../auth/permissions": {
        usePermissions: () => ({
          can: (permission) => permission === "report.view" || canWrite,
        }),
      },
      "react-i18next": {
        useTranslation: () => ({
          t: (label, values) =>
            values ? `${label} ${JSON.stringify(values)}` : label,
        }),
      },
      "../../ui/formatters": { formatDateTime: String },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  const view = await mount(
    ChannelReviewsLivePanel,
    { token: "session", ...props },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  return {
    view,
    calls,
    client,
    async close() {
      await view.unmount();
      client.clear();
    },
    async revoke() {
      canWrite = false;
      await view.render({ token: "session" });
    },
  };
}

test("live filters, pagination and all V2 fields are visible without granting write permission", async () => {
  const h = await open();
  try {
    const dates = h.view.element.querySelectorAll('input[type="date"]');
    await input(dates[0], "2026-10-01");
    await input(dates[1], "2026-10-20");
    await input(h.view.element.querySelector("select"), "25");
    await click(button(h.view, key("search")));
    await waitFor(() => h.view.element.textContent.includes("Food quality"));
    assert.deepEqual(h.calls[0][2], {
      dateFrom: new Date(2026, 9, 1).toISOString(),
      dateTo: new Date(2026, 9, 20, 23, 59, 59, 999).toISOString(),
      page: 1,
      pageSize: 25,
    });
    for (const text of [
      "NOT_REPLIED",
      "PUBLIC",
      "Conversation text",
      "CUSTOMER",
      "Food quality",
      "Good",
      "survey",
      "123",
    ])
      assert.ok(h.view.element.textContent.includes(text), text);
    assert.equal(
      button(h.view, "integrations.center.reviews.answerCta"),
      undefined,
    );
    await input(dates[0], "2026-10-05");
    await click(button(h.view, "integrations.center.reviews.next"));
    await waitFor(
      () => h.calls.filter(([kind]) => kind === "list").length === 2,
    );
    assert.equal(h.calls[1][2].page, 2);
    assert.equal(
      h.calls[1][2].dateFrom,
      h.calls[0][2].dateFrom,
      "pager retains the submitted filters",
    );
  } finally {
    await h.close();
  }
});

test("explicit store scopes live queries and changing stores discards the prior draft", async () => {
  const h = await open({
    writable: true,
    props: { connectionPublicId: "store-a" },
  });
  try {
    await click(button(h.view, key("search")));
    await waitFor(() =>
      button(h.view, "integrations.center.reviews.answerCta"),
    );
    assert.equal(h.calls[0][2].connectionPublicId, "store-a");
    await click(button(h.view, "integrations.center.reviews.answerCta"));
    await input(h.view.element.querySelector("textarea"), "Draft for store A");
    await h.view.render({ token: "session", connectionPublicId: "store-b" });
    assert.equal(h.view.element.querySelector("textarea"), null);
    assert.ok(h.view.element.textContent.includes(key("idle")));
    await input(h.view.element.querySelector('input[type="text"]'), "review-b");
    await click(button(h.view, key("lookup")));
    await waitFor(() => h.calls.some(([kind]) => kind === "detail"));
    assert.equal(h.calls.find(([kind]) => kind === "detail")[4], "store-b");
    assert.equal(h.calls.filter(([kind]) => kind === "answer").length, 0);
  } finally {
    await h.close();
  }
});

test("standalone report exposes a store selector without needing settings permission", async () => {
  const h = await open({
    props: {
      connections: [
        { publicId: "store-a", displayName: "Store A" },
        { publicId: "store-b", displayName: "Store B" },
      ],
    },
  });
  try {
    await input(h.view.element.querySelector("select"), "store-b");
    await click(button(h.view, key("search")));
    await waitFor(() => h.calls.length > 0);
    assert.equal(h.calls[0][2].connectionPublicId, "store-b");
    assert.equal(
      button(h.view, "integrations.center.reviews.answerCta"),
      undefined,
    );
  } finally {
    await h.close();
  }
});

test("100 is sent unchanged and the provider refusal is visible; repeating search actually refetches", async () => {
  const h = await open({
    listError: new ApiError(400, "CHANNEL_REVIEW_PAGE_SIZE_REJECTED"),
  });
  try {
    await input(h.view.element.querySelector("select"), "100");
    await click(button(h.view, key("search")));
    await waitFor(() => h.view.element.querySelector('[role="alert"]'));
    assert.equal(h.calls[0][2].pageSize, 100);
    assert.match(
      h.view.element.querySelector('[role="alert"]').textContent,
      /CHANNEL_REVIEW_PAGE_SIZE_REJECTED/,
    );
    await click(button(h.view, key("search")));
    await waitFor(() => h.calls.length === 2);
  } finally {
    await h.close();
  }
});

test("arbitrary external ID reaches live detail and a missing review shows the provider 404", async () => {
  const h = await open({
    detailError: new ApiError(404, "CHANNEL_REVIEW_PARTNER_NOT_FOUND"),
  });
  try {
    await input(
      h.view.element.querySelector('input[type="text"]'),
      "missing-review",
    );
    await click(button(h.view, key("lookup")));
    await waitFor(() => h.view.element.querySelector('[role="alert"]'));
    assert.equal(h.calls[0][2], "missing-review");
    assert.match(
      h.view.element.textContent,
      /CHANNEL_REVIEW_PARTNER_NOT_FOUND/,
    );
    assert.match(h.view.element.textContent, /404/);
  } finally {
    await h.close();
  }
});

test("invalid/PUBLISHED submission requires deliberate confirmation and preserves the rejection", async () => {
  const h = await open({
    writable: true,
    rows: [item("published", "PUBLISHED")],
    answerError: new ApiError(422, "CHANNEL_REVIEW_STATUS_NOT_ANSWERABLE"),
  });
  try {
    await click(button(h.view, key("search")));
    await waitFor(() => button(h.view, key("checkRefusal")));
    await click(button(h.view, key("checkRefusal")));
    await input(h.view.element.querySelector("textarea"), "Obrigado");
    assert.ok(button(h.view, key("sendNow")).disabled);
    await click(h.view.element.querySelector('input[type="checkbox"]'));
    await click(button(h.view, key("sendNow")));
    await waitFor(() => h.view.element.querySelector('[role="alert"]'));
    assert.deepEqual(
      h.calls.find(([kind]) => kind === "answer"),
      ["answer", "session", "published", "Obrigado", "connection-1"],
    );
    assert.match(
      h.view.element.textContent,
      /CHANNEL_REVIEW_STATUS_NOT_ANSWERABLE/,
    );
    assert.equal(h.view.element.querySelector("textarea").value, "Obrigado");
    await h.revoke();
    assert.equal(h.view.element.querySelector("textarea"), null);
    assert.equal(button(h.view, key("checkRefusal")), undefined);
  } finally {
    await h.close();
  }
});

test("three valid reviews can be answered and every write uses the connection returned by the server", async () => {
  const h = await open({
    writable: true,
    rows: [item("one"), item("two"), item("three")],
  });
  try {
    await click(button(h.view, key("search")));
    await waitFor(
      () => h.view.element.querySelectorAll("li.channel-review").length === 3,
    );
    for (const row of [
      ...h.view.element.querySelectorAll("li.channel-review"),
    ]) {
      const answer = [...row.querySelectorAll("button")].find(
        (node) =>
          node.textContent.trim() === "integrations.center.reviews.answerCta",
      );
      await click(answer);
      await input(row.querySelector("textarea"), "Obrigado pelo retorno!");
      await click(
        [...row.querySelectorAll("button")].find(
          (node) => node.textContent.trim() === key("sendNow"),
        ),
      );
      await waitFor(() => row.textContent.includes(key("answered")));
    }
    assert.deepEqual(
      h.calls
        .filter(([kind]) => kind === "answer")
        .map((call) => [call[2], call[4]]),
      [
        ["one", "connection-1"],
        ["two", "connection-1"],
        ["three", "connection-1"],
      ],
    );
  } finally {
    await h.close();
  }
});
