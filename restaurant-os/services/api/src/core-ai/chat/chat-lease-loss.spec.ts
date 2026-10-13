import { ChatExecutionGovernorService } from './chat-execution-governor.service';
import {
  ChatDistributedAdmissionService,
  DISTRIBUTED_LEASE_MS,
  DISTRIBUTED_LEASE_RENEW_MS,
} from './chat-distributed-admission.service';

const input = {
  tenantId: 't',
  subjectId: 'u',
  requestId: 'r',
  idempotencyKey: 'i',
  deadlineMs: 120_000,
};
describe('distributed chat ownership loss', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  function setup(
    renew: () => Promise<boolean>,
    expiry = Date.now() + DISTRIBUTED_LEASE_MS,
  ) {
    const distributed = {
      consumeUserRate: jest.fn().mockResolvedValue(undefined),
      acquireTenant: jest.fn().mockResolvedValue({
        tenantId: 't',
        slot: 0,
        leaseToken: 'token',
        leaseExpiresAt: new Date(expiry),
      }),
      renewTenant: jest.fn(renew),
      releaseTenant: jest.fn().mockResolvedValue(undefined),
    };
    return {
      distributed,
      governor: new ChatExecutionGovernorService(
        distributed as unknown as ChatDistributedAdmissionService,
      ),
    };
  }
  it.each(['lost', 'error', 'hang'])(
    'aborts and persists the terminal fence when renewal %s',
    async (mode) => {
      const { governor, distributed } = setup(() =>
        mode === 'error'
          ? Promise.reject(new Error('db'))
          : mode === 'hang'
            ? new Promise(() => undefined)
            : Promise.resolve(false),
      );
      let signal: AbortSignal | undefined;
      const fence = jest.fn().mockResolvedValue(undefined);
      const running = governor.run(
        input,
        (received) => {
          signal = received;
          return new Promise((_resolve, reject) =>
            received.addEventListener(
              'abort',
              () => {
                const reason: unknown = received.reason;
                reject(
                  reason instanceof Error ? reason : new Error(String(reason)),
                );
              },
              { once: true },
            ),
          );
        },
        undefined,
        fence,
      );
      const rejected = expect(running).rejects.toMatchObject({
        status: 503,
        response: { code: 'AI_CHAT_LEASE_LOST' },
      });
      await jest.advanceTimersByTimeAsync(
        mode === 'hang'
          ? DISTRIBUTED_LEASE_MS - 1_000
          : DISTRIBUTED_LEASE_RENEW_MS,
      );
      await rejected;
      expect(signal?.aborted).toBe(true);
      expect(fence).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(40_000);
      expect(distributed.renewTenant).toHaveBeenCalledTimes(1);
      expect(distributed.releaseTenant).toHaveBeenCalledTimes(1);
    },
  );
  it('keeps an acknowledged lease beyond its first expiry and releases once', async () => {
    const { governor, distributed } = setup(() => Promise.resolve(true));
    let finish!: () => void;
    let signal!: AbortSignal;
    const running = governor.run(input, (received) => {
      signal = received;
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    });
    await jest.advanceTimersByTimeAsync(61_000);
    expect(signal.aborted).toBe(false);
    finish();
    await running;
    expect(distributed.releaseTenant).toHaveBeenCalledTimes(1);
  });
  it('never starts provider work after delayed acquisition returns an expired lease', async () => {
    const { governor } = setup(() => Promise.resolve(true), Date.now() - 1);
    const operation = jest.fn().mockResolvedValue('unsafe');
    await expect(governor.run(input, operation)).rejects.toMatchObject({
      response: { code: 'AI_CHAT_LEASE_LOST' },
    });
    expect(operation).not.toHaveBeenCalled();
  });
});
