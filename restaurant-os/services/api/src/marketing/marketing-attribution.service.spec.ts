import type { Prisma } from '@prisma/client';
import {
  associateMarketingAttribution,
  resolveMarketingAttribution,
} from './marketing-attribution.service';

const NOW = new Date('2026-10-26T12:00:00Z');
const input = {
  tenantId: 'tenant-a',
  branchId: 'branch-a',
  ticketId: 'ticket-a',
  token: 'a'.repeat(48),
  now: NOW,
};
function fixture() {
  const ticket = {
    id: input.ticketId,
    createdAt: new Date('2026-10-26T11:00:00Z'),
    marketingCampaignId: null as string | null,
  };
  const mock = {
    publicOrderTicket: {
      findFirst: jest.fn().mockResolvedValue(ticket),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    marketingCampaign: {
      findFirst: jest.fn().mockResolvedValue({ id: 'campaign-a' }),
    },
  };
  return { mock, ticket, tx: mock as unknown as Prisma.TransactionClient };
}

describe('observational marketing attribution', () => {
  it.each([
    undefined,
    null,
    '',
    'A'.repeat(48),
    'a'.repeat(47),
    'https://example.com',
    'a'.repeat(49),
  ])('ignores an invalid token without querying data: %s', async (token) => {
    const { tx, mock } = fixture();
    await associateMarketingAttribution(tx, { ...input, token });
    expect(mock.publicOrderTicket.findFirst).not.toHaveBeenCalled();
    expect(
      await resolveMarketingAttribution(tx, { ...input, token }),
    ).toBeNull();
    expect(mock.marketingCampaign.findFirst).not.toHaveBeenCalled();
  });

  it('scopes both reads and the first-write CAS to the same tenant and branch', async () => {
    const { tx, mock, ticket } = fixture();
    await associateMarketingAttribution(tx, input);
    expect(mock.publicOrderTicket.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          id: input.ticketId,
        },
      }),
    );
    expect(mock.marketingCampaign.findFirst).toHaveBeenCalledWith({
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
    expect(mock.publicOrderTicket.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        id: input.ticketId,
        marketingCampaignId: null,
      },
      data: { marketingCampaignId: 'campaign-a' },
    });
  });

  it.each([new Date(NOW.getTime() + 1), new Date(NOW.getTime() - 86_400_001)])(
    'ignores future or more than 24-hour-old orders (%s)',
    async (createdAt) => {
      const { tx, mock, ticket } = fixture();
      ticket.createdAt = createdAt;
      await associateMarketingAttribution(tx, input);
      expect(mock.marketingCampaign.findFirst).not.toHaveBeenCalled();
      expect(mock.publicOrderTicket.updateMany).not.toHaveBeenCalled();
    },
  );

  it('permits the exact 24-hour retry boundary', async () => {
    const { tx, mock, ticket } = fixture();
    ticket.createdAt = new Date(NOW.getTime() - 86_400_000);
    await associateMarketingAttribution(tx, input);
    expect(mock.publicOrderTicket.updateMany).toHaveBeenCalledTimes(1);
  });

  it('never replaces an existing association on replay or a different link', async () => {
    const { tx, mock, ticket } = fixture();
    ticket.marketingCampaignId = 'original-campaign';
    await associateMarketingAttribution(tx, input);
    expect(mock.marketingCampaign.findFirst).not.toHaveBeenCalled();
    expect(mock.publicOrderTicket.updateMany).not.toHaveBeenCalled();
  });

  it('does not associate foreign, missing, archived, future-created or out-of-window campaigns', async () => {
    const { tx, mock } = fixture();
    mock.marketingCampaign.findFirst.mockResolvedValue(null);
    await associateMarketingAttribution(tx, input);
    expect(mock.publicOrderTicket.updateMany).not.toHaveBeenCalled();
  });

  it('does not reveal or associate a ticket outside the tracking scope', async () => {
    const { tx, mock } = fixture();
    mock.publicOrderTicket.findFirst.mockResolvedValue(null);
    await associateMarketingAttribution(tx, input);
    expect(mock.marketingCampaign.findFirst).not.toHaveBeenCalled();
  });

  it('treats a lost concurrent first-write race as a harmless no-op', async () => {
    const { tx, mock } = fixture();
    mock.publicOrderTicket.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      associateMarketingAttribution(tx, input),
    ).resolves.toBeUndefined();
  });
});
