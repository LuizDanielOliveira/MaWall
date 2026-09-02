#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  GO_PROMOTION_RAILWAY_RELEASE_SERVICES,
  GO_PROMOTION_REQUIRED_APPROVAL_ROLES,
  canonicalJson,
  canonicalSha256,
  verifyGoPromotionReceipt,
} from "./lib/go-promotion-receipt.mjs";
import {
  assertTrustedApprovalActor,
  assertValidPromotionTrustPolicy,
} from "./lib/go-promotion-request.mjs";
import { assertValidRailwayIdentityPolicy } from "./lib/go-promotion-sources.mjs";
import { parseStrictJson } from "./lib/strict-json.mjs";

const FULL_SHA = /^[0-9a-f]{40}$/u;
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;
const REQUEST_REF =
  /^r2:go-promotion\/([0-9a-f]{40})\/([0-9a-f]{64})\.manifest\.json$/u;
const SHA256 = /^sha256:[0-9a-f]{64}$/u;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/u;
const SAFE_CODE = /^[A-Z0-9_.:$\[\]-]{1,180}$/u;
const MAX_JSON_BYTES = 1024 * 1024;

if (isDirectInvocation()) {
  const now = new Date().toISOString();
  let identity = {};
  try {
    const { command, rawArgs } = parseInvocation(process.argv.slice(2));
    const options = parseArguments(rawArgs, command);
    identity = options;
    const result = await offlineVerify(options, now);
    process.stdout.write(`${canonicalJson(result)}\n`);
  } catch (error) {
    const failure = failureDocument(error, identity, now);
    process.stderr.write(
      `[go-promotion] NO_GO code=${failure.blockerCodes[0]}\n`,
    );
    process.exitCode = 1;
  }
}

export function parseInvocation(args) {
  if (!Array.isArray(args) || args[0] !== "verify") {
    throw cliError("COMMAND_REQUIRED_VERIFY");
  }
  return Object.freeze({ command: "verify", rawArgs: args.slice(1) });
}

export function assertTrustPolicyBindings(
  trustPolicy,
  { evidenceTrustedKeyring, railwayIdentityPolicy, receiptTrustedKeyring },
) {
  const bindings = [
    [
      "evidenceKeyringSha256",
      "TRUST_POLICY_EVIDENCE_KEYRING_MISMATCH",
      evidenceTrustedKeyring,
    ],
    [
      "railwayIdentityPolicySha256",
      "TRUST_POLICY_RAILWAY_IDENTITY_MISMATCH",
      railwayIdentityPolicy,
    ],
    [
      "receiptKeyringSha256",
      "TRUST_POLICY_RECEIPT_KEYRING_MISMATCH",
      receiptTrustedKeyring,
    ],
  ];
  for (const [name, code, value] of bindings) {
    if (trustPolicy?.[name] !== canonicalSha256(value)) throw cliError(code);
  }
  return true;
}

export async function offlineVerify(options, now = new Date().toISOString()) {
  requireVerificationIdentity(options);
  const [
    receipt,
    receiptTrustedKeyring,
    trustPolicyDocument,
    railwayIdentityPolicyDocument,
    evidenceTrustedKeyring,
  ] = await Promise.all([
    readJsonFile(options.receipt, "RECEIPT"),
    readJsonFile(options.keyring, "KEYRING"),
    readJsonFile(options.trustPolicy, "TRUST_POLICY"),
    readJsonFile(options.railwayIdentityPolicy, "RAILWAY_IDENTITY_POLICY"),
    readJsonFile(options.evidenceKeyring, "EVIDENCE_KEYRING"),
  ]);
  const trustPolicy = assertValidPromotionTrustPolicy(trustPolicyDocument, {
    expectedEnvironment: "go-promotion",
    expectedRepository: options.repository,
  });
  const railwayIdentityPolicy = assertValidRailwayIdentityPolicy(
    railwayIdentityPolicyDocument,
  );
  assertTrustPolicyBindings(trustPolicy, {
    evidenceTrustedKeyring,
    railwayIdentityPolicy,
    receiptTrustedKeyring,
  });
  const verification = verifyGoPromotionReceipt(receipt, {
    expectedCandidateSha: options.candidateSha,
    expectedReleaseId: options.releaseId,
    expectedRepository: options.repository,
    expectedRequestRef: options.requestRef,
    expectedRequestSha256: options.requestSha256,
    now,
    trustedKeyring: receiptTrustedKeyring,
  });
  assertOfflineReceiptTrust(
    receipt,
    verification,
    trustPolicy,
    railwayIdentityPolicy,
  );
  return Object.freeze({
    ...verification,
    evidenceKeyringSha256: trustPolicy.evidenceKeyringSha256,
    railwayIdentityPolicySha256: trustPolicy.railwayIdentityPolicySha256,
    receiptKeyringSha256: trustPolicy.receiptKeyringSha256,
    trustPolicySha256: canonicalSha256(trustPolicy),
  });
}

export function assertOfflineReceiptTrust(
  receipt,
  verification,
  trustPolicy,
  railwayIdentityPolicy,
) {
  if (
    verification?.keyId !== trustPolicy?.signingKeyId ||
    verification?.keyVersion !== trustPolicy?.signingKeyVersion
  ) {
    throw cliError("OFFLINE_RECEIPT_SIGNING_KEY_POLICY_MISMATCH");
  }
  const approvals = Array.isArray(receipt?.approvals) ? receipt.approvals : [];
  if (
    approvals.length !== GO_PROMOTION_REQUIRED_APPROVAL_ROLES.length ||
    approvals.some(
      (approval, index) =>
        approval?.role !== GO_PROMOTION_REQUIRED_APPROVAL_ROLES[index],
    )
  ) {
    throw cliError("OFFLINE_APPROVAL_SET_INVALID");
  }
  for (const approval of approvals) {
    const actor = /^github-user:(.+)$/u.exec(approval?.approverRef ?? "")?.[1];
    if (actor === undefined) {
      throw cliError("OFFLINE_APPROVER_REF_NOT_GITHUB_USER");
    }
    assertTrustedApprovalActor(trustPolicy, approval.role, actor);
  }
  for (const category of ["railway-production", "railway-staging"]) {
    const matches = Array.isArray(receipt?.evidence)
      ? receipt.evidence.filter((entry) => entry?.category === category)
      : [];
    if (
      matches.length !== 1 ||
      matches[0]?.claims?.identityPolicySha256 !==
        trustPolicy.railwayIdentityPolicySha256
    ) {
      throw cliError("OFFLINE_RAILWAY_IDENTITY_POLICY_MISMATCH");
    }
    const target = category === "railway-production" ? "production" : "staging";
    const claims = matches[0].claims;
    if (
      claims.projectId !== railwayIdentityPolicy?.project?.id ||
      claims.environmentId !== railwayIdentityPolicy?.environments?.[target]?.id
    ) {
      throw cliError("OFFLINE_RAILWAY_IDENTITY_POLICY_MISMATCH");
    }
    const serviceIds = new Map(
      Array.isArray(claims.serviceIds)
        ? claims.serviceIds.map((entry) => [entry?.service, entry?.serviceId])
        : [],
    );
    for (const service of GO_PROMOTION_RAILWAY_RELEASE_SERVICES) {
      if (
        serviceIds.get(service) !==
        railwayIdentityPolicy?.services?.[service]?.id
      ) {
        throw cliError("OFFLINE_RAILWAY_IDENTITY_POLICY_MISMATCH");
      }
    }
  }
  return true;
}

export function parseArguments(args, command) {
  if (command !== "verify") throw cliError("COMMAND_REQUIRED_VERIFY");
  const values = {};
  const allowed = new Set([
    "candidate-sha",
    "evidence-keyring",
    "keyring",
    "railway-identity-policy",
    "receipt",
    "release-id",
    "repository",
    "request-ref",
    "request-sha256",
    "trust-policy",
  ]);
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (!token.startsWith("--")) throw cliError("ARGUMENT_INVALID");
    const inline = token.indexOf("=");
    const name = token.slice(2, inline === -1 ? undefined : inline);
    if (!allowed.has(name) || Object.hasOwn(values, name)) {
      throw cliError("ARGUMENT_UNKNOWN_OR_DUPLICATE");
    }
    let value;
    if (inline !== -1) {
      value = token.slice(inline + 1);
    } else {
      index += 1;
      value = args[index];
    }
    if (typeof value !== "string" || value.length < 1) {
      throw cliError("ARGUMENT_VALUE_MISSING");
    }
    values[name] = value;
  }
  const options = {
    candidateSha: values["candidate-sha"],
    evidenceKeyring: values["evidence-keyring"],
    keyring: values.keyring,
    railwayIdentityPolicy: values["railway-identity-policy"],
    receipt: values.receipt,
    releaseId: values["release-id"],
    repository: values.repository,
    requestRef: values["request-ref"],
    requestSha256: values["request-sha256"],
    trustPolicy: values["trust-policy"],
  };
  const required = [
    "candidateSha",
    "releaseId",
    "repository",
    "requestRef",
    "requestSha256",
    "receipt",
    "keyring",
    "trustPolicy",
    "railwayIdentityPolicy",
    "evidenceKeyring",
  ];
  if (required.some((name) => typeof options[name] !== "string")) {
    throw cliError("REQUIRED_ARGUMENT_MISSING");
  }
  return Object.freeze(options);
}

function requireVerificationIdentity(options) {
  if (!FULL_SHA.test(options?.candidateSha ?? "")) {
    throw cliError("CANDIDATE_SHA_INVALID");
  }
  if (!SAFE_ID.test(options?.releaseId ?? "")) {
    throw cliError("RELEASE_ID_INVALID");
  }
  if (!REPOSITORY.test(options?.repository ?? "")) {
    throw cliError("REPOSITORY_INVALID");
  }
  const requestRef = REQUEST_REF.exec(options?.requestRef ?? "");
  if (
    requestRef === null ||
    requestRef[1] !== options.candidateSha ||
    !SHA256.test(options?.requestSha256 ?? "") ||
    `sha256:${requestRef[2]}` !== options.requestSha256
  ) {
    throw cliError("REQUEST_BINDING_INVALID");
  }
}

async function readJsonFile(path, label) {
  let bytes;
  try {
    bytes = await readFile(resolve(path));
  } catch {
    throw cliError(`${label}_READ_FAILED`);
  }
  if (bytes.length < 2 || bytes.length > MAX_JSON_BYTES) {
    throw cliError(`${label}_SIZE_INVALID`);
  }
  try {
    return parseStrictJson(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
  } catch {
    throw cliError(`${label}_JSON_INVALID`);
  }
}

function failureDocument(error, identity, generatedAt) {
  const code = safeCode(error?.code) ?? "GO_PROMOTION_UNEXPECTED_FAILURE";
  const details = Array.isArray(error?.problems)
    ? error.problems.map(safeCode).filter(Boolean).slice(0, 50)
    : Array.isArray(error?.details)
      ? error.details.map(safeCode).filter(Boolean).slice(0, 50)
      : [];
  return {
    blockerCodes: [...new Set([code, ...details])],
    candidateSha: FULL_SHA.test(identity?.candidateSha ?? "")
      ? identity.candidateSha
      : null,
    decision: "NO_GO",
    generatedAt,
    promotionEligible: false,
    releaseId: SAFE_ID.test(identity?.releaseId ?? "")
      ? identity.releaseId
      : null,
    repository: REPOSITORY.test(identity?.repository ?? "")
      ? identity.repository
      : null,
    schemaVersion: 1,
  };
}

function safeCode(value) {
  return typeof value === "string" && SAFE_CODE.test(value) ? value : null;
}

function cliError(code) {
  const error = new Error(code);
  error.name = "GoPromotionCliError";
  error.code = code;
  return error;
}

function isDirectInvocation() {
  return (
    process.argv[1] !== undefined &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  );
}
