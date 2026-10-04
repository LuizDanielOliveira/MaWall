'use strict';
// Gancho carregado ANTES de qualquer coisa do MaWall (NODE_OPTIONS=--require e, de novo, na
// primeira linha da bancada). Com um ouvinte de 'uncaughtException' registrado, o manipulador
// padrão do Electron (lib/browser/init.ts) vê mais de um ouvinte e NÃO abre a caixa nativa
// "A JavaScript error occurred in the main process": nada aparece na tela do dono.
// Cada exceção vai inteira (pilha completa) para SAIR_LOG; o processo sai com 99 logo depois
// (1,5 s para juntar as exceções seguintes do mesmo encerramento), ou antes, no will-quit.
if (!globalThis.__sairHook) {
  const fs = require('node:fs');
  const T0 = Date.now();
  const LOG = process.env.SAIR_LOG || null;
  const state = { errors: 0, exitTimer: null, phase: 'boot' };
  const write = (entry) => {
    if (!LOG) return;
    try { fs.appendFileSync(LOG, `${JSON.stringify({ t: Date.now() - T0, phase: state.phase, ...entry })}\n`); } catch { /* sem disco */ }
  };
  const exitSoon = () => {
    if (state.exitTimer) return;
    state.exitTimer = setTimeout(() => {
      write({ kind: 'exit-99' });
      try { require('electron').app.exit(99); } catch { process.exit(99); }
    }, 1500);
  };
  const record = (kind) => (error) => {
    state.errors++;
    const stack = error && error.stack ? String(error.stack) : String(error);
    write({ kind, name: error?.name ?? null, message: error?.message ?? String(error), stack });
    exitSoon();
  };
  const listeners = { uncaughtException: record('uncaughtException'), unhandledRejection: record('unhandledRejection') };
  process.on('uncaughtException', listeners.uncaughtException);
  process.on('unhandledRejection', listeners.unhandledRejection);
  process.on('exit', (code) => { write({ kind: 'process-exit', code, errors: state.errors }); if (state.errors) process.exitCode = 99; });
  globalThis.__sairHook = { write, state, T0, listeners };
}
