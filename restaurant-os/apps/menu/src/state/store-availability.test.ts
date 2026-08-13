import assert from 'node:assert/strict';
import test from 'node:test';

import {
  availabilityAt,
  observeAvailability,
  staleAvailability,
} from './store-availability.ts';

test('loja nasce unknown e resposta aberta sem relogio autoritativo nao autoriza', () => {
  assert.equal(
    observeAvailability(
      {
        open: true,
        reason: null,
        nextOpenAt: null,
        serverNow: 'invalido',
        staleAfter: 'invalido',
      },
      10,
    ).state,
    'unknown',
  );
});

test('serverNow e staleAfter viram prazo monotonic independente do relogio civil', () => {
  const response = {
    open: true,
    reason: null,
    nextOpenAt: null,
    serverNow: '2026-08-12T10:00:00.000Z',
    staleAfter: '2026-08-12T10:00:25.000Z',
  };
  const phoneTwoHoursLate = observeAvailability(response, 1_000);
  const phoneTwoHoursAhead = observeAvailability(response, 1_000);
  assert.deepEqual(phoneTwoHoursLate, phoneTwoHoursAhead);
  assert.equal(availabilityAt(phoneTwoHoursLate, 25_999), 'open');
  assert.equal(availabilityAt(phoneTwoHoursLate, 26_000), 'stale');
});

test('fechada e segura; falha posterior vira stale e continua fail-closed', () => {
  const closed = observeAvailability(
    {
      open: false,
      reason: 'CLOSED_BY_SCHEDULE',
      nextOpenAt: '2026-08-12T11:00:00.000Z',
      serverNow: '2026-08-12T10:00:00.000Z',
      staleAfter: '2026-08-12T10:00:25.000Z',
    },
    50,
  );
  assert.equal(closed.state, 'closed');
  assert.equal(closed.reason, 'CLOSED_BY_SCHEDULE');
  assert.equal(closed.nextOpenAt, '2026-08-12T11:00:00.000Z');
  assert.equal(staleAvailability(closed).state, 'stale');
});
