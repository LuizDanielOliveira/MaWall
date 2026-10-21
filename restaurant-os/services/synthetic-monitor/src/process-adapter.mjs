import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { SyntheticMonitorError } from "./errors.mjs";

export function createProcessAdapter(config, fetchImplementation = fetch) {
  return {
    getJson: (path) => requestJson(config, fetchImplementation, path),
    postJson: (path, body, headers = {}) =>
      requestJson(config, fetchImplementation, path, {
        method: "POST",
        headers,
        body,
      }),
    readState,
    writeState,
    clearState,
    sendHeartbeat: (payload) =>
      sendHeartbeat(config, fetchImplementation, payload),
  };
}

async function requestJson(config, fetchImplementation, path, init = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.timeoutMs);
  try {
    const headers = {
      Accept: "application/json",
      "User-Agent": "mawall-synthetic-monitor/1",
      // A guarda CSRF da API rejeita mutacao publica anonima sem `Origin`
      // dentro da lista publica (403 medido em 21/08). A origem enviada e a
      // mesma atestada na prova sandbox — o robo nunca improvisa identidade.
      Origin: config.publicOrigin,
      ...(init.headers ?? {}),
    };
    if (typeof init.body === "string")
      headers["Content-Type"] = "application/json";
    const response = await fetchImplementation(`${config.apiOrigin}${path}`, {
      method: init.method ?? "GET",
      headers,
      ...(typeof init.body === "string" ? { body: init.body } : {}),
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new SyntheticMonitorError(
        `SYNTHETIC_HTTP_${response.status}`,
        "Synthetic endpoint rejected the request.",
        { businessCode: await readPublicFailureCode(response) },
      );
    }
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("application/json")) {
      throw new SyntheticMonitorError(
        "SYNTHETIC_HTTP_MALFORMED",
        "Synthetic endpoint did not return JSON.",
      );
    }
    return await response.json();
  } catch (error) {
    if (error instanceof SyntheticMonitorError) throw error;
    throw new SyntheticMonitorError(
      error?.name === "AbortError"
        ? "SYNTHETIC_HTTP_TIMEOUT"
        : "SYNTHETIC_HTTP_UNAVAILABLE",
      "Synthetic endpoint is unavailable.",
      { cause: error },
    );
  } finally {
    clearTimeout(timeout);
  }
}

// Read a bounded JSON body only to recover its machine code. The error class
// allowlists that code; messages, identifiers and tracking credentials never
// become logs. HTML, malformed JSON and oversized responses keep the HTTP code.
async function readPublicFailureCode(response) {
  if (!response.headers.get("content-type")?.toLowerCase().includes("application/json")) return null;
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) return null;
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const body = JSON.parse(new TextDecoder().decode(bytes));
    return typeof body?.code === "string" ? body.code : null;
  } catch { return null; }
  finally { await reader.cancel().catch(() => undefined); }
}

async function sendHeartbeat(config, fetchImplementation, payload) {
  // A autoridade deduplica o mesmo observedAt e payload. Uma resposta perdida
  // pode repetir SOMENTE esse heartbeat, sem refazer pedido ou cancelamento.
  const body = JSON.stringify(payload);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.timeoutMs);
    try {
      const response = await fetchImplementation(config.watchdogUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.watchdogToken}`,
          "Content-Type": "application/json",
          "User-Agent": "mawall-synthetic-monitor/1",
        },
        body,
        redirect: "error",
        signal: controller.signal,
      });
      await response.body?.cancel().catch(() => undefined);
      if (response.ok) return;
      throw new SyntheticMonitorError(
        response.status >= 500 && response.status <= 599
          ? "SYNTHETIC_HEARTBEAT_UNAVAILABLE"
          : "SYNTHETIC_HEARTBEAT_REJECTED",
        "Synthetic heartbeat was not accepted.",
      );
    } catch (error) {
      const safe = error instanceof SyntheticMonitorError
        ? error
        : new SyntheticMonitorError(
            controller.signal.aborted || error?.name === "AbortError"
              ? "SYNTHETIC_HEARTBEAT_TIMEOUT"
              : "SYNTHETIC_HEARTBEAT_UNAVAILABLE",
            "Synthetic heartbeat delivery failed.",
            { cause: error },
          );
      if (safe.code === "SYNTHETIC_HEARTBEAT_REJECTED" || attempt === 1) {
        throw safe;
      }
    } finally {
      clearTimeout(timeout);
    }
    await delay(250);
  }
}

async function readState(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw new SyntheticMonitorError(
      "SYNTHETIC_STATE_READ_FAILED",
      "Synthetic recovery state could not be read.",
      { cause: error },
    );
  }
}

async function writeState(path, value) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, `${JSON.stringify(value)}\n`, {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx",
    });
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw new SyntheticMonitorError(
      "SYNTHETIC_STATE_WRITE_FAILED",
      "Synthetic recovery state could not be persisted.",
      { cause: error },
    );
  }
}

async function clearState(path) {
  try {
    await rm(path, { force: true });
  } catch (error) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_STATE_CLEAR_FAILED",
      "Synthetic recovery state could not be cleared.",
      { cause: error },
    );
  }
}
