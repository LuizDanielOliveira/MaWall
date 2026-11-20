import type { MenuCategory, MenuItem, ModifierGroup, ModifierOption } from '../api';
import { builderGroups } from './catalog-draft.ts';
import { configuredUnitCents, extraCents, modifierOptionCents, type Selection } from './modifiers.ts';

/*
 * A PIZZA DA LOJA PUBLICA 2.0 (17/11/2026), do lado puro.
 *
 * O prototipo aprovado (docs/mockups/loja-publica-2/prototipo-v6.src.html) e a
 * lei visual: palco com o disco, metade da vez, faixas de preco, borda no anel,
 * ficha do sabor com a frase de ingredientes. Aqui mora a REGRA de tudo isso,
 * sem React, para ser provada por `node --test`.
 *
 * O que NUNCA muda: o item que vai a sacola. A selecao montada aqui e o mesmo
 * mapa opcao -> quantidade que o montador antigo produzia (mesmos ids do mesmo
 * produto), e todo preco mostrado vem de `configuredUnitCents`, o espelho da
 * regra do servidor (`resolveModifiers`): grupo HALVES com MAX_OF_SELECTED
 * cobra a metade mais cara, ja multiplicada pelo tamanho quando ha grupo SIZE.
 */

export type Crust = 'none' | 'catupiry' | 'cheddar' | 'chocolate' | 'branco' | 'goiabada' | 'doceleite';

/** Sem acento e minusculo: "Catupiry" casa "catupiry", "Muçarela" casa "mucarela". */
export function normalizeText(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** A cor do anel do disco, lida do NOME da borda (o cadastro nao tem outro campo). */
export function crustOf(optionName: string | null | undefined): Crust {
  const name = normalizeText(optionName ?? '');
  if (!name || /^sem\b/.test(name)) return 'none';
  if (/catupiry|catupiru/.test(name)) return 'catupiry';
  if (/cheddar/.test(name)) return 'cheddar';
  if (/chocolate branco/.test(name)) return 'branco';
  if (/chocolate/.test(name)) return 'chocolate';
  if (/goiabada/.test(name)) return 'goiabada';
  if (/doce de leite/.test(name)) return 'doceleite';
  return 'none';
}

/** "Borda de Catupiry" -> "Catupiry"; "Sem Borda" -> o texto de "sem borda" da tela. */
export function crustLabel(optionName: string, none: string): string {
  const bare = optionName.trim().replace(/^borda\s*(?:(?:de|do|da)\s+)?/i, '').trim();
  if (!bare || /^sem\b/i.test(bare)) return none;
  return bare.charAt(0).toUpperCase() + bare.slice(1);
}

const isCrustGroup = (group: ModifierGroup) => /borda/i.test(group.name);

/**
 * O FORMATO DE UMA PIZZA MONTAVEL: qual grupo e o dos sabores, quantas metades
 * cabem, e onde moram tamanho, borda e o resto. Grupo que nao e sabor, tamanho
 * nem borda vai para `rest` e continua aparecendo — nunca some uma escolha
 * obrigatoria do cadastro.
 */
export type PizzaShape = {
  item: MenuItem;
  flavors: ModifierGroup;
  halves: 1 | 2;
  size: ModifierGroup | null;
  crust: ModifierGroup | null;
  rest: ModifierGroup[];
};

/** A pizza grande montavel (`builderKind: HALF_AND_HALF`). */
export function pizzaShape(item: MenuItem): PizzaShape | null {
  const groups = builderGroups(item);
  if (!groups) return null;
  // No contrato antigo (sem builderRole) o "tamanho" e o primeiro obrigatorio
  // de escolha unica — que numa pizzaria costuma ser a BORDA. Borda e borda.
  const size = groups.size && !isCrustGroup(groups.size) ? groups.size : null;
  const others = [groups.size, groups.side, ...groups.rest].filter((group): group is ModifierGroup => Boolean(group) && group !== size);
  const crust = others.find(isCrustGroup) ?? null;
  return { item, flavors: groups.halves, halves: groups.halves.maxSelected >= 2 ? 2 : 1, size, crust, rest: others.filter((group) => group !== crust) };
}

/** A pizza de um sabor so (a broto): um grupo obrigatorio de escolha unica com os sabores. */
export function singleFlavorShape(item: MenuItem): PizzaShape | null {
  if (item.builderKind === 'HALF_AND_HALF') return pizzaShape(item);
  const candidates = item.modifierGroups.filter((group) => group.required && group.maxSelected === 1 && !isCrustGroup(group) && group.options.length >= 2);
  const flavors = candidates.find((group) => /sabor/i.test(group.name)) ?? candidates.sort((a, b) => b.options.length - a.options.length)[0];
  if (!flavors) return null;
  const others = item.modifierGroups.filter((group) => group !== flavors);
  const crust = others.find(isCrustGroup) ?? null;
  return { item, flavors, halves: 1, size: null, crust, rest: others.filter((group) => group !== crust) };
}

/**
 * "PREFIRO A BROTO": a broto e OUTRO produto, da mesma categoria, com os mesmos
 * sabores. Quem integra pode passar o produto pronto; sem isso, este e o
 * achado: nome com "broto", de um sabor so, e pelo menos metade dos sabores
 * dela existindo na grande.
 */
export function brotoSiblingOf(categories: MenuCategory[] | null | undefined, item: MenuItem): MenuItem | null {
  const shape = pizzaShape(item);
  if (!shape || !categories) return null;
  const category = categories.find((candidate) => candidate.items.some((entry) => entry.id === item.id));
  if (!category) return null;
  const names = new Set(shape.flavors.options.map((option) => normalizeText(option.name)));
  let best: { item: MenuItem; hits: number } | null = null;
  for (const candidate of category.items) {
    if (candidate.id === item.id || candidate.builderKind === 'HALF_AND_HALF' || !/broto/i.test(candidate.name)) continue;
    const other = singleFlavorShape(candidate);
    if (!other) continue;
    const hits = other.flavors.options.filter((option) => names.has(normalizeText(option.name))).length;
    if (hits * 2 >= other.flavors.options.length && hits > (best?.hits ?? 0)) best = { item: candidate, hits };
  }
  return best?.item ?? null;
}

/* ── O rascunho: metades em ordem, metade da vez e as demais escolhas ───── */

export type PizzaDraft = {
  /** Ids de opcoes do grupo de sabores, na ordem das metades. Tamanho 1 = 1 sabor. */
  halves: Array<string | null>;
  /** A metade da vez (tracejada no disco); `null` quando todas estao cheias. */
  slot: number | null;
  /** Tudo o que nao e sabor: tamanho, borda e os demais grupos. */
  extras: Selection;
};

export function firstEmpty(halves: ReadonlyArray<string | null>): number | null {
  const index = halves.findIndex((half) => !half);
  return index < 0 ? null : index;
}

export function isFull(draft: PizzaDraft): boolean {
  return draft.halves.length > 0 && draft.halves.every(Boolean);
}

/**
 * Um toque num sabor. Ja escolhido: sai, e a metade dele vira a da vez.
 * Senao entra na metade da vez (ou na primeira vazia); com tudo cheio, troca a
 * ULTIMA — a 1a metade sobrevive, como no montador de antes.
 */
export function pickFlavor(draft: PizzaDraft, optionId: string): { draft: PizzaDraft; slot: number | null } {
  const halves = [...draft.halves];
  const existing = halves.indexOf(optionId);
  if (existing >= 0) {
    halves[existing] = null;
    return { draft: { ...draft, halves, slot: existing }, slot: null };
  }
  let slot = draft.slot !== null && draft.slot < halves.length && !halves[draft.slot] ? draft.slot : firstEmpty(halves);
  if (slot === null) slot = halves.length - 1;
  halves[slot] = optionId;
  return { draft: { ...draft, halves, slot: firstEmpty(halves) }, slot };
}

export function removeHalf(draft: PizzaDraft, index: number): PizzaDraft {
  const halves = [...draft.halves];
  halves[index] = null;
  return { ...draft, halves, slot: index };
}

/** 1 sabor <-> meio a meio sem perder o sabor ja escolhido. */
export function setHalfCount(draft: PizzaDraft, count: 1 | 2): PizzaDraft {
  const chosen = draft.halves.filter((half): half is string => Boolean(half));
  const halves: Array<string | null> = count === 1 ? [chosen[0] ?? null] : [chosen[0] ?? null, chosen[1] ?? null];
  return { ...draft, halves, slot: firstEmpty(halves) };
}

/** A selecao que vai a sacola: metades na ordem, depois o resto. Mesmo formato de sempre. */
export function draftSelection(shape: PizzaShape, draft: PizzaDraft): Selection {
  const flavorIds = new Set(shape.flavors.options.map((option) => option.id));
  const selection: Selection = {};
  for (const half of draft.halves) if (half && flavorIds.has(half)) selection[half] = 1;
  for (const [id, quantity] of Object.entries(draft.extras)) if (quantity > 0 && !flavorIds.has(id)) selection[id] = quantity;
  return selection;
}

/** Reconstroi o rascunho de uma linha da sacola (edicao) ou de um rascunho anterior. */
export function draftFromSelection(shape: PizzaShape, selection: Selection): PizzaDraft {
  const flavorIds = new Set(shape.flavors.options.map((option) => option.id));
  const chosen = Object.keys(selection).filter((id) => flavorIds.has(id) && selection[id] > 0).slice(0, shape.halves);
  const extras: Selection = {};
  for (const [id, quantity] of Object.entries(selection)) if (!flavorIds.has(id) && quantity > 0) extras[id] = quantity;
  const halves: Array<string | null> = chosen.length >= 2 ? chosen : [chosen[0] ?? null];
  return { halves, slot: firstEmpty(halves), extras: presetCrust(shape, extras) };
}

/**
 * "SEM BORDA" JA VEM MARCADA quando a borda e obrigatoria e tem opcao de R$ 0:
 * o cliente nao precisa responder o que ja e o padrao. Borda opcional nao e
 * marcada sozinha — o item continua igual ao de quem nunca tocou na borda.
 */
export function freeCrustOption(group: ModifierGroup | null): ModifierOption | null {
  if (!group || !group.required || group.maxSelected !== 1) return null;
  const free = group.options.filter((option) => option.available && option.priceCents === 0);
  // Só a opção "Sem …" vem marcada; sem ela, nada: uma borda grátis qualquer
  // pré-marcada seria escolher o recheio pelo cliente.
  return free.find((option) => /^sem\b/i.test(option.name.trim())) ?? null;
}

export function presetCrust(shape: PizzaShape, extras: Selection): Selection {
  const group = shape.crust;
  const free = freeCrustOption(group);
  if (!group || !free || group.options.some((option) => (extras[option.id] ?? 0) > 0)) return extras;
  return { ...extras, [free.id]: 1 };
}

/** "Sem borda" primeiro, depois do mais barato ao mais caro. */
export function sortedCrusts(group: ModifierGroup): ModifierOption[] {
  const isNone = (option: ModifierOption) => /^sem\b/i.test(option.name.trim());
  return [...group.options].sort((a, b) => Number(isNone(b)) - Number(isNone(a)) || a.priceCents - b.priceCents);
}

/** Leva o sabor e a borda de um produto para o outro (grande <-> broto), pelo nome. */
export function transferDraft(from: PizzaShape, draft: PizzaDraft, to: PizzaShape): PizzaDraft {
  const nameOf = (shape: PizzaShape, id: string | null) => normalizeText(shape.flavors.options.find((option) => option.id === id)?.name ?? '');
  const first = draft.halves.find(Boolean) ?? null;
  const target = first ? to.flavors.options.find((option) => normalizeText(option.name) === nameOf(from, first) && option.available) : undefined;
  const halves: Array<string | null> = [target?.id ?? null];
  return { halves, slot: firstEmpty(halves), extras: carryCrust(from, draft.extras, to, {}) };
}

/**
 * A borda escolhida em `from`, levada para `to` PELO NOME (grande <-> broto
 * sao produtos diferentes, ids diferentes). Sem borda de mesmo nome em `to`
 * (ou sem escolha), volta a pre-selecao de `to`. `base` e o ponto de partida
 * do destino (ex.: a opcao de tamanho).
 */
export function carryCrust(from: PizzaShape, fromExtras: Selection, to: PizzaShape, base: Selection): Selection {
  const extras: Selection = { ...base };
  const chosenCrust = from.crust?.options.find((option) => (fromExtras[option.id] ?? 0) > 0);
  const crust = chosenCrust && to.crust ? to.crust.options.find((option) => option.available && crustOf(option.name) === crustOf(chosenCrust.name) && normalizeText(crustLabel(option.name, '')) === normalizeText(crustLabel(chosenCrust.name, ''))) : undefined;
  if (crust) extras[crust.id] = 1;
  return presetCrust(to, extras);
}

/* ── Precos: sempre pelo espelho do servidor ───────────────────────────── */

const sizeOnly = (shape: PizzaShape, extras: Selection): Selection => {
  const selection: Selection = {};
  for (const option of shape.size?.options ?? []) if ((extras[option.id] ?? 0) > 0) selection[option.id] = extras[option.id];
  return selection;
};

/** O preco da PIZZA com este sabor no tamanho escolhido — sem borda nem extras. */
export function flavorPizzaCents(shape: PizzaShape, option: ModifierOption, extras: Selection): number {
  return configuredUnitCents(shape.item, { ...sizeOnly(shape, extras), [option.id]: 1 });
}

/** A metade que define o preco; `tie` quando as duas custam o mesmo. */
export function priciestHalf(shape: PizzaShape, draft: PizzaDraft): { option: ModifierOption; other: ModifierOption | null; tie: boolean } | null {
  const selection = draftSelection(shape, draft);
  const chosen = draft.halves.flatMap((id) => shape.flavors.options.filter((option) => option.id === id));
  if (!chosen.length) return null;
  const cents = (option: ModifierOption) => modifierOptionCents(shape.item, shape.flavors, option, selection);
  const option = chosen.reduce((best, next) => (cents(next) > cents(best) ? next : best));
  const other = chosen.find((candidate) => candidate !== option) ?? null;
  return { option, other, tie: other !== null && cents(other) === cents(option) };
}

/** "Sua conta": pizza + borda + extras, somando EXATAMENTE o total do espelho. */
export function pizzaAccount(shape: PizzaShape, draft: PizzaDraft): { pizzaCents: number; crust: ModifierOption | null; crustCents: number; restCents: number; totalCents: number } {
  const selection = draftSelection(shape, draft);
  const halvesSelection: Selection = sizeOnly(shape, draft.extras);
  for (const half of draft.halves) if (half) halvesSelection[half] = 1;
  const crust = shape.crust?.options.find((option) => (selection[option.id] ?? 0) > 0) ?? null;
  const crustSelection: Selection = crust ? { [crust.id]: selection[crust.id] } : {};
  const totalCents = configuredUnitCents(shape.item, selection);
  const pizzaCents = configuredUnitCents(shape.item, halvesSelection);
  const crustCents = extraCents(shape.item, crustSelection);
  return { pizzaCents, crust, crustCents, restCents: Math.max(0, totalCents - pizzaCents - crustCents), totalCents };
}

/* ── A lista de sabores ────────────────────────────────────────────────── */

export type BandKey = 'classic' | 'house' | 'special';
export type PriceBand<T> = { key: BandKey; entries: Array<{ value: T; cents: number }>; minCents: number; maxCents: number };

/**
 * CLASSICAS / DA CASA / ESPECIAIS pelo preco: ate R$ 3 acima do mais barato,
 * ate R$ 13 acima, e o resto (o corte do prototipo). Sem orfaos: cada sabor
 * cai em exatamente uma faixa, na ordem do cardapio, e uma faixa de um sabor
 * so (um titulo para uma linha) se junta a vizinha de baixo.
 */
export function priceBands<T>(entries: ReadonlyArray<{ value: T; cents: number }>): Array<PriceBand<T>> {
  if (!entries.length) return [];
  const min = Math.min(...entries.map((entry) => entry.cents));
  const keyOf = (cents: number): BandKey => (cents <= min + 300 ? 'classic' : cents <= min + 1300 ? 'house' : 'special');
  const order: BandKey[] = ['classic', 'house', 'special'];
  let groups = order.map((key) => ({ key, entries: entries.filter((entry) => keyOf(entry.cents) === key) })).filter((band) => band.entries.length);
  while (groups.length > 1) {
    const lonely = groups.findIndex((band) => band.entries.length === 1);
    if (lonely < 0) break;
    const into = lonely > 0 ? lonely - 1 : 1;
    const merged = new Set([...groups[into].entries, ...groups[lonely].entries]);
    groups[into] = { key: groups[into].key, entries: entries.filter((entry) => merged.has(entry)) };
    groups = groups.filter((_, index) => index !== lonely);
  }
  return groups.map((band) => ({ ...band, minCents: Math.min(...band.entries.map((entry) => entry.cents)), maxCents: Math.max(...band.entries.map((entry) => entry.cents)) }));
}

/** Busca por nome E ingrediente, sem acento. */
export function matchesFlavor(option: Pick<ModifierOption, 'name' | 'description'>, query: string): boolean {
  const needle = normalizeText(query);
  return !needle || normalizeText(`${option.name} ${option.description ?? ''}`).includes(needle);
}

/** A linha curta do sabor: sem o "Molho de tomate," que todos tem nem o "oregano e azeitonas" do fim. */
export function shortIngredients(text: string | null | undefined): string {
  // "muçarela , ovo" chega assim do cardapio: o espaco antes da virgula sai aqui.
  const source = (text ?? '').replace(/\s+,/g, ',').trim();
  const short = source.replace(/^molho de tomate\s*,?\s*/i, '').replace(/[\s,]*or[eé]gano\s*(?:e\s*azeitonas?)?\.?\s*$/i, '').replace(/[\s,.]+$/, '').trim();
  return short ? short.charAt(0).toUpperCase() + short.slice(1) : source;
}

/* ── Ingredientes: uma frase, nunca cartoes ────────────────────────────── */

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * "Molho de tomate, calabresa, cebola, orégano e azeitonas." vira a lista dos
 * ingredientes. So a primeira frase conta (o resto e texto de venda), e o
 * ultimo " e " separa os dois ultimos.
 */
export function ingredientsOf(text: string | null | undefined): string[] {
  const first = (text ?? '').trim().split(/\.\s+(?=\S)/)[0].replace(/[.\s]+$/, '');
  return first.split(/\s*,\s*|\s+e\s+(?=[^,]*$)/).map((part) => part.trim()).filter(Boolean).map(capitalize);
}

/** Cada palavra com o que vem depois dela: ", " ... " e " ... "." */
export function sentenceParts(ingredients: readonly string[]): Array<{ text: string; sep: string }> {
  return ingredients.map((ingredient, index) => ({
    text: index ? ingredient.charAt(0).toLowerCase() + ingredient.slice(1) : ingredient,
    sep: index === ingredients.length - 1 ? '.' : index === ingredients.length - 2 ? ' e ' : ', ',
  }));
}

/** O que a cozinha recebe como observacao do item: "sem cebola, sem ovo". */
export function kitchenNote(ingredients: readonly string[], removed: readonly number[]): string {
  return [...new Set(removed)].filter((index) => index >= 0 && index < ingredients.length).sort((a, b) => a - b)
    .map((index) => `sem ${ingredients[index].toLowerCase()}`).join(', ');
}

/* ── A grade harmonica ─────────────────────────────────────────────────── */

/**
 * Colunas (de 6) de cada item para que a ultima linha nunca fique com 1 ou 2
 * sozinhos. `per` = itens por linha (3 ou 2). 3 por linha: resto 2 -> os dois
 * ultimos em meia linha; resto 1 -> as duas ultimas linhas viram 2+2.
 * 2 por linha: impar -> a ultima linha vira 3 de 2 colunas.
 */
export function spans(n: number, per: 2 | 3): number[] {
  if (n <= 0) return [];
  if (n === 1) return [6];
  if (per === 2) {
    const result = Array<number>(n).fill(3);
    if (n % 2 === 1) result[n - 1] = result[n - 2] = result[n - 3] = 2;
    return result;
  }
  const result = Array<number>(n).fill(2);
  if (n % 3 === 2) result[n - 1] = result[n - 2] = 3;
  else if (n % 3 === 1) for (let k = 1; k <= 4; k += 1) result[n - k] = 3;
  return result;
}

/* ── O endereco da pizza ───────────────────────────────────────────────── */

/**
 * `/montar/<produto>~<sabor>` abre o montador meio a meio com o sabor na 1a
 * metade ("Dividir com outro sabor"); a ficha usa o mesmo formato. `~` nao e
 * escapado por `encodeURIComponent` e nao aparece em id do servidor.
 */
export const PIZZA_PARAM_SEPARATOR = '~';
export function flavorParam(itemId: string, optionId: string): string {
  return `${itemId}${PIZZA_PARAM_SEPARATOR}${optionId}`;
}
/**
 * O TERCEIRO PEDACO E DO "MEIO A MEIO A DOIS" (prototipo v7, 19/11/2026):
 *
 *  - `<produto>~<sabor1>~c.<CODIGO>`: o convite. Quem abre escolhe a 2a metade e
 *    a resposta volta para quem esta pedindo (`api-half-invite.ts`);
 *  - `<produto>~<sabor1>~<sabor2>`: a pizza ja com as duas metades — o link que
 *    a pessoa convidada pode mandar de volta pelo WhatsApp, sem servidor.
 */
export const INVITE_PARAM_PREFIX = 'c.';
export function inviteParam(itemId: string, optionId: string, code: string): string {
  return `${flavorParam(itemId, optionId)}${PIZZA_PARAM_SEPARATOR}${INVITE_PARAM_PREFIX}${code}`;
}
export function halvesParam(itemId: string, firstId: string, secondId: string): string {
  return `${flavorParam(itemId, firstId)}${PIZZA_PARAM_SEPARATOR}${secondId}`;
}
export function parsePizzaParam(param: string | null | undefined): { itemId?: string; optionId?: string; secondId?: string; invite?: string } {
  if (!param) return {};
  const [itemId, optionId, third] = param.split(PIZZA_PARAM_SEPARATOR);
  const invite = third?.startsWith(INVITE_PARAM_PREFIX) ? third.slice(INVITE_PARAM_PREFIX.length) : '';
  return {
    itemId: itemId || undefined,
    optionId: optionId || undefined,
    secondId: optionId && third && !invite ? third : undefined,
    invite: optionId && /^[2-9A-HJ-NP-Z]{8}$/.test(invite) ? invite : undefined,
  };
}
