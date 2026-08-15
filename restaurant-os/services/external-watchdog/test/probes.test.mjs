import assert from "node:assert/strict";
import test from "node:test";

import { readWatchdogConfig } from "../src/config.mjs";
import { renderAlertMessage } from "../src/message.mjs";
import { runDueProbes } from "../src/probes.mjs";
import {
  NOW,
  enabledEnvironment,
  healthyFetcher,
  seedBackup,
} from "./helpers.mjs";

const HEALTH_CHECKS = ["api-live", "api-ready", "api-fleet", "api-version"];

test("a sonda de API respeita o prefixo global que a API real aplica", async () => {
  // Em producao a API responde em `/api/health/*` e devolve 404 na raiz. Sem o
  // prefixo, as quatro sondas de API mentiam "sistema fora do ar" com o sistema
  // de pe — e, depois da correcao da entrega, essa mentira chegaria como SEV1
  // no celular do dono.
  const environment = enabledEnvironment({
    API_PATH_PREFIX: "/api",
    MENU_STATUS_URL:
      "https://api.example.invalid/api/public/v1/s/sandbox/status",
  });
  seedBackup(environment.BACKUPS);
  const calls = [];
  const inner = healthyFetcher();
  // Fiel a producao: a saude so existe atras do prefixo; fora dele a API
  // responde o 404 do roteador ("Cannot GET /health/live").
  const fetcher = async (url, init) => {
    const target = String(url);
    calls.push({ url: target, init });
    if (!target.includes("/health/")) return inner(target, init);
    return target.includes("/api/health/")
      ? inner(target.replace("/api/health/", "/health/"), init)
      : Response.json({ message: "Cannot GET" }, { status: 404 });
  };
  const results = await runDueProbes(readWatchdogConfig(environment), {
    now: NOW,
    force: true,
    fetcher,
  });

  for (const check of HEALTH_CHECKS) {
    assert.equal(
      results.find((result) => result.check === check).ok,
      true,
      `${check} deveria passar com o prefixo`,
    );
  }
  assert.equal(
    calls.some(({ url }) => /invalid\/health\//u.test(url)),
    false,
  );
  assert.equal(
    calls.filter(({ url }) => url.includes("/api/health/")).length,
    4,
  );
});

test("sem o prefixo configurado a sonda continua consultando a raiz", async () => {
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  assert.equal(readWatchdogConfig(environment).apiPathPrefix, "");
  const calls = [];
  await runDueProbes(readWatchdogConfig(environment), {
    now: NOW,
    force: true,
    fetcher: healthyFetcher({ calls }),
  });
  assert.equal(
    calls.filter(({ url }) => /invalid\/health\//u.test(url)).length,
    4,
  );
});

test("um prefixo fora do formato reprova a configuracao inteira", () => {
  for (const invalid of ["api", "/api/", "/api/health", "/API", "/a b"]) {
    assert.throws(
      () => readWatchdogConfig(enabledEnvironment({ API_PATH_PREFIX: invalid })),
      { code: "API_PATH_PREFIX_INVALID" },
      `aceitou ${invalid}`,
    );
  }
  assert.equal(
    readWatchdogConfig(enabledEnvironment({ API_PATH_PREFIX: "/" }))
      .apiPathPrefix,
    "",
  );
});

test("404 em rota de saude acusa endereco errado, nao restaurante parado", async () => {
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  const results = await runDueProbes(readWatchdogConfig(environment), {
    now: NOW,
    force: true,
    fetcher: healthyFetcher({
      override(url) {
        return url.endsWith("/health/ready")
          ? Response.json({ message: "Cannot GET" }, { status: 404 })
          : undefined;
      },
    }),
  });
  assert.equal(
    results.find(({ check }) => check === "api-ready").code,
    "HTTP_ROUTE_NOT_FOUND",
  );

  // E a mensagem que sai disso nao pode dizer que o sistema caiu.
  const message = renderAlertMessage({
    severity: "SEV1",
    environment: "production",
    check: "api-ready",
    observedAt: NOW.toISOString(),
    releaseSha: null,
    code: "HTTP_ROUTE_NOT_FOUND",
    firstFailureAt: NOW.toISOString(),
    consecutiveFailures: 2,
    runbook: "observability-watchdog",
  });
  assert.match(message, /endereço que não existe/u);
  assert.match(message, /configuração do vigia/u);
  assert.doesNotMatch(message, /saiu do ar/u);
});

test("o jitter do Cron nao pode transformar 5 minutos em 10", async () => {
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  const config = readWatchdogConfig(environment);
  const fetcher = healthyFetcher();

  await runDueProbes(config, { now: NOW, fetcher, force: true });

  // Um milissegundo antes da marca: exatamente o que producao registrou
  // (schedule 21:50:44.533 contra o tick de 21:55:44.532).
  const jittered = new Date(NOW.getTime() + 5 * 60 * 1_000 - 1);
  const due = await runDueProbes(config, { now: jittered, fetcher });
  assert.deepEqual(due.map(({ check }) => check), HEALTH_CHECKS);
});
