import { decideKernelJournal } from './idempotency-kernel-state';

const expected = { requestHash: 'a'.repeat(64), fingerprintVersion: 1 };
const now = new Date('2026-08-12T12:00:00.000Z');

describe('idempotency kernel state machine', () => {
  it('executes a key that has no journal', () => {
    expect(decideKernelJournal(null, expected, now)).toEqual({
      action: 'EXECUTE_NEW',
    });
  });

  it('replays only an exact versioned fingerprint', () => {
    expect(
      decideKernelJournal(
        {
          status: 'COMPLETED',
          requestHash: expected.requestHash,
          fingerprintVersion: 1,
          leaseExpiresAt: null,
        },
        expected,
        now,
      ),
    ).toEqual({ action: 'REPLAY' });
    expect(
      decideKernelJournal(
        {
          status: 'COMPLETED',
          requestHash: 'b'.repeat(64),
          fingerprintVersion: 1,
          leaseExpiresAt: null,
        },
        expected,
        now,
      ),
    ).toEqual({ action: 'CONFLICT_FINGERPRINT' });
    expect(
      decideKernelJournal(
        {
          status: 'COMPLETED',
          requestHash: expected.requestHash,
          fingerprintVersion: null,
          leaseExpiresAt: null,
        },
        expected,
        now,
      ),
    ).toEqual({ action: 'CONFLICT_FINGERPRINT' });
  });

  it('waits on an active lease and reclaims an expired one', () => {
    const snapshot = {
      status: 'IN_PROGRESS' as const,
      requestHash: expected.requestHash,
      fingerprintVersion: 1,
      leaseExpiresAt: new Date(now.getTime() + 1),
    };
    expect(decideKernelJournal(snapshot, expected, now)).toEqual({
      action: 'WAIT',
    });
    expect(
      decideKernelJournal(
        { ...snapshot, leaseExpiresAt: new Date(now.getTime() - 1) },
        expected,
        now,
      ),
    ).toEqual({ action: 'EXECUTE_RECLAIM' });
  });

  it('retries only the explicit retryable state, never legacy FAILED', () => {
    expect(
      decideKernelJournal(
        {
          status: 'FAILED_RETRYABLE',
          requestHash: expected.requestHash,
          fingerprintVersion: 1,
          leaseExpiresAt: null,
        },
        expected,
        now,
      ),
    ).toEqual({ action: 'EXECUTE_RECLAIM' });
    expect(
      decideKernelJournal(
        {
          status: 'FAILED',
          requestHash: expected.requestHash,
          fingerprintVersion: null,
          leaseExpiresAt: null,
        },
        expected,
        now,
      ),
    ).toEqual({ action: 'OUTCOME_UNKNOWN' });
  });
});
