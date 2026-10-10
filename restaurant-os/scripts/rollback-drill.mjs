#!/usr/bin/env node
/**
 * ENSAIO DE ROLLBACK — de deploy e de migration.
 *
 * O BURACO QUE ELE FECHA. Ate 07/08/2026 o repositorio sabia AVANCAR e sabia
 * RESTAURAR, e nao sabia VOLTAR. O runbook de deploy tinha uma frase sobre
 * "rollback para a ultima imagem saudavel" sem um unico comando, sem alvo e
 * sem cronometro; migration tinha a frase "corrija com uma migration forward",
 * que e a decisao certa para o caso comum e nao ajuda ninguem as 21h de sabado
 * a decidir se a volta cabe. Rollback nunca foi ensaiado nem cronometrado, e
 * um procedimento nunca ensaiado nao tem RTO: tem esperanca.
 *
 * O QUE ELE FAZ AGORA
 *
 *   rollback-drill.mjs migration plan   — deriva o SQL de volta da(s) ultima(s)
 *       migration(s) e classifica cada comando. Roda OFFLINE, sem banco.
 *   rollback-drill.mjs migration execute — aplica o SQL de volta num banco
 *       DESCARTAVEL, PROVA o schema e cronometra. Exige PostgreSQL.
 *   rollback-drill.mjs deploy plan      — descobre o SHA que as origens estao
 *       servindo, checa se ha migration entre ele e o alvo (o que PROIBE
 *       rollback so de artefato) e emite os comandos exatos. Exige rede, ou
 *       `--current=<sha publicado>` informado a mao.
 *   rollback-drill.mjs deploy verify    — cronometra o RTO real: mede quanto
 *       tempo as origens levam para servir o SHA alvo. Exige rede.
 *
 * O QUE O ENSAIO DE MIGRATION PROVA — e o que ele NAO provava. Ate 08/08/2026 a
 * unica conferencia pos-rollback era `SELECT count(*) FROM "_prisma_migrations"
 * WHERE migration_name = ...`: CONTABILIDADE, nao schema. Um down que revertesse
 * 1 de 12 colunas passava, gravava `"result": "passed"` e um `rtoMs` — porque a
 * linha de contabilidade some do mesmo jeito nos dois casos. Agora o ensaio tira
 * uma impressao digital do SCHEMA (colunas, constraints, indices e valores de
 * enum) antes do rollback, depois do rollback e depois da REAPLICACAO — que
 * deixou de ser opcional. A reaplicacao e justamente o que expoe o down
 * incompleto: `ADD COLUMN "a"` passa (foi dropada) e `ADD COLUMN "b"` estoura
 * com `column already exists` (42701). Aprovado significa: o down mudou o
 * schema E o forward reaplicado devolveu EXATAMENTE o schema de partida.
 *
 * A REGRA QUE ESTE ARQUIVO EXISTE PARA GRITAR. Rollback de artefato com
 * migration no meio NAO e rollback: e rodar codigo velho contra schema novo.
 * `deploy plan` compara `services/api/prisma/migrations` entre o SHA publicado
 * e o alvo, e quando encontra qualquer migration na janela ele reprova o plano
 * de artefato puro e manda para o caminho de restore. Sem essa checagem, o
 * botao "Redeploy" da revisao anterior parece um rollback e e um incidente.
 *
 * USO
 *   node scripts/rollback-drill.mjs migration plan [--last=N] [--name=<dir>]
 *   node scripts/rollback-drill.mjs migration execute --database-url=<url> [--last=N|--name=<dir>]
 *   node scripts/rollback-drill.mjs deploy plan [--current=<sha>] [--target=<sha>]
 *   node scripts/rollback-drill.mjs deploy verify --sha=<sha> [--timeout=600000] [--interval=5000]
 */

import { spawn } from "node:child_process";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

import { planMigrationRollback } from "./lib/migration-rollback.mjs";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));

// Cache do modo de acesso ao psql (local x container). Declarado AQUI, e nao
// junto das funcoes que o usam la embaixo: o bloco `try` de topo deste arquivo
// executa antes do fim do modulo, entao um `let` declarado depois dele cai na
// zona morta temporal e o script morre com "Cannot access before
// initialization" — que nao parece, de longe, um problema de ordem de linhas.
let psqlModeCache = null;
const migrationsDirectory = join(
  projectRoot,
  "services",
  "api",
  "prisma",
  "migrations",
);
const outputDirectory = join(projectRoot, "artifacts", "rollback");

// A UNICA barreira que separa o ensaio do banco de producao. Um banco de
// ensaio se chama `<algo>_rollback_drill`; qualquer outro nome e recusado antes
// de abrir conexao. Nao existe flag para desligar isto.
const DISPOSABLE_SUFFIX = "_rollback_drill";

// Pathspec com a magia `:(top)`: o script roda com cwd em `restaurant-os/`, e
// sem ela o git resolveria o caminho a partir dali e nao acharia nada.
const DEPLOYABLE_PATH = ":(top)restaurant-os";
const DEPLOYABLE_MIGRATION_PATH =
  ":(top)restaurant-os/services/api/prisma/migrations";
const MIGRATION_NAME_SEGMENT = 5;

// A IMPRESSAO DIGITAL DO SCHEMA. Uma linha de texto por fato estrutural, para
// que a comparacao entre dois instantes seja uma diferenca de CONJUNTOS e o
// erro possa nomear a coluna que faltou em vez de dizer "divergiu".
//
// O filtro do `not_null`: o PostgreSQL batiza a CHECK implicita de NOT NULL com
// o OID da tabela (`2200_16483_1_not_null`). Uma tabela derrubada e recriada
// pelo par down/forward ganha OID novo, e sem o filtro esse nome viraria uma
// diferenca fantasma em todo ensaio que mexe em tabela. A nulidade real
// continua provada pela linha `coluna|...|YES|NO` de information_schema.
const SCHEMA_FINGERPRINT_SQL = `
SELECT coalesce(string_agg(line, chr(10) ORDER BY line), '')
FROM (
  SELECT format('coluna|%s|%s|%s|%s|%s',
                table_name, column_name, data_type, is_nullable,
                coalesce(column_default, '~sem-default~')) AS line
    FROM information_schema.columns
   WHERE table_schema = 'public'
  UNION ALL
  SELECT format('constraint|%s|%s|%s',
                table_name, constraint_name, constraint_type)
    FROM information_schema.table_constraints
   WHERE table_schema = 'public'
     AND constraint_name !~ '^[0-9]+_[0-9]+_[0-9]+_not_null$'
  UNION ALL
  SELECT format('indice|%s|%s', tablename, indexdef)
    FROM pg_indexes
   WHERE schemaname = 'public'
  UNION ALL
  SELECT format('enum|%s|%s', t.typname, e.enumlabel)
    FROM pg_type t
    JOIN pg_enum e ON e.enumtypid = t.oid
    JOIN pg_namespace n ON n.oid = t.typnamespace
   WHERE n.nspname = 'public'
) fingerprint;
`;

const [domain, action] = process.argv.slice(2);

if (!domain || domain === "--help" || domain === "-h") {
  printHelp();
  process.exit(0);
}

try {
  if (domain === "migration" && action === "plan") await migrationPlan();
  else if (domain === "migration" && action === "execute")
    await migrationExecute();
  else if (domain === "deploy" && action === "plan") await deployPlan();
  else if (domain === "deploy" && action === "verify") await deployVerify();
  else {
    fail(`Comando desconhecido: ${domain} ${action ?? ""}. Use --help.`);
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

async function listMigrations() {
  const entries = await readdir(migrationsDirectory, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory() && /^\d{14}_/u.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

async function readMigrationSql(name) {
  return readFile(join(migrationsDirectory, name, "migration.sql"), "utf8");
}

async function migrationPlan() {
  const all = await listMigrations();
  const explicit = flagValue("--name");
  const last = Number(flagValue("--last") ?? 1);
  const selected = explicit
    ? [explicit]
    : all.slice(Math.max(0, all.length - Math.max(1, last)));

  const plans = [];
  for (const name of selected) {
    const sql = await readMigrationSql(name);
    plans.push(planMigrationRollback({ name, sql }));
  }

  await mkdir(outputDirectory, { recursive: true, mode: 0o700 });
  for (const plan of plans) {
    const target = join(outputDirectory, `${plan.name}.down.sql`);
    await writeFile(target, plan.downSql, { encoding: "utf8", mode: 0o600 });
    log(`plano gravado: artifacts/rollback/${plan.name}.down.sql`);
  }

  const summary = {
    version: 1,
    generatedAt: new Date().toISOString(),
    totalMigrationsInRepo: all.length,
    planned: plans.map((plan) => ({
      name: plan.name,
      verdict: plan.verdict,
      executable: plan.executable,
      statements: plan.statementCount,
      reversible: plan.reversibleCount,
      lossy: plan.lossyCount,
      blockers: plan.blockers.map((entry) => ({
        rule: entry.rule,
        statement: entry.statement.slice(0, 240),
        note: entry.note,
      })),
    })),
  };
  await writeFile(
    join(outputDirectory, "migration-rollback-plan.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
    { encoding: "utf8", mode: 0o600 },
  );

  console.log("");
  console.log("PLANO DE ROLLBACK DE MIGRATION");
  console.log(`migrations no repositorio : ${all.length}`);
  for (const plan of plans) {
    console.log("");
    console.log(`  ${plan.name}`);
    console.log(
      `    veredito   : ${plan.verdict}${plan.executable ? "" : " (sem SQL de volta executavel)"}`,
    );
    console.log(
      `    comandos   : ${plan.statementCount} (reversiveis ${plan.reversibleCount}, com perda ${plan.lossyCount}, bloqueios ${plan.blockerCount})`,
    );
    for (const blocker of plan.blockers.slice(0, 6)) {
      console.log(`    BLOQUEIO   : [${blocker.rule}] ${blocker.note}`);
      console.log(`                 ${blocker.statement.slice(0, 140)}`);
    }
    if (plan.blockerCount > 6) {
      console.log(`    ... e mais ${plan.blockerCount - 6} bloqueios.`);
    }
  }

  const blocked = plans.filter((plan) => !plan.executable);
  console.log("");
  if (blocked.length > 0) {
    console.log(
      `VEREDITO: ${blocked.length} de ${plans.length} migration(s) NAO voltam por SQL. Para elas a volta e RESTORE do backup imediatamente anterior (docs/recuperacao-rpo-rto.md).`,
    );
  } else {
    console.log(
      `VEREDITO: as ${plans.length} migration(s) tem SQL de volta derivado. Ensaie com "migration execute" antes de confiar nele.`,
    );
  }

  if (process.argv.includes("--require-reversible") && blocked.length > 0) {
    process.exitCode = 1;
  }
}

async function migrationExecute() {
  const databaseUrl =
    flagValue("--database-url") ?? process.env.DRILL_DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      "Informe --database-url=<url de banco DESCARTAVEL> (ou DRILL_DATABASE_URL).",
    );
  }
  assertDisposableDatabase(databaseUrl);

  const all = await listMigrations();
  const explicit = flagValue("--name");
  const last = Number(flagValue("--last") ?? 1);
  const selected = explicit
    ? [explicit]
    : all.slice(Math.max(0, all.length - Math.max(1, last)));
  for (const name of selected) {
    if (!all.includes(name)) {
      throw new Error(`Migration inexistente no repositorio: ${name}`);
    }
  }

  // PLANEJAR ANTES DE CONECTAR. A recusa de uma migration irreversivel precisa
  // acontecer com o banco intocado — se ela viesse depois da primeira query,
  // um ensaio de tres migrations poderia derrubar as duas primeiras e so entao
  // descobrir que a terceira nao volta, deixando o banco no meio do caminho.
  // Ordem inversa: a mais nova cai primeiro.
  const plans = [];
  for (const name of [...selected].reverse()) {
    const sql = await readMigrationSql(name);
    const plan = planMigrationRollback({ name, sql });
    if (!plan.executable) {
      throw new Error(
        `${name} e ${plan.verdict}: nao existe SQL de volta e NADA foi executado. ` +
          `A volta desta migration e restore de backup. Rode "migration plan --name=${name}" para ver os bloqueios.`,
      );
    }
    plans.push(plan);
  }

  if (process.argv.includes("--skip-reapply")) {
    throw new Error(
      "--skip-reapply nao existe. A reaplicacao forward E a prova: sem ela o ensaio " +
        "nao consegue distinguir um down completo de um down que reverteu 1 de 12 colunas.",
    );
  }

  const appliedBefore = await queryScalar(
    databaseUrl,
    `SELECT count(*)::text FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;`,
  );
  // O SCHEMA DE PARTIDA. Tudo o que vem depois e medido contra esta linha.
  const schemaBefore = await readSchemaFingerprint(databaseUrl);

  const steps = [];
  const report = {
    version: 2,
    executedAt: new Date().toISOString(),
    databaseSuffix: DISPOSABLE_SUFFIX,
    migrationsInRepo: all.length,
    appliedBefore,
    appliedAfter: null,
    steps,
    schemaProof: null,
    rtoMs: null,
    result: "reprovado",
    failure: null,
  };

  try {
    for (const plan of plans) {
      const name = plan.name;
      const startedAt = Date.now();
      await executeSql(databaseUrl, plan.downSql);
      const elapsedMs = Date.now() - startedAt;
      const stillApplied = await queryScalar(
        databaseUrl,
        `SELECT count(*)::text FROM "_prisma_migrations" WHERE migration_name = '${name.replaceAll("'", "''")}';`,
      );
      if (stillApplied !== "0") {
        throw new Error(
          `${name} continua registrada em _prisma_migrations depois do rollback.`,
        );
      }
      steps.push({ migration: name, direction: "down", elapsedMs });
      log(`rollback de ${name} concluido em ${elapsedMs}ms`);
    }

    const schemaAfterDown = await readSchemaFingerprint(databaseUrl);
    const undone = diffSchemaFingerprints(schemaBefore, schemaAfterDown);
    // Um down que nao muda o schema desfez NADA. Isso passava antes, porque a
    // linha de `_prisma_migrations` some do mesmo jeito.
    if (undone.removed.length === 0 && undone.added.length === 0) {
      throw new Error(
        "O rollback rodou sem alterar uma unica linha do schema. O arquivo de volta " +
          "apagou o registro da migration e nao desfez o que ela fez.",
      );
    }

    // A REAPLICACAO E A PROVA. Um down incompleto morre aqui com
    // `column already exists` (42701) — exatamente o incidente que o ensaio
    // existe para antecipar.
    const forwardStartedAt = Date.now();
    await run("pnpm", ["--filter", "api", "db:migrate:deploy"], {
      env: { ...process.env, DATABASE_URL: databaseUrl },
    });
    steps.push({
      migration: selected.join(","),
      direction: "forward",
      elapsedMs: Date.now() - forwardStartedAt,
    });
    log("reaplicacao forward concluida");

    const schemaAfterReapply = await readSchemaFingerprint(databaseUrl);
    const residue = diffSchemaFingerprints(schemaBefore, schemaAfterReapply);
    report.schemaProof = {
      linhasNoSchemaDePartida: countLines(schemaBefore),
      linhasRemovidasPeloRollback: undone.removed.length,
      linhasAdicionadasPeloRollback: undone.added.length,
      identicoDepoisDaReaplicacao: residue.equal,
      faltandoDepoisDaReaplicacao: residue.removed.slice(0, 20),
      sobrandoDepoisDaReaplicacao: residue.added.slice(0, 20),
    };
    if (!residue.equal) {
      throw new Error(
        `O schema NAO voltou ao ponto de partida depois de desfazer e reaplicar: ` +
          `${residue.removed.length} fato(s) faltando e ${residue.added.length} sobrando. ` +
          `Primeiro faltando: ${residue.removed[0] ?? "(nenhum)"}. ` +
          `Primeiro sobrando: ${residue.added[0] ?? "(nenhum)"}. ` +
          "O SQL de volta desta migration esta incompleto.",
      );
    }

    report.appliedAfter = await queryScalar(
      databaseUrl,
      `SELECT count(*)::text FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;`,
    );
    if (report.appliedAfter !== appliedBefore) {
      throw new Error(
        `Contagem de migrations aplicadas mudou: antes ${appliedBefore}, depois ${report.appliedAfter}.`,
      );
    }

    // O RTO e o tempo da VOLTA, nunca o do round-trip: quem esta no incidente
    // paga o down, nao a reaplicacao (que so existe aqui como prova).
    report.rtoMs = steps
      .filter((step) => step.direction === "down")
      .reduce((total, step) => total + step.elapsedMs, 0);
    report.result = "passed";
  } catch (error) {
    report.failure = error instanceof Error ? error.message : String(error);
    await writeDrillReport(report);
    throw error;
  }

  await writeDrillReport(report);
  console.log(JSON.stringify(report, null, 2));
  log(
    `RTO de rollback de migration medido: ${report.rtoMs}ms ` +
      `(schema provado: ${report.schemaProof.linhasRemovidasPeloRollback} fato(s) desfeitos e recriados sem residuo)`,
  );
}

async function writeDrillReport(report) {
  await mkdir(outputDirectory, { recursive: true, mode: 0o700 });
  await writeFile(
    join(
      outputDirectory,
      `migration-rollback-drill-${report.executedAt.replaceAll(":", "-")}.json`,
    ),
    `${JSON.stringify(report, null, 2)}\n`,
    { encoding: "utf8", mode: 0o600 },
  );
}

async function readSchemaFingerprint(databaseUrl) {
  // Passa por `psql()` como as outras duas: esta era a terceira chamada direta
  // e a mais importante — e ela que PROVA o rollback. Deixa-la fora do seletor
  // local/container faria o ensaio morrer justo depois de aplicar o down, com o
  // banco descartavel ja mexido e sem veredito.
  const result = await psql(
    databaseUrl,
    ["-tA", "-v", "ON_ERROR_STOP=1"],
    SCHEMA_FINGERPRINT_SQL,
  );
  if (result.code !== 0) {
    throw new Error(
      `Nao foi possivel ler a impressao digital do schema: ${result.stderr.trim()}`,
    );
  }
  return result.stdout.trim();
}

function countLines(fingerprint) {
  return fingerprint ? fingerprint.split("\n").filter(Boolean).length : 0;
}

/**
 * Diferenca de CONJUNTOS entre duas impressoes digitais de schema. Devolve o
 * que sumiu e o que apareceu, com o texto exato do fato — para que a mensagem
 * de erro possa dizer qual coluna ficou de fora em vez de "os schemas
 * divergem".
 */
function diffSchemaFingerprints(before, after) {
  const beforeLines = new Set(before.split("\n").filter(Boolean));
  const afterLines = new Set(after.split("\n").filter(Boolean));
  const removed = [...beforeLines].filter((line) => !afterLines.has(line));
  const added = [...afterLines].filter((line) => !beforeLines.has(line));
  return {
    removed: removed.sort(),
    added: added.sort(),
    equal: removed.length === 0 && added.length === 0,
  };
}

function assertDisposableDatabase(databaseUrl) {
  let url;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw new Error("--database-url nao e uma URL valida.");
  }
  const name = decodeURIComponent(url.pathname.replace(/^\//u, ""));
  if (!name.endsWith(DISPOSABLE_SUFFIX)) {
    throw new Error(
      `O ensaio so aceita banco cujo nome termine em "${DISPOSABLE_SUFFIX}". Recebido: "${name}". Nao existe flag para desligar esta recusa — crie o banco descartavel antes.`,
    );
  }
}

async function deployPlan() {
  const currentSource = await resolveCurrentArtifact();
  const current = currentSource.commit;
  const explicitTarget = flagValue("--target");
  const target = explicitTarget ?? (await previousDeployableCommit(current));

  const migrationsInWindow = (
    await git([
      "diff",
      "--name-only",
      `${target}..${current}`,
      "--",
      DEPLOYABLE_MIGRATION_PATH,
    ])
  )
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);

  const migrationDirectories = [
    ...new Set(
      migrationsInWindow
        .map((path) => path.split("/")[MIGRATION_NAME_SEGMENT])
        .filter((name) => name && /^\d{14}_/u.test(name)),
    ),
  ].sort();

  const artifactRollbackSafe = migrationDirectories.length === 0;

  const report = {
    version: 2,
    generatedAt: new Date().toISOString(),
    currentCommit: current,
    currentCommitSource: currentSource.source,
    publishedByOrigin: currentSource.published,
    targetCommit: target,
    migrationsBetween: migrationDirectories,
    artifactRollbackSafe,
    verdict: artifactRollbackSafe
      ? "ROLLBACK_DE_ARTEFATO_LIBERADO"
      : "ROLLBACK_DE_ARTEFATO_PROIBIDO",
  };

  await mkdir(outputDirectory, { recursive: true, mode: 0o700 });
  await writeFile(
    join(outputDirectory, "deploy-rollback-plan.json"),
    `${JSON.stringify(report, null, 2)}\n`,
    { encoding: "utf8", mode: 0o600 },
  );

  console.log("");
  console.log("PLANO DE ROLLBACK DE DEPLOY");
  console.log(`artefato atual   : ${current} (${currentSource.source})`);
  console.log(`artefato alvo    : ${target}`);
  console.log(
    `migrations entre : ${migrationDirectories.length === 0 ? "nenhuma" : migrationDirectories.join(", ")}`,
  );
  console.log("");

  if (!artifactRollbackSafe) {
    console.log(
      "VEREDITO: ROLLBACK DE ARTEFATO PROIBIDO. Ha migration aplicada entre o alvo e o atual;",
    );
    console.log(
      "voltar so o container faria codigo velho falar com schema novo. Caminhos validos:",
    );
    console.log(
      "  a) corrigir para a frente (nova release) — e o caminho padrao do runbook;",
    );
    console.log(
      "  b) rollback de migration ANTES do artefato, se o plano disser REVERSIVEL:",
    );
    for (const name of migrationDirectories.slice().reverse()) {
      console.log(
        `       node scripts/rollback-drill.mjs migration plan --name=${name}`,
      );
    }
    console.log(
      "  c) restore do backup imediatamente anterior (perde o que entrou depois).",
    );
  } else {
    console.log(
      "VEREDITO: ROLLBACK DE ARTEFATO LIBERADO. Nenhuma migration na janela; o schema do alvo e o de hoje.",
    );
  }

  console.log("");
  console.log("COMANDOS (executados por quem tem acesso ao painel/CLI):");
  console.log(
    `  1. Em um terminal, iniciar a medicao ANTES do Redeploy e deixa-la rodando:\n` +
      `       node scripts/rollback-drill.mjs deploy verify --sha=${target}`,
  );
  console.log("  2. Em outro terminal/janela, disparar a volta do artefato:");
  console.log(
    "       Railway > servico > Deployments > selecionar o deployment do SHA alvo > Redeploy",
  );
  console.log(
    "       O CLI `railway redeploy` NAO seleciona N-1: ele repete apenas o deployment mais recente.",
  );
  console.log(
    "  3. Quando a sonda terminar, registrar o RTO medido em docs/recuperacao-rpo-rto.md (tabela MEDIDO).",
  );
  console.log("");
  console.log(
    "Servicos que precisam voltar juntos: api, worker, worker-analytics, worker-outbound,",
  );
  console.log(
    "kafka-consumer, web, menu. Rollback parcial deixa duas versoes do mesmo contrato no ar.",
  );

  if (process.argv.includes("--require-safe") && !artifactRollbackSafe) {
    process.exitCode = 1;
  }
}

/**
 * QUEM E O "ARTEFATO ATUAL" — a pergunta que este comando respondia errado.
 *
 * Ate 08/08/2026 o default era `git rev-parse HEAD`, e o comando divulgado no
 * runbook (`pnpm rollback:deploy:plan`) usava esse default. Mas durante um
 * incidente producao esta ATRAS do HEAD — foi o estado medido em 07/08/2026,
 * com admin em `9cdca528`, storefront em `0ae13a57` e HEAD em `5ce6f6e2`: tres
 * SHAs, nenhum igual ao outro. O veredito passava a descrever a janela
 * HEAD..HEAD~1, que nao e a janela que alguem vai reverter, e podia emitir um
 * LIBERADO tranquilizador sobre uma janela sem migration enquanto a janela REAL
 * tinha duas.
 *
 * Agora o padrao e PERGUNTAR as origens. Sem rede, o comando para e pede o SHA
 * publicado — assumir HEAD e a resposta que produz o erro silencioso.
 */
async function resolveCurrentArtifact() {
  const explicit = flagValue("--current");
  if (explicit) {
    const commit = explicit === "HEAD" ? await gitHead() : explicit;
    await assertCommitExists(commit);
    return {
      commit,
      source:
        explicit === "HEAD" ? "HEAD local (informado a mao)" : "informado",
      published: null,
    };
  }

  const origins = [
    {
      id: "admin",
      origin:
        process.env.PUBLISHED_WEB_ORIGIN ??
        "https://restaurant-os.up.railway.app",
    },
    {
      id: "storefront",
      origin:
        process.env.PUBLISHED_STOREFRONT_ORIGIN ??
        "https://storefront-production-aa20.up.railway.app",
    },
  ];

  const published = {};
  for (const target of origins) {
    published[target.id] = await fetchPublishedCommit(target.origin);
  }

  const readable = Object.entries(published).filter(([, commit]) => commit);
  if (readable.length === 0) {
    throw new Error(
      "Nenhuma origem respondeu /version.json e nenhum --current foi informado. " +
        "Sem saber qual artefato esta no ar, o plano descreveria a janela errada. " +
        "Rode com --current=<sha publicado> (o SHA que voce vai reverter), " +
        "ou --current=HEAD se voce quer DE PROPOSITO a janela do HEAD local.",
    );
  }

  const distinct = [...new Set(readable.map(([, commit]) => commit))];
  // ORIGENS EM SHAS DIFERENTES NEM SEMPRE E DERIVA — corrigido em 29/08/2026.
  //
  // Ate hoje esta funcao exigia IGUALDADE entre as origens e recusava qualquer
  // diferenca. Sob `watchPatterns` da Railway, porem, cada servico so faz build
  // quando as ENTRADAS DELE mudam: um commit que toca apenas o admin deixa o
  // storefront no commit anterior, e as duas origens ficam em SHAs diferentes
  // com as duas CERTAS. `check-published-sha.mjs` ja tinha aprendido isso — o
  // cabecalho dele registra o FAIL falso que a versao crua produziu contra o
  // storefront em 09/08/2026 — e a regra antiga sobreviveu aqui.
  //
  // O efeito era pior que um alarme falso: em 29/08/2026 o `deploy plan` era
  // IMPOSSIVEL de rodar contra producao (admin=fb55cc9a, storefront=70c1f0ef,
  // ambos no ultimo commit das proprias entradas), e o unico ensaio que responde
  // "a volta do artefato cabe?" ficava indisponivel exatamente no dia em que
  // alguem precisaria dele.
  //
  // A pergunta certa nao e "sao iguais?", e sim "sao a MESMA LINHA DA
  // HISTORIA?". Se um dos commits descende de todos os outros, a frota esta
  // escalonada ao longo de um unico ramo e o artefato atual, para efeito de
  // janela de migration, e o MAIS NOVO — a escolha conservadora, porque a
  // janela `alvo..mais-novo` contem toda migration que qualquer origem ja viu.
  // Commits em ramos SEM parentesco continuam recusados: ali a divergencia e
  // real e planejar a volta sobre ela seria inventar uma janela.
  let commit;
  if (distinct.length === 1) {
    commit = distinct[0];
  } else {
    for (const candidate of distinct) await assertCommitExists(candidate);
    const newest = await descendantOfAll(distinct);
    if (!newest) {
      throw new Error(
        "As origens de producao servem commits SEM PARENTESCO entre si (" +
          readable.map(([id, c]) => `${id}=${c}`).join(" != ") +
          "). Nenhum deles descende dos outros, entao nao existe uma janela de " +
          "migration unica para planejar a volta: conserte a deriva primeiro " +
          "(pnpm check:published-sha) ou escolha o alvo a mao com --current=<sha>.",
      );
    }
    commit = newest;
    log(
      `origens escalonadas na mesma linha (${readable.map(([id, c]) => `${id}=${c.slice(0, 8)}`).join(", ")}); ` +
        `artefato atual = ${commit.slice(0, 8)}, o mais novo — janela conservadora.`,
    );
  }
  if (readable.length < origins.length) {
    const mute = Object.entries(published)
      .filter(([, commit]) => !commit)
      .map(([id]) => id);
    throw new Error(
      `Origem(ns) sem carimbo legivel: ${mute.join(", ")}. Uma origem muda pode estar ` +
        "servindo qualquer coisa, inclusive o artefato que voce quer reverter. " +
        "Informe --current=<sha publicado> depois de conferir no painel.",
    );
  }

  await assertCommitExists(commit);
  return {
    commit,
    source:
      distinct.length === 1
        ? "publicado pelas origens"
        : "publicado pelas origens (escalonadas; o mais novo)",
    published,
  };
}

/**
 * Devolve o commit que descende de TODOS os outros, ou null se a lista contiver
 * ramos sem parentesco. `git merge-base --is-ancestor A B` sai 0 quando A e
 * ancestral de B; um commit e ancestral de si mesmo, entao o candidato nao
 * precisa de caso especial contra ele proprio.
 */
async function descendantOfAll(commits) {
  for (const candidate of commits) {
    let cobreTodos = true;
    for (const other of commits) {
      if (other === candidate) continue;
      const result = await runCaptured(
        "git",
        ["merge-base", "--is-ancestor", other, candidate],
        {},
      );
      if (result.code !== 0) {
        cobreTodos = false;
        break;
      }
    }
    if (cobreTodos) return candidate;
  }
  return null;
}

async function assertCommitExists(commit) {
  const result = await runCaptured(
    "git",
    ["cat-file", "-e", `${commit}^{commit}`],
    {},
  );
  if (result.code !== 0) {
    throw new Error(
      `O commit ${commit} nao existe neste clone. Rode "git fetch --all" — sem o commit ` +
        "publicado no historico local nao da para listar as migrations da janela.",
    );
  }
}

function gitHead() {
  return git(["rev-parse", "HEAD"]).then((output) => output.trim());
}

async function previousDeployableCommit(current) {
  const output = await git([
    "log",
    "--format=%H",
    "-n",
    "2",
    current,
    "--",
    DEPLOYABLE_PATH,
  ]);
  const commits = output.split(/\r?\n/u).filter(Boolean);
  if (commits.length < 2) {
    throw new Error(
      "Nao ha commit anterior tocando restaurant-os para servir de alvo. Informe --target=<sha>.",
    );
  }
  return commits[1];
}

/**
 * O CRONOMETRO. RTO de deploy nao e o tempo do clique: e o tempo ate a origem
 * publica servir o artefato alvo. Ele so tem numero quando alguem executa uma
 * volta de verdade — por isso o comando existe separado do plano, e por isso
 * `docs/recuperacao-rpo-rto.md` guarda a coluna "medido" vazia ate alguem rodar.
 */
async function deployVerify() {
  const expected = (flagValue("--sha") ?? "").trim();
  if (!/^[0-9a-f]{7,40}$/iu.test(expected)) {
    throw new Error("Informe --sha=<commit publicado esperado>.");
  }
  const timeoutMs = Number(flagValue("--timeout") ?? 600_000);
  const intervalMs = Number(flagValue("--interval") ?? 5_000);
  const targets = [
    {
      id: "admin",
      origin:
        process.env.PUBLISHED_WEB_ORIGIN ??
        "https://restaurant-os.up.railway.app",
    },
    {
      id: "storefront",
      origin:
        process.env.PUBLISHED_STOREFRONT_ORIGIN ??
        "https://storefront-production-aa20.up.railway.app",
    },
  ];

  // LINHA DE BASE ANTES DO CRONOMETRO. Sem ela esta funcao produzia um numero
  // FALSO e convincente: apontada para um SHA que a origem JA servia, ela media
  // o tempo de uma requisicao HTTP (cerca de 1s) e gravava isso como "RTO de
  // rollback de deploy medido". O primeiro ensaio real de verdade demoraria
  // minutos e alguem ja teria prometido segundos. Um cronometro que comeca
  // depois da corrida nao mede a corrida.
  const baseline = {};
  for (const target of targets) {
    baseline[target.id] = await fetchPublishedCommit(target.origin);
  }
  const alreadyServing = targets.filter((target) =>
    matchesExpected(baseline[target.id], expected),
  );
  if (alreadyServing.length === targets.length) {
    console.log(
      JSON.stringify(
        {
          version: 2,
          measuredAt: new Date().toISOString(),
          expectedCommit: expected,
          baseline,
          rtoMs: null,
          result: "ja-publicado",
        },
        null,
        2,
      ),
    );
    fail(
      `As origens JA serviam ${expected} antes do ensaio. Nenhuma volta foi observada e nenhum RTO foi medido. ` +
        "Rode este comando IMEDIATAMENTE ANTES de disparar o rollback, nunca depois.",
    );
  }

  const startedAt = Date.now();
  const settled = new Map();
  for (const target of alreadyServing) {
    // Ja estava no alvo quando o ensaio comecou: entra como zero declarado, e
    // nao como uma volta que este script tenha visto acontecer.
    settled.set(target.id, 0);
  }
  let attempts = 0;

  while (Date.now() - startedAt < timeoutMs) {
    attempts += 1;
    for (const target of targets) {
      if (settled.has(target.id)) continue;
      const published = await fetchPublishedCommit(target.origin);
      if (matchesExpected(published, expected)) {
        settled.set(target.id, Date.now() - startedAt);
        log(
          `${target.id} servindo ${published} apos ${settled.get(target.id)}ms`,
        );
      }
    }
    if (settled.size === targets.length) break;
    await delay(intervalMs);
  }

  const observed = settled.size === targets.length;
  const rtoMs = observed ? Date.now() - startedAt : null;
  const report = {
    version: 2,
    measuredAt: new Date().toISOString(),
    expectedCommit: expected,
    baseline,
    originsAlreadyServingAtStart: alreadyServing.map((target) => target.id),
    attempts,
    perOrigin: Object.fromEntries(settled),
    rtoMs,
    result: observed ? "passed" : "timeout",
  };
  await mkdir(outputDirectory, { recursive: true, mode: 0o700 });
  await writeFile(
    join(
      outputDirectory,
      `deploy-rollback-rto-${report.measuredAt.replaceAll(":", "-")}.json`,
    ),
    `${JSON.stringify(report, null, 2)}\n`,
    { encoding: "utf8", mode: 0o600 },
  );
  console.log(JSON.stringify(report, null, 2));
  if (rtoMs === null) {
    fail(
      `Nem todas as origens serviram ${expected} dentro de ${timeoutMs}ms. RTO NAO medido.`,
    );
  }
  log(`RTO de rollback de deploy medido: ${rtoMs}ms`);
}

function matchesExpected(published, expected) {
  return (
    typeof published === "string" &&
    published.length >= 7 &&
    published.startsWith(expected.slice(0, 7))
  );
}

async function fetchPublishedCommit(origin) {
  const url = `${origin.replace(/\/+$/u, "")}/version.json`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { accept: "application/json" },
      cache: "no-store",
    });
    if (!response.ok) return null;
    const manifest = await response.json();
    return typeof manifest?.commit === "string" ? manifest.commit : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * COMO ESTE SCRIPT ALCANCA O POSTGRES — e por que precisou de dois caminhos.
 *
 * Ele nasceu chamando `psql` direto, assumindo o binario no PATH. Em 09/08/2026
 * isso apareceu como `spawn psql ENOENT` na maquina de desenvolvimento — e nao
 * era falta de configuracao: o `docker-compose.yml` do repositorio E a forma
 * documentada de ter Postgres aqui, e nele o `psql` mora DENTRO do container.
 * `postgres-backup.mjs`, o script irmao, sempre soube disso e fala por
 * `docker compose exec -T postgres psql`.
 *
 * O efeito pratico dessa assimetria nao foi pequeno: o ENSAIO de rollback de
 * migration ficou impossivel de executar na unica maquina onde ele seria
 * executado, e por isso o item continuou "parcial — o executavel existe, a
 * execucao nao" no veredito da auditoria. A lacuna era de FERRAMENTA, nao de
 * autorizacao nem de infraestrutura.
 *
 * A escolha e automatica e nesta ordem: `psql` local se existir (mais rapido, e
 * o caso do CI e de quem tem o cliente instalado); senao, o container do
 * compose. `DRILL_PSQL=docker|local` forca um dos dois — util para provar, no
 * CI, que o caminho do container tambem funciona.
 *
 * O SQL vai sempre por STDIN, nunca por `-c`: o SQL de volta de uma migration
 * passa de 15 KB e o limite de linha de comando do Windows quebraria de forma
 * intermitente, que e a pior forma de quebrar.
 */
async function resolvePsqlMode() {
  if (psqlModeCache) return psqlModeCache;
  const forced = (process.env.DRILL_PSQL ?? "").trim().toLowerCase();
  if (forced === "docker" || forced === "local") {
    psqlModeCache = forced;
    return psqlModeCache;
  }
  const probe = await runCaptured("psql", ["--version"], {}).catch(() => null);
  psqlModeCache = probe && probe.code === 0 ? "local" : "docker";
  return psqlModeCache;
}

/**
 * Dentro do container o `psql` nao alcanca `127.0.0.1:5432` do HOST — ali
 * `localhost` e o proprio container. Como o servico do compose E o Postgres, a
 * URL vira `localhost` de dentro dele, preservando usuario, senha e nome do
 * banco que o chamador escolheu. Host remoto NAO e reescrito: se alguem apontar
 * o ensaio para fora, tem de falhar em vez de silenciosamente bater no banco
 * local errado.
 */
function databaseUrlInsideContainer(databaseUrl) {
  const url = new URL(databaseUrl);
  const local = [
    "127.0.0.1",
    "localhost",
    "::1",
    "[::1]",
    "host.docker.internal",
  ];
  if (!local.includes(url.hostname)) return databaseUrl;
  url.hostname = "localhost";
  url.port = "5432";
  return url.toString();
}

async function psql(databaseUrl, extraArgs, sql) {
  const mode = await resolvePsqlMode();
  if (mode === "local") {
    return runCaptured("psql", [databaseUrl, ...extraArgs, "-f", "-"], {
      stdin: sql,
    });
  }
  return runCaptured(
    "docker",
    [
      "compose",
      "exec",
      "-T",
      "postgres",
      "psql",
      databaseUrlInsideContainer(databaseUrl),
      ...extraArgs,
      "-f",
      "-",
    ],
    { stdin: sql },
  );
}

async function executeSql(databaseUrl, sql) {
  const result = await psql(databaseUrl, ["-v", "ON_ERROR_STOP=1"], sql);
  if (result.code !== 0) {
    throw new Error(`psql falhou: ${result.stderr.trim()}`);
  }
  return result.stdout;
}

async function queryScalar(databaseUrl, sql) {
  const result = await psql(databaseUrl, ["-tA", "-v", "ON_ERROR_STOP=1"], sql);
  if (result.code !== 0) {
    throw new Error(`psql falhou: ${result.stderr.trim()}`);
  }
  return result.stdout.trim();
}

function git(args) {
  return runCaptured("git", args, {}).then((result) => {
    if (result.code !== 0) {
      throw new Error(`git ${args.join(" ")} falhou: ${result.stderr.trim()}`);
    }
    return result.stdout;
  });
}

function runCaptured(command, args, { stdin } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: projectRoot,
      env: process.env,
      stdio: [stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      shell: false,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", (error) => rejectPromise(error));
    // `close`: so depois de os pipes terminarem a saida capturada esta
    // inteira (ver `runCaptured` em scripts/lib/release-runner.mjs).
    child.once("close", (code) =>
      resolvePromise({ code: code ?? 1, stdout, stderr }),
    );
    if (stdin !== undefined) {
      child.stdin.end(stdin);
    }
  });
}

/**
 * `pnpm` no Windows e um shim `.cmd`, e `spawn` com `shell: false` nao executa
 * shim — morre com `ENOENT`, que parece "nao instalado" e e outra coisa. O
 * ensaio batia nisso DEPOIS de ja ter aplicado o down, com o banco descartavel
 * mexido e sem o veredito que so a reaplicacao forward da.
 *
 * O `shell: true` fica restrito ao Windows e a comandos SEM argumento vindo do
 * usuario (aqui e sempre a constante `pnpm --filter api db:migrate:deploy`);
 * ligar shell com argumento externo seria abrir injecao por aspas.
 *
 * A decisao e calculada DENTRO da funcao, e nao numa constante de modulo, de
 * proposito: o bloco `try` de topo deste arquivo roda antes do fim do modulo,
 * entao toda constante declarada aqui embaixo cai na zona morta temporal e
 * estoura com "Cannot access before initialization" — um erro que nao se parece
 * nem um pouco com o que e. Aconteceu duas vezes ao escrever esta correcao.
 */
function run(command, args, options = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: projectRoot,
      env: options.env ?? process.env,
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    child.once("error", rejectPromise);
    child.once("exit", (code) => {
      if ((code ?? 1) === 0) resolvePromise();
      else rejectPromise(new Error(`${command} falhou com codigo ${code}.`));
    });
  });
}

function flagValue(flag) {
  const entry = process.argv.find((argument) =>
    argument.startsWith(`${flag}=`),
  );
  return entry ? entry.slice(flag.length + 1) : undefined;
}

function delay(milliseconds) {
  return new Promise((resolvePromise) =>
    setTimeout(resolvePromise, milliseconds),
  );
}

function log(message) {
  console.log(`[rollback] ${message}`);
}

function fail(message) {
  console.error(`[rollback] ERRO: ${message}`);
  process.exit(1);
}

function printHelp() {
  console.log(`Ensaio de rollback do Restaurant OS

  node scripts/rollback-drill.mjs migration plan [--last=N] [--name=<dir>] [--require-reversible]
  node scripts/rollback-drill.mjs migration execute --database-url=<url ..._rollback_drill> [--last=N|--name=<dir>]
  node scripts/rollback-drill.mjs deploy plan [--current=<sha>] [--target=<sha>] [--require-safe]
  node scripts/rollback-drill.mjs deploy verify --sha=<sha> [--timeout=600000] [--interval=5000]

"migration plan" roda offline. "migration execute" exige psql e um banco cujo
nome termine em ${DISPOSABLE_SUFFIX}; ele SEMPRE reaplica o forward depois do
rollback, porque e a reaplicacao que prova que o down foi completo.

"deploy plan" pergunta as origens qual SHA esta publicado e usa esse como
artefato atual — ele NAO assume o HEAD local, que durante um incidente descreve
uma janela que ninguem vai reverter. Sem rede, informe --current=<sha publicado>
(ou --current=HEAD para pedir a janela do HEAD de proposito).

"deploy verify" exige rede e so produz numero depois de um rollback REAL.

Roteiro completo e tabela de RPO/RTO: ${resolve(projectRoot, "docs/recuperacao-rpo-rto.md")}`);
}
