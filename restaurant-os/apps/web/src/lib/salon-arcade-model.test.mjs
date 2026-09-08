import { prepareStudioFixtureSource } from './testing/studio-fixtures.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';

const sourceUrl = new URL('../components/floor-map/salon-arcade-model.ts', import.meta.url);
const ts = createRequire(sourceUrl)('typescript');
const javascript = ts.transpileModule(prepareStudioFixtureSource(await readFile(sourceUrl, 'utf8')), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
const { advanceArcadeGuests, arcadeGuestIndex, resolveArcadeEntry, ARCADE_MAX_GUESTS } = await import(
  'data:text/javascript;base64,' + Buffer.from(javascript).toString('base64'),
);

function table(id = 'mesa-1', sessionId = 'visit-1', count = 4, status = 'OCCUPIED') {
  return {
    id, status, currentSessionId: sessionId, capacity: 4,
    sessions: sessionId ? [{ id: sessionId, partySize: count, status: 'OPEN' }] : [],
  };
}
function advance(state, ...tables) { return advanceArcadeGuests(state, tables); }
function frozen(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(frozen); Object.freeze(value);
  }
  return value;
}

test('initial hydration seats existing visits immediately without arrival replay', () => {
  const { state, events } = advance(null, table());
  assert.equal(state.hydrated, true);
  assert.equal(state.tables['mesa-1'].reportedCount, 4);
  assert.equal(state.tables['mesa-1'].visualCount, 4);
  assert.equal(state.tables['mesa-1'].guestIds.length, 4);
  assert.deepEqual(events, []);
  assert.deepEqual(advance(null, table()).state, state, 'deterministic remount has the same initial appearance');
});

test('repeated snapshots and order/payment status updates never replay arrivals', () => {
  const { state } = advance(null, table());
  for (const status of ['OCCUPIED', 'WAITING_SERVICE', 'ORDER_IN_PROGRESS', 'WAITING_PAYMENT']) {
    const result = advance(state, table('mesa-1', 'visit-1', 4, status));
    assert.strictEqual(result.state, state);
    assert.deepEqual(result.events, []);
  }
});

test('a single table change retains untouched occupancy rows and guest arrays for memoized furniture', () => {
  const initial = advance(null, table('mesa-1', 'visit-a', 2), table('mesa-2', 'visit-b', 4)).state;
  const updated = advance(initial, table('mesa-1', 'visit-a', 3), table('mesa-2', 'visit-b', 4, 'WAITING_PAYMENT'));
  assert.notStrictEqual(updated.state, initial);
  assert.notStrictEqual(updated.state.tables['mesa-1'], initial.tables['mesa-1']);
  assert.strictEqual(updated.state.tables['mesa-2'], initial.tables['mesa-2']);
  assert.strictEqual(updated.state.tables['mesa-2'].guestIds, initial.tables['mesa-2'].guestIds);
});

test('an available table opening emits only its new guests', () => {
  const initial = advance(null, table('mesa-1', null, null, 'AVAILABLE')).state;
  const { state, events } = advance(initial, table('mesa-1', 'new-visit', 3));
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, 'arrival');
  assert.equal(events[0].fromTableId, null);
  assert.equal(events[0].toTableId, 'mesa-1');
  assert.deepEqual(events[0].guestIds, state.tables['mesa-1'].guestIds);
  assert.equal(events[0].beforeCount, 0);
  assert.equal(events[0].afterCount, 3);
});

test('closed, dirty and blocked tables have no lingering figures', () => {
  for (const status of ['AVAILABLE', 'DIRTY', 'BLOCKED']) {
    const initial = advance(null, table()).state;
    const closed = advance(initial, table('mesa-1', null, null, status));
    assert.equal(closed.state.tables['mesa-1'].visualCount, 0);
    assert.equal(closed.state.tables['mesa-1'].active, false);
    assert.equal(closed.events.length, 1);
    assert.equal(closed.events[0].kind, 'exit');
    assert.deepEqual(closed.events[0].guestIds, initial.tables['mesa-1'].guestIds);
  }
});

test('a terminal matching session suppresses a stale occupied status', () => {
  for (const status of ['CLOSED', 'CANCELLED', 'TRANSFERRED']) {
    const input = table(); input.sessions[0].status = status;
    assert.equal(advance(null, input).state.tables['mesa-1'].visualCount, 0);
  }
});

test('closing and reopening the same table and session allocates a fresh visit', () => {
  const initial = advance(null, table()).state;
  const closed = advance(initial, table('mesa-1', 'visit-1', 4, 'DIRTY'));
  const reopened = advance(closed.state, table());
  assert.equal(reopened.events[0].kind, 'arrival');
  assert.notEqual(reopened.state.tables['mesa-1'].groupId, initial.tables['mesa-1'].groupId);
  assert.ok(reopened.state.tables['mesa-1'].guestIds.every((id) => !initial.tables['mesa-1'].guestIds.includes(id)));
});

test('a replacement session with the same party size exits the old visit and arrives anew', () => {
  const initial = advance(null, table()).state;
  const replacement = advance(initial, table('mesa-1', 'visit-2', 4));
  assert.deepEqual(replacement.events.map((event) => event.kind), ['exit', 'arrival']);
  assert.notEqual(replacement.state.tables['mesa-1'].groupId, initial.tables['mesa-1'].groupId);
});

test('party additions retain seated identities and only animate the additions', () => {
  const initial = advance(null, table('mesa-1', 'visit-1', 2)).state;
  const grown = advance(initial, table('mesa-1', 'visit-1', 5));
  assert.deepEqual(grown.state.tables['mesa-1'].guestIds.slice(0, 2), initial.tables['mesa-1'].guestIds);
  assert.equal(grown.events.length, 1);
  assert.equal(grown.events[0].kind, 'arrival');
  assert.deepEqual(grown.events[0].guestIds, grown.state.tables['mesa-1'].guestIds.slice(2));
  assert.equal(grown.events[0].beforeCount, 2);
  assert.equal(grown.events[0].afterCount, 5);
});

test('party reductions exit only removed figures and later additions use fresh identities', () => {
  const initial = advance(null, table()).state;
  const smaller = advance(initial, table('mesa-1', 'visit-1', 2));
  assert.equal(smaller.events[0].kind, 'exit');
  assert.deepEqual(smaller.events[0].guestIds, initial.tables['mesa-1'].guestIds.slice(2));
  const regrown = advance(smaller.state, table('mesa-1', 'visit-1', 4));
  assert.deepEqual(regrown.state.tables['mesa-1'].guestIds.slice(0, 2), initial.tables['mesa-1'].guestIds.slice(0, 2));
  assert.ok(regrown.events[0].guestIds.every((id) => !initial.tables['mesa-1'].guestIds.includes(id)));
  assert.deepEqual(regrown.state.tables['mesa-1'].guestIds.map(arcadeGuestIndex), [0, 1, 4, 5]);
});

test('unknown party sizes use two decorative figures without inventing a reported count', () => {
  for (const count of [null, undefined, 0, -3, 1.5, Infinity, NaN, '4', Number.MAX_SAFE_INTEGER + 1]) {
    const input = table('mesa-1', 'visit-1', count);
    input.sessions[0].partySize = count;
    const { state } = advance(null, input);
    assert.equal(state.tables['mesa-1'].reportedCount, null, String(count));
    assert.equal(state.tables['mesa-1'].visualCount, 2, String(count));
  }
});

test('crowd caps do not alter the actual party count or table capacity', () => {
  const input = frozen(table('mesa-1', 'visit-1', 32));
  const { state } = advance(null, input);
  assert.equal(state.tables['mesa-1'].reportedCount, 32);
  assert.equal(state.tables['mesa-1'].visualCount, ARCADE_MAX_GUESTS);
  const bigger = advance(state, table('mesa-1', 'visit-1', 64));
  assert.equal(bigger.state.tables['mesa-1'].reportedCount, 64);
  assert.deepEqual(bigger.events, []);
  assert.equal(input.capacity, 4);
  assert.equal(input.sessions[0].partySize, 32);
});

test('historic sessions never supply count for the current session', () => {
  const input = table('mesa-1', 'current', 3);
  input.sessions = [{ id: 'old', partySize: 8, status: 'CLOSED' }];
  const { state } = advance(null, input);
  assert.equal(state.tables['mesa-1'].reportedCount, null);
  assert.equal(state.tables['mesa-1'].visualCount, 2);
});

test('late session identity and count hydrate without a second entrance', () => {
  const initial = advance(null, table('mesa-1', null, null)).state;
  const detailed = advance(initial, table('mesa-1', 'visit-1', 5));
  assert.deepEqual(detailed.events, []);
  assert.equal(detailed.state.tables['mesa-1'].groupId, initial.tables['mesa-1'].groupId);
  assert.deepEqual(detailed.state.tables['mesa-1'].guestIds.slice(0, 2), initial.tables['mesa-1'].guestIds);
  assert.equal(detailed.state.tables['mesa-1'].reportedCount, 5);
});

test('temporarily missing details do not erase known visit identity or flicker the crowd', () => {
  const initial = advance(null, table()).state;
  const missing = advance(initial, table('mesa-1', null, null));
  assert.equal(missing.state.tables['mesa-1'].visualCount, 4);
  assert.equal(missing.state.tables['mesa-1'].reportedCount, null);
  assert.equal(missing.state.tables['mesa-1'].sessionId, 'visit-1');
  assert.deepEqual(missing.events, []);
  const replacement = advance(missing.state, table('mesa-1', 'visit-2', 4));
  assert.deepEqual(replacement.events.map((event) => event.kind), ['exit', 'arrival']);
});

test('table transfers retain the same people and do not replay the doorway', () => {
  const initial = advance(null, table('mesa-1'), table('mesa-2', null, null, 'AVAILABLE')).state;
  const moved = advance(initial, table('mesa-1', null, null, 'DIRTY'), table('mesa-2'));
  assert.equal(moved.events.length, 1);
  assert.equal(moved.events[0].kind, 'transfer');
  assert.equal(moved.events[0].fromTableId, 'mesa-1');
  assert.equal(moved.events[0].toTableId, 'mesa-2');
  assert.deepEqual(moved.state.tables['mesa-2'].guestIds, initial.tables['mesa-1'].guestIds);
});

test('overlapping transfer snapshots never clone a session crowd', () => {
  const initial = advance(null, table('mesa-2')).state;
  const overlap = advance(initial, table('mesa-1'), table('mesa-2'));
  assert.equal(overlap.state.tables['mesa-1'].visualCount, 0);
  assert.equal(overlap.state.tables['mesa-2'].visualCount, 4);
  assert.deepEqual(overlap.events, []);
  const completed = advance(overlap.state, table('mesa-1'), table('mesa-2', null, null, 'DIRTY'));
  assert.deepEqual(completed.events.map((event) => event.kind), ['transfer']);
  assert.deepEqual(completed.state.tables['mesa-1'].guestIds, initial.tables['mesa-2'].guestIds);
});

test('simultaneous session swaps match identities across the complete collection', () => {
  const initial = advance(null, table('mesa-1', 'visit-a', 2), table('mesa-2', 'visit-b', 3)).state;
  const swapped = advance(initial, table('mesa-1', 'visit-b', 3), table('mesa-2', 'visit-a', 2));
  assert.deepEqual(swapped.events.map((event) => event.kind), ['transfer', 'transfer']);
  assert.deepEqual(swapped.state.tables['mesa-1'].guestIds, initial.tables['mesa-2'].guestIds);
  assert.deepEqual(swapped.state.tables['mesa-2'].guestIds, initial.tables['mesa-1'].guestIds);
});

test('a transfer delivered after its source clears still reuses its guests without doorway replay', () => {
  const initial = advance(null, table('mesa-1'), table('mesa-2', null, null, 'AVAILABLE')).state;
  const sourceCleared = advance(initial, table('mesa-1', null, null, 'DIRTY'), table('mesa-2', null, null, 'AVAILABLE'));
  assert.equal(sourceCleared.events[0].kind, 'exit');
  const destination = advance(sourceCleared.state, table('mesa-1', null, null, 'DIRTY'), table('mesa-2'));
  assert.deepEqual(destination.events.map((event) => event.kind), ['transfer']);
  assert.deepEqual(destination.state.tables['mesa-2'].guestIds, initial.tables['mesa-1'].guestIds);
  assert.equal(destination.state.recentDepartures.length, 0);
});

test('recent transfer identities are bounded and do not retain an unbounded shift history', () => {
  let state = advance(null, table('mesa-1', null, null, 'AVAILABLE')).state;
  for (let index = 0; index < 40; index++) {
    state = advance(state, table('mesa-1', `visit-${index}`)).state;
    state = advance(state, table('mesa-1', null, null, 'DIRTY')).state;
  }
  assert.equal(state.recentDepartures.length, 24);
  assert.equal(state.tables['mesa-1'].visualCount, 0);
});

test('rapid open, count and close updates give distinct event IDs without mutating prior data', () => {
  const input = frozen(table('mesa-1', null, null, 'AVAILABLE'));
  let state = frozen(advance(null, input).state);
  const allEvents = [];
  for (const snapshot of [table('mesa-1', 'visit-1', 2), table(), table('mesa-1', null, null, 'DIRTY'), table()]) {
    const oldJson = JSON.stringify(state), tableJson = JSON.stringify(snapshot);
    const next = advance(state, frozen(snapshot));
    assert.equal(JSON.stringify(state), oldJson);
    assert.equal(JSON.stringify(snapshot), tableJson);
    allEvents.push(...next.events); state = frozen(next.state);
  }
  assert.equal(new Set(allEvents.map((event) => event.id)).size, allEvents.length);
  assert.deepEqual(allEvents.map((event) => event.kind), ['arrival', 'arrival', 'exit', 'arrival']);
});

test('deleted tables clear their crowd and table ordering cannot replay events', () => {
  const initial = advance(null, table('mesa-1', 'visit-a'), table('mesa-2', 'visit-b')).state;
  assert.strictEqual(advance(initial, table('mesa-2', 'visit-b'), table('mesa-1', 'visit-a')).state, initial);
  const removed = advance(initial, table('mesa-2', 'visit-b'));
  assert.equal(removed.state.tables['mesa-1'], undefined);
  assert.equal(removed.events[0].kind, 'exit');
  assert.equal(removed.events[0].fromTableId, 'mesa-1');
});

test('doorway anchors use this room and its frontmost door, with a bounded fallback', () => {
  const room = { id: 'main', width: 1300, depth: 980 };
  const object = (id, x, y, roomId = 'main', kind = 'door') => ({ id, x, y, appearance: { roomId, kind } });
  const input = frozen([
    object('back-door', 400, 0), object('front-door', 640, 970),
    object('side-door', 0, 500), object('other-room-door', 650, 980, 'terrace'),
    object('not-a-door', 650, 979, 'main', 'window'),
  ]);
  assert.deepEqual(resolveArcadeEntry(room, input), { x: 640, y: 970, doorId: 'front-door' });
  assert.deepEqual(resolveArcadeEntry(room, []), { x: 650, y: 980, doorId: null });
  assert.deepEqual(resolveArcadeEntry(room, [object('outside', -50, 9999)]), { x: 0, y: 980, doorId: 'outside' });
  assert.deepEqual(resolveArcadeEntry(room, [object('invalid', NaN, Infinity)]), { x: 650, y: 980, doorId: null });
});
