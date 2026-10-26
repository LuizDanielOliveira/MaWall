import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { ATTESTATION_DIR, createGitRunner } from "../lib/gate-attestation.mjs";
import { createGateLocalReport } from "../lib/gate-local-report.mjs";
import {
  AttestationRefusal,
  parseAttestArguments,
  runGateAttestation,
} from "../gate-attest.mjs";
import { verifyRevision } from "../gate-verify-attestation.mjs";
import {
  createSandbox,
  fixedPlanner,
  passingLane,
} from "./helpers/git-sandbox.mjs";

/*
 * `pnpm gate:attest` com o gate trocado por um falso: prova as recusas (nada
 * executado, nada gravado), o veredito (o mesmo criterio da verificacao) e o
 * ciclo completo atestar -> commitar -> verificar.
 */

const TOOLCHAIN = {
  node: "v22.23.4",
  pnpm: "11.26.0",
  pnpmNode: "v22.23.4",
  git: "git version teste",
};
const ENV_OK = {
  TEST_DATABASE_URL: "postgresql://teste",
  REDIS_URL: "redis://teste",
};
const STEPS = ["autoteste", "build", "integracao (Postgres real)"].map(
  (nome) => ({ nome, comando: "node", args: [nome] }),
);

const lanesFor = ({ base, required }) => ({
  programTruth: required.programTruth
    ? passingLane()
    : { ...passingLane(), required: false, status: "NAO_REQUERIDO" },
  semgrep: passingLane(),
  dependencyAudit: required.dependencyAudit
    ? passingLane()
    : { ...passingLane(), required: false, status: "NAO_REQUERIDO" },
  secretScan: passingLane(base),
  codeql: {
    required: false,
    status: "SEM_EQUIVALENTE_LOCAL",
    command: null,
    exit: null,
    seconds: null,
    detail: null,
    base: null,
  },
});

/** Executor falso: instala, roda o "gate" (escrevendo o relatorio) e mais nada. */
function fakeExec({ failStep = null, touch = null, sandbox } = {}) {
  const calls = [];
  const exec = async (command, args, options) => {
    calls.push([command, ...args].join(" "));
    if (command === "pnpm" && args[0] === "install")
      return { exit: 0, signal: null, seconds: 1, stdout: "" };
    if (command === "node" && args[0] === "./scripts/gate-local.mjs") {
      const reportPath = args
        .find((arg) => arg.startsWith("--report-json="))
        .slice("--report-json=".length);
      const report = createGateLocalReport(reportPath, {
        modo: "required",
        failFast: false,
        etapas: STEPS,
        node: "v22.23.4",
      });
      STEPS.forEach((step, index) =>
        report.registrar(index, {
          status: index === failStep ? "FALHA" : "OK",
          codigo: index === failStep ? 1 : 0,
          segundos: 1,
        }),
      );
      report.finalizar(failStep === null ? "OK" : "FALHA");
      if (touch)
        writeFileSync(join(sandbox.repo, touch), "alterado pelo gate\n");
      return {
        exit: failStep === null ? 0 : 1,
        signal: null,
        seconds: 3,
        stdout: "",
      };
    }
    throw new Error(
      `comando inesperado: ${command} ${args.join(" ")} em ${options?.cwd}`,
    );
  };
  return { exec, calls };
}

function prepared(t) {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  sandbox.run(["update-ref", "refs/remotes/origin/main", sandbox.initial]);
  sandbox.run(["checkout", "--quiet", "-b", "feature"]);
  sandbox.commit("feat", {
    "restaurant-os/services/api/src/app.ts": "export const app = 2;\n",
  });
  return sandbox;
}

function deps(sandbox, extra = {}) {
  let tick = Date.parse("2026-10-09T12:00:00.000Z");
  return {
    git: sandbox.git,
    env: ENV_OK,
    toolchain: TOOLCHAIN,
    planFor: fixedPlanner(),
    runLanes: async ({ base, required }) => lanesFor({ base, required }),
    now: () => new Date((tick += 1000)),
    say: () => {},
    platform: "linux",
    arch: "x64",
    ...extra,
  };
}

test("argumentos: --sha exato, --base, --commit, --fail-fast; desconhecido recusa", () => {
  assert.deepEqual(
    parseAttestArguments(["--", "--fail-fast", "--commit", "--base=main"]),
    {
      sha: null,
      base: "main",
      failFast: true,
      commit: true,
    },
  );
  assert.throws(() => parseAttestArguments(["--sha=abc"]), AttestationRefusal);
  assert.throws(
    () => parseAttestArguments(["--required"]),
    /argumento desconhecido/u,
  );
});

test("ciclo completo: atesta, grava so a PASS versionada, commita e a verificacao aceita", async (t) => {
  const sandbox = prepared(t);
  const head = sandbox.run(["rev-parse", "HEAD"]);
  const { exec, calls } = fakeExec();
  const result = await runGateAttestation(
    { sha: head, base: "origin/main", failFast: false, commit: true },
    deps(sandbox, { exec }),
  );

  assert.equal(result.doc.result, "PASS", result.doc.problems.join(", "));
  assert.deepEqual(calls, [
    "pnpm install --frozen-lockfile",
    `node ./scripts/gate-local.mjs --required --report-json=${join(sandbox.repo, "restaurant-os", "artifacts", "gate-attest", head, "20261009T120001Z.gate-report.json")}`,
  ]);
  assert.equal(result.doc.gate.stepsPassed, 3);
  assert.equal(result.doc.gate.stepsTotal, 3);
  assert.equal(result.doc.base.sha, sandbox.initial);
  assert.equal(result.doc.environment.TEST_DATABASE_URL, true);
  assert.ok(
    !JSON.stringify(result.doc).includes("postgresql://teste"),
    "valor de variavel nunca e gravado",
  );
  assert.match(result.doc.log.sha256, /^[0-9a-f]{64}$/u);
  assert.equal(result.committed, true);

  const attestedCommit = sandbox.run(["rev-parse", "HEAD"]);
  assert.notEqual(attestedCommit, head);
  assert.deepEqual(
    sandbox.run(["show", "--name-only", "--format=", "HEAD"]).split("\n"),
    [result.versioned],
  );
  assert.equal(
    sandbox.run(["status", "--porcelain=v1", "--untracked-files=all"]),
    "",
  );
  const verification = verifyRevision(sandbox.git, "HEAD", {
    planFor: fixedPlanner(),
  });
  assert.equal(
    verification.verified,
    true,
    JSON.stringify(verification.candidates),
  );
  assert.equal(verification.accepted.attestedCommit, head);
});

test("--commit funciona de dentro de restaurant-os/, de onde o pnpm roda o script", async (t) => {
  // O caso real: `pnpm gate:attest -- --commit` executa com o diretorio do
  // projeto como cwd, e o caminho da atestacao e relativo a raiz do repositorio.
  const sandbox = prepared(t);
  const head = sandbox.run(["rev-parse", "HEAD"]);
  const { exec } = fakeExec();
  const result = await runGateAttestation(
    { sha: head, base: "origin/main", failFast: false, commit: true },
    deps(sandbox, {
      exec,
      git: createGitRunner({
        cwd: join(sandbox.repo, "restaurant-os"),
        env: sandbox.env,
      }),
    }),
  );

  assert.equal(result.doc.result, "PASS", result.doc.problems.join(", "));
  assert.equal(result.committed, true);
  assert.deepEqual(
    sandbox.run(["show", "--name-only", "--format=", "HEAD"]).split("\n"),
    [result.versioned],
  );
  assert.equal(
    sandbox.run(["status", "--porcelain=v1", "--untracked-files=all"]),
    "",
  );
});

test("commit que ja esta na main usa o primeiro pai como base (diff que ele trouxe)", async (t) => {
  const sandbox = prepared(t);
  const head = sandbox.run(["rev-parse", "HEAD"]);
  sandbox.run(["update-ref", "refs/remotes/origin/main", head]);
  const seen = [];
  const { exec } = fakeExec();
  const result = await runGateAttestation(
    { sha: null, base: "origin/main", failFast: false, commit: false },
    deps(sandbox, {
      exec,
      planFor: (base, target) => (
        seen.push([base, target]),
        fixedPlanner()(base, target)
      ),
    }),
  );
  assert.equal(result.doc.result, "PASS", result.doc.problems.join(", "));
  assert.equal(result.doc.base.sha, sandbox.initial);
  assert.deepEqual(seen, [[sandbox.initial, head]]);
});

test("gate vermelho: atestacao FAIL so na copia local, nada versionado", async (t) => {
  const sandbox = prepared(t);
  const head = sandbox.run(["rev-parse", "HEAD"]);
  const { exec } = fakeExec({ failStep: 1 });
  const result = await runGateAttestation(
    { sha: null, base: "origin/main", failFast: false, commit: false },
    deps(sandbox, { exec }),
  );
  assert.equal(result.doc.result, "FAIL");
  assert.ok(result.doc.problems.includes("GATE_SAIDA_NAO_ZERO"));
  assert.ok(result.doc.problems.includes("GATE_ETAPA_2_FALHA"));
  assert.equal(result.versioned, null);
  assert.ok(existsSync(result.localCopy));
  assert.equal(existsSync(join(sandbox.repo, ATTESTATION_DIR)), false);
  assert.equal(sandbox.run(["rev-parse", "HEAD"]), head);
});

test("gate que altera arquivo versionado nao produz PASS", async (t) => {
  const sandbox = prepared(t);
  const { exec } = fakeExec({
    touch: "restaurant-os/services/api/src/app.ts",
    sandbox,
  });
  const result = await runGateAttestation(
    { sha: null, base: "origin/main", failFast: false, commit: false },
    deps(sandbox, { exec }),
  );
  assert.equal(result.doc.result, "FAIL");
  assert.ok(
    result.doc.problems.includes("ARQUIVO_VERSIONADO_ALTERADO_PELO_GATE"),
  );
});

test("faixa exigida que nao passou impede PASS", async (t) => {
  const sandbox = prepared(t);
  const { exec } = fakeExec();
  const result = await runGateAttestation(
    { sha: null, base: "origin/main", failFast: false, commit: false },
    deps(sandbox, {
      exec,
      runLanes: async ({ base, required }) => ({
        ...lanesFor({ base, required }),
        semgrep: {
          ...passingLane(),
          status: "INDISPONIVEL",
          detail: "docker indisponivel",
        },
      }),
    }),
  );
  assert.equal(result.doc.result, "FAIL");
  assert.ok(result.doc.problems.includes("FAIXA_semgrep_INDISPONIVEL"));
});

const refusals = [
  [
    "arvore suja (arquivo nao rastreado)",
    (sandbox) => writeFileSync(join(sandbox.repo, "solto.ts"), "x"),
    {},
    "ARVORE_SUJA",
  ],
  [
    "mudanca rastreada sem commit",
    (sandbox) =>
      writeFileSync(
        join(sandbox.repo, "restaurant-os/services/api/src/app.ts"),
        "y",
      ),
    {},
    "ARVORE_SUJA",
  ],
  [
    "sem REDIS_URL",
    () => {},
    { env: { TEST_DATABASE_URL: "postgresql://teste" } },
    "AMBIENTE_INCOMPLETO",
  ],
  [
    "node divergente",
    () => {},
    { toolchain: { ...TOOLCHAIN, node: "v22.23.2", pnpmNode: "v22.23.2" } },
    "TOOLCHAIN_DIVERGENTE",
  ],
  [
    "pnpm divergente",
    () => {},
    { toolchain: { ...TOOLCHAIN, pnpm: "12.10.1" } },
    "TOOLCHAIN_DIVERGENTE",
  ],
  [
    "base inexistente",
    () => {},
    { base: "origin/nao-existe" },
    "BASE_INDISPONIVEL",
  ],
  [
    "sha diferente do HEAD",
    () => {},
    { sha: "f".repeat(40) },
    "SHA_DIVERGENTE",
  ],
];

for (const [name, mutate, override, code] of refusals) {
  test(`recusa antes de executar: ${name}`, async (t) => {
    const sandbox = prepared(t);
    mutate(sandbox);
    const { exec, calls } = fakeExec();
    const { base = "origin/main", sha = null, ...depOverride } = override;
    await assert.rejects(
      runGateAttestation(
        { sha, base, failFast: false, commit: false },
        deps(sandbox, { exec, ...depOverride }),
      ),
      (error) => error instanceof AttestationRefusal && error.code === code,
    );
    assert.deepEqual(calls, [], "nada pode ter sido executado");
    assert.equal(
      existsSync(join(sandbox.repo, "restaurant-os", "artifacts")),
      false,
      "nada pode ter sido gravado",
    );
  });
}

test("relatorio do gate: transicoes, NAO_EXECUTADA no fail-fast e recusa", async (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  const path = join(sandbox.root, "relatorio.json");
  const report = createGateLocalReport(path, {
    modo: "required",
    failFast: true,
    etapas: STEPS,
    node: "v22.23.4",
  });
  const read = () => JSON.parse(readFileSync(path, "utf8"));
  assert.equal(read().resultado, "EXECUTANDO");
  assert.deepEqual(
    read().etapas.map((etapa) => etapa.status),
    ["PENDENTE", "PENDENTE", "PENDENTE"],
  );
  report.iniciar(0);
  assert.equal(read().etapas[0].status, "EXECUTANDO");
  report.registrar(0, {
    status: "OK_DIVIDA_CONTIDA",
    codigo: 1,
    segundos: "2.5",
  });
  report.registrar(1, {
    status: "INDETERMINADO",
    sinal: "SIGTERM",
    segundos: "900.0",
  });
  report.finalizar("FALHA");
  const final = read();
  assert.equal(final.resultado, "FALHA");
  assert.deepEqual(
    final.etapas.map((etapa) => etapa.status),
    ["OK_DIVIDA_CONTIDA", "INDETERMINADO", "NAO_EXECUTADA"],
  );
  assert.equal(final.etapas[0].segundos, 2.5);
  assert.throws(
    () => report.registrar(0, { status: "VERDE" }),
    /status desconhecido/u,
  );
  assert.deepEqual(
    readdirSync(sandbox.root).filter((name) => name.endsWith(".tmp")),
    [],
  );

  const refused = createGateLocalReport(join(sandbox.root, "recusa.json"), {
    modo: "required",
    failFast: false,
    etapas: STEPS,
    node: "v22.23.4",
  });
  refused.recusar(["TEST_DATABASE_URL"]);
  const refusedDoc = JSON.parse(
    readFileSync(join(sandbox.root, "recusa.json"), "utf8"),
  );
  assert.equal(refusedDoc.resultado, "RECUSADO");
  assert.deepEqual(refusedDoc.variaveisAusentes, ["TEST_DATABASE_URL"]);
});

test("gate-local liga o relatorio sem mudar o comportamento sem a flag", () => {
  const gate = readFileSync(
    new URL("../gate-local.mjs", import.meta.url),
    "utf8",
  ).replaceAll("\r\n", "\n");
  assert.match(gate, /const reportJsonPath = valueOf\("--report-json"\);/u);
  assert.match(
    gate,
    /const relatorio = reportJsonPath\n\s+\? createGateLocalReport\(reportJsonPath, \{/u,
  );
  // Toda escrita do relatorio e opcional (`relatorio?.`): sem a flag, nada muda.
  const calls = [
    ...gate.matchAll(
      /relatorio(\??)\.(iniciar|registrar|recusar|finalizar)\(/gu,
    ),
  ];
  assert.ok(calls.length >= 6, `achei ${calls.length}`);
  assert.ok(
    calls.every((match) => match[1] === "?"),
    "chamada sem `?.` quebraria o gate sem --report-json",
  );
  // A recusa por variavel ausente registra antes de sair com 2; o fim registra
  // FALHA antes de sair com 1 e OK no caminho verde.
  assert.match(
    gate,
    /relatorio\?\.recusar\(\[\.\.\.variaveisAusentes\.keys\(\)\]\);\n\s+process\.exit\(2\);/u,
  );
  assert.match(
    gate,
    /relatorio\?\.finalizar\("FALHA"\);\n\s+process\.exit\(1\);/u,
  );
  assert.match(gate, /relatorio\?\.finalizar\("OK"\);/u);
  // O planner e o autoteste continuam saindo antes de qualquer relatorio.
  assert.ok(
    gate.indexOf('args.includes("--plan")') <
      gate.indexOf("const reportJsonPath"),
  );
});
