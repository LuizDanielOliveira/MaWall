import type { MenuCategory, MenuItem, ModifierChoice, ModifierGroup } from '../api';
import type { CartLine } from './cart';
import type { Selection } from './modifiers';

export function catalogItem(categories: MenuCategory[] | null, id?: string): MenuItem | null {
  if (!id) return null;
  return categories?.flatMap((category) => category.items).find((item) => item.id === id) ?? null;
}

/** Review retains valid choices; removed/unavailable choices cannot remain invisible in the draft. */
export function availableDraftSelection(item: MenuItem, choices: ModifierChoice[]): Selection {
  const available = new Set(item.modifierGroups.flatMap((group) => group.options.filter((option) => option.available).map((option) => option.id)));
  const selection: Selection = {};
  for (const choice of choices) if (available.has(choice.modifierId) && Number.isSafeInteger(choice.quantity) && choice.quantity >= 1 && choice.quantity <= 10) selection[choice.modifierId] = choice.quantity;
  return selection;
}

/** Only the published half-and-half composition gets the dedicated plate UI. */
export function builderGroups(item: MenuItem): {
  halves: ModifierGroup; size: ModifierGroup | null; side: ModifierGroup | null; rest: ModifierGroup[];
} | null {
  if (item.builderKind !== 'HALF_AND_HALF') return null;
  const explicit = item.modifierGroups.some(group => group.builderRole === 'SIZE' || group.builderRole === 'HALVES');
  if (explicit) {
    const halvesGroups = item.modifierGroups.filter(group => group.builderRole === 'HALVES');
    const sizeGroups = item.modifierGroups.filter(group => group.builderRole === 'SIZE');
    if (halvesGroups.length !== 1 || sizeGroups.length > 1) return null;
    const halves = halvesGroups[0]; const size = sizeGroups[0] ?? null;
    if (halves.pricingMode !== 'MAX_OF_SELECTED' || halves.minSelected !== 1 || halves.maxSelected !== 2) return null;
    if (size && (size.pricingMode !== 'ADDITIVE' || !size.required || size.minSelected !== 1 || size.maxSelected !== 1)) return null;
    const rest = item.modifierGroups.filter(group => group !== halves && group !== size);
    return { halves, size, side: null, rest };
  }
  const maxGroups = item.modifierGroups.filter((group) => group.pricingMode === 'MAX_OF_SELECTED');
  if (maxGroups.length !== 1 || maxGroups[0].maxSelected !== 2) return null;
  const halves = maxGroups[0];
  const other = item.modifierGroups.filter((group) => group !== halves);
  const size = other.find((group) => group.required && group.maxSelected === 1) ?? null;
  const side = other.find((group) => group !== size && group.maxSelected === 1) ?? null;
  return { halves, size, side, rest: other.filter((group) => group !== size && group !== side) };
}

/** Insertion order preserves the first half when the third choice replaces the second. */
export function selectedHalfIds(selection: Selection, group: ModifierGroup): string[] {
  const ids = new Set(group.options.map((option) => option.id));
  return Object.keys(selection).filter((id) => ids.has(id) && selection[id] > 0);
}
export function toggleBuilderHalf(selection: Selection, group: ModifierGroup, optionId: string): Selection {
  if (!group.options.some((option) => option.id === optionId && option.available)) return selection;
  const next = { ...selection };
  if (next[optionId]) { delete next[optionId]; return next; }
  const selected = selectedHalfIds(next, group);
  if (selected.length >= 2) for (const id of selected.slice(1)) delete next[id];
  next[optionId] = 1;
  return next;
}

export function cartLinePresentation(line: CartLine, item: MenuItem | null): { name: string; summary: string | null } {
  const groups = item ? builderGroups(item) : null;
  if (!groups || !item) return { name: line.name, summary: line.modifierSummary ?? null };
  const choices = new Set((line.modifiers ?? []).filter((choice) => choice.quantity > 0).map((choice) => choice.modifierId));
  const halves = (line.modifiers ?? []).flatMap((choice) => {
    const option = groups.halves.options.find((option) => option.id === choice.modifierId);
    return option && choice.quantity > 0 ? [option.name] : [];
  });
  const other = item.modifierGroups.filter((group) => group !== groups.halves)
    .flatMap((group) => group.options.filter((option) => choices.has(option.id)).map((option) => option.name));
  return { name: halves.length === 2 ? `${item.name} meio a meio` : item.name,
    summary: [halves.join(' + '), ...other].filter(Boolean).join(' · ') || null };
}

/** Curated order is preserved; a missing curation uses the server's popularity rank. */
export function cartUpsell(categories: MenuCategory[], curated: string[], inCart: (id: string) => number): MenuItem[] {
  const items = categories.flatMap((category) => category.items).filter((item) => item.available && !inCart(item.id));
  if (curated.length) return [...new Set(curated)].flatMap((id) => items.filter((item) => item.id === id)).slice(0, 4);
  return items.filter((item) => typeof item.popularity === 'number')
    .sort((a, b) => a.popularity! - b.popularity!).slice(0, 4);
}
