import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { customerLoginUnavailable } from './store-customer.errors';
import {
  marketingConsentOf,
  phoneVerifiedOf,
} from './store-customer-marketing';

/** Lock tenant before account: an admitted request cannot recreate identity after offboarding. */
export async function lockCustomerStoreIdentity(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
): Promise<void> {
  const rows = await tx.$queryRaw<
    Array<{ lifecycleStatus: string; publicOrderingEnabled: boolean }>
  >`
    SELECT t."lifecycleStatus", b."publicOrderingEnabled"
    FROM "Tenant" t JOIN "Branch" b ON b."tenantId"=t."id"
    WHERE b."tenantId"=${tenantId} AND b."id"=${branchId}
    FOR SHARE OF t, b
  `;
  if (
    rows.length !== 1 ||
    rows[0].lifecycleStatus !== 'ACTIVE' ||
    !rows[0].publicOrderingEnabled
  )
    throw customerLoginUnavailable();
}

export async function ownsLegacyContact(
  tx: Prisma.TransactionClient,
  tenantId: string,
  accountId: string,
  customerId: string,
): Promise<boolean> {
  const other = await tx.storeCustomerAccount.findFirst({
    where: { tenantId, crmCustomerId: customerId, id: { not: accountId } },
    select: { id: true },
  });
  const mapped = await tx.storeCustomerBranchContact.findFirst({
    where: { tenantId, customerId, accountId: { not: accountId } },
    select: { id: true },
  });
  return !other && !mapped;
}

/** Must run under the owning account row lock, or while creating that account. */
export async function ensureCustomerBranchContact(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  accountId: string,
): Promise<string> {
  const existing = await tx.storeCustomerBranchContact.findFirst({
    where: { tenantId, branchId, accountId },
    select: { customerId: true },
  });
  if (existing) return existing.customerId;
  const account = await tx.storeCustomerAccount.findFirst({
    where: { tenantId, id: accountId, erasedAt: null },
  });
  if (!account) throw new ConflictException('Conta indisponível.');
  const legacy =
    account.crmCustomerId &&
    (await ownsLegacyContact(tx, tenantId, accountId, account.crmCustomerId))
      ? await tx.customer.findFirst({
          where: { tenantId, branchId, id: account.crmCustomerId },
          select: { id: true },
        })
      : null;
  const contact =
    legacy ??
    (await tx.customer.create({
      data: {
        tenantId,
        branchId,
        name: account.name ?? 'Cliente da loja',
        phone: account.phoneE164,
        preferences: {
          source: 'PUBLIC_CUSTOMER_ACCOUNT',
          // m3 (revisao de seguranca da R1+R2): a MESMA prova que decide o
          // opt-in utilizavel logo abaixo. Gravar `false` fixo deixava a conta
          // do codigo com "telefone nao provado, opt-in utilizavel" — um
          // registro que se contradiz.
          phoneVerified: phoneVerifiedOf(account),
          marketingOptIn: account.marketingOptInAt !== null,
          // D5: o espelho no CRM carrega a mesma trava da conta. Ver
          // `store-customer-marketing.ts` — quem ler o opt-in daqui le junto.
          marketingOptInUsable:
            marketingConsentOf(account).marketingOptInUsable,
          marketingConsentAt: account.marketingOptInAt?.toISOString() ?? null,
          privacyNoticePresentedVersion: account.privacyNoticePresentedVersion,
          privacyNoticePresentedAt:
            account.privacyNoticePresentedAt?.toISOString() ?? null,
        },
      },
      select: { id: true },
    }));
  await tx.storeCustomerBranchContact.create({
    data: { tenantId, branchId, accountId, customerId: contact.id },
  });
  return contact.id;
}

/** Mirror only explicit account associations; never match/adopt CRM records by telephone. */
export async function mirrorCustomerAccountContacts(
  tx: Prisma.TransactionClient,
  tenantId: string,
  accountId: string,
  changes: { name?: string | null; marketingOptIn?: boolean },
  now: Date,
): Promise<void> {
  const account = await tx.storeCustomerAccount.findFirst({
    where: { tenantId, id: accountId, erasedAt: null },
    select: { crmCustomerId: true, phoneE164: true, passwordChangedAt: true },
  });
  if (!account) throw new ConflictException('Conta indisponível.');
  const links = await tx.storeCustomerBranchContact.findMany({
    where: { tenantId, accountId },
    select: { branchId: true, customerId: true },
  });
  if (
    account.crmCustomerId &&
    !links.some((link) => link.customerId === account.crmCustomerId) &&
    (await ownsLegacyContact(tx, tenantId, accountId, account.crmCustomerId))
  ) {
    const legacy = await tx.customer.findFirst({
      where: { tenantId, id: account.crmCustomerId },
      select: { id: true, branchId: true },
    });
    if (legacy)
      links.push({ branchId: legacy.branchId, customerId: legacy.id });
  }
  for (const link of links) {
    const contact = await tx.customer.findFirst({
      where: { tenantId, branchId: link.branchId, id: link.customerId },
      select: { preferences: true, updatedAt: true },
    });
    if (!contact)
      throw new ConflictException('Cadastro do cliente indisponível.');
    const previous = contact.preferences;
    const preferences: Prisma.InputJsonObject = {
      ...(previous && typeof previous === 'object' && !Array.isArray(previous)
        ? previous
        : {}),
      ...(changes.marketingOptIn !== undefined
        ? {
            marketingOptIn: changes.marketingOptIn,
            // D5: so utilizavel com o telefone provado (OTP); a conta de
            // senha grava a escolha e o CRM nao pode usa-la.
            marketingOptInUsable:
              changes.marketingOptIn && phoneVerifiedOf(account),
            marketingConsentAt: changes.marketingOptIn
              ? now.toISOString()
              : null,
            marketingRevokedAt: changes.marketingOptIn
              ? null
              : now.toISOString(),
            marketingNoticeVersion: 'store-offers-v1',
          }
        : {}),
    };
    const changed = await tx.customer.updateMany({
      where: {
        tenantId,
        branchId: link.branchId,
        id: link.customerId,
        updatedAt: contact.updatedAt,
      },
      data: {
        phone: account.phoneE164,
        ...(changes.name !== undefined
          ? { name: changes.name ?? 'Cliente da loja' }
          : {}),
        ...(changes.marketingOptIn !== undefined ? { preferences } : {}),
      },
    });
    if (changed.count !== 1)
      throw new ConflictException({
        code: 'CUSTOMER_PREFERENCE_CHANGED',
        message: 'Seus dados mudaram. Confira e salve novamente.',
      });
  }
}
