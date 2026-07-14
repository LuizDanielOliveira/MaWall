import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../database/prisma.service';
import { OutboxService, type OutboxRedriveInput } from './outbox.service';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const EVENT_ID = '22222222-2222-4222-8222-222222222222';
const ACTOR_ID = '33333333-3333-4333-8333-333333333333';

const REQUEST: OutboxRedriveInput = {
  eventId: EVENT_ID,
  tenantId: TENANT_ID,
  confirmation: `REDRIVE:OUTBOX:${TENANT_ID}:${EVENT_ID}`,
  reason: 'Broker recuperado e consumidor reconciliado',
  actorUserId: ACTOR_ID,
};

type AuditCreateInput = {
  data: {
    tenantId: string;
    userId: string;
    action: string;
    entityId: string;
    before: { status: string; attempts: number; lastError?: string | null };
    after: { status: string; attempts: number };
  };
};

type UpdateInput = {
  where: { id: string; tenantId: string; status: string };
  data: Record<string, unknown>;
};

type ListInput = {
  where: { status: string };
  take: number;
  select: Record<string, boolean>;
};

function fixture(
  options: {
    enabled?: boolean;
    event?: Record<string, unknown> | null;
    listedEvents?: Record<string, unknown>[];
    updateCount?: number;
  } = {},
) {
  const capture: {
    audit?: AuditCreateInput;
    update?: UpdateInput;
    list?: ListInput;
  } = {};
  const event =
    options.event === undefined
      ? {
          id: EVENT_ID,
          tenantId: TENANT_ID,
          branchId: null,
          eventType: 'order.sent',
          aggregateType: 'Order',
          attempts: 10,
          lastError: 'class=KafkaError fingerprint=0123456789abcdef',
        }
      : options.event;
  const queryRaw = jest.fn().mockResolvedValue([{ locked: false }]);
  const findFirst = jest.fn().mockResolvedValue(event);
  const auditCreate = jest.fn((input: AuditCreateInput) => {
    capture.audit = input;
    return Promise.resolve({ id: 'audit-1' });
  });
  const updateMany = jest.fn((input: UpdateInput) => {
    capture.update = input;
    return Promise.resolve({ count: options.updateCount ?? 1 });
  });
  const listFindMany = jest.fn((input: ListInput) => {
    capture.list = input;
    return Promise.resolve(options.listedEvents ?? []);
  });
  const tx = {
    $queryRaw: queryRaw,
    outboxEvent: { findFirst, findMany: listFindMany, updateMany },
    auditLog: { create: auditCreate },
  };
  const transaction = jest.fn((operation: (client: typeof tx) => unknown) =>
    operation(tx),
  );
  const prisma = {
    $transaction: transaction,
    outboxEvent: { findMany: listFindMany },
  } as unknown as PrismaService;
  const config = {
    get: jest.fn((key: string, fallback?: string) =>
      key === 'OUTBOX_REDRIVE_ENABLED'
        ? options.enabled === false
          ? 'false'
          : 'true'
        : fallback,
    ),
  } as unknown as ConfigService;
  const service = new OutboxService(prisma, config, {
    publish: jest.fn(),
  });
  return {
    auditCreate,
    capture,
    findFirst,
    listFindMany,
    queryRaw,
    service,
    transaction,
    updateMany,
  };
}

describe('OutboxService dead-letter redrive', () => {
  it('permanece fail-closed por padrao', async () => {
    const { service, transaction } = fixture({ enabled: false });

    await expect(service.redriveDeadLetter(REQUEST)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(transaction).not.toHaveBeenCalled();
  });

  it('exige tenant e confirmacao exatos', async () => {
    const { service, transaction } = fixture();

    await expect(
      service.redriveDeadLetter({
        ...REQUEST,
        tenantId: 'tenant-invalido',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.redriveDeadLetter({ ...REQUEST, confirmation: 'REDRIVE:OUTBOX' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('audita e libera atomicamente apenas o evento DEAD_LETTER esperado', async () => {
    const { auditCreate, capture, findFirst, queryRaw, service, updateMany } =
      fixture();

    await expect(service.redriveDeadLetter(REQUEST)).resolves.toMatchObject({
      redriven: true,
      eventId: EVENT_ID,
      tenantId: TENANT_ID,
    });

    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect(
      queryRaw.mock.calls.some(([query]) =>
        String((query as { sql?: string }).sql).includes(
          'pg_advisory_xact_lock',
        ),
      ),
    ).toBe(true);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: EVENT_ID,
          tenantId: TENANT_ID,
          status: 'DEAD_LETTER',
        },
      }),
    );
    expect(auditCreate).toHaveBeenCalledTimes(1);
    if (!capture.audit) throw new Error('Audit input was not captured');
    const auditInput = capture.audit;
    expect(auditInput.data.tenantId).toBe(TENANT_ID);
    expect(auditInput.data.userId).toBe(ACTOR_ID);
    expect(auditInput.data.action).toBe('outbox.dead_letter_redriven');
    expect(auditInput.data.entityId).toBe(EVENT_ID);
    expect(auditInput.data.before).toMatchObject({
      status: 'DEAD_LETTER',
      attempts: 10,
    });
    expect(auditInput.data.after).toMatchObject({
      status: 'FAILED',
      attempts: 0,
    });

    expect(updateMany).toHaveBeenCalledTimes(1);
    if (!capture.update) throw new Error('Update input was not captured');
    const updateInput = capture.update;
    expect(updateInput.where).toEqual({
      id: EVENT_ID,
      tenantId: TENANT_ID,
      status: 'DEAD_LETTER',
    });
    expect(updateInput.data).toMatchObject({
      status: 'FAILED',
      attempts: 0,
      lastError: null,
      lockedAt: null,
      lockedBy: null,
    });
  });

  it('aborta o redrive quando o CAS perde a corrida', async () => {
    const { service } = fixture({ updateCount: 0 });

    await expect(service.redriveDeadLetter(REQUEST)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('lista somente metadados seguros, sem payload ou partition key', async () => {
    const { capture, listFindMany, service } = fixture({
      listedEvents: [
        {
          id: EVENT_ID,
          tenantId: TENANT_ID,
          lastError: 'Bearer secret-token payload=customer@example.com',
        },
      ],
    });

    await expect(service.listDeadLetters(500)).resolves.toEqual([
      expect.objectContaining({
        id: EVENT_ID,
        lastError: 'class=LegacyRedacted fingerprint=0000000000000000',
      }),
    ]);

    expect(listFindMany).toHaveBeenCalledTimes(1);
    if (!capture.list) throw new Error('List input was not captured');
    const listInput = capture.list;
    expect(listInput.where).toEqual({ status: 'DEAD_LETTER' });
    expect(listInput.take).toBe(100);
    expect(listInput.select).not.toHaveProperty('payload');
    expect(listInput.select).not.toHaveProperty('metadata');
    expect(listInput.select).not.toHaveProperty('partitionKey');
  });

  it('nunca replica erro legado cru para o AuditLog', async () => {
    const { capture, service } = fixture({
      event: {
        id: EVENT_ID,
        tenantId: TENANT_ID,
        branchId: null,
        eventType: 'order.sent',
        aggregateType: 'Order',
        attempts: 10,
        lastError: 'token=super-secret customer@example.com',
      },
    });

    await service.redriveDeadLetter(REQUEST);

    expect(capture.audit?.data.before.lastError).toBe(
      'class=LegacyRedacted fingerprint=0000000000000000',
    );
  });
});
