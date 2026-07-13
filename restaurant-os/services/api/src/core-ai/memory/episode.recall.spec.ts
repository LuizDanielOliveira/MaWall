import type { Episode, EpisodeSignature } from './episode';
import { rankEpisodes, recallSummary, similarity } from './episode.recall';

const NOW = new Date('2026-07-06T20:00:00Z');

function sig(over: Partial<EpisodeSignature> = {}): EpisodeSignature {
  return {
    weekday: 5,
    daypart: 'dinner',
    occupancyBand: 'full',
    kitchenLoadBand: 'slammed',
    riskLevel: 'OVERLOAD',
    ...over,
  };
}

function episode(over: Partial<Episode> & { id: string }): Episode {
  return {
    kind: 'episode',
    version: 1,
    at: '2026-06-20T20:00:00Z',
    trigger: 'snapshot',
    signature: sig(),
    context: {
      activeTables: 20,
      freeTables: 0,
      guests: 60,
      prepQueue: 10,
      overdue: 3,
      waitingPayment: 1,
      revenueCents: 500000,
      evidenceRefs: [],
      note: 'lotado no jantar, cozinha estourando',
    },
    action: { kind: 'table.mark_clean', title: 'Liberar mesa 12', by: 'human' },
    outcome: { resolved: true, minutesToResolve: 8, verdict: 'good' },
    salience: 0.8,
    recalledCount: 0,
    tags: [],
    ...over,
  };
}

describe('episode.recall (núcleo puro)', () => {
  it('similaridade: idêntico = 1; oposto = baixo', () => {
    expect(similarity(sig(), sig())).toBeCloseTo(1, 5);
    const oposto = similarity(
      sig(),
      sig({
        daypart: 'lunch',
        occupancyBand: 'empty',
        kitchenLoadBand: 'idle',
        riskLevel: 'NORMAL',
        weekday: 2,
      }),
    );
    expect(oposto).toBeLessThan(0.3);
  });

  it('rankeia por similaridade × saliência × recência e respeita o corte', () => {
    const parecido = episode({
      id: 'parecido',
      signature: sig(),
      at: '2026-06-30T20:00:00Z',
    });
    const diferente = episode({
      id: 'diferente',
      signature: sig({
        daypart: 'lunch',
        occupancyBand: 'empty',
        kitchenLoadBand: 'idle',
        riskLevel: 'NORMAL',
        weekday: 2,
      }),
    });
    const ranked = rankEpisodes(sig(), [parecido, diferente], NOW, 3);
    expect(ranked.length).toBe(1); // o diferente cai abaixo do corte
    expect(ranked[0].episode.id).toBe('parecido');
    expect(ranked[0].similarity).toBeGreaterThanOrEqual(0.55);
  });

  it('mais recente ganha entre dois igualmente parecidos', () => {
    const velho = episode({ id: 'velho', at: '2026-01-01T20:00:00Z' });
    const novo = episode({ id: 'novo', at: '2026-07-01T20:00:00Z' });
    const ranked = rankEpisodes(sig(), [velho, novo], NOW, 2);
    expect(ranked[0].episode.id).toBe('novo');
  });

  it('recallSummary vira "isso lembra ..." com o desfecho', () => {
    const r = { episode: episode({ id: 'a' }), similarity: 0.9, score: 0.6 };
    const s = recallSummary(r);
    expect(s).toContain('Isso lembra');
    expect(s).toContain('resolveu em 8min');
    expect(s).toContain('lotado no jantar');
  });
});
