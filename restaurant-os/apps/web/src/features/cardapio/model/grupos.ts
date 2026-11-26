import type { ModifierGroup, ProductModifierGroup } from "../../../lib/api";
import { explicitBuilderGroupsReady } from "../../../components/modifiers/product-builder-groups";

/*
 * OS GRUPOS LIGADOS A UM PRODUTO, na pagina do produto: a lista em ordem (a
 * ordem daqui e a ordem na loja), ligar, desligar, subir e descer, o corpo do
 * PUT (`sortOrder` = posicao + 1, como o painel de antes) e a guarda do meio a
 * meio. O servidor NAO valida o `builderKind` no PATCH: a guarda mora aqui,
 * a mesma do painel de antes (`ProductModifierGroupsPanel`):
 * - ligar o meio a meio exige os papeis explicitos prontos
 *   (`explicitBuilderGroupsReady`: um grupo de metades obrigatorio, 1 a 2,
 *   pelo mais caro, e no maximo um de tamanho);
 * - excecao do meio a meio antigo: produto que ja era meio a meio, com grupos
 *   ligados e nenhum papel declarado, continua salvando (travar impediria ate
 *   ligar uma borda).
 * Comentario sem acento (catraca de i18n).
 */

/** Os ids ligados, na ordem da loja (`sortOrder`, depois a ordem que veio). */
export function linkedIds(links: readonly Pick<ProductModifierGroup, "modifierGroupId" | "sortOrder">[]): string[] {
  return links
    .map((link, index) => ({ id: link.modifierGroupId, order: link.sortOrder ?? 0, index }))
    .sort((left, right) => left.order - right.order || left.index - right.index)
    .map((link) => link.id);
}

export function groupsBody(ids: readonly string[]): { modifierGroupId: string; sortOrder: number }[] {
  return ids.map((modifierGroupId, index) => ({ modifierGroupId, sortOrder: index + 1 }));
}

export function moveGroup(ids: readonly string[], index: number, step: -1 | 1): string[] {
  const target = index + step;
  if (index < 0 || index >= ids.length || target < 0 || target >= ids.length) return [...ids];
  const next = [...ids];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export function linkGroups(ids: readonly string[], add: readonly string[]): string[] {
  const next = [...ids];
  for (const id of add) if (!next.includes(id)) next.push(id);
  return next;
}

export function unlinkGroup(ids: readonly string[], id: string): string[] {
  return ids.filter((item) => item !== id);
}

export function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

export type HalvesCheck = {
  /** Os papeis explicitos estao prontos: pode ligar. */
  ready: boolean;
  /** Ha grupo com papel declarado (tamanho ou metades). */
  explicit: boolean;
  /** Meio a meio ligado e a lista pode ser gravada assim. */
  canSave: boolean;
};

/**
 * @param groups os grupos ligados agora (objetos), na ordem
 * @param kind o meio a meio do rascunho
 * @param savedKind o meio a meio que o servidor tem
 * @param savedCount quantos grupos o servidor tem ligados
 */
export function halvesCheck(
  groups: readonly ModifierGroup[],
  kind: "NONE" | "HALF_AND_HALF",
  savedKind: "NONE" | "HALF_AND_HALF" | undefined,
  savedCount: number,
): HalvesCheck {
  const active = groups.filter((group) => group.isActive);
  const ready = explicitBuilderGroupsReady([...active]);
  const explicit = active.some((group) => group.builderRole && group.builderRole !== "STANDARD");
  const legacy = savedKind === "HALF_AND_HALF" && !explicit && savedCount > 0 && active.length > 0;
  return { ready, explicit, canSave: kind !== "HALF_AND_HALF" || ready || legacy };
}
