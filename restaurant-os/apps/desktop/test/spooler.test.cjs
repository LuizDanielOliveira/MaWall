'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createRawSubmitter, unpackedScriptPath } = require('../src/spooler.cjs');

function fakeChild() {
  const child = new EventEmitter();
  child.stdin = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
  child.stdin.end = (value) => { child.input = value; };
  child.kill = () => { child.killed = true; };
  return child;
}
const request = { printerName: 'Printer $(not-a-command) "A"', base64: 'QQ==', attemptId: 'a'.repeat(36) };

test('fixed executable/script and shell:false; printer text travels only as stdin JSON', async () => {
  const child = fakeChild();
  const submit = createRawSubmitter({ scriptPath: 'C:\\app\\raw-print.ps1', powershellPath: 'C:\\Windows\\powershell.exe',
    spawnProcess: (command, args, options) => {
      assert.equal(command, 'C:\\Windows\\powershell.exe');
      assert.equal(args.at(-1), 'C:\\app\\raw-print.ps1');
      assert.ok(!args.some((value) => value.includes(request.printerName)));
      assert.equal(options.shell, false); assert.equal(options.windowsHide, true);
      return child;
    } });
  const result = submit(request);
  assert.deepEqual(JSON.parse(child.input), request);
  child.stdout.emit('data', Buffer.from('{"status":"submitted"}'));
  child.emit('close', 0);
  assert.equal((await result).status, 'submitted');
});

test('timeout kills the child and reports uncertainty even if success arrives late', async () => {
  const child = fakeChild();
  const submit = createRawSubmitter({ scriptPath: 'fixed.ps1', powershellPath: 'fixed.exe', spawnProcess: () => child, timeoutMs: 10 });
  const result = await submit(request);
  assert.equal(result.status, 'uncertain'); assert.equal(child.killed, true);
  child.stdout.emit('data', '{"status":"submitted"}'); child.emit('close', 0);
});

test('process failure, invalid/oversized output and broken stdin never claim a printed receipt', async () => {
  for (const failure of ['error', 'invalid', 'nonzero', 'oversized', 'stdin']) {
    const child = fakeChild();
    const submit = createRawSubmitter({ scriptPath: 'fixed.ps1', powershellPath: 'fixed.exe', spawnProcess: () => child });
    const result = submit(request);
    if (failure === 'error') child.emit('error', new Error('spawn failed'));
    if (failure === 'stdin') child.stdin.emit('error', new Error('EPIPE'));
    if (failure === 'oversized') child.stdout.emit('data', 'x'.repeat(2049));
    if (failure === 'invalid' || failure === 'nonzero') {
      child.stdout.emit('data', failure === 'invalid' ? '{}' : '{"status":"submitted"}');
      child.emit('close', failure === 'nonzero' ? 1 : 0);
    }
    assert.equal((await result).status, 'uncertain', failure);
  }
});

test('ASAR script path points at unpacked fixed script', () => {
  assert.match(unpackedScriptPath('C:\\MaWall\\resources\\app.asar\\src'), /app\.asar\.unpacked[\\/]src[\\/]raw-print\.ps1$/);
});
