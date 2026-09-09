import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const flags = process.argv.slice(2).filter((flag) => flag !== '--');
// A host/port-targeted invocation serves the isolated frontend showroom.
// Plain `pnpm dev` retains the complete workspace bootstrap and Turbo flow.
const targetedPreview = flags.includes('--host') && flags.includes('--port');
const child = targetedPreview
  ? spawn(process.execPath, [fileURLToPath(new URL('../apps/web/node_modules/vite/bin/vite.js', import.meta.url)), '--config', 'vite.studio.config.ts', ...flags], { cwd: `${root}apps/web`, stdio: 'inherit' })
  : spawn('pnpm', ['run', 'dev:workspace', ...flags], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
child.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
child.on('exit', (code) => { process.exitCode = code ?? 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
