import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const summary = {
  summary: {
    decisoes: ["Revisar o cardápio"],
    metas: [],
    perguntasAbertas: [],
    numerosCitados: [],
    preferencias: [],
  },
  throughMessageId: "answer-1",
  updatedAt: "2026-10-12T10:00:00Z",
};
function component(request) {
  return loadComponent("components/brain/SinapseMemory.tsx", {
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    "../../lib/api": { api: { request } },
    "../../lib/operator-error": {
      operatorErrorMessage: (_error, _t, fallback) => fallback,
    },
  }).SinapseMemoryPanel;
}
test("conversation summary is read-only and fetches the scoped conversation route", async () => {
  const requests = [];
  const Panel = component(async (path, options) => {
    requests.push({ path, ...options });
    return summary;
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const view = await mount(
    Panel,
    {
      token: "cookie",
      memoryScope: "tenant:branch:user:1",
      conversationId: "conversation-1",
      onClose() {},
    },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  try {
    await waitFor(() =>
      view.element.textContent.includes("Revisar o cardápio"),
    );
    assert.equal(requests.length, 1);
    assert.equal(
      requests[0].path,
      "/assistant/chat/conversations/conversation-1/summary",
    );
    assert.equal(requests[0].method, undefined);
    assert.equal(
      view.element.querySelector('[role="dialog"]').getAttribute("aria-modal"),
      "true",
    );
    assert.equal(view.element.querySelectorAll("button").length, 1);
  } finally {
    await view.unmount();
    client.clear();
  }
});
test("a new authorization scope cannot display a cached summary from another branch", async () => {
  const scopeA = "tenant:branch-a:user:1";
  const scopeB = "tenant:branch-b:user:2";
  const Panel = component(() => new Promise(() => {}));
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  client.setQueryData(
    ["assistant", "conversation-summary", scopeA, "conversation-1"],
    summary,
  );
  const view = await mount(
    Panel,
    {
      token: "cookie",
      memoryScope: scopeB,
      conversationId: "conversation-1",
      onClose() {},
    },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  try {
    assert.doesNotMatch(view.element.textContent, /Revisar o cardápio/);
    assert.match(view.element.textContent, /common.loading/);
    assert.ok(
      client
        .getQueryCache()
        .find({
          queryKey: [
            "assistant",
            "conversation-summary",
            scopeB,
            "conversation-1",
          ],
          exact: true,
        }),
    );
  } finally {
    await view.unmount();
    client.clear();
  }
});
