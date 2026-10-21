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
 * O AUDITOR ERA CEGO AO REAL (corrigido em 29/08/2026). Ele so olhava
 * `artifacts/backups` — dumps LOCAIS, que so existem no clone de quem rodou
 * `pnpm db:backup:drill` a mao. Enquanto isso o programa ja tinha feito a coisa
 * de verdade: um restore de PRODUCAO, a partir do R2, com RPO de 13,68 h, RTO
 * de 34,3 s e a impressao digital financeira batendo
 * (`docs/releases/rel-00-restore-drill-20260821.json`, 21/08/2026). O auditor
 * nao sabia que aquilo existia, e por isso reprovava citando um ensaio local de
 * 09/08 sobre 178 migrations — mais fraco E mais velho que a evidencia que ele
 * estava ignorando.
 *
 * A evidencia REL-00 entra aqui com PRAZO DE VALIDADE (30 dias, o mesmo teto do
 * drill local) exatamente pelo motivo do cabecalho: um `.json` versionado
 * tambem nao expira sozinho. `status: "VERIFIED"` de 21/08 continuara dizendo
 * "VERIFIED" em 2027, e a unica coisa que impede um relatorio antigo de virar
 * promessa e alguem — aqui, este script — perguntar a idade dele.
 *
 * USO
 *   node scripts/check-recovery-readiness.mjs                # auditoria completa
 *   node scripts/check-recovery-readiness.mjs --coverage-only # so o eixo 1 (CI)
 *   node scripts/check-recovery-readiness.mjs --json
 *   node scripts/check-recovery-readiness.mjs --warn-only     # nunca reprova
 */

import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";
import { schemaIdentity } from "./lib/schema-identity.mjs";
import { assessLocalRecoveryEvidence } from "./lib/local-recovery-evidence.mjs";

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

/**
 * Teto de validade da evidencia REL-00 versionada, em dias.
 *
 * O MESMO numero do drill local, e de proposito: a evidencia de producao e mais
 * FORTE (restore de verdade, dinheiro conferido), nao mais DURAVEL. Um restore
 * feito ha 60 dias sobre um schema que ja andou 40 migrations diz tanto quanto
 * um drill local vencido — a diferenca e que ele PARECE dizer mais, e por isso
 * precisa da mesma pergunta de idade.
 */
export const MAX_PRODUCTION_EVIDENCE_AGE_DAYS = 30;

/**
 * ONDE A EVIDENCIA DE PRODUCAO MORA (09/10/2026).
 *
 * Ate aqui o auditor so lia `docs/releases/*.json`, e desde setembro todo
 * relatorio de restore/verify de producao foi versionado em
 * `docs/releases/evidence/` — o restore VERIFIED do schema 256 de 23/09
 * estava no repositorio e o auditor dizia "nenhuma evidencia". Agora le as
 * duas pastas, e o roteiro do dono (`docs/runbooks/blk-backup-001-fechamento.md`)
 * manda gravar em `docs/releases/evidence/`; o teste
 * `recovery-readiness-evidence-location.test.mjs` reprova se as duas pontas
 * divergirem de novo. O filtro continua o mesmo: so conta relatorio com
 * `environment: "production"` (ensaio local grava `staging`).
 */
export const PRODUCTION_EVIDENCE_DIRECTORIES = Object.freeze([
  "docs/releases",
  "docs/releases/evidence",
]);

const failures = [];
const notes = [];

async function main(argv = process.argv.slice(2)) {
  const coverageOnly = argv.includes("--coverage-only");
  const asJson = argv.includes("--json");
  const warnOnly = argv.includes("--warn-only");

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
  ).filter(
    (entry) => entry.isDirectory() && /^\d{14}_/u.test(entry.name),
  ).length;

  const report = {
    version: 2,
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
    const beforeLocalFreshness = failures.length;
    report.freshness = await auditDrillFreshness();
    const localDumpProblems = failures.splice(beforeLocalFreshness);
    report.productionEvidence = await loadProductionEvidence();
    report.localSchemaEvidence = assessLocalRecoveryEvidence(
      (await collectEvidenceDocuments()).documents,
      schemaIdentity(migrationsDirectory),
    );
    report.freshness.problems = localDumpProblems;
    if (
      report.localSchemaEvidence.restore?.counts &&
      report.freshness.dumps === 0
    )
      notes.push(
        "Sem dump avulso neste clone; o ensaio LOCAL versionado comprova a recuperacao deste schema com dados sinteticos.",
      );
    else failures.push(...localDumpProblems);
    for (const problem of report.productionEvidence.problems) {
      failures.push(problem);
    }

    // O VEREDITO DE COBERTURA SO PODE SAIR DEPOIS DAS DUAS LEITURAS. Antes ele
    // morava dentro do drill local e por isso media contra a evidencia mais
    // fraca disponivel, mesmo quando existia uma mais forte no repositorio.
    const verdict = restoreCoverageVerdict({
      migrationsInRepository,
      localDrillMigrations:
        report.freshness.drill?.migrationsAtDrillTime ?? null,
      productionRestore: report.productionEvidence.restore,
      localSchemaRestore: report.localSchemaEvidence.restore,
    });
    report.restoreCoverage = verdict;
    if (verdict.failure) failures.push(verdict.failure);
    report.productionRestoreCoverage = restoreCoverageVerdict({
      migrationsInRepository,
      productionRestore: report.productionEvidence.restore,
    });
    if (
      report.productionRestoreCoverage.failure &&
      report.productionRestoreCoverage.failure !== verdict.failure
    )
      failures.push(`PRODUCAO: ${report.productionRestoreCoverage.failure}`);

    report.recoveryObjectives = await buildObjectives(
      report.freshness,
      report.productionEvidence,
      await readRollbackDrills(),
    );
  }

  report.problems = [...failures];
  report.notes = [...notes];

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printHuman(report);
  }

  if (failures.length > 0 && !warnOnly) {
    process.exitCode = 1;
  }

  return report;
}

// Executa apenas como programa. Importado por `scripts/tests/`, o modulo so
// entrega as funcoes puras — sem ler disco, sem imprimir e sem mexer no
// `exitCode` do processo que o importou.
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}

/**
 * Le a evidencia REL-00 VERSIONADA de `docs/releases/` e `docs/releases/evidence/` e julga se ainda vale.
 *
 * Funcao PURA de proposito: recebe os documentos ja lidos e o relogio. E o que
 * torna possivel provar, sem tocar em disco e sem esperar 31 dias, que a
 * evidencia vence — que e justamente o comportamento que ninguem verifica e
 * que, quando falha, falha para o lado errado (silencio verde).
 *
 * O QUE CONTA COMO EVIDENCIA (fail-closed em cada degrau):
 *   - `status: "VERIFIED"` — qualquer outro valor e um ensaio que nao terminou.
 *   - `environment: "production"` — um restore de staging nao responde nada
 *     sobre o dado do cliente.
 *   - dentro do prazo. Fora do prazo NAO alimenta numero nenhum: vira problema
 *     com o motivo escrito, porque um RTO de 34 s medido ha um ano nao e o RTO
 *     de hoje.
 *   - para o restore, `migrationsMatch` e `financialFingerprintMatch` precisam
 *     ser `true`. Um restore que voltou as linhas e nao conferiu o dinheiro e
 *     exatamente o tipo de prova que este arquivo inteiro existe para recusar.
 */
export function assessProductionEvidence(
  documents,
  nowMs = Date.now(),
  maxAgeDays = MAX_PRODUCTION_EVIDENCE_AGE_DAYS,
) {
  const problems = [];

  const restore = pickNewest(
    documents.filter(
      ({ data }) =>
        typeof data?.rtoSeconds === "number" &&
        data?.environment === "production",
    ),
  );
  const backupVerify = pickNewest(
    documents.filter(
      ({ data }) =>
        data?.depth !== undefined &&
        data?.maxAgeHours !== undefined &&
        data?.environment === "production",
    ),
  );

  return {
    restore: judgeRestore(restore),
    backupVerify: judgeBackupVerify(backupVerify),
    problems,
  };

  function pickNewest(candidates) {
    return candidates
      .slice()
      .sort(
        (a, b) =>
          evidenceTime(a.data) - evidenceTime(b.data) ||
          a.file.localeCompare(b.file),
      )
      .pop();
  }

  function evidenceTime(data) {
    const stamp = data?.finishedAt ?? data?.verifiedAt ?? data?.startedAt;
    const parsed = stamp ? Date.parse(stamp) : Number.NaN;
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  function ageOf(data) {
    const at = evidenceTime(data);
    if (at === 0) return null;
    return Math.floor((nowMs - at) / 86_400_000);
  }

  function judgeRestore(entry) {
    if (!entry) return null;
    const { file, data } = entry;
    const ageDays = ageOf(data);
    const migrations = Number.parseInt(data.sentinels?.migrations ?? "", 10);
    const base = {
      file,
      status: data.status ?? null,
      environment: data.environment ?? null,
      finishedAt: data.finishedAt ?? null,
      ageDays,
      rpoHours: typeof data.rpoHours === "number" ? data.rpoHours : null,
      rtoMs:
        typeof data.rtoSeconds === "number"
          ? Math.round(data.rtoSeconds * 1000)
          : null,
      migrationsAtDrillTime: Number.isFinite(migrations) ? migrations : null,
      financialFingerprintMatch: data.financialFingerprintMatch === true,
      financialMetricsCompared: data.financialMetricsCompared ?? 0,
      counts: false,
    };

    if (data.status !== "VERIFIED") {
      problems.push(
        `Evidencia REL-00 de restore ${file} tem status "${data.status ?? "(ausente)"}", nao VERIFIED: ` +
          "um ensaio que nao terminou nao mede RPO nem RTO.",
      );
      return base;
    }
    if (ageDays === null) {
      problems.push(
        `Evidencia REL-00 de restore ${file} nao tem data de conclusao legivel: sem idade nao ha validade.`,
      );
      return base;
    }
    if (ageDays > maxAgeDays) {
      problems.push(
        `A evidencia REL-00 de restore de PRODUCAO (${file}) tem ${ageDays} dias (teto: ${maxAgeDays}). ` +
          "RPO/RTO de producao voltam a DESCONHECIDO ate um novo ensaio.",
      );
      return base;
    }
    if (!base.financialFingerprintMatch || data.migrationsMatch !== true) {
      problems.push(
        `A evidencia REL-00 de restore ${file} nao fecha as duas conferencias ` +
          `(migrations: ${data.migrationsMatch === true ? "ok" : "NAO"}, ` +
          `dinheiro: ${base.financialFingerprintMatch ? "ok" : "NAO"}): ` +
          "ela prova que algo voltou, nao que voltou inteiro.",
      );
      return base;
    }

    return { ...base, counts: true };
  }

  function judgeBackupVerify(entry) {
    if (!entry) return null;
    const { file, data } = entry;
    const ageDays = ageOf(data);
    const base = {
      file,
      status: data.status ?? null,
      environment: data.environment ?? null,
      depth: data.depth ?? null,
      finishedAt: data.finishedAt ?? null,
      ageDays,
      backupAgeHours: typeof data.ageHours === "number" ? data.ageHours : null,
      maxAgeHours: data.maxAgeHours ?? null,
      notProven: Array.isArray(data.notProven) ? data.notProven : [],
      counts: false,
    };

    if (data.status !== "VERIFIED") {
      problems.push(
        `Evidencia REL-00 de backup ${file} tem status "${data.status ?? "(ausente)"}", nao VERIFIED.`,
      );
      return base;
    }
    if (ageDays === null || ageDays > maxAgeDays) {
      problems.push(
        `A evidencia REL-00 de backup de PRODUCAO (${file}) ${
          ageDays === null
            ? "nao tem data legivel"
            : `tem ${ageDays} dias (teto: ${maxAgeDays})`
        }: a existencia do backup de producao volta a ser DESCONHECIDA.`,
      );
      return base;
    }

    return { ...base, counts: true };
  }
}

/**
 * Quantas migrations a MAIS FORTE das evidencias de restore exercitou.
 *
 * Existia como um `if` dentro da leitura do drill local, e por isso media
 * sempre contra o ensaio local — mesmo quando havia no repositorio um restore
 * de producao mais novo e mais completo. O numero que ele imprimia nao era
 * falso, era o numero errado: em 29/08/2026 acusava "54 migrations nunca
 * exercitadas" (232 menos as 178 do drill local de 09/08) enquanto o restore de
 * producao de 21/08 ja tinha exercitado 210.
 */
export function restoreCoverageVerdict({
  migrationsInRepository,
  localDrillMigrations = null,
  productionRestore = null,
  localSchemaRestore = null,
}) {
  const candidates = [];
  if (localSchemaRestore?.counts) {
    candidates.push({
      migrations: localSchemaRestore.migrationsAtDrillTime,
      source: `ensaio LOCAL com identidade do schema (${localSchemaRestore.file})`,
    });
  }
  if (typeof localDrillMigrations === "number") {
    candidates.push({
      migrations: localDrillMigrations,
      source: "drill local",
    });
  }
  if (productionRestore?.counts && productionRestore.migrationsAtDrillTime) {
    candidates.push({
      migrations: productionRestore.migrationsAtDrillTime,
      source: `restore de PRODUCAO (${productionRestore.file})`,
    });
  }

  if (candidates.length === 0) {
    return {
      migrationsExercised: null,
      source: null,
      uncovered: null,
      failure:
        "Nenhum restore — local ou de producao — exercitou o schema atual. " +
        "Nao ha evidencia de que as migrations de hoje voltam de um backup.",
    };
  }

  const strongest = candidates.reduce((best, entry) =>
    entry.migrations > best.migrations ? entry : best,
  );
  const uncovered = migrationsInRepository - strongest.migrations;

  // CONTAGEM MAIOR QUE O REPOSITORIO NAO E COBERTURA DE SOBRA: E EVIDENCIA
  // INCOMPARAVEL. Descoberto em 29/08/2026, medindo em vez de supondo.
  //
  // Este veredito compara NUMEROS quando a pergunta e de CONJUNTOS ("todas as
  // migrations do repositorio ja passaram por um restore?"). Enquanto o drill
  // ficou atras do repositorio a diferenca de contagem era um limite inferior
  // seguro. Mas um banco de origem que TAMBEM tenha migrations que o
  // repositorio nao tem quebra a equivalencia nos dois sentidos ao mesmo tempo.
  //
  // O caso real, medido no banco de desenvolvimento desta maquina: 235
  // migrations aplicadas contra 233 no repositorio — e a intersecao NAO era
  // total. Faltavam ali justamente as duas mais novas
  // (`20260829120000_logistica_reversa_ate_a_origem` e
  // `20260829130000_pos_core_a_capability_do_produto`) e sobravam QUATRO de um
  // ramo que ja nao existe. Um drill tirado desse banco reportaria 235, a conta
  // daria `233 - 235 = -2`, o `uncovered > 0` seria falso e o veredito ficaria
  // VERDE — declarando exercitadas exatamente as duas migrations que o dump
  // jamais conteve. O numero maior parecia folga e era deriva.
  //
  // Nao da para consertar isto comparando conjuntos aqui: o `.drill.json` grava
  // uma CONTAGEM, nao a lista de nomes (scripts/postgres-backup.mjs). Entao a
  // regra e a unica honesta com o dado disponivel — contagem acima do
  // repositorio significa "esta evidencia nao descreve o schema deste
  // repositorio", e evidencia incomparavel nunca vira aprovacao.
  if (uncovered < 0) {
    return {
      migrationsExercised: strongest.migrations,
      source: strongest.source,
      uncovered,
      failure:
        `A evidencia mais forte de restore (${strongest.source}) diz ter exercitado ` +
        `${strongest.migrations} migrations, e o repositorio tem apenas ${migrationsInRepository}. ` +
        "Contagem ACIMA do repositorio nao e cobertura de sobra: significa que o banco de origem " +
        "do dump tem migrations que este repositorio nao tem (ramo abandonado, ou schema a frente " +
        "da main) e que a contagem nao pode mais ser lida como cobertura — o mesmo banco pode " +
        "estar SEM as mais novas da main e ainda assim somar mais. Refaca o drill a partir de um " +
        "banco migrado exatamente para este repositorio.",
    };
  }

  return {
    migrationsExercised: strongest.migrations,
    source: strongest.source,
    uncovered,
    failure:
      uncovered > 0
        ? `A evidencia mais forte de restore (${strongest.source}) cobriu ${strongest.migrations} migrations ` +
          `e o repositorio tem ${migrationsInRepository}. ${uncovered} migrations estao sem evidencia valida de restore neste conjunto de provas.`
        : null,
  };
}

/** Le os JSON das pastas de evidencia; `file` sai relativo a `docs/releases`. */
export async function collectEvidenceDocuments(
  root = projectRoot,
  directories = PRODUCTION_EVIDENCE_DIRECTORIES,
  warn = (message) => notes.push(message),
) {
  const documents = [];
  let readable = 0;
  for (const directory of directories) {
    let files;
    try {
      files = await readdir(join(root, directory));
      readable += 1;
    } catch {
      continue;
    }
    const prefix = directory.replace(/^docs\/releases\/?/u, "");
    for (const file of files.filter((name) => name.endsWith(".json")).sort()) {
      const label = prefix ? `${prefix}/${file}` : file;
      try {
        documents.push({
          file: label,
          data: JSON.parse(await readFile(join(root, directory, file), "utf8")),
        });
      } catch {
        // Um JSON quebrado nao pode derrubar a auditoria inteira; ele
        // simplesmente nao e evidencia de nada.
        warn(`docs/releases/${label} nao e JSON legivel; ignorado.`);
      }
    }
  }
  return { documents, readable };
}

async function loadProductionEvidence() {
  const { documents, readable } = await collectEvidenceDocuments();
  if (readable === 0) {
    return {
      restore: null,
      backupVerify: null,
      problems: [
        "docs/releases e docs/releases/evidence nao existem: nenhuma evidencia REL-00 versionada neste clone.",
      ],
    };
  }
  return assessProductionEvidence(documents);
}

async function readRollbackDrills() {
  try {
    return await readdir(rollbackDirectory);
  } catch {
    return [];
  }
}

async function auditDrillFreshness() {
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
  // A comparacao de migrations NAO mora mais aqui: ela precisa enxergar
  // tambem a evidencia REL-00 de producao, e por isso saiu para
  // `restoreCoverageVerdict`, que roda depois das duas leituras.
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

async function buildObjectives(freshness, productionEvidence, rollbackFiles) {
  const restore = productionEvidence?.restore;
  const backupVerify = productionEvidence?.backupVerify;

  const objectives = {
    rpo: {
      backupLocalMedidoDias: freshness?.newestDumpAgeDays ?? null,
      // MEDIDO, nao mais DESCONHECIDO. O motivo antigo ("Railway exige plano
      // Pro") descrevia o mundo de 14/07/2026 e ficou para tras: o backup de
      // producao nao depende mais do plano da Railway — ele e feito pelo
      // servico proprio (`services/db-backup`) para o R2, cifrado com `age`.
      backupProducao: restore?.counts
        ? `${restore.rpoHours} h (MEDIDO em ${restore.finishedAt})`
        : "DESCONHECIDO",
      backupProducaoMotivo: restore?.counts
        ? `Evidencia REL-00 versionada: docs/releases/${restore.file} (${restore.ageDays} dias, teto ${MAX_PRODUCTION_EVIDENCE_AGE_DAYS}).`
        : "Nenhuma evidencia REL-00 de restore de producao valida em docs/releases nem em docs/releases/evidence.",
      backupProducaoVerificadoEm: backupVerify?.counts
        ? `docs/releases/${backupVerify.file} (backup com ${backupVerify.backupAgeHours} h, teto ${backupVerify.maxAgeHours} h)`
        : null,
    },
    rto: {
      restoreLocalMedidoMs: freshness?.drill?.restoreDurationMs ?? null,
      restoreProducaoMs: restore?.counts ? restore.rtoMs : null,
      restoreProducaoFonte: restore?.counts
        ? `docs/releases/${restore.file}`
        : null,
      rollbackDeMigrationMs: null,
      rollbackDeDeployMs: null,
    },
  };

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

  if (value.productionEvidence) {
    const { restore, backupVerify } = value.productionEvidence;
    console.log("");
    console.log(
      "2b. EVIDENCIA REL-00 DE PRODUCAO (docs/releases e docs/releases/evidence)",
    );
    console.log(
      `   restore de producao       : ${
        restore
          ? `${restore.file} (${restore.ageDays} dias, ${restore.counts ? "VALE" : "NAO VALE"})`
          : "(nenhuma)"
      }`,
    );
    if (restore?.counts) {
      console.log(
        `     migrations no restore   : ${restore.migrationsAtDrillTime}`,
      );
      console.log(
        `     dinheiro conferido      : SIM (${restore.financialMetricsCompared} metricas)`,
      );
    }
    console.log(
      `   verificacao do backup     : ${
        backupVerify
          ? `${backupVerify.file} (${backupVerify.ageDays} dias, ${backupVerify.counts ? "VALE" : "NAO VALE"})`
          : "(nenhuma)"
      }`,
    );
  }

  if (value.restoreCoverage) {
    console.log("");
    console.log("2c. COBERTURA DE RESTORE");
    console.log(
      `   evidencia mais forte      : ${value.restoreCoverage.source ?? "(nenhuma)"}`,
    );
    console.log(
      `   migrations exercitadas    : ${value.restoreCoverage.migrationsExercised ?? "DESCONHECIDO"} de ${value.migrationsInRepository}`,
    );
  }

  if (value.localSchemaEvidence?.restore) {
    const local = value.localSchemaEvidence.restore;
    console.log(
      `   ensaio LOCAL versionado   : ${local.file} (${local.counts ? "VALE para este schema" : local.reasons.join(", ")})`,
    );
    console.log(
      "   Este ensaio nao comprova recuperacao dos dados nem RPO/RTO de producao.",
    );
  }

  if (value.recoveryObjectives) {
    const { rpo, rto } = value.recoveryObjectives;
    console.log("");
    console.log("3. RPO / RTO");
    console.log(
      `   RPO backup local     : ${rpo.backupLocalMedidoDias === null ? "DESCONHECIDO" : `${rpo.backupLocalMedidoDias} dias (MEDIDO)`}`,
    );
    console.log(`   RPO producao         : ${rpo.backupProducao}`);
    console.log(`     fonte              : ${rpo.backupProducaoMotivo}`);
    if (rpo.backupProducaoVerificadoEm) {
      console.log(
        `     backup verificado  : ${rpo.backupProducaoVerificadoEm}`,
      );
    }
    console.log(
      `   RTO restore local    : ${rto.restoreLocalMedidoMs === null ? "DESCONHECIDO" : `${rto.restoreLocalMedidoMs} ms (MEDIDO)`}`,
    );
    console.log(
      `   RTO restore producao : ${rto.restoreProducaoMs === null ? "DESCONHECIDO" : `${rto.restoreProducaoMs} ms (MEDIDO em ${rto.restoreProducaoFonte})`}`,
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
