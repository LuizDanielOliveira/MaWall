import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const CADDY_VERSION = "2.11.4";
export const RAILPACK_MISE_IMAGE_VERSION = "mise-2026.3.17";
export const CADDY_VALIDATION_IMAGE =
  "restaurant-os-caddy-validation:2.11.4-mise-2026.3.17";

const SCRIPT_DIRECTORY = dirname(fileURLToPath(import.meta.url));
const DEFAULT_PROJECT_ROOT = resolve(SCRIPT_DIRECTORY, "../..");
const DOCKERFILE = join(SCRIPT_DIRECTORY, "caddy-validation.Dockerfile");
const INTERNAL_PORT = 8080;
const LOG_MARKER = "mawall-log-redaction-smoke";
const SECRET_SENTINELS = Object.freeze([
  "MAWALL_TOKEN_SENTINEL_8d41",
  "MAWALL_SECRET_SENTINEL_3c72",
  "MAWALL_CODE_SENTINEL_4a15",
  "MAWALL_API_KEY_SENTINEL_91b0",
  "MAWALL_CSRF_SENTINEL_72d9",
]);
const REDACTED_QUERY_NAMES = Object.freeze([
  "token",
  "secret",
  "code",
  "access_token",
  "refresh_token",
  "id_token",
  "api_key",
  "key",
  "signature",
  "sig",
  "client_secret",
  "password",
]);
const REDACTED_HEADER_NAMES = Object.freeze([
  "X-Api-Key",
  "X-Csrf-Token",
  "X-Ifood-Signature",
  "X-Restaurant-Os-Signature",
]);

export async function runCaddyConfigValidation({
  projectRoot = DEFAULT_PROJECT_ROOT,
  execute = executeCommand,
  fetchImpl = globalThis.fetch,
} = {}) {
  const docker = await execute("docker", [
    "version",
    "--format",
    "{{.Server.Version}}",
  ]);
  if (docker.code !== 0 || !docker.stdout.trim()) {
    throw validationError("CADDY_VALIDATION_DOCKER_UNAVAILABLE");
  }

  await mustRun(
    execute,
    "IMAGE_BUILD",
    "docker",
    [
      "build",
      "--pull",
      "--file",
      DOCKERFILE,
      "--tag",
      CADDY_VALIDATION_IMAGE,
      "--build-arg",
      `CADDY_VERSION=${CADDY_VERSION}`,
      "--build-arg",
      `RAILPACK_BUILDER_IMAGE=ghcr.io/railwayapp/railpack-builder:${RAILPACK_MISE_IMAGE_VERSION}`,
      "--build-arg",
      `RAILPACK_RUNTIME_IMAGE=ghcr.io/railwayapp/railpack-runtime:${RAILPACK_MISE_IMAGE_VERSION}`,
      SCRIPT_DIRECTORY,
    ],
    600_000,
  );

  const version = await mustRun(execute, "VERSION", "docker", [
    "run",
    "--rm",
    CADDY_VALIDATION_IMAGE,
    "version",
  ]);
  if (!version.stdout.trim().startsWith(`v${CADDY_VERSION}`)) {
    throw validationError("CADDY_VALIDATION_VERSION_MISMATCH");
  }

  const mount = `${resolve(projectRoot)}:/workspace:ro`;
  const commonRunArguments = [
    "run",
    "--rm",
    "--env",
    `PORT=${INTERNAL_PORT}`,
    "--env",
    "API_PROXY_UPSTREAM=http://127.0.0.1:65535",
    "--volume",
    mount,
    "--workdir",
    "/workspace",
    CADDY_VALIDATION_IMAGE,
  ];
  const adapted = await mustRun(execute, "ADAPTER", "docker", [
    ...commonRunArguments,
    "adapt",
    "--config",
    "Caddyfile",
    "--adapter",
    "caddyfile",
    "--pretty",
  ]);
  assertAdaptedCaddyContract(adapted.stdout);

  await mustRun(execute, "CONFIG", "docker", [
    ...commonRunArguments,
    "validate",
    "--config",
    "Caddyfile",
    "--adapter",
    "caddyfile",
  ]);

  const smoke = await smokeCaddyLogRedaction({
    execute,
    fetchImpl,
    projectRoot,
  });
  return {
    caddyVersion: CADDY_VERSION,
    railpackImageVersion: RAILPACK_MISE_IMAGE_VERSION,
    adapter: "caddyfile",
    redactedQueryFields: REDACTED_QUERY_NAMES.length,
    redactedHeaderFields: REDACTED_HEADER_NAMES.length,
    smokeRequests: smoke.requests,
  };
}

export function assertAdaptedCaddyContract(adaptedJson) {
  let document;
  try {
    document = JSON.parse(adaptedJson);
  } catch {
    throw validationError("CADDY_VALIDATION_ADAPTER_OUTPUT_INVALID");
  }
  const atoms = jsonAtoms(document);
  const required = [
    "reverse_proxy",
    "file_server",
    "headers",
    "filter",
    "json",
    "delete",
    ...REDACTED_QUERY_NAMES,
    ...REDACTED_HEADER_NAMES,
  ];
  const missing = required.filter(
    (fragment) =>
      ![...atoms].some(
        (atom) => atom === fragment || atom.endsWith(`>${fragment}`),
      ),
  );
  if (missing.length > 0) {
    throw validationError("CADDY_VALIDATION_ADAPTED_CONTRACT_INCOMPLETE");
  }
  return true;
}

function jsonAtoms(value, atoms = new Set()) {
  if (typeof value === "string") {
    atoms.add(value);
    return atoms;
  }
  if (Array.isArray(value)) {
    for (const entry of value) jsonAtoms(entry, atoms);
    return atoms;
  }
  if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      atoms.add(key);
      jsonAtoms(entry, atoms);
    }
  }
  return atoms;
}

export function assertRedactedAccessLog(logOutput) {
  if (!String(logOutput).includes(LOG_MARKER)) {
    throw validationError("CADDY_VALIDATION_ACCESS_LOG_MISSING");
  }
  if (
    SECRET_SENTINELS.some((sentinel) => String(logOutput).includes(sentinel))
  ) {
    throw validationError("CADDY_VALIDATION_ACCESS_LOG_SECRET_EXPOSED");
  }
  return true;
}

async function smokeCaddyLogRedaction({ execute, fetchImpl, projectRoot }) {
  if (typeof fetchImpl !== "function") {
    throw validationError("CADDY_VALIDATION_FETCH_UNAVAILABLE");
  }
  const temporaryRoot = await mkdtemp(join(tmpdir(), "mawall-caddy-smoke-"));
  const containerName = `mawall-caddy-smoke-${process.pid}-${randomUUID().slice(0, 8)}`;
  let started = false;
  try {
    const distribution = join(temporaryRoot, "apps", "web", "dist");
    await mkdir(distribution, { recursive: true });
    await copyFile(
      join(projectRoot, "Caddyfile"),
      join(temporaryRoot, "Caddyfile"),
    );
    await writeFile(
      join(distribution, "index.html"),
      "<!doctype html><html><body>caddy-smoke</body></html>\n",
      "utf8",
    );
    await writeFile(
      join(distribution, "version.json"),
      `${JSON.stringify({
        service: "restaurant-os-web",
        commit: "a".repeat(40),
        builtAt: "2026-08-13T00:00:00.000Z",
        configFingerprint: "sha256:0123456789abcdef",
      })}\n`,
      "utf8",
    );

    await mustRun(execute, "SMOKE_START", "docker", [
      "run",
      "--detach",
      "--name",
      containerName,
      "--env",
      `PORT=${INTERNAL_PORT}`,
      "--env",
      "API_PROXY_UPSTREAM=http://127.0.0.1:65535",
      "--publish",
      `127.0.0.1::${INTERNAL_PORT}`,
      "--volume",
      `${temporaryRoot}:/workspace:ro`,
      "--workdir",
      "/workspace",
      CADDY_VALIDATION_IMAGE,
      "run",
      "--config",
      "Caddyfile",
      "--adapter",
      "caddyfile",
    ]);
    started = true;

    const portResult = await mustRun(execute, "SMOKE_PORT", "docker", [
      "inspect",
      "--format",
      `{{(index (index .NetworkSettings.Ports \"${INTERNAL_PORT}/tcp\") 0).HostPort}}`,
      containerName,
    ]);
    const hostPort = Number(portResult.stdout.trim());
    if (!Number.isSafeInteger(hostPort) || hostPort < 1 || hostPort > 65_535) {
      throw validationError("CADDY_VALIDATION_SMOKE_PORT_INVALID");
    }
    const origin = `http://127.0.0.1:${hostPort}`;
    await waitUntilReady(fetchImpl, `${origin}/health`);

    const query = new URLSearchParams({
      ordinary: LOG_MARKER,
      token: SECRET_SENTINELS[0],
      secret: SECRET_SENTINELS[1],
      code: SECRET_SENTINELS[2],
    });
    const response = await fetchWithTimeout(fetchImpl, `${origin}/?${query}`, {
      headers: {
        "X-Api-Key": SECRET_SENTINELS[3],
        "X-Csrf-Token": SECRET_SENTINELS[4],
      },
    });
    if (response.status !== 200) {
      throw validationError("CADDY_VALIDATION_SMOKE_HTTP_FAILED");
    }
    await response.arrayBuffer();
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 150));
    const logs = await mustRun(execute, "SMOKE_LOGS", "docker", [
      "logs",
      containerName,
    ]);
    assertRedactedAccessLog(`${logs.stdout}\n${logs.stderr}`);
    return { requests: 2 };
  } finally {
    if (started) {
      await execute("docker", ["rm", "--force", containerName]).catch(() => ({
        code: 1,
        stdout: "",
        stderr: "",
      }));
    }
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

async function waitUntilReady(fetchImpl, url) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetchWithTimeout(fetchImpl, url);
      if (response.status === 200) return;
    } catch {
      // The container can accept its port before Caddy has finished loading.
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
  }
  throw validationError("CADDY_VALIDATION_SMOKE_NOT_READY");
}

function fetchWithTimeout(fetchImpl, url, options = {}) {
  return fetchImpl(url, {
    ...options,
    signal: AbortSignal.timeout(2_000),
  });
}

async function mustRun(execute, step, command, args, timeoutMs) {
  const result = await execute(command, args, { timeoutMs });
  if (result.code !== 0) {
    throw validationError(`CADDY_VALIDATION_${step}_FAILED`);
  }
  return result;
}

export function executeCommand(command, args, { timeoutMs = 60_000 } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    let child;
    try {
      child = spawn(command, args, {
        cwd: DEFAULT_PROJECT_ROOT,
        env: process.env,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      rejectPromise(validationError("CADDY_VALIDATION_DOCKER_UNAVAILABLE"));
      return;
    }
    let stdout = "";
    let stderr = "";
    const append = (current, chunk) => `${current}${chunk}`.slice(-2_000_000);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout = append(stdout, chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr = append(stderr, chunk);
    });
    child.once("error", () => {
      rejectPromise(validationError("CADDY_VALIDATION_DOCKER_UNAVAILABLE"));
    });
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.once("close", (code) => {
      clearTimeout(timer);
      resolvePromise({ code: code ?? 1, stdout, stderr });
    });
  });
}

function validationError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

async function main() {
  try {
    const result = await runCaddyConfigValidation();
    process.stdout.write(
      `${JSON.stringify({ check: basename(import.meta.url), result: "PASS", ...result })}\n`,
    );
  } catch (error) {
    const code =
      typeof error?.code === "string"
        ? error.code
        : "CADDY_VALIDATION_UNEXPECTED_FAILURE";
    process.stderr.write(`caddy-config-validation: FAIL (${code})\n`);
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  await main();
}
