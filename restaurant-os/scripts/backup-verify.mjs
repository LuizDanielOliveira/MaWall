#!/usr/bin/env node
/**
 * `pnpm backup:verify --manifest <id> [--report <path>]` — verificacao real.
 *
 * Verificar um backup E restaura-lo num banco descartavel e reconciliar
 * migrations, sentinelas e fingerprint financeira: o comando `restore` do CLI
 * services/db-backup/src/cli.mjs, que so grava VERIFIED depois disso. Este
 * wrapper valida a chave do manifest e o ambiente da sessao (apenas nomes de
 * variaveis; valor nunca e impresso) e delega. Sem credenciais/ambiente: erro
 * claro apontando docs/runbooks/backup-r2.md.
 */

import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

import {
  BACKUP_CLI,
  BackupWrapperError,
  planBackupVerify,
} from "./lib/backup-wrappers.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

let plan;
try {
  plan = planBackupVerify(process.argv.slice(2), process.env);
} catch (error) {
  if (error instanceof BackupWrapperError) {
    console.error(`[backup:verify] ERRO: ${error.message}`);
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
  console.error(
    `[backup:verify] ERRO ao iniciar o CLI: ${error.code ?? error}`,
  );
  process.exit(1);
});
child.once("exit", (code) => {
  process.exit(code ?? 1);
});
