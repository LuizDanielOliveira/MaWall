/**
 * Glue compartilhado entre `release:verify` e `release:preflight`.
 *
 * POR QUE EXISTE. O preflight do §25.2 executa SOMENTE as fases de
 * pre-condicao do verificador REL-00. Copiar a resolucao do pnpm, a janela de
 * migrations `base..candidate` ou a validacao do manifesto versionado criaria
 * duas verdades que envelhecem separadas — exatamente o defeito que o gate
 * existe para impedir. A logica de validacao continua em
 * `release-candidate.mjs`; aqui mora apenas a execucao (spawn de processos,
 * git e a composicao das validacoes que os dois comandos precisam identicas).
 */

import { spawn, spawnSync } from "node:child_process";
import { resolve } from "node:path";
import process from "node:process";
import { verifyMigrationConvergence } from "./migration-convergence.mjs";
import { TextDecoder } from "node:util";

import {
  candidateInventoryBindingProblems,
  candidateManifestProblems,
  canonicalCapabilityKeyProblems,
  fullCapabilitySandboxProblems,
  migrationHistoryProblems,
  migrationPolicyBaseProblems,
  migrationPolicyFindings,
  railwayInventoryFreshnessProblems,
  railwayInventoryProblems,
  sanitizeEvidenceText,
} from "./release-candidate.mjs";
import {
  RAILWAY_RELEASE_SERVICE_DEFINITIONS,
  RAILWAY_RELEASE_SERVICES,
  digestCanonical as digestCanonicalRailwayJson,
  normalizeRailwayRepositoryManifest,
} from "./railway-inventory.mjs";
import { schemaIdentity } from "./schema-identity.mjs";
import {
  describeScopeContext,
  loadScopeContextFromTree,
} from "./release-scope.mjs";

const FULL_SHA = /^[0-9a-f]{40}$/u;

/** Caminho versionado do snapshot congelado do candidato, relativo a raiz do repo. */
export const CANDIDATE_MANIFEST_REPO_PATH =
  "restaurant-os/docs/releases/rel-00-beta-candidate.json";

export const FULL_CAPABILITY_SANDBOX_REPO_PATH =
  "restaurant-os/docs/releases/full-capability-sandbox.json";

export const RAILWAY_INVENTORY_REPO_PATH =
  "restaurant-os/docs/releases/rel-00-railway-inventory-2026-08-20.json";

/** Pathspec unico da janela de migrations julgada pela policy destrutiva. */
export const MIGRATION_PATHSPEC =
  ":(top)restaurant-os/services/api/prisma/migrations";

export class CommandFailure extends Error {
  constructor(exitCode, messageValue, sanitizedLog = "") {
    super(messageValue);
    this.name = "CommandFailure";
    this.exitCode = exitCode || 1;
    this.sanitizedLog = sanitizedLog;
  }
}

/** Only curated policy metadata may survive a failed phase, never raw SQL. */
export class MigrationPolicyFailure extends Error {
  constructor(summary) {
    const details = summary.findings
      .map(
        (finding) =>
          `${finding.path} [${finding.rule}] ${finding.statementSha256.slice(0, 12)}`,
      )
      .join("; ");
    super(
      `${summary.findingCount} migration finding(s) bloqueante(s): ${details}`,
    );
    this.name = "MigrationPolicyFailure";
    this.summary = summary;
  }
}

/** Shared judgment and complete failure evidence for preflight and verify. */
export function verifyCandidateMigrationPolicy(files, convergenceContext) {
  const findings = migrationPolicyFindings(files, convergenceContext);
  const filesInspected = files.map((file) => sanitizeEvidenceText(file.path));
  if (findings.length === 0)
    return {
      filesInspected,
      findings: 0,
      ...(convergenceContext ? { convergence: convergenceContext } : {}),
    };

  throw new MigrationPolicyFailure({
    filesInspected,
    migrationCount: files.length,
    findingCount: findings.length,
    affectedMigrationCount: new Set(findings.map((finding) => finding.path))
      .size,
    countByRule: findings.reduce((counts, finding) => {
      counts[finding.rule] = (counts[finding.rule] ?? 0) + 1;
      return counts;
    }, {}),
    findings: findings.map(({ path, rule, statementSha256, reason }) => ({
      path: sanitizeEvidenceText(path),
      rule,
      statementSha256,
      reason: sanitizeEvidenceText(reason),
    })),
  });
}

export function runCaptured(
  command,
  args,
  { cwd = process.cwd(), env = process.env } = {},
) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", rejectPromise);
    // `close`, NUNCA `exit` (09/10/2026). `exit` dispara quando o processo
    // termina, e os pipes de stdout/stderr podem ainda ter bytes por ler: com
    // varios `git show` em paralelo (`candidateMigrationFiles`), a promessa
    // resolvia com o SQL CORTADO e a politica de migrations perdia findings
    // de forma intermitente — medido: 0, 1, 2 ou 3 findings para a mesma
    // janela de 18 migrations, 11 arquivos truncados em 10 rodadas. Um gate
    // que deixa de ver a instrucao por corrida e um gate que falha aberto.
    // `close` so dispara depois de os streams terminarem.
    child.once("close", (code) =>
      resolvePromise({ code: code ?? 1, stdout, stderr }),
    );
  });
}

export function runCapturedBytes(
  command,
  args,
  { cwd = process.cwd(), env = process.env } = {},
) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => {
      stdout.push(Buffer.from(chunk));
    });
    child.stderr.on("data", (chunk) => {
      stderr.push(Buffer.from(chunk));
    });
    child.once("error", rejectPromise);
    // `close` pelo mesmo motivo de `runCaptured`: blob truncado aqui vira hash
    // de proveniencia errado ou JSON invalido, conforme a sorte.
    child.once("close", (code) =>
      resolvePromise({
        code: code ?? 1,
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr),
      }),
    );
  });
}

/** Decodifica JSON versionado sem substituir silenciosamente bytes UTF-8 invalidos. */
export function parseStrictJsonBytes(source, label = "JSON") {
  if (!ArrayBuffer.isView(source)) {
    throw new TypeError(`${label}: fonte binaria obrigatoria`);
  }
  const bytes = Buffer.from(
    source.buffer,
    source.byteOffset,
    source.byteLength,
  );
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`${label}: UTF-8 invalido`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label}: JSON invalido`);
  }
}

/**
 * Runner git preso a um cwd. `git(args)` devolve stdout textual e falha
 * fechado; `git.bytes(args)` preserva os bytes crus para blobs/proveniencia;
 * `git.exitCode(args)` existe para consultas cuja resposta E o exit code
 * (ex.: `merge-base --is-ancestor`), sem transformar "nao" em excecao.
 */
export function createGitRunner({ cwd }) {
  const git = (args) =>
    runCaptured("git", args, { cwd }).then((result) => {
      if (result.code !== 0) {
        throw new CommandFailure(
          result.code,
          `git ${args[0] ?? ""} falhou: ${result.stderr.trim()}`,
        );
      }
      return result.stdout;
    });
  git.bytes = (args) =>
    runCapturedBytes("git", args, { cwd }).then((result) => {
      if (result.code !== 0) {
        throw new CommandFailure(
          result.code,
          `git ${args[0] ?? ""} falhou: ${result.stderr.toString("utf8").trim()}`,
        );
      }
      return result.stdout;
    });
  git.exitCode = async (args) => (await runCaptured("git", args, { cwd })).code;
  return git;
}

export async function assertCommit(git, sha) {
  await git(["cat-file", "-e", `${sha}^{commit}`]);
}

export async function assertAncestor(git, ancestor, descendant) {
  const code = await git.exitCode([
    "merge-base",
    "--is-ancestor",
    ancestor,
    descendant,
  ]);
  if (code !== 0) {
    throw new Error(`${ancestor} nao e ancestral de ${descendant}`);
  }
}

/**
 * Quando o script veio de `pnpm <comando>`, reutilizar exatamente o pnpm que o
 * iniciou evita resolver outro shim global. Executa o .cjs com o mesmo Node
 * que acabou de passar no gate de versao.
 */
export function pnpmInvocation(args) {
  const execPath = String(process.env.npm_execpath ?? "").trim();
  if (/\.(?:c?js|mjs)$/iu.test(execPath)) {
    return { command: process.execPath, args: [execPath, ...args] };
  }
  if (process.platform === "win32") {
    return {
      command: process.env.ComSpec ?? "cmd.exe",
      args: ["/d", "/s", "/c", "pnpm.cmd", ...args],
    };
  }
  return { command: "pnpm", args };
}

export async function pnpmVersion({ cwd }) {
  const invocation = pnpmInvocation(["--version"]);
  const result = await runCaptured(invocation.command, invocation.args, {
    cwd,
  });
  if (result.code !== 0) {
    throw new Error("pnpm --version falhou");
  }
  return result.stdout.trim();
}

/**
 * Versao do cliente PostgreSQL da estacao, apenas como registro de runner.
 * Ausencia NAO e erro: o preflight nao usa pg_dump; ele grava a coordenada
 * quando ela existe e o motivo quando nao existe, para o evidence nunca
 * fingir uma medicao que nao aconteceu.
 */
export function pgClientVersion(spawnImpl = spawnSync) {
  const absent = (reason) => ({
    tool: "pg_dump",
    source: "pg_dump --version",
    version: null,
    reason,
  });
  let result;
  try {
    result = spawnImpl("pg_dump", ["--version"], {
      encoding: "utf8",
      windowsHide: true,
      shell: false,
    });
  } catch (error) {
    return absent(`pg_dump indisponivel: ${error?.code ?? error?.message}`);
  }
  if (result.error) {
    return absent(
      `pg_dump indisponivel: ${result.error.code ?? result.error.message}`,
    );
  }
  if (result.status !== 0) {
    return absent(`pg_dump --version terminou com ${result.status}`);
  }
  const version =
    String(result.stdout ?? "").match(
      /\b\d+(?:\.\d+)*(?:(?:beta|rc)\d+)?\b/u,
    )?.[0] ?? null;
  if (!version) {
    return absent("saida de pg_dump --version sem versao reconhecivel");
  }
  return {
    tool: "pg_dump",
    source: "pg_dump --version",
    version,
    reason: null,
  };
}

/**
 * Migrations que entraram na janela `base..candidate`. Migration que ja
 * existia na base e imutavel: reescreve-la nao faz o Prisma reaplicar SQL em
 * bancos que ja registraram aquele diretorio, entao alteracao/remocao/rename
 * historicos reprovam antes de qualquer inspecao de conteudo.
 */
export async function candidateMigrationFiles({ baseSha, headSha, git }) {
  const removedOrRenamed = await git([
    "diff",
    "--name-status",
    "--diff-filter=DMR",
    `${baseSha}..${headSha}`,
    "--",
    MIGRATION_PATHSPEC,
  ]);
  const historyProblems = migrationHistoryProblems(removedOrRenamed);
  if (historyProblems.length > 0) {
    throw new Error(historyProblems.join("; "));
  }
  const output = await git([
    "diff",
    "--name-only",
    "--diff-filter=ACM",
    `${baseSha}..${headSha}`,
    "--",
    MIGRATION_PATHSPEC,
  ]);
  const paths = output
    .split(/\r?\n/u)
    .map((entry) => entry.trim())
    .filter((entry) => /\/migration\.sql$/u.test(entry));
  return Promise.all(
    paths.map(async (repoPath) => ({
      path: repoPath.replace(/^restaurant-os\//u, ""),
      sql: await git(["show", `${headSha}:${repoPath}`]),
    })),
  );
}

export async function candidateRailwayManifestFingerprints({
  candidateSha,
  git,
}) {
  if (!FULL_SHA.test(String(candidateSha ?? ""))) {
    throw new Error("candidate Railway manifests exigem SHA completo");
  }
  return Object.fromEntries(
    await Promise.all(
      RAILWAY_RELEASE_SERVICES.map(async (service) => {
        const manifestPath =
          RAILWAY_RELEASE_SERVICE_DEFINITIONS[service].manifestPath;
        const repoPath = `restaurant-os/${manifestPath}`;
        const manifest = parseStrictJsonBytes(
          await git.bytes(["show", `${candidateSha}:${repoPath}`]),
          `candidateRailwayManifest.${service}`,
        );
        return [
          service,
          digestCanonicalRailwayJson(
            normalizeRailwayRepositoryManifest(manifest),
          ),
        ];
      }),
    ),
  );
}

export function candidateRailwayManifestFingerprintProblems(
  inventory,
  candidateFingerprints,
) {
  const problems = [];
  for (const service of RAILWAY_RELEASE_SERVICES) {
    const observed = inventory?.services?.[service]?.manifest?.repositorySha256;
    const candidate = candidateFingerprints?.[service];
    if (observed !== candidate) {
      problems.push(
        `services.${service}.manifest.repositorySha256 diverge do manifesto no candidateSha`,
      );
    }
  }
  return problems;
}

export function railwayInventoryGitShas(inventory) {
  const shas = new Set([
    inventory?.repositoryHead,
    inventory?.expectedDeploymentSha,
  ]);
  for (const service of Object.values(inventory?.services ?? {})) {
    for (const key of [
      "latestAttempt",
      "currentDeployment",
      "previousSuccessfulDeployment",
    ]) {
      const gitSha = service?.[key]?.gitSha;
      if (gitSha) shas.add(gitSha);
    }
  }
  return [...shas].filter(Boolean).sort();
}

export async function candidateRailwayAuthorityProblems({
  candidateSha,
  inventories,
  git,
}) {
  const problems = [];
  if (!FULL_SHA.test(String(candidateSha ?? ""))) {
    return ["candidate Railway authority exige candidateSha completo"];
  }
  const entries = Array.isArray(inventories)
    ? inventories
    : Object.entries(inventories ?? {}).map(([label, inventory]) => ({
        label,
        inventory,
      }));
  let candidateFingerprints;
  try {
    candidateFingerprints = await candidateRailwayManifestFingerprints({
      candidateSha,
      git,
    });
  } catch {
    return ["candidate Railway authority nao leu manifests do candidateSha"];
  }
  const shas = new Set();
  for (const [index, entry] of entries.entries()) {
    const label = entry?.label ?? `inventories[${index}]`;
    const inventory = entry?.inventory ?? entry;
    problems.push(
      ...candidateRailwayManifestFingerprintProblems(
        inventory,
        candidateFingerprints,
      ).map((problem) => `${label}: ${problem}`),
    );
    railwayInventoryGitShas(inventory).forEach((sha) => shas.add(sha));
  }
  for (const sha of [...shas].sort()) {
    try {
      await assertCommit(git, sha);
    } catch {
      problems.push(`SHA Railway inexistente: ${sha}`);
      continue;
    }
    try {
      await assertAncestor(git, sha, candidateSha);
    } catch {
      problems.push(`SHA Railway nao ancestral do candidateSha: ${sha}`);
    }
  }
  return problems;
}

/**
 * Fase `versioned-candidate-manifest` completa: snapshot versionado no proprio
 * SHA candidato, branch/base/rollback reais e ancestrais, identidade do schema
 * Prisma identica ao snapshot e perfil beta com as chaves canonicas do backend
 * lidas do MESMO commit julgado.
 */
export async function verifyVersionedCandidateManifest({
  candidateSha,
  candidateBranch,
  git,
  projectRoot,
  now = new Date().toISOString(),
}) {
  await git([
    "ls-files",
    "--error-unmatch",
    "--",
    CANDIDATE_MANIFEST_REPO_PATH,
  ]);
  await git([
    "ls-files",
    "--error-unmatch",
    "--",
    FULL_CAPABILITY_SANDBOX_REPO_PATH,
  ]);
  await git(["ls-files", "--error-unmatch", "--", RAILWAY_INVENTORY_REPO_PATH]);
  const candidateManifest = parseStrictJsonBytes(
    await git.bytes([
      "show",
      `${candidateSha}:${CANDIDATE_MANIFEST_REPO_PATH}`,
    ]),
    "candidateManifest",
  );
  const sandboxProfile = parseStrictJsonBytes(
    await git.bytes([
      "show",
      `${candidateSha}:${FULL_CAPABILITY_SANDBOX_REPO_PATH}`,
    ]),
    "fullCapabilitySandbox",
  );
  const railwayInventoryBytes = await git.bytes([
    "show",
    `${candidateSha}:${RAILWAY_INVENTORY_REPO_PATH}`,
  ]);
  const railwayInventory = parseStrictJsonBytes(
    railwayInventoryBytes,
    "railwayInventory",
  );
  const manifestProblems = candidateManifestProblems(candidateManifest);
  if (manifestProblems.length > 0) {
    throw new Error(manifestProblems.join("; "));
  }
  const sandboxProblems = fullCapabilitySandboxProblems(sandboxProfile);
  if (sandboxProblems.length > 0) {
    throw new Error(sandboxProblems.join("; "));
  }
  const inventoryProblems = railwayInventoryProblems(railwayInventory);
  inventoryProblems.push(
    ...railwayInventoryFreshnessProblems(railwayInventory, { now }),
  );
  inventoryProblems.push(
    ...(await candidateRailwayAuthorityProblems({
      candidateSha,
      inventories: [{ label: "candidate", inventory: railwayInventory }],
      git,
    })),
  );
  // Escopo de release (11/10/2026): com `docs/releases/release-scope-w1.json`
  // na arvore do candidato, os bloqueios de programa saem da avaliacao dos
  // gates sobre o escopo e das provas versionadas; sem ele, regra antiga.
  // Escopo presente e invalido reprova a fase — nunca relaxa em silencio.
  const scopeContext = await loadScopeContextFromTree({
    git,
    candidateSha,
    manifest: candidateManifest,
    inventory: railwayInventory,
  });
  if (scopeContext && scopeContext.problems.length > 0) {
    inventoryProblems.push(...describeScopeContext(scopeContext));
  }
  inventoryProblems.push(
    ...candidateInventoryBindingProblems({
      manifest: candidateManifest,
      inventory: railwayInventory,
      inventoryText: railwayInventoryBytes,
      sandboxProfile,
      candidateSha,
      scopeContext,
    }),
  );
  // A base da politica de migrations e o SHA que a producao ja aplicou, lido
  // do mesmo inventario autenticado; nunca so uma declaracao do manifesto.
  inventoryProblems.push(
    ...migrationPolicyBaseProblems({
      manifest: candidateManifest,
      inventory: railwayInventory,
    }),
  );
  if (inventoryProblems.length > 0) {
    throw new Error(inventoryProblems.join("; "));
  }
  if (candidateManifest.candidate.branch !== candidateBranch) {
    throw new Error(
      `manifest candidate.branch ${candidateManifest.candidate.branch} diverge de ${candidateBranch}`,
    );
  }
  await assertCommit(git, candidateManifest.migrationPolicy.baseSha);
  await assertAncestor(
    git,
    candidateManifest.migrationPolicy.baseSha,
    candidateSha,
  );
  const actualSchema = schemaIdentity(
    resolve(projectRoot, "services/api/prisma/migrations"),
  );
  if (
    actualSchema.migrationHead !==
      candidateManifest.schemaActual.migrationHead ||
    actualSchema.schemaFingerprint !==
      candidateManifest.schemaActual.schemaFingerprint ||
    actualSchema.datamodelFingerprint !==
      candidateManifest.schemaActual.datamodelFingerprint ||
    actualSchema.migrationCount !==
      candidateManifest.schemaActual.migrationCount
  ) {
    throw new Error(
      `schema identity diverge do snapshot: atual=${JSON.stringify(actualSchema)} manifesto=${JSON.stringify(candidateManifest.schemaActual)}`,
    );
  }
  const capabilitySource = await git([
    "show",
    `${candidateSha}:restaurant-os/services/api/src/config/release-capabilities.ts`,
  ]);
  const capabilityProblems = canonicalCapabilityKeyProblems({
    source: capabilitySource,
    manifestProfile: candidateManifest.betaProfile,
  });
  capabilityProblems.push(
    ...canonicalCapabilityKeyProblems({
      source: capabilitySource,
      manifestProfile: sandboxProfile.capabilities,
    }),
  );
  if (capabilityProblems.length > 0) {
    throw new Error(capabilityProblems.join("; "));
  }
  const migrationConvergence = await verifyMigrationConvergence({
    manifest: candidateManifest,
    inventory: railwayInventory,
    candidateSha,
    git,
  });
  return {
    migrationConvergence,
    candidateManifest,
    actualSchema,
    railwayInventory,
    sandboxProfile,
    scopeContext,
  };
}
