#!/usr/bin/env node
/**
 * Gate local rapido e roteador dos checks automaticos economicos.
 *
 * O workflow automatico usa `--plan` para classificar o diff dentro do job
 * obrigatorio. Mudanca irrelevante conclui explicitamente sem instalar
 * dependencias; workflow/deploy roda apenas o contrato correspondente; codigo
 * ou caminho desconhecido falha fechado e executa este gate requerido, que
 * desde 24/09/2026 inclui a integracao com Postgres real e a conta nova (tarefa
 * 149). E2E, Kafka/Redpanda, provas de processo e navegadores pertencem ao CI
 * integral; drills e a certificacao do release exigem suas provas especificas.
 *
 * Uso local:
 *   pnpm gate:local                 # gate rapido, sem banco
 *   pnpm gate:local -- --required   # modo do CI: gate + integracao (Postgres)
 *                                   # + conta nova (Postgres + Redis)
 *   pnpm gate:local -- --com-banco  # gate rapido + as mesmas duas etapas de banco
 *   pnpm gate:local -- --fail-fast  # para no primeiro erro (modo do CI)
 *
 * Limites honestos:
 *  - nenhum modo executa E2E, Kafka/Redpanda, browser matrix, restore nem o
 *    gate integral de release; o modo sem flag nao toca banco nenhum;
 *  - lint da API usa o orcamento existente; fixtures e cobertura financeira
 *    do recovery tem ratchets exatos de 7 achados e 1 coluna, respectivamente;
 *    o gate executa os unitarios atuais da API, sem contagem fixa;
 *  - `--required` e `--com-banco` exigem TEST_DATABASE_URL (integracao e conta
 *    nova) e REDIS_URL (conta nova). Faltando alguma, o gate RECUSA antes da
 *    primeira etapa, com saida 2: pular a etapa de banco seria falha aberta;
 *  - mudanca de layout ainda exige o gate de navegador no container Linux.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { delimiter, dirname } from "node:path";
import process from "node:process";

import { createGateLocalReport } from "./lib/gate-local-report.mjs";

const args = process.argv.slice(2);

const valueOf = (prefix) => {
  const argument = args.find((entry) => entry.startsWith(`${prefix}=`));
  return argument ? argument.slice(prefix.length + 1) : undefined;
};

const normalizePath = (path) => path.replaceAll("\\", "/").replace(/^\.\//, "");
const isZeroSha = (value) => /^0+$/.test(value ?? "");
const shellForCommand = (command) =>
  process.platform === "win32" && command === "pnpm";
const executableForCommand = (command) =>
  command === "node" ? process.execPath : command;
const childPathKey =
  Object.keys(process.env).find((key) => key.toLowerCase() === "path") ??
  "PATH";
const childEnv = {
  ...process.env,
  [childPathKey]: `${dirname(process.execPath)}${delimiter}${process.env[childPathKey] ?? ""}`,
};

const isDependencyPath = (path) =>
  path === "restaurant-os/pnpm-lock.yaml" ||
  path === "restaurant-os/pnpm-workspace.yaml" ||
  path === "restaurant-os/package.json" ||
  path.startsWith("restaurant-os/patches/") ||
  path.endsWith("/package.json");

const isSemgrepPath = (path) =>
  /\.(?:[cm]?[jt]sx?|mts|cts)$/i.test(path) ||
  path.startsWith(".github/security/") ||
  path === ".github/workflows/security.yml";

const gateDocumentPaths = new Set([
  "restaurant-os/docs/deploy-railway.md",
  "restaurant-os/docs/resposta-a-incidentes.md",
  "restaurant-os/docs/observabilidade-homologacao.md",
  "restaurant-os/docs/incidents/obs-01-drill.template.json",
  "restaurant-os/docs/runbooks/backup-r2.md",
  "restaurant-os/docs/runbooks/observability-watchdog.md",
  "restaurant-os/docs/runbooks/railway-inventory.md",
  "restaurant-os/docs/releases/rel-01-rehearsal.template.json",
  "restaurant-os/docs/field/field-01-rehearsal.template.json",
  "restaurant-os/docs/releases/rel-00-beta-candidate.json",
  "restaurant-os/docs/releases/full-capability-sandbox.json",
  "restaurant-os/docs/releases/rel-00-railway-inventory-2026-08-20.json",
]);
// A medicao de substrato ja normaliza LF/CRLF; o mesmo contrato roda no Windows.
const recoveryContractSkipArgs = [];
// Hashes SHA-256 das sete linhas normalizadas (caminho + conteudo, sem numero
// de linha). Assim o ratchet prova o conjunto exato sem duplicar no proprio
// gate as URLs com senha que o scanner deve encontrar.
const fixtureCredentialFindingHashes = [
  "c5b24e896a631f98844eefc40c03a91b5c29c2500429fcb256bb94e484e8c29d",
  "f22a7a2ecc92195cad6985979f8eb91427312aaf2bcdacd3a684e1a337bfe6b5",
  "7ea5c1a98bf7155e19145b963df362d9f14d16e2fc4c627d998b217a844593aa",
  "a29d8f0a5c892bd41829ae8608fb992de700d5d6b0fd1c97bf062f46e72282ff",
  "2ff6849516a4880ac0c77962b4292e61016e6f7ee8f518c836a084485b9240f2",
  "7a63e45730b56cc185dbf86d92e7a0aa6e3bff18fc0ac61bf73ead309f4ad41d",
  "3e04604c6aacc9b79d91d9488de5926ade05a212f66457a2c12b2e1f1ffd6ab4",
];
const sha256 = (value) =>
  createHash("sha256").update(value, "utf8").digest("hex");

const knownFailureMatches = (status, output, contract) => {
  if (
    !contract ||
    status !== contract.status ||
    !contract.fragments.every((fragment) => output.includes(fragment))
  ) {
    return false;
  }

  if (!contract.findingHashes) return true;
  const lines = output.split(/\r?\n/);
  const headerIndex = lines.indexOf(contract.findingHeader);
  const sectionEnd = lines.indexOf("", headerIndex + 1);
  if (headerIndex < 0 || sectionEnd < 0) return false;

  const findingLines = lines.slice(headerIndex + 1, sectionEnd);
  if (
    findingLines.length !== contract.findingHashes.length ||
    findingLines.some((line) => !/^ {2}\S[^\r\n]*:\d+ {2}/.test(line))
  ) {
    return false;
  }

  const findingHashes = findingLines
    .map((line) => line.replace(/^ {2}(\S[^\r\n]*):\d+ {2}/, "$1  "))
    .map(sha256);
  return (
    JSON.stringify(findingHashes) === JSON.stringify(contract.findingHashes)
  );
};

const classifyCiPath = (path) => {
  // Estes documentos sao entradas executaveis de contratos operacionais ou de
  // release. Trata-los como prosa faria o check que os consome ser ignorado.
  if (gateDocumentPaths.has(path)) return "gate";

  if (
    path.startsWith(".github/workflows/") ||
    path.startsWith("restaurant-os/docs/") ||
    path.startsWith("restaurant-os/deploy/railway/") ||
    path === "restaurant-os/railway.json" ||
    path === "railway.json"
  ) {
    return "contract";
  }

  if (
    path.startsWith("auditoria/") ||
    path.startsWith(".github/security/") ||
    path === ".gitattributes" ||
    path === ".gitignore" ||
    path === "LICENSE" ||
    /^README(?:\.[^.]+)?$/i.test(path) ||
    /\.md$/i.test(path)
  ) {
    return "none";
  }

  // Todo codigo/config desconhecido dentro do produto, e qualquer caminho novo
  // fora das excecoes documentais acima, recebe a cobertura conservadora.
  return "gate";
};

const planForPaths = (paths, { failClosed = false } = {}) => {
  if (failClosed || paths.length === 0) {
    return {
      ci_mode: "gate",
      dependencies: "true",
      semgrep: "true",
      secret_scan: "true",
      program_truth: "true",
      contract_check: "true",
      workflow_lint: "true",
      reason: failClosed
        ? "diff-unavailable-fail-closed"
        : "empty-diff-fail-closed",
    };
  }

  let ciMode = "none";
  let dependencies = false;
  let semgrep = false;
  let programTruth = false;
  let contractCheck = false;
  let workflowLint = false;

  for (const rawPath of paths) {
    const path = normalizePath(rawPath);
    const classification = classifyCiPath(path);
    if (classification === "gate") ciMode = "gate";
    else if (classification === "contract" && ciMode === "none")
      ciMode = "contract";
    dependencies ||= isDependencyPath(path);
    semgrep ||= isSemgrepPath(path);
    programTruth ||=
      path === "restaurant-os/scripts/check-program-truth.mjs" ||
      path.startsWith("restaurant-os/docs/program/");
    contractCheck ||= classification === "contract";
    workflowLint ||= path.startsWith(".github/workflows/");
  }

  return {
    ci_mode: ciMode,
    dependencies: String(dependencies),
    semgrep: String(semgrep),
    // Segredo pode entrar em qualquer extensao; todo diff automatico e varrido.
    secret_scan: "true",
    program_truth: String(programTruth),
    contract_check: String(contractCheck),
    workflow_lint: String(workflowLint),
    reason: `classified-${paths.length}-path${paths.length === 1 ? "" : "s"}`,
  };
};

const parseNameStatusZ = (buffer) => {
  const fields = buffer.toString("utf8").split("\0");
  if (fields.at(-1) === "") fields.pop();

  const paths = [];
  for (let index = 0; index < fields.length;) {
    const status = fields[index++];
    if (!/^[ACDMRTUXB][0-9]*$/.test(status ?? "")) {
      throw new Error(`status de diff desconhecido: ${JSON.stringify(status)}`);
    }

    if (status.startsWith("R") || status.startsWith("C")) {
      const previousPath = fields[index++];
      const nextPath = fields[index++];
      if (!previousPath || !nextPath)
        throw new Error(`diff ${status} incompleto`);
      paths.push(previousPath, nextPath);
      continue;
    }

    const path = fields[index++];
    if (!path) throw new Error(`diff ${status} sem caminho`);
    paths.push(path);
  }

  return paths;
};

const writeGitHubOutputs = (plan) => {
  if (!process.env.GITHUB_OUTPUT) return;
  const lines = Object.entries(plan)
    .filter(([, value]) => typeof value === "string")
    .map(([key, value]) => `${key}=${value.replace(/[\r\n]/g, " ")}`)
    .join("\n");
  appendFileSync(process.env.GITHUB_OUTPUT, `${lines}\n`, "utf8");
};

/**
 * EVENTOS SEM DIFF: `workflow_dispatch` e `schedule`.
 *
 * Nenhum dos dois traz `github.event.before`, `pull_request.base.sha` nem
 * `merge_group.base_sha` — nao existe "intervalo que mudou" para classificar.
 * O Semgrep roda inteiro no job obrigatorio (e barato, e e a razao de a ronda
 * existir); auditoria de dependencia, SBOM e a varredura de segredo do commit
 * ficam com os jobs dedicados do proprio workflow, condicionados a esses dois
 * eventos.
 *
 * `secret_scan` PRECISA ser false aqui, e isso foi pago com um vermelho: a
 * primeira ronda diaria de `security.yml` (02/09/2026, run 547, sobre `main`
 * em ccfe0f7a) passou no Semgrep e caiu no passo seguinte com
 * `fatal: Not a valid object name ^{commit}` — `BASE_SHA` vazio no
 * `git cat-file -e` da varredura por intervalo. Ate entao `schedule` caia no
 * fail-closed generico (`planForPaths([], { failClosed: true })`), que liga
 * `secret_scan` por desenho para diff ILEGIVEL — certo para PR e push, errado
 * para um evento que nunca teve diff. O job `secret-scan` ja varre
 * `HEAD^..HEAD` em `schedule`; a segunda passada so tinha o intervalo para
 * varrer, e ele nao existe.
 */
const PLANS_WITHOUT_DIFF = Object.freeze({
  workflow_dispatch: "manual-full-workflows-own-coverage",
  schedule: "scheduled-round-full-workflows-own-coverage",
});

const planForEventWithoutDiff = (eventName) => {
  const reason = PLANS_WITHOUT_DIFF[eventName];
  if (!reason) return null;
  return {
    ci_mode: "none",
    dependencies: "false",
    semgrep: "true",
    secret_scan: "false",
    program_truth: "false",
    contract_check: "false",
    workflow_lint: "false",
    reason,
  };
};

const runPlanner = () => {
  const eventName =
    valueOf("--event") ?? process.env.GITHUB_EVENT_NAME ?? "local";

  const withoutDiff = planForEventWithoutDiff(eventName);
  if (withoutDiff) {
    writeGitHubOutputs(withoutDiff);
    console.log(JSON.stringify(withoutDiff));
    return;
  }

  const base = valueOf("--base");
  const head = valueOf("--head");
  if (!base || !head || isZeroSha(base) || isZeroSha(head)) {
    const plan = planForPaths([], { failClosed: true });
    writeGitHubOutputs(plan);
    console.log(JSON.stringify({ ...plan, base, head }));
    return;
  }

  for (const revision of [base, head]) {
    const exists = spawnSync(
      "git",
      ["cat-file", "-e", `${revision}^{commit}`],
      {
        stdio: "ignore",
        env: childEnv,
      },
    );
    if (exists.status !== 0) {
      const plan = planForPaths([], { failClosed: true });
      writeGitHubOutputs(plan);
      console.log(JSON.stringify({ ...plan, missing_revision: revision }));
      return;
    }
  }

  const diff = spawnSync(
    "git",
    [
      "diff",
      "--name-status",
      "-z",
      "--find-renames",
      "--diff-filter=ACDMRTUXB",
      base,
      head,
      "--",
    ],
    { encoding: "buffer", env: childEnv, maxBuffer: 16 * 1024 * 1024 },
  );

  if (diff.status !== 0 || diff.error) {
    const plan = planForPaths([], { failClosed: true });
    writeGitHubOutputs(plan);
    console.log(
      JSON.stringify({
        ...plan,
        diff_error:
          diff.error?.message ?? `git diff saiu com ${diff.status ?? "nulo"}`,
      }),
    );
    return;
  }

  try {
    const paths = parseNameStatusZ(diff.stdout);
    const plan = planForPaths(paths);
    writeGitHubOutputs(plan);
    console.log(JSON.stringify({ ...plan, changed_paths: paths }));
  } catch (error) {
    const plan = planForPaths([], { failClosed: true });
    writeGitHubOutputs(plan);
    console.log(JSON.stringify({ ...plan, diff_error: error.message }));
  }
};

function assertFreshFrontendBundleStages(stages) {
  const expectedStages = [
    {
      nome: "build da vitrine publica",
      comando: "node",
      args: ["./scripts/check-frontend-contracts.mjs", "--app=menu", "--build-only"],
    },
    {
      nome: "exposicao de segredo no front",
      comando: "node",
      args: ["./scripts/check-frontend-secret-exposure.mjs"],
    },
  ];

  const positions = expectedStages.map((expected) => {
    const namedStages = stages
      .map((stage, index) => ({ stage, index }))
      .filter(({ stage }) => stage.nome === expected.nome);
    if (namedStages.length !== 1) {
      throw new Error(`gate:local: etapa ${expected.nome} precisa ser unica`);
    }

    const [{ stage, index }] = namedStages;
    if (
      JSON.stringify(Object.keys(stage).sort()) !==
        JSON.stringify(["args", "comando", "nome"]) ||
      stage.comando !== expected.comando ||
      JSON.stringify(stage.args) !== JSON.stringify(expected.args)
    ) {
      throw new Error(
        `gate:local: etapa ${expected.nome} divergiu do comando obrigatorio`,
      );
    }
    return index;
  });

  if (positions[0] >= positions[1]) {
    throw new Error(
      "gate:local: scanner de segredos precisa observar o bundle fresco da vitrine",
    );
  }
}

const selfTestPlanner = () => {
  const storefrontBuildStage = {
    nome: "build da vitrine publica",
    comando: "node",
    args: ["./scripts/check-frontend-contracts.mjs", "--app=menu", "--build-only"],
  };
  const frontendSecretScanStage = {
    nome: "exposicao de segredo no front",
    comando: "node",
    args: ["./scripts/check-frontend-secret-exposure.mjs"],
  };
  assertFreshFrontendBundleStages([
    storefrontBuildStage,
    frontendSecretScanStage,
  ]);
  for (const invalidStages of [
    [frontendSecretScanStage, storefrontBuildStage],
    [storefrontBuildStage, storefrontBuildStage, frontendSecretScanStage],
    [
      { ...storefrontBuildStage, comando: "node", args: ["--version"] },
      frontendSecretScanStage,
    ],
    [storefrontBuildStage, { ...frontendSecretScanStage, args: ["--version"] }],
    [
      storefrontBuildStage,
      { ...frontendSecretScanStage, knownFailure: { status: 1 } },
    ],
  ]) {
    let rejected = false;
    try {
      assertFreshFrontendBundleStages(invalidStages);
    } catch {
      rejected = true;
    }
    if (!rejected) {
      throw new Error("contrato dos bundles aceitou catalogo adulterado");
    }
  }

  const fixtureTestFindings = [
    "fixture-a.ts  credencial-legada-a",
    "fixture-b.ts  credencial-legada-b",
  ];
  const fixtureTestHeader = "[fixture-test] achados:";
  const fixtureLines = fixtureTestFindings
    .map((finding, index) => `  ${finding.replace("  ", `:${index + 1}  `)}`)
    .join("\n");
  const fixtureOutput = `${fixtureTestHeader}\n${fixtureLines}\n\nfim`;
  const fixtureContract = {
    status: 1,
    fragments: [],
    findingHeader: fixtureTestHeader,
    findingHashes: fixtureTestFindings.map(sha256),
  };
  if (
    !knownFailureMatches(1, fixtureOutput, fixtureContract) ||
    knownFailureMatches(
      1,
      `${fixtureTestHeader}\n${fixtureLines}\n  novo-arquivo.ts:99  credencial-nova\n\nfim`,
      fixtureContract,
    ) ||
    knownFailureMatches(
      1,
      `${fixtureTestHeader}\n${fixtureLines}\n   arquivo-com-espaco.ts:99  credencial-nova\n\nfim`,
      fixtureContract,
    )
  ) {
    throw new Error("ratchet de credenciais nao detecta achado adicional");
  }

  const metacharacterArgument = "^argumento com espacos (preservado)$";
  const roundTrip = spawnSync(
    process.execPath,
    ["-e", "process.stdout.write(process.argv[1])", metacharacterArgument],
    { encoding: "utf8", env: childEnv, shell: shellForCommand("node") },
  );
  if (
    roundTrip.status !== 0 ||
    roundTrip.stdout !== metacharacterArgument ||
    shellForCommand("node") ||
    executableForCommand("node") !== process.execPath
  ) {
    throw new Error("argv cru de comandos Node nao foi preservado");
  }

  const cases = [
    {
      path: "auditoria/relatorio.md",
      ci: "none",
      semgrep: "false",
      deps: "false",
    },
    {
      path: ".github/workflows/ci.yml",
      ci: "contract",
      semgrep: "false",
      deps: "false",
    },
    {
      path: "restaurant-os/scripts/gate-local.mjs",
      ci: "gate",
      semgrep: "true",
      deps: "false",
    },
    {
      path: "restaurant-os/docs/program/README.md",
      ci: "contract",
      semgrep: "false",
      deps: "false",
      program: true,
    },
    {
      path: "restaurant-os/scripts/check-program-truth.mjs",
      ci: "gate",
      semgrep: "true",
      deps: "false",
      program: true,
    },
    {
      path: "restaurant-os/deploy/observability/prometheus/alerts.yml",
      ci: "gate",
      semgrep: "false",
      deps: "false",
    },
    {
      path: "restaurant-os/Caddyfile",
      ci: "gate",
      semgrep: "false",
      deps: "false",
    },
    ...[...gateDocumentPaths].map((path) => ({
      path,
      ci: "gate",
      semgrep: "false",
      deps: "false",
    })),
    {
      path: ".github/security/semgrep.yml",
      ci: "none",
      semgrep: "true",
      deps: "false",
    },
    {
      path: "restaurant-os/services/api/src/app.ts",
      ci: "gate",
      semgrep: "true",
      deps: "false",
    },
    {
      path: "restaurant-os/apps/desktop/src/main.cjs",
      ci: "gate",
      semgrep: "true",
      deps: "false",
    },
    {
      path: "restaurant-os/pnpm-lock.yaml",
      ci: "gate",
      semgrep: "false",
      deps: "true",
    },
    { path: "novo-formato.bin", ci: "gate", semgrep: "false", deps: "false" },
  ];

  for (const expected of cases) {
    const actual = planForPaths([expected.path]);
    if (
      actual.ci_mode !== expected.ci ||
      actual.semgrep !== expected.semgrep ||
      actual.dependencies !== expected.deps ||
      actual.program_truth !== String(Boolean(expected.program)) ||
      actual.secret_scan !== "true"
    ) {
      throw new Error(
        `classificacao incorreta para ${expected.path}: ${JSON.stringify(actual)}`,
      );
    }
  }

  const failClosed = planForPaths([], { failClosed: true });
  if (
    failClosed.ci_mode !== "gate" ||
    failClosed.semgrep !== "true" ||
    failClosed.dependencies !== "true" ||
    failClosed.program_truth !== "true" ||
    failClosed.contract_check !== "true" ||
    failClosed.workflow_lint !== "true"
  ) {
    throw new Error(`fail-closed invalido: ${JSON.stringify(failClosed)}`);
  }

  // Ronda e dispatch nao tem diff: Semgrep inteiro, e NUNCA a varredura por
  // intervalo (que morre em `git cat-file -e ^{commit}` sem base — run 547).
  for (const eventName of Object.keys(PLANS_WITHOUT_DIFF)) {
    const plan = planForEventWithoutDiff(eventName);
    if (
      !plan ||
      plan.ci_mode !== "none" ||
      plan.semgrep !== "true" ||
      plan.secret_scan !== "false" ||
      plan.dependencies !== "false"
    ) {
      throw new Error(
        `evento sem diff mal roteado (${eventName}): ${JSON.stringify(plan)}`,
      );
    }
  }
  for (const eventName of ["push", "pull_request", "merge_group", "local"]) {
    if (planForEventWithoutDiff(eventName) !== null) {
      throw new Error(`evento com diff roteado como ronda: ${eventName}`);
    }
  }

  const mixed = planForPaths([
    "auditoria/relatorio.md",
    "restaurant-os/services/api/src/app.ts",
    ".github/workflows/security.yml",
  ]);
  if (
    mixed.ci_mode !== "gate" ||
    mixed.semgrep !== "true" ||
    mixed.contract_check !== "true" ||
    mixed.workflow_lint !== "true"
  ) {
    throw new Error(`classificacao mista invalida: ${JSON.stringify(mixed)}`);
  }

  const renamedPaths = parseNameStatusZ(
    Buffer.from(
      "R100\0documentacao-antiga.md\0restaurant-os/services/api/src/renamed.ts\0",
      "utf8",
    ),
  );
  const renamed = planForPaths(renamedPaths);
  if (
    renamedPaths.length !== 2 ||
    renamed.ci_mode !== "gate" ||
    renamed.semgrep !== "true"
  ) {
    throw new Error(
      `rename nao falhou fechado: ${JSON.stringify({ renamedPaths, renamed })}`,
    );
  }

  let malformedDiffRejected = false;
  try {
    parseNameStatusZ(Buffer.from("Z\0caminho-invalido\0", "utf8"));
  } catch {
    malformedDiffRejected = true;
  }
  if (!malformedDiffRejected)
    throw new Error("status Git desconhecido foi aceito");

  const ciWorkflow = readFileSync(
    new URL("../../.github/workflows/ci.yml", import.meta.url),
    "utf8",
  );
  const securityWorkflow = readFileSync(
    new URL("../../.github/workflows/security.yml", import.meta.url),
    "utf8",
  );
  const observabilityTemplate = JSON.parse(
    readFileSync(
      new URL("../docs/incidents/obs-01-drill.template.json", import.meta.url),
      "utf8",
    ),
  );
  const expectedObservabilityDrills = [
    ["worker-critical-stopped", "WORKER_CRITICAL_MISSING"],
    ["controlled-5xx", "HTTP_5XX_RATE_HIGH"],
    ["backup-stale", "BACKUP_STALE"],
    ["synthetic-slug-broken", "SYNTHETIC_HTTP_404"],
    ["test-queue-backlog", "JOBS_OLDEST_PENDING_HIGH"],
  ];
  const actualObservabilityDrills = observabilityTemplate.drills?.map(
    ({ id, alertCode }) => [id, alertCode],
  );
  if (
    observabilityTemplate.schemaVersion !== 1 ||
    observabilityTemplate.environment !== "staging" ||
    observabilityTemplate.releaseSha !== "0".repeat(40) ||
    JSON.stringify(actualObservabilityDrills) !==
      JSON.stringify(expectedObservabilityDrills)
  ) {
    throw new Error("template OBS-01 divergiu do contrato executavel");
  }

  for (const [name, source, requiredCheck] of [
    ["ci.yml", ciWorkflow, "Static checks and test suites"],
    ["security.yml", securityWorkflow, "Portable Semgrep SAST"],
  ]) {
    for (const eventName of [
      "pull_request",
      "merge_group",
      "push",
      "workflow_dispatch",
    ]) {
      if (!new RegExp(`^  ${eventName}:`, "m").test(source)) {
        throw new Error(`${name}: trigger ${eventName} ausente`);
      }
    }
    if (/^\s{4,}paths(?:-ignore)?:/m.test(source)) {
      throw new Error(
        `${name}: filtro de paths no trigger pode deixar required check pendente`,
      );
    }
    if (!source.includes(`name: ${requiredCheck}`)) {
      throw new Error(`${name}: contexto obrigatorio estavel ausente`);
    }
    if (name === "security.yml" && !/^  schedule:/m.test(source)) {
      throw new Error(`${name}: ronda diaria (schedule) ausente`);
    }
    if (
      !source.includes(
        `${requiredCheck}\${{ github.event_name == 'workflow_dispatch' && ' (manual dispatch)' || '' }}`,
      )
    ) {
      throw new Error(
        `${name}: dispatch manual pode satisfazer o contexto requerido`,
      );
    }
    if (!source.includes("cancel-in-progress: true")) {
      throw new Error(`${name}: concorrencia sem cancelamento`);
    }
    if (!source.includes("node ./scripts/gate-local.mjs --self-test-plan")) {
      throw new Error(`${name}: autoteste do roteador nao e executado`);
    }
    if (
      !source.includes("node ./scripts/gate-local.mjs") ||
      !source.includes("--plan")
    ) {
      throw new Error(`${name}: planner interno ausente`);
    }
  }

  if (!ciWorkflow.includes("steps.plan.outputs.program_truth == 'true'")) {
    throw new Error("ci.yml: Program Truth nao e roteado pelo planner");
  }
  if (
    !ciWorkflow.includes("steps.plan.outputs.workflow_lint == 'true'") ||
    !ciWorkflow.includes(
      "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8",
    )
  ) {
    throw new Error(
      "ci.yml: actionlint pinado nao protege mudancas de workflow",
    );
  }

  // 29/08: full-quality SAIU desta lista de proposito. Ficava aqui como "job caro
  // restrito ao dispatch", e por isso a suite de integracao (82 suites, 642 testes,
  // Postgres real) nunca rodava em pull_request: dois merges quebraram invariantes
  // de dinheiro sem nada ficar vermelho. Manter o nome nesta lista tambem era prova
  // que nao prova -- a busca e por substring no bloco inteiro, entao as duas
  // condicoes de PASSO que sobraram satisfaziam a assercao mesmo sem o if do job.
  for (const manualJob of [
    "browser-quality-build",
    "browser-quality-shard",
    "browser-quality-aggregate",
  ]) {
    const block = workflowJobBlock(ciWorkflow, manualJob);
    if (!block.includes("github.event_name == 'workflow_dispatch'")) {
      throw new Error(
        `ci.yml: job caro ${manualJob} nao esta restrito ao dispatch manual`,
      );
    }
  }

  // O inverso do de cima, e a razao de ele existir: ninguem devolve a suite de
  // dinheiro ao dispatch manual sem derrubar este autoteste. Condicao de JOB e o
  // unico jeito de faze-lo -- condicoes de passo apenas pulam etapas nomeadas.
  const fullQualityBlock = workflowJobBlock(ciWorkflow, "full-quality");
  if (/^ {4}if:/m.test(fullQualityBlock)) {
    throw new Error(
      "ci.yml: full-quality voltou a ter condicao de job; a suite de dinheiro precisa rodar em todo pull_request",
    );
  }
  if (
    !/^ {4}name: Full static, database and integration suite\s*$/m.test(
      fullQualityBlock,
    )
  ) {
    throw new Error(
      "ci.yml: nome de full-quality mudou ou virou dinamico; o check exigido no ruleset deixa de casar e o merge para de ser bloqueado por ele",
    );
  }
  // `run:` e nao substring solta: o proprio cabecalho deste job cita os comandos
  // em prosa, e um comentario nao executa suite nenhuma.
  for (const suiteScript of ["test:integration", "test:e2e"]) {
    if (!fullQualityBlock.includes(`run: pnpm ${suiteScript}`)) {
      throw new Error(
        `ci.yml: full-quality nao executa mais ${suiteScript}; o job continuaria verde sem provar dinheiro`,
      );
    }
  }

  // ==========================================================================
  // O INVENTARIO DOS PASSOS PRESOS AO DISPATCH — 29/08/2026.
  // ==========================================================================
  //
  // A assercao acima proibe condicao de JOB, e so. Mas condicao de PASSO some
  // com UMA prova sem sumir com nada visivel: o job continua verde, com o mesmo
  // nome, tendo medido menos. Foi assim que a suite de dinheiro inteira passou
  // vinte e tres dias sem rodar, e e assim que o proximo passo sairia do
  // caminho automatico sem nada acusar.
  //
  // Entao o autoteste passa a nomear os UNICOS passos de `full-quality` que
  // podem exigir dispatch manual. Cada um tem o motivo escrito no proprio
  // ci.yml, e os dois motivos sao diferentes:
  //
  //  - `check:program-truth` nao mede o COMMIT: mede o quanto `docs/program/`
  //    envelheceu em relacao a ele. Solto aqui, o primeiro dia de documentacao
  //    atrasada pintaria de vermelho TODO PR aberto, por um motivo que nenhum
  //    deles causou. O gate nao se perde — o job `quality`, que e o
  //    obrigatorio, ja o roteia pelo planner quando as fontes dele mudam.
  //
  //  - a sonda de SHA publicado fala com PRODUCAO pela rede. Com o job rodando
  //    em todo PR e push, solta-la multiplicaria por dezenas ao dia as batidas
  //    nas origens publicas para responder uma pergunta que nenhum PR faz ("o
  //    que esta no ar agora?"), e um CI que reprova por deriva de deploy vira
  //    trava de deploy: a Railway so promove com check suite verde, entao a
  //    sonda bloqueante transformaria toda deriva em impossibilidade de
  //    conserta-la. A DETECCAO dela nao depende desta decisao — ver a catraca
  //    de `check:recovery-contract` logo abaixo.
  //
  // Acrescentar um terceiro nome aqui e um ato deliberado, com motivo escrito.
  // Esse e o ponto.
  const dispatchOnlySteps = new Set([
    "Enforce program truth anchoring and self-consistency",
    "Probe published SHA against production origins (informative)",
  ]);
  const fullQualitySteps = workflowSteps(fullQualityBlock);
  const seenDispatchOnly = new Set();
  for (const step of fullQualitySteps) {
    // Ancorado em `^ {8}if:` e nao em substring: o cabecalho deste job cita a
    // expressao `github.event_name == 'workflow_dispatch'` em PROSA, duas
    // vezes, e um comentario nao condiciona passo nenhum.
    if (!/^ {8}if: [^\n]*workflow_dispatch/m.test(step.body)) continue;
    seenDispatchOnly.add(step.name);
    if (!dispatchOnlySteps.has(step.name)) {
      throw new Error(
        `ci.yml: o passo "${step.name}" de full-quality foi condicionado ao dispatch manual sem entrar na lista do autoteste; ele deixaria de medir em pull_request com o job continuando verde`,
      );
    }
  }
  for (const declared of dispatchOnlySteps) {
    if (!fullQualitySteps.some((step) => step.name === declared)) {
      throw new Error(
        `ci.yml: a lista de passos presos ao dispatch cita "${declared}", que nao existe mais em full-quality; lista que nao casa com o arquivo para de proteger`,
      );
    }
  }

  // A METADE DETERMINISTA DE REL-SHA-001 REPROVA, E PRECISA CONTINUAR
  // REPROVANDO. A sonda contra producao esta presa ao dispatch acima, e isso
  // convida a conclusao errada de que "deriva de release nao e verificada no
  // CI". E verificada: `check:recovery-contract` roda `scripts/tests/*.test.mjs`,
  // onde vivem "REL-SHA-001 sonda do SHA publicado contra origem HTTP falsa"
  // (a sonda INTEIRA contra uma origem HTTP local que mente o carimbo) e
  // "REL-SHA-001 gate do carimbo no artefato construido". Medido na execucao
  // 33275998181: os dois verdes em pull_request, fora de qualquer dispatch.
  //
  // A separacao que esta catraca guarda e a que importa: o que precisa de rede
  // fica no dispatch, o que decide fica bloqueando. Sem ela, alguem que
  // condicionasse este passo apagaria a deteccao inteira e o job continuaria
  // com o mesmo nome e a mesma cor.
  if (!fullQualityBlock.includes("run: pnpm check:recovery-contract")) {
    throw new Error(
      "ci.yml: full-quality nao executa mais check:recovery-contract; a deteccao de deriva de release (REL-SHA-001) deixaria de ser provada em pull_request",
    );
  }

  // AUSENCIA DE NAVEGADOR PRECISA REPROVAR, E NO PASSO QUE SABE EXPLICA-LA.
  // O smoke de Firefox deixou de ser `soft` em 09/08/2026, mas o passo que o
  // provisiona ficou `continue-on-error: true` por mais vinte dias — com a
  // condicao da propria remocao escrita no comentario acima dele. O passo
  // ficava verde sem ter provisionado nada e o vermelho reaparecia ~40s depois,
  // dentro do agregador de qualidade de frontend, longe da causa.
  const firefoxProvisionStep = fullQualitySteps.find(
    (step) => step.name === "Provision Firefox for the second-engine smoke",
  );
  if (!firefoxProvisionStep) {
    throw new Error(
      "ci.yml: o passo que provisiona o Firefox sumiu de full-quality; sem ele 'runner sem Gecko' volta a falhar dentro do agregador",
    );
  }
  if (/^ {8}continue-on-error:/m.test(firefoxProvisionStep.body)) {
    throw new Error(
      "ci.yml: o provisionamento do Firefox voltou a ser continue-on-error; falhar em provisionar passaria por sucesso e o segundo motor deixaria de ser medido",
    );
  }

  // O APP DESKTOP ENTROU NO CI EM 24/09/2026, num passo proprio de
  // full-quality; ate entao os testes de `apps/desktop` nao rodavam em lugar
  // nenhum. O passo precisa existir, EXECUTAR o comando (`run:` ancorado, nao
  // prosa) e nao ter `if:` nem `continue-on-error:`: qualquer um dos tres o
  // tiraria da medicao com o job continuando verde e com o mesmo nome.
  const desktopStep = fullQualitySteps.find(
    (step) => step.name === "Desktop app (Electron) contract tests",
  );
  if (!desktopStep) {
    throw new Error(
      "ci.yml: o passo dos testes do app desktop sumiu de full-quality; os testes do Electron voltariam a nao rodar em lugar nenhum do CI",
    );
  }
  // `--fail-if-no-match` e parte do comando: sem ela, um filtro que nao casa
  // pacote nenhum sai 0 e o passo fica verde sem ter executado teste algum.
  if (
    !/^ {8}run: pnpm --filter @restaurant-os\/desktop --fail-if-no-match test\s*$/m.test(
      desktopStep.body,
    )
  ) {
    throw new Error(
      "ci.yml: o passo do app desktop nao executa mais `pnpm --filter @restaurant-os/desktop --fail-if-no-match test`",
    );
  }
  if (/^ {8}(?:if|continue-on-error):/m.test(desktopStep.body)) {
    throw new Error(
      "ci.yml: o passo do app desktop ganhou if: ou continue-on-error:; ele deixaria de medir em pull_request com o job continuando verde",
    );
  }

  if (
    !workflowJobBlock(ciWorkflow, "browser-quality-build").includes(
      "needs: full-quality",
    )
  ) {
    throw new Error(
      "ci.yml: browser build pode consumir cota depois de falha da suite principal",
    );
  }
  if (
    !workflowJobBlock(ciWorkflow, "browser-quality-aggregate").includes(
      "needs.browser-quality-build.result == 'success'",
    )
  ) {
    throw new Error(
      "ci.yml: agregador pode consumir cota sem artefato de build",
    );
  }
  if (
    !workflowJobBlock(ciWorkflow, "quality").includes(
      "pnpm gate:local -- --required --fail-fast",
    )
  ) {
    throw new Error(
      "ci.yml: job obrigatorio nao chama o gate requerido explicito",
    );
  }

  // `semgrep-registry` entrou em 02/09/2026 (GO-TOOL-07). Ele nao pode escapar
  // para o caminho obrigatorio de PR: usa REDE contra o registry publico, e um
  // required check que depende de terceiro muda de resultado sem o repositorio
  // mudar de linha.
  for (const manualJob of [
    "codeql",
    "dependency-audit",
    "secret-scan",
    "sbom",
    "dast-baseline",
    "semgrep-registry",
  ]) {
    const block = workflowJobBlock(securityWorkflow, manualJob);
    if (!block.includes("github.event_name == 'workflow_dispatch'")) {
      throw new Error(
        `security.yml: job caro ${manualJob} nao esta restrito ao dispatch manual`,
      );
    }
  }

  console.log(
    `[gate:local] planner/workflows OK - ${cases.length + 4} cenarios e 3 contratos.`,
  );
};

/**
 * Os passos de um bloco de job, cada um com o proprio corpo.
 *
 * Existe porque `workflowJobBlock` responde por JOB e a metade cara dos
 * defeitos deste arquivo mora um nivel abaixo: um `if:` ou um
 * `continue-on-error:` colado num passo apaga uma prova sem apagar nada que
 * apareca na lista de checks. Buscar por substring no bloco inteiro nao serve —
 * os cabecalhos em prosa deste ci.yml citam as duas expressoes varias vezes, e
 * foi exatamente assim que uma assercao antiga passou a valer sem ser
 * verdadeira.
 *
 * O corpo de um passo vai do `- name:` dele ate o `- name:` seguinte, entao
 * pode arrastar os comentarios do passo posterior. Isso e inofensivo para quem
 * consulta com padrao ancorado (`^ {8}if:`, `^ {8}continue-on-error:`): chave
 * de passo mora em oito espacos e comentario comeca em seis.
 *
 * @param {string} jobBlock
 * @returns {Array<{ name: string, body: string }>}
 */
const workflowSteps = (jobBlock) => {
  const steps = [];
  let current = null;
  for (const line of jobBlock.split("\n")) {
    const started = /^ {6}- name: (.+?)\s*$/.exec(line);
    if (started) {
      if (current) steps.push(current);
      current = { name: started[1], body: "" };
      continue;
    }
    if (current) current.body += `${line}\n`;
  }
  if (current) steps.push(current);
  return steps;
};

const workflowJobBlock = (source, jobName) => {
  const startPattern = new RegExp(
    `^  ${jobName.replaceAll("-", "\\-")}:\\s*$`,
    "m",
  );
  const start = source.search(startPattern);
  if (start < 0) throw new Error(`job ${jobName} ausente`);

  const tail = source.slice(start);
  const next = tail.slice(1).search(/^  [A-Za-z0-9_-]+:\s*$/m);
  return next < 0 ? tail : tail.slice(0, next + 1);
};

if (args.includes("--plan")) {
  runPlanner();
  process.exit(0);
}

if (args.includes("--self-test-plan")) {
  selfTestPlanner();
  process.exit(0);
}

if (process.version !== "v22.23.4") {
  console.error(
    `[gate:local] Node incorreto: ${process.version}; esperado v22.23.4.`,
  );
  process.exit(2);
}

const pnpmRuntime = spawnSync("pnpm", ["--version"], {
  encoding: "utf8",
  env: childEnv,
  shell: shellForCommand("pnpm"),
});
const detectedPnpm = (pnpmRuntime.stdout ?? "").trim();
if (pnpmRuntime.status !== 0 || detectedPnpm !== "11.26.0") {
  console.error(
    `[gate:local] pnpm incorreto: ${detectedPnpm || "indisponivel"}; esperado 11.26.0.`,
  );
  process.exit(2);
}
const pnpmNodeRuntime = spawnSync("pnpm", ["exec", "node", "--version"], {
  encoding: "utf8",
  env: childEnv,
  shell: shellForCommand("pnpm"),
});
const detectedPnpmNode = (pnpmNodeRuntime.stdout ?? "").trim();
if (pnpmNodeRuntime.status !== 0 || detectedPnpmNode !== "v22.23.4") {
  console.error(
    `[gate:local] Node dos scripts pnpm incorreto: ${detectedPnpmNode || "indisponivel"}; esperado v22.23.4.`,
  );
  process.exit(2);
}
console.log("[gate:local] toolchain exata: Node v22.23.4 + pnpm 11.26.0.");

const comBanco = args.includes("--com-banco");
const failFast = args.includes("--fail-fast");
const requiredMode = args.includes("--required");
// RELATORIO POR ETAPA, opt-in (09/10/2026). A atestacao local que substitui o
// check-run do GitHub (`scripts/gate-attest.mjs`) le o resultado de cada etapa
// daqui, e nao do log. Sem a flag nada e escrito; com a flag sem caminho, o
// gate recusa em vez de rodar sem o relatorio que alguem pediu.
const reportJsonPath = valueOf("--report-json");
if (
  args.some((entry) => entry === "--report-json") ||
  reportJsonPath === ""
) {
  console.error(
    "[gate:local] --report-json exige um caminho: --report-json=<arquivo>.",
  );
  process.exit(2);
}
const stepTimeoutMs = Number(
  process.env.GATE_LOCAL_STEP_TIMEOUT_MS ?? 15 * 60_000,
);

if (!Number.isFinite(stepTimeoutMs) || stepTimeoutMs <= 0) {
  console.error("GATE_LOCAL_STEP_TIMEOUT_MS deve ser um inteiro positivo.");
  process.exit(2);
}

/**
 * A ordem importa: contratos rapidos precedem builds. Esta e a suite requerida
 * comprovadamente verde no baseline atual, nao uma certificacao de release.
 *
 * Divida preexistente medida em 20/08/2026 e atribuida ao fluxo manual:
 * - lint API: quatro budgets estourados e formatacao pendente;
 * - fixture credentials: 7 URLs legadas ainda usam senha literal; o ratchet
 *   abaixo aceita somente os sete achados exatos e reprova qualquer alteracao;
 * - recovery: 1 coluna sem fingerprint e 1 baseline de tokens desatualizada.
 *
 * TODA etapa com `--filter` leva `--fail-if-no-match` (24/09/2026). Sem a
 * flag, o pnpm 11.26.0 imprime "No projects matched the filters" e sai 0: um
 * pacote renomeado, ou excluido do workspace, viraria etapa verde que nao
 * executou nada. Com ela a falta de pacote sai 1. O teste
 * `scripts/tests/gate-local-filter-no-match.test.mjs` prende a regra.
 */
const etapas = [
  {
    nome: "autoteste do roteador e dos workflows",
    comando: "node",
    args: ["./scripts/gate-local.mjs", "--self-test-plan"],
  },
  {
    // UM construtor so. Ate 03/09/2026 cada consumidor (web, menu, api,
    // api-client) tinha hooks pretypecheck/prelint/pretest que reconstruiam os
    // mesmos pacotes injetados em paralelo, por cima do `dependsOn: ["^build"]`
    // que o turbo ja garante — e o `clean-dist` de um apagava o `dist/` que o
    // outro estava lendo ("Cannot find module '@restaurant-os/offline-sync'").
    // Os hooks sairam; quem invoca um pacote direto (este portao, um dev)
    // constroi os compartilhados aqui, uma vez, em ordem topologica.
    nome: "build dos pacotes compartilhados (uma vez, antes de todo consumidor)",
    comando: "pnpm",
    args: ["run", "build:packages"],
  },
  {
    nome: "contrato de deploy e workflows",
    comando: "node",
    args: ["./scripts/check-deploy-contract.mjs"],
  },
  {
    /*
     * CAPACIDADE NOVA SEM VARIAVEL DECLARADA, 18/09/2026. COURIER_LINK entrou
     * no catalogo com o Portal do Motoboy. O pre-deploy reprova quando uma
     * chave do catalogo nao tem valor — e ele roda para os TRES perfis, nao so
     * para a API. A API recebeu a variavel e voltou; os tres workers e o
     * consumer nao receberam e ficaram reprovando por mais de seis horas,
     * rodando a versao do dia anterior, sem ninguem ver.
     *
     * Esta etapa e barata (le tres arquivos) e fica junto do contrato de
     * deploy porque responde a mesma pergunta: o que este merge exige do
     * ambiente esta escrito em algum lugar que o portao alcanca?
     */
    nome: "capacidade de release declarada em todo servico que roda pre-deploy",
    comando: "node",
    args: ["./scripts/check-release-capability-inventory.mjs"],
  },
  {
    nome: "specs compilam para JavaScript valido",
    comando: "node",
    args: ["./scripts/check-spec-emit.mjs"],
  },
  {
    nome: "credenciais de fixture (ratchet exato de 7 achados legados)",
    comando: "pnpm",
    args: ["check:fixture-credentials"],
    knownFailure: {
      status: 1,
      fragments: [],
      findingHeader:
        "[fixture-credentials] URL de banco COM SENHA em arquivo versionado:",
      findingHashes: fixtureCredentialFindingHashes,
    },
  },
  {
    nome: "isolamento estrutural de tenant",
    comando: "node",
    args: ["./scripts/check-tenant-isolation.mjs"],
  },
  {
    nome: "escopo de tenant",
    comando: "node",
    args: ["./scripts/check-tenant-query-scoping.mjs"],
  },
  {
    nome: "specs de integracao registrados",
    comando: "node",
    args: ["./scripts/check-integration-specs-registered.mjs"],
  },
  {
    nome: "catalogo de ajuda",
    comando: "node",
    args: ["./scripts/check-help-catalog.mjs"],
  },
  {
    nome: "lint de workflows (actionlint + shellcheck, sem pular)",
    comando: "node",
    args: ["./scripts/check-workflow-lint.mjs"],
  },
  {
    nome: "toda trava de producao com blocker registrado",
    comando: "node",
    args: ["./scripts/check-wall-blocker-registry.mjs"],
  },
  {
    nome: "goldens de provedor de IA",
    comando: "node",
    args: ["./services/api/scripts/check-provider-goldens.mjs"],
  },
  {
    nome: "compatibilidade MFA",
    comando: "pnpm",
    args: ["check:mfa-runtime"],
  },
  {
    nome: "linguagem cientifica honesta",
    comando: "pnpm",
    args: ["check:scientific-language"],
  },
  {
    nome: "avaliacao offline deterministica da IA",
    comando: "pnpm",
    args: ["--filter", "api", "--fail-if-no-match", "eval:ai:offline"],
  },
  {
    nome: "contrato operacional",
    comando: "pnpm",
    args: ["check:operations-contract"],
  },
  {
    nome: "contrato de observabilidade de producao",
    comando: "pnpm",
    args: ["check:production-observability"],
  },
  {
    nome: "contratos de backup e restore",
    comando: "pnpm",
    args: ["test:db-backup"],
  },
  {
    nome: "contrato do monitor sintetico",
    comando: "pnpm",
    args: ["test:synthetic-monitor"],
  },
  {
    nome: "contrato do watchdog externo",
    comando: "pnpm",
    args: ["test:external-watchdog"],
  },
  {
    nome: "contratos de recovery/release (baseline LF isolada so no Windows)",
    comando: "node",
    args: ["--test", ...recoveryContractSkipArgs, "scripts/tests/*.test.mjs"],
  },
  {
    nome: "cobertura financeira do recovery (ratchet de 1 coluna conhecida)",
    comando: "pnpm",
    args: ["check:recovery-coverage"],
    knownFailure: {
      status: 1,
      fragments: [
        "VEREDITO: 1 problema(s) de prontidao:",
        "Coluna de centavos fora do drill: BranchSettings.publicOrderCardMinInstallmentCents.",
      ],
    },
  },
  {
    nome: "contratos canonicos compartilhados",
    comando: "pnpm",
    args: ["--filter", "@restaurant-os/contracts", "--fail-if-no-match", "test"],
  },
  {
    nome: "SDK publico",
    comando: "pnpm",
    args: ["--filter", "@restaurant-os/api-client", "--fail-if-no-match", "test"],
  },
  {
    nome: "catalogo compartilhado",
    comando: "pnpm",
    args: ["--filter", "@restaurant-os/help-catalog", "--fail-if-no-match", "test"],
  },
  {
    nome: "nucleo monetario",
    comando: "pnpm",
    args: ["--filter", "@restaurant-os/money-core", "--fail-if-no-match", "test"],
  },
  {
    nome: "sincronizacao offline",
    comando: "pnpm",
    args: ["--filter", "@restaurant-os/offline-sync", "--fail-if-no-match", "test"],
  },
  {
    // Ate 24/09/2026 os 29 testes de `apps/desktop` nao rodavam em portao
    // nenhum, nem aqui nem no CI: isolamento do preload, IPC por origem,
    // permissoes e o spooler que decide se um cupom saiu ou ficou incerto.
    // O Electron e simulado; nao precisa do binario, que o workspace nem baixa.
    // `node --test` com glob vazio tambem sai 0 ("# tests 0"): o teste da
    // etapa exige ao menos um `test/*.test.cjs` no pacote.
    nome: "app desktop (Electron com runtime simulado)",
    comando: "pnpm",
    args: ["--filter", "@restaurant-os/desktop", "--fail-if-no-match", "test"],
  },
  {
    nome: "cliente Prisma gerado no clone limpo",
    comando: "pnpm",
    args: ["--filter", "api", "--fail-if-no-match", "db:generate"],
    env: {
      // Prisma 7 carrega a configuracao antes de gerar o client, embora nao
      // conecte ao banco. Preserve uma URL real quando fornecida e use um valor
      // apenas sintatico, sem credencial, nos clones hermeticos do CI.
      DATABASE_URL:
        process.env.DATABASE_URL ?? "postgresql://localhost:5432/mawall_gate",
    },
  },
  {
    nome: "build da API (typecheck do back)",
    comando: "pnpm",
    args: ["--filter", "api", "--fail-if-no-match", "build"],
  },
  {
    nome: "unitarios da API",
    comando: "node",
    cwd: "./services/api",
    args: [
      "./node_modules/jest/bin/jest.js",
      "--config",
      "./test/jest-unit.json",
      "--runInBand",
    ],
  },
  /*
   * O ORCAMENTO DE LINT DA API, que o CI roda (`turbo lint` → `api#lint` →
   * `services/api/scripts/lint-budget.mjs`) e este portao nao rodava.
   *
   * Em 03/09/2026 #187 passou o portao inteiro verde e reprovou no CI por
   * `no-unsafe-member-access 257 > 254` e `require-await 301 > 300` — tres
   * `mock.calls[0][0]` sem tipo e um `async` sem `await` numa prova nova. O
   * front ja tinha a etapa ("orcamento de lint do front"); a API so tinha o
   * typecheck. Um portao que da verde onde o CI da vermelho nao e portao.
   */
  {
    nome: "orcamento de lint da API",
    comando: "pnpm",
    args: ["--filter", "api", "--fail-if-no-match", "lint"],
  },
  {
    nome: "typecheck do front",
    comando: "pnpm",
    args: ["--filter", "web", "--fail-if-no-match", "typecheck"],
  },
  {
    nome: "orcamento de lint do front",
    comando: "pnpm",
    args: ["--filter", "web", "--fail-if-no-match", "lint"],
  },
  {
    nome: "build do front",
    comando: "node",
    args: ["./scripts/check-frontend-contracts.mjs", "--app=web", "--build-only"],
  },
  {
    nome: "contratos do front",
    comando: "node",
    args: ["./scripts/check-frontend-contracts.mjs", "--app=web", "--test-only"],
  },
  // OS TRES PORTOES DO SALAO 3D.
  //
  // Os dois primeiros existiam no repositorio desde que o mapa 3D entrou, mas
  // nenhum caminho os executava: eram scripts orfaos. O terceiro e novo, e
  // fecha o buraco que deixou o travamento passar — o portao de navegador roda
  // com `--disable-gpu` e nunca liga o renderizador 3D, entao o salao entrou em
  // producao sem NENHUMA cobertura de navegador, e o unico sintoma do laço do
  // mapa de sombra era um `console.warn` que ninguem lia.
  //
  // Os dois primeiros leem `apps/web/dist`, por isso vem logo depois do build.
  {
    nome: "salao 3D fora do caminho critico do bundle",
    comando: "node",
    args: ["./scripts/check-salon-studio-bundle.mjs"],
  },
  {
    nome: "motores 3D inicializam em processo isolado",
    comando: "node",
    args: ["./scripts/check-salon-studio-runtime.mjs"],
  },
  {
    nome: "salao 3D no navegador (WebGL real, console e troca de tema)",
    comando: "node",
    args: ["./scripts/check-salon-studio-console.mjs"],
  },
  {
    nome: "adocao de i18n",
    comando: "node",
    args: ["./scripts/check-i18n-adoption.mjs"],
  },
  {
    nome: "adocao de tokens",
    comando: "node",
    args: ["./scripts/check-token-adoption.mjs"],
  },
  {
    nome: "contrato de design",
    comando: "node",
    args: ["./scripts/check-web-design-contract.mjs"],
  },
  {
    nome: "contrato de acessibilidade",
    comando: "node",
    args: ["./scripts/check-web-accessibility-contract.mjs"],
  },
  {
    nome: "seguranca do front",
    comando: "node",
    args: ["./scripts/check-web-security-baseline.mjs"],
  },
  {
    nome: "build da vitrine publica",
    comando: "node",
    args: ["./scripts/check-frontend-contracts.mjs", "--app=menu", "--build-only"],
  },
  {
    nome: "contratos da vitrine publica",
    comando: "node",
    args: ["./scripts/check-frontend-contracts.mjs", "--app=menu", "--test-only"],
  },
  {
    nome: "isolamento da vitrine publica",
    comando: "node",
    args: ["./scripts/check-public-store-isolation.mjs"],
  },
  {
    nome: "qualidade do console de plataforma",
    comando: "node",
    args: ["./scripts/check-platform-console-quality.mjs"],
  },
  {
    nome: "orcamento do bundle do painel",
    comando: "node",
    args: ["./scripts/check-web-bundle-budget.mjs"],
  },
  {
    // O scanner e intencionalmente fail-closed: ambos os bundles precisam
    // existir. Portanto ele deve observar os artefatos frescos, nunca um dist
    // residual do checkout local.
    nome: "exposicao de segredo no front",
    comando: "node",
    args: ["./scripts/check-frontend-secret-exposure.mjs"],
  },
];

assertFreshFrontendBundleStages(etapas);

/*
 * A INTEGRACAO ENTRA NO `--required`, 24/09/2026 (tarefa 149). Ate aqui a
 * flag so mudava o rotulo do resumo: o job obrigatorio do CI rodava o gate sem
 * banco nenhum, e a suite que carrega os invariantes de dinheiro ficava so no
 * job integral. `--com-banco` continua valendo no modo local, com as mesmas
 * duas etapas.
 */
if (comBanco || requiredMode) {
  etapas.push({
    nome: "integracao (Postgres real)",
    comando: "pnpm",
    args: ["--filter", "api", "--fail-if-no-match", "test:integration"],
    exige: ["TEST_DATABASE_URL"],
  });
  etapas.push({
    nome: "conta nova ponta a ponta (Postgres + Redis reais)",
    comando: "pnpm",
    args: ["test:fresh-account:gate"],
    exige: ["TEST_DATABASE_URL", "REDIS_URL"],
  });
}

// RECUSA ANTECIPADA. Uma variavel ausente so apareceria nas ultimas etapas,
// depois de todos os builds; e pula-las deixaria o gate verde sem ter tocado
// banco. Entao a falta e medida ANTES da primeira etapa, e o gate sai com 2
// sem executar nada. A checagem dentro do laco continua como defesa.
const relatorio = reportJsonPath
  ? createGateLocalReport(reportJsonPath, {
      modo: requiredMode ? "required" : comBanco ? "com-banco" : "local",
      failFast,
      etapas,
      node: process.version,
    })
  : null;
const variaveisAusentes = new Map();
for (const etapa of etapas) {
  for (const nome of etapa.exige ?? []) {
    if (process.env[nome]) continue;
    variaveisAusentes.set(nome, [
      ...(variaveisAusentes.get(nome) ?? []),
      etapa.nome,
    ]);
  }
}
if (variaveisAusentes.size > 0) {
  console.error(
    `[gate:local] ${requiredMode ? "--required" : "--com-banco"}: variavel(is) de ambiente ausente(s); nenhuma etapa foi executada.`,
  );
  for (const [nome, etapasQueExigem] of variaveisAusentes) {
    console.error(`  x ${nome} (exigida por: ${etapasQueExigem.join("; ")})`);
  }
  console.error(
    "\nO gate required/--com-banco RECUSA em vez de pular: sem banco a integracao e a conta nova nao medem nada, e um verde assim seria falha aberta. Defina TEST_DATABASE_URL (Postgres local de teste) e REDIS_URL (Redis local) e rode de novo.",
  );
  relatorio?.recusar([...variaveisAusentes.keys()]);
  process.exit(2);
}

const inicio = Date.now();
const falhas = [];
const indeterminadas = [];
// O planner/autoteste tambem roda em repositorios isolados contendo apenas os
// arquivos do protocolo; carregar o executor so depois das suas saidas.
const { runGateStep } = await import("./lib/gate-step-process.mjs");

for (const [indice, etapa] of etapas.entries()) {
  const rotulo = `[${indice + 1}/${etapas.length}] ${etapa.nome}`;
  const ausentes = (etapa.exige ?? []).filter((nome) => !process.env[nome]);
  if (ausentes.length > 0) {
    const mensagem = `${etapa.nome}: ${ausentes.join(", ")} nao definida(s) - pular em silencio seria falha aberta.`;
    falhas.push(mensagem);
    console.error(`${rotulo}: ${mensagem}`);
    relatorio?.registrar(indice, { status: "FALHA" });
    if (failFast) break;
    continue;
  }

  process.stdout.write(`${rotulo}...\n`);
  relatorio?.iniciar(indice);
  const etapaInicio = Date.now();
  const resultado = await runGateStep(
    executableForCommand(etapa.comando),
    etapa.args,
    {
      stdio: etapa.knownFailure ? "pipe" : "inherit",
      encoding: etapa.knownFailure ? "utf8" : undefined,
      // `pnpm.cmd` precisa do shell no Windows; `node` deve receber argv cru.
      // Isso preserva regexes com espacos/parênteses como um unico argumento.
      shell: shellForCommand(etapa.comando),
      cwd: etapa.cwd ?? process.cwd(),
      env: { ...childEnv, ...(etapa.env ?? {}) },
      timeout: stepTimeoutMs,
    },
  );
  const segundos = ((Date.now() - etapaInicio) / 1000).toFixed(1);
  const capturedOutput = etapa.knownFailure
    ? `${resultado.stdout ?? ""}${resultado.stderr ?? ""}`
    : "";
  if (capturedOutput) process.stdout.write(capturedOutput);
  const knownFailureAccepted = knownFailureMatches(
    resultado.status,
    capturedOutput,
    etapa.knownFailure,
  );

  if (resultado.status !== 0 && !knownFailureAccepted) {
    // Timeout e sinal sao INDETERMINADO, nao reprovacao: a etapa nao chegou a
    // dizer nada sobre o codigo. Em 03/09/2026 duas etapas "reprovaram" por
    // contencao de maquina e passaram sozinhas minutos depois; um resumo que
    // chama isso de "codigo 1" ensina a reexecutar em vez de ler.
    const indeterminada =
      resultado.error?.code === "ETIMEDOUT" ||
      resultado.signal != null ||
      resultado.cleanupError != null;
    const detalhe = indeterminada
      ? `INDETERMINADO (${resultado.error?.code === "ETIMEDOUT" ? "timeout" : (resultado.signal ?? "falha ao encerrar arvore")})`
      : `codigo ${resultado.status ?? "nulo"}`;
    if (indeterminada) indeterminadas.push(etapa.nome);
    falhas.push(`${etapa.nome}: ${detalhe} apos ${segundos}s`);
    relatorio?.registrar(indice, {
      status: indeterminada ? "INDETERMINADO" : "FALHA",
      codigo: resultado.status,
      sinal: resultado.signal,
      segundos,
    });
    if (resultado.cleanupError) {
      console.error(
        `${rotulo}: encerramento da arvore falhou; nenhuma outra etapa sera iniciada: ${resultado.cleanupError.message}`,
      );
    }
    if (resultado.interruptedSignal) {
      relatorio?.finalizar("FALHA");
      process.exit(resultado.interruptedSignal === "SIGINT" ? 130 : 143);
    }
    if (resultado.cleanupError) break;
    if (failFast) break;
  } else {
    console.log(
      `${rotulo}: OK${knownFailureAccepted ? " (divida conhecida contida pelo ratchet)" : ""} (${segundos}s)`,
    );
    relatorio?.registrar(indice, {
      status: knownFailureAccepted ? "OK_DIVIDA_CONTIDA" : "OK",
      codigo: resultado.status,
      segundos,
    });
  }
}

const minutos = ((Date.now() - inicio) / 60000).toFixed(1);

if (falhas.length > 0) {
  console.error(
    `\n[gate:local] FALHA em ${falhas.length} etapa(s) (${minutos} min):`,
  );
  for (const falha of falhas) console.error(`  x ${falha}`);
  if (indeterminadas.length > 0) {
    console.error(
      `\n  ${indeterminadas.length} etapa(s) INDETERMINADA(S) — nao mediram o codigo. ` +
        "Rode-as sozinhas, com a maquina livre, antes de acreditar num vermelho.",
    );
  }
  console.error(
    "\nCorrija antes do push. O check automatico nao substitui o gate manual integral.",
  );
  relatorio?.finalizar("FALHA");
  process.exit(1);
}

relatorio?.finalizar("OK");

console.log(
  `\n[gate:local] OK - ${etapas.length} etapas verdes em ${minutos} min (${requiredMode ? "required" : comBanco ? "local com banco" : "local"}).`,
);
if (!comBanco && !requiredMode) {
  console.log(
    "[gate:local] Schema/migration/consulta exige nova rodada com --com-banco.",
  );
}
console.log(
  "[gate:local] Layout exige a matriz de navegador no container Linux.",
);
console.log(
  `[gate:local] Lint API e contratos de recovery foram executados; 7 achados em fixtures e 1 coluna financeira seguem contidos por ratchets exatos. ${comBanco || requiredMode ? "Integracao e conta nova rodaram contra Postgres/Redis reais; E2E, broker" : "Banco, broker"}, restore real e certificacao do release exigem suas provas especificas.`,
);
