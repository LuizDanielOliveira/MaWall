import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { readVerifyConfig } from "../src/config.mjs";
import { executeBackup, executeVerify } from "../src/core.mjs";
import { parseVerifyOptions } from "../src/verify-options.mjs";
import { backupConfig, FakeAdapter } from "./fake-adapter.mjs";

/**
 * BKP-01 — `verify`: conferir um backup SEM restaurar.
 *
 * O primeiro ensaio de restore de verdade (15/08/2026) mostrou que a unica
 * conferencia disponivel era o restore inteiro — Postgres descartavel de pe,
 * dump completo baixado, `pg_restore`. Conferir ficou caro, e o que fica caro
 * deixa de ser feito. Estes casos provam o comando barato: sem banco, sem
 * Docker, sem rede — o adapter e um fake, e o de baixo EXPLODE se qualquer
 * caminho de banco for tocado.
 */

const BACKUP_ID = "11111111-2222-4333-8444-555555555555";
const VERIFY_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const BACKUP_AT = new Date("2026-08-12T06:15:00.000Z");
const ONE_HOUR_LATER = new Date("2026-08-12T07:15:00.000Z");

function verifyConfig(overrides = {}) {
  const base = backupConfig();
  delete base.databaseUrl;
  delete base.ageRecipient;
  delete base.gitSha;
  delete base.deploymentId;
  delete base.railwayEnvironment;
  delete base.railwayService;
  delete base.retention;
  delete base.minimumPlaintextBytes;
  return {
    ...base,
    // Espelha readVerifyConfig: verify nunca alerta, entao nao tem canal.
    alert: null,
    ageIdentityFile: "/offline/age-identity.txt",
    ...overrides,
  };
}

/**
 * Contrato central do comando: verify NAO ABRE BANCO. O fixture (um backup
 * commitado) precisa do caminho de banco, entao o adapter e SELADO depois de
 * montado: dali em diante, lock, snapshot, restore, ANALYZE ou consulta de
 * versao derrubam o teste com o nome do metodo. Um refactor futuro nao
 * consegue reintroduzir a dependencia de Postgres em silencio.
 */
class DatabaseForbiddenAdapter extends FakeAdapter {
  constructor(options = {}) {
    super(options);
    this.sealed = false;
  }

  seal() {
    this.sealed = true;
    return this;
  }

  refuseWhenSealed(name) {
    if (this.sealed) throw new Error(`verify tocou ${name}`);
  }

  async acquireDatabaseLock(call) {
    this.refuseWhenSealed("acquireDatabaseLock");
    return super.acquireDatabaseLock(call);
  }

  async acquireConsistentSnapshot(call) {
    this.refuseWhenSealed("acquireConsistentSnapshot");
    return super.acquireConsistentSnapshot(call);
  }

  async assertDatabaseEmpty(...args) {
    this.refuseWhenSealed("assertDatabaseEmpty");
    return super.assertDatabaseEmpty(...args);
  }

  async pgRestore(call) {
    this.refuseWhenSealed("pgRestore");
    return super.pgRestore(call);
  }

  async analyze(...args) {
    this.refuseWhenSealed("analyze");
    return super.analyze(...args);
  }

  async postgresServerVersion(...args) {
    this.refuseWhenSealed("postgresServerVersion");
    return super.postgresServerVersion(...args);
  }

  async pgDump(call) {
    this.refuseWhenSealed("pgDump");
    return super.pgDump(call);
  }
}

async function committedBackup(adapter) {
  const result = await executeBackup({
    config: backupConfig(),
    adapter,
    clock: () => new Date(BACKUP_AT),
    createId: () => BACKUP_ID,
  });
  adapter.seal();
  return result;
}

test("verify raso confere manifest, digests e HeadObject sem banco e sem baixar o dump", async () => {
  const adapter = new DatabaseForbiddenAdapter();
  const backup = await committedBackup(adapter);
  const operationsBefore = adapter.operations.length;

  const report = await executeVerify({
    config: verifyConfig(),
    adapter,
    manifestKey: backup.manifestKey,
    clock: () => new Date(ONE_HOUR_LATER),
    createId: () => VERIFY_ID,
  });

  assert.equal(report.status, "VERIFIED");
  assert.equal(report.depth, "manifest");
  assert.equal(report.backupId, BACKUP_ID);
  assert.equal(report.objectKey, backup.objectKey);
  assert.equal(report.retentionClass, "daily");
  assert.equal(report.ageHours, 1);
  assert.equal(report.maxAgeHours, 30);
  assert.equal(report.checks.ciphertextHead, true);
  assert.equal(report.checks.manifestFinancialDigests, true);
  assert.equal(report.checks.ageDecryption, false);
  assert.deepEqual(report.notProven, [
    "CIPHERTEXT_BYTES",
    "AGE_DECRYPTION",
    "ARCHIVE_STRUCTURE",
    "PG_RESTORE_INTO_DATABASE",
    "RESTORED_DATA_RECONCILIATION",
  ]);

  // O que a verificacao rasa custou: baixou APENAS o manifest (KB) e fez dois
  // HEAD. O ciphertext (o objeto grande) nunca foi transferido.
  const operations = adapter.operations.slice(operationsBefore);
  assert.deepEqual(operations, [
    "temp:create",
    `get:file:${backup.manifestKey}`,
    `head:${backup.manifestKey}`,
    `head:${backup.objectKey}`,
    "temp:remove",
  ]);
  assert.equal(adapter.temporaryDirectories.size, 0);
  assert.equal(adapter.alerts.length, 0);
});

test("verify --deep decifra, confere o sha do dump claro e roda pg_restore --list, ainda sem banco", async () => {
  const adapter = new DatabaseForbiddenAdapter();
  const backup = await committedBackup(adapter);

  const report = await executeVerify({
    config: verifyConfig(),
    adapter,
    manifestKey: backup.manifestKey,
    deep: true,
    clock: () => new Date(ONE_HOUR_LATER),
    createId: () => VERIFY_ID,
  });

  assert.equal(report.status, "VERIFIED");
  assert.equal(report.depth, "plaintext");
  assert.equal(report.checks.ciphertextChecksum, true);
  assert.equal(report.checks.plaintextChecksum, true);
  assert.equal(report.checks.archiveStructure, true);
  assert.equal(report.restoreListEntries, 42);
  assert.deepEqual(report.notProven, [
    "PG_RESTORE_INTO_DATABASE",
    "RESTORED_DATA_RECONCILIATION",
  ]);
  assert.ok(adapter.operations.includes("age:identity-preflight"));
  assert.ok(adapter.operations.includes("age:decrypt"));
  assert.ok(adapter.operations.includes("pg_restore:list"));
  // Nem no caminho profundo existe restauracao: o dump claro e lido, nao
  // aplicado.
  assert.equal(adapter.restoreCall, null);
  assert.equal(adapter.temporaryDirectories.size, 0);
});

test("verify --deep sem identidade age configurada reprova antes de gastar rede", async () => {
  const adapter = new DatabaseForbiddenAdapter();
  const backup = await committedBackup(adapter);
  const operationsBefore = adapter.operations.length;

  await assert.rejects(
    executeVerify({
      config: verifyConfig({ ageIdentityFile: null }),
      adapter,
      manifestKey: backup.manifestKey,
      deep: true,
      clock: () => new Date(ONE_HOUR_LATER),
      createId: () => VERIFY_ID,
    }),
    { code: "AGE_IDENTITY_REQUIRED" },
  );
  // Nem o manifest chega a ser baixado: a variavel ausente ja era conhecida.
  assert.deepEqual(adapter.operations.slice(operationsBefore), []);
  assert.equal(adapter.temporaryDirectories.size, 0);
});

test("verify reprova o ciphertext truncado, apagado ou com checksum trocado", async () => {
  const missing = new DatabaseForbiddenAdapter();
  const backupMissing = await committedBackup(missing);
  missing.objects.delete(backupMissing.objectKey);
  await assert.rejects(
    executeVerify({
      config: verifyConfig(),
      adapter: missing,
      manifestKey: backupMissing.manifestKey,
      clock: () => new Date(ONE_HOUR_LATER),
      createId: () => VERIFY_ID,
    }),
    { code: "STORAGE_HEAD_FAILED" },
  );

  // O truncamento aparece DEPOIS do commit: o backup em si passou pelo proprio
  // HeadObject, e so a conferencia posterior encontra o objeto encolhido.
  const truncated = new DatabaseForbiddenAdapter();
  const backupTruncated = await committedBackup(truncated);
  truncated.options.headSizeMismatch = true;
  await assert.rejects(
    executeVerify({
      config: verifyConfig(),
      adapter: truncated,
      manifestKey: backupTruncated.manifestKey,
      clock: () => new Date(ONE_HOUR_LATER),
      createId: () => VERIFY_ID,
    }),
    { code: "STORAGE_HEAD_MISMATCH" },
  );

  // Corrupcao que so aparece nos BYTES: HEAD continua batendo (tamanho e
  // metadados intactos) e apenas o caminho profundo pega.
  const corrupted = new DatabaseForbiddenAdapter({
    corruptCiphertextDownload: true,
  });
  const backupCorrupted = await committedBackup(corrupted);
  const shallow = await executeVerify({
    config: verifyConfig(),
    adapter: corrupted,
    manifestKey: backupCorrupted.manifestKey,
    clock: () => new Date(ONE_HOUR_LATER),
    createId: () => VERIFY_ID,
  });
  assert.equal(shallow.status, "VERIFIED");
  await assert.rejects(
    executeVerify({
      config: verifyConfig(),
      adapter: corrupted,
      manifestKey: backupCorrupted.manifestKey,
      deep: true,
      clock: () => new Date(ONE_HOUR_LATER),
      createId: () => VERIFY_ID,
    }),
    { code: "CIPHERTEXT_CHECKSUM_MISMATCH" },
  );
});

test("verify recusa manifest adulterado no bucket e metadado do objeto divergente", async () => {
  const adapter = new DatabaseForbiddenAdapter();
  const backup = await committedBackup(adapter);
  const stored = adapter.objects.get(backup.manifestKey);
  // Somas financeiras trocadas dentro do manifest: os SHA-256 sao
  // recalculados, entao editar o bucket nao passa despercebido.
  stored.json.financialFingerprint.tables.Bill.sum_totalCents = "1";
  stored.body = Buffer.from(`${JSON.stringify(stored.json)}\n`);
  await assert.rejects(
    executeVerify({
      config: verifyConfig(),
      adapter,
      manifestKey: backup.manifestKey,
      clock: () => new Date(ONE_HOUR_LATER),
      createId: () => VERIFY_ID,
    }),
    { code: "MANIFEST_FINANCIAL_CHECKSUM_MISMATCH" },
  );

  const swapped = new DatabaseForbiddenAdapter();
  const other = await committedBackup(swapped);
  const manifestObject = swapped.objects.get(other.manifestKey);
  manifestObject.metadata = {
    ...manifestObject.metadata,
    "backup-id": "99999999-2222-4333-8444-555555555555",
  };
  await assert.rejects(
    executeVerify({
      config: verifyConfig(),
      adapter: swapped,
      manifestKey: other.manifestKey,
      clock: () => new Date(ONE_HOUR_LATER),
      createId: () => VERIFY_ID,
    }),
    { code: "MANIFEST_METADATA_MISMATCH" },
  );
});

test("verify reprova backup vencido e aceita janela explicita do operador", async () => {
  const adapter = new DatabaseForbiddenAdapter();
  const backup = await committedBackup(adapter);
  const muchLater = new Date("2026-08-14T06:15:00.000Z");

  await assert.rejects(
    executeVerify({
      config: verifyConfig(),
      adapter,
      manifestKey: backup.manifestKey,
      clock: () => new Date(muchLater),
      createId: () => VERIFY_ID,
    }),
    { code: "BACKUP_STALE" },
  );

  const report = await executeVerify({
    config: verifyConfig(),
    adapter,
    manifestKey: backup.manifestKey,
    maxAgeHours: 72,
    clock: () => new Date(muchLater),
    createId: () => VERIFY_ID,
  });
  assert.equal(report.status, "VERIFIED");
  assert.equal(report.ageHours, 48);
  assert.equal(report.maxAgeHours, 72);
});

test("verify nao aplica a janela de 30h do daily a copias weekly e monthly", async () => {
  const adapter = new DatabaseForbiddenAdapter();
  // 2026-11-01 e domingo E dia 1: o backup promove weekly e monthly.
  const promotedAt = new Date("2026-11-01T06:15:00.000Z");
  await executeBackup({
    config: backupConfig(),
    adapter,
    clock: () => new Date(promotedAt),
    createId: () => BACKUP_ID,
  });
  adapter.seal();
  const weeklyKey = [...adapter.objects.keys()].find(
    (key) =>
      key.startsWith("mawall-production/weekly/") &&
      key.endsWith(".manifest.json"),
  );

  // Cinco dias depois: reprovaria como daily (120h > 30h), passa como weekly.
  const report = await executeVerify({
    config: verifyConfig(),
    adapter,
    manifestKey: weeklyKey,
    clock: () => new Date("2026-11-06T06:15:00.000Z"),
    createId: () => VERIFY_ID,
  });
  assert.equal(report.retentionClass, "weekly");
  assert.equal(report.maxAgeHours, 192);
  assert.equal(report.ageHours, 120);
});

test("verify --latest escolhe o manifest mais recente da classe e recusa prefixo de fora", async () => {
  const adapter = new DatabaseForbiddenAdapter();
  let last = null;
  for (const day of ["10", "11", "12"]) {
    last = await executeBackup({
      config: backupConfig(),
      adapter,
      clock: () => new Date(`2026-08-${day}T06:15:00.000Z`),
      createId: () => `11111111-2222-4333-8444-5555555555${day}`,
    });
  }
  adapter.seal();

  const report = await executeVerify({
    config: verifyConfig(),
    adapter,
    retentionClass: "daily",
    clock: () => new Date(ONE_HOUR_LATER),
    createId: () => VERIFY_ID,
  });
  assert.equal(report.manifestKey, last.manifestKey);

  await assert.rejects(
    executeVerify({
      config: verifyConfig(),
      adapter,
      manifestKey:
        "mawall-staging/daily/2026/08/20260812T061500Z_sha_id.manifest.json",
      clock: () => new Date(ONE_HOUR_LATER),
      createId: () => VERIFY_ID,
    }),
    { code: "MANIFEST_KEY_INVALID" },
  );

  const empty = new DatabaseForbiddenAdapter().seal();
  await assert.rejects(
    executeVerify({
      config: verifyConfig(),
      adapter: empty,
      retentionClass: "monthly",
      clock: () => new Date(ONE_HOUR_LATER),
      createId: () => VERIFY_ID,
    }),
    { code: "NO_VALID_BACKUP" },
  );
});

test("verify nao alerta o canal de incidente nem quando falha", async () => {
  const adapter = new DatabaseForbiddenAdapter();
  const backup = await committedBackup(adapter);
  adapter.objects.delete(backup.objectKey);

  await assert.rejects(
    executeVerify({
      config: verifyConfig(),
      adapter,
      manifestKey: backup.manifestKey,
      clock: () => new Date(ONE_HOUR_LATER),
      createId: () => VERIFY_ID,
    }),
    { code: "STORAGE_HEAD_FAILED" },
  );
  assert.equal(adapter.alerts.length, 0);
  assert.equal(adapter.operations.includes("alert"), false);
  assert.equal(adapter.events.at(-1).alertChannel, "none");
});

test("readVerifyConfig dispensa banco e canal de alerta, e exige identidade absoluta", () => {
  const environment = {
    BACKUP_ENVIRONMENT: "production",
    R2_ENDPOINT: "https://account.r2.cloudflarestorage.com",
    R2_BUCKET: "mawall-backups",
    R2_ACCESS_KEY_ID: "access-read",
    R2_SECRET_ACCESS_KEY: "secret-read",
  };

  const config = readVerifyConfig(environment);
  assert.equal(config.objectRoot, "mawall-production");
  assert.equal(config.alert, null);
  assert.equal(config.ageIdentityFile, null);
  assert.equal(config.timeoutSeconds, 900);

  // A sessao do ensaio traz DATABASE_URL no env-file exportado do servico;
  // verify nao usa e nao pode exigir que o operador edite o arquivo secreto.
  const withSourceUrl = readVerifyConfig({
    ...environment,
    DATABASE_URL: "postgresql://producao:5432/railway",
  });
  assert.equal("databaseUrl" in withSourceUrl, false);

  assert.throws(
    () =>
      readVerifyConfig({
        ...environment,
        BACKUP_AGE_IDENTITY_FILE: "chave-relativa.agekey",
      }),
    { code: "AGE_IDENTITY_PATH_NOT_ABSOLUTE" },
  );
  assert.throws(
    () =>
      readVerifyConfig({
        ...environment,
        BACKUP_AGE_PRIVATE_KEY: "AGE-SECRET-KEY-1EXEMPLO",
      }),
    { code: "AGE_PRIVATE_KEY_LITERAL_FORBIDDEN" },
  );
});

test("parseVerifyOptions recusa alvo ausente, duplicado e flag desconhecida", () => {
  const key = "mawall-production/daily/2026/08/x.manifest.json";

  assert.deepEqual(parseVerifyOptions(["--manifest", key]), {
    manifestKey: key,
    retentionClass: null,
    deep: false,
    maxAgeHours: null,
    reportPath: null,
  });
  assert.deepEqual(
    parseVerifyOptions([
      "--latest",
      "weekly",
      "--deep",
      "--max-age-hours=200",
      "--report",
      "C:/evidencias/verify.json",
    ]),
    {
      manifestKey: null,
      retentionClass: "weekly",
      deep: true,
      maxAgeHours: 200,
      reportPath: "C:/evidencias/verify.json",
    },
  );

  for (const [argv, code] of [
    [[], "VERIFY_TARGET_REQUIRED"],
    [["--manifest", key, "--latest", "daily"], "VERIFY_TARGET_REQUIRED"],
    [["--latest", "hourly"], "VERIFY_RETENTION_CLASS_INVALID"],
    // O typo que este parser existe para pegar: sem ele, `--dep` seria
    // ignorado e a verificacao rasa passaria por profunda.
    [["--manifest", key, "--dep"], "VERIFY_ARGUMENT_UNKNOWN"],
    [["--manifest", key, "--deep=1"], "VERIFY_ARGUMENT_INVALID"],
    [["--manifest", key, "--deep", "--deep"], "VERIFY_ARGUMENT_DUPLICATED"],
    [["--manifest"], "VERIFY_ARGUMENT_INVALID"],
    [["--manifest", key, "--max-age-hours", "0"], "VERIFY_MAX_AGE_INVALID"],
    [["--manifest", key, "--max-age-hours", "9000"], "VERIFY_MAX_AGE_INVALID"],
  ]) {
    assert.throws(() => parseVerifyOptions(argv), { code }, argv.join(" "));
  }
});

test("o CLI expoe verify e reprova argumento invalido antes de pedir credencial", () => {
  const cli = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));

  const help = spawnSync(process.execPath, [cli, "--help"], {
    encoding: "utf8",
    env: {},
  });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /cli\.mjs verify \(--manifest/u);

  // Ambiente VAZIO: se o parser rodasse depois da config, o operador veria
  // CONFIG_REQUIRED e nunca descobriria o typo.
  const typo = spawnSync(process.execPath, [cli, "verify", "--deeep"], {
    encoding: "utf8",
    env: {},
  });
  assert.equal(typo.status, 1);
  assert.equal(
    JSON.parse(typo.stderr.trim()).code,
    "VERIFY_ARGUMENT_UNKNOWN",
  );

  const withoutCredentials = spawnSync(
    process.execPath,
    [cli, "verify", "--latest", "daily"],
    { encoding: "utf8", env: {} },
  );
  assert.equal(withoutCredentials.status, 1);
  const failure = JSON.parse(withoutCredentials.stderr.trim());
  assert.equal(failure.code, "CONFIG_REQUIRED");
  assert.equal("message" in failure, false);
});
