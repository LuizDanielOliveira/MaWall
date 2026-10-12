import { ApiError, buildUrl, csrfHeader, tryRefresh } from "./api";
import type {
  ChatReply,
  ChatProgress,
  ChatProgressStep,
  ChatStreamClaim,
} from "./api";

export type ChatStreamEvent =
  | {
      event: "ready";
      data: { requestId?: string; conversationId?: string };
    }
  | { event: "progress"; data: { steps: ChatProgressStep[] } }
  | { event: "claim"; data: ChatStreamClaim }
  | { event: "reset"; data: { reason: string } }
  | { event: "done"; data: ChatReply }
  | { event: "error"; data: { code: string; message: string } };

/** Frames may cross network chunks, including UTF-8 and CRLF boundaries. */
export function createSseParser(
  onFrame: (event: string, data: string) => void,
) {
  let buffer = "";
  return (chunk: string) => {
    buffer += chunk;
    if (buffer.length > 2_000_000) throw new Error("SSE_FRAME_TOO_LARGE");
    let boundary: RegExpExecArray | null;
    while ((boundary = /\r\n\r\n|\n\n|\r\r/.exec(buffer))) {
      const frame = buffer.slice(0, boundary.index);
      buffer = buffer.slice(boundary.index + boundary[0].length);
      let event = "message";
      const data: string[] = [];
      for (const line of frame.split(/\r\n|\n|\r/)) {
        if (line.startsWith(":")) continue;
        const colon = line.indexOf(":");
        const field = colon < 0 ? line : line.slice(0, colon);
        const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
        if (field === "event") event = value;
        if (field === "data") data.push(value);
      }
      if (data.length) onFrame(event, data.join("\n"));
    }
  };
}

export type ChatStreamRequest = {
  question: string;
  conversationId?: string;
  clientRequestId: string;
  webSearch: boolean;
  deepThinking: boolean;
};

/** A disconnect never creates a second question: recovery uses the same key. */
export async function streamChat(options: {
  body: ChatStreamRequest;
  signal: AbortSignal;
  onEvent: (event: ChatStreamEvent) => void;
  onIdle: (signal?: AbortSignal) => Promise<unknown>;
  fallback: () => Promise<ChatReply>;
  files?: readonly File[];
  idleMs?: number;
  recoveryPollMs?: number;
  recoveryTimeoutMs?: number;
}): Promise<ChatReply> {
  const { body, signal, onEvent } = options;
  let refreshed = false;
  let transportFailures = 0;
  let recoveryDeadline: number | undefined;
  for (;;) {
    const controller = new AbortController();
    const abort = () => controller.abort(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    let timer: ReturnType<typeof setTimeout>;
    const touch = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        controller.abort();
      }, options.idleMs ?? 30_000);
    };
    touch();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let pendingRequest: boolean;
    try {
      let payload: string | FormData = JSON.stringify(body);
      if (options.files?.length) {
        payload = new FormData();
        for (const [key, value] of Object.entries(body)) {
          if (value !== undefined) payload.append(key, String(value));
        }
        for (const file of options.files) payload.append("anexos", file);
      }
      const response = await fetch(buildUrl("/assistant/chat/stream"), {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "text/event-stream",
          ...csrfHeader(),
          "Idempotency-Key": body.clientRequestId,
          ...(typeof payload === "string"
            ? { "Content-Type": "application/json" }
            : {}),
        },
        body: payload,
        signal: controller.signal,
      });
      if (response.status === 401 && !refreshed) {
        refreshed = true;
        if (await tryRefresh()) {
          continue;
        }
      }
      if ([404, 405].includes(response.status) && !options.files?.length)
        return options.fallback();
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw new ApiError(
          error.message ?? "CHAT_STREAM_FAILED",
          response.status,
          error,
          undefined,
          typeof error.code === "string" ? error.code : undefined,
        );
      }
      if (
        !response.headers.get("content-type")?.includes("text/event-stream")
      ) {
        return (await response.json()) as ChatReply;
      }
      if (!response.body) throw new Error("CHAT_STREAM_EMPTY");
      let done: ChatReply | undefined;
      const parse = createSseParser((event, raw) => {
        if (
          !["ready", "progress", "claim", "reset", "done", "error"].includes(
            event,
          )
        )
          return;
        const data = JSON.parse(raw);
        if (event === "error")
          throw new ApiError(data.message, 502, data, "unavailable", data.code);
        onEvent({ event, data } as ChatStreamEvent);
        if (event === "done") done = data as ChatReply;
      });
      const decoder = new TextDecoder();
      reader = response.body.getReader();
      while (!done) {
        const next = await reader.read();
        if (next.done) {
          parse(decoder.decode());
          break;
        }
        touch();
        parse(decoder.decode(next.value, { stream: true }));
      }
      if (done) return done;
      throw new Error("CHAT_STREAM_DISCONNECTED");
    } catch (error) {
      if (signal.aborted) throw error;
      const pending =
        error instanceof ApiError &&
        ["AI_CHAT_REQUEST_IN_PROGRESS", "AI_CHAT_REQUEST_ID_IN_USE"].includes(
          error.code,
        );
      pendingRequest = pending;
      if (error instanceof ApiError && !pending) throw error;
      if (!pending && ++transportFailures > 3) throw error;
    } finally {
      clearTimeout(timer!);
      signal.removeEventListener("abort", abort);
      await reader?.cancel().catch(() => undefined);
    }
    // Another replica cannot attach to the original promise and answers 409.
    // Wait for its persisted progress instead of repeatedly launching requests.
    // A transport failure does not invalidate claims already checked by the
    // server. Keep them through recovery or stop; only a server reset clears them.
    recoveryDeadline ??= Date.now() + (options.recoveryTimeoutMs ?? 330_000);
    await waitForReplay({
      ...options,
      deadline: recoveryDeadline,
      allowUnknown: !pendingRequest,
    });
  }
}

async function waitForReplay(options: {
  signal: AbortSignal;
  onIdle: (signal?: AbortSignal) => Promise<unknown>;
  onEvent: (event: ChatStreamEvent) => void;
  deadline: number;
  allowUnknown: boolean;
  recoveryPollMs?: number;
}) {
  for (;;) {
    options.signal.throwIfAborted();
    const remaining = options.deadline - Date.now();
    if (remaining <= 0) throw new Error("CHAT_STREAM_RECOVERY_TIMEOUT");
    const controller = new AbortController();
    const abort = () => controller.abort(options.signal.reason);
    options.signal.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(
      () => controller.abort(),
      Math.min(10_000, remaining),
    );
    let progress: unknown;
    try {
      progress = await abortable(
        options.onIdle(controller.signal),
        controller.signal,
      );
    } catch (error) {
      if (options.signal.aborted) throw error;
      if (error instanceof ApiError && [401, 403].includes(error.status))
        throw error;
      // A failed progress read is not evidence the original execution stopped.
    } finally {
      clearTimeout(timer);
      options.signal.removeEventListener("abort", abort);
    }
    if (isChatProgress(progress)) {
      options.onEvent({ event: "progress", data: { steps: progress.steps } });
      if (
        progress.status === "completed" ||
        (progress.status === "unknown" && options.allowUnknown)
      )
        return;
      if (progress.status === "stopped")
        throw new ApiError(
          "A resposta foi interrompida. Tente novamente para retomar.",
          409,
          { code: "AI_CHAT_CANCELLED" },
          undefined,
          "AI_CHAT_CANCELLED",
        );
    }
    let pause: ReturnType<typeof setTimeout> | undefined;
    try {
      await abortable(
        new Promise<void>((resolve) => {
          pause = setTimeout(
            resolve,
            Math.min(
              options.recoveryPollMs ?? 1_000,
              Math.max(0, options.deadline - Date.now()),
            ),
          );
        }),
        options.signal,
      );
    } finally {
      clearTimeout(pause);
    }
  }
}

function isChatProgress(value: unknown): value is ChatProgress {
  if (!value || typeof value !== "object") return false;
  const progress = value as Partial<ChatProgress>;
  return (
    typeof progress.status === "string" &&
    ["running", "completed", "stopped", "unknown"].includes(progress.status) &&
    Array.isArray(progress.steps) &&
    progress.steps.length <= 100 &&
    progress.steps.every(
      (step) =>
        step &&
        typeof step === "object" &&
        typeof step.key === "string" &&
        step.key.length <= 200 &&
        (step.tool === null || typeof step.tool === "string") &&
        ["running", "done", "failed"].includes(step.state) &&
        (step.detail === null || typeof step.detail === "string"),
    )
  );
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(signal.reason ?? new Error("CHAT_STREAM_ABORTED"));
    };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    promise
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}
