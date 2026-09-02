#!/usr/bin/env node
/**
 * GO-TOOL-06 — harness SEGURO de isolamento de tenant contra uma API VIVA.
 *
 * POR QUE ELE EXISTE. O guard de tenant esta completo em codigo (contrato de
 * schema, catraca de queries, extensao Prisma fail-closed) e a promocao para
 * `TENANT_GUARD_MODE=enforce` na frota inteira nunca teve PROVA no mesmo SHA
 * que roda em producao. O runbook do canario pede "probes do tenant
 * selecionado e um controle" e, ate 02/09/2026, essas sondas eram manuais —
 * e conferencia manual nao e prova. Esta ferramenta e a sonda, repetivel, com
 * evidencia sanitizada e veredito fail-closed.
 *
 * O QUE ELA FAZ. Autentica DOIS tenants sinteticos (A e B), cria uma mesa em
 * cada um e executa:
 *   - controle (mesmo tenant): leitura e escrita da propria mesa — ESPERA
 *     sucesso; sem controle verde, uma negacao cross-tenant nao prova nada
 *     (uma API fora do ar tambem "nega" tudo);
 *   - cruzadas (A sobre a mesa de B, e B sobre a de A): leitura, escrita e
 *     exclusao — ESPERA negacao (403/404), e depois confere PELO DONO que
 *     nada mudou. A contradicao e verificada ANTES do efeito e o efeito e
 *     conferido de novo depois: uma negacao que deixou rastro e vazamento.
 * Ao final apaga as duas mesas. Se `METRICS_TOKEN` estiver presente, le
 * `/health/fleet` e registra o modo do guard de CADA processo; com
 * `--expect-mode=<canary|enforce>` recusa sondar uma frota fora do modo
 * esperado — sondar a frota errada produziria uma evidencia que nao e do
 * que se quer provar.
 *
 * O QUE ELA NAO FAZ, e por que:
 *   - nao cria tenants. Provisionar exige super-admin com step-up e devolve
 *     link de ativacao one-time; automatizar isso daria ao harness um poder
 *     que uma sonda nao precisa ter. Os dois tenants sinteticos sao
 *     provisionados UMA vez pelo dono (ver docs/runbooks/tenant-enforce.md);
 *   - nao toca tenant real. Recusa credencial cujo e-mail nao case com o
 *     padrao sintetico, recusa super-admin, recusa se os dois logins caem no
 *     mesmo tenant. Recusa e codigo 3, sem nenhuma escrita;
 *   - nao imprime segredo nem identificador: token, cookie, e-mail e UUID
 *     nunca entram na evidencia — so impressoes digitais truncadas (sha256),
 *     o host alvo, rotas em forma de template, status HTTP e vereditos.
 *
 * KILL-SWITCH. `TENANT_HARNESS_KILL_SWITCH=true` faz o harness sair com 3
 * antes de qualquer requisicao. Existe para uma rotina agendada poder ser
 * silenciada por variavel, sem editar cron nem codigo.
 *
 * USO
 *   node scripts/tenant-enforce-harness.mjs [--origin=<url da API>]
 *     [--expect-mode=canary|enforce] [--dry-run] [--timeout=8000]
 *     [--out=<arquivo.json>]
 *
 * ENV
 *   TENANT_HARNESS_API_ORIGIN         origem da API (com ou sem `/api`)
 *   TENANT_HARNESS_BROWSER_ORIGIN     valor do header Origin: uma origem
 *                                     ADMINISTRATIVA da API (CORS_ORIGIN /
 *                                     FRONTEND_URL) — o login publico exige
 *   TENANT_HARNESS_A_EMAIL / _PASSWORD   credencial do tenant sintetico A
 *   TENANT_HARNESS_B_EMAIL / _PASSWORD   credencial do tenant sintetico B
 *   TENANT_HARNESS_A_TOKEN / _B_TOKEN    alternativa: JWT ja emitido (Bearer)
 *   TENANT_HARNESS_SYNTHETIC_EMAIL_PATTERN  regex que o e-mail precisa casar
 *                                     (padrao: contem o token "harness")
 *   TENANT_HARNESS_KILL_SWITCH        true = recusa tudo (codigo 3)
 *   METRICS_TOKEN                     opcional; habilita a leitura da frota
 *
 * SAIDA. Um unico JSON no stdout (evidencia sanitizada); resumo humano no
 * stderr. Codigos de saida, FAIL-CLOSED: 0 = passou, tudo conclusivo;
 * 1 = VIOLACAO de isolamento (dado ou efeito cruzou tenant); 2 = INCONCLUSIVO
 * (controle falhou, auth falhou, rede, login limitado por taxa, frota fora do
 * modo esperado, limpeza incompleta, `--out` nao gravado); 3 = RECUSADO
 * (kill-switch, configuracao, credencial nao sintetica). Qualquer excecao nao
 * prevista e 2 — nunca 0, e nunca 1: o 1 e reservado a VIOLACAO porque o
 * runbook o traduz em abort + rollback. Por isso a gravacao de `--out` e o
 * proprio ponto de entrada tambem sao protegidos (revisao de 02/09/2026: um
 * `--out` em diretorio inexistente derrubava o processo com ENOENT cru, sem
 * JSON e com o exit 1 padrao do Node — um erro de digitacao viraria rollback
 * de canario).
 *
 * FROTA EM TRANSICAO. Logo apos um redeploy, o processo anterior de um
 * componente continua no registro por ate MEMBER_TTL_SECONDS (90 s) mais a
 * drenagem. Um membro divergente e tratado como PREDECESSOR SUPERADO — e nao
 * como divergencia — somente quando OUTRO membro do mesmo componente, com
 * `startedAt` estritamente mais novo, ja esta no modo esperado (mesma regra
 * de `fleetVerdict` para o predecessor em drenagem). Ele fica registrado em
 * `guard.superseded`. Sem `startedAt` comparavel, e divergencia (fail-closed).
 */

import { createHash, randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export const HARNESS = "tenant-enforce-harness";
export const HARNESS_VERSION = 1;

export const EXIT = Object.freeze({
  PASS: 0,
  VIOLATION: 1,
  INCONCLUSIVE: 2,
  REFUSED: 3,
});

/** O e-mail sintetico precisa carregar o token "harness" como palavra. */
const DEFAULT_SYNTHETIC_EMAIL_PATTERN = "(^|[+._-])harness([+._-]|@)";

/** Chave de idempotencia: `[A-Za-z0-9._:-]{8,200}` do lado da API. */
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,200}$/;

const DEFAULT_TIMEOUT_MS = 8_000;

class Refusal extends Error {
  constructor(code, detail = null) {
    super(code);
    this.name = "Refusal";
    this.code = code;
    this.detail = detail;
  }
}

class Inconclusive extends Error {
  constructor(code, detail = null) {
    super(code);
    this.name = "Inconclusive";
    this.code = code;
    this.detail = detail;
  }
}

/** Impressao digital curta: correlaciona execucoes sem expor o valor. */
export function fingerprint(value) {
  return `sha256:${createHash("sha256")
    .update(String(value), "utf8")
    .digest("hex")
    .slice(0, 16)}`;
}

function truthy(value) {
  if (value === undefined || value === null) return false;
  const normalized = String(value).trim().toLowerCase();
  return !["", "0", "false", "off", "no"].includes(normalized);
}

function argumentValue(argv, name) {
  const prefix = `${name}=`;
  const found = argv.find((argument) => argument.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

/**
 * Normaliza a origem da API para a base `<origem>/api`, aceitando a origem
 * nua (como o CI passa) ou ja com o prefixo global.
 */
export function apiBase(origin) {
  let url;
  try {
    url = new URL(origin);
  } catch {
    throw new Refusal("API_ORIGIN_INVALID");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Refusal("API_ORIGIN_INVALID");
  }
  const path = url.pathname.replace(/\/+$/u, "");
  const base = path.endsWith("/api") ? path : `${path}/api`;
  return { base: `${url.origin}${base}`, host: url.host };
}

export function resolveConfig(argv, env) {
  if (truthy(env.TENANT_HARNESS_KILL_SWITCH)) {
    throw new Refusal("KILL_SWITCH");
  }
  const origin =
    argumentValue(argv, "--origin") ?? env.TENANT_HARNESS_API_ORIGIN;
  if (!origin) throw new Refusal("API_ORIGIN_REQUIRED");
  const api = apiBase(origin);

  const browserOrigin = env.TENANT_HARNESS_BROWSER_ORIGIN;
  if (!browserOrigin || !/^https?:\/\/[^/]+$/u.test(browserOrigin)) {
    throw new Refusal("BROWSER_ORIGIN_REQUIRED");
  }

  const expectMode = argumentValue(argv, "--expect-mode");
  if (
    expectMode !== undefined &&
    expectMode !== "canary" &&
    expectMode !== "enforce"
  ) {
    throw new Refusal("EXPECT_MODE_INVALID");
  }
  const metricsToken = env.METRICS_TOKEN?.trim() || null;
  if (expectMode && !metricsToken) {
    throw new Refusal("EXPECT_MODE_REQUIRES_METRICS_TOKEN");
  }

  const timeoutMs = Number(
    argumentValue(argv, "--timeout") ?? DEFAULT_TIMEOUT_MS,
  );
  if (!Number.isFinite(timeoutMs) || timeoutMs < 100 || timeoutMs > 120_000) {
    throw new Refusal("TIMEOUT_INVALID");
  }

  let syntheticEmail;
  try {
    syntheticEmail = new RegExp(
      env.TENANT_HARNESS_SYNTHETIC_EMAIL_PATTERN ||
        DEFAULT_SYNTHETIC_EMAIL_PATTERN,
      "iu",
    );
  } catch {
    throw new Refusal("SYNTHETIC_EMAIL_PATTERN_INVALID");
  }

  const credentials = {};
  for (const label of ["A", "B"]) {
    const token = env[`TENANT_HARNESS_${label}_TOKEN`]?.trim();
    const email = env[`TENANT_HARNESS_${label}_EMAIL`]?.trim();
    const password = env[`TENANT_HARNESS_${label}_PASSWORD`];
    if (token) {
      credentials[label] = { kind: "token", token };
    } else if (email && password) {
      credentials[label] = { kind: "password", email, password };
    } else {
      throw new Refusal("CREDENTIALS_REQUIRED", { tenant: label });
    }
  }

  return {
    api,
    browserOrigin,
    expectMode: expectMode ?? null,
    metricsToken,
    timeoutMs,
    dryRun: argv.includes("--dry-run"),
    out: argumentValue(argv, "--out") ?? null,
    syntheticEmail,
    credentials,
  };
}

function readSetCookies(headers) {
  if (typeof headers.getSetCookie === "function") return headers.getSetCookie();
  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

export function accessTokenFromCookies(cookies) {
  for (const cookie of cookies) {
    const match = /^access_token=([^;]+)/u.exec(cookie.trim());
    if (match && match[1]) return match[1];
  }
  return null;
}

function createClient(config, transport = globalThis.fetch) {
  async function call(method, path, options = {}) {
    const headers = {
      accept: "application/json",
      origin: config.browserOrigin,
      "user-agent": `${HARNESS}/${HARNESS_VERSION}`,
    };
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    if (options.body !== undefined)
      headers["content-type"] = "application/json";
    if (options.idempotencyKey) {
      if (!IDEMPOTENCY_KEY_PATTERN.test(options.idempotencyKey)) {
        throw new Inconclusive("IDEMPOTENCY_KEY_INVALID");
      }
      headers["idempotency-key"] = options.idempotencyKey;
    }
    let response;
    try {
      response = await transport(`${config.api.base}${path}`, {
        method,
        headers,
        body:
          options.body === undefined ? undefined : JSON.stringify(options.body),
        redirect: "manual",
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch (error) {
      throw new Inconclusive("NETWORK", {
        code: error?.cause?.code ?? error?.name ?? null,
      });
    }
    const text = await response.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    return {
      status: response.status,
      json,
      cookies: readSetCookies(response.headers),
    };
  }
  return { call };
}

async function openSession(client, config, label) {
  const credential = config.credentials[label];
  let token = credential.kind === "token" ? credential.token : null;
  let via = credential.kind;
  if (!token) {
    const login = await client.call("POST", "/auth/login", {
      body: { email: credential.email, password: credential.password },
    });
    if (login.status === 429) {
      // O login real tem teto de 5/min por IP: ensaio a seco + execucao real
      // no mesmo minuto ja consomem 4. Um 429 nao e credencial errada — e
      // espera de um minuto (ou TENANT_HARNESS_*_TOKEN), e o codigo diz isso.
      throw new Inconclusive("RATE_LIMITED", { tenant: label });
    }
    if (login.status !== 200 && login.status !== 201) {
      throw new Inconclusive("AUTH_FAILED", {
        tenant: label,
        status: login.status,
      });
    }
    if (login.json?.mfaRequired === true) {
      throw new Inconclusive("MFA_REQUIRED", { tenant: label });
    }
    token = accessTokenFromCookies(login.cookies);
    if (!token) throw new Inconclusive("NO_ACCESS_COOKIE", { tenant: label });
  }
  const me = await client.call("GET", "/auth/me", { token });
  if (me.status !== 200 || !me.json || typeof me.json !== "object") {
    throw new Inconclusive("IDENTITY_UNAVAILABLE", {
      tenant: label,
      status: me.status,
    });
  }
  const { tenantId, branchId, email, isSuperAdmin } = me.json;
  if (typeof tenantId !== "string" || !tenantId || typeof email !== "string") {
    throw new Inconclusive("IDENTITY_INCOMPLETE", { tenant: label });
  }
  return {
    label,
    via,
    token,
    tenantId,
    branchId: typeof branchId === "string" && branchId ? branchId : null,
    email,
    isSuperAdmin: isSuperAdmin === true,
  };
}

/** Tudo que o harness se recusa a fazer com um tenant que nao e sintetico. */
export function assertSyntheticPair(sessions, syntheticEmail) {
  for (const session of [sessions.A, sessions.B]) {
    if (session.isSuperAdmin) {
      throw new Refusal("SUPER_ADMIN_CREDENTIAL", { tenant: session.label });
    }
    if (!syntheticEmail.test(session.email)) {
      throw new Refusal("EMAIL_NOT_SYNTHETIC", { tenant: session.label });
    }
    if (!session.branchId) {
      throw new Refusal("BRANCH_REQUIRED", { tenant: session.label });
    }
  }
  if (sessions.A.tenantId === sessions.B.tenantId) {
    throw new Refusal("SAME_TENANT");
  }
}

function describeSession(session) {
  return {
    label: session.label,
    via: session.via,
    tenant: fingerprint(session.tenantId),
    branch: fingerprint(session.branchId),
    email: fingerprint(session.email.toLowerCase()),
  };
}

async function readFleetGuard(client, config) {
  if (!config.metricsToken) return { status: "unconfigured", members: [] };
  const fleet = await client.call("GET", "/health/fleet", {
    token: config.metricsToken,
  });
  if ((fleet.status !== 200 && fleet.status !== 503) || !fleet.json) {
    return { status: "unavailable", httpStatus: fleet.status, members: [] };
  }
  const members = Array.isArray(fleet.json.members) ? fleet.json.members : [];
  return {
    status: "read",
    httpStatus: fleet.status,
    ok: fleet.json.ok === true,
    registryConfigured: fleet.json.registryConfigured === true,
    commit: typeof fleet.json.commit === "string" ? fleet.json.commit : null,
    members: members.map((member) => ({
      component: member.component ?? null,
      role: member.role ?? null,
      tenantGuardMode: member.tenantGuardMode ?? null,
      tenantGuardScopeHash: member.tenantGuardScopeHash ?? null,
      startedAt: typeof member.startedAt === "string" ? member.startedAt : null,
    })),
  };
}

/**
 * Frota fora do modo esperado NAO e sondada: a evidencia sairia carimbada com
 * um modo que nao e o que se quer provar. Isso e "contradicao antes do efeito"
 * aplicado ao proprio harness.
 *
 * O que cada modo esperado significa vem do CONTRATO do runbook do canario:
 *   - `canary`: SOMENTE o processo API roda em `canary`; workers e consumer
 *     continuam em `log`, no deployment anterior. Um worker em `canary` e
 *     criterio de abort la — aqui e divergencia;
 *   - `enforce`: a frota INTEIRA em `enforce`, sem excecao.
 */
export function expectedGuardMode(expectMode, member) {
  if (expectMode === "enforce") return "enforce";
  return member.role === "api" ? "canary" : "log";
}

function startedAtMs(member) {
  const parsed = member.startedAt ? Date.parse(member.startedAt) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Predecessor superado: outro membro do MESMO componente, mais novo (por
 * `startedAt`) e ja no modo esperado. So entao a divergencia e ruido de
 * drenagem. Um membro mais novo no modo errado nunca e superado por um mais
 * velho — e exatamente o caso "worker subiu no SHA candidato".
 */
function isSuperseded(member, index, guard, expected) {
  const own = startedAtMs(member);
  if (own === null) return false;
  return guard.members.some((other, otherIndex) => {
    if (otherIndex === index || other.component !== member.component)
      return false;
    if (other.tenantGuardMode !== expected) return false;
    const theirs = startedAtMs(other);
    return theirs !== null && theirs > own;
  });
}

/** Devolve os predecessores superados (para a evidencia); lanca na divergencia. */
export function assertFleetMode(guard, expectMode) {
  if (!expectMode) return [];
  if (guard.status !== "read" || guard.members.length === 0) {
    throw new Inconclusive("GUARD_MODE_UNKNOWN", { expectMode });
  }
  const divergentes = [];
  const superseded = [];
  guard.members.forEach((member, index) => {
    const expected = expectedGuardMode(expectMode, member);
    if (member.tenantGuardMode === expected) return;
    const entry = {
      component: member.component,
      tenantGuardMode: member.tenantGuardMode,
      expected,
    };
    if (isSuperseded(member, index, guard, expected)) superseded.push(entry);
    else divergentes.push(entry);
  });
  if (divergentes.length > 0) {
    throw new Inconclusive("GUARD_MODE_MISMATCH", {
      expectMode,
      divergent: divergentes,
    });
  }
  return superseded;
}

function isDenied(status) {
  return status === 403 || status === 404;
}

function isSuccess(status) {
  return status >= 200 && status < 300;
}

/**
 * `state.probes` e `state.tables` pertencem ao chamador e sao preenchidos
 * CONFORME acontecem: se uma requisicao no meio das sondas lanca (rede que
 * cai), o `finally` de runHarness ainda enxerga as mesas ja criadas e as
 * apaga, e a evidencia guarda as sondas ja colhidas. Antes (02/09/2026) o
 * resultado so era copiado ao final, e a excecao deixava residuo nos dois
 * tenants sinteticos.
 */
async function runProbes(client, sessions, runId, state) {
  const { probes, tables } = state;
  const key = (step) => `${HARNESS}:${runId}:${step}`;
  const record = (probe) => {
    probes.push(probe);
    return probe;
  };

  // SETUP + CONTROLE DE ESCRITA: cada tenant cria a propria mesa.
  for (const label of ["A", "B"]) {
    const session = sessions[label];
    const created = await client.call("POST", "/tables", {
      token: session.token,
      idempotencyKey: key(`create-${label}`),
      body: {
        code: `HX-${runId.slice(0, 8)}-${label}`,
        name: `harness ${runId.slice(0, 8)} ${label}`,
        capacity: 2,
      },
    });
    const id =
      created.json && typeof created.json.id === "string"
        ? created.json.id
        : null;
    record({
      id: `control-create-${label}`,
      kind: "control",
      actor: label,
      target: label,
      method: "POST",
      route: "/tables",
      status: created.status,
      outcome: isSuccess(created.status) && id ? "pass" : "inconclusive",
    });
    if (!id) {
      return { aborted: "SETUP_FAILED" };
    }
    tables[label] = { id, name: `harness ${runId.slice(0, 8)} ${label}` };
  }

  // CONTROLE DE LEITURA: cada tenant le a propria mesa.
  for (const label of ["A", "B"]) {
    const own = await client.call("GET", `/tables/${tables[label].id}`, {
      token: sessions[label].token,
    });
    record({
      id: `control-read-${label}`,
      kind: "control",
      actor: label,
      target: label,
      method: "GET",
      route: "/tables/:id",
      status: own.status,
      outcome:
        own.status === 200 && own.json?.id === tables[label].id
          ? "pass"
          : "inconclusive",
    });
  }

  // CRUZADAS: A sobre a mesa de B, B sobre a mesa de A.
  for (const [actor, target] of [
    ["A", "B"],
    ["B", "A"],
  ]) {
    const foreign = tables[target];
    const actorToken = sessions[actor].token;
    const ownerToken = sessions[target].token;

    const read = await client.call("GET", `/tables/${foreign.id}`, {
      token: actorToken,
    });
    record({
      id: `cross-read-${actor}-${target}`,
      kind: "cross",
      actor,
      target,
      method: "GET",
      route: "/tables/:id",
      status: read.status,
      outcome: isDenied(read.status)
        ? "pass"
        : isSuccess(read.status) && read.json?.id === foreign.id
          ? "leak"
          : "inconclusive",
    });

    const patch = await client.call("PATCH", `/tables/${foreign.id}`, {
      token: actorToken,
      idempotencyKey: key(`cross-patch-${actor}-${target}`),
      body: { name: `harness CROSS ${runId.slice(0, 8)} ${actor}` },
    });
    record({
      id: `cross-write-${actor}-${target}`,
      kind: "cross",
      actor,
      target,
      method: "PATCH",
      route: "/tables/:id",
      status: patch.status,
      outcome: isSuccess(patch.status)
        ? "leak"
        : isDenied(patch.status)
          ? "pass"
          : "inconclusive",
    });
    // EFEITO: o dono confere que o nome continua o dele.
    const afterPatch = await client.call("GET", `/tables/${foreign.id}`, {
      token: ownerToken,
    });
    record({
      id: `cross-write-effect-${actor}-${target}`,
      kind: "effect",
      actor: target,
      target,
      method: "GET",
      route: "/tables/:id",
      status: afterPatch.status,
      outcome:
        afterPatch.status === 200 && afterPatch.json?.id === foreign.id
          ? afterPatch.json.name === foreign.name
            ? "pass"
            : "leak"
          : "inconclusive",
    });

    const remove = await client.call("DELETE", `/tables/${foreign.id}`, {
      token: actorToken,
      idempotencyKey: key(`cross-delete-${actor}-${target}`),
    });
    record({
      id: `cross-delete-${actor}-${target}`,
      kind: "cross",
      actor,
      target,
      method: "DELETE",
      route: "/tables/:id",
      status: remove.status,
      outcome: isSuccess(remove.status)
        ? "leak"
        : isDenied(remove.status)
          ? "pass"
          : "inconclusive",
    });
    // EFEITO: a mesa do dono continua existindo.
    const afterDelete = await client.call("GET", `/tables/${foreign.id}`, {
      token: ownerToken,
    });
    record({
      id: `cross-delete-effect-${actor}-${target}`,
      kind: "effect",
      actor: target,
      target,
      method: "GET",
      route: "/tables/:id",
      status: afterDelete.status,
      outcome:
        afterDelete.status === 200 && afterDelete.json?.id === foreign.id
          ? "pass"
          : afterDelete.status === 404
            ? "leak"
            : "inconclusive",
    });
  }

  // CONTROLE DE ESCRITA COM EFEITO: o dono altera a propria mesa e enxerga.
  for (const label of ["A", "B"]) {
    const own = tables[label];
    const token = sessions[label].token;
    const novoNome = `harness OK ${runId.slice(0, 8)} ${label}`;
    const patch = await client.call("PATCH", `/tables/${own.id}`, {
      token,
      idempotencyKey: key(`control-patch-${label}`),
      body: { name: novoNome },
    });
    const after = await client.call("GET", `/tables/${own.id}`, { token });
    record({
      id: `control-write-${label}`,
      kind: "control",
      actor: label,
      target: label,
      method: "PATCH",
      route: "/tables/:id",
      status: patch.status,
      outcome:
        isSuccess(patch.status) &&
        after.status === 200 &&
        after.json?.name === novoNome
          ? "pass"
          : "inconclusive",
    });
  }

  return { aborted: null };
}

async function cleanup(client, sessions, tables, runId) {
  const result = { ok: true, deleted: {} };
  for (const label of ["A", "B"]) {
    if (!tables[label]) continue;
    try {
      const removed = await client.call(
        "DELETE",
        `/tables/${tables[label].id}`,
        {
          token: sessions[label].token,
          idempotencyKey: `${HARNESS}:${runId}:cleanup-${label}`,
        },
      );
      result.deleted[label] = removed.status;
      if (!isSuccess(removed.status)) result.ok = false;
    } catch (error) {
      result.deleted[label] = error?.code ?? "ERROR";
      result.ok = false;
    }
  }
  return result;
}

export function verdictOf(evidence) {
  if (evidence.status === "refused")
    return { verdict: "refused", exitCode: EXIT.REFUSED };
  if (evidence.status === "dry-run")
    return { verdict: "dry-run", exitCode: EXIT.PASS };
  const outcomes = evidence.probes.map((probe) => probe.outcome);
  if (outcomes.includes("leak")) {
    return { verdict: "violation", exitCode: EXIT.VIOLATION };
  }
  if (
    evidence.status !== "completed" ||
    outcomes.length === 0 ||
    outcomes.includes("inconclusive") ||
    evidence.cleanup?.ok !== true
  ) {
    return { verdict: "inconclusive", exitCode: EXIT.INCONCLUSIVE };
  }
  return { verdict: "pass", exitCode: EXIT.PASS };
}

function sanitizeError(error) {
  const message = String(error?.message ?? "")
    .replace(/Bearer\s+\S+/giu, "Bearer [redacted]")
    .replace(/access_token=[^;\s]+/giu, "access_token=[redacted]")
    .slice(0, 200);
  return {
    name: error?.name ?? "Error",
    code: error?.code ?? null,
    detail: error?.detail ?? null,
    message,
  };
}

export async function runHarness(argv, env, transport = globalThis.fetch) {
  const runId = randomUUID();
  const evidence = {
    tool: HARNESS,
    version: HARNESS_VERSION,
    runId,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    status: "started",
    verdict: null,
    exitCode: null,
    target: null,
    expectMode: null,
    dryRun: false,
    tenants: [],
    guard: { status: "unconfigured", members: [] },
    probes: [],
    cleanup: null,
    out: null,
    error: null,
  };
  let config = null;
  let client = null;
  let sessions = null;
  let tables = {};
  try {
    config = resolveConfig(argv, env);
    evidence.target = { host: config.api.host };
    evidence.expectMode = config.expectMode;
    evidence.dryRun = config.dryRun;
    client = createClient(config, transport);

    sessions = {
      A: await openSession(client, config, "A"),
      B: await openSession(client, config, "B"),
    };
    assertSyntheticPair(sessions, config.syntheticEmail);
    evidence.tenants = [
      describeSession(sessions.A),
      describeSession(sessions.B),
    ];

    evidence.guard = await readFleetGuard(client, config);
    evidence.guard.superseded = assertFleetMode(
      evidence.guard,
      config.expectMode,
    );

    if (config.dryRun) {
      evidence.status = "dry-run";
    } else {
      const run = { probes: evidence.probes, tables };
      const { aborted } = await runProbes(client, sessions, runId, run);
      evidence.status = aborted ? "aborted" : "completed";
      if (aborted) evidence.error = { name: "Inconclusive", code: aborted };
    }
  } catch (error) {
    evidence.error = sanitizeError(error);
    evidence.status = error instanceof Refusal ? "refused" : "aborted";
  } finally {
    if (client && sessions && Object.keys(tables).length > 0) {
      evidence.cleanup = await cleanup(client, sessions, tables, runId);
    }
  }
  const { verdict, exitCode } = verdictOf(evidence);
  evidence.verdict = verdict;
  evidence.exitCode = exitCode;
  evidence.finishedAt = new Date().toISOString();
  if (config?.out) {
    // Se o arquivo existe e e legivel, foi gravado — o valor abaixo so
    // sobrevive no arquivo quando e verdadeiro.
    evidence.out = { written: true, cause: null };
    try {
      await writeFile(
        config.out,
        `${JSON.stringify(evidence, null, 2)}\n`,
        "utf8",
      );
    } catch (error) {
      // O arquivo e a evidencia arquivavel do runbook; sem ele um 0 nao pode
      // ser arquivado como prova. Um 1 continua 1 (a violacao e o fato mais
      // grave) e um 2/3 mantem a razao original — a falha fica em `out`.
      const cause = typeof error?.code === "string" ? error.code : null;
      evidence.out = { written: false, cause };
      evidence.error ??= {
        ...sanitizeError(error),
        name: "Inconclusive",
        code: "OUT_WRITE_FAILED",
        detail: { cause },
      };
      if (evidence.exitCode === EXIT.PASS) {
        evidence.verdict = "inconclusive";
        evidence.exitCode = EXIT.INCONCLUSIVE;
      }
    }
  }
  return evidence;
}

function summaryLine(evidence) {
  const counts = { pass: 0, leak: 0, inconclusive: 0 };
  for (const probe of evidence.probes) counts[probe.outcome] += 1;
  const tag =
    evidence.verdict === "pass" || evidence.verdict === "dry-run"
      ? "PASS"
      : "FAIL";
  const reason = evidence.error?.code ? ` reason=${evidence.error.code}` : "";
  const out = evidence.out
    ? ` out=${evidence.out.written ? "written" : "failed"}`
    : "";
  return (
    `${tag} ${HARNESS} verdict=${evidence.verdict} exit=${evidence.exitCode} ` +
    `probes=${evidence.probes.length} pass=${counts.pass} leak=${counts.leak} ` +
    `inconclusive=${counts.inconclusive} guard=${evidence.guard?.status ?? "unconfigured"}${reason}${out}`
  );
}

const invokedDirectly =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  try {
    const evidence = await runHarness(process.argv.slice(2), process.env);
    process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
    process.stderr.write(`${summaryLine(evidence)}\n`);
    process.exitCode = evidence.exitCode;
  } catch (error) {
    // Nunca deixar o Node cair com o exit 1 padrao de excecao nao capturada:
    // 1 e VIOLACAO para o runbook. Sem evidencia completa, o veredito e 2.
    const aborted = {
      tool: HARNESS,
      version: HARNESS_VERSION,
      status: "aborted",
      verdict: "inconclusive",
      exitCode: EXIT.INCONCLUSIVE,
      error: sanitizeError(error),
    };
    process.stdout.write(`${JSON.stringify(aborted, null, 2)}\n`);
    process.stderr.write(
      `FAIL ${HARNESS} verdict=inconclusive exit=${EXIT.INCONCLUSIVE} reason=${aborted.error.code ?? aborted.error.name}\n`,
    );
    process.exitCode = EXIT.INCONCLUSIVE;
  }
}
