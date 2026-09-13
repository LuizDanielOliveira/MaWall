import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
import { authenticatedQualityFixtureScript } from '../../../../scripts/check-web-browser-quality.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const web = 'apps/web/src/';
const backend = 'services/api/src/';
function source(file) { return fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n'); }
function run(code, names, globals = {}) {
  code = code.replace(/^import[\s\S]*?;\n/gm, '');
  code = stripTypeScriptTypes(code).replace(/^export /gm, '');
  const context = vm.createContext({ ...globals });
  vm.runInContext(code + '\n' + names.map(name => `globalThis.${name} = ${name};`).join('\n'), context);
  return context;
}
const readable = source => ['ready', 'stale'].includes(source.state);
const ready = data => ({ state: 'ready', data });
const model = run(source(web + 'components/brain/shift-command-model.ts'), ['buildLiveDomains', 'buildShiftStatus', 'shiftPhase', 'buildOutlook'], { readable });
const patterns = run(source(backend + 'core-ai/patterns/pattern.service.ts').split('@Injectable()')[0], ['buildProfile', 'branchClock']);
const t = (key, vars = {}) => `${key} ${JSON.stringify(vars)}`;
const now = new Date('2026-09-05T23:00:00Z');
function data() {
  return { sources: { tables: ready([]), kitchen: ready([]), bar: ready([]), orders: ready({}) }, metrics: { mesasAbertas: 1, pedidosAtivos: 1, pedidosSubLabel: 'Active including READY', aguardPgto: 0, aguardPgtoCents: 0, paymentAmountsKnown: true, faturamentoVsMediaPct: -90 }, vitals: { ocupacaoSalaoPct: 10, guests: 2, totalSeats: 20, ritmoPedidos: 1 }, kitchenLoad: { avgPrepMin: null, matchedAvgPrepMin: null, targetMin: null, overdueCount: 0, activeCount: 0, withTargetCount: 0, withoutTargetCount: 0 } };
}
function domains(extra = {}) {
  return model.buildLiveDomains({ t, data: data(), profile: null, delivery: null, canSeeDelivery: false, stock: null, labor: null, stockSource: ready(null), profileSource: ready(null), laborSource: ready(null), deliverySource: ready(null), timeZone: 'America/Sao_Paulo', now, formatClock: String, formatMoney: String, ...extra });
}
function ticket(id, elapsed, targets) {
  return { id, orderId: id, createdAt: new Date(now.getTime() - elapsed * 60_000).toISOString(), startedAt: new Date(now.getTime() - elapsed * 60_000).toISOString(), status: 'IN_PREPARATION', items: targets.map(preparationTimeMinutes => ({ orderItem: { product: { name: 'Dish', preparationTimeMinutes } } })) };
}
const prepUtils = run(source(web + 'components/production/production.utils.ts'), ['getTicketPrepMinutes', 'getTicketElapsedSeconds'], { DEFAULT_LATE_MINUTES: 15 });
function dashboard(tickets, tables = [], brain = { orders: { activeCount: 1, createdLastHour: 2 } }) {
  const useQuery = ({ queryKey }) => ({ data: queryKey[0] === 'kitchen' ? tickets : queryKey[0] === 'tables' ? tables : queryKey[0] === 'shift-current' ? null : [], isLoading: false });
  const hook = run(source(web + 'components/brain/brain-dashboard-data.ts'), ['useBrainDashboard'], {
    useMemo: fn => fn(), useQuery, useTranslation: () => ({ t }), useAuth: () => ({ user: { permissions: ['bill.view', 'cash_register.view', 'table.view', 'kitchen.queue.view', 'bar.queue.view'] } }),
    useSource: query => ready(query.data), readable, salonPulse: () => ({ occupied: 0, service: 0, payment: 0, occupancyPct: 0, guests: 0 }), tableMeta: () => ({ preparing: 0, ready: 0 }),
    getTicketPrepMinutes: prepUtils.getTicketPrepMinutes, getTicketElapsedSeconds: prepUtils.getTicketElapsedSeconds, getTableLabel: () => 'Table 1',
  });
  const reading = { stages: [], ...brain };
  return hook.useBrainDashboard('token', reading, false, ready(reading), now.getTime());
}
test('browser fixture supplies the real branch order aggregate without changing the shift decision', async () => {
  const context = vm.createContext({ URL, Response, location: new URL('https://quality.invalid/app/ai'), fetch() { throw new Error('Unexpected fixture network'); } });
  vm.runInContext(authenticatedQualityFixtureScript(), context);
  const response = await context.fetch('/api/brain/state');
  assert.equal(response.status, 200);
  const brain = await response.json();
  const briefing = await (await context.fetch('/api/assistant/briefing')).json();
  assert.equal(brain.capturedAt, briefing.generatedAt);
  assert.deepEqual(brain.orders, { activeCount: 1, createdLastHour: 5, windowStartsAt: '2026-07-14T11:00:00.000Z', windowEndsAt: brain.capturedAt });
  assert.equal(brain.riskLevel, 'NORMAL'); assert.equal(brain.pulse, 0); assert.deepEqual(brain.flow, []);
  assert.deepEqual(Object.fromEntries(brain.stages.map(stage => [stage.id, stage.count])), { mesas: 5, pedidos: 1, cozinha: 1, prontos: 0, contas: 1, caixa: 0 });
  const reading = dashboard([], [], brain);
  const rows = domains({ data: reading, canSeeDelivery: true });
  assert.deepEqual(Array.from(rows, row => row.id), ['salon', 'kitchen', 'orders', 'delivery', 'cash']);
  const orders = rows.find(row => row.id === 'orders');
  assert.equal(orders.hasValue, true); assert.equal(orders.value, '1'); assert.equal(orders.comparison, t('shift.domain.orders.rate', { count: 5 }));
  const statusInput = { t, data: { ...reading, shiftState: 'open' }, providerMode: briefing.source, priorities: [], phase: 'live', staleReadingMin: 0 };
  assert.deepEqual(model.buildShiftStatus({ ...statusInput, brain, readability: { verdict: 'ready' } }), model.buildShiftStatus({ ...statusInput, brain: null, readability: { verdict: 'limited' } }));
  const failed = { ...reading, sources: { ...reading.sources, orders: { state: 'error', data: brain } } };
  const unknownOrders = domains({ data: failed }).find(row => row.id === 'orders');
  assert.equal(unknownOrders.hasValue, false); assert.equal(unknownOrders.value, t('shift.domain.noReading'));
  assert.equal((await context.fetch('/api/brain/unknown')).status, 503);
});
test('D1 staffing remains an estimate with no attendance or sufficiency assertion', () => {
  const labor = { basedOnForecastAt: now.toISOString(), now: { waiters: 1, kitchen: 1 }, peak: { waiters: 1, kitchen: 1, atMin: 30 }, ratios: { tablesPerWaiter: 8, tablesPerKitchen: 12 } };
  const team = domains({ labor, laborSource: ready(labor) }).find(row => row.id === 'team');
  assert.equal(team.value, '2'); assert.equal(team.comparisonTone, 'neutral'); assert.equal(team.state, 'nodata'); assert.match(team.comparison, /basis/); assert.doesNotMatch(team.comparison, /enough/);
});
test('D2 prep comparison pairs only tickets with targets and never invents one', () => {
  const result = dashboard([ticket('one', 5, [10]), ticket('two', 55, [null])]);
  assert.equal(result.kitchenLoad.avgPrepMin, 30); assert.equal(result.kitchenLoad.matchedAvgPrepMin, 5); assert.equal(result.kitchenLoad.targetMin, 10);
  assert.equal(result.kitchenLoad.overdueCount, 0); assert.equal(result.kitchenLoad.withoutTargetCount, 1); assert.equal(result.metrics.emPreparoNoPrazo, 1);
  const kitchen = domains({ data: result }).find(row => row.id === 'kitchen');
  assert.match(kitchen.comparison, /within/); assert.equal(kitchen.needsAction, false);
});
test('D2 target uses maximum positive item time, independent of order', () => {
  for (const targets of [[5, 30], [30, 5]]) {
    const result = dashboard([ticket('one', 10, targets)]);
    assert.equal(result.kitchenLoad.targetMin, 30); assert.equal(result.kitchenLoad.overdueCount, 0);
  }
});
function profile(extra = {}) {
  const observedWindows = [15, 22, 29].map(day => ({ openedAt: new Date(`2026-08-${day}T23:00:00Z`), closedAt: new Date(`2026-08-${day + 1}T00:00:00Z`) }));
  const sessions = [15, 22, 29].flatMap(day => [
    { openedAt: new Date(`2026-08-${day}T23:00:00Z`), closedAt: new Date(`2026-08-${day}T23:25:00Z`), partySize: 2 },
    { openedAt: new Date(`2026-08-${day}T23:35:00Z`), closedAt: new Date(`2026-08-${day}T23:59:00Z`), partySize: 2 },
  ]);
  return patterns.buildProfile({ now, timeZone: 'America/Sao_Paulo', windowDays: 30, sessions, observedWindows, statusHistory: [], prepTimes: [], closedBills: [], ...extra });
}
test('D3/D4 historical key uses branch weekday/hour and weighted concurrency', () => {
  const result = profile(); assert.equal(result.version, 2); assert.equal(result.occupancyCurve['6|20'].sample, 3); assert.equal(result.occupancyCurve['6|20'].avgActive, 0.82);
  assert.equal(result.occupancyMeta.sampleDates['6|20'].length, 3);
  const salon = domains({ profile: result, profileSource: ready(result) }).find(row => row.id === 'salon');
  assert.match(salon.comparison, /asUsual/);
  const old = { ...result, version: 1 }; assert.equal(domains({ profile: old, profileSource: ready(old) }).find(row => row.id === 'salon').comparison, null);
});
test('D4 empty observed shift hours count; absent, partial or truncated coverage does not invent zeros', () => {
  assert.equal(profile({ sessions: [] }).occupancyCurve['6|20'].avgActive, 0);
  assert.deepEqual(Object.keys(profile({ observedWindows: [] }).occupancyCurve), []);
  assert.deepEqual(Object.keys(profile({ historyTruncated: true }).occupancyCurve), []);
  const partial = [{ openedAt: new Date('2026-08-29T23:10:00Z'), closedAt: new Date('2026-08-30T00:00:00Z') }];
  assert.deepEqual(Object.keys(profile({ observedWindows: partial }).occupancyCurve), []);
});
test('D4 overnight and DST repeated hours use actual duration and each local date', () => {
  const range = { openedAt: new Date('2026-08-30T02:00:00Z'), closedAt: new Date('2026-08-30T05:00:00Z') };
  const overnight = profile({ observedWindows: [range], sessions: [{ ...range, partySize: 2 }] });
  assert.equal(overnight.occupancyCurve['6|23'].avgActive, 1); assert.equal(overnight.occupancyCurve['0|0'].avgActive, 1);
  const fall = { openedAt: new Date('2026-11-01T05:00:00Z'), closedAt: new Date('2026-11-01T07:00:00Z') };
  const dst = profile({ now: new Date('2026-11-02T12:00:00Z'), timeZone: 'America/New_York', observedWindows: [fall], sessions: [{ openedAt: fall.openedAt, closedAt: new Date('2026-11-01T06:00:00Z'), partySize: 2 }] });
  assert.equal(dst.occupancyCurve['0|1'].avgActive, 0.5); assert.equal(dst.occupancyCurve['0|1'].sample, 1);
});
test('A7 phase and bucket stay the same across device timezones', () => {
  const previous = process.env.TZ;
  try { for (const zone of ['UTC', 'America/Sao_Paulo', 'Asia/Tokyo']) {
    process.env.TZ = zone;
    assert.equal(model.shiftPhase('open', 0, now, 'America/Sao_Paulo'), 'live');
    assert.equal(model.shiftPhase('open', 0, now, 'UTC'), 'close');
    assert.equal(patterns.branchClock(now, 'America/Sao_Paulo').hour, 20);
  } } finally { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; }
});
test('D6 partial revenue cannot color an outstanding-payments tile', () => {
  const cash = domains().find(row => row.id === 'cash'); assert.equal(cash.comparison, null); assert.equal(cash.comparisonTone, 'neutral');
  assert.equal(dashboard([]).metrics.faturamentoVsMediaPct, null);
  const hiddenBill = { ...data(), metrics: { ...data().metrics, paymentAmountsKnown: false } };
  assert.equal(domains({ data: hiddenBill }).find(row => row.id === 'cash').hasValue, false);
});
test('D7 READY and recent-order history survive table closure', () => {
  const table = { capacity: 4, sessions: [{ orders: [{ status: 'READY', createdAt: now.toISOString() }] }] };
  const open = dashboard([], [table]); const closed = dashboard([], []);
  assert.equal(open.metrics.pedidosAtivos, 1); assert.equal(closed.metrics.pedidosAtivos, 1); assert.equal(open.vitals.ritmoPedidos, 2); assert.equal(closed.vitals.ritmoPedidos, 2);
  assert.equal(domains({ data: dashboard([], [], {}) }).find(row => row.id === 'orders').hasValue, false);
});
test('A4 source failures cannot become healthy cached stock zeros', () => {
  const stock = { atRisk: 0, ingredientsSampled: 4, ruptureDays: 0 };
  assert.equal(domains({ stock, stockSource: ready(stock) }).find(row => row.id === 'stock').state, 'ok');
  for (const state of ['error', 'paused', 'forbidden', 'stale', 'unavailable']) {
    const tile = domains({ stock, stockSource: { state, data: stock } }).find(row => row.id === 'stock');
    assert.equal(tile.hasValue, false); assert.equal(tile.state, 'nodata'); assert.equal(tile.needsAction, false);
    assert.equal(tile.value, t('shift.domain.noReading')); assert.equal(tile.detail, t('shift.domain.unconfirmed'));
  }
});
test('optional stock and staffing cards require an existing reading, including after a failed first request', () => {
  const expected = ['salon', 'kitchen', 'orders', 'delivery', 'cash'];
  for (const state of ['off', 'loading', 'ready', 'error', 'paused', 'forbidden', 'stale', 'unavailable']) {
    const rows = domains({ canSeeDelivery: true, stockSource: { state, data: null }, laborSource: { state, data: null } });
    assert.deepEqual(Array.from(rows, row => row.id), expected, state);
  }
});
test('an existing staffing card stays visible but unconfirmed after a failed or expired reading', () => {
  const labor = { basedOnForecastAt: now.toISOString(), now: { waiters: 1, kitchen: 1 }, peak: { waiters: 1, kitchen: 1, atMin: 30 }, ratios: { tablesPerWaiter: 8, tablesPerKitchen: 12 } };
  for (const state of ['error', 'paused', 'forbidden', 'stale', 'unavailable']) {
    const team = domains({ labor, laborSource: { state, data: labor } }).find(row => row.id === 'team');
    assert.equal(team.hasValue, false); assert.equal(team.state, 'nodata'); assert.equal(team.needsAction, false); assert.equal(team.comparison, null);
    assert.equal(team.value, t('shift.domain.noReading')); assert.equal(team.detail, t('shift.domain.unconfirmed'));
  }
  const team = domains({ labor, laborSource: ready(labor), now: new Date(now.getTime() + 11 * 60_000) }).find(row => row.id === 'team');
  assert.equal(team.hasValue, false); assert.equal(team.state, 'nodata'); assert.equal(team.comparison, null);
});
test('A5 forecast countdown advances without fetching and expires independently of brain timestamps', () => {
  const forecast = { generatedAt: '2026-09-05T10:00:00Z', totalTables: 10, confidence: 0.8, fillsInMin: 30, windows: [{ atMin: 30, expectedActive: 10, expectedFree: 0, departures: 0 }] };
  const nineMinutes = model.buildOutlook({ t, forecast, labor: null, now: new Date('2026-09-05T10:09:00Z') });
  assert.equal(nineMinutes.points[0].atMin, 21); assert.equal(nineMinutes.peakAtMin, 21); assert.match(nineMinutes.reading, /21/);
  assert.equal(model.buildOutlook({ t, forecast, labor: null, now: new Date('2026-09-05T13:00:00Z') }), null);
  assert.equal(model.buildOutlook({ t, forecast: { ...forecast, freshness: 'stale' }, labor: null, now: new Date('2026-09-05T10:09:00Z') }), null);
  // 06/09/2026: a tela reconsulta no vencimento e tolera 45 s para a nova chegar; a leitura NAO apaga nessa fresta (10:10:30 mostra, 10:11 nao).
  assert.notEqual(model.buildOutlook({ t, forecast, labor: null, now: new Date('2026-09-05T10:10:30Z') }), null);
  assert.equal(model.buildOutlook({ t, forecast, labor: null, now: new Date('2026-09-05T10:11:00Z') }), null);
  // O vencimento declarado pelo servidor (validUntil) manda sobre os 10 min fixos.
  assert.notEqual(model.buildOutlook({ t, forecast: { ...forecast, validUntil: '2026-09-05T10:20:00Z' }, labor: null, now: new Date('2026-09-05T10:15:00Z') }), null);
  assert.equal(model.buildOutlook({ t, forecast: { ...forecast, validUntil: '2026-09-05T10:20:00Z' }, labor: null, now: new Date('2026-09-05T10:21:00Z') }), null);
});
test('the staffing card tolerates the forecast refresh window before calling its plan expired', () => {
  const labor = { basedOnForecastAt: now.toISOString(), now: { waiters: 1, kitchen: 1 }, peak: { waiters: 1, kitchen: 1, atMin: 30 }, ratios: { tablesPerWaiter: 8, tablesPerKitchen: 12 } };
  const at = minutes => new Date(now.getTime() + minutes * 60_000);
  assert.equal(domains({ labor, laborSource: ready(labor), now: at(10.5) }).find(row => row.id === 'team').hasValue, true, 'dentro da folga de reconsulta');
  assert.equal(domains({ labor, laborSource: ready(labor), now: at(11) }).find(row => row.id === 'team').hasValue, false, 'vencido de verdade');
});
function method(file, start, end, globals = {}) {
  const text = source(file); const a = text.indexOf(start); const b = text.indexOf(end, a);
  return run('class Probe {\n' + text.slice(a, b) + '\n}', ['Probe'], globals).Probe;
}
test('D8 production uses null/sample counts and a stable explicit creation cohort', async () => {
  const Probe = method(backend + 'reports/reports.service.ts', '  async production(', '\n  // ---- Inventory', { Date: class extends Date { static now() { return new Date('2026-09-07T00:00Z').getTime(); } } });
  const service = new Probe(); const range = { from: '2026-09-05', to: '2026-09-05', start: new Date('2026-09-05T00:00Z'), endExclusive: new Date('2026-09-06T00:00Z') };
  let where;
  service.getBranchId = () => 'branch'; service.resolveRange = async () => range; service.between = () => ({ gte: range.start, lt: range.endExclusive });
  const unfinished = { createdAt: new Date('2026-09-05T23:55Z'), startedAt: null, readyAt: null, deliveredAt: new Date('2026-09-06T00:10Z'), kitchenStation: { name: 'Kitchen' } };
  service.prisma = { kitchenTicket: { findMany: async input => { where = input.where; return [unfinished]; } } };
  const result = await service.production({ tenantId: 'tenant' }, {});
  assert.equal(result.summary.avgPrepMinutes, null); assert.equal(result.summary.prepSampleCount, 0); assert.equal(result.summary.prepExcludedCount, 1);
  assert.equal(result.summary.ticketsDelivered, 0); assert.equal(result.stations[0].avgMinutes, null); assert.equal(result.cohort, 'created-in-period');
  assert.equal(where.tenantId, 'tenant'); assert.equal(where.branchId, 'branch'); assert.equal(where.createdAt.lt, range.endExclusive);
  unfinished.startedAt = new Date('2026-09-05T23:56Z'); unfinished.readyAt = new Date('2026-09-05T23:59Z');
  assert.equal((await service.production({ tenantId: 'tenant' }, {})).summary.avgPrepMinutes, 3);
});
test('A5 backend propagates failed refresh instead of returning arbitrarily old forecast', async () => {
  const file = source(backend + 'core-ai/patterns/forecast.service.ts');
  const code = file.slice(file.indexOf('  async latest('), file.lastIndexOf('\n}'));
  const Probe = run('class Probe {\n' + code + '\n}', ['Probe'], { FORECAST_TARGET: 'occupancy', opaqueOperationalRef: value => value, safeErrorDescriptor: () => ({}) }).Probe;
  const service = new Probe(); service.logger = { warn() {} };
  service.prisma = { aiForecast: { findFirst: async () => ({ startsAt: new Date('2026-09-05T10:00Z'), prediction: { generatedAt: '2026-09-05T10:00Z' } }) } };
  service.computeAndStore = async () => { throw new Error('refresh failed'); };
  await assert.rejects(service.latest('tenant', 'branch', new Date('2026-09-05T13:00Z')), /refresh failed/);
  assert.equal((await service.latest('tenant', 'branch', new Date('2026-09-05T10:09Z'))).freshness, 'fresh');
});
test('D5 report presets follow branch calendar across midnight, DST and month boundaries', () => {
  let timeZone = 'America/Sao_Paulo';
  const code = source(web + 'components/reports/ReportsCenter.tsx'); const a = code.indexOf('function resolvePreset('); const b = code.indexOf('function money(', a);
  const { resolvePreset } = run(code.slice(a, b), ['resolvePreset'], { currentBranchDateKey: date => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date), addCalendarDays: (key, days) => { const date = new Date(`${key}T12:00Z`); date.setUTCDate(date.getUTCDate() + days); return date.toISOString().slice(0, 10); } });
  assert.equal(resolvePreset('today', {}, new Date('2026-09-06T01:00Z')).from, '2026-09-05');
  timeZone = 'America/New_York';
  assert.equal(resolvePreset('7d', {}, new Date('2026-03-09T01:00Z')).from, '2026-03-02');
  const lastMonth = resolvePreset('lastMonth', {}, new Date('2026-03-01T15:00Z'));
  assert.equal(lastMonth.from, '2026-02-01'); assert.equal(lastMonth.to, '2026-02-28');
});

test('D7 backend order aggregate is tenant/branch scoped, includes READY and has an independent bounded history window', async () => {
  const text = source(backend + 'brain/brain.service.ts');
  const code = text.slice(text.indexOf('  async state('), text.lastIndexOf('\n}'));
  const Probe = run('class Probe {\n' + code + '\n}', ['Probe'], { ACTIVITY_WINDOW_MIN: 10, buildBrainFlow: () => ({ pulse: 0, edges: [] }) }).Probe;
  const calls = [];
  const count = async () => 0;
  const service = new Probe();
  service.prisma = {
    tableSessionStateView: { count }, orderItemStateView: { count }, billStateView: { count }, cashRegisterStateView: { count },
    operationalMetricSnapshot: { findFirst: async () => null }, eventStoreEntry: { groupBy: async () => [] },
    order: { count: async query => { calls.push(query); return query.where.createdAt ? 5 : 2; } },
  };
  const result = await service.state('tenant-a', 'branch-a', now);
  assert.equal(result.orders.activeCount, 2); assert.equal(result.orders.createdLastHour, 5);
  assert.equal(result.orders.windowEndsAt.getTime(), now.getTime());
  for (const query of calls) { assert.equal(query.where.tenantId, 'tenant-a'); assert.equal(query.where.branchId, 'branch-a'); assert.equal(query.where.tableSession, undefined); }
  assert.ok(calls[0].where.status.in.includes('READY'));
  assert.equal(calls[1].where.createdAt.gte.getTime(), now.getTime() - 3_600_000);
  assert.equal(calls[1].where.createdAt.lte.getTime(), now.getTime());
  assert.ok(calls[1].where.status.notIn.includes('DRAFT')); assert.ok(calls[1].where.status.notIn.includes('CANCELLED'));
});
