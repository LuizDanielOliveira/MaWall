import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { ATTESTATION_DIR } from "../lib/gate-attestation.mjs";
import { evaluatePrePush } from "../gate-prepush.mjs";
import {
  auditMain,
  protocolEntry,
  PROTOCOL_ENTRY_PATH,
} from "../gate-audit-main.mjs";
import { HOOKS_PATH, hooksStatus, installHooks } from "../hooks-install.mjs";
import {
  buildAttestation,
  createSandbox,
  fixedPlanner,
  writeAttestation,
} from "./helpers/git-sandbox.mjs";

/*
 * GUARDA CONTRA PUSH DIRETO NA MAIN E AUDITORIA DA HISTORIA (09/10/2026).
 * Ate aqui 43 commits chegaram a main sem PR e 16 com `[skip ci]`, e nenhum
 * check-run existia para recusa-los. O pre-push e a barreira do cliente; a
 * auditoria e o detector que nao depende do cliente.
 */

const ZERO = "0".repeat(40);
const scriptsDir = dirname(dirname(fileURLToPath(import.meta.url)));
const repositoryRoot = dirname(dirname(scriptsDir));

function attestedFeature(
  sandbox,
  { from = "main", name = "feature", content = "export const app = 2;\n" } = {},
) {
  sandbox.run(["checkout", "--quiet", "-b", name, from]);
  const base = sandbox.run(["rev-parse", "HEAD"]);
  const candidate = sandbox.commit(`feat: ${name}`, {
    "restaurant-os/services/api/src/app.ts": content,
  });
  writeAttestation(sandbox, buildAttestation(sandbox, candidate, { base }));
  return {
    base,
    candidate,
    head: sandbox.commit(`chore(gate): atesta ${name}`),
  };
}

function mergeIntoMain(sandbox, branch) {
  sandbox.run(["checkout", "--quiet", "main"]);
  sandbox.run(["merge", "--quiet", "--no-ff", "-m", `Merge ${branch}`, branch]);
  return sandbox.run(["rev-parse", "HEAD"]);
}

test("pre-push: so refs/heads/main e verificada; merge atestado passa", (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  const { head } = attestedFeature(sandbox);
  const planFor = fixedPlanner();
  const featurePush = evaluatePrePush({
    input: `refs/heads/feature ${head} refs/heads/feature ${ZERO}\n`,
    git: sandbox.git,
    planFor,
  });
  assert.equal(featurePush.blocked, false);
  assert.equal(featurePush.checked.length, 0);

  const merge = mergeIntoMain(sandbox, "feature");
  const mainPush = evaluatePrePush({
    input: `refs/heads/main ${merge} refs/heads/main ${sandbox.initial}\n`,
    git: sandbox.git,
    planFor,
  });
  assert.equal(mainPush.blocked, false, mainPush.messages.join("\n"));
  assert.deepEqual(
    mainPush.checked.map((entry) => entry.commit),
    [merge],
  );
});

test("pre-push: commit direto sem atestacao, apagar, force e merge invertido sao bloqueados", (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  const planFor = fixedPlanner();
  const direct = sandbox.commit("fix: direto na main", {
    "restaurant-os/services/api/src/app.ts": "export const app = 4;\n",
  });
  const unattested = evaluatePrePush({
    input: `refs/heads/main ${direct} refs/heads/main ${sandbox.initial}\n`,
    git: sandbox.git,
    planFor,
  });
  assert.equal(unattested.blocked, true);
  assert.match(unattested.messages.join("\n"), /BLOQUEADO/u);

  const deletion = evaluatePrePush({
    input: `(delete) ${ZERO} refs/heads/main ${direct}\n`,
    git: sandbox.git,
    planFor,
  });
  assert.equal(deletion.blocked, true);

  sandbox.run(["checkout", "--quiet", "-b", "reescrita", sandbox.initial]);
  const rewritten = sandbox.commit("reescreve");
  const force = evaluatePrePush({
    input: `refs/heads/reescrita ${rewritten} refs/heads/main ${direct}\n`,
    git: sandbox.git,
    planFor,
  });
  assert.equal(force.blocked, true);
  assert.match(force.messages.join("\n"), /NAO fast-forward/u);

  const unknown = evaluatePrePush({
    input: `refs/heads/main ${direct} refs/heads/main ${"a".repeat(40)}\n`,
    git: sandbox.git,
    planFor,
  });
  assert.equal(unknown.blocked, true);
  assert.match(unknown.messages.join("\n"), /git fetch origin main/u);

  // Merge invertido: a feature vira primeiro pai e a main antiga, segundo.
  const { head } = attestedFeature(sandbox, {
    from: direct,
    name: "invertida",
  });
  sandbox.run(["checkout", "--quiet", "main"]);
  const mainMoved = sandbox.commit("main andou", {
    "restaurant-os/apps/web/b.ts": "export const b = 1;\n",
  });
  sandbox.run(["checkout", "--quiet", "invertida"]);
  sandbox.run(["merge", "--quiet", "--no-ff", "-m", "merge invertido", "main"]);
  const foxtrot = sandbox.run(["rev-parse", "HEAD"]);
  assert.notEqual(foxtrot, head);
  const inverted = evaluatePrePush({
    input: `refs/heads/invertida ${foxtrot} refs/heads/main ${mainMoved}\n`,
    git: sandbox.git,
    planFor,
  });
  assert.equal(inverted.blocked, true);
  assert.match(inverted.messages.join("\n"), /merge invertido/u);
});

test("pre-push: fast-forward de varios commits exige atestacao de cada estado", (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  const { head } = attestedFeature(sandbox);
  // Fast-forward: candidato (sem prova na propria arvore, mas a ponta carrega)
  // e o commit da atestacao (mesmo sujeito) — ambos valem.
  const ok = evaluatePrePush({
    input: `refs/heads/feature ${head} refs/heads/main ${sandbox.initial}\n`,
    git: sandbox.git,
    planFor: fixedPlanner(),
  });
  assert.equal(ok.blocked, false, ok.messages.join("\n"));
  assert.equal(ok.checked.length, 2);

  const extra = sandbox.commit("feat: depois da atestacao", {
    "restaurant-os/services/api/src/app.ts": "export const app = 3;\n",
  });
  const blocked = evaluatePrePush({
    input: `refs/heads/feature ${extra} refs/heads/main ${sandbox.initial}\n`,
    git: sandbox.git,
    planFor: fixedPlanner(),
  });
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.checked.at(-1).verified, false);
});

test("auditoria: classifica cada estado da main desde a entrada do protocolo", (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  const planFor = fixedPlanner();
  sandbox.commit("antes do protocolo", {
    "restaurant-os/apps/web/a.ts": "export const a = 1;\n",
  });
  // Entrada do protocolo, direto na main e sem prova...
  const entry = sandbox.commit("feat: protocolo", {
    [PROTOCOL_ENTRY_PATH]: "// atestacao\n",
  });
  // ...atestada depois por um commit so de evidencia.
  writeAttestation(
    sandbox,
    buildAttestation(sandbox, entry, {
      base: sandbox.run(["rev-parse", "HEAD~1"]),
    }),
  );
  const evidence = sandbox.commit("chore(gate): atesta a entrada");
  attestedFeature(sandbox, { name: "feature" });
  const merge = mergeIntoMain(sandbox, "feature");
  const direct = sandbox.commit("fix: direto", {
    "restaurant-os/services/api/src/app.ts": "export const app = 8;\n",
  });

  assert.equal(protocolEntry(sandbox.git, "main"), entry);
  const report = auditMain({ git: sandbox.git, ref: "main", planFor });
  assert.deepEqual(
    report.rows.map((row) => [row.commit, row.status, row.evidenceOnly]),
    [
      [entry, "ATESTADO_DEPOIS", false],
      [evidence, "ATESTADO", true],
      [merge, "ATESTADO", false],
      [direct, "SEM_ATESTACAO", false],
    ],
  );
  assert.equal(report.attested, 2);
  assert.equal(report.attestedLater, 1);
  assert.equal(report.unattested, 1);

  const sinceStart = auditMain({
    git: sandbox.git,
    ref: "main",
    since: sandbox.initial,
    planFor,
  });
  assert.equal(sinceStart.total, 5);
  assert.equal(sinceStart.rows[0].status, "SEM_ATESTACAO");
});

test("hooks:install aponta core.hooksPath para .githooks", (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  mkdirSync(join(sandbox.repo, HOOKS_PATH), { recursive: true });
  assert.throws(() => installHooks(sandbox.git), /hooks ausentes/u);
  copyFileSync(
    join(repositoryRoot, HOOKS_PATH, "pre-push"),
    join(sandbox.repo, HOOKS_PATH, "pre-push"),
  );
  assert.equal(hooksStatus(sandbox.git).active, false);
  installHooks(sandbox.git);
  const status = hooksStatus(sandbox.git);
  assert.equal(status.active, true);
  assert.equal(status.configured, HOOKS_PATH);
});

test("hook real: git push para main sem atestacao e recusado; branch e merge atestado passam", (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  // O hook chama os scripts do PROPRIO repositorio; copia o necessario.
  for (const file of [
    "gate-prepush.mjs",
    "gate-verify-attestation.mjs",
    "gate-local.mjs",
    "lib/gate-attestation.mjs",
    "lib/gate-local-report.mjs",
    "lib/strict-json.mjs",
  ]) {
    const destination = join(sandbox.repo, "restaurant-os", "scripts", file);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(join(scriptsDir, file), destination);
  }
  mkdirSync(join(sandbox.repo, HOOKS_PATH), { recursive: true });
  copyFileSync(
    join(repositoryRoot, HOOKS_PATH, "pre-push"),
    join(sandbox.repo, HOOKS_PATH, "pre-push"),
  );
  sandbox.commit("scripts do protocolo");
  installHooks(sandbox.git);
  const remote = join(sandbox.root, "remoto.git");
  sandbox.run(["init", "--quiet", "--bare", remote], sandbox.root);
  sandbox.run(["remote", "add", "origin", remote]);
  const push = (...args) =>
    spawnSync("git", ["push", "origin", ...args], {
      cwd: sandbox.repo,
      env: sandbox.env,
      encoding: "utf8",
    });

  // Historia anterior ao protocolo: a primeira publicacao da main tambem
  // seria verificada, entao ela entra com --no-verify (o desvio que a
  // auditoria registra).
  const firstPublication = push("--no-verify", "main");
  assert.equal(firstPublication.status, 0, firstPublication.stderr);
  const published = sandbox.run(["rev-parse", "origin/main"]);

  sandbox.commit("fix: direto na main", {
    "restaurant-os/services/api/src/app.ts": "export const app = 6;\n",
  });
  const direct = push("main");
  assert.notEqual(direct.status, 0, "push direto sem atestacao precisa falhar");
  assert.match(direct.stderr, /BLOQUEADO/u);
  assert.equal(
    sandbox.run(["rev-parse", "main"], remote),
    published,
    "o remoto nao pode ter mudado",
  );
  sandbox.run(["reset", "--quiet", "--hard", "origin/main"]);

  attestedFeature(sandbox);
  const branchPush = push("feature");
  assert.equal(branchPush.status, 0, branchPush.stderr);

  const merge = mergeIntoMain(sandbox, "feature");
  const mainPush = push("main");
  assert.equal(mainPush.status, 0, `${mainPush.stdout}\n${mainPush.stderr}`);
  assert.equal(sandbox.run(["rev-parse", "main"], remote), merge);

  const hook = readFileSync(join(sandbox.repo, HOOKS_PATH, "pre-push"), "utf8");
  assert.doesNotMatch(
    hook,
    /\r/u,
    "hook com CRLF quebra o sh do Git for Windows",
  );
  assert.ok(
    readFileSync(
      join(sandbox.repo, ATTESTATION_DIR, readdirFirst(sandbox)),
      "utf8",
    ).includes('"result": "PASS"'),
  );
});

function readdirFirst(sandbox) {
  return sandbox
    .run(["ls-files", ATTESTATION_DIR])
    .split("\n")[0]
    .slice(ATTESTATION_DIR.length + 1);
}
