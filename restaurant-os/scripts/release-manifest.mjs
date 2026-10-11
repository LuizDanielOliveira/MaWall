#!/usr/bin/env node

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  candidateTreeSourceProblems,
  canonicalEvidenceDigest,
  localPhaseArtifactProblems,
  releaseRehearsalProblems,
  stagingRollbackAncestryProblems,
} from "./lib/release-rehearsal.mjs";
import {
  createGitRunner,
  parseStrictJsonBytes,
} from "./lib/release-runner.mjs";
import {
  assessRestoreEvidenceArtifacts,
  RestoreEvidenceError,
} from "../services/db-backup/src/restore-evidence.mjs";
import {
  candidateInventoryBindingProblems,
  candidateManifestProblems,
  derivedPromotionBlockerCodes,
  writeJsonAtomic,
} from "./lib/release-candidate.mjs";
import { schemaIdentity } from "./lib/schema-identity.mjs";
import {
  describeScopeContext,
  loadScopeContextFromTree,
} from "./lib/release-scope.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = resolve(projectRoot, "..");

const mode = process.argv[2] ?? "plan";
if (mode === "plan") {
  process.stdout.write(
    `${JSON.stringify({
      status: "EXTERNAL_EXECUTION_REQUIRED",
      template: "docs/releases/rel-01-rehearsal.template.json",
      runbook: "docs/runbooks/rel-01-field-01.md",
      site: "EXCLUDED_BY_USER_SCOPE",
    })}\n`,
  );
} else if (mode === "verify") {
  const reportPath = process.argv[3];
  const localEvidencePath = process.argv[4];
  const candidateManifestPath = process.argv[5];
  const candidateRailwayInventoryPath = process.argv[6];
  const stagingRailwayInventoryPath = process.argv[7];
  const sandboxProfilePath = process.argv[8];
  const restoreReportPath = process.argv[9];
  const restoreBindingPath = process.argv[10];
  if (!reportPath) fail("RELEASE_MANIFEST_PATH_REQUIRED");
  if (!localEvidencePath) fail("REL00_EVIDENCE_PATH_REQUIRED");
  if (!candidateManifestPath) fail("CANDIDATE_MANIFEST_PATH_REQUIRED");
  if (!candidateRailwayInventoryPath) {
    fail("CANDIDATE_RAILWAY_INVENTORY_PATH_REQUIRED");
  }
  if (!stagingRailwayInventoryPath) {
    fail("STAGING_RAILWAY_INVENTORY_PATH_REQUIRED");
  }
  if (!sandboxProfilePath) fail("FULL_SANDBOX_PATH_REQUIRED");
  if (!restoreReportPath) fail("RESTORE_REPORT_PATH_REQUIRED");
  if (!restoreBindingPath) fail("RESTORE_BINDING_PATH_REQUIRED");
  if (process.argv.length > 11) fail("RELEASE_ARGUMENT_COUNT_INVALID");
  const reportSource = await readRequired(reportPath, "releaseManifest");
  const localEvidenceSource = await readRequired(
    localEvidencePath,
    "rel00Evidence",
  );
  const candidateManifestSource = await readRequired(
    candidateManifestPath,
    "candidateManifest",
  );
  const candidateRailwayInventorySource = await readRequired(
    candidateRailwayInventoryPath,
    "candidateRailwayInventory",
  );
  const stagingRailwayInventorySource = await readRequired(
    stagingRailwayInventoryPath,
    "stagingRailwayInventory",
  );
  const sandboxProfileSource = await readRequired(
    sandboxProfilePath,
    "fullCapabilitySandbox",
  );
  const report = requireSchema(
    parse(reportSource, "releaseManifest"),
    2,
    "releaseManifest",
  );
  const restoreEvidence = await readRestoreEvidence(
    restoreReportPath,
    restoreBindingPath,
    report.startedAt,
  );
  const bindings = {
    localEvidence: parse(localEvidenceSource, "rel00Evidence"),
    localEvidenceSource,
    candidateManifest: parse(candidateManifestSource, "candidateManifest"),
    candidateManifestSource,
    candidateRailwayInventory: parse(
      candidateRailwayInventorySource,
      "candidateRailwayInventory",
    ),
    candidateRailwayInventorySource,
    stagingRailwayInventory: parse(
      stagingRailwayInventorySource,
      "stagingRailwayInventory",
    ),
    stagingRailwayInventorySource,
    sandboxProfile: parse(sandboxProfileSource, "fullCapabilitySandbox"),
    sandboxProfileSource,
    restoreEvidence,
  };
  const problems = releaseRehearsalProblems(report, bindings);
  problems.push(
    ...(await localPhaseArtifactProblems(bindings.localEvidence, {
      readArtifact: async (ref) => readFile(resolve(projectRoot, ref)),
    })),
  );
  const git = createGitRunner({ cwd: repositoryRoot });
  problems.push(
    ...(await candidateTreeSourceProblems(report, bindings, {
      readBlob: async (sha, path) => git.bytes(["show", `${sha}:${path}`]),
    })),
  );
  problems.push(
    ...(await stagingRollbackAncestryProblems(report, bindings, {
      commitExists: async (sha) =>
        (await git.exitCode(["cat-file", "-e", `${sha}^{commit}`])) === 0,
      isAncestor: async (ancestor, descendant) =>
        (await git.exitCode([
          "merge-base",
          "--is-ancestor",
          ancestor,
          descendant,
        ])) === 0,
    })),
  );
  if (problems.length > 0) {
    process.stderr.write(`${JSON.stringify({ status: "NO_GO", problems })}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `${JSON.stringify({
        status: "REHEARSAL_STRUCTURE_VALID",
        externalEvidenceAttestation: "UNVERIFIED_OPAQUE_REFERENCES",
        releaseId: report.releaseId,
        candidateSha: report.candidateSha,
        promotionDecision: report.promotion.decision,
        promotionEligible: report.promotion.promotionEligible,
        unresolvedBlockerCodes: report.promotion.unresolvedBlockerCodes,
        localEvidenceSha256: report.evidence.localEvidenceSha256,
        candidateManifestSha256: report.evidence.candidateManifestSha256,
        fullCapabilitySandboxSha256:
          report.evidence.fullCapabilitySandboxSha256,
        candidateRailwayInventorySha256:
          report.evidence.candidateRailwayInventorySha256,
        stagingRailwayInventorySha256:
          report.evidence.stagingRailwayInventorySha256,
        restoreEvidenceStatus: restoreEvidence.assessment.status,
        restoreEvidenceAttestation:
          restoreEvidence.assessment.externalEvidenceAttestation,
        restoreReportSha256: report.backup.restoreReportSha256,
        restoreBindingSha256: report.backup.restoreBindingSha256,
        digest: canonicalEvidenceDigest(report),
      })}\n`,
    );
  }
} else if (mode === "schema-actual") {
  await schemaActualMode(process.argv.slice(3));
} else if (mode === "inventory-binding") {
  await inventoryBindingMode(process.argv.slice(3));
} else {
  fail("RELEASE_MANIFEST_MODE_INVALID");
}

/**
 * `schema-actual` — o bloco `schemaActual` do manifesto beta, calculado pela
 * MESMA funcao que o gate usa para conferi-lo (`schemaIdentity`, na fase
 * `versioned-candidate-manifest` de `release:preflight`/`release:verify`).
 *
 * POR QUE EXISTE (09/10/2026). Ate aqui nao havia gerador: os refreshes
 * anteriores (2cdf05b3, #368) rodaram um script temporario FORA do repositorio
 * com `schemaIdentity` + `writeJsonAtomic`, e o passo so era reproduzivel lendo
 * a mensagem do commit. Sem `--write` o modo so CONFERE (sai 1 quando o bloco
 * esta defasado); com `--write` grava SO `schemaActual` — `betaProfile`,
 * `migrationPolicy`, inventario e `promotion` nunca sao tocados — e recusa
 * gravar se o manifesto resultante nao passar em `candidateManifestProblems`.
 */
async function schemaActualMode(args) {
  const options = { write: false, manifest: null, migrations: null };
  for (const argument of args) {
    if (argument === "--write") options.write = true;
    else if (argument.startsWith("--manifest=")) {
      options.manifest = argument.slice("--manifest=".length);
    } else if (argument.startsWith("--migrations=")) {
      options.migrations = argument.slice("--migrations=".length);
    } else fail("RELEASE_MANIFEST_ARGUMENT_INVALID");
  }
  const manifestPath = resolve(
    projectRoot,
    options.manifest ?? "docs/releases/rel-00-beta-candidate.json",
  );
  const migrationsDirectory = resolve(
    projectRoot,
    options.migrations ?? "services/api/prisma/migrations",
  );
  const manifest = parse(
    await readRequired(manifestPath, "candidateManifest"),
    "candidateManifest",
  );
  const identity = schemaIdentity(migrationsDirectory);
  const schemaActual = {
    source: "candidate-tree",
    migrationHead: identity.migrationHead,
    schemaFingerprint: identity.schemaFingerprint,
    datamodelFingerprint: identity.datamodelFingerprint,
    migrationCount: identity.migrationCount,
  };
  const current =
    JSON.stringify(manifest.schemaActual) === JSON.stringify(schemaActual);
  if (!options.write) {
    process.stdout.write(
      `${JSON.stringify({
        status: current ? "SCHEMA_ACTUAL_CURRENT" : "SCHEMA_ACTUAL_STALE",
        manifest: manifest.schemaActual ?? null,
        candidateTree: schemaActual,
      })}\n`,
    );
    if (!current) process.exitCode = 1;
    return;
  }
  const updated = { ...manifest, schemaActual };
  const problems = candidateManifestProblems(updated);
  if (problems.length > 0) {
    process.stderr.write(
      `${JSON.stringify({ status: "NO_GO", code: "CANDIDATE_MANIFEST_INVALID", problems })}\n`,
    );
    process.exit(1);
  }
  if (!current) await writeJsonAtomic(manifestPath, updated);
  process.stdout.write(
    `${JSON.stringify({
      status: current ? "SCHEMA_ACTUAL_CURRENT" : "SCHEMA_ACTUAL_WRITTEN",
      previous: manifest.schemaActual ?? null,
      schemaActual,
    })}\n`,
  );
}

/**
 * `inventory-binding` — religa `railwayInventoryBinding` (sha256 dos bytes
 * exatos e estado) e `promotion.blockerCodes` ao inventario Railway
 * versionado que o proprio manifesto aponta, pela MESMA regra que o gate
 * confere (`derivedPromotionBlockerCodes` / `candidateInventoryBindingProblems`).
 *
 * POR QUE EXISTE (09/10/2026). Depois de cada captura autenticada o dono
 * precisava recalcular o hash e reescrever a lista de bloqueios a mao — o
 * mesmo passo fora do repositorio que o `schema-actual` fechou. `decision`,
 * `promotionEligible` e `waivers` nunca sao tocados; com `--write`, grava so
 * se o manifesto religado nao tiver NENHUM problema de binding (inventario de
 * catalogo antigo, nomes obrigatorios divergentes etc. continuam NO_GO, com a
 * lista impressa).
 */
async function inventoryBindingMode(args) {
  const options = {
    write: false,
    manifest: null,
    inventory: null,
    sandbox: null,
    candidateSha: null,
  };
  for (const argument of args) {
    if (argument === "--write") options.write = true;
    else if (argument.startsWith("--manifest=")) {
      options.manifest = argument.slice("--manifest=".length);
    } else if (argument.startsWith("--inventory=")) {
      options.inventory = argument.slice("--inventory=".length);
    } else if (argument.startsWith("--sandbox=")) {
      options.sandbox = argument.slice("--sandbox=".length);
    } else if (argument.startsWith("--candidate-sha=")) {
      options.candidateSha = argument.slice("--candidate-sha=".length);
    } else fail("RELEASE_MANIFEST_ARGUMENT_INVALID");
  }
  const manifestPath = resolve(
    projectRoot,
    options.manifest ?? "docs/releases/rel-00-beta-candidate.json",
  );
  const manifest = parse(
    await readRequired(manifestPath, "candidateManifest"),
    "candidateManifest",
  );
  const inventoryPath = options.inventory
    ? resolve(projectRoot, options.inventory)
    : resolve(repositoryRoot, String(manifest.railwayInventoryBinding?.path));
  const inventorySource = await readRequired(
    inventoryPath,
    "candidateRailwayInventory",
  );
  const inventory = parse(inventorySource, "candidateRailwayInventory");
  const sandboxProfile = parse(
    await readRequired(
      resolve(
        projectRoot,
        options.sandbox ?? "docs/releases/full-capability-sandbox.json",
      ),
      "fullCapabilitySandbox",
    ),
    "fullCapabilitySandbox",
  );
  const candidateSha =
    options.candidateSha ??
    (
      await createGitRunner({ cwd: repositoryRoot })(["rev-parse", "HEAD"])
    ).trim();
  if (!/^[0-9a-f]{40}$/u.test(candidateSha)) {
    fail("RELEASE_MANIFEST_CANDIDATE_SHA_INVALID");
  }
  const binding = {
    ...manifest.railwayInventoryBinding,
    sha256: `sha256:${createHash("sha256").update(inventorySource).digest("hex")}`,
    state: inventory?.state ?? null,
  };
  // O escopo, as provas e o source do Program Truth vem da ARVORE do
  // candidato (o mesmo que o preflight le); manifesto e inventario, dos
  // arquivos informados. Prova ainda nao commitada nao conta: commite as
  // provas antes de religar.
  const scopeContext = await loadScopeContextFromTree({
    git: createGitRunner({ cwd: repositoryRoot }),
    candidateSha,
    manifest,
    inventory,
  });
  const blockerCodes = derivedPromotionBlockerCodes({
    manifest,
    inventory,
    sandboxProfile,
    candidateSha,
    scopeContext,
  });
  // `decision` tambem e derivada, e so dos bloqueios: com algum, NO_GO; sem
  // nenhum, PENDING_FINAL_GATES (o GO nunca e escrito aqui — quem o declara e
  // o recibo assinado pelo dono). `promotionEligible` continua false e
  // `waivers` nao e tocado; `candidateManifestProblems` confere os dois.
  const decision = blockerCodes.length > 0 ? "NO_GO" : "PENDING_FINAL_GATES";
  const updated = {
    ...manifest,
    railwayInventoryBinding: binding,
    promotion: { ...manifest.promotion, decision, blockerCodes },
  };
  const problems = [
    ...(scopeContext && scopeContext.problems.length > 0
      ? describeScopeContext(scopeContext)
      : []),
    ...candidateManifestProblems(updated),
    ...candidateInventoryBindingProblems({
      manifest: updated,
      inventory,
      inventoryText: inventorySource,
      sandboxProfile,
      candidateSha,
      scopeContext,
    }),
  ];
  const current =
    JSON.stringify(manifest.railwayInventoryBinding) ===
      JSON.stringify(binding) &&
    JSON.stringify(manifest.promotion?.blockerCodes) ===
      JSON.stringify(blockerCodes) &&
    manifest.promotion?.decision === decision;
  const summary = {
    inventory: relative(repositoryRoot, inventoryPath).replaceAll("\\", "/"),
    candidateSha,
    previous: {
      binding: manifest.railwayInventoryBinding ?? null,
      blockerCodes: manifest.promotion?.blockerCodes ?? null,
    },
    binding,
    blockerCodes,
    decision,
    releaseScope: scopeContext ? describeScopeContext(scopeContext) : null,
    problems,
  };
  if (problems.length > 0) {
    process.stderr.write(
      `${JSON.stringify({ status: "NO_GO", code: "INVENTORY_BINDING_INVALID", ...summary })}\n`,
    );
    process.exit(1);
  }
  if (options.write && !current) await writeJsonAtomic(manifestPath, updated);
  process.stdout.write(
    `${JSON.stringify({
      status: current
        ? "INVENTORY_BINDING_CURRENT"
        : options.write
          ? "INVENTORY_BINDING_WRITTEN"
          : "INVENTORY_BINDING_STALE",
      ...summary,
    })}\n`,
  );
  if (!current && !options.write) process.exitCode = 1;
}

async function readRequired(path, input) {
  try {
    return await readFile(path);
  } catch {
    fail("RELEASE_INPUT_READ_FAILED", { input });
  }
}

function parse(source, input) {
  try {
    return parseStrictJsonBytes(source, input);
  } catch {
    fail("RELEASE_INPUT_JSON_INVALID", { input });
  }
}

function requireSchema(value, schemaVersion, input) {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    value.schemaVersion !== schemaVersion
  ) {
    fail("RELEASE_INPUT_SCHEMA_INVALID", { input });
  }
  return value;
}

async function readRestoreEvidence(reportPath, bindingPath, assessedAt) {
  try {
    return await assessRestoreEvidenceArtifacts({
      reportPath,
      bindingPath,
      now: new Date(assessedAt),
    });
  } catch (error) {
    fail("RELEASE_RESTORE_EVIDENCE_READ_FAILED", {
      input:
        error instanceof RestoreEvidenceError &&
        error.code.startsWith("RESTORE_BINDING")
          ? "restoreBinding"
          : "restoreReport",
      reason:
        error instanceof RestoreEvidenceError
          ? error.code
          : "RESTORE_EVIDENCE_READ_FAILED",
    });
  }
}

function fail(code, details = {}) {
  process.stderr.write(
    `${JSON.stringify({ status: "NO_GO", code, ...details })}\n`,
  );
  process.exit(1);
}
