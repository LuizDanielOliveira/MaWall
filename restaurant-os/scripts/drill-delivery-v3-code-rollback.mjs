#!/usr/bin/env node
/**
 * ENSAIO DO ROLLBACK DE CODIGO DA V3 COM FATOS NOVOS JA GRAVADOS
 * (Entregas V3, incremento 9, V3-MIG04).
 *
 * A pergunta: se o CODIGO voltar para antes da V3 e o SCHEMA ficar (as
 * migracoes da V3 sao aditivas e nao voltam), o codigo antigo continua
 * atendendo — sem estragar o razao e sem apagar o que a V3 gravou?
 *
 * Passos, todos locais e em banco descartavel:
 *
 *   1. extrai a arvore do alvo (`git archive`, padrao `93616ec7`, a `main`
 *      antes da V3) para um diretorio de trabalho FORA do repositorio;
 *   2. instala offline com o lockfile DELA, compila os pacotes do workspace e
 *      gera o Prisma DELA — o client antigo e quem vai falar com o schema novo,
 *      exatamente como no rollback de artefato;
 *   3. sobrepoe as migracoes que existem aqui e nao la (o schema N). Recusa se
 *      o alvo tiver migracao que nao existe aqui: historia divergente nao e
 *      rollback, e outra coisa;
 *   4. copia o cenario `scripts/rollback/n1-com-fatos-v3.rollback.ts` como spec
 *      de integracao do alvo e o registra na lista dele;
 *   5. roda, com o runner de banco descartavel DO ALVO (que aplica todas as
 *      migracoes, inclusive as sobrepostas): o cenario, a suite de integracao
 *      de entregas do alvo inteira e a da chegada;
 *   6. grava o relatorio JSON. A URL do banco nao entra nele, nem os logs.
 *
 * Nao toca producao, nao faz deploy e nao escreve no repositorio (so le o
 * git). O veredito e do CODIGO sobre o SCHEMA; se um estado vivo da V3 pode
 * atravessar o rollback, quem responde e o censo
 * (`pnpm --filter api delivery:rollback-census --tenant=<id>`), antes.
 *
 *   TEST_DATABASE_URL=postgresql://... \
 *   node scripts/drill-delivery-v3-code-rollback.mjs \
 *     --workdir=<dir fora do repo> --report=<arquivo.json> \
 *     [--target=<sha>] [--reuse]
 *
 * `--reuse` pula a extracao e a instalacao quando o diretorio ja tem a arvore
 * do MESMO alvo pronta (marcador `.ensaio-alvo`); sobreposicao, registro e as
 * suites rodam sempre.
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = resolve(ROOT, "..");
export const DEFAULT_TARGET = "93616ec7";
const SCENARIO = "scripts/rollback/n1-com-fatos-v3.rollback.ts";
const SCENARIO_DEST =
  "services/api/src/delivery/n1-com-fatos-v3.integration.spec.ts";
export const SCENARIO_MATCH =
  "<rootDir>/delivery/n1-com-fatos-v3.integration.spec.ts";
const MARKER = ".ensaio-alvo";
const MIGRATIONS = "services/api/prisma/migrations";
const WORKSPACE_PACKAGES = [
  "@restaurant-os/contracts",
  "@restaurant-os/money-core",
  "@restaurant-os/offline-sync",
  "@restaurant-os/api-client",
  "@restaurant-os/help-catalog",
];

/** As suites do alvo que o ensaio roda, nesta ordem. */
export const SUITES = [
  {
    name: "cenario-n1-com-fatos-v3",
    pattern: "src/delivery/n1-com-fatos-v3",
    why: "o codigo N-1 le, entrega e recolhe uma corrida da V3 sem dobrar estoque nem dinheiro e sem apagar fato da V3",
  },
  {
    name: "entregas-do-n1",
    pattern: "src/delivery/",
    why: "a suite de integracao de entregas do N-1 inteira, sobre o schema N (gatilhos, colunas e tabelas novas presentes)",
  },
  {
    name: "chegada-do-n1",
    pattern: "src/core-ai/arrival/",
    why: "a chegada do N-1 sobre as colunas e tabelas novas da Sinapse de chegada",
  },
];

export function parseOptions(argv) {
  const values = new Map();
  const flags = new Set();
  for (const raw of argv) {
    if (!raw.startsWith("--")) throw new Error(`Argumento invalido: ${raw}`);
    const separator = raw.indexOf("=");
    if (separator === -1) {
      const flag = raw.slice(2);
      if (flag !== "reuse") throw new Error(`Opcao desconhecida: --${flag}`);
      flags.add(flag);
      continue;
    }
    const key = raw.slice(2, separator);
    const value = raw.slice(separator + 1).trim();
    if (!["workdir", "report", "target"].includes(key)) {
      throw new Error(`Opcao desconhecida: --${key}`);
    }
    if (!value) throw new Error(`Valor vazio em --${key}`);
    if (values.has(key)) throw new Error(`Argumento duplicado: --${key}`);
    values.set(key, value);
  }
  if (!values.has("workdir")) throw new Error("--workdir=<dir> e obrigatorio.");
  if (!values.has("report"))
    throw new Error("--report=<arquivo.json> e obrigatorio.");
  const workdir = resolve(values.get("workdir"));
  // O alvo e extraido e instalado LA; dentro do repositorio ele viraria parte
  // do workspace (e do lint, e do git status) desta arvore.
  if (workdir === REPO || workdir.startsWith(`${REPO}${sep}`)) {
    throw new Error("--workdir precisa ficar fora do repositorio.");
  }
  return {
    workdir,
    report: resolve(values.get("report")),
    target: values.get("target") ?? DEFAULT_TARGET,
    reuse: flags.has("reuse"),
  };
}

/**
 * O schema N sobre a arvore N-1: as migracoes daqui que faltam la. O alvo nao
 * pode ter migracao que nao existe aqui — isso seria historia divergente, e o
 * ensaio para em vez de misturar.
 */
export function migrationOverlay(targetNames, currentNames) {
  const target = new Set(targetNames);
  const current = new Set(currentNames);
  const divergent = [...target].filter((name) => !current.has(name)).sort();
  if (divergent.length > 0) {
    throw new Error(
      `O alvo tem migracao que nao existe aqui (historia divergente): ${divergent.join(", ")}`,
    );
  }
  return [...current].filter((name) => !target.has(name)).sort();
}

/** Registra o cenario na lista do jest de integracao do alvo (idempotente). */
export function registerScenario(configText, entry = SCENARIO_MATCH) {
  const config = JSON.parse(configText);
  if (!Array.isArray(config.testMatch)) {
    throw new Error("jest-integration.json do alvo sem testMatch.");
  }
  if (!config.testMatch.includes(entry)) config.testMatch.push(entry);
  return `${JSON.stringify(config, null, 2)}\n`;
}

/** Os totais do jest a partir da saida dele ("Tests: 1 failed, 3 passed, 4 total"). */
export function jestTotals(output) {
  const read = (label) => {
    const lines = output
      .split(/\r?\n/u)
      .filter((line) => line.trimStart().startsWith(`${label}:`));
    const line = lines.at(-1);
    if (!line) return null;
    const count = (word) => {
      const match = new RegExp(`(\\d+) ${word}`, "u").exec(line);
      return match ? Number(match[1]) : 0;
    };
    return {
      passed: count("passed"),
      failed: count("failed"),
      skipped: count("skipped"),
      todo: count("todo"),
      total: count("total"),
    };
  };
  return { suites: read("Test Suites"), tests: read("Tests") };
}

/**
 * Compativel so quando TODA suite rodou, saiu zero, tem pelo menos um teste,
 * nenhum falhou e nenhum foi pulado. Um ensaio que nao rodou nao aprova.
 */
export function verdictOf(runs) {
  const ok =
    runs.length === SUITES.length &&
    runs.every(
      (run) =>
        run.exitCode === 0 &&
        run.tests !== null &&
        run.tests.total > 0 &&
        run.tests.failed === 0 &&
        run.tests.skipped === 0 &&
        run.tests.todo === 0 &&
        run.tests.passed === run.tests.total,
    );
  return ok ? "CODIGO_N1_COMPATIVEL_COM_SCHEMA_N" : "CODIGO_N1_INCOMPATIVEL";
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function run(command, args, options = {}) {
  const started = Date.now();
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? ROOT,
    env: options.env ?? process.env,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  if (options.log) writeFileSync(options.log, output);
  if (result.error) throw result.error;
  if (options.check !== false && result.status !== 0) {
    const tail = output.split("\n").slice(-40).join("\n");
    throw new Error(`Falhou: ${command} ${args.join(" ")}\n${tail}`);
  }
  return { status: result.status, output, durationMs: Date.now() - started };
}

/** Os diretorios de uma listagem `git ls-tree <sha>:<caminho>`. */
export function treeEntries(lsTreeOutput) {
  return lsTreeOutput
    .split("\n")
    .map((line) => /^\d+ tree [0-9a-f]+\t(.+)$/u.exec(line.trim()))
    .filter((match) => match !== null)
    .map((match) => match[1])
    .sort();
}

function migrationNames(directory) {
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function step(message) {
  process.stderr.write(`[ensaio-rollback-v3] ${message}\n`);
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  if (!process.env.TEST_DATABASE_URL) {
    throw new Error(
      "TEST_DATABASE_URL e obrigatorio (o runner do alvo cria e apaga o banco descartavel).",
    );
  }
  const git = (args) => run("git", args, { cwd: REPO }).output.trim();
  const headSha = git(["rev-parse", "HEAD"]);
  const targetSha = git([
    "rev-parse",
    "--verify",
    `${options.target}^{commit}`,
  ]);
  if (targetSha === headSha) throw new Error("O alvo e o proprio HEAD.");
  const tree = join(options.workdir, "restaurant-os");
  const logs = join(options.workdir, "logs");
  mkdirSync(logs, { recursive: true });

  const marker = join(tree, MARKER);
  const ready =
    options.reuse &&
    existsSync(marker) &&
    readFileSync(marker, "utf8").trim() === targetSha;
  if (!ready) {
    step(`extraindo ${targetSha.slice(0, 8)} para ${options.workdir}`);
    rmSync(tree, { recursive: true, force: true });
    const archive = join(options.workdir, "alvo.tar");
    git([
      "archive",
      "--format=tar",
      `--output=${archive}`,
      targetSha,
      "restaurant-os",
    ]);
    run("tar", ["-xf", archive, "-C", options.workdir]);
    rmSync(archive, { force: true });
    step("instalando offline com o lockfile do alvo");
    run("pnpm", ["install", "--offline", "--frozen-lockfile"], {
      cwd: tree,
      log: join(logs, "install.log"),
    });
    step("compilando os pacotes do workspace do alvo");
    run("node", ["scripts/build-injected-deps.mjs", ...WORKSPACE_PACKAGES], {
      cwd: tree,
      log: join(logs, "build-injected-deps.log"),
    });
    step("gerando o Prisma DO ALVO (o client antigo)");
    run("pnpm", ["--filter", "api", "exec", "prisma", "generate"], {
      cwd: tree,
      env: {
        ...process.env,
        DATABASE_URL: "postgresql://x:x@127.0.0.1:5432/x",
      },
      log: join(logs, "prisma-generate.log"),
    });
    writeFileSync(marker, `${targetSha}\n`);
  } else {
    step(`reaproveitando a arvore de ${targetSha.slice(0, 8)} ja instalada`);
  }

  // O schema N sobre o codigo N-1. A lista do alvo vem do GIT (o commit), nunca
  // do diretorio de trabalho: numa arvore reaproveitada as migracoes da V3 ja
  // estao la, e contar o diretorio diria "nada sobreposto".
  const targetMigrations = treeEntries(
    git(["ls-tree", `${targetSha}:restaurant-os/${MIGRATIONS}`]),
  );
  const overlaid = migrationOverlay(
    targetMigrations,
    migrationNames(join(ROOT, MIGRATIONS)),
  );
  for (const name of overlaid) {
    cpSync(join(ROOT, MIGRATIONS, name), join(tree, MIGRATIONS, name), {
      recursive: true,
    });
  }
  const present = migrationNames(join(tree, MIGRATIONS));
  const expected = [...targetMigrations, ...overlaid].sort();
  if (JSON.stringify(present) !== JSON.stringify(expected)) {
    throw new Error(
      "A arvore do alvo tem migracao que nao e do alvo nem daqui; apague o --workdir e rode sem --reuse.",
    );
  }
  step(`${overlaid.length} migracao(oes) do schema N sobrepostas`);
  // O schema.prisma do alvo NAO muda: o client gerado continua o antigo, e e
  // ele que fala com o schema novo — exatamente o rollback de artefato.
  const targetSchema = readFileSync(
    join(tree, "services/api/prisma/schema.prisma"),
  );
  const pristineSchema = run(
    "git",
    ["show", `${targetSha}:restaurant-os/services/api/prisma/schema.prisma`],
    { cwd: REPO },
  ).output;
  if (sha256(targetSchema) !== sha256(Buffer.from(pristineSchema, "utf8"))) {
    throw new Error("O schema.prisma da arvore do alvo foi alterado.");
  }

  const scenarioBytes = readFileSync(join(ROOT, SCENARIO));
  writeFileSync(join(tree, SCENARIO_DEST), scenarioBytes);
  const jestConfig = join(tree, "services/api/test/jest-integration.json");
  writeFileSync(jestConfig, registerScenario(readFileSync(jestConfig, "utf8")));

  const runs = [];
  for (const suite of SUITES) {
    step(`rodando ${suite.name} (${suite.pattern})`);
    const log = join(logs, `${suite.name}.log`);
    const result = run("pnpm", ["test:integration", suite.pattern], {
      cwd: join(tree, "services/api"),
      env: { ...process.env, DB_SUITE_CANDIDATE_SHA: targetSha },
      log,
      check: false,
    });
    const totals = jestTotals(result.output);
    runs.push({
      name: suite.name,
      why: suite.why,
      command: `cd services/api && pnpm test:integration ${suite.pattern}`,
      exitCode: result.status,
      durationMs: result.durationMs,
      suites: totals.suites,
      tests: totals.tests,
      log: relative(options.workdir, log),
    });
    step(
      `${suite.name}: saida ${result.status}, testes ${JSON.stringify(totals.tests)}`,
    );
  }

  const report = {
    schema: 1,
    capability: "V3-MIG04",
    evidence:
      "rollback de CODIGO para antes da V3 com o schema da V3 e fatos da V3 ja gravados",
    generatedAt: new Date().toISOString(),
    command:
      "node scripts/drill-delivery-v3-code-rollback.mjs --workdir=<fora do repo> --report=<arquivo>",
    headSha,
    targetSha,
    targetSchemaPrismaSha256: sha256(targetSchema),
    scenario: { path: SCENARIO, sha256: sha256(scenarioBytes) },
    migrations: {
      target: targetMigrations.length,
      current: migrationNames(join(ROOT, MIGRATIONS)).length,
      applied: present.length,
      overlaid,
    },
    database:
      "banco descartavel mawall_test_* criado e apagado pelo runner do alvo (URL fora do relatorio)",
    runs,
    verdict: verdictOf(runs),
  };
  mkdirSync(dirname(options.report), { recursive: true });
  writeFileSync(options.report, `${JSON.stringify(report, null, 2)}\n`);
  step(`veredito: ${report.verdict} (relatorio em ${options.report})`);
  if (report.verdict !== "CODIGO_N1_COMPATIVEL_COM_SCHEMA_N")
    process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    process.stderr.write(
      `[ensaio-rollback-v3] ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  });
}
