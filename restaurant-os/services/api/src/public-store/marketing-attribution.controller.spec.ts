import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MarketingAttributionDto } from './dto/marketing-attribution.dto';
import { PublicStoreController } from './public-store.controller';
import { hashTrackingToken } from './public-order.service';
import type { ResolvedStore } from './public-store-resolver.service';

const store = { tenantId: 'tenant-a', branchId: 'branch-a' } as ResolvedStore;
const body = { campaignToken: 'a'.repeat(48), trackingToken: 'b'.repeat(43) };

describe('public marketing association stays outside the payment command', () => {
  it('bounds both public input fields and rejects customer-supplied ticket/tenant IDs', async () => {
    const check = (value: unknown) =>
      validate(plainToInstance(MarketingAttributionDto, value), {
        whitelist: true,
        forbidNonWhitelisted: true,
      });
    expect(await check(body)).toEqual([]);
    for (const invalid of [
      { ...body, campaignToken: 'x'.repeat(48) },
      { ...body, campaignToken: ['a'.repeat(48)] },
      { ...body, trackingToken: 'b'.repeat(129) },
      { ...body, trackingToken: '' },
      { ...body, tenantId: 'tenant-b' },
      { ...body, ticketId: 'chosen-ticket' },
    ])
      expect((await check(invalid)).length).toBeGreaterThan(0);
  });

  it('hashes the receipt, scopes lookup by the resolved store, and silently ignores unknown receipts', async () => {
    const tx = {
      publicOrderTicket: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const controller = Object.create(
      PublicStoreController.prototype,
    ) as PublicStoreController;
    Object.assign(controller, {
      prisma: {
        $transaction: jest.fn((run: (db: typeof tx) => Promise<void>) =>
          run(tx),
        ),
      },
    });
    expect(await controller.attributeMarketing(store, body)).toBeUndefined();
    expect(tx.publicOrderTicket.findFirst).toHaveBeenCalledTimes(1);
    expect(tx.publicOrderTicket.findFirst).toHaveBeenCalledWith({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        trackingTokenHash: hashTrackingToken(body.trackingToken),
      },
      select: { id: true },
    });
    expect(
      JSON.stringify(tx.publicOrderTicket.findFirst.mock.calls),
    ).not.toContain(body.trackingToken);
  });

  it('never exposes a linked receipt or changes its previous campaign', async () => {
    const tx = {
      publicOrderTicket: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce({ id: 'ticket-a' })
          .mockResolvedValueOnce({
            id: 'ticket-a',
            createdAt: new Date(),
            marketingCampaignId: 'first-campaign',
          }),
        updateMany: jest.fn(),
      },
      marketingCampaign: { findFirst: jest.fn() },
    };
    const controller = Object.create(
      PublicStoreController.prototype,
    ) as PublicStoreController;
    Object.assign(controller, {
      prisma: {
        $transaction: jest.fn((run: (db: typeof tx) => Promise<void>) =>
          run(tx),
        ),
      },
    });
    expect(await controller.attributeMarketing(store, body)).toBeUndefined();
    expect(tx.publicOrderTicket.findFirst).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          id: 'ticket-a',
        },
      }),
    );
    expect(tx.publicOrderTicket.updateMany).not.toHaveBeenCalled();
    expect(tx.marketingCampaign.findFirst).not.toHaveBeenCalled();
  });
});
