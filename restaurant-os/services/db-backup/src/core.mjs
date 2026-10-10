import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";

import {
  asBackupError,
  BackupError,
  assertBackup,
  describeFailure,
} from "./errors.mjs";
import {
  compareFinancialFingerprints,
  financialCatalogSha256,
  financialCatalogsEqual,
  LATEST_FINANCIAL_CATALOG_VERSION,
  manifestFinancialCatalogVersion,
  financialFingerprintSha256,
  normalizeFinancialCatalog,
  validateFinancialFingerprint,
} from "./financial-fingerprint.mjs";
import {
  assertManifestKey,
  buildObjectKeys,
  recipientFingerprint,
  validateManifest,
  validateSentinels,
} from "./manifest.mjs";
import {
  assertDisposableRestoreTarget,
  assertRestoreScratchSpace,
} from "./restore-guards.mjs";

const STORAGE_BUDGET_ALERT_BYTES = 8 * 1_000_000_000;
const AVERAGE_DUMP_ALERT_BYTES = 550 * 1_000_000;
const RETENTION_DELETE_MINIMUM_AGE_MS = Object.freeze({
  daily: (7 * 24 + 1) * 60 * 60 * 1_000,
  weekly: (28 * 24 + 1) * 60 * 60 * 1_000,
  monthly: (93 * 24 + 1) * 60 * 60 * 1_000,
});

export async function executeBackup({
  config,
  adapter,
  clock = () => new Date(),
  createId = randomUUID,
}) {
  const backupId = createId();
  return withOperationBoundary({
    adapter,
    config,
    operation: "backup",
    backupId,
    run: (signal) =>
      performBackup({ config, adapter, clock, backupId, signal }),
  });
}

export async function executeRestore({
  config,
  adapter,
  manifestKey,
  clock = () => new Date(),
  createId = randomUUID,
}) {
  const drillId = createId();
  assertManifestKey(manifestKey, config.objectRoot);
  return withOperationBoundary({
    adapter,
    config,
    operation: "restore",
    backupId: drillId,
    run: (signal) =>
      performRestore({
        config,
        adapter,
        manifestKey,
        clock,
        drillId,
        signal,
      }),
  });
}

export async function executeWatchdog({
  config,
  adapter,
  clock = () => new Date(),
}) {
  const operationId = `watchdog-${clock().toISOString()}`;
  return withOperationBoundary({
    adapter,
    config,
    operation: "watchdog",
    backupId: operationId,
    run: (signal) => performWatchdog({ config, adapter, clock, signal }),
  });
}

/**
 * Conferir um backup SEM restaurar.
 *
 * Ate 15/08/2026 a unica conferencia real de um objeto especifico era o
 * restore inteiro: um PostgreSQL descartavel de pe, download do dump completo,
 * `pg_restore` e reconciliacao — dezenas de minutos e infraestrutura so para
 * responder "o backup de ontem esta la e integro?". O preco fez a pergunta
 * deixar de ser feita, que e o pior resultado possivel para um backup.
 *
 * Este comando responde a mesma pergunta em duas profundidades, e diz em qual
 * delas respondeu:
 *
 *   raso (padrao) — baixa SO o manifest (KB), revalida schema/canonicidade e
 *   os digests financeiros, confere a idade e faz HeadObject do ciphertext
 *   (bytes + backup-id + sha256 do cifrado). Sem banco, sem chave age, sem
 *   baixar o dump. Custa uma listagem opcional e dois GET/HEAD.
 *
 *   profundo (`--deep`) — alem do acima, baixa o ciphertext, confere o sha256
 *   do cifrado byte a byte, decifra com a identidade age local, confere o
 *   sha256 do CLARO e roda `pg_restore --list`. Prova que o arquivo abre e que
 *   o archive e estruturalmente restauravel — ainda assim sem banco nenhum.
 *
 * O que ele NAO prova sai escrito no relatorio (campo `notProven`), porque
 * verificacao que se apresenta como mais forte do que e vale menos que
 * nenhuma. Reconciliar migration, sentinelas e fingerprint financeira contra
 * dados restaurados continua sendo trabalho do `restore`.
 */
export async function executeVerify({
  config,
  adapter,
  manifestKey = null,
  retentionClass = null,
  deep = false,
  maxAgeHours = null,
  clock = () => new Date(),
  createId = randomUUID,
}) {
  const verificationId = createId();
  return withOperationBoundary({
    adapter,
    config,
    operation: "verify",
    backupId: verificationId,
    run: (signal) =>
      performVerify({
        config,
        adapter,
        manifestKey,
        retentionClass,
        deep,
        maxAgeHours,
        clock,
        verificationId,
        signal,
      }),
  });
}

async function performBackup({ config, adapter, clock, backupId, signal }) {
  const startedAt = clock();
  let temporaryDirectory = null;
  let releaseLock = null;
  let releaseSnapshot = null;
  let primaryError = null;
  let result = null;

  adapter.log(event("info", "backup_started", config, backupId, startedAt));

  try {
    releaseLock = await checkedStep(
      "LOCK_FAILED",
      "Nao foi possivel obter o lock exclusivo de backup.",
      () =>
        adapter.acquireDatabaseLock({
          databaseUrl: config.databaseUrl,
          name: "mawall-backup-v1",
          signal,
        }),
    );
    assertBackup(
      typeof releaseLock === "function",
      "BACKUP_ALREADY_RUNNING",
      "Ja existe uma execucao de backup ativa.",
    );

    temporaryDirectory = await checkedStep(
      "TEMP_DIRECTORY_FAILED",
      "Nao foi possivel criar o diretorio temporario restrito.",
      () => adapter.createTemporaryDirectory({ mode: 0o700 }),
    );

    const plaintextPath = join(temporaryDirectory, `${backupId}.dump`);
    const encryptedPath = `${plaintextPath}.age`;
    const postgresServerVersion = await checkedStep(
      "POSTGRES_VERSION_FAILED",
      "Nao foi possivel ler a versao do PostgreSQL.",
      () => adapter.postgresServerVersion(config.databaseUrl, signal),
    );
    const pgDumpVersion = await checkedStep(
      "PG_DUMP_VERSION_FAILED",
      "Nao foi possivel ler a versao do pg_dump.",
      () => adapter.pgDumpVersion(signal),
    );
    const snapshot = await checkedStep(
      "SNAPSHOT_EXPORT_FAILED",
      "Nao foi possivel exportar a snapshot consistente.",
      () =>
        adapter.acquireConsistentSnapshot({
          databaseUrl: config.databaseUrl,
          signal,
          catalogVersion: LATEST_FINANCIAL_CATALOG_VERSION,
        }),
    );
    const financialCatalog = normalizeFinancialCatalog(
      snapshot.financialCatalog,
      { version: LATEST_FINANCIAL_CATALOG_VERSION },
    );
    releaseSnapshot = snapshot.release;
    assertBackup(
      typeof snapshot.snapshotId === "string" &&
        typeof releaseSnapshot === "function" &&
        typeof snapshot.migration === "string" &&
        snapshot.migration.length > 0,
      "SNAPSHOT_EXPORT_INVALID",
      "A snapshot exportada possui contrato invalido.",
    );
    const migration = snapshot.migration;
    const sentinels = validateSentinels(snapshot.sentinels);
    const financialFingerprint = validateFinancialFingerprint(
      snapshot.financialFingerprint,
      financialCatalog,
    );

    await checkedStep("PG_DUMP_FAILED", "pg_dump falhou.", () =>
      adapter.pgDump({
        databaseUrl: config.databaseUrl,
        outputPath: plaintextPath,
        format: "custom",
        noOwner: true,
        noPrivileges: true,
        snapshotId: snapshot.snapshotId,
        signal,
      }),
    );
    await checkedStep(
      "SNAPSHOT_RELEASE_FAILED",
      "Nao foi possivel encerrar a snapshot consistente.",
      () => releaseSnapshot(),
    );
    releaseSnapshot = null;

    const plaintextStat = await adapter.fileStat(plaintextPath);
    assertBackup(
      plaintextStat.size >= config.minimumPlaintextBytes,
      "DUMP_TOO_SMALL",
      "O dump ficou abaixo do tamanho minimo plausivel.",
    );

    const restoreListEntries = await checkedStep(
      "PG_RESTORE_LIST_FAILED",
      "pg_restore --list rejeitou o dump.",
      () => adapter.pgRestoreList(plaintextPath, signal),
    );
    assertBackup(
      Number.isSafeInteger(restoreListEntries) &&
        restoreListEntries >= config.minimumRestoreListEntries,
      "DUMP_STRUCTURE_IMPLAUSIBLE",
      "O dump possui poucas entradas restauraveis.",
    );

    const plaintextSha256 = await adapter.sha256File(plaintextPath);
    await checkedStep("AGE_ENCRYPT_FAILED", "A criptografia age falhou.", () =>
      adapter.encryptAge({
        inputPath: plaintextPath,
        outputPath: encryptedPath,
        recipient: config.ageRecipient,
        signal,
      }),
    );
    const encryptedStat = await adapter.fileStat(encryptedPath);
    assertBackup(
      encryptedStat.size > 0,
      "CIPHERTEXT_EMPTY",
      "O ciphertext age ficou vazio.",
    );
    const encryptedSha256 = await adapter.sha256File(encryptedPath);
    const dailyKeys = buildObjectKeys({
      objectRoot: config.objectRoot,
      retentionClass: "daily",
      now: startedAt,
      gitSha: config.gitSha,
      backupId,
    });
    const metadata = storageMetadata({ backupId, encryptedSha256, config });

    await checkedStep(
      "STORAGE_UPLOAD_FAILED",
      "O upload do ciphertext para o R2 falhou.",
      () =>
        adapter.putFile({
          storage: config.storage,
          key: dailyKeys.objectKey,
          path: encryptedPath,
          metadata,
          signal,
        }),
    );
    await verifyStoredCiphertext({
      adapter,
      config,
      key: dailyKeys.objectKey,
      expectedBytes: encryptedStat.size,
      backupId,
      encryptedSha256,
      signal,
    });

    const finishedAt = clock();
    const dailyManifest = Object.freeze({
      schemaVersion: config.manifestSchemaVersion,
      status: "COMMITTED",
      backupId,
      environment: config.environment,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      gitSha: config.gitSha,
      ...(config.deploymentId ? { deploymentId: config.deploymentId } : {}),
      migration,
      postgresServerVersion,
      pgDumpVersion,
      dumpFormat: "custom",
      encryption: "age",
      recipientFingerprint: recipientFingerprint(config.ageRecipient),
      retentionClass: "daily",
      objectKey: dailyKeys.objectKey,
      plaintextBytes: plaintextStat.size,
      encryptedBytes: encryptedStat.size,
      plaintextSha256,
      encryptedSha256,
      restoreListEntries,
      sentinels,
      financialCatalogVersion: LATEST_FINANCIAL_CATALOG_VERSION,
      financialCatalog,
      financialCatalogSha256: financialCatalogSha256(financialCatalog),
      financialFingerprint,
      financialFingerprintSha256: financialFingerprintSha256(
        financialFingerprint,
        financialCatalog,
      ),
    });
    validateManifest(dailyManifest, {
      ...config,
      manifestKey: dailyKeys.manifestKey,
    });

    // The manifest is deliberately last: it is the only commit marker.
    await checkedStep(
      "MANIFEST_UPLOAD_FAILED",
      "O upload do manifest de commit falhou.",
      () =>
        adapter.putJson({
          storage: config.storage,
          key: dailyKeys.manifestKey,
          value: dailyManifest,
          metadata: {
            "backup-id": backupId,
            "schema-version": String(config.manifestSchemaVersion),
          },
          signal,
        }),
    );

    const committed = [{ keys: dailyKeys, manifest: dailyManifest }];
    if (startedAt.getUTCDay() === 0) {
      committed.push(
        await promoteRetentionClass({
          retentionClass: "weekly",
          source: committed[0],
          config,
          adapter,
          startedAt,
          signal,
        }),
      );
    }
    if (startedAt.getUTCDate() === 1) {
      committed.push(
        await promoteRetentionClass({
          retentionClass: "monthly",
          source: committed[0],
          config,
          adapter,
          startedAt,
          signal,
        }),
      );
    }

    // Retention is allowed only after every object for this run is committed.
    for (const retentionClass of ["daily", "weekly", "monthly"]) {
      await applyRetention({
        retentionClass,
        limit: config.retention[retentionClass],
        config,
        adapter,
        signal,
        now: clock(),
      });
    }

    result = Object.freeze({
      status: "COMMITTED",
      backupId,
      manifestKey: dailyKeys.manifestKey,
      objectKey: dailyKeys.objectKey,
      finishedAt: dailyManifest.finishedAt,
      promoted: committed
        .slice(1)
        .map(({ manifest }) => manifest.retentionClass),
    });
  } catch (error) {
    primaryError = asBackupError(error);
  }

  primaryError = await cleanupOperation({
    adapter,
    temporaryDirectory,
    releaseSnapshot,
    releaseLock,
    primaryError,
  });
  if (primaryError) throw primaryError;

  adapter.log(
    event("info", "backup_committed", config, backupId, clock(), result),
  );
  return result;
}

async function performRestore({
  config,
  adapter,
  manifestKey,
  clock,
  drillId,
  signal,
}) {
  const startedAt = clock();
  let temporaryDirectory = null;
  let releaseLock = null;
  let releaseSnapshot = null;
  let primaryError = null;
  let report = null;

  adapter.log(event("info", "restore_started", config, drillId, startedAt));
  try {
    // Defesa em profundidade do alvo: readRestoreConfig ja recusou o que nao e
    // descartavel, mas executeRestore e API exportada e o guard e barato. Ele
    // roda ANTES do lock, ou seja, antes de tocar o banco de qualquer forma.
    assertDisposableRestoreTarget({
      databaseUrl: config.restoreDatabaseUrl,
      allowedHosts: config.restoreAllowedHosts,
    });
    releaseLock = await checkedStep(
      "RESTORE_LOCK_FAILED",
      "Nao foi possivel obter o lock exclusivo de restore.",
      () =>
        adapter.acquireDatabaseLock({
          databaseUrl: config.restoreDatabaseUrl,
          name: "mawall-restore-v1",
          signal,
        }),
    );
    assertBackup(
      typeof releaseLock === "function",
      "RESTORE_ALREADY_RUNNING",
      "Ja existe uma restauracao ativa neste banco.",
    );
    temporaryDirectory = await adapter.createTemporaryDirectory({
      mode: 0o700,
    });
    const manifestPath = join(temporaryDirectory, "manifest.json");
    await checkedStep(
      "MANIFEST_DOWNLOAD_FAILED",
      "O download do manifest falhou.",
      () =>
        adapter.downloadObject({
          storage: config.storage,
          key: manifestKey,
          path: manifestPath,
          signal,
        }),
    );
    const manifestSha256 = await checkedStep(
      "MANIFEST_CHECKSUM_FAILED",
      "Nao foi possivel calcular o checksum do manifest baixado.",
      () => adapter.sha256File(manifestPath),
    );
    const manifest = validateManifest(
      await adapter.readJsonFile(manifestPath),
      { ...config, manifestKey },
    );

    // Preflight de espaco ANTES do primeiro byte de ciphertext: o scratch
    // guarda o cifrado e o dump claro ao mesmo tempo, e os dois numeros ja
    // estao no manifest. Descobrir a falta de disco no fim do download queima a
    // janela do ensaio e deixa lixo pela metade.
    await checkedStep(
      "RESTORE_SCRATCH_SPACE_UNMEASURABLE",
      "Nao foi possivel medir o espaco livre do scratch do restore.",
      async () =>
        assertRestoreScratchSpace({
          manifest,
          freeBytes: await adapter.freeDiskBytes(temporaryDirectory),
        }),
    );

    const encryptedPath = join(
      temporaryDirectory,
      `${manifest.backupId}.dump.age`,
    );
    const plaintextPath = join(temporaryDirectory, `${manifest.backupId}.dump`);
    await verifyStoredCiphertext({
      adapter,
      config,
      key: manifest.objectKey,
      expectedBytes: manifest.encryptedBytes,
      backupId: manifest.backupId,
      encryptedSha256: manifest.encryptedSha256,
      signal,
    });
    await checkedStep(
      "CIPHERTEXT_DOWNLOAD_FAILED",
      "O download do ciphertext falhou.",
      () =>
        adapter.downloadObject({
          storage: config.storage,
          key: manifest.objectKey,
          path: encryptedPath,
          signal,
        }),
    );
    const encryptedStat = await adapter.fileStat(encryptedPath);
    assertBackup(
      encryptedStat.size === manifest.encryptedBytes,
      "CIPHERTEXT_SIZE_MISMATCH",
      "O ciphertext baixado possui tamanho inesperado.",
    );
    assertBackup(
      (await adapter.sha256File(encryptedPath)) === manifest.encryptedSha256,
      "CIPHERTEXT_CHECKSUM_MISMATCH",
      "O checksum do ciphertext nao confere.",
    );

    await checkedStep(
      "AGE_IDENTITY_INSECURE",
      "A identidade age local nao passou no preflight de seguranca.",
      () => adapter.assertIdentityFileSecure(config.ageIdentityFile),
    );
    await checkedStep(
      "AGE_DECRYPT_FAILED",
      "A descriptografia age falhou.",
      () =>
        adapter.decryptAge({
          inputPath: encryptedPath,
          outputPath: plaintextPath,
          identityFile: config.ageIdentityFile,
          signal,
        }),
    );
    const plaintextStat = await adapter.fileStat(plaintextPath);
    assertBackup(
      plaintextStat.size === manifest.plaintextBytes,
      "PLAINTEXT_SIZE_MISMATCH",
      "O dump descriptografado possui tamanho inesperado.",
    );
    assertBackup(
      (await adapter.sha256File(plaintextPath)) === manifest.plaintextSha256,
      "PLAINTEXT_CHECKSUM_MISMATCH",
      "O checksum do dump descriptografado nao confere.",
    );
    const restoreListEntries = await adapter.pgRestoreList(
      plaintextPath,
      signal,
    );
    assertBackup(
      restoreListEntries === manifest.restoreListEntries &&
        restoreListEntries >= config.minimumRestoreListEntries,
      "RESTORE_LIST_MISMATCH",
      "pg_restore --list divergiu do manifest.",
    );
    await checkedStep(
      "RESTORE_DATABASE_NOT_EMPTY",
      "O banco de restore precisa estar vazio.",
      () => adapter.assertDatabaseEmpty(config.restoreDatabaseUrl, signal),
    );

    const dataRestoreStartedAt = clock();
    await checkedStep("PG_RESTORE_FAILED", "pg_restore falhou.", () =>
      adapter.pgRestore({
        databaseUrl: config.restoreDatabaseUrl,
        inputPath: plaintextPath,
        exitOnError: true,
        singleTransaction: true,
        noOwner: true,
        noPrivileges: true,
        signal,
      }),
    );
    await checkedStep("ANALYZE_FAILED", "ANALYZE falhou apos o restore.", () =>
      adapter.analyze(config.restoreDatabaseUrl, signal),
    );
    const dataRestoredAt = clock();
    const verificationSnapshot = await checkedStep(
      "RESTORE_VERIFICATION_SNAPSHOT_FAILED",
      "Nao foi possivel abrir a snapshot de verificacao do restore.",
      () =>
        adapter.acquireConsistentSnapshot({
          databaseUrl: config.restoreDatabaseUrl,
          signal,
          // O catalogo do restaurado e recalculado NA VERSAO DO MANIFESTO:
          // backup v1 compara com catalogo v1, backup v2 com v2.
          catalogVersion: manifestFinancialCatalogVersion(manifest),
        }),
    );
    releaseSnapshot = verificationSnapshot.release;
    assertBackup(
      typeof releaseSnapshot === "function",
      "RESTORE_VERIFICATION_SNAPSHOT_INVALID",
      "A snapshot de verificacao do restore possui contrato invalido.",
    );
    const actualMigration = verificationSnapshot.migration;
    const actualSentinels = validateSentinels(verificationSnapshot.sentinels);
    const actualFinancialCatalog = normalizeFinancialCatalog(
      verificationSnapshot.financialCatalog,
      { version: manifestFinancialCatalogVersion(manifest) },
    );
    assertBackup(
      financialCatalogsEqual(actualFinancialCatalog, manifest.financialCatalog),
      "FINANCIAL_CATALOG_MISMATCH",
      "O catalogo financeiro restaurado diverge do manifest.",
    );
    const actualFinancialFingerprint = validateFinancialFingerprint(
      verificationSnapshot.financialFingerprint,
      manifest.financialCatalog,
    );
    const financialComparison = compareFinancialFingerprints(
      manifest.financialFingerprint,
      actualFinancialFingerprint,
      manifest.financialCatalog,
    );
    assertBackup(
      actualMigration === manifest.migration,
      "MIGRATION_MISMATCH",
      "A migration restaurada diverge do manifest.",
    );
    assertBackup(
      equalJson(actualSentinels, manifest.sentinels),
      "SENTINELS_MISMATCH",
      "As contagens sentinela restauradas divergem do manifest.",
    );
    assertBackup(
      financialComparison.ok &&
        financialFingerprintSha256(
          actualFinancialFingerprint,
          manifest.financialCatalog,
        ) === manifest.financialFingerprintSha256,
      "FINANCIAL_FINGERPRINT_MISMATCH",
      "Os valores financeiros restaurados divergem do manifest.",
    );
    await checkedStep(
      "RESTORE_VERIFICATION_SNAPSHOT_RELEASE_FAILED",
      "Nao foi possivel encerrar a snapshot de verificacao do restore.",
      () => releaseSnapshot(),
    );
    releaseSnapshot = null;
    const finishedAt = clock();
    const rpoMilliseconds =
      startedAt.getTime() - Date.parse(manifest.finishedAt);
    assertBackup(
      rpoMilliseconds >= 0,
      "RESTORE_RPO_TIMESTAMP_INVALID",
      "O backup possui horario posterior ao inicio do restore.",
    );
    report = Object.freeze({
      schemaVersion: 2,
      status: "VERIFIED",
      drillId,
      backupId: manifest.backupId,
      environment: config.environment,
      manifestKey,
      manifestSha256,
      storageAuthority: storageAuthorityFingerprint(config),
      objectKey: manifest.objectKey,
      backupStartedAt: manifest.startedAt,
      backupFinishedAt: manifest.finishedAt,
      gitSha: manifest.gitSha,
      migration: manifest.migration,
      postgresServerVersion: manifest.postgresServerVersion,
      pgDumpVersion: manifest.pgDumpVersion,
      recipientFingerprint: manifest.recipientFingerprint,
      plaintextBytes: manifest.plaintextBytes,
      encryptedBytes: manifest.encryptedBytes,
      plaintextSha256: manifest.plaintextSha256,
      encryptedSha256: manifest.encryptedSha256,
      startedAt: startedAt.toISOString(),
      dataRestoreStartedAt: dataRestoreStartedAt.toISOString(),
      dataRestoredAt: dataRestoredAt.toISOString(),
      verifiedAt: finishedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      rpoHours: roundHours(rpoMilliseconds),
      dataRestoreSeconds: roundSeconds(
        dataRestoredAt.getTime() - dataRestoreStartedAt.getTime(),
      ),
      rtoSeconds: roundSeconds(finishedAt.getTime() - startedAt.getTime()),
      totalDrillSeconds: roundSeconds(
        finishedAt.getTime() - startedAt.getTime(),
      ),
      restoreListEntries,
      sentinels: actualSentinels,
      migrationsMatch: true,
      sentinelsMatch: true,
      financialCatalogSha256: manifest.financialCatalogSha256,
      financialFingerprintSha256: manifest.financialFingerprintSha256,
      financialMetricsCompared: financialComparison.comparedMetrics,
      financialFingerprintMatch: true,
    });
  } catch (error) {
    primaryError = asBackupError(error, "RESTORE_FAILED");
  }

  primaryError = await cleanupOperation({
    adapter,
    temporaryDirectory,
    releaseSnapshot,
    releaseLock,
    primaryError,
  });
  if (primaryError) throw primaryError;
  adapter.log(
    event("info", "restore_verified", config, drillId, clock(), report),
  );
  return report;
}

function storageAuthorityFingerprint(config) {
  const endpoint = new URL(config.storage.endpoint);
  const authority = JSON.stringify({
    provider: "cloudflare-r2-s3",
    endpoint: `${endpoint.protocol}//${endpoint.host}`,
    bucket: config.storage.bucket,
    region: config.storage.region,
    objectRoot: config.objectRoot,
  });
  return `sha256:${createHash("sha256").update(authority).digest("hex")}`;
}

async function performWatchdog({ config, adapter, clock, signal }) {
  const now = clock();
  const objects = await checkedStep(
    "STORAGE_LIST_FAILED",
    "Nao foi possivel listar os backups no R2.",
    () =>
      adapter.listObjects({
        storage: config.storage,
        prefix: `${config.objectRoot}/`,
        signal,
      }),
  );
  const manifestObjects = objects
    .filter(({ key }) => key.endsWith(".manifest.json"))
    .sort((left, right) => right.key.localeCompare(left.key));

  let latest = null;
  for (const object of manifestObjects) {
    let rawManifest;
    try {
      rawManifest = await checkedStep(
        "STORAGE_READ_FAILED",
        "Nao foi possivel ler um manifest no R2.",
        () =>
          adapter.getJson({
            storage: config.storage,
            key: object.key,
            signal,
          }),
      );
    } catch (error) {
      throw error;
    }
    let candidate;
    try {
      candidate = validateManifest(rawManifest, {
        ...config,
        manifestKey: object.key,
      });
    } catch {
      // A malformed manifest is never considered a valid commit marker.
      continue;
    }
    if (candidate.retentionClass !== "daily") continue;
    await verifyStoredCiphertext({
      adapter,
      config,
      key: candidate.objectKey,
      expectedBytes: candidate.encryptedBytes,
      backupId: candidate.backupId,
      encryptedSha256: candidate.encryptedSha256,
      signal,
    });
    latest = { object, manifest: candidate };
    break;
  }

  assertBackup(
    latest,
    "NO_VALID_BACKUP",
    "Nenhum backup daily valido foi encontrado.",
  );
  const ageHours =
    (now.getTime() - Date.parse(latest.manifest.finishedAt)) / 3_600_000;
  assertBackup(
    ageHours >= 0,
    "BACKUP_TIMESTAMP_INVALID",
    "O ultimo backup possui timestamp no futuro.",
  );
  if (ageHours > config.maximumAgeHours) {
    throw new BackupError(
      "BACKUP_STALE",
      `O ultimo backup valido excedeu ${config.maximumAgeHours} horas.`,
    );
  }

  const encryptedObjects = objects.filter(({ key }) =>
    key.endsWith(".dump.age"),
  );
  const totalBytes = encryptedObjects.reduce(
    (sum, object) => sum + (Number.isFinite(object.size) ? object.size : 0),
    0,
  );
  const averageBytes = encryptedObjects.length
    ? Math.round(totalBytes / encryptedObjects.length)
    : 0;
  if (
    totalBytes >= STORAGE_BUDGET_ALERT_BYTES ||
    averageBytes >= AVERAGE_DUMP_ALERT_BYTES
  ) {
    throw new BackupError(
      "BACKUP_STORAGE_BUDGET",
      "O armazenamento ou o tamanho medio do backup atingiu o limite de alerta.",
    );
  }

  const status = Object.freeze({
    status: "HEALTHY",
    backupId: latest.manifest.backupId,
    manifestKey: latest.object.key,
    ageHours: Math.round(ageHours * 100) / 100,
    totalBytes,
    averageBytes,
  });
  adapter.log(
    event(
      "info",
      "watchdog_healthy",
      config,
      latest.manifest.backupId,
      now,
      status,
    ),
  );
  return status;
}

async function performVerify({
  config,
  adapter,
  manifestKey,
  retentionClass,
  deep,
  maxAgeHours,
  clock,
  verificationId,
  signal,
}) {
  const startedAt = clock();
  let temporaryDirectory = null;
  let primaryError = null;
  let report = null;

  adapter.log(
    event("info", "verify_started", config, verificationId, startedAt, {
      depth: deep ? "plaintext" : "manifest",
    }),
  );

  try {
    // Falha rapido: pedir --deep sem identidade age nao pode gastar listagem,
    // download do manifest e dois HEAD para so entao reprovar por uma variavel
    // que ja se sabia ausente antes do primeiro byte.
    assertBackup(
      !deep ||
        (typeof config.ageIdentityFile === "string" &&
          config.ageIdentityFile.length > 0),
      "AGE_IDENTITY_REQUIRED",
      "A verificacao profunda exige BACKUP_AGE_IDENTITY_FILE apontando para a identidade local.",
    );

    const resolvedKey = manifestKey
      ? assertManifestKey(manifestKey, config.objectRoot)
      : await resolveLatestManifestKey({
          adapter,
          config,
          retentionClass,
          signal,
        });

    temporaryDirectory = await checkedStep(
      "TEMP_DIRECTORY_FAILED",
      "Nao foi possivel criar o diretorio temporario restrito.",
      () => adapter.createTemporaryDirectory({ mode: 0o700 }),
    );
    const manifestPath = join(temporaryDirectory, "manifest.json");
    await checkedStep(
      "MANIFEST_DOWNLOAD_FAILED",
      "O download do manifest falhou.",
      () =>
        adapter.downloadObject({
          storage: config.storage,
          key: resolvedKey,
          path: manifestPath,
          signal,
        }),
    );
    // A mesma validacao do restore: schema, tipos, chave canonica derivada dos
    // proprios campos, e os SHA-256 do catalogo e da fingerprint financeira
    // RECALCULADOS. Um manifest editado no bucket reprova aqui.
    const manifest = validateManifest(
      await adapter.readJsonFile(manifestPath),
      { ...config, manifestKey: resolvedKey },
    );

    // O objeto do manifest tambem carrega metadados no PutObject. Conferi-los
    // custa um HEAD e detecta manifest sobrescrito por outra ferramenta.
    const manifestHead = await checkedStep(
      "STORAGE_HEAD_FAILED",
      "HeadObject do manifest falhou.",
      () =>
        adapter.headObject({
          storage: config.storage,
          key: resolvedKey,
          signal,
        }),
    );
    assertBackup(
      manifestHead?.metadata?.["backup-id"] === manifest.backupId &&
        manifestHead?.metadata?.["schema-version"] ===
          String(manifest.schemaVersion),
      "MANIFEST_METADATA_MISMATCH",
      "Os metadados do objeto manifest divergem do conteudo dele.",
    );

    const ageHours =
      (startedAt.getTime() - Date.parse(manifest.finishedAt)) / 3_600_000;
    assertBackup(
      ageHours >= 0,
      "BACKUP_TIMESTAMP_INVALID",
      "O backup verificado possui timestamp no futuro.",
    );
    const ageLimitHours =
      maxAgeHours ?? maximumAgeHoursFor(manifest.retentionClass, config);
    assertBackup(
      ageHours <= ageLimitHours,
      "BACKUP_STALE",
      `O backup verificado excedeu ${ageLimitHours} horas.`,
    );

    await verifyStoredCiphertext({
      adapter,
      config,
      key: manifest.objectKey,
      expectedBytes: manifest.encryptedBytes,
      backupId: manifest.backupId,
      encryptedSha256: manifest.encryptedSha256,
      signal,
    });

    let restoreListEntries = null;
    if (deep) {
      restoreListEntries = await verifyDecryptedArchive({
        config,
        adapter,
        manifest,
        temporaryDirectory,
        signal,
      });
    }

    const finishedAt = clock();
    report = Object.freeze({
      schemaVersion: 1,
      status: "VERIFIED",
      depth: deep ? "plaintext" : "manifest",
      verificationId,
      backupId: manifest.backupId,
      environment: config.environment,
      manifestKey: resolvedKey,
      objectKey: manifest.objectKey,
      retentionClass: manifest.retentionClass,
      gitSha: manifest.gitSha,
      migration: manifest.migration,
      postgresServerVersion: manifest.postgresServerVersion,
      pgDumpVersion: manifest.pgDumpVersion,
      recipientFingerprint: manifest.recipientFingerprint,
      plaintextBytes: manifest.plaintextBytes,
      encryptedBytes: manifest.encryptedBytes,
      plaintextSha256: manifest.plaintextSha256,
      encryptedSha256: manifest.encryptedSha256,
      financialCatalogSha256: manifest.financialCatalogSha256,
      financialFingerprintSha256: manifest.financialFingerprintSha256,
      restoreListEntries: restoreListEntries ?? manifest.restoreListEntries,
      backupFinishedAt: manifest.finishedAt,
      ageHours: Math.round(ageHours * 100) / 100,
      maxAgeHours: ageLimitHours,
      startedAt: startedAt.toISOString(),
      finishedAt: finishedAt.toISOString(),
      elapsedSeconds: roundSeconds(finishedAt.getTime() - startedAt.getTime()),
      checks: Object.freeze({
        manifestSchema: true,
        manifestFinancialDigests: true,
        manifestObjectMetadata: true,
        freshness: true,
        ciphertextHead: true,
        ciphertextChecksum: deep,
        ageDecryption: deep,
        plaintextChecksum: deep,
        archiveStructure: deep,
      }),
      // Honestidade explicita: o que este comando NAO provou, para que nenhum
      // relatorio VERIFIED seja lido como restore verificado.
      notProven: Object.freeze(
        deep
          ? ["PG_RESTORE_INTO_DATABASE", "RESTORED_DATA_RECONCILIATION"]
          : [
              "CIPHERTEXT_BYTES",
              "AGE_DECRYPTION",
              "ARCHIVE_STRUCTURE",
              "PG_RESTORE_INTO_DATABASE",
              "RESTORED_DATA_RECONCILIATION",
            ],
      ),
    });
  } catch (error) {
    primaryError = asBackupError(error, "VERIFY_FAILED");
  }

  primaryError = await cleanupOperation({
    adapter,
    temporaryDirectory,
    releaseSnapshot: null,
    releaseLock: null,
    primaryError,
  });
  if (primaryError) throw primaryError;

  adapter.log(
    event("info", "verify_passed", config, verificationId, clock(), report),
  );
  return report;
}

/**
 * A metade cara do verify, e por isso opcional. Nada aqui abre conexao com
 * banco: `pg_restore --list` le o arquivo, nao um servidor.
 */
async function verifyDecryptedArchive({
  config,
  adapter,
  manifest,
  temporaryDirectory,
  signal,
}) {
  assertBackup(
    typeof config.ageIdentityFile === "string" &&
      config.ageIdentityFile.length > 0,
    "AGE_IDENTITY_REQUIRED",
    "A verificacao profunda exige BACKUP_AGE_IDENTITY_FILE apontando para a identidade local.",
  );
  const encryptedPath = join(
    temporaryDirectory,
    `${manifest.backupId}.dump.age`,
  );
  const plaintextPath = join(temporaryDirectory, `${manifest.backupId}.dump`);

  await checkedStep(
    "CIPHERTEXT_DOWNLOAD_FAILED",
    "O download do ciphertext falhou.",
    () =>
      adapter.downloadObject({
        storage: config.storage,
        key: manifest.objectKey,
        path: encryptedPath,
        signal,
      }),
  );
  const encryptedStat = await adapter.fileStat(encryptedPath);
  assertBackup(
    encryptedStat.size === manifest.encryptedBytes,
    "CIPHERTEXT_SIZE_MISMATCH",
    "O ciphertext baixado possui tamanho inesperado.",
  );
  assertBackup(
    (await adapter.sha256File(encryptedPath)) === manifest.encryptedSha256,
    "CIPHERTEXT_CHECKSUM_MISMATCH",
    "O checksum do ciphertext nao confere.",
  );

  await checkedStep(
    "AGE_IDENTITY_INSECURE",
    "A identidade age local nao passou no preflight de seguranca.",
    () => adapter.assertIdentityFileSecure(config.ageIdentityFile),
  );
  await checkedStep("AGE_DECRYPT_FAILED", "A descriptografia age falhou.", () =>
    adapter.decryptAge({
      inputPath: encryptedPath,
      outputPath: plaintextPath,
      identityFile: config.ageIdentityFile,
      signal,
    }),
  );
  const plaintextStat = await adapter.fileStat(plaintextPath);
  assertBackup(
    plaintextStat.size === manifest.plaintextBytes,
    "PLAINTEXT_SIZE_MISMATCH",
    "O dump descriptografado possui tamanho inesperado.",
  );
  assertBackup(
    (await adapter.sha256File(plaintextPath)) === manifest.plaintextSha256,
    "PLAINTEXT_CHECKSUM_MISMATCH",
    "O checksum do dump descriptografado nao confere.",
  );

  const restoreListEntries = await checkedStep(
    "PG_RESTORE_LIST_FAILED",
    "pg_restore --list rejeitou o dump.",
    () => adapter.pgRestoreList(plaintextPath, signal),
  );
  assertBackup(
    restoreListEntries === manifest.restoreListEntries &&
      restoreListEntries >= config.minimumRestoreListEntries,
    "RESTORE_LIST_MISMATCH",
    "pg_restore --list divergiu do manifest.",
  );
  return restoreListEntries;
}

/**
 * `--latest <classe>`: sem isto, o comando barato exigiria uma listagem manual
 * no `aws s3api` antes de cada uso, e uma conferencia que depende de outro
 * comando para descobrir o alvo nao e barata coisa nenhuma.
 *
 * A ordem lexicografica decrescente da chave e a ordem cronologica: o nome do
 * objeto comeca por `AAAA/MM/<UTC compacto>` (ver buildObjectKeys). E o mesmo
 * criterio que o watchdog usa para achar o ultimo daily.
 */
async function resolveLatestManifestKey({
  adapter,
  config,
  retentionClass,
  signal,
}) {
  assertBackup(
    new Set(["daily", "weekly", "monthly"]).has(retentionClass),
    "RETENTION_CLASS_INVALID",
    "Classe de retencao invalida.",
  );
  const prefix = `${config.objectRoot}/${retentionClass}/`;
  const objects = await checkedStep(
    "STORAGE_LIST_FAILED",
    "Nao foi possivel listar os backups no R2.",
    () => adapter.listObjects({ storage: config.storage, prefix, signal }),
  );
  const [newest] = objects
    .filter(({ key }) => key.endsWith(".manifest.json"))
    .sort((left, right) => right.key.localeCompare(left.key));
  assertBackup(
    newest,
    "NO_VALID_BACKUP",
    `Nenhum manifest ${retentionClass} foi encontrado no R2.`,
  );
  return assertManifestKey(newest.key, config.objectRoot);
}

/**
 * Frescor por classe de retencao. Aplicar as 30 horas do daily a uma copia
 * mensal reprovaria todo backup mensal saudavel — e um comando que reprova o
 * caso normal ensina o operador a ignora-lo.
 */
function maximumAgeHoursFor(retentionClass, config) {
  if (retentionClass === "weekly") return 8 * 24;
  if (retentionClass === "monthly") return 32 * 24;
  return config.maximumAgeHours;
}

async function promoteRetentionClass({
  retentionClass,
  source,
  config,
  adapter,
  startedAt,
  signal,
}) {
  const targetKeys = buildObjectKeys({
    objectRoot: config.objectRoot,
    retentionClass,
    now: startedAt,
    gitSha: source.manifest.gitSha,
    backupId: source.manifest.backupId,
  });
  await checkedStep(
    "STORAGE_COPY_FAILED",
    `A promocao ${retentionClass} dentro do R2 falhou.`,
    () =>
      adapter.copyObject({
        storage: config.storage,
        sourceKey: source.keys.objectKey,
        targetKey: targetKeys.objectKey,
        signal,
      }),
  );
  await verifyStoredCiphertext({
    adapter,
    config,
    key: targetKeys.objectKey,
    expectedBytes: source.manifest.encryptedBytes,
    backupId: source.manifest.backupId,
    encryptedSha256: source.manifest.encryptedSha256,
    signal,
  });
  const manifest = Object.freeze({
    ...source.manifest,
    retentionClass,
    objectKey: targetKeys.objectKey,
  });
  validateManifest(manifest, {
    ...config,
    manifestKey: targetKeys.manifestKey,
  });
  await checkedStep(
    "MANIFEST_UPLOAD_FAILED",
    `O upload do manifest ${retentionClass} falhou.`,
    () =>
      adapter.putJson({
        storage: config.storage,
        key: targetKeys.manifestKey,
        value: manifest,
        metadata: {
          "backup-id": manifest.backupId,
          "schema-version": String(manifest.schemaVersion),
        },
        signal,
      }),
  );
  return { keys: targetKeys, manifest };
}

export async function applyRetention({
  retentionClass,
  limit,
  config,
  adapter,
  signal,
  now = new Date(),
}) {
  const prefix = `${config.objectRoot}/${retentionClass}/`;
  const objects = await checkedStep(
    "RETENTION_LIST_FAILED",
    `Nao foi possivel listar a retencao ${retentionClass}.`,
    () => adapter.listObjects({ storage: config.storage, prefix, signal }),
  );
  const candidates = objects
    .filter(({ key }) => key.endsWith(".manifest.json"))
    .sort((left, right) => right.key.localeCompare(left.key));
  const valid = [];
  for (const candidate of candidates) {
    let rawManifest;
    try {
      rawManifest = await checkedStep(
        "RETENTION_READ_FAILED",
        `Nao foi possivel ler a retencao ${retentionClass}.`,
        () =>
          adapter.getJson({
            storage: config.storage,
            key: candidate.key,
            signal,
          }),
      );
    } catch (error) {
      throw error;
    }
    let manifest;
    try {
      manifest = validateManifest(rawManifest, {
        ...config,
        manifestKey: candidate.key,
      });
    } catch {
      // Invalid markers are left untouched for forensic inspection.
      continue;
    }
    if (
      manifest.retentionClass !== retentionClass ||
      !manifest.objectKey.startsWith(prefix)
    ) {
      continue;
    }
    await verifyStoredCiphertext({
      adapter,
      config,
      key: manifest.objectKey,
      expectedBytes: manifest.encryptedBytes,
      backupId: manifest.backupId,
      encryptedSha256: manifest.encryptedSha256,
      signal,
    });
    valid.push({ manifestKey: candidate.key, manifest });
  }

  const keep = Math.max(1, limit);
  if (valid.length <= keep)
    return Object.freeze({
      deleted: 0,
      deferredByLock: 0,
      valid: valid.length,
    });

  let deleted = 0;
  let deferredByLock = 0;
  const minimumAge = RETENTION_DELETE_MINIMUM_AGE_MS[retentionClass];
  assertBackup(
    Number.isFinite(minimumAge),
    "RETENTION_CLASS_INVALID",
    "Classe de retencao invalida.",
  );
  for (const candidate of valid.slice(keep)) {
    const age = now.getTime() - Date.parse(candidate.manifest.finishedAt);
    if (age < minimumAge) {
      deferredByLock += 1;
      continue;
    }
    // Remove the commit marker first. A later ciphertext failure leaves an
    // orphan, never a manifest that claims a missing recoverable object.
    await checkedStep(
      "RETENTION_DELETE_FAILED",
      `A limpeza ${retentionClass} falhou.`,
      () =>
        adapter.deleteObject({
          storage: config.storage,
          key: candidate.manifestKey,
          signal,
        }),
    );
    await checkedStep(
      "RETENTION_DELETE_FAILED",
      `A limpeza ${retentionClass} falhou.`,
      () =>
        adapter.deleteObject({
          storage: config.storage,
          key: candidate.manifest.objectKey,
          signal,
        }),
    );
    deleted += 1;
  }
  return Object.freeze({
    deleted,
    deferredByLock,
    valid: valid.length,
  });
}

async function verifyStoredCiphertext({
  adapter,
  config,
  key,
  expectedBytes,
  backupId,
  encryptedSha256,
  signal,
}) {
  const head = await checkedStep(
    "STORAGE_HEAD_FAILED",
    "HeadObject falhou apos o upload.",
    () => adapter.headObject({ storage: config.storage, key, signal }),
  );
  assertBackup(
    head &&
      head.size === expectedBytes &&
      head.metadata?.["backup-id"] === backupId &&
      head.metadata?.["encrypted-sha256"] === encryptedSha256,
    "STORAGE_HEAD_MISMATCH",
    "HeadObject divergiu do tamanho ou dos metadados esperados.",
  );
}

async function withOperationBoundary({
  adapter,
  config,
  operation,
  backupId,
  run,
}) {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(new Error("operation deadline exceeded")),
    config.timeoutSeconds * 1_000,
  );
  timeout.unref?.();
  try {
    return await run(controller.signal);
  } catch (error) {
    const safe = controller.signal.aborted
      ? new BackupError(
          "BACKUP_TIMEOUT",
          "A operacao excedeu o timeout configurado.",
          { cause: error },
        )
      : asBackupError(error, `${operation.toUpperCase()}_FAILED`);
    const failure = describeFailure(safe);
    // Fail-closed: so o token exato "drill", e so no comando restore, desliga
    // o canal de incidente. Ausente, invalido, com outra caixa ou em qualquer
    // outra operacao, continua alertando producao.
    const drill = usesDrillRoute(config, operation);
    const target = (drill ? config.drillAlert : config.alert) ?? null;
    const channel = target === null ? "none" : drill ? "drill" : "incident";
    adapter.log(
      event("error", `${operation}_failed`, config, backupId, new Date(), {
        code: failure.code,
        primaryCode: failure.primaryCode,
        causes: [...failure.causes],
        alertChannel: channel,
      }),
    );
    if (target !== null) {
      try {
        await adapter.sendAlert({
          alert: target,
          payload: alertPayload({
            operation,
            failure,
            config,
            backupId,
            drill,
          }),
        });
      } catch (alertError) {
        // A entrega do alerta NUNCA passa silenciosa: o operador precisa poder
        // distinguir "o receptor recusou com 400" de "a rede caiu", porque a
        // primeira e um defeito nosso de formato e a segunda e transitoria.
        adapter.log(
          event(
            "error",
            "alert_delivery_failed",
            config,
            backupId,
            new Date(),
            {
              code: "ALERT_DELIVERY_FAILED",
              alertChannel: channel,
              alertStatus: safeAlertStatus(alertError),
              alertFailureCode: safeAlertFailureCode(alertError),
            },
          ),
        );
      }
    }
    throw safe;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * O status so entra no log se for um codigo HTTP plausivel. Um adapter que
 * devolvesse texto livre neste campo poderia empurrar para o log algo vindo de
 * um erro de rede — e mensagem de rede pode conter a URL do webhook inteira,
 * token no path incluso.
 */
function safeAlertStatus(error) {
  const value = error?.alertStatus;
  return Number.isInteger(value) && value >= 100 && value <= 599
    ? value
    : undefined;
}

function safeAlertFailureCode(error) {
  const value = error?.alertFailureCode;
  return typeof value === "string" && /^[A-Z][A-Z0-9_]{1,63}$/u.test(value)
    ? value
    : "ALERT_DELIVERY_FAILED";
}

function isDrill(config) {
  return config?.executionMode === "drill";
}

/**
 * Segunda camada da mesma trava: mesmo que uma config com executionMode
 * "drill" chegue a um backup ou ao watchdog (bug, config montada a mao,
 * refactor futuro), so o restore troca de canal. O cron de producao nao tem
 * como ser calado por este eixo.
 */
function usesDrillRoute(config, operation) {
  return operation === "restore" && isDrill(config);
}

/**
 * Um ensaio NUNCA se apresenta como producao. O canal de incidente so recebe
 * o payload critico do modo live; o ensaio, quando tem canal proprio, chega
 * marcado em quatro campos independentes (severity, mode, drill, environment)
 * para que qualquer receptor, por mais ingenuo, o distinga.
 */
function alertPayload({ operation, failure, config, backupId, drill }) {
  const common = {
    schemaVersion: 1,
    operation,
    code: failure.code,
    primaryCode: failure.primaryCode,
    causes: [...failure.causes],
    backupId,
    occurredAt: new Date().toISOString(),
  };
  if (!drill) {
    return {
      ...common,
      severity: "critical",
      mode: "live",
      drill: false,
      environment: config.environment,
    };
  }
  return {
    ...common,
    severity: "info",
    mode: "drill",
    drill: true,
    environment: "drill",
    rehearsalOf: config.environment,
    notice: "ENSAIO - nao e um incidente de producao",
  };
}

async function cleanupOperation({
  adapter,
  temporaryDirectory,
  releaseSnapshot = null,
  releaseLock,
  primaryError,
}) {
  const cleanupErrors = [];
  if (releaseSnapshot) {
    try {
      await releaseSnapshot();
    } catch (error) {
      cleanupErrors.push(asBackupError(error, "SNAPSHOT_RELEASE_FAILED"));
    }
  }
  if (temporaryDirectory) {
    try {
      await adapter.removeTemporaryDirectory(temporaryDirectory);
    } catch (error) {
      cleanupErrors.push(asBackupError(error, "TEMP_CLEANUP_FAILED"));
    }
  }
  if (releaseLock) {
    try {
      await releaseLock();
    } catch (error) {
      cleanupErrors.push(asBackupError(error, "LOCK_RELEASE_FAILED"));
    }
  }
  if (cleanupErrors.length === 0) return primaryError;
  if (!primaryError && cleanupErrors.length === 1) return cleanupErrors[0];
  // O erro primario vem PRIMEIRO no AggregateError e tambem sai nomeado em
  // primaryCode: OPERATION_CLEANUP_INCOMPLETE nao pode mais engolir o fato que
  // derrubou a operacao (o ensaio de 15/08/2026 recebeu "falhou a limpeza"
  // quando o fato era disco cheio no download).
  const chain = [...(primaryError ? [primaryError] : []), ...cleanupErrors];
  return new BackupError(
    "OPERATION_CLEANUP_INCOMPLETE",
    "A operacao terminou sem confirmar a remocao de todos os temporarios/locks.",
    {
      primaryCode: chain[0].code,
      cause: new AggregateError(chain, "operation and cleanup failures"),
    },
  );
}

function checkedStep(code, message, operation) {
  return Promise.resolve()
    .then(operation)
    .catch((error) => {
      if (
        error instanceof BackupError &&
        !new Set(["COMMAND_FAILED", "COMMAND_ABORTED"]).has(error.code)
      ) {
        throw error;
      }
      throw new BackupError(code, message, { cause: error });
    });
}

function storageMetadata({ backupId, encryptedSha256, config }) {
  return Object.freeze({
    "backup-id": backupId,
    "encrypted-sha256": encryptedSha256,
    environment: config.environment,
    "schema-version": String(config.manifestSchemaVersion),
  });
}

function event(level, name, config, backupId, at, detail = {}) {
  const allowedDetail = {};
  for (const key of [
    "status",
    "depth",
    "code",
    "primaryCode",
    "causes",
    "alertChannel",
    "alertStatus",
    "alertFailureCode",
    "manifestKey",
    "objectKey",
    "finishedAt",
    "promoted",
    "ageHours",
    "totalBytes",
    "averageBytes",
    "rpoHours",
    "rtoSeconds",
  ]) {
    if (detail?.[key] !== undefined) allowedDetail[key] = detail[key];
  }
  return Object.freeze({
    timestamp: at.toISOString(),
    level,
    event: name,
    environment: config.environment,
    // Toda linha de log declara o modo desde o primeiro evento: quem le a
    // saida de um ensaio ve "drill" antes mesmo de haver falha.
    mode: isDrill(config) ? "drill" : "live",
    backupId,
    ...allowedDetail,
  });
}

function equalJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function roundHours(milliseconds) {
  return Math.round((milliseconds / 3_600_000) * 100) / 100;
}

function roundSeconds(milliseconds) {
  return Math.round(milliseconds / 10) / 100;
}
