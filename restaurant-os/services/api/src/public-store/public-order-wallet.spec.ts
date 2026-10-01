import type { PrismaService } from '../database/prisma.service';
import type { StoreCustomerWalletService } from './customer/store-customer-wallet.service';
import type { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { PublicOrderService } from './public-order.service';
import { customerContextRefOf } from './public-order-context';
import type { ResolvedStore } from './public-store-resolver.service';

describe('saved card admission before order reservation', () => {
  const store = { tenantId: 'tenant-a', branchId: 'branch-a' } as ResolvedStore;
  const dto = {
    clientRequestId: 'request-1',
    orderProtocol: 'v5',
    customerContextRef: customerContextRefOf('account-a'),
    card: { savedCardId: 'card-a', token: 'expired-token' },
  } as CreatePublicOrderDto;
  function setup(previous: unknown) {
    const findFirst = jest.fn().mockResolvedValue(previous);
    const authorizePayment = jest
      .fn()
      .mockRejectedValue(new Error('removed/expired/off'));
    const service = new PublicOrderService(
      { publicOrderTicket: { findFirst } } as unknown as PrismaService,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      null as never,
      undefined,
      undefined,
      undefined,
      { authorizePayment } as unknown as StoreCustomerWalletService,
    );
    return { service, findFirst, authorizePayment };
  }
  it('new invalid saved card fails before order/stock/charge can be reserved', async () => {
    const { service, authorizePayment } = setup(null);
    await expect(
      service.preflightSavedCard(store, dto, 'account-a'),
    ).rejects.toThrow('removed/expired/off');
    expect(authorizePayment).toHaveBeenCalledWith(
      store,
      'account-a',
      'card-a',
      'expired-token',
    );
  });
  it('durable ticket replay never consults a removed card, consumed token or disabled wallet', async () => {
    const { service, authorizePayment, findFirst } = setup({
      id: 'ticket-existing',
      storeCustomerAccountId: 'account-a',
    });
    await expect(
      service.preflightSavedCard(store, dto, 'account-a'),
    ).resolves.toBeUndefined();
    expect(authorizePayment).not.toHaveBeenCalled();
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        clientRequestId: 'request-1',
      },
      select: { id: true, storeCustomerAccountId: true },
    });
  });
  it('a guest cannot claim a wallet; a new ordinary card never enters the wallet', async () => {
    const { service, authorizePayment } = setup(null);
    await expect(
      service.preflightSavedCard(store, dto, null),
    ).rejects.toThrow();
    await service.preflightSavedCard(store, { ...dto, card: undefined }, null);
    expect(authorizePayment).not.toHaveBeenCalled();
  });
  it.each([
    { ...dto, orderProtocol: undefined, customerContextRef: undefined },
    { ...dto, customerContextRef: undefined },
    { ...dto, customerContextRef: customerContextRefOf('account-b') },
  ])(
    'denies legacy or foreign context before even checking a replay',
    async (body) => {
      const { service, authorizePayment, findFirst } = setup({
        id: 'ticket-existing',
        storeCustomerAccountId: 'account-a',
      });
      await expect(
        service.preflightSavedCard(store, body, 'account-a'),
      ).rejects.toThrow();
      expect(findFirst).not.toHaveBeenCalled();
      expect(authorizePayment).not.toHaveBeenCalled();
    },
  );
  it('a durable ticket belonging to another account is never replayed or charged', async () => {
    const { service, authorizePayment } = setup({
      id: 'ticket-existing',
      storeCustomerAccountId: 'account-b',
    });
    await expect(
      service.preflightSavedCard(store, dto, 'account-a'),
    ).rejects.toThrow();
    expect(authorizePayment).not.toHaveBeenCalled();
  });
});
