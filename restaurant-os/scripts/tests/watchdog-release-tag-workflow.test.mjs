import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

/**
 * O QUE ESTE TESTE FIXA — medido em 02/09/2026 no workflow
 * `watchdog-release-tag.yml`, depois do merge de `d81023d1`.
 *
 * A Railway emite um `deployment_status` por servico e por estado. Com um
 * grupo de concorrencia unico no nivel do WORKFLOW, dois defeitos:
 *
 *  1. O run 95 (evento de `f0528789`, job `skipped` pelo `if:`) cancelou o run
 *     94 (`d81023d1`, `success`), o unico que devia etiquetar. A concorrencia
 *     de workflow e resolvida ANTES do `if:` do job.
 *  2. O run 93 (`f0528789`, o commit ANTERIOR, `success` as 17:19:56) etiquetou
 *     o vigia para tras depois de web (17:13) e menu (17:15) ja servirem
 *     `d81023d1`. Resultado: `RELEASE_IDENTITY_DIVERGED` com a frota certa e o
 *     vigia errado, ate um `workflow_dispatch` com `sha=` a mao.
 *
 * O conserto tem duas pecas e as duas sao verificadas aqui: o grupo de
 * concorrencia e POR SHA e no JOB, e uma guarda de git recusa etiquetar um
 * commit que e ancestral estrito do HEAD atual de `main`. A guarda e um script
 * de shell dentro do YAML, entao este teste extrai o script e o EXECUTA num
 * repositorio git descartavel, em vez de conferir so a presenca do passo.
 */

const workflowPath = fileURLToPath(
  new URL(
    "../../../.github/workflows/watchdog-release-tag.yml",
    import.meta.url,
  ),
);
const workflow = readFileSync(workflowPath, "utf8").replace(/\r\n?/gu, "\n");

const GUARD_STEP_NAME = "Refuse to re-tag the watchdog backwards";
const GUARD_CONDITION = "steps.guard.outputs.stale != 'true'";
const SHA_EXPRESSION =
  "${{ github.event.deployment.sha || inputs.sha || github.sha }}";

/**
 * Leitor minimo dos passos do job, sem dependencia de parser YAML (os testes
 * de `scripts/tests` sao Node puro). Depende da indentacao fixa do arquivo:
 * passos em `      - `, chaves do passo em 8 espacos e corpo de `run: |` em
 * 10 espacos. Se a indentacao mudar, o teste reprova alto em vez de passar
 * por acaso.
 */
function readSteps(source) {
  const lines = source.split("\n");
  const start = lines.findIndex((line) => line === "    steps:");
  assert.notEqual(start, -1, "bloco `steps:` do job nao encontrado");
  const steps = [];
  let current = null;
  for (const line of lines.slice(start + 1)) {
    if (/^      - /u.test(line)) {
      current = { lines: [line.replace(/^      - /u, "        ")] };
      steps.push(current);
      continue;
    }
    if (current && (line === "" || /^ {8}/u.test(line)))
      current.lines.push(line);
  }
  return steps.map((step) => {
    const field = (key) => {
      const hit = step.lines.find((line) =>
        line.startsWith(`        ${key}: `),
      );
      return hit ? hit.slice(`        ${key}: `.length).trim() : null;
    };
    const runIndex = step.lines.indexOf("        run: |");
    let run = null;
    if (runIndex !== -1) {
      const body = [];
      for (const line of step.lines.slice(runIndex + 1)) {
        if (line !== "" && !/^ {10}/u.test(line)) break;
        body.push(line.replace(/^ {10}/u, ""));
      }
      run = body.join("\n");
    }
    return {
      name: field("name"),
      id: field("id"),
      uses: field("uses"),
      if: field("if"),
      run,
    };
  });
}

const steps = readSteps(workflow);
const guardIndex = steps.findIndex((step) => step.id === "guard");

test("a concorrencia e por SHA publicado e vive no job, nao no workflow", () => {
  assert.doesNotMatch(
    workflow,
    /^concurrency:/mu,
    "concorrencia no nivel do workflow e resolvida antes do `if:` do job: um run que vai ser pulado cancela o run real (run 95 x run 94 em 02/09/2026)",
  );
  assert.match(
    workflow,
    new RegExp(
      `^    concurrency:\\n      group: watchdog-release-tag-${escapeRegExp(SHA_EXPRESSION)}\\n      cancel-in-progress: true$`,
      "mu",
    ),
    "o grupo precisa incluir o SHA publicado para que eventos de releases diferentes nao se cancelem",
  );
  assert.match(
    workflow,
    /^    if: >-\n      github\.event_name == 'workflow_dispatch' \|\|\n      \(github\.event\.deployment_status\.state == 'success' &&\n      contains\(github\.event\.deployment\.environment, 'production'\)\)$/mu,
    "a condicao de JOB que descarta os `in_progress` sem alocar runner precisa continuar",
  );
});

test("o job continua so com leitura de conteudo e o checkout traz historico completo", () => {
  assert.match(workflow, /^permissions:\n  contents: read\n\n/mu);
  assert.equal(steps[0].uses?.startsWith("actions/checkout@"), true);
  assert.match(
    workflow,
    /^          ref: \$\{\{ github\.event\.deployment\.sha \|\| inputs\.sha \|\| github\.sha \}\}$/mu,
  );
  assert.match(workflow, /^          fetch-depth: 0$/mu);
});

test("a guarda vem logo depois do checkout e todos os passos seguintes dependem dela", () => {
  assert.equal(
    guardIndex,
    1,
    `passo com id \`guard\` precisa ser o segundo passo (encontrado em ${guardIndex})`,
  );
  const guard = steps[guardIndex];
  assert.equal(guard.name, GUARD_STEP_NAME);
  assert.equal(guard.if, null, "a guarda propria nao pode ser condicionada");
  assert.equal(steps[0].if, null, "o checkout nao pode ser condicionado");
  assert.equal(typeof guard.run, "string");
  assert.match(guard.run, /^set -Eeuo pipefail$/mu);
  assert.match(guard.run, /merge-base --is-ancestor/u);
  assert.match(
    guard.run,
    /git fetch --no-tags/u,
    "a comparacao e contra o `main` deste instante, nao o do inicio do checkout",
  );
  for (const step of steps.slice(guardIndex + 1)) {
    assert.equal(
      step.if,
      GUARD_CONDITION,
      `passo "${step.name}" precisa parar quando a guarda marcar o evento como atrasado`,
    );
  }
  assert.equal(
    steps.length >= guardIndex + 6,
    true,
    "passos de roster, segredo, pnpm, install, deploy e prova",
  );
});

// ---------------------------------------------------------------------------
// A guarda EXECUTADA, num repositorio git descartavel que imita o checkout do
// runner: `origin` com `main` (c1 -> c2) e um ramo `hotfix` fora de `main`
// (c1 -> h1); a copia de trabalho e um clone com HEAD solto no commit
// "publicado", como `actions/checkout` deixa.
// ---------------------------------------------------------------------------

const scratch = mkdtempSync(join(tmpdir(), "watchdog-release-tag-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

function git(cwd, ...args) {
  const result = spawnSync(
    "git",
    [
      "-c",
      "user.name=vigia",
      "-c",
      "user.email=vigia@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd, encoding: "utf8" },
  );
  assert.equal(result.status, 0, `git ${args.join(" ")}\n${result.stderr}`);
  return result.stdout.trim();
}

function commit(cwd, name) {
  writeFileSync(join(cwd, `${name}.txt`), `${name}\n`);
  git(cwd, "add", "--all");
  git(cwd, "commit", "--quiet", "--message", name);
  return git(cwd, "rev-parse", "HEAD");
}

function makeRepositories(label) {
  const origin = join(scratch, `${label}-origin`);
  const work = join(scratch, `${label}-work`);
  git(scratch, "init", "--quiet", "--initial-branch=main", origin);
  const c1 = commit(origin, "c1");
  const c2 = commit(origin, "c2");
  git(origin, "checkout", "--quiet", "-b", "hotfix", c1);
  const h1 = commit(origin, "h1");
  git(origin, "checkout", "--quiet", "main");
  git(scratch, "clone", "--quiet", origin, work);
  git(work, "remote", "set-url", "origin", `../${label}-origin`);
  return { origin, work, c1, c2, h1 };
}

function runGuard({ cwd, published, eventName }) {
  assert.notEqual(guardIndex, -1, "passo `guard` ausente no workflow");
  git(cwd, "checkout", "--quiet", "--detach", published);
  const outputName = `.guard-${process.hrtime.bigint()}.out`;
  const output = join(cwd, outputName);
  writeFileSync(output, "");
  const result = spawnSync(
    "bash",
    ["--noprofile", "--norc", "-s", "--", eventName, outputName],
    {
      cwd,
      encoding: "utf8",
      input: [
        'EVENT_NAME="$1"',
        'GITHUB_OUTPUT="$2"',
        steps[guardIndex].run,
      ].join("\n"),
      env: process.env,
    },
  );
  const outputs = Object.fromEntries(
    readFileSync(output, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("=", 2)),
  );
  return { ...result, outputs };
}

test("guarda: deployment_status do proprio HEAD de main segue", () => {
  const { work, c2 } = makeRepositories("head");
  const result = runGuard({
    cwd: work,
    published: c2,
    eventName: "deployment_status",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.outputs.stale, "false");
});

test("guarda: deployment_status atrasado de um commit anterior de main para, verde", () => {
  const { work, c1 } = makeRepositories("stale");
  const result = runGuard({
    cwd: work,
    published: c1,
    eventName: "deployment_status",
  });
  assert.equal(
    result.status,
    0,
    "evento atrasado nao e erro do pipeline: exit 0",
  );
  assert.equal(result.outputs.stale, "true");
  assert.match(result.stdout, /::notice /u);
  assert.match(
    result.stdout,
    new RegExp(`sha=${c1}`, "u"),
    "a saida ensina o caminho manual",
  );
});

test("guarda: le o main DESTE instante, nao o do checkout", () => {
  const { origin, work, c2 } = makeRepositories("moved");
  // O clone foi feito com `main` em c2; `main` avanca DEPOIS do checkout.
  commit(origin, "c3");
  const result = runGuard({
    cwd: work,
    published: c2,
    eventName: "deployment_status",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.outputs.stale,
    "true",
    "sem o fetch a guarda compararia com o main velho e deixaria a etiqueta voltar",
  );
});

test("guarda: commit fora de main (ramo publicado de proposito) segue", () => {
  const { work, h1 } = makeRepositories("branch");
  const result = runGuard({
    cwd: work,
    published: h1,
    eventName: "deployment_status",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.outputs.stale, "false");
});

test("guarda: workflow_dispatch nunca e barrado, mesmo para um commit antigo", () => {
  const { work, c1 } = makeRepositories("dispatch");
  const result = runGuard({
    cwd: work,
    published: c1,
    eventName: "workflow_dispatch",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.outputs.stale, "false");
});

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}
