#!/usr/bin/env node
/**
 * Atestacao do gate local — `pnpm gate:attest`.
 *
 * Roda `gate:local -- --required` (53 etapas, Postgres + Redis reais) e as
 * faixas de seguranca do antigo job obrigatorio do `security.yml`, num commit
 * EXATO com a arvore LIMPA, e grava a prova legivel por maquina que substitui
 * o check-run do GitHub Actions (decisao do dono de 09/10/2026:
 * `docs/releases/ci-local-decisao-do-dono-2026-10-09.md`).
 *
 * Uso (de `restaurant-os/`):
 *   pnpm gate:attest                       # HEAD atual, base origin/main
 *   pnpm gate:attest -- --sha=<40 hex>     # recusa se HEAD nao for este SHA
 *   pnpm gate:attest -- --base=<rev>       # base do diff (padrao origin/main)
 *   pnpm gate:attest -- --fail-fast        # repassa ao gate
 *   pnpm gate:attest -- --commit           # commita so a atestacao PASS
 *
 * RECUSA (saida 2, nada executado, nada gravado) quando:
 *  - ha QUALQUER mudanca rastreada, em stage, ou arquivo nao ignorado fora do
 *    Git (`git status --porcelain --untracked-files=all` nao vazio);
 *  - Node/pnpm divergem do que o PROPRIO commit fixa (`engines.node`,
 *    `packageManager`);
 *  - falta TEST_DATABASE_URL ou REDIS_URL (os valores nunca sao gravados);
 *  - a base do diff nao resolve (rode `git fetch origin main`).
 *
 * SAIDA 0 = atestacao PASS gravada em `docs/releases/evidence/gate/`; SAIDA 1 =
 * atestacao FAIL gravada SO em `artifacts/gate-attest/<sha>/` (ignorado pelo
 * Git), para que a falha fique preservada sem sujar a arvore da proxima
 * tentativa. O log integral fica em `artifacts/gate-attest/<sha>/` e a
 * atestacao guarda o sha256 dele.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  ATTESTATION_DIR,
  ATTESTATION_KIND,
  ATTESTATION_PREFIX,
  ATTESTATION_SCHEMA_VERSION,
  GATE_COMMAND,
  GATE_SCRIPT_PATH,
  INSTALL_COMMAND,
  OWNER_DECISION_PATH,
  REQUIRED_ENVIRONMENT,
  SUBJECT_ALGORITHM,
  attestationFileName,
  attestationShapeProblems,
  catalogSha256,
  compactTimestamp,
  computeSubject,
  createGitRunner,
  expectedToolchainAt,
  firstParent,
  intrinsicProblems,
  planWithGateLocal,
  requiredLanesForPlan,
  resolveCommit,
  serializeAttestation,
} from "./lib/gate-attestation.mjs";
import {
  createEvidenceLog,
  createStreamingExec,
  runSecurityLanes,
} from "./lib/security-local.mjs";
import { GATE_STEP_GREEN_STATUSES } from "./lib/gate-local-report.mjs";

const PLANNER_SCRIPT = fileURLToPath(
  new URL("./gate-local.mjs", import.meta.url),
);

export class AttestationRefusal extends Error {
  constructor(code, message, details = []) {
    super(message);
    this.name = "AttestationRefusal";
    this.code = code;
    this.details = details;
  }
}

export function parseAttestArguments(argv) {
  const options = {
    sha: null,
    base: "origin/main",
    failFast: false,
    commit: false,
  };
  for (const argument of argv) {
    if (argument === "--") continue;
    if (argument === "--fail-fast") options.failFast = true;
    else if (argument === "--commit") options.commit = true;
    else if (argument.startsWith("--sha=")) options.sha = argument.slice(6);
    else if (argument.startsWith("--base=")) options.base = argument.slice(7);
    else
      throw new AttestationRefusal(
        "ARGUMENTO_DESCONHECIDO",
        `argumento desconhecido: ${argument}`,
      );
  }
  if (options.sha !== null && !/^[0-9a-f]{40}$/u.test(options.sha)) {
    throw new AttestationRefusal(
      "SHA_INVALIDO",
      "--sha exige o SHA completo de 40 hex",
    );
  }
  if (!options.base)
    throw new AttestationRefusal("BASE_INVALIDA", "--base vazio");
  return options;
}

const porcelainEntries = (buffer) =>
  buffer.toString("utf8").split("\0").filter(Boolean);

/** Le o relatorio do gate (ou nada, se o gate recusou antes de cria-lo). */
function readGateReport(path) {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

export function gateSectionFromReport({ report, run, scriptBlob, failFast }) {
  const etapas = Array.isArray(report?.etapas) ? report.etapas : [];
  const steps = etapas.map((etapa) => ({
    index: etapa.indice,
    name: etapa.nome,
    status: etapa.status,
    exit: etapa.codigo ?? null,
    signal: etapa.sinal ?? null,
    seconds: etapa.segundos ?? null,
  }));
  return {
    command: GATE_COMMAND,
    script: GATE_SCRIPT_PATH,
    scriptBlob,
    exit: run?.exit ?? null,
    signal: run?.signal ?? null,
    seconds: run?.seconds ?? null,
    report: report ? String(report.resultado) : "AUSENTE",
    mode: report ? String(report.modo) : "desconhecido",
    failFast,
    stepsTotal: steps.length,
    stepsPassed: steps.filter((step) =>
      GATE_STEP_GREEN_STATUSES.includes(step.status),
    ).length,
    catalogSha256: etapas.length > 0 ? catalogSha256(etapas) : null,
    steps,
  };
}

async function probeToolchain(exec, projectRoot, git) {
  const pnpm = await exec("pnpm", ["--version"], {
    cwd: projectRoot,
    capture: true,
  });
  const pnpmNode = await exec("pnpm", ["exec", "node", "--version"], {
    cwd: projectRoot,
    capture: true,
  });
  return {
    node: process.version,
    pnpm: pnpm.exit === 0 ? pnpm.stdout.trim() : "indisponivel",
    pnpmNode: pnpmNode.exit === 0 ? pnpmNode.stdout.trim() : "indisponivel",
    git: git.tryText(["--version"]) ?? "indisponivel",
  };
}

/**
 * Executa a atestacao. `deps` existe para os testes trocarem git, executor,
 * relogio e ambiente; o CLI usa os reais.
 */
export async function runGateAttestation(options, deps = {}) {
  const env = deps.env ?? process.env;
  const cwd = deps.cwd ?? process.cwd();
  const now = deps.now ?? (() => new Date());
  const platform = deps.platform ?? process.platform;
  const arch = deps.arch ?? process.arch;
  const say = deps.say ?? ((line) => console.log(line));
  const git = deps.git ?? createGitRunner({ cwd, env });
  const planFor =
    deps.planFor ??
    ((base, head) =>
      planWithGateLocal({
        plannerScript: PLANNER_SCRIPT,
        cwd: projectRootOf(git),
        base,
        head,
        env,
      }));

  const repoRoot = resolve(git.text(["rev-parse", "--show-toplevel"]));
  const projectRoot = join(repoRoot, "restaurant-os");

  // 1. Identidade exata.
  const head = resolveCommit(git, "HEAD");
  if (!head)
    throw new AttestationRefusal("SEM_HEAD", "HEAD nao aponta para um commit");
  if (options.sha && options.sha !== head) {
    throw new AttestationRefusal(
      "SHA_DIVERGENTE",
      `HEAD e ${head}, nao ${options.sha}`,
    );
  }

  // 2. Arvore limpa: nada rastreado alterado, nada em stage, nenhum arquivo
  //    nao ignorado fora do Git (um .ts solto entraria no build e no teste).
  const dirty = porcelainEntries(
    git.buffer([
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      "--ignore-submodules=none",
    ]),
  );
  if (dirty.length > 0) {
    throw new AttestationRefusal(
      "ARVORE_SUJA",
      `a arvore nao esta limpa (${dirty.length} entrada(s)); commite, descarte ou ignore antes de atestar`,
      dirty.slice(0, 20),
    );
  }

  // 3. Toolchain fixada PELO commit.
  const expected = expectedToolchainAt(git, head);
  if (expected.problems.length > 0) {
    throw new AttestationRefusal(
      "TOOLCHAIN_DO_COMMIT_INVALIDA",
      "manifesto de toolchain invalido no commit",
      expected.problems,
    );
  }
  const probeExec =
    deps.exec ?? createStreamingExec({ log: null, echo: false, env });
  const actual =
    deps.toolchain ?? (await probeToolchain(probeExec, projectRoot, git));
  const toolchainProblems = [];
  if (actual.node !== `v${expected.node}`)
    toolchainProblems.push(`node ${actual.node} != v${expected.node}`);
  if (actual.pnpm !== expected.pnpm)
    toolchainProblems.push(`pnpm ${actual.pnpm} != ${expected.pnpm}`);
  if (actual.pnpmNode !== actual.node)
    toolchainProblems.push(`node do pnpm ${actual.pnpmNode} != ${actual.node}`);
  if (toolchainProblems.length > 0) {
    throw new AttestationRefusal(
      "TOOLCHAIN_DIVERGENTE",
      "toolchain diferente da fixada pelo commit",
      toolchainProblems,
    );
  }

  // 4. Ambiente do modo required (so presenca; valor nunca e gravado).
  const missing = REQUIRED_ENVIRONMENT.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new AttestationRefusal(
      "AMBIENTE_INCOMPLETO",
      `defina ${missing.join(" e ")} (Postgres/Redis locais de teste)`,
      missing,
    );
  }

  // 5. Base do diff (planner + intervalo da varredura de segredo). Commit que
  //    ja esta na base (atestar um estado existente da main) usa o primeiro
  //    pai: o diff e o que ele trouxe, como na verificacao.
  let baseSha = git.tryText(["merge-base", head, options.base]);
  if (baseSha === head) baseSha = firstParent(git, head);
  if (!baseSha || !/^[0-9a-f]{40}$/u.test(baseSha)) {
    throw new AttestationRefusal(
      "BASE_INDISPONIVEL",
      `nao achei merge-base de HEAD com ${options.base}; rode \`git fetch origin main\` ou passe --base=<rev>`,
    );
  }

  // 6. Sujeito e plano, antes de qualquer execucao.
  const subject = computeSubject(git, head);
  const plan = planFor(baseSha, head);
  const required = requiredLanesForPlan(plan);
  const scriptBlob = git.tryText(["rev-parse", `${head}:${GATE_SCRIPT_PATH}`]);
  const branch = git.tryText(["symbolic-ref", "--quiet", "--short", "HEAD"]);

  const startedDate = now();
  const started = startedDate.toISOString();
  const stamp = compactTimestamp(started);
  const artifactsDir = join(projectRoot, "artifacts", "gate-attest", head);
  mkdirSync(artifactsDir, { recursive: true });
  const logPath = join(artifactsDir, `${stamp}.log`);
  const reportPath = join(artifactsDir, `${stamp}.gate-report.json`);
  const log = (deps.createLog ?? createEvidenceLog)(logPath);
  const exec = deps.exec ?? createStreamingExec({ log, echo: true, env });
  log.section(`gate:attest ${head} base ${baseSha} inicio ${started}`);

  say(
    `[gate:attest] commit ${head} (sujeito ${subject.digest.slice(0, 16)}), base ${baseSha.slice(0, 12)}.`,
  );
  say(
    `[gate:attest] faixas exigidas pelo diff: ${Object.entries(required)
      .filter(([, value]) => value)
      .map(([name]) => name)
      .join(", ")}.`,
  );

  // 7. Instalacao congelada, gate required e faixas de seguranca.
  const install = await exec("pnpm", ["install", "--frozen-lockfile"], {
    cwd: projectRoot,
  });
  let gateRun = null;
  if (install.exit === 0) {
    gateRun = await exec(
      "node",
      [
        "./scripts/gate-local.mjs",
        "--required",
        `--report-json=${reportPath}`,
        ...(options.failFast ? ["--fail-fast"] : []),
      ],
      { cwd: projectRoot },
    );
  } else {
    say("[gate:attest] instalacao congelada falhou; o gate nao foi executado.");
  }
  const report = gateRun ? readGateReport(reportPath) : null;
  const gate = gateSectionFromReport({
    report,
    run: gateRun,
    scriptBlob,
    failFast: options.failFast,
  });

  const lanes = await (deps.runLanes ?? runSecurityLanes)({
    repoRoot,
    projectRoot,
    base: baseSha,
    head,
    required,
    exec,
    git,
    platform,
  });

  // 8. Estado final: HEAD igual, nada rastreado alterado pelo gate.
  const after = resolveCommit(git, "HEAD");
  const trackedAtEnd = git
    .raw(["status", "--porcelain=v1", "--untracked-files=no"])
    .trimEnd();
  const untrackedCreated = porcelainEntries(
    git.buffer(["status", "--porcelain=v1", "-z", "--untracked-files=all"]),
  )
    .filter((entry) => entry.startsWith("?? "))
    .map((entry) => entry.slice(3))
    .slice(0, 50);
  const finished = now().toISOString();
  const logSummary = log.close();

  const doc = {
    schemaVersion: ATTESTATION_SCHEMA_VERSION,
    kind: ATTESTATION_KIND,
    result: "FAIL",
    problems: [],
    decision: OWNER_DECISION_PATH,
    commit: head,
    tree: subject.tree,
    subject: {
      algorithm: SUBJECT_ALGORITHM,
      excludedPrefix: ATTESTATION_PREFIX,
      digest: subject.digest,
    },
    branch,
    before: head,
    after,
    cleanBefore: true,
    trackedAtEnd,
    untrackedCreated,
    base: { ref: options.base, sha: baseSha },
    toolchain: {
      expectedNode: expected.node,
      expectedPnpm: expected.pnpm,
      packageManager: expected.packageManager,
      node: actual.node,
      pnpm: actual.pnpm,
      pnpmNode: actual.pnpmNode,
      git: actual.git,
      platform,
      arch,
    },
    environment: Object.fromEntries(
      REQUIRED_ENVIRONMENT.map((name) => [name, Boolean(env[name])]),
    ),
    started,
    finished,
    install: {
      command: INSTALL_COMMAND,
      exit: install.exit,
      signal: install.signal ?? null,
      seconds: install.seconds ?? null,
    },
    gate,
    plan,
    lanes,
    log: {
      sha256: logSummary.sha256,
      bytes: logSummary.bytes,
      localPath: relative(repoRoot, logPath).replaceAll("\\", "/"),
    },
  };

  // 9. Veredito: o MESMO criterio que a verificacao usa.
  const problems = [...attestationShapeProblems(doc)];
  if (problems.length === 0) {
    problems.push(...intrinsicProblems(doc));
    const subjectNow = after === head ? computeSubject(git, head) : null;
    if (!subjectNow || subjectNow.digest !== subject.digest)
      problems.push("SUJEITO_MUDOU_DURANTE_O_GATE");
  }
  doc.problems = [...new Set(problems)];
  doc.result = doc.problems.length === 0 ? "PASS" : "FAIL";

  // 10. Gravacao: a copia local sempre; a versionada so quando PASS.
  const fileName = attestationFileName(doc);
  const localCopy = join(artifactsDir, fileName);
  writeFileSync(localCopy, serializeAttestation(doc), {
    encoding: "utf8",
    flag: "wx",
  });
  let versioned = null;
  if (doc.result === "PASS") {
    const destination = join(repoRoot, ATTESTATION_DIR, fileName);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, serializeAttestation(doc), {
      encoding: "utf8",
      flag: "wx",
    });
    versioned = relative(repoRoot, destination).replaceAll("\\", "/");
    if (options.commit) {
      // `versioned` e relativo a RAIZ do repositorio, e o `pnpm gate:attest`
      // roda de `restaurant-os/`: sem `:(top)` o git procurava
      // `restaurant-os/restaurant-os/...` e a atestacao PASS ficava gravada e
      // sem commit (aconteceu em 10/10/2026, na primeira PASS real).
      const pathspec = `:(top)${versioned}`;
      git.text(["add", "--", pathspec]);
      git.text([
        "commit",
        "-m",
        `chore(gate): atesta ${head.slice(0, 12)} (gate local ${gate.stepsPassed}/${gate.stepsTotal})`,
        "--",
        pathspec,
      ]);
    }
  }
  return {
    doc,
    localCopy,
    versioned,
    committed: Boolean(versioned && options.commit),
  };
}

function projectRootOf(git) {
  return join(
    resolve(git.text(["rev-parse", "--show-toplevel"])),
    "restaurant-os",
  );
}

function isDirectInvocation() {
  return (
    process.argv[1] !== undefined &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  );
}

if (isDirectInvocation()) {
  try {
    const options = parseAttestArguments(process.argv.slice(2));
    const result = await runGateAttestation(options);
    const { doc } = result;
    console.log("");
    console.log(
      `[gate:attest] ${doc.result}: gate ${doc.gate.stepsPassed}/${doc.gate.stepsTotal}, faixas ${Object.entries(
        doc.lanes,
      )
        .map(([name, value]) => `${name}=${value.status}`)
        .join(" ")}.`,
    );
    console.log(
      `[gate:attest] log ${doc.log.localPath} sha256 ${doc.log.sha256}.`,
    );
    console.log(
      `[gate:attest] copia local: ${relative(process.cwd(), result.localCopy)}`,
    );
    if (doc.result === "PASS") {
      console.log(`[gate:attest] atestacao versionada: ${result.versioned}`);
      console.log(
        result.committed
          ? "[gate:attest] atestacao commitada; o sujeito do novo commit e o mesmo do commit atestado."
          : `[gate:attest] proximo passo: git add ${result.versioned} && git commit -m "chore(gate): atesta ${doc.commit.slice(0, 12)}"`,
      );
      process.exit(0);
    }
    console.error(`[gate:attest] problemas: ${doc.problems.join(", ")}`);
    process.exit(1);
  } catch (error) {
    if (error instanceof AttestationRefusal) {
      console.error(`[gate:attest] RECUSADO (${error.code}): ${error.message}`);
      for (const detail of error.details) console.error(`  - ${detail}`);
      console.error(
        "[gate:attest] nada foi executado e nenhuma atestacao foi gravada.",
      );
      process.exit(2);
    }
    throw error;
  }
}
