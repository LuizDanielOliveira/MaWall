import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { IdempotencyService } from '../../domain-events/idempotency.service';
import { requireIdempotencyKey } from '../../domain-events/idempotency-key';
import { MercadoPagoCardRegistry } from '../../payments/mercadopago-card.registry';
import {
  invalidSavedCard,
  walletUnavailable,
  type SavedCardView,
} from '../../payments/mercadopago-wallet.client';
import type { ResolvedStore } from '../public-store-resolver.service';

export type CustomerCardsView = {
  available: boolean;
  reason?: 'DISABLED' | 'EMAIL_VERIFICATION_REQUIRED' | 'PROVIDER_UNAVAILABLE';
  cards: SavedCardView[];
};
export type SavedCardPaymentProof = {
  customerId: string;
  accountRef: string;
  environment: 'sandbox' | 'production';
  payerEmail: string;
  paymentMethodId: string;
  issuerId: string | null;
};
@Injectable()
export class StoreCustomerWalletService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly registry: MercadoPagoCardRegistry,
    private readonly idempotency: IdempotencyService,
  ) {}
  private enabled() {
    return this.config.get<string>('CUSTOMER_SAVED_CARDS_ENABLED') === 'true';
  }
  private async context(store: ResolvedStore, accountId: string) {
    if (!this.enabled()) throw walletUnavailable();
    const account = await this.prisma.storeCustomerAccount.findFirst({
      where: { tenantId: store.tenantId, id: accountId, erasedAt: null },
      select: { recoveryEmail: true, recoveryEmailVerifiedAt: true },
    });
    if (!account?.recoveryEmail || !account.recoveryEmailVerifiedAt)
      throw new BadRequestException({
        code: 'CUSTOMER_CARD_EMAIL_VERIFICATION_REQUIRED',
        message: 'Confirme seu e-mail para salvar cartões.',
      });
    let client;
    try {
      client = await this.registry.walletFor({
        tenantId: store.tenantId,
        branchId: store.branchId,
      });
    } catch {
      throw walletUnavailable();
    }
    return { client, email: account.recoveryEmail };
  }
  private profile(
    store: ResolvedStore,
    accountId: string,
    accountRef: string,
    environment: string,
  ) {
    return this.prisma.storeCustomerPaymentProfile.findFirst({
      where: {
        tenantId: store.tenantId,
        accountId,
        merchantAccountRef: accountRef,
        environment,
      },
    });
  }
  async list(
    store: ResolvedStore,
    accountId: string,
  ): Promise<CustomerCardsView> {
    if (!this.enabled())
      return { available: false, reason: 'DISABLED', cards: [] };
    try {
      const { client, email } = await this.context(store, accountId);
      const profile = await this.profile(
        store,
        accountId,
        client.accountRef,
        client.environment,
      );
      if (!profile?.providerCustomerId) return { available: true, cards: [] };
      await client.assertCustomer(
        profile.providerCustomerId,
        profile.id,
        email,
      );
      return {
        available: true,
        cards: await client.cards(profile.providerCustomerId),
      };
    } catch (error) {
      return {
        available: false,
        reason:
          error instanceof BadRequestException
            ? 'EMAIL_VERIFICATION_REQUIRED'
            : 'PROVIDER_UNAVAILABLE',
        cards: [],
      };
    }
  }
  async save(
    store: ResolvedStore,
    accountId: string,
    token: string,
    consent: boolean,
    key: string,
  ): Promise<CustomerCardsView> {
    if (consent !== true)
      throw new BadRequestException({
        code: 'CUSTOMER_CARD_CONSENT_REQUIRED',
        message: 'Confirme que deseja salvar este cartão.',
      });
    const { client, email } = await this.context(store, accountId);
    const commandKey = requireIdempotencyKey(key);
    // Only a digest crosses the durable journal; a card token never does.
    return this.idempotency.run({
      tenantId: store.tenantId,
      branchId: store.branchId,
      scope: 'customer-card.save',
      key: `${accountId}:${commandKey}`,
      request: {
        accountId,
        accountRef: client.accountRef,
        environment: client.environment,
        tokenHash: createHash('sha256').update(token).digest('hex'),
        consent: true,
      },
      serializeResult: () => ({ saved: true }),
      replayResult: () => this.list(store, accountId),
      handler: async (command) => {
        const profile = await this.prisma.$transaction(async (tx) => {
          await tx.$queryRaw(
            Prisma.sql`SELECT "id" FROM "StoreCustomerAccount" WHERE "tenantId"=${store.tenantId} AND "id"=${accountId} FOR UPDATE`,
          );
          const active = await tx.storeCustomerAccount.findFirst({
            where: { tenantId: store.tenantId, id: accountId, erasedAt: null },
            select: { id: true },
          });
          if (!active) throw invalidSavedCard();
          return tx.storeCustomerPaymentProfile.upsert({
            where: {
              tenantId_accountId_merchantAccountRef_environment: {
                tenantId: store.tenantId,
                accountId,
                merchantAccountRef: client.accountRef,
                environment: client.environment,
              },
            },
            create: {
              tenantId: store.tenantId,
              accountId,
              merchantAccountRef: client.accountRef,
              environment: client.environment,
              consentAt: new Date(),
            },
            update: {},
          });
        });
        let customerId = profile.providerCustomerId;
        if (!customerId) {
          customerId = await client.createCustomer(profile.id, email);
          const persisted =
            await this.prisma.storeCustomerPaymentProfile.updateMany({
              where: {
                tenantId: store.tenantId,
                accountId,
                id: profile.id,
                providerCustomerId: null,
              },
              data: { providerCustomerId: customerId },
            });
          if (!persisted.count) {
            const current = await this.profile(
              store,
              accountId,
              client.accountRef,
              client.environment,
            );
            if (current?.providerCustomerId !== customerId)
              throw walletUnavailable();
          }
        }
        await client.assertCustomer(customerId, profile.id, email);
        const stillActive = await this.prisma.storeCustomerAccount.findFirst({
          where: {
            tenantId: store.tenantId,
            id: accountId,
            erasedAt: null,
            recoveryEmail: email,
            recoveryEmailVerifiedAt: { not: null },
          },
          select: { id: true },
        });
        if (!stillActive) throw invalidSavedCard();
        if ((await client.cards(customerId)).length >= 5)
          throw new BadRequestException({
            code: 'CUSTOMER_CARD_LIMIT',
            message: 'Remova um cartão antes de salvar outro (máximo de 5).',
          });
        await client.save(customerId, token, command.id);
        return this.list(store, accountId);
      },
    });
  }
  async remove(
    store: ResolvedStore,
    accountId: string,
    cardId: string,
    key: string,
  ): Promise<CustomerCardsView> {
    const { client, email } = await this.context(store, accountId);
    const profile = await this.profile(
      store,
      accountId,
      client.accountRef,
      client.environment,
    );
    if (!profile?.providerCustomerId)
      throw new NotFoundException('Cartão não encontrado.');
    await client.assertCustomer(profile.providerCustomerId, profile.id, email);
    return this.idempotency.run({
      tenantId: store.tenantId,
      branchId: store.branchId,
      scope: 'customer-card.remove',
      key: `${accountId}:${requireIdempotencyKey(key)}`,
      request: { accountId, profileId: profile.id, cardId },
      serializeResult: () => ({ removed: true }),
      replayResult: () => this.list(store, accountId),
      handler: async () => {
        await client.remove(profile.providerCustomerId!, cardId);
        return this.list(store, accountId);
      },
    });
  }
  async authorizePayment(
    store: ResolvedStore,
    accountId: string,
    cardId: string,
    token: string,
  ): Promise<SavedCardPaymentProof> {
    const { client, email } = await this.context(store, accountId);
    const profile = await this.profile(
      store,
      accountId,
      client.accountRef,
      client.environment,
    );
    if (!profile?.providerCustomerId) throw invalidSavedCard();
    // These reads share only the durable profile, not each other's response.
    // Bound PSP latency to one timeout while still requiring all three proofs.
    const [, cards] = await Promise.all([
      client.assertCustomer(profile.providerCustomerId, profile.id, email),
      client.cards(profile.providerCustomerId),
      client.assertToken(token, cardId),
    ]);
    const card = cards.find((item) => item.id === cardId);
    if (!card) throw invalidSavedCard();
    return {
      customerId: profile.providerCustomerId,
      accountRef: client.accountRef,
      environment: client.environment,
      payerEmail: email,
      paymentMethodId: card.paymentMethodId,
      issuerId: card.issuerId,
    };
  }
  /** Erasure remains retryable after account anonymization, even while the wallet gate is OFF. */
  async purgeErasedProfiles(
    tenantId: string,
  ): Promise<{ purged: number; pending: number }> {
    const profiles = await this.prisma.storeCustomerPaymentProfile.findMany({
      where: { tenantId, account: { erasedAt: { not: null } } },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    // Rotate attempted rows durably. Permanently uncertain references must not
    // starve later accounts, including after a worker restart.
    if (profiles.length)
      await this.prisma.storeCustomerPaymentProfile.updateMany({
        where: {
          tenantId,
          id: { in: profiles.map((profile) => profile.id) },
          account: { erasedAt: { not: null } },
        },
        data: { updatedAt: new Date() },
      });
    let purged = 0,
      pending = 0;
    for (const profile of profiles) {
      try {
        // An uncertain in-flight customer create may still confirm. Keep its
        // durable profile marker rather than losing authority to erase it.
        if (!profile.providerCustomerId) {
          pending += 1;
          continue;
        }
        if (profile.providerCustomerId) {
          const merchant = await this.prisma.paymentProviderAccount.findFirst({
            where: {
              tenantId,
              provider: 'mercadopago',
              status: 'ACTIVE',
              externalAccountRef: profile.merchantAccountRef,
              environment: profile.environment,
            },
            select: { branchId: true },
          });
          if (!merchant) throw walletUnavailable();
          const client = await this.registry.walletFor({
            tenantId,
            branchId: merchant.branchId,
          });
          if (
            client.accountRef !== profile.merchantAccountRef ||
            client.environment !== profile.environment
          )
            throw walletUnavailable();
          await client.eraseCustomer(profile.providerCustomerId, profile.id);
        }
        await this.prisma.storeCustomerPaymentProfile.deleteMany({
          where: {
            tenantId,
            id: profile.id,
            accountId: profile.accountId,
            account: { erasedAt: { not: null } },
          },
        });
        purged += 1;
      } catch {
        pending += 1;
      }
    }
    return { purged, pending };
  }
}
