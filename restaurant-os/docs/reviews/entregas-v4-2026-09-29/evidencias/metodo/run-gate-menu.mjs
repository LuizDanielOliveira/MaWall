// Exact gate commands for stages46..51 only. Web34..45 passed separately; original remains failed.
/**
 * Recompose only gate-local required stages 38..53 after the original stage37
 * failure. The original invocation remains failed. Default is read-only plan.
 * Run only after the parent releases CPU and verifies the web recheck/build:
 *   node .tmp/run-gate-remaining.mjs --run [--env-file=...] [--out=...]
 * TEST_DATABASE_URL and REDIS_URL must identify authorized local test services.
 * Original suite runners retain disposable databases/Redis queue isolation.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, appendFileSync } from "node:fs";
import { dirname, delimiter, resolve, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { StringDecoder } from "node:string_decoder";
import vm from "node:vm";

const root = fileURLToPath(new URL("..", import.meta.url));
const repo = resolve(root, "..");
const args = process.argv.slice(2);
const value = (name) => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
for (const arg of args) {
  if (!/^(?:--run|--plan|--database-only|--env-file=.+|--out=.+|--web-recheck-log=.+)$/.test(arg))
    throw new Error("Unknown argument; use --plan or --run [--env-file=...] [--out=...] [--web-recheck-log=...]");
}
if (args.includes("--run") && args.includes("--plan")) throw new Error("Choose --run or --plan");
const run = args.includes("--run");
const databaseOnly = args.includes("--database-only");
const sourcePath = join(root, "scripts/gate-local.mjs");
const source = readFileSync(sourcePath, "utf8");
const hash = (data) => createHash("sha256").update(data).digest("hex");
const sourceHash = hash(source);

// Evaluate only the gate's data declarations, never its entrypoint. None of
// the discarded stages is executed. The gate file itself is not modified.
const begin = source.indexOf("const etapas = [");
const end = source.indexOf("assertFreshFrontendBundleStages(etapas);", begin);
const requiredBegin = source.indexOf("if (comBanco || requiredMode) {", end);
const requiredEnd = source.indexOf("// RECUSA ANTECIPADA.", requiredBegin);
if ([begin, end, requiredBegin, requiredEnd].some((index) => index < 0))
  throw new Error("Gate declaration boundaries changed; review the helper");
const context = vm.createContext({
  process: { env: {} }, fixtureCredentialFindingHashes: [],
  recoveryContractSkipArgs: [], comBanco: false, requiredMode: true,
});
const all = JSON.parse(new vm.Script(
  source.slice(begin, end) + "\n" + source.slice(requiredBegin, requiredEnd) + "\nJSON.stringify(etapas)",
).runInContext(context, { timeout: 1000 }));
if (all.length !== 53 || all[36].nome !== "contratos do front" ||
    all[37].nome !== "salao 3D fora do caminho critico do bundle" ||
    all[52].nome !== "conta nova ponta a ponta (Postgres + Redis reais)")
  throw new Error("Gate stage numbering changed; refuse a silent scope change");
const firstIndex = 45; // Corrected menu and remaining frontend stages 46..51.
const stages = all.slice(firstIndex, 51).map((stage, index) => ({ ...stage, index: index + firstIndex + 1 }));
if (stages.some((stage) => stage.knownFailure || stage.env))
  throw new Error("Remaining stage gained env/ratchet semantics; review exact handling");
const plan = {
  mode: "corrected-required-menu-stages-46-51",
  originalInvocationStatus: "failed-at-stage-37",
  gateSourceSha256: sourceHash,
  gateStageCount: all.length,
  selectedStages: stages,
  stepTimeoutMs: 15 * 60_000,
  databaseIsolation: "Original stage52/53 runners create and drop named disposable databases; stage53 uses a unique Redis queue prefix.",
};
if (!run) {
  console.log(JSON.stringify(plan, null, 2));
  process.exit(0);
}

const out = resolve(root, value("out") ?? ".tmp/portal-v4-required-remaining");
mkdirSync(out, { recursive: true });
const manifestPath = join(out, "manifest.json");
const overallLog = join(out, "remaining.log");
const startedAt = new Date().toISOString();
const manifest = { ...plan, startedAt, status: "preflight", results: [], totalScopePassed: false };
const save = () => writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
save();
let currentChild;
let stopping = false;
const terminateCurrentTree = () => {
  if (!currentChild?.pid) return;
  if (process.platform === "win32")
    spawnSync("taskkill", ["/PID", String(currentChild.pid), "/T", "/F"], { stdio: "ignore" });
  else currentChild.kill("SIGTERM");
};
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    stopping = true;
    manifest.interruptedBy = signal;
    manifest.disposableCleanup = "Not certified after forced interruption; inspect suite logs for owned disposable resource names.";
    terminateCurrentTree();
  });

try {
  if (process.version !== "v22.23.2") throw new Error("Node must be v22.23.2");
  if (value("env-file")) {
    try { process.loadEnvFile(resolve(root, value("env-file"))); }
    catch { throw new Error("Environment file could not be loaded; contents suppressed"); }
  }
  const configuredTimeout = Number(process.env.GATE_LOCAL_STEP_TIMEOUT_MS ?? 15 * 60_000);
  if (configuredTimeout !== plan.stepTimeoutMs)
    throw new Error("This reconstruction retains the original default15min timeout; remove timeout override");
  const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === "path") ?? "PATH";
  const env = { ...process.env, [pathKey]: `${dirname(process.execPath)}${delimiter}${process.env[pathKey] ?? ""}` };
  const shellFor = (command) => process.platform === "win32" && command === "pnpm";
  const executableFor = (command) => command === "node" ? process.execPath : command;
  const services = {};
  for (const [name, protocols] of []) { // No database stage is selected.
    if (!env[name]) throw new Error(`${name} is required; no remaining stage has run`);
    let url;
    try { url = new URL(env[name]); } catch { throw new Error(`${name} is not a valid service URL; value suppressed`); }
    if (!protocols.includes(url.protocol) || !["localhost", "127.0.0.1", "::1", "[::1]", name === "REDIS_URL" ? "redis" : "postgres"].includes(url.hostname))
      throw new Error(`${name} must point to the authorized local test service`);
    services[name] = { supplied: true, local: true, host: url.hostname, port: url.port || (name === "REDIS_URL" ? "6379" : "5432") };
  }
  manifest.services = services;
  const verify = (argv, expected, label) => {
    const result = spawnSync("pnpm", argv, { cwd: root, env, shell: shellFor("pnpm"), encoding: "utf8", timeout: 30_000 });
    const versions = (result.stdout ?? "").split(/\r?\n/u).map((line) => line.trim()).filter((line) => /^v?\d+\.\d+\.\d+$/u.test(line));
    (manifest.toolchainProbes ??= []).push({ label, status: result.status, versions, stdoutLength: result.stdout?.length, stderrLength: result.stderr?.length, stdoutSha256: hash(result.stdout ?? "") });
    if (result.status !== 0 || versions.length !== 1 || versions[0] !== expected) {
      manifest.toolchainMismatch = { label, status: result.status, versions: result.stdout?.match(/^v?\d+\.\d+\.\d+$/gm) ?? [], stdoutLength: result.stdout?.length, stderrLength: result.stderr?.length, code: result.error?.code };
      throw new Error(`${label} does not match gate toolchain`);
    }
  };
  verify(["--version"], "11.26.0", "pnpm");
  verify(["exec", "node", "--version"], "v22.23.2", "pnpm script Node");
  manifest.toolchain = { node: process.version, pnpm: "11.26.0", scriptNode: "v22.23.2" };
  const git = (...argv) => {
    const result = spawnSync("git", argv, { cwd: repo, encoding: "utf8" });
    if (result.status !== 0) throw new Error("Git evidence query failed");
    return result.stdout;
  };
  const sourceScope = databaseOnly ? [
    "restaurant-os/services/api", "restaurant-os/packages",
    "restaurant-os/package.json", "restaurant-os/pnpm-lock.yaml",
    "restaurant-os/pnpm-workspace.yaml", "restaurant-os/tsconfig.base.json",
    "restaurant-os/scripts/check-integration-specs-registered.mjs",
    "restaurant-os/scripts/build-injected-deps.mjs",
  ] : ["restaurant-os/apps", "restaurant-os/packages", "restaurant-os/scripts", "restaurant-os/services", "restaurant-os/package.json", "restaurant-os/pnpm-lock.yaml", "restaurant-os/pnpm-workspace.yaml", "restaurant-os/tsconfig.base.json"];
  const fingerprint = () => {
    const files = [...new Set(git("ls-files", "--cached", "--others", "--exclude-standard", "-z", "--", ...sourceScope).split("\0").filter(Boolean))].sort();
    const digest = createHash("sha256");
    for (const file of files) {
      digest.update(file).update("\0");
      try { digest.update(readFileSync(join(repo, file))); }
      catch (error) { if (error.code === "ENOENT") digest.update("<deleted>"); else throw error; }
      digest.update("\0");
    }
    return { sha256: digest.digest("hex"), files: files.length, scope: sourceScope };
  };
  manifest.sourceFingerprint = fingerprint();
  manifest.git = { head: git("rev-parse", "HEAD").trim(), branch: git("branch", "--show-current").trim(), diffSha256: hash(git("diff", "HEAD", "--", "restaurant-os/apps", "restaurant-os/packages", "restaurant-os/scripts", "restaurant-os/services")) };
  const originalPath = join(root, ".tmp/portal-v4-required-gate-final.log");
  const original = readFileSync(originalPath, "utf8");
  const passed = [...original.matchAll(/^\[(\d+)\/53\] .+: OK(?: \([^\n]*\))?.*$/gm)].map((match) => Number(match[1]));
  if (JSON.stringify(passed) !== JSON.stringify(Array.from({ length: 36 }, (_, i) => i + 1)) ||
      !original.includes("[37/53] contratos do front...") || !original.includes("contratos do front: codigo 1"))
    throw new Error("Original log does not demonstrate stages1..36 passed and37 failed");
  manifest.originalInvocation = { log: relative(root, originalPath).replaceAll("\\", "/"), sha256: hash(original), status: "failed", passedStages: passed, failedStage: 37 };
  if (value("web-recheck-log")) {
    const path = resolve(root, value("web-recheck-log"));
    manifest.webRecheck = { log: relative(root, path).replaceAll("\\", "/"), sha256: hash(readFileSync(path)), interpretation: "Separate evidence; this helper does not reinterpret stage37 or certify the full original gate." };
  }
  const secrets = Object.entries(env).filter(([key, text]) => /SECRET|TOKEN|PASSWORD|DATABASE_URL|REDIS_URL/i.test(key) && text && text.length >= 8).map(([, text]) => text).sort((a, b) => b.length - a.length);
  const redact = (text) => {
    for (const secret of secrets) text = text.split(secret).join("<redacted>");
    return text.replace(/\b(?:postgres(?:ql)?|rediss?):\/\/[^\s"'<>]+/gi, "<redacted-service-url>")
      .replace(/\bBearer\s+\S+/gi, "Bearer <redacted>")
      .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "<redacted-jwt>");
  };
  const summary = (line) => { appendFileSync(overallLog, line + "\n"); console.log(line); };
  writeFileSync(overallLog, `[remaining] Original gate remains FAILED at37. Running only${firstIndex + 1}..51. Started ${startedAt}\n`);
  for (const stage of stages) {
    if (stopping) break;
    if (hash(readFileSync(sourcePath, "utf8")) !== sourceHash) throw new Error("Gate source changed during reconstruction");
    const missing = (stage.exige ?? []).filter((name) => !env[name]);
    if (missing.length) throw new Error(`Missing required variables: ${missing.join(", ")}`);
    const stepStart = Date.now();
    const logPath = join(out, `${stage.index}.log`);
    writeFileSync(logPath, `[${stage.index}/53] ${stage.nome}\n`);
    summary(`[${stage.index}/53] ${stage.nome}: START`);
    manifest.status = "running";
    manifest.activeStage = stage.index;
    save();
    const result = await new Promise((resolveResult) => {
      let timedOut = false;
      let spawnError;
      currentChild = spawn(executableFor(stage.comando), stage.args, { cwd: stage.cwd ? resolve(root, stage.cwd) : root, env, shell: shellFor(stage.comando), stdio: ["ignore", "pipe", "pipe"] });
      const streams = [];
      for (const stream of [currentChild.stdout, currentChild.stderr]) {
        const decoder = new StringDecoder("utf8");
        let pending = "";
        const emit = (line) => { const safe = redact(line); appendFileSync(logPath, safe); appendFileSync(overallLog, safe); };
        stream.on("data", (chunk) => {
          pending += decoder.write(chunk);
          let end;
          while ((end = pending.indexOf("\n")) >= 0) { emit(pending.slice(0, end + 1)); pending = pending.slice(end + 1); }
        });
        streams.push(() => { pending += decoder.end(); if (pending) emit(pending + "\n"); });
      }
      const timeout = setTimeout(() => {
        timedOut = true;
        manifest.disposableCleanup = "Not certified after timeout; inspect suite logs for owned disposable resource names.";
        terminateCurrentTree();
      }, plan.stepTimeoutMs);
      currentChild.once("error", (error) => { spawnError = error.code ?? "SPAWN_ERROR"; });
      currentChild.once("close", (code, signal) => {
        clearTimeout(timeout); streams.forEach((flush) => flush());
        currentChild = null;
        resolveResult({ code, signal, timedOut, spawnError });
      });
    });
    const status = result.timedOut || result.signal || stopping ? "indeterminate" : result.code === 0 && !result.spawnError ? "passed" : "failed";
    const record = { index: stage.index, name: stage.nome, command: stage.comando, args: stage.args, status, durationMs: Date.now() - stepStart, ...result, log: relative(root, logPath).replaceAll("\\", "/"), logSha256: hash(readFileSync(logPath)) };
    manifest.results.push(record);
    delete manifest.activeStage;
    summary(`[${stage.index}/53] ${stage.nome}: ${status.toUpperCase()} (${(record.durationMs / 1000).toFixed(1)}s)`);
    save();
    if (status !== "passed") break;
  }
  manifest.gitAfter = { head: git("rev-parse", "HEAD").trim(), diffSha256: hash(git("diff", "HEAD", "--", "restaurant-os/apps", "restaurant-os/packages", "restaurant-os/scripts", "restaurant-os/services")) };
  manifest.sourceFingerprintAfter = fingerprint();
  manifest.sourceChangedDuringRun = manifest.sourceFingerprint.sha256 !== manifest.sourceFingerprintAfter.sha256;
  manifest.status = !manifest.sourceChangedDuringRun && manifest.results.length === stages.length && manifest.results.every((result) => result.status === "passed") ? "remaining-stages-passed" : "remaining-stages-incomplete";
  manifest.totalScopePassed = manifest.status === "remaining-stages-passed";
  manifest.notRunStages = stages.filter((stage) => !manifest.results.some((result) => result.index === stage.index)).map((stage) => stage.index);
  manifest.originalInvocationStatus = "failed-at-stage-37";
  if (!manifest.totalScopePassed) process.exitCode = 1;
} catch (error) {
  manifest.status = "error";
  // Own errors name only boundaries/codes; no service URL or environment value.
  manifest.error = error?.code ? String(error.code) : String(error.message);
  console.error(`[remaining] ${manifest.error}`);
  process.exitCode = 1;
} finally {
  manifest.finishedAt = new Date().toISOString();
  save();
  console.log(`[remaining] ${manifest.status}; manifest: ${relative(root, manifestPath).replaceAll("\\", "/")}. Original invocation remains failed.`);
}
