import assert from "node:assert/strict";
import test from "node:test";
import { workflowDockerLint } from "../lib/workflow-docker-lint.mjs";

const input = {
  repo: "C:/work tree",
  files: ["/repo/.github/workflows/security.yml"],
  version: "1.7.12",
};
const good = [
  { status: 0, stdout: "1.7.12\ninstalled from source" },
  { status: 0, stdout: "ShellCheck\nversion: 0.11.0" },
  { status: 0, stdout: "" },
];
function execute(results) {
  const calls = [];
  const result = workflowDockerLint({
    ...input,
    run: (command, args, options) => {
      calls.push({ command, args, options });
      return results[calls.length - 1];
    },
  });
  return { result, calls };
}
test("a missing or wrong linter cannot become a passed workflow gate", () => {
  for (const first of [
    { status: 1 },
    { status: 0, stdout: "1.7.11" },
    { status: null, error: new Error("timeout") },
  ]) {
    const { result, calls } = execute([first]);
    assert.equal(result.status, 1);
    assert.equal(calls.length, 1);
  }
});
test("missing ShellCheck stops before lint rather than silently disabling shell checks", () => {
  const { result, calls } = execute([
    good[0],
    { status: 127, stderr: "missing" },
  ]);
  assert.equal(result.status, 1);
  assert.equal(calls.length, 2);
});
test("findings and execution errors propagate", () => {
  for (const final of [
    { status: 1, stdout: "SC2086" },
    { status: null, error: new Error("timeout") },
  ]) {
    assert.equal(execute([good[0], good[1], final]).result.status, 1);
  }
});
test("all files are checked in an explicit read-only offline container", () => {
  const { result, calls } = execute(good);
  assert.equal(result.status, 0);
  const lint = calls.at(-1);
  assert.equal(lint.command, "docker");
  assert.ok(
    lint.args.includes("type=bind,source=C:/work tree,target=/repo,readonly"),
  );
  assert.ok(lint.args.includes("--network=none"));
  assert.deepEqual(lint.args.slice(-3), [
    "-shellcheck",
    "shellcheck",
    ".github/workflows/security.yml",
  ]);
});
