import { evidenceCacheKey } from './anthropic-composer';
import type { Evidence } from '../guard/truth-guard';

const ev = (ref: string, summary: string): Evidence => ({
  ref,
  kind: 'load',
  summary,
});

describe('evidenceCacheKey (Degrau 1 — cache de evidência)', () => {
  it('mesma evidência (ordem trocada) → mesma chave', () => {
    const a = [ev('load:b', 'x'), ev('table:1', 'suja')];
    const b = [ev('table:1', 'suja'), ev('load:b', 'x')];
    expect(evidenceCacheKey(a, 'NORMAL', null)).toBe(
      evidenceCacheKey(b, 'NORMAL', null),
    );
  });

  it('resumo diferente → chave diferente (não serve cache velho)', () => {
    const a = [ev('table:1', 'suja há 5min')];
    const b = [ev('table:1', 'suja há 30min')];
    expect(evidenceCacheKey(a, 'NORMAL', null)).not.toBe(
      evidenceCacheKey(b, 'NORMAL', null),
    );
  });

  it('risco e presença de aprendizado entram na chave', () => {
    const a = [ev('load:b', 'x')];
    expect(evidenceCacheKey(a, 'NORMAL', null)).not.toBe(
      evidenceCacheKey(a, 'OVERLOAD', null),
    );
    expect(evidenceCacheKey(a, 'NORMAL', null)).not.toBe(
      evidenceCacheKey(a, 'NORMAL', 'contexto'),
    );
  });
});
