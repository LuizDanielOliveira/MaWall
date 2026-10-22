import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { REQUIRED_RELEASE_CAPABILITY } from '../config/release-capability.guard';
import { REQUIRE_IDEMPOTENCY } from '../domain-events/require-idempotency.decorator';
import { PrismaService } from '../database/prisma.service';
import { CatalogCommandResolutionController } from './catalog-command-resolution.controller';
import { ResolveCatalogCommandDto } from './catalog-command-resolution.dto';
import { CatalogCommandResolutionService } from './catalog-command-resolution.service';

const user = {
  sub: 'actor',
  tenantId: 'tenant',
  branchId: 'branch',
  email: 'test@example.test',
};
const stamp = new Date('2026-10-22T15:00:00.000Z');
const body: ResolveCatalogCommandDto = {
  confirm: 'command',
  expectedUpdatedAt: stamp.toISOString(),
  expectedExecutionRevision: 3,
  expectedCommandRevision: 1,
  merchantRef: 'merchant',
  outcome: 'NOT_APPLIED',
  reason: 'Parceiro encerrou a solicitacao',
  evidence:
    'Protocolo ABC: suporte confirmou encerramento sem aplicacao em 22/10/2026 12h.',
  finalityConfirmed: true,
};

function setup(overrides: Record<string, unknown> = {}) {
  const command = {
    id: 'command',
    tenantId: 'tenant',
    branchId: 'branch',
    connectionId: 'connection',
    type: 'UPDATE_CATALOG_ITEM_PRICE',
    status: 'FAILED',
    merchantRef: 'merchant',
    executionRevision: 1,
    updatedAt: stamp,
    payload: {
      priceCents: 1200,
      catalogUncertainty: true,
      catalogReceipt: { batchId: 'batch', resourceId: 'resource' },
    },
    lastError: 'TIMEOUT',
    lastErrorAt: stamp,
    providerRef: 'batch',
    attempts: 1,
    externalId: 'product',
    ...overrides,
  };
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([
      {
        id: 'connection',
        executionRevision: 3,
        config: { merchantId: 'merchant' },
      },
    ]),
    providerCommandJournal: {
      findFirst: jest.fn().mockResolvedValue(command),
      updateMany: jest
        .fn<Promise<{ count: number }>, [unknown]>()
        .mockResolvedValue({ count: 1 }),
    },
    integrationReconciliationIssue: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    auditLog: {
      create: jest
        .fn<Promise<{ id: string }>, [unknown]>()
        .mockResolvedValue({ id: 'audit' }),
    },
  };
  const prisma = {
    $transaction: jest.fn((work: (db: typeof tx) => unknown) => work(tx)),
  };
  return {
    tx,
    command,
    service: new CatalogCommandResolutionService(
      prisma as unknown as PrismaService,
    ),
  };
}

describe('catalog command operator resolution', () => {
  it('cancels only unsent dependent PATCH commands atomically for a publication confirmed NOT_APPLIED', async () => {
    const s = setup({ type: 'PUBLISH_CATALOG_ITEM' });
    s.tx.providerCommandJournal.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 2 });
    await s.service.resolve(user, 'public', 'command', body);
    expect(s.tx.providerCommandJournal.updateMany).toHaveBeenCalledTimes(2);
    expect(
      s.tx.providerCommandJournal.updateMany.mock.calls[1]?.[0],
    ).toMatchObject({
      where: {
        tenantId: 'tenant',
        branchId: 'branch',
        connectionId: 'connection',
        merchantRef: 'merchant',
        executionRevision: 1,
        status: 'PENDING',
        attempts: 0,
        payload: { path: ['publicationCommandId'], equals: 'command' },
      },
      data: {
        status: 'ABANDONED',
        abandonReason: 'PUBLICATION_NOT_APPLIED_BY_OPERATOR',
      },
    });
    expect(s.tx.auditLog.create.mock.calls[0]?.[0]).toMatchObject({
      data: {
        metadata: { cancelledUnsentChildren: 2, providerRequestSent: false },
      },
    });
    expect(
      s.tx.providerCommandJournal.updateMany.mock.invocationCallOrder[1],
    ).toBeLessThan(s.tx.auditLog.create.mock.invocationCallOrder[0]);
  });
  it('records APPLIED without cancelling or replaying the dependent publication intents', async () => {
    const s = setup({ type: 'PUBLISH_CATALOG_ITEM' });
    await s.service.resolve(user, 'public', 'command', {
      ...body,
      outcome: 'APPLIED',
    });
    expect(s.tx.providerCommandJournal.updateMany).toHaveBeenCalledTimes(1);
    expect(s.tx.auditLog.create.mock.calls[0]?.[0]).toMatchObject({
      data: {
        after: { outcome: 'APPLIED' },
        metadata: { cancelledUnsentChildren: 0 },
      },
    });
  });
  it('propagates cancellation errors from the transaction without recording a successful decision', async () => {
    const s = setup({ type: 'PUBLISH_CATALOG_ITEM' });
    s.tx.providerCommandJournal.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockRejectedValueOnce(new Error('cancel failed'));
    await expect(
      s.service.resolve(user, 'public', 'command', body),
    ).rejects.toThrow('cancel failed');
    expect(s.tx.auditLog.create).not.toHaveBeenCalled();
    expect(
      s.tx.integrationReconciliationIssue.updateMany,
    ).not.toHaveBeenCalled();
  });
  it('uses management scope, both permissions, recent MFA and an atomic HTTP receipt', () => {
    const controller = CatalogCommandResolutionController;
    const handler = Object.getOwnPropertyDescriptor(
      controller.prototype,
      'resolve',
    )?.value as object;
    expect(
      Reflect.getMetadata(REQUIRED_RELEASE_CAPABILITY, controller),
    ).toMatchObject({ capability: 'IFOOD_MANAGEMENT_ENABLED' });
    expect(Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handler)).toEqual([
      'settings.manage',
      'product.manage',
    ]);
    expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toContain(
      StepUpGuard,
    );
    expect(Reflect.getMetadata(REQUIRE_IDEMPOTENCY, handler)).toMatchObject({
      scope: 'catalog-command-resolution.resolve',
      execution: 'http',
    });
  });
  it('preserves original uncertainty evidence and records human disposition without issuing a command', async () => {
    const s = setup();
    await expect(
      s.service.resolve(user, 'public', 'command', body),
    ).resolves.toMatchObject({ status: 'ABANDONED', outcome: 'NOT_APPLIED' });
    expect(
      s.tx.providerCommandJournal.updateMany.mock.calls[0]?.[0],
    ).toMatchObject({
      where: {
        tenantId: 'tenant',
        branchId: 'branch',
        connectionId: 'connection',
        executionRevision: 1,
        updatedAt: stamp,
        status: 'FAILED',
      },
      data: {
        status: 'ABANDONED',
        payload: {
          priceCents: 1200,
          catalogReceipt: { batchId: 'batch', resourceId: 'resource' },
          catalogUncertainty: false,
        },
      },
    });
    expect(s.tx.auditLog.create.mock.calls[0]?.[0]).toMatchObject({
      data: {
        before: {
          payload: s.command.payload,
          lastError: 'TIMEOUT',
        },
        after: {
          finalityConfirmed: true,
          evidence: body.evidence,
        },
        metadata: {
          providerRequestSent: false,
          grantChanged: false,
          module: 'CATALOG',
        },
      },
    });
  });
  it('permits explicit null legacy revision without silently accepting omission', async () => {
    const s = setup({ executionRevision: null, payload: { priceCents: 1200 } });
    await expect(
      s.service.resolve(user, 'public', 'command', {
        ...body,
        expectedCommandRevision: null,
      }),
    ).resolves.toMatchObject({ status: 'ABANDONED' });
    const absent = { ...body } as Partial<ResolveCatalogCommandDto>;
    delete absent.expectedCommandRevision;
    expect(
      (await validate(plainToInstance(ResolveCatalogCommandDto, absent))).map(
        (error) => error.property,
      ),
    ).toContain('expectedCommandRevision');
  });
  it.each([
    { type: 'ACCEPT_ORDER' },
    { status: 'IN_FLIGHT' },
    { status: 'SUCCEEDED' },
    { status: 'ABANDONED' },
    { merchantRef: 'other' },
    { executionRevision: 2 },
    { updatedAt: new Date(stamp.getTime() + 1) },
    { payload: { catalogUncertainty: false } },
  ])(
    'rejects ineligible or stale command %j without writes',
    async (override) => {
      const s = setup(override);
      await expect(
        s.service.resolve(user, 'public', 'command', body),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(s.tx.providerCommandJournal.updateMany).not.toHaveBeenCalled();
    },
  );
  it.each([{ expectedExecutionRevision: 2 }, { merchantRef: 'other' }])(
    'rejects stale connection context %j',
    async (override) => {
      const s = setup();
      await expect(
        s.service.resolve(user, 'public', 'command', { ...body, ...override }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(s.tx.providerCommandJournal.findFirst).not.toHaveBeenCalled();
    },
  );
  it('rejects a lost CAS without auditing a success', async () => {
    const s = setup();
    s.tx.providerCommandJournal.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      s.service.resolve(user, 'public', 'command', body),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(s.tx.auditLog.create).not.toHaveBeenCalled();
  });
  it('does not expose a connection outside the requested scope', async () => {
    const s = setup();
    s.tx.$queryRaw.mockResolvedValue([]);
    await expect(
      s.service.resolve(user, 'public', 'command', body),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(s.tx.providerCommandJournal.findFirst).not.toHaveBeenCalled();
  });
  it.each([
    { confirm: 'other' },
    { reason: '   ' },
    { evidence: 'current price' },
    { finalityConfirmed: false },
  ])('requires a deliberate evidenced decision %j', async (override) => {
    const s = setup();
    await expect(
      s.service.resolve(user, 'public', 'command', {
        ...body,
        ...override,
      } as ResolveCatalogCommandDto),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(s.tx.$queryRaw).not.toHaveBeenCalled();
  });
  it('validates the complete DTO and bounds evidence, revisions and timestamps', async () => {
    expect(
      await validate(plainToInstance(ResolveCatalogCommandDto, body)),
    ).toEqual([]);
    const invalid = plainToInstance(ResolveCatalogCommandDto, {
      ...body,
      outcome: 'UNKNOWN',
      finalityConfirmed: false,
      expectedUpdatedAt: 'yesterday',
      expectedExecutionRevision: -1,
      evidence: 'x'.repeat(2001),
    });
    expect(
      (await validate(invalid)).map((error) => error.property).sort(),
    ).toEqual(
      [
        'evidence',
        'expectedExecutionRevision',
        'expectedUpdatedAt',
        'finalityConfirmed',
        'outcome',
      ].sort(),
    );
  });
});
