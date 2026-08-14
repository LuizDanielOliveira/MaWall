/**
 * `release:smoke` (§25.2): smoke REAL de identidade e disponibilidade contra
 * um ambiente publicado (staging ou production).
 *
 * O QUE ELE AFERE — e nada alem disso:
 * - `api`: GET /health/version da API compara o SHA servido com o esperado;
 * - `menu`: GET /healthz da vitrine (carimbo restaurant-os-menu) E o HTML
 *   publico com o marcador de identidade `<meta name="app-commit">` do build;
 * - `admin`: GET /healthz do painel (carimbo restaurant-os-web).
 *
 * O QUE ELE NAO FAZ, de proposito: pedido sintetico (ja e o servico
 * `synthetic-monitor`), gate de navegador e /health/fleet (superficies
 * `browser` e `fleet` do ensaio REL-01). Essas superficies saem como PENDING
 * no bloco de evidencia — nunca como PASS fabricado.
 *
 * Fail-closed: sem `--base-url` o comando FALHA com mensagem clara; nada e
 * "pulado" em silencio. O bloco `smoke` emitido tem exatamente o formato
 * validado por `smokeBlockProblems`/`validateSmoke` em release-rehearsal.mjs
 * (mesma forma do template docs/releases/rel-01-rehearsal.template.json).
 */

import { RELEASE_SMOKE_SURFACES } from "./release-rehearsal.mjs";

const FULL_SHA = /^[0-9a-f]{40}$/u;

export const SMOKE_USAGE =
  "uso: pnpm release:smoke --env staging|production --base-url <url-da-vitrine> " +
  "[--api-url <url-da-api>] [--admin-url <url-do-admin>] [--expected-sha <40 hex>]";

export class SmokeUsageError extends Error {
  constructor(messageValue) {
    super(messageValue);
    this.name = "SmokeUsageError";
  }
}

const KNOWN_FLAGS = new Map([
  ["--env", "environment"],
  ["--base-url", "baseUrl"],
  ["--api-url", "apiUrl"],
  ["--admin-url", "adminUrl"],
  ["--expected-sha", "expectedSha"],
]);

/** Aceita `--flag valor` e `--flag=valor`; qualquer outra coisa reprova. */
export function parseSmokeArguments(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    const raw = String(argv[index]);
    const separator = raw.indexOf("=");
    const flag = separator === -1 ? raw : raw.slice(0, separator);
    const key = KNOWN_FLAGS.get(flag);
    if (!key) {
      throw new SmokeUsageError(
        `argumento desconhecido ${JSON.stringify(raw)}. ${SMOKE_USAGE}`,
      );
    }
    let value;
    if (separator !== -1) {
      value = raw.slice(separator + 1);
    } else {
      index += 1;
      value = argv[index];
    }
    if (value === undefined || value === "" || String(value).startsWith("--")) {
      throw new SmokeUsageError(`faltou o valor de ${flag}. ${SMOKE_USAGE}`);
    }
    if (values[key] !== undefined) {
      throw new SmokeUsageError(`${flag} informado mais de uma vez.`);
    }
    values[key] = String(value);
  }

  if (values.environment !== "staging" && values.environment !== "production") {
    throw new SmokeUsageError(
      `--env deve ser exatamente staging ou production; recebido ${JSON.stringify(values.environment ?? null)}. ${SMOKE_USAGE}`,
    );
  }
  if (!values.baseUrl) {
    throw new SmokeUsageError(
      "--base-url e obrigatorio: sem a URL publica da vitrine nao existe smoke. " +
        "Nada foi pulado — a execucao FALHOU (fail-closed). " +
        SMOKE_USAGE,
    );
  }
  values.baseUrl = normalizeUrl(values.baseUrl, "--base-url");
  values.apiUrl = values.apiUrl
    ? normalizeUrl(values.apiUrl, "--api-url")
    : null;
  values.adminUrl = values.adminUrl
    ? normalizeUrl(values.adminUrl, "--admin-url")
    : null;
  if (
    values.expectedSha !== undefined &&
    !FULL_SHA.test(values.expectedSha)
  ) {
    throw new SmokeUsageError(
      "--expected-sha deve ser um SHA completo de 40 hex minusculos.",
    );
  }
  values.expectedSha = values.expectedSha ?? null;
  return values;
}

function normalizeUrl(value, flag) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new SmokeUsageError(`${flag} nao e uma URL valida: ${value}`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new SmokeUsageError(`${flag} deve usar http(s); recebido ${value}`);
  }
  if (url.username || url.password) {
    throw new SmokeUsageError(
      `${flag} nao pode conter credenciais embutidas na URL.`,
    );
  }
  if (url.search || url.hash) {
    throw new SmokeUsageError(
      `${flag} deve ser apenas a origem (sem query/fragmento).`,
    );
  }
  return url.toString().replace(/\/+$/u, "");
}

/**
 * Executa as sondas e devolve o relatorio completo, incluindo o bloco `smoke`
 * de seis superficies no formato do ensaio REL-01. `fetcher` e injetado para
 * teste; o CLI passa `fetch` com timeout.
 */
export async function runReleaseSmoke({
  environment,
  baseUrl,
  apiUrl = null,
  adminUrl = null,
  expectedSha,
  metricsToken = null,
  fetcher,
  now = () => new Date(),
}) {
  if (!FULL_SHA.test(String(expectedSha ?? ""))) {
    throw new SmokeUsageError(
      "SHA esperado ausente ou invalido: informe --expected-sha=<40 hex> ou execute do checkout do candidato.",
    );
  }
  if (typeof fetcher !== "function") {
    throw new TypeError("fetcher e obrigatorio");
  }
  if (apiUrl && !String(metricsToken ?? "").trim()) {
    throw new SmokeUsageError(
      "--api-url exige o token de observabilidade na variavel de ambiente " +
        "RELEASE_SMOKE_METRICS_TOKEN (ou METRICS_TOKEN): /health/version e fechado por Bearer. " +
        "Sem token a identidade da API nao pode ser aferida — fail-closed.",
    );
  }

  const startedAt = now().toISOString();
  const stamp = startedAt.replace(/[-:.]/gu, "");
  const probes = {};

  probes.menu = await probeStorefront({ fetcher, baseUrl, expectedSha, now });
  probes.api = apiUrl
    ? await probeApi({ fetcher, apiUrl, expectedSha, metricsToken, now })
    : notProbed(
        "sem --api-url; a identidade da API NAO foi aferida nesta execucao",
      );
  probes.admin = adminUrl
    ? await probeFrontendHealthz({
        fetcher,
        url: adminUrl,
        expectedService: "restaurant-os-web",
        expectedSha,
        now,
      })
    : notProbed(
        "sem --admin-url; o /healthz do admin NAO foi aferido nesta execucao",
      );
  probes.fleet = notProbed(
    "superficie do /health/fleet no ensaio REL-01; fora do escopo deste runner",
  );
  probes.synthetic = notProbed(
    "coberta pelo servico synthetic-monitor; este runner nao inventa pedido sintetico",
  );
  probes.browser = notProbed(
    "coberta pelos gates de navegador (check:web:quality / check:menu:browser)",
  );

  const smoke = {};
  for (const surface of RELEASE_SMOKE_SURFACES) {
    const probe = probes[surface];
    smoke[surface] =
      probe.status === "NOT_PROBED"
        ? { result: "PENDING", observedAt: null, evidenceRef: null }
        : {
            result: probe.status,
            observedAt: probe.observedAt,
            evidenceRef: `smoke-${environment}-${surface}-${stamp}`,
          };
  }

  const probed = Object.entries(probes).filter(
    ([, probe]) => probe.status !== "NOT_PROBED",
  );
  const failures = probed
    .filter(([, probe]) => probe.status !== "PASS")
    .map(([surface, probe]) => ({ surface, failure: probe.failure }));
  const result = failures.length === 0 ? "PASS" : "FAIL";

  return {
    schemaVersion: 1,
    gate: "release-smoke",
    environment,
    expectedSha,
    baseUrl,
    apiUrl,
    adminUrl,
    startedAt,
    finishedAt: now().toISOString(),
    result,
    smoke,
    probes,
    failures,
    unverifiedSurfaces: Object.entries(probes)
      .filter(([, probe]) => probe.status === "NOT_PROBED")
      .map(([surface, probe]) => ({ surface, reason: probe.reason })),
  };
}

function notProbed(reason) {
  return { status: "NOT_PROBED", observedAt: null, reason };
}

async function probeStorefront({ fetcher, baseUrl, expectedSha, now }) {
  const healthz = await fetchVersionManifest({
    fetcher,
    url: `${baseUrl}/healthz`,
    expectedService: "restaurant-os-menu",
    expectedSha,
  });
  const checks = { healthz };
  let failure = healthz.problem;
  if (!failure) {
    const marker = await fetchIdentityMarker({
      fetcher,
      url: `${baseUrl}/`,
      expectedSha,
    });
    checks.identityMarker = marker;
    failure = marker.problem;
  }
  return {
    status: failure ? "FAIL" : "PASS",
    observedAt: now().toISOString(),
    checks,
    failure,
  };
}

async function probeFrontendHealthz({
  fetcher,
  url,
  expectedService,
  expectedSha,
  now,
}) {
  const healthz = await fetchVersionManifest({
    fetcher,
    url: `${url}/healthz`,
    expectedService,
    expectedSha,
  });
  return {
    status: healthz.problem ? "FAIL" : "PASS",
    observedAt: now().toISOString(),
    checks: { healthz },
    failure: healthz.problem,
  };
}

async function probeApi({ fetcher, apiUrl, expectedSha, metricsToken, now }) {
  const url = `${apiUrl}/api/health/version`;
  let outcome;
  try {
    const response = await fetcher(url, {
      headers: {
        accept: "application/json",
        authorization: `Bearer ${metricsToken}`,
      },
    });
    if (response.status !== 200) {
      outcome = {
        problem: `GET /api/health/version respondeu ${response.status}`,
      };
    } else {
      const body = await response.json();
      if (body?.service !== "restaurant-os-api") {
        outcome = {
          problem: `service servido ${JSON.stringify(body?.service ?? null)} nao e restaurant-os-api`,
        };
      } else if (body?.commit !== expectedSha) {
        outcome = {
          servedCommit: body?.commit ?? null,
          problem: `commit servido ${JSON.stringify(body?.commit ?? null)} diverge do esperado ${expectedSha}`,
        };
      } else {
        outcome = {
          servedCommit: body.commit,
          migrationHead: body.migrationHead ?? null,
          problem: null,
        };
      }
    }
  } catch (error) {
    outcome = { problem: `falha de rede em /api/health/version: ${errorName(error)}` };
  }
  return {
    status: outcome.problem ? "FAIL" : "PASS",
    observedAt: now().toISOString(),
    checks: { version: outcome },
    failure: outcome.problem,
  };
}

async function fetchVersionManifest({
  fetcher,
  url,
  expectedService,
  expectedSha,
}) {
  try {
    const response = await fetcher(url, {
      headers: { accept: "application/json" },
    });
    if (response.status !== 200) {
      return { problem: `GET /healthz respondeu ${response.status}` };
    }
    const body = await response.json();
    if (body?.service !== expectedService) {
      return {
        problem: `service servido ${JSON.stringify(body?.service ?? null)} nao e ${expectedService}`,
      };
    }
    if (body?.commit !== expectedSha) {
      return {
        servedCommit: body?.commit ?? null,
        problem: `commit servido ${JSON.stringify(body?.commit ?? null)} diverge do esperado ${expectedSha}`,
      };
    }
    return { servedCommit: body.commit, problem: null };
  } catch (error) {
    return { problem: `falha de rede em /healthz: ${errorName(error)}` };
  }
}

async function fetchIdentityMarker({ fetcher, url, expectedSha }) {
  try {
    const response = await fetcher(url, { headers: { accept: "text/html" } });
    if (response.status !== 200) {
      return { problem: `GET da vitrine respondeu ${response.status}` };
    }
    const html = await response.text();
    const marker = `<meta name="app-commit" content="${expectedSha}"`;
    if (!String(html).includes(marker)) {
      const served =
        String(html).match(
          /<meta name="app-commit" content="([0-9a-f]{40})"/u,
        )?.[1] ?? null;
      return {
        servedCommit: served,
        problem: served
          ? `marcador app-commit servido ${served} diverge do esperado ${expectedSha}`
          : "HTML da vitrine sem o marcador de identidade app-commit",
      };
    }
    return { servedCommit: expectedSha, problem: null };
  } catch (error) {
    return { problem: `falha de rede na vitrine: ${errorName(error)}` };
  }
}

/** Nunca serializa a mensagem crua do erro de rede: só o nome/codigo. */
function errorName(error) {
  return String(error?.code ?? error?.name ?? "erro desconhecido");
}
