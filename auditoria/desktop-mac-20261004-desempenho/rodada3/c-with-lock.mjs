#!/usr/bin/env node
/*
 * RODADA 3, AGENTE C — roda um comando de navegador SEGURANDO a trava
 * compartilhada (r3-browser.lock): espera enquanto ela tiver menos de 25 min,
 * escreve rotulo e hora, roda, e solta no fim (mesmo com erro).
 * Uso: node c-with-lock.mjs "<rotulo>" <comando> [args...]
 */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";

const LOCK =
  "C:/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad/r3-browser.lock";
const [label, command, ...args] = process.argv.slice(2);
for (;;) {
  if (!existsSync(LOCK)) break;
  const age = Date.now() - statSync(LOCK).mtimeMs;
  if (age > 25 * 60_000) break;
  await new Promise((ok) => setTimeout(ok, 3_000));
}
writeFileSync(LOCK, `agente C: ${label} @ ${new Date().toISOString()}\n`);
const drop = () => {
  try {
    if (existsSync(LOCK) && readFileSync(LOCK, "utf8").startsWith("agente C:")) rmSync(LOCK);
  } catch {}
};
process.on("SIGINT", () => {
  drop();
  process.exit(130);
});
const child = spawn(command, args, { stdio: "inherit", shell: false });
child.on("exit", (code) => {
  drop();
  process.exit(code ?? 1);
});
