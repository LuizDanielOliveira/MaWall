#!/usr/bin/env node
/**
 * Verificador de atestacao — `pnpm gate:verify-attestation <sha>`.
 *
 * Responde a uma pergunta so: ESTE commit tem uma atestacao PASS do gate local
 * que vale para ele? "Vale" quer dizer, ao mesmo tempo:
 *
 *  - a atestacao esta versionada na arvore do commit, em
 *    `restaurant-os/docs/releases/evidence/gate/`, com forma estrita;
 *  - o SUJEITO dela (arvore sem o diretorio de atestacoes) e o deste commit —
 *    para merge commit/squash, e a igualdade de arvore com o candidato
 *    atestado que o #418 ja usou;
 *  - toolchain, comando do gate e blob do `gate-local.mjs` sao os que o
 *    PROPRIO commit fixa, 53/53 (ou o total da epoca) etapas verdes, HEAD
 *    igual antes/depois, arvore limpa;
 *  - as faixas de seguranca que o diff `base..commit` exige passaram, e a
 *    varredura de segredo cobriu esse intervalo.
 *
 * Uso (de `restaurant-os/`):
 *   pnpm gate:verify-attestation <rev>                 # padrao: HEAD
 *   pnpm gate:verify-attestation <rev> --base=<rev>    # base do diff
 *   pnpm gate:verify-attestation <rev> --incluir-worktree
 *        # tambem le atestacoes ainda NAO commitadas do diretorio no disco
 *   pnpm gate:verify-attestation <rev> --json
 *
 * Base padrao: se o commit ja esta em origin/main, o primeiro pai (o estado da
 * main que ele substituiu); senao, o merge-base com origin/main.
 *
 * Saida 0 = atestado; 1 = sem atestacao valida; 2 = uso invalido.
 */

import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  createGitRunner,
  describeVerification,
  firstParent,
  isAncestor,
  planWithGateLocal,
  readAttestationsFromWorktree,
  resolveCommit,
  verifyCommit,
} from "./lib/gate-attestation.mjs";

const PLANNER_SCRIPT = fileURLToPath(
  new URL("./gate-local.mjs", import.meta.url),
);

export function defaultContextBase(git, commit, mainRef = "origin/main") {
  const main = resolveCommit(git, mainRef) ?? resolveCommit(git, "main");
  if (main && isAncestor(git, commit, main)) return firstParent(git, commit);
  if (main) {
    const mergeBase = git.tryText(["merge-base", commit, main]);
    if (mergeBase && mergeBase !== commit) return mergeBase;
  }
  return firstParent(git, commit);
}

/** Plano do gate com memoizacao por (base, head). */
export function cachedPlanner(planFor) {
  const cache = new Map();
  return (base, head) => {
    const key = `${base ?? "-"}..${head}`;
    if (!cache.has(key)) cache.set(key, planFor(base, head));
    return cache.get(key);
  };
}

export function gitPlanner(git, env = process.env) {
  const projectRoot = resolve(
    git.text(["rev-parse", "--show-toplevel"]),
    "restaurant-os",
  );
  return cachedPlanner((base, head) =>
    planWithGateLocal({
      plannerScript: PLANNER_SCRIPT,
      cwd: projectRoot,
      base,
      head,
      env,
    }),
  );
}

export function verifyRevision(
  git,
  revision,
  { base = null, includeWorktree = false, planFor } = {},
) {
  const commit = resolveCommit(git, revision);
  if (!commit) throw new Error(`revisao desconhecida: ${revision}`);
  const contextBase = base
    ? resolveCommit(git, base)
    : defaultContextBase(git, commit);
  if (base && !contextBase) throw new Error(`base desconhecida: ${base}`);
  const extraCandidates = [];
  if (includeWorktree) {
    const repoRoot = git.text(["rev-parse", "--show-toplevel"]);
    const read = readAttestationsFromWorktree(repoRoot);
    extraCandidates.push(
      ...read.files.map((file) => ({ ...file, source: "worktree" })),
    );
    extraCandidates.push(
      ...read.problems.map((problem) => ({
        path: "worktree",
        document: null,
        problems: [problem],
        source: "worktree",
      })),
    );
  }
  return verifyCommit(git, commit, {
    contextBase,
    planFor: planFor ?? gitPlanner(git),
    extraCandidates,
  });
}

function isDirectInvocation() {
  return (
    process.argv[1] !== undefined &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  );
}

if (isDirectInvocation()) {
  const args = process.argv.slice(2).filter((argument) => argument !== "--");
  const flags = args.filter((argument) => argument.startsWith("--"));
  const positional = args.filter((argument) => !argument.startsWith("--"));
  const known = (flag) =>
    flag === "--json" ||
    flag === "--incluir-worktree" ||
    flag.startsWith("--base=");
  if (positional.length > 1 || flags.some((flag) => !known(flag))) {
    console.error(
      "uso: pnpm gate:verify-attestation <rev> [--base=<rev>] [--incluir-worktree] [--json]",
    );
    process.exit(2);
  }
  const git = createGitRunner({ cwd: process.cwd() });
  let result;
  try {
    result = verifyRevision(git, positional[0] ?? "HEAD", {
      base: flags.find((flag) => flag.startsWith("--base="))?.slice(7) ?? null,
      includeWorktree: flags.includes("--incluir-worktree"),
    });
  } catch (error) {
    console.error(`[gate:verify-attestation] ${error.message}`);
    process.exit(2);
  }
  if (flags.includes("--json")) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    for (const line of describeVerification(result)) console.log(line);
    console.log(
      `  base do diff: ${result.contextBase?.slice(0, 12) ?? "nenhuma (plano fail-closed)"}; faixas exigidas: ${Object.entries(
        result.required,
      )
        .filter(([, value]) => value)
        .map(([name]) => name)
        .join(", ")}.`,
    );
  }
  process.exit(result.verified ? 0 : 1);
}
