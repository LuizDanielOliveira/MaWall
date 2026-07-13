import {
  DEFAULT_DELIVERY_CONFIG,
  feeForDistance,
  normalizeConfig,
} from './delivery-zones';

describe('zonas de entrega (núcleo puro)', () => {
  const cfg = {
    maxKm: 10,
    zones: [
      { maxKm: 3, feeCents: 500 },
      { maxKm: 6, feeCents: 800 },
      { maxKm: 10, feeCents: 1200 },
    ],
  };

  it('taxa pela faixa: pega a primeira zona que cobre a distância', () => {
    expect(feeForDistance(1.2, cfg).feeCents).toBe(500);
    expect(feeForDistance(3, cfg).feeCents).toBe(500);
    expect(feeForDistance(4.5, cfg).feeCents).toBe(800);
    expect(feeForDistance(8, cfg).feeCents).toBe(1200);
  });

  it('fora do raio máximo → outOfRange (mas ainda dá a taxa da última faixa como referência)', () => {
    const r = feeForDistance(14, cfg);
    expect(r.outOfRange).toBe(true);
    expect(r.zoneIndex).toBe(-1);
    expect(r.feeCents).toBe(1200);
  });

  it('dentro do raio marca a zona certa', () => {
    expect(feeForDistance(4.5, cfg).zoneIndex).toBe(1);
    expect(feeForDistance(4.5, cfg).outOfRange).toBe(false);
  });

  it('normalizeConfig ordena zonas, arredonda e cai no default quando vazio', () => {
    const n = normalizeConfig({
      maxKm: 8,
      zones: [
        { maxKm: 6, feeCents: 800 },
        { maxKm: 3, feeCents: 500 },
      ],
    });
    expect(n.zones.map((z) => z.maxKm)).toEqual([3, 6]);
    expect(normalizeConfig(null)).toEqual(DEFAULT_DELIVERY_CONFIG);
    expect(normalizeConfig({ zones: [] }).zones.length).toBeGreaterThan(0);
  });

  it('distanceKm arredondado a 1 casa', () => {
    expect(feeForDistance(2.37, cfg).distanceKm).toBe(2.4);
  });
});
