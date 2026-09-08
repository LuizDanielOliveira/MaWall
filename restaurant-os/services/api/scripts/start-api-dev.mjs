import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import { createDevConsole } from './dev-console.mjs';
import { createDevLogArchive } from './dev-log-archive.mjs';

const apiDirectory = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);

/** Only the local watch command changes presentation; the API logger is intact. */
export async function runApiDev({
  args = [],
  environment = process.env,
  directory = apiDirectory,
  cliPath = require.resolve('@nestjs/cli/bin/nest.js'),
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  // Read .env only to choose presentation. The API still loads it itself;
  // injecting these values into the child would override Node's --env-file.
  const presentationEnvironment = { ...environment };
  loadDotenv({
    path: join(directory, '.env'),
    processEnv: presentationEnvironment,
    override: false,
    quiet: true,
  });
  const compact =
    (presentationEnvironment.NODE_ENV ?? 'development') === 'development' &&
    !args.some(
      (arg) => arg === '--env-file' || arg.startsWith('--env-file='),
    ) &&
    !args.includes('--full-logs');
  const write = (line, channel) =>
    (channel === 'stderr' ? stderr : stdout).write(`${line}\n`);
  const archive = compact
    ? createDevLogArchive({
        directory: join(directory, '.cache'),
        onError: () =>
          write(
            '[Mawall] Nao foi possivel gravar o log local. Os detalhes voltarao ao terminal.',
            'stderr',
          ),
      })
    : null;
  const display = compact
    ? createDevConsole({ write, archive: (line) => archive.write(line) })
    : null;
  if (compact) {
    write(`[Mawall] Registros detalhados: ${archive.filePath}`, 'stdout');
    write(
      '[Mawall] Compilando e iniciando a API. Aguarde a mensagem "API iniciada".',
      'stdout',
    );
  }

  const child = spawn(
    process.execPath,
    [
      cliPath,
      'start',
      '--watch',
      ...(compact ? ['--preserveWatchOutput'] : []),
      ...args.filter((arg) => arg !== '--full-logs'),
    ],
    {
      cwd: directory,
      env: { ...environment },
      shell: false,
      // POSIX gets a process group so stopping the wrapper also stops the app
      // started by Nest. Windows shares the console's native Ctrl+C broadcast.
      detached: process.platform !== 'win32',
      stdio: compact ? ['inherit', 'pipe', 'pipe'] : 'inherit',
    },
  );
  const readers = compact
    ? [
        createInterface({ input: child.stdout, crlfDelay: Infinity }).on(
          'line',
          (line) => display.accept(line, 'stdout'),
        ),
        createInterface({ input: child.stderr, crlfDelay: Infinity }).on(
          'line',
          (line) => display.accept(line, 'stderr'),
        ),
      ]
    : [];

  return new Promise((done) => {
    let stoppedBy = null;
    let fallback;
    let spawnFailed = false;
    const stop = (signal) => {
      if (stoppedBy || !child.pid) return;
      stoppedBy = signal;
      if (process.platform !== 'win32') {
        try {
          process.kill(-child.pid, signal);
        } catch {
          child.kill(signal);
        }
      } else if (signal === 'SIGTERM') {
        // Windows has no POSIX SIGTERM broadcast. Kill the owned tree, rather
        // than leaving the API listening after its watch process disappears.
        killWindowsTree(child.pid);
      }
      // Ctrl+C normally closes Nest and its API. Bound cleanup if a compiler
      // or driver gets stuck; Nest retains its own watch shutdown behavior.
      fallback = setTimeout(() => {
        if (process.platform === 'win32') killWindowsTree(child.pid);
        else {
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            // The group already exited.
          }
        }
      }, 30_000);
      fallback.unref();
    };
    const onInterrupt = () => stop('SIGINT');
    const onTerminate = () => stop('SIGTERM');
    process.on('SIGINT', onInterrupt);
    process.on('SIGTERM', onTerminate);
    child.once('error', () => {
      spawnFailed = true;
      write('[Mawall] Falha ao iniciar o processo da API.', 'stderr');
    });
    child.once('close', (code, signal) => {
      clearTimeout(fallback);
      process.off('SIGINT', onInterrupt);
      process.off('SIGTERM', onTerminate);
      for (const reader of readers) reader.close();
      display?.flush();
      archive?.close();
      done(
        spawnFailed
          ? 1
          : stoppedBy === 'SIGINT' || signal === 'SIGINT'
            ? 130
            : stoppedBy === 'SIGTERM' || signal === 'SIGTERM'
              ? 143
              : (code ?? 1),
      );
    });
  });
}

function killWindowsTree(pid) {
  const cleanup = spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
    stdio: 'ignore',
    windowsHide: true,
    shell: false,
  });
  cleanup.on('error', () => {
    // A native Ctrl+C can already have closed the tree.
  });
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  runApiDev({ args: process.argv.slice(2) })
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      console.error(
        '[Mawall] Nao foi possivel iniciar o watch da API. Confira as dependencias locais.',
      );
      process.exitCode = 1;
    });
}
