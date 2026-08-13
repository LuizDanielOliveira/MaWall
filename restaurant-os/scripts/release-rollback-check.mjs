#!/usr/bin/env node
/**
 * `pnpm release:rollback-check` — o rollback congelado e executavel AGORA?
 *
 * Julga docs/releases/rel-00-beta-candidate.json: estrutura congelada, alvos
 * Git reais e ancestrais do HEAD, e deployment IDs. Inventario externo
 * pendente (deploymentId=null + EXTERNAL_INVENTORY_PENDING) e um estado
 * LEGITIMO do snapshot versionado — e ainda assim NO_GO deste comando, com a
 * lista nominal dos servicos pendentes. Ver scripts/lib/release-rollback-check.mjs.
 */

import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

import { createGitRunner } from "./lib/release-runner.mjs";
import { assessRollbackReadiness } from "./lib/release-rollback-check.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = resolve(projectRoot, "..");
const manifestPath = resolve(
  projectRoot,
  "docs",
  "releases",
  "rel-00-beta-candidate.json",
);

if (process.argv.length > 2) {
  console.error(
    "[release:rollback-check] ERRO: este comando nao aceita argumentos; ele julga sempre docs/releases/rel-00-beta-candidate.json contra o HEAD atual.",
  );
  process.exit(2);
}

let manifest;
try {
  manifest = JSON.parse(await readFile(manifestPath, "utf8"));
} catch (error) {
  console.error(
    `[release:rollback-check] ERRO: nao foi possivel ler o candidato congelado docs/releases/rel-00-beta-candidate.json (${error?.code ?? "parse"}).`,
  );
  process.exit(2);
}

const git = createGitRunner({ cwd: repositoryRoot });
let headSha = null;
try {
  headSha = (await git(["rev-parse", "HEAD"])).trim();
} catch {
  // assessRollbackReadiness reprova headSha null com mensagem propria.
}

const assessment = await assessRollbackReadiness(manifest, {
  headSha,
  commitExists: async (sha) =>
    (await git.exitCode(["cat-file", "-e", `${sha}^{commit}`])) === 0,
  isAncestor: async (ancestor, descendant) =>
    (await git.exitCode([
      "merge-base",
      "--is-ancestor",
      ancestor,
      descendant,
    ])) === 0,
});

for (const entry of assessment.ancestry) {
  console.log(
    `[release:rollback-check] alvo ${entry.gitSha} ancestral do HEAD (servicos: ${entry.services.join(", ")})`,
  );
}
for (const service of assessment.readyServices) {
  console.log(
    `[release:rollback-check] ${service}: deploymentId preenchido e valido`,
  );
}
for (const problem of assessment.problems) {
  console.error(`[release:rollback-check] problema: ${problem}`);
}

if (assessment.result === "PASS") {
  console.log(
    `[release:rollback-check] PASS: todos os ${assessment.readyServices.length} servicos tem alvo Git ancestral e deploymentId real.`,
  );
} else if (
  assessment.problems.length === 0 &&
  assessment.pendingServices.length > 0
) {
  console.error(
    `[release:rollback-check] NO_GO: inventario externo pendente (EXTERNAL_INVENTORY_PENDING) para ${assessment.pendingServices.length} servico(s): ${assessment.pendingServices.join(", ")}.`,
  );
  console.error(
    "[release:rollback-check] Preencha os deploymentId reais apos conferencia autenticada no Railway (parede externa); um ID fabricado seria pior que o campo vazio.",
  );
  process.exitCode = 1;
} else {
  console.error(
    `[release:rollback-check] NO_GO: ${assessment.problems.length} problema(s) no candidato congelado.`,
  );
  process.exitCode = 1;
}
