import {
  assembleDaily,
  dailySummaryText,
  type DailyInputs,
} from './daily-summary';

const NOW = new Date('2026-07-06T23:30:00Z');

function inputs(over: Partial<DailyInputs> = {}): DailyInputs {
  return {
    regionalization: {
      locale: 'pt-BR',
      currency: 'BRL',
      timeZone: 'America/Sao_Paulo',
    },
    date: '2026-07-06',
    revenueCents: 0,
    bills: 0,
    sessionsClosed: 0,
    guests: 0,
    avgStayMin: null,
    itemsMade: 0,
    avgPrepMin: null,
    aiDecisions: 0,
    aiFeedbacks: 0,
    aiAccepted: 0,
    aiResolutionRate: null,
    aiBriefings: 0,
    aiCostCents: 0,
    aiCalls: 0,
    aiCacheHits: 0,
    avgTicketRefCents: null,
    ...over,
  };
}

describe('daily-summary (núcleo puro)', () => {
  it('monta faturamento, ticket médio e "vs padrão"', () => {
    const s = assembleDaily(
      inputs({
        revenueCents: 100000,
        bills: 20,
        avgTicketCents: undefined,
        avgTicketRefCents: 4000,
      }),
      NOW,
    );
    expect(s.revenue.avgTicketCents).toBe(5000); // 100000/20
    expect(s.revenue.vsRefPct).toBe(25); // 5000 vs 4000 = +25%
    expect(s.narrative.replace(/\s/g, ' ')).toContain(
      'faturamento de R$ 1.000,00',
    );
    expect(s.narrative).toContain('+25%');
  });

  it('agrega desempenho e custo da IA (aceitação, resolução, cache)', () => {
    const s = assembleDaily(
      inputs({
        aiDecisions: 12,
        aiFeedbacks: 10,
        aiAccepted: 8,
        aiResolutionRate: 0.75,
        aiCostCents: 42,
        aiCalls: 10,
        aiCacheHits: 4,
      }),
      NOW,
    );
    expect(s.ai.acceptanceRate).toBeCloseTo(0.8, 5);
    expect(s.ai.cacheHitRate).toBeCloseTo(0.4, 5);
    expect(s.narrative).toContain('80% de aceitação');
    expect(s.narrative).toContain('75% resolvidas no mundo real');
    expect(s.narrative.replace(/\s/g, ' ')).toContain('R$ 0,42');
    expect(s.highlights).toContain('75% resolvidas no mundo real');
  });

  it('dia sem movimento não quebra (narrativa honesta)', () => {
    const s = assembleDaily(inputs(), NOW);
    expect(s.narrative).toContain('sem movimento');
    expect(s.highlights).toEqual([]);
    expect(s.source).toBe('deterministic');
  });

  it('resumo curto para o AiInsight.summary', () => {
    const s = assembleDaily(
      inputs({ revenueCents: 50000, sessionsClosed: 8, aiDecisions: 5 }),
      NOW,
    );
    expect(dailySummaryText(s).replace(/\s/g, ' ')).toBe(
      '2026-07-06: R$ 500,00 · 8 mesas · 5 decisões IA',
    );
  });

  it('formata valores pela regionalização persistida da filial', () => {
    const s = assembleDaily(
      inputs({
        regionalization: {
          locale: 'en-US',
          currency: 'USD',
          timeZone: 'America/Manaus',
        },
        revenueCents: 123456,
        bills: 2,
      }),
      NOW,
    );

    expect(s.narrative).toContain('$1,234.56');
    expect(dailySummaryText(s)).toContain('$1,234.56');
  });
});
