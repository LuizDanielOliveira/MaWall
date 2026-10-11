/**
 * Atestacao local do gate — o que substitui o check-run do GitHub Actions.
 *
 * CONTEXTO (09/10/2026). Desde 28/09/2026 todo run do GitHub Actions deste
 * repositorio termina em `startup_failure`, e o dono decidiu que o projeto
 * passa a funcionar SEM Actions (`docs/releases/ci-local-decisao-do-dono-2026-10-09.md`).
 * Sem check-run, "passou no gate" precisa de outra prova. Esta biblioteca
 * define a prova (o JSON de atestacao), onde ela mora, como ela e ligada a um
 * commit e como ela e conferida.
 *
 * LIGACAO AO COMMIT: O "SUJEITO". A atestacao e versionada dentro do proprio
 * repositorio, em `restaurant-os/docs/releases/evidence/gate/`. Isso cria um
 * ovo e galinha: commitar a atestacao muda a arvore que ela atesta. Por isso a
 * ligacao nao e o hash da arvore inteira, e sim o SUJEITO: sha256 da listagem
 * `git ls-tree -r -z --full-tree <commit>` SEM as entradas desse diretorio.
 * Consequencias:
 *
 *  - o commit que so acrescenta a atestacao tem o MESMO sujeito do commit
 *    atestado, entao a prova viaja junto com o codigo na PR;
 *  - o merge (merge commit, squash ou rebase) cuja arvore e igual a do
 *    candidato atestado — fora o diretorio de atestacoes — tem o mesmo
 *    sujeito, que e a regra que o repositorio ja usou no #418 ("arvore igual
 *    ao candidato 9c172354 que passou 53/53");
 *  - se a `main` andou e o merge combinou arvores, o sujeito muda e a
 *    atestacao deixa de valer: e preciso atualizar a branch e atestar de novo.
 *
 * O diretorio excluido so pode conter atestacoes (`<AAAAMMDDTHHMMSSZ>-<sha>.json`,
 * modo 100644). Qualquer outro arquivo ali reprova a verificacao: o que fica
 * fora do sujeito nao pode ser codigo.
 *
 * LIMITE HONESTO. A atestacao e uma DECLARACAO de quem rodou o gate, sem
 * assinatura nem executor de terceiros. Ela torna o "rodei o gate" verificavel
 * em forma (sha, arvore, toolchain, etapas, log sha256) e consistente com o
 * commit; ela nao torna impossivel forjar um JSON. Ver a decisao do dono.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, lstatSync } from "node:fs";
import { join, resolve } from "node:path";

import { parseStrictJson } from "./strict-json.mjs";

export const ATTESTATION_KIND = "mawall.gate-local.attestation";
export const ATTESTATION_SCHEMA_VERSION = 1;
export const ATTESTATION_DIR = "restaurant-os/docs/releases/evidence/gate";
export const ATTESTATION_PREFIX = `${ATTESTATION_DIR}/`;
export const ATTESTATION_FILE_PATTERN =
  /^(\d{8}T\d{6}Z)-([0-9a-f]{40})\.json$/u;
export const SUBJECT_ALGORITHM =
  "sha256(git ls-tree -r -z --full-tree) sem restaurant-os/docs/releases/evidence/gate/";
export const OWNER_DECISION_PATH =
  "restaurant-os/docs/releases/ci-local-decisao-do-dono-2026-10-09.md";
export const GATE_COMMAND = "node ./scripts/gate-local.mjs --required";
export const GATE_SCRIPT_PATH = "restaurant-os/scripts/gate-local.mjs";
export const INSTALL_COMMAND = "pnpm install --frozen-lockfile";
export const REQUIRED_ENVIRONMENT = Object.freeze([
  "TEST_DATABASE_URL",
  "REDIS_URL",
]);
export const LANE_NAMES = Object.freeze([
  "programTruth",
  "semgrep",
  "dependencyAudit",
  "secretScan",
  "codeql",
]);
export const LANE_STATUSES = Object.freeze([
  "PASS",
  "FAIL",
  "NAO_REQUERIDO",
  "INDISPONIVEL",
  "SEM_EQUIVALENTE_LOCAL",
]);
export const PLAN_FLAG_KEYS = Object.freeze([
  "ci_mode",
  "dependencies",
  "semgrep",
  "secret_scan",
  "program_truth",
  "contract_check",
  "workflow_lint",
]);
const MAX_ATTESTATION_BYTES = 256 * 1024;
const FULL_SHA = /^[0-9a-f]{40}$/u;
const SHA256_HEX = /^[0-9a-f]{64}$/u;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u;
const VERSION = /^\d+\.\d+\.\d+$/u;
const GREEN_STEP = new Set(["OK", "OK_DIVIDA_CONTIDA"]);

const TOP_KEYS = Object.freeze([
  "schemaVersion",
  "kind",
  "result",
  "problems",
  "decision",
  "commit",
  "tree",
  "subject",
  "branch",
  "before",
  "after",
  "cleanBefore",
  "trackedAtEnd",
  "untrackedCreated",
  "base",
  "toolchain",
  "environment",
  "started",
  "finished",
  "install",
  "gate",
  "plan",
  "lanes",
  "log",
]);
const SUBJECT_KEYS = Object.freeze(["algorithm", "excludedPrefix", "digest"]);
const BASE_KEYS = Object.freeze(["ref", "sha"]);
const TOOLCHAIN_KEYS = Object.freeze([
  "expectedNode",
  "expectedPnpm",
  "packageManager",
  "node",
  "pnpm",
  "pnpmNode",
  "git",
  "platform",
  "arch",
]);
const INSTALL_KEYS = Object.freeze(["command", "exit", "signal", "seconds"]);
const GATE_KEYS = Object.freeze([
  "command",
  "script",
  "scriptBlob",
  "exit",
  "signal",
  "seconds",
  "report",
  "mode",
  "failFast",
  "stepsTotal",
  "stepsPassed",
  "catalogSha256",
  "steps",
]);
const STEP_KEYS = Object.freeze([
  "index",
  "name",
  "status",
  "exit",
  "signal",
  "seconds",
]);
const PLAN_KEYS = Object.freeze([
  ...PLAN_FLAG_KEYS,
  "reason",
  "base",
  "head",
  "changedPaths",
]);
const LANE_KEYS = Object.freeze([
  "required",
  "status",
  "command",
  "exit",
  "seconds",
  "detail",
  "base",
]);
const LOG_KEYS = Object.freeze(["sha256", "bytes", "localPath"]);

// ────────────────────────────────────────────────────────────────── git ──

/**
 * Executor git sincronico. `GIT_NO_REPLACE_OBJECTS` impede que um
 * `refs/replace/*` local troque o objeto que esta sendo verificado.
 */
export function createGitRunner({ cwd, env = process.env } = {}) {
  const gitEnv = {
    ...env,
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_OPTIONAL_LOCKS: "0",
  };
  const run = (args, encoding) =>
    execFileSync("git", args, {
      cwd,
      env: gitEnv,
      encoding,
      maxBuffer: 512 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  return {
    cwd,
    env: gitEnv,
    text: (args) => run(args, "utf8").trim(),
    raw: (args) => run(args, "utf8"),
    buffer: (args) => run(args, "buffer"),
    ok: (args) => {
      try {
        run(args, "utf8");
        return true;
      } catch {
        return false;
      }
    },
    tryText: (args) => {
      try {
        return run(args, "utf8").trim();
      } catch {
        return null;
      }
    },
  };
}

export function resolveCommit(git, revision) {
  const sha = git.tryText(["rev-parse", "--verify", `${revision}^{commit}`]);
  return sha && FULL_SHA.test(sha) ? sha : null;
}

export function firstParent(git, commit) {
  const parent = git.tryText(["rev-parse", "--verify", `${commit}^1^{commit}`]);
  return parent && FULL_SHA.test(parent) ? parent : null;
}

export function isAncestor(git, ancestor, descendant) {
  return git.ok(["merge-base", "--is-ancestor", ancestor, descendant]);
}

export function commitExists(git, sha) {
  return (
    FULL_SHA.test(sha ?? "") && git.ok(["cat-file", "-e", `${sha}^{commit}`])
  );
}

// ────────────────────────────────────────────────────────────── sujeito ──

/**
 * Sujeito do commit: sha256 de cada entrada `<modo> <tipo> <oid>\t<caminho>\0`
 * de `git ls-tree -r -z --full-tree`, na ordem do git, excluidas as entradas
 * do diretorio de atestacoes. Le objetos do git, nunca o disco: CRLF do
 * checkout no Windows nao muda o resultado.
 */
export function computeSubject(git, commit) {
  const raw = git.buffer(["ls-tree", "-r", "-z", "--full-tree", commit]);
  const prefix = Buffer.from(ATTESTATION_PREFIX, "utf8");
  const hash = createHash("sha256");
  const excluded = [];
  let entries = 0;
  let start = 0;
  while (start < raw.length) {
    let end = raw.indexOf(0, start);
    if (end < 0) end = raw.length;
    const entry = raw.subarray(start, end);
    start = end + 1;
    if (entry.length === 0) continue;
    const tab = entry.indexOf(9);
    if (tab < 0) throw new Error(`ls-tree inesperado em ${commit}`);
    const path = entry.subarray(tab + 1);
    if (
      path.length > prefix.length &&
      path.subarray(0, prefix.length).equals(prefix)
    ) {
      const [mode, type, oid] = entry
        .subarray(0, tab)
        .toString("utf8")
        .split(" ");
      excluded.push({ mode, type, oid, path: path.toString("utf8") });
      continue;
    }
    hash.update(entry);
    hash.update(Buffer.from([0]));
    entries += 1;
  }
  return {
    digest: hash.digest("hex"),
    tree: git.text(["rev-parse", `${commit}^{tree}`]),
    entries,
    excluded,
  };
}

// ─────────────────────────────────────────────────────────── toolchain ──

/** Node/pnpm exigidos PELO commit (engines + packageManager). */
export function expectedToolchainAt(git, commit) {
  const problems = [];
  const read = (path) => {
    const text = git.tryText(["show", `${commit}:${path}`]);
    if (text === null) return null;
    try {
      return JSON.parse(text);
    } catch {
      problems.push(`TOOLCHAIN_MANIFESTO_ILEGIVEL:${path}`);
      return null;
    }
  };
  const project = read("restaurant-os/package.json") ?? {};
  const root = read("package.json");
  const node = String(project.engines?.node ?? "");
  const packageManager = String(project.packageManager ?? "");
  const pnpm = packageManager.replace(/^pnpm@/u, "").split("+")[0];
  if (!VERSION.test(node)) problems.push(`TOOLCHAIN_NODE_NAO_EXATO:${node}`);
  if (!packageManager.startsWith("pnpm@") || !VERSION.test(pnpm)) {
    problems.push(`TOOLCHAIN_PNPM_NAO_EXATO:${packageManager}`);
  }
  if (root && String(root.engines?.node ?? "") !== node) {
    problems.push(
      `TOOLCHAIN_RAIZ_DIVERGENTE:${root.engines?.node ?? "ausente"}:${node}`,
    );
  }
  return { node, pnpm, packageManager, problems };
}

// ──────────────────────────────────────────────────────────── planner ──

/**
 * Reaproveita o planner do proprio gate (o mesmo que roteava o CI) para saber
 * quais faixas de seguranca o diff exige. Sem base, o planner falha fechado
 * (todas as faixas exigidas).
 */
export function planWithGateLocal({
  plannerScript,
  cwd,
  base,
  head,
  env = process.env,
}) {
  const plannerEnv = { ...env };
  delete plannerEnv.GITHUB_OUTPUT;
  const args = [plannerScript, "--plan", "--event=local", `--head=${head}`];
  if (base) args.push(`--base=${base}`);
  const result = spawnSync(process.execPath, args, {
    cwd,
    env: plannerEnv,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(
      `planner do gate saiu com ${result.status ?? result.signal}: ${result.stderr}`,
    );
  }
  const line = result.stdout.trim().split(/\r?\n/u).at(-1) ?? "";
  return normalizePlan(JSON.parse(line), { base, head });
}

export function normalizePlan(raw, { base, head }) {
  const plan = {};
  for (const key of PLAN_FLAG_KEYS) plan[key] = String(raw?.[key] ?? "");
  plan.reason = String(raw?.reason ?? "");
  plan.base = base ?? null;
  plan.head = head;
  plan.changedPaths = Array.isArray(raw?.changed_paths)
    ? raw.changed_paths.length
    : null;
  return plan;
}

/**
 * Faixas exigidas por um plano. Semgrep e varredura de segredo valem para
 * todo commit (o job obrigatorio do `security.yml` as rodava em todo diff);
 * auditoria de dependencia e Program Truth seguem o roteamento do planner,
 * como no CI. CodeQL nao tem equivalente local e nunca e "exigido aqui".
 */
export function requiredLanesForPlan(plan) {
  return {
    programTruth: plan?.program_truth !== "false",
    semgrep: true,
    dependencyAudit: plan?.dependencies !== "false",
    secretScan: true,
    codeql: false,
  };
}

// ───────────────────────────────────────────────────────────── leitura ──

/** Le as atestacoes versionadas na arvore de um commit. */
export function readAttestationsFromCommit(git, commit, subject = null) {
  const excluded = (subject ?? computeSubject(git, commit)).excluded;
  return parseAttestationEntries(excluded, (oid) =>
    git.buffer(["cat-file", "blob", oid]),
  );
}

/** Le as atestacoes do diretorio no disco (antes do commit da atestacao). */
export function readAttestationsFromWorktree(repoRoot) {
  const directory = resolve(repoRoot, ATTESTATION_DIR);
  if (!existsSync(directory)) return { files: [], problems: [] };
  const entries = readdirSync(directory).map((name) => {
    const stat = lstatSync(join(directory, name));
    return {
      mode: stat.isFile() && !stat.isSymbolicLink() ? "100644" : "outro",
      type: stat.isFile() ? "blob" : "outro",
      oid: join(directory, name),
      path: `${ATTESTATION_PREFIX}${name}`,
    };
  });
  return parseAttestationEntries(entries, (file) => readFileSync(file));
}

export function parseAttestationEntries(entries, readBlob) {
  const files = [];
  const problems = [];
  for (const entry of entries) {
    const relative = entry.path.slice(ATTESTATION_PREFIX.length);
    if (entry.type !== "blob" || entry.mode !== "100644") {
      problems.push(`DIRETORIO_ENTRADA_INVALIDA:${entry.path}:${entry.mode}`);
      continue;
    }
    if (relative.includes("/") || !ATTESTATION_FILE_PATTERN.test(relative)) {
      problems.push(`DIRETORIO_ARQUIVO_ESTRANHO:${entry.path}`);
      continue;
    }
    const bytes = readBlob(entry.oid);
    if (bytes.length > MAX_ATTESTATION_BYTES) {
      problems.push(`ATESTACAO_GRANDE_DEMAIS:${entry.path}`);
      continue;
    }
    let document;
    try {
      document = parseStrictJson(bytes.toString("utf8"));
    } catch {
      problems.push(`ATESTACAO_JSON_INVALIDO:${entry.path}`);
      continue;
    }
    const fileProblems = attestationShapeProblems(document);
    const [, stamp, sha] = ATTESTATION_FILE_PATTERN.exec(relative);
    if (fileProblems.length === 0) {
      if (document.commit !== sha) fileProblems.push("NOME_SHA_DIVERGENTE");
      if (compactTimestamp(document.started) !== stamp) {
        fileProblems.push("NOME_HORARIO_DIVERGENTE");
      }
    }
    files.push({ path: entry.path, document, problems: fileProblems });
  }
  return { files, problems };
}

// ────────────────────────────────────────────────────────────── forma ──

function exactKeys(value, keys, where, problems) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    problems.push(`${where}:NAO_OBJETO`);
    return false;
  }
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    problems.push(`${where}:CHAVES_DIVERGENTES`);
    return false;
  }
  return true;
}

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const isSeconds = (value) =>
  value === null ||
  (typeof value === "number" && Number.isFinite(value) && value >= 0);
const isExit = (value) => value === null || Number.isSafeInteger(value);
const isOptionalText = (value) => value === null || typeof value === "string";

/** Forma estrita da atestacao (schemaVersion 1). Nao julga PASS. */
export function attestationShapeProblems(doc) {
  const problems = [];
  if (!exactKeys(doc, TOP_KEYS, "$", problems)) return problems;
  if (doc.schemaVersion !== ATTESTATION_SCHEMA_VERSION)
    problems.push("$.schemaVersion");
  if (doc.kind !== ATTESTATION_KIND) problems.push("$.kind");
  if (doc.result !== "PASS" && doc.result !== "FAIL") problems.push("$.result");
  if (
    !Array.isArray(doc.problems) ||
    doc.problems.some((p) => typeof p !== "string")
  ) {
    problems.push("$.problems");
  }
  if (typeof doc.decision !== "string") problems.push("$.decision");
  for (const key of ["commit", "tree", "before"]) {
    if (!FULL_SHA.test(doc[key] ?? "")) problems.push(`$.${key}`);
  }
  if (doc.after !== null && !FULL_SHA.test(doc.after ?? ""))
    problems.push("$.after");
  if (!isOptionalText(doc.branch)) problems.push("$.branch");
  if (typeof doc.cleanBefore !== "boolean") problems.push("$.cleanBefore");
  if (typeof doc.trackedAtEnd !== "string") problems.push("$.trackedAtEnd");
  if (
    !Array.isArray(doc.untrackedCreated) ||
    doc.untrackedCreated.some((p) => typeof p !== "string")
  ) {
    problems.push("$.untrackedCreated");
  }
  for (const key of ["started", "finished"]) {
    if (!ISO_UTC.test(doc[key] ?? "")) problems.push(`$.${key}`);
  }

  if (exactKeys(doc.subject, SUBJECT_KEYS, "$.subject", problems)) {
    if (doc.subject.algorithm !== SUBJECT_ALGORITHM)
      problems.push("$.subject.algorithm");
    if (doc.subject.excludedPrefix !== ATTESTATION_PREFIX) {
      problems.push("$.subject.excludedPrefix");
    }
    if (!SHA256_HEX.test(doc.subject.digest ?? ""))
      problems.push("$.subject.digest");
  }
  if (exactKeys(doc.base, BASE_KEYS, "$.base", problems)) {
    if (typeof doc.base.ref !== "string") problems.push("$.base.ref");
    if (doc.base.sha !== null && !FULL_SHA.test(doc.base.sha ?? ""))
      problems.push("$.base.sha");
  }
  if (exactKeys(doc.toolchain, TOOLCHAIN_KEYS, "$.toolchain", problems)) {
    for (const key of TOOLCHAIN_KEYS) {
      if (typeof doc.toolchain[key] !== "string")
        problems.push(`$.toolchain.${key}`);
    }
  }
  if (
    exactKeys(doc.environment, REQUIRED_ENVIRONMENT, "$.environment", problems)
  ) {
    for (const key of REQUIRED_ENVIRONMENT) {
      if (typeof doc.environment[key] !== "boolean")
        problems.push(`$.environment.${key}`);
    }
  }
  if (exactKeys(doc.install, INSTALL_KEYS, "$.install", problems)) {
    if (typeof doc.install.command !== "string")
      problems.push("$.install.command");
    if (!isExit(doc.install.exit)) problems.push("$.install.exit");
    if (!isOptionalText(doc.install.signal)) problems.push("$.install.signal");
    if (!isSeconds(doc.install.seconds)) problems.push("$.install.seconds");
  }
  if (exactKeys(doc.gate, GATE_KEYS, "$.gate", problems)) {
    const gate = doc.gate;
    for (const key of ["command", "script", "report", "mode"]) {
      if (typeof gate[key] !== "string") problems.push(`$.gate.${key}`);
    }
    if (gate.scriptBlob !== null && !FULL_SHA.test(gate.scriptBlob ?? "")) {
      problems.push("$.gate.scriptBlob");
    }
    if (!isExit(gate.exit)) problems.push("$.gate.exit");
    if (!isOptionalText(gate.signal)) problems.push("$.gate.signal");
    if (!isSeconds(gate.seconds)) problems.push("$.gate.seconds");
    if (typeof gate.failFast !== "boolean") problems.push("$.gate.failFast");
    if (!isCount(gate.stepsTotal)) problems.push("$.gate.stepsTotal");
    if (!isCount(gate.stepsPassed)) problems.push("$.gate.stepsPassed");
    if (
      gate.catalogSha256 !== null &&
      !SHA256_HEX.test(gate.catalogSha256 ?? "")
    ) {
      problems.push("$.gate.catalogSha256");
    }
    if (!Array.isArray(gate.steps)) {
      problems.push("$.gate.steps");
    } else {
      gate.steps.forEach((step, index) => {
        const where = `$.gate.steps[${index}]`;
        if (!exactKeys(step, STEP_KEYS, where, problems)) return;
        if (!isCount(step.index)) problems.push(`${where}.index`);
        if (typeof step.name !== "string") problems.push(`${where}.name`);
        if (typeof step.status !== "string") problems.push(`${where}.status`);
        if (!isExit(step.exit)) problems.push(`${where}.exit`);
        if (!isOptionalText(step.signal)) problems.push(`${where}.signal`);
        if (!isSeconds(step.seconds)) problems.push(`${where}.seconds`);
      });
    }
  }
  if (doc.plan !== null && exactKeys(doc.plan, PLAN_KEYS, "$.plan", problems)) {
    for (const key of [...PLAN_FLAG_KEYS, "reason"]) {
      if (typeof doc.plan[key] !== "string") problems.push(`$.plan.${key}`);
    }
    if (doc.plan.base !== null && !FULL_SHA.test(doc.plan.base ?? ""))
      problems.push("$.plan.base");
    if (!FULL_SHA.test(doc.plan.head ?? "")) problems.push("$.plan.head");
    if (doc.plan.changedPaths !== null && !isCount(doc.plan.changedPaths)) {
      problems.push("$.plan.changedPaths");
    }
  }
  if (exactKeys(doc.lanes, LANE_NAMES, "$.lanes", problems)) {
    for (const name of LANE_NAMES) {
      const lane = doc.lanes[name];
      const where = `$.lanes.${name}`;
      if (!exactKeys(lane, LANE_KEYS, where, problems)) continue;
      if (typeof lane.required !== "boolean")
        problems.push(`${where}.required`);
      if (!LANE_STATUSES.includes(lane.status))
        problems.push(`${where}.status`);
      if (!isOptionalText(lane.command)) problems.push(`${where}.command`);
      if (!isExit(lane.exit)) problems.push(`${where}.exit`);
      if (!isSeconds(lane.seconds)) problems.push(`${where}.seconds`);
      if (!isOptionalText(lane.detail)) problems.push(`${where}.detail`);
      if (lane.base !== null && !FULL_SHA.test(lane.base ?? ""))
        problems.push(`${where}.base`);
    }
  }
  if (exactKeys(doc.log, LOG_KEYS, "$.log", problems)) {
    if (!SHA256_HEX.test(doc.log.sha256 ?? "")) problems.push("$.log.sha256");
    if (!isCount(doc.log.bytes)) problems.push("$.log.bytes");
    if (typeof doc.log.localPath !== "string") problems.push("$.log.localPath");
  }
  return problems;
}

// ─────────────────────────────────────────────────────────── veredito ──

/**
 * Problemas que fazem uma atestacao NAO valer como PASS, independentemente do
 * commit que a consulta. A mesma funcao decide o `result` na hora de atestar e
 * o aceite na hora de verificar: nao ha dois criterios.
 */
export function intrinsicProblems(doc) {
  const problems = [];
  if (doc.decision !== OWNER_DECISION_PATH)
    problems.push("DECISAO_DO_DONO_AUSENTE");
  if (doc.before !== doc.commit || doc.after !== doc.commit) {
    problems.push("HEAD_MUDOU_DURANTE_O_GATE");
  }
  if (doc.cleanBefore !== true) problems.push("ARVORE_SUJA_ANTES");
  if (doc.trackedAtEnd !== "")
    problems.push("ARQUIVO_VERSIONADO_ALTERADO_PELO_GATE");
  for (const name of REQUIRED_ENVIRONMENT) {
    if (doc.environment[name] !== true) problems.push(`AMBIENTE_SEM_${name}`);
  }

  const toolchain = doc.toolchain;
  if (toolchain.node !== `v${toolchain.expectedNode}`)
    problems.push("NODE_DIVERGENTE");
  if (toolchain.pnpm !== toolchain.expectedPnpm)
    problems.push("PNPM_DIVERGENTE");
  if (toolchain.pnpmNode !== toolchain.node)
    problems.push("NODE_DO_PNPM_DIVERGENTE");
  if (!toolchain.packageManager.startsWith(`pnpm@${toolchain.expectedPnpm}`)) {
    problems.push("PACKAGE_MANAGER_DIVERGENTE");
  }

  if (
    doc.install.command !== INSTALL_COMMAND ||
    doc.install.exit !== 0 ||
    doc.install.signal !== null
  ) {
    problems.push("INSTALACAO_CONGELADA_FALHOU");
  }

  const gate = doc.gate;
  if (gate.command !== GATE_COMMAND || gate.script !== GATE_SCRIPT_PATH) {
    problems.push("GATE_COMANDO_NAO_CANONICO");
  }
  if (gate.mode !== "required") problems.push("GATE_MODO_NAO_REQUIRED");
  if (gate.exit !== 0 || gate.signal !== null)
    problems.push("GATE_SAIDA_NAO_ZERO");
  if (gate.report !== "OK") problems.push(`GATE_RELATORIO_${gate.report}`);
  if (
    gate.stepsTotal < 1 ||
    gate.steps.length !== gate.stepsTotal ||
    gate.stepsPassed !== gate.stepsTotal
  ) {
    problems.push(`GATE_ETAPAS_${gate.stepsPassed}_DE_${gate.stepsTotal}`);
  }
  gate.steps.forEach((step, index) => {
    if (step.index !== index + 1 || !GREEN_STEP.has(step.status)) {
      problems.push(`GATE_ETAPA_${index + 1}_${step.status}`);
    }
  });
  if (gate.scriptBlob === null || gate.catalogSha256 === null) {
    problems.push("GATE_IDENTIDADE_INCOMPLETA");
  }

  if (doc.plan === null) {
    problems.push("PLANO_AUSENTE");
  } else {
    const required = requiredLanesForPlan(doc.plan);
    for (const name of LANE_NAMES) {
      const lane = doc.lanes[name];
      if (lane.required !== required[name])
        problems.push(`FAIXA_${name}_EXIGENCIA_DIVERGENTE_DO_PLANO`);
      if (lane.required && lane.status !== "PASS")
        problems.push(`FAIXA_${name}_${lane.status}`);
    }
  }
  if (doc.lanes.codeql.status !== "SEM_EQUIVALENTE_LOCAL")
    problems.push("FAIXA_codeql_DECLARADA");
  if (
    doc.lanes.secretScan.status === "PASS" &&
    !FULL_SHA.test(doc.lanes.secretScan.base ?? "")
  ) {
    problems.push("FAIXA_secretScan_SEM_BASE");
  }
  if (doc.log.bytes < 1) problems.push("LOG_VAZIO");
  return problems;
}

/**
 * Veredito de UM commit: existe atestacao PASS, bem formada, cujo sujeito e o
 * deste commit e que cobre as faixas que o diff `contextBase..commit` exige?
 *
 * `sources` sao commits cujas arvores podem carregar a atestacao (o proprio
 * commit e, no pre-push, a ponta empurrada). `planFor(base, head)` devolve o
 * plano do gate; injetavel nos testes.
 */
export function verifyCommit(
  git,
  commit,
  {
    contextBase = null,
    sources = [],
    extraCandidates = [],
    planFor,
    subjectCache = new Map(),
  } = {},
) {
  const subjectOf = (sha) => {
    if (!subjectCache.has(sha)) subjectCache.set(sha, computeSubject(git, sha));
    return subjectCache.get(sha);
  };
  const subject = subjectOf(commit);
  const expected = expectedToolchainAt(git, commit);
  const plan = planFor(contextBase, commit);
  const required = requiredLanesForPlan(plan);
  const scriptBlob = git.tryText([
    "rev-parse",
    `${commit}:${GATE_SCRIPT_PATH}`,
  ]);

  const directoryProblems = [];
  const candidates = [];
  const seenSources = new Set();
  for (const source of [commit, ...sources]) {
    if (!source || seenSources.has(source)) continue;
    seenSources.add(source);
    const read = readAttestationsFromCommit(git, source, subjectOf(source));
    directoryProblems.push(
      ...read.problems.map((p) => `${source.slice(0, 12)}:${p}`),
    );
    for (const file of read.files) candidates.push({ ...file, source });
  }
  for (const extra of extraCandidates) {
    if (extra.document === null)
      directoryProblems.push(`${extra.source}:${extra.problems.join(",")}`);
    else candidates.push(extra);
  }

  const evaluated = candidates.map((candidate) => {
    const problems = [...candidate.problems];
    const doc = candidate.document;
    if (problems.length === 0) {
      if (doc.result !== "PASS" || doc.problems.length > 0)
        problems.push(`RESULTADO_${doc.result}`);
      if (doc.subject.digest !== subject.digest)
        problems.push("SUJEITO_DIVERGENTE");
      problems.push(...intrinsicProblems(doc));
      problems.push(...expected.problems);
      if (
        doc.toolchain.expectedNode !== expected.node ||
        doc.toolchain.expectedPnpm !== expected.pnpm
      ) {
        problems.push("TOOLCHAIN_DO_COMMIT_DIVERGENTE");
      }
      if (doc.toolchain.packageManager !== expected.packageManager) {
        problems.push("PACKAGE_MANAGER_DO_COMMIT_DIVERGENTE");
      }
      if (scriptBlob !== doc.gate.scriptBlob)
        problems.push("GATE_SCRIPT_DIVERGENTE");
      for (const name of LANE_NAMES) {
        if (required[name] && doc.lanes[name].status !== "PASS") {
          problems.push(`FAIXA_${name}_EXIGIDA_PELO_DIFF`);
        }
      }
      const scanBase = doc.lanes.secretScan.base;
      if (contextBase && FULL_SHA.test(scanBase ?? "")) {
        if (!commitExists(git, scanBase)) {
          problems.push("SEGREDO_BASE_AUSENTE_LOCALMENTE");
        } else if (!isAncestor(git, scanBase, contextBase)) {
          problems.push("SEGREDO_NAO_COBRE_O_DIFF");
        }
      }
      if (commitExists(git, doc.commit)) {
        const attested = subjectOf(doc.commit);
        if (
          attested.digest !== doc.subject.digest ||
          attested.tree !== doc.tree
        ) {
          problems.push("ATESTACAO_INCONSISTENTE_COM_O_COMMIT_ATESTADO");
        }
      }
    }
    return {
      path: candidate.path,
      source: candidate.source,
      attestedCommit: doc?.commit ?? null,
      started: doc?.started ?? null,
      sameSubject: doc?.subject?.digest === subject.digest,
      problems: [...new Set(problems)],
    };
  });

  const accepted =
    directoryProblems.length === 0
      ? (evaluated.find((entry) => entry.problems.length === 0) ?? null)
      : null;
  return {
    commit,
    tree: subject.tree,
    subjectDigest: subject.digest,
    contextBase,
    plan,
    required,
    verified: accepted !== null,
    accepted,
    directoryProblems,
    candidates: evaluated,
  };
}

/** Texto curto, em portugues, do motivo de um commit nao ter sido aceito. */
export function describeVerification(result) {
  const lines = [];
  const short = result.commit.slice(0, 12);
  if (result.verified) {
    lines.push(
      `${short}: ATESTADO por ${result.accepted.path} (commit atestado ${result.accepted.attestedCommit.slice(0, 12)}, inicio ${result.accepted.started}).`,
    );
    return lines;
  }
  lines.push(
    `${short}: SEM atestacao valida (sujeito ${result.subjectDigest.slice(0, 16)}).`,
  );
  for (const problem of result.directoryProblems)
    lines.push(`  diretorio: ${problem}`);
  const sameSubject = result.candidates.filter((entry) => entry.sameSubject);
  if (result.candidates.length === 0) {
    lines.push(`  nenhuma atestacao em ${ATTESTATION_DIR}/ nesta arvore.`);
  } else if (sameSubject.length === 0) {
    lines.push(
      `  ${result.candidates.length} atestacao(oes) no diretorio, nenhuma com o sujeito deste commit (a branch andou, ou a main mudou e o merge combinou arvores).`,
    );
  }
  for (const entry of sameSubject) {
    lines.push(`  ${entry.path}: ${entry.problems.join(", ")}`);
  }
  return lines;
}

// ────────────────────────────────────────────────────────── utilidades ──

export function compactTimestamp(iso) {
  if (!ISO_UTC.test(iso ?? "")) return null;
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
}

export function attestationFileName(doc) {
  return `${compactTimestamp(doc.started)}-${doc.commit}.json`;
}

export function catalogSha256(steps) {
  const catalog = steps.map((step) => ({
    nome: step.nome,
    comando: step.comando,
    args: step.args,
    cwd: step.cwd ?? null,
    exige: step.exige ?? [],
    ratchet: Boolean(step.ratchet),
  }));
  return createHash("sha256")
    .update(JSON.stringify(catalog), "utf8")
    .digest("hex");
}

export function serializeAttestation(doc) {
  return `${JSON.stringify(doc, null, 2)}\n`;
}
