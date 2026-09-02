#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { programTruthMetadata } from "./lib/program-truth-markdown.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const CURRENT_STATE = "docs/program/current-state.md";
const FULL_SHA = /^[0-9a-f]{40}$/u;

export function baselineFetchArgs(baseline, remote = "origin") {
  if (!FULL_SHA.test(baseline)) {
    throw new Error("baseline_sha precisa ter 40 caracteres hexadecimais");
  }
  return [
    "fetch",
    "--no-write-fetch-head",
    "--no-tags",
    "--no-recurse-submodules",
    "--depth=1",
    remote,
    baseline,
  ];
}

/**
 * Materializa somente o objeto declarado pelo documento quando o checkout
 * raso nao o trouxe. O veredito continua pertencendo a check-program-truth:
 * esta preparacao nunca transforma SHA invalido, nao ancestral ou distante em
 * PASS; ela apenas permite que o gate diferencie esses casos sem depender do
 * conjunto incidental de refs/objetos entregue pelo servidor Git.
 */
export function materializeProgramTruthBaseline({
  currentState,
  hasCommit,
  fetchCommit,
  log = () => {},
  warn = () => {},
}) {
  const baseline = programTruthMetadata(currentState, "baseline_sha");
  if (!baseline || !FULL_SHA.test(baseline)) {
    log(
      "[program-truth] baseline ausente ou malformado; o validador emitira a recusa canonica.",
    );
    return { status: "INVALID", baseline: baseline ?? null };
  }

  if (hasCommit(baseline)) {
    log(`[program-truth] objeto ${baseline.slice(0, 8)} ja esta no checkout.`);
    return { status: "PRESENT", baseline };
  }

  const fetched = fetchCommit(baseline);
  if (!fetched.ok || !hasCommit(baseline)) {
    warn(
      `[program-truth] nao foi possivel materializar ${baseline}; o validador permanecera fail-closed.`,
    );
    return { status: "UNAVAILABLE", baseline };
  }

  log(
    `[program-truth] objeto exato ${baseline.slice(0, 8)} materializado para validar existencia e ancestralidade.`,
  );
  return { status: "FETCHED", baseline };
}

function gitHasCommit(baseline) {
  try {
    execFileSync("git", ["cat-file", "-e", `${baseline}^{commit}`], {
      cwd: ROOT,
      stdio: "ignore",
    });
    return true;
  } catch {
    return false;
  }
}

function fetchCommit(baseline) {
  const result = spawnSync("git", baselineFetchArgs(baseline), {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return { ok: !result.error && result.status === 0 };
}

function main() {
  let currentState;
  try {
    currentState = readFileSync(resolve(ROOT, CURRENT_STATE), "utf8");
  } catch {
    console.warn(
      `[program-truth] ${CURRENT_STATE} indisponivel; o validador emitira a recusa canonica.`,
    );
    return;
  }

  materializeProgramTruthBaseline({
    currentState,
    hasCommit: gitHasCommit,
    fetchCommit,
    log: console.log,
    warn: console.warn,
  });
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  main();
}
