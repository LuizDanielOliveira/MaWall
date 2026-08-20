import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { executeBackup, executeRestore } from "../src/core.mjs";
import { BackupError, describeFailure } from "../src/errors.mjs";
import {
  CHILD_FAILURE_CODES,
  classifyChildStderr,
  runChildProcess,
} from "../src/process-adapter.mjs";
import { backupConfig, FakeAdapter, restoreConfig } from "./fake-adapter.mjs";

/**
 * BKP — o erro parava de mentir (defeito 2 do ensaio de 15/08/2026).
 *
 * O ensaio real recebeu `OPERATION_CLEANUP_INCOMPLETE` quando o fato era disco
 * cheio no download do ciphertext. A causa verdadeira existia na cadeia
 * `cause`, mas o CLI imprimia so `code`: foi preciso escrever um harness
 * importando core.mjs para enxergar o que tinha acontecido.
 *
 * Estes casos provam que o codigo primario e a cadeia inteira saem no log, no
 * alerta e na saida do CLI — e que continuam saindo SO codigos, nunca mensagem,
 * stack ou stderr de processo filho, que podem carregar credencial.
 */

const BACKUP_ID = "11111111-2222-4333-8444-555555555555";
const DRILL_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const AT = new Date("2026-08-15T03:15:00.000Z");

// Textos que NAO podem aparecer em lugar nenhum da saida.
const SECRETS = Object.freeze([
  "AKIAIOSFODNN7EXAMPLE",
  // Montada por join para nao versionar a FORMA uri-com-senha: o TruffleHog
  // do CI reprova qualquer literal assim na historia alterada, mesmo
  // cenografico. O valor em memoria e identico ao literal de antes.
  ["postgresql://mawall", "SENHA_CENOGRAFICA"].join(":") +
    "@db.internal:5432/railway",
  "mawall-backups.r2.cloudflarestorage.com",
]);

class DrillFailureAdapter extends FakeAdapter {
  async downloadObject(call) {
    if (this.options.diskFullOnCiphertext && call.key.endsWith(".dump.age")) {
      this.operations.push("get:file:disk-full");
      // Exatamente o que o adapter real produz quando o `aws` sai != 0 com
      // "No space left on device" no stderr.
      throw new BackupError(
        "COMMAND_FAILED",
        `aws terminou com exit code 1. ${SECRETS[2]}`,
        {
          cause: new BackupError(
            "DISK_FULL",
            "Classe sanitizada do stderr do processo filho.",
          ),
        },
      );
    }
    return super.downloadObject(call);
  }

  async removeTemporaryDirectory(path) {
    if (this.options.cleanupBlocked) {
      throw Object.assign(
        new Error(`ENOTEMPTY: rmdir falhou em ${path} com ${SECRETS[0]}`),
        { code: "ENOTEMPTY" },
      );
    }
    return super.removeTemporaryDirectory(path);
  }
}

async function committedBackup(adapter) {
  return executeBackup({
    config: backupConfig(),
    adapter,
    clock: () => new Date(AT),
    createId: () => BACKUP_ID,
  });
}

test("cleanup wrapper names the primary failure instead of swallowing it", async () => {
  const adapter = new DrillFailureAdapter();
  const backup = await committedBackup(adapter);
  adapter.options.diskFullOnCiphertext = true;
  adapter.options.cleanupBlocked = true;

  const error = await executeRestore({
    config: restoreConfig(),
    adapter,
    manifestKey: backup.manifestKey,
    clock: () => new Date(AT),
    createId: () => DRILL_ID,
  }).then(
    () => null,
    (value) => value,
  );

  assert.ok(error, "o restore precisa falhar");
  // O codigo lancado continua sendo o do wrapper (contrato antigo preservado)
  assert.equal(error.code, "OPERATION_CLEANUP_INCOMPLETE");
  const failure = describeFailure(error);
  // ...mas agora o fato primario tem nome proprio na saida.
  assert.equal(failure.primaryCode, "CIPHERTEXT_DOWNLOAD_FAILED");
  assert.deepEqual(
    [...failure.causes],
    [
      "CIPHERTEXT_DOWNLOAD_FAILED",
      "COMMAND_FAILED",
      "DISK_FULL",
      "TEMP_CLEANUP_FAILED",
      "ENOTEMPTY",
    ],
  );
});

test("the failure log and the alert carry the primary code and the cause chain", async () => {
  const adapter = new DrillFailureAdapter();
  const backup = await committedBackup(adapter);
  adapter.options.diskFullOnCiphertext = true;
  adapter.options.cleanupBlocked = true;

  await assert.rejects(
    executeRestore({
      config: restoreConfig(),
      adapter,
      manifestKey: backup.manifestKey,
      clock: () => new Date(AT),
      createId: () => DRILL_ID,
    }),
    { code: "OPERATION_CLEANUP_INCOMPLETE" },
  );

  const failed = adapter.events.find(
    (value) => value.event === "restore_failed",
  );
  assert.ok(failed, "o evento restore_failed precisa existir");
  assert.equal(failed.code, "OPERATION_CLEANUP_INCOMPLETE");
  assert.equal(failed.primaryCode, "CIPHERTEXT_DOWNLOAD_FAILED");
  assert.ok(failed.causes.includes("DISK_FULL"));

  const alert = adapter.alerts.at(-1);
  assert.equal(alert.code, "OPERATION_CLEANUP_INCOMPLETE");
  assert.equal(alert.primaryCode, "CIPHERTEXT_DOWNLOAD_FAILED");
  assert.ok(alert.causes.includes("DISK_FULL"));

  // A protecao antiga continua de pe: nada de mensagem, stack ou segredo.
  const serialized = JSON.stringify({
    events: adapter.events,
    alerts: adapter.alerts,
  });
  for (const secret of SECRETS) {
    assert.equal(serialized.includes(secret), false, secret);
  }
  assert.equal(serialized.includes("ENOTEMPTY: rmdir"), false);
});

test("an unclassified link becomes a token, never the message that carries it", () => {
  const raw = new Error(`falha com ${SECRETS[1]}`);
  const failure = describeFailure(
    new BackupError("STEP_FAILED", "passo falhou.", { cause: raw }),
  );
  assert.equal(failure.code, "STEP_FAILED");
  assert.equal(failure.primaryCode, "STEP_FAILED");
  assert.deepEqual([...failure.causes], ["UNCLASSIFIED_ERROR"]);
  assert.equal(JSON.stringify(failure).includes("SENHA_CENOGRAFICA"), false);
});

test("a lowercase or oversized code is refused as a token", () => {
  const shaped = Object.assign(new Error("x"), {
    code: ["postgresql://user", "PW_FALSO"].join(":") + "@h/db",
  });
  const long = Object.assign(new Error("x"), { code: `A${"B".repeat(80)}` });
  assert.deepEqual(
    [
      ...describeFailure(new BackupError("A_FAILED", "m", { cause: shaped }))
        .causes,
    ],
    ["UNCLASSIFIED_ERROR"],
  );
  assert.deepEqual(
    [
      ...describeFailure(new BackupError("A_FAILED", "m", { cause: long }))
        .causes,
    ],
    ["UNCLASSIFIED_ERROR"],
  );
});

test("a cyclic cause chain terminates and a deep one is capped", () => {
  const cyclic = new BackupError("A_FAILED", "m");
  cyclic.cause = cyclic;
  assert.deepEqual([...describeFailure(cyclic).causes], []);

  let deep = new BackupError("LEVEL_40", "m");
  for (let level = 39; level >= 1; level -= 1) {
    deep = new BackupError(`LEVEL_${level}`, "m", { cause: deep });
  }
  const failure = describeFailure(deep);
  assert.equal(failure.code, "LEVEL_1");
  assert.equal(failure.causes.length, 12);
  assert.equal(failure.causes[0], "LEVEL_2");
});

test("a non BackupError input is still described with a safe code", () => {
  const failure = describeFailure(
    Object.assign(new Error(SECRETS[1]), { code: "ENOSPC" }),
  );
  assert.equal(failure.code, "BACKUP_FAILED");
  assert.deepEqual([...failure.causes], ["ENOSPC"]);
  assert.equal(JSON.stringify(failure).includes("SENHA_CENOGRAFICA"), false);
});

test("the CLI prints code, primaryCode and causes without message or stack", () => {
  const cli = fileURLToPath(new URL("../src/cli.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [cli, "backup"], {
    encoding: "utf8",
    env: {},
  });
  assert.equal(result.status, 1);
  const failure = JSON.parse(result.stderr.trim());
  assert.equal(failure.event, "db_backup_cli_failed");
  assert.equal(failure.code, "CONFIG_REQUIRED");
  assert.equal(failure.primaryCode, "CONFIG_REQUIRED");
  assert.deepEqual(failure.causes, []);
  assert.equal("message" in failure, false);
  assert.equal("stack" in failure, false);
});

test("child stderr is classified into a closed enum, never echoed", () => {
  const cases = [
    ["pg_dump: error: write error: No space left on device", "DISK_FULL"],
    [
      `An error occurred (InvalidAccessKeyId) using ${SECRETS[0]}`,
      "CREDENTIALS_REJECTED",
    ],
    [
      "An error occurred (AccessDenied) when calling PutObject",
      "PERMISSION_DENIED",
    ],
    [
      "An error occurred (NoSuchKey) when calling GetObject",
      "OBJECT_NOT_FOUND",
    ],
    [
      `psql: could not translate host name "${SECRETS[2]}" to address`,
      "HOST_UNRESOLVED",
    ],
    [
      "psql: error: connection to server failed: Connection refused",
      "CONNECTION_REFUSED",
    ],
    ["age: error: out of memory", "OUT_OF_MEMORY"],
  ];
  for (const [stderr, expected] of cases) {
    const code = classifyChildStderr(stderr);
    assert.equal(code, expected, stderr);
    assert.ok(CHILD_FAILURE_CODES.includes(code));
  }
  assert.equal(classifyChildStderr("mensagem que ninguem classificou"), null);
  assert.equal(classifyChildStderr(""), null);
  assert.equal(classifyChildStderr(undefined), null);
});

test("a real failing child yields the classified cause and leaks no stderr", async () => {
  const script =
    "process.stderr.write('aws: fatal error using AKIAIOSFODNN7EXAMPLE\\n');" +
    "process.stderr.write('write error: No space left on device\\n');" +
    "process.exit(1);";
  const error = await runChildProcess(process.execPath, ["-e", script], {
    environment: { ...process.env },
  }).then(
    () => null,
    (value) => value,
  );

  assert.ok(error, "o processo filho precisa reprovar");
  const failure = describeFailure(error);
  assert.equal(failure.code, "COMMAND_FAILED");
  assert.deepEqual([...failure.causes], ["DISK_FULL"]);
  const serialized = `${JSON.stringify(failure)} ${error.message} ${error.cause?.message ?? ""}`;
  assert.equal(serialized.includes("AKIAIOSFODNN7EXAMPLE"), false);
  assert.equal(serialized.includes("No space left"), false);
});

test("a child that succeeds is unaffected by the classifier", async () => {
  const result = await runChildProcess(
    process.execPath,
    [
      "-e",
      "process.stderr.write('aviso ruidoso\\n'); process.stdout.write('ok');",
    ],
    { environment: { ...process.env } },
  );
  assert.equal(result.code, 0);
  assert.equal(result.stdout, "ok");
});
