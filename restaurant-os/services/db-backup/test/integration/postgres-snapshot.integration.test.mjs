import assert from "node:assert/strict";
import test from "node:test";

import { createProcessAdapter } from "../../src/process-adapter.mjs";
import {
  compareFinancialFingerprints,
  financialCatalogsEqual,
  normalizeFinancialCatalog,
  validateFinancialFingerprint,
} from "../../src/financial-fingerprint.mjs";
import {
  disposableUrl,
  FIXTURE_SQL,
  psql,
  resetDatabase,
  snapshotSentinels,
} from "./postgres-fixture.mjs";

const ENABLED = process.env.BKP_POSTGRES_INTEGRATION === "1";

test(
  "real PostgreSQL exports one snapshot for money/sentinels and pg_dump",
  { skip: ENABLED ? false : "set BKP_POSTGRES_INTEGRATION=1 explicitly" },
  async () => {
    const sourceUrl = disposableUrl(
      process.env.BKP_TEST_SOURCE_DATABASE_URL,
      "BKP_TEST_SOURCE_DATABASE_URL",
    );
    const restoreUrl = disposableUrl(
      process.env.BKP_TEST_RESTORE_DATABASE_URL,
      "BKP_TEST_RESTORE_DATABASE_URL",
    );
    assert.notEqual(sourceUrl, restoreUrl, "source and restore must differ");

    const adapter = createProcessAdapter();
    let temporaryDirectory = null;
    let snapshot = null;
    let releaseLock = null;
    const oldUmask = process.umask(0o077);
    try {
      await resetDatabase(sourceUrl, "reset source");
      await resetDatabase(restoreUrl, "reset restore");
      await psql(sourceUrl, FIXTURE_SQL, "load source fixture");

      releaseLock = await adapter.acquireDatabaseLock({
        databaseUrl: sourceUrl,
        name: "mawall-bkp-integration-lock",
      });
      assert.equal(typeof releaseLock, "function");
      assert.equal(
        await adapter.acquireDatabaseLock({
          databaseUrl: sourceUrl,
          name: "mawall-bkp-integration-lock",
        }),
        null,
      );
      await releaseLock();
      releaseLock = null;

      snapshot = await adapter.acquireConsistentSnapshot({
        databaseUrl: sourceUrl,
      });
      const catalog = normalizeFinancialCatalog(snapshot.financialCatalog);
      assert.equal(snapshot.sentinels.bills, "1");
      const expectedMoney = validateFinancialFingerprint(
        snapshot.financialFingerprint,
        catalog,
      );
      assert.equal(JSON.stringify(expectedMoney).includes("PAID"), false);

      // This write happens after pg_export_snapshot. A correct dump keeps the
      // first bill and remains valid instead of rejecting normal source traffic.
      await psql(
        sourceUrl,
        `INSERT INTO "Bill" (id, "tenantId", "branchId", status, "totalCents") VALUES ('bill-after-snapshot', 'tenant-1', 'branch-1', 'OPEN', 99999);`,
        "write after exported snapshot",
      );

      temporaryDirectory = await adapter.createTemporaryDirectory({
        mode: 0o700,
      });
      const dumpPath = `${temporaryDirectory}/snapshot.dump`;
      await adapter.pgDump({
        databaseUrl: sourceUrl,
        outputPath: dumpPath,
        format: "custom",
        noOwner: true,
        noPrivileges: true,
        snapshotId: snapshot.snapshotId,
      });
      await snapshot.release();
      snapshot = null;

      assert.ok((await adapter.pgRestoreList(dumpPath)) >= 10);
      assert.equal((await adapter.readSentinels(sourceUrl)).bills, "2");
      await adapter.assertDatabaseEmpty(restoreUrl);
      await adapter.pgRestore({
        databaseUrl: restoreUrl,
        inputPath: dumpPath,
        exitOnError: true,
        singleTransaction: true,
        noOwner: true,
        noPrivileges: true,
      });
      await adapter.analyze(restoreUrl);

      const restoredCatalog = normalizeFinancialCatalog(
        await adapter.readFinancialCatalog(restoreUrl),
      );
      assert.equal(financialCatalogsEqual(catalog, restoredCatalog), true);
      const restoredMoney = validateFinancialFingerprint(
        await adapter.readFinancialFingerprint({
          databaseUrl: restoreUrl,
          catalog,
        }),
        catalog,
      );
      assert.deepEqual(
        await adapter.readSentinels(restoreUrl),
        snapshotSentinels(),
      );
      const comparison = compareFinancialFingerprints(
        expectedMoney,
        restoredMoney,
        catalog,
      );
      assert.equal(comparison.ok, true);
      assert.ok(comparison.comparedMetrics > 0);
      assert.equal(comparison.firstDivergence, null);
    } finally {
      process.umask(oldUmask);
      if (snapshot) await snapshot.release().catch(() => {});
      if (releaseLock) await releaseLock().catch(() => {});
      if (temporaryDirectory) {
        await adapter
          .removeTemporaryDirectory(temporaryDirectory)
          .catch(() => {});
      }
      await resetDatabase(sourceUrl, "cleanup source").catch(() => {});
      await resetDatabase(restoreUrl, "cleanup restore").catch(() => {});
    }
  },
);
