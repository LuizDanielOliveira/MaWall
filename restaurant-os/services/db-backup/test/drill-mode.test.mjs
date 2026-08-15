import assert from "node:assert/strict";
import test from "node:test";

import {
  readBackupConfig,
  readRestoreConfig,
  readWatchdogConfig,
} from "../src/config.mjs";
import {
  executeBackup,
  executeRestore,
  executeWatchdog,
} from "../src/core.mjs";
import { backupConfig, FakeAdapter, restoreConfig } from "./fake-adapter.mjs";

/**
 * BKP — o ensaio para de acordar o time (defeito 5 do ensaio de 15/08/2026).
 *
 * Um restore drill que falhou disparou `severity: critical,
 * environment: production` no canal de incidente real, como se producao
 * estivesse caindo. (Aquele envio nao chegou a aparecer no Discord por um
 * SEGUNDO defeito, de formato, corrigido em alert-delivery.test.mjs; o de
 * roteamento tratado aqui e independente e continua valendo.) Como o drill
 * roda com BACKUP_ENVIRONMENT=production (o prefixo dos objetos precisa bater),
 * o ambiente sozinho nunca poderia distinguir os dois.
 *
 * A distincao passa a ser declarada na origem, em BACKUP_EXECUTION_MODE, e a
 * regra e fail-closed nas duas direcoes:
 *
 *   nao declarado / valor estranho / outra operacao -> alerta producao;
 *   declarado `drill` no restore -> nunca toca o canal de incidente.
 */

const INCIDENT_URL = "https://alerts.example.invalid/backup";
const DRILL_URL = "https://ensaios.example.invalid/drills";
const BACKUP_ID = "11111111-2222-4333-8444-555555555555";
const DRILL_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const AT = new Date("2026-08-15T03:15:00.000Z");

async function failedRestore(configOverrides) {
  const adapter = new FakeAdapter();
  const backup = await executeBackup({
    config: backupConfig(),
    adapter,
    clock: () => new Date(AT),
    createId: () => BACKUP_ID,
  });
  adapter.options.failDecrypt = true;
  const error = await executeRestore({
    config: restoreConfig(configOverrides),
    adapter,
    manifestKey: backup.manifestKey,
    clock: () => new Date(AT),
    createId: () => DRILL_ID,
  }).then(
    () => null,
    (value) => value,
  );
  assert.ok(error, "o restore precisa falhar para haver alerta");
  assert.equal(error.code, "AGE_DECRYPT_FAILED");
  return adapter;
}

test("a failed drill without its own channel alerts nobody, and says so", async () => {
  const adapter = await failedRestore({ executionMode: "drill" });

  assert.deepEqual(adapter.alerts, []);
  assert.deepEqual(adapter.alertDeliveries, []);
  assert.equal(
    adapter.operations.some((value) => value.startsWith("alert:")),
    false,
  );

  const failed = adapter.events.find(
    (value) => value.event === "restore_failed",
  );
  assert.equal(failed.mode, "drill");
  assert.equal(failed.alertChannel, "none");
  assert.equal(failed.code, "AGE_DECRYPT_FAILED");
});

test("a failed drill with its own channel is delivered there, marked ENSAIO", async () => {
  const adapter = await failedRestore({
    executionMode: "drill",
    drillAlert: { url: DRILL_URL, token: "drill-token" },
  });

  assert.equal(adapter.alertDeliveries.length, 1);
  const [delivery] = adapter.alertDeliveries;
  assert.equal(delivery.url, DRILL_URL);
  assert.equal(
    adapter.alertDeliveries.some((value) => value.url === INCIDENT_URL),
    false,
    "o canal de incidente nao pode receber ensaio",
  );

  const payload = delivery.payload;
  assert.equal(payload.severity, "info");
  assert.equal(payload.mode, "drill");
  assert.equal(payload.drill, true);
  assert.equal(payload.environment, "drill");
  assert.equal(payload.rehearsalOf, "production");
  assert.match(payload.notice, /ENSAIO/u);
  assert.equal(payload.operation, "restore");
  assert.equal(payload.code, "AGE_DECRYPT_FAILED");

  // Nenhum campo do payload pode dizer, sozinho, "producao".
  assert.equal(
    JSON.stringify(payload).includes('"environment":"production"'),
    false,
  );
});

test("production keeps paging: an undeclared mode alerts the incident channel", async () => {
  const base = restoreConfig();
  delete base.executionMode;
  const adapter = await failedRestore(base);

  assert.equal(adapter.alertDeliveries.length, 1);
  const [delivery] = adapter.alertDeliveries;
  assert.equal(delivery.url, INCIDENT_URL);
  assert.equal(delivery.payload.severity, "critical");
  assert.equal(delivery.payload.mode, "live");
  assert.equal(delivery.payload.drill, false);
  assert.equal(delivery.payload.environment, "production");
  const failed = adapter.events.find(
    (value) => value.event === "restore_failed",
  );
  assert.equal(failed.mode, "live");
  assert.equal(failed.alertChannel, "incident");
});

test("any value that is not exactly drill still alerts production", async () => {
  for (const executionMode of [
    "live",
    "DRILL",
    "Drill",
    " drill",
    "rehearsal",
    "",
    null,
    undefined,
    true,
  ]) {
    const adapter = await failedRestore({
      executionMode,
      drillAlert: { url: DRILL_URL, token: "drill-token" },
    });
    assert.equal(adapter.alertDeliveries.length, 1, String(executionMode));
    assert.equal(
      adapter.alertDeliveries[0].url,
      INCIDENT_URL,
      String(executionMode),
    );
    assert.equal(adapter.alertDeliveries[0].payload.severity, "critical");
  }
});

test("backup and watchdog alert production even if a drill config reaches them", async () => {
  const dumpAdapter = new FakeAdapter({ lockBusy: true });
  await assert.rejects(
    executeBackup({
      config: backupConfig({
        executionMode: "drill",
        drillAlert: { url: DRILL_URL, token: "drill-token" },
      }),
      adapter: dumpAdapter,
      createId: () => BACKUP_ID,
    }),
    { code: "BACKUP_ALREADY_RUNNING" },
  );
  assert.equal(dumpAdapter.alertDeliveries.length, 1);
  assert.equal(dumpAdapter.alertDeliveries[0].url, INCIDENT_URL);
  assert.equal(dumpAdapter.alertDeliveries[0].payload.severity, "critical");
  assert.equal(
    dumpAdapter.alertDeliveries[0].payload.environment,
    "production",
  );

  const watchdogAdapter = new FakeAdapter();
  await assert.rejects(
    executeWatchdog({
      config: backupConfig({
        executionMode: "drill",
        drillAlert: { url: DRILL_URL, token: "drill-token" },
      }),
      adapter: watchdogAdapter,
      clock: () => new Date(AT),
    }),
    { code: "NO_VALID_BACKUP" },
  );
  assert.equal(watchdogAdapter.alertDeliveries.length, 1);
  assert.equal(watchdogAdapter.alertDeliveries[0].url, INCIDENT_URL);
  assert.equal(watchdogAdapter.alertDeliveries[0].payload.severity, "critical");
});

test("a successful drill still emits no alert at all", async () => {
  const adapter = new FakeAdapter();
  const backup = await executeBackup({
    config: backupConfig(),
    adapter,
    clock: () => new Date(AT),
    createId: () => BACKUP_ID,
  });
  const report = await executeRestore({
    config: restoreConfig({
      executionMode: "drill",
      drillAlert: { url: DRILL_URL, token: "drill-token" },
    }),
    adapter,
    manifestKey: backup.manifestKey,
    clock: () => new Date("2026-08-15T04:15:00.000Z"),
    createId: () => DRILL_ID,
  });
  assert.equal(report.status, "VERIFIED");
  assert.deepEqual(adapter.alertDeliveries, []);
});

test("the restore config reads the mode and defaults to live when absent", () => {
  const environment = restoreEnvironment();
  assert.equal(readRestoreConfig(environment).executionMode, "live");
  assert.equal(
    readRestoreConfig({ ...environment, BACKUP_EXECUTION_MODE: "live" })
      .executionMode,
    "live",
  );
  assert.equal(
    readRestoreConfig({ ...environment, BACKUP_EXECUTION_MODE: "drill" })
      .executionMode,
    "drill",
  );
});

test("a typo in the mode fails the configuration before any operation alerts", () => {
  const environment = restoreEnvironment();
  for (const value of ["drll", "DRILL", "ensaio", "true", "1"]) {
    assert.throws(
      () => readRestoreConfig({ ...environment, BACKUP_EXECUTION_MODE: value }),
      { code: "EXECUTION_MODE_INVALID" },
      value,
    );
  }
});

test("backup and watchdog configs refuse the drill mode outright", () => {
  const environment = backupEnvironment();
  assert.equal(readBackupConfig(environment).executionMode, "live");
  assert.equal(readWatchdogConfig(environment).executionMode, "live");
  assert.throws(
    () => readBackupConfig({ ...environment, BACKUP_EXECUTION_MODE: "drill" }),
    { code: "DRILL_MODE_FORBIDDEN" },
  );
  assert.throws(
    () =>
      readWatchdogConfig({ ...environment, BACKUP_EXECUTION_MODE: "drill" }),
    { code: "DRILL_MODE_FORBIDDEN" },
  );
  assert.equal(
    readBackupConfig({ ...environment, BACKUP_EXECUTION_MODE: "live" })
      .executionMode,
    "live",
  );
});

test("the drill channel is optional, complete, HTTPS and never the incident URL", () => {
  const environment = restoreEnvironment();
  assert.equal(readRestoreConfig(environment).drillAlert, null);

  const configured = readRestoreConfig({
    ...environment,
    BACKUP_DRILL_ALERT_WEBHOOK_URL: DRILL_URL,
    BACKUP_DRILL_ALERT_WEBHOOK_TOKEN: "drill-token",
  });
  assert.equal(configured.drillAlert.url, `${DRILL_URL}`);
  assert.equal(configured.drillAlert.token, "drill-token");

  assert.throws(
    () =>
      readRestoreConfig({
        ...environment,
        BACKUP_DRILL_ALERT_WEBHOOK_URL: DRILL_URL,
      }),
    { code: "DRILL_ALERT_INCOMPLETE" },
  );
  assert.throws(
    () =>
      readRestoreConfig({
        ...environment,
        BACKUP_DRILL_ALERT_WEBHOOK_URL: "http://ensaios.example.invalid/drills",
        BACKUP_DRILL_ALERT_WEBHOOK_TOKEN: "drill-token",
      }),
    { code: "ALERT_URL_INVALID" },
  );
  assert.throws(
    () =>
      readRestoreConfig({
        ...environment,
        BACKUP_DRILL_ALERT_WEBHOOK_URL: INCIDENT_URL,
        BACKUP_DRILL_ALERT_WEBHOOK_TOKEN: "drill-token",
      }),
    { code: "DRILL_ALERT_URL_MUST_DIFFER" },
  );
});

function backupEnvironment() {
  return {
    DATABASE_URL: "postgresql://test@127.0.0.1:5432/source",
    R2_ENDPOINT: "https://account.r2.cloudflarestorage.com",
    R2_BUCKET: "mawall-backups",
    R2_ACCESS_KEY_ID: "access",
    R2_SECRET_ACCESS_KEY: "secret",
    BACKUP_ENVIRONMENT: "production",
    BACKUP_AGE_RECIPIENT:
      "age1recipient00000000000000000000000000000000000000000000000",
    BACKUP_ALERT_WEBHOOK_URL: INCIDENT_URL,
    BACKUP_ALERT_WEBHOOK_TOKEN: "token",
    RAILWAY_GIT_COMMIT_SHA: "0123456789abcdef0123456789abcdef01234567",
  };
}

function restoreEnvironment() {
  const environment = backupEnvironment();
  delete environment.DATABASE_URL;
  delete environment.BACKUP_AGE_RECIPIENT;
  delete environment.RAILWAY_GIT_COMMIT_SHA;
  return {
    ...environment,
    RESTORE_DATABASE_URL:
      "postgresql://restore@127.0.0.1:5432/mawall_restore_drill",
    RESTORE_CONFIRM_DATABASE: "mawall_restore_drill",
    BACKUP_AGE_IDENTITY_FILE:
      process.platform === "win32"
        ? "C:\\offline\\mawall-backup.agekey"
        : "/offline/mawall-backup.agekey",
  };
}
