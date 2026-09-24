import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { readFile, writeFile, access } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readVerifyConfig } from "../services/db-backup/src/config.mjs";
import { executeVerify } from "../services/db-backup/src/core.mjs";
import { schemaIdentity } from "../scripts/lib/schema-identity.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(root, "services/api/package.json"));
const {
  S3Client,
  ListObjectsV2Command,
  GetObjectCommand,
  HeadObjectCommand,
} = require("@aws-sdk/client-s3");
const output = join(
  root,
  "docs/releases/evidence",
  "recovery-backups-readonly-" +
    new Date().toISOString().replace(/[:.]/g, "-") +
    ".json",
);
try {
  await access(output);
  throw new Error("EVIDENCE_ALREADY_EXISTS");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const run = promisify(execFile);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const safeError = (error) =>
  /^[A-Z][A-Z0-9_]{1,79}$/.test(error?.code ?? "")
    ? error.code
    : /^[A-Z][A-Z0-9_]{1,79}$/.test(error?.message ?? "")
      ? error.message
      : "READ_ONLY_BACKUP_VERIFICATION_FAILED";
const evidence = {
  schemaVersion: 1,
  scope: "LATEST_THREE_DISTINCT_PRODUCTION_BACKUP_MANIFESTS_AND_HEAD_ONLY",
  startedAt: new Date().toISOString(),
  projectId: "e479532f-934b-48c4-a03b-e4fb52b685e2",
  environment: "production",
  credentialService: "db-backup-watchdog",
  credentialsPersisted: false,
  rawManifestsPersisted: false,
  selectionPolicy:
    "List all retention classes under the configured production backup root; order by canonical backup timestamp descending; count distinct backup IDs once; prefer daily over retention copies with the same ID.",
  operations: {
    LIST: 0,
    GET_MANIFEST: 0,
    HEAD_MANIFEST: 0,
    HEAD_CIPHERTEXT: 0,
    GET_CIPHERTEXT: 0,
    WRITE_R2: 0,
    WRITE_RAILWAY: 0,
    DATABASE_CONNECTION: 0,
    ALERT: 0,
    RESTORE: 0,
  },
  historicalManifestEvaluationCeilingHours: 8760,
  latestBackupFreshnessTargetHours: 25,
  backups: [],
  notProven: [
    "CIPHERTEXT_BYTES_OR_COMPUTED_CIPHERTEXT_CHECKSUM",
    "AGE_DECRYPTION",
    "PLAINTEXT_CHECKSUM",
    "ARCHIVE_STRUCTURE",
    "RESTORE",
    "RESTORED_DATA_RECONCILIATION",
    "APPLICATION_SMOKE",
    "CURRENT_DATABASE_STATE",
    "SCHEMA_DATAMODEL_EQUALITY",
    "AUTOMATIC_CRON_EXECUTION_FOR_EACH_BACKUP",
    "INDEPENDENT_EXTERNAL_ATTESTATION",
    "FULL_RELEASE_APPROVAL",
  ],
  limitations: [
    "HEAD checks compare content length and uploader metadata against the manifest. Matching expected hash metadata does not hash or read the encrypted dump.",
    "Manifest financial catalog/fingerprint digests are recalculated from the downloaded manifest itself; this does not reconcile restored data.",
    "The historical one-year ceiling lets older members of the latest-three set be examined. It is not a relaxed production freshness SLO; latest freshness is assessed separately at 25 hours.",
    "Retention copies sharing a backup ID are counted once. No claim of three restorations or three externally attested automatic executions is made.",
    "Manifest timestamp, migration head/count and producer SHA are declarations validated for internal consistency. No live database or running API schema was queried.",
  ],
};
let client;
try {
  const git = await run("git", ["rev-parse", "HEAD"], {
    cwd: root,
    windowsHide: true,
    timeout: 10000,
  });
  evidence.candidateSha = git.stdout.trim();
  evidence.candidateSchema = schemaIdentity(
    join(root, "services/api/prisma/migrations"),
  );
  const variables = await run(
    process.execPath,
    [
      "C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.js",
      "variable",
      "list",
      "--service",
      evidence.credentialService,
      "--environment",
      evidence.environment,
      "--project",
      evidence.projectId,
      "--json",
    ],
    {
      cwd: "C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os",
      windowsHide: true,
      timeout: 30000,
      maxBuffer: 1024 * 1024,
    },
  );
  const vars = JSON.parse(variables.stdout);
  const selected = Object.fromEntries(
    Object.entries(vars).filter(
      ([key]) =>
        /^(R2_|BACKUP_)/.test(key) &&
        !key.includes("ALERT") &&
        !key.includes("AGE_IDENTITY") &&
        !key.includes("DATABASE"),
    ),
  );
  const config = readVerifyConfig(selected);
  if (
    config.environment !== "production" ||
    config.objectRoot !== "mawall-production" ||
    !new URL(config.storage.endpoint).hostname.endsWith(
      ".r2.cloudflarestorage.com",
    ) ||
    config.alert !== null
  )
    throw new Error("STORAGE_SCOPE_MISMATCH");
  evidence.watchdogConfiguredMaximumAgeHours = config.maximumAgeHours;
  evidence.storageAuthority = `sha256:${sha256(JSON.stringify({ provider: "cloudflare-r2-s3", endpoint: config.storage.endpoint, bucket: config.storage.bucket, region: config.storage.region, objectRoot: config.objectRoot }))}`;
  client = new S3Client({
    region: config.storage.region,
    endpoint: config.storage.endpoint,
    credentials: {
      accessKeyId: config.storage.accessKeyId,
      secretAccessKey: config.storage.secretAccessKey,
    },
    forcePathStyle: true,
    maxAttempts: 2,
  });
  let next;
  const manifests = [];
  do {
    if (evidence.operations.LIST >= 10)
      throw new Error("MANIFEST_LIST_BOUND_EXCEEDED");
    evidence.operations.LIST++;
    const page = await client.send(
      new ListObjectsV2Command({
        Bucket: config.storage.bucket,
        Prefix: `${config.objectRoot}/`,
        MaxKeys: 1000,
        ContinuationToken: next,
      }),
      { abortSignal: AbortSignal.timeout(30000) },
    );
    for (const object of page.Contents ?? []) {
      if (!object.Key?.endsWith(".manifest.json")) continue;
      const match =
        /^mawall-production\/(daily|weekly|monthly)\/\d{4}\/\d{2}\/(\d{8}T\d{6}Z)_([a-f0-9]{40})_([a-f0-9-]{36})\.manifest\.json$/.exec(
          object.Key,
        );
      if (!match) throw new Error("UNRECOGNIZED_MANIFEST_KEY");
      manifests.push({
        key: object.Key,
        retentionClass: match[1],
        timestamp: match[2],
        backupId: match[4],
      });
    }
    next = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (next);
  evidence.manifestsListed = manifests.length;
  const retentionPriority = { daily: 0, weekly: 1, monthly: 2 };
  manifests.sort(
    (a, b) =>
      b.timestamp.localeCompare(a.timestamp) ||
      retentionPriority[a.retentionClass] -
        retentionPriority[b.retentionClass] ||
      a.key.localeCompare(b.key),
  );
  const seen = new Set();
  const latest = manifests
    .filter((entry) => {
      if (seen.has(entry.backupId)) return false;
      seen.add(entry.backupId);
      return true;
    })
    .slice(0, 3);
  evidence.distinctBackupIdsListed = seen.size;
  evidence.selectedCount = latest.length;
  if (latest.length !== 3) throw new Error("FEWER_THAN_THREE_DISTINCT_BACKUPS");
  for (const [index, entry] of latest.entries()) {
    const result = {
      rank: index + 1,
      manifestKey: entry.key,
      status: "UNVERIFIED",
    };
    evidence.backups.push(result);
    let manifestBytes;
    let manifest;
    let manifestHead;
    let ciphertextHead;
    const memoryFiles = new Map();
    const adapter = {
      log() {},
      async createTemporaryDirectory() {
        return `memory-backup-${index}`;
      },
      async removeTemporaryDirectory() {
        memoryFiles.clear();
      },
      async readJsonFile(path) {
        if (!memoryFiles.has(path)) throw new Error("UNPLANNED_MANIFEST_READ");
        return JSON.parse(memoryFiles.get(path).toString("utf8"));
      },
      async downloadObject({ key, path, signal }) {
        if (key !== entry.key || manifestBytes)
          throw new Error("ONLY_SELECTED_MANIFEST_GET_ALLOWED");
        evidence.operations.GET_MANIFEST++;
        const response = await client.send(
          new GetObjectCommand({ Bucket: config.storage.bucket, Key: key }),
          { abortSignal: signal },
        );
        if (response.ContentLength > 256 * 1024) {
          response.Body.destroy();
          throw new Error("MANIFEST_TOO_LARGE");
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of response.Body) {
          size += chunk.length;
          if (size > 256 * 1024) {
            response.Body.destroy();
            throw new Error("MANIFEST_TOO_LARGE");
          }
          chunks.push(chunk);
        }
        manifestBytes = Buffer.concat(chunks);
        if (
          response.ContentLength !== undefined &&
          response.ContentLength !== manifestBytes.length
        )
          throw new Error("MANIFEST_LENGTH_MISMATCH");
        manifest = JSON.parse(manifestBytes.toString("utf8"));
        memoryFiles.set(path, manifestBytes);
      },
      async headObject({ key, signal }) {
        if (key !== entry.key && key !== manifest?.objectKey)
          throw new Error("UNPLANNED_HEAD");
        const isManifest = key === entry.key;
        evidence.operations[isManifest ? "HEAD_MANIFEST" : "HEAD_CIPHERTEXT"]++;
        const response = await client.send(
          new HeadObjectCommand({ Bucket: config.storage.bucket, Key: key }),
          { abortSignal: signal },
        );
        const head = {
          size: Number(response.ContentLength),
          metadata: response.Metadata ?? {},
          lastModified: response.LastModified?.toISOString() ?? null,
        };
        if (isManifest) {
          manifestHead = head;
          if (head.size !== manifestBytes.length)
            throw new Error("MANIFEST_HEAD_LENGTH_MISMATCH");
        } else ciphertextHead = head;
        return head;
      },
    };
    for (const method of [
      "listObjects",
      "getJson",
      "sendAlert",
      "acquireDatabaseLock",
      "acquireConsistentSnapshot",
      "pgRestore",
      "analyze",
      "putObject",
      "copyObject",
      "deleteObject",
      "decryptAge",
      "pgRestoreList",
    ])
      adapter[method] = async () => {
        throw new Error("FORBIDDEN_OPERATION");
      };
    try {
      const report = await executeVerify({
        config,
        adapter,
        manifestKey: entry.key,
        deep: false,
        maxAgeHours: evidence.historicalManifestEvaluationCeilingHours,
      });
      Object.assign(result, {
        status: "VERIFIED_MANIFEST_AND_HEAD_ONLY",
        backupId: report.backupId,
        retentionClass: report.retentionClass,
        manifestBytes: manifestBytes.length,
        manifestSha256: sha256(manifestBytes),
        objectKey: report.objectKey,
        producerGitSha: report.gitSha,
        backupStartedAt: manifest.startedAt,
        backupFinishedAt: report.backupFinishedAt,
        backupDurationSeconds:
          Math.round(
            (Date.parse(manifest.finishedAt) - Date.parse(manifest.startedAt)) /
              10,
          ) / 100,
        ageHoursAtVerification: report.ageHours,
        within25HoursAtVerification:
          Date.parse(report.startedAt) - Date.parse(manifest.finishedAt) <=
          25 * 3600000,
        migrationHead: report.migration,
        migrationCountDeclared: Number(manifest.sentinels.migrations),
        sameMigrationHeadAsCandidate:
          report.migration === evidence.candidateSchema.migrationHead,
        sameMigrationCountAsCandidate:
          Number(manifest.sentinels.migrations) ===
          evidence.candidateSchema.migrationCount,
        postgresServerVersion: report.postgresServerVersion,
        pgDumpVersion: report.pgDumpVersion,
        plaintextBytesDeclared: report.plaintextBytes,
        ciphertextBytesDeclared: report.encryptedBytes,
        ciphertextHeadBytes: ciphertextHead.size,
        plaintextSha256Declared: report.plaintextSha256,
        ciphertextSha256Declared: report.encryptedSha256,
        manifestHeadLastModified: manifestHead.lastModified,
        ciphertextHeadLastModified: ciphertextHead.lastModified,
        financialCatalogSha256: report.financialCatalogSha256,
        financialFingerprintSha256: report.financialFingerprintSha256,
        checks: {
          manifestSchemaAndCanonicalIdentity: true,
          manifestFinancialDigestsRecomputed: true,
          manifestGetAndHeadLength: true,
          manifestHeadIdentity: true,
          ciphertextHeadSize: true,
          ciphertextHeadBackupId: true,
          ciphertextHeadExpectedChecksumMetadata: true,
          encryptedContentChecksumComputed: false,
          decrypted: false,
          restored: false,
        },
        verificationStartedAt: report.startedAt,
        verificationFinishedAt: report.finishedAt,
        verificationElapsedSeconds: report.elapsedSeconds,
      });
    } catch (error) {
      result.status = "FAILED";
      result.errorCode = safeError(error);
    }
  }
  evidence.distinctSelectedBackupIds = new Set(
    evidence.backups.map((entry) => entry.backupId).filter(Boolean),
  ).size;
  evidence.latestBackupWithin25Hours =
    evidence.backups[0]?.within25HoursAtVerification ?? false;
  evidence.allThreeMatchCandidateMigrationHeadAndCount = evidence.backups.every(
    (entry) =>
      entry.sameMigrationHeadAsCandidate && entry.sameMigrationCountAsCandidate,
  );
  evidence.status = evidence.backups.every(
    (entry) => entry.status === "VERIFIED_MANIFEST_AND_HEAD_ONLY",
  )
    ? "VERIFIED_THREE_MANIFESTS_AND_HEAD_ONLY"
    : "PARTIAL_OR_FAILED";
} catch (error) {
  evidence.status = "FAILED";
  evidence.errorCode = safeError(error);
  process.exitCode = 1;
} finally {
  client?.destroy();
  evidence.finishedAt = new Date().toISOString();
  evidence.runnerSha256 = sha256(
    await readFile(fileURLToPath(import.meta.url)),
  );
  evidence.validatorSources = [];
  for (const path of [
    "services/db-backup/src/config.mjs",
    "services/db-backup/src/core.mjs",
    "services/db-backup/src/manifest.mjs",
    "services/db-backup/src/financial-fingerprint.mjs",
    "scripts/lib/schema-identity.mjs",
  ])
    evidence.validatorSources.push({
      path,
      sha256: sha256(await readFile(join(root, path))),
    });
  await writeFile(output, JSON.stringify(evidence, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
  console.log(
    JSON.stringify({
      status: evidence.status,
      output,
      operations: evidence.operations,
      selectedCount: evidence.selectedCount,
      latestBackupWithin25Hours: evidence.latestBackupWithin25Hours,
      allThreeMatchCandidateMigrationHeadAndCount:
        evidence.allThreeMatchCandidateMigrationHeadAndCount,
      backups: evidence.backups.map(
        ({
          rank,
          status,
          backupFinishedAt,
          migrationHead,
          migrationCountDeclared,
          ageHoursAtVerification,
          errorCode,
        }) => ({
          rank,
          status,
          backupFinishedAt,
          migrationHead,
          migrationCountDeclared,
          ageHoursAtVerification,
          errorCode,
        }),
      ),
    }),
  );
}
