#!/usr/bin/env node
/**
 * `pnpm backup:run [--env production|staging]` — wrapper fino do backup real.
 *
 * Valida argumentos e a presenca das variaveis exigidas (apenas nomes; valor
 * nunca e impresso) e delega para `services/db-backup/src/cli.mjs backup`.
 * Sem credenciais/ambiente: erro claro apontando docs/runbooks/backup-r2.md.
 */

import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

import {
  BACKUP_CLI,
  BackupWrapperError,
  planBackupRun,
} from "./lib/backup-wrappers.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

let plan;
try {
  plan = planBackupRun(process.argv.slice(2), process.env);
} catch (error) {
  if (error instanceof BackupWrapperError) {
    console.error(`[backup:run] ERRO: ${error.message}`);
    process.exit(2);
  }
  throw error;
}

const child = spawn(
  process.execPath,
  [resolve(projectRoot, BACKUP_CLI), ...plan.cliArgs],
  {
    cwd: projectRoot,
    stdio: "inherit",
    env: { ...process.env, ...plan.envOverride },
  },
);
child.once("error", (error) => {
  console.error(`[backup:run] ERRO ao iniciar o CLI: ${error.code ?? error}`);
  process.exit(1);
});
child.once("exit", (code) => {
  process.exit(code ?? 1);
});
