import { execFile as execFileCallback } from "node:child_process";
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign as cryptoSign,
  verify as cryptoVerify,
} from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { createPromotionR2ReadClient } from "../../services/external-watchdog/src/promotion-r2-s3.mjs";
import { GO_PROMOTION_RAILWAY_RELEASE_SERVICES } from "./go-promotion-receipt.mjs";
import { assertValidRailwayInventoryProjection } from "./release-candidate.mjs";
import { parseStrictJson } from "./strict-json.mjs";

const execFile = promisify(execFileCallback);
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const FULL_SHA = /^[0-9a-f]{40}$/u;
const SHA256 = /^sha256:[0-9a-f]{64}$/u;
const LOWERCASE_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;
const RELEASE_ID = /^[a-z0-9][a-z0-9._-]{2,127}$/u;
const CATEGORY = /^[a-z0-9][a-z0-9-]{2,63}$/u;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u;
const R2_KEY = /^[A-Za-z0-9][A-Za-z0-9!_.*'()/-]{0,1023}\.manifest\.json$/u;
const MAX_R2_BYTES = 256 * 1024;
const MAX_CLOCK_SKEW_MS = 5 * 60_000;
const MAX_EVIDENCE_WINDOW_MS = 24 * 60 * 60_000;
const EXACT_EVIDENCE_KEYS = Object.freeze([
  "attestation",
  "blockerCodes",
  "candidateSha",
  "capturedAt",
  "category",
  "expiresAt",
  "kind",
  "payload",
  "payloadSha256",
  "producer",
  "releaseId",
  "repository",
  "schemaVersion",
  "status",
  "testOnly",
]);
const PRODUCER_KEYS = Object.freeze([
  "toolId",
  "toolSha",
  "workflowPath",
  "workflowRunAttempt",
  "workflowRunId",
]);
const ATTESTATION_KEYS = Object.freeze([
  "algorithm",
  "keyId",
  "keyVersion",
  "signedDigest",
  "value",
]);
const EVIDENCE_KEYRING_KEYS = Object.freeze(["keys", "schemaVersion"]);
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
const WORKFLOW_PATH = /^\.github\/workflows\/[A-Za-z0-9._-]+\.ya?ml$/u;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/u;
const BASE64 =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u;
const SENSITIVE_KEY =
  /(?:^|[-_])(authorization|access[-_]?token|api[-_]?key|secret|password|passwd|private[-_]?key|session[-_]?token|cvv|cvc|pan|card[-_]?number|customer[-_]?email|customer[-_]?phone|document[-_]?number)(?:$|[-_])/iu;
const SENSITIVE_VALUE =
  /(?:bearer\s+[A-Za-z0-9._~+/=-]{16,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bsk_(?:live|test)_[A-Za-z0-9]{12,}|\bAPP_USR-[A-Za-z0-9-]{16,})/iu;
const RAILWAY_IDENTITY_POLICY_KEYS = Object.freeze([
  "environments",
  "platformServices",
  "project",
  "schemaVersion",
  "services",
]);
const RAILWAY_IDENTITY_KEYS = Object.freeze(["id", "name"]);
const RAILWAY_SERVICE_IDENTITY_KEYS = Object.freeze(["id", "instances"]);
const RAILWAY_ENVIRONMENTS = Object.freeze(["production", "staging"]);
const RAILWAY_PLATFORM_SERVICES = Object.freeze(["postgres", "redis"]);

export class GoPromotionSourceError extends Error {
  constructor(code, details = []) {
    super(code);
    this.name = "GoPromotionSourceError";
    this.code = code;
    this.details = Object.freeze([...details]);
  }
}

export function assertValidRailwayIdentityPolicy(policy) {
  const problems = [];
  exactKeys(
    policy,
    RAILWAY_IDENTITY_POLICY_KEYS,
    problems,
    "railway_identity_policy",
  );
  if (policy?.schemaVersion !== 1) {
    problems.push("RAILWAY_IDENTITY_POLICY_SCHEMA_VERSION_INVALID");
  }
  validateRailwayIdentity(
    policy?.project,
    { id: null, name: "zoological-energy" },
    "project",
    problems,
  );
  exactKeys(
    policy?.environments,
    RAILWAY_ENVIRONMENTS,
    problems,
    "railway_identity_policy_environments",
  );
  for (const environment of RAILWAY_ENVIRONMENTS) {
    validateRailwayIdentity(
      policy?.environments?.[environment],
      { id: null, name: environment },
      `environment_${environment}`,
      problems,
    );
  }
  exactKeys(
    policy?.services,
    GO_PROMOTION_RAILWAY_RELEASE_SERVICES,
    problems,
    "railway_identity_policy_services",
  );
  exactKeys(
    policy?.platformServices,
    RAILWAY_PLATFORM_SERVICES,
    problems,
    "railway_identity_policy_platform_services",
  );
  const allIdentities = [
    ["project", policy?.project?.id],
    ...RAILWAY_ENVIRONMENTS.map((environment) => [
      `environment:${environment}`,
      policy?.environments?.[environment]?.id,
    ]),
  ];
  for (const [namespace, identities] of [
    ["service", policy?.services],
    ["platform", policy?.platformServices],
  ]) {
    const names =
      namespace === "service"
        ? GO_PROMOTION_RAILWAY_RELEASE_SERVICES
        : RAILWAY_PLATFORM_SERVICES;
    for (const name of names) {
      const identity = identities?.[name];
      exactKeys(
        identity,
        RAILWAY_SERVICE_IDENTITY_KEYS,
        problems,
        `railway_identity_policy_${namespace}_${name}`,
      );
      if (!LOWERCASE_UUID.test(identity?.id ?? "")) {
        problems.push(
          `RAILWAY_IDENTITY_POLICY_${namespace.toUpperCase()}_ID_INVALID:${name}`,
        );
      } else {
        allIdentities.push([`${namespace}:${name}`, identity.id]);
      }
      exactKeys(
        identity?.instances,
        RAILWAY_ENVIRONMENTS,
        problems,
        `railway_identity_policy_${namespace}_${name}_instances`,
      );
      for (const environment of RAILWAY_ENVIRONMENTS) {
        const instanceId = identity?.instances?.[environment];
        if (!LOWERCASE_UUID.test(instanceId ?? "")) {
          problems.push(
            `RAILWAY_IDENTITY_POLICY_${namespace.toUpperCase()}_INSTANCE_ID_INVALID:${name}:${environment}`,
          );
        } else {
          allIdentities.push([
            `${namespace}:${name}:${environment}`,
            instanceId,
          ]);
        }
      }
    }
  }
  const identityValues = allIdentities
    .map(([, id]) => id)
    .filter((id) => LOWERCASE_UUID.test(id ?? ""));
  if (new Set(identityValues).size !== identityValues.length) {
    problems.push("RAILWAY_IDENTITY_POLICY_ID_REUSED");
  }
  if (problems.length > 0) {
    throw new GoPromotionSourceError(
      "RAILWAY_IDENTITY_POLICY_INVALID",
      problems,
    );
  }
  return deepFreeze(structuredClone(policy));
}

export function createPromotionR2Client(config, dependencies = {}) {
  const required = [
    "endpoint",
    "bucket",
    "accessKeyId",
    "secretAccessKey",
    "allowedPrefix",
  ];
  for (const name of required) {
    if (typeof config?.[name] !== "string" || config[name].length === 0) {
      throw new GoPromotionSourceError(`R2_${name.toUpperCase()}_MISSING`);
    }
  }
  try {
    return createPromotionR2ReadClient(config, dependencies);
  } catch (error) {
    throw sourceError("R2_CLIENT_INVALID", error);
  }
}

export async function readR2JsonManifest(
  client,
  { key, expectedSha256, expectedCandidateSha },
) {
  assertR2Key(key);
  assertSha256(expectedSha256, "R2_EXPECTED_SHA256_INVALID");
  assertFullSha(expectedCandidateSha, "R2_EXPECTED_CANDIDATE_SHA_INVALID");
  if (!key.startsWith(`go-promotion/${expectedCandidateSha}/`)) {
    throw new GoPromotionSourceError("R2_KEY_CANDIDATE_MISMATCH");
  }
  const contentDigest = key.match(/\/([0-9a-f]{64})\.manifest\.json$/u)?.[1];
  if (contentDigest !== expectedSha256.slice("sha256:".length)) {
    throw new GoPromotionSourceError("R2_KEY_DIGEST_MISMATCH");
  }
  let object;
  try {
    object = await client.get(key);
  } catch (error) {
    throw sourceError("R2_READ_FAILED", error);
  }
  if (!object || typeof object.arrayBuffer !== "function") {
    throw new GoPromotionSourceError("R2_OBJECT_MISSING");
  }
  let bytes;
  try {
    bytes = Buffer.from(await object.arrayBuffer());
  } catch (error) {
    throw sourceError("R2_BODY_READ_FAILED", error);
  }
  if (bytes.length < 2 || bytes.length > MAX_R2_BYTES) {
    throw new GoPromotionSourceError("R2_BODY_SIZE_INVALID");
  }
  const objectSha256 = sha256(bytes);
  if (objectSha256 !== expectedSha256) {
    throw new GoPromotionSourceError("R2_OBJECT_DIGEST_MISMATCH");
  }
  let parsed;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    parsed = parseStrictJson(text);
  } catch {
    throw new GoPromotionSourceError("R2_JSON_INVALID");
  }
  if (!plainObject(parsed)) {
    throw new GoPromotionSourceError("R2_JSON_ROOT_INVALID");
  }
  assertNoSensitiveContent(parsed);
  return Object.freeze({
    key,
    objectSha256,
    document: deepFreeze(structuredClone(parsed)),
  });
}

export function verifyOperationalEvidenceManifest(
  manifest,
  {
    category,
    repository,
    releaseId,
    candidateSha,
    now = new Date().toISOString(),
    trustedKeyring,
  },
) {
  const problems = [];
  exactKeys(manifest, EXACT_EVIDENCE_KEYS, problems, "manifest");
  if (manifest?.schemaVersion !== 3) problems.push("SCHEMA_VERSION_INVALID");
  if (manifest?.kind !== "mawall-go-operational-evidence") {
    problems.push("KIND_INVALID");
  }
  if (manifest?.category !== category || !CATEGORY.test(category ?? "")) {
    problems.push("CATEGORY_MISMATCH");
  }
  if (
    manifest?.repository !== repository ||
    !REPOSITORY.test(repository ?? "")
  ) {
    problems.push("REPOSITORY_MISMATCH");
  }
  if (manifest?.releaseId !== releaseId || !RELEASE_ID.test(releaseId ?? "")) {
    problems.push("RELEASE_ID_MISMATCH");
  }
  if (
    manifest?.candidateSha !== candidateSha ||
    !FULL_SHA.test(candidateSha ?? "")
  ) {
    problems.push("CANDIDATE_SHA_MISMATCH");
  }
  if (manifest?.status !== "PASS") problems.push("STATUS_NOT_PASS");
  if (manifest?.testOnly !== false) problems.push("TEST_ONLY_EVIDENCE_REFUSED");
  if (
    !Array.isArray(manifest?.blockerCodes) ||
    manifest.blockerCodes.length !== 0
  ) {
    problems.push("BLOCKERS_PRESENT");
  }
  if (!plainObject(manifest?.payload)) problems.push("PAYLOAD_INVALID");
  if (!SHA256.test(manifest?.payloadSha256 ?? "")) {
    problems.push("PAYLOAD_SHA256_INVALID");
  } else if (
    plainObject(manifest?.payload) &&
    sha256(Buffer.from(canonicalJson(manifest.payload), "utf8")) !==
      manifest.payloadSha256
  ) {
    problems.push("PAYLOAD_DIGEST_MISMATCH");
  }
  validateEvidenceTimes(manifest, now, problems);
  validateProducer(manifest?.producer, candidateSha, problems);
  validateEvidenceAttestation(manifest, { category, trustedKeyring }, problems);
  try {
    assertNoSensitiveContent(manifest);
  } catch (error) {
    problems.push(error.code ?? "SENSITIVE_CONTENT");
  }
  if (problems.length > 0) {
    throw new GoPromotionSourceError("OPERATIONAL_EVIDENCE_INVALID", problems);
  }
  return deepFreeze({
    category,
    candidateSha,
    capturedAt: manifest.capturedAt,
    expiresAt: manifest.expiresAt,
    payloadSha256: manifest.payloadSha256,
    producer: deepFreeze(structuredClone(manifest.producer)),
  });
}

export function signOperationalEvidenceManifest(
  unsigned,
  { privateKey, keyId, keyVersion, trustedKeyring },
) {
  if (!plainObject(unsigned) || Object.hasOwn(unsigned, "attestation")) {
    throw new GoPromotionSourceError("OPERATIONAL_EVIDENCE_UNSIGNED_INVALID");
  }
  const key = selectEvidenceKey(trustedKeyring, keyId, keyVersion);
  if (
    key.toolId !== unsigned?.producer?.toolId ||
    key.workflowPath !== unsigned?.producer?.workflowPath ||
    !key.categories.includes(unsigned?.category)
  ) {
    throw new GoPromotionSourceError("OPERATIONAL_EVIDENCE_KEY_SCOPE_MISMATCH");
  }
  let parsedPrivate;
  try {
    parsedPrivate =
      privateKey?.type === "private"
        ? privateKey
        : createPrivateKey(privateKey);
  } catch {
    throw new GoPromotionSourceError(
      "OPERATIONAL_EVIDENCE_PRIVATE_KEY_INVALID",
    );
  }
  if (parsedPrivate.asymmetricKeyType !== "ed25519") {
    throw new GoPromotionSourceError(
      "OPERATIONAL_EVIDENCE_PRIVATE_KEY_INVALID",
    );
  }
  const signedDigest = sha256(Buffer.from(canonicalJson(unsigned), "utf8"));
  const value = cryptoSign(
    null,
    Buffer.from(canonicalJson(unsigned), "utf8"),
    parsedPrivate,
  ).toString("base64");
  return deepFreeze({
    ...structuredClone(unsigned),
    attestation: {
      algorithm: "Ed25519",
      keyId,
      keyVersion,
      signedDigest,
      value,
    },
  });
}

export async function collectAuthenticatedRailwayInventory(
  {
    candidateSha,
    project = "zoological-energy",
    environment = "production",
    repository = "LuizDanielOliveira/MaWall",
    branch = "main",
    rootDirectory = "/restaurant-os",
    expectedProjectId,
    expectedEnvironmentId,
    expectedServices,
    expectedPlatformServices,
    railwayToken,
    capturedAt = new Date().toISOString(),
  },
  {
    execute = execFile,
    cwd = projectRoot,
    validateInventory = assertValidRailwayInventoryProjection,
  } = {},
) {
  assertFullSha(candidateSha, "RAILWAY_CANDIDATE_SHA_INVALID");
  if (
    typeof railwayToken !== "string" ||
    railwayToken.length < 16 ||
    railwayToken.length > 1024 ||
    /[\u0000-\u0020\u007f]/u.test(railwayToken)
  ) {
    throw new GoPromotionSourceError("RAILWAY_SCOPED_TOKEN_INVALID");
  }
  if (!REPOSITORY.test(repository)) {
    throw new GoPromotionSourceError("RAILWAY_REPOSITORY_INVALID");
  }
  for (const [name, value] of Object.entries({
    project,
    environment,
    branch,
    rootDirectory,
  })) {
    if (
      typeof value !== "string" ||
      value.length < 1 ||
      value.length > 160 ||
      /[\u0000-\u001f\u007f]/u.test(value)
    ) {
      throw new GoPromotionSourceError(`RAILWAY_${name.toUpperCase()}_INVALID`);
    }
  }
  if (!ISO_UTC.test(capturedAt)) {
    throw new GoPromotionSourceError("RAILWAY_CAPTURED_AT_INVALID");
  }
  if (!LOWERCASE_UUID.test(expectedProjectId ?? "")) {
    throw new GoPromotionSourceError("RAILWAY_EXPECTED_PROJECT_ID_INVALID");
  }
  if (!LOWERCASE_UUID.test(expectedEnvironmentId ?? "")) {
    throw new GoPromotionSourceError("RAILWAY_EXPECTED_ENVIRONMENT_ID_INVALID");
  }
  const expectedIds = expectedServices ?? {};
  const identityProblems = [];
  exactKeys(
    expectedIds,
    GO_PROMOTION_RAILWAY_RELEASE_SERVICES,
    identityProblems,
    "railway_expected_service_ids",
  );
  for (const service of GO_PROMOTION_RAILWAY_RELEASE_SERVICES) {
    if (
      !LOWERCASE_UUID.test(expectedIds?.[service]?.id ?? "") ||
      !LOWERCASE_UUID.test(
        expectedIds?.[service]?.instances?.[environment] ?? "",
      )
    ) {
      identityProblems.push(`RAILWAY_EXPECTED_SERVICE_ID_INVALID:${service}`);
    }
  }
  const expectedPlatform = expectedPlatformServices ?? {};
  exactKeys(
    expectedPlatform,
    RAILWAY_PLATFORM_SERVICES,
    identityProblems,
    "railway_expected_platform_services",
  );
  for (const service of RAILWAY_PLATFORM_SERVICES) {
    if (
      !LOWERCASE_UUID.test(expectedPlatform?.[service]?.id ?? "") ||
      !LOWERCASE_UUID.test(
        expectedPlatform?.[service]?.instances?.[environment] ?? "",
      )
    ) {
      identityProblems.push(`RAILWAY_EXPECTED_PLATFORM_ID_INVALID:${service}`);
    }
  }
  if (identityProblems.length > 0) {
    throw new GoPromotionSourceError(
      "RAILWAY_EXPECTED_IDENTITY_INVALID",
      identityProblems,
    );
  }
  const script = resolve(cwd, "scripts/collect-railway-inventory.mjs");
  const args = [
    script,
    `--repository-head=${candidateSha}`,
    `--expected-deployment-sha=${candidateSha}`,
    `--captured-at=${capturedAt}`,
    `--project=${expectedProjectId}`,
    `--expected-project-id=${expectedProjectId}`,
    `--expected-environment-id=${expectedEnvironmentId}`,
    `--environment=${environment}`,
    `--expected-repository=${repository}`,
    `--expected-branch=${branch}`,
    `--expected-root-directory=${rootDirectory}`,
  ];
  let stdout;
  try {
    const result = await execute(process.execPath, args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
      env: railwayChildEnvironment(railwayToken),
    });
    stdout = result?.stdout;
  } catch (error) {
    throw sourceError("RAILWAY_AUTHENTICATED_READ_FAILED", error);
  }
  let inventory;
  try {
    inventory = parseStrictJson(stdout);
  } catch {
    throw new GoPromotionSourceError("RAILWAY_INVENTORY_JSON_INVALID");
  }
  const problems = railwayInventoryProblems(inventory, {
    candidateSha,
    environment,
    expectedEnvironmentId,
    expectedProjectId,
    expectedServices: expectedIds,
    expectedPlatformServices: expectedPlatform,
    capturedAt,
  });
  try {
    validateInventory(inventory, {
      expectedEnvironment: environment,
      expectedProjectId,
      expectedEnvironmentId,
    });
  } catch {
    problems.push("INVENTORY_CANONICAL_PROJECTION_INVALID");
  }
  try {
    assertNoSensitiveContent(inventory);
  } catch (error) {
    problems.push(error.code ?? "SENSITIVE_CONTENT");
  }
  if (problems.length > 0) {
    throw new GoPromotionSourceError(
      "RAILWAY_INVENTORY_NOT_PROMOTABLE",
      problems,
    );
  }
  const sanitized = deepFreeze(structuredClone(inventory));
  const stableProjection = structuredClone(sanitized);
  delete stableProjection.capturedAt;
  return Object.freeze({
    inventory: sanitized,
    captureSha256: sha256(Buffer.from(canonicalJson(sanitized), "utf8")),
    sha256: sha256(Buffer.from(canonicalJson(stableProjection), "utf8")),
  });
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (plainObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export function sha256(value) {
  return `sha256:${createHash("sha256").update(value).digest("hex")}`;
}

export function assertNoSensitiveContent(value, path = "$") {
  if (Array.isArray(value)) {
    value.forEach((entry, index) =>
      assertNoSensitiveContent(entry, `${path}[${index}]`),
    );
    return;
  }
  if (plainObject(value)) {
    for (const [key, entry] of Object.entries(value)) {
      if (SENSITIVE_KEY.test(key)) {
        throw new GoPromotionSourceError("SENSITIVE_KEY_REFUSED", [
          `${path}.${key}`,
        ]);
      }
      assertNoSensitiveContent(entry, `${path}.${key}`);
    }
    return;
  }
  if (typeof value === "string" && SENSITIVE_VALUE.test(value)) {
    throw new GoPromotionSourceError("SENSITIVE_VALUE_REFUSED", [path]);
  }
}

function railwayInventoryProblems(
  inventory,
  {
    candidateSha,
    environment,
    expectedEnvironmentId,
    expectedProjectId,
    expectedServices,
    expectedPlatformServices,
    capturedAt,
  },
) {
  const problems = [];
  if (!plainObject(inventory)) return ["INVENTORY_ROOT_INVALID"];
  if (inventory.state !== "AUTHENTICATED_COMPLETE") {
    problems.push("INVENTORY_NOT_AUTHENTICATED_COMPLETE");
  }
  if (!Array.isArray(inventory.findings) || inventory.findings.length !== 0) {
    problems.push("INVENTORY_FINDINGS_PRESENT");
  }
  if (inventory.repositoryHead !== candidateSha) {
    problems.push("INVENTORY_REPOSITORY_SHA_MISMATCH");
  }
  if (inventory.expectedDeploymentSha !== candidateSha) {
    problems.push("INVENTORY_DEPLOYMENT_SHA_MISMATCH");
  }
  if (inventory.capturedAt !== capturedAt) {
    problems.push("INVENTORY_CAPTURE_TIME_MISMATCH");
  }
  if (inventory.environment?.name !== environment) {
    problems.push("INVENTORY_ENVIRONMENT_MISMATCH");
  }
  if (inventory.environment?.id !== expectedEnvironmentId) {
    problems.push("INVENTORY_ENVIRONMENT_ID_MISMATCH");
  }
  if (inventory.project?.id !== expectedProjectId) {
    problems.push("INVENTORY_PROJECT_ID_MISMATCH");
  }
  for (const service of GO_PROMOTION_RAILWAY_RELEASE_SERVICES) {
    if (
      inventory.services?.[service]?.railwayServiceId !==
        expectedServices?.[service]?.id ||
      inventory.services?.[service]?.environmentServiceInstanceId !==
        expectedServices?.[service]?.instances?.[environment]
    ) {
      problems.push(`INVENTORY_SERVICE_ID_MISMATCH:${service}`);
    }
  }
  for (const service of RAILWAY_PLATFORM_SERVICES) {
    const pattern =
      service === "postgres" ? /^postgres(?:-|$)/iu : /^redis(?:-|$)/iu;
    const matches = Array.isArray(inventory.platformServices)
      ? inventory.platformServices.filter((entry) =>
          pattern.test(entry?.railwayServiceName ?? ""),
        )
      : [];
    if (
      matches.length !== 1 ||
      matches[0]?.railwayServiceId !==
        expectedPlatformServices?.[service]?.id ||
      matches[0]?.environmentServiceInstanceId !==
        expectedPlatformServices?.[service]?.instances?.[environment]
    ) {
      problems.push(`INVENTORY_PLATFORM_ID_MISMATCH:${service}`);
    }
  }
  return problems;
}

function validateRailwayIdentity(value, expected, label, problems) {
  exactKeys(
    value,
    RAILWAY_IDENTITY_KEYS,
    problems,
    `railway_identity_policy_${label}`,
  );
  if (!LOWERCASE_UUID.test(value?.id ?? "")) {
    problems.push(`RAILWAY_IDENTITY_POLICY_${label.toUpperCase()}_ID_INVALID`);
  }
  if (value?.name !== expected.name) {
    problems.push(
      `RAILWAY_IDENTITY_POLICY_${label.toUpperCase()}_NAME_INVALID`,
    );
  }
}

function validateEvidenceTimes(manifest, now, problems) {
  const nowMs = Date.parse(now);
  const capturedMs = Date.parse(manifest?.capturedAt);
  const expiresMs = Date.parse(manifest?.expiresAt);
  if (!ISO_UTC.test(now ?? "") || !Number.isFinite(nowMs)) {
    problems.push("VERIFICATION_TIME_INVALID");
    return;
  }
  if (
    !ISO_UTC.test(manifest?.capturedAt ?? "") ||
    !Number.isFinite(capturedMs)
  ) {
    problems.push("CAPTURED_AT_INVALID");
  }
  if (!ISO_UTC.test(manifest?.expiresAt ?? "") || !Number.isFinite(expiresMs)) {
    problems.push("EXPIRES_AT_INVALID");
  }
  if (!Number.isFinite(capturedMs) || !Number.isFinite(expiresMs)) return;
  if (capturedMs > nowMs + MAX_CLOCK_SKEW_MS)
    problems.push("EVIDENCE_FROM_FUTURE");
  if (expiresMs <= nowMs) problems.push("EVIDENCE_EXPIRED");
  if (expiresMs <= capturedMs) problems.push("EVIDENCE_WINDOW_INVALID");
  if (expiresMs - capturedMs > MAX_EVIDENCE_WINDOW_MS) {
    problems.push("EVIDENCE_WINDOW_TOO_LONG");
  }
}

function validateProducer(producer, candidateSha, problems) {
  exactKeys(producer, PRODUCER_KEYS, problems, "producer");
  if (!plainObject(producer)) return;
  if (!SAFE_ID.test(producer.toolId ?? ""))
    problems.push("PRODUCER_TOOL_ID_INVALID");
  if (producer.toolSha !== candidateSha)
    problems.push("PRODUCER_TOOL_SHA_MISMATCH");
  if (!WORKFLOW_PATH.test(producer.workflowPath ?? "")) {
    problems.push("PRODUCER_WORKFLOW_PATH_INVALID");
  }
  if (
    !Number.isSafeInteger(producer.workflowRunId) ||
    producer.workflowRunId < 1
  ) {
    problems.push("PRODUCER_WORKFLOW_RUN_ID_INVALID");
  }
  if (
    !Number.isSafeInteger(producer.workflowRunAttempt) ||
    producer.workflowRunAttempt < 1
  ) {
    problems.push("PRODUCER_WORKFLOW_RUN_ATTEMPT_INVALID");
  }
}

function validateEvidenceAttestation(
  manifest,
  { category, trustedKeyring },
  problems,
) {
  const attestation = manifest?.attestation;
  exactKeys(attestation, ATTESTATION_KEYS, problems, "attestation");
  if (!plainObject(attestation)) return;
  if (attestation.algorithm !== "Ed25519") {
    problems.push("ATTESTATION_ALGORITHM_INVALID");
  }
  let key;
  try {
    key = selectEvidenceKey(
      trustedKeyring,
      attestation.keyId,
      attestation.keyVersion,
    );
  } catch (error) {
    problems.push(error.code ?? "ATTESTATION_KEY_INVALID");
    return;
  }
  if (
    key.toolId !== manifest?.producer?.toolId ||
    key.workflowPath !== manifest?.producer?.workflowPath ||
    !key.categories.includes(category)
  ) {
    problems.push("ATTESTATION_KEY_SCOPE_MISMATCH");
  }
  const capturedAt = Date.parse(manifest?.capturedAt);
  const expiresAt = Date.parse(manifest?.expiresAt);
  if (
    Number.isFinite(capturedAt) &&
    Number.isFinite(expiresAt) &&
    (capturedAt < Date.parse(key.notBefore) ||
      expiresAt > Date.parse(key.notAfter))
  ) {
    problems.push("ATTESTATION_KEY_WINDOW_MISMATCH");
  }
  const unsigned = Object.fromEntries(
    Object.entries(manifest).filter(([name]) => name !== "attestation"),
  );
  const signedDigest = sha256(Buffer.from(canonicalJson(unsigned), "utf8"));
  if (attestation.signedDigest !== signedDigest) {
    problems.push("ATTESTATION_SIGNED_DIGEST_MISMATCH");
  }
  if (!BASE64.test(attestation.value ?? "") || attestation.value.length < 80) {
    problems.push("ATTESTATION_VALUE_INVALID");
    return;
  }
  let publicKey;
  try {
    if (/PRIVATE KEY/u.test(key.publicKeyPem)) throw new Error("private");
    publicKey = createPublicKey(key.publicKeyPem);
  } catch {
    problems.push("ATTESTATION_PUBLIC_KEY_INVALID");
    return;
  }
  if (publicKey.asymmetricKeyType !== "ed25519") {
    problems.push("ATTESTATION_PUBLIC_KEY_INVALID");
    return;
  }
  const valid = cryptoVerify(
    null,
    Buffer.from(canonicalJson(unsigned), "utf8"),
    publicKey,
    Buffer.from(attestation.value, "base64"),
  );
  if (!valid) problems.push("ATTESTATION_SIGNATURE_INVALID");
}

function selectEvidenceKey(keyring, keyId, keyVersion) {
  const problems = [];
  exactKeys(keyring, EVIDENCE_KEYRING_KEYS, problems, "keyring");
  if (keyring?.schemaVersion !== 1 || !Array.isArray(keyring?.keys)) {
    throw new GoPromotionSourceError("OPERATIONAL_EVIDENCE_KEYRING_INVALID");
  }
  const identities = new Set();
  for (const [index, key] of keyring.keys.entries()) {
    exactKeys(key, EVIDENCE_KEY_KEYS, problems, `key_${index}`);
    if (!plainObject(key)) continue;
    if (!SAFE_ID.test(key.keyId ?? "")) problems.push("KEY_ID_INVALID");
    if (!Number.isSafeInteger(key.keyVersion) || key.keyVersion < 1) {
      problems.push("KEY_VERSION_INVALID");
    }
    if (key.algorithm !== "Ed25519" || key.status !== "ACTIVE") {
      problems.push("KEY_STATE_INVALID");
    }
    if (
      !SAFE_ID.test(key.toolId ?? "") ||
      !WORKFLOW_PATH.test(key.workflowPath ?? "")
    ) {
      problems.push("KEY_PRODUCER_SCOPE_INVALID");
    }
    if (
      !Array.isArray(key.categories) ||
      key.categories.length < 1 ||
      new Set(key.categories).size !== key.categories.length ||
      key.categories.some((entry) => !CATEGORY.test(entry ?? ""))
    ) {
      problems.push("KEY_CATEGORIES_INVALID");
    }
    const notBefore = Date.parse(key.notBefore);
    const notAfter = Date.parse(key.notAfter);
    if (
      !ISO_UTC.test(key.notBefore ?? "") ||
      !ISO_UTC.test(key.notAfter ?? "") ||
      !Number.isFinite(notBefore) ||
      !Number.isFinite(notAfter) ||
      notAfter <= notBefore
    ) {
      problems.push("KEY_WINDOW_INVALID");
    }
    if (
      typeof key.publicKeyPem !== "string" ||
      key.publicKeyPem.length > 4096
    ) {
      problems.push("KEY_PUBLIC_MATERIAL_INVALID");
    }
    const identity = `${key.keyId}:${key.keyVersion}`;
    if (identities.has(identity)) problems.push("KEY_IDENTITY_DUPLICATE");
    identities.add(identity);
  }
  if (problems.length > 0) {
    throw new GoPromotionSourceError(
      "OPERATIONAL_EVIDENCE_KEYRING_INVALID",
      problems,
    );
  }
  const matches = keyring.keys.filter(
    (entry) => entry.keyId === keyId && entry.keyVersion === keyVersion,
  );
  if (matches.length !== 1) {
    throw new GoPromotionSourceError("OPERATIONAL_EVIDENCE_KEY_NOT_TRUSTED");
  }
  return matches[0];
}

function exactKeys(value, expected, problems, label) {
  if (!plainObject(value)) {
    problems.push(`${label.toUpperCase()}_INVALID`);
    return;
  }
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (canonicalJson(actual) !== canonicalJson(wanted)) {
    problems.push(`${label.toUpperCase()}_KEYS_INVALID`);
  }
}

function assertR2Key(value) {
  if (
    typeof value !== "string" ||
    !R2_KEY.test(value) ||
    value.includes("//") ||
    value.split("/").some((segment) => segment === "." || segment === "..")
  ) {
    throw new GoPromotionSourceError("R2_OBJECT_KEY_INVALID");
  }
}

function assertFullSha(value, code) {
  if (!FULL_SHA.test(value ?? "")) throw new GoPromotionSourceError(code);
}

function assertSha256(value, code) {
  if (!SHA256.test(value ?? "")) throw new GoPromotionSourceError(code);
}

function sourceError(code, error) {
  const upstream =
    typeof error?.code === "string" && /^[A-Z0-9_:.-]{1,120}$/u.test(error.code)
      ? error.code
      : null;
  return new GoPromotionSourceError(code, upstream ? [upstream] : []);
}

function railwayChildEnvironment(token) {
  const allowed = [
    "APPDATA",
    "CI",
    "HOME",
    "LOCALAPPDATA",
    "NO_COLOR",
    "PATH",
    "Path",
    "RAILWAY_CLI_JS",
    "SYSTEMROOT",
    "TEMP",
    "TMP",
    "USERPROFILE",
  ];
  const env = { RAILWAY_TOKEN: token };
  for (const name of allowed) {
    if (typeof process.env[name] === "string") env[name] = process.env[name];
  }
  return env;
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
