import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  click,
  deferred,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { catalogValue, loadCatalogWithParts } from "./locale-catalog.mjs";

/*
 * O CHAT DA SINAPSE: PARAR, REPETIR, COPIAR, DIZER SE SERVIU, E O HISTORICO
 * COMO DIALOGO — montado (auditoria de testes, item 12, fase 2, continuacao).
 *
 * `ai-chat-ux-contract.test.mjs` montava um "retrato" de `includes()` no texto
 * do `BrainChat` (aria-modal, `event.key === "Escape"`, `!== "Tab"`, o
 * `htmlFor`, o `aria-live`, os `aria-label` dos botoes) e no texto do
 * `api.ts` (`clientRequestId`, `cancelAssistantChat`). Aqui o `BrainChat` real
 * roda com react-query real: a pergunta sai com a identidade do pedido e a
 * conversa do servidor; parar cancela ESSE pedido no servidor; a resposta tem
 * copiar, util / nao util e repetir, com rotulos; o historico e um dialogo
 * modal que prende o Tab e devolve o foco no Escape; e as frases existem nos
 * dois idiomas. A folha (container queries) e o `import()` do chat seguem no
 * contrato reduzido.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const h = React.createElement;
const mascotStatus = loadComponent("components/brain/sinapse-mascot-status.ts");
const { createChatDraftHandoff } = loadComponent("lib/chat-draft-handoff.ts");
function MascotObserver() {
  const status = mascotStatus.useSinapseMascotStatus();
  React.useEffect(() => {
    server.mascotStates.push(status);
  }, [status]);
  return h("output", { "data-mascot-status": true }, status);
}
const translate = (key, values) =>
  values && typeof values === "object" && Object.keys(values).length > 0
    ? `${key}${JSON.stringify(values)}`
    : key;

let server;
const ask = (_token, body, signal) => {
  server.asked.push({ ...body });
  const reply = deferred();
  server.replies.push(reply);
  signal?.addEventListener("abort", () =>
    reply.reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
  );
  return reply.promise;
};
const { BrainChat } = loadComponent("components/brain/BrainChat.tsx", {
  "react-i18next": { useTranslation: () => ({ t: translate }) },
  "./sinapse-mascot-status": mascotStatus,
  // This suite exercises the real chat and mascot DOM; Canvas motion has
  // separate lifecycle tests and is disabled in the non-rendering DOM.
  "../../lib/immersive-performance": {
    useImmersiveRenderPolicy: () => ({ dpr: 1, isDocumentVisible: true, prefersReducedMotion: true }),
  },
  "../../lib/api": {
    api: {
      brainAgents: async () => [],
      assistantChatHistory: async () => server.history,
      assistantChatMessages: async () => server.messages,
      assistantChat: ask,
      // A Sinapse nova pergunta por `api.request` (o prazo cresce com web ou
      // "pensar mais a fundo") e le os passos ao vivo e o que a conta oferece.
      // A pergunta continua indo para POST /assistant/chat, com a identidade.
      request: (path, options = {}) => {
        if (path === "/assistant/chat" && options.method === "POST") {
          server.timeouts.push(options.timeoutMs);
          return ask(options.token, options.body, options.signal);
        }
        if (path === "/assistant/chat/capabilities") {
          return Promise.resolve({
            webSearch: false,
            deepThinking: server.deepThinking,
            streaming: server.streaming,
          });
        }
        if (/^\/assistant\/chat\/requests\/[^/]+\/progress$/.test(path)) {
          return Promise.resolve({ status: "running", steps: [] });
        }
        if (/^\/assistant\/chat\/actions\/[^/]+\/(confirm|cancel)$/.test(path)) {
          server.actionRequests.push(path);
          const reply = deferred();
          server.actionReplies.push(reply);
          return reply.promise;
        }
        return Promise.reject(new Error(`rota inesperada: ${path}`));
      },
      cancelAssistantChat: async (token, requestId) => {
        server.cancelled.push([token, requestId]);
      },
      assistantFeedback: async (_token, payload) => {
        server.feedback.push(payload);
        return {};
      },
    },
  },
  "../../lib/sse-stream": {
    streamChat: (options) => {
      server.streamOptions = options;
      return ask("tok", options.body, options.signal);
    },
  },
  "../../lib/operator-error": {
    operatorErrorMessage: (_error, _t, fallback) => fallback,
  },
  "./Markdown": {
    Markdown: ({ content, text, source }) =>
      h("span", { "data-markdown": true }, content ?? text ?? source ?? ""),
  },
  "../../ui/press-ember": { emberPointerDown: () => undefined },
  "./agents": {
    AGENT_COLOR: {},
    AGENT_FALLBACK_ICON: () => null,
    AGENT_ICON: {},
    SINAPSE_NAME: "ALI",
  },
  "../../ui/formatters": {
    branchDateKey: () => "2026-10-11",
    currentBranchDateKey: () => "2026-10-11",
    formatMonthDay: () => "11/10",
    formatNumber: (value) => String(value),
    formatTime: () => "12:00",
  },
});

window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
// O jsdom nao rola: o chat rola ate a ultima resposta.
window.HTMLElement.prototype.scrollTo ??= function scrollTo() {};
Object.defineProperty(navigator, "clipboard", {
  configurable: true,
  value: { writeText: async (text) => server.copied.push(text) },
});

async function open(options = {}) {
  server = {
    streaming: options.streaming ?? false,
    deepThinking: options.deepThinking ?? false,
    streamOptions: null,
    asked: [],
    timeouts: [],
    replies: [],
    cancelled: [],
    feedback: [],
    copied: [],
    mascotStates: [],
    messages: [],
    actionRequests: [],
    actionReplies: [],
    history: [
      {
        id: "c-1",
        title: "Onde esta o gargalo?",
        updatedAt: "2026-10-11T12:00:00.000Z",
      },
      {
        id: "c-2",
        title: "Quanto vendemos?",
        updatedAt: "2026-10-11T12:05:00.000Z",
      },
    ],
  };
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(BrainChat, { token: "tok", memoryScope: "actor:tenant:branch", onBack() {}, ...options.chatProps }, (child) =>
    h(QueryClientProvider, { client }, child, h(MascotObserver)),
  );
  const q = (selector) => view.element.querySelector(selector);
  return {
    view,
    q,
    mascot: () => q("[data-mascot-status]")?.textContent,
    button: (label) =>
      [...view.element.querySelectorAll("button")].find(
        (node) => node.getAttribute("aria-label") === label,
      ) ?? null,
    async ask(question) {
      await input(q("#sinapse-chat-question"), question);
      await act(async () => {
        q(".bchat-composer").dispatchEvent(
          new window.Event("submit", { bubbles: true, cancelable: true }),
        );
      });
    },
    async close() {
      await view.unmount();
      client.clear();
    },
  };
}

test("marketing handoff fills an editable draft once without sending, including remount", async () => {
  const handoff = createChatDraftHandoff("Revise o texto deste kit", "actor-a", () => "actor-a");
  let env = await open({ chatProps: { draftHandoff: handoff } });
  try {
    assert.equal(env.q("#sinapse-chat-question").value, "Revise o texto deste kit");
    assert.equal(document.activeElement, env.q("#sinapse-chat-question"));
    assert.equal(server.asked.length, 0, "neither POST nor SSE starts automatically");
    await env.view.render({ token: "refreshed", memoryScope: "actor:tenant:branch", draftHandoff: handoff });
    assert.equal(env.q("#sinapse-chat-question").value, "Revise o texto deste kit");
    assert.equal(server.asked.length, 0);
  } finally { await env.close(); }
  env = await open({ chatProps: { draftHandoff: handoff } });
  try {
    assert.equal(env.q("#sinapse-chat-question").value, "", "consumed text cannot return after remount");
    assert.equal(server.asked.length, 0);
  } finally { await env.close(); }
});

test("marketing handoff preserves the existing draft until an explicit submit", async () => {
  const env = await open();
  try {
    await input(env.q("#sinapse-chat-question"), "Minha pergunta ainda em edição  ");
    const handoff = createChatDraftHandoff("Contexto do kit", "actor-a", () => "actor-a");
    await env.view.render({ token: "tok", memoryScope: "actor:tenant:branch", draftHandoff: handoff });
    const expected = "Minha pergunta ainda em edição  \n\nContexto do kit";
    assert.equal(env.q("#sinapse-chat-question").value, expected);
    assert.equal(server.asked.length, 0);
    await act(async () => env.q(".bchat-composer").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })));
    await waitFor(() => server.asked.length === 1);
    assert.equal(server.asked[0].question, expected);
  } finally { await env.close(); }
});

test("marketing handoff during a response neither interrupts it nor sends another request", async () => {
  const env = await open();
  try {
    await env.ask("Pergunta já enviada");
    await waitFor(() => server.asked.length === 1);
    const handoff = createChatDraftHandoff("Próximo rascunho", "actor-a", () => "actor-a");
    await env.view.render({ token: "tok", memoryScope: "actor:tenant:branch", draftHandoff: handoff });
    assert.equal(env.q("#sinapse-chat-question").value, "Próximo rascunho");
    assert.equal(env.q("#sinapse-chat-question").disabled, true);
    assert.equal(server.asked.length, 1);
    assert.equal(server.cancelled.length, 0);
  } finally { await env.close(); }
});

test("an invalidated marketing handoff cannot populate or send in another identity", async () => {
  let scope = "actor-a:branch-a";
  const handoff = createChatDraftHandoff("Texto privado do kit A", scope, () => scope);
  scope = "actor-b:branch-a";
  const env = await open({ chatProps: { draftHandoff: handoff } });
  try {
    assert.equal(env.q("#sinapse-chat-question").value, "");
    assert.equal(server.asked.length, 0);
  } finally { await env.close(); }
});

test("the explicit Turno question channel still sends normally", async () => {
  const env = await open({ chatProps: { initialQuestion: "Pergunta enviada no Turno", askNonce: 1 } });
  try {
    await waitFor(() => server.asked.length === 1);
    assert.equal(server.asked[0].question, "Pergunta enviada no Turno");
  } finally { await env.close(); }
});

test("a pergunta sai com a identidade do pedido, e parar cancela ESSE pedido no servidor", async () => {
  const env = await open();
  try {
    const label = env.q('label[for="sinapse-chat-question"]');
    assert.ok(label, "o campo tem rotulo");
    assert.ok(env.q('[aria-live="polite"]'), "a resposta e anunciada");
    await env.ask("onde esta o gargalo?");
    assert.equal(server.asked.length, 1);
    assert.equal(server.asked[0].question, "onde esta o gargalo?");
    assert.equal(typeof server.asked[0].clientRequestId, "string");
    assert.ok(server.asked[0].clientRequestId.length > 0);
    assert.equal(
      "history" in server.asked[0],
      false,
      "a conversa mora no servidor",
    );
    const stop = env.button("brain.chat.stopAria");
    assert.ok(stop, "enquanto pensa, ha como parar");
    await click(stop);
    await waitFor(() => server.cancelled.length === 1);
    assert.deepEqual(server.cancelled[0], [
      "tok",
      server.asked[0].clientRequestId,
    ]);
    // A resposta interrompida diz que foi interrompida e oferece repetir a MESMA pergunta.
    const retry = () =>
      [
        ...env.view.element.querySelectorAll(".bchat-answer-actions button"),
      ].find((node) => node.textContent.includes("brain.chat.retry"));
    await waitFor(() => retry(), "repetir aparece na resposta interrompida");
    assert.match(env.view.element.textContent, /brain\.chat\.interrupted/);
    await click(retry());
    assert.equal(server.asked.length, 2);
    assert.equal(server.asked[1].question, "onde esta o gargalo?");
    assert.deepEqual(server.asked[1], server.asked[0]);
    assert.equal(
      env.view.element.querySelectorAll(".bchat-turn.is-user").length,
      1,
    );
  } finally {
    await env.close();
  }
});

test("a resposta tem copiar, util / nao util e repetir; a seguinte continua a mesma conversa", async () => {
  const env = await open();
  try {
    await env.ask("quanto vendemos?");
    await act(async () =>
      server.replies[0].resolve({
        conversationId: "conv-9",
        answer: "R$ 1.000",
        source: "llm",
        sources: [],
        toolsUsed: [],
        feedbackDecisionId: "dec-1",
        actions: [],
      }),
    );
    await waitFor(() => env.button("brain.chat.copyResponse"));
    await click(env.button("brain.chat.copyResponse"));
    assert.deepEqual(server.copied, ["R$ 1.000"]);
    await click(env.button("brain.chat.feedbackUsefulAria"));
    await waitFor(() => server.feedback.length === 1);
    assert.ok(env.button("brain.chat.feedbackNotUsefulAria"));
    assert.equal(
      [
        ...env.view.element.querySelectorAll(".bchat-answer-actions button"),
      ].some((node) => node.textContent.includes("brain.chat.retry")),
      false,
      "resposta boa nao oferece repetir",
    );
    await env.ask("e ontem?");
    assert.equal(server.asked[1].conversationId, "conv-9");
    assert.notEqual(
      server.asked[1].clientRequestId,
      server.asked[0].clientRequestId,
    );
  } finally {
    await env.close();
  }
});

test("o historico e um dialogo modal: prende o Tab e o Escape devolve o foco a quem abriu", async () => {
  const env = await open();
  try {
    const trigger = env.q('button[title="brain.chat.historyTitle"]');
    await act(async () => trigger.focus());
    await click(trigger);
    const dialog = () => env.q('.bchat-history[role="dialog"]');
    await waitFor(
      () => dialog()?.querySelectorAll(".bchat-history-item").length === 2,
    );
    assert.equal(dialog().getAttribute("aria-modal"), "true");
    const focusable = [
      ...dialog().querySelectorAll(".bchat-history-panel button"),
    ];
    const last = focusable.at(-1);
    await act(async () => last.focus());
    await act(async () => {
      document.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Tab",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    assert.ok(
      document.activeElement === focusable[0],
      "Tab no ultimo volta ao primeiro",
    );
    await act(async () => {
      document.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Tab",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    assert.ok(
      document.activeElement === last,
      "Shift+Tab no primeiro vai ao ultimo",
    );
    await act(async () => {
      document.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    assert.equal(dialog()?.getAttribute("aria-hidden"), "true");
    assert.equal(dialog()?.hasAttribute("inert"), true);
    assert.ok(document.activeElement === trigger);
    await act(() => new Promise((resolve) => setTimeout(resolve, 175)));
    assert.ok(dialog() == null);
  } finally {
    await env.close();
  }
});

// sinapse-chat-css-contract procurava `behavior: reduced ? "auto" : "smooth"`
// e `onScroll={trackScroll}` no texto do chat.
test("a conversa so puxa para o fim quem estava perto dele, e sem animar para quem pediu menos movimento", async () => {
  const scrolls = [];
  const proto = window.HTMLElement.prototype;
  const scrollTo = proto.scrollTo;
  proto.scrollTo = function (options) {
    if (this.classList.contains("bchat-scroll")) scrolls.push(options.behavior);
  };
  const matchMedia = window.matchMedia;
  let reduced = false;
  window.matchMedia = (query) => ({
    matches: query.includes("prefers-reduced-motion") ? reduced : false,
    addEventListener() {},
    removeEventListener() {},
  });
  const env = await open();
  const reply = (index, answer) =>
    act(async () =>
      server.replies[index].resolve({
        conversationId: "conv-1",
        answer,
        source: "llm",
        sources: [],
        toolsUsed: [],
        feedbackDecisionId: null,
        actions: [],
      }),
    );
  try {
    await env.ask("primeira");
    assert.equal(
      scrolls.at(-1),
      "smooth",
      "quem acabou de perguntar ve a pergunta",
    );
    reduced = true;
    await reply(0, "resposta 1");
    assert.equal(scrolls.at(-1), "auto", "menos movimento: pula, nao desliza");
    await env.ask("segunda");
    // A pessoa sobe para reler a resposta anterior enquanto a nova nao chega.
    const log = env.q(".bchat-scroll");
    Object.defineProperty(log, "scrollHeight", {
      configurable: true,
      value: 2000,
    });
    Object.defineProperty(log, "clientHeight", {
      configurable: true,
      value: 500,
    });
    log.scrollTop = 0;
    await act(async () => {
      log.dispatchEvent(new window.Event("scroll"));
    });
    scrolls.length = 0;
    await reply(1, "resposta 2");
    assert.deepEqual(
      scrolls,
      [],
      "a resposta nova puxou de volta quem estava relendo",
    );
  } finally {
    await env.close();
    proto.scrollTo = scrollTo;
    window.matchMedia = matchMedia;
  }
});

test("as frases dos botoes existem nos dois idiomas", async () => {
  const expected = {
    "pt-BR": {
      stopAria: "Parar resposta",
      retry: "Tentar novamente",
      copyResponse: "Copiar resposta",
      feedbackUsefulAria: "Resposta útil",
    },
    "en-US": {
      stopAria: "Stop response",
      retry: "Try again",
      copyResponse: "Copy response",
      feedbackUsefulAria: "Useful response",
    },
  };
  for (const [locale, values] of Object.entries(expected)) {
    const catalog = await loadCatalogWithParts(locale, ["brain"]);
    for (const [key, value] of Object.entries(values)) {
      assert.equal(
        catalogValue(catalog, `brain.chat.${key}`),
        value,
        `${locale} brain.chat.${key}`,
      );
    }
    assert.equal(
      typeof catalogValue(catalog, "brain.chat.feedbackNotUsefulAria"),
      "string",
    );
  }
});

test("o cliente manda a pergunta com a conversa e a identidade do pedido, e cancela por ela", async (t) => {
  const http = loadComponent("lib/http-contract.ts");
  const errors = loadComponent("lib/api-error.ts", {
    "./http-contract.ts": http,
  });
  const { api } = loadComponent("lib/api.ts", {
    "./config": { config: { apiUrl: "http://fixture.invalid" } },
    "../i18n": { __esModule: true, default: { t: (key) => key } },
    "./payment-intent-idempotency.js": {},
    "./cursor-page.js": {},
    "./auth-refresh-policy.js": {},
    "./http-contract": http,
    "./api-error.ts": errors,
  });
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const sent = [];
  globalThis.fetch = async (url, init) => {
    const headers = new Headers(init.headers);
    sent.push({
      path: new URL(String(url)).pathname,
      method: init.method ?? "GET",
      body: init.body ? JSON.parse(init.body) : null,
      key: headers.get("Idempotency-Key"),
    });
    return new Response(
      JSON.stringify({
        conversationId: "conv-1",
        answer: "ok",
        cancelled: true,
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" },
      },
    );
  };
  await api.assistantChat("tok", {
    question: "e hoje?",
    conversationId: "conv-1",
    clientRequestId: "req-1",
  });
  await api.cancelAssistantChat("tok", "req-1");
  assert.deepEqual(sent[0], {
    path: "/assistant/chat",
    method: "POST",
    body: {
      question: "e hoje?",
      conversationId: "conv-1",
      clientRequestId: "req-1",
    },
    key: "req-1",
  });
  assert.deepEqual(
    { path: sent[1].path, method: sent[1].method },
    { path: "/assistant/chat/requests/req-1", method: "DELETE" },
  );
});

test("validated stream claims appear before done, reset safely and preserve the final block", async () => {
  const env = await open({ streaming: true });
  try {
    await env.ask("Quanto vendemos?");
    await waitFor(() => server.streamOptions);
    const source = { ref: "sales:today", label: "Vendas" };
    const claim = {
      index: 0,
      kind: "fact",
      text: "Vendemos hoje.",
      refs: [source.ref],
      figures: [],
      entities: [],
      sources: [source],
    };
    await act(async () =>
      server.streamOptions.onEvent({ event: "claim", data: claim }),
    );
    const first = env.q(".bchat-block");
    assert.ok(first);
    assert.match(first.textContent, /Vendemos hoje/);
    assert.equal(env.q(".bchat-response-mascot").getAttribute("data-status"), "responding");
    assert.equal(env.q(".bchat-steps"), null);
    await act(async () =>
      server.streamOptions.onEvent({
        event: "reset",
        data: { reason: "fallback" },
      }),
    );
    assert.equal(env.q(".bchat-block"), null);
    await act(async () =>
      server.streamOptions.onEvent({ event: "claim", data: claim }),
    );
    const resumed = env.q(".bchat-block");
    await act(async () =>
      server.replies[0].resolve({
        conversationId: "stream-conv",
        answer: claim.text,
        source: "llm",
        claims: [claim],
        sources: [source],
        toolsUsed: [],
        actions: [],
      }),
    );
    await waitFor(() => env.button("brain.chat.copyResponse"));
    assert.equal(
      env.q(".bchat-block"),
      resumed,
      "the final response keeps the same DOM block",
    );
    assert.equal(env.view.element.querySelectorAll(".bchat-response-mascot").length, 1);
    assert.equal(env.q(".bchat-orb"), null);
  } finally {
    await env.close();
  }
});

test("stopping a stream retains the validated phrases and marks the interruption", async () => {
  const env = await open({ streaming: true });
  try {
    await env.ask("Explique o movimento");
    await waitFor(() => server.streamOptions);
    await act(async () =>
      server.streamOptions.onEvent({
        event: "claim",
        data: {
          index: 0,
          kind: "fact",
          text: "Uma frase validada.",
          refs: [],
          figures: [],
          entities: [],
          sources: [],
        },
      }),
    );
    await click(env.button("brain.chat.stopAria"));
    await waitFor(() => env.q(".bchat-interruption"));
    assert.match(env.q(".bchat-answer").textContent, /Uma frase validada/);
    assert.match(
      env.q(".bchat-interruption").textContent,
      /brain.chat.interrupted/,
    );
    assert.equal(server.asked.length, 1);
    assert.equal(server.cancelled.length, 1);
  } finally {
    await env.close();
  }
});

test("a stopped first stream keeps its conversation for follow-ups without changing the retry payload", async () => {
  const env = await open({ streaming: true });
  const retry = () =>
    [...env.view.element.querySelectorAll(".bchat-answer-actions button")].find(
      (node) => node.textContent.includes("brain.chat.retry") && !node.disabled,
    );
  try {
    await env.ask("Crie uma esfiha com os ingredientes do estoque");
    await waitFor(() => server.streamOptions);
    const originalPayload = { ...server.asked[0] };
    assert.equal(originalPayload.conversationId, undefined);
    await act(async () =>
      server.streamOptions.onEvent({
        event: "ready",
        data: {
          requestId: originalPayload.clientRequestId,
          conversationId: "created-before-stop",
        },
      }),
    );
    await click(env.button("brain.chat.stopAria"));
    await waitFor(retry);
    await click(retry());
    assert.deepEqual(server.asked[1], originalPayload);
    assert.equal(
      env.view.element.querySelectorAll(".bchat-turn.is-user").length,
      1,
    );
    // A replay may announce only its request ID; it must not clear the known
    // conversation. A different question then continues that same conversation.
    await act(async () =>
      server.streamOptions.onEvent({
        event: "ready",
        data: { requestId: originalPayload.clientRequestId },
      }),
    );
    await click(env.button("brain.chat.stopAria"));
    await waitFor(retry);
    await env.ask("Use frango e catupiry");
    assert.equal(server.asked[2].conversationId, "created-before-stop");
    assert.equal(server.asked[2].question, "Use frango e catupiry");
    assert.notEqual(
      server.asked[2].clientRequestId,
      originalPayload.clientRequestId,
    );
  } finally {
    await env.close();
  }
});

test("JSON deep thinking allows the configurable five-minute deadline while ordinary chat stays short", async () => {
  const env = await open({ streaming: false, deepThinking: true });
  try {
    await waitFor(() => env.button("brain.sinapse.toggle.deep"));
    await env.ask("Como está o turno?");
    assert.equal(server.asked[0].deepThinking, false);
    assert.equal(server.timeouts[0], 45_000);
    await act(async () =>
      server.replies[0].resolve({
        conversationId: "deadline-conv",
        answer: "Turno conferido.",
        source: "llm",
        sources: [],
        claims: [],
        toolsUsed: [],
        actions: [],
      }),
    );
    await waitFor(() => env.button("brain.chat.copyResponse"));
    await click(env.button("brain.sinapse.toggle.deep"));
    await env.ask("Analise em profundidade as margens de todo o cardápio");
    assert.equal(server.asked[1].deepThinking, true);
    assert.equal(server.timeouts[1], 300_000 + 5_000);
    assert.equal(server.streamOptions, null);
  } finally {
    await env.close();
  }
});

const mascotReply = (overrides = {}) => ({
  conversationId: "mascot-conversation",
  answer: "Resposta conferida.",
  source: "llm",
  sources: [],
  claims: [],
  toolsUsed: [],
  actions: [],
  ...overrides,
});

test("progress details stay collapsed through streamed claims, reset and completion until explicitly opened", async () => {
  const env = await open({ streaming: true });
  try {
    await env.ask("Confira os calculos");
    await waitFor(() => server.streamOptions);
    const toggle = env.q(".bchat-details-toggle");
    const panel = document.getElementById(toggle.getAttribute("aria-controls"));
    const live = env.q('[aria-live="polite"]');
    const pendingAnnouncement = live.textContent;
    assert.equal(toggle.type, "button");
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.match(toggle.textContent, /brain.sinapse.showDetails/);
    assert.ok(panel.hidden);
    assert.equal(env.q(".bchat-steps"), null);
    assert.ok(env.q(".bchat-who-thinking"));
    assert.ok(env.button("brain.chat.stopAria"));

    const steps = Array.from({ length: 12 }, (_, index) => ({
      key: `calculate-${index}`, tool: "calculate", label: "Conferindo calculos",
      state: index === 11 ? "running" : "done",
    }));
    await act(async () => server.streamOptions.onEvent({ event: "progress", data: { steps } }));
    assert.ok(panel.hidden);
    assert.equal(env.q(".bchat-steps"), null);
    assert.equal(live.textContent, pendingAnnouncement, "individual tool steps must not spam the live region");
    const claim = { index: 0, kind: "fact", text: "Calculo validado.", refs: [], figures: [], entities: [], sources: [] };
    await act(async () => server.streamOptions.onEvent({ event: "claim", data: claim }));
    assert.match(env.q(".bchat-answer").textContent, /Calculo validado/);
    assert.equal(env.q(".bchat-steps"), null);
    await act(async () => server.streamOptions.onEvent({ event: "reset", data: { reason: "fallback" } }));
    assert.equal(env.q(".bchat-steps"), null);
    await act(async () => server.replies[0].resolve(mascotReply()));
    await waitFor(() => env.button("brain.chat.copyResponse"));
    assert.equal(env.q(".bchat-details-toggle"), toggle);
    assert.equal(document.getElementById(toggle.getAttribute("aria-controls")), panel);
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.ok(panel.hidden);
    assert.equal(env.q(".bchat-steps"), null, "completion must never flash the hidden list");
    assert.equal(live.textContent, "brain.chat.liveReady");

    toggle.focus();
    await click(toggle);
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    assert.match(toggle.textContent, /brain.sinapse.hideDetails/);
    assert.equal(panel.hidden, false);
    assert.equal(panel.querySelectorAll(".bchat-step").length, 12, "final detail retains every actual step");
    assert.equal(panel.querySelector(".is-running"), null);
    assert.equal(panel.querySelector(".bchat-steps").closest("[aria-live]"), null);
    await click(toggle);
    assert.ok(panel.hidden);
    assert.equal(env.q(".bchat-steps"), null);
    assert.equal(document.activeElement, toggle);
  } finally {
    await env.close();
  }
});

for (const outcome of ["done", "error", "stopped"]) {
  test(`an explicitly opened progress disclosure preserves the choice through streaming and ${outcome}`, async () => {
    const env = await open({ streaming: true });
    try {
      await env.ask("Pesquise e confira");
      await waitFor(() => server.streamOptions);
      const toggle = env.q(".bchat-details-toggle");
      const panel = document.getElementById(toggle.getAttribute("aria-controls"));
      await click(toggle);
      assert.equal(panel.hidden, false);
      assert.equal(panel.querySelectorAll(".bchat-step").length, 1);
      await act(async () => server.streamOptions.onEvent({
        event: "progress", data: { steps: [
          { key: "web.search", tool: "search_web", label: "Web", state: "done" },
          { key: "calculate", tool: "calculate", label: "Conferindo", state: "running" },
        ] },
      }));
      assert.equal(panel.querySelectorAll(".bchat-step").length, 2);
      await act(async () => server.streamOptions.onEvent({
        event: "claim", data: { index: 0, kind: "fact", text: "Uma frase conferida.", refs: [], figures: [], entities: [], sources: [] },
      }));
      assert.match(env.q(".bchat-answer").textContent, /Uma frase conferida/);
      assert.equal(panel.hidden, false);
      if (outcome === "stopped") {
        await click(env.button("brain.chat.stopAria"));
        await waitFor(() => server.cancelled.length === 1);
        assert.deepEqual(server.cancelled[0], ["tok", server.asked[0].clientRequestId]);
      } else {
        await act(async () => {
          if (outcome === "error") server.replies[0].reject(new Error("fixture unavailable"));
          else server.replies[0].resolve(mascotReply());
        });
      }
      await waitFor(() => env.q(".bchat-turn.is-assistant:not(.is-pending)"));
      assert.equal(env.q(".bchat-details-toggle"), toggle);
      assert.equal(toggle.getAttribute("aria-expanded"), "true");
      assert.equal(panel.hidden, false);
      assert.equal(panel.querySelectorAll(".bchat-step").length, 2);
      await click(toggle);
      assert.ok(panel.hidden);
      assert.equal(env.q(".bchat-steps"), null);
    } finally {
      await env.close();
    }
  });
}

test("reopened history keeps the blue mascot on every answer without replaying motion", async () => {
  const env = await open();
  try {
    server.messages = [
      { id: "old-user-1", role: "user", content: "Vendas?", createdAt: "2026-10-11T12:00:00Z" },
      { id: "old-answer-1", role: "assistant", content: "Primeira resposta.", source: "llm", createdAt: "2026-10-11T12:00:01Z", doneAt: Date.now() },
      { id: "old-user-2", role: "user", content: "Estoque?", createdAt: "2026-10-11T12:01:00Z" },
      { id: "old-answer-2", role: "assistant", content: "Segunda resposta.", source: "llm", createdAt: "2026-10-11T12:01:01Z", doneAt: Date.now() },
    ];
    await click(env.q('button[title="brain.chat.historyTitle"]'));
    await waitFor(() => env.q(".bchat-history-item"));
    await click(env.q(".bchat-history-item"));
    await waitFor(() => env.q('[data-turn="old-answer-2"]'));
    const mascots = [...env.view.element.querySelectorAll(".bchat-who .bchat-response-mascot")];
    assert.equal(mascots.length, 2);
    for (const mascot of mascots) {
      assert.equal(mascot.dataset.status, "idle");
      assert.match(mascot.querySelector("img").getAttribute("src"), /sinapse-mascot-still\.webp/);
      assert.equal(mascot.querySelector("canvas"), null);
    }
    assert.equal(env.q(".bchat-orb, .bchat-char"), null);
    assert.equal(server.asked.length, 0);
    assert.equal(server.mascotStates.includes("success"), false);
  } finally {
    await env.close();
  }
});

test("the mascot follows real streaming progress, claims and reset without celebrating a reply", async () => {
  const env = await open({ streaming: true });
  try {
    assert.equal(env.mascot(), "idle");
    const heroImage = env.q(".bchat-hero .bchat-mascot-still").getAttribute("src");
    assert.match(heroImage, /assets\/sinapse\/sinapse-mascot-still\.webp/);
    await input(env.q("#sinapse-chat-question"), "Procure o preco");
    assert.equal(env.mascot(), "focused");
    await env.ask("Procure o preco");
    await waitFor(() => server.streamOptions);
    assert.equal(env.mascot(), "thinking");
    const responseMascot = () => env.q(".bchat-who .bchat-response-mascot");
    assert.equal(responseMascot().getAttribute("data-status"), "thinking");
    assert.equal(responseMascot().querySelector("img").getAttribute("src"), heroImage);
    assert.equal(env.q(".bchat-char"), null, "sending a question must never revive the orange character");
    await act(async () => server.streamOptions.onEvent({
      event: "progress",
      data: { steps: [{ key: "web.search", tool: "search_web", label: "Web", state: "running" }] },
    }));
    assert.equal(env.mascot(), "searching");
    assert.equal(responseMascot().getAttribute("data-status"), "searching");
    const claim = {
      index: 0, kind: "fact", text: "Uma frase validada.",
      refs: [], figures: [], entities: [], sources: [],
    };
    await act(async () => server.streamOptions.onEvent({ event: "claim", data: claim }));
    assert.equal(env.mascot(), "responding", "claims are already visible before done");
    assert.equal(responseMascot().getAttribute("data-status"), "responding");
    await act(async () => server.streamOptions.onEvent({ event: "reset", data: { reason: "fallback" } }));
    assert.equal(env.mascot(), "searching", "reset removes the provisional streamed answer");
    assert.equal(responseMascot().getAttribute("data-status"), "searching");
    await act(async () => server.replies[0].resolve(mascotReply()));
    await waitFor(() => env.button("brain.chat.copyResponse"));
    assert.equal(env.mascot(), "responding");
    assert.equal(responseMascot().getAttribute("data-status"), "responding");
    assert.equal(server.mascotStates.includes("success"), false);
    await click(env.q('button[title="brain.chat.newChatTitle"]'));
    assert.equal(env.mascot(), "idle", "a new conversation clears the previous response moment");
    assert.equal(env.q(".bchat-hero .bchat-mascot-still").getAttribute("src"), heroImage);
  } finally {
    await env.close();
  }
});

test("stopping a streamed reply resets the mascot without error or celebration", async () => {
  const env = await open({ streaming: true });
  try {
    await env.ask("Explique o movimento");
    await waitFor(() => server.streamOptions);
    await act(async () => server.streamOptions.onEvent({
      event: "claim",
      data: { index: 0, kind: "fact", text: "Frase validada.", refs: [], figures: [], entities: [], sources: [] },
    }));
    assert.equal(env.mascot(), "responding");
    await click(env.button("brain.chat.stopAria"));
    await waitFor(() => env.q(".bchat-interruption"));
    assert.equal(env.mascot(), "idle");
    assert.equal(server.mascotStates.includes("error"), false);
    assert.equal(server.mascotStates.includes("success"), false);
    assert.match(env.q(".bchat-answer").textContent, /Frase validada/);
  } finally {
    await env.close();
  }
});

test("a real chat failure marks error and a retry clears it before the next request", async () => {
  const env = await open();
  try {
    await env.ask("Pergunta com falha");
    await act(async () => server.replies[0].reject(new Error("fixture unavailable")));
    await waitFor(() => env.mascot() === "error");
    assert.equal(env.q(".bchat-response-mascot").getAttribute("data-status"), "error");
    const retry = [...env.view.element.querySelectorAll(".bchat-answer-actions button")]
      .find((node) => node.textContent.includes("brain.chat.retry"));
    await click(retry);
    assert.equal(env.mascot(), "thinking");
    assert.equal(env.q(".bchat-response-mascot").getAttribute("data-status"), "thinking");
    assert.deepEqual(server.asked[1], server.asked[0]);
    assert.equal(server.mascotStates.includes("success"), false);
  } finally {
    await env.close();
  }
});

test("retrying an older failed turn drives mascot progress from that request, not the last reply", async () => {
  const env = await open({ streaming: true });
  try {
    await env.ask("Primeira pergunta com falha");
    await act(async () => server.replies[0].reject(new Error("fixture unavailable")));
    await waitFor(() => env.mascot() === "error");
    await env.ask("Segunda pergunta");
    await act(async () => server.replies[1].resolve(mascotReply({ answer: "Resposta mais recente." })));
    await waitFor(() => env.button("brain.chat.copyResponse"));
    const retry = [...env.view.element.querySelectorAll(".bchat-answer-actions button")]
      .find((node) => node.textContent.includes("brain.chat.retry"));
    await click(retry);
    assert.deepEqual(server.asked[2], server.asked[0]);
    assert.equal(env.mascot(), "thinking");
    const avatars = () => [...env.view.element.querySelectorAll(".bchat-response-mascot")];
    assert.equal(avatars().length, 2, "both replies retain the new identity");
    assert.deepEqual(avatars().map((node) => node.dataset.status), ["thinking", "idle"]);
    await act(async () => server.streamOptions.onEvent({
      event: "progress",
      data: { steps: [{ key: "web.search", tool: "search_web", label: "Web", state: "running" }] },
    }));
    assert.equal(env.mascot(), "searching");
    assert.deepEqual(avatars().map((node) => node.dataset.status), ["searching", "idle"]);
    await act(async () => server.streamOptions.onEvent({
      event: "claim",
      data: { index: 0, kind: "fact", text: "Frase da tentativa antiga.", refs: [], figures: [], entities: [], sources: [] },
    }));
    assert.equal(env.mascot(), "responding");
    assert.deepEqual(avatars().map((node) => node.dataset.status), ["responding", "idle"]);
    assert.match(env.view.element.textContent, /Frase da tentativa antiga/);
    assert.match(env.view.element.textContent, /Resposta mais recente/);
    await click(env.button("brain.chat.stopAria"));
    await waitFor(() => env.mascot() === "idle");
    assert.equal(env.view.element.querySelectorAll(".bchat-turn.is-user").length, 2);
  } finally {
    await env.close();
  }
});

test("the final reply or error from an older retry stays attached to its own avatar", async () => {
  for (const outcome of ["responding", "error"]) {
    const env = await open();
    try {
      await env.ask("Primeira pergunta");
      await act(async () => server.replies[0].reject(new Error("fixture unavailable")));
      await waitFor(() => env.mascot() === "error");
      await env.ask("Segunda pergunta");
      await act(async () => server.replies[1].resolve(mascotReply()));
      await waitFor(() => env.button("brain.chat.copyResponse"));
      const retry = [...env.view.element.querySelectorAll(".bchat-answer-actions button")]
        .find((node) => node.textContent.includes("brain.chat.retry"));
      await click(retry);
      await act(async () => {
        if (outcome === "error") server.replies[2].reject(new Error("fixture retry failed"));
        else server.replies[2].resolve(mascotReply({ answer: "Resposta da primeira pergunta." }));
      });
      await waitFor(() => env.mascot() === outcome);
      assert.deepEqual(
        [...env.view.element.querySelectorAll(".bchat-response-mascot")].map((node) => node.dataset.status),
        [outcome, "idle"],
      );
    } finally {
      await env.close();
    }
  }
});

test("an older action completing during a new request cannot steal that request's mascot", async () => {
  for (const outcome of ["responding", "error"]) {
    const env = await open();
    const card = {
      id: "overlap-action", actionKey: "menu.update_dish", status: "PROPOSED",
      titulo: "Ajustar prato", linhas: [], avisos: [], resultado: null,
      expiresAt: "2099-01-01T00:00:00Z", detalhe: null,
    };
    const avatars = () => [...env.view.element.querySelectorAll(".bchat-response-mascot")]
      .map((node) => node.dataset.status);
    try {
      await env.ask("Prepare a primeira acao");
      await act(async () => server.replies[0].resolve(mascotReply({ actions: [card] })));
      await waitFor(() => env.q(".bchat-action-confirm"));
      await click(env.q(".bchat-action-confirm"));
      await env.ask("Agora responda a segunda pergunta");
      assert.equal(env.mascot(), "thinking");
      assert.deepEqual(avatars(), ["idle", "thinking"]);

      await act(async () => server.actionReplies[0].resolve({ ...card, status: "EXECUTED" }));
      await waitFor(() => env.q(".bchat-action.is-executed"));
      assert.equal(env.mascot(), "thinking", "the sidebar keeps the current request state");
      assert.deepEqual(avatars(), ["success", "thinking"], "only the confirmed action gets its local success gesture");
      assert.equal(server.mascotStates.includes("success"), false);

      await act(async () => {
        if (outcome === "error") server.replies[1].reject(new Error("fixture second request failed"));
        else server.replies[1].resolve(mascotReply({ answer: "Resposta da segunda pergunta." }));
      });
      await waitFor(() => env.mascot() === outcome);
      assert.deepEqual(avatars(), ["success", outcome], "the terminal moment belongs to the second request");
    } finally {
      await env.close();
    }
  }
});

test("the mascot celebrates only the server EXECUTED result, never a click, failure, preview or reopened action", async () => {
  const env = await open();
  const card = {
    id: "mascot-action", actionKey: "menu.update_dish", status: "PROPOSED",
    titulo: "Ajustar prato", linhas: [], avisos: [], resultado: null,
    expiresAt: "2099-01-01T00:00:00Z", detalhe: null,
  };
  try {
    await env.ask("Ajuste o prato");
    await act(async () => server.replies[0].resolve(mascotReply({ actions: [
      card,
      { ...card, id: "preview", status: "PREVIEW" },
      { ...card, id: "reopened", status: "EXECUTED" },
    ] })));
    await waitFor(() => env.q(".bchat-action-confirm"));
    assert.equal(env.mascot(), "responding");
    assert.equal(env.view.element.querySelectorAll(".bchat-action-confirm").length, 1);
    await click(env.q(".bchat-action-confirm"));
    assert.equal(server.actionRequests.length, 1);
    assert.equal(server.mascotStates.includes("success"), false, "click is not execution");
    await act(async () => server.actionReplies[0].reject(new Error("fixture refusal")));
    await waitFor(() => env.q(".bchat-action-error"));
    assert.equal(server.mascotStates.includes("success"), false, "failure does not celebrate");
    await click(env.q(".bchat-action-confirm"));
    await act(async () => server.actionReplies[1].resolve({ ...card, status: "EXECUTED" }));
    await waitFor(() => env.mascot() === "success");
    assert.equal(env.q(".bchat-response-mascot").getAttribute("data-status"), "success");
    assert.equal(env.view.element.querySelectorAll(".bchat-action.is-executed").length, 2);
  } finally {
    await env.close();
  }
});
