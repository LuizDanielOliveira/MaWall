#!/usr/bin/env node
/**
 * `pnpm release:rollback-check` — a estrutura local do rollback e coerente?
 *
 * Le o candidato v2, o inventario Railway e o perfil FULL versionados. Nao
 * consulta nem altera Railway; o julgamento usa somente evidence persistida.
 */

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

import {
  CANDIDATE_MANIFEST_REPO_PATH,
  FULL_CAPABILITY_SANDBOX_REPO_PATH,
  RAILWAY_INVENTORY_REPO_PATH,
  createGitRunner,
  parseStrictJsonBytes,
} from "./lib/release-runner.mjs";
import { assessRollbackReadiness } from "./lib/release-rollback-check.mjs";
import { loadScopeContextFromTree } from "./lib/release-scope.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = resolve(projectRoot, "..");

if (process.argv.length > 2) {
  console.error(
    "[release:rollback-check] ERRO: este comando nao aceita argumentos; ele julga os artefatos REL-00 versionados contra o HEAD atual.",
  );
  process.exit(2);
}

let manifest;
let inventory;
let inventoryText;
let sandboxProfile;
const git = createGitRunner({ cwd: repositoryRoot });
try {
  for (const path of [
    CANDIDATE_MANIFEST_REPO_PATH,
    RAILWAY_INVENTORY_REPO_PATH,
    FULL_CAPABILITY_SANDBOX_REPO_PATH,
  ]) {
    await git(["ls-files", "--error-unmatch", "--", path]);
  }
  const headShaForArtifacts = (await git(["rev-parse", "HEAD"])).trim();
  const manifestBytes = await git.bytes([
    "show",
    `${headShaForArtifacts}:${CANDIDATE_MANIFEST_REPO_PATH}`,
  ]);
  inventoryText = await git.bytes([
    "show",
    `${headShaForArtifacts}:${RAILWAY_INVENTORY_REPO_PATH}`,
  ]);
  const sandboxProfileBytes = await git.bytes([
    "show",
    `${headShaForArtifacts}:${FULL_CAPABILITY_SANDBOX_REPO_PATH}`,
  ]);
  manifest = parseStrictJsonBytes(manifestBytes, "candidateManifest");
  inventory = parseStrictJsonBytes(inventoryText, "railwayInventory");
  sandboxProfile = parseStrictJsonBytes(
    sandboxProfileBytes,
    "fullCapabilitySandbox",
  );
} catch (error) {
  console.error(
    `[release:rollback-check] ERRO: artefato REL-00 ausente ou invalido (${error?.code ?? "parse"}).`,
  );
  process.exit(2);
}

let headSha = null;
try {
  headSha = (await git(["rev-parse", "HEAD"])).trim();
} catch {
  // assessRollbackReadiness reprova headSha null com mensagem propria.
}

// O mesmo contexto de escopo que o preflight usa para derivar os bloqueios
// (sem `docs/releases/release-scope-w1.json` no HEAD, regra antiga).
const scopeContext = headSha
  ? await loadScopeContextFromTree({
      git,
      candidateSha: headSha,
      manifest,
      inventory,
    })
  : null;

const assessment = await assessRollbackReadiness(manifest, inventory, {
  headSha,
  inventoryText,
  sandboxProfile,
  scopeContext,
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
    `[release:rollback-check] ${entry.service}: ${entry.deploymentId} @ ${entry.gitSha} e ancestral do HEAD`,
  );
}
for (const service of assessment.retainedServices) {
  console.log(`[release:rollback-check] ${service}: RETAIN sem deployment Git`);
}
for (const problem of assessment.problems) {
  console.error(`[release:rollback-check] problema: ${problem}`);
}

if (assessment.result === "ROLLBACK_STRUCTURE_VALID") {
  console.error(
    `[release:rollback-check] NO_GO: ROLLBACK_STRUCTURE_VALID para ${assessment.readyServices.length} alvos e ${assessment.retainedServices.length} servico retido, mas externalEvidenceAttestation=${assessment.externalEvidenceAttestation}; receipt Railway autenticado/fresco e prova de execucao ainda sao obrigatorios.`,
  );
  process.exitCode = 1;
} else {
  console.error(
    `[release:rollback-check] NO_GO: inventory=${assessment.inventoryState}; ready=${assessment.readyServices.length}; build-only=${assessment.buildOnlyServices.length}; absent=${assessment.absentServices.length}; retained=${assessment.retainedServices.length}; problems=${assessment.problems.length}.`,
  );
  process.exitCode = 1;
}
