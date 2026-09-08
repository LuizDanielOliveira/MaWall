import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const launcher = new URL('./start-api-dev.mjs', import.meta.url).href;
const completed = JSON.stringify({
  level: 'info',
  event: 'background_job_completed',
  context: 'BackgroundJobsService',
  job: 'integration.sync',
  attempts: 1,
  executed: true,
});
const failure = JSON.stringify({
  level: 'error',
  event: 'background_job_failed',
});

function fixture(t, source) {
  const directory = mkdtempSync(join(tmpdir(), 'mawall dev console '));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  writeFileSync(join(directory, 'cli.mjs'), source);
  writeFileSync(
    join(directory, 'run.mjs'),
    `import { runApiDev } from ${JSON.stringify(launcher)};
     process.exitCode = await runApiDev({
       directory: process.argv[2],
       cliPath: process.argv[2] + '/cli.mjs',
       args: process.argv.slice(3),
     });`,
  );
  return directory;
}

function run(directory, args = [], environment = {}) {
  return spawnSync(
    process.execPath,
    [join(directory, 'run.mjs'), directory, ...args],
    {
      cwd: directory,
      encoding: 'utf8',
      timeout: 10_000,
      env: { ...process.env, NODE_ENV: 'development', ...environment },
    },
  );
}

test('real child: keeps compilation/errors visible, archives split chunks and flushes on exit', (t) => {
  const directory = fixture(
    t,
    `
    console.log('Starting compilation in watch mode...');
    const line = ${JSON.stringify(completed)};
    process.stdout.write(line.slice(0, 20));
    process.stdout.write(line.slice(20) + '\\r\\n');
    process.stderr.write(${JSON.stringify(failure)} + '\\n');
    console.log(JSON.stringify({level:'info',event:'api.ready',port:3333}));
    process.stdout.write(line);
    process.exitCode = 7;
  `,
  );
  const result = run(directory);
  assert.equal(result.error, undefined);
  assert.equal(result.status, 7, result.stderr);
  assert.match(result.stdout, /Starting compilation in watch mode/);
  assert.match(result.stdout, /API iniciada em http:\/\/localhost:3333\/api/);
  assert.match(result.stdout, /2 jobs concluídos/);
  assert.ok(!result.stdout.includes(completed));
  assert.equal(result.stderr, failure + '\n');
  const records = readFileSync(join(directory, '.cache/api-dev.log'), 'utf8')
    .trim()
    .split('\n');
  assert.equal(records.length, 3);
  assert.equal(records[0], completed);
  assert.equal(records[2], completed);
});

test('full mode and non-development environments retain the original stream without an archive', (t) => {
  for (const [args, env] of [
    [['--full-logs'], {}],
    [['--env-file=.env.production'], {}],
    [[], { NODE_ENV: 'production' }],
    [[], { NODE_ENV: 'test' }],
  ]) {
    const directory = fixture(
      t,
      `process.stdout.write(${JSON.stringify(completed)});`,
    );
    writeFileSync(join(directory, '.env.production'), '');
    const result = run(directory, args, env);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, completed);
    assert.equal(existsSync(join(directory, '.cache')), false);
  }
});

test('respects the same .env precedence as the API and passes compiler arguments without shell parsing', (t) => {
  const directory = fixture(
    t,
    `console.log(JSON.stringify(process.argv.slice(2)));`,
  );
  writeFileSync(join(directory, '.env'), 'NODE_ENV=production\n');
  const result = run(directory, ['--path', 'a path with spaces'], {
    NODE_ENV: undefined,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [
    'start',
    '--watch',
    '--path',
    'a path with spaces',
  ]);
  const overridden = run(directory);
  assert.match(overridden.stdout, /--preserveWatchOutput/);
});

test('unwritable archive falls back to the original log and reports the failure once', (t) => {
  const directory = fixture(
    t,
    `console.log(${JSON.stringify(completed)}); console.log(${JSON.stringify(completed)});`,
  );
  writeFileSync(join(directory, '.cache'), 'directory blocked');
  const result = run(directory);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.split(completed).length - 1, 2);
  assert.equal(result.stderr.split('Nao foi possivel gravar').length - 1, 1);
});

test(
  'POSIX stop reaches the real child tree and waits for its output to drain',
  {
    skip: process.platform === 'win32',
    timeout: 10_000,
  },
  async (t) => {
    const directory = fixture(
      t,
      `
    import { spawn } from 'node:child_process';
    import { writeFileSync } from 'node:fs';
    writeFileSync('watch.pid', String(process.pid));
    process.on('SIGTERM', () => {});
    const app = spawn(process.execPath, ['app.mjs'], {stdio:'inherit'});
    app.on('close', () => process.exit(0));
  `,
    );
    writeFileSync(
      join(directory, 'app.mjs'),
      `
    import { writeFileSync } from 'node:fs';
    process.on('SIGTERM', () => {
      writeFileSync('app-closed', 'yes');
      console.log('application drained');
      process.exit(0);
    });
    console.log('fixture ready');
    setInterval(() => {}, 1000);
  `,
    );
    const child = spawn(
      process.execPath,
      [join(directory, 'run.mjs'), directory],
      {
        env: { ...process.env, NODE_ENV: 'development' },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    t.after(() => {
      child.kill('SIGKILL');
      const pidFile = join(directory, 'watch.pid');
      if (existsSync(pidFile)) {
        try {
          process.kill(-Number(readFileSync(pidFile, 'utf8')), 'SIGKILL');
        } catch {
          /* already gone */
        }
      }
    });
    let output = '';
    const closed = once(child, 'close');
    child.stdout.on('data', (chunk) => {
      output += chunk;
      if (output.includes('fixture ready')) child.kill('SIGTERM');
    });
    const [code] = await closed;
    assert.equal(code, 143);
    assert.equal(readFileSync(join(directory, 'app-closed'), 'utf8'), 'yes');
    assert.match(output, /application drained/);
  },
);
