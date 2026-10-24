import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

import { canonicalJson, canonicalSha256 } from "./go-promotion-receipt.mjs";
import { summarizeZapAlertRisks } from "./go-promotion-zap-risk.mjs";
import { parseStrictZip } from "./strict-zip.mjs";
import { parseStrictJson } from "./strict-json.mjs";

const FULL_SHA = /^[0-9a-f]{40}$/u;
const SHA256_DIGEST = /^sha256:[0-9a-f]{64}$/u;
const RAW_SHA256 = /^[0-9a-f]{64}$/u;
const WORKFLOW_PATH = /^\.github\/workflows\/[A-Za-z0-9_.\/-]+\.ya?ml$/u;
const REPOSITORY_NAME = /^[A-Za-z0-9_.-]{1,100}$/u;
const OWNER_NAME = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38}[A-Za-z0-9])?$/u;
const ACTOR_NAME = OWNER_NAME;
const POSITIVE_INTEGER = /^[1-9][0-9]{0,19}$/u;
const API_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/u;
const TRUSTED_VERIFIER_REF =
  /^refs\/tags\/go-promotion-verifier-[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u;
export const GO_PROMOTION_WORKFLOW_ARTIFACT_MANIFEST_PATH =
  "go-artifact-manifest.json";
export const GO_PROMOTION_WORKFLOW_ARTIFACT_SCHEMA_VERSION = 1;
const GO_ARTIFACT_MANIFEST_PATH = GO_PROMOTION_WORKFLOW_ARTIFACT_MANIFEST_PATH;
const GO_ARTIFACT_SCHEMA_VERSION =
  GO_PROMOTION_WORKFLOW_ARTIFACT_SCHEMA_VERSION;
// DUPLICADOS DE PROPOSITO: este verificador nao importa de `scripts/lib/
// web-browser-quality-evidence.mjs` porque conferir uma prova com a constante
// que a propria prova exporta nao confere nada. Os dois numeros sobem juntos,
// e so quando a matriz de rotas do gate muda. 185/370 -> 269/538 on
// 24/10/2026: fourteen additional Platform routes, six viewports each.
const WEB_BROWSER_CASES_PER_THEME = 269;
const WEB_BROWSER_TOTAL_CASES = 538;
const ZAP_PRODUCTION_TARGET = "https://restaurant-os.up.railway.app";

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 60_000;
const DEFAULT_MAX_ARTIFACT_BYTES = 64 * 1024 * 1024;
const MAX_ARTIFACT_BYTES = 256 * 1024 * 1024;
const MIN_ZIP_BYTES = 22;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const MAX_PAGINATED_ITEMS = PAGE_SIZE * MAX_PAGES;
const MAX_COMMENT_BYTES = 65_536;
const MAX_RUN_AGE_MS = 24 * 60 * 60_000;
const MAX_CLOCK_SKEW_MS = 5 * 60_000;
const REQUIRED_MAIN_STATUS_CHECKS = Object.freeze([
  Object.freeze({
    context: "Portable Semgrep SAST",
    integrationId: 15368,
  }),
  Object.freeze({
    context: "Static checks and test suites",
    integrationId: 15368,
  }),
]);

export class GoPromotionGitHubError extends Error {
  constructor(code, { operation = null, status = null } = {}) {
    const suffix = status === null ? "" : `:${status}`;
    super(`${code}${suffix}`);
    this.name = "GoPromotionGitHubError";
    this.code = code;
    this.operation = operation;
    this.status = status;
  }
}

/**
 * Cliente estritamente de leitura para as coordenadas GitHub que entram no
 * receipt GO-TOOL-01. O boundary devolve somente allowlists congeladas: body de
 * erro, headers, URL de redirect e token nunca atravessam a fronteira.
 */
export function createGitHubReadClient({
  repository,
  token,
  fetcher = fetch,
  apiBase = "https://api.github.com",
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxArtifactBytes = DEFAULT_MAX_ARTIFACT_BYTES,
} = {}) {
  const repo = parseRepository(repository);
  const authorizationToken = requireToken(token);
  const base = requireApiBase(apiBase);
  if (typeof fetcher !== "function") {
    fail("GITHUB_FETCHER_INVALID");
  }
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > MAX_TIMEOUT_MS
  ) {
    fail("GITHUB_TIMEOUT_INVALID");
  }
  if (
    !Number.isSafeInteger(maxArtifactBytes) ||
    maxArtifactBytes < MIN_ZIP_BYTES ||
    maxArtifactBytes > MAX_ARTIFACT_BYTES
  ) {
    fail("GITHUB_ARTIFACT_LIMIT_INVALID");
  }

  const repositoryPath = `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`;

  async function requestJson(operation, pathname, { allowArray = false } = {}) {
    const url = new URL(pathname, `${base}/`);
    if (url.origin !== base || !url.pathname.startsWith(`${repositoryPath}/`)) {
      fail("GITHUB_REQUEST_PATH_INVALID", { operation });
    }

    const controller = new AbortController();
    const timeoutMarker = Symbol("github-request-timeout");
    let timeout;
    const timeoutPromise = new Promise((_, reject) => {
      timeout = setTimeout(() => {
        controller.abort();
        reject(timeoutMarker);
      }, timeoutMs);
    });

    try {
      let response;
      try {
        response = await Promise.race([
          Promise.resolve().then(() =>
            fetcher(url.href, {
              method: "GET",
              redirect: "manual",
              signal: controller.signal,
              headers: Object.freeze({
                Accept: "application/vnd.github+json",
                Authorization: `Bearer ${authorizationToken}`,
                "User-Agent": "mawall-go-promotion-verifier",
                "X-GitHub-Api-Version": "2022-11-28",
              }),
            }),
          ),
          timeoutPromise,
        ]);
      } catch (error) {
        if (error === timeoutMarker) {
          fail("GITHUB_REQUEST_TIMEOUT", { operation });
        }
        fail("GITHUB_NETWORK_ERROR", { operation });
      }

      let status;
      let redirected;
      let responseUrl;
      let parseJson;
      try {
        status = response?.status;
        redirected = response?.redirected;
        responseUrl = response?.url;
        parseJson = response?.json;
      } catch {
        fail("GITHUB_RESPONSE_INVALID", { operation });
      }

      if (!Number.isInteger(status)) {
        fail("GITHUB_RESPONSE_INVALID", { operation });
      }
      if (redirected === true || (status >= 300 && status <= 399)) {
        fail("GITHUB_REDIRECT_REFUSED", { operation, status });
      }
      if (
        typeof responseUrl === "string" &&
        responseUrl.length > 0 &&
        responseUrl !== url.href
      ) {
        fail("GITHUB_REDIRECT_REFUSED", { operation, status });
      }
      if (status !== 200) {
        fail("GITHUB_HTTP_STATUS", { operation, status });
      }
      if (typeof parseJson !== "function") {
        fail("GITHUB_RESPONSE_INVALID", { operation });
      }

      let payload;
      try {
        payload = await Promise.race([
          Promise.resolve().then(() => parseJson.call(response)),
          timeoutPromise,
        ]);
      } catch (error) {
        if (error === timeoutMarker) {
          fail("GITHUB_REQUEST_TIMEOUT", { operation });
        }
        fail("GITHUB_JSON_INVALID", { operation });
      }
      if (!plainObject(payload) && !(allowArray && Array.isArray(payload))) {
        fail("GITHUB_JSON_SHAPE_INVALID", { operation });
      }
      return payload;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function paginated(operation, pathname, collectionName, sanitizer) {
    let expectedTotal = null;
    const collected = [];
    const observedIds = new Set();

    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const separator = pathname.includes("?") ? "&" : "?";
      const payload = await requestJson(
        operation,
        `${pathname}${separator}per_page=${PAGE_SIZE}&page=${page}`,
      );
      if (
        !Number.isSafeInteger(payload.total_count) ||
        payload.total_count < 0
      ) {
        fail("GITHUB_PAGINATION_TOTAL_INVALID", { operation });
      }
      if (payload.total_count > MAX_PAGINATED_ITEMS) {
        fail("GITHUB_PAGINATION_LIMIT_EXCEEDED", { operation });
      }
      if (expectedTotal === null) expectedTotal = payload.total_count;
      if (payload.total_count !== expectedTotal) {
        fail("GITHUB_PAGINATION_TOTAL_CHANGED", { operation });
      }
      const items = payload[collectionName];
      if (!Array.isArray(items) || items.length > PAGE_SIZE) {
        fail("GITHUB_PAGINATION_PAGE_INVALID", { operation });
      }

      for (const item of items) {
        const sanitized = sanitizer(item);
        const identity = String(sanitized.id);
        if (observedIds.has(identity)) {
          fail("GITHUB_PAGINATION_DUPLICATE_ID", { operation });
        }
        observedIds.add(identity);
        assertNoSecret(sanitized, authorizationToken, operation);
        collected.push(sanitized);
      }

      if (collected.length > expectedTotal) {
        fail("GITHUB_PAGINATION_OVERFLOW", { operation });
      }
      if (collected.length === expectedTotal) {
        return deepFreeze(collected);
      }
      if (items.length < PAGE_SIZE) {
        fail("GITHUB_PAGINATION_INCOMPLETE", { operation });
      }
    }

    fail("GITHUB_PAGINATION_LIMIT_EXCEEDED", { operation });
  }

  async function getProtectedEnvironment(name, { trustedVerifierRef } = {}) {
    const environmentName = requirePathName(name, "GITHUB_ENVIRONMENT_INVALID");
    const verifierRef = requireTrustedVerifierRef(trustedVerifierRef);
    const verifierTag = verifierRef.slice("refs/tags/".length);
    const operation = "getProtectedEnvironment";
    const payload = await requestJson(
      operation,
      `${repositoryPath}/environments/${encodeURIComponent(environmentName)}`,
    );
    const environment = sanitizeEnvironment(payload);
    const deploymentBranchPolicies = await paginated(
      "getEnvironmentDeploymentBranchPolicies",
      `${repositoryPath}/environments/${encodeURIComponent(environmentName)}/deployment-branch-policies`,
      "branch_policies",
      sanitizeDeploymentBranchPolicy,
    );
    const verifierPayload = await requestJson(
      "getTrustedVerifierRef",
      `${repositoryPath}/git/ref/tags/${encodeURIComponent(verifierTag)}`,
    );
    const resolvedTrustedVerifierRef = sanitizeGitRef(verifierPayload);
    const proof = {
      environment,
      deploymentBranchPolicies,
      trustedVerifierRef: resolvedTrustedVerifierRef,
    };
    assertNoSecret(proof, authorizationToken, operation);
    return deepFreeze(proof);
  }

  async function getWorkflowRun(runId) {
    const id = requireIdentifier(runId, "GITHUB_RUN_ID_INVALID");
    const operation = "getWorkflowRun";
    const payload = await requestJson(
      operation,
      `${repositoryPath}/actions/runs/${id}`,
    );
    const sanitized = sanitizeRun(payload);
    assertNoSecret(sanitized, authorizationToken, operation);
    return deepFreeze(sanitized);
  }

  function getRunJobs(runId, runAttempt) {
    const id = requireIdentifier(runId, "GITHUB_RUN_ID_INVALID");
    const attempt = requireIdentifier(runAttempt, "GITHUB_RUN_ATTEMPT_INVALID");
    return paginated(
      "getRunJobs",
      `${repositoryPath}/actions/runs/${id}/attempts/${attempt}/jobs`,
      "jobs",
      sanitizeJob,
    );
  }

  function getRunArtifacts(runId) {
    const id = requireIdentifier(runId, "GITHUB_RUN_ID_INVALID");
    return paginated(
      "getRunArtifacts",
      `${repositoryPath}/actions/runs/${id}/artifacts`,
      "artifacts",
      sanitizeArtifact,
    );
  }

  async function reopenArtifactArchive({
    id: declaredId,
    digest,
    sizeInBytes,
    workflowArtifact,
  } = {}) {
    const artifactId = requireEvidenceIdentifier(
      declaredId,
      "GITHUB_ARTIFACT_ID_INVALID",
    );
    const artifactPathId = requireIdentifier(
      artifactId,
      "GITHUB_ARTIFACT_ID_INVALID",
    );
    if (!SHA256_DIGEST.test(digest ?? "")) {
      fail("GITHUB_ARTIFACT_DIGEST_INVALID");
    }
    if (!Number.isSafeInteger(sizeInBytes) || sizeInBytes < MIN_ZIP_BYTES) {
      fail("GITHUB_ARTIFACT_SIZE_INVALID");
    }
    if (sizeInBytes > maxArtifactBytes) {
      fail("GITHUB_ARTIFACT_SIZE_LIMIT");
    }

    const operation = "reopenArtifactArchive";
    const apiUrl = new URL(
      `${repositoryPath}/actions/artifacts/${artifactPathId}/zip`,
      `${base}/`,
    );
    const controller = new AbortController();
    const timeoutMarker = Symbol("github-artifact-timeout");
    let timeout;
    const timeoutPromise = new Promise((_, reject) => {
      timeout = setTimeout(() => {
        controller.abort();
        reject(timeoutMarker);
      }, timeoutMs);
    });
    const awaitTimed = async (promise) => {
      try {
        return await Promise.race([promise, timeoutPromise]);
      } catch (error) {
        if (error === timeoutMarker) {
          fail("GITHUB_ARTIFACT_TIMEOUT", { operation });
        }
        throw error;
      }
    };
    const fetchOnce = async (url, headers) => {
      try {
        return await awaitTimed(
          Promise.resolve().then(() =>
            fetcher(url, {
              method: "GET",
              redirect: "manual",
              signal: controller.signal,
              headers,
            }),
          ),
        );
      } catch (error) {
        if (error instanceof GoPromotionGitHubError) throw error;
        fail("GITHUB_ARTIFACT_NETWORK_ERROR", { operation });
      }
    };

    try {
      const redirectResponse = await fetchOnce(
        apiUrl.href,
        Object.freeze({
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${authorizationToken}`,
          "User-Agent": "mawall-go-promotion-verifier",
          "X-GitHub-Api-Version": "2022-11-28",
        }),
      );
      const archiveUrl = artifactRedirectUrl(
        redirectResponse,
        apiUrl.href,
        operation,
      );
      const archiveResponse = await fetchOnce(
        archiveUrl.href,
        Object.freeze({
          Accept: "application/zip",
          "User-Agent": "mawall-go-promotion-verifier",
        }),
      );
      validateArtifactArchiveResponse(
        archiveResponse,
        archiveUrl.href,
        sizeInBytes,
        operation,
      );
      const archive = await readBoundedArtifactBody(archiveResponse, {
        awaitTimed,
        expectedBytes: sizeInBytes,
        maxBytes: maxArtifactBytes,
        operation,
      });
      const archiveSha256 = `sha256:${createHash("sha256")
        .update(archive)
        .digest("hex")}`;
      if (!sameDigest(archiveSha256, digest)) {
        fail("GITHUB_ARTIFACT_DIGEST_MISMATCH", { operation });
      }

      let parsed;
      try {
        parsed = parseStrictZip(archive, {
          maxArchiveBytes: maxArtifactBytes,
        });
      } catch {
        fail("GITHUB_ARTIFACT_ZIP_INVALID", { operation });
      }
      const manifest = [...parsed.files.entries()]
        .map(([path, bytes]) => ({
          path,
          sha256: `sha256:${parsed.fileSha256.get(path)}`,
          sizeInBytes: bytes.length,
        }))
        .sort((left, right) => left.path.localeCompare(right.path));
      const workflowArtifactProof =
        workflowArtifact === undefined
          ? null
          : verifyWorkflowArtifactContents(parsed, workflowArtifact);

      const proof = {
        archiveSha256,
        archiveSizeInBytes: archive.length,
        artifactId,
        manifest,
        result: "REOPENED",
      };
      if (workflowArtifactProof !== null) {
        proof.workflowArtifact = workflowArtifactProof;
      }
      assertNoSecret(proof, authorizationToken, operation);
      return deepFreeze(proof);
    } finally {
      clearTimeout(timeout);
      controller.abort();
    }
  }

  async function getIssueComment(commentId) {
    const id = requireIdentifier(commentId, "GITHUB_COMMENT_ID_INVALID");
    const operation = "getIssueComment";
    const payload = await requestJson(
      operation,
      `${repositoryPath}/issues/comments/${id}`,
    );
    const sanitized = sanitizeComment(payload);
    assertNoSecret(sanitized, authorizationToken, operation);
    return deepFreeze(sanitized);
  }

  async function getMainRef() {
    const operation = "getMainRef";
    const payload = await requestJson(
      operation,
      `${repositoryPath}/git/ref/heads/main`,
    );
    const sanitized = sanitizeGitRef(payload);
    assertNoSecret(sanitized, authorizationToken, operation);
    return deepFreeze(sanitized);
  }

  async function getMainProtection() {
    const operation = "getMainProtection";
    const payload = await requestJson(
      operation,
      `${repositoryPath}/rules/branches/main?per_page=${PAGE_SIZE}&page=1`,
      { allowArray: true },
    );
    // This endpoint exposes no trustworthy total_count in its response body.
    // A full page can therefore be truncated without the client knowing that a
    // second page exists. Refuse the ambiguous boundary instead of treating a
    // partial effective ruleset as the complete protection of main.
    if (payload.length >= PAGE_SIZE) {
      fail("GITHUB_MAIN_PROTECTION_TRUNCATED", { operation });
    }
    const rules = sanitizeEffectiveBranchRules(payload);
    const rulesetIds = [
      ...new Set(rules.map((rule) => String(rule.ruleset_id))),
    ].sort((left, right) => left.localeCompare(right));
    const rulesets = (
      await Promise.all(
        rulesetIds.map(async (rulesetId) => {
          const rulesetPayload = await requestJson(
            "getMainProtectionRuleset",
            `${repositoryPath}/rulesets/${rulesetId}?includes_parents=true`,
          );
          return sanitizeRuleset(rulesetPayload);
        }),
      )
    ).sort((left, right) => String(left.id).localeCompare(String(right.id)));
    const proof = { rules, rulesets };
    assertNoSecret(proof, authorizationToken, operation);
    return deepFreeze(proof);
  }

  return Object.freeze({
    getIssueComment,
    getMainProtection,
    getMainRef,
    getProtectedEnvironment,
    reopenArtifactArchive,
    getRunArtifacts,
    getRunJobs,
    getWorkflowRun,
  });
}

function artifactRedirectUrl(response, expectedApiUrl, operation) {
  let status;
  let redirected;
  let responseUrl;
  let getHeader;
  try {
    status = response?.status;
    redirected = response?.redirected;
    responseUrl = response?.url;
    getHeader = response?.headers?.get;
  } catch {
    fail("GITHUB_ARTIFACT_REDIRECT_INVALID", { operation });
  }
  if (!Number.isInteger(status)) {
    fail("GITHUB_ARTIFACT_REDIRECT_INVALID", { operation });
  }
  if (status !== 302) {
    fail("GITHUB_ARTIFACT_REDIRECT_REQUIRED", { operation, status });
  }
  if (
    redirected !== false ||
    responseUrl !== expectedApiUrl ||
    typeof getHeader !== "function"
  ) {
    fail("GITHUB_ARTIFACT_REDIRECT_INVALID", { operation, status });
  }

  let location;
  try {
    location = getHeader.call(response.headers, "location");
  } catch {
    fail("GITHUB_ARTIFACT_REDIRECT_INVALID", { operation, status });
  }
  return requireArtifactArchiveUrl(location);
}

function requireArtifactArchiveUrl(value) {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > 8192 ||
    value !== value.trim() ||
    /[\u0000-\u0020\u007f]/u.test(value)
  ) {
    fail("GITHUB_ARTIFACT_REDIRECT_URL_INVALID");
  }
  const authorityMatch = /^https:\/\/([^/?#]+)/u.exec(value);
  if (
    authorityMatch === null ||
    authorityMatch[1].includes("@") ||
    authorityMatch[1].includes(":")
  ) {
    fail("GITHUB_ARTIFACT_REDIRECT_URL_INVALID");
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    fail("GITHUB_ARTIFACT_REDIRECT_URL_INVALID");
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    parsed.protocol !== "https:" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.port !== "" ||
    parsed.hash !== "" ||
    hostname !== parsed.hostname ||
    isIP(hostname) !== 0
  ) {
    fail("GITHUB_ARTIFACT_REDIRECT_URL_INVALID");
  }

  const githubArtifactHost = new Set([
    "artifactcache.actions.githubusercontent.com",
    "pipelines.actions.githubusercontent.com",
    "results-receiver.actions.githubusercontent.com",
  ]).has(hostname);
  const azureArtifactHost =
    /^productionresultssa[0-9]{1,5}\.blob\.core\.windows\.net$/u.test(hostname);
  if (!githubArtifactHost && !azureArtifactHost) {
    fail("GITHUB_ARTIFACT_REDIRECT_HOST_REFUSED");
  }
  if (
    parsed.pathname === "/" ||
    (azureArtifactHost && !parsed.pathname.startsWith("/actions-results/"))
  ) {
    fail("GITHUB_ARTIFACT_REDIRECT_PATH_INVALID");
  }
  return parsed;
}

function validateArtifactArchiveResponse(
  response,
  expectedUrl,
  expectedBytes,
  operation,
) {
  let status;
  let redirected;
  let responseUrl;
  let getHeader;
  try {
    status = response?.status;
    redirected = response?.redirected;
    responseUrl = response?.url;
    getHeader = response?.headers?.get;
  } catch {
    fail("GITHUB_ARTIFACT_RESPONSE_INVALID", { operation });
  }
  if (!Number.isInteger(status)) {
    fail("GITHUB_ARTIFACT_RESPONSE_INVALID", { operation });
  }
  if (
    redirected !== false ||
    responseUrl !== expectedUrl ||
    (status >= 300 && status <= 399)
  ) {
    fail("GITHUB_ARTIFACT_EXTRA_REDIRECT_REFUSED", { operation, status });
  }
  if (status !== 200) {
    fail("GITHUB_ARTIFACT_HTTP_STATUS", { operation, status });
  }
  if (typeof getHeader !== "function") {
    fail("GITHUB_ARTIFACT_RESPONSE_INVALID", { operation, status });
  }

  let contentLength;
  let contentEncoding;
  try {
    contentLength = getHeader.call(response.headers, "content-length");
    contentEncoding = getHeader.call(response.headers, "content-encoding");
  } catch {
    fail("GITHUB_ARTIFACT_RESPONSE_INVALID", { operation, status });
  }
  if (
    contentLength !== null &&
    (!/^[1-9][0-9]*$/u.test(contentLength) ||
      !Number.isSafeInteger(Number(contentLength)) ||
      Number(contentLength) !== expectedBytes)
  ) {
    fail("GITHUB_ARTIFACT_SIZE_MISMATCH", { operation, status });
  }
  if (contentEncoding !== null && contentEncoding !== "identity") {
    fail("GITHUB_ARTIFACT_CONTENT_ENCODING_REFUSED", { operation, status });
  }
}

async function readBoundedArtifactBody(
  response,
  { awaitTimed, expectedBytes, maxBytes, operation },
) {
  let body;
  let reader;
  try {
    body = response.body;
    if (body === null || typeof body?.getReader !== "function") {
      fail("GITHUB_ARTIFACT_BODY_INVALID", { operation });
    }
    reader = body.getReader();
  } catch (error) {
    if (error instanceof GoPromotionGitHubError) throw error;
    fail("GITHUB_ARTIFACT_BODY_INVALID", { operation });
  }

  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      let result;
      try {
        result = await awaitTimed(Promise.resolve().then(() => reader.read()));
      } catch (error) {
        if (error instanceof GoPromotionGitHubError) throw error;
        fail("GITHUB_ARTIFACT_STREAM_ERROR", { operation });
      }
      let done;
      let value;
      try {
        done = result?.done;
        value = result?.value;
      } catch {
        fail("GITHUB_ARTIFACT_STREAM_INVALID", { operation });
      }
      if (done === true) {
        if (value !== undefined) {
          fail("GITHUB_ARTIFACT_STREAM_INVALID", { operation });
        }
        break;
      }
      if (done !== false || !(value instanceof Uint8Array)) {
        fail("GITHUB_ARTIFACT_STREAM_INVALID", { operation });
      }
      const nextTotal = total + value.byteLength;
      if (!Number.isSafeInteger(nextTotal) || nextTotal > maxBytes) {
        fail("GITHUB_ARTIFACT_SIZE_LIMIT", { operation });
      }
      if (nextTotal > expectedBytes) {
        fail("GITHUB_ARTIFACT_SIZE_MISMATCH", { operation });
      }
      chunks.push(Buffer.from(value));
      total = nextTotal;
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // The AbortController in the caller closes a hostile or stalled body.
    }
  }
  if (total !== expectedBytes) {
    fail("GITHUB_ARTIFACT_SIZE_MISMATCH", { operation });
  }
  return Buffer.concat(chunks, total);
}

/**
 * Validates the canonical, self-describing document inside a required CI or
 * security artifact. Legacy ZIPs without this document are deliberately not
 * grandfathered: GitHub metadata proves which run uploaded bytes, but it does
 * not prove what those bytes claim about the candidate or the test result.
 */
function verifyWorkflowArtifactContents(parsed, expected) {
  const identity = requireWorkflowArtifactIdentity(expected);
  if (!(parsed?.files instanceof Map) || !(parsed?.fileSha256 instanceof Map)) {
    fail("GITHUB_WORKFLOW_ARTIFACT_ZIP_PROOF_INVALID");
  }
  const contract = workflowArtifactContract(identity);
  if (contract.artifactType === "zap-baseline-raw") {
    return verifyRawZapArtifactContents(parsed, identity);
  }
  const manifestBytes = parsed.files.get(GO_ARTIFACT_MANIFEST_PATH);
  if (!Buffer.isBuffer(manifestBytes) || manifestBytes.length < 2) {
    fail("GITHUB_WORKFLOW_ARTIFACT_MANIFEST_MISSING");
  }
  const document = parseArtifactJson(
    manifestBytes,
    "GITHUB_WORKFLOW_ARTIFACT_MANIFEST_JSON_INVALID",
  );
  if (`${canonicalJson(document)}\n` !== decodeUtf8(manifestBytes)) {
    fail("GITHUB_WORKFLOW_ARTIFACT_MANIFEST_NOT_CANONICAL");
  }
  assertExactObjectKeys(
    document,
    [
      "artifactName",
      "candidateSha",
      "claims",
      "files",
      "kind",
      "runAttempt",
      "runId",
      "schemaVersion",
      "status",
      "workflowPath",
    ],
    "GITHUB_WORKFLOW_ARTIFACT_MANIFEST_SCHEMA_INVALID",
  );
  if (
    document.schemaVersion !== GO_ARTIFACT_SCHEMA_VERSION ||
    document.status !== "PASS" ||
    document.artifactName !== identity.name ||
    document.candidateSha !== identity.candidateSha ||
    document.kind !== identity.kind ||
    document.runId !== identity.runId ||
    document.runAttempt !== identity.runAttempt ||
    document.workflowPath !== identity.workflowPath
  ) {
    fail("GITHUB_WORKFLOW_ARTIFACT_MANIFEST_IDENTITY_MISMATCH");
  }

  const actualFiles = [...parsed.files.entries()]
    .filter(([path]) => path !== GO_ARTIFACT_MANIFEST_PATH)
    .map(([path, bytes]) => {
      if (!Buffer.isBuffer(bytes) || bytes.length < 1) {
        fail("GITHUB_WORKFLOW_ARTIFACT_EMPTY_FILE");
      }
      const digest = parsed.fileSha256.get(path);
      if (!RAW_SHA256.test(digest ?? "")) {
        fail("GITHUB_WORKFLOW_ARTIFACT_FILE_DIGEST_INVALID");
      }
      return {
        path,
        sha256: `sha256:${digest}`,
        sizeInBytes: bytes.length,
      };
    })
    .sort((left, right) => left.path.localeCompare(right.path));
  if (actualFiles.length < 1) {
    fail("GITHUB_WORKFLOW_ARTIFACT_PAYLOAD_EMPTY");
  }
  validateDeclaredArtifactFiles(document.files, actualFiles);

  validateWorkflowArtifactClaims(
    document.claims,
    contract,
    identity,
    actualFiles,
    parsed.files,
  );
  const reportSha256 =
    contract.artifactType === "zap-baseline"
      ? `sha256:${parsed.fileSha256.get("report_json.json")}`
      : undefined;
  return deepFreeze({
    artifactName: identity.name,
    artifactType: contract.artifactType,
    candidateSha: identity.candidateSha,
    claims: document.claims,
    claimsSha256: canonicalSha256(document.claims),
    fileCount: actualFiles.length,
    filesSha256: canonicalSha256(actualFiles),
    kind: identity.kind,
    manifestPath: GO_ARTIFACT_MANIFEST_PATH,
    manifestSha256: `sha256:${parsed.fileSha256.get(
      GO_ARTIFACT_MANIFEST_PATH,
    )}`,
    ...(reportSha256 === undefined ? {} : { reportSha256 }),
    result: "VERIFIED",
    runAttempt: identity.runAttempt,
    runId: identity.runId,
    schemaVersion: GO_ARTIFACT_SCHEMA_VERSION,
    workflowPath: identity.workflowPath,
  });
}

export function verifyWorkflowArtifactArchive(archive, expected) {
  const identity = requireWorkflowArtifactIdentity(expected);
  const contract = workflowArtifactContract(identity);
  const rawZap = contract.artifactType === "zap-baseline-raw";
  const zapArtifact = rawZap || contract.artifactType === "zap-baseline";
  if (
    !plainObject(archive) ||
    archive.result !== "REOPENED" ||
    !Array.isArray(archive.manifest) ||
    archive.manifest.length < 2 ||
    !plainObject(archive.workflowArtifact)
  ) {
    fail("GITHUB_WORKFLOW_ARTIFACT_ARCHIVE_INVALID");
  }
  const proof = archive.workflowArtifact;
  if (
    proof.result !== "VERIFIED" ||
    proof.schemaVersion !== GO_ARTIFACT_SCHEMA_VERSION ||
    proof.manifestPath !== (rawZap ? null : GO_ARTIFACT_MANIFEST_PATH) ||
    proof.artifactType !== contract.artifactType ||
    proof.artifactName !== identity.name ||
    proof.candidateSha !== identity.candidateSha ||
    proof.kind !== identity.kind ||
    proof.runId !== identity.runId ||
    proof.runAttempt !== identity.runAttempt ||
    proof.workflowPath !== identity.workflowPath ||
    !Number.isSafeInteger(proof.fileCount) ||
    proof.fileCount < 1 ||
    !SHA256_DIGEST.test(proof.filesSha256 ?? "") ||
    !SHA256_DIGEST.test(proof.claimsSha256 ?? "") ||
    (rawZap
      ? proof.manifestSha256 !== null
      : !SHA256_DIGEST.test(proof.manifestSha256 ?? "")) ||
    (zapArtifact && !SHA256_DIGEST.test(proof.reportSha256 ?? ""))
  ) {
    fail("GITHUB_WORKFLOW_ARTIFACT_PROOF_MISMATCH");
  }
  const manifestEntry = archive.manifest.find(
    (entry) => entry?.path === GO_ARTIFACT_MANIFEST_PATH,
  );
  const payloadEntries = archive.manifest
    .filter((entry) => rawZap || entry?.path !== GO_ARTIFACT_MANIFEST_PATH)
    .sort((left, right) => left.path.localeCompare(right.path));
  const reportEntry = payloadEntries.find(
    (entry) => entry?.path === "report_json.json",
  );
  if (
    (rawZap
      ? manifestEntry !== undefined
      : !plainObject(manifestEntry) ||
        manifestEntry.sha256 !== proof.manifestSha256) ||
    payloadEntries.length !== proof.fileCount ||
    canonicalSha256(payloadEntries) !== proof.filesSha256 ||
    canonicalSha256(proof.claims) !== proof.claimsSha256 ||
    (zapArtifact && reportEntry?.sha256 !== proof.reportSha256)
  ) {
    fail("GITHUB_WORKFLOW_ARTIFACT_PROOF_MANIFEST_MISMATCH");
  }
  return deepFreeze(archive);
}

export function createWorkflowArtifactManifest({
  claims,
  expected,
  files,
} = {}) {
  const identity = requireWorkflowArtifactIdentity(expected);
  if (!(files instanceof Map) || files.has(GO_ARTIFACT_MANIFEST_PATH)) {
    fail("GITHUB_WORKFLOW_ARTIFACT_BUILDER_FILES_INVALID");
  }
  const payload = new Map();
  for (const [path, declaredBytes] of files) {
    if (typeof path !== "string" || !Buffer.isBuffer(declaredBytes)) {
      fail("GITHUB_WORKFLOW_ARTIFACT_BUILDER_FILES_INVALID");
    }
    payload.set(path, Buffer.from(declaredBytes));
  }
  const descriptors = [...payload.entries()]
    .map(([path, bytes]) => {
      if (bytes.length < 1) fail("GITHUB_WORKFLOW_ARTIFACT_EMPTY_FILE");
      return {
        path,
        sha256: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
        sizeInBytes: bytes.length,
      };
    })
    .sort((left, right) => left.path.localeCompare(right.path));
  if (descriptors.length < 1) fail("GITHUB_WORKFLOW_ARTIFACT_PAYLOAD_EMPTY");
  let normalizedClaims;
  try {
    normalizedClaims = parseStrictJson(canonicalJson(claims));
  } catch {
    fail("GITHUB_WORKFLOW_ARTIFACT_BUILDER_CLAIMS_INVALID");
  }
  const contract = workflowArtifactContract(identity);
  validateWorkflowArtifactClaims(
    normalizedClaims,
    contract,
    identity,
    descriptors,
    payload,
  );
  const document = {
    artifactName: identity.name,
    candidateSha: identity.candidateSha,
    claims: normalizedClaims,
    files: descriptors,
    kind: identity.kind,
    runAttempt: identity.runAttempt,
    runId: identity.runId,
    schemaVersion: GO_ARTIFACT_SCHEMA_VERSION,
    status: "PASS",
    workflowPath: identity.workflowPath,
  };
  return deepFreeze({
    document,
    text: `${canonicalJson(document)}\n`,
  });
}

function requireWorkflowArtifactIdentity(value) {
  assertExactObjectKeys(
    value,
    ["candidateSha", "kind", "name", "runAttempt", "runId", "workflowPath"],
    "GITHUB_WORKFLOW_ARTIFACT_EXPECTATION_INVALID",
  );
  if (
    !FULL_SHA.test(value.candidateSha ?? "") ||
    !["ci", "security"].includes(value.kind) ||
    typeof value.name !== "string" ||
    value.name.length < 1 ||
    value.name.length > 255 ||
    !Number.isSafeInteger(value.runId) ||
    value.runId < 1 ||
    !Number.isSafeInteger(value.runAttempt) ||
    value.runAttempt < 1 ||
    !WORKFLOW_PATH.test(value.workflowPath ?? "")
  ) {
    fail("GITHUB_WORKFLOW_ARTIFACT_EXPECTATION_INVALID");
  }
  return value;
}

function workflowArtifactContract(identity) {
  const suffix = `${identity.runId}-${identity.runAttempt}`;
  if (
    identity.kind === "ci" &&
    identity.workflowPath === ".github/workflows/ci.yml"
  ) {
    if (identity.name === `web-browser-dist-${suffix}`) {
      return { artifactType: "web-dist" };
    }
    const shard = new RegExp(
      `^web-browser-quality-evidence-(light|dark)-([1-4])-${suffix}$`,
      "u",
    ).exec(identity.name);
    if (shard) {
      return {
        artifactType: "browser-quality-shard",
        shardIndex: Number(shard[2]),
        theme: shard[1],
      };
    }
    if (identity.name === `web-browser-quality-final-${suffix}`) {
      return { artifactType: "browser-quality-aggregate" };
    }
  }
  if (
    identity.kind === "security" &&
    identity.workflowPath === ".github/workflows/security.yml"
  ) {
    if (identity.name === `restaurant-os-sbom-${suffix}.spdx.json`) {
      return { artifactType: "spdx-sbom" };
    }
    if (identity.name === `restaurant-os-zap-baseline-${suffix}`) {
      return { artifactType: "zap-baseline" };
    }
    if (identity.name === `restaurant-os-zap-raw-${suffix}`) {
      return { artifactType: "zap-baseline-raw" };
    }
  }
  fail("GITHUB_WORKFLOW_ARTIFACT_NAME_NOT_CANONICAL");
}

function validateDeclaredArtifactFiles(declared, actual) {
  if (!Array.isArray(declared) || declared.length !== actual.length) {
    fail("GITHUB_WORKFLOW_ARTIFACT_FILE_MANIFEST_MISMATCH");
  }
  for (const entry of declared) {
    assertExactObjectKeys(
      entry,
      ["path", "sha256", "sizeInBytes"],
      "GITHUB_WORKFLOW_ARTIFACT_FILE_MANIFEST_INVALID",
    );
    if (
      typeof entry.path !== "string" ||
      !SHA256_DIGEST.test(entry.sha256 ?? "") ||
      !Number.isSafeInteger(entry.sizeInBytes) ||
      entry.sizeInBytes < 1
    ) {
      fail("GITHUB_WORKFLOW_ARTIFACT_FILE_MANIFEST_INVALID");
    }
  }
  if (canonicalJson(declared) !== canonicalJson(actual)) {
    fail("GITHUB_WORKFLOW_ARTIFACT_FILE_MANIFEST_MISMATCH");
  }
}

function validateWorkflowArtifactClaims(
  claims,
  contract,
  identity,
  files,
  fileBytes,
) {
  switch (contract.artifactType) {
    case "web-dist":
      validateWebDistArtifact(claims, identity, files, fileBytes);
      return;
    case "browser-quality-shard":
      validateBrowserShardArtifact(
        claims,
        identity,
        contract,
        files,
        fileBytes,
      );
      return;
    case "browser-quality-aggregate":
      validateBrowserAggregateArtifact(claims, identity, files, fileBytes);
      return;
    case "spdx-sbom":
      validateSpdxArtifact(claims, identity, files, fileBytes);
      return;
    case "zap-baseline":
      validateZapArtifact(claims, identity, files, fileBytes);
      return;
    default:
      fail("GITHUB_WORKFLOW_ARTIFACT_TYPE_INVALID");
  }
}

function validateWebDistArtifact(claims, identity, files, fileBytes) {
  assertExactObjectKeys(
    claims,
    ["artifactType", "entrypoint", "fileCount", "sourceSha", "versionPath"],
    "GITHUB_WEB_DIST_CLAIMS_INVALID",
  );
  if (
    claims.artifactType !== "web-dist" ||
    claims.entrypoint !== "index.html" ||
    claims.versionPath !== "version.json" ||
    claims.sourceSha !== identity.candidateSha ||
    claims.fileCount !== files.length
  ) {
    fail("GITHUB_WEB_DIST_CLAIMS_MISMATCH");
  }
  const allowed =
    /^(?:index\.html|version\.json|manifest\.webmanifest|registerSW\.js|sw\.js|push-sw\.js|theme-boot\.js|robots\.txt|favicon\.(?:ico|svg)|workbox-[A-Za-z0-9._-]+\.js|(?:assets|icons)\/[A-Za-z0-9][A-Za-z0-9._\/-]*\.(?:avif|css|ico|js|json|map|png|svg|webp|woff|woff2))$/u;
  if (files.some((entry) => !allowed.test(entry.path))) {
    fail("GITHUB_WEB_DIST_PATH_NOT_ALLOWED");
  }
  const indexBytes = fileBytes.get("index.html");
  const versionBytes = fileBytes.get("version.json");
  if (!Buffer.isBuffer(indexBytes) || !Buffer.isBuffer(versionBytes)) {
    fail("GITHUB_WEB_DIST_REQUIRED_FILE_MISSING");
  }
  const index = decodeUtf8(indexBytes);
  if (
    !/<html[\s>]/iu.test(index) ||
    !index.includes(
      `<meta name="app-commit" content="${identity.candidateSha}" />`,
    )
  ) {
    fail("GITHUB_WEB_DIST_INDEX_IDENTITY_MISMATCH");
  }
  const version = parseArtifactJson(
    versionBytes,
    "GITHUB_WEB_DIST_VERSION_INVALID",
  );
  assertExactObjectKeys(
    version,
    ["builtAt", "commit", "configFingerprint", "service"],
    "GITHUB_WEB_DIST_VERSION_INVALID",
  );
  if (
    version.service !== "restaurant-os-web" ||
    version.commit !== identity.candidateSha ||
    !API_TIMESTAMP.test(version.builtAt ?? "") ||
    !/^sha256:[0-9a-f]{16}$/u.test(version.configFingerprint ?? "")
  ) {
    fail("GITHUB_WEB_DIST_VERSION_IDENTITY_MISMATCH");
  }
}

function validateBrowserShardArtifact(
  claims,
  identity,
  contract,
  files,
  fileBytes,
) {
  assertExactObjectKeys(
    claims,
    [
      "artifactType",
      "caseCount",
      "failedCases",
      "runIdentity",
      "shardIndex",
      "shardTotal",
      "sourceSha",
      "theme",
    ],
    "GITHUB_BROWSER_SHARD_CLAIMS_INVALID",
  );
  const expectedCases =
    Math.floor((WEB_BROWSER_CASES_PER_THEME - contract.shardIndex) / 4) + 1;
  const runIdentity = `${identity.runId}-${identity.runAttempt}-${identity.candidateSha}`;
  if (
    claims.artifactType !== "browser-quality-shard" ||
    claims.caseCount !== expectedCases ||
    claims.failedCases !== 0 ||
    claims.runIdentity !== runIdentity ||
    claims.shardIndex !== contract.shardIndex ||
    claims.shardTotal !== 4 ||
    claims.sourceSha !== identity.candidateSha ||
    claims.theme !== contract.theme
  ) {
    fail("GITHUB_BROWSER_SHARD_CLAIMS_MISMATCH");
  }
  const observed = validateBrowserEvidenceFiles(files, fileBytes, {
    candidateSha: identity.candidateSha,
    runIdentity,
    themes: [contract.theme],
  });
  const expectedShardPath = `${runIdentity}/shards/${contract.theme}/shard-${String(
    contract.shardIndex,
  ).padStart(3, "0")}-of-004.json`;
  if (
    observed.caseDocuments.length !== expectedCases ||
    observed.shardDocuments.length !== 1 ||
    observed.finalDocuments.length !== 0 ||
    observed.shardDocuments[0].path !== expectedShardPath ||
    observed.shardDocuments[0].document.shard?.index !== contract.shardIndex ||
    observed.caseDocuments.some(
      ({ document }) => document.case?.ordinal % 4 !== contract.shardIndex - 1,
    )
  ) {
    fail("GITHUB_BROWSER_SHARD_PAYLOAD_MISMATCH");
  }
  assertShardSummary(
    observed.shardDocuments[0].document,
    observed.caseDocuments,
  );
}

function validateBrowserAggregateArtifact(claims, identity, files, fileBytes) {
  assertExactObjectKeys(
    claims,
    [
      "artifactType",
      "failedCases",
      "runIdentity",
      "sourceSha",
      "themes",
      "totalCases",
    ],
    "GITHUB_BROWSER_AGGREGATE_CLAIMS_INVALID",
  );
  const runIdentity = `${identity.runId}-${identity.runAttempt}-${identity.candidateSha}`;
  if (
    claims.artifactType !== "browser-quality-aggregate" ||
    claims.failedCases !== 0 ||
    claims.runIdentity !== runIdentity ||
    claims.sourceSha !== identity.candidateSha ||
    claims.totalCases !== WEB_BROWSER_TOTAL_CASES ||
    canonicalJson(claims.themes) !== canonicalJson(["dark", "light"])
  ) {
    fail("GITHUB_BROWSER_AGGREGATE_CLAIMS_MISMATCH");
  }
  const observed = validateBrowserEvidenceFiles(files, fileBytes, {
    candidateSha: identity.candidateSha,
    runIdentity,
    themes: ["light", "dark"],
  });
  if (
    observed.caseDocuments.length !== WEB_BROWSER_TOTAL_CASES ||
    observed.shardDocuments.length !== 8 ||
    observed.finalDocuments.length !== 1 ||
    observed.finalDocuments[0].path !== `${runIdentity}/final.json`
  ) {
    fail("GITHUB_BROWSER_AGGREGATE_PAYLOAD_MISMATCH");
  }
  for (const theme of ["light", "dark"]) {
    const themeCases = observed.caseDocuments.filter(
      ({ document }) => document.theme === theme,
    );
    if (
      themeCases.length !== WEB_BROWSER_CASES_PER_THEME ||
      new Set(themeCases.map(({ document }) => document.case.ordinal)).size !==
        WEB_BROWSER_CASES_PER_THEME
    ) {
      fail("GITHUB_BROWSER_AGGREGATE_CASE_MATRIX_INVALID");
    }
    for (let shardIndex = 1; shardIndex <= 4; shardIndex += 1) {
      const shard = observed.shardDocuments.find(
        ({ document }) =>
          document.theme === theme && document.shard?.index === shardIndex,
      );
      if (!shard) fail("GITHUB_BROWSER_AGGREGATE_SHARD_MISSING");
      assertShardSummary(
        shard.document,
        themeCases.filter(
          ({ document }) => document.case.ordinal % 4 === shardIndex - 1,
        ),
      );
    }
  }
  const final = observed.finalDocuments[0].document;
  if (
    final.gate !== "web-browser-quality" ||
    final.mode !== "aggregated-evidence" ||
    final.status !== "passed" ||
    final.runId !== runIdentity ||
    final.casesPerTheme !== WEB_BROWSER_CASES_PER_THEME ||
    final.totalCases !== WEB_BROWSER_TOTAL_CASES ||
    final.fingerprints?.sourceSha !== identity.candidateSha ||
    !plainObject(final.themes) ||
    !plainObject(final.themes.light) ||
    !plainObject(final.themes.dark)
  ) {
    fail("GITHUB_BROWSER_AGGREGATE_FINAL_INVALID");
  }
}

function validateBrowserEvidenceFiles(files, fileBytes, options) {
  const caseDocuments = [];
  const shardDocuments = [];
  const finalDocuments = [];
  const seenCaseIds = new Set();
  const allowedTheme = options.themes.join("|");
  const casePath = new RegExp(
    `^${options.runIdentity}/cases/(?:${allowedTheme})/case-[0-9]{3}-[0-9a-f]{12}\\.json$`,
    "u",
  );
  const shardPath = new RegExp(
    `^${options.runIdentity}/shards/(?:${allowedTheme})/shard-00[1-4]-of-004\\.json$`,
    "u",
  );
  for (const entry of files) {
    const document = parseArtifactJson(
      fileBytes.get(entry.path),
      "GITHUB_BROWSER_EVIDENCE_JSON_INVALID",
    );
    if (casePath.test(entry.path)) {
      if (
        !plainObject(document) ||
        document.version !== 1 ||
        document.kind !== "web-browser-quality-case" ||
        document.runId !== options.runIdentity ||
        !options.themes.includes(document.theme) ||
        document.shard?.total !== 4 ||
        !Number.isSafeInteger(document.shard?.index) ||
        document.shard.index < 1 ||
        document.shard.index > 4 ||
        document.status !== "passed" ||
        document.error !== null ||
        document.fingerprints?.sourceSha !== options.candidateSha ||
        !plainObject(document.case) ||
        typeof document.case.id !== "string" ||
        document.case.id.length < 1 ||
        !Number.isSafeInteger(document.case.ordinal) ||
        document.case.ordinal < 0 ||
        document.case.ordinal >= WEB_BROWSER_CASES_PER_THEME ||
        document.case.ordinal % 4 !== document.shard.index - 1 ||
        seenCaseIds.has(`${document.theme}:${document.case.id}`)
      ) {
        fail("GITHUB_BROWSER_CASE_DOCUMENT_INVALID");
      }
      const caseOrdinal = String(document.case.ordinal + 1).padStart(3, "0");
      const caseIdentity = createHash("sha256")
        .update(document.case.id, "utf8")
        .digest("hex")
        .slice(0, 12);
      if (
        entry.path !==
        `${options.runIdentity}/cases/${document.theme}/case-${caseOrdinal}-${caseIdentity}.json`
      ) {
        fail("GITHUB_BROWSER_CASE_PATH_IDENTITY_MISMATCH");
      }
      seenCaseIds.add(`${document.theme}:${document.case.id}`);
      caseDocuments.push({ document, path: entry.path });
    } else if (shardPath.test(entry.path)) {
      if (
        !plainObject(document) ||
        document.version !== 1 ||
        document.kind !== "web-browser-quality-shard" ||
        document.runId !== options.runIdentity ||
        !options.themes.includes(document.theme) ||
        document.shard?.total !== 4 ||
        !Number.isSafeInteger(document.shard?.index) ||
        document.status !== "passed" ||
        document.fingerprints?.sourceSha !== options.candidateSha ||
        !Array.isArray(document.caseIds) ||
        !Number.isSafeInteger(document.cases) ||
        !Array.isArray(document.failedCases) ||
        document.failedCases.length !== 0
      ) {
        fail("GITHUB_BROWSER_SHARD_DOCUMENT_INVALID");
      }
      if (
        entry.path !==
        `${options.runIdentity}/shards/${document.theme}/shard-${String(
          document.shard.index,
        ).padStart(3, "0")}-of-004.json`
      ) {
        fail("GITHUB_BROWSER_SHARD_PATH_IDENTITY_MISMATCH");
      }
      shardDocuments.push({ document, path: entry.path });
    } else if (entry.path === `${options.runIdentity}/final.json`) {
      finalDocuments.push({ document, path: entry.path });
    } else {
      fail("GITHUB_BROWSER_EVIDENCE_PATH_NOT_ALLOWED");
    }
  }
  return { caseDocuments, finalDocuments, shardDocuments };
}

function assertShardSummary(shard, cases) {
  const ids = cases.map(({ document }) => document.case.id);
  if (
    shard.cases !== ids.length ||
    canonicalJson(shard.caseIds) !== canonicalJson(ids)
  ) {
    fail("GITHUB_BROWSER_SHARD_SUMMARY_MISMATCH");
  }
}

function validateSpdxArtifact(claims, identity, files, fileBytes) {
  assertExactObjectKeys(
    claims,
    [
      "artifactType",
      "documentPath",
      "packageCount",
      "sourceSha",
      "spdxVersion",
    ],
    "GITHUB_SBOM_CLAIMS_INVALID",
  );
  if (
    claims.artifactType !== "spdx-sbom" ||
    claims.sourceSha !== identity.candidateSha ||
    claims.spdxVersion !== "SPDX-2.3" ||
    typeof claims.documentPath !== "string" ||
    !Number.isSafeInteger(claims.packageCount) ||
    claims.packageCount < 1 ||
    files.length !== 1 ||
    files[0].path !== claims.documentPath ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*\.spdx\.json$/u.test(claims.documentPath)
  ) {
    fail("GITHUB_SBOM_CLAIMS_MISMATCH");
  }
  const spdx = parseArtifactJson(
    fileBytes.get(claims.documentPath),
    "GITHUB_SBOM_DOCUMENT_INVALID",
  );
  if (
    !plainObject(spdx) ||
    spdx.spdxVersion !== "SPDX-2.3" ||
    spdx.dataLicense !== "CC0-1.0" ||
    spdx.SPDXID !== "SPDXRef-DOCUMENT" ||
    typeof spdx.documentNamespace !== "string" ||
    !Array.isArray(spdx.packages) ||
    spdx.packages.length !== claims.packageCount ||
    !plainObject(spdx.creationInfo) ||
    !Array.isArray(spdx.creationInfo.creators) ||
    spdx.creationInfo.creators.length < 1
  ) {
    fail("GITHUB_SBOM_DOCUMENT_INVALID");
  }
}

function verifyRawZapArtifactContents(parsed, identity) {
  const expectedPaths = [
    "report_html.html",
    "report_json.json",
    "report_md.md",
  ];
  const actualPaths = [...parsed.files.keys()].sort((left, right) =>
    left.localeCompare(right),
  );
  if (canonicalJson(actualPaths) !== canonicalJson(expectedPaths)) {
    fail("GITHUB_ZAP_RAW_FILES_MISMATCH");
  }
  const files = actualPaths.map((path) => {
    const bytes = parsed.files.get(path);
    const digest = parsed.fileSha256.get(path);
    if (
      !Buffer.isBuffer(bytes) ||
      bytes.length < 1 ||
      !RAW_SHA256.test(digest ?? "")
    ) {
      fail("GITHUB_ZAP_RAW_FILE_INVALID");
    }
    return {
      path,
      sha256: `sha256:${digest}`,
      sizeInBytes: bytes.length,
    };
  });
  const { alerts, risks } = summarizeZapReport(
    parsed.files.get("report_json.json"),
  );
  if (risks.high !== 0 || risks.critical !== 0) {
    fail("GITHUB_ZAP_REPORT_BLOCKING_ALERT");
  }
  const reportSha256 = `sha256:${parsed.fileSha256.get("report_json.json")}`;
  const claims = {
    alertCount: alerts.length,
    artifactType: "zap-baseline-raw",
    criticalAlerts: risks.critical,
    highAlerts: risks.high,
    reportPath: "report_json.json",
    sourceSha: identity.candidateSha,
    target: ZAP_PRODUCTION_TARGET,
  };
  return deepFreeze({
    artifactName: identity.name,
    artifactType: "zap-baseline-raw",
    candidateSha: identity.candidateSha,
    claims,
    claimsSha256: canonicalSha256(claims),
    fileCount: files.length,
    filesSha256: canonicalSha256(files),
    kind: identity.kind,
    manifestPath: null,
    manifestSha256: null,
    reportSha256,
    result: "VERIFIED",
    runAttempt: identity.runAttempt,
    runId: identity.runId,
    schemaVersion: GO_ARTIFACT_SCHEMA_VERSION,
    workflowPath: identity.workflowPath,
  });
}

function validateZapArtifact(claims, identity, files, fileBytes) {
  assertExactObjectKeys(
    claims,
    [
      "alertCount",
      "artifactType",
      "criticalAlerts",
      "highAlerts",
      "reportPath",
      "sourceSha",
      "target",
    ],
    "GITHUB_ZAP_CLAIMS_INVALID",
  );
  const allowedPaths = new Set([
    "report_html.html",
    "report_json.json",
    "report_md.md",
  ]);
  if (
    claims.artifactType !== "zap-baseline" ||
    claims.sourceSha !== identity.candidateSha ||
    claims.reportPath !== "report_json.json" ||
    claims.target !== ZAP_PRODUCTION_TARGET ||
    claims.criticalAlerts !== 0 ||
    claims.highAlerts !== 0 ||
    !Number.isSafeInteger(claims.alertCount) ||
    claims.alertCount < 0 ||
    files.some((entry) => !allowedPaths.has(entry.path)) ||
    !files.some((entry) => entry.path === claims.reportPath)
  ) {
    fail("GITHUB_ZAP_CLAIMS_MISMATCH");
  }
  const { alerts, risks } = summarizeZapReport(
    fileBytes.get(claims.reportPath),
  );
  if (
    alerts.length !== claims.alertCount ||
    risks.high !== claims.highAlerts ||
    risks.critical !== claims.criticalAlerts
  ) {
    fail("GITHUB_ZAP_REPORT_COUNTS_MISMATCH");
  }
}

function summarizeZapReport(reportBytes) {
  const report = parseArtifactJson(reportBytes, "GITHUB_ZAP_REPORT_INVALID");
  if (
    !plainObject(report) ||
    !Array.isArray(report.site) ||
    report.site.length < 1
  ) {
    fail("GITHUB_ZAP_REPORT_INVALID");
  }
  const sites = report.site;
  if (
    sites.some(
      (site) =>
        !plainObject(site) ||
        String(site["@name"] ?? "").replace(/\/$/u, "") !==
          ZAP_PRODUCTION_TARGET ||
        !Array.isArray(site.alerts),
    )
  ) {
    fail("GITHUB_ZAP_REPORT_TARGET_MISMATCH");
  }
  const alerts = sites.flatMap((site) => site.alerts);
  let risks;
  try {
    risks = summarizeZapAlertRisks(alerts);
  } catch {
    fail("GITHUB_ZAP_REPORT_RISK_INVALID");
  }
  return { alerts, risks };
}

function parseArtifactJson(bytes, code) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 2) fail(code);
  try {
    const value = parseStrictJson(decodeUtf8(bytes));
    if (!plainObject(value)) fail(code);
    return value;
  } catch (error) {
    if (error instanceof GoPromotionGitHubError) throw error;
    fail(code);
  }
}

function decodeUtf8(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    fail("GITHUB_WORKFLOW_ARTIFACT_UTF8_INVALID");
  }
}

function assertExactObjectKeys(value, keys, code) {
  if (
    !plainObject(value) ||
    canonicalJson(Object.keys(value).sort()) !== canonicalJson([...keys].sort())
  ) {
    fail(code);
  }
}

/** Prova que o environment aceita somente a tag/SHA confiável do verificador. */
export function assertProtectedEnvironment(
  proof,
  { expectedName, expectedVerifierRef, expectedVerifierSha } = {},
) {
  if (!plainObject(proof)) fail("GITHUB_ENVIRONMENT_PROOF_INVALID");
  const env = proof.environment;
  if (!plainObject(env)) fail("GITHUB_ENVIRONMENT_INVALID");
  const name = requireExactString(
    expectedName,
    "GITHUB_EXPECTED_ENVIRONMENT_INVALID",
  );
  const verifierRef = requireTrustedVerifierRef(expectedVerifierRef);
  if (!FULL_SHA.test(expectedVerifierSha ?? "")) {
    fail("GITHUB_EXPECTED_VERIFIER_SHA_INVALID");
  }
  const verifierTag = verifierRef.slice("refs/tags/".length);
  if (env.name !== name) fail("GITHUB_ENVIRONMENT_NAME_MISMATCH");
  if (env.can_admins_bypass !== false) {
    fail("GITHUB_ENVIRONMENT_ADMIN_BYPASS_PRESENT");
  }
  if (!Array.isArray(env.protection_rules) || env.protection_rules.length < 1) {
    fail("GITHUB_ENVIRONMENT_UNPROTECTED");
  }
  const protectionRuleTypes = env.protection_rules.map((rule) => {
    if (!plainObject(rule)) fail("GITHUB_ENVIRONMENT_RULE_INVALID");
    return requireExactString(rule.type, "GITHUB_ENVIRONMENT_RULE_INVALID");
  });
  const reviewerRules = env.protection_rules.filter(
    (rule) => rule.type === "required_reviewers",
  );
  if (reviewerRules.length === 0) {
    fail("GITHUB_ENVIRONMENT_REVIEWERS_MISSING");
  }
  if (reviewerRules.length !== 1) {
    fail("GITHUB_ENVIRONMENT_REVIEWER_RULE_COUNT_INVALID");
  }
  const reviewerRule = reviewerRules[0];
  if (reviewerRule.prevent_self_review !== true) {
    fail("GITHUB_ENVIRONMENT_SELF_REVIEW_ALLOWED");
  }
  if (
    !Array.isArray(reviewerRule.reviewers) ||
    reviewerRule.reviewers.length < 1 ||
    reviewerRule.reviewers.length > 6
  ) {
    fail("GITHUB_ENVIRONMENT_REVIEWERS_INVALID");
  }
  const reviewers = reviewerRule.reviewers.map((reviewer) => {
    if (!plainObject(reviewer)) fail("GITHUB_ENVIRONMENT_REVIEWER_INVALID");
    const type = requireExactString(
      reviewer.type,
      "GITHUB_ENVIRONMENT_REVIEWER_TYPE_INVALID",
    );
    if (!["User", "Team"].includes(type)) {
      fail("GITHUB_ENVIRONMENT_REVIEWER_TYPE_INVALID");
    }
    return {
      id: requireEvidenceIdentifier(
        reviewer.id,
        "GITHUB_ENVIRONMENT_REVIEWER_ID_INVALID",
      ),
      identity: requireExactString(
        reviewer.identity,
        "GITHUB_ENVIRONMENT_REVIEWER_IDENTITY_INVALID",
      ),
      type,
    };
  });
  const policy = env.deployment_branch_policy;
  if (
    !plainObject(policy) ||
    policy.protected_branches !== false ||
    policy.custom_branch_policies !== true
  ) {
    fail("GITHUB_ENVIRONMENT_BRANCH_POLICY_NOT_EXCLUSIVE");
  }

  const deploymentPolicies = proof.deploymentBranchPolicies;
  if (!Array.isArray(deploymentPolicies)) {
    fail("GITHUB_ENVIRONMENT_DEPLOYMENT_POLICIES_INVALID");
  }
  if (deploymentPolicies.length !== 1) {
    fail("GITHUB_ENVIRONMENT_DEPLOYMENT_POLICY_COUNT_INVALID");
  }
  const deploymentPolicy = deploymentPolicies[0];
  if (
    !plainObject(deploymentPolicy) ||
    deploymentPolicy.type !== "tag" ||
    deploymentPolicy.name !== verifierTag
  ) {
    fail("GITHUB_ENVIRONMENT_DEPLOYMENT_POLICY_NOT_EXACT_VERIFIER_TAG");
  }

  const resolvedVerifier = proof.trustedVerifierRef;
  if (
    !plainObject(resolvedVerifier) ||
    resolvedVerifier.ref !== verifierRef ||
    resolvedVerifier.object?.type !== "commit" ||
    resolvedVerifier.object?.sha !== expectedVerifierSha
  ) {
    fail("GITHUB_ENVIRONMENT_VERIFIER_REF_MISMATCH");
  }

  return deepFreeze({
    canAdminsBypass: false,
    name,
    protectionRuleTypes: [...protectionRuleTypes].sort(),
    requiredReviewers: {
      preventSelfReview: true,
      reviewers,
    },
    deploymentPolicy: {
      protectedBranches: false,
      customBranchPolicies: true,
      type: "tag",
      name: verifierTag,
      ref: verifierRef,
      sha: expectedVerifierSha,
    },
  });
}

/** Prova autenticada de que main exige PR e checks e não aceita rewrite/delete. */
export function assertProtectedMain(proof, { expectedBranch = "main" } = {}) {
  if (
    !plainObject(proof) ||
    !Array.isArray(proof.rules) ||
    !Array.isArray(proof.rulesets) ||
    expectedBranch !== "main"
  ) {
    fail("GITHUB_MAIN_PROTECTION_PROOF_INVALID");
  }
  const ruleRulesetIds = new Set(
    proof.rules.map((rule) => String(rule?.ruleset_id ?? "")),
  );
  if (ruleRulesetIds.has("") || ruleRulesetIds.size < 1) {
    fail("GITHUB_MAIN_RULESET_BINDING_INVALID");
  }
  const observedRulesetIds = new Set();
  for (const ruleset of proof.rulesets) {
    if (!plainObject(ruleset)) fail("GITHUB_MAIN_RULESET_INVALID");
    const id = String(ruleset.id ?? "");
    if (id.length === 0 || observedRulesetIds.has(id)) {
      fail("GITHUB_MAIN_RULESET_BINDING_INVALID");
    }
    observedRulesetIds.add(id);
    if (ruleset.target !== "branch") fail("GITHUB_MAIN_RULESET_TARGET_INVALID");
    if (ruleset.enforcement !== "active") {
      fail("GITHUB_MAIN_RULESET_NOT_ACTIVE");
    }
    if (!Array.isArray(ruleset.bypass_actors)) {
      fail("GITHUB_MAIN_RULESET_BYPASS_INVALID");
    }
    if (ruleset.bypass_actors.length !== 0) {
      fail("GITHUB_MAIN_RULESET_BYPASS_PRESENT");
    }
  }
  if (
    observedRulesetIds.size !== ruleRulesetIds.size ||
    [...ruleRulesetIds].some((id) => !observedRulesetIds.has(id))
  ) {
    fail("GITHUB_MAIN_RULESET_BINDING_INVALID");
  }

  const pullRequestRules = proof.rules.filter(
    (rule) => rule.type === "pull_request",
  );
  const pullRequestRule = pullRequestRules.find(
    (rule) =>
      Number.isSafeInteger(rule.parameters?.required_approving_review_count) &&
      rule.parameters.required_approving_review_count >= 1,
  );
  if (!pullRequestRule) {
    fail("GITHUB_MAIN_PULL_REQUEST_REVIEWS_MISSING");
  }
  const statusRules = proof.rules.filter(
    (rule) =>
      rule.type === "required_status_checks" &&
      rule.parameters?.strict_required_status_checks_policy === true,
  );
  if (statusRules.length < 1) {
    fail("GITHUB_MAIN_STATUS_CHECKS_MISSING");
  }
  if (
    statusRules.some(
      (rule) => !Array.isArray(rule.parameters?.required_status_checks),
    )
  ) {
    fail("GITHUB_MAIN_STATUS_CHECKS_INVALID");
  }
  const requiredChecks = statusRules
    .flatMap((rule) => rule.parameters.required_status_checks)
    .map((check) => ({
      context: check.context,
      integrationId: check.integration_id,
    }))
    .sort((left, right) =>
      `${left.context}:${left.integrationId}`.localeCompare(
        `${right.context}:${right.integrationId}`,
      ),
    );
  if (
    JSON.stringify(requiredChecks) !==
    JSON.stringify(REQUIRED_MAIN_STATUS_CHECKS)
  ) {
    fail("GITHUB_MAIN_STATUS_CHECKS_NOT_CANONICAL");
  }
  if (!proof.rules.some((rule) => rule.type === "non_fast_forward")) {
    fail("GITHUB_MAIN_FORCE_PUSH_NOT_DISABLED");
  }
  if (!proof.rules.some((rule) => rule.type === "deletion")) {
    fail("GITHUB_MAIN_DELETION_NOT_DISABLED");
  }
  return deepFreeze({
    branch: "main",
    allowDeletions: false,
    allowForcePushes: false,
    requiredApprovingReviewCount:
      pullRequestRule.parameters.required_approving_review_count,
    requiredChecks,
    rules: proof.rules,
    rulesets: proof.rulesets,
    strictStatusChecks: true,
  });
}

export const GO_PROMOTION_REQUIRED_MAIN_STATUS_CHECKS =
  REQUIRED_MAIN_STATUS_CHECKS;

/**
 * Fecha a identidade do run e das duas coleções que a API GitHub mantém em
 * endpoints separados. Nada é inferido do nome do workflow ou de outro SHA.
 */
export function verifyWorkflowRunSnapshot(
  { run, jobs, artifacts } = {},
  {
    expectedSha,
    expectedWorkflowPath,
    expectedBranch = "main",
    requiredJobNames,
    requiredArtifactNames,
    expectedRunAttempt,
    now = new Date().toISOString(),
    maxRunAgeMs = MAX_RUN_AGE_MS,
  } = {},
) {
  if (!plainObject(run)) fail("GITHUB_WORKFLOW_RUN_INVALID");
  if (!Array.isArray(jobs)) fail("GITHUB_WORKFLOW_JOBS_INVALID");
  if (!Array.isArray(artifacts)) fail("GITHUB_WORKFLOW_ARTIFACTS_INVALID");
  if (!FULL_SHA.test(expectedSha ?? "")) fail("GITHUB_EXPECTED_SHA_INVALID");
  if (!Number.isSafeInteger(expectedRunAttempt) || expectedRunAttempt < 1) {
    fail("GITHUB_EXPECTED_RUN_ATTEMPT_INVALID");
  }
  if (
    !WORKFLOW_PATH.test(expectedWorkflowPath ?? "") ||
    String(expectedWorkflowPath).includes("..")
  ) {
    fail("GITHUB_EXPECTED_WORKFLOW_PATH_INVALID");
  }
  const requiredJobs = requireUniqueNames(
    requiredJobNames,
    "GITHUB_REQUIRED_JOB_NAMES_INVALID",
  );
  const requiredArtifacts = requireUniqueNames(
    requiredArtifactNames,
    "GITHUB_REQUIRED_ARTIFACT_NAMES_INVALID",
  );
  const runWindow = verifyRunWindow(run, {
    maxRunAgeMs,
    now,
    prefix: "GITHUB_WORKFLOW_RUN",
  });

  if (run.head_sha !== expectedSha) fail("GITHUB_WORKFLOW_SHA_MISMATCH");
  if (run.head_branch !== expectedBranch || expectedBranch !== "main") {
    fail("GITHUB_WORKFLOW_BRANCH_MISMATCH");
  }
  if (run.path !== expectedWorkflowPath) {
    fail("GITHUB_WORKFLOW_PATH_MISMATCH");
  }
  if (run.event !== "workflow_dispatch") {
    fail("GITHUB_WORKFLOW_EVENT_INVALID");
  }
  if (run.status !== "completed") fail("GITHUB_WORKFLOW_NOT_COMPLETED");
  if (run.conclusion !== "success") fail("GITHUB_WORKFLOW_NOT_SUCCESSFUL");
  if (!Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) {
    fail("GITHUB_WORKFLOW_ATTEMPT_INVALID");
  }
  if (run.run_attempt !== expectedRunAttempt) {
    fail("GITHUB_WORKFLOW_ATTEMPT_MISMATCH");
  }
  const runId = requireEvidenceIdentifier(
    run.id,
    "GITHUB_WORKFLOW_RUN_ID_INVALID",
  );
  const attemptSuffix = new RegExp(
    `-${runId}-${expectedRunAttempt}(?:\\.[A-Za-z0-9._-]+)?$`,
    "u",
  );
  if (requiredArtifacts.some((name) => !attemptSuffix.test(name))) {
    fail("GITHUB_REQUIRED_ARTIFACT_ATTEMPT_UNBOUND");
  }

  const verifiedJobs = requiredJobs.map((requiredName) => {
    const matches = jobs.filter((job) => job?.name === requiredName);
    if (matches.length === 0) fail("GITHUB_REQUIRED_JOB_MISSING");
    if (matches.length !== 1) fail("GITHUB_REQUIRED_JOB_DUPLICATE");
    const job = matches[0];
    if (!plainObject(job)) fail("GITHUB_REQUIRED_JOB_INVALID");
    if (job.status !== "completed") fail("GITHUB_REQUIRED_JOB_NOT_COMPLETED");
    if (job.conclusion === "skipped") fail("GITHUB_REQUIRED_JOB_SKIPPED");
    if (job.conclusion !== "success") fail("GITHUB_REQUIRED_JOB_FAILED");
    if (job.run_id !== undefined && String(job.run_id) !== String(runId)) {
      fail("GITHUB_REQUIRED_JOB_RUN_MISMATCH");
    }
    const jobWindow = verifyChildWindow(
      job.started_at,
      job.completed_at,
      runWindow,
      "GITHUB_REQUIRED_JOB",
    );
    return {
      id: requireEvidenceIdentifier(job.id, "GITHUB_REQUIRED_JOB_ID_INVALID"),
      name: requiredName,
      status: "completed",
      conclusion: "success",
      startedAt: jobWindow.startedAt,
      completedAt: jobWindow.completedAt,
    };
  });
  const evidenceCompletedAt = verifiedJobs.reduce(
    (latest, job) =>
      Date.parse(job.completedAt) > Date.parse(latest)
        ? job.completedAt
        : latest,
    verifiedJobs[0].completedAt,
  );
  const attemptWindow = verifyWorkflowAttemptWindow(jobs, runId, runWindow);

  const verifiedArtifacts = requiredArtifacts.map((requiredName) => {
    const matches = artifacts.filter(
      (artifact) => artifact?.name === requiredName,
    );
    if (matches.length === 0) fail("GITHUB_REQUIRED_ARTIFACT_MISSING");
    if (matches.length !== 1) fail("GITHUB_REQUIRED_ARTIFACT_DUPLICATE");
    const artifact = matches[0];
    if (!plainObject(artifact)) fail("GITHUB_REQUIRED_ARTIFACT_INVALID");
    if (artifact.expired !== false) fail("GITHUB_REQUIRED_ARTIFACT_EXPIRED");
    if (
      !Number.isSafeInteger(artifact.size_in_bytes) ||
      artifact.size_in_bytes < 1
    ) {
      fail("GITHUB_REQUIRED_ARTIFACT_EMPTY");
    }
    if (!SHA256_DIGEST.test(artifact.digest ?? "")) {
      fail("GITHUB_REQUIRED_ARTIFACT_DIGEST_INVALID");
    }
    if (
      artifact.workflow_run?.id !== undefined &&
      String(artifact.workflow_run.id) !== String(runId)
    ) {
      fail("GITHUB_REQUIRED_ARTIFACT_RUN_MISMATCH");
    }
    if (
      artifact.workflow_run?.head_sha !== undefined &&
      artifact.workflow_run.head_sha !== expectedSha
    ) {
      fail("GITHUB_REQUIRED_ARTIFACT_SHA_MISMATCH");
    }
    const artifactWindow = verifyArtifactWindow(
      artifact,
      runWindow,
      "GITHUB_REQUIRED_ARTIFACT",
      attemptWindow,
    );
    return {
      id: requireEvidenceIdentifier(
        artifact.id,
        "GITHUB_REQUIRED_ARTIFACT_ID_INVALID",
      ),
      name: requiredName,
      expired: false,
      digest: artifact.digest,
      sizeInBytes: artifact.size_in_bytes,
      createdAt: artifactWindow.createdAt,
      expiresAt: artifactWindow.expiresAt,
    };
  });

  return deepFreeze({
    result: "VERIFIED",
    run: {
      id: runId,
      headSha: expectedSha,
      workflowPath: expectedWorkflowPath,
      event: "workflow_dispatch",
      status: "completed",
      conclusion: "success",
      runAttempt: run.run_attempt,
      attemptStartedAt: attemptWindow.startedAt,
      attemptCompletedAt: attemptWindow.completedAt,
      createdAt: runWindow.createdAt,
      completedAt: evidenceCompletedAt,
      apiUpdatedAt: runWindow.completedAt,
    },
    jobs: verifiedJobs,
    artifacts: verifiedArtifacts,
  });
}

/** Reabre o run produtor citado por uma atestação R2 e prova sua identidade. */
export function verifyProducerWorkflowRun(
  run,
  {
    attemptJobs,
    expectedRunId,
    expectedRunAttempt,
    expectedSha,
    expectedWorkflowPath,
    expectedCapturedAt,
    now = new Date().toISOString(),
    maxRunAgeMs = MAX_RUN_AGE_MS,
  } = {},
) {
  if (!plainObject(run)) fail("GITHUB_PRODUCER_RUN_INVALID");
  if (!FULL_SHA.test(expectedSha ?? "")) fail("GITHUB_EXPECTED_SHA_INVALID");
  if (
    !WORKFLOW_PATH.test(expectedWorkflowPath ?? "") ||
    String(expectedWorkflowPath).includes("..")
  ) {
    fail("GITHUB_EXPECTED_WORKFLOW_PATH_INVALID");
  }
  const runId = requireEvidenceIdentifier(
    expectedRunId,
    "GITHUB_PRODUCER_RUN_ID_INVALID",
  );
  if (!Number.isSafeInteger(expectedRunAttempt) || expectedRunAttempt < 1) {
    fail("GITHUB_PRODUCER_EXPECTED_RUN_ATTEMPT_INVALID");
  }
  if (String(run.id) !== String(runId)) fail("GITHUB_PRODUCER_RUN_ID_MISMATCH");
  if (run.head_sha !== expectedSha) fail("GITHUB_PRODUCER_RUN_SHA_MISMATCH");
  if (run.head_branch !== "main") fail("GITHUB_PRODUCER_RUN_BRANCH_MISMATCH");
  if (run.path !== expectedWorkflowPath)
    fail("GITHUB_PRODUCER_RUN_PATH_MISMATCH");
  if (run.event !== "workflow_dispatch")
    fail("GITHUB_PRODUCER_RUN_EVENT_INVALID");
  if (run.status !== "completed") fail("GITHUB_PRODUCER_RUN_NOT_COMPLETED");
  if (run.conclusion !== "success") fail("GITHUB_PRODUCER_RUN_NOT_SUCCESSFUL");
  if (!Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) {
    fail("GITHUB_PRODUCER_RUN_ATTEMPT_INVALID");
  }
  if (run.run_attempt !== expectedRunAttempt) {
    fail("GITHUB_PRODUCER_RUN_ATTEMPT_MISMATCH");
  }
  const runWindow = verifyRunWindow(run, {
    maxRunAgeMs,
    now,
    prefix: "GITHUB_PRODUCER_RUN",
  });
  const attemptWindow = verifyProducerAttemptWindow(
    attemptJobs,
    runId,
    runWindow,
  );
  if (expectedCapturedAt !== undefined) {
    const capturedAt = requiredTimestamp(
      expectedCapturedAt,
      "GITHUB_PRODUCER_CAPTURE_TIME_INVALID",
    );
    const capturedMs = Date.parse(capturedAt);
    if (
      capturedMs < attemptWindow.startedMs ||
      capturedMs > attemptWindow.completedMs
    ) {
      fail("GITHUB_PRODUCER_CAPTURE_OUTSIDE_ATTEMPT_WINDOW");
    }
  }
  return deepFreeze({
    conclusion: "success",
    event: "workflow_dispatch",
    headSha: expectedSha,
    id: runId,
    path: expectedWorkflowPath,
    runAttempt: run.run_attempt,
    attemptStartedAt: attemptWindow.startedAt,
    attemptCompletedAt: attemptWindow.completedAt,
    createdAt: runWindow.createdAt,
    completedAt: runWindow.completedAt,
  });
}

export function verifyProducerEvidenceArtifact(
  artifacts,
  {
    category,
    expectedRunId,
    expectedRunAttempt,
    expectedSha,
    objectSha256,
    attemptStartedAt,
    attemptCompletedAt,
    runCreatedAt,
    runCompletedAt,
    now = new Date().toISOString(),
    maxRunAgeMs = MAX_RUN_AGE_MS,
  } = {},
) {
  if (!Array.isArray(artifacts)) fail("GITHUB_PRODUCER_ARTIFACTS_INVALID");
  if (!/^[a-z0-9][a-z0-9-]{2,63}$/u.test(category ?? "")) {
    fail("GITHUB_PRODUCER_ARTIFACT_CATEGORY_INVALID");
  }
  if (!SHA256_DIGEST.test(objectSha256 ?? "")) {
    fail("GITHUB_PRODUCER_ARTIFACT_OBJECT_DIGEST_INVALID");
  }
  if (!FULL_SHA.test(expectedSha ?? "")) fail("GITHUB_EXPECTED_SHA_INVALID");
  if (!Number.isSafeInteger(maxRunAgeMs) || maxRunAgeMs < 1) {
    fail("GITHUB_MAX_RUN_AGE_INVALID");
  }
  const runId = requireEvidenceIdentifier(
    expectedRunId,
    "GITHUB_PRODUCER_RUN_ID_INVALID",
  );
  if (!Number.isSafeInteger(expectedRunAttempt) || expectedRunAttempt < 1) {
    fail("GITHUB_PRODUCER_EXPECTED_RUN_ATTEMPT_INVALID");
  }
  const runWindow = {
    createdAt: requiredTimestamp(
      runCreatedAt,
      "GITHUB_PRODUCER_RUN_TIMESTAMPS_INVALID",
    ),
    completedAt: requiredTimestamp(
      runCompletedAt,
      "GITHUB_PRODUCER_RUN_TIMESTAMPS_INVALID",
    ),
    nowMs: Date.parse(
      requiredTimestamp(now, "GITHUB_VERIFICATION_TIME_INVALID"),
    ),
    maxRunAgeMs,
  };
  runWindow.createdMs = Date.parse(runWindow.createdAt);
  runWindow.completedMs = Date.parse(runWindow.completedAt);
  const attemptWindow = verifyChildWindow(
    attemptStartedAt,
    attemptCompletedAt,
    runWindow,
    "GITHUB_PRODUCER_ATTEMPT",
  );
  const expectedName = `go-evidence-${category}-${objectSha256.slice("sha256:".length)}-${runId}-${expectedRunAttempt}`;
  const matches = artifacts.filter(
    (artifact) => artifact?.name === expectedName,
  );
  if (matches.length === 0) fail("GITHUB_PRODUCER_ARTIFACT_MISSING");
  if (matches.length !== 1) fail("GITHUB_PRODUCER_ARTIFACT_DUPLICATE");
  const artifact = matches[0];
  if (!plainObject(artifact)) fail("GITHUB_PRODUCER_ARTIFACT_INVALID");
  if (artifact.expired !== false) fail("GITHUB_PRODUCER_ARTIFACT_EXPIRED");
  if (
    !Number.isSafeInteger(artifact.size_in_bytes) ||
    artifact.size_in_bytes < 1
  ) {
    fail("GITHUB_PRODUCER_ARTIFACT_EMPTY");
  }
  if (!SHA256_DIGEST.test(artifact.digest ?? "")) {
    fail("GITHUB_PRODUCER_ARTIFACT_DIGEST_INVALID");
  }
  if (
    artifact.workflow_run?.id === undefined ||
    String(artifact.workflow_run.id) !== String(runId)
  ) {
    fail("GITHUB_PRODUCER_ARTIFACT_RUN_MISMATCH");
  }
  if (artifact.workflow_run?.head_sha !== expectedSha) {
    fail("GITHUB_PRODUCER_ARTIFACT_SHA_MISMATCH");
  }
  const artifactWindow = verifyArtifactWindow(
    artifact,
    runWindow,
    "GITHUB_PRODUCER_ARTIFACT",
    attemptWindow,
  );
  return deepFreeze({
    artifactDigest: artifact.digest,
    artifactId: requireEvidenceIdentifier(
      artifact.id,
      "GITHUB_PRODUCER_ARTIFACT_ID_INVALID",
    ),
    createdAt: artifactWindow.createdAt,
    expiresAt: artifactWindow.expiresAt,
    name: expectedName,
    objectSha256,
    runAttempt: expectedRunAttempt,
    sizeInBytes: artifact.size_in_bytes,
  });
}

export function verifyProducerArtifactArchive(
  archive,
  { artifactDigest, artifactId, artifactSizeInBytes, objectSha256 } = {},
) {
  if (!plainObject(archive) || archive.result !== "REOPENED") {
    fail("GITHUB_PRODUCER_ARCHIVE_INVALID");
  }
  const expectedArtifactId = requireEvidenceIdentifier(
    artifactId,
    "GITHUB_PRODUCER_ARCHIVE_ARTIFACT_ID_INVALID",
  );
  if (String(archive.artifactId) !== String(expectedArtifactId)) {
    fail("GITHUB_PRODUCER_ARCHIVE_ARTIFACT_ID_MISMATCH");
  }
  if (
    !SHA256_DIGEST.test(artifactDigest ?? "") ||
    !SHA256_DIGEST.test(archive.archiveSha256 ?? "")
  ) {
    fail("GITHUB_PRODUCER_ARCHIVE_DIGEST_INVALID");
  }
  if (!sameDigest(archive.archiveSha256, artifactDigest)) {
    fail("GITHUB_PRODUCER_ARCHIVE_DIGEST_MISMATCH");
  }
  if (
    !Number.isSafeInteger(archive.archiveSizeInBytes) ||
    archive.archiveSizeInBytes < MIN_ZIP_BYTES ||
    !Number.isSafeInteger(artifactSizeInBytes) ||
    artifactSizeInBytes < MIN_ZIP_BYTES
  ) {
    fail("GITHUB_PRODUCER_ARCHIVE_SIZE_INVALID");
  }
  if (archive.archiveSizeInBytes !== artifactSizeInBytes) {
    fail("GITHUB_PRODUCER_ARCHIVE_SIZE_MISMATCH");
  }
  if (!SHA256_DIGEST.test(objectSha256 ?? "")) {
    fail("GITHUB_PRODUCER_ARCHIVE_OBJECT_DIGEST_INVALID");
  }
  if (!Array.isArray(archive.manifest) || archive.manifest.length !== 1) {
    fail("GITHUB_PRODUCER_ARCHIVE_FILE_COUNT_INVALID");
  }
  const [entry] = archive.manifest;
  if (
    !plainObject(entry) ||
    typeof entry.path !== "string" ||
    entry.path.length < 1 ||
    entry.path.endsWith("/") ||
    !Number.isSafeInteger(entry.sizeInBytes) ||
    entry.sizeInBytes < 0 ||
    !SHA256_DIGEST.test(entry.sha256 ?? "")
  ) {
    fail("GITHUB_PRODUCER_ARCHIVE_MANIFEST_INVALID");
  }
  if (!sameDigest(entry.sha256, objectSha256)) {
    fail("GITHUB_PRODUCER_ARCHIVE_OBJECT_DIGEST_MISMATCH");
  }
  return deepFreeze({
    archiveSha256: archive.archiveSha256,
    archiveSizeInBytes: archive.archiveSizeInBytes,
    artifactId: expectedArtifactId,
    manifest: archive.manifest,
    objectSha256,
    result: "VERIFIED",
  });
}

export function assertCurrentMainRef(ref, { expectedSha } = {}) {
  if (!plainObject(ref) || !FULL_SHA.test(expectedSha ?? "")) {
    fail("GITHUB_MAIN_REF_EXPECTATION_INVALID");
  }
  if (
    ref.ref !== "refs/heads/main" ||
    ref.object?.type !== "commit" ||
    ref.object?.sha !== expectedSha
  ) {
    fail("GITHUB_MAIN_REF_MOVED");
  }
  return deepFreeze({ ref: ref.ref, sha: ref.object.sha });
}

/** SHA-256 canônico do corpo: Unicode NFC, LF e bytes UTF-8 explícitos. */
export function approvalBodySha256(body) {
  const canonical = canonicalApprovalBody(body);
  return `sha256:${createHash("sha256").update(canonical, "utf8").digest("hex")}`;
}

export function verifyApprovalComment(
  comment,
  { expectedActor, expectedBodySha256 } = {},
) {
  if (!plainObject(comment)) fail("GITHUB_APPROVAL_COMMENT_INVALID");
  if (!ACTOR_NAME.test(expectedActor ?? "")) {
    fail("GITHUB_APPROVAL_ACTOR_INVALID");
  }
  const expectedDigest = normalizeExpectedSha256(expectedBodySha256);
  if (!plainObject(comment.user) || comment.user.login !== expectedActor) {
    fail("GITHUB_APPROVAL_ACTOR_MISMATCH");
  }
  if (comment.user.type !== "User") fail("GITHUB_APPROVAL_ACTOR_TYPE_INVALID");
  const createdAt = optionalTimestamp(comment.created_at);
  const updatedAt = optionalTimestamp(comment.updated_at);
  if (createdAt === null || updatedAt === null) {
    fail("GITHUB_APPROVAL_TIMESTAMP_MISSING");
  }
  if (Date.parse(createdAt) !== Date.parse(updatedAt)) {
    fail("GITHUB_APPROVAL_COMMENT_EDITED");
  }
  const observedDigest = approvalBodySha256(comment.body);
  if (!sameDigest(observedDigest, expectedDigest)) {
    fail("GITHUB_APPROVAL_BODY_HASH_MISMATCH");
  }

  return deepFreeze({
    result: "VERIFIED",
    commentId: requireEvidenceIdentifier(
      comment.id,
      "GITHUB_APPROVAL_COMMENT_ID_INVALID",
    ),
    actor: expectedActor,
    bodySha256: observedDigest,
    createdAt,
    updatedAt,
  });
}

function sanitizeEnvironment(value) {
  if (!plainObject(value)) fail("GITHUB_ENVIRONMENT_INVALID");
  const rules = value.protection_rules;
  if (!Array.isArray(rules)) fail("GITHUB_ENVIRONMENT_RULES_INVALID");
  return {
    can_admins_bypass: requireBoolean(
      value.can_admins_bypass,
      "GITHUB_ENVIRONMENT_ADMIN_BYPASS_INVALID",
    ),
    id: optionalIdentifier(value.id, "GITHUB_ENVIRONMENT_ID_INVALID"),
    name: requireExactString(value.name, "GITHUB_ENVIRONMENT_NAME_INVALID"),
    protection_rules: rules.map((rule) => {
      if (!plainObject(rule)) fail("GITHUB_ENVIRONMENT_RULE_INVALID");
      const sanitized = {
        id: optionalIdentifier(rule.id, "GITHUB_ENVIRONMENT_RULE_ID_INVALID"),
        type: requireExactString(
          rule.type,
          "GITHUB_ENVIRONMENT_RULE_TYPE_INVALID",
        ),
      };
      if (sanitized.type === "required_reviewers") {
        if (
          !Array.isArray(rule.reviewers) ||
          rule.reviewers.length < 1 ||
          rule.reviewers.length > 6
        ) {
          fail("GITHUB_ENVIRONMENT_REVIEWERS_INVALID");
        }
        sanitized.prevent_self_review = requireBoolean(
          rule.prevent_self_review,
          "GITHUB_ENVIRONMENT_SELF_REVIEW_INVALID",
        );
        sanitized.reviewers = rule.reviewers.map((entry) => {
          if (!plainObject(entry) || !plainObject(entry.reviewer)) {
            fail("GITHUB_ENVIRONMENT_REVIEWER_INVALID");
          }
          const type = requireExactString(
            entry.type,
            "GITHUB_ENVIRONMENT_REVIEWER_TYPE_INVALID",
          );
          if (!["User", "Team"].includes(type)) {
            fail("GITHUB_ENVIRONMENT_REVIEWER_TYPE_INVALID");
          }
          return {
            id: requireEvidenceIdentifier(
              entry.reviewer.id,
              "GITHUB_ENVIRONMENT_REVIEWER_ID_INVALID",
            ),
            identity: requireExactString(
              type === "User" ? entry.reviewer.login : entry.reviewer.slug,
              "GITHUB_ENVIRONMENT_REVIEWER_IDENTITY_INVALID",
            ),
            type,
          };
        });
      }
      return sanitized;
    }),
    deployment_branch_policy: sanitizeBranchPolicy(
      value.deployment_branch_policy,
    ),
  };
}

function sanitizeDeploymentBranchPolicy(value) {
  if (!plainObject(value)) {
    fail("GITHUB_ENVIRONMENT_DEPLOYMENT_POLICY_INVALID");
  }
  return {
    id: requireEvidenceIdentifier(
      value.id,
      "GITHUB_ENVIRONMENT_DEPLOYMENT_POLICY_ID_INVALID",
    ),
    name: requireExactString(
      value.name,
      "GITHUB_ENVIRONMENT_DEPLOYMENT_POLICY_NAME_INVALID",
    ),
    type: requireExactString(
      value.type,
      "GITHUB_ENVIRONMENT_DEPLOYMENT_POLICY_TYPE_INVALID",
    ),
  };
}

function sanitizeGitRef(value) {
  if (!plainObject(value) || !plainObject(value.object)) {
    fail("GITHUB_MAIN_REF_INVALID");
  }
  return {
    ref: requireExactString(value.ref, "GITHUB_MAIN_REF_INVALID"),
    object: {
      sha: requireExactString(value.object.sha, "GITHUB_MAIN_REF_INVALID"),
      type: requireExactString(value.object.type, "GITHUB_MAIN_REF_INVALID"),
    },
  };
}

function sanitizeBranchPolicy(value) {
  if (value === null) return null;
  if (!plainObject(value)) fail("GITHUB_ENVIRONMENT_BRANCH_POLICY_INVALID");
  if (
    typeof value.protected_branches !== "boolean" ||
    typeof value.custom_branch_policies !== "boolean"
  ) {
    fail("GITHUB_ENVIRONMENT_BRANCH_POLICY_INVALID");
  }
  return {
    protected_branches: value.protected_branches,
    custom_branch_policies: value.custom_branch_policies,
  };
}

function sanitizeEffectiveBranchRules(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) {
    fail("GITHUB_MAIN_PROTECTION_INVALID");
  }
  const sanitizedRules = value.map((rule) => {
    if (!plainObject(rule)) fail("GITHUB_MAIN_RULE_INVALID");
    const type = requireExactString(rule.type, "GITHUB_MAIN_RULE_TYPE_INVALID");
    const sanitized = {
      ruleset_id: requireEvidenceIdentifier(
        rule.ruleset_id,
        "GITHUB_MAIN_RULESET_ID_INVALID",
      ),
      ruleset_source: requireExactString(
        rule.ruleset_source,
        "GITHUB_MAIN_RULESET_SOURCE_INVALID",
      ),
      ruleset_source_type: requireExactString(
        rule.ruleset_source_type,
        "GITHUB_MAIN_RULESET_SOURCE_TYPE_INVALID",
      ),
      type,
      parameters: null,
    };
    if (type === "pull_request") {
      if (!plainObject(rule.parameters)) fail("GITHUB_MAIN_PR_RULE_INVALID");
      sanitized.parameters = {
        required_approving_review_count: optionalNonNegativeInteger(
          rule.parameters.required_approving_review_count,
          "GITHUB_MAIN_REVIEW_COUNT_INVALID",
        ),
      };
    } else if (type === "required_status_checks") {
      if (!plainObject(rule.parameters)) {
        fail("GITHUB_MAIN_STATUS_CHECKS_INVALID");
      }
      const checks = rule.parameters.required_status_checks;
      if (!Array.isArray(checks) || checks.length < 1 || checks.length > 100) {
        fail("GITHUB_MAIN_STATUS_CHECKS_INVALID");
      }
      sanitized.parameters = {
        do_not_enforce_on_create: requireBoolean(
          rule.parameters.do_not_enforce_on_create,
          "GITHUB_MAIN_STATUS_CHECKS_INVALID",
        ),
        strict_required_status_checks_policy: requireBoolean(
          rule.parameters.strict_required_status_checks_policy,
          "GITHUB_MAIN_STATUS_CHECKS_INVALID",
        ),
        required_status_checks: checks
          .map((check) => {
            if (!plainObject(check)) fail("GITHUB_MAIN_STATUS_CHECK_INVALID");
            return {
              context: requireExactString(
                check.context,
                "GITHUB_MAIN_STATUS_CHECK_INVALID",
              ),
              integration_id: requireEvidenceIdentifier(
                check.integration_id,
                "GITHUB_MAIN_STATUS_CHECK_INTEGRATION_INVALID",
              ),
            };
          })
          .sort((left, right) =>
            `${left.context}:${left.integration_id}`.localeCompare(
              `${right.context}:${right.integration_id}`,
            ),
          ),
      };
    }
    return sanitized;
  });
  return sanitizedRules.sort((left, right) =>
    `${left.type}:${left.ruleset_id}`.localeCompare(
      `${right.type}:${right.ruleset_id}`,
    ),
  );
}

function sanitizeRuleset(value) {
  if (!plainObject(value)) fail("GITHUB_MAIN_RULESET_INVALID");
  if (!Array.isArray(value.bypass_actors) || value.bypass_actors.length > 100) {
    fail("GITHUB_MAIN_RULESET_BYPASS_INVALID");
  }
  return {
    id: requireEvidenceIdentifier(value.id, "GITHUB_MAIN_RULESET_ID_INVALID"),
    name: requireExactString(value.name, "GITHUB_MAIN_RULESET_NAME_INVALID"),
    source: requireExactString(
      value.source,
      "GITHUB_MAIN_RULESET_SOURCE_INVALID",
    ),
    source_type: requireExactString(
      value.source_type,
      "GITHUB_MAIN_RULESET_SOURCE_TYPE_INVALID",
    ),
    target: requireExactString(
      value.target,
      "GITHUB_MAIN_RULESET_TARGET_INVALID",
    ),
    enforcement: requireExactString(
      value.enforcement,
      "GITHUB_MAIN_RULESET_ENFORCEMENT_INVALID",
    ),
    bypass_actors: value.bypass_actors.map((actor) => {
      if (!plainObject(actor)) fail("GITHUB_MAIN_RULESET_BYPASS_INVALID");
      return {
        actor_id: optionalIdentifier(
          actor.actor_id,
          "GITHUB_MAIN_RULESET_BYPASS_INVALID",
        ),
        actor_type: requireExactString(
          actor.actor_type,
          "GITHUB_MAIN_RULESET_BYPASS_INVALID",
        ),
        bypass_mode: requireExactString(
          actor.bypass_mode,
          "GITHUB_MAIN_RULESET_BYPASS_INVALID",
        ),
      };
    }),
  };
}

function sanitizeRun(value) {
  if (!plainObject(value)) fail("GITHUB_WORKFLOW_RUN_INVALID");
  return {
    id: requireEvidenceIdentifier(value.id, "GITHUB_WORKFLOW_RUN_ID_INVALID"),
    name: optionalString(value.name, "GITHUB_WORKFLOW_NAME_INVALID"),
    path: optionalString(value.path, "GITHUB_WORKFLOW_PATH_INVALID"),
    event: optionalString(value.event, "GITHUB_WORKFLOW_EVENT_INVALID"),
    status: optionalString(value.status, "GITHUB_WORKFLOW_STATUS_INVALID"),
    conclusion: optionalString(
      value.conclusion,
      "GITHUB_WORKFLOW_CONCLUSION_INVALID",
    ),
    head_sha: optionalString(value.head_sha, "GITHUB_WORKFLOW_SHA_INVALID"),
    head_branch: optionalString(
      value.head_branch,
      "GITHUB_WORKFLOW_BRANCH_INVALID",
    ),
    run_number: optionalNonNegativeInteger(
      value.run_number,
      "GITHUB_WORKFLOW_NUMBER_INVALID",
    ),
    run_attempt: optionalNonNegativeInteger(
      value.run_attempt,
      "GITHUB_WORKFLOW_ATTEMPT_INVALID",
    ),
    created_at: optionalTimestamp(value.created_at),
    updated_at: optionalTimestamp(value.updated_at),
  };
}

function sanitizeJob(value) {
  if (!plainObject(value)) fail("GITHUB_WORKFLOW_JOB_INVALID");
  return {
    id: requireEvidenceIdentifier(value.id, "GITHUB_WORKFLOW_JOB_ID_INVALID"),
    run_id: optionalIdentifier(value.run_id, "GITHUB_WORKFLOW_JOB_RUN_INVALID"),
    name: requireExactString(value.name, "GITHUB_WORKFLOW_JOB_NAME_INVALID"),
    status: optionalString(value.status, "GITHUB_WORKFLOW_JOB_STATUS_INVALID"),
    conclusion: optionalString(
      value.conclusion,
      "GITHUB_WORKFLOW_JOB_CONCLUSION_INVALID",
    ),
    started_at: optionalTimestamp(value.started_at),
    completed_at: optionalTimestamp(value.completed_at),
  };
}

function sanitizeArtifact(value) {
  if (!plainObject(value)) fail("GITHUB_WORKFLOW_ARTIFACT_INVALID");
  let workflowRun = null;
  if (value.workflow_run !== undefined && value.workflow_run !== null) {
    if (!plainObject(value.workflow_run)) {
      fail("GITHUB_WORKFLOW_ARTIFACT_RUN_INVALID");
    }
    workflowRun = {
      id: optionalIdentifier(
        value.workflow_run.id,
        "GITHUB_WORKFLOW_ARTIFACT_RUN_ID_INVALID",
      ),
      head_sha: optionalString(
        value.workflow_run.head_sha,
        "GITHUB_WORKFLOW_ARTIFACT_SHA_INVALID",
      ),
    };
  }
  return {
    id: requireEvidenceIdentifier(
      value.id,
      "GITHUB_WORKFLOW_ARTIFACT_ID_INVALID",
    ),
    name: requireExactString(
      value.name,
      "GITHUB_WORKFLOW_ARTIFACT_NAME_INVALID",
    ),
    size_in_bytes: optionalNonNegativeInteger(
      value.size_in_bytes,
      "GITHUB_WORKFLOW_ARTIFACT_SIZE_INVALID",
    ),
    expired: value.expired,
    digest: optionalString(
      value.digest,
      "GITHUB_WORKFLOW_ARTIFACT_DIGEST_INVALID",
    ),
    created_at: optionalTimestamp(value.created_at),
    updated_at: optionalTimestamp(value.updated_at),
    expires_at: optionalTimestamp(value.expires_at),
    workflow_run: workflowRun,
  };
}

function sanitizeComment(value) {
  if (!plainObject(value) || !plainObject(value.user)) {
    fail("GITHUB_APPROVAL_COMMENT_INVALID");
  }
  return {
    id: requireEvidenceIdentifier(value.id, "GITHUB_COMMENT_ID_INVALID"),
    body: requireCommentBody(value.body),
    user: {
      login: requireExactString(
        value.user.login,
        "GITHUB_COMMENT_ACTOR_INVALID",
      ),
      type: optionalString(
        value.user.type,
        "GITHUB_COMMENT_ACTOR_TYPE_INVALID",
      ),
    },
    created_at: optionalTimestamp(value.created_at),
    updated_at: optionalTimestamp(value.updated_at),
  };
}

function parseRepository(value) {
  if (typeof value !== "string") fail("GITHUB_REPOSITORY_INVALID");
  const parts = value.split("/");
  if (
    parts.length !== 2 ||
    !OWNER_NAME.test(parts[0]) ||
    !REPOSITORY_NAME.test(parts[1]) ||
    parts[1] === "." ||
    parts[1] === ".."
  ) {
    fail("GITHUB_REPOSITORY_INVALID");
  }
  return { owner: parts[0], name: parts[1] };
}

function requireToken(value) {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > 4096 ||
    value !== value.trim() ||
    /[\u0000-\u0020\u007f]/u.test(value)
  ) {
    fail("GITHUB_TOKEN_INVALID");
  }
  return value;
}

function requireApiBase(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    fail("GITHUB_API_BASE_INVALID");
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname !== "api.github.com" ||
    parsed.port !== "" ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    (parsed.pathname !== "" && parsed.pathname !== "/") ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    fail("GITHUB_API_BASE_INVALID");
  }
  return "https://api.github.com";
}

function requirePathName(value, code) {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    Buffer.byteLength(value, "utf8") > 255 ||
    /[\u0000-\u001f\u007f]/u.test(value) ||
    hasUnpairedSurrogate(value)
  ) {
    fail(code);
  }
  return value;
}

function requireTrustedVerifierRef(value) {
  if (typeof value !== "string" || !TRUSTED_VERIFIER_REF.test(value)) {
    fail("GITHUB_TRUSTED_VERIFIER_REF_INVALID");
  }
  return value;
}

function requireIdentifier(value, code) {
  if (Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === "string" && POSITIVE_INTEGER.test(value)) return value;
  fail(code);
}

function requireEvidenceIdentifier(value, code) {
  if (Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === "string" && POSITIVE_INTEGER.test(value)) return value;
  fail(code);
}

function optionalIdentifier(value, code) {
  if (value === undefined || value === null) return null;
  return requireEvidenceIdentifier(value, code);
}

function optionalNonNegativeInteger(value, code) {
  if (value === undefined || value === null) return null;
  if (!Number.isSafeInteger(value) || value < 0) fail(code);
  return value;
}

function requireBoolean(value, code) {
  if (typeof value !== "boolean") fail(code);
  return value;
}

function optionalString(value, code) {
  if (value === undefined || value === null) return null;
  return requireExactString(value, code);
}

function requireExactString(value, code) {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > 4096 ||
    value !== value.trim() ||
    hasUnpairedSurrogate(value)
  ) {
    fail(code);
  }
  return value;
}

function optionalTimestamp(value) {
  if (value === undefined || value === null) return null;
  if (
    typeof value !== "string" ||
    !API_TIMESTAMP.test(value) ||
    !Number.isFinite(Date.parse(value))
  ) {
    fail("GITHUB_TIMESTAMP_INVALID");
  }
  return value;
}

function requiredTimestamp(value, code) {
  const timestamp = optionalTimestamp(value);
  if (timestamp === null) fail(code);
  return timestamp;
}

function verifyRunWindow(run, { maxRunAgeMs, now, prefix }) {
  if (!Number.isSafeInteger(maxRunAgeMs) || maxRunAgeMs < 1) {
    fail("GITHUB_MAX_RUN_AGE_INVALID");
  }
  const nowAt = requiredTimestamp(now, "GITHUB_VERIFICATION_TIME_INVALID");
  const createdAt = requiredTimestamp(
    run.created_at,
    `${prefix}_TIMESTAMPS_INVALID`,
  );
  const completedAt = requiredTimestamp(
    run.updated_at,
    `${prefix}_TIMESTAMPS_INVALID`,
  );
  const nowMs = Date.parse(nowAt);
  const createdMs = Date.parse(createdAt);
  const completedMs = Date.parse(completedAt);
  if (createdMs > completedMs) fail(`${prefix}_TIMESTAMPS_INVALID`);
  if (completedMs > nowMs + MAX_CLOCK_SKEW_MS) {
    fail(`${prefix}_FROM_FUTURE`);
  }
  if (nowMs - completedMs > maxRunAgeMs) fail(`${prefix}_STALE`);
  return {
    completedAt,
    completedMs,
    createdAt,
    createdMs,
    maxRunAgeMs,
    nowMs,
  };
}

function verifyChildWindow(startValue, endValue, runWindow, prefix) {
  const code = `${prefix}_TIMESTAMPS_INVALID`;
  const startedAt = requiredTimestamp(startValue, code);
  const completedAt = requiredTimestamp(endValue, code);
  const startedMs = Date.parse(startedAt);
  const completedMs = Date.parse(completedAt);
  if (
    startedMs > completedMs ||
    startedMs < runWindow.createdMs - MAX_CLOCK_SKEW_MS ||
    completedMs > runWindow.completedMs + MAX_CLOCK_SKEW_MS
  ) {
    fail(code);
  }
  if (completedMs > runWindow.nowMs + MAX_CLOCK_SKEW_MS) {
    fail(`${prefix}_FROM_FUTURE`);
  }
  if (runWindow.nowMs - completedMs > runWindow.maxRunAgeMs) {
    fail(`${prefix}_STALE`);
  }
  return { completedAt, completedMs, startedAt, startedMs };
}

function verifyArtifactWindow(artifact, runWindow, prefix, attemptWindow) {
  const createdAt = requiredTimestamp(
    artifact.created_at,
    `${prefix}_TIMESTAMPS_INVALID`,
  );
  const expiresAt = requiredTimestamp(
    artifact.expires_at,
    `${prefix}_TIMESTAMPS_INVALID`,
  );
  const createdMs = Date.parse(createdAt);
  const expiresMs = Date.parse(expiresAt);
  if (
    createdMs < runWindow.createdMs - MAX_CLOCK_SKEW_MS ||
    createdMs > runWindow.completedMs + MAX_CLOCK_SKEW_MS
  ) {
    fail(`${prefix}_OUTSIDE_RUN_WINDOW`);
  }
  if (
    !plainObject(attemptWindow) ||
    createdMs < attemptWindow.startedMs ||
    createdMs > attemptWindow.completedMs
  ) {
    fail(`${prefix}_OUTSIDE_ATTEMPT_WINDOW`);
  }
  if (createdMs > runWindow.nowMs + MAX_CLOCK_SKEW_MS) {
    fail(`${prefix}_FROM_FUTURE`);
  }
  if (runWindow.nowMs - createdMs > runWindow.maxRunAgeMs) {
    fail(`${prefix}_STALE`);
  }
  if (expiresMs <= runWindow.nowMs || expiresMs <= createdMs) {
    fail(`${prefix}_EXPIRED`);
  }
  return { createdAt, createdMs, expiresAt, expiresMs };
}

function verifiedAttemptWindow(jobs, prefix) {
  if (!Array.isArray(jobs) || jobs.length < 1) {
    fail(`${prefix}_ATTEMPT_WINDOW_INVALID`);
  }
  const started = jobs.map((job) => ({
    at: job.startedAt,
    ms: Date.parse(job.startedAt),
  }));
  const completed = jobs.map((job) => ({
    at: job.completedAt,
    ms: Date.parse(job.completedAt),
  }));
  if ([...started, ...completed].some(({ ms }) => !Number.isFinite(ms))) {
    fail(`${prefix}_ATTEMPT_WINDOW_INVALID`);
  }
  const earliest = started.reduce((left, right) =>
    right.ms < left.ms ? right : left,
  );
  const latest = completed.reduce((left, right) =>
    right.ms > left.ms ? right : left,
  );
  if (earliest.ms > latest.ms) fail(`${prefix}_ATTEMPT_WINDOW_INVALID`);
  return {
    startedAt: earliest.at,
    startedMs: earliest.ms,
    completedAt: latest.at,
    completedMs: latest.ms,
  };
}

function verifyWorkflowAttemptWindow(jobs, runId, runWindow) {
  if (!Array.isArray(jobs) || jobs.length < 1) {
    fail("GITHUB_WORKFLOW_JOBS_INVALID");
  }
  const verified = [];
  for (const job of jobs) {
    if (!plainObject(job)) fail("GITHUB_WORKFLOW_JOB_INVALID");
    if (String(job.run_id) !== String(runId)) {
      fail("GITHUB_WORKFLOW_JOB_RUN_MISMATCH");
    }
    if (job.status !== "completed") {
      fail("GITHUB_WORKFLOW_JOB_NOT_COMPLETED");
    }
    if (job.conclusion !== "success") {
      fail("GITHUB_WORKFLOW_JOB_NOT_SUCCESSFUL");
    }
    const window = verifyChildWindow(
      job.started_at,
      job.completed_at,
      runWindow,
      "GITHUB_WORKFLOW_JOB",
    );
    verified.push({
      startedAt: window.startedAt,
      completedAt: window.completedAt,
    });
  }
  if (verified.length < 1) fail("GITHUB_WORKFLOW_JOB_WINDOW_MISSING");
  return verifiedAttemptWindow(verified, "GITHUB_WORKFLOW_JOB");
}

function verifyProducerAttemptWindow(jobs, runId, runWindow) {
  if (!Array.isArray(jobs) || jobs.length < 1) {
    fail("GITHUB_PRODUCER_JOBS_INVALID");
  }
  const verified = [];
  for (const job of jobs) {
    if (!plainObject(job)) fail("GITHUB_PRODUCER_JOB_INVALID");
    if (String(job.run_id) !== String(runId)) {
      fail("GITHUB_PRODUCER_JOB_RUN_MISMATCH");
    }
    if (job.status !== "completed") fail("GITHUB_PRODUCER_JOB_NOT_COMPLETED");
    if (job.conclusion === "skipped") fail("GITHUB_PRODUCER_JOB_SKIPPED");
    if (job.conclusion !== "success") {
      fail("GITHUB_PRODUCER_JOB_NOT_SUCCESSFUL");
    }
    const window = verifyChildWindow(
      job.started_at,
      job.completed_at,
      runWindow,
      "GITHUB_PRODUCER_JOB",
    );
    verified.push({
      startedAt: window.startedAt,
      completedAt: window.completedAt,
    });
  }
  if (verified.length < 1) fail("GITHUB_PRODUCER_JOB_WINDOW_MISSING");
  return verifiedAttemptWindow(verified, "GITHUB_PRODUCER_JOB");
}

function requireCommentBody(value) {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    Buffer.byteLength(value, "utf8") > MAX_COMMENT_BYTES ||
    hasUnpairedSurrogate(value)
  ) {
    fail("GITHUB_APPROVAL_BODY_INVALID");
  }
  return value;
}

function canonicalApprovalBody(value) {
  return requireCommentBody(value).replace(/\r\n?/gu, "\n").normalize("NFC");
}

function normalizeExpectedSha256(value) {
  if (RAW_SHA256.test(value ?? "")) return `sha256:${value}`;
  if (SHA256_DIGEST.test(value ?? "")) return value;
  fail("GITHUB_APPROVAL_BODY_HASH_INVALID");
}

function sameDigest(left, right) {
  const leftBytes = Buffer.from(left.slice("sha256:".length), "hex");
  const rightBytes = Buffer.from(right.slice("sha256:".length), "hex");
  return timingSafeEqual(leftBytes, rightBytes);
}

function requireUniqueNames(value, code) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) {
    fail(code);
  }
  const names = value.map((name) => requireExactString(name, code));
  if (new Set(names).size !== names.length) fail(code);
  return [...names].sort();
}

function assertNoSecret(value, secret, operation) {
  if (containsSecret(value, secret)) {
    fail("GITHUB_SECRET_IN_RESPONSE", { operation });
  }
}

function containsSecret(value, secret, seen = new Set()) {
  if (typeof value === "string") return value.includes(secret);
  if (value === null || typeof value !== "object") return false;
  if (seen.has(value)) return false;
  seen.add(value);
  if (Array.isArray(value)) {
    return value.some((entry) => containsSecret(entry, secret, seen));
  }
  return Object.values(value).some((entry) =>
    containsSecret(entry, secret, seen),
  );
}

function hasUnpairedSurrogate(value) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function plainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function deepFreeze(value) {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) {
    return value;
  }
  for (const entry of Object.values(value)) deepFreeze(entry);
  return Object.freeze(value);
}

function fail(code, details) {
  throw new GoPromotionGitHubError(code, details);
}
