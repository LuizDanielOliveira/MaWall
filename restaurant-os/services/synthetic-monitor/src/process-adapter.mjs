import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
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

async function sendHeartbeat(config, fetchImplementation, payload) {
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
      body: JSON.stringify(payload),
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new SyntheticMonitorError(
        "SYNTHETIC_HEARTBEAT_REJECTED",
        "Synthetic heartbeat was rejected.",
      );
    }
  } finally {
    clearTimeout(timeout);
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
  await rm(path, { force: true });
}
