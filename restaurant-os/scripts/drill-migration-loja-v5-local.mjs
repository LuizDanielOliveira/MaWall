#!/usr/bin/env node
/**
 * ENSAIO LOCAL DA JANELA LOJA APP V5 — 278 -> 296 migrations, com dados.
 *
 * O manifesto beta declarava `migrationCount: 278` (head
 * `20260929020000_payment_settlement_reconciliation`) e a arvore tem 296. As
 * 18 novas (`20260929100000_loja_app_v5_vitrine` ...
 * `20261003120000_loja_r4_agendamento_desligado`) nunca tinham sido ensaiadas
 * juntas sobre um banco N-1 com linhas. Este runner faz isso num PostgreSQL
 * LOCAL e descartavel, sem tocar em producao, e grava um recibo versionavel:
 *
 *   (a) aplica o historico N-1 EXATO do commit base (`git archive`) com o
 *       `prisma migrate deploy` instalado, semeia linhas representativas e
 *       aplica as 18 UMA A UMA pelo mesmo `migrate deploy` (o caminho de
 *       producao), conferindo depois de cada uma que nenhuma linha sumiu e
 *       que nenhuma constraint ficou `NOT VALID`;
 *   (b) prova os backfills de dados (as duas `UPDATE` e o `INSERT ... SELECT`
 *       da identidade persistente) contra uma matriz de casos, e reexecuta as
 *       duas `UPDATE` byte a byte para provar que a segunda passada nao muda
 *       nada;
 *   (c) gera o client Prisma do commit N-1 e o usa contra o schema 296: le
 *       todos os modelos N-1 e escreve nas tabelas alteradas pela janela —
 *       e o que aconteceria num rollback de artefato sem down de schema.
 *
 * Nada aqui decide promocao nem registra excecao de politica: as tuplas das
 * escritas de dados vao para o recibo, e quem as aceita e a revisao.
 *
 * Uso (PostgreSQL local com trust, banco proprio com prefixo `rel_`):
 *
 *   node scripts/drill-migration-loja-v5-local.mjs \
 *     --admin-url=postgresql://postgres@127.0.0.1:5432/postgres \
 *     --database=rel_lojav5_drill \
 *     --report=docs/releases/evidence/<arquivo-novo>.json
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createGitRunner } from "./lib/release-runner.mjs";
import { migrationPolicyFindings } from "./lib/release-candidate.mjs";
import {
  alterTableActions,
  classifyStatement,
  planMigrationRollback,
  splitSqlStatements,
} from "./lib/migration-rollback.mjs";

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPOSITORY_ROOT = resolve(PROJECT_ROOT, "..");
const API_ROOT = join(PROJECT_ROOT, "services", "api");
const requireApi = createRequire(join(API_ROOT, "package.json"));
const pg = requireApi("pg");
const PRISMA_CLI = requireApi.resolve("prisma/build/index.js");
const PRISMA_DIR = "restaurant-os/services/api/prisma";

const N1_DEFAULT_SHA = "df8bfda7c70db3a18a1f089b885421d70597cbf3";
const N1_HEAD = "20260929020000_payment_settlement_reconciliation";
const N1_COUNT = 278;
const CANDIDATE_COUNT = 296;
const PUBLISHED_DEFAULT_SHA = "d706326356b77591fa6f98be336cec7a7c2583ff";
const OPTIN = "20261002180000_loja_r1_optin_legado";
const SCHEDULE = "20261003120000_loja_r4_agendamento_desligado";
const IDENTITY = "20261001005000_customer_persistent_identity";
const VITRINE = "20260929100000_loja_app_v5_vitrine";

// Declarado ANTES do bloco de topo: o `try` abaixo roda antes do fim do
// modulo, e uma constante declarada depois dele cai na zona morta temporal.
const SEEDED_TABLES = [
  "Tenant",
  "Branch",
  "BranchSettings",
  "Category",
  "Product",
  "ModifierGroup",
  "Modifier",
  "Courier",
  "Coupon",
  "Customer",
  "PublicOrderTicket",
];

const options = parseArguments(process.argv.slice(2));
const git = createGitRunner({ cwd: REPOSITORY_ROOT });
const report = {
  schema: "mawall-migration-window-review/1",
  status: "RUNNING",
  startedAt: new Date().toISOString(),
  finishedAt: null,
  scope:
    "LOCAL_POSTGRES_SYNTHETIC_ROWS_NOT_PRODUCTION_DATA_NOT_PROMOTION_PROOF",
  runner: {
    node: process.versions.node,
    platform: `${process.platform}-${process.arch}`,
    prisma: requireApi("prisma/package.json").version,
    postgresServer: null,
    script: relative(PROJECT_ROOT, fileURLToPath(import.meta.url)),
    scriptSha256: null,
  },
  window: null,
  steps: [],
  checks: [],
  policy: null,
  rollback: null,
  publishedSha: null,
  failure: null,
};
const work = await mkdtemp(join(tmpdir(), "mawall-lojav5-"));
let admin = null;
let db = null;

try {
  report.runner.scriptSha256 = sha256(
    await readFile(fileURLToPath(import.meta.url)),
  );
  const reportHandle = await reserveReport(options.report);
  const candidateSha = (await git(["rev-parse", options.candidateSha])).trim();
  const n1Sha = (await git(["rev-parse", options.n1Sha])).trim();

  // --- exportacoes por blob de commit, nunca da arvore de trabalho --------
  const n1Root = join(work, "n1");
  const candidateRoot = join(work, "candidate");
  await exportPrisma(n1Sha, n1Root);
  await exportPrisma(candidateSha, candidateRoot);
  const n1Migrations = await migrationNames(join(n1Root, PRISMA_DIR));
  const candidateMigrations = await migrationNames(
    join(candidateRoot, PRISMA_DIR),
  );
  if (n1Migrations.length !== N1_COUNT || n1Migrations.at(-1) !== N1_HEAD) {
    throw new Error(
      `N-1 ${n1Sha} nao e o schema ${N1_COUNT}/${N1_HEAD}: ${n1Migrations.length}/${n1Migrations.at(-1)}`,
    );
  }
  if (candidateMigrations.length !== CANDIDATE_COUNT) {
    throw new Error(
      `candidato ${candidateSha} tem ${candidateMigrations.length} migrations, esperado ${CANDIDATE_COUNT}`,
    );
  }
  const migrationHashes = {};
  for (const name of candidateMigrations) {
    migrationHashes[name] = sha256(
      await readFile(
        join(candidateRoot, PRISMA_DIR, "migrations", name, "migration.sql"),
      ),
    );
  }
  const historyRewritten = [];
  for (const name of n1Migrations) {
    const n1Hash = sha256(
      await readFile(
        join(n1Root, PRISMA_DIR, "migrations", name, "migration.sql"),
      ),
    );
    if (migrationHashes[name] !== n1Hash) historyRewritten.push(name);
  }
  const windowMigrations = candidateMigrations.slice(N1_COUNT);
  if (
    historyRewritten.length > 0 ||
    candidateMigrations.slice(0, N1_COUNT).join("\n") !==
      n1Migrations.join("\n")
  ) {
    throw new Error(
      `historico N-1 reescrito no candidato: ${historyRewritten.join(",")}`,
    );
  }
  report.window = {
    n1Sha,
    n1Head: N1_HEAD,
    n1Count: N1_COUNT,
    candidateSha,
    candidateHead: candidateMigrations.at(-1),
    candidateCount: candidateMigrations.length,
    historyIdenticalBytes: true,
    migrations: windowMigrations.map((name) => ({
      name,
      sha256: migrationHashes[name],
    })),
  };

  // --- banco descartavel ---------------------------------------------------
  admin = new pg.Client({ connectionString: options.adminUrl });
  await admin.connect();
  report.runner.postgresServer = (
    await admin.query("SHOW server_version")
  ).rows[0].server_version;
  await admin.query(`DROP DATABASE IF EXISTS "${options.database}"`);
  await admin.query(`CREATE DATABASE "${options.database}"`);
  const databaseUrl = withDatabase(options.adminUrl, options.database);

  // --- N-1 exato pelo prisma instalado ---------------------------------------
  await writePrismaConfig(n1Root);
  const n1Deploy = await prisma(
    ["migrate", "deploy", "--config", "prisma.config.mjs"],
    {
      cwd: n1Root,
      databaseUrl,
    },
  );
  db = new pg.Client({ connectionString: databaseUrl });
  await db.connect();
  const applied = await appliedMigrations();
  check(
    "n1-history-applied-by-prisma",
    n1Deploy.code === 0 &&
      applied.length === N1_COUNT &&
      applied.at(-1) === N1_HEAD,
    { applied: applied.length, head: applied.at(-1) },
  );

  await seedAtN1();
  const baseline = await rowCounts();
  check(
    "n1-fixture-seeded",
    Object.values(baseline).every((count) => count > 0),
    {
      rowCounts: baseline,
    },
  );

  // --- as 18, uma a uma, pelo migrate deploy ---------------------------------
  const stageRoot = join(work, "stage");
  const stageMigrations = join(stageRoot, PRISMA_DIR, "migrations");
  await mkdir(stageMigrations, { recursive: true });
  await copyFile(
    join(candidateRoot, PRISMA_DIR, "schema.prisma"),
    join(stageRoot, PRISMA_DIR, "schema.prisma"),
  );
  await copyFile(
    join(candidateRoot, PRISMA_DIR, "migrations", "migration_lock.toml"),
    join(stageMigrations, "migration_lock.toml"),
  );
  for (const name of n1Migrations) {
    await cp(
      join(candidateRoot, PRISMA_DIR, "migrations", name),
      join(stageMigrations, name),
      { recursive: true },
    );
  }
  await writePrismaConfig(stageRoot);
  let expectedCounts = { ...baseline };
  for (const name of windowMigrations) {
    await beforeStep(name);
    expectedCounts = await rowCounts();
    await cp(
      join(candidateRoot, PRISMA_DIR, "migrations", name),
      join(stageMigrations, name),
      { recursive: true },
    );
    const started = performance.now();
    const deploy = await prisma(
      ["migrate", "deploy", "--config", "prisma.config.mjs"],
      { cwd: stageRoot, databaseUrl },
    );
    const durationMs = Math.round(performance.now() - started);
    const row = (
      await db.query(
        `SELECT checksum, finished_at IS NOT NULL AS finished, rolled_back_at IS NULL AS live
           FROM "_prisma_migrations" WHERE migration_name = $1`,
        [name],
      )
    ).rows[0];
    const countsAfter = await rowCounts();
    const lost = Object.entries(expectedCounts)
      .filter(([table, count]) => (countsAfter[table] ?? 0) < count)
      .map(([table]) => table);
    const notValid = (
      await db.query(
        `SELECT conrelid::regclass::text AS t, conname FROM pg_constraint WHERE NOT convalidated ORDER BY 1, 2`,
      )
    ).rows.map((entry) => `${entry.t}.${entry.conname}`);
    const status =
      deploy.code === 0 &&
      row?.finished === true &&
      row?.live === true &&
      row.checksum === migrationHashes[name] &&
      lost.length === 0 &&
      notValid.length === 0
        ? "PASS"
        : "FAIL";
    report.steps.push({
      migration: name,
      status,
      durationMs,
      prismaChecksumMatchesFile: row?.checksum === migrationHashes[name],
      rowsLost: lost,
      constraintsLeftNotValid: notValid,
      rowCountsAfter: countsAfter,
      ...(deploy.code === 0
        ? {}
        : { prismaExitCode: deploy.code, prismaTail: tail(deploy.output) }),
    });
    if (status !== "PASS") throw new Error(`migration ${name} reprovou`);
    await afterStep(name);
  }

  // --- reexecucao do deploy completo: nada pendente --------------------------
  await writePrismaConfig(candidateRoot);
  const again = await prisma(
    ["migrate", "deploy", "--config", "prisma.config.mjs"],
    {
      cwd: candidateRoot,
      databaseUrl,
    },
  );
  const statusRun = await prisma(
    ["migrate", "status", "--config", "prisma.config.mjs"],
    {
      cwd: candidateRoot,
      databaseUrl,
    },
  );
  check(
    "candidate-deploy-rerun-applies-nothing",
    again.code === 0 &&
      /No pending migrations to apply/u.test(again.output) &&
      statusRun.code === 0 &&
      /Database schema is up to date/u.test(statusRun.output) &&
      (await appliedMigrations()).length === CANDIDATE_COUNT,
    { applied: (await appliedMigrations()).length },
  );

  await rerunDataMigrations(candidateRoot);
  await rollbackCompatibility({ n1Root, candidateRoot, databaseUrl });
  await recordPolicyAndRollback(candidateRoot, windowMigrations);
  await recordPublishedSha(candidateSha);

  report.status = report.checks.every((entry) => entry.status === "PASS")
    ? "LOCAL_MIGRATION_WINDOW_VERIFIED"
    : "FAILED";
  report.finishedAt = new Date().toISOString();
  await reportHandle.writeFile(`${JSON.stringify(report, null, 2)}\n`);
  await reportHandle.close();
  process.stdout.write(
    `${JSON.stringify(
      {
        status: report.status,
        report: options.report,
        steps: report.steps.length,
        checks: report.checks.map((entry) => `${entry.status} ${entry.name}`),
      },
      null,
      1,
    )}\n`,
  );
  if (report.status !== "LOCAL_MIGRATION_WINDOW_VERIFIED") process.exitCode = 1;
} catch (error) {
  report.status = "FAILED";
  report.failure = String(error?.message ?? error).slice(0, 2000);
  report.finishedAt = new Date().toISOString();
  process.stderr.write(`[drill-lojav5] FAILED: ${report.failure}\n`);
  try {
    await writeFile(
      `${options.report}.failed.json`,
      `${JSON.stringify(report, null, 2)}\n`,
      { flag: "wx" },
    );
  } catch {
    // recibo de falha e cortesia; o codigo de saida e a verdade
  }
  process.exitCode = 1;
} finally {
  await db?.end().catch(() => undefined);
  if (admin) {
    if (!options.keep) {
      await admin
        .query(`DROP DATABASE IF EXISTS "${options.database}" WITH (FORCE)`)
        .catch(() => undefined);
    }
    await admin.end().catch(() => undefined);
  }
  await rm(work, { recursive: true, force: true });
}

// ===========================================================================
// FIXTURE N-1 (schema 278)
// ===========================================================================

async function seedAtN1() {
  await db.query(`
    INSERT INTO "Tenant" ("id","name","slug","updatedAt") VALUES
      ('lv5-t1','Rede Um','rede-um',now()),
      ('lv5-t2','Rede Dois','rede-dois',now());
    INSERT INTO "Branch" ("id","tenantId","name","slug","updatedAt") VALUES
      ('lv5-b1','lv5-t1','Centro','centro',now()),
      ('lv5-b2','lv5-t1','Bairro','bairro',now()),
      ('lv5-b3','lv5-t2','Unica','unica',now());
    INSERT INTO "BranchSettings" ("id","tenantId","branchId","updatedAt","publicOrderAutoAccept","publicOrderMaxTotalCents") VALUES
      ('lv5-s1','lv5-t1','lv5-b1',now(),true,10000000),
      ('lv5-s2','lv5-t1','lv5-b2',now(),false,50000),
      ('lv5-s3','lv5-t2','lv5-b3',now(),false,10000000);
    INSERT INTO "Category" ("id","tenantId","branchId","name","updatedAt") VALUES
      ('lv5-cat1','lv5-t1','lv5-b1','Lanches',now()),
      ('lv5-cat2','lv5-t2','lv5-b3','Bebidas',now());
    INSERT INTO "Product" ("id","tenantId","branchId","categoryId","name","priceCents","updatedAt") VALUES
      ('lv5-p1','lv5-t1','lv5-b1','lv5-cat1','X-Burguer',2500,now()),
      ('lv5-p2','lv5-t1','lv5-b1','lv5-cat1','X-Salada',2700,now()),
      ('lv5-p3','lv5-t2','lv5-b3','lv5-cat2','Suco',900,now());
    INSERT INTO "ModifierGroup" ("id","tenantId","branchId","name","updatedAt") VALUES
      ('lv5-mg1','lv5-t1','lv5-b1','Adicionais',now()),
      ('lv5-mg2','lv5-t2','lv5-b3','Tamanho',now());
    INSERT INTO "Modifier" ("id","tenantId","branchId","modifierGroupId","name","priceCents","updatedAt") VALUES
      ('lv5-m1','lv5-t1','lv5-b1','lv5-mg1','Bacon',400,now()),
      ('lv5-m2','lv5-t2','lv5-b3','lv5-mg2','Grande',300,now());
    INSERT INTO "Courier" ("id","tenantId","branchId","name","updatedAt") VALUES
      ('lv5-k1','lv5-t1','lv5-b1','Motoboy',now());
    INSERT INTO "Coupon" ("id","tenantId","branchId","code","type","percentOff","amountOffCents","updatedAt") VALUES
      ('lv5-cp1','lv5-t1','lv5-b1','DEZ','PERCENT',10,NULL,now()),
      ('lv5-cp2','lv5-t1','lv5-b1','CINCO','FIXED',NULL,500,now()),
      ('lv5-cp3','lv5-t2','lv5-b3','FRETE','FREE_SHIPPING',NULL,NULL,now());
  `);
  // CRM: os espelhos da loja que a R1 corrige e tudo o que ela NAO pode tocar.
  const customers = [
    [
      "lv5-c-acc",
      "lv5-t1",
      "lv5-b1",
      {
        source: "PUBLIC_CUSTOMER_ACCOUNT",
        marketingOptIn: true,
        contactChannel: "WHATSAPP",
      },
    ],
    [
      "lv5-c-pwd",
      "lv5-t1",
      "lv5-b1",
      { source: "PUBLIC_CUSTOMER_PASSWORD", marketingOptIn: true },
    ],
    [
      "lv5-c-acc-usable",
      "lv5-t1",
      "lv5-b2",
      {
        source: "PUBLIC_CUSTOMER_ACCOUNT",
        marketingOptIn: true,
        marketingOptInUsable: true,
      },
    ],
    [
      "lv5-c-acc-optout",
      "lv5-t2",
      "lv5-b3",
      { source: "PUBLIC_CUSTOMER_ACCOUNT", marketingOptIn: false },
    ],
    ["lv5-c-pdv", "lv5-t1", "lv5-b1", { source: "PDV", marketingOptIn: true }],
    ["lv5-c-nosource", "lv5-t1", "lv5-b1", { marketingOptIn: true }],
    ["lv5-c-null", "lv5-t1", "lv5-b1", null],
    ["lv5-c-array", "lv5-t2", "lv5-b3", ["PUBLIC_CUSTOMER_ACCOUNT"]],
    ["lv5-c-string", "lv5-t2", "lv5-b3", "PUBLIC_CUSTOMER_ACCOUNT"],
    ["lv5-c-crm1", "lv5-t1", "lv5-b2", { source: "PDV" }],
    ["lv5-c-crm2", "lv5-t1", "lv5-b1", { source: "PDV" }],
    ["lv5-c-crm3", "lv5-t1", "lv5-b1", { source: "PDV" }],
    ["lv5-c-crm4", "lv5-t2", "lv5-b3", { source: "PDV" }],
  ];
  for (const [id, tenantId, branchId, preferences] of customers) {
    await db.query(
      `INSERT INTO "Customer" ("id","tenantId","branchId","name","phone","preferences","updatedAt")
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,now())`,
      [
        id,
        tenantId,
        branchId,
        `Cliente ${id}`,
        "+5511999990000",
        preferences === null ? null : JSON.stringify(preferences),
      ],
    );
  }
  const tickets = [
    [
      "lv5-tk1",
      "lv5-t1",
      "lv5-b1",
      "DELIVERY",
      "PENDING_REVIEW",
      "PIX_ONLINE",
      null,
    ],
    [
      "lv5-tk2",
      "lv5-t1",
      "lv5-b1",
      "TAKEAWAY",
      "ACCEPTED",
      "CASH_ON_DELIVERY",
      null,
    ],
    [
      "lv5-tk3",
      "lv5-t1",
      "lv5-b2",
      "DELIVERY",
      "REJECTED",
      "CARD_ONLINE",
      null,
    ],
    [
      "lv5-tk4",
      "lv5-t2",
      "lv5-b3",
      "TAKEAWAY",
      "EXPIRED",
      "PIX_ON_DELIVERY",
      null,
    ],
    [
      "lv5-tk5",
      "lv5-t1",
      "lv5-b1",
      "DELIVERY",
      "PENDING_REVIEW",
      "CASH_ON_DELIVERY",
      "2026-10-10T18:00:00Z",
    ],
  ];
  for (const [
    id,
    tenantId,
    branchId,
    channel,
    status,
    intent,
    scheduledFor,
  ] of tickets) {
    await db.query(
      `INSERT INTO "PublicOrderTicket" ("id","tenantId","branchId","clientRequestId","trackingTokenHash","status","channel",
         "customerName","customerPhone","itemsSnapshot","subtotalCents","totalCents","menuEtag","expiresAt","sourceIpHash",
         "updatedAt","paymentIntent","scheduledFor")
       VALUES ($1,$2,$3,$1,$4,$5::"PublicOrderTicketStatus",$6::"OrderChannel",'Cliente','+5511999990000',
         '[{"productId":"lv5-p1","quantity":1}]'::jsonb,2500,2500,'etag',now() + interval '1 day',$4,now(),
         $7::"PublicOrderPaymentIntent",$8::timestamp)`,
      [
        id,
        tenantId,
        branchId,
        sha256Text(id),
        status,
        channel,
        intent,
        scheduledFor,
      ],
    );
  }
}

/** Linhas que so podem nascer no meio da janela (as colunas/tabelas sao dela). */
async function beforeStep(name) {
  if (name === IDENTITY) {
    // Contas da loja ANTES da identidade persistente: a matriz do INSERT.
    const accounts = [
      // dono unico do CRM -> ganha contato
      ["lv5-a1", "lv5-t1", "+5511988880001", "lv5-c-crm1", null],
      // dois donos do mesmo CRM -> ninguem ganha (sem adocao)
      ["lv5-a2", "lv5-t1", "+5511988880002", "lv5-c-crm2", null],
      ["lv5-a3", "lv5-t1", "+5511988880003", "lv5-c-crm2", null],
      // apagada -> nao ganha
      [
        "lv5-a4",
        "lv5-t1",
        "#0123456789abcde",
        "lv5-c-crm3",
        "2026-10-01T00:00:00Z",
      ],
      // sem CRM -> nao ganha
      ["lv5-a5", "lv5-t1", "+5511988880005", null, null],
      // outro tenant, dono unico -> ganha
      ["lv5-a6", "lv5-t2", "+5511988880006", "lv5-c-crm4", null],
    ];
    for (const [id, tenantId, phone, crm, erasedAt] of accounts) {
      await db.query(
        `INSERT INTO "StoreCustomerAccount" ("id","tenantId","phoneE164","crmCustomerId","erasedAt")
         VALUES ($1,$2,$3,$4,$5::timestamp)`,
        [id, tenantId, phone, crm, erasedAt],
      );
    }
  }
  if (name === SCHEDULE) {
    // Tres filiais em estados diferentes ANTES da R4, com janela propria.
    await db.query(`UPDATE "BranchSettings" SET "publicScheduleEnabled" = true,
      "publicScheduleMinLeadMinutes" = 45, "publicScheduleMaxDays" = 3,
      "publicScheduleSlotMinutes" = 15, "publicScheduleSlotCapacity" = 8
      WHERE "id" = 'lv5-s1'`);
    await db.query(
      `UPDATE "BranchSettings" SET "publicScheduleEnabled" = false WHERE "id" = 'lv5-s2'`,
    );
    report.scheduleBefore = (
      await db.query(
        `SELECT "id","publicScheduleEnabled" AS enabled,"publicScheduleMinLeadMinutes" AS lead,
           "publicScheduleMaxDays" AS days,"publicScheduleSlotMinutes" AS slot,"publicScheduleSlotCapacity" AS cap
           FROM "BranchSettings" WHERE "id" LIKE 'lv5-%' ORDER BY "id"`,
      )
    ).rows;
  }
  if (name === OPTIN) {
    report.optinBefore = await customerPreferences();
  }
}

async function afterStep(name) {
  if (name === VITRINE) {
    const settings = (
      await db.query(
        `SELECT count(*)::int AS n, bool_and("publicScheduleEnabled") AS schedule,
                bool_and("publicHomeVariant" = 'CAPA') AS home
           FROM "BranchSettings" WHERE "id" LIKE 'lv5-%'`,
      )
    ).rows[0];
    const products = (
      await db.query(
        `SELECT bool_and("builderKind" = 'NONE' AND "tags" = ARRAY[]::text[]) AS ok FROM "Product" WHERE "id" LIKE 'lv5-%'`,
      )
    ).rows[0];
    check(
      "vitrine-existing-rows-take-declared-defaults",
      settings.n === 3 &&
        settings.schedule === true &&
        settings.home === true &&
        products.ok === true,
      { branchSettings: settings, productsDefaults: products.ok },
    );
  }
  if (name === IDENTITY) {
    const contacts = (
      await db.query(
        `SELECT "tenantId","accountId","branchId","customerId" FROM "StoreCustomerBranchContact" ORDER BY "accountId"`,
      )
    ).rows;
    const expected = [
      {
        tenantId: "lv5-t1",
        accountId: "lv5-a1",
        branchId: "lv5-b2",
        customerId: "lv5-c-crm1",
      },
      {
        tenantId: "lv5-t2",
        accountId: "lv5-a6",
        branchId: "lv5-b3",
        customerId: "lv5-c-crm4",
      },
    ];
    check(
      "identity-backfill-only-single-explicit-owner-no-phone-adoption",
      JSON.stringify(contacts) === JSON.stringify(expected),
      {
        contacts,
        matrix: {
          singleOwner: "contato criado com a filial do CRM",
          sharedCrm: "nenhum dos dois donos ganha contato",
          erased: "conta apagada nao ganha contato",
          noCrm: "conta sem CRM nao ganha contato",
          otherTenant: "contato criado no proprio tenant",
        },
      },
    );
  }
  if (name === OPTIN) {
    const before = report.optinBefore;
    delete report.optinBefore;
    const after = await customerPreferences();
    const changed = Object.keys(after).filter(
      (id) => JSON.stringify(after[id]) !== JSON.stringify(before[id]),
    );
    const accOk =
      after["lv5-c-acc"]?.marketingOptInUsable === false &&
      after["lv5-c-acc"]?.marketingOptIn === true &&
      after["lv5-c-acc"]?.contactChannel === "WHATSAPP" &&
      after["lv5-c-pwd"]?.marketingOptInUsable === false &&
      after["lv5-c-acc-optout"]?.marketingOptInUsable === false;
    check(
      "optin-legacy-backfill-marks-only-store-mirrors-without-the-key",
      accOk &&
        JSON.stringify(changed.sort()) ===
          JSON.stringify(["lv5-c-acc", "lv5-c-acc-optout", "lv5-c-pwd"]) &&
        after["lv5-c-acc-usable"]?.marketingOptInUsable === true,
      {
        changed: changed.sort(),
        untouched: Object.keys(after)
          .filter((id) => !changed.includes(id))
          .sort(),
        keptExplicitTrue:
          after["lv5-c-acc-usable"]?.marketingOptInUsable === true,
        otherKeysPreserved: after["lv5-c-acc"]?.contactChannel === "WHATSAPP",
      },
    );
  }
  if (name === SCHEDULE) {
    const before = report.scheduleBefore;
    delete report.scheduleBefore;
    const after = (
      await db.query(
        `SELECT "id","publicScheduleEnabled" AS enabled,"publicScheduleMinLeadMinutes" AS lead,
           "publicScheduleMaxDays" AS days,"publicScheduleSlotMinutes" AS slot,"publicScheduleSlotCapacity" AS cap
           FROM "BranchSettings" WHERE "id" LIKE 'lv5-%' ORDER BY "id"`,
      )
    ).rows;
    const windowKept = after.every((row, index) => {
      const prior = before[index];
      return (
        row.lead === prior.lead &&
        row.days === prior.days &&
        row.slot === prior.slot &&
        row.cap === prior.cap
      );
    });
    const defaultValue = (
      await db.query(
        `SELECT column_default FROM information_schema.columns WHERE table_name = 'BranchSettings' AND column_name = 'publicScheduleEnabled'`,
      )
    ).rows[0]?.column_default;
    check(
      "schedule-off-backfill-turns-every-branch-off-and-keeps-each-window",
      after.every((row) => row.enabled === false) &&
        windowKept &&
        defaultValue === "false",
      {
        before: before.map((row) => ({ id: row.id, enabled: row.enabled })),
        after: after.map((row) => ({ id: row.id, enabled: row.enabled })),
        windowColumnsUnchanged: windowKept,
        columnDefault: defaultValue,
        reversalInformationLost:
          "lv5-s2 ja estava false e lv5-s1/lv5-s3 estavam true; depois da R4 as tres sao false e o banco nao guarda quem estava ligado — o SQL de volta documentado na migration religa por escolha, nao restaura o estado anterior",
      },
    );
  }
}

async function rerunDataMigrations(candidateRoot) {
  for (const [name, table, label] of [
    [OPTIN, "Customer", "optin-legacy-backfill-rerun-is-a-no-op"],
    [SCHEDULE, "BranchSettings", "schedule-off-backfill-rerun-is-a-no-op"],
  ]) {
    const sql = await readFile(
      join(candidateRoot, PRISMA_DIR, "migrations", name, "migration.sql"),
      "utf8",
    );
    const before = await tableDigest(table);
    const updates = [];
    for (const statement of splitSqlStatements(sql)) {
      const result = await db.query(statement);
      if (result.command === "UPDATE") updates.push(result.rowCount);
    }
    const after = await tableDigest(table);
    check(label, before === after && updates.every((count) => count === 0), {
      statementsExecuted: splitSqlStatements(sql).length,
      rowsUpdatedOnRerun: updates,
      tableDigestUnchanged: before === after,
    });
  }
  // O INSERT da identidade nao e reexecutavel por desenho: o Prisma nunca
  // reaplica uma migration registrada, e uma reexecucao manual cai no indice
  // unico SEM escrever nada (instrucao unica, atomica).
  const identitySql = await readFile(
    join(candidateRoot, PRISMA_DIR, "migrations", IDENTITY, "migration.sql"),
    "utf8",
  );
  const insert = splitSqlStatements(identitySql).find((statement) =>
    /^\s*(?:--[^\n]*\n\s*)*INSERT INTO "StoreCustomerBranchContact"/u.test(
      statement,
    ),
  );
  const before = await tableDigest("StoreCustomerBranchContact");
  let code = null;
  try {
    await db.query(insert);
  } catch (error) {
    code = error?.code ?? "UNKNOWN";
  }
  const after = await tableDigest("StoreCustomerBranchContact");
  check(
    "identity-backfill-manual-rerun-fails-closed-without-writing",
    code === "23505" && before === after,
    { sqlstate: code, tableDigestUnchanged: before === after },
  );
}

// ===========================================================================
// (c) ROLLBACK DE ARTEFATO: client N-1 contra o schema 296
// ===========================================================================

async function rollbackCompatibility({ n1Root, candidateRoot, databaseUrl }) {
  const clientDir = join(work, "n1-client");
  const schemaSource = await readFile(
    join(n1Root, PRISMA_DIR, "schema.prisma"),
    "utf8",
  );
  const generator =
    /generator client \{\n\s*provider = "prisma-client-js"\n\}/u;
  if (!generator.test(schemaSource)) {
    throw new Error(
      "bloco generator do N-1 mudou de forma; o ensaio nao adivinha",
    );
  }
  await writeFile(
    join(n1Root, PRISMA_DIR, "schema.prisma"),
    schemaSource.replace(
      generator,
      `generator client {\n  provider = "prisma-client-js"\n  output   = ${JSON.stringify(clientDir)}\n}`,
    ),
  );
  // O runtime copiado para a saida resolve as dependencias do PROPRIO
  // `@prisma/client` (layout estrito do pnpm): o `node_modules` irmao dele.
  const clientModules = dirname(
    dirname(
      dirname(
        await realpath(requireApi.resolve("@prisma/client/package.json")),
      ),
    ),
  );
  await symlink(clientModules, join(work, "node_modules"), "dir");
  const generated = await prisma(
    ["generate", "--config", "prisma.config.mjs"],
    {
      cwd: n1Root,
      databaseUrl,
    },
  );
  if (generated.code !== 0)
    throw new Error(`prisma generate N-1 falhou: ${tail(generated.output)}`);
  const requireN1 = createRequire(join(clientDir, "index.js"));
  const { PrismaClient: N1Client, Prisma: N1Prisma } = requireN1(clientDir);
  const { PrismaPg } = requireApi("@prisma/adapter-pg");
  const n1 = new N1Client({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });
  try {
    const models = Object.keys(N1Prisma.ModelName);
    const failures = [];
    for (const model of models) {
      const delegate = n1[model.charAt(0).toLowerCase() + model.slice(1)];
      try {
        await delegate.findFirst();
      } catch (error) {
        failures.push(
          `${model}: ${String(error?.message ?? error)
            .split("\n")
            .slice(-1)[0]
            .slice(0, 160)}`,
        );
      }
    }
    check("n1-client-reads-every-model-on-schema-296", failures.length === 0, {
      models: models.length,
      failures,
    });

    // Escritores N-1 nas tabelas que a janela alterou: so os campos que o
    // N-1 conhece. Coluna nova sem default seria o modo de falha.
    await n1.tenant.create({
      data: { id: "lv5-n1-t", name: "N-1", slug: "n1-rollback" },
    });
    await n1.branch.create({
      data: { id: "lv5-n1-b", tenantId: "lv5-n1-t", name: "N-1", slug: "n1" },
    });
    await n1.branchSettings.create({
      data: { id: "lv5-n1-s", tenantId: "lv5-n1-t", branchId: "lv5-n1-b" },
    });
    await n1.category.create({
      data: {
        id: "lv5-n1-cat",
        tenantId: "lv5-n1-t",
        branchId: "lv5-n1-b",
        name: "Cat",
      },
    });
    await n1.product.create({
      data: {
        id: "lv5-n1-p",
        tenantId: "lv5-n1-t",
        branchId: "lv5-n1-b",
        categoryId: "lv5-n1-cat",
        name: "P",
        priceCents: 1000,
      },
    });
    await n1.modifierGroup.create({
      data: {
        id: "lv5-n1-mg",
        tenantId: "lv5-n1-t",
        branchId: "lv5-n1-b",
        name: "G",
      },
    });
    await n1.modifier.create({
      data: {
        id: "lv5-n1-m",
        tenantId: "lv5-n1-t",
        branchId: "lv5-n1-b",
        modifierGroupId: "lv5-n1-mg",
        name: "M",
      },
    });
    await n1.courier.create({
      data: {
        id: "lv5-n1-k",
        tenantId: "lv5-n1-t",
        branchId: "lv5-n1-b",
        name: "K",
      },
    });
    await n1.coupon.create({
      data: {
        id: "lv5-n1-cp",
        tenantId: "lv5-n1-t",
        branchId: "lv5-n1-b",
        code: "N1",
        type: "PERCENT",
        percentOff: 5,
      },
    });
    await n1.customer.create({
      data: {
        id: "lv5-n1-c",
        tenantId: "lv5-n1-t",
        branchId: "lv5-n1-b",
        name: "C",
        preferences: { source: "PDV" },
      },
    });
    await n1.publicOrderTicket.create({
      data: {
        id: "lv5-n1-tk",
        tenantId: "lv5-n1-t",
        branchId: "lv5-n1-b",
        clientRequestId: "lv5-n1-tk",
        trackingTokenHash: sha256Text("lv5-n1-tk"),
        channel: "DELIVERY",
        customerName: "C",
        customerPhone: "+5511999990000",
        itemsSnapshot: [],
        subtotalCents: 1000,
        totalCents: 1000,
        menuEtag: "etag",
        expiresAt: new Date(Date.now() + 86_400_000),
        sourceIpHash: sha256Text("ip"),
        paymentIntent: "CASH_ON_DELIVERY",
      },
    });
    // Atualizacao N-1 de uma filial ja migrada nao pode apagar coluna nova.
    await n1.branchSettings.update({
      where: { id: "lv5-s1" },
      data: { publicOrderAutoAccept: false },
    });
    const defaults = (
      await db.query(`
        SELECT
          (SELECT "publicScheduleEnabled" FROM "BranchSettings" WHERE "id"='lv5-n1-s') AS "newBranchScheduleOff",
          (SELECT "publicHomeVariant" FROM "BranchSettings" WHERE "id"='lv5-n1-s') AS "newBranchHomeVariant",
          (SELECT "publicRequireCustomerAccountBeforePayment" FROM "BranchSettings" WHERE "id"='lv5-n1-s') AS "newBranchAccountGate",
          (SELECT "builderKind" FROM "Product" WHERE "id"='lv5-n1-p') AS "productBuilderKind",
          (SELECT "pricingMode" FROM "ModifierGroup" WHERE "id"='lv5-n1-mg') AS "groupPricingMode",
          (SELECT "publicScheduleMinLeadMinutes" FROM "BranchSettings" WHERE "id"='lv5-s1') AS "migratedBranchLeadKept"`)
    ).rows[0];
    check(
      "n1-writers-on-schema-296-get-safe-defaults-and-keep-new-columns",
      defaults.newBranchScheduleOff === false &&
        defaults.newBranchHomeVariant === "CAPA" &&
        defaults.newBranchAccountGate === false &&
        defaults.productBuilderKind === "NONE" &&
        defaults.groupPricingMode === "ADDITIVE" &&
        defaults.migratedBranchLeadKept === 45,
      defaults,
    );
  } finally {
    await n1.$disconnect();
  }

  // O client do CANDIDATO (gerado da arvore 296 instalada) le os mesmos modelos.
  const { PrismaClient: CandidateClient, Prisma: CandidatePrisma } =
    requireApi("@prisma/client");
  const candidateSchema = await readFile(
    join(candidateRoot, PRISMA_DIR, "schema.prisma"),
    "utf8",
  );
  const workingSchema = await readFile(
    join(API_ROOT, "prisma", "schema.prisma"),
    "utf8",
  );
  const candidate = new CandidateClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });
  try {
    const failures = [];
    for (const model of Object.keys(CandidatePrisma.ModelName)) {
      try {
        await candidate[
          model.charAt(0).toLowerCase() + model.slice(1)
        ].findFirst();
      } catch (error) {
        failures.push(
          `${model}: ${String(error?.message ?? error)
            .split("\n")
            .slice(-1)[0]
            .slice(0, 160)}`,
        );
      }
    }
    check(
      "candidate-client-reads-every-model-on-schema-296",
      failures.length === 0 && candidateSchema === workingSchema,
      {
        models: Object.keys(CandidatePrisma.ModelName).length,
        failures,
        installedClientFromCandidateSchema: candidateSchema === workingSchema,
      },
    );
  } finally {
    await candidate.$disconnect();
  }
}

async function recordPolicyAndRollback(candidateRoot, windowMigrations) {
  const files = [];
  for (const name of windowMigrations) {
    files.push({
      path: `services/api/prisma/migrations/${name}/migration.sql`,
      sql: await readFile(
        join(candidateRoot, PRISMA_DIR, "migrations", name, "migration.sql"),
        "utf8",
      ),
    });
  }
  const findings = migrationPolicyFindings(files);
  report.policy = {
    window: `${report.window.n1Sha}..${report.window.candidateSha}`,
    filesInspected: files.length,
    findingCount: findings.length,
    findings: findings.map((finding) => {
      const file = files.find((entry) => entry.path === finding.path);
      return {
        path: finding.path,
        rule: finding.rule,
        statementSha256: finding.statementSha256,
        migrationSha256: sha256(file.sql.replace(/\r\n/gu, "\n")),
        reason: finding.reason,
      };
    }),
    exceptionsRegistered: false,
    note: "Tuplas exatas prontas para revisao; nenhuma excecao foi registrada em scripts/lib/release-candidate.mjs por este ensaio.",
  };
  const rollbackFiles = [];
  for (const name of await readdir(
    join(candidateRoot, PRISMA_DIR, "migrations"),
  )) {
    try {
      await readFile(
        join(candidateRoot, PRISMA_DIR, "migrations", name, "rollback.sql"),
      );
      rollbackFiles.push(name);
    } catch {
      // sem rollback.sql
    }
  }
  report.rollback = {
    versionedRollbackSql: rollbackFiles.sort(),
    windowHasRollbackSql: rollbackFiles.some((name) =>
      windowMigrations.includes(name),
    ),
    derivedPlans: files.map((file) => {
      const plan = planMigrationRollback({
        name: file.path.split("/").at(-2),
        sql: file.sql,
      });
      return {
        migration: plan.name,
        verdict: plan.verdict,
        statements: plan.statementCount,
        blockers: plan.blockers.map((entry) => entry.rule),
        lossy: plan.lossyCount,
      };
    }),
  };
  check(
    "window-statements-are-additive-except-reviewed-data-writes",
    files.every((file) =>
      splitSqlStatements(file.sql)
        .flatMap((statement) => alterTableActions(statement) ?? [statement])
        .map(classifyStatement)
        .every((entry) =>
          [
            "add-column",
            "add-constraint",
            "create-index",
            "create-table",
            "validate-constraint",
            "transaction-control",
            "session-setting",
            "data-write",
            "set-default",
          ].includes(entry.rule),
        ),
    ),
    {
      rules:
        "nenhum DROP, RENAME, ALTER TYPE, ADD VALUE de enum, funcao ou bloco DO na janela",
    },
  );
}

async function recordPublishedSha(candidateSha) {
  const published = (await git(["rev-parse", options.publishedSha])).trim();
  const ancestor =
    (await git.exitCode([
      "merge-base",
      "--is-ancestor",
      published,
      candidateSha,
    ])) === 0;
  const apiDiff = (
    await git([
      "diff",
      "--name-only",
      published,
      candidateSha,
      "--",
      "restaurant-os/services/api",
      "restaurant-os/packages",
    ])
  )
    .split("\n")
    .filter(Boolean);
  // O que importa para o rollback de artefato e o SCHEMA esperado: a arvore
  // `prisma/` (migrations + datamodel) tem de ser a mesma byte a byte.
  const prismaDiff = (
    await git([
      "diff",
      "--name-only",
      published,
      candidateSha,
      "--",
      PRISMA_DIR,
    ])
  )
    .split("\n")
    .filter(Boolean);
  const publishedMigrations = (
    await git([
      "ls-tree",
      "--name-only",
      `${published}:${PRISMA_DIR}/migrations`,
    ])
  )
    .split("\n")
    .filter((entry) => /^\d{14}_/u.test(entry));
  report.publishedSha = {
    sha: published,
    ancestorOfCandidate: ancestor,
    prismaTreeDiffFiles: prismaDiff,
    apiAndPackagesDiffFiles: apiDiff,
    migrationCount: publishedMigrations.length,
    migrationHead: publishedMigrations.at(-1),
    note: "Mesma arvore prisma/ do candidato (296 migrations, mesmo datamodel): voltar a API para este SHA nao muda o schema esperado. As diferencas de API listadas nao tocam schema.",
  };
  check(
    "published-sha-expects-the-same-schema-296",
    ancestor &&
      prismaDiff.length === 0 &&
      apiDiff.every((path) => !path.startsWith(`${PRISMA_DIR}/`)) &&
      publishedMigrations.length === CANDIDATE_COUNT,
    report.publishedSha,
  );
}

// ===========================================================================
// utilitarios
// ===========================================================================

async function rowCounts() {
  const counts = {};
  for (const table of SEEDED_TABLES) {
    counts[table] = (
      await db.query(
        `SELECT count(*)::int AS n FROM "${table}" WHERE "id" LIKE 'lv5-%'`,
      )
    ).rows[0].n;
  }
  for (const table of ["StoreCustomerAccount", "StoreCustomerBranchContact"]) {
    const exists = (
      await db.query(`SELECT to_regclass($1) IS NOT NULL AS ok`, [`"${table}"`])
    ).rows[0].ok;
    if (exists) {
      counts[table] = (
        await db.query(`SELECT count(*)::int AS n FROM "${table}"`)
      ).rows[0].n;
    }
  }
  return counts;
}

async function customerPreferences() {
  const rows = (
    await db.query(
      `SELECT "id","preferences" FROM "Customer" WHERE "id" LIKE 'lv5-%' ORDER BY "id"`,
    )
  ).rows;
  return Object.fromEntries(rows.map((row) => [row.id, row.preferences]));
}

async function tableDigest(table) {
  const rows = (
    await db.query(
      `SELECT md5(string_agg(t::text, '|' ORDER BY t."id")) AS d FROM "${table}" t`,
    )
  ).rows[0].d;
  return rows ?? "empty";
}

async function appliedMigrations() {
  return (
    await db.query(
      `SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`,
    )
  ).rows.map((row) => row.migration_name);
}

function check(name, passed, details) {
  report.checks.push({ name, status: passed ? "PASS" : "FAIL", details });
}

async function exportPrisma(sha, target) {
  await mkdir(target, { recursive: true });
  const archive = join(work, `${sha}.tar`);
  await git(["archive", "--format=tar", "-o", archive, sha, PRISMA_DIR]);
  const extracted = await run("tar", ["-xf", archive, "-C", target]);
  if (extracted.code !== 0) throw new Error(`tar falhou para ${sha}`);
}

async function migrationNames(prismaRoot) {
  return (
    await readdir(join(prismaRoot, "migrations"), { withFileTypes: true })
  )
    .filter((entry) => entry.isDirectory() && /^\d{14}_/u.test(entry.name))
    .map((entry) => entry.name)
    .sort();
}

async function writePrismaConfig(root) {
  await writeFile(
    join(root, "prisma.config.mjs"),
    `export default {\n  schema: ${JSON.stringify(`${PRISMA_DIR}/schema.prisma`)},\n  migrations: { path: ${JSON.stringify(`${PRISMA_DIR}/migrations`)} },\n  datasource: { url: process.env.DATABASE_URL },\n};\n`,
  );
}

function prisma(args, { cwd, databaseUrl }) {
  return run(process.execPath, [PRISMA_CLI, ...args], {
    cwd,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      DATABASE_URL: databaseUrl,
      PRISMA_HIDE_UPDATE_MESSAGE: "1",
      CHECKPOINT_DISABLE: "1",
    },
  });
}

function run(command, args, { cwd = PROJECT_ROOT, env = process.env } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    child.once("error", rejectPromise);
    child.once("close", (code) => resolvePromise({ code: code ?? 1, output }));
  });
}

async function reserveReport(path) {
  await mkdir(dirname(path), { recursive: true });
  return open(path, "wx", 0o644);
}

function withDatabase(url, database) {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

function tail(text) {
  return String(text ?? "")
    .split("\n")
    .slice(-12)
    .join("\n")
    .replace(/postgres(?:ql)?:\/\/[^\s"]+/gu, "[DATABASE_URL]");
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function sha256Text(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function parseArguments(args) {
  const values = {
    adminUrl: "postgresql://postgres@127.0.0.1:5432/postgres",
    database: "rel_lojav5_drill",
    n1Sha: N1_DEFAULT_SHA,
    candidateSha: "HEAD",
    publishedSha: PUBLISHED_DEFAULT_SHA,
    report: null,
    keep: false,
  };
  for (const argument of args) {
    if (argument === "--keep") {
      values.keep = true;
      continue;
    }
    const [name, ...rest] = argument.split("=");
    const value = rest.join("=");
    const key = {
      "--admin-url": "adminUrl",
      "--database": "database",
      "--n1-sha": "n1Sha",
      "--candidate-sha": "candidateSha",
      "--published-sha": "publishedSha",
      "--report": "report",
    }[name];
    if (!key || !value) usage(`argumento invalido: ${name}`);
    values[key] = value;
  }
  if (!values.report) usage("--report=<arquivo novo> e obrigatorio");
  values.report = resolve(PROJECT_ROOT, values.report);
  if (!/^rel_[a-z0-9_]{3,40}$/u.test(values.database)) {
    usage(
      "--database precisa do prefixo rel_ (banco descartavel deste ensaio)",
    );
  }
  const host = new URL(values.adminUrl).hostname;
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
    usage("--admin-url so aceita PostgreSQL em loopback");
  }
  return values;
}

function usage(message) {
  process.stderr.write(`[drill-lojav5] uso invalido: ${message}\n`);
  process.exit(2);
}
