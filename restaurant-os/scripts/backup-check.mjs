#!/usr/bin/env node
/**
 * `pnpm backup:check (--manifest <chave> | --latest <classe>) [--deep]` —
 * a conferencia BARATA de um backup, sem banco e sem restore.
 *
 * Wrapper fino sobre `services/db-backup/src/cli.mjs verify`: valida
 * argumentos e a presenca das variaveis da sessao (apenas NOMES; valor nunca e
 * impresso) e delega. A prova cara — restaurar num banco descartavel e
 * reconciliar migration, sentinelas e fingerprint financeira — continua sendo
 * `pnpm backup:verify`. Sem credenciais/ambiente: erro claro apontando
 * docs/runbooks/backup-r2.md.
 */

import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

import {
  BACKUP_CLI,
  BackupWrapperError,
  planBackupCheck,
} from "./lib/backup-wrappers.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

let plan;
try {
  plan = planBackupCheck(process.argv.slice(2), process.env);
} catch (error) {
  if (error instanceof BackupWrapperError) {
    console.error(`[backup:check] ERRO: ${error.message}`);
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
  console.error(`[backup:check] ERRO ao iniciar o CLI: ${error.code ?? error}`);
  process.exit(1);
});
child.once("exit", (code) => {
  process.exit(code ?? 1);
});
