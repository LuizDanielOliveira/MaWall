import {
  MAX_PUBLIC_ORDER_CENTS,
  checkedAddCents,
  checkedMultiplyCents,
  checkedScaleCentsByBps,
} from '@restaurant-os/money-core';
import type { MenuItem, ModifierChoice, ModifierGroup, ModifierOption } from '../api';

/**
 * AS ESCOLHAS DO CLIENTE, do lado da tela.
 *
 * Espelha a regra do servidor (`resolveModifiers`) para o cliente saber o que
 * falta ANTES de tentar adicionar. O servidor continua sendo a autoridade: aqui
 * o objetivo e nao deixar a pessoa chegar ao fim para descobrir que faltou
 * escolher o ponto da carne.
 *
 * Puro de proposito — sem React. A regra de "quantos faltam" e a que mais
 * quebra em silencio quando mora dentro de JSX.
 */

/** Mapa opcao -> quantidade escolhida. */
export type Selection = Record<string, number>;

export type GroupState = {
  group: ModifierGroup;
  chosen: number;
  /** Minimo efetivo: `required` sem minimo declarado ainda vale 1. */
  min: number;
  max: number;
  satisfied: boolean;
  /** Ja bateu o teto — os checkboxes restantes ficam desabilitados. */
  full: boolean;
};

export function groupStates(
  item: MenuItem,
  selection: Selection,
): GroupState[] {
  return item.modifierGroups.map((group) => {
    const chosen = group.options.reduce(
      (total, option) => total + (selection[option.id] ?? 0),
      0,
    );
    const min = group.required ? Math.max(1, group.minSelected) : group.minSelected;
    const max = group.maxSelected;
    // The server refuses repeated quantities in MAX groups: one option is one
    // half. Counting two units must never make an invalid half look complete.
    const validMaxQuantities = group.pricingMode !== 'MAX_OF_SELECTED' ||
      group.options.every((option) => {
        const quantity = selection[option.id] ?? 0;
        return quantity === 0 || quantity === 1;
      });
    return {
      group,
      chosen,
      min,
      max,
      satisfied: validMaxQuantities && chosen >= min && (max <= 0 || chosen <= max),
      full: max > 0 && chosen >= max,
    };
  });
}

/** O primeiro grupo que impede adicionar — para levar o foco ate ele. */
export function firstInvalidGroup(states: GroupState[]): GroupState | null {
  return states.find((state) => !state.satisfied) ?? null;
}

export function allSatisfied(states: GroupState[]): boolean {
  return states.every((state) => state.satisfied);
}

/** Progresso dos OBRIGATORIOS, para a frase "1 de 2 escolhas concluidas". */
export function requiredProgress(states: GroupState[]): {
  total: number;
  done: number;
} {
  const required = states.filter((state) => state.min > 0);
  return {
    total: required.length,
    done: required.filter((state) => state.satisfied).length,
  };
}

/** The same integer scaling as the server; STANDARD/legacy groups never scale. */
export function modifierOptionCents(item: MenuItem, group: ModifierGroup, option: ModifierOption, selection: Selection): number {
  if (item.builderKind !== 'HALF_AND_HALF' || group.builderRole !== 'HALVES') return option.priceCents;
  const size = item.modifierGroups.find(candidate => candidate.builderRole === 'SIZE');
  const chosen = size?.options.find(candidate => (selection[candidate.id] ?? 0) > 0);
  return checkedScaleCentsByBps(option.priceCents, chosen?.priceMultiplierBps ?? 10000);
}

/** Quanto os complementos somam ao preco unitario. */
export function extraCents(item: MenuItem, selection: Selection): number {
  const values: number[] = [];
  for (const group of item.modifierGroups) {
    if (group.pricingMode === 'MAX_OF_SELECTED') {
      // Match resolveModifiers: the highest selected surcharge is applied once,
      // all other selected options cost zero. Quantity validation is above;
      // previewing an old invalid draft never multiplies a half's surcharge.
      const selected = group.options.filter((option) => (selection[option.id] ?? 0) > 0);
      if (selected.length) values.push(Math.max(...selected.map((option) => modifierOptionCents(item, group, option, selection))));
      continue;
    }
    for (const option of group.options) {
      values.push(
        checkedMultiplyCents(option.priceCents, selection[option.id] ?? 0),
      );
    }
  }
  return checkedAddCents(values, {
    minCents: 0,
    maxCents: MAX_PUBLIC_ORDER_CENTS,
  });
}

export function configuredUnitCents(
  item: MenuItem,
  selection: Selection,
): number {
  return checkedAddCents([item.priceCents, extraCents(item, selection)], {
    minCents: 0,
    maxCents: MAX_PUBLIC_ORDER_CENTS,
  });
}

/**
 * Aplica um toque numa opcao.
 *
 * Grupo de escolha UNICA (max 1) troca em vez de somar: marcar "bem passado"
 * depois de "mal passado" tem que substituir, senao o cliente fica com dois
 * pontos de carne e so descobre no erro de validacao.
 */
export function toggleOption(
  selection: Selection,
  group: ModifierGroup,
  optionId: string,
  mode: 'single' | 'multi',
): Selection {
  const next = { ...selection };
  if (mode === 'single') {
    for (const option of group.options) delete next[option.id];
    if (selection[optionId]) return next; // tocar de novo desmarca
    next[optionId] = 1;
    return next;
  }
  if (next[optionId]) delete next[optionId];
  else next[optionId] = 1;
  return next;
}

/** Converte para o formato que o pedido envia. Ignora quantidade zero. */
export function toChoices(selection: Selection): ModifierChoice[] {
  return Object.entries(selection)
    .filter(([, quantity]) => quantity > 0)
    .map(([modifierId, quantity]) => ({ modifierId, quantity }));
}

/** Reconstroi a selecao a partir do que ja esta na sacola (edicao). */
export function fromChoices(choices: ModifierChoice[]): Selection {
  const selection: Selection = {};
  for (const choice of choices) selection[choice.modifierId] = choice.quantity;
  return selection;
}

/**
 * Resumo curto para a linha da sacola: "Mal passado · 2× Bacon".
 *
 * Sem isto o cliente ve dois hamburgueres identicos na sacola e nao lembra qual
 * tinha bacon — e a unica forma de descobrir seria abrir os dois.
 */
export function summarize(item: MenuItem, selection: Selection): string {
  const parts: string[] = [];
  for (const group of item.modifierGroups) {
    for (const option of group.options) {
      const quantity = selection[option.id] ?? 0;
      if (quantity <= 0) continue;
      parts.push(quantity > 1 ? `${quantity}× ${option.name}` : option.name);
    }
  }
  return parts.join(' · ');
}
