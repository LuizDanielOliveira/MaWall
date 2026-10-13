import { test } from "node:test";
import assert from "node:assert/strict";
import { workflowWslLint } from "../lib/workflow-wsl-lint.mjs";

const ok = (stdout) => ({ status: 0, stdout });
const options = {
  repo: "C:/repo with space",
  files: ["C:/repo with space/.github/workflows/ci.yml"],
  version: "1.7.12",
  distro: "Ubuntu",
  actionlint: "/tools/actionlint",
  shellcheck: "/usr/bin/shellcheck",
};
test("WSL passes paths as literal arguments and includes every workflow with bounded invocations", async () => {
  const calls = [];
  const answers = [
    ok("/mnt/c/repo with space\n"),
    ok("1.7.12\n"),
    ok("ShellCheck\nversion: 0.11.0\n"),
    ok(""),
  ];
  const result = await workflowWslLint({
    ...options,
    run: async (...args) => {
      calls.push(args);
      return answers.shift();
    },
  });
  assert.equal(result.status, 0);
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[3][1], [
    "--distribution",
    "Ubuntu",
    "--exec",
    "/tools/actionlint",
    "-shellcheck",
    "/usr/bin/shellcheck",
    "/mnt/c/repo with space/.github/workflows/ci.yml",
  ]);
  assert.equal(calls[3][2].timeoutMs, 120000);
});
test("missing WSL, wrong version, absent ShellCheck, findings and timeout never pass", async () => {
  const good = [
    ok("/mnt/c/repo\n"),
    ok("1.7.12"),
    ok("version: 0.11.0"),
    ok(""),
  ];
  for (const [index, bad] of [
    [0, { status: 1 }],
    [1, ok("1.7.11")],
    [2, { status: 127 }],
    [3, { status: 1, stdout: "SC2016" }],
    [3, { status: null, error: new Error("timeout") }],
  ]) {
    const answers = [...good];
    answers[index] = bad;
    const result = await workflowWslLint({
      ...options,
      run: async () => answers.shift(),
    });
    assert.equal(result.status, 1);
  }
});
