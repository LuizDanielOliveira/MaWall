#!/usr/bin/env node

import { mkdir, rename, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  parseActivationArguments,
  runPromotionActivation,
} from "./lib/go-promotion-activation.mjs";
import { canonicalJson } from "./lib/go-promotion-receipt.mjs";

const FULL_SHA = /^[0-9a-f]{40}$/u;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/u;
const SAFE_CODE = /^[A-Z][A-Z0-9_.:-]{0,159}$/u;

if (isDirectInvocation()) {
  const generatedAt = new Date().toISOString();
  let options = {};
  let outputDir = null;
  try {
    options = parseActivationArguments(process.argv.slice(2));
    outputDir = resolve(options.outputDir);
    const result = await runPromotionActivation(options);
    await writeCanonicalJson(
      resolve(outputDir, "promotion-decision.json"),
      result.decision,
    );
    // Receipt is the completion marker: never publish it before the matching GO
    // decision has been atomically materialized.
    await writeCanonicalJson(
      resolve(outputDir, "promotion-receipt.json"),
      result.receipt,
    );
    process.stdout.write("[go-promotion-runner] GO receipt=verified\n");
  } catch (error) {
    const decision = failureDecision(error, options, process.env, generatedAt);
    if (outputDir !== null) {
      try {
        await writeCanonicalJson(
          resolve(outputDir, "promotion-decision.json"),
          decision,
        );
      } catch {
        // The workflow seeds a NO_GO artifact before invoking this runner.
      }
    }
    process.stderr.write(
      `[go-promotion-runner] NO_GO code=${decision.blockerCodes[0]}\n`,
    );
    process.exitCode = 1;
  }
}

export function failureDecision(
  error,
  input = {},
  env = {},
  generatedAt = new Date().toISOString(),
) {
  const code = SAFE_CODE.test(error?.code ?? "")
    ? error.code
    : "GO_PROMOTION_ACTIVATION_FAILED";
  const decision = {
    blockerCodes: [code],
    decision: "NO_GO",
    generatedAt,
    promotionEligible: false,
    schemaVersion: 1,
  };
  if (FULL_SHA.test(input.candidateSha ?? ""))
    decision.candidateSha = input.candidateSha;
  if (SAFE_ID.test(input.releaseId ?? "")) decision.releaseId = input.releaseId;
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(env.GITHUB_REPOSITORY ?? "")) {
    decision.repository = env.GITHUB_REPOSITORY;
  }
  if (FULL_SHA.test(env.GO_PROMOTION_VERIFIER_SHA ?? "")) {
    decision.verifierSha = env.GO_PROMOTION_VERIFIER_SHA;
  }
  return Object.freeze(decision);
}

export async function writeCanonicalJson(path, value) {
  const absolute = resolve(path);
  await mkdir(dirname(absolute), { recursive: true });
  const temporary = resolve(
    dirname(absolute),
    `.${basename(absolute)}.${process.pid}.tmp`,
  );
  await writeFile(temporary, `${canonicalJson(value)}\n`, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
  await rename(temporary, absolute);
}

function isDirectInvocation() {
  return (
    process.argv[1] !== undefined &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  );
}
