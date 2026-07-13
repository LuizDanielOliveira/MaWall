import {
  hypothesisEvidence,
  mergeHypotheses,
  mineHypotheses,
  type ObservedPattern,
  type ProfileLike,
} from './hypothesis.mining';

const NOW = new Date('2026-07-06T20:00:00Z');

describe('hypothesis.mining (núcleo puro)', () => {
  it('minera ticket × daypart quando o desvio é relevante', () => {
    const profile: ProfileLike = {
      ticketByDaypart: {
        almoco: { avgCents: 3000, sample: 40 },
        jantar: { avgCents: 5000, sample: 40 }, // média = 4000 → jantar +25%
      },
    };
    const mined = mineHypotheses(profile);
    const jantar = mined.find((h) => h.key.includes('jantar'));
    expect(jantar).toBeTruthy();
    expect(jantar!.statement).toContain('jantar');
    expect(jantar!.statement).toContain('25%');
    expect(jantar!.direction).toBe('up');
  });

  it('minera permanência de grupos grandes vs pequenos', () => {
    const profile: ProfileLike = {
      stayByBucket: {
        'any|jantar|1-2': { medianMin: 60, sample: 30 },
        'any|jantar|5+': { medianMin: 90, sample: 20 }, // +50%
      },
    };
    const mined = mineHypotheses(profile);
    const stay = mined.find((h) => h.outcome === 'stay');
    expect(stay).toBeTruthy();
    expect(stay!.statement).toContain('Grupos grandes');
    expect(stay!.statement).toContain('50%');
  });

  it('não minera diferença pequena (< 15%) — não inventa padrão', () => {
    const profile: ProfileLike = {
      ticketByDaypart: {
        almoco: { avgCents: 4000, sample: 40 },
        jantar: { avgCents: 4200, sample: 40 }, // ~2.5% → nada
      },
    };
    expect(mineHypotheses(profile).length).toBe(0);
  });

  it('recorrência: 2ª detecção vira recurring e some quando deixa de aparecer', () => {
    const profile: ProfileLike = {
      ticketByDaypart: {
        almoco: { avgCents: 3000, sample: 40 },
        jantar: { avgCents: 5000, sample: 40 },
      },
    };
    const mined = mineHypotheses(profile);
    const first = mergeHypotheses([], mined, NOW);
    expect(
      first.every((h) => h.status === 'detected' && h.seenCount === 1),
    ).toBe(true);

    const second = mergeHypotheses(
      first,
      mined,
      new Date('2026-07-07T20:00:00Z'),
    );
    expect(
      second.every((h) => h.status === 'recurring' && h.seenCount === 2),
    ).toBe(true);

    // deixou de ser minerada → some (o dado não sustenta mais).
    const third = mergeHypotheses(second, [], new Date('2026-07-08T20:00:00Z'));
    expect(third.length).toBe(0);
  });

  it('hypothesisEvidence só traz as apoiadas, com ref hypothesis:', () => {
    const hs: ObservedPattern[] = [
      {
        kind: 'hypothesis',
        version: 2,
        key: 'a',
        statement: 'X',
        factor: 'f',
        outcome: 'ticket',
        direction: 'up',
        deltaPct: 25,
        sample: 40,
        signalStrength: 0.7,
        status: 'recurring',
        seenCount: 3,
        firstSeen: '',
        lastSeen: '',
      },
      {
        kind: 'hypothesis',
        version: 2,
        key: 'b',
        statement: 'Y',
        factor: 'f',
        outcome: 'stay',
        direction: 'up',
        deltaPct: 20,
        sample: 20,
        signalStrength: 0.6,
        status: 'detected',
        seenCount: 1,
        firstSeen: '',
        lastSeen: '',
      },
    ];
    const ev = hypothesisEvidence(hs);
    expect(ev.length).toBe(1);
    expect(ev[0].ref).toBe('hypothesis:a');
    expect(ev[0].summary).toContain('Padrão aprendido');
  });
});
