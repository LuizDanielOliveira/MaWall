import { riskIndicator } from './arrival-quality';
import {
  buildQualityIndex,
  effectiveProfileOf,
  loadClash,
  normalizeQualityTag,
  profileIdOf,
  resolveStopQuality,
  toQualityProfiles,
  type PackagingProfileRow,
  type QualityRuleRow,
} from './arrival-quality-profile';

/**
 * O PERFIL EFETIVO (Entregas V3 8.5, V3-AI05): produto vence categoria,
 * limite e o menor, marcas sao a uniao, e o id e o conteudo.
 */
const pack = (
  id: string,
  over: Partial<PackagingProfileRow> = {},
): PackagingProfileRow => ({
  id,
  name: id,
  maxMinutesAfterReady: null,
  tags: [],
  incompatibleTags: [],
  isActive: true,
  ...over,
});

const rule = (
  id: string,
  targetType: 'CATEGORY' | 'PRODUCT',
  targetId: string,
  over: Partial<QualityRuleRow> = {},
): QualityRuleRow => ({
  id,
  targetType,
  targetId,
  packagingProfileId: null,
  maxMinutesAfterReady: null,
  tags: [],
  isActive: true,
  ...over,
});

describe('normalizeQualityTag', () => {
  it('sem acento, maiuscula, espaco e hifen viram _', () => {
    expect(normalizeQualityTag(' quente ')).toBe('QUENTE');
    expect(normalizeQualityTag('Congelado')).toBe('CONGELADO');
    expect(normalizeQualityTag('bebida gelada')).toBe('BEBIDA_GELADA');
    expect(normalizeQualityTag('açaí-cremoso')).toBe('ACAI_CREMOSO');
  });

  it('recusa vazio, simbolo e marca longa demais', () => {
    expect(normalizeQualityTag('   ')).toBeNull();
    expect(normalizeQualityTag('80°C')).toBeNull();
    expect(normalizeQualityTag('x'.repeat(25))).toBeNull();
  });
});

describe('effectiveProfileOf', () => {
  it('sem regra, sem perfil', () => {
    const index = buildQualityIndex([], []);
    expect(
      effectiveProfileOf({ productId: 'p1', categoryId: 'c1' }, index),
    ).toBeNull();
  });

  it('a regra do PRODUTO vence a da CATEGORIA', () => {
    const index = buildQualityIndex(
      [
        rule('r-cat', 'CATEGORY', 'c1', { maxMinutesAfterReady: 30 }),
        rule('r-prod', 'PRODUCT', 'p1', { maxMinutesAfterReady: 8 }),
      ],
      [],
    );
    expect(
      effectiveProfileOf({ productId: 'p1', categoryId: 'c1' }, index)
        ?.limitMinutes,
    ).toBe(8);
    expect(
      effectiveProfileOf({ productId: 'p2', categoryId: 'c1' }, index)
        ?.limitMinutes,
    ).toBe(30);
  });

  it('limite = o menor entre regra e embalagem; marcas = uniao; incompativeis = da embalagem', () => {
    const index = buildQualityIndex(
      [
        rule('r1', 'CATEGORY', 'c1', {
          maxMinutesAfterReady: 25,
          tags: ['FRITO'],
          packagingProfileId: 'box',
        }),
      ],
      [
        pack('box', {
          maxMinutesAfterReady: 15,
          tags: ['QUENTE'],
          incompatibleTags: ['CONGELADO'],
        }),
      ],
    );
    const profile = effectiveProfileOf(
      { productId: null, categoryId: 'c1' },
      index,
    );
    expect(profile).toEqual({
      id: profileIdOf(15, ['FRITO', 'QUENTE'], ['CONGELADO']),
      limitMinutes: 15,
      tags: ['FRITO', 'QUENTE'],
      incompatibleTags: ['CONGELADO'],
    });
  });

  it('regra ou embalagem desativada nao conta', () => {
    const index = buildQualityIndex(
      [
        rule('off', 'PRODUCT', 'p1', {
          isActive: false,
          maxMinutesAfterReady: 5,
        }),
        rule('r1', 'CATEGORY', 'c1', { packagingProfileId: 'box' }),
      ],
      [pack('box', { isActive: false, maxMinutesAfterReady: 10 })],
    );
    // A do produto esta desligada: vale a da categoria, cuja embalagem
    // tambem esta — a regra nao diz nada e nao vira perfil.
    expect(
      effectiveProfileOf({ productId: 'p1', categoryId: 'c1' }, index),
    ).toBeNull();
  });

  it('o id e o conteudo: mesma regra efetiva, mesmo id; conteudo novo, id novo', () => {
    expect(profileIdOf(10, ['B', 'A'], [])).toBe(
      profileIdOf(10, ['A', 'B'], []),
    );
    expect(profileIdOf(10, ['A'], [])).not.toBe(profileIdOf(11, ['A'], []));
    expect(profileIdOf(10, ['A'], [])).toMatch(/^profile:[0-9a-f]{16}$/);
  });
});

describe('resolveStopQuality e toQualityProfiles', () => {
  const index = buildQualityIndex(
    [
      rule('pizza', 'CATEGORY', 'pizzas', { packagingProfileId: 'hot' }),
      rule('sorvete', 'CATEGORY', 'sobremesas', {
        packagingProfileId: 'frozen',
      }),
      rule('refri', 'PRODUCT', 'coca', { tags: ['BEBIDA'] }),
    ],
    [
      pack('hot', {
        maxMinutesAfterReady: 20,
        tags: ['QUENTE'],
        incompatibleTags: ['CONGELADO'],
      }),
      pack('frozen', {
        maxMinutesAfterReady: 12,
        tags: ['CONGELADO'],
        incompatibleTags: ['QUENTE'],
      }),
    ],
  );

  it('a parada leva o menor limite, a uniao das marcas e os ids dos perfis', () => {
    const { quality, profiles } = resolveStopQuality(
      [
        { productId: 'margherita', categoryId: 'pizzas' },
        { productId: 'calabresa', categoryId: 'pizzas' },
        { productId: 'coca', categoryId: 'bebidas' },
        { productId: 'pao', categoryId: 'padaria' },
      ],
      index,
    );
    expect(profiles).toHaveLength(2);
    expect(quality.packagingIds).toEqual(profiles.map((p) => p.id));
    expect(quality.qualityLimitSec).toBe(20 * 60);
    expect(quality.loadTags).toEqual(['BEBIDA', 'QUENTE']);
    expect(quality.incompatibleLoadTags).toEqual(['CONGELADO']);
    expect(quality.incompatibleInStop).toEqual([]);
  });

  it('pizza e sorvete na MESMA parada: incompatibilidade dentro dela, e o indicador ve', () => {
    const { quality, profiles } = resolveStopQuality(
      [
        { productId: 'margherita', categoryId: 'pizzas' },
        { productId: 'picole', categoryId: 'sobremesas' },
      ],
      index,
    );
    expect(quality.qualityLimitSec).toBe(12 * 60);
    expect(quality.incompatibleInStop).toEqual(['CONGELADO', 'QUENTE']);
    const risk = riskIndicator({
      stop: {
        readyAt: null,
        arriveAtP50: null,
        categoryIds: [],
        packagingIds: quality.packagingIds,
      },
      profiles: toQualityProfiles(profiles),
      observed: [],
    });
    // Sem horas nao ha tempo, mas a incompatibilidade e fato de configuracao.
    expect(risk.level).toBe('ATTENTION');
    expect(risk.source).toBe('CONFIG');
    expect(risk.incompatibilities).toHaveLength(1);
  });

  it('com limite e horas, o indicador sai de UNKNOWN para o nivel da regra', () => {
    const { quality, profiles } = resolveStopQuality(
      [{ productId: 'margherita', categoryId: 'pizzas' }],
      index,
    );
    const at = (min: number) =>
      new Date(Date.UTC(2026, 8, 28, 12, min)).toISOString();
    const base = {
      categoryIds: ['pizzas'],
      packagingIds: quality.packagingIds,
      readyAt: at(0),
    };
    const level = (arriveMin: number) =>
      riskIndicator({
        stop: { ...base, arriveAtP50: at(arriveMin) },
        profiles: toQualityProfiles(profiles),
        observed: [],
      });
    expect(level(10)).toMatchObject({
      level: 'LOW',
      limitMinutes: 20,
      source: 'CONFIG',
      confidence: 'RULE',
      observedIssueRate: null,
    });
    expect(level(17).level).toBe('ATTENTION');
    expect(level(25).level).toBe('HIGH');
    // O mesmo item sem perfil: UNKNOWN, sem numero inventado.
    expect(
      riskIndicator({
        stop: { ...base, packagingIds: [], arriveAtP50: at(25) },
        profiles: [],
        observed: [],
      }),
    ).toMatchObject({
      level: 'UNKNOWN',
      source: 'NONE',
      limitMinutes: null,
      observedIssueRate: null,
    });
  });

  it('incompatibleWith cruza marcas entre os perfis do retrato', () => {
    const hot = resolveStopQuality(
      [{ productId: 'm', categoryId: 'pizzas' }],
      index,
    );
    const cold = resolveStopQuality(
      [{ productId: 'p', categoryId: 'sobremesas' }],
      index,
    );
    const all = toQualityProfiles([...hot.profiles, ...cold.profiles]);
    expect(all).toEqual([
      {
        packagingId: hot.profiles[0].id,
        maxMinutesAfterReady: 20,
        incompatibleWith: [cold.profiles[0].id],
      },
      {
        packagingId: cold.profiles[0].id,
        maxMinutesAfterReady: 12,
        incompatibleWith: [hot.profiles[0].id],
      },
    ]);
    expect(loadClash(hot.quality, cold.quality)).toEqual([
      'CONGELADO',
      'QUENTE',
    ]);
  });
});
