import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ChildProcessInterruptedError,
  ChildProcessTimeoutError,
  databaseSuiteEnvironment,
  diagnosticJestArguments,
  executeDisposableDatabaseRun,
  installProcessSignalHandlers,
  parseDbSuiteOptions,
  runManagedChild,
} from './db-suite-runtime.mjs';

test('database subprocesses and their descendants parse UTC timestamps independently of the host timezone', () => {
  const originalTimezone = process.env.TZ;
  const inheritedEnvironment = { ...process.env, TZ: 'America/Sao_Paulo' };
  const timestampProbe = `
    console.log(JSON.stringify({
      timezone: process.env.TZ,
      offset: new Date('2026-09-27T20:00:00Z').getTimezoneOffset(),
      timestamp: require('pg').types.getTypeParser(1114)('2026-09-27 20:00:00').toISOString(),
    }));
  `;
  const run = (program, env) => {
    const child = spawnSync(process.execPath, ['-e', program], {
      cwd: fileURLToPath(new URL('../', import.meta.url)),
      env,
      encoding: 'utf8',
      timeout: 10_000,
      windowsHide: true,
    });
    assert.equal(child.error, undefined);
    assert.equal(child.status, 0, child.stderr);
    return JSON.parse(child.stdout);
  };

  assert.equal(
    run(timestampProbe, inheritedEnvironment).timestamp,
    '2026-09-27T23:00:00.000Z',
  );
  const utcEnvironment = databaseSuiteEnvironment(inheritedEnvironment);
  const expected = {
    timezone: 'UTC',
    offset: 0,
    timestamp: '2026-09-27T20:00:00.000Z',
  };
  assert.deepEqual(run(timestampProbe, utcEnvironment), expected);
  const descendantProbe = `
    const { spawnSync } = require('node:child_process');
    const child = spawnSync(process.execPath, ['-e', ${JSON.stringify(timestampProbe)}], {
      encoding: 'utf8', timeout: 10000, windowsHide: true,
    });
    if (child.error || child.status !== 0) throw new Error('descendant failed');
    process.stdout.write(child.stdout);
  `;
  assert.deepEqual(run(descendantProbe, utcEnvironment), expected);
  assert.equal(inheritedEnvironment.TZ, 'America/Sao_Paulo');
  assert.equal(process.env.TZ, originalTimezone);
});

test('certification mode preserves Jest arguments and never adds forceExit', () => {
  const options = parseDbSuiteOptions([
    '--runTestsByPath',
    'src/database/tenant-guard.integration.spec.ts',
  ]);

  assert.equal(options.diagnostic, false);
  assert.equal(options.timeoutMs, null);
  assert.deepEqual(options.jestArguments, [
    '--runTestsByPath',
    'src/database/tenant-guard.integration.spec.ts',
  ]);
  assert.throws(() => parseDbSuiteOptions(['--forceExit']), /diagnostic-only/);
});

test('diagnostic mode is explicit and owns timeout, reporter and forceExit', () => {
  const options = parseDbSuiteOptions([
    '--db-suite-diagnostic',
    '--db-suite-timeout-ms=1234',
    '--db-suite-output',
    'result.json',
    '--forceExit',
    '--detectOpenHandles',
    '--runTestsByPath',
    'one.spec.ts',
  ]);
  const args = diagnosticJestArguments('reporter.cjs', options.jestArguments);

  assert.equal(options.diagnostic, true);
  assert.equal(options.timeoutMs, 1234);
  assert.equal(options.outputPath, 'result.json');
  assert.equal(args.filter((argument) => argument === '--forceExit').length, 1);
  assert.equal(
    args.filter((argument) => argument === '--detectOpenHandles').length,
    1,
  );
  assert.ok(args.includes('--openHandlesTimeout=5000'));
  assert.ok(args.includes('--reporters=reporter.cjs'));
});

test('disposable database cleanup runs after a suite failure', async () => {
  const phases = [];
  let dropped = 0;

  await assert.rejects(
    executeDisposableDatabaseRun({
      createDatabase: async () => {},
      migrate: async () => {},
      runSuite: async () => {
        throw new Error('suite failed');
      },
      dropDatabase: async () => {
        dropped += 1;
      },
      onPhase: async (phase) => phases.push(phase),
    }),
    /suite failed/,
  );

  assert.equal(dropped, 1);
  assert.deepEqual(phases.slice(-2), ['database-dropping', 'database-dropped']);
});

test('cleanup failure does not hide the original suite failure', async () => {
  await assert.rejects(
    executeDisposableDatabaseRun({
      createDatabase: async () => {},
      migrate: async () => {},
      runSuite: async () => {
        throw new Error('suite failed');
      },
      dropDatabase: async () => {
        throw new Error('drop failed');
      },
    }),
    (error) => {
      assert.ok(error instanceof AggregateError);
      assert.deepEqual(
        error.errors.map((entry) => entry.message),
        ['suite failed', 'drop failed'],
      );
      return true;
    },
  );
});

test('cleanup still runs when CREATE succeeds but its wrapper later rejects', async () => {
  let dropped = 0;
  await assert.rejects(
    executeDisposableDatabaseRun({
      createDatabase: async (markCreated) => {
        markCreated();
        throw new Error('admin disconnect failed after CREATE');
      },
      migrate: async () => assert.fail('migration must not start'),
      runSuite: async () => assert.fail('suite must not start'),
      dropDatabase: async () => {
        dropped += 1;
      },
    }),
    /admin disconnect failed/,
  );
  assert.equal(dropped, 1);
});

test('a diagnostic phase error cannot skip disposable database cleanup', async () => {
  let dropped = 0;
  await assert.rejects(
    executeDisposableDatabaseRun({
      createDatabase: async () => {},
      migrate: async () => {},
      runSuite: async () => {},
      dropDatabase: async () => {
        dropped += 1;
      },
      onPhase: async (phase) => {
        if (phase === 'database-dropping') throw new Error('evidence failed');
      },
    }),
    /evidence failed/,
  );
  assert.equal(dropped, 1);
});

test('watchdog terminates the child but waits for its exit before rejecting', async () => {
  const child = new FakeChild();
  let terminated = 0;
  const result = runManagedChild({
    executable: 'ignored',
    args: [],
    spawnOptions: {},
    timeoutMs: 5,
    spawnChild: () => child,
    terminateChild: async () => {
      terminated += 1;
      setImmediate(() => child.exit(null, 'SIGKILL'));
    },
  });

  await assert.rejects(result, ChildProcessTimeoutError);
  assert.equal(terminated, 1);
});

test('SIGTERM aborts only the active child and handlers are removable', async () => {
  const target = new EventEmitter();
  const controller = new AbortController();
  const child = new FakeChild();
  let terminated = 0;
  const remove = installProcessSignalHandlers(controller, { target });
  const result = runManagedChild({
    executable: 'ignored',
    args: [],
    spawnOptions: {},
    signal: controller.signal,
    spawnChild: () => child,
    terminateChild: async () => {
      terminated += 1;
      setImmediate(() => child.exit(null, 'SIGTERM'));
    },
  });

  target.emit('SIGTERM');
  await assert.rejects(result, ChildProcessInterruptedError);
  assert.equal(terminated, 1);
  remove();
  assert.equal(target.listenerCount('SIGTERM'), 0);
  assert.equal(target.listenerCount('SIGINT'), 0);
});

class FakeChild extends EventEmitter {
  pid = 123;
  exitCode = null;
  signalCode = null;

  exit(code, signal) {
    this.exitCode = code;
    this.signalCode = signal;
    this.emit('exit', code, signal);
  }
}
