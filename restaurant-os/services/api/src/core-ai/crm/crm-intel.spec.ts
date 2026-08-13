import { classifyGuest, crmEvidence, type GuestArrival } from './crm-intel';

const REGION = {
  locale: 'pt-BR',
  currency: 'BRL',
  timeZone: 'America/Sao_Paulo',
};

function guest(
  over: Partial<GuestArrival> & { customerId: string },
): GuestArrival {
  return {
    reservationId: 'r-' + over.customerId,
    name: over.customerId,
    minutesUntil: 30,
    partySize: 2,
    visits: 0,
    avgTicketCents: 0,
    favoriteTable: null,
    ...over,
  };
}

describe('crm-intel (núcleo puro)', () => {
  it('classifica VIP por muitas visitas OU visitas + ticket alto', () => {
    expect(classifyGuest(guest({ customerId: 'a', visits: 8 }))).toBe('vip');
    expect(
      classifyGuest(
        guest({ customerId: 'b', visits: 4, avgTicketCents: 20000 }),
      ),
    ).toBe('vip');
    expect(
      classifyGuest(
        guest({ customerId: 'c', visits: 4, avgTicketCents: 5000 }),
      ),
    ).toBe('recorrente');
    expect(classifyGuest(guest({ customerId: 'd', visits: 1 }))).toBe('novo');
  });

  it('crmEvidence só traz notáveis (VIP/recorrente), com ref customer: e ordem por chegada', () => {
    const guests: GuestArrival[] = [
      guest({ customerId: 'novo', visits: 1, minutesUntil: 5 }),
      guest({
        customerId: 'vip',
        visits: 10,
        avgTicketCents: 22000,
        minutesUntil: 40,
        favoriteTable: 'Mesa 5',
      }),
      guest({ customerId: 'rec', visits: 3, minutesUntil: 20 }),
    ];
    const ev = crmEvidence(guests, REGION, {}, 3);
    expect(ev.map((e) => e.ref)).toEqual(['customer:rec', 'customer:vip']); // novo fora; ordena por minutesUntil
    expect(ev.find((e) => e.ref === 'customer:vip')?.summary).toContain('VIP');
    expect(ev.find((e) => e.ref === 'customer:vip')?.summary).toContain(
      'mesa favorita Mesa 5',
    );
    expect(ev.find((e) => e.ref === 'customer:vip')?.summary).toContain(
      'ticket médio',
    );
    expect(ev.find((e) => e.ref === 'customer:vip')?.summary).not.toContain(
      'vip',
    );
    expect(ev.find((e) => e.ref === 'customer:vip')?.summary).toMatch(
      /Cliente #[A-F0-9]{8}/,
    );
  });

  it('lista sem notáveis devolve vazio (não polui o briefing)', () => {
    expect(
      crmEvidence([guest({ customerId: 'x', visits: 0 })], REGION),
    ).toEqual([]);
  });

  it('formata ticket pela moeda da filial', () => {
    const ev = crmEvidence(
      [guest({ customerId: 'usd', visits: 8, avgTicketCents: 12345 })],
      { ...REGION, locale: 'en-US', currency: 'USD' },
    );
    expect(ev[0]?.summary).toContain('$123.45');
  });
});
