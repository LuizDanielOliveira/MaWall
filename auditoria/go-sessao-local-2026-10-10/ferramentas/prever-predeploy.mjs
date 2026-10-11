// Previsao do pre-deploy (SO LEITURA): roda o `production-deploy-preflight`
// do build local do candidato contra as variaveis de producao de cada servico,
// como a Railway faria no pre-deploy. Nada e publicado e nenhum valor e
// impresso: a saida do preflight so traz codigos e nomes de variavel.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PROJECT = "e479532f-934b-48c4-a03b-e4fb52b685e2";
const CANDIDATE = spawnSync("git", ["rev-parse", "HEAD"], {
  cwd: ROOT,
  encoding: "utf8",
}).stdout.trim();

const SERVICES = [
  ["api", "intelligent-charm"],
  ["worker", "restaurant-os-worker"],
  ["worker-analytics", "restaurant-os-worker-analytics"],
  ["worker-outbound", "restaurant-os-worker-outbound"],
  ["kafka-consumer", "restaurant-os-kafka-consumer"],
];

let failures = 0;
for (const [directory, railwayName] of SERVICES) {
  const manifest = JSON.parse(
    readFileSync(
      join(ROOT, "deploy", "railway", directory, "railway.json"),
      "utf8",
    ),
  );
  const command = manifest.deploy.preDeployCommand.join(" ");
  const exports = (command.match(/export ([^&]+)&&/u)?.[1] ?? "").trim();
  const role = command.match(/deploy:preflight:(\w+)/u)?.[1];
  const listed = spawnSync(
    "railway",
    [
      "variable",
      "list",
      "--service",
      railwayName,
      "--environment",
      "production",
      "--project",
      PROJECT,
      "--json",
    ],
    { encoding: "utf8", shell: process.platform === "win32" },
  );
  if (listed.status !== 0 || !listed.stdout.trim()) {
    console.log(`${directory}: nao consegui ler as variaveis`);
    failures += 1;
    continue;
  }
  const env = { ...JSON.parse(listed.stdout) };
  for (const pair of exports.split(/\s+/u).filter(Boolean)) {
    const index = pair.indexOf("=");
    env[pair.slice(0, index)] = pair.slice(index + 1);
  }
  // No deploy real a Railway injeta o commit que esta subindo.
  const previousSha = env.RAILWAY_GIT_COMMIT_SHA ?? null;
  env.RAILWAY_GIT_COMMIT_SHA = CANDIDATE;
  env.PATH = process.env.PATH;
  env.SystemRoot = process.env.SystemRoot;
  const run = spawnSync(
    process.execPath,
    [join(ROOT, "services", "api", "dist", "config", "production-deploy-preflight.js"), role],
    { cwd: join(ROOT, "services", "api"), env, encoding: "utf8" },
  );
  const lines = `${run.stdout}${run.stderr}`
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((line) => line.slice(0, 200));
  if (run.status !== 0) failures += 1;
  console.log(
    `${directory.padEnd(18)} papel ${String(role).padEnd(9)} saida ${run.status} | variaveis ${Object.keys(env).length} | sha anterior no ambiente: ${previousSha ? previousSha.slice(0, 8) : "nao listado"}`,
  );
  for (const line of lines.slice(0, 12)) console.log(`    ${line}`);
}
process.exitCode = failures === 0 ? 0 : 1;
