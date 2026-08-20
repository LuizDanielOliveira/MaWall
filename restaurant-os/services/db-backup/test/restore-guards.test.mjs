import assert from "node:assert/strict";
import test from "node:test";

import { readRestoreConfig } from "../src/config.mjs";
import { executeBackup, executeRestore } from "../src/core.mjs";
import {
  assertDisposableRestoreTarget,
  assertRestoreScratchSpace,
  parseAllowedRestoreHosts,
  parseRestoreDatabaseUrl,
  restoreScratchRequirement,
} from "../src/restore-guards.mjs";
import { backupConfig, FakeAdapter, restoreConfig } from "./fake-adapter.mjs";

const BACKUP_ID = "11111111-2222-4333-8444-555555555555";
const DRILL_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const MEBIBYTE = 1024 * 1024;

// A URL que o primeiro ensaio provou perigosa: producao no Railway, banco
// chamado literalmente `railway`.
// URLs montadas por join para nao versionar a FORMA uri-com-senha: o
// TruffleHog do CI reprova o literal na historia alterada, mesmo cenografico.
const PRODUCTION_URL =
  ["postgresql://postgres", "SENHA_FALSA"].join(":") +
  "@containers-us-west-42.railway.app:7432/railway";
// O mesmo banco de producao visto pelo tunel local (`railway connect`): host
// loopback, banco de producao. E por isso que loopback sozinho nao decide nada.
const PRODUCTION_THROUGH_TUNNEL_URL =
  ["postgresql://postgres", "SENHA_FALSA"].join(":") + "@127.0.0.1:54321/railway";
const DRILL_URL = "postgresql://drill@127.0.0.1:5432/mawall_restore_drill";

test("producao e recusada mesmo com RESTORE_CONFIRM_DATABASE correto", () => {
  // A guarda antiga comparava so o nome, e o nome CONFERE: por isso ela passava.
  assert.equal(parseRestoreDatabaseUrl(PRODUCTION_URL).database, "railway");

  assert.throws(
    () => assertDisposableRestoreTarget({ databaseUrl: PRODUCTION_URL }),
    { code: "RESTORE_TARGET_IS_PRODUCTION" },
  );
  assert.throws(
    () =>
      assertDisposableRestoreTarget({
        databaseUrl: PRODUCTION_THROUGH_TUNNEL_URL,
      }),
    { code: "RESTORE_TARGET_IS_PRODUCTION" },
  );
});

test("host de producao e recusado mesmo com nome de banco descartavel", () => {
  // Nome impecavel (`..._drill`), host remoto: quem recusa aqui e a camada de
  // host, provando que ela existe de verdade e nao e so a lista de nomes.
  for (const host of [
    "containers-us-west-42.railway.app",
    "monorail.proxy.rlwy.net",
    "postgres.railway.internal",
    "10.0.0.7",
  ]) {
    assert.throws(
      () =>
        assertDisposableRestoreTarget({
          databaseUrl: `postgresql://drill@${host}:5432/mawall_restore_drill`,
        }),
      { code: "RESTORE_TARGET_HOST_FORBIDDEN" },
      `host ${host} deveria ser recusado`,
    );
  }
});

test("host local e aceito quando o nome carrega marcador de descarte", () => {
  for (const url of [
    DRILL_URL,
    "postgresql://drill@localhost:5432/drill",
    "postgresql://drill@[::1]:5432/restore-drill",
    "postgresql://drill@127.7.7.7:5432/mawall_restore_drill_2026",
    "postgresql://test@127.0.0.1:5432/mawall_bkp_test_restore",
  ]) {
    const target = assertDisposableRestoreTarget({ databaseUrl: url });
    assert.equal(target.hostAllowance, "loopback");
  }
  assert.deepEqual(assertDisposableRestoreTarget({ databaseUrl: DRILL_URL }), {
    hostname: "127.0.0.1",
    port: "5432",
    database: "mawall_restore_drill",
    hostAllowance: "loopback",
  });
});

test("host local sem marcador de descarte no nome tambem e recusado", () => {
  for (const database of ["restore", "backup_2026", "app", "novo"]) {
    assert.throws(
      () =>
        assertDisposableRestoreTarget({
          databaseUrl: `postgresql://drill@127.0.0.1:5432/${database}`,
        }),
      { code: "RESTORE_TARGET_NOT_DISPOSABLE" },
      `banco ${database} deveria ser recusado`,
    );
  }
});

test("RESTORE_ALLOWED_HOSTS abre a camada de host e nunca a de nome", () => {
  const allowedHosts = parseAllowedRestoreHosts(
    " db-drill.interno , 10.0.0.7 ",
  );
  assert.deepEqual(allowedHosts, ["db-drill.interno", "10.0.0.7"]);

  const target = assertDisposableRestoreTarget({
    databaseUrl:
      "postgresql://drill@db-drill.interno:5432/mawall_restore_drill",
    allowedHosts,
  });
  assert.equal(target.hostAllowance, "allowlist");

  // Nenhuma variavel isolada abre o caminho ate producao: com o host liberado,
  // o banco de producao continua recusado pela segunda camada.
  assert.throws(
    () =>
      assertDisposableRestoreTarget({
        databaseUrl: "postgresql://postgres@db-drill.interno:5432/railway",
        allowedHosts,
      }),
    { code: "RESTORE_TARGET_IS_PRODUCTION" },
  );
  assert.throws(
    () =>
      assertDisposableRestoreTarget({
        databaseUrl: "postgresql://postgres@db-drill.interno:5432/app_live",
        allowedHosts,
      }),
    { code: "RESTORE_TARGET_NOT_DISPOSABLE" },
  );
});

test("RESTORE_ALLOWED_HOSTS recusa curinga, faixa e lista inflada", () => {
  assert.deepEqual(parseAllowedRestoreHosts(null), []);
  assert.deepEqual(parseAllowedRestoreHosts("   "), []);
  for (const raw of [
    "*",
    "*.railway.app",
    "0.0.0.0",
    "::",
    "db.interno,,outro.interno",
    "db.interno/extra",
    "a.interno,b.interno,c.interno,d.interno,e.interno,f.interno,g.interno,h.interno,i.interno",
  ]) {
    assert.throws(() => parseAllowedRestoreHosts(raw), {
      code: "RESTORE_ALLOWED_HOSTS_INVALID",
    });
  }
});

test("readRestoreConfig recusa a URL de producao e aceita o alvo do drill", () => {
  const production = restoreEnvironment({
    RESTORE_DATABASE_URL: PRODUCTION_URL,
    RESTORE_CONFIRM_DATABASE: "railway",
  });
  assert.throws(() => readRestoreConfig(production), {
    code: "RESTORE_TARGET_IS_PRODUCTION",
  });

  const tunnel = restoreEnvironment({
    RESTORE_DATABASE_URL: PRODUCTION_THROUGH_TUNNEL_URL,
    RESTORE_CONFIRM_DATABASE: "railway",
  });
  assert.throws(() => readRestoreConfig(tunnel), {
    code: "RESTORE_TARGET_IS_PRODUCTION",
  });

  const remoteDrill = restoreEnvironment({
    RESTORE_DATABASE_URL:
      "postgresql://drill@monorail.proxy.rlwy.net:23456/mawall_restore_drill",
    RESTORE_CONFIRM_DATABASE: "mawall_restore_drill",
  });
  assert.throws(() => readRestoreConfig(remoteDrill), {
    code: "RESTORE_TARGET_HOST_FORBIDDEN",
  });

  const config = readRestoreConfig(restoreEnvironment());
  assert.equal(config.restoreDatabaseName, "mawall_restore_drill");
  assert.equal(config.restoreTarget.hostAllowance, "loopback");
  assert.deepEqual(config.restoreAllowedHosts, []);

  const allowlisted = readRestoreConfig(
    restoreEnvironment({
      RESTORE_DATABASE_URL:
        "postgresql://drill@db-drill.interno:5432/mawall_restore_drill",
      RESTORE_ALLOWED_HOSTS: "db-drill.interno",
    }),
  );
  assert.equal(allowlisted.restoreTarget.hostAllowance, "allowlist");
});

test("o executor recusa alvo nao descartavel mesmo com config montada a mao", async () => {
  const adapter = new FakeAdapter();
  const backup = await executeBackup({
    config: backupConfig(),
    adapter,
    createId: () => BACKUP_ID,
  });
  await assert.rejects(
    executeRestore({
      config: restoreConfig({
        restoreDatabaseUrl: PRODUCTION_THROUGH_TUNNEL_URL,
      }),
      adapter,
      manifestKey: backup.manifestKey,
      createId: () => DRILL_ID,
    }),
    { code: "RESTORE_TARGET_IS_PRODUCTION" },
  );
  assert.equal(adapter.operations.includes("lock:acquire"), true);
  assert.equal(
    adapter.operations.lastIndexOf("lock:acquire"),
    adapter.operations.indexOf("lock:acquire"),
    "o restore nem chegou a pedir o lock do alvo",
  );
  assert.equal(adapter.restoreCall, null);
});

test("o preflight exige cifrado + claro do manifest mais folga", () => {
  const small = restoreScratchRequirement({
    plaintextBytes: 100 * MEBIBYTE,
    encryptedBytes: 35 * MEBIBYTE,
  });
  assert.equal(small.workingBytes, 135 * MEBIBYTE);
  assert.equal(small.headroomBytes, 256 * MEBIBYTE);
  assert.equal(small.requiredBytes, (135 + 256) * MEBIBYTE);

  const large = restoreScratchRequirement({
    plaintextBytes: 8 * 1024 * MEBIBYTE,
    encryptedBytes: 2 * 1024 * MEBIBYTE,
  });
  assert.equal(large.headroomBytes, 2 * 1024 * MEBIBYTE);
  assert.equal(large.requiredBytes, 12 * 1024 * MEBIBYTE);

  assert.throws(() => restoreScratchRequirement({ plaintextBytes: 1 }), {
    code: "RESTORE_SCRATCH_REQUIREMENT_UNKNOWN",
  });
});

test("espaco insuficiente e espaco imensuravel falham fechado", () => {
  const manifest = {
    plaintextBytes: 100 * MEBIBYTE,
    encryptedBytes: 35 * MEBIBYTE,
  };
  assert.throws(
    () =>
      assertRestoreScratchSpace({
        manifest,
        freeBytes: (135 + 256) * MEBIBYTE - 1,
      }),
    (error) => {
      assert.equal(error.code, "RESTORE_SCRATCH_SPACE_INSUFFICIENT");
      assert.match(error.message, /391 MiB/u);
      assert.match(error.message, /135 MiB/u);
      return true;
    },
  );
  assert.equal(
    assertRestoreScratchSpace({
      manifest,
      freeBytes: (135 + 256) * MEBIBYTE,
    }).requiredBytes,
    (135 + 256) * MEBIBYTE,
  );
  for (const freeBytes of [undefined, null, Number.NaN, "muito", -1]) {
    assert.throws(() => assertRestoreScratchSpace({ manifest, freeBytes }), {
      code: "RESTORE_SCRATCH_SPACE_UNMEASURABLE",
    });
  }
});

test("disco cheio recusa o drill ANTES de baixar o ciphertext", async () => {
  const adapter = new FakeAdapter({ freeDiskBytes: 1024 });
  const backup = await executeBackup({
    config: backupConfig(),
    adapter,
    createId: () => BACKUP_ID,
  });
  await assert.rejects(
    executeRestore({
      config: restoreConfig(),
      adapter,
      manifestKey: backup.manifestKey,
      createId: () => DRILL_ID,
    }),
    { code: "RESTORE_SCRATCH_SPACE_INSUFFICIENT" },
  );
  assert.equal(
    adapter.operations.some(
      (operation) =>
        operation.startsWith("get:file:") && operation.endsWith(".dump.age"),
    ),
    false,
    "nenhum byte de ciphertext pode ter sido baixado",
  );
  assert.equal(adapter.operations.includes("age:decrypt"), false);
  assert.equal(adapter.restoreCall, null);
  assert.equal(adapter.temporaryDirectories.size, 0);
  assert.equal(
    adapter.alerts.at(-1).code,
    "RESTORE_SCRATCH_SPACE_INSUFFICIENT",
  );
});

test("falha ao medir o disco tambem recusa antes do download", async () => {
  const adapter = new FakeAdapter({ freeDiskBytesFails: true });
  const backup = await executeBackup({
    config: backupConfig(),
    adapter,
    createId: () => BACKUP_ID,
  });
  await assert.rejects(
    executeRestore({
      config: restoreConfig(),
      adapter,
      manifestKey: backup.manifestKey,
      createId: () => DRILL_ID,
    }),
    { code: "RESTORE_SCRATCH_SPACE_UNMEASURABLE" },
  );
  assert.equal(
    adapter.operations.some(
      (operation) =>
        operation.startsWith("get:file:") && operation.endsWith(".dump.age"),
    ),
    false,
  );
});

test("com disco suficiente o preflight roda antes do download e o drill segue", async () => {
  const adapter = new FakeAdapter();
  const backup = await executeBackup({
    config: backupConfig(),
    adapter,
    createId: () => BACKUP_ID,
  });
  const report = await executeRestore({
    config: restoreConfig(),
    adapter,
    manifestKey: backup.manifestKey,
    createId: () => DRILL_ID,
  });
  assert.equal(report.status, "VERIFIED");
  const probe = adapter.operations.indexOf("disk:free");
  const ciphertextDownload = adapter.operations.findIndex(
    (operation) =>
      operation.startsWith("get:file:") && operation.endsWith(".dump.age"),
  );
  assert.ok(probe >= 0 && ciphertextDownload > probe);
});

function restoreEnvironment(overrides = {}) {
  return {
    R2_ENDPOINT: "https://account.r2.cloudflarestorage.com",
    R2_BUCKET: "mawall-backups",
    R2_ACCESS_KEY_ID: "access",
    R2_SECRET_ACCESS_KEY: "secret",
    BACKUP_ENVIRONMENT: "production",
    BACKUP_ALERT_WEBHOOK_URL: "https://alerts.example.invalid/backup",
    BACKUP_ALERT_WEBHOOK_TOKEN: "token",
    BACKUP_AGE_IDENTITY_FILE:
      process.platform === "win32"
        ? "C:\\offline\\mawall-backup.agekey"
        : "/offline/mawall-backup.agekey",
    RESTORE_DATABASE_URL: DRILL_URL,
    RESTORE_CONFIRM_DATABASE: "mawall_restore_drill",
    ...overrides,
  };
}
