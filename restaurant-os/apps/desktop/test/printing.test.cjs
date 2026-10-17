'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DesktopStore, MAX_HISTORY } = require('../src/store.cjs');
const { PrintService } = require('../src/printing.cjs');
const { createRawSubmitter } = require('../src/spooler.cjs');
const { EventEmitter } = require('node:events');

const slip = Buffer.from('TEST ONLY\n').toString('base64');
function fixture(t, options = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mawall-desktop-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  let now = 1000;
  const store = new DesktopStore(directory, { now: () => now });
  const printers = [{ name: 'Kitchen A', status: 0, isDefault: true }, { name: 'Cashier B', status: 0 }];
  let submissions = 0;
  const service = new PrintService({ store, listPrinters: async () => printers,
    now: () => now, submitRaw: options.submitRaw || (async () => { submissions++; return { status: 'submitted' }; }) });
  return { directory, store, service, printers, submissions: () => submissions, advance: (ms) => { now += ms; } };
}

test('update handoff freezes new printer work until cancellation, preserving journal and duplicate window', async (t) => {
  const f = fixture(t);
  await f.service.setRoute('cashier', 'Cashier B');
  const result = await f.service.printEscPos(slip, 'cashier');
  const before = fs.readFileSync(f.store.file, 'utf8');
  assert.deepEqual(f.service.prepareUpdate(), { ready: true, reason: null });
  assert.throws(() => f.service.printEscPos(slip, 'cashier'), /atualização/);
  assert.throws(() => f.service.openDrawer('Cashier B'), /atualização/);
  assert.equal(fs.readFileSync(f.store.file, 'utf8'), before);
  f.service.cancelUpdate();
  const duplicate = await f.service.printEscPos(slip, 'cashier');
  assert.equal(duplicate.attemptId, result.attemptId); assert.equal(duplicate.duplicate, true);
  assert.equal(f.submissions(), 1);
});

test('update handoff blocks inflight, crash-recovered and uncertain work without acknowledging it', async (t) => {
  let release;
  const f = fixture(t, { submitRaw: () => new Promise(resolve => { release = resolve; }) });
  await f.service.setRoute('cashier', 'Cashier B');
  const pending = f.service.printEscPos(slip, 'cashier');
  assert.equal(f.service.prepareUpdate().ready, false, 'also blocks while printer enumeration is awaiting');
  await new Promise(resolve => setImmediate(resolve));
  const recovered = new DesktopStore(f.directory);
  const recoveredPrint = new PrintService({ store: recovered, listPrinters: async () => [], submitRaw: async () => assert.fail('no replay') });
  assert.equal(recoveredPrint.prepareUpdate().reason, 'print-uncertain');
  release({ status: 'uncertain' }); await pending;
  assert.equal(f.service.prepareUpdate().reason, 'print-uncertain');
  assert.equal(f.store.getJournal()[0].status, 'uncertain');
  f.service.acknowledge(f.store.getJournal()[0].attemptId);
  assert.equal(f.service.prepareUpdate().ready, true);
});

test('explicit installed printer routes persist without choosing the default', async (t) => {
  const f = fixture(t);
  assert.throws(() => f.service.printEscPos(slip, 'cashier'), /Selecione/);
  await assert.rejects(f.service.setRoute('cashier', 'Missing'), /não está instalada/);
  await assert.rejects(f.service.setRoute('drawer', 'Kitchen A'));
  await assert.rejects(f.service.setRoute('cashier', undefined));
  await f.service.setRoute('cashier', 'Cashier B');
  assert.equal(new DesktopStore(f.directory).getRoutes().cashier, 'Cashier B');
  f.printers.pop();
  await assert.rejects(f.service.printEscPos(slip, 'cashier'), /não está instalada/);
  assert.equal(f.submissions(), 0);
  await f.service.setRoute('cashier', null);
  assert.deepEqual(f.service.getRoutes(), {});
});

test('central submission binds the reserved queue atomically and rejects a changed route before any bytes', async (t) => {
  const f = fixture(t);
  await f.service.setRoute('kitchen', 'Kitchen A');
  // A renderer can hold an old getRoutes snapshot while another window saves.
  const snapshot = f.service.getRoutes().kitchen;
  await f.service.setRoute('kitchen', 'Cashier B');
  assert.throws(() => f.service.printEscPosTo(slip, 'kitchen', snapshot), /destino.*mudou/);
  assert.equal(f.submissions(), 0);
  assert.deepEqual(f.service.getJournal(), []);
  const send = f.service.printEscPosTo(slip, 'kitchen', 'Cashier B');
  await assert.rejects(f.service.setRoute('kitchen', 'Kitchen A'), /Aguarde/);
  assert.equal((await send).status, 'submitted');
  assert.equal(f.service.getJournal()[0].printerName, 'Cashier B');
  assert.equal(f.submissions(), 1);
});

test('inflight and recent identical submissions reach the spooler only once; later reprint allowed', async (t) => {
  let release; let calls = 0;
  const f = fixture(t, { submitRaw: () => { calls++; return new Promise((resolve) => { release = resolve; }); } });
  await f.service.setRoute('cashier', 'Cashier B');
  const first = f.service.printEscPos(slip, 'cashier');
  const duplicate = f.service.printEscPos(slip, 'cashier');
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(f.service.setRoute('cashier', 'Kitchen A'), /Aguarde/);
  release({ status: 'submitted' });
  const result = await first;
  assert.equal(result.status, 'submitted');
  assert.equal((await duplicate).duplicate, true);
  assert.equal((await f.service.printEscPos(slip, 'cashier')).attemptId, result.attemptId);
  assert.equal(calls, 1);
  f.advance(30_001);
  const reprint = f.service.printEscPos(slip, 'cashier');
  await new Promise((resolve) => setImmediate(resolve));
  release({ status: 'submitted' });
  assert.notEqual((await reprint).attemptId, result.attemptId);
  assert.equal(calls, 2);
});

test('uncertain outcomes stay blocked until acknowledged; acknowledgement itself never prints', async (t) => {
  let calls = 0;
  const f = fixture(t, { submitRaw: async () => { calls++; throw new Error('pipe disconnected'); } });
  await f.service.setRoute('kitchen', 'Kitchen A');
  const result = await f.service.printEscPos(slip, 'kitchen');
  assert.equal(result.status, 'uncertain');
  f.advance(90_000);
  assert.equal((await f.service.printEscPos(slip, 'kitchen')).duplicate, true);
  assert.equal(calls, 1);
  f.service.acknowledge(result.attemptId);
  assert.equal(calls, 1);
  assert.equal((await f.service.printEscPos(slip, 'kitchen')).duplicate, false);
  assert.equal(calls, 2);
});

test('regenerated receipt bytes and another role sharing the printer stay blocked until explicit review', async (t) => {
  let calls = 0;
  const f = fixture(t, { submitRaw: async () => ({ status: ++calls === 1 ? 'uncertain' : 'submitted' }) });
  await f.service.setRoute('cashier', 'Cashier B');
  await f.service.setRoute('bar', 'Cashier B');
  await f.service.setRoute('kitchen', 'Kitchen A');
  const original = Buffer.from('Receipt 42\nIssued at 10:00\n').toString('base64');
  const regenerated = Buffer.from('Receipt 42\nIssued at 10:01\n').toString('base64');
  const first = await f.service.printEscPos(original, 'cashier');
  f.advance(90_000);
  for (const role of ['cashier', 'bar']) {
    const result = await f.service.printEscPos(regenerated, role);
    assert.deepEqual(result, { attemptId: first.attemptId, status: 'blocked', duplicate: true });
  }
  assert.equal((await f.service.printEscPos(original, 'cashier')).status, 'uncertain');
  assert.equal(calls, 1);
  assert.equal((await f.service.printEscPos(slip, 'kitchen')).status, 'submitted');
  assert.equal(calls, 2);
  f.service.acknowledge(first.attemptId);
  assert.equal(calls, 2);
  assert.equal((await f.service.printEscPos(regenerated, 'cashier')).status, 'submitted');
  assert.equal(calls, 3);
});

test('different receipt bytes are blocked while the same printer submission is still in flight', async (t) => {
  let release; let calls = 0;
  const f = fixture(t, { submitRaw: () => { calls++; return new Promise((resolve) => { release = resolve; }); } });
  await f.service.setRoute('cashier', 'Cashier B');
  const first = f.service.printEscPos(slip, 'cashier');
  await new Promise((resolve) => setImmediate(resolve));
  const blocked = await f.service.printEscPos(Buffer.from('New timestamp\n').toString('base64'), 'cashier');
  assert.equal(blocked.status, 'blocked'); assert.equal(blocked.duplicate, true); assert.equal(calls, 1);
  release({ status: 'submitted' });
  assert.equal(blocked.attemptId, (await first).attemptId);
});

test('drawer uncertainty blocks another drawer after route changes but remains separate from receipts', async (t) => {
  let calls = 0;
  const f = fixture(t, { submitRaw: async () => ({ status: ++calls === 1 ? 'uncertain' : 'submitted' }) });
  await f.service.setRoute('cashier', 'Cashier B');
  const first = await f.service.openDrawer('Cashier B');
  assert.equal((await f.service.printEscPos(slip, 'cashier')).status, 'submitted');
  assert.equal(calls, 2);
  await f.service.setRoute('cashier', 'Kitchen A');
  assert.throws(() => f.service.openDrawer('Cashier B'), /destino de caixa mudou/);
  assert.deepEqual(await f.service.openDrawer('Kitchen A'), { attemptId: first.attemptId, status: 'blocked', duplicate: true });
  assert.equal(calls, 2);
  f.service.acknowledge(first.attemptId);
  assert.equal((await f.service.openDrawer('Kitchen A')).status, 'submitted');
  assert.equal(calls, 3);
});

test('crash recovery changes submitting to uncertain and never replays bytes', async (t) => {
  const f = fixture(t);
  await f.service.setRoute('bar', 'Kitchen A');
  const result = await f.service.printEscPos(slip, 'bar');
  f.store.update(result.attemptId, 'submitting');
  const recovered = new DesktopStore(f.directory);
  assert.equal(recovered.getJournal()[0].status, 'uncertain');
  let calls = 0;
  const service = new PrintService({ store: recovered, listPrinters: async () => f.printers,
    submitRaw: async () => { calls++; } });
  const repeated = await service.printEscPos(slip, 'bar');
  assert.equal(repeated.status, 'uncertain'); assert.equal(repeated.duplicate, true); assert.equal(calls, 0);
  const disk = fs.readFileSync(recovered.file, 'utf8');
  assert.ok(!disk.includes(slip)); assert.ok(!disk.includes('TEST ONLY')); assert.ok(!disk.includes('base64'));
  assert.ok(!Object.hasOwn(service.getJournal()[0], 'fingerprint'));
});

test('write-ahead failure prevents submission and completion-write failure stays uncertain', async (t) => {
  const f = fixture(t);
  await f.service.setRoute('cashier', 'Cashier B');
  const originalAppend = f.store.append.bind(f.store);
  f.store.append = () => { throw new Error('disk full'); };
  await assert.rejects(f.service.printEscPos(slip, 'cashier'), /disk full/);
  assert.equal(f.submissions(), 0);
  f.store.append = originalAppend;
  f.store.update = () => { throw new Error('disk full'); };
  assert.equal((await f.service.printEscPos(slip, 'cashier')).status, 'uncertain');
  assert.equal(f.store.getJournal()[0].status, 'submitting');
  assert.equal((await f.service.printEscPos(slip, 'cashier')).duplicate, true);
  assert.equal(f.submissions(), 1);
});

test('journal caps history without silently evicting unresolved attempts', (t) => {
  const f = fixture(t);
  for (let i = 0; i < MAX_HISTORY; i++) f.store.append({ attemptId: randomUUID(), fingerprint: i.toString(16).padStart(64, '0'),
    role: 'bar', printerName: 'Kitchen A', status: 'uncertain', createdAt: 1000, updatedAt: 1000 });
  const additional = { attemptId: randomUUID(), fingerprint: 'a'.repeat(64), role: 'bar', printerName: 'Kitchen A', status: 'submitting', createdAt: 1000, updatedAt: 1000 };
  assert.throws(() => f.store.append(additional), /Revise/);
  f.store.update(f.store.getJournal()[0].attemptId, 'acknowledged');
  f.store.append(additional);
  assert.equal(f.store.getJournal().length, MAX_HISTORY);
});

test('corrupt configuration fails closed and preserves the file', (t) => {
  const f = fixture(t);
  fs.writeFileSync(f.store.file, '{broken');
  assert.throws(() => new DesktopStore(f.directory));
  assert.equal(fs.readFileSync(f.store.file, 'utf8'), '{broken');
});

test('local drawer sends only a fixed pulse to the saved cashier printer and journals uncertainty after timeout', async (t) => {
  const child = new EventEmitter(); child.stdin = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
  let request; let spawned = 0; let killed = 0;
  child.stdin.end = (input) => { request = JSON.parse(input); };
  child.kill = () => { killed++; };
  const raw = createRawSubmitter({ scriptPath: 'fixed.ps1', powershellPath: 'fixed.exe', timeoutMs: 10,
    spawnProcess: () => { spawned++; return child; } });
  const f = fixture(t, { submitRaw: raw });
  await f.service.setRoute('cashier', 'Cashier B');
  await f.service.setRoute('kitchen', 'Kitchen A');
  assert.throws(() => f.service.openDrawer('Kitchen A'), /destino de caixa mudou/);
  assert.equal(spawned, 0);
  const result = await f.service.openDrawer('Cashier B');
  assert.equal(request.printerName, 'Cashier B');
  assert.deepEqual([...Buffer.from(request.base64, 'base64')], [27, 112, 0, 25, 250]);
  assert.equal(result.status, 'uncertain'); assert.equal(killed, 1);
  assert.equal(f.service.getJournal()[0].kind, 'drawer');
  f.advance(60_000);
  assert.equal((await f.service.openDrawer('Cashier B')).duplicate, true);
  assert.equal(spawned, 1);
  assert.throws(() => f.service.printEscPos(request.base64, 'cashier'), /não permitido/);
});
