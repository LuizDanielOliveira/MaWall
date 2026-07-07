import {
  computeSalience,
  daypartOf,
  episodeNote,
  kitchenLoadBandOf,
  occupancyBandOf,
  EPISODE_MIN_SALIENCE,
  type EpisodeContext,
  type EpisodeSignature,
} from './episode';

describe('episode (núcleo puro)', () => {
  it('bandas de ocupação e carga de cozinha', () => {
    expect(occupancyBandOf(0)).toBe('empty');
    expect(occupancyBandOf(20)).toBe('low');
    expect(occupancyBandOf(50)).toBe('mid');
    expect(occupancyBandOf(80)).toBe('high');
    expect(occupancyBandOf(95)).toBe('full');
    expect(kitchenLoadBandOf(0, 0)).toBe('idle');
    expect(kitchenLoadBandOf(4, 0)).toBe('busy');
    expect(kitchenLoadBandOf(2, 1)).toBe('slammed'); // atraso força slammed
  });

  it('daypart pt-BR por hora', () => {
    expect(daypartOf(new Date('2026-07-06T12:00:00'))).toBe('lunch');
    expect(daypartOf(new Date('2026-07-06T17:00:00'))).toBe('afternoon');
    expect(daypartOf(new Date('2026-07-06T20:00:00'))).toBe('dinner');
    expect(daypartOf(new Date('2026-07-06T03:00:00'))).toBe('late');
  });

  it('saliência: situação calma some (< corte); situação notável fica', () => {
    const calmo = computeSalience({
      riskLevel: 'NORMAL',
      occupancyBand: 'low',
      overdue: 0,
      waitingPayment: 0,
      action: null,
      outcome: { resolved: false, verdict: 'pending' },
    });
    expect(calmo).toBeLessThan(EPISODE_MIN_SALIENCE);

    const notavel = computeSalience({
      riskLevel: 'OVERLOAD',
      occupancyBand: 'full',
      overdue: 3,
      waitingPayment: 1,
      action: { kind: 'table.mark_clean', by: 'human' },
      outcome: { resolved: true, minutesToResolve: 8, verdict: 'good' },
    });
    expect(notavel).toBeGreaterThanOrEqual(EPISODE_MIN_SALIENCE);
    expect(notavel).toBeLessThanOrEqual(1);
  });

  it('ação com desfecho claro pesa mais que neutro', () => {
    const base = {
      riskLevel: 'ATTENTION',
      occupancyBand: 'high' as const,
      overdue: 0,
      waitingPayment: 0,
    };
    const good = computeSalience({
      ...base,
      action: { kind: 'x', by: 'human' as const },
      outcome: { resolved: true, verdict: 'good' as const },
    });
    const neutral = computeSalience({
      ...base,
      action: { kind: 'x', by: 'human' as const },
      outcome: { resolved: true, verdict: 'neutral' as const },
    });
    expect(good).toBeGreaterThan(neutral);
  });

  it('nota legível descreve a cena', () => {
    const sig: EpisodeSignature = {
      weekday: 5,
      daypart: 'dinner',
      occupancyBand: 'full',
      kitchenLoadBand: 'slammed',
      riskLevel: 'OVERLOAD',
    };
    const ctx: EpisodeContext = {
      activeTables: 20,
      freeTables: 0,
      guests: 60,
      prepQueue: 10,
      overdue: 3,
      waitingPayment: 2,
      revenueCents: 500000,
      evidenceRefs: [],
      note: '',
    };
    const note = episodeNote(sig, ctx);
    expect(note).toContain('lotado no jantar');
    expect(note).toContain('cozinha estourando');
    expect(note).toContain('risco overload');
  });
});
