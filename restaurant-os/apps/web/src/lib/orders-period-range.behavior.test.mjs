import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, join } from 'node:path';

const sourceRoot = process.env.MAWALL_ORDERS_PERIOD_WEB_SOURCE_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(sourceRoot, '../package.json'));
const ts = require('typescript');
const { QueryClient } = require('@tanstack/react-query');
const ordersPath = process.env.MAWALL_ORDERS_PERIOD_SOURCE || join(sourceRoot, 'components/orders/orders.utils.ts');
const ordersSource = readFileSync(ordersPath, 'utf8');
const parsed = ts.createSourceFile(ordersPath, ordersSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const declarations = parsed.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === 'getOrderPeriodRange');
assert.equal(declarations.length, 1, 'Load the actual exported Orders wrapper');
const wrapperSource = declarations[0].getText(parsed);
const canonicalSource = readFileSync(join(sourceRoot, 'lib/business-day.js'), 'utf8');
const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 };

function fixture(initial, initialZone = 'America/Sao_Paulo') {
  let instant = Date.parse(initial), timeZone = initialZone;
  const calls = [];
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [instant])); }
    static now() { return instant; }
  }
  const canonicalModule = { exports: {} };
  const context = vm.createContext({ Date: ClockDate, Intl, module: canonicalModule, exports: canonicalModule.exports });
  vm.runInContext(ts.transpileModule(canonicalSource, { compilerOptions, fileName: 'business-day.js' }).outputText, context);
  const canonical = canonicalModule.exports.periodRangeFrom;
  context.periodRangeFrom = (period, options) => {
    calls.push({ period, now: options.now?.toISOString(), timeZone: options.timeZone });
    return canonical(period, options);
  };
  context.getActiveFormatting = () => ({ timeZone });
  const wrapperModule = { exports: {} }; context.module = wrapperModule; context.exports = wrapperModule.exports;
  vm.runInContext(ts.transpileModule(wrapperSource, { compilerOptions, fileName: ordersPath }).outputText, context);
  return {
    read: period => JSON.parse(JSON.stringify(wrapperModule.exports.getOrderPeriodRange(period))), calls,
    at: value => { instant = Date.parse(value); }, zone: value => { timeZone = value; },
  };
}

test('Orders today remains the exact same civil midnight for differing observation milliseconds', () => {
  const f = fixture('2026-10-05T08:00:00.001Z');
  for (const stamp of ['2026-10-05T08:00:00.001Z', '2026-10-05T08:01:21.123Z', '2026-10-05T23:58:59.999Z']) {
    f.at(stamp); assert.deepEqual(f.read('today'), { from: '2026-10-05T03:00:00.000Z' });
  }
});
test('actual QueryClient reuses same-day data and executes no second query merely because observation milliseconds changed', async () => {
  const f = fixture('2026-10-05T08:00:00.123Z'), client = new QueryClient(); let requests = 0;
  try {
    const queryFn = async () => { requests++; return { items: [{ id: 'same-day' }], total: 1 }; };
    const firstRange = f.read('today');
    const first = await client.fetchQuery({ queryKey: ['orders', 'center', { ...firstRange, page: 1, limit: 30 }], queryFn, staleTime: 60000 });
    f.at('2026-10-05T08:03:27.456Z');
    const nextRange = f.read('today');
    const next = await client.fetchQuery({ queryKey: ['orders', 'center', { ...nextRange, page: 1, limit: 30 }], queryFn, staleTime: 60000 });
    assert.deepEqual(nextRange, firstRange); assert.equal(requests, 1); assert.equal(next, first);
    assert.equal(client.getQueryCache().getAll().length, 1);
  } finally { client.clear(); }
});
test('midnight crossing creates the new correct day instead of keeping the previous query', () => {
  const f = fixture('2026-10-05T02:59:59.999Z');
  assert.equal(f.read('today').from, '2026-10-04T03:00:00.000Z');
  f.at('2026-10-05T03:00:00.001Z');
  assert.equal(f.read('today').from, '2026-10-05T03:00:00.000Z');
});
test('canonical timezone and DST behavior remains in effect for the Orders today wrapper', () => {
  const f = fixture('2026-03-08T12:00:00.789Z', 'America/New_York');
  assert.equal(f.read('today').from, '2026-03-08T05:00:00.000Z');
  f.at('2026-11-01T12:00:00.789Z'); assert.equal(f.read('today').from, '2026-11-01T04:00:00.000Z');
  f.zone('Asia/Kathmandu'); f.at('2026-10-05T12:00:00.999Z'); assert.equal(f.read('today').from, '2026-10-04T18:15:00.000Z');
});
test('Orders 24h and 7d retain exact subsecond rolling windows on every visit', () => {
  const f = fixture('2026-10-05T08:00:00.789Z');
  assert.equal(f.read('24h').from, '2026-10-04T08:00:00.789Z');
  assert.equal(f.read('7d').from, '2026-09-28T08:00:00.789Z');
  f.at('2026-10-05T08:04:05.123Z'); assert.equal(f.read('24h').from, '2026-10-04T08:04:05.123Z');
  assert.ok(f.calls.every(call => call.now === undefined), 'No rounding/input override on rolling windows');
});
test('wrapper delegates exactly once to canonical helper and normalizes only the current observation fraction', () => {
  const f = fixture('2026-10-05T08:02:03.987Z');
  f.read('today');
  assert.deepEqual(f.calls, [{ period: 'today', now: '2026-10-05T08:02:03.000Z', timeZone: 'America/Sao_Paulo' }]);
});
test('DST-fold observation keeps its exact UTC second before computing the branch calendar day', () => {
  const f = fixture('2026-11-01T06:30:00.789Z', 'Asia/Tokyo');
  assert.equal(f.read('today').from, '2026-10-31T15:00:00.000Z');
  assert.equal(f.calls[0].now, '2026-11-01T06:30:00.000Z');
  f.zone('America/Denver');
  assert.equal(f.read('today').from, '2026-11-01T06:00:00.000Z', 'Removing fractions must not move the observation to the previous Denver day');
});
test('under an actual New York device timezone, only the fractional milliseconds change inside the repeated hour', () => {
  const oldTimezone = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    assert.equal(new Date('2026-11-01T06:30:00.789Z').getTimezoneOffset(), 300, 'Execute the second occurrence of the New York repeated hour');
    const f = fixture('2026-11-01T06:30:00.789Z', 'America/Denver');
    assert.equal(f.read('today').from, '2026-11-01T06:00:00.000Z');
    assert.equal(f.calls[0].now, '2026-11-01T06:30:00.000Z');
  } finally {
    if (oldTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = oldTimezone;
  }
});
test('invalid/absent timezone still uses canonical device-local midnight', () => {
  const stamp = '2026-10-05T08:00:00.789Z', expected = new Date(stamp); expected.setHours(0, 0, 0, 0);
  for (const zone of ['Not/AZone', undefined]) {
    const f = fixture(stamp); f.zone(zone); assert.equal(f.read('today').from, expected.toISOString());
  }
});
