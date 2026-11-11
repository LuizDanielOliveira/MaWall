/*
 * A MONTAGEM DO ITEM (grupos de complemento e pizza meio a meio).
 *
 * As regras sao as do servidor (`services/api/src/orders/modifier-selection.ts`):
 * - minimo do grupo: `isRequired` OU `minSelected > 0` (o maior dos dois);
 * - maximo do grupo: `maxSelected` (0 = sem teto);
 * - no maximo 10 unidades por opcao;
 * - grupo `MAX_OF_SELECTED` cobra so a opcao mais cara e cada opcao conta uma
 *   vez (quantidade 1);
 * - pizza (`builderKind` HALF_AND_HALF com grupos HALVES + SIZE): o sabor
 *   mais caro vezes o multiplicador do tamanho, e cada metade e um sabor
 *   diferente ("Cada metade deve ser escolhida uma unica vez").
 *
 * O preco e o MESMO calculo de `getSelectedModifiersTotal` (reusado, nunca
 * copiado): o que a montagem mostra e o que a sacola soma.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
import type { ModifierGroup, Product } from "../../../lib/api";
import { getSelectedModifiersTotal } from "../../../components/modifiers/modifiers.utils";
import { explicitBuilderGroupsReady } from "../../../components/modifiers/product-builder-groups";
import type { Choice } from "./draft";

export const MAX_PER_OPTION = 10;

/** escolhas por grupo: grupo -> opcao -> quantidade */
export type Picks = Record<string, Record<string, number>>;

export type PizzaState = {
  sizeGroupId: string | null;
  halvesGroupId: string;
  half: "inteira" | "meio";
  /** Sabor de cada metade (na inteira, so o primeiro vale). */
  flavors: [string | null, string | null];
  /** Metade que o proximo toque preenche; `null` = as duas cheias. */
  active: 0 | 1 | null;
};

export type GroupStyle = "radio" | "toggle" | "stepper";

export const groupMin = (group: ModifierGroup) =>
  group.isRequired ? Math.max(1, group.minSelected) : group.minSelected;

export const groupMax = (group: ModifierGroup) =>
  group.maxSelected > 0 ? group.maxSelected : Number.MAX_SAFE_INTEGER;

export const activeOptions = (group: ModifierGroup) =>
  group.modifiers.filter((option) => option.isActive);

/**
 * Como o grupo se escolhe: uma opcao so (radio), varias de uma vez cada
 * (toggle: "Tirar do lanche", "1 ou 2 sabores"), ou com quantidade por opcao
 * (stepper: "Adicionais", quando somar a mesma opcao faz sentido e custa).
 */
export function groupStyle(group: ModifierGroup): GroupStyle {
  if (groupMax(group) === 1) return "radio";
  if (group.pricingMode === "MAX_OF_SELECTED") return "toggle";
  const priced = activeOptions(group).some((option) => option.priceCents > 0);
  return priced ? "stepper" : "toggle";
}

/** Grupos ativos, obrigatorios primeiro (a ordem em que o servidor pede). */
export function builderGroups(product: Product | null | undefined): ModifierGroup[] {
  return (product?.modifierGroups ?? [])
    .map((link) => link.modifierGroup)
    .filter((group): group is ModifierGroup => Boolean(group && group.isActive))
    .map((group, index) => ({ group, index }))
    .sort(
      (left, right) =>
        Number(groupMin(right.group) > 0) - Number(groupMin(left.group) > 0) ||
        left.index - right.index,
    )
    .map(({ group }) => group);
}

/** Pizza de verdade: montador explicito pronto (HALVES + SIZE validos). */
export function pizzaGroups(product: Product | null | undefined) {
  if (!product || product.builderKind !== "HALF_AND_HALF") return null;
  const groups = builderGroups(product);
  if (!explicitBuilderGroupsReady(groups)) return null;
  const halves = groups.find((group) => group.builderRole === "HALVES");
  if (!halves) return null;
  const size = groups.find((group) => group.builderRole === "SIZE") ?? null;
  const others = groups.filter((group) => group !== halves && group !== size);
  return { halves, size, others };
}

export const countIn = (picks: Picks, groupId: string) =>
  Object.values(picks[groupId] ?? {}).reduce((sum, qty) => sum + qty, 0);

export type PickResult = { picks: Picks; hint: "max" | null };

/** Um toque numa opcao (`delta` -1 tira uma unidade no stepper). */
export function pickOption(
  picks: Picks,
  group: ModifierGroup,
  optionId: string,
  delta = 1,
): PickResult {
  const style = groupStyle(group);
  const current = { ...(picks[group.id] ?? {}) };
  const count = countIn(picks, group.id);
  const max = groupMax(group);
  if (style === "radio") {
    if (current[optionId] && groupMin(group) === 0) {
      delete current[optionId];
      return { picks: { ...picks, [group.id]: current }, hint: null };
    }
    return { picks: { ...picks, [group.id]: { [optionId]: 1 } }, hint: null };
  }
  if (style === "toggle") {
    if (current[optionId]) {
      delete current[optionId];
      return { picks: { ...picks, [group.id]: current }, hint: null };
    }
    if (count >= max) return { picks, hint: "max" };
    current[optionId] = 1;
    return { picks: { ...picks, [group.id]: current }, hint: null };
  }
  const now = current[optionId] ?? 0;
  if (delta > 0) {
    if (count >= max || now >= MAX_PER_OPTION) return { picks, hint: "max" };
    current[optionId] = now + 1;
  } else if (now <= 1) {
    delete current[optionId];
  } else {
    current[optionId] = now - 1;
  }
  return { picks: { ...picks, [group.id]: current }, hint: null };
}

/**
 * Pizza nova: abre no tamanho-base da casa (multiplicador 1,0, o "Grande" do
 * cardapio; sem ele, o maior), como o prototipo aprovado. O operador troca
 * num toque e o preco acompanha.
 */
export function newPizza(
  pizza: NonNullable<ReturnType<typeof pizzaGroups>>,
  flavorId?: string | null,
): { state: PizzaState; sizeId: string | null } {
  const sizes = pizza.size ? activeOptions(pizza.size) : [];
  const base =
    sizes.find((option) => (option.priceMultiplierBps ?? 10000) === 10000) ??
    sizes[sizes.length - 1] ??
    null;
  return {
    sizeId: base?.id ?? null,
    state: {
      sizeGroupId: pizza.size?.id ?? null,
      halvesGroupId: pizza.halves.id,
      half: "inteira",
      flavors: [flavorId ?? null, null],
      active: 0,
    },
  };
}

export type FlavorHint = "same" | "max2" | "paused" | null;

/** Um toque num sabor, com a regra das metades. */
export function pickFlavor(
  state: PizzaState,
  flavor: { id: string; isActive: boolean },
): { state: PizzaState; hint: FlavorHint } {
  if (!flavor.isActive) return { state, hint: "paused" };
  if (state.half === "inteira") {
    return { state: { ...state, flavors: [flavor.id, null], active: 0 }, hint: null };
  }
  if (state.active === null) {
    return { state, hint: state.flavors.includes(flavor.id) ? null : "max2" };
  }
  const other = state.flavors[state.active === 0 ? 1 : 0];
  if (other === flavor.id) return { state, hint: "same" };
  const flavors: [string | null, string | null] = [...state.flavors] as [
    string | null,
    string | null,
  ];
  flavors[state.active] = flavor.id;
  const nextEmpty = flavors[0] === null ? 0 : flavors[1] === null ? 1 : null;
  return { state: { ...state, flavors, active: nextEmpty }, hint: null };
}

export function setHalf(state: PizzaState, half: PizzaState["half"]): PizzaState {
  if (half === "inteira") return { ...state, half, active: 0 };
  const active = state.flavors[0] === null ? 0 : state.flavors[1] === null ? 1 : null;
  return { ...state, half, active };
}

/** As escolhas que vao para o servidor, ordenadas (a ordem nao e identidade). */
export function choicesOf(
  picks: Picks,
  pizza: PizzaState | null,
  sizeId: string | null,
): Choice[] {
  const out: Choice[] = [];
  for (const [groupId, options] of Object.entries(picks)) {
    if (pizza && (groupId === pizza.halvesGroupId || groupId === pizza.sizeGroupId)) continue;
    for (const [modifierId, quantity] of Object.entries(options)) {
      if (quantity > 0) out.push({ modifierId, quantity });
    }
  }
  if (pizza) {
    if (sizeId) out.push({ modifierId: sizeId, quantity: 1 });
    const used = pizza.half === "meio" ? pizza.flavors : [pizza.flavors[0]];
    for (const flavor of used) if (flavor) out.push({ modifierId: flavor, quantity: 1 });
  }
  return out.sort((left, right) => left.modifierId.localeCompare(right.modifierId));
}

export type BuildMissing =
  | { kind: "size" }
  | { kind: "flavor"; half: 0 | 1 | null }
  | { kind: "group"; group: ModifierGroup };

/** O que falta para adicionar (o primeiro, na ordem da tela). */
export function buildMissing(
  groups: readonly ModifierGroup[],
  picks: Picks,
  pizza: PizzaState | null,
  sizeId: string | null,
): BuildMissing | null {
  if (pizza) {
    if (pizza.sizeGroupId && !sizeId) return { kind: "size" };
    if (!pizza.flavors[0]) return { kind: "flavor", half: pizza.half === "meio" ? 0 : null };
    if (pizza.half === "meio" && !pizza.flavors[1]) return { kind: "flavor", half: 1 };
  }
  for (const group of groups) {
    if (pizza && (group.id === pizza.halvesGroupId || group.id === pizza.sizeGroupId)) continue;
    if (countIn(picks, group.id) < groupMin(group)) return { kind: "group", group };
  }
  return null;
}

/** Grupo obrigatorio sem nenhuma opcao ativa: o servidor recusa sempre. */
export function blockedGroups(groups: readonly ModifierGroup[]) {
  return groups.filter((group) => groupMin(group) > 0 && activeOptions(group).length === 0);
}

/** Preco unitario do item montado (o mesmo calculo do servidor). */
export function unitPrice(
  product: Pick<Product, "priceCents" | "builderKind">,
  groups: readonly ModifierGroup[],
  choices: readonly Choice[],
) {
  // O tipo do montador decide se o tamanho escala o sabor, como no servidor.
  return product.priceCents + getSelectedModifiersTotal([...groups], [...choices], product.builderKind);
}

/**
 * O menor preco possivel da pizza (o "a partir de" da montagem e o valor do
 * ladrilho): o sabor mais barato no tamanho mais barato, pelo mesmo calculo.
 */
export function minPizzaPrice(
  detail: Product,
  groups: ModifierGroup[],
  pizza: NonNullable<ReturnType<typeof pizzaGroups>>,
) {
  const flavors = activeOptions(pizza.halves);
  const sizes = pizza.size ? activeOptions(pizza.size) : [];
  let best = Number.MAX_SAFE_INTEGER;
  for (const flavor of flavors) {
    for (const size of sizes.length ? sizes : [null]) {
      const choices = [{ modifierId: flavor.id, quantity: 1 }, ...(size ? [{ modifierId: size.id, quantity: 1 }] : [])];
      best = Math.min(best, unitPrice(detail, groups, choices));
    }
  }
  return best === Number.MAX_SAFE_INTEGER ? detail.priceCents : best;
}

/**
 * A frase da linha ("Grande · 1/2 Calabresa · 1/2 Portuguesa · Catupiry").
 * Os rotulos vem da tela (idioma), a ordem vem daqui.
 */
export function describeChoices(
  groups: readonly ModifierGroup[],
  choices: readonly Choice[],
  pizza: PizzaState | null,
  labels: { half: string; whole: string },
): string {
  const names = new Map<string, string>();
  for (const group of groups) for (const option of group.modifiers) names.set(option.id, option.name);
  const parts: string[] = [];
  if (pizza) {
    const size = choices.find((choice) =>
      groups.find((group) => group.id === pizza.sizeGroupId)?.modifiers.some((o) => o.id === choice.modifierId),
    );
    if (size) parts.push(names.get(size.modifierId) ?? "");
    if (pizza.half === "meio") {
      for (const flavor of pizza.flavors) if (flavor) parts.push(`${labels.half} ${names.get(flavor) ?? ""}`);
    } else if (pizza.flavors[0]) {
      parts.push(`${labels.whole} ${names.get(pizza.flavors[0]) ?? ""}`);
    }
  }
  for (const group of groups) {
    if (pizza && (group.id === pizza.halvesGroupId || group.id === pizza.sizeGroupId)) continue;
    for (const option of group.modifiers) {
      const choice = choices.find((item) => item.modifierId === option.id);
      if (choice && choice.quantity > 0) {
        parts.push(choice.quantity > 1 ? `${choice.quantity}x ${option.name}` : option.name);
      }
    }
  }
  return parts.filter(Boolean).join(" · ");
}

/** Uma pagina: do bloco `[0]` (incluso) ao `[1]` (fora). */
export type PageRange = [number, number];

/**
 * Paginas pela altura medida (nunca rolagem). Os blocos de `heights` entram
 * em ordem enquanto cabem em `room.height`, com `room.gap` entre eles. Quando
 * tudo nao cabe numa pagina, o paginador (`room.pager`, ja com o espaco ate
 * ele) sai da altura de todas, e da 2a pagina em diante `room.later` tambem
 * (a linha do que ja foi escolhido). A conta so depende das alturas e da
 * caixa inteira, nunca da pagina aberta: trocar de pagina nao refaz a divisao
 * (R2). Um bloco maior que a pagina fica sozinho nela.
 */
export function pagesByHeight(
  heights: readonly number[],
  room: { height: number; gap: number; pager?: number; later?: number },
): PageRange[] {
  const fit = (first: number, rest: number) => {
    const pages: PageRange[] = [];
    let start = 0;
    let used = 0;
    heights.forEach((height, index) => {
      const limit = pages.length ? rest : first;
      if (index > start && used + room.gap + height > limit + 0.5) {
        pages.push([start, index]);
        start = index;
        used = height;
      } else {
        used += (index > start ? room.gap : 0) + height;
      }
    });
    pages.push([start, heights.length]);
    return pages;
  };
  const later = room.later ?? 0;
  const one = fit(room.height, room.height - later);
  if (one.length < 2 || !room.pager) return one;
  return fit(room.height - room.pager, room.height - room.pager - later);
}

/** A pagina que tem o bloco `index` (-1 fora de todas). */
export const pageWith = (pages: readonly PageRange[], index: number) =>
  pages.findIndex(([from, to]) => index >= from && index < to);

/**
 * A divisao mudou (a caixa mudou de tamanho com o operador no meio): a pagina
 * aberta continua mostrando o bloco que estava no topo dela.
 */
export function keepTop(before: readonly PageRange[], page: number, after: readonly PageRange[]): number {
  const open = before[Math.max(0, Math.min(page, before.length - 1))];
  const at = open ? pageWith(after, open[0]) : -1;
  return at >= 0 ? at : Math.max(0, Math.min(page, after.length - 1));
}

/** Reabrir uma linha na montagem: escolhas de volta para os grupos. */
export function picksFromChoices(
  groups: readonly ModifierGroup[],
  choices: readonly Choice[],
): Picks {
  const picks: Picks = {};
  for (const group of groups) {
    for (const option of group.modifiers) {
      const choice = choices.find((item) => item.modifierId === option.id);
      if (choice) {
        picks[group.id] = { ...(picks[group.id] ?? {}), [option.id]: choice.quantity };
      }
    }
  }
  return picks;
}

export function pizzaFromChoices(
  pizza: NonNullable<ReturnType<typeof pizzaGroups>>,
  choices: readonly Choice[],
): { state: PizzaState; sizeId: string | null } {
  const flavorIds = choices
    .map((choice) => choice.modifierId)
    .filter((id) => pizza.halves.modifiers.some((option) => option.id === id));
  const sizeId =
    choices.find((choice) => pizza.size?.modifiers.some((option) => option.id === choice.modifierId))
      ?.modifierId ?? null;
  const half = flavorIds.length > 1 ? "meio" : "inteira";
  return {
    sizeId,
    state: {
      sizeGroupId: pizza.size?.id ?? null,
      halvesGroupId: pizza.halves.id,
      half,
      flavors: [flavorIds[0] ?? null, flavorIds[1] ?? null],
      active: half === "meio" ? null : 0,
    },
  };
}
