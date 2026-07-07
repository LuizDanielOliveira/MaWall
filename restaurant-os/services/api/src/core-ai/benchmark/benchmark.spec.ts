import { buildBenchmark, type BranchMetrics } from './benchmark';

const NOW = new Date('2026-07-06T20:00:00Z');

function branch(
  over: Partial<BranchMetrics> & { branchId: string; name: string },
): BranchMetrics {
  return {
    stayOverallMin: null,
    avgTicketCents: null,
    acceptanceRate: null,
    resolutionRate: null,
    sessionsSampled: 10,
    ...over,
  };
}

describe('benchmark (núcleo puro)', () => {
  it('rankeia giro (menor permanência = 1º) e calcula vs média da rede', () => {
    const b = buildBenchmark(
      [
        branch({ branchId: 'a', name: 'Matriz', stayOverallMin: 60 }),
        branch({ branchId: 'b', name: 'Filial B', stayOverallMin: 100 }),
      ],
      NOW,
    );
    expect(b.network.avgStayMin).toBe(80);
    const matriz = b.rows.find((r) => r.branchId === 'a')!;
    expect(matriz.stayRank).toBe(1);
    expect(matriz.vsNetworkStayPct).toBe(-25); // 60 vs 80 = -25% (mais rápido)
    expect(b.rows[0].branchId).toBe('a'); // ordenado por giro
  });

  it('destaca a filial mais rápida e a de melhor aceitação', () => {
    const b = buildBenchmark(
      [
        branch({
          branchId: 'a',
          name: 'Matriz',
          stayOverallMin: 60,
          acceptanceRate: 0.9,
        }),
        branch({
          branchId: 'b',
          name: 'Filial B',
          stayOverallMin: 100,
          acceptanceRate: 0.4,
        }),
      ],
      NOW,
    );
    expect(
      b.highlights.some(
        (h) => h.includes('Matriz') && h.includes('mais rápido'),
      ),
    ).toBe(true);
    expect(
      b.highlights.some((h) => h.includes('Matriz') && h.includes('aceitação')),
    ).toBe(true);
  });

  it('filial sem perfil não entra na média nem no ranking (honesto)', () => {
    const b = buildBenchmark(
      [
        branch({ branchId: 'a', name: 'Com dados', stayOverallMin: 70 }),
        branch({ branchId: 'b', name: 'Sem dados', stayOverallMin: null }),
      ],
      NOW,
    );
    expect(b.network.avgStayMin).toBe(70); // só a com dado
    expect(b.rows.find((r) => r.branchId === 'b')!.stayRank).toBeNull();
    expect(b.withData).toBe(1);
  });
});
