import {
  AI_CHAT_DEADLINE_MS,
  AI_CHAT_CANCELLATION_POLL_MS,
  AI_CHAT_TOOL_TIMEOUT_MS,
  aiToolTimeoutMs,
  ChatExecutionGovernorService,
  withAiToolTimeout,
} from './chat-execution-governor.service';
import {
  AI_CHAT_TOOL_CATALOG,
  type AiToolPolicy,
} from '../tools/ai-tool.registry';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

describe('ChatExecutionGovernorService', () => {
  afterEach(() => jest.useRealTimers());

  it('deduplicates the same owner and idempotency key', async () => {
    const service = new ChatExecutionGovernorService();
    const operation = jest.fn().mockResolvedValue({ answer: 'ok' });
    const input = {
      tenantId: 'tenant-1',
      subjectId: 'user-1',
      requestId: 'request-1',
      idempotencyKey: 'idem-12345678',
    };

    const [first, replay] = await Promise.all([
      service.run(input, operation),
      service.run(input, operation),
    ]);

    expect(first).toEqual(replay);
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('allows only two concurrent provider executions per tenant', async () => {
    const service = new ChatExecutionGovernorService();
    const gates = [deferred<void>(), deferred<void>(), deferred<void>()];
    const twoStarted = deferred<void>();
    const thirdStarted = deferred<void>();
    let active = 0;
    let peak = 0;
    let started = 0;
    const calls = gates.map((gate, index) =>
      service.run(
        {
          tenantId: 'tenant-1',
          subjectId: `user-${index}`,
          requestId: `request-${index}`,
          idempotencyKey: `idem-1234567${index}`,
        },
        async () => {
          started += 1;
          active += 1;
          peak = Math.max(peak, active);
          if (started === 2) twoStarted.resolve();
          if (started === 3) thirdStarted.resolve();
          await gate.promise;
          active -= 1;
          return index;
        },
      ),
    );

    await twoStarted.promise;
    expect(started).toBe(2);
    expect(peak).toBe(2);
    gates[0].resolve();
    await thirdStarted.promise;
    expect(active).toBe(2);
    gates[1].resolve();
    gates[2].resolve();
    await expect(Promise.all(calls)).resolves.toEqual([0, 1, 2]);
    expect(peak).toBe(2);
  });

  it('rate-limits one noisy user without consuming another user budget', async () => {
    const service = new ChatExecutionGovernorService();
    for (let index = 0; index < 8; index += 1) {
      await service.run(
        {
          tenantId: 'tenant-1',
          subjectId: 'user-noisy',
          requestId: `request-${index}`,
          idempotencyKey: `idem-noisy-${index}`,
        },
        () => Promise.resolve(index),
      );
    }

    await expect(
      service.run(
        {
          tenantId: 'tenant-1',
          subjectId: 'user-noisy',
          requestId: 'request-over-limit',
          idempotencyKey: 'idem-noisy-over-limit',
        },
        () => Promise.resolve(9),
      ),
    ).rejects.toMatchObject({ status: 429 });
    await expect(
      service.run(
        {
          tenantId: 'tenant-1',
          subjectId: 'user-other',
          requestId: 'request-other',
          idempotencyKey: 'idem-other',
        },
        () => Promise.resolve(1),
      ),
    ).resolves.toBe(1);
  });

  it('cancels only a request owned by the same tenant and subject', async () => {
    const service = new ChatExecutionGovernorService();
    const running = service.run(
      {
        tenantId: 'tenant-1',
        subjectId: 'user-1',
        requestId: 'request-1',
        idempotencyKey: 'idem-12345678',
      },
      (signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(abortReason(signal)), {
            once: true,
          });
        }),
    );

    expect(
      service.cancel({
        tenantId: 'tenant-1',
        subjectId: 'user-2',
        requestId: 'request-1',
      }),
    ).toBe(false);
    expect(
      service.cancel({
        tenantId: 'tenant-1',
        subjectId: 'user-1',
        requestId: 'request-1',
      }),
    ).toBe(true);
    await expect(running).rejects.toMatchObject({
      response: { code: 'AI_CHAT_CANCELLED' },
    });
  });

  it('observes a cancellation persisted by another API instance', async () => {
    jest.useFakeTimers();
    const service = new ChatExecutionGovernorService();
    let remoteCancellation = false;
    const running = service.run(
      {
        tenantId: 'tenant-1',
        subjectId: 'user-1',
        requestId: 'request-remote',
        idempotencyKey: 'idem-remote',
      },
      (signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(abortReason(signal)), {
            once: true,
          });
        }),
      () => Promise.resolve(remoteCancellation),
    );
    const rejected = expect(running).rejects.toMatchObject({
      response: { code: 'AI_CHAT_CANCELLED' },
    });

    await jest.advanceTimersByTimeAsync(AI_CHAT_CANCELLATION_POLL_MS);
    remoteCancellation = true;
    await jest.advanceTimersByTimeAsync(AI_CHAT_CANCELLATION_POLL_MS);

    await rejected;
  });

  it('enforces the total deadline even when the provider ignores AbortSignal', async () => {
    jest.useFakeTimers();
    const service = new ChatExecutionGovernorService();
    const running = service.run(
      {
        tenantId: 'tenant-1',
        subjectId: 'user-1',
        requestId: 'request-slow',
        idempotencyKey: 'idem-slow-12345678',
      },
      () => new Promise<never>(() => undefined),
    );
    const rejected = expect(running).rejects.toMatchObject({
      response: { code: 'AI_CHAT_DEADLINE_EXCEEDED' },
    });

    await jest.advanceTimersByTimeAsync(AI_CHAT_DEADLINE_MS);

    await rejected;
  });

  it('rejects a reused request key with a different fingerprint before an in-flight or completed replay', async () => {
    const service = new ChatExecutionGovernorService();
    const operation = deferred<string>();
    const input = {
      tenantId: 'tenant-fingerprint',
      subjectId: 'owner',
      requestId: 'request',
      idempotencyKey: 'same-key',
      requestFingerprint: 'sha256-original',
    };
    const first = service.run(input, () => operation.promise);
    const other = jest.fn().mockResolvedValue('wrong');
    const replayObserver = jest.fn();
    await expect(
      service.run(
        { ...input, requestFingerprint: 'sha256-changed' },
        other,
        undefined,
        undefined,
        replayObserver,
      ),
    ).rejects.toMatchObject({
      response: { code: 'AI_CHAT_REQUEST_PAYLOAD_MISMATCH' },
    });
    operation.resolve('saved');
    await expect(first).resolves.toBe('saved');
    await expect(
      service.run({ ...input, requestFingerprint: 'sha256-changed' }, other),
    ).rejects.toMatchObject({
      response: { code: 'AI_CHAT_REQUEST_PAYLOAD_MISMATCH' },
    });
    await expect(service.run(input, other)).resolves.toBe('saved');
    expect(other).not.toHaveBeenCalled();
    expect(replayObserver).not.toHaveBeenCalled();
  });

  it('starts a reconnect transport without rerunning work even when its observer has closed', async () => {
    const service = new ChatExecutionGovernorService();
    const gate = deferred<string>();
    const operation = jest.fn(() => gate.promise);
    const input = {
      tenantId: 'tenant-1',
      subjectId: 'user-1',
      requestId: 'reconnect',
      idempotencyKey: 'same-key',
    };
    const first = service.run(input, operation);
    const observer = jest.fn(() => {
      throw new Error('transport closed');
    });
    const replay = service.run(
      input,
      operation,
      undefined,
      undefined,
      observer,
    );
    expect(observer).toHaveBeenCalledTimes(1);
    gate.resolve('saved');
    await expect(Promise.all([first, replay])).resolves.toEqual([
      'saved',
      'saved',
    ]);
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('allows a deep question beyond the ordinary and web deadlines', async () => {
    jest.useFakeTimers();
    const service = new ChatExecutionGovernorService();
    const completed = deferred<string>();
    const operation = jest.fn((_signal: AbortSignal, deadlineAt: Date) => {
      expect(deadlineAt.getTime() - Date.now()).toBe(120_000);
      return completed.promise;
    });
    const running = service.run(
      {
        tenantId: 'deep-tenant',
        subjectId: 'owner',
        requestId: 'deep-request',
        idempotencyKey: 'deep-idempotency',
        deadlineMs: 120_000,
      },
      operation,
    );
    await jest.advanceTimersByTimeAsync(90_000);
    expect(operation.mock.calls[0][0].aborted).toBe(false);
    completed.resolve('deep answer');
    await expect(running).resolves.toBe('deep answer');
  });

  it('keeps two ignored providers occupying tenant slots until they settle', async () => {
    jest.useFakeTimers();
    const service = new ChatExecutionGovernorService();
    const ignored = [deferred<number>(), deferred<number>()];
    let thirdStarted = false;
    const first = service.run(
      {
        tenantId: 'tenant-orphan',
        subjectId: 'user-1',
        requestId: 'request-orphan-1',
        idempotencyKey: 'idem-orphan-1',
      },
      () => ignored[0].promise,
    );
    const second = service.run(
      {
        tenantId: 'tenant-orphan',
        subjectId: 'user-2',
        requestId: 'request-orphan-2',
        idempotencyKey: 'idem-orphan-2',
      },
      () => ignored[1].promise,
    );
    await flushMicrotasks();
    const firstRejected = expect(first).rejects.toMatchObject({
      response: { code: 'AI_CHAT_DEADLINE_EXCEEDED' },
    });
    const secondRejected = expect(second).rejects.toMatchObject({
      response: { code: 'AI_CHAT_DEADLINE_EXCEEDED' },
    });
    await jest.advanceTimersByTimeAsync(AI_CHAT_DEADLINE_MS);
    await Promise.all([firstRejected, secondRejected]);

    const third = service.run(
      {
        tenantId: 'tenant-orphan',
        subjectId: 'user-3',
        requestId: 'request-orphan-3',
        idempotencyKey: 'idem-orphan-3',
      },
      () => {
        thirdStarted = true;
        return Promise.resolve(3);
      },
    );
    await flushMicrotasks();
    expect(thirdStarted).toBe(false);

    ignored[0].resolve(1);
    await flushMicrotasks();
    await expect(third).resolves.toBe(3);
    expect(thirdStarted).toBe(true);
    ignored[1].resolve(2);
    await flushMicrotasks();
  });

  it('runs the persistent abort fence before returning a timeout', async () => {
    jest.useFakeTimers();
    const service = new ChatExecutionGovernorService();
    const ignored = deferred<void>();
    const onAbort = jest.fn().mockResolvedValue(undefined);
    const running = service.run(
      {
        tenantId: 'tenant-1',
        subjectId: 'user-1',
        requestId: 'request-terminal',
        idempotencyKey: 'idem-terminal',
      },
      () => ignored.promise,
      undefined,
      onAbort,
    );
    const rejected = expect(running).rejects.toMatchObject({
      response: { code: 'AI_CHAT_DEADLINE_EXCEEDED' },
    });
    await jest.advanceTimersByTimeAsync(AI_CHAT_DEADLINE_MS);
    await rejected;
    expect(onAbort).toHaveBeenCalledWith(expect.any(AbortSignal));
    ignored.resolve();
    await flushMicrotasks();
  });

  it('fails a slow read-only tool within its own timeout', async () => {
    jest.useFakeTimers();
    const running = withAiToolTimeout(
      new AbortController().signal,
      () => new Promise<never>(() => undefined),
      50,
    );
    const rejected = expect(running).rejects.toMatchObject({ status: 408 });

    await jest.advanceTimersByTimeAsync(50);

    await rejected;
  });

  it('resolves every catalog tool to its own declared timeout', () => {
    for (const policy of AI_CHAT_TOOL_CATALOG) {
      expect(aiToolTimeoutMs(policy.definition.name)).toBe(policy.timeoutMs);
    }
    expect(aiToolTimeoutMs('tool_outside_catalog')).toBe(
      AI_CHAT_TOOL_TIMEOUT_MS,
    );
  });

  it('times out a tool with a smaller declared budget before the global one', async () => {
    jest.useFakeTimers();
    const declaredMs = 1_000;
    expect(declaredMs).toBeLessThan(AI_CHAT_TOOL_TIMEOUT_MS);
    const catalog: readonly AiToolPolicy[] = [
      {
        definition: {
          name: 'fast_budget_tool',
          description: 'ferramenta com orçamento curto',
          parameters: {
            type: 'object',
            properties: {},
            required: [],
            additionalProperties: false,
          },
          strict: true,
        },
        permissions: ['report.view'],
        owner: 'core-ai',
        timeoutMs: declaredMs,
        risk: 'read_only',
      },
    ];
    const signal = new AbortController().signal;
    const never = () => new Promise<never>(() => undefined);

    const declared = withAiToolTimeout(
      signal,
      never,
      aiToolTimeoutMs('fast_budget_tool', catalog),
    );
    const fallback = withAiToolTimeout(
      signal,
      never,
      aiToolTimeoutMs('tool_outside_catalog', catalog),
    );
    const declaredRejected = expect(declared).rejects.toMatchObject({
      status: 408,
    });
    let fallbackSettled = false;
    const fallbackRejected = expect(
      fallback.finally(() => {
        fallbackSettled = true;
      }),
    ).rejects.toMatchObject({ status: 408 });

    await jest.advanceTimersByTimeAsync(declaredMs);
    await declaredRejected;
    expect(fallbackSettled).toBe(false);

    await jest.advanceTimersByTimeAsync(AI_CHAT_TOOL_TIMEOUT_MS - declaredMs);
    await fallbackRejected;
    expect(fallbackSettled).toBe(true);
  });
});

function abortReason(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  return reason instanceof Error ? reason : new Error('AI_CHAT_ABORTED');
}
