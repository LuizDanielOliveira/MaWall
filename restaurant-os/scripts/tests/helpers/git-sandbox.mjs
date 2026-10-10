/**
 * Repositorio git descartavel para os testes do protocolo sem Actions.
 *
 * Isola o git da configuracao de quem roda o teste (global/sistema: hooksPath,
 * gpgsign, autocrlf) e das variaveis que um hook exportaria (GIT_DIR...).
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";

import {
  ATTESTATION_DIR,
  ATTESTATION_KIND,
  ATTESTATION_PREFIX,
  ATTESTATION_SCHEMA_VERSION,
  GATE_COMMAND,
  GATE_SCRIPT_PATH,
  INSTALL_COMMAND,
  OWNER_DECISION_PATH,
  SUBJECT_ALGORITHM,
  attestationFileName,
  computeSubject,
  createGitRunner,
  serializeAttestation,
} from "../../lib/gate-attestation.mjs";

const GIT_ENV_TO_DROP = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
  "GIT_COMMON_DIR",
  "GIT_PREFIX",
];

export function createSandbox() {
  const root = mkdtempSync(join(tmpdir(), "mawall-gate-sandbox-"));
  const repo = join(root, "repo");
  mkdirSync(repo);
  const globalConfig = join(root, "gitconfig-vazio");
  writeFileSync(globalConfig, "");
  const env = { ...process.env };
  for (const name of GIT_ENV_TO_DROP) delete env[name];
  Object.assign(env, {
    GIT_CONFIG_GLOBAL: globalConfig,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Teste",
    GIT_AUTHOR_EMAIL: "teste@example.invalid",
    GIT_COMMITTER_NAME: "Teste",
    GIT_COMMITTER_EMAIL: "teste@example.invalid",
    PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}`,
  });
  const run = (args, cwd = repo) =>
    execFileSync("git", args, {
      cwd,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  run(["init", "--quiet", "-b", "main"]);
  run(["config", "commit.gpgsign", "false"]);
  run(["config", "core.autocrlf", "false"]);

  const write = (path, content) => {
    const absolute = join(repo, path);
    mkdirSync(dirname(absolute), { recursive: true });
    writeFileSync(absolute, content);
  };
  const commit = (message, files = {}) => {
    for (const [path, content] of Object.entries(files)) write(path, content);
    run(["add", "-A"]);
    run(["commit", "--quiet", "--allow-empty", "-m", message]);
    return run(["rev-parse", "HEAD"]);
  };

  write(
    "restaurant-os/package.json",
    `${JSON.stringify({ name: "restaurant-os", engines: { node: "22.23.3" }, packageManager: "pnpm@11.26.0+sha512.teste" }, null, 2)}\n`,
  );
  write(
    "package.json",
    `${JSON.stringify({ name: "raiz", engines: { node: "22.23.3" } }, null, 2)}\n`,
  );
  write(".gitignore", "restaurant-os/artifacts/\n");
  write(GATE_SCRIPT_PATH, "// gate de teste\n");
  write("restaurant-os/services/api/src/app.ts", "export const app = 1;\n");
  const initial = commit("inicial");

  return {
    root,
    repo,
    env,
    initial,
    git: createGitRunner({ cwd: repo, env }),
    run,
    write,
    commit,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

export const passingLane = (base = null) => ({
  required: true,
  status: "PASS",
  command: "teste",
  exit: 0,
  seconds: 1,
  detail: null,
  base,
});
export const skippedLane = () => ({
  required: false,
  status: "NAO_REQUERIDO",
  command: null,
  exit: null,
  seconds: null,
  detail: null,
  base: null,
});

export function planFixture({
  base,
  head,
  dependencies = "false",
  programTruth = "false",
}) {
  return {
    ci_mode: "gate",
    dependencies,
    semgrep: "true",
    secret_scan: "true",
    program_truth: programTruth,
    contract_check: "false",
    workflow_lint: "false",
    reason: "teste",
    base,
    head,
    changedPaths: 1,
  };
}

/** Atestacao PASS coerente com `commit` no sandbox. `patch` altera campos. */
export function buildAttestation(
  sandbox,
  commit,
  { base, started = "2026-10-09T12:00:00.000Z", patch = (doc) => doc } = {},
) {
  const subject = computeSubject(sandbox.git, commit);
  const scriptBlob = sandbox.git.text([
    "rev-parse",
    `${commit}:${GATE_SCRIPT_PATH}`,
  ]);
  const steps = [1, 2, 3].map((index) => ({
    index,
    name: `etapa ${index}`,
    status: "OK",
    exit: 0,
    signal: null,
    seconds: 1.5,
  }));
  const doc = {
    schemaVersion: ATTESTATION_SCHEMA_VERSION,
    kind: ATTESTATION_KIND,
    result: "PASS",
    problems: [],
    decision: OWNER_DECISION_PATH,
    commit,
    tree: subject.tree,
    subject: {
      algorithm: SUBJECT_ALGORITHM,
      excludedPrefix: ATTESTATION_PREFIX,
      digest: subject.digest,
    },
    branch: "feature",
    before: commit,
    after: commit,
    cleanBefore: true,
    trackedAtEnd: "",
    untrackedCreated: [],
    base: { ref: "origin/main", sha: base },
    toolchain: {
      expectedNode: "22.23.3",
      expectedPnpm: "11.26.0",
      packageManager: "pnpm@11.26.0+sha512.teste",
      node: "v22.23.3",
      pnpm: "11.26.0",
      pnpmNode: "v22.23.3",
      git: "git version teste",
      platform: "linux",
      arch: "x64",
    },
    environment: { TEST_DATABASE_URL: true, REDIS_URL: true },
    started,
    finished: "2026-10-09T12:40:00.000Z",
    install: { command: INSTALL_COMMAND, exit: 0, signal: null, seconds: 10 },
    gate: {
      command: GATE_COMMAND,
      script: GATE_SCRIPT_PATH,
      scriptBlob,
      exit: 0,
      signal: null,
      seconds: 1800,
      report: "OK",
      mode: "required",
      failFast: false,
      stepsTotal: steps.length,
      stepsPassed: steps.length,
      catalogSha256: "a".repeat(64),
      steps,
    },
    plan: planFixture({ base, head: commit }),
    lanes: {
      programTruth: skippedLane(),
      semgrep: passingLane(),
      dependencyAudit: skippedLane(),
      secretScan: passingLane(base),
      codeql: {
        required: false,
        status: "SEM_EQUIVALENTE_LOCAL",
        command: null,
        exit: null,
        seconds: null,
        detail: "sem equivalente",
        base: null,
      },
    },
    log: {
      sha256: "b".repeat(64),
      bytes: 1234,
      localPath: "restaurant-os/artifacts/gate-attest/x.log",
    },
  };
  return patch(doc);
}

/** Grava a atestacao no diretorio versionado e devolve o caminho relativo. */
export function writeAttestation(
  sandbox,
  doc,
  name = attestationFileName(doc),
) {
  const path = `${ATTESTATION_DIR}/${name}`;
  sandbox.write(
    path,
    typeof doc === "string" ? doc : serializeAttestation(doc),
  );
  return path;
}

/** Planner de teste: plano fixo, com `dependencies`/`program_truth` configuraveis. */
export function fixedPlanner(options = {}) {
  return (base, head) => planFixture({ base, head, ...options });
}
