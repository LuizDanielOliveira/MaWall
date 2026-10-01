import type { PrismaService } from '../../database/prisma.service';
import type {
  DeliveryQuoteService,
  QuoteTokenPayload,
} from '../delivery-quote.service';
import type { ResolvedStore } from '../public-store-resolver.service';
import {
  maskFreeText,
  MAX_SAVED_ADDRESSES,
  StoreCustomerAddressService,
} from './store-customer-address.service';
import { STORE_CUSTOMER_CODES } from './store-customer.errors';

const STORE: ResolvedStore = {
  tenantId: 'tenant-a',
  branchId: 'branch-1',
  name: 'Loja A',
  slug: 'loja-a',
  logoUrl: null,
  addressLabel: null,
  contactPhone: null,
  coverUrl: null,
  description: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};

const payload: QuoteTokenPayload = {
  tenantId: 'tenant-a',
  branchId: 'branch-1',
  latitude: -2.5307,
  longitude: -44.3068,
  precisionSource: 'PIN_CONFIRMED',
  precisionMeters: 10,
  distanceMeters: 2_000,
  feeCents: 700,
  withinRange: true,
  estimated: false,
  address: {
    street: 'Rua das Flores',
    number: '120',
    complement: 'Casa 2',
    district: 'Centro',
    city: 'Sao Luis',
    state: 'ma',
    postalCode: '65020-000',
    reference: 'Portao verde ao lado da farmacia',
  },
  exp: Date.now() + 60_000,
  fulfillment: 'DELIVERY',
  accountId: 'conta-1',
};

function fake(count = 0, rows: Array<Record<string, unknown>> = []) {
  const address = {
    findMany: jest.fn().mockResolvedValue(rows),
    findFirst: jest.fn().mockResolvedValue(rows[0] ?? null),
    count: jest.fn().mockResolvedValue(count),
    create: jest.fn().mockResolvedValue({ id: 'end-novo' }),
    deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const prisma = {
    storeCustomerAddress: address,
    $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        storeCustomerAddress: address,
        $queryRaw: jest.fn().mockResolvedValue([]),
      }),
    ),
  } as unknown as PrismaService;
  const verifyQuoteToken = jest.fn().mockReturnValue(payload);
  const quotes = { verifyQuoteToken } as unknown as DeliveryQuoteService;
  return {
    service: new StoreCustomerAddressService(prisma, quotes),
    address,
    verifyQuoteToken,
  };
}

describe('maskFreeText (S-08)', () => {
  it('primeira letra e pontos; vazio e null continuam null', () => {
    expect(maskFreeText('Casa 2')).toBe('C••••');
    expect(maskFreeText('  ')).toBeNull();
    expect(maskFreeText(null)).toBeNull();
  });
});

describe('StoreCustomerAddressService.add (S-17: so do token)', () => {
  const dto = { label: '  Casa  ', quoteToken: 'tok' };

  it('copia rua, numero, coordenada e precisao do PAYLOAD VERIFICADO — nunca do corpo', async () => {
    const { service, address, verifyQuoteToken } = fake(1);
    await service.add({ store: STORE, accountId: 'conta-1', dto });
    expect(verifyQuoteToken).toHaveBeenCalledWith('tok', STORE);
    expect(address.create).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant-a',
        accountId: 'conta-1',
        label: 'Casa',
        postalCode: '65020000',
        street: 'Rua das Flores',
        number: '120',
        complement: 'Casa 2',
        district: 'Centro',
        city: 'Sao Luis',
        state: 'MA',
        reference: 'Portao verde ao lado da farmacia',
        latitude: -2.5307,
        longitude: -44.3068,
        precision: 'PIN_CONFIRMED',
        sortOrder: 1,
      },
      select: { id: true },
    });
  });

  it('token invalido, de retirada ou sem coordenada: o MESMO 400, nada gravado', async () => {
    for (const bad of [
      null,
      { ...payload, fulfillment: 'PICKUP' as const },
      { ...payload, latitude: null, longitude: null },
      { ...payload, precisionSource: null },
    ]) {
      const { service, address, verifyQuoteToken } = fake(0);
      verifyQuoteToken.mockReturnValue(bad);
      await expect(
        service.add({ store: STORE, accountId: 'conta-1', dto }),
      ).rejects.toMatchObject({
        status: 400,
        response: { code: STORE_CUSTOMER_CODES.ADDRESS_QUOTE_INVALID },
      });
      expect(address.create).not.toHaveBeenCalled();
    }
  });

  it('cinco enderecos e o teto: o sexto recebe 409', async () => {
    const { service, address } = fake(MAX_SAVED_ADDRESSES);
    await expect(
      service.add({ store: STORE, accountId: 'conta-1', dto }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: STORE_CUSTOMER_CODES.ADDRESS_LIMIT },
    });
    expect(address.create).not.toHaveBeenCalled();
  });

  it('editing preserves the ID and works at the five-address limit; other account tokens are rejected', async () => {
    const { service, address, verifyQuoteToken } = fake(MAX_SAVED_ADDRESSES);
    await service.add({
      store: STORE,
      accountId: 'conta-1',
      addressId: 'end-1',
      dto,
    });
    expect(address.create).not.toHaveBeenCalled();
    expect(address.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: STORE.tenantId, accountId: 'conta-1', id: 'end-1' },
        data: expect.objectContaining({ label: 'Casa' }) as unknown,
      }),
    );
    verifyQuoteToken.mockReturnValue({ ...payload, accountId: 'conta-2' });
    await expect(
      service.add({
        store: STORE,
        accountId: 'conta-1',
        addressId: 'end-1',
        dto,
      }),
    ).rejects.toMatchObject({
      response: { code: STORE_CUSTOMER_CODES.ADDRESS_QUOTE_INVALID },
    });
    expect(address.updateMany).toHaveBeenCalledTimes(1);
  });

  it('an address ID from another account cannot be edited', async () => {
    const { service, address } = fake();
    address.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.add({
        store: STORE,
        accountId: 'conta-1',
        addressId: 'foreign',
        dto,
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(address.create).not.toHaveBeenCalled();
  });
});

describe('StoreCustomerAddressService.list / get / remove', () => {
  const row = {
    id: 'end-1',
    label: 'Casa',
    postalCode: '65020000',
    street: 'Rua das Flores',
    number: '120',
    complement: 'Casa 2',
    district: 'Centro',
    city: 'Sao Luis',
    state: 'MA',
    reference: 'Portao verde ao lado da farmacia',
    precision: 'PIN_CONFIRMED',
  };

  it('a lista MASCARA complemento e referencia; o "mostrar" devolve inteiro; ambos dentro da conta', async () => {
    const { service, address } = fake(1, [row]);
    const list = await service.list({
      tenantId: 'tenant-a',
      accountId: 'conta-1',
    });
    expect(list[0]).toMatchObject({
      complement: 'C••••',
      reference: 'P••••',
      street: 'Rua das Flores',
    });
    expect(address.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-a', accountId: 'conta-1' },
        take: MAX_SAVED_ADDRESSES,
      }),
    );

    const full = await service.get({
      tenantId: 'tenant-a',
      accountId: 'conta-1',
      addressId: 'end-1',
    });
    expect(full).toMatchObject({
      complement: 'Casa 2',
      reference: 'Portao verde ao lado da farmacia',
    });
    expect(address.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-a', accountId: 'conta-1', id: 'end-1' },
      }),
    );
  });

  it('remove so dentro da conta (accountId + id)', async () => {
    const { service, address } = fake();
    await service.remove({
      tenantId: 'tenant-a',
      accountId: 'conta-1',
      addressId: 'end-1',
    });
    expect(address.deleteMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-a', accountId: 'conta-1', id: 'end-1' },
    });
  });
});
