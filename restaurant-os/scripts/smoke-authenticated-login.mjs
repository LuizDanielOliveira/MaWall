#!/usr/bin/env node
/**
 * Smoke autenticado de login em producao — evidencia sem segredo.
 *
 * USO (a credencial NUNCA sai do seu terminal):
 *   $env:SMOKE_EMAIL = "voce@dominio"
 *   $env:SMOKE_PASSWORD = "..."        # PowerShell; em bash use export
 *   node scripts/smoke-authenticated-login.mjs
 *
 * O QUE ELE PROVA: /health/ready responde; POST /auth/login autentica (ou
 * exige MFA, que tambem e resultado valido de smoke); a sessao emitida
 * sustenta uma leitura autenticada (/branches/current); logout encerra.
 *
 * O QUE ELE NUNCA GRAVA: senha, cookies, tokens, corpo de resposta com dados.
 * A evidencia (smoke-evidence.json) carrega so status, x-request-id, tempos e
 * flags booleanas — e por isso pode ser commitada.
 */
import { writeFileSync } from "node:fs";

const ORIGIN =
  process.env.SMOKE_API_ORIGIN ??
  "https://intelligent-charm-production-277c.up.railway.app";
// A guarda CSRF da API exige `Origin` administrativa em toda mutacao sem
// transporte assinado (mesma regra que derrubava o monitor sintetico em
// 21/08: sem o header, POST /auth/login responde 403 antes de olhar a
// credencial). O smoke declara a origem do painel, como um navegador faria.
const WEB_ORIGIN =
  process.env.SMOKE_WEB_ORIGIN ?? "https://restaurant-os.up.railway.app";
const EMAIL = process.env.SMOKE_EMAIL;
const PASSWORD = process.env.SMOKE_PASSWORD;
if (!EMAIL || !PASSWORD) {
  console.error(
    "Defina SMOKE_EMAIL e SMOKE_PASSWORD no ambiente antes de rodar.",
  );
  process.exit(2);
}

const evidence = {
  kind: "authenticated-login-smoke",
  origin: ORIGIN,
  startedAt: new Date().toISOString(),
  finishedAt: null,
  steps: [],
  outcome: "RUNNING",
};

const jar = new Map();
function storeCookies(response) {
  const raw = response.headers.getSetCookie?.() ?? [];
  for (const line of raw) {
    const [pair] = line.split(";");
    const eq = pair.indexOf("=");
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}
function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function step(name, method, path, body) {
  const startedAt = Date.now();
  const record = { name, method, path, status: null, requestId: null, ms: null };
  evidence.steps.push(record);
  try {
    const response = await fetch(ORIGIN + path, {
      method,
      headers: {
        "content-type": "application/json",
        origin: WEB_ORIGIN,
        ...(jar.size ? { cookie: cookieHeader() } : {}),
        // Sessao por cookie exige o eco anti-CSRF (double submit): o guard
        // compara o header x-csrf-token com o cookie csrf_token emitido no
        // login. Sem o eco, logout responde 403 mesmo com Origin valida.
        ...(method !== "GET" && jar.has("csrf_token")
          ? { "x-csrf-token": jar.get("csrf_token") }
          : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
    storeCookies(response);
    record.status = response.status;
    const rid = response.headers.get("x-request-id");
    record.requestId = rid && /^[A-Za-z0-9._-]{4,80}$/.test(rid) ? rid : null;
    record.ms = Date.now() - startedAt;
    return response;
  } catch (error) {
    record.status = "NETWORK_ERROR";
    record.ms = Date.now() - startedAt;
    record.error = String(error?.name ?? "Error");
    throw error;
  }
}

try {
  const ready = await step("api-ready", "GET", "/api/health/ready");
  if (ready.status !== 200) throw new Error("READY_NOT_200");

  const login = await step("login", "POST", "/api/auth/login", {
    email: EMAIL,
    password: PASSWORD,
    remember: false,
  });
  const loginBody = await login.json().catch(() => ({}));
  evidence.steps.at(-1).mfaRequired = loginBody?.mfaRequired === true ||
    typeof loginBody?.mfaToken === "string";

  if (login.status === 200 && evidence.steps.at(-1).mfaRequired) {
    // MFA exigido e resultado VALIDO: prova que a porta desafia.
    evidence.outcome = "PASS_MFA_CHALLENGED";
  } else if (login.status === 200 || login.status === 201) {
    const me = await step("session-read", "GET", "/api/branches/current");
    if (me.status !== 200) throw new Error("SESSION_READ_NOT_200");
    const logout = await step("logout", "POST", "/api/auth/logout");
    // Sem conferir o logout, o rotulo mentia: a rodada de 21/08 saiu
    // PASS_FULL_SESSION com logout 403 (faltava o eco CSRF acima).
    if (![200, 201, 204].includes(logout.status)) {
      throw new Error(`LOGOUT_NOT_OK_${logout.status}`);
    }
    evidence.outcome = "PASS_FULL_SESSION";
  } else {
    evidence.outcome = `FAIL_LOGIN_${login.status}`;
  }
} catch (error) {
  if (evidence.outcome === "RUNNING") {
    evidence.outcome = `FAIL_${String(error?.message ?? "UNKNOWN").slice(0, 40)}`;
  }
} finally {
  evidence.finishedAt = new Date().toISOString();
  writeFileSync("smoke-evidence.json", JSON.stringify(evidence, null, 2) + "\n");
  console.log(JSON.stringify(evidence, null, 2));
  process.exitCode = evidence.outcome.startsWith("PASS") ? 0 : 1;
}
