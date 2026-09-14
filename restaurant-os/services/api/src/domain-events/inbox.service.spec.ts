import { Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import { MetricsService } from '../observability/metrics.service';
import type { InboxDelivery } from './domain-events.types';
import {
  fingerprintInboxDelivery,
  InboxEnvelopeConflictError,
  InboxForeignKeyViolationError,
  InboxService,
  InvalidInboxDeliveryError,
} from './inbox.service';

const processedAt = new Date('2026-07-13T20:00:00.000Z');

function delivery(payload: Prisma.JsonValue = { a: 1, b: 2 }): InboxDelivery {
  return {
    consumer: 'orders.projection-v1',
    topic: 'orders.v1',
    partitionKey: 'tenant:branch:Order:order',
    event: {
      id: 'event-01',
      tenantId: 'tenant-01',
      branchId: 'branch-01',
      eventType: 'order.sent',
      eventVersion: 1,
      aggregateType: 'Order',
      aggregateId: 'order-01',
      payload,
      metadata: { correlationId: 'correlation-01' },
      createdAt: '2026-07-13T19:59:00.000Z',
    },
  };
}

function fixture(existing: Record<string, unknown> | null = null) {
  const createReceipt = jest.fn(
    (input: {
      data: {
        consumer: string;
        eventId: string;
        envelopeHash: string;
      };
    }) => {
      void input;
      return Promise.resolve({
        id: 'receipt-01',
        processedAt,
      });
    },
  );
  const queryRaw = jest
    .fn<Promise<unknown[]>, [Prisma.Sql]>()
    .mockResolvedValueOnce([{ locked: true }])
    .mockResolvedValue([{ processedAt }]);
  const tx = {
    $queryRaw: queryRaw,
    inboxMessage: {
      findFirst: jest.fn().mockResolvedValue(existing),
      create: createReceipt,
    },
  };
  const transaction = jest.fn(
    (operation: (client: typeof tx) => Promise<unknown>) => operation(tx),
  );
  const prisma = {
    $transaction: transaction,
  } as unknown as PrismaService;
  const metrics = new MetricsService();
  return {
    tx,
    transaction,
    prisma,
    metrics,
    service: new InboxService(prisma, metrics),
  };
}

describe('InboxService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('confirma recibo depois do efeito e na mesma transacao', async () => {
    const { service, tx, metrics } = fixture();
    const handler = jest.fn().mockResolvedValue({ applied: true });

    const result = await service.process(delivery(), handler);

    expect(handler).toHaveBeenCalledWith(tx, delivery().event);
    expect(tx.inboxMessage.create).toHaveBeenCalledTimes(1);
    expect(tx.inboxMessage.create.mock.invocationCallOrder[0]).toBeLessThan(
      handler.mock.invocationCallOrder[0],
    );
    const createInput = tx.inboxMessage.create.mock.calls[0]?.[0];
    expect(createInput?.data.consumer).toBe('orders.projection-v1');
    expect(createInput?.data.eventId).toBe('event-01');
    expect(createInput?.data.envelopeHash).toMatch(/^[a-f0-9]{64}$/);
    expect(result).toEqual({
      outcome: 'processed',
      receiptId: 'receipt-01',
      processedAt,
      result: { applied: true },
    });
    const completionSql = tx.$queryRaw.mock.calls[1]?.[0] as {
      strings?: readonly string[];
      values?: readonly unknown[];
    };
    expect(completionSql.strings?.join('?')).toContain('"tenantId" = ?');
    expect(completionSql.values).toEqual(['receipt-01', 'tenant-01']);
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_inbox_deliveries_total{consumer="orders.projection-v1",outcome="processed"} 1',
    );
  });

  it('retorna duplicate sem executar novamente o handler', async () => {
    const input = delivery();
    const { service, tx } = fixture({
      id: 'receipt-01',
      tenantId: input.event.tenantId,
      branchId: input.event.branchId,
      topic: input.topic,
      partitionKey: input.partitionKey,
      eventType: input.event.eventType,
      eventVersion: input.event.eventVersion,
      aggregateType: input.event.aggregateType,
      aggregateId: input.event.aggregateId,
      envelopeHash: fingerprintInboxDelivery(input),
      processedAt,
    });
    const handler = jest.fn();

    await expect(service.process(input, handler)).resolves.toEqual({
      outcome: 'duplicate',
      receiptId: 'receipt-01',
      processedAt,
    });
    expect(handler).not.toHaveBeenCalled();
    expect(tx.inboxMessage.create).not.toHaveBeenCalled();
  });

  it('rejeita o mesmo consumer/eventId com envelope divergente', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const input = delivery();
    const { service, metrics } = fixture({
      id: 'receipt-01',
      tenantId: input.event.tenantId,
      branchId: input.event.branchId,
      topic: input.topic,
      partitionKey: input.partitionKey,
      eventType: input.event.eventType,
      eventVersion: input.event.eventVersion,
      aggregateType: input.event.aggregateType,
      aggregateId: input.event.aggregateId,
      envelopeHash: '0'.repeat(64),
      processedAt,
    });

    await expect(service.process(input, jest.fn())).rejects.toBeInstanceOf(
      InboxEnvelopeConflictError,
    );
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_inbox_deliveries_total{consumer="orders.projection-v1",outcome="conflict"} 1',
    );
  });

  it('traduz a unicidade global em conflito sem enumerar recibo estrangeiro', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service, tx } = fixture();
    const handler = jest.fn();
    tx.inboxMessage.create.mockRejectedValueOnce(
      Object.assign(new Error('unique violation'), {
        code: 'P2002',
        meta: {
          driverAdapterError: {
            cause: {
              constraint: { fields: ['consumer', '"eventId"'] },
            },
          },
        },
      }),
    );

    await expect(service.process(delivery(), handler)).rejects.toBeInstanceOf(
      InboxEnvelopeConflictError,
    );
    expect(tx.inboxMessage.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          consumer: 'orders.projection-v1',
          eventId: 'event-01',
          tenantId: 'tenant-01',
        },
      }),
    );
    expect(handler).not.toHaveBeenCalled();
  });

  it('nao mascara P2002 de outra constraint do receipt', async () => {
    const otherUnique = Object.assign(new Error('primary key collision'), {
      code: 'P2002',
      meta: {
        driverAdapterError: {
          cause: { constraint: { fields: ['id'] } },
        },
      },
    });
    const { service, tx } = fixture();
    tx.inboxMessage.create.mockRejectedValueOnce(otherUnique);

    await expect(service.process(delivery(), jest.fn())).rejects.toBe(
      otherUnique,
    );
  });

  it.each([
    ['target legado', { target: ['consumer', 'eventId'] }],
    [
      'indice nomeado do adapter-pg 7.10',
      {
        modelName: 'InboxMessage',
        table: 'InboxMessage',
        driverAdapterError: {
          cause: {
            kind: 'UniqueConstraintViolation',
            originalCode: '23505',
            table: 'InboxMessage',
            constraint: { index: 'InboxMessage_consumer_eventId_key' },
          },
        },
      },
    ],
  ])(
    'traduz a identidade global por %s sem consultar outro tenant',
    async (_, meta) => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const { service, tx, metrics } = fixture();
      const handler = jest.fn();
      tx.inboxMessage.create.mockRejectedValueOnce(
        Object.assign(new Error('unique violation'), { code: 'P2002', meta }),
      );

      await expect(service.process(delivery(), handler)).rejects.toBeInstanceOf(
        InboxEnvelopeConflictError,
      );
      expect(handler).not.toHaveBeenCalled();
      expect(tx.inboxMessage.findFirst).toHaveBeenCalledTimes(1);
      expect(tx.inboxMessage.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            consumer: 'orders.projection-v1',
            eventId: 'event-01',
            tenantId: 'tenant-01',
          },
        }),
      );
      expect(metrics.renderPrometheus()).toContain(
        'restaurant_os_inbox_deliveries_total{consumer="orders.projection-v1",outcome="conflict"} 1',
      );
    },
  );

  it.each([
    ['outro indice', { constraint: { index: 'InboxMessage_pkey' } }],
    [
      'indice aproximado',
      { constraint: { index: 'InboxMessage_consumer_eventId_key_extra' } },
    ],
    [
      'campos extras',
      { constraint: { fields: ['consumer', 'eventId', 'id'] } },
    ],
    ['campos repetidos', { constraint: { fields: ['consumer', 'consumer'] } }],
    [
      'campos e indice ambiguos',
      {
        constraint: {
          index: 'InboxMessage_consumer_eventId_key',
          fields: ['id'],
        },
      },
    ],
    [
      'tabela diferente',
      {
        table: 'OtherReceipt',
        constraint: { index: 'InboxMessage_consumer_eventId_key' },
      },
    ],
    [
      'tipo de violacao diferente',
      {
        kind: 'ForeignKeyConstraintViolation',
        constraint: { index: 'InboxMessage_consumer_eventId_key' },
      },
    ],
    [
      'codigo SQL diferente',
      {
        originalCode: '23503',
        constraint: { index: 'InboxMessage_consumer_eventId_key' },
      },
    ],
  ])('preserva erro original com %s no adapter', async (_, cause) => {
    const { service, tx } = fixture();
    const handler = jest.fn();
    const error = Object.assign(new Error('constraint violation'), {
      code: 'P2002',
      meta: { driverAdapterError: { cause } },
    });
    tx.inboxMessage.create.mockRejectedValueOnce(error);

    await expect(service.process(delivery(), handler)).rejects.toBe(error);
    expect(handler).not.toHaveBeenCalled();
  });

  it.each([
    ['modelo diferente', { modelName: 'OtherReceipt' }],
    ['tabela superior diferente', { table: 'OtherReceipt' }],
    ['target conflitante', { target: ['id'] }],
    ['target com campo extra', { target: ['consumer', 'eventId', 'id'] }],
    ['target sem formato reconhecido', { target: 'consumer_eventId' }],
  ])(
    'nao mascara %s apesar do nome de indice correto',
    async (_, conflictingMeta) => {
      const { service, tx } = fixture();
      const error = Object.assign(new Error('constraint violation'), {
        code: 'P2002',
        meta: {
          ...conflictingMeta,
          driverAdapterError: {
            cause: {
              constraint: { index: 'InboxMessage_consumer_eventId_key' },
            },
          },
        },
      });
      tx.inboxMessage.create.mockRejectedValueOnce(error);

      await expect(service.process(delivery(), jest.fn())).rejects.toBe(error);
    },
  );

  it('valida identidades antes de abrir uma transacao', async () => {
    const { service, transaction } = fixture();
    const invalid = delivery();
    invalid.consumer = 'INVALID CONSUMER';

    await expect(service.process(invalid, jest.fn())).rejects.toBeInstanceOf(
      InvalidInboxDeliveryError,
    );
    expect(transaction).not.toHaveBeenCalled();
  });

  it('tipa somente a FK invalida criada pelo receipt antes do handler', async () => {
    const { service, tx } = fixture();
    const handler = jest.fn();
    tx.inboxMessage.create.mockRejectedValueOnce(
      Object.assign(new Error('foreign key violation'), { code: 'P2003' }),
    );

    await expect(service.process(delivery(), handler)).rejects.toBeInstanceOf(
      InboxForeignKeyViolationError,
    );
    expect(handler).not.toHaveBeenCalled();
  });

  it('nao mascara indisponibilidade no create nem P2003 gerado pelo handler', async () => {
    const createFailure = Object.assign(new Error('pool timeout'), {
      code: 'P2024',
    });
    const createFixture = fixture();
    createFixture.tx.inboxMessage.create.mockRejectedValueOnce(createFailure);
    await expect(
      createFixture.service.process(delivery(), jest.fn()),
    ).rejects.toBe(createFailure);

    const handlerFailure = Object.assign(new Error('handler foreign key'), {
      code: 'P2003',
    });
    const handlerFixture = fixture();
    await expect(
      handlerFixture.service.process(
        delivery(),
        jest.fn().mockRejectedValue(handlerFailure),
      ),
    ).rejects.toBe(handlerFailure);
  });

  it('gera o mesmo hash para objetos JSON com ordem de chaves diferente', () => {
    const left = delivery({ b: 2, nested: { z: true, a: null }, a: 1 });
    const right = delivery({ a: 1, nested: { a: null, z: true }, b: 2 });

    expect(fingerprintInboxDelivery(left)).toBe(
      fingerprintInboxDelivery(right),
    );
  });

  it('isola o envelope de mutacao externa enquanto aguarda o lock', async () => {
    const { service } = fixture();
    const input = delivery({ stable: true });
    const handler = jest.fn(
      (_tx: Prisma.TransactionClient, event: InboxDelivery['event']) =>
        Promise.resolve(event.payload),
    );

    const pending = service.process(input, handler);
    input.event.payload = { stable: false };

    await expect(pending).resolves.toMatchObject({
      outcome: 'processed',
      result: { stable: true },
    });
  });

  it('rejeita JSON profundo antes de abrir a transacao', async () => {
    const { service, transaction } = fixture();
    let payload: Prisma.JsonValue = 'leaf';
    for (let depth = 0; depth < 65; depth += 1) payload = [payload];

    await expect(
      service.process(delivery(payload), jest.fn()),
    ).rejects.toBeInstanceOf(InvalidInboxDeliveryError);
    expect(transaction).not.toHaveBeenCalled();
  });
});
