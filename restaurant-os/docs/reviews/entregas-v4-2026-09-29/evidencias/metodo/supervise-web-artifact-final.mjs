import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, openSync, closeSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const output = process.argv[2];
if (!output || !/^docs\/reviews\/entregas-v4-2026-09-29\/evidencias\/testes\/gate-web-[a-z0-9-]+$/.test(output))
  throw new Error('Expected an explicit local evidence directory');
const directory = resolve(output);
if (existsSync(directory)) throw new Error('Refusing to overwrite a previous gate attempt');
mkdirSync(directory, { recursive: true });
const statePath = resolve(directory, 'supervisor.json');
const exitPath = resolve(directory, 'exit.json');
const state = {
  supervisorPid: process.pid,
  startedAt: new Date().toISOString(),
  command: 'node .tmp/run-gate-web-artifact-final.mjs --run',
  output,
  status: 'starting',
};
const save = () => writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n');
save();
const stdout = openSync(resolve(directory, 'supervisor.stdout.log'), 'a');
const stderr = openSync(resolve(directory, 'supervisor.stderr.log'), 'a');
const child = spawn(process.execPath, [
  '.tmp/run-gate-web-artifact-final.mjs', '--run', `--out=${output}`,
], { cwd: process.cwd(), env: process.env, windowsHide: true, stdio: ['ignore', stdout, stderr] });
state.runnerPid = child.pid;
state.status = 'running';
save();
const heartbeat = setInterval(() => {
  state.lastHeartbeat = new Date().toISOString();
  save();
}, 5000);
child.once('error', () => {
  state.spawnFailed = true;
});
child.once('close', (code, signal) => {
  clearInterval(heartbeat);
  closeSync(stdout);
  closeSync(stderr);
  Object.assign(state, {
    status: code === 0 ? 'finished' : 'failed',
    exitCode: code,
    signal,
    finishedAt: new Date().toISOString(),
  });
  save();
  writeFileSync(exitPath, JSON.stringify(state, null, 2) + '\n');
  process.exitCode = code === 0 ? 0 : 1;
});
