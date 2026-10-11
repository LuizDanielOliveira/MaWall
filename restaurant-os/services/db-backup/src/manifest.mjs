import { createHash } from "node:crypto";

import { BackupError, assertBackup } from "./errors.mjs";
import {
  FINANCIAL_CATALOG_VERSIONS,
  financialCatalogSha256,
  financialFingerprintSha256,
  manifestFinancialCatalogVersion,
  normalizeFinancialCatalog,
  validateFinancialFingerprint,
} from "./financial-fingerprint.mjs";

const HEX_64 = /^[a-f0-9]{64}$/u;
const SHA_40 = /^[a-f0-9]{40}$/u;
const SAFE_OBJECT_KEY = /^[A-Za-z0-9._/-]+$/u;
const UUID =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;
const RETENTION_CLASSES = new Set(["daily", "weekly", "monthly"]);
const MANIFEST_KEYS = new Set([
  "schemaVersion",
  "status",
  "backupId",
  "environment",
  "startedAt",
  "finishedAt",
  "gitSha",
  "deploymentId",
  "migration",
  "postgresServerVersion",
  "pgDumpVersion",
  "dumpFormat",
  "encryption",
  "recipientFingerprint",
  "retentionClass",
  "objectKey",
  "plaintextBytes",
  "encryptedBytes",
  "plaintextSha256",
  "encryptedSha256",
  "restoreListEntries",
  "sentinels",
  "financialCatalogVersion",
  "financialCatalog",
  "financialCatalogSha256",
  "financialFingerprint",
  "financialFingerprintSha256",
]);
const SENTINEL_KEYS = Object.freeze([
  "migrations",
  "tenants",
  "users",
  "orders",
  "bills",
  "payments",
  "cashRegisters",
  "stockMovements",
  "outboxEvents",
  "auditLogs",
]);

export { SENTINEL_KEYS };

export function recipientFingerprint(recipient) {
  return `sha256:${createHash("sha256").update(recipient).digest("hex").slice(0, 24)}`;
}

export function buildObjectKeys({
  objectRoot,
  retentionClass,
  now,
  gitSha,
  backupId,
}) {
  assertBackup(
    RETENTION_CLASSES.has(retentionClass),
    "RETENTION_CLASS_INVALID",
    "Classe de retencao invalida.",
  );
  const stamp = compactUtc(now);
  const month = now.toISOString().slice(0, 7).replace("-", "/");
  const base = `${objectRoot}/${retentionClass}/${month}/${stamp}_${gitSha}_${backupId}`;
  return Object.freeze({
    objectKey: `${base}.dump.age`,
    manifestKey: `${base}.manifest.json`,
  });
}

export function validateManifest(value, expected = {}) {
  assertBackup(
    value && typeof value === "object" && !Array.isArray(value),
    "MANIFEST_INVALID",
    "O manifest nao e um objeto JSON.",
  );
  assertBackup(
    Object.keys(value).every((key) => MANIFEST_KEYS.has(key)) &&
      Buffer.byteLength(JSON.stringify(value), "utf8") + 1 <= 256 * 1024,
    "MANIFEST_INVALID",
    "O manifest possui campos inesperados ou excede o limite seguro.",
  );
  for (const [key, kind] of [
    ["schemaVersion", "number"],
    ["status", "string"],
    ["backupId", "string"],
    ["environment", "string"],
    ["startedAt", "string"],
    ["finishedAt", "string"],
    ["gitSha", "string"],
    ["migration", "string"],
    ["postgresServerVersion", "string"],
    ["pgDumpVersion", "string"],
    ["dumpFormat", "string"],
    ["encryption", "string"],
    ["recipientFingerprint", "string"],
    ["retentionClass", "string"],
    ["objectKey", "string"],
    ["plaintextBytes", "number"],
    ["encryptedBytes", "number"],
    ["plaintextSha256", "string"],
    ["encryptedSha256", "string"],
    ["restoreListEntries", "number"],
    ["sentinels", "object"],
    ["financialCatalog", "object"],
    ["financialCatalogSha256", "string"],
    ["financialFingerprint", "object"],
    ["financialFingerprintSha256", "string"],
  ]) {
    assertBackup(
      typeof value[key] === kind,
      "MANIFEST_INVALID",
      `O campo ${key} do manifest e invalido.`,
    );
  }
  assertBackup(
    value.schemaVersion === 1 &&
      value.status === "COMMITTED" &&
      SHA_40.test(value.gitSha) &&
      UUID.test(value.backupId) &&
      new Set(["production", "staging"]).has(value.environment) &&
      RETENTION_CLASSES.has(value.retentionClass) &&
      value.dumpFormat === "custom" &&
      value.encryption === "age" &&
      Number.isSafeInteger(value.plaintextBytes) &&
      value.plaintextBytes > 0 &&
      Number.isSafeInteger(value.encryptedBytes) &&
      value.encryptedBytes > 0 &&
      Number.isSafeInteger(value.restoreListEntries) &&
      value.restoreListEntries > 0 &&
      HEX_64.test(value.plaintextSha256) &&
      HEX_64.test(value.encryptedSha256) &&
      SAFE_OBJECT_KEY.test(value.objectKey) &&
      !value.objectKey.includes("..") &&
      value.objectKey.endsWith(".dump.age") &&
      value.objectKey.includes(`/${value.retentionClass}/`) &&
      Number.isFinite(Date.parse(value.startedAt)) &&
      Number.isFinite(Date.parse(value.finishedAt)) &&
      Date.parse(value.startedAt) <= Date.parse(value.finishedAt) &&
      safeText(value.migration) &&
      safeText(value.postgresServerVersion) &&
      safeText(value.pgDumpVersion) &&
      (value.deploymentId === undefined || safeText(value.deploymentId)) &&
      /^sha256:[a-f0-9]{24}$/u.test(value.recipientFingerprint) &&
      HEX_64.test(value.financialCatalogSha256) &&
      HEX_64.test(value.financialFingerprintSha256),
    "MANIFEST_INVALID",
    "O manifest falhou na validacao de integridade.",
  );
  validateSentinels(value.sentinels);
  // Ausente = 1 (todo backup anterior a 09/10/2026). Presente, precisa ser
  // uma versao que este codigo sabe recalcular — senao o restore compararia o
  // restaurado com um catalogo que ele nao consegue reproduzir.
  assertBackup(
    value.financialCatalogVersion === undefined ||
      (Number.isSafeInteger(value.financialCatalogVersion) &&
        value.financialCatalogVersion !== 1 &&
        FINANCIAL_CATALOG_VERSIONS.includes(value.financialCatalogVersion)),
    "MANIFEST_INVALID",
    "A versao do catalogo financeiro do manifest e invalida.",
  );
  const financialCatalog = normalizeFinancialCatalog(value.financialCatalog, {
    version: manifestFinancialCatalogVersion(value),
  });
  validateFinancialFingerprint(value.financialFingerprint, financialCatalog);
  assertBackup(
    financialCatalogSha256(financialCatalog) === value.financialCatalogSha256 &&
      financialFingerprintSha256(
        value.financialFingerprint,
        financialCatalog,
      ) === value.financialFingerprintSha256,
    "MANIFEST_FINANCIAL_CHECKSUM_MISMATCH",
    "Os checksums financeiros do manifest nao conferem.",
  );
  if (expected.environment) {
    assertBackup(
      value.environment === expected.environment,
      "MANIFEST_ENVIRONMENT_MISMATCH",
      "O ambiente do manifest nao corresponde ao restore.",
    );
  }
  if (expected.objectRoot) {
    const canonicalKeys = buildObjectKeys({
      objectRoot: expected.objectRoot,
      retentionClass: value.retentionClass,
      now: new Date(value.startedAt),
      gitSha: value.gitSha,
      backupId: value.backupId,
    });
    assertBackup(
      value.objectKey === canonicalKeys.objectKey,
      "MANIFEST_PREFIX_MISMATCH",
      "O objeto do manifest nao corresponde aos seus campos canonicos.",
    );
  }
  if (expected.manifestKey) {
    assertBackup(
      value.objectKey.replace(/\.dump\.age$/u, ".manifest.json") ===
        expected.manifestKey,
      "MANIFEST_OBJECT_MISMATCH",
      "O manifest nao corresponde ao ciphertext de mesmo nome.",
    );
  }
  return value;
}

export function validateSentinels(sentinels) {
  assertBackup(
    sentinels && typeof sentinels === "object" && !Array.isArray(sentinels),
    "SENTINELS_INVALID",
    "As sentinelas do manifest sao invalidas.",
  );
  for (const key of SENTINEL_KEYS) {
    assertBackup(
      typeof sentinels[key] === "string" && /^\d+$/u.test(sentinels[key]),
      "SENTINELS_INVALID",
      `A sentinela ${key} e invalida.`,
    );
  }
  return sentinels;
}

export function assertManifestKey(key, objectRoot) {
  if (
    typeof key !== "string" ||
    !SAFE_OBJECT_KEY.test(key) ||
    key.includes("..") ||
    !key.startsWith(`${objectRoot}/`) ||
    !key.endsWith(".manifest.json")
  ) {
    throw new BackupError(
      "MANIFEST_KEY_INVALID",
      "A chave do manifest esta fora do prefixo permitido.",
    );
  }
  return key;
}

function compactUtc(date) {
  return date
    .toISOString()
    .replace(/[-:]/gu, "")
    .replace(/\.\d{3}Z$/u, "Z");
}

function safeText(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 200 &&
    !/[\u0000-\u001f\u007f]/u.test(value)
  );
}
