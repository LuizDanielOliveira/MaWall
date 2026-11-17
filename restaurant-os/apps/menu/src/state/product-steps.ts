import { MAX_PUBLIC_ORDER_CENTS, checkedMultiplyCents } from '@restaurant-os/money-core';
import type { MenuItem, ModifierGroup, ModifierOption } from '../api';
import { configuredUnitCents, groupStates, type GroupState, type Selection } from './modifiers.ts';

/**
 * O CONFIGURADOR POR ETAPAS (Loja pública 2.0, 17/11/2026).
 *
 * Combo e promoção chegam do cadastro como uma pilha de grupos: "Escolha as
 * Duas Metades da Primeira Pizza", "Deseja Adicionar Borda · Combo Casal…",
 * "Escolha o Refrigerante:". A tela antiga mostrava os quatro ou cinco grupos
 * em fila, com o nome cru — sufixo interno, dois-pontos, minúscula — e o
 * cliente rolava 40 sabores duas vezes para achar a borda lá embaixo.
 *
 * Aqui os grupos viram ETAPAS legíveis ("1ª pizza", "2ª pizza",
 * "Refrigerante"), a borda anda junto da pizza que ela recheia, e a tela
 * sabe sozinha qual é a próxima etapa que falta. Puro de propósito, como
 * `modifiers.ts`: a regra de "o que vem agora" é a que mais quebra calada
 * quando mora dentro de JSX.
 *
 * Nada aqui muda o ITEM que vai à sacola: as escolhas continuam sendo o mesmo
 * `Selection` (id → quantidade) que `toChoices` converte, como sempre.
 */

/** Como a etapa se desenha. */
export type StepKind = 'halves' | 'pizza1' | 'drink' | 'options';
/** Como cada grupo é lido antes de virar etapa. */
export type GroupKind = StepKind | 'crust';

export type ProductStep = {
  kind: StepKind;
  /** Rótulo curto do trilho: "1ª pizza", "Refrigerante", "Ponto da carne". */
  title: string;
  /** O grupo que a etapa escolhe. */
  main: ModifierGroup;
  /** Grupos que andam junto (a borda da pizza anterior). */
  extra: ModifierGroup[];
};

/** O texto da etapa. Mora aqui (e não espalhado no JSX) para ser testado. */
export const ps = {
  pizzaN: (n: number) => `${n}ª pizza`,
  pizzaLarge: 'Pizza grande', pizzaSmall: 'Pizza broto', pizza: 'Pizza',
  sweetSmall: 'Broto doce', sweet: 'Pizza doce',
  soda: 'Refrigerante', drink: 'Bebida', crust: 'Borda',
  crustOf: (title: string) => `Borda da ${title.toLowerCase()}`,
  choose: 'Escolher', optional: 'Opcional', required: 'Obrigatório', ready: 'Pronto',
  halvesTitle: (title: string) => `Sabores da ${title.toLowerCase()}`,
  halvesHint: (n: number, included: boolean) => included ? `Inteira ou meio a meio. ${n} sabores inclusos no preço.` : 'Inteira ou meio a meio.',
  flavorTitle: 'Escolha o sabor',
  flavorHint: (n: number, included: boolean) => included ? `${n} sabores inclusos.` : `${n} sabores.`,
  drinkTitle: (soda: boolean, required: boolean) => soda ? (required ? 'Qual refrigerante?' : 'Quer um refrigerante?') : (required ? 'Qual bebida?' : 'Quer uma bebida?'),
  drinkHint: (included: boolean) => included ? 'Já incluso no preço.' : 'Toque para escolher.',
  crustHint: (none: string) => `Vem “${none}”. Toque para rechear.`,
  included: 'Incluso', free: 'Grátis', soldOut: 'Esgotado hoje',
  first: '1ª metade', second: '2ª metade', chosen: 'Escolhido',
  next: (title: string) => `Próximo: ${title}`,
  add: 'Adicionar à sacola', update: 'Atualizar',
  waitHalves: 'Escolha 1 ou 2 sabores', waitDrink: 'Escolha a bebida', waitOption: 'Escolha uma opção',
  allSet: 'Tudo certo. Toque numa etapa para mudar.',
  halvesFree: 'Meio a meio sem custo extra: os sabores estão no combo.',
  save: (value: string) => `Economize ${value}`, wasSr: 'Preço de antes: ',
  off: (percent: number) => `${percent}% OFF`,
  stepsLabel: 'Etapas do pedido',
} as const;

/* ── Nomes ─────────────────────────────────────────────────────────────── */

const capital = (text: string) => text ? text.charAt(0).toLocaleUpperCase('pt-BR') + text.slice(1) : text;

/**
 * O nome do grupo como o cliente lê: sem o sufixo interno (" · Combo Casal…",
 * que o cadastro usa para distinguir grupos iguais de produtos diferentes),
 * sem dois-pontos ou ponto no fim, com maiúscula.
 */
export function cleanGroupName(name: string): string {
  const base = name.replace(/\s+·\s+.*$/u, '').replace(/\s+/g, ' ').trim().replace(/\s*[:.]+\s*$/u, '');
  return capital(base);
}

/**
 * Erros de digitação do cadastro que a vitrine não repete. São os do
 * cardápio real (Dom Vitório) que o protótipo aprovado já corrigia; o
 * cadastro não muda.
 */
function tidy(name: string): string {
  return name.replace(/\s+/g, ' ').trim()
    .replace(/^([Bb]orda)(?=[A-ZÀ-Ú])/u, '$1 ')
    .replace(/Catupiru\b/giu, 'Catupiry')
    .replace(/Guárana/gu, 'Guaraná');
}

/** "sem borda", "Sem Borda", "sem bebida": a opção de não querer. */
export function isNoneOption(option: Pick<ModifierOption, 'name' | 'priceCents'>): boolean {
  return option.priceCents === 0 && /^sem\s/iu.test(option.name.trim());
}

/**
 * O nome da opção limpo DENTRO da etapa: o que o grupo já diz não se repete.
 * "Pizza Broto Doce de Leite" na etapa do broto → "Doce de Leite";
 * "Borda de Catupiry" na borda → "Catupiry"; "sem borda" → "Sem borda".
 */
export function cleanOptionName(name: string, kind?: GroupKind): string {
  const text = tidy(name);
  if (/^sem\s/iu.test(text)) return capital(text.toLocaleLowerCase('pt-BR'));
  let out = text.replace(/^pizza\s+(?:broto|grande|m[ée]dia|pequena|gigante)\s+/iu, '');
  if (kind === 'crust') out = out.replace(/^borda\s+(?:de\s+)?/iu, '');
  return capital(out || text);
}

/** Nome do produto sem o preço colado no fim ("… por R$69,90"). */
export function productDisplayName(name: string): string {
  const out = name.replace(/\s+por\s+(?:R\$\s?)?[\d.,]+\s*$/iu, '').replace(/(\d)Pizza/gu, '$1 Pizza').trim();
  return out || name;
}

const WAS = /De R\$\s?([\d.]+,\d{2}|[\d.]+)/iu;

/** Lê "De R$ 86,80" da descrição (reserva enquanto o cadastro não tem o campo). */
function centsOf(text: string): number | null {
  const normalized = text.includes(',') ? text.replace(/\./g, '').replace(',', '.') : text;
  const value = Math.round(Number.parseFloat(normalized) * 100);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** A descrição sem a frase "De R$ X por R$ Y" (o preço já está ao lado). */
export function productDisplayDescription(description: string | null | undefined): string {
  if (!description) return '';
  return description.replace(/\s*De R\$[\s\S]*$/iu, '').trim();
}

export type PriceOffer = { wasCents: number; saveCents: number; percent: number };

/**
 * O "preço de antes". O campo do cadastro (`compareAtCents`) manda; enquanto
 * ele não existir, vale o "De R$ X" da descrição. Só vale quando é MAIOR que o
 * preço de hoje — um "de" igual ou menor seria uma promoção de mentira.
 */
export function priceOffer(item: Pick<MenuItem, 'priceCents' | 'description'> & { compareAtCents?: number | null }): PriceOffer | null {
  const declared = typeof item.compareAtCents === 'number' && Number.isSafeInteger(item.compareAtCents) ? item.compareAtCents : null;
  const match = item.description?.match(WAS);
  const was = declared ?? (match ? centsOf(match[1]) : null);
  if (!was || item.priceCents <= 0 || was <= item.priceCents) return null;
  return { wasCents: was, saveCents: was - item.priceCents, percent: Math.round((1 - item.priceCents / was) * 100) };
}

/* ── Classificar e montar etapas ───────────────────────────────────────── */

export function groupKind(group: ModifierGroup): GroupKind {
  const name = group.name.toLocaleLowerCase('pt-BR');
  const withPhoto = group.options.filter((option) => option.imageUrl).length;
  if (/borda/u.test(name)) return 'crust';
  if (group.maxSelected >= 2 && (/metade/u.test(name) || group.builderRole === 'HALVES')) return 'halves';
  if (/refri|bebida|coca|turbinar/u.test(name)) return 'drink';
  if (group.options.length > 0 && withPhoto >= group.options.length / 2 && /broto|sabor|pizza/u.test(name)) {
    return group.maxSelected >= 2 ? 'halves' : 'pizza1';
  }
  return 'options';
}

function pizzaTitle(group: ModifierGroup): string {
  const name = group.name.toLocaleLowerCase('pt-BR');
  const small = /broto/u.test(name);
  if (/doce/u.test(name)) return small ? ps.sweetSmall : ps.sweet;
  return small ? ps.pizzaSmall : ps.pizza;
}

export function buildSteps(item: Pick<MenuItem, 'modifierGroups'>): ProductStep[] {
  const steps: ProductStep[] = [];
  let pizzas = 0;
  for (const group of item.modifierGroups) {
    const kind = groupKind(group);
    if (kind === 'crust') {
      const last = steps[steps.length - 1];
      // A borda vai junto da pizza ANTERIOR, se ela ainda não tem borda.
      if (last && (last.kind === 'halves' || last.kind === 'pizza1') && !last.extra.length) { last.extra.push(group); continue; }
      steps.push({ kind: 'options', title: ps.crust, main: group, extra: [] });
      continue;
    }
    if (kind === 'halves') { pizzas += 1; steps.push({ kind, title: ps.pizzaN(pizzas), main: group, extra: [] }); continue; }
    if (kind === 'pizza1') { steps.push({ kind, title: pizzaTitle(group), main: group, extra: [] }); continue; }
    if (kind === 'drink') {
      steps.push({ kind, title: /refri|coca|turbinar/iu.test(group.name) ? ps.soda : ps.drink, main: group, extra: [] });
      continue;
    }
    steps.push({ kind, title: cleanGroupName(group.name), main: group, extra: [] });
  }
  if (pizzas === 1) {
    const only = steps.find((step) => step.kind === 'halves')!;
    only.title = /broto/iu.test(only.main.name) ? ps.pizzaSmall : ps.pizzaLarge;
  }
  return steps;
}

/** As opções na ordem da tela: a de "não querer" vem primeiro. */
export function orderedOptions(group: ModifierGroup): ModifierOption[] {
  const none = group.options.filter(isNoneOption);
  return none.length ? [...none, ...group.options.filter((option) => !isNoneOption(option))] : group.options;
}

/**
 * Seleção inicial: o rascunho (edição) e, em grupo OBRIGATÓRIO ainda vazio, a
 * opção "Sem borda"/"Sem bebida" de R$ 0 já marcada. Grupo opcional não ganha
 * escolha que o cliente não fez: vazio lá já é "sem".
 */
export function initialSelection(item: Pick<MenuItem, 'modifierGroups'>, draft: Selection): Selection {
  const selection: Selection = { ...draft };
  for (const group of item.modifierGroups) {
    const required = group.required || group.minSelected > 0;
    if (!required || group.options.some((option) => (selection[option.id] ?? 0) > 0)) continue;
    const none = group.options.find((option) => option.available && isNoneOption(option));
    if (none) selection[none.id] = 1;
  }
  return selection;
}

/** Ids escolhidos do grupo, na ordem em que entraram (1ª metade primeiro). */
export function chosenIds(selection: Selection, group: ModifierGroup): string[] {
  const ids = new Set(group.options.map((option) => option.id));
  return Object.keys(selection).filter((id) => ids.has(id) && (selection[id] ?? 0) > 0);
}

/**
 * Um toque numa opção.
 *  - escolha única troca; tocar de novo desmarca só se o grupo é opcional;
 *  - metades: com as duas escolhidas, a terceira substitui a 2ª metade;
 *  - outras múltiplas: cheio, só desmarca (como a tela antiga).
 */
export function pickOption(selection: Selection, group: ModifierGroup, optionId: string, replaceWhenFull = false): Selection {
  const option = group.options.find((candidate) => candidate.id === optionId);
  if (!option) return selection;
  const selected = (selection[optionId] ?? 0) > 0;
  const required = group.required || group.minSelected > 0;
  const next = { ...selection };
  if (group.maxSelected === 1) {
    if (selected) { if (!required) delete next[optionId]; return next; }
    if (!option.available) return selection;
    for (const candidate of group.options) delete next[candidate.id];
    next[optionId] = 1;
    return next;
  }
  if (selected) { delete next[optionId]; return next; }
  if (!option.available) return selection;
  const chosen = chosenIds(selection, group);
  if (group.maxSelected > 0 && chosen.length >= group.maxSelected) {
    if (!replaceWhenFull) return selection;
    delete next[chosen[chosen.length - 1]];
  }
  next[optionId] = 1;
  return next;
}

/* ── Estado das etapas ─────────────────────────────────────────────────── */

function stateOf(states: readonly GroupState[], group: ModifierGroup): GroupState | undefined {
  return states.find((state) => state.group.id === group.id);
}

/** Pronta: todo grupo da etapa satisfeito (opcional vazio conta como pronto). */
export function stepComplete(step: ProductStep, states: readonly GroupState[]): boolean {
  return [step.main, ...step.extra].every((group) => stateOf(states, group)?.satisfied ?? true);
}

/**
 * Cheia: não há mais o que escolher no grupo principal (escolha única feita,
 * as duas metades, o teto da múltipla) e os extras estão prontos. É o gatilho
 * de avançar sozinho — com uma metade só a etapa está PRONTA (inteira), mas
 * não cheia: o cliente pode querer a 2ª.
 */
export function stepFull(step: ProductStep, states: readonly GroupState[]): boolean {
  const main = stateOf(states, step.main);
  if (!main) return true;
  const cap = step.main.maxSelected === 1 ? 1 : step.kind === 'halves' ? Math.min(2, step.main.maxSelected) : step.main.maxSelected;
  const full = cap > 0 ? main.chosen >= cap && main.satisfied : false;
  return full && step.extra.every((group) => stateOf(states, group)?.satisfied ?? true);
}

/** A etapa por onde começar: a primeira que não está pronta (edição: a 1ª). */
export function initialStepIndex(steps: readonly ProductStep[], states: readonly GroupState[]): number {
  const index = steps.findIndex((step) => !stepComplete(step, states));
  return index < 0 ? 0 : index;
}

/** A próxima etapa incompleta depois de `from`, dando a volta; -1 se não há. */
export function nextIncompleteStep(steps: readonly ProductStep[], states: readonly GroupState[], from: number): number {
  for (let offset = 1; offset < steps.length; offset += 1) {
    const index = (from + offset) % steps.length;
    if (!stepComplete(steps[index], states)) return index;
  }
  return -1;
}

/** Depois de um toque: para onde ir sozinho (-1 = ficar). */
export function autoAdvanceTarget(steps: readonly ProductStep[], before: readonly GroupState[], after: readonly GroupState[], current: number): number {
  const step = steps[current];
  if (!step || stepFull(step, before) || !stepFull(step, after)) return -1;
  const next = nextIncompleteStep(steps, after, current);
  return next === current ? -1 : next;
}

/** O que o trilho escreve embaixo do nome da etapa. */
export function stepStatus(step: ProductStep, selection: Selection): string {
  const names = chosenIds(selection, step.main).map((id) => step.main.options.find((option) => option.id === id)!.name)
    .map((name) => cleanOptionName(name, step.kind === 'options' && /borda/iu.test(step.main.name) ? 'crust' : step.kind));
  if (names.length) return names.join(' + ');
  return step.main.required || step.main.minSelected > 0 ? ps.choose : ps.optional;
}

export type StepCta =
  | { kind: 'add'; label: string }
  | { kind: 'next'; label: string; target: number }
  | { kind: 'wait'; label: string };

/** O botão do rodapé, sempre numa linha: adicionar, ir à próxima ou esperar. */
export function stepCta(steps: readonly ProductStep[], states: readonly GroupState[], current: number, editing: boolean): StepCta {
  if (states.every((state) => state.satisfied)) return { kind: 'add', label: editing ? ps.update : ps.add };
  const step = steps[current];
  const next = nextIncompleteStep(steps, states, current);
  if (step && stepComplete(step, states) && next >= 0) return { kind: 'next', label: ps.next(steps[next].title), target: next };
  if (!step) return { kind: 'wait', label: ps.waitOption };
  return { kind: 'wait', label: step.kind === 'halves' ? ps.waitHalves : step.kind === 'drink' ? ps.waitDrink : ps.waitOption };
}

/* ── Preço ─────────────────────────────────────────────────────────────── */

/** O total da linha: o mesmo cálculo de `modifiers.ts`, vezes a quantidade. */
export function lineTotalCents(item: MenuItem, selection: Selection, quantity: number): number {
  return checkedMultiplyCents(configuredUnitCents(item, selection), quantity, { minCents: 0, maxCents: MAX_PUBLIC_ORDER_CENTS });
}

/** Atalho para quem só tem o item e a seleção. */
export function stepStates(item: MenuItem, selection: Selection): GroupState[] {
  return groupStates(item, selection);
}

/* ── Grade harmônica ───────────────────────────────────────────────────── */

/**
 * Regra 1 do dono: nenhuma grade deixa 1 ou 2 itens sozinhos na última
 * linha. Grade de 6 colunas; devolve quantas colunas cada item ocupa.
 *  - 3 por linha (etiquetas): resto 2 → os dois últimos meia linha cada;
 *    resto 1 → as duas últimas linhas viram 2 + 2.
 *  - 2 por linha (cartões): ímpar → a última linha vira 3 de 2 colunas.
 */
export function harmonySpans(count: number, perRow: 2 | 3): number[] {
  if (count <= 0) return [];
  if (count === 1) return [6];
  if (perRow === 2) {
    const spans = Array<number>(count).fill(3);
    if (count % 2 === 1 && count >= 3) spans[count - 1] = spans[count - 2] = spans[count - 3] = 2;
    return spans;
  }
  const spans = Array<number>(count).fill(2);
  const rest = count % 3;
  if (rest === 2) spans[count - 1] = spans[count - 2] = 3;
  else if (rest === 1) for (let k = 1; k <= Math.min(4, count); k += 1) spans[count - k] = 3;
  return spans;
}
