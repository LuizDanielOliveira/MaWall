import {
  AUTONOMY_MIN_MANUAL,
  computeMerit,
  earnedLevel,
  humanCeiling,
  stepLadder,
  type MeritSignals,
} from './autonomy-ladder';

const base = (over: Partial<MeritSignals> = {}): MeritSignals => ({
  resolveRate: 0.9,
  sample: 20,
  manualApplied: AUTONOMY_MIN_MANUAL,
  upliftPp: null,
  upliftConfident: false,
  trust: 0.8,
  ...over,
});

describe('escada de autonomia (núcleo puro — mérito por medida)', () => {
  it('computeMerit é honesto: amostra fraca capa o escore e marca thin', () => {
    const m = computeMerit(base({ sample: 2 }));
    expect(m.thin).toBe(true);
    expect(m.score).toBeLessThanOrEqual(0.34);
    expect(m.blockers.some((b) => b.includes('amostra fraca'))).toBe(true);
  });

  it('resolveRate null (sem métrica) também é thin', () => {
    const m = computeMerit(base({ resolveRate: null }));
    expect(m.thin).toBe(true);
  });

  it('uplift confiável ≤0 marca redundante e trava em "sugerir"', () => {
    const s = base({ upliftPp: 0, upliftConfident: true });
    const m = computeMerit(s);
    expect(m.redundant).toBe(true);
    expect(earnedLevel(m, s)).toBe('suggest'); // por mais alta que seja a taxa bruta
  });

  it('mérito alto + track record manual conquista "auto"', () => {
    const s = base({ upliftPp: 20, upliftConfident: true });
    const m = computeMerit(s);
    expect(earnedLevel(m, s)).toBe('auto');
  });

  it('sem aplicações manuais, execução (confirm/auto) fica travada em "assist"', () => {
    const s = base({ manualApplied: 0 });
    const m = computeMerit(s);
    expect(earnedLevel(m, s)).toBe('assist');
  });

  it('mérito muito baixo com amostra cai para "observar" (para de sugerir)', () => {
    const s = base({ resolveRate: 0.05, sample: 30 });
    const m = computeMerit(s);
    expect(earnedLevel(m, s)).toBe('observe');
  });

  it('sobe DEVAGAR: um degrau por recomputo mesmo com mérito de "auto"', () => {
    const s = base({ upliftPp: 20, upliftConfident: true });
    const step = stepLadder('suggest', s, 'auto');
    expect(step.direction).toBe('up');
    expect(step.to).toBe('assist'); // não pula direto pra auto
    expect(step.earned).toBe('auto');
  });

  it('cai RÁPIDO: colapso de mérito derruba vários degraus de uma vez', () => {
    const s = base({ resolveRate: 0.05, sample: 30 });
    const step = stepLadder('auto', s, 'auto');
    expect(step.direction).toBe('down');
    expect(step.to).toBe('observe'); // do topo direto ao fundo
  });

  it('teto humano segura o mérito e sinaliza "pronta para mais"', () => {
    const s = base({ upliftPp: 20, upliftConfident: true });
    // Operador NÃO liberou piloto automático → teto = confirm.
    const ceiling = humanCeiling(false, false);
    expect(ceiling).toBe('confirm');
    const step = stepLadder('confirm', s, ceiling);
    expect(step.earned).toBe('auto');
    expect(step.to).toBe('confirm'); // não passa do teto
    expect(step.direction).toBe('hold');
    expect(step.readyForMore).toBe(true);
    expect(step.reason).toContain('Pronta para');
  });

  it('humanCeiling: só "auto" com opt-in E elegibilidade', () => {
    expect(humanCeiling(true, true)).toBe('auto');
    expect(humanCeiling(true, false)).toBe('confirm');
    expect(humanCeiling(false, true)).toBe('confirm');
  });

  it('redundante rebaixa do confirm para suggest (não automatiza o que resolve sozinho)', () => {
    const s = base({ upliftPp: -2, upliftConfident: true });
    const step = stepLadder('confirm', s, 'auto');
    expect(step.direction).toBe('down');
    expect(step.to).toBe('suggest');
    expect(step.reason).toContain('resolve sozinho');
  });
});
