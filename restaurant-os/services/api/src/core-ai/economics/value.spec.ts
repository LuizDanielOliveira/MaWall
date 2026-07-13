import {
  aggregateEconomics,
  overallAvgTicketCents,
  unitValue,
  type DecisionLike,
} from './value';

const dec = (
  perRef: Array<{ kind: string; resolved: boolean }>,
): DecisionLike => ({
  outcome: { perRef },
});

describe('economics/value (núcleo puro)', () => {
  it('unitValue: giro de mesa vira R$ (fração do ticket), serviço vira só tempo', () => {
    const pay = unitValue('table_payment', 4000);
    expect(pay.minutes).toBe(12);
    expect(pay.cents).toBe(1000); // 25% de R$40
    const svc = unitValue('table_service', 4000);
    expect(svc.minutes).toBe(8);
    expect(svc.cents).toBe(0);
  });

  it('unitValue: sem ticket, sem R$ (honesto)', () => {
    expect(unitValue('table_payment', null).cents).toBe(0);
    expect(unitValue('desconhecido', 4000)).toEqual({
      minutes: 0,
      cents: 0,
      basis: 'tempo operacional protegido',
    });
  });

  it('aggregateEconomics: expected soma tudo, realized só o que resolveu', () => {
    const decisions = [
      dec([
        { kind: 'table_service', resolved: true },
        { kind: 'table_payment', resolved: false },
      ]),
      dec([{ kind: 'table_dirty', resolved: true }]),
    ];
    const rep = aggregateEconomics(decisions, 4000, 7);
    expect(rep.observed).toBe(3);
    expect(rep.resolved).toBe(2);
    expect(rep.hitRate).toBeCloseTo(2 / 3);
    // expected = 8 + 12 + 10 = 30; realized = 8 (service) + 10 (dirty) = 18
    expect(rep.expectedMinutes).toBe(30);
    expect(rep.realizedMinutes).toBe(18);
    // R$: só table_payment/table_dirty geram cents; payment não resolveu.
    expect(rep.expectedCents).toBe(2000); // payment(1000) + dirty(1000)
    expect(rep.realizedCents).toBe(1000); // só dirty resolveu
  });

  it('aggregateEconomics ignora refs sem valor atribuível (ex.: salon:)', () => {
    const rep = aggregateEconomics(
      [dec([{ kind: 'salon', resolved: true }])],
      4000,
      7,
    );
    expect(rep.observed).toBe(0);
  });

  it('overallAvgTicketCents: média ponderada por amostra', () => {
    const avg = overallAvgTicketCents({
      almoco: { avgCents: 3000, sample: 40 },
      jantar: { avgCents: 5000, sample: 10 },
    });
    // (3000*40 + 5000*10) / 50 = 3400
    expect(avg).toBe(3400);
    expect(overallAvgTicketCents(undefined)).toBeNull();
  });
});
