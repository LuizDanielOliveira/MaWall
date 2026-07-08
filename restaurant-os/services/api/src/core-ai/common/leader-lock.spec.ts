import { lockKeyOf } from './leader-lock';

describe('leader-lock (núcleo puro)', () => {
  it('é determinístico: mesma entrada → mesma chave', () => {
    expect(lockKeyOf('pattern-monitor')).toBe(lockKeyOf('pattern-monitor'));
  });

  it('nomes distintos → chaves distintas', () => {
    const keys = new Set([
      lockKeyOf('pattern-monitor'),
      lockKeyOf('outcome-monitor'),
      lockKeyOf('consolidation-monitor'),
      lockKeyOf('initiative-monitor'),
    ]);
    expect(keys.size).toBe(4);
  });

  it('devolve um int32 com sinal (aceito pelo advisory lock do Postgres)', () => {
    const k = lockKeyOf('consolidation-monitor');
    expect(Number.isInteger(k)).toBe(true);
    expect(k).toBeGreaterThanOrEqual(-(2 ** 31));
    expect(k).toBeLessThanOrEqual(2 ** 31 - 1);
  });
});
