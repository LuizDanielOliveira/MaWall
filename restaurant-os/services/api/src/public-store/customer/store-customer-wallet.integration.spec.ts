import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../database/prisma.service';
import { TenantContextService } from '../../database/tenant-context.service';
import { IdempotencyService } from '../../domain-events/idempotency.service';
import type { MercadoPagoCardRegistry } from '../../payments/mercadopago-card.registry';
import type { ResolvedStore } from '../public-store-resolver.service';
import { StoreCustomerWalletService } from './store-customer-wallet.service';
import { SecretResolverService } from '../../secrets/secret-resolver.service';
import { FakeMasterKeyProvider } from '../../../test/provider-harness';
import { paymentProfileRecoveryScope } from '../../payments/payment-profile-recovery';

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
      await prisma.branchSettings.create({
        data: { tenantId, branchId, publicCustomerSavedCardsEnabled: true },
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
      recoverCustomer: jest.fn().mockResolvedValue(null),
      assertCustomer: jest.fn().mockResolvedValue(undefined),
      assertProfile: jest.fn().mockResolvedValue(undefined),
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
    const secrets = new SecretResolverService(
      new ConfigService({}),
      new FakeMasterKeyProvider(
        { current: 1, previous: null },
        { 1: '99'.repeat(32) },
      ),
    );
    return {
      wallet: new StoreCustomerWalletService(
        prisma,
        config,
        registry as unknown as MercadoPagoCardRegistry,
        new IdempotencyService(prisma),
        secrets,
      ),
      client,
      registry,
      secrets,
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
      expect(await wallet.list(store, accountId)).toMatchObject({
        available: false,
        reason: 'DISABLED',
        cards: [expect.objectContaining({ id: 'card-one' })],
      });
      await expect(
        wallet.remove(store, accountId, 'card-one', randomUUID()),
      ).resolves.toMatchObject({ available: false, reason: 'DISABLED' });
      expect(client.remove).toHaveBeenCalledWith('customer-one', 'card-one');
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
  it('branch opt-in gates enrollment and payment while legacy cards remain visible and removable', async () => {
    const { store, accountId } = await fixture();
    await context.runWithTenant(store.tenantId, async () => {
      const { wallet, client } = service();
      await wallet.save(
        store,
        accountId,
        'token-12345678901',
        true,
        randomUUID(),
      );
      await prisma.branchSettings.updateMany({
        where: { tenantId: store.tenantId, branchId: store.branchId },
        data: { publicCustomerSavedCardsEnabled: false },
      });
      client.save.mockClear();
      client.assertToken.mockClear();
      client.createCustomer.mockClear();
      expect(await wallet.list(store, accountId)).toMatchObject({
        available: false,
        reason: 'DISABLED',
        cards: [expect.objectContaining({ id: 'card-one' })],
      });
      await expect(
        wallet.save(
          store,
          accountId,
          'another-token-123456789',
          true,
          randomUUID(),
        ),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_CARDS_UNAVAILABLE' },
      });
      await expect(
        wallet.authorizePayment(
          store,
          accountId,
          'card-one',
          'fresh-token-123456789',
        ),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_CARDS_UNAVAILABLE' },
      });
      expect(client.save).not.toHaveBeenCalled();
      expect(client.createCustomer).not.toHaveBeenCalled();
      expect(client.assertToken).not.toHaveBeenCalled();
      // Management does not require re-entering an email just to delete a card.
      await prisma.storeCustomerAccount.updateMany({
        where: { tenantId: store.tenantId, id: accountId },
        data: { recoveryEmail: null, recoveryEmailVerifiedAt: null },
      });
      await wallet.remove(store, accountId, 'card-one', randomUUID());
      expect(client.remove).toHaveBeenCalledWith('customer-one', 'card-one');
      expect(client.assertProfile).toHaveBeenCalledWith(
        'customer-one',
        expect.any(String),
      );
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
  it('a crashed create is recovered after account erasure and restart; uncertain search and deletion keep durable authority', async () => {
    const { store, accountId } = await fixture();
    await context.runWithTenant(store.tenantId, async () => {
      const first = service();
      let profileId = '';
      first.client.createCustomer.mockImplementationOnce(async (id: string) => {
        const saved = await prisma.storeCustomerPaymentProfile.findFirstOrThrow(
          {
            where: { tenantId: store.tenantId, id },
          },
        );
        profileId = saved.id;
        expect(saved.providerCustomerId).toBeNull();
        expect(saved.providerCreateAttemptedAt).toBeInstanceOf(Date);
        expect(saved.providerRecoveryEmailRef).toMatch(/^scoped:v1:/);
        expect(JSON.stringify(saved)).not.toContain('ana@example.test');
        await expect(
          first.secrets.resolve(
            saved.providerRecoveryEmailRef!,
            paymentProfileRecoveryScope(saved),
          ),
        ).resolves.toBe('ana@example.test');
        throw new Error('process lost its response after external create');
      });
      await expect(
        first.wallet.save(
          store,
          accountId,
          'token-12345678901',
          true,
          randomUUID(),
        ),
      ).rejects.toThrow();
      expect(first.client.save).not.toHaveBeenCalled();
      // A different command key must not repeat an external create whose
      // outcome was lost; this applies before the account is erased, too.
      await expect(
        first.wallet.save(
          store,
          accountId,
          'another-token-123456',
          true,
          randomUUID(),
        ),
      ).rejects.toThrow();
      expect(first.client.createCustomer).toHaveBeenCalledTimes(1);
      expect(first.client.recoverCustomer).toHaveBeenCalledWith(
        profileId,
        'ana@example.test',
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
          recoveryEmail: null,
          recoveryEmailVerifiedAt: null,
        },
      });
      const restarted = service();
      restarted.disable();
      // A negative search cannot prove an in-flight request will never finish.
      expect(
        await restarted.wallet.purgeErasedProfiles(store.tenantId),
      ).toEqual({ purged: 0, pending: 1 });
      expect(restarted.client.recoverCustomer).toHaveBeenCalledWith(
        profileId,
        'ana@example.test',
      );
      expect(restarted.client.createCustomer).not.toHaveBeenCalled();
      expect(restarted.client.eraseCustomer).not.toHaveBeenCalled();
      const uncertain =
        await prisma.storeCustomerPaymentProfile.findFirstOrThrow({
          where: { tenantId: store.tenantId, id: profileId },
        });
      expect(uncertain.providerRecoveryEmailRef).not.toBeNull();
      restarted.client.recoverCustomer.mockResolvedValueOnce(
        'recovered-customer',
      );
      restarted.client.eraseCustomer.mockRejectedValueOnce(
        new Error('delete timeout'),
      );
      expect(
        await restarted.wallet.purgeErasedProfiles(store.tenantId),
      ).toEqual({ purged: 0, pending: 1 });
      const recovered =
        await prisma.storeCustomerPaymentProfile.findFirstOrThrow({
          where: { tenantId: store.tenantId, id: profileId },
        });
      expect(recovered.providerCustomerId).toBe('recovered-customer');
      expect(recovered.providerRecoveryEmailRef).toBeNull();
      expect(
        await restarted.wallet.purgeErasedProfiles(store.tenantId),
      ).toEqual({ purged: 1, pending: 0 });
      expect(restarted.client.recoverCustomer).toHaveBeenCalledTimes(2);
      expect(restarted.client.eraseCustomer).toHaveBeenLastCalledWith(
        'recovered-customer',
        profileId,
      );
      expect(
        await prisma.storeCustomerPaymentProfile.count({
          where: { tenantId: store.tenantId },
        }),
      ).toBe(0);
    });
  });
  it('vault failure rolls back the intent and never dispatches a PSP create', async () => {
    const { store, accountId } = await fixture();
    await context.runWithTenant(store.tenantId, async () => {
      const { wallet, client, secrets } = service();
      jest.spyOn(secrets, 'sealScoped').mockImplementationOnce(() => {
        throw new Error('vault offline');
      });
      await expect(
        wallet.save(store, accountId, 'token-12345678901', true, randomUUID()),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_CARDS_UNAVAILABLE' },
      });
      expect(client.createCustomer).not.toHaveBeenCalled();
      expect(
        await prisma.storeCustomerPaymentProfile.count({
          where: { tenantId: store.tenantId },
        }),
      ).toBe(0);
    });
  });
  it('two concurrent save commands claim only one external customer creation', async () => {
    const { store, accountId } = await fixture();
    await context.runWithTenant(store.tenantId, async () => {
      const { wallet, client } = service();
      let entered!: () => void, finish!: (id: string) => void;
      const dispatched = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const external = new Promise<string>((resolve) => {
        finish = resolve;
      });
      client.createCustomer.mockImplementationOnce(() => {
        entered();
        return external;
      });
      const first = wallet.save(
        store,
        accountId,
        'token-first-12345678',
        true,
        randomUUID(),
      );
      await dispatched;
      try {
        await expect(
          wallet.save(
            store,
            accountId,
            'token-second-12345678',
            true,
            randomUUID(),
          ),
        ).rejects.toMatchObject({
          response: { code: 'CUSTOMER_CARDS_UNAVAILABLE' },
        });
        expect(client.createCustomer).toHaveBeenCalledTimes(1);
        expect(client.recoverCustomer).toHaveBeenCalledTimes(1);
      } finally {
        finish('customer-one');
      }
      await expect(first).resolves.toMatchObject({ available: true });
      expect(client.save).toHaveBeenCalledTimes(1);
    });
  });
  it('a copied recovery envelope cannot search or purge another merchant profile', async () => {
    const { store, accountId } = await fixture();
    await context.runWithTenant(store.tenantId, async () => {
      const { wallet, client, secrets } = service();
      const id = randomUUID();
      const profile = {
        id,
        tenantId: store.tenantId,
        accountId,
        merchantAccountRef: 'merchant-one',
        environment: 'sandbox',
      };
      const foreignRef = secrets.sealScoped(
        'ana@example.test',
        paymentProfileRecoveryScope({
          ...profile,
          merchantAccountRef: 'merchant-foreign',
        }),
      );
      await prisma.storeCustomerPaymentProfile.create({
        data: {
          ...profile,
          consentAt: new Date(),
          providerCreateAttemptedAt: new Date(),
          providerRecoveryEmailRef: foreignRef,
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
        pending: 1,
      });
      expect(client.recoverCustomer).not.toHaveBeenCalled();
      expect(client.eraseCustomer).not.toHaveBeenCalled();
      expect(
        await prisma.storeCustomerPaymentProfile.count({
          where: { tenantId: store.tenantId },
        }),
      ).toBe(1);
    });
  });
});
