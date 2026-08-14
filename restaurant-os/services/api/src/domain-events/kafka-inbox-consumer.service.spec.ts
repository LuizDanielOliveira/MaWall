import { TenantContextService } from '../database/tenant-context.service';
import {
  assertKafkaRouting,
  buildKafkaValidationDeadLetter,
  classifyInboxProcessingError,
  KafkaInboxConsumerService,
  parseKafkaIntegrationEvent,
  parseKafkaPartitionKey,
  scheduleFatalWorkerRestart,
} from './kafka-inbox-consumer.service';
import {
  InboxEnvelopeConflictError,
  InboxForeignKeyViolationError,
  InvalidInboxDeliveryError,
} from './inbox.service';
import { KafkaInboxDeliveryConflictError } from './kafka-inbox-attempt.service';

const envelope = {
  envelopeVersion: 2,
  id: 'event-store-1',
  deliveryId: 'delivery-1',
  identityVersion: 'event-store-v1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  eventType: 'order.created',
  eventVersion: 1,
  aggregateType: 'Order',
  aggregateId: 'order-1',
  payload: { id: 'order-1' },
  metadata: {},
  createdAt: '2026-07-14T00:00:00.000Z',
};

describe('KafkaInboxConsumer envelope', () => {
  it('aceita o contrato v2 com identidade separada', () => {
    expect(
      parseKafkaIntegrationEvent(Buffer.from(JSON.stringify(envelope))),
    ).toEqual(envelope);
  });

  it('rejeita JSON invalido, envelope grande e identityVersion desconhecida', () => {
    expect(() => parseKafkaIntegrationEvent(Buffer.from('{'))).toThrow(
      'not valid JSON',
    );
    expect(() =>
      parseKafkaIntegrationEvent(Buffer.from(JSON.stringify(envelope)), 10),
    ).toThrow('size is invalid');
    expect(() =>
      parseKafkaIntegrationEvent(
        Buffer.from(
          JSON.stringify({ ...envelope, identityVersion: 'untrusted' }),
        ),
      ),
    ).toThrow('identityVersion is invalid');
  });

  it('valida UTF-8 e controles na partition key', () => {
    expect(parseKafkaPartitionKey(Buffer.from('tenant-1:order-1'))).toBe(
      'tenant-1:order-1',
    );
    expect(() => parseKafkaPartitionKey(Buffer.from([0xff]))).toThrow(
      'not valid UTF-8',
    );
    expect(() => parseKafkaPartitionKey(Buffer.from('bad\nkey'))).toThrow(
      'text field is invalid',
    );
  });

  it('vincula topic e partition key ao agregado do envelope', () => {
    const key = 'tenant-1:branch-1:Order:order-1';
    expect(() => assertKafkaRouting('orders.v1', key, envelope)).not.toThrow();
    expect(() => assertKafkaRouting('billing.v1', key, envelope)).toThrow(
      'routing is invalid',
    );
    expect(() =>
      assertKafkaRouting(
        'orders.v1',
        'tenant-2:branch-1:Order:order-1',
        envelope,
      ),
    ).toThrow('routing is invalid');
  });

  it('gera DLQ correlacionavel sem copiar payload, key ou mensagem de erro', () => {
    const secretPayload = Buffer.from('customer-secret-sentinel');
    const secretKey = Buffer.from('tenant-secret-sentinel');
    const first = buildKafkaValidationDeadLetter({
      topic: 'restaurant.orders.v1',
      partition: 2,
      offset: '41',
      value: secretPayload,
      key: secretKey,
      error: new Error('private-error-sentinel'),
    });
    const second = buildKafkaValidationDeadLetter({
      topic: 'restaurant.orders.v1',
      partition: 2,
      offset: '41',
      value: secretPayload,
      key: secretKey,
      error: new Error('private-error-sentinel'),
    });
    const conflicting = buildKafkaValidationDeadLetter({
      topic: 'restaurant.orders.v1',
      partition: 2,
      offset: '41',
      value: Buffer.from('different-delivery'),
      key: secretKey,
      error: new Error('private-error-sentinel'),
    });
    const serialized = JSON.stringify(first);

    expect(first.deliveryFingerprint).toBe(second.deliveryFingerprint);
    expect(first.deliveryFingerprint).not.toBe(conflicting.deliveryFingerprint);
    expect(first.value.byteLength).toBe(secretPayload.byteLength);
    expect(serialized).not.toContain(secretPayload.toString());
    expect(serialized).not.toContain(secretKey.toString());
    expect(serialized).not.toContain('private-error-sentinel');
  });
});

describe('KafkaInboxConsumer Inbox error classification', () => {
  it.each([
    new InvalidInboxDeliveryError(),
    new InboxEnvelopeConflictError(),
    new InboxForeignKeyViolationError(),
  ])('reconhece %s como permanente', (error) => {
    expect(classifyInboxProcessingError(error)).toBe('permanent');
  });

  it('reconhece indisponibilidade, deadlock e causa de rede como transientes', () => {
    expect(
      classifyInboxProcessingError(
        Object.assign(new Error('database unavailable'), { code: 'P1001' }),
      ),
    ).toBe('transient');
    expect(
      classifyInboxProcessingError(
        Object.assign(new Error('deadlock'), { code: '40P01' }),
      ),
    ).toBe('transient');
    expect(
      classifyInboxProcessingError(
        Object.assign(new Error('wrapped'), {
          cause: Object.assign(new Error('socket'), { code: 'ECONNRESET' }),
        }),
      ),
    ).toBe('transient');
    expect(classifyInboxProcessingError(new Error('application bug'))).toBe(
      'unknown',
    );
  });
});

describe('KafkaInboxConsumer poison-pill handling', () => {
  function fixture(unknownFailureLimit = 3) {
    const commitOffsets = jest.fn().mockResolvedValue(undefined);
    const seek = jest.fn();
    const send = jest.fn().mockResolvedValue([]);
    const inbox = {
      process: jest.fn().mockResolvedValue({ outcome: 'processed' }),
    };
    const quarantinePersisted = jest.fn();
    const attempts = {
      inspectDelivery: jest.fn().mockResolvedValue(null),
      clearMatchingRetryingAfterInboxSuccess: jest
        .fn()
        .mockResolvedValue({ outcome: 'deleted' }),
      recordFailure: jest
        .fn()
        .mockResolvedValue({ attemptCount: 1, status: 'RETRYING' }),
      publishAndMarkQuarantined: jest.fn(
        async (_input: unknown, publish: () => Promise<void>) => {
          await publish();
          quarantinePersisted();
          return {
            attemptCount: 3,
            status: 'QUARANTINED',
            published: true,
          };
        },
      ),
    };
    const realtime = {
      publishIntegrationInvalidation: jest.fn().mockResolvedValue(undefined),
      writeHeartbeat: jest.fn().mockResolvedValue(undefined),
    };
    const config = {
      get: jest.fn((key: string) => {
        if (key === 'KAFKA_CONSUMER_UNKNOWN_FAILURE_LIMIT') {
          return unknownFailureLimit;
        }
        // Backoff minimo para o park nao segurar a suite.
        if (key === 'KAFKA_CONSUMER_PARK_BACKOFF_INITIAL_MS') return 1;
        if (key === 'KAFKA_CONSUMER_PARK_BACKOFF_MAX_MS') return 2;
        return undefined;
      }),
    };
    const tenantContext = new TenantContextService();
    const runWithTenantScope = jest.spyOn(tenantContext, 'runWithTenantScope');
    const service = new KafkaInboxConsumerService(
      config as never,
      inbox as never,
      attempts as never,
      realtime as never,
      tenantContext,
    );
    const fatalRestart = jest
      .spyOn(
        service as unknown as { scheduleFatalRestart(): void },
        'scheduleFatalRestart' as never,
      )
      .mockImplementation((() => undefined) as never);
    const internals = service as unknown as {
      consumer: { commitOffsets: typeof commitOffsets; seek: typeof seek };
      deadLetterProducer: { send: typeof send };
      groupId: string;
      dlqTopic: string;
      consume(
        topic: string,
        partition: number,
        message: Record<string, unknown>,
        heartbeat: () => Promise<void>,
      ): Promise<void>;
      deliver(delivery: {
        topic: string;
        partition: number;
        message: Record<string, unknown>;
        heartbeat: () => Promise<void>;
      }): Promise<void>;
    };
    internals.consumer = { commitOffsets, seek };
    internals.deadLetterProducer = { send };
    internals.groupId = 'restaurant-os.realtime-v1';
    internals.dlqTopic = 'restaurant.consumer.dlq.v1';
    return {
      internals,
      commitOffsets,
      seek,
      send,
      inbox,
      attempts,
      quarantinePersisted,
      realtime,
      runWithTenantScope,
      tenantContext,
      fatalRestart,
    };
  }

  const validMessage = (offset = '8') => ({
    offset,
    key: Buffer.from('tenant-1:branch-1:Order:order-1'),
    value: Buffer.from(JSON.stringify(envelope)),
  });

  const inspectedAttempt = (
    status: 'RETRYING' | 'QUARANTINED',
    matchesDelivery: boolean,
    offset: string,
  ) => ({
    attemptCount: 3,
    status,
    matchesDelivery,
    existingKey: {
      tenantId: matchesDelivery ? envelope.tenantId : 'tenant-original',
      branchId: matchesDelivery ? envelope.branchId : 'branch-original',
      consumer: 'restaurant-os.realtime-v1',
      topic: 'orders.v1',
      partition: 0,
      offset,
      deliveryFingerprint: 'd'.repeat(64),
    },
  });

  it('publica envelope invalido e avanca offset somente depois do DLQ ack', async () => {
    const {
      internals,
      commitOffsets,
      send,
      inbox,
      attempts,
      realtime,
      runWithTenantScope,
    } = fixture();

    await internals.consume(
      'restaurant.orders.v1',
      0,
      {
        offset: '7',
        key: Buffer.from('tenant-1:order-1'),
        value: Buffer.from('{customer-secret-sentinel'),
      },
      jest.fn().mockResolvedValue(undefined),
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(send.mock.calls[0])).not.toContain(
      'customer-secret-sentinel',
    );
    expect(commitOffsets).toHaveBeenCalledWith([
      { topic: 'restaurant.orders.v1', partition: 0, offset: '8' },
    ]);
    expect(send.mock.invocationCallOrder[0]).toBeLessThan(
      commitOffsets.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    );
    expect(inbox.process).not.toHaveBeenCalled();
    expect(attempts.recordFailure).not.toHaveBeenCalled();
    expect(realtime.publishIntegrationInvalidation).not.toHaveBeenCalled();
    expect(runWithTenantScope).not.toHaveBeenCalled();
  });

  it('abre TenantScope somente depois de validar envelope e roteamento', async () => {
    const {
      internals,
      inbox,
      runWithTenantScope,
      tenantContext,
      commitOffsets,
    } = fixture();
    inbox.process.mockImplementationOnce(async () => {
      expect(tenantContext.current()?.scope).toMatchObject({
        kind: 'tenant',
        tenantId: envelope.tenantId,
        branchId: envelope.branchId,
        source: 'kafka',
      });
      return { outcome: 'processed' };
    });

    await internals.consume(
      'orders.v1',
      0,
      validMessage('9'),
      jest.fn().mockResolvedValue(undefined),
    );

    expect(runWithTenantScope).toHaveBeenCalledWith(
      {
        tenantId: envelope.tenantId,
        branchId: envelope.branchId,
        source: 'kafka',
      },
      expect.any(Function),
    );
    expect(commitOffsets).toHaveBeenCalledWith([
      { topic: 'orders.v1', partition: 0, offset: '10' },
    ]);
  });

  it('nunca envia indisponibilidade PostgreSQL ao DLQ nem ao contador', async () => {
    const { internals, commitOffsets, send, inbox, attempts } = fixture();
    const unavailable = Object.assign(new Error('database unavailable'), {
      code: 'P1001',
    });
    inbox.process.mockRejectedValueOnce(unavailable);

    await expect(
      internals.consume(
        'orders.v1',
        0,
        validMessage(),
        jest.fn().mockResolvedValue(undefined),
      ),
    ).rejects.toBe(unavailable);

    expect(attempts.recordFailure).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(commitOffsets).not.toHaveBeenCalled();
  });

  it.each([
    ['delivery invalida', new InvalidInboxDeliveryError()],
    ['envelope conflitante', new InboxEnvelopeConflictError()],
    ['FK de receipt invalida', new InboxForeignKeyViolationError()],
  ])('quarentena erro Inbox permanente: %s', async (_label, error) => {
    const { internals, commitOffsets, send, inbox, attempts } = fixture();
    inbox.process.mockRejectedValueOnce(error);

    await internals.consume(
      'orders.v1',
      0,
      validMessage('10'),
      jest.fn().mockResolvedValue(undefined),
    );

    const deadLetter = sentDeadLetter(send);
    expect(deadLetter.classification).toBe('inbox-permanent');
    expect(attempts.recordFailure).not.toHaveBeenCalled();
    expect(send.mock.invocationCallOrder[0]).toBeLessThan(
      commitOffsets.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    );
  });

  it('mantem erro desconhecido sem DLQ/commit antes do limite duravel', async () => {
    const { internals, commitOffsets, send, inbox, attempts } = fixture();
    const unknown = new Error('unexpected handler bug');
    inbox.process.mockRejectedValueOnce(unknown);

    await expect(
      internals.consume(
        'orders.v1',
        0,
        validMessage('11'),
        jest.fn().mockResolvedValue(undefined),
      ),
    ).rejects.toBe(unknown);

    const recordCall = attempts.recordFailure.mock.calls[0] as unknown as [
      {
        tenantId: string;
        branchId: string | null;
        consumer: string;
        topic: string;
        partition: number;
        offset: string;
        deliveryFingerprint: string;
        errorFingerprint: string;
      },
    ];
    expect(recordCall[0]).toMatchObject({
      tenantId: envelope.tenantId,
      branchId: envelope.branchId,
      consumer: 'restaurant-os.realtime-v1',
      topic: 'orders.v1',
      partition: 0,
      offset: '11',
    });
    expect(recordCall[0].deliveryFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(recordCall[0].errorFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(send).not.toHaveBeenCalled();
    expect(commitOffsets).not.toHaveBeenCalled();
  });

  it('no limite confirma DLQ, marca QUARANTINED e so entao commita', async () => {
    const {
      internals,
      commitOffsets,
      send,
      inbox,
      attempts,
      quarantinePersisted,
    } = fixture();
    inbox.process.mockRejectedValueOnce(new Error('repeatable unknown'));
    attempts.recordFailure.mockResolvedValueOnce({
      attemptCount: 3,
      status: 'RETRYING',
    });

    await internals.consume(
      'orders.v1',
      0,
      validMessage('12'),
      jest.fn().mockResolvedValue(undefined),
    );

    expect(sentDeadLetter(send)).toMatchObject({
      classification: 'inbox-attempts-exhausted',
      attemptCount: 3,
    });
    expect(send.mock.invocationCallOrder[0]).toBeLessThan(
      quarantinePersisted.mock.invocationCallOrder[0] ??
        Number.MAX_SAFE_INTEGER,
    );
    expect(quarantinePersisted.mock.invocationCallOrder[0]).toBeLessThan(
      commitOffsets.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    );
    expect(attempts.publishAndMarkQuarantined).toHaveBeenCalledTimes(1);
  });

  it('apos QUARANTINED repete apenas o commit sem duplicar o DLQ', async () => {
    const { internals, commitOffsets, send, inbox, attempts } = fixture();
    inbox.process.mockRejectedValueOnce(new Error('same unknown'));
    attempts.recordFailure.mockResolvedValueOnce({
      attemptCount: 3,
      status: 'QUARANTINED',
    });

    await internals.consume(
      'orders.v1',
      0,
      validMessage('13'),
      jest.fn().mockResolvedValue(undefined),
    );

    expect(send).not.toHaveBeenCalled();
    expect(attempts.publishAndMarkQuarantined).not.toHaveBeenCalled();
    expect(commitOffsets).toHaveBeenCalledWith([
      { topic: 'orders.v1', partition: 0, offset: '14' },
    ]);
  });

  it.each(['QUARANTINED', 'RETRYING'] as const)(
    'conflito preexistente %s vai ao DLQ sem executar Inbox',
    async (status) => {
      const {
        internals,
        commitOffsets,
        send,
        inbox,
        attempts,
        quarantinePersisted,
        realtime,
      } = fixture();
      const inspection = inspectedAttempt(status, false, '14');
      attempts.inspectDelivery.mockResolvedValueOnce(inspection);

      await internals.consume(
        'orders.v1',
        0,
        validMessage('14'),
        jest.fn().mockResolvedValue(undefined),
      );

      expect(sentDeadLetter(send).classification).toBe(
        'inbox-position-conflict',
      );
      expect(attempts.publishAndMarkQuarantined).toHaveBeenCalledWith(
        inspection.existingKey,
        expect.any(Function),
        { publishIfAlreadyQuarantined: true },
      );
      expect(inbox.process).not.toHaveBeenCalled();
      expect(
        attempts.clearMatchingRetryingAfterInboxSuccess,
      ).not.toHaveBeenCalled();
      expect(realtime.publishIntegrationInvalidation).not.toHaveBeenCalled();
      expect(send.mock.invocationCallOrder[0]).toBeLessThan(
        quarantinePersisted.mock.invocationCallOrder[0] ??
          Number.MAX_SAFE_INTEGER,
      );
      expect(quarantinePersisted.mock.invocationCallOrder[0]).toBeLessThan(
        commitOffsets.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
      );
    },
  );

  it('Inbox duplicate limpa RETRYING antes de Redis e commit', async () => {
    const { internals, commitOffsets, inbox, attempts, realtime } = fixture();
    attempts.inspectDelivery.mockResolvedValueOnce(
      inspectedAttempt('RETRYING', true, '15'),
    );
    inbox.process.mockResolvedValueOnce({ outcome: 'duplicate' });

    await internals.consume(
      'orders.v1',
      0,
      validMessage('15'),
      jest.fn().mockResolvedValue(undefined),
    );

    const cleanup = attempts.clearMatchingRetryingAfterInboxSuccess;
    expect(cleanup).toHaveBeenCalledTimes(1);
    const [[cleanupInput]] = cleanup.mock.calls as unknown as [
      [{ offset: string; deliveryFingerprint: string }],
    ];
    expect(cleanupInput.offset).toBe('15');
    expect(cleanupInput.deliveryFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(inbox.process.mock.invocationCallOrder[0]).toBeLessThan(
      cleanup.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    );
    expect(cleanup.mock.invocationCallOrder[0]).toBeLessThan(
      realtime.publishIntegrationInvalidation.mock.invocationCallOrder[0] ??
        Number.MAX_SAFE_INTEGER,
    );
    expect(
      realtime.publishIntegrationInvalidation.mock.invocationCallOrder[0],
    ).toBeLessThan(
      commitOffsets.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    );
  });

  it('falha de cleanup RETRYING fica fail-closed sem Redis nem commit', async () => {
    const { internals, commitOffsets, send, inbox, attempts, realtime } =
      fixture();
    const cleanupError = new Error('cleanup database unavailable');
    attempts.inspectDelivery.mockResolvedValueOnce(
      inspectedAttempt('RETRYING', true, '16'),
    );
    attempts.clearMatchingRetryingAfterInboxSuccess.mockRejectedValueOnce(
      cleanupError,
    );

    await expect(
      internals.consume(
        'orders.v1',
        0,
        validMessage('16'),
        jest.fn().mockResolvedValue(undefined),
      ),
    ).rejects.toBe(cleanupError);
    expect(inbox.process).toHaveBeenCalledTimes(1);
    expect(realtime.publishIntegrationInvalidation).not.toHaveBeenCalled();
    expect(commitOffsets).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(attempts.recordFailure).not.toHaveBeenCalled();
  });

  it('quarentena conflito de fingerprint sem criar segunda identidade', async () => {
    const {
      internals,
      commitOffsets,
      send,
      inbox,
      attempts,
      quarantinePersisted,
    } = fixture();
    inbox.process.mockRejectedValueOnce(new Error('unknown on changed bytes'));
    attempts.recordFailure.mockRejectedValueOnce(
      new KafkaInboxDeliveryConflictError({
        tenantId: 'tenant-original',
        branchId: 'branch-original',
        deliveryFingerprint: 'd'.repeat(64),
      }),
    );

    await internals.consume(
      'orders.v1',
      0,
      validMessage('14'),
      jest.fn().mockResolvedValue(undefined),
    );

    expect(sentDeadLetter(send).classification).toBe('inbox-position-conflict');
    expect(attempts.publishAndMarkQuarantined).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-original',
        branchId: 'branch-original',
        deliveryFingerprint: 'd'.repeat(64),
      }),
      expect.any(Function),
      { publishIfAlreadyQuarantined: true },
    );
    expect(send.mock.invocationCallOrder[0]).toBeLessThan(
      quarantinePersisted.mock.invocationCallOrder[0] ??
        Number.MAX_SAFE_INTEGER,
    );
    expect(quarantinePersisted.mock.invocationCallOrder[0]).toBeLessThan(
      commitOffsets.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    );
  });

  it('falha Redis degrada o efeito realtime e commita sem reter o offset', async () => {
    // O hint realtime e best-effort: a Inbox ja confirmou o efeito duravel e
    // o front ressincroniza via resync ao reconectar. Redis instavel (boot ou
    // SIGTERM) nao pode matar o eachMessage nem paralisar a particao.
    const { internals, commitOffsets, send, inbox, attempts, realtime } =
      fixture();
    realtime.publishIntegrationInvalidation.mockRejectedValueOnce(
      new Error('redis unavailable'),
    );

    await internals.consume(
      'orders.v1',
      0,
      validMessage('15'),
      jest.fn().mockResolvedValue(undefined),
    );

    expect(inbox.process).toHaveBeenCalledTimes(1);
    expect(attempts.recordFailure).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(commitOffsets).toHaveBeenCalledWith([
      { topic: 'orders.v1', partition: 0, offset: '16' },
    ]);
  });

  it('publisher nao-pronto nao derruba o consumo nem o offset', async () => {
    const { internals, commitOffsets, send, inbox, attempts, realtime } =
      fixture();
    realtime.publishIntegrationInvalidation.mockRejectedValueOnce(
      new Error('Realtime Redis effect publisher is not ready.'),
    );

    await internals.consume(
      'orders.v1',
      0,
      validMessage('15'),
      jest.fn().mockResolvedValue(undefined),
    );

    expect(inbox.process).toHaveBeenCalledTimes(1);
    expect(attempts.recordFailure).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(commitOffsets).toHaveBeenCalledWith([
      { topic: 'orders.v1', partition: 0, offset: '16' },
    ]);
  });

  it('falha no DLQ nao marca quarentena nem confirma offset', async () => {
    const {
      internals,
      commitOffsets,
      send,
      inbox,
      attempts,
      quarantinePersisted,
    } = fixture();
    inbox.process.mockRejectedValueOnce(new Error('repeatable unknown'));
    attempts.recordFailure.mockResolvedValueOnce({
      attemptCount: 3,
      status: 'RETRYING',
    });
    send.mockRejectedValueOnce(new Error('broker unavailable'));

    await expect(
      internals.consume(
        'orders.v1',
        0,
        validMessage('16'),
        jest.fn().mockResolvedValue(undefined),
      ),
    ).rejects.toThrow('broker unavailable');
    expect(attempts.publishAndMarkQuarantined).toHaveBeenCalledTimes(1);
    expect(quarantinePersisted).not.toHaveBeenCalled();
    expect(commitOffsets).not.toHaveBeenCalled();
  });

  it('short-circuita quarentena duravel antes do Inbox apos falha no commit', async () => {
    const {
      internals,
      commitOffsets,
      send,
      inbox,
      attempts,
      quarantinePersisted,
      realtime,
    } = fixture();
    inbox.process
      .mockRejectedValueOnce(new Error('repeatable unknown'))
      .mockResolvedValueOnce({ outcome: 'processed' });
    attempts.recordFailure.mockResolvedValueOnce({
      attemptCount: 3,
      status: 'RETRYING',
    });
    attempts.inspectDelivery
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(inspectedAttempt('QUARANTINED', true, '17'));
    commitOffsets.mockRejectedValueOnce(new Error('commit unavailable'));

    await expect(
      internals.consume(
        'orders.v1',
        0,
        validMessage('17'),
        jest.fn().mockResolvedValue(undefined),
      ),
    ).rejects.toThrow('commit unavailable');
    await internals.consume(
      'orders.v1',
      0,
      validMessage('17'),
      jest.fn().mockResolvedValue(undefined),
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(attempts.publishAndMarkQuarantined).toHaveBeenCalledTimes(1);
    expect(quarantinePersisted).toHaveBeenCalledTimes(1);
    expect(attempts.recordFailure).toHaveBeenCalledTimes(1);
    expect(inbox.process).toHaveBeenCalledTimes(1);
    expect(realtime.publishIntegrationInvalidation).not.toHaveBeenCalled();
    expect(commitOffsets).toHaveBeenCalledTimes(2);
  });

  it('quarentena envelope valido com rota divergente sem chamar Inbox', async () => {
    const { internals, commitOffsets, send, inbox, attempts } = fixture();

    await internals.consume(
      'orders.v1',
      0,
      {
        offset: '18',
        key: Buffer.from('tenant-other:branch-1:Order:order-1'),
        value: Buffer.from(JSON.stringify(envelope)),
      },
      jest.fn().mockResolvedValue(undefined),
    );

    expect(send).toHaveBeenCalledTimes(1);
    expect(commitOffsets).toHaveBeenCalledWith([
      { topic: 'orders.v1', partition: 0, offset: '19' },
    ]);
    expect(inbox.process).not.toHaveBeenCalled();
    expect(attempts.recordFailure).not.toHaveBeenCalled();
  });

  it('23514 no bookkeeping da Inbox parkeia no offset sem derrubar o processo', async () => {
    // Classe do crash-loop de producao (orders.v1 p1 offset 127): o UPDATE de
    // conclusao do recibo violava InboxMessage_processing_timestamps e o
    // P2010 escapava do eachMessage, derrubando o worker com status 1.
    const { internals, commitOffsets, seek, send, inbox, fatalRestart } =
      fixture();
    inbox.process.mockRejectedValueOnce(
      Object.assign(
        new Error(
          'Raw query failed. Code: `23514`. Message: `new row for relation "InboxMessage" violates check constraint "InboxMessage_processing_timestamps"`',
        ),
        { name: 'PrismaClientKnownRequestError', code: 'P2010' },
      ),
    );

    await expect(
      internals.deliver({
        topic: 'orders.v1',
        partition: 1,
        message: validMessage('127'),
        heartbeat: jest.fn().mockResolvedValue(undefined),
      }),
    ).resolves.toBeUndefined();

    expect(seek).toHaveBeenCalledWith({
      topic: 'orders.v1',
      partition: 1,
      offset: '127',
    });
    expect(commitOffsets).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(fatalRestart).not.toHaveBeenCalled();
  });

  it('falha do PROPRIO registro de tentativa tambem nao escapa do eachMessage', async () => {
    const { internals, commitOffsets, seek, inbox, attempts, fatalRestart } =
      fixture();
    inbox.process.mockRejectedValueOnce(new Error('unknown handler bug'));
    attempts.recordFailure.mockRejectedValueOnce(
      Object.assign(new Error('attempt bookkeeping constraint'), {
        code: 'P2010',
      }),
    );

    await expect(
      internals.deliver({
        topic: 'orders.v1',
        partition: 0,
        message: validMessage('19'),
        heartbeat: jest.fn().mockResolvedValue(undefined),
      }),
    ).resolves.toBeUndefined();

    expect(attempts.recordFailure).toHaveBeenCalledTimes(1);
    expect(seek).toHaveBeenCalledWith({
      topic: 'orders.v1',
      partition: 0,
      offset: '19',
    });
    expect(commitOffsets).not.toHaveBeenCalled();
    expect(fatalRestart).not.toHaveBeenCalled();
  });

  it('sucesso apos park zera o streak e nao reposiciona a particao', async () => {
    const { internals, commitOffsets, seek, inbox } = fixture();
    inbox.process
      .mockRejectedValueOnce(new Error('transient-ish bug'))
      .mockResolvedValueOnce({ outcome: 'processed' });

    await internals.deliver({
      topic: 'orders.v1',
      partition: 0,
      message: validMessage('20'),
      heartbeat: jest.fn().mockResolvedValue(undefined),
    });
    await internals.deliver({
      topic: 'orders.v1',
      partition: 0,
      message: validMessage('20'),
      heartbeat: jest.fn().mockResolvedValue(undefined),
    });

    expect(seek).toHaveBeenCalledTimes(1);
    expect(commitOffsets).toHaveBeenCalledWith([
      { topic: 'orders.v1', partition: 0, offset: '21' },
    ]);
    expect(
      (internals as unknown as { parkStreaks: Map<string, number> }).parkStreaks
        .size,
    ).toBe(0);
  });
});

describe('KafkaInboxConsumer fatal supervision', () => {
  it('encerra com falha controlada para a restart policy recuperar o worker', async () => {
    const target = {
      pid: 4321,
      exitCode: 0,
      kill: jest.fn(),
    };

    scheduleFatalWorkerRestart(target);
    await new Promise((resolve) => setImmediate(resolve));

    expect(target.exitCode).toBe(1);
    expect(target.kill).toHaveBeenCalledWith(4321, 'SIGTERM');
  });
});

describe('KafkaInboxConsumer lifecycle ordering', () => {
  it('aguarda o bootstrap da aplicacao para iniciar depois do publisher Redis', () => {
    const service = new KafkaInboxConsumerService(
      { get: jest.fn().mockReturnValue(undefined) } as never,
      {} as never,
      {} as never,
      {} as never,
      new TenantContextService(),
    );

    expect(
      Object.hasOwn(
        Object.getPrototypeOf(service) as object,
        'onApplicationBootstrap',
      ),
    ).toBe(true);
    expect(
      (service as unknown as { onModuleInit?: unknown }).onModuleInit,
    ).toBeUndefined();
  });
});

function sentDeadLetter(send: { mock: { calls: unknown[][] } }) {
  const request = send.mock.calls[0]?.[0] as {
    messages?: Array<{ value?: string }>;
  };
  return JSON.parse(request.messages?.[0]?.value ?? '{}') as Record<
    string,
    unknown
  >;
}
