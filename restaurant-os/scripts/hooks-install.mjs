#!/usr/bin/env node
/**
 * Instala os hooks versionados — `pnpm hooks:install`.
 *
 * Aponta `core.hooksPath` deste clone para `.githooks/` (versionado na raiz),
 * onde mora o `pre-push` que bloqueia push para `main` sem atestacao do gate
 * local. A configuracao e LOCAL ao clone (vale para todas as worktrees dele):
 * cada clone novo precisa rodar este comando uma vez.
 *
 *   pnpm hooks:install             # configura
 *   pnpm hooks:install -- --check  # so confere; saida 1 se nao estiver ativo
 */

import { chmodSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { createGitRunner } from "./lib/gate-attestation.mjs";

export const HOOKS_PATH = ".githooks";
export const HOOK_FILES = Object.freeze(["pre-push"]);

export function hooksStatus(git) {
  const repoRoot = resolve(git.text(["rev-parse", "--show-toplevel"]));
  const configured = git.tryText(["config", "--get", "core.hooksPath"]);
  const missing = HOOK_FILES.filter(
    (name) => !existsSync(join(repoRoot, HOOKS_PATH, name)),
  );
  return {
    repoRoot,
    configured,
    active:
      configured !== null && configured.replace(/[\\/]+$/u, "") === HOOKS_PATH,
    missing,
  };
}

export function installHooks(git, { platform = process.platform } = {}) {
  const before = hooksStatus(git);
  if (before.missing.length > 0) {
    throw new Error(
      `hooks ausentes em ${HOOKS_PATH}/: ${before.missing.join(", ")}`,
    );
  }
  git.text(["config", "--local", "core.hooksPath", HOOKS_PATH]);
  if (platform !== "win32") {
    for (const name of HOOK_FILES)
      chmodSync(join(before.repoRoot, HOOKS_PATH, name), 0o755);
  }
  return { previous: before.configured, after: hooksStatus(git) };
}

function isDirectInvocation() {
  return (
    process.argv[1] !== undefined &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  );
}

if (isDirectInvocation()) {
  const git = createGitRunner({ cwd: process.cwd() });
  const args = process.argv.slice(2).filter((argument) => argument !== "--");
  if (args.some((argument) => argument !== "--check")) {
    console.error("uso: pnpm hooks:install [--check]");
    process.exit(2);
  }
  if (args.includes("--check")) {
    const status = hooksStatus(git);
    if (status.active && status.missing.length === 0) {
      console.log(`[hooks] ativo: core.hooksPath=${status.configured}.`);
      process.exit(0);
    }
    console.error(
      `[hooks] INATIVO: core.hooksPath=${status.configured ?? "(nao definido)"}; rode \`pnpm hooks:install\`.`,
    );
    process.exit(1);
  }
  try {
    const { previous, after } = installHooks(git);
    if (previous && previous !== HOOKS_PATH) {
      console.log(
        `[hooks] core.hooksPath anterior (${previous}) foi substituido.`,
      );
    }
    console.log(
      `[hooks] core.hooksPath=${after.configured} em ${after.repoRoot}.`,
    );
    console.log(
      "[hooks] pre-push ativo: push para main exige atestacao (`pnpm gate:attest`).",
    );
  } catch (error) {
    console.error(`[hooks] ${error.message}`);
    process.exit(1);
  }
}
