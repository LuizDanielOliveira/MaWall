import { NotFoundException } from '@nestjs/common';
import type { AuditLogService } from '../audit/audit.service';
import type { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { DataSubjectService } from './data-subject.service';

const now = new Date('2026-10-01T05:00:00.000Z');
const account = {
  id: 'account-1',
  tenantId: 'tenant-1',
  phoneE164: '+5511999999999',
  name: null,
  preferredBranchId: 'branch-1',
  recoveryEmail: null,
  privacyNoticeVersion: null,
  privacyConsentAt: null,
  privacyNoticePresentedVersion: '2026-10-01',
  privacyNoticePresentedAt: now,
  marketingOptInAt: null,
  pointsBalance: 20,
  createdAt: now,
  lastLoginAt: now,
  erasedAt: null,
  passwordHash: 'credential-sentinel',
};
const user = {
  sub: 'admin-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as never;
type Query = {
  where: Record<string, unknown>;
  select: Record<string, boolean>;
  [key: string]: unknown;
};

function select(row: Record<string, unknown>, query: Query) {
  return Object.fromEntries(
    Object.keys(query.select)
      .filter((key) => query.select[key])
      .map((key) => [key, row[key]]),
  );
}

function harness() {
  const queries: Array<{ model: string; query: Query }> = [];
  const audit: unknown[] = [];
  const empty = { findMany: () => Promise.resolve([]) };
  const links = [
    {
      tenantId: 'tenant-1',
      accountId: 'account-1',
      branchId: 'branch-1',
      customerId: 'crm-1',
      createdAt: now,
    },
    {
      tenantId: 'tenant-1',
      accountId: 'account-1',
      branchId: 'branch-2',
      customerId: 'crm-2',
      createdAt: now,
    },
    {
      tenantId: 'tenant-2',
      accountId: 'account-1',
      branchId: 'branch-3',
      customerId: 'foreign-tenant',
      createdAt: now,
    },
    {
      tenantId: 'tenant-1',
      accountId: 'account-2',
      branchId: 'branch-1',
      customerId: 'foreign-account',
      createdAt: now,
    },
  ];
  const prisma = {
    storeCustomerAccount: {
      findFirst: (query: Query) => {
        queries.push({ model: 'account', query });
        return Promise.resolve(
          query.where.tenantId === account.tenantId &&
            query.where.id === account.id
            ? select(account, query)
            : null,
        );
      },
    },
    storeCustomerAddress: empty,
    storeCustomerSession: empty,
    loyaltyLedgerEntry: empty,
    storeOrderReview: empty,
    coupon: empty,
    publicOrderTicket: {
      findMany: (query: Query) => {
        queries.push({ model: 'ticket', query });
        return Promise.resolve([
          select(
            {
              id: 'ticket-1',
              privacyNoticePresentedVersion: '2026-10-01',
              privacyNoticePresentedAt: now,
              tokenHash: 'ticket-secret-sentinel',
            },
            query,
          ),
        ]);
      },
    },
    storeCustomerBranchContact: {
      findMany: (query: Query) => {
        queries.push({ model: 'contact', query });
        return Promise.resolve(
          links
            .filter(
              (row) =>
                row.tenantId === query.where.tenantId &&
                row.accountId === query.where.accountId,
            )
            .map((row) => select(row, query)),
        );
      },
    },
    // The export has no authority to read either credential or encrypted PSP recovery data.
    storeCustomerDeviceSession: {
      findMany: () => {
        throw new Error('device credentials were requested');
      },
    },
    storeCustomerPaymentProfile: {
      findMany: () => {
        throw new Error('PSP recovery credentials were requested');
      },
    },
  } as unknown as PrismaService;
  const auditLog = {
    create: (event: unknown) => {
      audit.push(event);
      return Promise.resolve();
    },
  } as unknown as AuditLogService;
  return {
    service: new DataSubjectService(prisma, auditLog, {} as RealtimeService),
    queries,
    audit,
  };
}

describe('store account personal data export', () => {
  it('includes presented notices and only explicit CRM links belonging to the account tenant', async () => {
    const h = harness();
    const exported = await h.service.exportStoreCustomerAccountPersonalData(
      user,
      account.id,
    );
    expect(exported.account).toMatchObject({
      privacyNoticePresentedVersion: '2026-10-01',
      privacyNoticePresentedAt: now,
      privacyConsentAt: null,
    });
    expect(exported.orders.tickets[0]).toMatchObject({
      privacyNoticePresentedVersion: '2026-10-01',
      privacyNoticePresentedAt: now,
    });
    expect(exported.branchContacts).toEqual([
      { branchId: 'branch-1', customerId: 'crm-1', createdAt: now },
      { branchId: 'branch-2', customerId: 'crm-2', createdAt: now },
    ]);
    expect(
      h.queries.find((entry) => entry.model === 'contact')?.query.where,
    ).toEqual({ tenantId: 'tenant-1', accountId: account.id });
    const serialized = JSON.stringify(exported);
    for (const secret of [
      'credential-sentinel',
      'ticket-secret-sentinel',
      'foreign-tenant',
      'foreign-account',
      'passwordHash',
      'tokenHash',
      'rotationSecretRef',
      'providerRecoveryEmailRef',
    ])
      expect(serialized).not.toContain(secret);
    expect(h.audit).toHaveLength(1);
    expect(h.audit[0]).toMatchObject({ metadata: { branchContactsCount: 2 } });
  });

  it('rejects an account absent from the authorized tenant before querying its CRM links', async () => {
    const h = harness();
    await expect(
      h.service.exportStoreCustomerAccountPersonalData(user, 'account-foreign'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(h.queries.map((entry) => entry.model)).toEqual(['account']);
    expect(h.audit).toEqual([]);
  });
});
