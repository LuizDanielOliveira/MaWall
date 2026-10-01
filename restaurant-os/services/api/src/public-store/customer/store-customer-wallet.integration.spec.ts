import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { TenantContextService } from '../../database/tenant-context.service';
import { IdempotencyService } from '../../domain-events/idempotency.service';
import type { MercadoPagoCardRegistry } from '../../payments/mercadopago-card.registry';
import type { ResolvedStore } from '../public-store-resolver.service';
import { StoreCustomerWalletService } from './store-customer-wallet.service';

describe('customer wallet: PostgreSQL isolation and durable commands', () => {
  let prisma: PrismaService;
  let context: TenantContextService;
  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    if (
      !databaseUrl ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    )
      throw new Error('Disposable database required');
    context = new TenantContextService();
    const config = {
      get: (key: string, fallback?: unknown) =>
        key === 'DATABASE_URL'
          ? databaseUrl
          : key === 'DATABASE_POOL_SIZE'
            ? 2
            : fallback,
      getOrThrow: () => databaseUrl,
    } as ConfigService;
    prisma = new PrismaService(config, context);
    await prisma.onModuleInit();
  });
  afterAll(async () => {
    await prisma.onModuleDestroy();
  });
  async function fixture() {
    const tenantId = randomUUID(),
      branchId = randomUUID(),
      accountId = randomUUID();
    await context.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Create disposable wallet fixture tenant',
      },
      () =>
        prisma.tenant.create({
          data: { id: tenantId, name: 'Wallet fixture', slug: randomUUID() },
        }),
    );
    await context.runWithTenant(tenantId, async () => {
      await prisma.branch.create({
        data: { id: branchId, tenantId, name: 'Branch', slug: 'branch' },
      });
      await prisma.storeCustomerAccount.create({
        data: {
          id: accountId,
          tenantId,
          phoneE164: '+5511988889090',
          recoveryEmail: 'ana@example.test',
          recoveryEmailVerifiedAt: new Date(),
        },
      });
    });
    return { store: { tenantId, branchId } as ResolvedStore, accountId };
  }
  function service() {
    let enabled = true;
    const cards = [
      {
        id: 'card-one',
        brand: 'Visa',
        last4: '4242',
        expirationMonth: 12,
        expirationYear: 2030,
        paymentMethodId: 'visa',
        issuerId: '1',
        securityCodeLength: 3,
      },
    ];
    const client = {
      accountRef: 'merchant-one',
      environment: 'sandbox',
      createCustomer: jest.fn().mockResolvedValue('customer-one'),
      assertCustomer: jest.fn().mockResolvedValue(undefined),
      cards: jest.fn().mockImplementation(() => Promise.resolve([...cards])),
      save: jest.fn().mockResolvedValue(undefined),
      remove: jest.fn().mockResolvedValue(undefined),
      assertToken: jest.fn().mockResolvedValue(undefined),
      eraseCustomer: jest.fn().mockResolvedValue(undefined),
    };
    const registry = { walletFor: jest.fn().mockResolvedValue(client) };
    const config = {
      get: () => (enabled ? 'true' : 'false'),
    } as unknown as ConfigService;
    return {
      wallet: new StoreCustomerWalletService(
        prisma,
        config,
        registry as unknown as MercadoPagoCardRegistry,
        new IdempotencyService(prisma),
      ),
      client,
      registry,
      disable: () => {
        enabled = false;
      },
    };
  }
  it('same command saves once, hides tokens in receipts and binds every card to account, merchant and environment', async () => {
    const { store, accountId } = await fixture();
    await context.runWithTenant(store.tenantId, async () => {
      const { wallet, client } = service();
      const token = 'opaque-sensitive-token-123456';
      const key = randomUUID();
      await wallet.save(store, accountId, token, true, key);
      await wallet.save(store, accountId, token, true, key);
      expect(client.save).toHaveBeenCalledTimes(1);
      expect(client.createCustomer).toHaveBeenCalledTimes(1);
      const profiles = await prisma.storeCustomerPaymentProfile.findMany({
        where: { tenantId: store.tenantId, accountId },
      });
      expect(profiles).toHaveLength(1);
      const receipt = await prisma.idempotencyKey.findFirstOrThrow({
        where: { tenantId: store.tenantId, scope: 'customer-card.save' },
      });
      expect(JSON.stringify(receipt)).not.toContain(token);
      expect(receipt.response).toEqual({ saved: true });
      await expect(
        wallet.authorizePayment(
          store,
          accountId,
          'card-one',
          'fresh-cvv-token-123456',
        ),
      ).resolves.toMatchObject({
        customerId: 'customer-one',
        accountRef: 'merchant-one',
        environment: 'sandbox',
      });
      await expect(
        wallet.authorizePayment(
          store,
          accountId,
          'foreign-card',
          'fresh-cvv-token-123456',
        ),
      ).rejects.toThrow();
      client.accountRef = 'merchant-two';
      expect(await wallet.list(store, accountId)).toEqual({
        available: true,
        cards: [],
      });
      await expect(
        wallet.authorizePayment(
          store,
          accountId,
          'card-one',
          'fresh-cvv-token-123456',
        ),
      ).rejects.toThrow();
      client.accountRef = 'merchant-one';
      client.environment = 'production';
      expect(await wallet.list(store, accountId)).toEqual({
        available: true,
        cards: [],
      });
      const foreign = await fixture();
      await expect(
        context.runWithTenant(foreign.store.tenantId, () =>
          prisma.storeCustomerPaymentProfile.create({
            data: {
              tenantId: foreign.store.tenantId,
              accountId,
              merchantAccountRef: 'merchant-one',
              environment: 'sandbox',
              consentAt: new Date(),
            },
          }),
        ),
      ).rejects.toThrow();
    });
  });
  it('gate and email verification deny all writes; ambiguous provider call cannot be reissued under the same key', async () => {
    const { store, accountId } = await fixture();
    await context.runWithTenant(store.tenantId, async () => {
      const { wallet, client, disable } = service();
      await expect(
        wallet.save(store, accountId, 'token-12345678901', false, randomUUID()),
      ).rejects.toThrow();
      client.save.mockRejectedValueOnce(new Error('provider unavailable'));
      const key = randomUUID();
      await expect(
        wallet.save(store, accountId, 'token-12345678901', true, key),
      ).rejects.toThrow();
      await expect(
        wallet.save(store, accountId, 'token-12345678901', true, key),
      ).rejects.toMatchObject({
        response: { code: 'IDEMPOTENCY_COMMAND_PENDING' },
      });
      expect(client.save).toHaveBeenCalledTimes(1);
      await prisma.storeCustomerAccount.updateMany({
        where: { tenantId: store.tenantId, id: accountId },
        data: { recoveryEmailVerifiedAt: null },
      });
      expect(await wallet.list(store, accountId)).toMatchObject({
        available: false,
        reason: 'EMAIL_VERIFICATION_REQUIRED',
      });
      await expect(
        wallet.save(store, accountId, 'token-12345678901', true, randomUUID()),
      ).rejects.toThrow();
      disable();
      expect(await wallet.list(store, accountId)).toEqual({
        available: false,
        reason: 'DISABLED',
        cards: [],
      });
      await expect(
        wallet.remove(store, accountId, 'card-one', randomUUID()),
      ).rejects.toThrow();
      expect(client.remove).not.toHaveBeenCalled();
    });
  });
  it('erasure retains provider references on failure, then deletes only after provider confirmation even with wallet OFF', async () => {
    const { store, accountId } = await fixture();
    await context.runWithTenant(store.tenantId, async () => {
      const { wallet, client, disable } = service();
      await wallet.save(
        store,
        accountId,
        'token-12345678901',
        true,
        randomUUID(),
      );
      await prisma.paymentProviderAccount.create({
        data: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          provider: 'mercadopago',
          externalAccountRef: 'merchant-one',
          environment: 'sandbox',
          status: 'ACTIVE',
          credentialRef: 'fixture-never-opened',
        },
      });
      await prisma.storeCustomerAccount.updateMany({
        where: { tenantId: store.tenantId, id: accountId },
        data: {
          erasedAt: new Date(),
          phoneE164: '#1234567890abcde',
          recoveryEmail: null,
          recoveryEmailVerifiedAt: null,
        },
      });
      disable();
      client.eraseCustomer.mockRejectedValueOnce(new Error('timeout'));
      expect(await wallet.purgeErasedProfiles(store.tenantId)).toEqual({
        purged: 0,
        pending: 1,
      });
      expect(
        await prisma.storeCustomerPaymentProfile.count({
          where: { tenantId: store.tenantId, accountId },
        }),
      ).toBe(1);
      expect(await wallet.purgeErasedProfiles(store.tenantId)).toEqual({
        purged: 1,
        pending: 0,
      });
      expect(
        await prisma.storeCustomerPaymentProfile.count({
          where: { tenantId: store.tenantId, accountId },
        }),
      ).toBe(0);
    });
  });
  it('erasure during external customer creation preserves its confirmed reference and never saves a card', async () => {
    const { store, accountId } = await fixture();
    await context.runWithTenant(store.tenantId, async () => {
      const { wallet, client } = service();
      client.createCustomer.mockImplementationOnce(async () => {
        await prisma.storeCustomerAccount.updateMany({
          where: { tenantId: store.tenantId, id: accountId },
          data: {
            erasedAt: new Date(),
            phoneE164: '#1234567890abcde',
            recoveryEmail: null,
            recoveryEmailVerifiedAt: null,
          },
        });
        expect(await wallet.purgeErasedProfiles(store.tenantId)).toEqual({
          purged: 0,
          pending: 1,
        });
        return 'customer-created-during-erasure';
      });
      await expect(
        wallet.save(store, accountId, 'token-12345678901', true, randomUUID()),
      ).rejects.toThrow();
      expect(client.save).not.toHaveBeenCalled();
      const profile = await prisma.storeCustomerPaymentProfile.findFirstOrThrow(
        { where: { tenantId: store.tenantId, accountId } },
      );
      expect(profile.providerCustomerId).toBe(
        'customer-created-during-erasure',
      );
    });
  });
  it('one hundred uncertain profiles do not starve later erasure work across batches', async () => {
    const { store, accountId } = await fixture();
    await context.runWithTenant(store.tenantId, async () => {
      const { wallet, client } = service();
      await prisma.storeCustomerPaymentProfile.createMany({
        data: Array.from({ length: 100 }, (_, index) => ({
          tenantId: store.tenantId,
          accountId,
          merchantAccountRef: `uncertain-${index}`,
          environment: 'sandbox',
          consentAt: new Date('2026-01-01'),
          updatedAt: new Date('2026-01-01'),
        })),
      });
      await prisma.storeCustomerPaymentProfile.create({
        data: {
          tenantId: store.tenantId,
          accountId,
          merchantAccountRef: 'merchant-one',
          environment: 'sandbox',
          providerCustomerId: 'confirmed-later',
          consentAt: new Date('2026-01-02'),
          updatedAt: new Date('2026-01-02'),
        },
      });
      await prisma.paymentProviderAccount.create({
        data: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          provider: 'mercadopago',
          externalAccountRef: 'merchant-one',
          environment: 'sandbox',
          status: 'ACTIVE',
          credentialRef: 'fixture-never-opened',
        },
      });
      await prisma.storeCustomerAccount.updateMany({
        where: { tenantId: store.tenantId, id: accountId },
        data: {
          erasedAt: new Date(),
          recoveryEmail: null,
          recoveryEmailVerifiedAt: null,
        },
      });
      expect(await wallet.purgeErasedProfiles(store.tenantId)).toEqual({
        purged: 0,
        pending: 100,
      });
      expect(await wallet.purgeErasedProfiles(store.tenantId)).toEqual({
        purged: 1,
        pending: 99,
      });
      expect(client.eraseCustomer).toHaveBeenCalledWith(
        'confirmed-later',
        expect.any(String),
      );
      expect(
        await prisma.storeCustomerPaymentProfile.count({
          where: { tenantId: store.tenantId, accountId },
        }),
      ).toBe(100);
    });
  });
});
