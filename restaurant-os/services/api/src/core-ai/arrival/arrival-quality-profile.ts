import { createHash } from 'node:crypto';
import type { QualityProfile } from './arrival-quality';

/**
 * O PERFIL DE QUALIDADE EFETIVO DE CADA ITEM — nucleo PURO (Entregas V3 8.5,
 * V3-AI05). Sem banco: recebe as regras e os perfis de embalagem da filial e
 * os itens da parada, e devolve o que o indicador (`riskIndicator`) e o
 * planejador (`planRuns`) precisam. Ate aqui os dois rodavam com
 * `profiles: []` e `packagingIds: []` para sempre.
 *
 * PRECEDENCIA POR ITEM: a regra do PRODUTO vence a da CATEGORIA; sem nenhuma,
 * o item nao tem perfil (e a parada continua UNKNOWN se nenhum item tiver).
 * Regra ou perfil desativado nao conta.
 *
 * O PERFIL EFETIVO de um item com regra:
 *  - limite = o MENOR entre o da regra e o do perfil de embalagem dela (os que
 *    existem);
 *  - marcas = a UNIAO das marcas da regra e do perfil;
 *  - marcas incompativeis = as do perfil de embalagem.
 * Um perfil sem limite, sem marca e sem incompatibilidade nao diz nada e nao
 * vira perfil.
 *
 * O ID SINTETICO (`profile:<hash>`) e o CONTEUDO do perfil (limite, marcas e
 * incompatibilidades), nao o id da regra: dois itens com a mesma regra
 * efetiva tem o mesmo perfil, e o digest da decisao muda quando — e so
 * quando — o conteudo muda.
 *
 * Nada aqui mede temperatura ou afirma seguranca sanitaria: o limite e uma
 * regra operacional declarada pela loja ("aguenta ate N minutos depois de
 * pronto"), e as marcas sao nomes que a loja escolheu.
 */

export type QualityTargetType = 'CATEGORY' | 'PRODUCT';

export interface PackagingProfileRow {
  id: string;
  name: string;
  maxMinutesAfterReady: number | null;
  tags: readonly string[];
  incompatibleTags: readonly string[];
  isActive: boolean;
}

export interface QualityRuleRow {
  id: string;
  targetType: QualityTargetType;
  targetId: string;
  packagingProfileId: string | null;
  maxMinutesAfterReady: number | null;
  tags: readonly string[];
  isActive: boolean;
}

export interface QualityItem {
  productId: string | null;
  categoryId: string | null;
}

export interface EffectiveQualityProfile {
  /** `profile:<hash do conteudo>`. */
  id: string;
  limitMinutes: number | null;
  tags: string[];
  incompatibleTags: string[];
}

/** O que a parada leva ao planejador e ao indicador. */
export interface StopQuality {
  /** Ids sinteticos dos perfis dos itens, sem repeticao, ordenados. */
  packagingIds: string[];
  /** Menor limite entre os itens, em segundos; `null` sem limite. */
  qualityLimitSec: number | null;
  loadTags: string[];
  incompatibleLoadTags: string[];
  /** Marcas incompativeis DENTRO da propria parada (itens que se estranham). */
  incompatibleInStop: string[];
}

export const QUALITY_TAG_MAX_LENGTH = 24;
export const QUALITY_TAGS_MAX = 8;
export const QUALITY_LIMIT_MINUTES_RANGE = [1, 240] as const;
const TAG_PATTERN = /^[A-Z0-9_]{1,24}$/u;

/**
 * A marca como a loja a escreveu, na forma unica: sem acento, maiuscula,
 * espacos e hifens viram `_`. `null` quando nao sobra uma marca valida.
 */
export function normalizeQualityTag(raw: string): string | null {
  const tag = raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/gu, '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/gu, '_');
  return TAG_PATTERN.test(tag) ? tag : null;
}

function uniqueSorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort();
}

export function profileIdOf(
  limitMinutes: number | null,
  tags: readonly string[],
  incompatibleTags: readonly string[],
): string {
  const content = JSON.stringify([
    limitMinutes,
    uniqueSorted(tags),
    uniqueSorted(incompatibleTags),
  ]);
  return `profile:${createHash('sha256').update(content).digest('hex').slice(0, 16)}`;
}

/** Regras e perfis ativos da filial, indexados para a resolucao por item. */
export interface QualityIndex {
  byProduct: ReadonlyMap<string, QualityRuleRow>;
  byCategory: ReadonlyMap<string, QualityRuleRow>;
  packaging: ReadonlyMap<string, PackagingProfileRow>;
}

export function buildQualityIndex(
  rules: readonly QualityRuleRow[],
  packaging: readonly PackagingProfileRow[],
): QualityIndex {
  const byProduct = new Map<string, QualityRuleRow>();
  const byCategory = new Map<string, QualityRuleRow>();
  for (const rule of rules) {
    if (!rule.isActive) continue;
    (rule.targetType === 'PRODUCT' ? byProduct : byCategory).set(
      rule.targetId,
      rule,
    );
  }
  return {
    byProduct,
    byCategory,
    packaging: new Map(
      packaging.filter((p) => p.isActive).map((p) => [p.id, p]),
    ),
  };
}

export function hasQualityRules(index: QualityIndex): boolean {
  return index.byProduct.size > 0 || index.byCategory.size > 0;
}

/** A regra que vale para o item: a do produto, senao a da categoria. */
export function ruleForItem(
  item: QualityItem,
  index: QualityIndex,
): QualityRuleRow | null {
  if (item.productId) {
    const rule = index.byProduct.get(item.productId);
    if (rule) return rule;
  }
  if (item.categoryId) {
    const rule = index.byCategory.get(item.categoryId);
    if (rule) return rule;
  }
  return null;
}

export function effectiveProfileOf(
  item: QualityItem,
  index: QualityIndex,
): EffectiveQualityProfile | null {
  const rule = ruleForItem(item, index);
  if (!rule) return null;
  const pack = rule.packagingProfileId
    ? (index.packaging.get(rule.packagingProfileId) ?? null)
    : null;
  const limits = [rule.maxMinutesAfterReady, pack?.maxMinutesAfterReady]
    .filter((m): m is number => typeof m === 'number' && m > 0)
    .map((m) => Math.round(m));
  const limitMinutes = limits.length > 0 ? Math.min(...limits) : null;
  const tags = uniqueSorted([...rule.tags, ...(pack?.tags ?? [])]);
  const incompatibleTags = uniqueSorted(pack?.incompatibleTags ?? []);
  if (
    limitMinutes === null &&
    tags.length === 0 &&
    incompatibleTags.length === 0
  ) {
    return null;
  }
  return {
    id: profileIdOf(limitMinutes, tags, incompatibleTags),
    limitMinutes,
    tags,
    incompatibleTags,
  };
}

/** Os perfis dos itens de uma parada, sem repeticao, e o que ela leva. */
export function resolveStopQuality(
  items: readonly QualityItem[],
  index: QualityIndex,
): { quality: StopQuality; profiles: EffectiveQualityProfile[] } {
  const profiles = new Map<string, EffectiveQualityProfile>();
  for (const item of items) {
    const profile = effectiveProfileOf(item, index);
    if (profile) profiles.set(profile.id, profile);
  }
  const list = [...profiles.values()].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const limits = list
    .map((p) => p.limitMinutes)
    .filter((m): m is number => m !== null);
  const loadTags = uniqueSorted(list.flatMap((p) => p.tags));
  const incompatibleLoadTags = uniqueSorted(
    list.flatMap((p) => p.incompatibleTags),
  );
  return {
    quality: {
      packagingIds: list.map((p) => p.id),
      qualityLimitSec: limits.length > 0 ? Math.min(...limits) * 60 : null,
      loadTags,
      incompatibleLoadTags,
      incompatibleInStop: incompatibleLoadTags.filter((tag) =>
        loadTags.includes(tag),
      ),
    },
    profiles: list,
  };
}

/**
 * Os perfis no formato do indicador (`QualityProfile`): `incompatibleWith`
 * sao os perfis cujas marcas cruzam as incompatibilidades deste, entre TODOS
 * os perfis do retrato.
 */
export function toQualityProfiles(
  profiles: readonly EffectiveQualityProfile[],
): QualityProfile[] {
  return profiles.map((profile) => ({
    packagingId: profile.id,
    maxMinutesAfterReady: profile.limitMinutes ?? Number.NaN,
    incompatibleWith: profiles
      .filter(
        (other) =>
          other.id !== profile.id &&
          other.tags.some((tag) => profile.incompatibleTags.includes(tag)),
      )
      .map((other) => other.id)
      .sort(),
  }));
}

/** Marcas que colidem entre duas paradas (as incompativeis de uma nas marcas da outra). */
export function loadClash(
  a: Pick<StopQuality, 'loadTags' | 'incompatibleLoadTags'>,
  b: Pick<StopQuality, 'loadTags' | 'incompatibleLoadTags'>,
): string[] {
  return uniqueSorted([
    ...a.incompatibleLoadTags.filter((t) => b.loadTags.includes(t)),
    ...b.incompatibleLoadTags.filter((t) => a.loadTags.includes(t)),
  ]);
}
