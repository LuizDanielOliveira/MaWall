#!/usr/bin/env node

import { chmod, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  readBackupConfig,
  readRestoreConfig,
  readVerifyConfig,
  readWatchdogConfig,
} from "./config.mjs";
import {
  executeBackup,
  executeRestore,
  executeVerify,
  executeWatchdog,
} from "./core.mjs";
import { BackupError, describeFailure } from "./errors.mjs";
import { createProcessAdapter } from "./process-adapter.mjs";
import { parseVerifyOptions } from "./verify-options.mjs";

process.umask(0o077);

const command = process.argv[2] ?? "backup";
const adapter = createProcessAdapter();

try {
  if (command === "backup") {
    const result = await executeBackup({
      config: readBackupConfig(process.env),
      adapter,
    });
    printResult(result);
  } else if (command === "restore") {
    const manifestKey = argument("--manifest");
    if (!manifestKey) {
      throw new BackupError(
        "MANIFEST_ARGUMENT_REQUIRED",
        "restore exige --manifest <chave>.manifest.json.",
      );
    }
    const report = await executeRestore({
      config: readRestoreConfig(process.env),
      adapter,
      manifestKey,
    });
    const reportPath = argument("--report");
    if (reportPath) await writeRestrictedReport(reportPath, report);
    printResult(report);
  } else if (command === "verify") {
    // Os argumentos sao lidos ANTES da configuracao: um `--deep` digitado
    // errado precisa reprovar como argumento desconhecido, nunca virar uma
    // verificacao rasa que o operador anota como profunda.
    const options = parseVerifyOptions(process.argv.slice(3));
    const report = await executeVerify({
      config: readVerifyConfig(process.env),
      adapter,
      manifestKey: options.manifestKey,
      retentionClass: options.retentionClass,
      deep: options.deep,
      maxAgeHours: options.maxAgeHours,
    });
    if (options.reportPath) {
      await writeRestrictedReport(options.reportPath, report);
    }
    printResult(report);
  } else if (command === "watchdog") {
    const result = await executeWatchdog({
      config: readWatchdogConfig(process.env),
      adapter,
    });
    printResult(result);
  } else if (command === "--help" || command === "-h" || command === "help") {
    printHelp();
  } else {
    throw new BackupError("COMMAND_INVALID", "Comando invalido. Use --help.");
  }
} catch (error) {
  // O CLI imprimia apenas `code`. Quando um wrapper como
  // OPERATION_CLEANUP_INCOMPLETE embrulhava a falha real, o operador recebia a
  // consequencia e precisava de um harness importando core.mjs para achar o
  // fato. Agora saem tambem o codigo primario e a cadeia de causas — codigos,
  // nunca mensagem/stack/stderr de filho, que podem conter credencial.
  const failure = describeFailure(error);
  process.stderr.write(
    `${JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "error",
      event: "db_backup_cli_failed",
      code: failure.code,
      primaryCode: failure.primaryCode,
      causes: [...failure.causes],
    })}\n`,
  );
  process.exitCode = 1;
}

function argument(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : null;
}

async function writeRestrictedReport(path, value) {
  const absolute = resolve(path);
  await writeFile(absolute, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
    flag: "wx",
  });
  await chmod(absolute, 0o600);
}

function printResult(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function printHelp() {
  process.stdout.write(`MaWall PostgreSQL -> R2 backup\n\n`);
  process.stdout.write(`Uso:\n`);
  process.stdout.write(`  node services/db-backup/src/cli.mjs backup\n`);
  process.stdout.write(
    `  node services/db-backup/src/cli.mjs verify (--manifest <key> | --latest <daily|weekly|monthly>)\n`,
  );
  process.stdout.write(
    `                                          [--deep] [--max-age-hours <n>] [--report <path>]\n`,
  );
  process.stdout.write(
    `  node services/db-backup/src/cli.mjs restore --manifest <key> --report <path>\n`,
  );
  process.stdout.write(`  node services/db-backup/src/cli.mjs watchdog\n\n`);
  process.stdout.write(
    `verify confere manifest + objeto no R2 sem banco (raso) e, com --deep, decifra\n`,
  );
  process.stdout.write(
    `e confere o sha do dump claro + pg_restore --list, ainda sem banco. Restaurar de\n`,
  );
  process.stdout.write(
    `verdade e reconciliar dados continua sendo o comando restore.\n`,
  );
}
