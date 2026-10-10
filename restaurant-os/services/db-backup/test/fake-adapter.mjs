import { createHash } from "node:crypto";

import { BackupError } from "../src/errors.mjs";

const DEFAULT_SENTINELS = Object.freeze({
  migrations: "178",
  tenants: "2",
  users: "7",
  orders: "31",
  bills: "29",
  payments: "18",
  cashRegisters: "4",
  stockMovements: "63",
  outboxEvents: "5",
  auditLogs: "91",
});
const DEFAULT_FINANCIAL_CATALOG = Object.freeze([
  Object.freeze({
    table: "Bill",
    columns: Object.freeze([
      "id",
      "tenantId",
      "branchId",
      "status",
      "totalCents",
    ]),
    identity: Object.freeze(["id"]),
    scope: Object.freeze(["tenantId", "branchId"]),
    money: Object.freeze(["totalCents"]),
    group: "status",
  }),
]);
const DEFAULT_FINANCIAL_FINGERPRINT = Object.freeze({
  version: 2,
  tables: Object.freeze({
    Bill: Object.freeze({
      rows: "29",
      sum_totalCents: "987654",
      digest: "0123456789abcdef0123456789abcdef",
    }),
  }),
  groups: Object.freeze({
    Bill: Object.freeze({
      "6b66a3e29065386e8ec08c90096172e2": Object.freeze({
        rows: "11",
        sum_totalCents: "123456",
      }),
      "9d1db031656aba06cf1f49ae1e359423": Object.freeze({
        rows: "18",
        sum_totalCents: "864198",
      }),
    }),
  }),
});

export function backupConfig(overrides = {}) {
  return {
    environment: "production",
    // Espelha readCommonConfig: sem declaracao explicita o modo e live, e
    // live alerta o canal de incidente.
    executionMode: "live",
    objectRoot: "mawall-production",
    timeoutSeconds: 900,
    maximumAgeHours: 30,
    manifestSchemaVersion: 1,
    storage: {
      endpoint: "https://fake.r2.example.invalid",
      bucket: "mawall-backups",
      region: "auto",
      accessKeyId: "test-access-key",
      secretAccessKey: "test-secret-key",
    },
    alert: {
      url: "https://alerts.example.invalid/backup",
      token: "test-alert-token",
      // O canal declara o protocolo que fala; este host nao e o do Discord.
      kind: "generic",
    },
    databaseUrl: "postgresql://test@127.0.0.1:5432/source",
    ageRecipient:
      "age1testrecipient000000000000000000000000000000000000000000000",
    gitSha: "0123456789abcdef0123456789abcdef01234567",
    deploymentId: "deployment-test",
    railwayEnvironment: "production",
    railwayService: "mawall-backup",
    retention: { daily: 7, weekly: 4, monthly: 3 },
    minimumPlaintextBytes: 1_024,
    minimumRestoreListEntries: 10,
    ...overrides,
  };
}

export function restoreConfig(overrides = {}) {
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
    // Alvo legal para a guarda de alvo descartavel: host loopback (tunel do
    // drill) e nome com marcador de descarte.
    restoreDatabaseUrl: "postgresql://test@127.0.0.1:5432/mawall_restore_drill",
    restoreDatabaseName: "mawall_restore_drill",
    restoreAllowedHosts: [],
    ageIdentityFile: "/offline/age-identity.txt",
    // Sem canal separado de ensaio: quem quiser um passa em overrides.
    drillAlert: null,
    ...overrides,
  };
}

export class FakeAdapter {
  constructor(options = {}) {
    this.options = options;
    this.files = new Map();
    this.objects = new Map();
    this.events = [];
    this.alerts = [];
    // Alem do payload, guarda PARA ONDE cada alerta foi: e o que prova que um
    // ensaio nao tocou o endpoint do canal de incidente.
    this.alertDeliveries = [];
    this.operations = [];
    this.temporaryDirectories = new Set();
    this.restoreCall = null;
    this.dumpCall = null;
    this.sentinels = structuredClone(options.sentinels ?? DEFAULT_SENTINELS);
    this.migration = options.migration ?? "20260811000100_release_candidate";
    this.financialCatalog = structuredClone(
      options.financialCatalog ?? DEFAULT_FINANCIAL_CATALOG,
    );
    this.financialFingerprint = structuredClone(
      options.financialFingerprint ?? DEFAULT_FINANCIAL_FINGERPRINT,
    );
    this.tempCounter = 0;
    this.snapshotCatalogVersions = [];
  }

  log(value) {
    this.events.push(structuredClone(value));
  }

  async createTemporaryDirectory() {
    const path = `/tmp/mawall-backup-test-${++this.tempCounter}`;
    this.temporaryDirectories.add(path);
    this.operations.push("temp:create");
    return path;
  }

  async freeDiskBytes(path) {
    this.operations.push("disk:free");
    if (this.options.freeDiskBytesFails) throw new Error("statfs failed");
    if (!this.temporaryDirectories.has(path)) throw new Error("unknown path");
    return this.options.freeDiskBytes ?? 64 * 1024 * 1024 * 1024;
  }

  async removeTemporaryDirectory(path) {
    if (this.options.failCleanup) throw new Error("cleanup raw secret");
    for (const file of this.files.keys()) {
      if (file.startsWith(`${path}/`)) this.files.delete(file);
    }
    this.temporaryDirectories.delete(path);
    this.operations.push("temp:remove");
  }

  async acquireDatabaseLock() {
    this.operations.push("lock:acquire");
    if (this.options.lockBusy) return null;
    return async () => {
      this.operations.push("lock:release");
    };
  }

  async postgresServerVersion() {
    return "16.9";
  }

  async pgDumpVersion() {
    return "pg_dump (PostgreSQL) 16.9";
  }

  async currentMigration() {
    return this.options.restoredMigration ?? this.migration;
  }

  async readSentinels() {
    if (this.options.changeSentinelsAfterDump && this.dumpCall) {
      return { ...this.sentinels, orders: "32" };
    }
    return structuredClone(this.options.restoredSentinels ?? this.sentinels);
  }

  async readFinancialCatalog() {
    return structuredClone(
      this.options.restoredFinancialCatalog ?? this.financialCatalog,
    );
  }

  async readFinancialFingerprint() {
    return structuredClone(
      this.options.restoredFinancialFingerprint ?? this.financialFingerprint,
    );
  }

  async acquireConsistentSnapshot({ databaseUrl, catalogVersion }) {
    this.operations.push("snapshot:acquire");
    // Qual versao de catalogo cada snapshot pediu: backup pede a mais nova,
    // restore pede a do manifesto.
    this.snapshotCatalogVersions.push(catalogVersion ?? null);
    const restoring = databaseUrl?.endsWith("/mawall_restore_drill");
    return {
      snapshotId: "00000003-0000001B-1",
      migration: restoring
        ? (this.options.restoredMigration ?? this.migration)
        : this.migration,
      sentinels: structuredClone(
        restoring
          ? (this.options.restoredSentinels ?? this.sentinels)
          : this.sentinels,
      ),
      financialCatalog: structuredClone(
        restoring
          ? (this.options.restoredFinancialCatalog ?? this.financialCatalog)
          : this.financialCatalog,
      ),
      financialFingerprint: structuredClone(
        restoring
          ? (this.options.restoredFinancialFingerprint ??
              this.financialFingerprint)
          : this.financialFingerprint,
      ),
      release: async () => {
        this.operations.push("snapshot:release");
        if (this.options.failSnapshotRelease) {
          throw new Error("snapshot release failed");
        }
      },
    };
  }

  async pgDump(call) {
    this.dumpCall = structuredClone({
      format: call.format,
      noOwner: call.noOwner,
      noPrivileges: call.noPrivileges,
      snapshotId: call.snapshotId,
    });
    this.operations.push("pg_dump");
    // A mensagem crua carrega o DATABASE_URL DE VERDADE (o mesmo valor da
    // config): sem isso, o scanner de vazamento das provas nao teria o que
    // procurar e passaria por construcao.
    if (this.options.failDump) {
      throw new Error(
        "pg_dump: connection to postgresql://test@127.0.0.1:5432/source failed",
      );
    }
    this.files.set(
      call.outputPath,
      Buffer.alloc(this.options.dumpSize ?? 4_096, 0x42),
    );
  }

  async pgRestoreList(path) {
    this.operations.push("pg_restore:list");
    if (!this.files.has(path)) throw new Error("missing archive");
    return this.options.restoreListEntries ?? 42;
  }

  async encryptAge({ inputPath, outputPath }) {
    this.operations.push("age:encrypt");
    const input = this.files.get(inputPath);
    this.files.set(outputPath, Buffer.concat([Buffer.from("AGE1"), input]));
  }

  async decryptAge({ inputPath, outputPath }) {
    this.operations.push("age:decrypt");
    if (this.options.failDecrypt)
      throw new Error("incorrect identity secret detail");
    const encrypted = this.files.get(inputPath);
    const plaintext = Buffer.from(encrypted.subarray(4));
    if (this.options.corruptPlaintext && plaintext.length > 0)
      plaintext[0] ^= 0xff;
    this.files.set(outputPath, plaintext);
  }

  async fileStat(path) {
    const value = this.files.get(path);
    if (!value) throw new Error("file missing");
    return { size: value.length };
  }

  async sha256File(path) {
    return createHash("sha256").update(this.files.get(path)).digest("hex");
  }

  async putFile({ key, path, metadata }) {
    this.operations.push(`put:file:${key}`);
    if (this.options.failPutFile) {
      throw new BackupError(
        "COMMAND_FAILED",
        "InvalidAccessKeyId test-secret-key",
      );
    }
    this.objects.set(key, {
      body: Buffer.from(this.files.get(path)),
      metadata: structuredClone(metadata),
      contentType: "application/octet-stream",
    });
  }

  async putJson({ key, value, metadata }) {
    this.operations.push(`put:json:${key}`);
    // Idem: a credencial REAL do storage dentro do texto cru do erro.
    if (this.options.failPutJson) {
      throw new Error("AccessDenied for accessKeyId=test-access-key");
    }
    this.objects.set(key, {
      json: structuredClone(value),
      body: Buffer.from(`${JSON.stringify(value)}\n`),
      metadata: structuredClone(metadata),
      contentType: "application/json",
    });
  }

  async headObject({ key }) {
    this.operations.push(`head:${key}`);
    const object = this.objects.get(key);
    if (!object) throw new Error("NoSuchKey");
    const body = object.body;
    return {
      size: this.options.headSizeMismatch ? body.length - 1 : body.length,
      metadata: this.options.headMetadataMismatch
        ? { ...object.metadata, "encrypted-sha256": "0".repeat(64) }
        : structuredClone(object.metadata),
    };
  }

  async copyObject({ sourceKey, targetKey }) {
    this.operations.push(`copy:${sourceKey}->${targetKey}`);
    const source = this.objects.get(sourceKey);
    this.objects.set(targetKey, {
      ...source,
      body: Buffer.from(source.body),
      metadata: structuredClone(source.metadata),
    });
  }

  async listObjects({ prefix }) {
    this.operations.push(`list:${prefix}`);
    return [...this.objects.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, value]) => ({
        key,
        size: value.body.length,
        lastModified: "2026-08-12T00:00:00.000Z",
      }));
  }

  async getJson({ key }) {
    this.operations.push(`get:json:${key}`);
    const object = this.objects.get(key);
    if (!object?.json) throw new Error("invalid json object");
    return structuredClone(object.json);
  }

  async downloadObject({ key, path }) {
    this.operations.push(`get:file:${key}`);
    const object = this.objects.get(key);
    if (!object) throw new Error("NoSuchKey");
    let body = Buffer.from(object.body);
    if (
      this.options.corruptCiphertextDownload &&
      key.endsWith(".dump.age") &&
      body.length > 0
    ) {
      body[body.length - 1] ^= 0xff;
    }
    this.files.set(path, body);
  }

  async readJsonFile(path) {
    return JSON.parse(this.files.get(path).toString("utf8"));
  }

  async deleteObject({ key }) {
    this.operations.push(`delete:${key}`);
    this.objects.delete(key);
  }

  async assertDatabaseEmpty() {
    this.operations.push("restore:assert-empty");
    if (this.options.databaseNotEmpty) throw new Error("not empty");
  }

  async assertIdentityFileSecure() {
    this.operations.push("age:identity-preflight");
    if (this.options.identityFileInsecure) {
      throw new Error("identity file insecure");
    }
  }

  async pgRestore(call) {
    this.operations.push("pg_restore:execute");
    this.restoreCall = structuredClone({
      exitOnError: call.exitOnError,
      singleTransaction: call.singleTransaction,
      noOwner: call.noOwner,
      noPrivileges: call.noPrivileges,
    });
  }

  async analyze() {
    this.operations.push("analyze");
  }

  async sendAlert({ alert, payload }) {
    this.operations.push(`alert:${alert?.url ?? "unknown"}`);
    if (this.options.failAlert) throw new Error("webhook token secret");
    this.alerts.push(structuredClone(payload));
    this.alertDeliveries.push({
      url: alert?.url ?? null,
      payload: structuredClone(payload),
    });
  }
}
