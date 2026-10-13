import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  click,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
let requests = [];
const { ChatMemoryProposalCard, SinapseMemoryPanel } = loadComponent(
  "components/brain/SinapseMemory.tsx",
  {
    "react-i18next": { useTranslation: () => ({ t: (key) => key, i18n: { language: "pt-BR" } }) },
    "../../lib/api": {
      api: {
        request: async (path, options = {}) => {
          requests.push({ path, ...options });
          return options.method
            ? { id: "saved", deleted: true }
            : {
                enabled: true,
                limit: 40,
                notes: [
                  {
                    id: "m-1",
                    texto: "Meta de CMV 30%",
                    kind: "META",
                    scope: "BRANCH",
                    validUntil: "2026-10-01T12:00:00Z",
                    validity: "expired",
                  },
                ],
              };
        },
      },
    },
    "../../lib/operator-error": {
      operatorErrorMessage: (_error, _t, fallback) => fallback,
    },
  },
);
async function render(Component, props) {
  requests = [];
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(Component, props, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  return {
    ...view,
    close: async () => {
      await view.unmount();
      client.clear();
    },
  };
}
const proposal = {
  type: "memory",
  texto: "Meta de CMV 30%",
  scope: "BRANCH",
  kind: "META",
};

test("memory proposals save only on the explicit authorized click", async () => {
  const view = await render(ChatMemoryProposalCard, {
    proposal,
    token: "tok",
    memoryScope: "tenant-a:branch-a:user-a:1",
    canManage: true,
    conversationId: "c-1",
  });
  try {
    assert.equal(requests.length, 0);
    await click(view.element.querySelector("button"));
    await waitFor(() =>
      view.element.textContent.includes("brain.chat.memory.saved"),
    );
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, "POST");
    assert.equal(requests[0].body.texto, proposal.texto);
    assert.equal("type" in requests[0].body, false);
    assert.equal(requests[0].body.sourceConversationId, "c-1");
    assert.ok(Math.abs(Date.parse(requests[0].body.validUntil) - Date.now() - 90 * 86_400_000) < 5000);
    assert.ok(requests[0].idempotencyKey);
    assert.ok(view.element.querySelector("button").disabled);
  } finally {
    await view.close();
  }
});

test("read-only people see who can save and cannot post a memory", async () => {
  const view = await render(ChatMemoryProposalCard, {
    proposal,
    token: "tok",
    memoryScope: "tenant-a:branch-a:user-a:1",
    canManage: false,
  });
  try {
    assert.ok(view.element.querySelector("button").disabled);
    assert.match(view.element.textContent, /brain.chat.memory.permission/);
    assert.equal(requests.length, 0);
  } finally {
    await view.close();
  }
});

test("memory validity follows the explicit review interval without silently saving", async () => {
  const view = await render(ChatMemoryProposalCard, {
    proposal, token: "tok", memoryScope: "tenant:branch:user:1", canManage: true,
  });
  try {
    const select = view.element.querySelector("select");
    await act(async () => {
      select.value = "7";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    assert.equal(requests.length, 0);
    assert.match(view.element.textContent, /brain.memoryValidity.declared/);
    await click(view.element.querySelector("button"));
    await waitFor(() => requests.length === 1);
    assert.ok(Math.abs(Date.parse(requests[0].body.validUntil) - Date.now() - 7 * 86_400_000) < 5000);
  } finally { await view.close(); }
});

test("the memory panel lists notes and deletes only after confirmation", async () => {
  const view = await render(SinapseMemoryPanel, {
    mode: "restaurant",
    token: "tok",
    memoryScope: "tenant-a:branch-a:user-a:1",
    canManage: true,
    onClose() {},
  });
  try {
    await waitFor(() =>
      view.element.querySelector(".bchat-memory-remove button"),
    );
    assert.match(view.element.querySelector('[data-validity="expired"]').textContent, /brain.memoryValidity.status.expired/);
    assert.equal(
      view.element.querySelector('[role="dialog"]').getAttribute("aria-modal"),
      "true",
    );
    await click(view.element.querySelector(".bchat-memory-remove button"));
    assert.equal(
      requests.some((item) => item.method === "DELETE"),
      false,
    );
    await click(view.element.querySelector(".bchat-memory-remove button"));
    await waitFor(() => requests.some((item) => item.method === "DELETE"));
    assert.equal(
      requests.find((item) => item.method === "DELETE").path,
      "/assistant/memory/m-1",
    );
  } finally {
    await view.close();
  }
});

test("a new authorization scope cannot display another branch's cached memories", async () => {
  const scopeA = "tenant-a:branch-a:user-a:1";
  const scopeB = "tenant-a:branch-b:user-a:2";
  const { SinapseMemoryPanel: ScopedPanel } = loadComponent(
    "components/brain/SinapseMemory.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
      "../../lib/api": { api: { request: () => new Promise(() => {}) } },
      "../../lib/operator-error": {
        operatorErrorMessage: (_error, _t, fallback) => fallback,
      },
    },
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const previous = {
    enabled: true,
    limit: 40,
    notes: [
      {
        id: "private",
        texto: "Only branch A should see this",
        kind: "META",
        scope: "BRANCH",
      },
    ],
  };
  client.setQueryData(["assistant", "restaurant-memory"], previous);
  client.setQueryData(["assistant", "restaurant-memory", scopeA], previous);
  const view = await mount(
    ScopedPanel,
    {
      mode: "restaurant",
      token: "cookie",
      memoryScope: scopeB,
      canManage: true,
      onClose() {},
    },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  try {
    assert.doesNotMatch(view.element.textContent, /Only branch A/);
    assert.match(view.element.textContent, /common.loading/);
    assert.ok(
      client
        .getQueryCache()
        .find({
          queryKey: ["assistant", "restaurant-memory", scopeB],
          exact: true,
        }),
    );
  } finally {
    await view.unmount();
    client.clear();
  }
});
