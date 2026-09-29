import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, openSync, closeSync, existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

const output = 'docs/reviews/entregas-v4-2026-09-29/evidencias/portal-final-comparison';
const root = process.cwd();
const finalDist = process.argv.find(value => value.startsWith('--dist='))?.slice(7) ?? '.tmp/portal-v4-final-3ds-fixed-dist';
if (!/^\.tmp\/portal-v4-final(?:-[a-z0-9]+)*-dist$/.test(finalDist)) throw new Error('Unexpected final artifact path');
const stages = [
  { name: 'commands-before', args: ['scripts/bench-courier-v4.mjs', '--runs=6', '--latencies=0,800,3000', '--legacy', '--api-prefix=/public/v1', '--dist=.tmp/portal-v4-baseline-dist'] },
  { name: 'commands-after', args: ['scripts/bench-courier-v4.mjs', '--runs=6', '--latencies=0,800,3000', `--dist=${finalDist}`] },
  { name: 'first-surfaces', args: ['.tmp/bench-portal-first-surfaces.mjs', '--runs=5', '--warmup=1', '--latencies=0,800,3000', `--dist=${finalDist}`] },
];
const plan = {
  method: 'Predeclared warmup exclusion, before any final samples are collected',
  commandAccounting: 'The unchanged command runner records six runs per latency. Run1 is the excluded warmup, runs2..6 are the five measured runs. All raw records remain available, including warmups; no exclusion depends on the result.',
  surfaceAccounting: 'One excluded warmup and five measured runs per surface/latency, recorded separately by the surface runner.',
  limits: [
    'Run only after the central soak, database tests and other browser/build processes owned by this work have finished.',
    'No trace, CPU throttle or settings change. Preserve installed host security software.',
    'DOM feedback and rAF/MessageChannel proxy are not paint. Event Timing absent entries remain null; never convert them to zero.',
    'The original command benchmark uses the emitted click entry to find its interaction. Missing click means missing attribution, even if another native event was emitted.',
    'First opening of Navegar/Problema/Ajuda uses a fresh browser context and disabled HTTP cache, but not a cold OS/browser/JIT.',
    'The unchanged command runner opens a new tab per run in the same browser context with normal HTTP cache. Its warmup policy is identical before/after; it is not a cold-start benchmark.',
  ],
  stages: stages.map((stage) => ({ ...stage, args: [...stage.args, `--out=${output}/${stage.name}`] })),
};
if (!process.argv.includes('--run')) { console.log(JSON.stringify(plan, null, 2)); process.exit(0); }
if (process.version !== 'v22.23.2') throw new Error('Unexpected Node toolchain');
if (existsSync(output)) throw new Error('Refusing to overwrite a previous comparison');
for (const dist of ['.tmp/portal-v4-baseline-dist', finalDist])
  if (!existsSync(resolve(dist, 'courier.html'))) throw new Error(`Missing pinned artifact: ${dist}`);
mkdirSync(output, { recursive: true });
const state = {
  ...plan, startedAt: new Date().toISOString(), supervisorPid: process.pid,
  head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  methodSha256: createHash('sha256').update(readFileSync(import.meta.filename)).digest('hex'),
  status: 'running', results: [],
};
const save = () => writeFileSync(resolve(output, 'supervisor.json'), JSON.stringify(state, null, 2) + '\n');
save();
let child;
try {
  for (const stage of plan.stages) {
    const stdout = openSync(resolve(output, `${stage.name}.stdout.log`), 'a');
    const stderr = openSync(resolve(output, `${stage.name}.stderr.log`), 'a');
    const result = { name: stage.name, startedAt: new Date().toISOString() };
    state.activeStage = stage.name;
    state.results.push(result);
    child = spawn(process.execPath, stage.args, { cwd: root, env: process.env, windowsHide: true, stdio: ['ignore', stdout, stderr] });
    result.pid = child.pid;
    save();
    const heartbeat = setInterval(() => { state.lastHeartbeat = new Date().toISOString(); save(); }, 5000);
    const deadline = setTimeout(() => {
      result.timedOut = true;
      if (child.exitCode === null && child.signalCode === null && child.pid)
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    }, 20 * 60_000);
    const finish = await new Promise((done) => {
      child.once('error', (error) => done({ error: error.code }));
      child.once('close', (exitCode, signal) => done({ exitCode, signal }));
    });
    clearTimeout(deadline); clearInterval(heartbeat); closeSync(stdout); closeSync(stderr);
    Object.assign(result, finish, { finishedAt: new Date().toISOString() });
    save();
    if (finish.exitCode !== 0) throw new Error(`Stage failed: ${stage.name}`);
  }
  state.status = 'completed';
} catch (error) {
  state.status = 'failed'; state.error = String(error.message); process.exitCode = 1;
} finally {
  state.finishedAt = new Date().toISOString(); delete state.activeStage; save();
  writeFileSync(resolve(output, 'exit.json'), JSON.stringify(state, null, 2) + '\n');
}
