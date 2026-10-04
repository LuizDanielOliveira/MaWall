'use strict';

// Último recurso da SAÍDA do MaWall. Uma exceção não tratada no processo principal faz o Electron
// abrir a caixa nativa "A JavaScript error occurred in the main process", que segura o processo e
// fica na tela depois que a janela já fechou. Foi o que o dono viu ao sair no Windows 0.1.0-beta.3
// e no Mac 0.1.0-beta.4 (causa e prova: auditoria/desktop-mac-20261004-desempenho/erro-ao-sair.md).
//
// Na operação normal nada muda: basta existir um ouvinte de 'uncaughtException' para o Electron
// deixar de mostrar a caixa, e um erro no meio do expediente tem de continuar aparecendo. Por isso
// os ouvintes só entram com a saída já decidida (arm). Daí em diante o erro vai inteiro para o
// arquivo de log e o encerramento segue até o fim, sem caixa e sem segurar o processo.

const fs = require('node:fs');
const path = require('node:path');

const QUIT_LOG_FILE = 'mawall-saida.log';
// O log nunca cresce sem limite: passou disso, recomeça.
const MAX_QUIT_LOG_BYTES = 256 * 1024;

function stackOf(error) {
  if (error && typeof error.stack === 'string') return error.stack;
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  try { return `Valor não-Error: ${JSON.stringify(error)}`; } catch { return `Valor não-Error: ${String(error)}`; }
}

/**
 * `target` é o process do Electron; `logFile()` devolve o caminho do log (lido só na hora do
 * erro, quando o app já está pronto). Escrever nunca lança: sem disco, a saída segue sem caixa.
 */
function createQuitErrorGuard({ target = process, logFile, fileSystem = fs, now = () => new Date(),
  details = () => '' }) {
  let armed = false;
  const record = (kind) => (error) => {
    // Sem a versão o erro ainda vale: o cabeçalho só perde o complemento.
    let extra = '';
    try { extra = details(); } catch { extra = ''; }
    try {
      const file = logFile();
      const header = [now().toISOString(), kind, extra].filter(Boolean).join(' ');
      const entry = `${header}\n${stackOf(error)}\n\n`;
      fileSystem.mkdirSync(path.dirname(file), { recursive: true });
      let size = 0;
      try { size = fileSystem.statSync(file).size; } catch { size = 0; }
      if (size + Buffer.byteLength(entry, 'utf8') > MAX_QUIT_LOG_BYTES) fileSystem.writeFileSync(file, entry, 'utf8');
      else fileSystem.appendFileSync(file, entry, 'utf8');
    } catch { /* Sem log: a saída continua sem a caixa mesmo assim. */ }
  };
  return {
    /** Chamado quando a saída está decidida. Uma vez só; não há volta (o MaWall está saindo). */
    arm() {
      if (armed) return;
      armed = true;
      target.on('uncaughtException', record('uncaughtException'));
      target.on('unhandledRejection', record('unhandledRejection'));
    },
    isArmed: () => armed,
  };
}

module.exports = { QUIT_LOG_FILE, MAX_QUIT_LOG_BYTES, createQuitErrorGuard };
