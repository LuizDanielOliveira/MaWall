import assert from "node:assert/strict";
import test from "node:test";

import {
  BACKUP_RUNBOOK,
  BackupWrapperError,
  planBackupCheck,
  planBackupRun,
  planBackupVerify,
} from "../lib/backup-wrappers.mjs";

const SHA = "f".repeat(40);

const backupEnvironment = Object.freeze({
  DATABASE_URL: "postgresql://example.internal:5432/db",
  BACKUP_ENVIRONMENT: "production",
  BACKUP_AGE_RECIPIENT: "age1qqqqqqqqqqqqqqqqqqqqqq",
  R2_ENDPOINT: "https://account.r2.cloudflarestorage.com",
  R2_BUCKET: "mawall-backups",
  R2_ACCESS_KEY_ID: "access",
  R2_SECRET_ACCESS_KEY: "secret",
  BACKUP_ALERT_WEBHOOK_URL: "https://alerts.example.com/hook",
  BACKUP_ALERT_WEBHOOK_TOKEN: "alert-token",
  APP_GIT_SHA: SHA,
});

const verifyEnvironment = Object.freeze({
  BACKUP_ENVIRONMENT: "production",
  BACKUP_AGE_IDENTITY_FILE: "C:/keys/mawall.agekey",
  RESTORE_DATABASE_URL: "postgresql://127.0.0.1:15432/restore_drill",
  RESTORE_CONFIRM_DATABASE: "restore_drill",
  R2_ENDPOINT: "https://account.r2.cloudflarestorage.com",
  R2_BUCKET: "mawall-backups",
  R2_ACCESS_KEY_ID: "access-read",
  R2_SECRET_ACCESS_KEY: "secret-read",
  BACKUP_ALERT_WEBHOOK_URL: "https://alerts.example.com/hook",
  BACKUP_ALERT_WEBHOOK_TOKEN: "alert-token",
});

const MANIFEST_KEY =
  "mawall-production/daily/2026/08/20260813T061500Z_sha_backupid.manifest.json";

test("backup:run com sessao completa delega para o comando backup do CLI", () => {
  const plan = planBackupRun([], backupEnvironment);
  assert.deepEqual(plan.cliArgs, ["backup"]);
  assert.deepEqual(plan.envOverride, {});
});

test("backup:run recusa argumento desconhecido e --env divergente", () => {
  assert.throws(
    () => planBackupRun(["--frufru"], backupEnvironment),
    /argumento desconhecido/u,
  );
  assert.throws(
    () => planBackupRun(["--env", "staging"], backupEnvironment),
    /diverge de BACKUP_ENVIRONMENT/u,
  );
  assert.throws(
    () => planBackupRun(["--env", "prod"], backupEnvironment),
    /--env deve ser production ou staging/u,
  );
});

test("backup:run sem credenciais falha apontando o runbook, sem imprimir valores", () => {
  assert.throws(
    () => planBackupRun([], {}),
    (error) =>
      error instanceof BackupWrapperError &&
      error.message.includes("DATABASE_URL") &&
      error.message.includes("APP_GIT_SHA (ou RAILWAY_GIT_COMMIT_SHA)") &&
      error.message.includes(BACKUP_RUNBOOK),
  );
});

test("backup:run com --env preenche BACKUP_ENVIRONMENT ausente na sessao", () => {
  const { BACKUP_ENVIRONMENT: _omitted, ...withoutEnvironment } =
    backupEnvironment;
  const plan = planBackupRun(["--env", "production"], withoutEnvironment);
  assert.deepEqual(plan.envOverride, { BACKUP_ENVIRONMENT: "production" });
});

test("backup:verify exige --manifest com a chave completa do R2", () => {
  assert.throws(
    () => planBackupVerify([], verifyEnvironment),
    /--manifest e obrigatorio/u,
  );
  assert.throws(
    () => planBackupVerify(["--manifest", "qualquer-coisa"], verifyEnvironment),
    /formato invalido/u,
  );
  assert.throws(
    () =>
      planBackupVerify(
        ["--manifest", "mawall-production/daily/2026/08/x.dump.age"],
        verifyEnvironment,
      ),
    /formato invalido/u,
  );
});

test("backup:verify delega para restore com manifest e report", () => {
  const plan = planBackupVerify(
    ["--manifest", MANIFEST_KEY, "--report", "C:/evidencias/restore.json"],
    verifyEnvironment,
  );
  assert.deepEqual(plan.cliArgs, [
    "restore",
    "--manifest",
    MANIFEST_KEY,
    "--report",
    "C:/evidencias/restore.json",
  ]);
});

test("backup:verify recusa DATABASE_URL na sessao e ambiente divergente da chave", () => {
  assert.throws(
    () =>
      planBackupVerify(["--manifest", MANIFEST_KEY], {
        ...verifyEnvironment,
        DATABASE_URL: "postgresql://origem-viva:5432/producao",
      }),
    /Remova DATABASE_URL/u,
  );
  assert.throws(
    () =>
      planBackupVerify(
        ["--manifest", MANIFEST_KEY.replace("mawall-production", "mawall-staging")],
        verifyEnvironment,
      ),
    /mawall-staging.*production/u,
  );
});

/**
 * `backup:check` existe porque conferir um backup so tinha o caminho caro:
 * ate 15/08/2026 `backup:verify` era um restore inteiro, com PostgreSQL
 * descartavel de pe. Estes casos travam a diferenca de PRECO entre os dois.
 */
const checkEnvironment = Object.freeze({
  BACKUP_ENVIRONMENT: "production",
  R2_ENDPOINT: "https://account.r2.cloudflarestorage.com",
  R2_BUCKET: "mawall-backups",
  R2_ACCESS_KEY_ID: "access-read",
  R2_SECRET_ACCESS_KEY: "secret-read",
});

test("backup:check delega para verify e nao exige banco nem canal de alerta", () => {
  const plan = planBackupCheck(["--latest", "daily"], checkEnvironment);
  assert.deepEqual(plan.cliArgs, ["verify", "--latest", "daily"]);

  // A sessao do drill traz DATABASE_URL no env-file exportado do servico; a
  // conferencia barata nao abre banco nenhum e nao pode recusar por causa dela.
  const withSourceUrl = planBackupCheck(["--manifest", MANIFEST_KEY], {
    ...checkEnvironment,
    DATABASE_URL: "postgresql://producao:5432/railway",
  });
  assert.deepEqual(withSourceUrl.cliArgs, [
    "verify",
    "--manifest",
    MANIFEST_KEY,
  ]);
});

test("backup:check repassa --deep, --max-age-hours e --report na ordem do CLI", () => {
  const plan = planBackupCheck(
    [
      "--manifest",
      MANIFEST_KEY,
      "--deep",
      "--max-age-hours",
      "200",
      "--report",
      "C:/evidencias/check.json",
    ],
    { ...checkEnvironment, BACKUP_AGE_IDENTITY_FILE: "C:/keys/mawall.agekey" },
  );
  assert.deepEqual(plan.cliArgs, [
    "verify",
    "--manifest",
    MANIFEST_KEY,
    "--deep",
    "--max-age-hours",
    "200",
    "--report",
    "C:/evidencias/check.json",
  ]);
});

test("backup:check so exige a identidade age quando o operador pede --deep", () => {
  planBackupCheck(["--latest", "daily"], checkEnvironment);
  assert.throws(
    () => planBackupCheck(["--latest", "daily", "--deep"], checkEnvironment),
    (error) =>
      error instanceof BackupWrapperError &&
      error.message.includes("BACKUP_AGE_IDENTITY_FILE") &&
      error.message.includes(BACKUP_RUNBOOK),
  );
});

test("backup:check recusa alvo ausente, duplicado, classe invalida e typo de flag", () => {
  assert.throws(
    () => planBackupCheck([], checkEnvironment),
    /exatamente um de --manifest/u,
  );
  assert.throws(
    () =>
      planBackupCheck(
        ["--manifest", MANIFEST_KEY, "--latest", "daily"],
        checkEnvironment,
      ),
    /exatamente um de --manifest/u,
  );
  assert.throws(
    () => planBackupCheck(["--latest", "hourly"], checkEnvironment),
    /--latest aceita daily, weekly ou monthly/u,
  );
  // Sem esta recusa, `--dep` seria ignorado e a conferencia rasa passaria por
  // profunda no registro do operador.
  assert.throws(
    () => planBackupCheck(["--latest", "daily", "--dep"], checkEnvironment),
    /argumento desconhecido/u,
  );
  assert.throws(
    () => planBackupCheck(["--latest", "daily", "--deep=1"], checkEnvironment),
    /--deep nao aceita valor/u,
  );
  assert.throws(
    () =>
      planBackupCheck(
        ["--manifest", MANIFEST_KEY.replace("mawall-production", "mawall-staging")],
        checkEnvironment,
      ),
    /mawall-staging.*production/u,
  );
});

test("backup:verify sem ambiente de restore lista as variaveis ausentes", () => {
  assert.throws(
    () => planBackupVerify(["--manifest", MANIFEST_KEY], {}),
    (error) =>
      error instanceof BackupWrapperError &&
      error.message.includes("RESTORE_DATABASE_URL") &&
      error.message.includes("BACKUP_AGE_IDENTITY_FILE") &&
      error.message.includes(BACKUP_RUNBOOK),
  );
});
