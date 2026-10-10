#!/usr/bin/env node
/** Published rollback artifact, synthetic data and a private PostgreSQL only. */
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import {
  mkdtemp,
  mkdir,
  open,
  readFile,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve, delimiter } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { childEnvironment, runProcess } from "./drill-restore-fixture.mjs";
import { hashProcessOutput } from "./drill-artifact-rollback-local.mjs";
import {
  assertOwnedDirectory,
  parseOptions,
} from "./drill-migration-review-local.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// O alvo de rollback revisado e o SHA que a producao serve. 6d720b20 (schema
// 256) foi provado em 23/09/2026 e d7063263 (schema 296) em 10/10/2026, pela
// manha. Desde 10/10/2026 21:11 UTC a producao roda 00403de6 (PR #427, schema
// 298: as duas migrations da Sinapse e as correcoes de dependencia), lido em
// /api/health/version. E o alvo desta versao do ensaio.
const TARGET = "00403de6645bbcc22200baa092daf44e15596030";
const TARGET_MIGRATIONS = 298;
const digest = (x) => createHash("sha256").update(x).digest("hex");
const commands = [
  "UPDATE_CATALOG_ITEM_PRICE",
  "PAUSE_CATALOG_OPTION",
  "RESUME_CATALOG_OPTION",
  "UPDATE_CATALOG_OPTION_PRICE",
  "ACCEPT_CONSUMER_CANCELLATION",
  "DENY_CONSUMER_CANCELLATION",
  "REPORT_GOING_TO_ORIGIN",
  "REPORT_ARRIVED_AT_ORIGIN",
];
const integrationTests = [
  "src/integrations/integration-provider-command-replay.integration.spec.ts",
  "src/payments/mercadopago-chargeback-notice.integration.spec.ts",
  "src/payments/pix-charge-lifecycle.integration.spec.ts",
  "src/media/media-confirmation.integration.spec.ts",
  "src/database/pix-online-account-gate-backfill.integration.spec.ts",
];
const unitTests = [
  "src/integrations/channel-consumer-cancellation.spec.ts",
  "src/integrations/channel-logistics-reporter.service.spec.ts",
  "src/integrations/channel-availability.service.spec.ts",
  "src/commercial/pos-core.gate.spec.ts",
  "src/commercial/entitlements.service.spec.ts",
  "src/delivery/delivery-code-waive.spec.ts",
  "src/auth/guards/permission.guard.spec.ts",
];

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const receipt = await open(options.report, "wx");
  const proof = {
    schema: "mawall-migration-convergence/1",
    targetSha: TARGET,
    status: "FAILED",
    startedAt: new Date().toISOString(),
    checks: [],
    externalWrites: false,
    limitations: [
      "Synthetic local PostgreSQL, not production backup contents",
      "Published source export and installed pinned dependencies, not Railway image execution",
      "No reversal to pre-August state; irreversible historical SQL remains irreversible",
      "Local PostgreSQL binaries supplied by --postgres-bin (version recorded in postgresServer)",
      "Provider responses are local test doubles, never production calls",
    ],
  };
  const environment = childEnvironment();
  const pathKey =
    Object.keys(environment).find((k) => k.toLowerCase() === "path") ?? "PATH";
  environment[pathKey] = [
    options.postgresBin,
    dirname(process.execPath),
    environment[pathKey] ?? "",
  ].join(delimiter);
  const req = createRequire(join(ROOT, "services/api/package.json"));
  const { Client } = req("pg");
  const owner = randomUUID().replaceAll("-", "");
  let directory,
    started = false,
    db,
    prisma;
  const links = [];
  const pg = (name) =>
    join(
      options.postgresBin,
      `${name}${process.platform === "win32" ? ".exe" : ""}`,
    );
  const run = async (cmd, args, extra = {}, timeoutMs = 120000) => {
    const result = await runProcess(cmd, args, {
      env: { ...environment, ...extra },
      timeoutMs,
      detachOutputOnExit: cmd === pg("pg_ctl") && args.includes("start"),
    });
    if (result.exitCode !== 0) {
      proof.commandFailure = {
        phase: proof.phase,
        exitCode: result.exitCode,
        outputSha256: digest(result.stdout + result.stderr),
        codes: [
          ...new Set(
            (result.stdout + result.stderr).match(
              /\b(?:TS\d{4}|P\d{4}|[A-Z_]{6,80})\b/g,
            ) ?? [],
          ),
        ].slice(0, 30),
      };
      // No connection strings, credentials, arbitrary errors or row data in receipt.
      throw new Error("LOCAL_COMMAND_FAILED");
    }
    return result;
  };
  const check = async (name, fn) => {
    proof.phase = name;
    console.log(`convergence proof: ${name}`);
    await fn();
    proof.checks.push({ name, status: "PASS" });
  };
  try {
    directory = await mkdtemp(join(tmpdir(), "mawall-migration-review-"));
    if (process.platform === "win32") {
      const sid = (
        await run("whoami.exe", ["/user", "/fo", "csv", "/nh"])
      ).stdout.match(/S-1-[0-9-]+/)[0];
      await run("icacls.exe", [
        directory,
        "/inheritance:r",
        "/grant:r",
        `*${sid}:(OI)(CI)F`,
      ]);
    }
    await writeFile(join(directory, "owner"), owner, {
      flag: "wx",
      mode: 0o600,
    });
    const archive = join(directory, "published.tar");
    await check("published-source-exact-export", async () => {
      await run("git", [
        "-C",
        dirname(ROOT),
        "archive",
        "--format=tar",
        `--output=${archive}`,
        TARGET,
        "restaurant-os/services/api",
        "restaurant-os/package.json",
        "restaurant-os/pnpm-workspace.yaml",
        "restaurant-os/pnpm-lock.yaml",
        "restaurant-os/packages",
      ]);
      await run("tar", ["-xf", archive, "-C", directory]);
      proof.archiveSha256 = digest(await readFile(archive));
      proof.lockfileSha256 = await hashProcessOutput(
        "git",
        ["-C", ROOT, "show", `${TARGET}:restaurant-os/pnpm-lock.yaml`],
        environment,
      );
      assert.equal(
        digest(
          await readFile(join(ROOT, "pnpm-lock.yaml"), "utf8").then((x) =>
            x.replace(/\r\n/g, "\n"),
          ),
        ),
        proof.lockfileSha256,
      );
    });
    const source = join(directory, "restaurant-os/services/api");
    for (const [link, target] of [
      [join(source, "node_modules"), join(ROOT, "services/api/node_modules")],
      [
        join(directory, "restaurant-os/node_modules"),
        join(ROOT, "node_modules"),
      ],
    ]) {
      await symlink(
        await realpath(target),
        link,
        process.platform === "win32" ? "junction" : "dir",
      );
      links.push(link);
    }
    const password = randomBytes(32).toString("hex");
    const pwfile = join(directory, "password");
    await writeFile(pwfile, password, { flag: "wx", mode: 0o600 });
    await run(pg("initdb"), [
      "-D",
      join(directory, "data"),
      "--username=drill",
      "--auth=scram-sha-256",
      `--pwfile=${pwfile}`,
      "--no-locale",
      "--encoding=UTF8",
    ]);
    await rm(pwfile);
    const server = createServer();
    await new Promise((ok, no) =>
      server.once("error", no).listen(0, "127.0.0.1", ok),
    );
    const port = server.address().port;
    await new Promise((ok) => server.close(ok));
    await run(pg("pg_ctl"), [
      "-D",
      join(directory, "data"),
      "-l",
      join(directory, "pg.log"),
      "-w",
      "-o",
      // O socket Unix fica no diretorio privado do ensaio: binarios de
      // distribuicao (Debian/Ubuntu) apontam para /var/run/postgresql, que
      // nao e do usuario do ensaio. Sem isto o servidor nao sobe la.
      `-h 127.0.0.1 -p ${port} -k ${directory} -c max_logical_replication_workers=0`,
      "start",
    ]);
    started = true;
    const database = `mawall_test_convergence_${owner}`;
    db = new Client({
      host: "127.0.0.1",
      port,
      user: "drill",
      password,
      database: "postgres",
    });
    await db.connect();
    await db.query(`CREATE DATABASE ${database}`);
    await db.end();
    const url = `postgresql://drill:${password}@127.0.0.1:${port}/${database}`;
    db = new Client({ connectionString: url });
    await db.connect();
    // The source export reuses pinned installed modules by junction. pnpm 11
    // deliberately refuses a relocated modules directory. Keep the canonical
    // database lifecycle runner, but dispatch only its two known `exec` tools
    // to the already-installed CLI files; never run install or change modules.
    const dispatcher = join(directory, "installed-cli-dispatch.cjs");
    await writeFile(
      dispatcher,
      `const {spawnSync}=require('node:child_process'); const [verb,tool,...args]=process.argv.slice(2); const paths=${JSON.stringify({ prisma: req.resolve("prisma/build/index.js"), jest: req.resolve("jest/bin/jest") })}; if(verb!=='exec'||!Object.hasOwn(paths,tool)) throw new Error('UNRECOGNIZED_TEST_TOOL'); const result=spawnSync(process.execPath,[paths[tool],...args],{stdio:'inherit',shell:false,windowsHide:true,env:process.env}); process.exit(result.status??1);\n`,
    );
    const isolatedEnv = {
      DATABASE_URL: url,
      TEST_DATABASE_URL: `postgresql://drill:${password}@127.0.0.1:${port}/postgres`,
      REDIS_URL: "",
      DOTENV_CONFIG_PATH: join(directory, "absent-env"),
      CHECKPOINT_DISABLE: "1",
      PRISMA_HIDE_UPDATE_MESSAGE: "true",
      npm_config_offline: "true",
      npm_config_manage_package_manager_versions: "false",
      npm_execpath: dispatcher,
    };
    const config = join(directory, "prisma.config.mjs");
    await writeFile(
      config,
      `export default {schema:${JSON.stringify(join(source, "prisma/schema.prisma"))},migrations:{path:${JSON.stringify(join(source, "prisma/migrations"))}},datasource:{url:process.env.DATABASE_URL}};\n`,
    );
    const deploy = () =>
      run(
        process.execPath,
        [
          req.resolve("prisma/build/index.js"),
          "migrate",
          "deploy",
          "--config",
          config,
        ],
        isolatedEnv,
        180000,
      );
    await check("published-298-migrations-applied-once", async () => {
      await deploy();
      proof.postgresServer = (
        await db.query("SHOW server_version")
      ).rows[0].server_version;
      const rows = (
        await db.query(
          'SELECT migration_name,checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name',
        )
      ).rows;
      assert.equal(rows.length, TARGET_MIGRATIONS);
      proof.migrationLedger = {
        count: rows.length,
        sha256: digest(JSON.stringify(rows)),
        migrations: rows,
      };
    });
    await check(
      "published-full-prisma-client-generated-privately",
      async () => {
        const original = await readFile(
          join(source, "prisma/schema.prisma"),
          "utf8",
        );
        proof.schemaSourceSha256 = digest(original);
        const generated = join(directory, "generated");
        const schema = original.replace(
          'provider = "prisma-client-js"',
          `provider = "prisma-client-js"\n  output = ${JSON.stringify(generated).replaceAll("\\\\", "/")}`,
        );
        const schemaPath = join(directory, "private-schema.prisma");
        await writeFile(schemaPath, schema);
        const link = join(directory, "node_modules");
        await symlink(
          dirname(dirname(dirname(req.resolve("@prisma/client/package.json")))),
          link,
          process.platform === "win32" ? "junction" : "dir",
        );
        links.push(link);
        await run(
          process.execPath,
          [
            req.resolve("prisma/build/index.js"),
            "generate",
            "--schema",
            schemaPath,
          ],
          { ...isolatedEnv, PRISMA_GENERATE_SKIP_AUTOINSTALL: "true" },
          120000,
        );
        const { PrismaClient } = req(join(generated, "index.js"));
        const { PrismaPg } = req("@prisma/adapter-pg");
        prisma = new PrismaClient({
          adapter: new PrismaPg({ connectionString: url }),
        });
        await prisma.$connect();
      },
    );
    await check(
      "published-reader-roundtrips-all-eleven-enum-values",
      async () => {
        await prisma.tenant.create({
          data: { id: "fixture", name: "Synthetic", slug: "fixture" },
        });
        await prisma.branch.create({
          data: {
            id: "branch",
            tenantId: "fixture",
            name: "Synthetic",
            slug: "branch",
          },
        });
        await prisma.integrationConnection.create({
          data: {
            id: "connection",
            tenantId: "fixture",
            branchId: "branch",
            provider: "ifood",
            displayName: "Synthetic",
          },
        });
        for (const type of commands)
          await prisma.providerCommandJournal.create({
            data: {
              id: type,
              tenantId: "fixture",
              branchId: "branch",
              connectionId: "connection",
              merchantRef: "fixture",
              externalId: "fixture",
              type,
              idempotencyKey: type,
              status: "ABANDONED",
              abandonReason: "synthetic preserved history",
            },
          });
        assert.deepEqual(
          (
            await prisma.providerCommandJournal.findMany({
              orderBy: { type: "asc" },
            })
          )
            .map((row) => row.type)
            .sort(),
          [...commands].sort(),
        );
        await prisma.publicOrderTicket.create({
          data: {
            id: "held",
            tenantId: "fixture",
            branchId: "branch",
            clientRequestId: "held",
            trackingTokenHash: "a".repeat(64),
            channel: "TAKEAWAY",
            customerName: "Synthetic",
            customerPhone: "00000000000",
            paymentIntent: "PIX_ONLINE",
            itemsSnapshot: [],
            subtotalCents: 100,
            totalCents: 100,
            menuEtag: "fixture",
            expiresAt: new Date(Date.now() + 3600000),
            sourceIpHash: "fixture",
            releasedToStoreAt: null,
          },
        });
        for (const status of ["DISPUTED", "CHARGED_BACK"])
          await prisma.paymentCharge.create({
            data: {
              id: status,
              tenantId: "fixture",
              branchId: "branch",
              publicOrderTicketId: "held",
              amountCents: 100,
              createdBy: "synthetic",
              status,
            },
          });
        assert.deepEqual(
          (await prisma.paymentCharge.findMany())
            .map((row) => row.status)
            .sort(),
          ["CHARGED_BACK", "DISPUTED"],
        );
        await prisma.mediaAsset.create({
          data: {
            id: "video",
            tenantId: "fixture",
            branchId: "branch",
            kind: "PRODUCT_VIDEO",
            storageKey: "tenants/fixture/branches/branch/synthetic.mp4",
            publicUrl: "https://example.invalid/synthetic.mp4",
            contentType: "video/mp4",
            byteSize: 42,
          },
        });
        assert.equal(
          (await prisma.mediaAsset.findUnique({ where: { id: "video" } })).kind,
          "PRODUCT_VIDEO",
        );
        proof.enumValues = [
          ...commands,
          "DISPUTED",
          "CHARGED_BACK",
          "PRODUCT_VIDEO",
        ];
      },
    );
    await check(
      "redeploy-does-not-repeat-historical-backfills-or-overwrite-choices",
      async () => {
        await prisma.branchSettings.create({
          data: {
            id: "settings",
            tenantId: "fixture",
            branchId: "branch",
            publicOrderOnlinePixMode: "DISABLED",
            publicOrderAcceptsOnlineCard: false,
            publicOrderPaymentFirst: false,
            publicOrderMaxTotalCents: 50000,
            // Escolha feita DEPOIS da R4 (20261003120000): o redeploy nao
            // pode desligar de novo.
            publicScheduleEnabled: true,
          },
        });
        // Espelho legado da loja sem `marketingOptInUsable`, gravado depois
        // da R1 (20261002180000): o redeploy nao pode reaplicar o backfill.
        await prisma.customer.create({
          data: {
            id: "legacy-mirror",
            tenantId: "fixture",
            branchId: "branch",
            name: "Synthetic",
            preferences: {
              source: "PUBLIC_CUSTOMER_ACCOUNT",
              marketingOptIn: true,
            },
          },
        });
        // Conta com dono unico do CRM criada depois da identidade persistente
        // (20261001005000): o redeploy nao pode criar o contato por backfill.
        await prisma.storeCustomerAccount.create({
          data: {
            id: "account",
            tenantId: "fixture",
            phoneE164: "+5511988880001",
            crmCustomerId: "legacy-mirror",
          },
        });
        await prisma.plan.create({
          data: { id: "plan", code: "synthetic", name: "Synthetic" },
        });
        await prisma.planVersion.create({
          data: { id: "plan-version", planId: "plan", version: 1 },
        });
        await prisma.planEntitlement.create({
          data: {
            id: "entitlement",
            planVersionId: "plan-version",
            capability: "pos.core",
            enabled: false,
            limit: 17,
            config: { preserved: true },
          },
        });
        const permission = await prisma.permission.upsert({
          where: { key: "delivery.code.waive" },
          update: {},
          create: {
            id: "permission",
            key: "delivery.code.waive",
            name: "Fixture",
            module: "delivery",
          },
        });
        await prisma.role.create({
          data: {
            id: "role",
            tenantId: "fixture",
            name: "Owner",
            key: "owner",
          },
        });
        const granted = await prisma.rolePermission.create({
          data: { roleId: "role", permissionId: permission.id },
        });
        await prisma.rolePermission.delete({ where: { id: granted.id } });
        const snapshot = async () => ({
          settings: await prisma.branchSettings.findMany(),
          tickets: await prisma.publicOrderTicket.findMany(),
          permissions: await prisma.permission.findMany(),
          rolePermissions: await prisma.rolePermission.findMany(),
          entitlements: await prisma.planEntitlement.findMany(),
          journal: await prisma.providerCommandJournal.findMany(),
          charges: await prisma.paymentCharge.findMany(),
          media: await prisma.mediaAsset.findMany(),
          customers: await prisma.customer.findMany(),
          accounts: await prisma.storeCustomerAccount.findMany(),
          contacts: await prisma.storeCustomerBranchContact.findMany(),
          ledger: (
            await db.query(
              'SELECT migration_name,checksum,finished_at,applied_steps_count FROM "_prisma_migrations" ORDER BY migration_name',
            )
          ).rows,
        });
        const before = await snapshot();
        await deploy();
        await deploy();
        assert.deepEqual(
          await snapshot(),
          before,
          "REDEPLOY_CHANGED_PERSISTED_STATE",
        );
        assert.equal(
          before.tickets.find((row) => row.id === "held").releasedToStoreAt,
          null,
          "HELD_TICKET_CHANGED",
        );
        assert.equal(
          before.rolePermissions.filter((row) => row.roleId === "role").length,
          0,
          "REVOKED_ROLE_PERMISSION_CHANGED",
        );
        assert.equal(
          before.entitlements.find((row) => row.id === "entitlement").enabled,
          false,
          "DISABLED_ENTITLEMENT_CHANGED",
        );
        assert.equal(
          before.settings.find((row) => row.id === "settings")
            .publicScheduleEnabled,
          true,
          "SCHEDULE_CHOICE_CHANGED",
        );
        assert.equal(
          Object.hasOwn(
            before.customers.find((row) => row.id === "legacy-mirror")
              .preferences,
            "marketingOptInUsable",
          ),
          false,
          "LEGACY_OPT_IN_MIRROR_CHANGED",
        );
        assert.equal(before.contacts.length, 0, "IDENTITY_CONTACT_BACKFILLED");
        proof.redeploy = {
          invocations: 2,
          rowsAndMigrationLedgerUnchanged: true,
          explicitPaymentPreferencesPreserved: true,
          unpaidTicketStillHeld: true,
          revokedPermissionNotRegranted: true,
          disabledEntitlementPreserved: true,
          scheduleChoicePreserved: true,
          legacyOptInMirrorUntouched: true,
          identityContactsNotBackfilled: true,
        };
      },
    );
    await prisma.$disconnect();
    prisma = null;
    process.chdir(source);
    await check(
      "published-integration-replay-media-financial-and-backfill-suites",
      async () => {
        const result = await run(
          process.execPath,
          [
            join(source, "test/run-db-suite.mjs"),
            "./test/jest-integration.json",
            "--runTestsByPath",
            ...integrationTests,
            "--runInBand",
          ],
          isolatedEnv,
          480000,
        );
        const text = result.stdout + result.stderr;
        proof.integration = {
          files: integrationTests,
          outputSha256: digest(text),
          summaries: text
            .split(/\r?\n/)
            .filter((line) => /^Test Suites:|^Tests:/.test(line)),
        };
      },
    );
    await check("published-authority-and-command-unit-suites", async () => {
      const result = await run(
        process.execPath,
        [
          req.resolve("jest/bin/jest"),
          "--config",
          join(source, "test/jest-unit.json"),
          "--runTestsByPath",
          ...unitTests,
          "--runInBand",
        ],
        { ...isolatedEnv, NODE_ENV: "test" },
        240000,
      );
      const text = result.stdout + result.stderr;
      proof.unit = {
        files: unitTests,
        outputSha256: digest(text),
        summaries: text
          .split(/\r?\n/)
          .filter((line) => /^Test Suites:|^Tests:/.test(line)),
      };
    });
    proof.status = "PASS";
  } catch (error) {
    proof.failure = {
      code: /^[A-Z_]{3,80}$/.test(error.message)
        ? error.message
        : "CONVERGENCE_PROOF_FAILED",
      errorCode:
        typeof error.code === "string" && /^[A-Z0-9_]{1,40}$/.test(error.code)
          ? error.code
          : null,
      messageSha256: digest(String(error.message)),
    };
    process.exitCode = 1;
  } finally {
    process.chdir(ROOT);
    await prisma?.$disconnect().catch(() => {});
    await db?.end().catch(() => {});
    if (started) {
      await run(pg("pg_ctl"), [
        "-D",
        join(directory, "data"),
        "-m",
        "fast",
        "-w",
        "stop",
      ]);
      proof.serverStopped = true;
    }
    for (const link of links.reverse()) await unlink(link);
    if (directory) {
      assertOwnedDirectory(
        directory,
        await readFile(join(directory, "owner"), "utf8"),
        owner,
      );
      await rm(directory, { recursive: true, force: true });
      proof.clusterRemoved = true;
    }
    proof.finishedAt = new Date().toISOString();
    proof.runnerSha256 = digest(await readFile(fileURLToPath(import.meta.url)));
    await receipt.writeFile(JSON.stringify(proof, null, 2) + "\n");
    await receipt.close();
    console.log(
      JSON.stringify({
        status: proof.status,
        checks: proof.checks.length,
        failure: proof.failure,
        report: options.report,
      }),
    );
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main();
