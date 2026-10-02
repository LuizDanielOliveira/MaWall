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
import { SecretResolverService } from '../../secrets/secret-resolver.service';
import { paymentProfileRecoveryScope } from '../../payments/payment-profile-recovery';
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
    private readonly secrets: SecretResolverService,
  ) {}
  // [freeze:wallet:gate:start] bloco congelado do trilho de pagamento (revisao de pagamento da onda R0, F3); hash em payment-rail-freeze.spec.ts
  private async enabled(store: ResolvedStore) {
    if (this.config.get<string>('CUSTOMER_SAVED_CARDS_ENABLED') !== 'true')
      return false;
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: store.tenantId, branchId: store.branchId },
      select: { publicCustomerSavedCardsEnabled: true },
    });
    return settings?.publicCustomerSavedCardsEnabled === true;
  }
  private async context(
    store: ResolvedStore,
    accountId: string,
    management = false,
  ) {
    if (!management && !(await this.enabled(store))) throw walletUnavailable();
    const account = await this.prisma.storeCustomerAccount.findFirst({
      where: { tenantId: store.tenantId, id: accountId, erasedAt: null },
      select: { recoveryEmail: true, recoveryEmailVerifiedAt: true },
    });
    if (!account) throw invalidSavedCard();
    if (
      !management &&
      (!account.recoveryEmail || !account.recoveryEmailVerifiedAt)
    )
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
    return {
      client,
      email: account.recoveryEmail ?? '',
      emailVerified:
        !!account.recoveryEmail && !!account.recoveryEmailVerifiedAt,
    };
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
  // [freeze:wallet:gate:end]
  async list(
    store: ResolvedStore,
    accountId: string,
  ): Promise<CustomerCardsView> {
    try {
      const enabled = await this.enabled(store);
      const { client, emailVerified } = await this.context(
        store,
        accountId,
        true,
      );
      const availability: Pick<CustomerCardsView, 'available' | 'reason'> =
        enabled && emailVerified
          ? { available: true }
          : {
              available: false,
              reason: enabled ? 'EMAIL_VERIFICATION_REQUIRED' : 'DISABLED',
            };
      const profile = await this.profile(
        store,
        accountId,
        client.accountRef,
        client.environment,
      );
      if (!profile?.providerCustomerId) return { ...availability, cards: [] };
      await client.assertProfile(profile.providerCustomerId, profile.id);
      return {
        ...availability,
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
        const intent = await this.prisma.$transaction(async (tx) => {
          await tx.$queryRaw(
            Prisma.sql`SELECT "id" FROM "StoreCustomerAccount" WHERE "tenantId"=${store.tenantId} AND "id"=${accountId} FOR UPDATE`,
          );
          const active = await tx.storeCustomerAccount.findFirst({
            where: {
              tenantId: store.tenantId,
              id: accountId,
              erasedAt: null,
              recoveryEmail: email,
              recoveryEmailVerifiedAt: { not: null },
            },
            select: { id: true },
          });
          if (!active) throw invalidSavedCard();
          const existing = await tx.storeCustomerPaymentProfile.findFirst({
            where: {
              tenantId: store.tenantId,
              accountId,
              merchantAccountRef: client.accountRef,
              environment: client.environment,
            },
            select: { id: true },
          });
          const current = await tx.storeCustomerPaymentProfile.upsert({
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
          if (current.providerCustomerId)
            return { profile: current, dispatchCreate: false };
          // Commit recovery authority BEFORE dispatch. A crash or erasure may
          // remove the account email before the PSP confirms customer creation.
          if (current.providerRecoveryEmailRef) {
            const original = await this.secrets.resolve(
              current.providerRecoveryEmailRef,
              paymentProfileRecoveryScope(current),
            );
            if (original !== email) throw walletUnavailable();
            if (current.providerCreateAttemptedAt)
              return { profile: current, dispatchCreate: false };
            const profile = await tx.storeCustomerPaymentProfile.update({
              where: { id: current.id, tenantId: store.tenantId },
              data: { providerCreateAttemptedAt: new Date() },
            });
            return { profile, dispatchCreate: false };
          }
          let ref: string;
          try {
            ref = this.secrets.sealScoped(
              email,
              paymentProfileRecoveryScope(current),
            );
          } catch {
            throw walletUnavailable();
          }
          const profile = await tx.storeCustomerPaymentProfile.update({
            where: { id: current.id, tenantId: store.tenantId },
            data: {
              providerRecoveryEmailRef: ref,
              providerCreateAttemptedAt:
                current.providerCreateAttemptedAt ?? new Date(),
            },
          });
          // Only the first durable intent may POST. A later command cannot know
          // whether a prior process dispatched; it may only recover by proof.
          return { profile, dispatchCreate: !existing };
        });
        const { profile } = intent;
        let customerId = profile.providerCustomerId;
        if (!customerId) {
          customerId = intent.dispatchCreate
            ? await client.createCustomer(profile.id, email)
            : await client.recoverCustomer(profile.id, email);
          if (!customerId) throw walletUnavailable();
          const persisted =
            await this.prisma.storeCustomerPaymentProfile.updateMany({
              where: {
                tenantId: store.tenantId,
                accountId,
                id: profile.id,
                providerCustomerId: null,
              },
              data: {
                providerCustomerId: customerId,
                providerRecoveryEmailRef: null,
              },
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
    const { client } = await this.context(store, accountId, true);
    const profile = await this.profile(
      store,
      accountId,
      client.accountRef,
      client.environment,
    );
    if (!profile?.providerCustomerId)
      throw new NotFoundException('Cartão não encontrado.');
    await client.assertProfile(profile.providerCustomerId, profile.id);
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
  // [freeze:wallet:authorizePayment:start] bloco congelado do trilho de pagamento (revisao de pagamento da onda R0, F3); hash em payment-rail-freeze.spec.ts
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
  // [freeze:wallet:authorizePayment:end]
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
        // A legacy marker without either authority stays pending. New creates
        // always commit an authenticated encrypted recovery address first.
        if (
          !profile.providerCustomerId &&
          (!profile.providerRecoveryEmailRef ||
            !profile.providerCreateAttemptedAt)
        ) {
          pending += 1;
          continue;
        }
        {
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
          let customerId = profile.providerCustomerId;
          if (!customerId) {
            const email = await this.secrets.resolve(
              profile.providerRecoveryEmailRef!,
              paymentProfileRecoveryScope(profile),
            );
            customerId = await client.recoverCustomer(profile.id, email);
            // Empty search is not proof that an in-flight create cannot finish.
            // Retain the envelope and retry; never create a customer during purge.
            if (!customerId) {
              pending += 1;
              continue;
            }
            const recovered =
              await this.prisma.storeCustomerPaymentProfile.updateMany({
                where: {
                  tenantId,
                  id: profile.id,
                  accountId: profile.accountId,
                  providerCustomerId: null,
                  providerRecoveryEmailRef: profile.providerRecoveryEmailRef,
                  account: { erasedAt: { not: null } },
                },
                data: {
                  providerCustomerId: customerId,
                  providerRecoveryEmailRef: null,
                },
              });
            if (!recovered.count) {
              pending += 1;
              continue;
            }
          }
          await client.eraseCustomer(customerId, profile.id);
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
