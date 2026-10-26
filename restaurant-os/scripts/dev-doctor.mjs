#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { runBounded } from "./lib/bounded-process.mjs";
import {
  inspectKeyConfiguration,
  inspectLocalEndpoint,
} from "./lib/doctor-config.mjs";
import {
  inspectApiEnvironmentSchema,
  localDevelopmentEnvironment,
} from "./lib/local-development-environment.mjs";

const root = new URL("../", import.meta.url);
const pkg = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
const args = process.argv.slice(2);
if (args.some((arg) => !arg.startsWith("--output=")) || args.length > 1) {
  console.error("Uso: pnpm dev:doctor [--output=caminho.json]");
  process.exit(1);
}
const report = {
  schemaVersion: 1,
  observedAt: new Date().toISOString(),
  platform: process.platform,
  architecture: process.arch,
  readOnly: true,
  checks: [],
};
const add = (id, status, details = {}) =>
  report.checks.push({ id, status, ...details });
add("node", process.versions.node === pkg.engines.node ? "pass" : "mismatch", {
  actual: process.versions.node,
  expected: pkg.engines.node,
});
const pnpmCli = process.env.npm_execpath;
if (pnpmCli && existsSync(pnpmCli) && /pnpm/iu.test(pnpmCli)) {
  const executable = /\.exe$/iu.test(pnpmCli) ? pnpmCli : process.execPath;
  const probeArgs =
    executable === pnpmCli ? ["--version"] : [pnpmCli, "--version"];
  const probe = await runBounded(executable, probeArgs, { timeoutMs: 10_000 });
  const actual = probe.stdout.trim();
  const expected = pkg.packageManager.split("@")[1].split("+")[0];
  add("pnpm", probe.status === 0 && actual === expected ? "pass" : "mismatch", {
    actual: /^\d+\.\d+\.\d+$/u.test(actual) ? actual : "unavailable",
    expected,
  });
} else
  add("pnpm", "not_probed", { reason: "Execute pelo comando pnpm dev:doctor" });
add(
  "dependencies",
  existsSync(new URL("node_modules/.modules.yaml", root)) ? "pass" : "missing",
);
const envFile = new URL("services/api/.env", root);
let configured = {};
if (existsSync(envFile)) {
  try {
    const requireApi = createRequire(
      new URL("services/api/package.json", root),
    );
    configured = requireApi("dotenv").parse(readFileSync(envFile));
    add("api-env-file", "pass");
  } catch {
    add("api-env-file", "unreadable");
  }
} else add("api-env-file", "missing");
const effective = { ...configured, ...process.env };
report.checks.push(...inspectKeyConfiguration(effective));
try {
  localDevelopmentEnvironment("", effective);
  add("local-bootstrap-target", "pass");
} catch {
  add("local-bootstrap-target", "invalid", {
    reason: "DEVELOPMENT_COMPOSE_TARGET_REQUIRED",
  });
}
const schema = await inspectApiEnvironmentSchema(effective);
add("api-env-schema", schema.valid ? "pass" : "invalid", {
  fields: schema.fields,
  ...(schema.reason ? { reason: schema.reason } : {}),
});

const docker = await runBounded(
  "docker",
  ["version", "--format", "{{.Server.Version}}"],
  { timeoutMs: 8_000, maxOutputBytes: 16_384 },
);
add("docker-engine", docker.status === 0 ? "pass" : "unavailable", {
  durationMs: docker.durationMs,
  reason:
    docker.error?.code ??
    (docker.status === 0 ? undefined : "ENGINE_UNAVAILABLE"),
});
for (const [kind, variable] of [
  ["postgres", "DATABASE_URL"],
  ["redis", "REDIS_URL"],
]) {
  const endpoint = inspectLocalEndpoint(effective[variable], kind);
  if (endpoint.status !== "local") {
    add(kind, endpoint.status, { reason: endpoint.reason });
    continue;
  }
  const reachable = await new Promise((resolve) => {
    const socket = connect({ host: endpoint.host, port: endpoint.port });
    let finished = false;
    const done = (value) => {
      if (finished) return;
      finished = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(1_500, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
  add(kind, reachable ? "reachable" : "unavailable", {
    port: endpoint.port,
    proof: "TCP local; autenticacao/schema nao testados",
  });
}
report.ready = report.checks.every((check) =>
  ["pass", "reachable"].includes(check.status),
);
const json = `${JSON.stringify(report, null, 2)}\n`;
if (args[0]) writeFileSync(args[0].slice("--output=".length), json);
process.stdout.write(json);
process.exitCode = report.ready ? 0 : 1;
