'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { QUIT_LOG_FILE, MAX_QUIT_LOG_BYTES, createQuitErrorGuard } = require('../src/quit-guard.cjs');

function setup(t, extra = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mawall-quit-guard-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const target = new EventEmitter();
  const file = path.join(directory, 'logs', QUIT_LOG_FILE);
  const guard = createQuitErrorGuard({ target, logFile: () => file, now: () => new Date('2026-10-04T12:00:00.000Z'),
    details: () => 'MaWall 0.1.0-beta.4 Windows', ...extra });
  return { target, file, guard };
}

test('the guard listens only after arm, once, to uncaught exceptions and unhandled rejections', (t) => {
  const { target, guard } = setup(t);
  assert.equal(target.listenerCount('uncaughtException'), 0, 'working: Electron keeps its own dialog');
  assert.equal(guard.isArmed(), false);
  guard.arm();
  guard.arm();
  assert.equal(guard.isArmed(), true);
  assert.equal(target.listenerCount('uncaughtException'), 1);
  assert.equal(target.listenerCount('unhandledRejection'), 1);
});

test('a quit error is written whole, with the time and the version; values that are not Errors too', (t) => {
  const { target, file, guard } = setup(t);
  guard.arm();
  const error = new TypeError("Cannot read properties of undefined (reading 'isDestroyed')");
  target.emit('uncaughtException', error);
  target.emit('unhandledRejection', { code: 7 });
  const bare = new Error('sem pilha');
  bare.stack = undefined;
  target.emit('unhandledRejection', bare);
  const log = fs.readFileSync(file, 'utf8');
  assert.ok(log.startsWith(`2026-10-04T12:00:00.000Z uncaughtException MaWall 0.1.0-beta.4 Windows\n${error.stack}\n\n`));
  assert.match(log, /unhandledRejection MaWall 0\.1\.0-beta\.4 Windows\nValor não-Error: \{"code":7\}\n/);
  assert.match(log, /unhandledRejection MaWall 0\.1\.0-beta\.4 Windows\nError: sem pilha\n/);
});

test('the log never grows past its limit: a full log starts over with the newest error', (t) => {
  const { target, file, guard } = setup(t);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x'.repeat(MAX_QUIT_LOG_BYTES - 10));
  guard.arm();
  target.emit('uncaughtException', new Error('mais novo'));
  const log = fs.readFileSync(file, 'utf8');
  assert.ok(log.startsWith('2026-10-04T12:00:00.000Z uncaughtException'));
  assert.ok(Buffer.byteLength(log) < MAX_QUIT_LOG_BYTES);
});

test('without a disk (or without a log path) the guard still swallows the error and never throws', (t) => {
  const broken = setup(t, { fileSystem: { ...fs, mkdirSync() { throw new Error('EACCES'); } } });
  broken.guard.arm();
  assert.doesNotThrow(() => broken.target.emit('uncaughtException', new Error('na saída')));
  const noPath = setup(t, { logFile: () => { throw new Error('app.getPath falhou'); } });
  noPath.guard.arm();
  assert.doesNotThrow(() => noPath.target.emit('unhandledRejection', new Error('na saída')));
  const noDetails = setup(t, { details: () => { throw new Error('app.getVersion falhou'); } });
  noDetails.guard.arm();
  assert.doesNotThrow(() => noDetails.target.emit('uncaughtException', new Error('na saída')));
  assert.match(fs.readFileSync(noDetails.file, 'utf8'), /^2026-10-04T12:00:00\.000Z uncaughtException\nError: na saída\n/,
    'without the version the error is still logged');
});
