'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { LP_PATH, LP_ENV, isCupsQueueName, acceptedJob, createCupsSubmitter } = require('../src/cups.cjs');

const ATTEMPT = '0123abcd-0000-4000-8000-00000000abcd';
const SLIP = Buffer.from('\x1b@MESA 4\n\x1bd\x04\x1dVB\x00', 'latin1');

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
  child.kill = () => { child.killed = true; };
  return child;
}

/** Real temporary folder, fake lp: records the command and what the file held while lp ran. */
function harness(t, { onSpawn } = {}) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mawall-cups-test-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  const calls = [];
  const child = fakeChild();
  const submit = createCupsSubmitter({ tempRoot, timeoutMs: 50, spawnProcess: (command, args, options) => {
    const file = args.at(-1);
    calls.push({ command, args, options, file, bytes: fs.readFileSync(file), mode: fs.statSync(file).mode & 0o777 });
    onSpawn?.(child);
    return child;
  } });
  return { submit, calls, child, tempRoot, leftovers: () => fs.readdirSync(tempRoot) };
}

test('CUPS queue names follow the CUPS rule and never look like an lp option', () => {
  for (const name of ['EPSON_TM_T20III', 'Brother_HL_L2350DW_series', '_192_168_1_50', 'HP_LaserJet_Pro_M404-M405',
    'Termica.Caixa', 'Bar@cozinha', 'Impressora_Térmica', 'a', 'x'.repeat(127)]) {
    assert.equal(isCupsQueueName(name), true, name);
  }
  for (const name of ['', '-d', '-oraw', 'Caixa 1', 'Caixa\t1', 'fila/instancia', 'a\\b', 'a#b', "a'b", 'a"b', 'a?b',
    'a\nb', 'a\u0000b', 'a\u007fb', 'x'.repeat(128), null, undefined, 42, {}]) {
    assert.equal(isCupsQueueName(name), false, JSON.stringify(name));
  }
});

test('lp is fixed, without shell; queue, title and file are separate arguments; minimal env', async (t) => {
  const { submit, calls, child } = harness(t, { onSpawn: (lp) => setImmediate(() => {
    lp.stdout.emit('data', Buffer.from('request id is EPSON_TM_T20-17 (1 file(s))\n'));
    lp.emit('close', 0);
  }) });
  const result = await submit({ printerName: 'EPSON_TM_T20', base64: SLIP.toString('base64'), attemptId: ATTEMPT });
  assert.deepEqual(result, { status: 'submitted' });
  assert.equal(calls.length, 1);
  const [{ command, args, options, file, bytes, mode }] = calls;
  assert.equal(command, '/usr/bin/lp');
  assert.equal(LP_PATH, '/usr/bin/lp');
  assert.deepEqual(args, ['-d', 'EPSON_TM_T20', '-t', `MaWall ${ATTEMPT}`, '-o', 'raw', file]);
  assert.ok(path.isAbsolute(file), 'an absolute path is never read as an lp option');
  assert.equal(options.shell, false);
  assert.deepEqual(options.stdio, ['ignore', 'pipe', 'pipe']);
  assert.deepEqual(options.env, { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'C', LC_ALL: 'C' });
  assert.equal(options.env.HOME, undefined, 'no ~/.cups/lpoptions on a raw job');
  assert.deepEqual(LP_ENV, options.env);
  assert.ok(bytes.equals(SLIP), 'the exact ESC/POS bytes, no conversion');
  if (process.platform !== 'win32') assert.equal(mode, 0o600);
  assert.equal(child.killed, undefined);
});

test('temporary job file is removed on every outcome', async (t) => {
  for (const outcome of ['accepted', 'refused', 'error', 'timeout', 'oversized']) {
    const { submit, leftovers } = harness(t, { onSpawn: (lp) => setImmediate(() => {
      if (outcome === 'accepted') { lp.stdout.emit('data', 'request id is Caixa-3 (1 file(s))'); lp.emit('close', 0); }
      if (outcome === 'refused') { lp.stderr.emit('data', 'lp: The printer or class does not exist.'); lp.emit('close', 1); }
      if (outcome === 'error') lp.emit('error', new Error('spawn /usr/bin/lp ENOENT'));
      if (outcome === 'oversized') lp.stdout.emit('data', 'x'.repeat(2049));
    }) });
    await submit({ printerName: 'Caixa', base64: SLIP.toString('base64'), attemptId: ATTEMPT });
    assert.deepEqual(leftovers(), [], outcome);
  }
});

test('only "exit 0 with this queue\'s job id" counts as accepted; everything else is uncertain, never "not printed"', async (t) => {
  const cases = [
    ['exit 0 with job id', 'request id is Caixa-12 (1 file(s))\n', 0, 'submitted'],
    // CUPS may answer in the Mac's language; the job id is what proves acceptance.
    ['translated answer', 'o id da requisição é Caixa-12 (1 arquivo(s))\n', 0, 'submitted'],
    ['exit 0, nothing said', '', 0, 'uncertain'],
    ['exit 0, other queue id', 'request id is Cozinha-12 (1 file(s))\n', 0, 'uncertain'],
    ['exit 0, prefix of the id', 'request id is Caixa-Bar-12 (1 file(s))\n', 0, 'uncertain'],
    ['exit 1 with id', 'request id is Caixa-12 (1 file(s))\n', 1, 'uncertain'],
    ['killed', 'request id is Caixa-12 (1 file(s))\n', null, 'uncertain'],
  ];
  for (const [name, stdout, code, expected] of cases) {
    const { submit } = harness(t, { onSpawn: (lp) => setImmediate(() => {
      if (stdout) lp.stdout.emit('data', Buffer.from(stdout));
      lp.emit('close', code);
    }) });
    assert.equal((await submit({ printerName: 'Caixa', base64: SLIP.toString('base64'), attemptId: ATTEMPT })).status, expected, name);
  }
  assert.equal(acceptedJob('request id is Caixa.1-4 (1 file(s))', 'Caixa.1'), true);
  assert.equal(acceptedJob('request id is CaixaX1-4 (1 file(s))', 'Caixa.1'), false, 'queue name is literal, not a pattern');
});

test('timeout kills lp and reports uncertain even if acceptance arrives late; no automatic retry', async (t) => {
  const { submit, calls, child } = harness(t);
  const result = await submit({ printerName: 'Caixa', base64: SLIP.toString('base64'), attemptId: ATTEMPT });
  assert.equal(result.status, 'uncertain');
  assert.equal(child.killed, true);
  child.stdout.emit('data', 'request id is Caixa-1 (1 file(s))'); child.emit('close', 0);
  assert.equal(calls.length, 1, 'one lp per attempt, never a second one');
});

test('invalid queue, attempt or data never reaches lp', async (t) => {
  const { submit, calls, leftovers } = harness(t);
  const valid = { printerName: 'Caixa', base64: SLIP.toString('base64'), attemptId: ATTEMPT };
  for (const change of [{ printerName: '-oraw' }, { printerName: 'Caixa 1' }, { printerName: 'a/b' }, { printerName: 42 },
    { attemptId: 'x' }, { attemptId: `${ATTEMPT}0` }, { base64: '' }, { base64: 'QQ' }, { base64: '!!!!' },
    { base64: Buffer.alloc(256 * 1024 + 1, 0x41).toString('base64') }]) {
    assert.equal((await submit({ ...valid, ...change })).status, 'uncertain', JSON.stringify(change).slice(0, 60));
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(leftovers(), []);
});

test('lp failing to start is uncertain and leaves nothing behind', async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mawall-cups-test-'));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));
  const submit = createCupsSubmitter({ tempRoot, spawnProcess: () => { throw new Error('EACCES'); } });
  assert.equal((await submit({ printerName: 'Caixa', base64: SLIP.toString('base64'), attemptId: ATTEMPT })).status, 'uncertain');
  assert.deepEqual(fs.readdirSync(tempRoot), []);
});
