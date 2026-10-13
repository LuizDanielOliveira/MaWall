import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import {
  SEMGREP_EXPECTED_RULES,
  SEMGREP_IMAGE,
  SEMGREP_NEGATIVE_FIXTURE,
  SEMGREP_POSITIVE_FIXTURE,
  SEMGREP_RULES,
  TRUFFLEHOG_IMAGE,
  judgeSemgrepRepoReport,
  mountsForRepository,
  repositoryMounts,
  windowsWorktreeSuffix,
  runDependencyAuditLane,
  runSecretScanLane,
  runSecurityLanes,
  runSemgrepLane,
  trufflehogDockerArgs,
} from "../lib/security-local.mjs";

/*
 * O EQUIVALENTE LOCAL DO JOB OBRIGATORIO DE SEGURANCA (09/10/2026).
 * As faixas precisam rodar o MESMO que o `security.yml` rodava: mesmas
 * imagens por digest, mesmas fixtures, mesmas regras esperadas, mesmas
 * flags. As provas abaixo reprovam se as duas copias divergirem — enquanto o
 * workflow existir como especificacao do CI antigo.
 */

const workflow = readFileSync(
  new URL("../../../.github/workflows/security.yml", import.meta.url),
  "utf8",
).replaceAll("\r\n", "\n");

function heredoc(name) {
  const start = workflow.indexOf(`cat >"$FIXTURE_ROOT/${name}" <<'EOF'\n`);
  assert.ok(start >= 0, `heredoc ${name} ausente no security.yml`);
  const body = workflow.slice(workflow.indexOf("\n", start) + 1);
  const lines = [];
  for (const line of body.split("\n")) {
    if (line.trim() === "EOF") break;
    lines.push(line.slice(10));
  }
  return `${lines.join("\n")}\n`;
}

test("fixtures, regras esperadas, imagens e flags sao as do security.yml", () => {
  assert.equal(SEMGREP_POSITIVE_FIXTURE, heredoc("positive.tsx"));
  assert.equal(SEMGREP_NEGATIVE_FIXTURE, heredoc("negative.tsx"));
  const rules = /expected_rules=\(\n([\s\S]*?)\n\s+\)/u.exec(workflow)?.[1];
  assert.ok(rules, "lista expected_rules ausente");
  assert.deepEqual(
    rules
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
    [...SEMGREP_EXPECTED_RULES],
  );
  assert.ok(workflow.includes(`readonly SEMGREP_IMAGE="${SEMGREP_IMAGE}"`));
  assert.ok(workflow.includes(`readonly RULES="${SEMGREP_RULES}"`));
  assert.ok(
    workflow.includes(`readonly TRUFFLEHOG_IMAGE="${TRUFFLEHOG_IMAGE}"`),
  );
  for (const flag of [
    "--fail",
    "--no-update",
    "--results=verified,unknown",
    "--fail-on-scan-errors",
  ]) {
    assert.ok(workflow.includes(flag), flag);
    assert.ok(
      trufflehogDockerArgs({ mounts: [], base: "a", head: "b" }).includes(flag),
      flag,
    );
  }
  assert.ok(workflow.includes("pnpm audit --audit-level=moderate"));
});

test("Windows linked worktree gets a read-only gitfile overlay with bounded metadata paths and cleanup", () => {
  assert.equal(
    windowsWorktreeSuffix("C:/c/.git", "C:/c/.git/worktrees/wt"),
    "worktrees/wt",
  );
  assert.equal(
    windowsWorktreeSuffix("C:/c/.git", "C:/outside/worktrees/wt"),
    null,
  );
  assert.equal(
    windowsWorktreeSuffix("C:/c/.git", "D:/c/.git/worktrees/wt"),
    null,
  );
  assert.equal(
    windowsWorktreeSuffix("C:/c/.git", "C:/c/.git/worktrees/.."),
    null,
  );
  const result = repositoryMounts({
    repoRoot: "C:/wt",
    platform: "win32",
    target: "/src",
    git: {
      text: (args) =>
        args.includes("--git-dir") ? "C:/c/.git/worktrees/wt" : "C:/c/.git",
    },
  });
  assert.equal(result.problem, null);
  assert.ok(
    result.mounts.includes(
      "type=bind,source=C:/c/.git,target=/git-common,readonly",
    ),
  );
  const overlay = result.mounts.find((value) =>
    value.includes("target=/src/.git,"),
  );
  const file = overlay.split("source=")[1].split(",target=")[0];
  assert.equal(
    readFileSync(file, "utf8"),
    "gitdir: /git-common/worktrees/wt\n",
  );
  result.cleanup();
  assert.equal(existsSync(file), false);
});

/** Executor falso de docker/pnpm. `respond(args)` devolve o resultado. */
function fakeExec(respond) {
  const calls = [];
  const exec = async (command, args, options = {}) => {
    calls.push({ command, args, options });
    if (command === "docker" && args[0] === "version")
      return { exit: 0, signal: null, seconds: 0, stdout: "29.6.2\n" };
    return { signal: null, seconds: 1, stdout: "", ...respond(command, args) };
  };
  return { exec, calls };
}

const git = {
  text: (args) =>
    args.includes("--git-dir") || args.includes("--git-common-dir")
      ? "/clone/.git"
      : "",
};

const semgrepTarget = (args) => args.at(-1);
const allRulesJson = JSON.stringify({
  results: SEMGREP_EXPECTED_RULES.map((rule) => ({ check_id: rule })),
  errors: [],
});

test("semgrep: prova as regras nas fixtures e reprova qualquer achado no repositorio", async () => {
  const clean = fakeExec((command, args) => {
    const target = semgrepTarget(args);
    if (target === "/fixtures/positive.tsx")
      return { exit: 1, stdout: allRulesJson };
    if (target === "/fixtures/negative.tsx") return { exit: 0 };
    return { exit: 0, stdout: JSON.stringify({ results: [], errors: [] }) };
  });
  const lane = await runSemgrepLane({
    repoRoot: "/clone",
    exec: clean.exec,
    git,
  });
  assert.equal(lane.status, "PASS", lane.detail);
  const runs = clean.calls.filter((call) => call.args[0] === "run");
  assert.equal(runs.length, 3);
  for (const call of runs) {
    assert.ok(
      call.args.includes("--network") && call.args.includes("none"),
      "semgrep roda sem rede",
    );
    assert.ok(call.args.includes(SEMGREP_IMAGE));
    assert.ok(call.args.includes("--read-only"));
  }

  const finding = fakeExec((command, args) => {
    const target = semgrepTarget(args);
    if (target === "/fixtures/positive.tsx")
      return { exit: 1, stdout: allRulesJson };
    if (target === "/fixtures/negative.tsx") return { exit: 0 };
    return {
      exit: 1,
      stdout: JSON.stringify({
        results: [
          {
            check_id: "mawall.node.no-child-process-exec",
            path: "x.ts",
            start: { line: 3 },
          },
        ],
        errors: [],
      }),
    };
  });
  const failing = await runSemgrepLane({
    repoRoot: "/clone",
    exec: finding.exec,
    git,
  });
  assert.equal(failing.status, "FAIL");
  assert.match(failing.detail, /no-child-process-exec em x\.ts:3/u);

  const blind = fakeExec((command, args) =>
    semgrepTarget(args) === "/fixtures/positive.tsx"
      ? {
          exit: 1,
          stdout: JSON.stringify({
            results: [{ check_id: SEMGREP_EXPECTED_RULES[0] }],
          }),
        }
      : { exit: 0, stdout: JSON.stringify({ results: [], errors: [] }) },
  );
  const blindLane = await runSemgrepLane({
    repoRoot: "/clone",
    exec: blind.exec,
    git,
  });
  assert.equal(blindLane.status, "FAIL");
  assert.match(blindLane.detail, /nao exercitou/u);
});

test("sem docker a faixa e INDISPONIVEL, nunca PASS", async () => {
  const exec = async () => ({ exit: 1, signal: null, seconds: 0, stdout: "" });
  assert.equal(
    (await runSemgrepLane({ repoRoot: "/clone", exec, git })).status,
    "INDISPONIVEL",
  );
  const secret = await runSecretScanLane({
    repoRoot: "/clone",
    base: "a".repeat(40),
    head: "b".repeat(40),
    exec,
    git,
  });
  assert.equal(secret.status, "INDISPONIVEL");
});

test("segredo: exige base exata e cobre o intervalo; worktree no Windows recusa", async () => {
  const noBase = await runSecretScanLane({
    repoRoot: "/clone",
    base: null,
    head: "b".repeat(40),
    exec: async () => ({}),
    git,
  });
  assert.equal(noBase.status, "FAIL");
  assert.match(noBase.detail, /git fetch origin main/u);

  const { exec, calls } = fakeExec(() => ({ exit: 0 }));
  const lane = await runSecretScanLane({
    repoRoot: "/clone",
    base: "a".repeat(40),
    head: "b".repeat(40),
    exec,
    git,
  });
  assert.equal(lane.status, "PASS");
  assert.equal(lane.base, "a".repeat(40));
  const args = calls.find((call) => call.args[0] === "run").args;
  assert.deepEqual(
    args.slice(
      args.indexOf("--since-commit"),
      args.indexOf("--since-commit") + 4,
    ),
    ["--since-commit", "a".repeat(40), "--branch", "b".repeat(40)],
  );

  const linked = mountsForRepository({
    repoRoot: "/wt",
    gitDir: "/clone/.git/worktrees/wt",
    commonDir: "/clone/.git",
    platform: "linux",
    target: "/repo",
  });
  assert.equal(linked.problem, null);
  assert.ok(
    linked.mounts.includes(
      "type=bind,source=/clone/.git,target=/clone/.git,readonly",
    ),
  );
  const windows = mountsForRepository({
    repoRoot: "C:/wt",
    gitDir: "C:/c/.git/worktrees/wt",
    commonDir: "C:/c/.git",
    platform: "win32",
    target: "/repo",
  });
  assert.match(windows.problem, /Windows/u);
});

test("auditoria de dependencia e o lote: so o exigido roda; CodeQL nunca passa", async () => {
  const audit = fakeExec(() => ({ exit: 1 }));
  assert.equal(
    (
      await runDependencyAuditLane({
        projectRoot: "/clone/restaurant-os",
        exec: audit.exec,
      })
    ).status,
    "FAIL",
  );

  const { exec, calls } = fakeExec((command, args) => {
    if (command === "docker" && args.includes(TRUFFLEHOG_IMAGE))
      return { exit: 0 };
    if (command === "docker") {
      const target = semgrepTarget(args);
      if (target === "/fixtures/positive.tsx")
        return { exit: 1, stdout: allRulesJson };
      if (target === "/fixtures/negative.tsx") return { exit: 0 };
      return { exit: 0, stdout: JSON.stringify({ results: [], errors: [] }) };
    }
    return { exit: 0 };
  });
  const lanes = await runSecurityLanes({
    repoRoot: "/clone",
    projectRoot: "/clone/restaurant-os",
    base: "a".repeat(40),
    head: "b".repeat(40),
    required: {
      programTruth: false,
      semgrep: true,
      dependencyAudit: false,
      secretScan: true,
      codeql: false,
    },
    exec,
    git,
    platform: "linux",
  });
  assert.equal(lanes.semgrep.status, "PASS");
  assert.equal(lanes.secretScan.status, "PASS");
  assert.equal(lanes.dependencyAudit.status, "NAO_REQUERIDO");
  assert.equal(lanes.programTruth.status, "NAO_REQUERIDO");
  assert.equal(lanes.codeql.status, "SEM_EQUIVALENTE_LOCAL");
  assert.ok(
    !calls.some((call) => call.command === "pnpm"),
    "auditoria nao exigida nao roda",
  );
});

test("julgamento do JSON do Semgrep falha fechado", () => {
  assert.equal(judgeSemgrepRepoReport(0, "{}").ok, false);
  assert.equal(judgeSemgrepRepoReport(0, "nao e json").ok, false);
  assert.equal(
    judgeSemgrepRepoReport(2, JSON.stringify({ results: [], errors: [] })).ok,
    false,
  );
  assert.equal(
    judgeSemgrepRepoReport(
      0,
      JSON.stringify({
        results: [],
        errors: [{ type: "Syntax", path: "a.ts" }],
      }),
    ).ok,
    false,
  );
  assert.equal(
    judgeSemgrepRepoReport(0, JSON.stringify({ results: [], errors: [] })).ok,
    true,
  );
});
