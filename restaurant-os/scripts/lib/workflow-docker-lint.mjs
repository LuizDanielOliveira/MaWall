import { spawnSync } from "node:child_process";
import { basename } from "node:path";

/** Explicit local alternative when a native linter cannot finish. Same CI
 * version, mandatory ShellCheck, read-only checkout, no network at runtime.
 * Every probe and lint failure propagates; this never approves a skipped tool.
 */
export function workflowDockerLint({ repo, files, version, run = spawnSync }) {
  const image = `rhysd/actionlint:${version}`;
  const invoke = (args) =>
    run("docker", args, {
      encoding: "utf8",
      windowsHide: true,
      timeout: 120_000,
    });
  const probe = invoke(["run", "--rm", "--network=none", image, "-version"]);
  if (
    probe.error ||
    probe.status !== 0 ||
    probe.stdout?.trim().split(/\s+/u)[0] !== version
  )
    return {
      status: 1,
      output: `Docker actionlint ${version} unavailable or mismatched.\n${probe.stderr ?? ""}${probe.error?.message ?? ""}`,
    };
  const shell = invoke([
    "run",
    "--rm",
    "--network=none",
    "--entrypoint",
    "shellcheck",
    image,
    "--version",
  ]);
  if (
    shell.error ||
    shell.status !== 0 ||
    !/version:\s+\d+\.\d+/u.test(shell.stdout ?? "")
  )
    return {
      status: 1,
      output: `Docker ShellCheck unavailable; refusing to skip shell analysis.\n${shell.stderr ?? ""}${shell.error?.message ?? ""}`,
    };
  const lint = invoke([
    "run",
    "--rm",
    "--network=none",
    "--mount",
    `type=bind,source=${repo},target=/repo,readonly`,
    "--workdir",
    "/repo",
    image,
    "-shellcheck",
    "shellcheck",
    ...files.map((file) => `.github/workflows/${basename(file)}`),
  ]);
  const status = lint.error ? 1 : (lint.status ?? 1);
  return {
    status,
    output:
      `${lint.stdout ?? ""}${lint.stderr ?? ""}${lint.error?.message ?? ""}` +
      (status === 0
        ? `lint de workflows: ${files.length} arquivo(s), actionlint ${version} + ${shell.stdout.trim().split("\n").slice(0, 2).join(" ")} (Docker explicito), sem achados\n`
        : ""),
  };
}
