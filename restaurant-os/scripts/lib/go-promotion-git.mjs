import { execFile as execFileCallback } from "node:child_process";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";

import { candidateManifestProblems } from "./release-candidate.mjs";
import { canonicalSha256 } from "./go-promotion-receipt.mjs";
import { sha256 } from "./go-promotion-sources.mjs";
import { parseStrictJson } from "./strict-json.mjs";

const execFile = promisify(execFileCallback);
const FULL_SHA = /^[0-9a-f]{40}$/u;
const PROGRAM_TRUTH_PATHS = Object.freeze([
  "docs/program/README.md",
  "docs/program/blockers.md",
  "docs/program/current-state.md",
]);
const CANDIDATE_MANIFEST_PATH = "docs/releases/rel-00-beta-candidate.json";
const CI_WORKFLOW_PATH = ".github/workflows/ci.yml";
const SECURITY_WORKFLOW_PATH = ".github/workflows/security.yml";
// 09/09/2026: build e shards Ubuntu 24.04 compartilham um unico bundle
// de Chrome, com checksum e executavel verificados antes dos testes.
// Mesmos jobs, 356 casos, fingerprints, regras e tolerancias; nenhum
// continue-on-error adicionado. Pin dos bytes LF do workflow revisado.
// 14/09/2026: o delta 2996baed acrescenta --include-conditional-public-link
// ao passo online, seu nome e comentario. Jobs, condicoes, limites e provas
// bloqueantes permanecem intactos. Digest dos bytes Git LF em 7cde1af5.
// 14/09/2026: seis pins Node 22.23.1 -> 22.23.2 e tres pins pnpm
// 11.9.0 -> 11.26.0; nenhum outro byte muda no workflow confiavel anterior.
// Digest dos blobs Git LF revisados em 03b0a1c8; criterios inalterados.
// 21/09/2026: contratos web/menu exigem build fresco e recusam skips;
// isolamento da vitrine e platform-console passam a integrar o gate.
// Diff bf062ff5 revisado: jobs, condicoes e budgets mantidos; nenhum
// continue-on-error. Digest do blob Git LF, sem confiar no working tree.
// 24/09/2026: full-quality ganha o passo incondicional dos testes do app
// desktop; o job quality ganha Postgres/Redis de servico (copia exata de
// full-quality), TEST_DATABASE_URL/REDIS_URL e teto 25 -> 40 min, porque
// --required passou a rodar a integracao (tarefa 149); contagem Chromium
// corrigida para 185/370 e o agregador renomeado para "Aggregate exact
// 370-case Chromium evidence", junto de CI_JOB_NAMES (tarefa 107). Nenhum
// passo removido, nenhuma condicao nova, nenhum continue-on-error novo.
// 24/09/2026 (revisao do PR #336): o passo do app desktop passa a rodar
// `pnpm --filter @restaurant-os/desktop --fail-if-no-match test` (filtro sem
// pacote saia 0) e seu comentario muda; nenhum outro byte muda desde d3b41261.
// 29/09/2026: apenas os pins Node 22.23.2 -> 22.23.3 corrigem Undici
// embarcado (6.28.1). Jobs, condicoes e criterios preservados; SHA dos bytes LF.
// 25/10/2026: somente seis pins Node 22.23.3 -> 22.23.4 (release de seguranca).
// Jobs, condicoes e criterios inalterados; digest dos bytes Git LF.
// 16/11/2026 (pronto pelo tempo, ad0cdb54): uma linha so, no env do job
// full-quality, READY_OVERDUE_SCAN_ENABLED: "false" ao lado dos outros
// monitores desligados na suite. Nenhum passo, job, condicao ou criterio
// muda; nenhum continue-on-error. Digest do blob Git LF revisado.
const TRUSTED_CI_WORKFLOW_SHA256 =
  "sha256:6916174c6f09758d023814c47cd60ac266f469b0240e714acdc970463f092c60";
// AUD-01/02 (05/09/2026): o registry usa o parser SARIF testado e deixa de
// prometer equivalencia CodeQL nao implementada. CodeQL e a recusa de jobs
// pulados continuam obrigatorios. Hash dos bytes LF de security.yml.
// 06/09/2026: o pin morto da divida de parser de OperationalDashboard.tsx
// (sha + 15 posicoes que nunca mais bateriam depois do #204) saiu do lane
// Semgrep; qualquer erro de parser volta a reprovar. Criterios de aprovacao e
// trust roots inalterados.
// 06/09/2026 (Dependabot #21/#22/#23 por conteudo): pnpm/action-setup
// v4.3.0 -> v6.0.10 (2 sites) e github/codeql-action v4.36.0 passa a apontar
// para o COMMIT da tag (7211b7c8) em vez do objeto de tag anotada (f52b05f4)
// — mesma versao, mesmas entradas. Criterios de aprovacao inalterados.
// 14/09/2026: cinco pins Node 22.23.1 -> 22.23.2 e dois pins pnpm
// 11.9.0 -> 11.26.0; nenhum outro byte muda no workflow confiavel anterior.
// Digest dos blobs Git LF revisados em 03b0a1c8; criterios inalterados.
// 29/09/2026: apenas os pins Node 22.23.2 -> 22.23.3 corrigem Undici
// embarcado (6.28.1). Jobs, condicoes e criterios preservados; SHA dos bytes LF.
// 25/10/2026: somente cinco pins Node 22.23.3 -> 22.23.4; mesmos criterios.
const TRUSTED_SECURITY_WORKFLOW_SHA256 =
  "sha256:e64a1a734d591dd75e13ddcece180b6d856169798caccfc1bdb0cdb5f7e26993";

export class GoPromotionGitError extends Error {
  constructor(code, problems = []) {
    super(code);
    this.name = "GoPromotionGitError";
    this.code = code;
    this.problems = Object.freeze([...problems]);
  }
}

export async function verifyCheckedOutCandidate(input, dependencies = {}) {
  return verifyCandidate(input, dependencies, { executeCandidateCode: true });
}

export async function verifyCheckedOutCandidateWithoutExecution(
  input,
  dependencies = {},
) {
  return verifyCandidate(input, dependencies, {
    executeCandidateCode: false,
  });
}

async function verifyCandidate(
  {
    candidateSha,
    releaseId,
    programTruthClaims,
    candidateManifestClaims,
    schemaClaims,
    restoreClaims,
    projectRoot,
  },
  {
    execute = execFile,
    node = process.execPath,
    validateManifest = candidateManifestProblems,
  } = {},
  { executeCandidateCode },
) {
  if (!FULL_SHA.test(candidateSha ?? "")) {
    throw new GoPromotionGitError("CANDIDATE_SHA_INVALID");
  }
  if (typeof releaseId !== "string" || releaseId.length < 3) {
    throw new GoPromotionGitError("RELEASE_ID_INVALID");
  }
  const root = resolve(projectRoot);
  const repositoryRoot = resolve(
    (
      await command(execute, "git", ["rev-parse", "--show-toplevel"], root)
    ).trim(),
  );
  if (!isInsideRepository(repositoryRoot, root)) {
    throw new GoPromotionGitError("CANDIDATE_PROJECT_ROOT_INVALID");
  }
  const candidateTreeOid = await assertCandidateSnapshot({
    candidateSha,
    execute,
    root,
  });

  if (executeCandidateCode) {
    await command(
      execute,
      node,
      [resolve(root, "scripts/check-program-truth.mjs")],
      root,
    );
    await assertCandidateSnapshot({
      candidateSha,
      execute,
      expectedTreeOid: candidateTreeOid,
      root,
    });
  }

  const readCandidatePath = (absolutePath) => {
    const path = repositoryPath(repositoryRoot, absolutePath);
    if (!path) {
      throw new GoPromotionGitError("CANDIDATE_PATH_OUTSIDE_REPOSITORY");
    }
    return committedBytes(execute, candidateSha, path, root);
  };

  const programFiles = {};
  for (const path of PROGRAM_TRUTH_PATHS) {
    const bytes = await readCandidatePath(resolve(root, path));
    programFiles[path] = sha256(bytes);
  }
  const programTruthDigest = canonicalSha256(programFiles);
  if (
    programTruthClaims?.validated !== true ||
    programTruthClaims?.deterministic !== true ||
    programTruthClaims?.digest !== programTruthDigest
  ) {
    throw new GoPromotionGitError("PROGRAM_TRUTH_BINDING_MISMATCH");
  }

  const manifestBytes = await readCandidatePath(
    resolve(root, CANDIDATE_MANIFEST_PATH),
  );
  let manifest;
  try {
    manifest = parseStrictJson(
      new TextDecoder("utf-8", { fatal: true }).decode(manifestBytes),
    );
  } catch {
    throw new GoPromotionGitError("CANDIDATE_MANIFEST_JSON_INVALID");
  }
  const manifestProblems = validateManifest(manifest);
  if (manifestProblems.length > 0) {
    throw new GoPromotionGitError(
      "CANDIDATE_MANIFEST_INVALID",
      manifestProblems,
    );
  }
  if (manifest.releaseId !== releaseId) {
    throw new GoPromotionGitError("CANDIDATE_MANIFEST_RELEASE_MISMATCH");
  }
  if (manifest?.candidate?.branch !== "main") {
    throw new GoPromotionGitError("CANDIDATE_MANIFEST_BRANCH_MISMATCH");
  }
  assertSchemaBinding(manifest?.schemaActual, schemaClaims, "SCHEMA");
  assertSchemaBinding(manifest?.schemaActual, restoreClaims, "RESTORE");
  const blockerCount = Array.isArray(manifest?.promotion?.blockerCodes)
    ? manifest.promotion.blockerCodes.length
    : -1;
  const manifestDigest = sha256(manifestBytes);
  if (
    candidateManifestClaims?.validated !== true ||
    candidateManifestClaims?.blockerCount !== blockerCount ||
    candidateManifestClaims?.digest !== manifestDigest
  ) {
    throw new GoPromotionGitError("CANDIDATE_MANIFEST_BINDING_MISMATCH");
  }
  if (blockerCount !== 0) {
    throw new GoPromotionGitError("CANDIDATE_MANIFEST_BLOCKERS_PRESENT");
  }
  if (manifest?.promotion?.promotionEligible !== false) {
    throw new GoPromotionGitError("CANDIDATE_MANIFEST_PREMATURE_PROMOTION");
  }

  const [ciWorkflowBytes, securityWorkflowBytes] = await Promise.all([
    readCandidatePath(resolve(root, "..", CI_WORKFLOW_PATH)),
    readCandidatePath(resolve(root, "..", SECURITY_WORKFLOW_PATH)),
  ]);
  await assertCandidateSnapshot({
    candidateSha,
    execute,
    expectedTreeOid: candidateTreeOid,
    root,
  });
  const ciWorkflow = decodeUtf8(ciWorkflowBytes, "CI_WORKFLOW_UTF8_INVALID");
  const securityWorkflow = decodeUtf8(
    securityWorkflowBytes,
    "SECURITY_WORKFLOW_UTF8_INVALID",
  );
  const unsafeSecurityContracts = [];
  if (sha256(securityWorkflowBytes) !== TRUSTED_SECURITY_WORKFLOW_SHA256) {
    unsafeSecurityContracts.push("SECURITY_WORKFLOW_DIGEST_MISMATCH");
  }
  if (yamlContainsKey(securityWorkflow, "continue-on-error")) {
    unsafeSecurityContracts.push("SECURITY_CONTINUE_ON_ERROR_PRESENT");
  }
  if (
    /(?:^|[\s{,])["']?cmd_options["']?\s*:\s*["']?-I(?:\s|["']|$)/imu.test(
      securityWorkflow,
    )
  ) {
    unsafeSecurityContracts.push("ZAP_IGNORE_WARNINGS");
  }
  if (/\b(?:inputs\.)?dast_target\b/iu.test(securityWorkflow)) {
    unsafeSecurityContracts.push("ARBITRARY_DAST_TARGET");
  }
  if (unsafeSecurityContracts.length > 0) {
    throw new GoPromotionGitError(
      "SECURITY_WORKFLOW_NOT_BLOCKING",
      unsafeSecurityContracts,
    );
  }
  const unsafeCiContracts = [];
  const trustedCiWorkflow =
    sha256(ciWorkflowBytes) === TRUSTED_CI_WORKFLOW_SHA256;
  if (!trustedCiWorkflow) {
    unsafeCiContracts.push("CI_WORKFLOW_DIGEST_MISMATCH");
  }
  if (!trustedCiWorkflow && yamlContainsKey(ciWorkflow, "continue-on-error")) {
    unsafeCiContracts.push("CI_CONTINUE_ON_ERROR_PRESENT");
  }
  if (unsafeCiContracts.length > 0) {
    throw new GoPromotionGitError(
      "CI_WORKFLOW_NOT_BLOCKING",
      unsafeCiContracts,
    );
  }

  return Object.freeze({
    candidateManifestDigest: manifestDigest,
    candidateTreeOid,
    ciWorkflowDigest: sha256(ciWorkflowBytes),
    programTruthDigest,
    securityWorkflowDigest: sha256(securityWorkflowBytes),
  });
}

async function assertCandidateSnapshot({
  candidateSha,
  execute,
  expectedTreeOid,
  root,
}) {
  const head = (
    await command(execute, "git", ["rev-parse", "HEAD"], root)
  ).trim();
  if (head !== candidateSha) {
    throw new GoPromotionGitError("CHECKED_OUT_SHA_MISMATCH");
  }
  const treeOid = (
    await command(execute, "git", ["rev-parse", "HEAD^{tree}"], root)
  ).trim();
  if (!FULL_SHA.test(treeOid)) {
    throw new GoPromotionGitError("CANDIDATE_TREE_OID_INVALID");
  }
  if (expectedTreeOid !== undefined && treeOid !== expectedTreeOid) {
    throw new GoPromotionGitError("CANDIDATE_TREE_CHANGED_DURING_VERIFICATION");
  }
  const status = await command(
    execute,
    "git",
    ["status", "--porcelain=v1", "--untracked-files=all"],
    root,
  );
  if (status.trim() !== "") {
    throw new GoPromotionGitError("CANDIDATE_WORKTREE_DIRTY");
  }
  return treeOid;
}

async function committedBytes(execute, candidateSha, path, root) {
  try {
    const result = await execute("git", ["show", `${candidateSha}:${path}`], {
      cwd: root,
      encoding: null,
      env: verificationChildEnvironment(),
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
    return Buffer.from(result?.stdout ?? Buffer.alloc(0));
  } catch (error) {
    const code =
      typeof error?.code === "string" &&
      /^[A-Z0-9_.:-]{1,80}$/u.test(error.code)
        ? error.code
        : "GIT_OBJECT_READ_FAILED";
    throw new GoPromotionGitError("CANDIDATE_COMMITTED_BLOB_UNAVAILABLE", [
      code,
    ]);
  }
}

function repositoryPath(repositoryRoot, absolutePath) {
  const path = relative(repositoryRoot, absolutePath);
  if (path === "" || !isInsideRepository(repositoryRoot, absolutePath)) {
    return null;
  }
  return path.split(sep).join("/");
}

function isInsideRepository(repositoryRoot, absolutePath) {
  const path = relative(repositoryRoot, absolutePath);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function assertSchemaBinding(manifestSchema, claims, label) {
  if (!claims || claims.compatible === false) {
    throw new GoPromotionGitError(`${label}_MANIFEST_BINDING_MISMATCH`);
  }
  for (const field of ["migrationCount", "migrationHead"]) {
    if (claims[field] !== manifestSchema?.[field]) {
      throw new GoPromotionGitError(`${label}_MANIFEST_BINDING_MISMATCH`, [
        field,
      ]);
    }
  }
  // The release manifest keeps a historical 16-hex operational fingerprint,
  // while GO receipts intentionally require a full SHA-256. Bind the receipt
  // field to the manifest's full datamodel fingerprint; the manifest bytes
  // (including the short fingerprint) remain bound by manifestDigest.
  if (claims.schemaFingerprint !== manifestSchema?.datamodelFingerprint) {
    throw new GoPromotionGitError(`${label}_MANIFEST_BINDING_MISMATCH`, [
      "schemaFingerprint",
    ]);
  }
}

function decodeUtf8(bytes, code) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new GoPromotionGitError(code);
  }
}

function yamlContainsKey(source, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const pattern = new RegExp(`(?:^|[\\s{,])["']?${escaped}["']?\\s*:`, "iu");
  return source
    .split(/\r?\n/u)
    .filter((line) => !line.trimStart().startsWith("#"))
    .some((line) => pattern.test(line));
}

async function command(execute, executable, args, cwd) {
  try {
    const result = await execute(executable, args, {
      cwd,
      encoding: "utf8",
      env: verificationChildEnvironment(),
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    });
    return result?.stdout ?? "";
  } catch (error) {
    const code =
      typeof error?.code === "string" &&
      /^[A-Z0-9_.:-]{1,80}$/u.test(error.code)
        ? error.code
        : "COMMAND_FAILED";
    throw new GoPromotionGitError("CANDIDATE_GIT_VERIFICATION_FAILED", [code]);
  }
}

function verificationChildEnvironment() {
  const allowed = [
    "APPDATA",
    "CI",
    "HOME",
    "LOCALAPPDATA",
    "NO_COLOR",
    "PATH",
    "Path",
    "SYSTEMROOT",
    "TEMP",
    "TMP",
    "USERPROFILE",
  ];
  return Object.fromEntries(
    allowed
      .filter((name) => typeof process.env[name] === "string")
      .map((name) => [name, process.env[name]]),
  );
}

export const GO_PROMOTION_PROGRAM_TRUTH_PATHS = PROGRAM_TRUTH_PATHS;
export const GO_PROMOTION_CANDIDATE_MANIFEST_PATH = CANDIDATE_MANIFEST_PATH;
export const GO_PROMOTION_CI_WORKFLOW_PATH = CI_WORKFLOW_PATH;
export const GO_PROMOTION_SECURITY_WORKFLOW_PATH = SECURITY_WORKFLOW_PATH;
