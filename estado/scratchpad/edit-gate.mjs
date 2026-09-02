import { readFileSync, writeFileSync } from "node:fs";
const path = "scripts/gate-local.mjs";
let src = readFileSync(path, "utf8");
const replaceOnce = (from, to) => {
  const idx = src.indexOf(from);
  if (idx < 0 || src.indexOf(from, idx + 1) >= 0) throw new Error("bloco nao unico: " + from.slice(0, 60));
  src = src.slice(0, idx) + to + src.slice(idx + from.length);
};

replaceOnce(`const runPlanner = () => {
  const eventName =
    valueOf("--event") ?? process.env.GITHUB_EVENT_NAME ?? "local";

  if (eventName === "workflow_dispatch") {
    const plan = {
      ci_mode: "none",
      dependencies: "false",
      semgrep: "true",
      secret_scan: "false",
      program_truth: "false",
      contract_check: "false",
      workflow_lint: "false",
      reason: "manual-full-workflows-own-coverage",
    };
    writeGitHubOutputs(plan);
    console.log(JSON.stringify(plan));
    return;
  }
`, `/**
 * EVENTOS SEM DIFF: \`workflow_dispatch\` e \`schedule\`.
 *
 * Nenhum dos dois traz \`github.event.before\`, \`pull_request.base.sha\` nem
 * \`merge_group.base_sha\` — nao existe "intervalo que mudou" para classificar.
 * O Semgrep roda inteiro no job obrigatorio (e barato, e e a razao de a ronda
 * existir); auditoria de dependencia, SBOM e a varredura de segredo do commit
 * ficam com os jobs dedicados do proprio workflow, condicionados a esses dois
 * eventos.
 *
 * \`secret_scan\` PRECISA ser false aqui, e isso foi pago com um vermelho: a
 * primeira ronda diaria de \`security.yml\` (02/09/2026, run 547, sobre \`main\`
 * em ccfe0f7a) passou no Semgrep e caiu no passo seguinte com
 * \`fatal: Not a valid object name ^{commit}\` — \`BASE_SHA\` vazio no
 * \`git cat-file -e\` da varredura por intervalo. Ate entao \`schedule\` caia no
 * fail-closed generico (\`planForPaths([], { failClosed: true })\`), que liga
 * \`secret_scan\` por desenho para diff ILEGIVEL — certo para PR e push, errado
 * para um evento que nunca teve diff. O job \`secret-scan\` ja varre
 * \`HEAD^..HEAD\` em \`schedule\`; a segunda passada so tinha o intervalo para
 * varrer, e ele nao existe.
 */
const PLANS_WITHOUT_DIFF = Object.freeze({
  workflow_dispatch: "manual-full-workflows-own-coverage",
  schedule: "scheduled-round-full-workflows-own-coverage",
});

const planForEventWithoutDiff = (eventName) => {
  const reason = PLANS_WITHOUT_DIFF[eventName];
  if (!reason) return null;
  return {
    ci_mode: "none",
    dependencies: "false",
    semgrep: "true",
    secret_scan: "false",
    program_truth: "false",
    contract_check: "false",
    workflow_lint: "false",
    reason,
  };
};

const runPlanner = () => {
  const eventName =
    valueOf("--event") ?? process.env.GITHUB_EVENT_NAME ?? "local";

  const withoutDiff = planForEventWithoutDiff(eventName);
  if (withoutDiff) {
    writeGitHubOutputs(withoutDiff);
    console.log(JSON.stringify(withoutDiff));
    return;
  }
`);

replaceOnce(`    throw new Error(\`fail-closed invalido: \${JSON.stringify(failClosed)}\`);
  }
`, `    throw new Error(\`fail-closed invalido: \${JSON.stringify(failClosed)}\`);
  }

  // Ronda e dispatch nao tem diff: Semgrep inteiro, e NUNCA a varredura por
  // intervalo (que morre em \`git cat-file -e ^{commit}\` sem base — run 547).
  for (const eventName of Object.keys(PLANS_WITHOUT_DIFF)) {
    const plan = planForEventWithoutDiff(eventName);
    if (
      !plan ||
      plan.ci_mode !== "none" ||
      plan.semgrep !== "true" ||
      plan.secret_scan !== "false" ||
      plan.dependencies !== "false"
    ) {
      throw new Error(
        \`evento sem diff mal roteado (\${eventName}): \${JSON.stringify(plan)}\`,
      );
    }
  }
  for (const eventName of ["push", "pull_request", "merge_group", "local"]) {
    if (planForEventWithoutDiff(eventName) !== null) {
      throw new Error(\`evento com diff roteado como ronda: \${eventName}\`);
    }
  }
`);

replaceOnce(`    if (!source.includes(\`name: \${requiredCheck}\`)) {
      throw new Error(\`\${name}: contexto obrigatorio estavel ausente\`);
    }
`, `    if (!source.includes(\`name: \${requiredCheck}\`)) {
      throw new Error(\`\${name}: contexto obrigatorio estavel ausente\`);
    }
    if (name === "security.yml" && !/^  schedule:/m.test(source)) {
      throw new Error(\`\${name}: ronda diaria (schedule) ausente\`);
    }
`);

writeFileSync(path, src);
console.log("gate-local.mjs editado");
