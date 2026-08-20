import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const workerRoot = fileURLToPath(new URL("../", import.meta.url));
const wrangler = fileURLToPath(
  new URL("../node_modules/wrangler/bin/wrangler.js", import.meta.url),
);
const outdir = fileURLToPath(new URL("../.wrangler/dry-run/", import.meta.url));
const candidateFixture = "0".repeat(40);

// `deploy --dry-run` compila e valida o config sem upload. Credenciais sao
// removidas do subprocesso e a telemetria fica desligada para que este gate
// seja, por contrato, inteiramente local mesmo numa maquina autenticada.
const childEnvironment = {
  ...process.env,
  CI: "true",
  WRANGLER_SEND_METRICS: "false",
};
for (const key of [
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_API_KEY",
  "CLOUDFLARE_EMAIL",
]) {
  delete childEnvironment[key];
}

const result = spawnSync(
  process.execPath,
  [
    wrangler,
    "deploy",
    "--dry-run",
    "--outdir",
    outdir,
    "--tag",
    candidateFixture,
  ],
  {
    cwd: workerRoot,
    env: childEnvironment,
    stdio: "inherit",
  },
);

if (result.error) throw result.error;
if (result.status !== 0) process.exitCode = result.status ?? 1;
