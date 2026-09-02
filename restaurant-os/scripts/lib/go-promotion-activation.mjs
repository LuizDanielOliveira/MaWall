import { execFile as execFileCallback } from "node:child_process";
import { createPublicKey } from "node:crypto";
import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { collectAndSignPromotion } from "./go-promotion-gate.mjs";
import { verifyCheckedOutCandidateWithoutExecution } from "./go-promotion-git.mjs";
import { createGitHubReadClient } from "./go-promotion-github.mjs";
import {
  canonicalJson,
  canonicalSha256,
  verifyGoPromotionReceipt,
} from "./go-promotion-receipt.mjs";
import { assertValidPromotionTrustPolicy } from "./go-promotion-request.mjs";
import {
  assertNoSensitiveContent,
  assertValidRailwayIdentityPolicy,
  createPromotionR2Client,
  sha256,
} from "./go-promotion-sources.mjs";
import { createGitHubOidcReceiptSigner } from "./go-promotion-signer-http.mjs";
import { parseStrictJson } from "./strict-json.mjs";

const execFile = promisify(execFileCallback);
const moduleProjectRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const FULL_SHA = /^[0-9a-f]{40}$/u;
const RAW_SHA256 = /^[0-9a-f]{64}$/u;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u;
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/u;
const VERIFIER_REF =
  /^refs\/tags\/go-promotion-verifier-[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u;
const R2_REF =
  /^r2:(go-promotion\/([0-9a-f]{40})\/([0-9a-f]{64})\.manifest\.json)$/u;
const BASE64 =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u;
const MAX_DOCUMENT_BYTES = 256 * 1024;
const RECEIPT_KEY_KEYS = Object.freeze([
  "algorithm",
  "keyId",
  "keyVersion",
  "notAfter",
  "notBefore",
  "publicKeyPem",
  "status",
]);
const EVIDENCE_KEY_KEYS = Object.freeze([
  "algorithm",
  "categories",
  "keyId",
  "keyVersion",
  "notAfter",
  "notBefore",
  "publicKeyPem",
  "status",
  "toolId",
  "workflowPath",
]);

export class GoPromotionActivationError extends Error {
  constructor(code) {
    super(code);
    this.name = "GoPromotionActivationError";
    this.code = code;
  }
}

export function parseActivationArguments(args) {
  const allowed = new Set([
    "candidate-root",
    "candidate-sha",
    "output-dir",
    "release-id",
    "request-key",
    "request-sha256",
    "verifier-root",
  ]);
  const values = {};
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (typeof token !== "string" || !token.startsWith("--")) {
      fail("ARGUMENT_INVALID");
    }
    const equals = token.indexOf("=");
    const name = token.slice(2, equals === -1 ? undefined : equals);
    if (!allowed.has(name) || Object.hasOwn(values, name)) {
      fail("ARGUMENT_UNKNOWN_OR_DUPLICATE");
    }
    const value = equals === -1 ? args[++index] : token.slice(equals + 1);
    if (typeof value !== "string" || value.length === 0) {
      fail("ARGUMENT_VALUE_MISSING");
    }
    values[name] = value;
  }
  if ([...allowed].some((name) => !Object.hasOwn(values, name))) {
    fail("REQUIRED_ARGUMENT_MISSING");
  }
  return Object.freeze({
    candidateRoot: values["candidate-root"],
    candidateSha: values["candidate-sha"],
    outputDir: values["output-dir"],
    releaseId: values["release-id"],
    requestKey: values["request-key"],
    requestSha256: values["request-sha256"],
    verifierRoot: values["verifier-root"],
  });
}

export async function runPromotionActivation(
  input,
  env = process.env,
  dependencies = {},
) {
  const config = await activationConfig(input, env, dependencies);
  const makeR2Client =
    dependencies.createPromotionR2Client ?? createPromotionR2Client;
  const r2Client = makeR2Client({
    accessKeyId: requiredEnv(env, "GO_PROMOTION_R2_ACCESS_KEY_ID"),
    allowedPrefix: "go-promotion/",
    bucket: requiredEnv(env, "GO_PROMOTION_R2_BUCKET"),
    endpoint: requiredEnv(env, "GO_PROMOTION_R2_ENDPOINT"),
    secretAccessKey: requiredEnv(env, "GO_PROMOTION_R2_SECRET_ACCESS_KEY"),
  });

  const [
    requestSource,
    trustDocument,
    receiptKeyringDocument,
    evidenceKeyringDocument,
    railwayPolicyDocument,
  ] = await Promise.all([
    reopenRequestBytes(r2Client, {
      candidateSha: config.candidateSha,
      key: config.requestKey,
      rawSha256: config.requestSha256,
    }),
    loadTrustDocument("TRUST_POLICY", config.candidateSha, env, r2Client),
    loadTrustDocument("RECEIPT_KEYRING", config.candidateSha, env, r2Client),
    loadTrustDocument("EVIDENCE_KEYRING", config.candidateSha, env, r2Client),
    loadTrustDocument(
      "RAILWAY_IDENTITY_POLICY",
      config.candidateSha,
      env,
      r2Client,
    ),
  ]);

  const trustPolicy = assertValidPromotionTrustPolicy(trustDocument, {
    expectedEnvironment: "go-promotion",
    expectedRepository: config.repository,
  });
  assertRequestDispatchIdentity(requestSource.document, config, trustPolicy);
  const receiptTrustedKeyring = assertPublicKeyring(
    receiptKeyringDocument,
    "RECEIPT",
    trustPolicy,
  );
  const evidenceTrustedKeyring = assertPublicKeyring(
    evidenceKeyringDocument,
    "EVIDENCE",
  );
  const railwayIdentityPolicy = assertValidRailwayIdentityPolicy(
    railwayPolicyDocument,
  );
  assertTrustBindings(trustPolicy, {
    evidenceTrustedKeyring,
    railwayIdentityPolicy,
    receiptTrustedKeyring,
  });

  const githubClient = (
    dependencies.createGitHubReadClient ?? createGitHubReadClient
  )({
    repository: config.repository,
    token: requiredEnv(env, "GITHUB_READ_TOKEN"),
  });
  const receiptSigner =
    dependencies.receiptSigner ??
    createGitHubOidcReceiptSigner({
      audience: requiredEnv(env, "GO_PROMOTION_SIGNER_AUDIENCE"),
      endpoint: requiredEnv(env, "GO_PROMOTION_SIGNER_URL"),
      oidcRequestToken: requiredEnv(env, "ACTIONS_ID_TOKEN_REQUEST_TOKEN"),
      oidcRequestUrl: requiredEnv(env, "ACTIONS_ID_TOKEN_REQUEST_URL"),
    });
  const collect =
    dependencies.collectAndSignPromotion ?? collectAndSignPromotion;
  const startedAt = (dependencies.now ?? (() => new Date().toISOString()))();
  const result = await collect(
    {
      evidenceTrustedKeyring,
      githubClient,
      projectRoot: resolve(config.candidateRoot, "restaurant-os"),
      r2Bucket: requiredEnv(env, "GO_PROMOTION_R2_BUCKET"),
      r2Client,
      railwayIdentityPolicy,
      railwayTokens: {
        production: requiredEnv(env, "GO_PROMOTION_RAILWAY_PRODUCTION_TOKEN"),
        staging: requiredEnv(env, "GO_PROMOTION_RAILWAY_STAGING_TOKEN"),
      },
      receiptSigner,
      request: requestSource.document,
      requestBytes: requestSource.bytes,
      requestSource: {
        ref: `r2:${config.requestKey}`,
        sha256: `sha256:${config.requestSha256}`,
      },
      trustPolicy,
      trustedKeyring: receiptTrustedKeyring,
      trustedVerifier: {
        ref: config.verifierRef,
        sha: config.verifierSha,
      },
      verificationNow: startedAt,
    },
    {
      ...(dependencies.gateDependencies ?? {}),
      verifyCheckedOutCandidate: verifyCheckedOutCandidateWithoutExecution,
    },
  );

  const verifiedAt = (dependencies.now ?? (() => new Date().toISOString()))();
  const verifyReceipt =
    dependencies.verifyGoPromotionReceipt ?? verifyGoPromotionReceipt;
  const verification = verifyReceipt(result.receipt, {
    expectedCandidateSha: config.candidateSha,
    expectedReleaseId: config.releaseId,
    expectedRepository: config.repository,
    expectedRequestRef: `r2:${config.requestKey}`,
    expectedRequestSha256: `sha256:${config.requestSha256}`,
    now: verifiedAt,
    trustedKeyring: receiptTrustedKeyring,
  });
  if (
    verification.valid !== true ||
    verification.decision !== "GO" ||
    verification.promotionEligible !== true ||
    verification.keyId !== trustPolicy.signingKeyId ||
    verification.keyVersion !== trustPolicy.signingKeyVersion
  ) {
    fail("FINAL_RECEIPT_TRUST_MISMATCH");
  }

  const receiptDigest = canonicalSha256(result.receipt);
  return Object.freeze({
    decision: Object.freeze({
      blockerCodes: Object.freeze([]),
      candidateSha: config.candidateSha,
      decision: "GO",
      generatedAt: verifiedAt,
      promotionEligible: true,
      receiptSha256: receiptDigest,
      releaseId: config.releaseId,
      repository: config.repository,
      requestRef: `r2:${config.requestKey}`,
      requestSha256: `sha256:${config.requestSha256}`,
      schemaVersion: 1,
      verifierRef: config.verifierRef,
      verifierSha: config.verifierSha,
    }),
    receipt: result.receipt,
  });
}

async function activationConfig(input, env, dependencies) {
  if (!FULL_SHA.test(input?.candidateSha ?? "")) fail("CANDIDATE_SHA_INVALID");
  if (!SAFE_ID.test(input?.releaseId ?? "")) fail("RELEASE_ID_INVALID");
  if (!RAW_SHA256.test(input?.requestSha256 ?? ""))
    fail("REQUEST_SHA256_INVALID");
  const expectedKey = `go-promotion/${input.candidateSha}/${input.requestSha256}.manifest.json`;
  if (input?.requestKey !== expectedKey) fail("REQUEST_KEY_BINDING_INVALID");
  for (const [name, value] of [
    ["CANDIDATE_ROOT", input?.candidateRoot],
    ["VERIFIER_ROOT", input?.verifierRoot],
    ["OUTPUT_DIR", input?.outputDir],
  ]) {
    if (typeof value !== "string" || !isAbsolute(value))
      fail(`${name}_INVALID`);
  }
  if (!REPOSITORY.test(env.GITHUB_REPOSITORY ?? ""))
    fail("GITHUB_REPOSITORY_INVALID");
  const verifierSha = requiredEnv(env, "GO_PROMOTION_VERIFIER_SHA");
  if (!FULL_SHA.test(verifierSha)) fail("VERIFIER_SHA_INVALID");
  const verifierRef = requiredEnv(env, "GO_PROMOTION_VERIFIER_REF");
  if (!VERIFIER_REF.test(verifierRef) || verifierRef === "refs/heads/main") {
    fail("VERIFIER_REF_INVALID");
  }
  if (input.candidateSha === verifierSha) fail("CANDIDATE_EQUALS_VERIFIER_SHA");
  if (env.GITHUB_REF !== verifierRef) fail("GITHUB_REF_NOT_TRUSTED_VERIFIER");
  if (env.GITHUB_SHA !== verifierSha) fail("GITHUB_SHA_NOT_VERIFIER");
  if (env.GITHUB_WORKFLOW_SHA !== verifierSha) {
    fail("GITHUB_WORKFLOW_SHA_NOT_VERIFIER");
  }
  const expectedWorkflowRef = `${env.GITHUB_REPOSITORY}/.github/workflows/go-promotion.yml@${verifierRef}`;
  if (env.GITHUB_WORKFLOW_REF !== expectedWorkflowRef) {
    fail("GITHUB_WORKFLOW_REF_NOT_TRUSTED_VERIFIER");
  }

  const resolveRealpath = dependencies.realpath ?? realpath;
  let candidateRoot;
  let verifierRoot;
  let localProjectRoot;
  try {
    [candidateRoot, verifierRoot, localProjectRoot] = await Promise.all([
      resolveRealpath(resolve(input.candidateRoot)),
      resolveRealpath(resolve(input.verifierRoot)),
      resolveRealpath(moduleProjectRoot),
    ]);
  } catch {
    fail("CHECKOUT_REALPATH_FAILED");
  }
  if (
    samePath(candidateRoot, verifierRoot) ||
    isInside(candidateRoot, verifierRoot) ||
    isInside(verifierRoot, candidateRoot)
  ) {
    fail("CHECKOUTS_NOT_ISOLATED");
  }
  if (!samePath(resolve(verifierRoot, "restaurant-os"), localProjectRoot)) {
    fail("RUNNER_NOT_FROM_VERIFIER_CHECKOUT");
  }
  if (
    samePath(candidateRoot, resolve(input.outputDir)) ||
    samePath(verifierRoot, resolve(input.outputDir)) ||
    isInside(candidateRoot, resolve(input.outputDir)) ||
    isInside(verifierRoot, resolve(input.outputDir))
  ) {
    fail("OUTPUT_DIR_INSIDE_CHECKOUT");
  }
  const execute = dependencies.execute ?? execFile;
  await assertCheckout(execute, candidateRoot, input.candidateSha, "CANDIDATE");
  await assertCheckout(execute, verifierRoot, verifierSha, "VERIFIER");
  await assertVerifierContainsCandidate(
    execute,
    verifierRoot,
    input.candidateSha,
  );
  return Object.freeze({
    ...input,
    candidateRoot,
    repository: env.GITHUB_REPOSITORY,
    verifierRoot,
    verifierRef,
    verifierSha,
  });
}

async function assertVerifierContainsCandidate(
  execute,
  verifierRoot,
  candidateSha,
) {
  try {
    await execute("git", ["cat-file", "-e", `${candidateSha}^{commit}`], {
      cwd: verifierRoot,
      encoding: "utf8",
      env: childEnvironment(),
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    });
  } catch {
    fail("VERIFIER_CANDIDATE_OBJECT_MISSING");
  }
}

async function assertCheckout(execute, root, expectedSha, label) {
  const invoke = async (args) => {
    try {
      const result = await execute("git", args, {
        cwd: root,
        encoding: "utf8",
        env: childEnvironment(),
        maxBuffer: 1024 * 1024,
        windowsHide: true,
      });
      return result?.stdout ?? "";
    } catch {
      fail(`${label}_CHECKOUT_VERIFICATION_FAILED`);
    }
  };
  const head = (await invoke(["rev-parse", "HEAD"])).trim();
  if (head !== expectedSha) fail(`${label}_CHECKOUT_SHA_MISMATCH`);
  const status = (
    await invoke(["status", "--porcelain=v1", "--untracked-files=all"])
  ).trim();
  if (status !== "") fail(`${label}_CHECKOUT_DIRTY`);
}

export async function reopenRequestBytes(
  client,
  { candidateSha, key, rawSha256 },
) {
  if (!FULL_SHA.test(candidateSha ?? "") || !RAW_SHA256.test(rawSha256 ?? "")) {
    fail("REQUEST_CONTENT_ADDRESS_INVALID");
  }
  if (key !== `go-promotion/${candidateSha}/${rawSha256}.manifest.json`) {
    fail("REQUEST_CONTENT_ADDRESS_INVALID");
  }
  const bytes = await readR2Bytes(
    client,
    key,
    `sha256:${rawSha256}`,
    "REQUEST",
  );
  const document = parseDocument(bytes, "REQUEST", { requireCanonical: false });
  return Object.freeze({ bytes, document });
}

export async function loadCanonicalTrustDocument(
  { base64, ref, candidateSha, label },
  r2Client,
) {
  const encoded = nonempty(base64);
  const reference = nonempty(ref);
  if ((encoded === null) === (reference === null)) {
    fail(`${label}_SOURCE_EXACTLY_ONE_REQUIRED`);
  }
  let bytes;
  if (encoded !== null) {
    if (!BASE64.test(encoded)) fail(`${label}_BASE64_INVALID`);
    bytes = Buffer.from(encoded, "base64");
    if (bytes.toString("base64") !== encoded) fail(`${label}_BASE64_INVALID`);
  } else {
    const match = R2_REF.exec(reference);
    if (match === null || match[2] !== candidateSha)
      fail(`${label}_REF_INVALID`);
    bytes = await readR2Bytes(r2Client, match[1], `sha256:${match[3]}`, label);
  }
  return parseDocument(bytes, label, { requireCanonical: true });
}

async function loadTrustDocument(label, candidateSha, env, r2Client) {
  return loadCanonicalTrustDocument(
    {
      base64: env[`GO_PROMOTION_${label}_JCS_BASE64`],
      candidateSha,
      label,
      ref: env[`GO_PROMOTION_${label}_REF`],
    },
    r2Client,
  );
}

async function readR2Bytes(client, key, expectedSha256, label) {
  let object;
  try {
    object = await client.get(key);
  } catch {
    fail(`${label}_R2_READ_FAILED`);
  }
  if (!object || typeof object.arrayBuffer !== "function")
    fail(`${label}_R2_OBJECT_MISSING`);
  let bytes;
  try {
    bytes = Buffer.from(await object.arrayBuffer());
  } catch {
    fail(`${label}_R2_BODY_READ_FAILED`);
  }
  if (bytes.length < 2 || bytes.length > MAX_DOCUMENT_BYTES) {
    fail(`${label}_R2_BODY_SIZE_INVALID`);
  }
  if (sha256(bytes) !== expectedSha256) fail(`${label}_R2_DIGEST_MISMATCH`);
  return bytes;
}

function parseDocument(bytes, label, { requireCanonical }) {
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.byteLength < 2 ||
    bytes.byteLength > MAX_DOCUMENT_BYTES
  ) {
    fail(`${label}_DOCUMENT_SIZE_INVALID`);
  }
  let text;
  let document;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    document = parseStrictJson(text);
  } catch {
    fail(`${label}_JSON_INVALID`);
  }
  if (!plainObject(document)) fail(`${label}_JSON_ROOT_INVALID`);
  if (requireCanonical && canonicalJson(document) !== text) {
    fail(`${label}_JCS_REQUIRED`);
  }
  try {
    assertNoSensitiveContent(document);
  } catch {
    fail(`${label}_SENSITIVE_CONTENT_REFUSED`);
  }
  return deepFreeze(structuredClone(document));
}

function assertPublicKeyring(document, label, trustPolicy) {
  if (
    !plainObject(document) ||
    !exactKeys(document, ["keys", "schemaVersion"]) ||
    document.schemaVersion !== 1
  ) {
    fail(`${label}_KEYRING_INVALID`);
  }
  if (
    !Array.isArray(document.keys) ||
    document.keys.length < 1 ||
    document.keys.length > 128
  ) {
    fail(`${label}_KEYRING_INVALID`);
  }
  const expectedKeys =
    label === "RECEIPT" ? RECEIPT_KEY_KEYS : EVIDENCE_KEY_KEYS;
  const identities = new Set();
  for (const entry of document.keys) {
    if (!plainObject(entry) || !exactKeys(entry, expectedKeys))
      fail(`${label}_KEYRING_INVALID`);
    if (
      entry.algorithm !== "Ed25519" ||
      entry.status !== "ACTIVE" ||
      !SAFE_ID.test(entry.keyId ?? "") ||
      !Number.isSafeInteger(entry.keyVersion) ||
      entry.keyVersion < 1 ||
      !validWindow(entry.notBefore, entry.notAfter)
    ) {
      fail(`${label}_KEYRING_INVALID`);
    }
    if (
      label === "EVIDENCE" &&
      (!Array.isArray(entry.categories) ||
        entry.categories.length < 1 ||
        new Set(entry.categories).size !== entry.categories.length ||
        entry.categories.some(
          (category) =>
            typeof category !== "string" ||
            !/^[a-z0-9][a-z0-9-]{2,63}$/u.test(category),
        ) ||
        !SAFE_ID.test(entry.toolId ?? "") ||
        !/^\.github\/workflows\/[A-Za-z0-9._-]+\.ya?ml$/u.test(
          entry.workflowPath ?? "",
        ))
    ) {
      fail("EVIDENCE_KEYRING_SCOPE_INVALID");
    }
    const identity = `${entry.keyId}@${entry.keyVersion}`;
    if (identities.has(identity)) fail(`${label}_KEYRING_DUPLICATE_IDENTITY`);
    identities.add(identity);
    try {
      if (/PRIVATE KEY/u.test(entry.publicKeyPem ?? ""))
        throw new Error("private");
      const key = createPublicKey(entry.publicKeyPem);
      if (key.asymmetricKeyType !== "ed25519") throw new Error("algorithm");
    } catch {
      fail(`${label}_KEYRING_PUBLIC_KEY_INVALID`);
    }
  }
  if (
    label === "RECEIPT" &&
    !document.keys.some(
      (entry) =>
        entry.keyId === trustPolicy.signingKeyId &&
        entry.keyVersion === trustPolicy.signingKeyVersion,
    )
  ) {
    fail("RECEIPT_KEYRING_SIGNING_IDENTITY_MISSING");
  }
  return deepFreeze(structuredClone(document));
}

function assertTrustBindings(
  trustPolicy,
  { evidenceTrustedKeyring, railwayIdentityPolicy, receiptTrustedKeyring },
) {
  for (const [name, value, code] of [
    [
      "evidenceKeyringSha256",
      evidenceTrustedKeyring,
      "TRUST_EVIDENCE_KEYRING_MISMATCH",
    ],
    [
      "railwayIdentityPolicySha256",
      railwayIdentityPolicy,
      "TRUST_RAILWAY_POLICY_MISMATCH",
    ],
    [
      "receiptKeyringSha256",
      receiptTrustedKeyring,
      "TRUST_RECEIPT_KEYRING_MISMATCH",
    ],
  ]) {
    if (trustPolicy[name] !== canonicalSha256(value)) fail(code);
  }
}

function assertRequestDispatchIdentity(request, config, trustPolicy) {
  if (
    request?.candidateSha !== config.candidateSha ||
    request?.releaseId !== config.releaseId ||
    request?.repository !== config.repository ||
    request?.githubEnvironment !== "go-promotion" ||
    request.githubEnvironment !== trustPolicy.environment
  ) {
    fail("REQUEST_DISPATCH_TRUST_IDENTITY_MISMATCH");
  }
}

function validWindow(notBefore, notAfter) {
  if (!ISO_UTC.test(notBefore ?? "") || !ISO_UTC.test(notAfter ?? "")) {
    return false;
  }
  const start = Date.parse(notBefore);
  const end = Date.parse(notAfter);
  return Number.isFinite(start) && Number.isFinite(end) && end > start;
}

function exactKeys(value, expected) {
  return (
    canonicalJson(Object.keys(value).sort()) ===
    canonicalJson([...expected].sort())
  );
}

function requiredEnv(env, name) {
  const value = nonempty(env?.[name]);
  if (value === null) fail(`${name}_MISSING`);
  return value;
}

function nonempty(value) {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function childEnvironment() {
  const names = [
    "APPDATA",
    "CI",
    "HOME",
    "LOCALAPPDATA",
    "NO_COLOR",
    "PATH",
    "Path",
    "SYSTEMROOT",
    "TEMP",
    "TMP",
    "USERPROFILE",
  ];
  return {
    ...Object.fromEntries(
      names
        .filter((name) => typeof process.env[name] === "string")
        .map((name) => [name, process.env[name]]),
    ),
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_OPTIONAL_LOCKS: "0",
  };
}

function samePath(left, right) {
  return process.platform === "win32"
    ? left.toLowerCase() === right.toLowerCase()
    : left === right;
}

function isInside(parent, child) {
  const path = relative(parent, child);
  return (
    path !== "" &&
    path !== ".." &&
    !path.startsWith(`..${sep}`) &&
    !isAbsolute(path)
  );
}

function plainObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const entry of Object.values(value)) deepFreeze(entry);
  }
  return value;
}

function fail(code) {
  throw new GoPromotionActivationError(code);
}
