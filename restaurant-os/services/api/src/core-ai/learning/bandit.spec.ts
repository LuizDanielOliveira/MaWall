import {
  armKey,
  armMean,
  banditReport,
  daypartBucket,
  kindOfRef,
  rankByBandit,
  ucbScore,
  updateArm,
  type BanditState,
} from './bandit';
import type { Statement } from '../guard/truth-guard';

const st = (
  text: string,
  ref: string,
  severity: Statement['severity'] = 'warning',
): Statement => ({
  text,
  evidenceRefs: [ref],
  severity,
});

describe('bandit (núcleo puro — atribuição de crédito)', () => {
  it('kindOfRef e daypartBucket', () => {
    expect(kindOfRef('table:abc')).toBe('table');
    expect(kindOfRef('menu:xyz')).toBe('menu');
    expect(kindOfRef('')).toBe('other');
    expect(daypartBucket(new Date('2026-07-07T13:00:00'))).toBe('almoco');
    expect(daypartBucket(new Date('2026-07-07T20:00:00'))).toBe('jantar');
  });

  it('updateArm acumula sucesso/falha de forma imutável', () => {
    let s: BanditState = {};
    s = updateArm(s, armKey('table', 'jantar'), true);
    s = updateArm(s, armKey('table', 'jantar'), true);
    s = updateArm(s, armKey('table', 'jantar'), false);
    expect(s[armKey('table', 'jantar')]).toEqual({ successes: 2, failures: 1 });
  });

  it('armMean é Laplace: neutro sem amostra, sobe com sucesso', () => {
    expect(armMean(undefined)).toBeCloseTo(0.5);
    expect(armMean({ successes: 4, failures: 0 })).toBeCloseTo(5 / 6);
    expect(armMean({ successes: 0, failures: 4 })).toBeCloseTo(1 / 6);
  });

  it('ucbScore dá bônus de exploração a braço pouco testado', () => {
    const tested = ucbScore({ successes: 10, failures: 10 }, 100);
    const fresh = ucbScore(undefined, 100);
    // ambos ~0.5 de média, mas o fresh ganha bônus maior de exploração
    expect(fresh).toBeGreaterThan(tested);
  });

  it('rankByBandit prioriza o tipo com melhor crédito, mantendo criticals na frente', () => {
    let state: BanditState = {};
    // "table" no jantar tem ótimo histórico; "menu" no jantar, péssimo
    for (let i = 0; i < 6; i++)
      state = updateArm(state, armKey('table', 'jantar'), true);
    for (let i = 0; i < 6; i++)
      state = updateArm(state, armKey('menu', 'jantar'), false);

    const statements: Statement[] = [
      st('menu ruim', 'menu:1', 'warning'),
      st('table bom', 'table:1', 'warning'),
      st('crítico', 'load:b', 'critical'),
    ];
    const res = rankByBandit(statements, state, 'jantar');
    expect(res.statements[0].severity).toBe('critical'); // segurança na frente
    // entre os warnings, table (bom crédito) vem antes de menu (ruim)
    const warnings = res.statements.filter((s) => s.severity === 'warning');
    expect(warnings[0].evidenceRefs[0]).toBe('table:1');
    expect(res.moved).toBe(true);
  });

  it('deprioriza (causal) o arm redundante para o fim da faixa, sem tocar criticals', () => {
    const state: BanditState = {};
    const statements: Statement[] = [
      st('mesa redundante', 'table:1', 'warning'), // arm redundante
      st('estoque útil', 'stock:1', 'warning'),
      st('crítico', 'load:b', 'critical'),
    ];
    const redundant = new Set([armKey('table', 'jantar')]);
    const res = rankByBandit(statements, state, 'jantar', redundant);
    expect(res.statements[0].severity).toBe('critical'); // segurança intocada
    const warnings = res.statements.filter((s) => s.severity === 'warning');
    // o arm redundante (table) vai para depois do útil (stock)
    expect(warnings[0].evidenceRefs[0]).toBe('stock:1');
    expect(warnings[1].evidenceRefs[0]).toBe('table:1');
    expect(res.moved).toBe(true);
    expect(res.note).toContain('efeito causal');
  });

  it('banditReport lista só braços com amostra, ordenado por amostra', () => {
    let state: BanditState = {};
    state = updateArm(state, armKey('table', 'jantar'), true);
    state = updateArm(state, armKey('table', 'jantar'), true);
    state = updateArm(state, armKey('stock', 'almoco'), false);
    const rep = banditReport(state);
    expect(rep).toHaveLength(2);
    expect(rep[0].kind).toBe('table');
    expect(rep[0].sample).toBe(2);
    expect(rep[0].rate).toBeGreaterThan(rep[1].rate);
  });
});
