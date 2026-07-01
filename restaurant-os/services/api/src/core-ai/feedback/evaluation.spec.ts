import { computeAcceptance } from './evaluation';

describe('computeAcceptance (loop de avaliação)', () => {
  it('conta vereditos e calcula taxa de aceitação (aceito/decididos)', () => {
    const r = computeAcceptance([
      { verdict: 'ACCEPTED' },
      { verdict: 'ACCEPTED' },
      { verdict: 'ACCEPTED' },
      { verdict: 'REJECTED' },
      { verdict: 'IGNORED' },
    ]);
    expect(r).toEqual({
      total: 5,
      accepted: 3,
      rejected: 1,
      ignored: 1,
      acceptanceRate: 0.75, // 3 / (3+1); ignorados não entram
    });
  });

  it('sem vereditos decididos → taxa null (não divide por zero)', () => {
    const r = computeAcceptance([{ verdict: 'IGNORED' }]);
    expect(r.acceptanceRate).toBeNull();
    expect(r.total).toBe(1);
  });

  it('lista vazia → zeros e taxa null', () => {
    expect(computeAcceptance([])).toEqual({
      total: 0,
      accepted: 0,
      rejected: 0,
      ignored: 0,
      acceptanceRate: null,
    });
  });
});
