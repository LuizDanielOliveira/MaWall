#!/usr/bin/env node
/**
 * `pnpm release:smoke --env staging|production --base-url <url> [--api-url <url>]`
 *
 * Smoke real de identidade/disponibilidade pos-deploy (§25.2). Ver
 * scripts/lib/release-smoke.mjs para o contrato exato do que e (e do que NAO
 * e) aferido. O bloco `smoke` emitido segue o formato validado pelo ensaio
 * REL-01 (release-rehearsal.mjs); superficies fora do escopo saem PENDING.
 *
 * SHA esperado: `--expected-sha` explicito ou, na ausencia, o HEAD do
 * checkout atual — a origem usada fica registrada no evidence.
 * Token: /health/version exige Bearer; forneca RELEASE_SMOKE_METRICS_TOKEN
 * (ou METRICS_TOKEN) no ambiente. O valor nunca e impresso nem persistido.
 */

import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

import { writeJsonAtomic } from "./lib/release-candidate.mjs";
import { createGitRunner } from "./lib/release-runner.mjs";
import {
  SMOKE_USAGE,
  SmokeUsageError,
  parseSmokeArguments,
  runReleaseSmoke,
} from "./lib/release-smoke.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = resolve(projectRoot, "..");

let parsed;
try {
  parsed = parseSmokeArguments(process.argv.slice(2));
} catch (error) {
  if (error instanceof SmokeUsageError) {
    console.error(`[release:smoke] ERRO: ${error.message}`);
    process.exit(2);
  }
  throw error;
}

let expectedSha = parsed.expectedSha;
let expectedShaSource = "flag --expected-sha";
if (!expectedSha) {
  try {
    const git = createGitRunner({ cwd: repositoryRoot });
    expectedSha = (await git(["rev-parse", "HEAD"])).trim();
    expectedShaSource = "git rev-parse HEAD do checkout atual";
  } catch {
    console.error(
      "[release:smoke] ERRO: sem --expected-sha e sem git para resolver o HEAD. " +
        `Informe o SHA esperado explicitamente. ${SMOKE_USAGE}`,
    );
    process.exit(2);
  }
}

const metricsToken =
  process.env.RELEASE_SMOKE_METRICS_TOKEN ?? process.env.METRICS_TOKEN ?? null;

let report;
try {
  report = await runReleaseSmoke({
    environment: parsed.environment,
    baseUrl: parsed.baseUrl,
    apiUrl: parsed.apiUrl,
    adminUrl: parsed.adminUrl,
    expectedSha,
    metricsToken,
    fetcher: (url, options = {}) =>
      fetch(url, {
        ...options,
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      }),
  });
} catch (error) {
  if (error instanceof SmokeUsageError) {
    console.error(`[release:smoke] ERRO: ${error.message}`);
    process.exit(2);
  }
  throw error;
}

report.expectedShaSource = expectedShaSource;

const stamp = report.startedAt.replace(/[-:.]/gu, "");
const evidencePath = resolve(
  projectRoot,
  "artifacts",
  "release",
  "smoke",
  `smoke-${report.environment}-${stamp}.json`,
);
await writeJsonAtomic(evidencePath, report);

console.log(
  `[release:smoke] ambiente=${report.environment} shaEsperado=${expectedSha} (${expectedShaSource})`,
);
for (const [surface, entry] of Object.entries(report.smoke)) {
  if (entry.result === "PENDING") {
    const reason = report.unverifiedSurfaces.find(
      (item) => item.surface === surface,
    )?.reason;
    console.log(`[release:smoke] NAO AFERIDO ${surface}: ${reason}`);
  } else {
    console.log(`[release:smoke] ${entry.result} ${surface}`);
  }
}
for (const failure of report.failures) {
  console.error(
    `[release:smoke]   falha em ${failure.surface}: ${failure.failure}`,
  );
}
console.log(
  `[release:smoke] evidence: ${relative(projectRoot, evidencePath).replaceAll("\\", "/")}`,
);
if (report.result === "PASS") {
  console.log(
    "[release:smoke] PASS nas superficies aferidas; superficies PENDING continuam devidas aos seus instrumentos.",
  );
} else {
  console.error("[release:smoke] FAIL: identidade/disponibilidade divergente.");
  process.exitCode = 1;
}
