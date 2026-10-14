/**
 * Faixas de seguranca do `security.yml` executadas localmente (09/10/2026).
 *
 * O QUE O `security.yml` RODAVA, E O QUE VIROU AQUI.
 *
 *  - Job obrigatorio `Portable Semgrep SAST` (todo PR/push): Semgrep com as
 *    regras locais `.github/security/semgrep.yml` numa imagem fixada por
 *    digest, sem rede, provando antes as regras contra uma fixture insegura e
 *    uma segura; auditoria `pnpm audit --audit-level=moderate` quando o diff
 *    tocava dependencia; varredura de segredo do intervalo Git com TruffleHog
 *    fixado por digest. -> `runSemgrepLane`, `runDependencyAuditLane`,
 *    `runSecretScanLane`, com as MESMAS imagens, flags e fixtures.
 *  - CodeQL: exige o GitHub (Code Security). A CLI do CodeQL so e licenciada
 *    para codigo aberto/pesquisa; para este repositorio privado nao ha
 *    equivalente local. -> faixa `SEM_EQUIVALENTE_LOCAL`, nunca PASS.
 *  - `dependency-review-action`: servico do GitHub; a cobertura local e o
 *    `pnpm audit` do lockfile inteiro (mais amplo, sem o grafo de "novas"
 *    vulnerabilidades do diff).
 *  - SBOM (anchore/sbom-action), ZAP contra producao e Semgrep do registry:
 *    eram manuais/diarios, fora do caminho obrigatorio; nao sao executados
 *    aqui (ver a decisao do dono para o que fica sem cobertura).
 *
 * Toda faixa devolve o mesmo formato (`required`, `status`, `command`, `exit`,
 * `seconds`, `detail`, `base`). Faixa que nao pode rodar (docker ausente, por
 * exemplo) sai `INDISPONIVEL` — nunca PASS por omissao.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  rmSync,
  unlinkSync,
  rmdirSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve, win32 } from "node:path";
import { pathToFileURL } from "node:url";

export const SEMGREP_IMAGE =
  "semgrep/semgrep:1.162.0@sha256:9349edbadf90c3f3c0c3f55867625354e89680e6fa10d9034042af52fdb0e0d0";
export const TRUFFLEHOG_IMAGE =
  "ghcr.io/trufflesecurity/trufflehog:3.95.2@sha256:49d1c4fbbc580aac487ac7cb0517bb085826bd352d7578d62bb4c0c6b7205075";
export const SEMGREP_RULES = ".github/security/semgrep.yml";

// Copia literal das fixtures do `security.yml` (heredocs do passo "Prove local
// rules and scan with no runtime network"). O teste
// `scripts/tests/security-local.test.mjs` reprova se as duas copias divergirem.
export const SEMGREP_POSITIVE_FIXTURE = `import { exec, execSync } from "node:child_process";
import { spawn } from "child_process";
declare const payload: string;
eval(payload);
new Function(payload);
document.body.innerHTML = payload;
document.write(payload);
export const UnsafeHtml = () => (
  <section dangerouslySetInnerHTML={{ __html: payload }} />
);
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
const tlsOptions = { rejectUnauthorized: false };
exec(payload);
execSync(payload);
spawn("tool", [], { shell: true });
void tlsOptions;
`;
export const SEMGREP_NEGATIVE_FIXTURE = `import { execFile, spawn } from "node:child_process";
declare const payload: string;
const tlsOptions = { rejectUnauthorized: true };
const node = document.createElement("section");
node.textContent = payload;
export const SafeHtml = () => <section>{payload}</section>;
execFile("tool", [payload]);
spawn("tool", [payload], { shell: false });
void tlsOptions;
`;
export const SEMGREP_EXPECTED_RULES = Object.freeze([
  "mawall.javascript.no-dynamic-code-evaluation",
  "mawall.web.no-untrusted-html-sinks",
  "mawall.react.no-dangerously-set-inner-html",
  "mawall.node.no-disabled-tls-verification",
  "mawall.node.no-child-process-exec",
  "mawall.node.no-child-process-shell",
]);

const FULL_SHA = /^[0-9a-f]{40}$/u;

// ─────────────────────────────────────────────────────── log e execucao ──

/**
 * Log de evidencia: append-only, nunca sobrescreve (`wx`), sha256 calculado
 * sobre exatamente os bytes gravados.
 */
export function createEvidenceLog(path) {
  mkdirSync(dirname(path), { recursive: true });
  const fd = openSync(path, "wx");
  const hash = createHash("sha256");
  let bytes = 0;
  let closed = null;
  const write = (chunk) => {
    if (closed) throw new Error("log de evidencia ja fechado");
    const buffer = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(String(chunk), "utf8");
    writeSync(fd, buffer);
    hash.update(buffer);
    bytes += buffer.length;
  };
  return {
    path,
    write,
    section(title) {
      write(`\n===== ${title} =====\n`);
    },
    close() {
      if (!closed) {
        closeSync(fd);
        closed = { sha256: hash.digest("hex"), bytes };
      }
      return closed;
    },
  };
}

/**
 * Executor com "tee": cada byte vai para o terminal e para o log de
 * evidencia. `capture` guarda o stdout (para JSON do Semgrep) e, nesse caso,
 * nao o ecoa no terminal.
 */
export function createStreamingExec({
  log = null,
  echo = true,
  env = process.env,
} = {}) {
  return (command, args, { cwd, capture = false, extraEnv = {} } = {}) =>
    new Promise((resolvePromise) => {
      const started = Date.now();
      log?.section(`$ ${[command, ...args].join(" ")}  (cwd: ${cwd})`);
      const executable = command === "node" ? process.execPath : command;
      const child = spawn(executable, args, {
        cwd,
        env: { ...env, ...extraEnv },
        stdio: ["ignore", "pipe", "pipe"],
        // `pnpm.cmd` precisa do shell no Windows; o resto recebe argv cru.
        shell: process.platform === "win32" && command === "pnpm",
        windowsHide: true,
      });
      const captured = [];
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        const seconds = Number(((Date.now() - started) / 1000).toFixed(1));
        log?.write(
          `\n[saida ${result.exit ?? "nula"}${result.signal ? ` sinal ${result.signal}` : ""} em ${seconds}s]\n`,
        );
        resolvePromise({
          ...result,
          seconds,
          stdout: Buffer.concat(captured).toString("utf8"),
        });
      };
      child.stdout.on("data", (chunk) => {
        log?.write(chunk);
        if (capture) captured.push(chunk);
        else if (echo) process.stdout.write(chunk);
      });
      child.stderr.on("data", (chunk) => {
        log?.write(chunk);
        if (echo) process.stderr.write(chunk);
      });
      child.on("error", (error) =>
        finish({
          exit: null,
          signal: null,
          error: error.code ?? error.message,
        }),
      );
      child.on("close", (code, signal) =>
        finish({ exit: code, signal: signal ?? null, error: null }),
      );
    });
}

// ──────────────────────────────────────────────────────────── faixas ──

export function lane({
  required,
  status,
  command = null,
  exit = null,
  seconds = null,
  detail = null,
  base = null,
}) {
  return { required, status, command, exit, seconds, detail, base };
}

export function codeqlLane() {
  return lane({
    required: false,
    status: "SEM_EQUIVALENTE_LOCAL",
    detail:
      "CodeQL exige GitHub Code Security; a CLI nao e licenciada para este repositorio privado fora do GitHub. Sem cobertura local; ver a decisao do dono.",
  });
}

export function notRequiredLane() {
  return lane({
    required: false,
    status: "NAO_REQUERIDO",
    detail: "o planner do gate nao exigiu esta faixa para o diff",
  });
}

export async function dockerAvailable(exec, cwd) {
  const result = await exec(
    "docker",
    ["version", "--format", "{{.Server.Version}}"],
    {
      cwd,
      capture: true,
    },
  );
  return result.exit === 0 && result.stdout.trim().length > 0;
}

const dockerHardening = (tmpfsSize, { noexec }) => [
  "--rm",
  "--cap-drop",
  "ALL",
  "--security-opt",
  "no-new-privileges",
  "--read-only",
  "--user",
  "65534:65534",
  "--tmpfs",
  `/tmp:rw,${noexec ? "noexec," : ""}nosuid,nodev,size=${tmpfsSize},mode=1777`,
  "--env",
  "HOME=/tmp",
];

const bindReadOnly = (source, target) => [
  "--mount",
  `type=bind,source=${source},target=${target},readonly`,
];

export function semgrepDockerArgs({ mounts, fixtureRoot, targetArgs }) {
  return [
    "run",
    "--network",
    "none",
    ...dockerHardening("128m", { noexec: true }),
    "--env",
    "XDG_CACHE_HOME=/tmp",
    ...mounts,
    ...bindReadOnly(fixtureRoot, "/fixtures"),
    "--workdir",
    "/src",
    "--entrypoint",
    "semgrep",
    SEMGREP_IMAGE,
    "scan",
    "--config",
    SEMGREP_RULES,
    "--strict",
    // The 400 KB browser harness exceeds Semgrep's 5 s rule/file default on
    // Windows bind mounts. Keep a finite budget and still fail on any timeout.
    "--timeout=30",
    "--jobs=4",
    "--metrics=off",
    "--disable-version-check",
    ...targetArgs,
  ];
}

/** Julga o JSON do Semgrep do repositorio: saida 0, zero achados, zero erros. */
export function judgeSemgrepRepoReport(exit, stdout) {
  let report;
  try {
    report = JSON.parse(stdout);
  } catch {
    return { ok: false, detail: `JSON do Semgrep ilegivel (saida ${exit})` };
  }
  const results = Array.isArray(report?.results) ? report.results : null;
  const errors = Array.isArray(report?.errors) ? report.errors : null;
  if (results === null || errors === null) {
    return { ok: false, detail: "JSON do Semgrep sem results/errors" };
  }
  if (exit === 0 && results.length === 0 && errors.length === 0) {
    return { ok: true, detail: "zero achados, zero erros de parser" };
  }
  const achados = results
    .slice(0, 5)
    .map(
      (result) =>
        `${result.check_id} em ${result.path}:${result.start?.line ?? "?"}`,
    );
  const erros = errors
    .slice(0, 5)
    .map((error) => `${error.type ?? "erro"} em ${error.path ?? "?"}`);
  return {
    ok: false,
    detail: `saida ${exit}, ${results.length} achado(s), ${errors.length} erro(s): ${[...achados, ...erros].join("; ")}`,
  };
}

export async function runSemgrepLane({
  repoRoot,
  exec,
  git,
  required = true,
  platform = process.platform,
}) {
  const command = `docker run ${SEMGREP_IMAGE} semgrep scan --config ${SEMGREP_RULES} --strict (fixtures + restaurant-os)`;
  if (!(await dockerAvailable(exec, repoRoot))) {
    return lane({
      required,
      status: "INDISPONIVEL",
      command,
      detail: "docker indisponivel (daemon fora do ar ou ausente)",
    });
  }
  const { mounts, problem, cleanup } = repositoryMounts({
    repoRoot,
    git,
    platform,
    target: "/src",
  });
  if (problem)
    return lane({ required, status: "INDISPONIVEL", command, detail: problem });
  const fixtureRoot = mkdtempSync(join(tmpdir(), "mawall-semgrep-fixtures-"));
  let seconds = 0;
  try {
    writeFileSync(
      join(fixtureRoot, "positive.tsx"),
      SEMGREP_POSITIVE_FIXTURE,
      "utf8",
    );
    writeFileSync(
      join(fixtureRoot, "negative.tsx"),
      SEMGREP_NEGATIVE_FIXTURE,
      "utf8",
    );
    // O scanner roda como UID sem privilegio: fixtures imutaveis e legiveis.
    chmodSync(join(fixtureRoot, "positive.tsx"), 0o444);
    chmodSync(join(fixtureRoot, "negative.tsx"), 0o444);
    chmodSync(fixtureRoot, 0o555);

    const run = (targetArgs, options = {}) =>
      exec("docker", semgrepDockerArgs({ mounts, fixtureRoot, targetArgs }), {
        cwd: repoRoot,
        ...options,
      });

    const positive = await run(
      ["--error", "--json", "/fixtures/positive.tsx"],
      { capture: true },
    );
    seconds += positive.seconds;
    if (positive.exit !== 1) {
      return lane({
        required,
        status: "FAIL",
        command,
        exit: positive.exit,
        seconds,
        detail: `fixture insegura deveria sair 1 (achados), saiu ${positive.exit}`,
      });
    }
    const missing = SEMGREP_EXPECTED_RULES.filter(
      (rule) => !positive.stdout.includes(rule),
    );
    if (missing.length > 0) {
      return lane({
        required,
        status: "FAIL",
        command,
        exit: positive.exit,
        seconds,
        detail: `fixture insegura nao exercitou: ${missing.join(", ")}`,
      });
    }

    const negative = await run(["--error", "/fixtures/negative.tsx"]);
    seconds += negative.seconds;
    if (negative.exit !== 0) {
      return lane({
        required,
        status: "FAIL",
        command,
        exit: negative.exit,
        seconds,
        detail: `fixture segura deveria sair 0, saiu ${negative.exit}`,
      });
    }

    const repository = await run(["--error", "--json", "restaurant-os"], {
      capture: true,
    });
    seconds += repository.seconds;
    const verdict = judgeSemgrepRepoReport(repository.exit, repository.stdout);
    return lane({
      required,
      status: verdict.ok ? "PASS" : "FAIL",
      command,
      exit: repository.exit,
      seconds: Number(seconds.toFixed(1)),
      detail: verdict.detail,
    });
  } finally {
    try {
      chmodSync(fixtureRoot, 0o755);
    } catch {
      // limpeza best-effort
    }
    rmSync(fixtureRoot, { recursive: true, force: true });
    cleanup?.();
  }
}

/**
 * Montagens do repositorio para os scanners. Numa worktree ligada, `.git` e
 * um arquivo que aponta para o diretorio comum por caminho ABSOLUTO do host;
 * no Linux/macOS esse diretorio e montado no mesmo caminho dentro do
 * container, para o scanner enxergar o mesmo repositorio que o CI enxergava.
 * No Windows, um gitfile temporario aponta para a montagem somente leitura
 * do commonDir. O gitfile original e o checkout permanecem intactos.
 */
export function mountsForRepository({
  repoRoot,
  gitDir,
  commonDir,
  platform = process.platform,
  target,
  gitRedirectFile,
}) {
  const mounts = bindReadOnly(repoRoot, target);
  const linkedWorktree = gitDir !== commonDir;
  if (!linkedWorktree) return { mounts, problem: null };
  if (platform === "win32") {
    if (gitRedirectFile && windowsWorktreeSuffix(commonDir, gitDir)) {
      return {
        mounts: [
          ...mounts,
          ...bindReadOnly(commonDir, "/git-common"),
          ...bindReadOnly(gitRedirectFile, `${target}/.git`),
        ],
        problem: null,
      };
    }
    return {
      mounts,
      problem: "worktree ligada no Windows sem gitfile traduzido verificavel",
    };
  }
  return {
    mounts: [...mounts, ...bindReadOnly(commonDir, commonDir)],
    problem: null,
  };
}

export function repositoryMounts({
  repoRoot,
  git,
  platform = process.platform,
  target,
}) {
  const gitDir = git.text(["rev-parse", "--path-format=absolute", "--git-dir"]);
  const commonDir = git.text([
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]);
  if (platform === "win32" && gitDir !== commonDir) {
    const suffix = windowsWorktreeSuffix(commonDir, gitDir);
    if (!suffix)
      return {
        mounts: [],
        problem:
          "Windows worktree metadata is outside the expected commonDir/worktrees directory",
      };
    const temporary = mkdtempSync(join(tmpdir(), "mawall-scan-gitfile-"));
    const gitRedirectFile = join(temporary, "gitfile");
    writeFileSync(gitRedirectFile, `gitdir: /git-common/${suffix}\n`);
    return {
      ...mountsForRepository({
        repoRoot,
        gitDir,
        commonDir,
        platform,
        target,
        gitRedirectFile,
      }),
      cleanup: () => {
        unlinkSync(gitRedirectFile);
        rmdirSync(temporary);
      },
    };
  }
  return mountsForRepository({ repoRoot, gitDir, commonDir, platform, target });
}

export function windowsWorktreeSuffix(commonDir, gitDir) {
  const suffix = win32.relative(commonDir, gitDir).replaceAll("\\", "/");
  return /^worktrees\/[A-Za-z0-9._-]+$/u.test(suffix) &&
    !suffix.endsWith("/..") &&
    !suffix.endsWith("/.")
    ? suffix
    : null;
}

export function trufflehogDockerArgs({ mounts, base, head }) {
  return [
    "run",
    ...dockerHardening("2g", { noexec: false }),
    "--env",
    "TMPDIR=/tmp",
    ...mounts,
    "--workdir",
    "/tmp",
    TRUFFLEHOG_IMAGE,
    "git",
    "file:///repo",
    "--since-commit",
    base,
    "--branch",
    head,
    "--fail",
    "--no-update",
    "--results=verified,unknown",
    "--fail-on-scan-errors",
  ];
}

/**
 * TruffleHog reads <source>/.git/index before cloning; a linked worktree's
 * gitfile is not accepted by that reader, even when native Git resolves it.
 * Fetch complete ancestry into a private, ordinary repository using the
 * host's Git, which understands its own worktree metadata. Only the two exact
 * refs and committed files are copied; source refs/index and dirty files stay
 * untouched. No depth, filter, shared object store or detector exclusion.
 */
export async function materializeSecretScanRepository({
  repoRoot,
  base,
  head,
  exec,
}) {
  if (!FULL_SHA.test(base ?? "") || !FULL_SHA.test(head ?? "")) {
    throw new Error("SECRET_SCAN_SNAPSHOT_REQUIRES_EXACT_COMMITS");
  }
  const temporaryRoot = resolve(tmpdir());
  const snapshotRoot = mkdtempSync(join(temporaryRoot, "mawall-secret-scan-"));
  const hooksRoot = join(snapshotRoot, "empty-hooks");
  mkdirSync(hooksRoot);
  const configPath = join(hooksRoot, "config");
  writeFileSync(configPath, "");
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    if (
      dirname(resolve(snapshotRoot)) !== temporaryRoot ||
      !basename(snapshotRoot).startsWith("mawall-secret-scan-")
    ) {
      throw new Error("SECRET_SCAN_SNAPSHOT_CLEANUP_OUTSIDE_TEMP");
    }
    rmSync(snapshotRoot, {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 100,
    });
    cleaned = true;
  };
  let seconds = 0;
  const run = async (stage, args, expected = null) => {
    const result = await exec(
      "git",
      [
        "-c",
        `core.hooksPath=${hooksRoot}`,
        "-c",
        "core.autocrlf=false",
        "-c",
        "protocol.allow=never",
        "-c",
        "protocol.file.allow=always",
        ...args,
      ],
      {
        cwd: snapshotRoot,
        capture: true,
        extraEnv: {
          GIT_OPTIONAL_LOCKS: "0",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: configPath,
          GIT_TERMINAL_PROMPT: "0",
          // A developer's inherited Git context must not redirect writes
          // from the private snapshot to the source checkout/index.
          GIT_DIR: undefined,
          GIT_COMMON_DIR: undefined,
          GIT_WORK_TREE: undefined,
          GIT_INDEX_FILE: undefined,
          GIT_OBJECT_DIRECTORY: undefined,
          GIT_ALTERNATE_OBJECT_DIRECTORIES: undefined,
          GIT_CONFIG: undefined,
          GIT_CONFIG_PARAMETERS: undefined,
          GIT_CONFIG_COUNT: undefined,
        },
      },
    );
    seconds += result.seconds ?? 0;
    if (
      result.exit !== 0 ||
      (expected !== null && result.stdout.trim() !== expected)
    ) {
      throw new Error(
        `SECRET_SCAN_SNAPSHOT_${stage}_FAILED:${result.exit ?? result.error}`,
      );
    }
  };
  try {
    await run("INIT", ["init", "--quiet", "--template=", "."]);
    await run("FETCH", [
      "fetch",
      "--quiet",
      "--no-tags",
      "--no-recurse-submodules",
      "--no-write-fetch-head",
      "--no-auto-maintenance",
      "--",
      pathToFileURL(resolve(repoRoot)).href,
      `${base}:refs/heads/scan-base`,
      `${head}:refs/heads/scan-head`,
    ]);
    await run("BASE", ["rev-parse", "refs/heads/scan-base^{commit}"], base);
    await run("HEAD", ["rev-parse", "refs/heads/scan-head^{commit}"], head);
    await run("HISTORY", ["rev-parse", "--is-shallow-repository"], "false");
    await run("CHECKOUT", ["checkout", "--quiet", "--detach", head]);
    return {
      snapshotRoot,
      mounts: bindReadOnly(snapshotRoot, "/repo"),
      cleanup,
      seconds: Number(seconds.toFixed(1)),
    };
  } catch (error) {
    cleanup();
    throw error;
  }
}

export async function runSecretScanLane({
  repoRoot,
  base,
  head,
  exec,
  git,
  required = true,
}) {
  const command = `docker run ${TRUFFLEHOG_IMAGE} git file:///repo --since-commit <base> --branch <head> --fail --results=verified,unknown`;
  if (!FULL_SHA.test(base ?? "") || !FULL_SHA.test(head ?? "")) {
    return lane({
      required,
      status: "FAIL",
      command,
      detail:
        "sem base/head exatos: rode `git fetch origin main` (o intervalo e base..head)",
    });
  }
  if (!(await dockerAvailable(exec, repoRoot))) {
    return lane({
      required,
      status: "INDISPONIVEL",
      command,
      base,
      detail: "docker indisponivel (daemon fora do ar ou ausente)",
    });
  }
  const gitDir = git.text(["rev-parse", "--path-format=absolute", "--git-dir"]);
  const commonDir = git.text([
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]);
  let repository;
  try {
    repository =
      gitDir === commonDir
        ? { mounts: bindReadOnly(repoRoot, "/repo"), seconds: 0 }
        : await materializeSecretScanRepository({ repoRoot, base, head, exec });
  } catch (error) {
    return lane({
      required,
      status: "FAIL",
      command,
      base,
      detail: error.message,
    });
  }
  let result;
  try {
    result = await exec(
      "docker",
      trufflehogDockerArgs({ mounts: repository.mounts, base, head }),
      { cwd: repoRoot },
    );
  } finally {
    repository.cleanup?.();
  }
  return lane({
    required,
    status: result.exit === 0 ? "PASS" : "FAIL",
    command,
    exit: result.exit,
    seconds: Number((repository.seconds + result.seconds).toFixed(1)),
    base,
    detail:
      result.exit === 0
        ? `intervalo ${base.slice(0, 12)}..${head.slice(0, 12)} sem segredo verificado ou desconhecido`
        : `TruffleHog saiu ${result.exit ?? result.error}: ha achado ou erro de varredura (ver log)`,
  });
}

export async function runDependencyAuditLane({
  projectRoot,
  exec,
  required = true,
}) {
  const command = "pnpm audit --audit-level=moderate";
  const result = await exec("pnpm", ["audit", "--audit-level=moderate"], {
    cwd: projectRoot,
  });
  return lane({
    required,
    status: result.exit === 0 ? "PASS" : "FAIL",
    command,
    exit: result.exit,
    seconds: result.seconds,
    detail:
      result.exit === 0
        ? "lockfile sem vulnerabilidade moderada ou maior"
        : "vulnerabilidade moderada+ no lockfile, ou registry inalcancavel (ver log)",
  });
}

export async function runProgramTruthLane({
  projectRoot,
  exec,
  required = true,
}) {
  const command =
    "node ./scripts/materialize-program-truth-baseline.mjs && node ./scripts/check-program-truth.mjs";
  const materialize = await exec(
    "node",
    ["./scripts/materialize-program-truth-baseline.mjs"],
    { cwd: projectRoot },
  );
  if (materialize.exit !== 0) {
    return lane({
      required,
      status: "FAIL",
      command,
      exit: materialize.exit,
      seconds: materialize.seconds,
      detail: "materializacao do baseline falhou",
    });
  }
  const check = await exec("node", ["./scripts/check-program-truth.mjs"], {
    cwd: projectRoot,
  });
  return lane({
    required,
    status: check.exit === 0 ? "PASS" : "FAIL",
    command,
    exit: check.exit,
    seconds: Number((materialize.seconds + check.seconds).toFixed(1)),
    detail:
      check.exit === 0
        ? "docs/program/ ancorado e autoconsistente"
        : "check:program-truth reprovou (ver log)",
  });
}

/**
 * Roda as faixas exigidas por `required` (ver `requiredLanesForPlan`). Faixa
 * nao exigida nao roda e sai `NAO_REQUERIDO`; CodeQL sai sempre
 * `SEM_EQUIVALENTE_LOCAL`.
 */
export async function runSecurityLanes({
  repoRoot,
  projectRoot,
  base,
  head,
  required,
  exec,
  git,
  platform,
}) {
  return {
    programTruth: required.programTruth
      ? await runProgramTruthLane({ projectRoot, exec })
      : notRequiredLane(),
    semgrep: required.semgrep
      ? await runSemgrepLane({ repoRoot, exec, git, platform })
      : notRequiredLane(),
    dependencyAudit: required.dependencyAudit
      ? await runDependencyAuditLane({ projectRoot, exec })
      : notRequiredLane(),
    secretScan: required.secretScan
      ? await runSecretScanLane({ repoRoot, base, head, exec, git, platform })
      : notRequiredLane(),
    codeql: codeqlLane(),
  };
}
