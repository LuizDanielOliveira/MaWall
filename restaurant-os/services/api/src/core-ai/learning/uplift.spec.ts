import {
  computeObservedAssociation,
  type ObservationalOutcome,
} from './uplift';

const obs = (
  kind: string,
  bucket: string,
  acted: boolean,
  resolved: boolean,
  n = 1,
): ObservationalOutcome[] =>
  Array.from({ length: n }, () => ({ kind, bucket, acted, resolved }));

describe('associação observacional (núcleo puro)', () => {
  it('calcula uplift = tratado − controle em pontos percentuais', () => {
    const data = [
      ...obs('table', 'noite', true, true, 8), // aceitou → resolveu 8/8 = 100%
      ...obs('table', 'noite', false, true, 3), // não aceitou → resolveu 3/6 = 50%
      ...obs('table', 'noite', false, false, 3),
    ];
    const [arm] = computeObservedAssociation(data);
    expect(arm.treatedRate).toBe(1);
    expect(arm.controlRate).toBe(0.5);
    expect(arm.upliftPp).toBe(50);
    expect(arm.confident).toBe(true);
  });

  it('uplift ~0 quando resolve igual com ou sem aceitar (contexto resolve sozinho)', () => {
    const data = [
      ...obs('stock', 'tarde', true, true, 4),
      ...obs('stock', 'tarde', true, false, 1),
      ...obs('stock', 'tarde', false, true, 4),
      ...obs('stock', 'tarde', false, false, 1),
    ];
    const [arm] = computeObservedAssociation(data);
    expect(arm.treatedRate).toBe(0.8);
    expect(arm.controlRate).toBe(0.8);
    expect(arm.upliftPp).toBe(0);
  });

  it('marca "não confiável" quando falta amostra num dos grupos', () => {
    const data = [
      ...obs('menu', 'jantar', true, true, 1), // só 1 tratado
      ...obs('menu', 'jantar', false, false, 5),
    ];
    const [arm] = computeObservedAssociation(data);
    expect(arm.confident).toBe(false);
  });

  it('ordena os confiáveis (maior uplift) antes dos fracos', () => {
    const data = [
      // arm A: confiável, uplift alto
      ...obs('table', 'noite', true, true, 5),
      ...obs('table', 'noite', false, false, 5),
      // arm B: amostra fraca
      ...obs('menu', 'tarde', true, true, 1),
      ...obs('menu', 'tarde', false, true, 1),
    ];
    const arms = computeObservedAssociation(data);
    expect(arms[0].kind).toBe('table');
    expect(arms[0].confident).toBe(true);
    expect(arms[1].confident).toBe(false);
  });
});
