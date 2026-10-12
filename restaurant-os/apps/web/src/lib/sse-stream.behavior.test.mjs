import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";
class ApiError extends Error {
  constructor(message, status, payload, _kind, code) {
    super(message);
    this.status = status;
    this.payload = payload;
    this.code = code;
  }
}
let refreshCount = 0;
const { createSseParser, streamChat } = loadComponent("lib/sse-stream.ts", {
  "./api": {
    ApiError,
    buildUrl: (path) => `https://example.test${path}`,
    csrfHeader: () => ({ "X-CSRF-Token": `csrf-${refreshCount}` }),
    tryRefresh: async () => {
      refreshCount++;
      return true;
    },
  },
});
const reply = {
  answer: "Conferido.",
  sources: [],
  claims: [],
  requestId: "same-key",
};
const body = {
  question: "Confira",
  clientRequestId: "same-key",
  webSearch: true,
  deepThinking: false,
};
const frame = (event, data) =>
  `event: ${event}\r\ndata: ${JSON.stringify(data)}\r\n\r\n`;
const request = (extra = {}) =>
  streamChat({
    body,
    signal: new AbortController().signal,
    onEvent: () => {},
    onIdle: async () => ({ status: "unknown", steps: [] }),
    fallback: async () => reply,
    recoveryPollMs: 1,
    recoveryTimeoutMs: 500,
    ...extra,
  });
function streamResponse(text, stride = 1) {
  const bytes = new TextEncoder().encode(text);
  return new Response(
    new ReadableStream({
      start(controller) {
        for (let at = 0; at < bytes.length; at += stride)
          controller.enqueue(bytes.slice(at, at + stride));
        controller.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}

test("SSE parses every frame split, multiline data and comment pings", () => {
  const wire =
    ': ping\r\n\r\nevent: progress\r\ndata: {"steps":\r\ndata: []}\r\n\r\n';
  for (let split = 0; split <= wire.length; split++) {
    const calls = [];
    const parse = createSseParser((...args) => calls.push(args));
    parse(wire.slice(0, split));
    parse(wire.slice(split));
    assert.deepEqual(calls, [["progress", '{"steps":\n[]}']]);
  }
});

test("POST streams UTF-8 at any byte boundary with CSRF and the original request key", async () => {
  const previous = globalThis.fetch;
  const events = [];
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url, ...init });
    return streamResponse(
      frame("claim", { index: 0, text: "São Paulo · ação", sources: [] }) +
        frame("done", reply),
    );
  };
  try {
    assert.deepEqual(
      await request({ onEvent: (event) => events.push(event) }),
      reply,
    );
    assert.equal(events[0].data.text, "São Paulo · ação");
    assert.equal(requests[0].credentials, "include");
    assert.equal(requests[0].headers["Idempotency-Key"], body.clientRequestId);
    assert.equal(requests[0].headers["X-CSRF-Token"], "csrf-0");
  } finally {
    globalThis.fetch = previous;
  }
});

test("404 and 405 fall back to JSON but an authorization failure does not", async () => {
  const previous = globalThis.fetch;
  let fallback = 0;
  try {
    for (const status of [404, 405]) {
      globalThis.fetch = async () => new Response("{}", { status });
      await request({
        fallback: async () => {
          fallback++;
          return reply;
        },
      });
    }
    globalThis.fetch = async () =>
      new Response('{"message":"forbidden"}', { status: 403 });
    await assert.rejects(
      request({
        fallback: async () => {
          fallback++;
          return reply;
        },
      }),
      (error) => error.status === 403,
    );
    assert.equal(fallback, 2);
  } finally {
    globalThis.fetch = previous;
  }
});

test("401 refreshes once and replays the same body with refreshed CSRF", async () => {
  const previous = globalThis.fetch;
  const calls = [];
  refreshCount = 0;
  globalThis.fetch = async (_url, init) => {
    calls.push(init);
    return calls.length === 1
      ? new Response("{}", { status: 401 })
      : streamResponse(frame("done", reply));
  };
  try {
    await request();
    assert.equal(refreshCount, 1);
    assert.equal(calls[0].body, calls[1].body);
    assert.equal(calls[1].headers["X-CSRF-Token"], "csrf-1");
  } finally {
    globalThis.fetch = previous;
  }
});

test("idle reads progress then reconnects with the same idempotency key", async () => {
  const previous = globalThis.fetch;
  const order = [];
  const keys = [];
  globalThis.fetch = async (_url, init) => {
    keys.push(init.headers["Idempotency-Key"]);
    order.push("fetch");
    if (keys.length > 1) return streamResponse(frame("done", reply));
    return new Response(
      new ReadableStream({
        start(controller) {
          init.signal.addEventListener("abort", () =>
            controller.error(new Error("idle")),
          );
        },
      }),
      { headers: { "Content-Type": "text/event-stream" } },
    );
  };
  try {
    await request({
      idleMs: 10,
      onIdle: async () => {
        order.push("progress");
        return { status: "completed", steps: [] };
      },
    });
    assert.deepEqual(order, ["fetch", "progress", "fetch"]);
    assert.deepEqual(keys, ["same-key", "same-key"]);
  } finally {
    globalThis.fetch = previous;
  }
});

test("an explicit stop aborts without retrying or invoking the JSON fallback", async () => {
  const previous = globalThis.fetch;
  const control = new AbortController();
  let calls = 0;
  globalThis.fetch = async (_url, init) => {
    calls++;
    return new Response(
      new ReadableStream({
        start(controller) {
          init.signal.addEventListener("abort", () =>
            controller.error(new Error("stopped")),
          );
          queueMicrotask(() => control.abort());
        },
      }),
      { headers: { "Content-Type": "text/event-stream" } },
    );
  };
  try {
    await assert.rejects(request({ signal: control.signal }));
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = previous;
  }
});

test("a lost stream polls a long-running execution before replaying its original key", async () => {
  const previous = globalThis.fetch;
  const calls = [];
  const events = [];
  let polls = 0;
  const step = { key: "thinking", tool: null, state: "running", detail: null };
  globalThis.fetch = async (_url, init) => {
    calls.push(init);
    if (calls.length === 1)
      return streamResponse(frame("ready", { requestId: "same-key" }));
    assert.equal(
      polls,
      4,
      "no POST while the original request is still running",
    );
    return streamResponse(frame("done", reply));
  };
  try {
    assert.deepEqual(
      await request({
        onEvent: (event) => events.push(event),
        onIdle: async () => ({
          status: ++polls < 4 ? "running" : "completed",
          steps: [step],
        }),
      }),
      reply,
    );
    assert.equal(calls.length, 2);
    assert.equal(calls[0].body, calls[1].body);
    assert.deepEqual(
      calls.map((call) => call.headers["Idempotency-Key"]),
      ["same-key", "same-key"],
    );
    assert.equal(
      events.filter((event) => event.event === "progress").length,
      4,
    );
  } finally {
    globalThis.fetch = previous;
  }
});

test("a different replica's in-progress 409 waits for persistence then retrieves the same response", async () => {
  const previous = globalThis.fetch;
  let requests = 0;
  let polls = 0;
  globalThis.fetch = async (_url, init) => {
    assert.equal(init.headers["Idempotency-Key"], "same-key");
    if (++requests === 1)
      return new Response(
        JSON.stringify({
          code: "AI_CHAT_REQUEST_IN_PROGRESS",
          message: "Em andamento",
        }),
        { status: 409 },
      );
    assert.equal(polls, 3);
    return streamResponse(frame("done", reply));
  };
  try {
    assert.deepEqual(
      await request({
        onIdle: async () => ({
          status: ++polls < 3 ? "running" : "completed",
          steps: [],
        }),
      }),
      reply,
    );
    assert.equal(requests, 2);
  } finally {
    globalThis.fetch = previous;
  }
});

test("a payload conflict is never treated as a recoverable in-progress request", async () => {
  const previous = globalThis.fetch;
  let polls = 0;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ code: "AI_CHAT_REQUEST_PAYLOAD_MISMATCH" }), {
      status: 409,
    });
  try {
    await assert.rejects(
      request({
        onIdle: async () => {
          polls++;
        },
      }),
      (error) => error.code === "AI_CHAT_REQUEST_PAYLOAD_MISMATCH",
    );
    assert.equal(polls, 0);
  } finally {
    globalThis.fetch = previous;
  }
});

test("a transient progress-read failure cannot trigger a second running execution", async () => {
  const previous = globalThis.fetch;
  let requests = 0;
  let polls = 0;
  globalThis.fetch = async () => {
    if (++requests === 1) return streamResponse("");
    assert.equal(polls, 3);
    return streamResponse(frame("done", reply));
  };
  try {
    await request({
      onIdle: async () => {
        polls++;
        if (polls === 1) throw new Error("temporary network failure");
        return { status: polls === 2 ? "running" : "completed", steps: [] };
      },
    });
    assert.equal(requests, 2);
  } finally {
    globalThis.fetch = previous;
  }
});

test("explicit stop interrupts an outstanding progress read without a replay", async () => {
  const previous = globalThis.fetch;
  const control = new AbortController();
  let requests = 0;
  let pollSignal;
  globalThis.fetch = async () => {
    requests++;
    return streamResponse("");
  };
  try {
    await assert.rejects(
      request({
        signal: control.signal,
        onIdle: (signal) => {
          pollSignal = signal;
          queueMicrotask(() => control.abort(new Error("stopped")));
          return new Promise(() => {});
        },
      }),
      /stopped/,
    );
    assert.equal(pollSignal.aborted, true);
    assert.equal(requests, 1);
  } finally {
    globalThis.fetch = previous;
  }
});

test("a persisted stop is never automatically restarted", async () => {
  const previous = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return streamResponse("");
  };
  try {
    await assert.rejects(
      request({ onIdle: async () => ({ status: "stopped", steps: [] }) }),
      (error) => error.code === "AI_CHAT_CANCELLED",
    );
    assert.equal(requests, 1);
  } finally {
    globalThis.fetch = previous;
  }
});

test("stopping during reconnect retains the validated claims instead of resetting them", async () => {
  const previous = globalThis.fetch;
  const control = new AbortController();
  const events = [];
  let requests = 0;
  const claim = {
    index: 0,
    kind: "fact",
    text: "Uma frase validada antes da desconexão.",
    sources: [],
  };
  globalThis.fetch = async () => {
    requests++;
    return streamResponse(frame("claim", claim));
  };
  try {
    await assert.rejects(
      request({
        signal: control.signal,
        onEvent: (event) => events.push(event),
        onIdle: () => {
          queueMicrotask(() => control.abort(new Error("stopped")));
          return new Promise(() => {});
        },
      }),
      /stopped/,
    );
    assert.equal(requests, 1);
    assert.deepEqual(events, [{ event: "claim", data: claim }]);
  } finally {
    globalThis.fetch = previous;
  }
});

test("unavailable or malformed recovery state is bounded and never authorizes another POST", async () => {
  const previous = globalThis.fetch;
  let requests = 0;
  const events = [];
  globalThis.fetch = async () => {
    requests++;
    return streamResponse("");
  };
  try {
    await assert.rejects(
      request({
        recoveryTimeoutMs: 20,
        onEvent: (event) => events.push(event),
        onIdle: async () => ({
          status: "completed",
          steps: [{ key: "invalid" }],
        }),
      }),
      /CHAT_STREAM_RECOVERY_TIMEOUT/,
    );
    assert.equal(requests, 1);
    assert.equal(
      events.filter((event) => event.event === "progress").length,
      0,
    );
  } finally {
    globalThis.fetch = previous;
  }
});

test("an in-progress 409 followed by an unknown progress read cannot trigger a retry storm", async () => {
  const previous = globalThis.fetch;
  let requests = 0;
  let polls = 0;
  globalThis.fetch = async () => {
    if (++requests === 1)
      return new Response(
        JSON.stringify({ code: "AI_CHAT_REQUEST_IN_PROGRESS" }),
        { status: 409 },
      );
    assert.equal(polls, 3);
    return streamResponse(frame("done", reply));
  };
  try {
    await request({
      onIdle: async () => ({
        status: ++polls < 3 ? "unknown" : "completed",
        steps: [],
      }),
    });
    assert.equal(requests, 2);
  } finally {
    globalThis.fetch = previous;
  }
});
