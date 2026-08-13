import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const script = await readFile(
  new URL("../rollback-drill.mjs", import.meta.url),
  "utf8",
);
const runbook = await readFile(
  new URL("../../docs/deploy-railway.md", import.meta.url),
  "utf8",
);

test("rollback guidance starts the RTO probe before the selected deployment is redeployed", () => {
  const commandsStart = script.indexOf(
    'console.log("COMANDOS (executados por quem tem acesso ao painel/CLI):")',
  );
  const probe = script.indexOf("deploy verify --sha=${target}", commandsStart);
  const redeploy = script.indexOf(
    "selecionar o deployment do SHA alvo > Redeploy",
    commandsStart,
  );

  assert.notEqual(commandsStart, -1);
  assert.notEqual(probe, -1);
  assert.notEqual(redeploy, -1);
  assert.equal(probe < redeploy, true);
  assert.match(script, /iniciar a medicao ANTES do Redeploy/u);
  assert.match(runbook, /inicie `deploy verify --sha=<alvo>` ANTES/u);
});

test("rollback guidance never presents Railway redeploy as a way to select N-1", () => {
  assert.doesNotMatch(script, /ou:\s+railway redeploy/u);
  assert.doesNotMatch(runbook, /ou:\s+railway redeploy/u);
  assert.match(
    script,
    /CLI `railway redeploy` NAO seleciona N-1:[^\n]*deployment mais recente/u,
  );
});
