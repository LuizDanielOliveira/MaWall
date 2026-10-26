import type { Prisma } from '@prisma/client';

/** Optional observational association. Invalid links never prevent an order. */
export async function resolveMarketingAttribution(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    branchId: string;
    token?: string | null;
    now?: Date;
  },
): Promise<string | null> {
  if (typeof input.token !== 'string' || !/^[a-f0-9]{48}$/u.test(input.token))
    return null;
  const now = input.now ?? new Date();
  if (!Number.isFinite(now.getTime())) return null;
  const campaign = await tx.marketingCampaign.findFirst({
    where: {
      tenantId: input.tenantId,
      branchId: input.branchId,
      publicToken: input.token,
      status: 'READY',
      approvedAt: { lte: now },
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
      ],
    },
    select: { id: true },
  });
  return campaign?.id ?? null;
}

/** Requires the caller to have resolved the ticket through its tracking credential. */
export async function associateMarketingAttribution(
  tx: Prisma.TransactionClient,
  input: {
    tenantId: string;
    branchId: string;
    ticketId: string;
    token?: string | null;
    now?: Date;
  },
): Promise<void> {
  if (typeof input.token !== 'string' || !/^[a-f0-9]{48}$/u.test(input.token))
    return;
  const now = input.now ?? new Date();
  if (!Number.isFinite(now.getTime())) return;
  const ticket = await tx.publicOrderTicket.findFirst({
    where: {
      tenantId: input.tenantId,
      branchId: input.branchId,
      id: input.ticketId,
    },
    select: { id: true, createdAt: true, marketingCampaignId: true },
  });
  if (
    !ticket ||
    ticket.marketingCampaignId ||
    ticket.createdAt > now ||
    now.getTime() - ticket.createdAt.getTime() > 86_400_000
  )
    return;
  const campaign = await tx.marketingCampaign.findFirst({
    where: {
      tenantId: input.tenantId,
      branchId: input.branchId,
      publicToken: input.token,
      status: 'READY',
      createdAt: { lte: ticket.createdAt },
      approvedAt: { lte: ticket.createdAt },
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: ticket.createdAt } }] },
        { OR: [{ endsAt: null }, { endsAt: { gt: ticket.createdAt } }] },
      ],
    },
    select: { id: true },
  });
  if (!campaign) return;
  await tx.publicOrderTicket.updateMany({
    where: {
      tenantId: input.tenantId,
      branchId: input.branchId,
      id: ticket.id,
      marketingCampaignId: null,
    },
    data: { marketingCampaignId: campaign.id },
  });
}
