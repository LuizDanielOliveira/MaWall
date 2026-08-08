#!/usr/bin/env node
/**
 * AUDITORIA DE PRONTIDAO DE RECUPERACAO — a pergunta "este drill ainda vale?".
 *
 * O QUE ELE MEDE, EM VEZ DE AFIRMAR. Um relatorio de drill nao expira sozinho:
 * o `.drill.json` de 13/07/2026 continua dizendo `"result": "passed"` para
 * sempre, e por isso a auditoria encontrou um programa se apoiando num ensaio
 * feito sobre 40 migrations enquanto o `main` ja tinha 175. O arquivo nao
 * mentiu; ele so nao tinha como saber que o mundo andou. Este gate faz a
 * pergunta que o arquivo nao faz.
 *
 * TRES EIXOS
 *
 *   1. COBERTURA (roda sem Docker, sem dump, sem nada) — toda coluna `*Cents`
 *      do `schema.prisma` esta no contrato financeiro do restore? Uma coluna de
 *      dinheiro nova que nao entra no drill e a proxima geracao do mesmo furo.
 *      Este eixo e o unico que entra no CI, porque e o unico que independe de
 *      artefatos locais.
 *
 *   2. FRESCOR — o dump mais novo tem drill? O drill cobre o numero de
 *      migrations de HOJE? Ele validou DINHEIRO (v2) ou so contou linhas (v1)?
 *      Ha quantos dias ele foi feito?
 *
 *   3. RPO/RTO — quanto tempo de dado esta em risco e quanto tempo custa
 *      voltar, com a distincao explicita entre MEDIDO e DESCONHECIDO. Numero
 *      inventado aqui vira promessa quebrada num incidente.
 *
 * USO
 *   node scripts/check-recovery-readiness.mjs                # auditoria completa
 *   node scripts/check-recovery-readiness.mjs --coverage-only # so o eixo 1 (CI)
 *   node scripts/check-recovery-readiness.mjs --json
 *   node scripts/check-recovery-readiness.mjs --warn-only     # nunca reprova
 */

import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

import {
  FINANCIAL_TABLES,
  financialCoverageGaps,
} from "./lib/financial-fingerprint.mjs";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const backupDirectory = join(projectRoot, "artifacts", "backups");
const rollbackDirectory = join(projectRoot, "artifacts", "rollback");
const schemaPath = join(
  projectRoot,
  "services",
  "api",
  "prisma",
  "schema.prisma",
);
const migrationsDirectory = join(
  projectRoot,
  "services",
  "api",
  "prisma",
  "migrations",
);

// Um drill mais velho que isto nao e evidencia, e folclore. 30 dias e o teto
// declarado em docs/recuperacao-rpo-rto.md; mudar aqui exige mudar la.
const MAX_DRILL_AGE_DAYS = 30;

const coverageOnly = process.argv.includes("--coverage-only");
const asJson = process.argv.includes("--json");
const warnOnly = process.argv.includes("--warn-only");

const failures = [];
const notes = [];

const schema = await readFile(schemaPath, "utf8");
const coverage = financialCoverageGaps(schema);
if (!coverage.ok) {
  for (const entry of coverage.missingTables) {
    failures.push(
      `Tabela com dinheiro fora do drill: ${entry.table} (${entry.columns.join(", ")}). ` +
        `Adicione-a em scripts/lib/financial-fingerprint.mjs#FINANCIAL_TABLES.`,
    );
  }
  for (const entry of coverage.missingColumns) {
    failures.push(
      `Coluna de centavos fora do drill: ${entry.table}.${entry.column}.`,
    );
  }
  for (const table of coverage.staleTables) {
    failures.push(
      `O contrato financeiro cita a tabela ${table}, que nao existe mais no schema.`,
    );
  }
  for (const entry of coverage.staleColumns) {
    failures.push(
      `O contrato financeiro cita ${entry.table}.${entry.column}, que nao existe mais no schema.`,
    );
  }
}

const migrationsInRepository = (
  await readdir(migrationsDirectory, { withFileTypes: true })
).filter((entry) => entry.isDirectory() && /^\d{14}_/u.test(entry.name)).length;

const report = {
  version: 1,
  auditedAt: new Date().toISOString(),
  coverage: {
    tablesUnderFinancialValidation: FINANCIAL_TABLES.length,
    moneyColumnsUnderFinancialValidation: FINANCIAL_TABLES.reduce(
      (total, entry) => total + entry.money.length,
      0,
    ),
    ok: coverage.ok,
    gaps: coverage,
  },
  migrationsInRepository,
};

if (!coverageOnly) {
  report.freshness = await auditDrillFreshness(migrationsInRepository);
  report.recoveryObjectives = await buildObjectives(report.freshness);
}

if (asJson) {
  console.log(JSON.stringify(report, null, 2));
} else {
  printHuman(report);
}

if (failures.length > 0 && !warnOnly) {
  process.exitCode = 1;
}

async function auditDrillFreshness(repositoryMigrations) {
  let files;
  try {
    files = await readdir(backupDirectory);
  } catch {
    failures.push(
      "artifacts/backups nao existe: nenhum backup local foi criado neste clone. Rode pnpm db:backup:drill.",
    );
    return { dumps: 0, newestDump: null, drill: null };
  }

  const dumps = files.filter((file) => file.endsWith(".dump")).sort();
  if (dumps.length === 0) {
    failures.push(
      "Nenhum arquivo .dump em artifacts/backups. Rode pnpm db:backup:drill.",
    );
    return { dumps: 0, newestDump: null, drill: null };
  }

  const newest = dumps[dumps.length - 1];
  const newestStat = await stat(join(backupDirectory, newest));
  const ageDays = daysSince(newestStat.mtime);

  const freshness = {
    dumps: dumps.length,
    newestDump: newest,
    newestDumpAgeDays: ageDays,
    drill: null,
    dumpsWithoutDrill: [],
  };

  for (const dump of dumps) {
    if (!files.includes(`${dump}.drill.json`)) {
      freshness.dumpsWithoutDrill.push(dump);
    }
  }
  if (freshness.dumpsWithoutDrill.includes(newest)) {
    failures.push(
      `O dump mais novo (${newest}) NAO tem .drill.json: ele nunca foi restaurado nem verificado. ` +
        `Rode: pnpm db:restore:drill artifacts/backups/${newest}`,
    );
  }

  const drillFiles = files
    .filter((file) => file.endsWith(".drill.json"))
    .sort();
  if (drillFiles.length === 0) {
    failures.push("Nenhum .drill.json em artifacts/backups.");
    return freshness;
  }

  const newestDrillFile = drillFiles[drillFiles.length - 1];
  const drill = JSON.parse(
    await readFile(join(backupDirectory, newestDrillFile), "utf8"),
  );
  const drillStat = await stat(join(backupDirectory, newestDrillFile));
  const drillAgeDays = daysSince(
    drill.testedAt ? new Date(drill.testedAt) : drillStat.mtime,
  );
  const drillMigrations =
    drill.migrationsInRepository ?? drill.snapshot?.migrations ?? null;

  freshness.drill = {
    file: newestDrillFile,
    testedAt: drill.testedAt ?? null,
    ageDays: drillAgeDays,
    reportVersion: drill.version ?? 1,
    migrationsAtDrillTime: drillMigrations,
    validatedFinancially: Boolean(drill.financialValidation),
    financialMetrics: drill.financialValidation?.comparedMetrics ?? 0,
    // De onde veio a REFERENCIA da comparacao. `origem-ao-vivo` nao existe mais:
    // ela comparava o arquivo (instante T) com o banco de agora (T+Delta) e
    // chamava qualquer escrita da janela de "backup corrompido".
    financialReferenceSource:
      drill.financialValidation?.referenceSource ?? null,
    restoreDurationMs: drill.restoreDurationMs ?? null,
  };

  if (drillAgeDays > MAX_DRILL_AGE_DAYS) {
    failures.push(
      `O drill mais recente tem ${drillAgeDays} dias (teto: ${MAX_DRILL_AGE_DAYS}). Evidencia vencida.`,
    );
  }
  if (drillMigrations !== null && drillMigrations !== repositoryMigrations) {
    failures.push(
      `O drill cobriu ${drillMigrations} migrations e o repositorio tem ${repositoryMigrations}. ` +
        `${repositoryMigrations - drillMigrations} migrations nunca foram exercitadas num restore.`,
    );
  }
  if (!drill.financialValidation) {
    failures.push(
      drill.financialReferenceMissing
        ? `${newestDrillFile} rodou em modo estrutura-apenas (${drill.financialReferenceMissing}): ` +
            "ele provou que as linhas voltaram e NAO provou que o dinheiro voltou. " +
            "Gere um backup novo com pnpm db:backup para que o manifesto carregue a referencia."
        : `${newestDrillFile} e um relatorio v${drill.version ?? 1}: ele comparou CONTAGENS, nunca somas de dinheiro. ` +
            "Um restore com valores corrompidos teria passado nele.",
    );
  }

  // O MANIFESTO DO DUMP MAIS NOVO E A REFERENCIA DE TODO DRILL FUTURO. Sem ela
  // o drill nao tem contra o que comparar o dinheiro, e o unico veredito
  // possivel e estrutural.
  if (files.includes(`${newest}.manifest.json`)) {
    const manifest = JSON.parse(
      await readFile(join(backupDirectory, `${newest}.manifest.json`), "utf8"),
    );
    freshness.newestManifest = {
      version: manifest.version ?? 1,
      hasFinancialReference: Boolean(manifest.financial),
      referenceStatus: manifest.financialReference?.status ?? "ausente",
    };
    if (!manifest.financial) {
      failures.push(
        `O manifesto de ${newest} nao carrega impressao digital financeira ` +
          `(${freshness.newestManifest.referenceStatus}): nenhum drill sobre este dump consegue ` +
          "afirmar quanto dinheiro ele deveria conter.",
      );
    }
  } else {
    freshness.newestManifest = null;
    failures.push(`O dump mais novo (${newest}) nao tem .manifest.json.`);
  }

  return freshness;
}

async function buildObjectives(freshness) {
  const objectives = {
    rpo: {
      backupLocalMedidoDias: freshness?.newestDumpAgeDays ?? null,
      backupProducao: "DESCONHECIDO",
      backupProducaoMotivo:
        "Nenhum dump de producao existe. Railway exige plano Pro para backup/PITR (docs/backup-e-restore.md).",
    },
    rto: {
      restoreLocalMedidoMs: freshness?.drill?.restoreDurationMs ?? null,
      restoreProducaoMs: null,
      rollbackDeMigrationMs: null,
      rollbackDeDeployMs: null,
    },
  };

  let rollbackFiles = [];
  try {
    rollbackFiles = await readdir(rollbackDirectory);
  } catch {
    rollbackFiles = [];
  }

  const migrationDrills = rollbackFiles
    .filter((file) => file.startsWith("migration-rollback-drill-"))
    .sort();
  if (migrationDrills.length > 0) {
    const latest = JSON.parse(
      await readFile(
        join(rollbackDirectory, migrationDrills[migrationDrills.length - 1]),
        "utf8",
      ),
    );
    objectives.rto.rollbackDeMigrationMs = latest.rtoMs ?? null;
  } else {
    notes.push(
      "Rollback de migration: NUNCA EXECUTADO. O plano existe (node scripts/rollback-drill.mjs migration plan); o ensaio exige PostgreSQL.",
    );
  }

  const deployDrills = rollbackFiles
    .filter((file) => file.startsWith("deploy-rollback-rto-"))
    .sort();
  if (deployDrills.length > 0) {
    const latest = JSON.parse(
      await readFile(
        join(rollbackDirectory, deployDrills[deployDrills.length - 1]),
        "utf8",
      ),
    );
    objectives.rto.rollbackDeDeployMs = latest.rtoMs ?? null;
  } else {
    notes.push(
      "Rollback de deploy: NUNCA EXECUTADO. Exige acesso ao painel/CLI da Railway (docs/recuperacao-rpo-rto.md).",
    );
  }

  return objectives;
}

function daysSince(date) {
  return Math.floor((Date.now() - new Date(date).getTime()) / 86_400_000);
}

function printHuman(value) {
  console.log("AUDITORIA DE PRONTIDAO DE RECUPERACAO");
  console.log("");
  console.log("1. COBERTURA FINANCEIRA DO RESTORE");
  console.log(
    `   tabelas com dinheiro no contrato : ${value.coverage.tablesUnderFinancialValidation}`,
  );
  console.log(
    `   colunas de centavos somadas      : ${value.coverage.moneyColumnsUnderFinancialValidation}`,
  );
  console.log(
    `   schema.prisma coberto por inteiro: ${value.coverage.ok ? "SIM" : "NAO"}`,
  );

  if (value.freshness) {
    console.log("");
    console.log("2. FRESCOR DO DRILL");
    console.log(
      `   migrations no repositorio : ${value.migrationsInRepository}`,
    );
    console.log(`   dumps locais              : ${value.freshness.dumps}`);
    console.log(
      `   dump mais novo            : ${value.freshness.newestDump ?? "(nenhum)"}` +
        (value.freshness.newestDumpAgeDays === undefined
          ? ""
          : ` (${value.freshness.newestDumpAgeDays} dias)`),
    );
    if (value.freshness.dumpsWithoutDrill?.length > 0) {
      console.log(
        `   dumps SEM drill           : ${value.freshness.dumpsWithoutDrill.join(", ")}`,
      );
    }
    if (value.freshness.drill) {
      const drill = value.freshness.drill;
      console.log(`   drill mais recente        : ${drill.file}`);
      console.log(`     idade                   : ${drill.ageDays} dias`);
      console.log(
        `     migrations no drill     : ${drill.migrationsAtDrillTime}`,
      );
      console.log(
        `     validou DINHEIRO        : ${drill.validatedFinancially ? `SIM (${drill.financialMetrics} metricas, referencia ${drill.financialReferenceSource})` : "NAO"}`,
      );
    }
    if (value.freshness.newestManifest) {
      console.log(
        `   referencia no manifesto   : ${value.freshness.newestManifest.hasFinancialReference ? "SIM" : `NAO (${value.freshness.newestManifest.referenceStatus})`}`,
      );
    }
  }

  if (value.recoveryObjectives) {
    const { rpo, rto } = value.recoveryObjectives;
    console.log("");
    console.log("3. RPO / RTO");
    console.log(
      `   RPO backup local     : ${rpo.backupLocalMedidoDias === null ? "DESCONHECIDO" : `${rpo.backupLocalMedidoDias} dias (MEDIDO)`}`,
    );
    console.log(`   RPO producao         : ${rpo.backupProducao}`);
    console.log(
      `   RTO restore local    : ${rto.restoreLocalMedidoMs === null ? "DESCONHECIDO" : `${rto.restoreLocalMedidoMs} ms (MEDIDO)`}`,
    );
    console.log(
      `   RTO restore producao : ${rto.restoreProducaoMs === null ? "DESCONHECIDO" : `${rto.restoreProducaoMs} ms`}`,
    );
    console.log(
      `   RTO rollback migration: ${rto.rollbackDeMigrationMs === null ? "DESCONHECIDO" : `${rto.rollbackDeMigrationMs} ms (MEDIDO)`}`,
    );
    console.log(
      `   RTO rollback deploy   : ${rto.rollbackDeDeployMs === null ? "DESCONHECIDO" : `${rto.rollbackDeDeployMs} ms (MEDIDO)`}`,
    );
  }

  if (notes.length > 0) {
    console.log("");
    console.log("NOTAS");
    for (const note of notes) console.log(`   - ${note}`);
  }

  console.log("");
  if (failures.length === 0) {
    console.log("VEREDITO: prontidao de recuperacao em dia.");
    return;
  }
  console.log(`VEREDITO: ${failures.length} problema(s) de prontidao:`);
  for (const failure of failures) console.log(`   - ${failure}`);
  console.log("");
  console.log("Roteiro de conserto: docs/recuperacao-rpo-rto.md");
}
