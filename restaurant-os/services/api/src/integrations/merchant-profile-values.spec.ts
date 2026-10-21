import {
  merchantDetailExtras,
  merchantSalesChannels,
} from './merchant-profile-values';

describe('merchant profile values', () => {
  it('preserves zero, false and valid date without fabricating absent fields', () => {
    expect(
      merchantDetailExtras({
        averageTicket: 0,
        exclusive: false,
        createdAt: '2026-10-21T10:00:00Z',
      }),
    ).toEqual({
      averageTicketCents: 0,
      exclusive: false,
      createdAt: '2026-10-21T10:00:00Z',
    });
    expect(merchantDetailExtras({ averageTicket: 85.5 })).toEqual({
      averageTicketCents: 8550,
    });
    expect(merchantDetailExtras({ averageTicketCents: 8550 })).toEqual({
      averageTicketCents: 8550,
    });
    expect(
      merchantDetailExtras({
        averageTicket: Infinity,
        exclusive: 'false',
        createdAt: 'invalid',
      }),
    ).toEqual({});
    expect(merchantDetailExtras({ averageTicket: -1 })).toEqual({});
  });

  it('preserves named channels and explicit false in the documented object shape', () => {
    expect(
      merchantSalesChannels([
        'LEGACY',
        { name: 'MARKETPLACE', enabled: false },
        { name: 'UNKNOWN' },
        null,
        {},
      ]),
    ).toEqual({
      salesChannels: ['LEGACY', 'MARKETPLACE', 'UNKNOWN'],
      salesChannelAvailability: [
        { name: 'LEGACY', enabled: null },
        { name: 'MARKETPLACE', enabled: false },
        { name: 'UNKNOWN', enabled: null },
      ],
    });
    expect(merchantSalesChannels(['LEGACY'])).toEqual({
      salesChannels: ['LEGACY'],
    });
  });
});
