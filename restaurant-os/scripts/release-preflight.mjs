#!/usr/bin/env node
/**
 * `pnpm release:preflight` — pre-condicoes do candidato REL-00 em segundos.
 *
 * Roda SOMENTE as fases de pre-condicao ja existentes no `release:verify`
 * (identidade candidato/branch/SHA, toolchain exato, worktree limpa, manifesto
 * versionado, policy de migracao destrutiva e Program Truth), reutilizando as
 * mesmas implementacoes de `scripts/lib/`. Nao substitui o `release:verify`:
 * um PASS aqui autoriza apenas GASTAR o tempo da bateria completa.
 *
 * Evidence: artifacts/release/<sha>/preflight-evidence.json, incluindo a
 * versao do cliente PostgreSQL (`pg_dump --version`) quando disponivel —
 * ausencia vira campo null com motivo, nunca erro.
 */

import { readFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

import { writeJsonAtomic } from "./lib/release-candidate.mjs";
import { executeReleasePreflight } from "./lib/release-preflight.mjs";
import {
  candidateMigrationFiles,
  createGitRunner,
  pgClientVersion,
  pnpmVersion,
  runCaptured,
  verifyVersionedCandidateManifest,
} from "./lib/release-runner.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = resolve(projectRoot, "..");

const candidateSha = flagValue("--candidate-sha");
const candidateBranch = flagValue("--candidate-branch");

if (!/^[0-9a-f]{40}$/u.test(String(candidateSha ?? ""))) {
  console.error(
    "[release:preflight] ERRO: informe --candidate-sha=<SHA completo de 40 hex>. " +
      "Sem identidade valida nao existe diretorio de evidencia confiavel.",
  );
  process.exit(2);
}
if (!String(candidateBranch ?? "").trim()) {
  console.error(
    "[release:preflight] ERRO: informe --candidate-branch=<branch exata>.",
  );
  process.exit(2);
}

const git = createGitRunner({ cwd: repositoryRoot });
const evidencePath = resolve(
  projectRoot,
  "artifacts",
  "release",
  candidateSha,
  "preflight-evidence.json",
);

const evidence = await executeReleasePreflight({
  candidateSha,
  candidateBranch,
  deps: {
    git,
    pnpmVersion: () => pnpmVersion({ cwd: projectRoot }),
    packageJson: JSON.parse(
      await readFile(resolve(projectRoot, "package.json"), "utf8"),
    ),
    verifyManifest: () =>
      verifyVersionedCandidateManifest({
        candidateSha,
        candidateBranch,
        git,
        projectRoot,
      }),
    migrationFiles: ({ baseSha, headSha }) =>
      candidateMigrationFiles({ baseSha, headSha, git }),
    runProgramTruth: async () => {
      const result = await runCaptured(
        process.execPath,
        ["scripts/check-program-truth.mjs"],
        { cwd: projectRoot },
      );
      if (result.stdout.trim()) console.log(result.stdout.trimEnd());
      if (result.stderr.trim()) console.error(result.stderr.trimEnd());
      return { code: result.code, stderr: result.stderr.slice(-400) };
    },
    pgClient: pgClientVersion,
  },
});

await writeJsonAtomic(evidencePath, evidence);

const evidenceRef = relative(projectRoot, evidencePath).replaceAll("\\", "/");
for (const phase of evidence.phases) {
  const marker = phase.status === "PASS" ? "PASS " : "FALHA";
  console.log(`[release:preflight] ${marker} ${phase.name}`);
  if (phase.failure) console.error(`  motivo: ${phase.failure}`);
}
const postgresClient = evidence.runner.postgresClient;
console.log(
  postgresClient.version
    ? `[release:preflight] cliente PostgreSQL: ${postgresClient.tool} ${postgresClient.version}`
    : `[release:preflight] cliente PostgreSQL: nao registrado (${postgresClient.reason})`,
);
console.log("");
if (evidence.result === "PASS") {
  console.log(
    `[release:preflight] LOCAL_PASS para ${candidateBranch}@${candidateSha}`,
  );
  console.log(`[release:preflight] evidence: ${evidenceRef}`);
  console.log(
    `[release:preflight] promotion=${evidence.promotion.decision}; blockers=${evidence.promotion.blockerCodes.length}; a bateria completa continua sendo pnpm release:verify.`,
  );
} else {
  console.error(
    `[release:preflight] NO_GO em ${evidence.failedPhase} para ${candidateBranch}@${candidateSha}`,
  );
  console.error(`[release:preflight] evidence: ${evidenceRef}`);
  process.exitCode = 1;
}

function flagValue(flag) {
  const argument = process.argv
    .slice(2)
    .find((entry) => entry.startsWith(`${flag}=`));
  return argument ? argument.slice(flag.length + 1) : undefined;
}
