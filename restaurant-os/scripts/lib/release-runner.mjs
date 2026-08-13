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

import {
  candidateManifestProblems,
  canonicalCapabilityKeyProblems,
  migrationHistoryProblems,
} from "./release-candidate.mjs";
import { schemaIdentity } from "./schema-identity.mjs";

/** Caminho versionado do snapshot congelado do candidato, relativo a raiz do repo. */
export const CANDIDATE_MANIFEST_REPO_PATH =
  "restaurant-os/docs/releases/rel-00-beta-candidate.json";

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
    child.once("exit", (code) =>
      resolvePromise({ code: code ?? 1, stdout, stderr }),
    );
  });
}

/**
 * Runner git preso a um cwd. `git(args)` devolve stdout e falha fechado;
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
}) {
  await git(["ls-files", "--error-unmatch", "--", CANDIDATE_MANIFEST_REPO_PATH]);
  const candidateManifest = JSON.parse(
    await git(["show", `${candidateSha}:${CANDIDATE_MANIFEST_REPO_PATH}`]),
  );
  const manifestProblems = candidateManifestProblems(candidateManifest);
  if (manifestProblems.length > 0) {
    throw new Error(manifestProblems.join("; "));
  }
  if (candidateManifest.candidate.branch !== candidateBranch) {
    throw new Error(
      `manifest candidate.branch ${candidateManifest.candidate.branch} diverge de ${candidateBranch}`,
    );
  }
  await assertCommit(git, candidateManifest.candidate.baseSha);
  await assertAncestor(git, candidateManifest.candidate.baseSha, candidateSha);
  for (const [service, config] of Object.entries(candidateManifest.services)) {
    await assertCommit(git, config.rollbackTarget.gitSha);
    await assertAncestor(git, config.rollbackTarget.gitSha, candidateSha);
    if (config.rollbackTarget.gitSha !== candidateManifest.candidate.baseSha) {
      throw new Error(`rollback target divergente para ${service}`);
    }
  }
  const actualSchema = schemaIdentity(
    resolve(projectRoot, "services/api/prisma/migrations"),
  );
  if (
    actualSchema.migrationHead !== candidateManifest.schema.migrationHead ||
    actualSchema.schemaFingerprint !==
      candidateManifest.schema.schemaFingerprint ||
    actualSchema.migrationCount !== candidateManifest.schema.migrationCount
  ) {
    throw new Error(
      `schema identity diverge do snapshot: atual=${JSON.stringify(actualSchema)} manifesto=${JSON.stringify(candidateManifest.schema)}`,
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
  if (capabilityProblems.length > 0) {
    throw new Error(capabilityProblems.join("; "));
  }
  return { candidateManifest, actualSchema };
}
