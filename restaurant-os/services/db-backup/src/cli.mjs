#!/usr/bin/env node

import { chmod, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  readBackupConfig,
  readRestoreConfig,
  readWatchdogConfig,
} from "./config.mjs";
import { executeBackup, executeRestore, executeWatchdog } from "./core.mjs";
import { asBackupError, BackupError } from "./errors.mjs";
import { createProcessAdapter } from "./process-adapter.mjs";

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
  const safe = asBackupError(error);
  process.stderr.write(
    `${JSON.stringify({
      timestamp: new Date().toISOString(),
      level: "error",
      event: "db_backup_cli_failed",
      code: safe.code,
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
    `  node services/db-backup/src/cli.mjs restore --manifest <key> --report <path>\n`,
  );
  process.stdout.write(`  node services/db-backup/src/cli.mjs watchdog\n`);
}
