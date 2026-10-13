import { basename } from "node:path";
import { runBounded } from "./bounded-process.mjs";

/** Explicit WSL alternative. No shell interpolation, package installation or
 * version fallback. The same checkout and every workflow are inspected. */
export async function workflowWslLint({
  repo,
  files,
  version,
  distro,
  actionlint = "actionlint",
  shellcheck = "shellcheck",
  run = runBounded,
}) {
  if (!distro || !files.length)
    return {
      status: 1,
      output: "WSL lint requires a distribution and workflow files.\n",
    };
  const invoke = (args, timeoutMs = 10_000) =>
    run("wsl.exe", ["--distribution", distro, "--exec", ...args], {
      timeoutMs,
    });
  const path = await invoke(["wslpath", "-a", "-u", repo]);
  const root = path.stdout?.trim();
  if (
    path.error ||
    path.status !== 0 ||
    !root?.startsWith("/") ||
    /[\r\n]/u.test(root)
  ) {
    return {
      status: 1,
      output: `WSL checkout unavailable. ${path.error?.message ?? path.stderr ?? ""}\n`,
    };
  }
  const probe = await invoke([actionlint, "-version"]);
  if (
    probe.error ||
    probe.status !== 0 ||
    probe.stdout?.trim().split(/\s+/u)[0] !== version
  ) {
    return {
      status: 1,
      output: `WSL actionlint ${version} unavailable or mismatched. ${probe.error?.message ?? probe.stderr ?? ""}\n`,
    };
  }
  const shell = await invoke([shellcheck, "--version"]);
  if (
    shell.error ||
    shell.status !== 0 ||
    !/version:\s+\d+\.\d+/u.test(shell.stdout ?? "")
  ) {
    return {
      status: 1,
      output: `WSL ShellCheck unavailable; refusing to skip shell analysis. ${shell.error?.message ?? shell.stderr ?? ""}\n`,
    };
  }
  const lint = await invoke(
    [
      actionlint,
      "-shellcheck",
      shellcheck,
      ...files.map((file) => `${root}/.github/workflows/${basename(file)}`),
    ],
    120_000,
  );
  const status = lint.error ? 1 : (lint.status ?? 1);
  return {
    status,
    output:
      `${lint.stdout ?? ""}${lint.stderr ?? ""}${lint.error?.message ?? ""}` +
      (status === 0
        ? `lint de workflows: ${files.length} arquivo(s), actionlint ${version} + ${shell.stdout.trim().split("\n").slice(0, 2).join(" ")} (WSL ${distro}), sem achados\n`
        : ""),
  };
}
