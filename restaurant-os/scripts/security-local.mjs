#!/usr/bin/env node
/**
 * Faixas de seguranca locais — `pnpm security:local`.
 *
 * Roda, fora do GitHub, o que o job obrigatorio `Portable Semgrep SAST` do
 * `.github/workflows/security.yml` rodava (ver `scripts/lib/security-local.mjs`):
 * Semgrep com as regras versionadas (imagem fixada por digest, sem rede),
 * varredura de segredo do intervalo base..HEAD (TruffleHog fixado por digest),
 * `pnpm audit --audit-level=moderate` quando o diff toca dependencia e
 * Program Truth quando o diff toca `docs/program/`. `pnpm gate:attest` ja
 * executa estas mesmas faixas; este comando serve para rodar so a parte de
 * seguranca, mais cedo, sem as 53 etapas.
 *
 *   pnpm security:local                       # faixas exigidas pelo diff
 *   pnpm security:local -- --base=<rev>       # base (padrao origin/main)
 *   pnpm security:local -- --todas            # todas as faixas executaveis
 *
 * Exige Docker para Semgrep e TruffleHog; sem ele a faixa sai INDISPONIVEL (e
 * o comando sai 1), nunca PASS. CodeQL sai sempre SEM_EQUIVALENTE_LOCAL.
 * Saida 0 = toda faixa exigida PASS; 1 = alguma nao; 2 = uso invalido.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  compactTimestamp,
  createGitRunner,
  firstParent,
  planWithGateLocal,
  requiredLanesForPlan,
  resolveCommit,
} from "./lib/gate-attestation.mjs";
import {
  createEvidenceLog,
  createStreamingExec,
  runSecurityLanes,
} from "./lib/security-local.mjs";

const PLANNER_SCRIPT = fileURLToPath(
  new URL("./gate-local.mjs", import.meta.url),
);

function isDirectInvocation() {
  return (
    process.argv[1] !== undefined &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  );
}

if (isDirectInvocation()) {
  const args = process.argv.slice(2).filter((argument) => argument !== "--");
  if (
    args.some(
      (argument) => argument !== "--todas" && !argument.startsWith("--base="),
    )
  ) {
    console.error("uso: pnpm security:local [--base=<rev>] [--todas]");
    process.exit(2);
  }
  const git = createGitRunner({ cwd: process.cwd() });
  const repoRoot = resolve(git.text(["rev-parse", "--show-toplevel"]));
  const projectRoot = join(repoRoot, "restaurant-os");
  const head = resolveCommit(git, "HEAD");
  const baseRef =
    args.find((argument) => argument.startsWith("--base="))?.slice(7) ??
    "origin/main";
  let base = git.tryText(["merge-base", head, baseRef]);
  if (base === head) base = firstParent(git, head);
  if (!base) {
    console.error(
      `[security:local] sem merge-base com ${baseRef}; rode \`git fetch origin main\` ou passe --base=<rev>.`,
    );
    process.exit(2);
  }
  const plan = planWithGateLocal({
    plannerScript: PLANNER_SCRIPT,
    cwd: projectRoot,
    base,
    head,
  });
  const required = args.includes("--todas")
    ? {
        programTruth: true,
        semgrep: true,
        dependencyAudit: true,
        secretScan: true,
        codeql: false,
      }
    : requiredLanesForPlan(plan);

  const stamp = compactTimestamp(new Date().toISOString());
  const outputDir = join(projectRoot, "artifacts", "security-local", head);
  mkdirSync(outputDir, { recursive: true });
  const log = createEvidenceLog(join(outputDir, `${stamp}.log`));
  const exec = createStreamingExec({ log, echo: true });
  const lanes = await runSecurityLanes({
    repoRoot,
    projectRoot,
    base,
    head,
    required,
    exec,
    git,
  });
  const logSummary = log.close();

  const failing = Object.entries(lanes).filter(
    ([, lane]) => lane.required && lane.status !== "PASS",
  );
  const summary = {
    head,
    base,
    plan,
    lanes,
    log: { ...logSummary, path: relative(repoRoot, log.path) },
  };
  writeFileSync(
    join(outputDir, `${stamp}.json`),
    `${JSON.stringify(summary, null, 2)}\n`,
    "utf8",
  );

  console.log("");
  for (const [name, lane] of Object.entries(lanes)) {
    console.log(
      `[security:local] ${name.padEnd(16)} ${lane.status.padEnd(22)} ${lane.detail ?? ""}`,
    );
  }
  console.log(
    `[security:local] resumo: ${relative(process.cwd(), join(outputDir, `${stamp}.json`))}`,
  );
  process.exit(failing.length === 0 ? 0 : 1);
}
