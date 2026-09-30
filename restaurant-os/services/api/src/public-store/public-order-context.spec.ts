import type { ConfigService } from '@nestjs/config';
import { PublicOrderTicketStatus, type Prisma } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import type { IdempotencyService } from '../domain-events/idempotency.service';
import type { StoreCustomerSessionResolver } from './customer/store-customer.guard';
import type { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { hashTableToken } from './public-branches.service';
import { PublicOrderContextService } from './public-order-context.service';
import {
  customerContextRefOf,
  tableContextRefOf,
} from './public-order-context';
import { derivedTrackingToken } from './public-order.service';
import type { ResolvedStore } from './public-store-resolver.service';

const accountId = 'b133cb31-0227-4aee-9d35-320f73c121af';
const tableId = 'd701f719-aedc-4e78-8889-c70f1a401f68';
const sessionId = 'cb37658c-a30d-4dd6-95a8-11dafdc8409f';
const requestId = '53de4f17-cc61-482a-94a5-1b181a397f54';
const tableToken = 'a'.repeat(43);
const rotated = 'b'.repeat(43);
const store = { tenantId: 'tenant-a', branchId: 'branch-a' } as ResolvedStore;
const customerContextRef = customerContextRefOf(accountId);
const tableContextRef = tableContextRefOf(tableId, sessionId);

function harness() {
  const binding = { accountId, sessionId: 'private-session' };
  const resolve = jest.fn().mockResolvedValue(binding);
  const inspect = jest.fn().mockResolvedValue('ABSENT');
  const ticket = { findFirst: jest.fn().mockResolvedValue(null) };
  const qr = { findFirst: jest.fn().mockResolvedValue({ id: 'qr' }) };
  const tableSession = {
    findFirst: jest.fn().mockResolvedValue({ id: sessionId }),
  };
  const settings = {
    findFirst: jest
      .fn()
      .mockResolvedValue({ publicCustomerLoginEnabled: true }),
  };
  const account = { findFirst: jest.fn().mockResolvedValue({ id: accountId }) };
  const raw = jest.fn().mockResolvedValue([{ id: binding.sessionId }]);
  const prisma = {
    publicOrderTicket: ticket,
    tableQrToken: qr,
    tableSession,
    branchSettings: settings,
    storeCustomerAccount: account,
    $queryRaw: raw,
  } as unknown as PrismaService;
  const transact = jest.fn(
    (operation: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      operation(prisma as unknown as Prisma.TransactionClient),
  );
  prisma.$transaction = transact as never;
  prisma.runWithTransaction = jest.fn(
    (_tx: Prisma.TransactionClient, operation: () => Promise<unknown>) =>
      operation(),
  ) as never;
  const values: Record<string, unknown> = {
    PUBLIC_STORE_ENABLED: 'true',
    PUBLIC_STOREFRONT: 'true',
    PUBLIC_CUSTOMER_LOGIN: 'true',
    PUBLIC_STORE_TOKEN_SECRET: 'test-context-secret',
    PUBLIC_CHECKOUT_CAPTCHA_PROVIDER: 'turnstile',
    PUBLIC_CHECKOUT_CAPTCHA_SECRET: 'test-only',
    PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY: 'test-only',
    PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES: 'loja.example.com',
    CUSTOMER_OTP_CHANNEL: 'sms',
    MESSAGING_PROVIDER_SECRET_REF: 'sealed:v1:test-only',
    MESSAGING_TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`,
    MESSAGING_TWILIO_API_KEY_SID: `SK${'a'.repeat(32)}`,
    MESSAGING_TWILIO_FROM: '+5511999990000',
  };
  const config = {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
  const service = new PublicOrderContextService(
    prisma,
    config,
    { resolve } as unknown as StoreCustomerSessionResolver,
    { inspectTransactionalPresence: inspect } as unknown as IdempotencyService,
  );
  return {
    transact,
    service,
    binding,
    resolve,
    inspect,
    ticket,
    qr,
    tableSession,
    settings,
    account,
    raw,
    prisma,
    config,
  };
}

describe('v5 explicit context authority and read-only receipt', () => {
  it('never treats a context ref, UUID or phone as authentication', async () => {
    const h = harness();
    h.resolve.mockResolvedValue(null);
    await expect(
      h.service.receipt(
        store,
        { clientRequestId: requestId, orderProtocol: 'v5', customerContextRef },
        undefined,
      ),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      h.service.receipt(
        store,
        { clientRequestId: requestId, orderProtocol: 'v5' },
        undefined,
      ),
    ).rejects.toMatchObject({ status: 401 });
    expect(h.ticket.findFirst).not.toHaveBeenCalled();
    expect(h.inspect).not.toHaveBeenCalled();
  });

  it('rejects stale, switched or foreign account context before kernel inspection', async () => {
    const h = harness();
    h.resolve.mockResolvedValue({ ...h.binding, accountId: 'other-account' });
    await expect(
      h.service.receipt(
        store,
        { clientRequestId: requestId, customerContextRef },
        'Bearer opaque',
      ),
    ).rejects.toMatchObject({ status: 401 });
    expect(h.inspect).not.toHaveBeenCalled();
  });

  it('rejects an explicit Bearer without its durable account context', async () => {
    const h = harness();
    await expect(
      h.service.customer(store, {}, 'Bearer opaque'),
    ).rejects.toMatchObject({ status: 400 });
    expect(h.resolve).not.toHaveBeenCalled();
  });

  it('refuses a ticket belonging to a different account without revealing presence', async () => {
    const h = harness();
    h.ticket.findFirst.mockResolvedValue({
      id: 'ticket',
      storeCustomerAccountId: 'another-account',
      tableId: null,
      tableSessionId: null,
      tableQrTokenHash: null,
    });
    await expect(
      h.service.receipt(
        store,
        { clientRequestId: requestId, customerContextRef },
        'Bearer opaque',
      ),
    ).rejects.toMatchObject({ status: 401 });
    expect(h.inspect).not.toHaveBeenCalled();
  });

  it.each(['ABSENT', 'IN_PROGRESS'])(
    'returns %s only after account authorization and does not create/replay',
    async (state) => {
      const h = harness();
      h.inspect.mockResolvedValue(state);
      await expect(
        h.service.receipt(
          store,
          { clientRequestId: requestId, customerContextRef },
          'Bearer opaque',
        ),
      ).resolves.toEqual({ state });
      expect(h.inspect).toHaveBeenCalledWith({
        tenantId: store.tenantId,
        branchId: store.branchId,
        scope: 'public-order.create',
        key: requestId,
      });
      expect(h.transact).not.toHaveBeenCalled();
    },
  );

  it('completed receipt contains tracking status/value only, even while new login admission is off', async () => {
    const h = harness();
    const derived = derivedTrackingToken('ticket', 'test-context-secret');
    h.config.get = jest.fn((key) =>
      key === 'PUBLIC_CUSTOMER_LOGIN'
        ? 'false'
        : key === 'PUBLIC_STORE_TOKEN_SECRET'
          ? 'test-context-secret'
          : undefined,
    ) as never;
    h.ticket.findFirst
      .mockResolvedValueOnce({
        id: 'ticket',
        storeCustomerAccountId: accountId,
        tableId: null,
        tableSessionId: null,
        tableQrTokenHash: null,
      })
      .mockResolvedValueOnce({
        id: 'ticket',
        trackingTokenHash: derived.hash,
        status: PublicOrderTicketStatus.PENDING_REVIEW,
        totalCents: 3000,
        scheduledFor: null,
      });
    h.inspect.mockResolvedValue('COMPLETED');
    await expect(
      h.service.receipt(
        store,
        { clientRequestId: requestId, customerContextRef },
        'Bearer opaque',
      ),
    ).resolves.toEqual({
      state: 'COMPLETED',
      receipt: {
        trackingToken: derived.token,
        status: 'PENDING_REVIEW',
        totalCents: 3000,
      },
    });
    expect(h.settings.findFirst).not.toHaveBeenCalled();
    expect(h.transact).not.toHaveBeenCalled();
    expect(h.resolve).toHaveBeenCalledWith(
      store,
      'Bearer opaque',
      undefined,
      false,
    );
  });

  it('a completed command without a visible matching ticket remains IN_PROGRESS, never fabricated ABSENT', async () => {
    const h = harness();
    h.inspect.mockResolvedValue('COMPLETED');
    await expect(
      h.service.receipt(
        store,
        { clientRequestId: requestId, customerContextRef },
        'Bearer opaque',
      ),
    ).resolves.toEqual({ state: 'IN_PROGRESS' });
  });

  it('original QR grants only its exact receipt after rotation/closure', async () => {
    const h = harness();
    h.ticket.findFirst.mockResolvedValue({
      id: 'ticket',
      storeCustomerAccountId: null,
      tableId,
      tableSessionId: sessionId,
      tableQrTokenHash: hashTableToken(tableToken),
    });
    await expect(
      h.service.receipt(
        store,
        { clientRequestId: requestId, tableContextRef, tableToken },
        undefined,
      ),
    ).resolves.toEqual({ state: 'ABSENT' });
    expect(h.qr.findFirst).not.toHaveBeenCalled();
    expect(h.tableSession.findFirst).not.toHaveBeenCalled();
    expect(h.inspect).toHaveBeenCalledTimes(1);
  });

  it('rotated QR requires the same persisted OPEN session; a reopened attendance is refused', async () => {
    const h = harness();
    h.ticket.findFirst.mockResolvedValue({
      id: 'ticket',
      storeCustomerAccountId: null,
      tableId,
      tableSessionId: sessionId,
      tableQrTokenHash: hashTableToken(tableToken),
    });
    await expect(
      h.service.receipt(
        store,
        { clientRequestId: requestId, tableContextRef, tableToken: rotated },
        undefined,
      ),
    ).resolves.toEqual({ state: 'ABSENT' });
    expect(h.tableSession.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          id: sessionId,
          tableId,
          status: 'OPEN',
        },
      }),
    );
    h.inspect.mockClear();
    h.tableSession.findFirst.mockResolvedValue(null);
    await expect(
      h.service.receipt(
        store,
        { clientRequestId: requestId, tableContextRef, tableToken: rotated },
        undefined,
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(h.inspect).not.toHaveBeenCalled();
  });

  it('wrong original QR, missing QR, or substituted session never reveals command presence', async () => {
    const h = harness();
    h.ticket.findFirst.mockResolvedValue({
      id: 'ticket',
      storeCustomerAccountId: null,
      tableId,
      tableSessionId: sessionId,
      tableQrTokenHash: hashTableToken(tableToken),
    });
    const other = tableContextRefOf(
      tableId,
      '159de234-c98c-4348-9aa8-f17b6778bf99',
    );
    for (const input of [
      { tableContextRef },
      { tableContextRef: other, tableToken },
      { tableContextRef, tableToken: 'bad' },
    ]) {
      await expect(
        h.service.receipt(
          store,
          { clientRequestId: requestId, ...input },
          undefined,
        ),
      ).rejects.toMatchObject({ status: 404 });
    }
    expect(h.inspect).not.toHaveBeenCalled();
  });

  it('TABLE placement requires active QR and exact OPEN session before the kernel', async () => {
    const h = harness();
    h.tableSession.findFirst.mockResolvedValue(null);
    await expect(
      h.service.authorizePlacement(
        store,
        {
          clientRequestId: requestId,
          orderProtocol: 'v5',
          fulfillment: 'TABLE',
          tableContextRef,
          tableToken,
        } as CreatePublicOrderDto,
        undefined,
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(h.transact).not.toHaveBeenCalled();
  });

  it('execute-only revalidates the same locked customer session, including revocation after admission', async () => {
    const h = harness();
    h.resolve.mockResolvedValue(null);
    await expect(
      h.service.assertCustomerExecution(
        store,
        { customerContextRef },
        h.binding,
        'Bearer opaque',
      ),
    ).rejects.toMatchObject({ status: 401 });
    expect(h.raw).toHaveBeenCalledTimes(2);
    const statements = h.raw.mock.calls.map((call: [Prisma.Sql]) =>
      call[0].strings.join(''),
    );
    expect(statements[0]).toContain('StoreCustomerAccount');
    expect(statements[1]).toContain('StoreCustomerSession');
    expect(h.account.findFirst).not.toHaveBeenCalled();
    expect(h.resolve).toHaveBeenCalledWith(
      store,
      'Bearer opaque',
      undefined,
      false,
    );
  });

  it('first account placement/quote preserves normal sliding activity outside transaction; receipt uses read-only resolver', async () => {
    const h = harness();
    await h.service.authorizePlacement(
      store,
      {
        clientRequestId: requestId,
        fulfillment: 'PICKUP',
        customerContextRef,
      } as CreatePublicOrderDto,
      'Bearer opaque',
    );
    expect(h.resolve).toHaveBeenLastCalledWith(
      store,
      'Bearer opaque',
      undefined,
      true,
    );
    await h.service.quoteCustomer(
      store,
      { customerContextRef },
      'Bearer opaque',
    );
    expect(h.resolve).toHaveBeenLastCalledWith(
      store,
      'Bearer opaque',
      undefined,
      true,
    );
    expect(h.transact).not.toHaveBeenCalled();
    await h.service.receipt(
      store,
      { clientRequestId: requestId, customerContextRef },
      'Bearer opaque',
    );
    expect(h.resolve).toHaveBeenLastCalledWith(
      store,
      'Bearer opaque',
      undefined,
      false,
    );
  });

  it('execute-only refuses erased account and disabled branch; guest never touches private auth', async () => {
    const h = harness();
    h.account.findFirst.mockResolvedValue(null);
    await expect(
      h.service.assertCustomerExecution(
        store,
        { customerContextRef },
        h.binding,
        'Bearer opaque',
      ),
    ).rejects.toMatchObject({ status: 401 });
    h.account.findFirst.mockResolvedValue({ id: accountId });
    h.settings.findFirst.mockResolvedValue(null);
    await expect(
      h.service.assertCustomerExecution(
        store,
        { customerContextRef },
        h.binding,
        'Bearer opaque',
      ),
    ).rejects.toMatchObject({ status: 404 });
    h.raw.mockClear();
    await h.service.assertCustomerExecution(store, {}, null, undefined);
    expect(h.raw).not.toHaveBeenCalled();
  });
});
