import type { Prisma } from '@prisma/client';

/**
 * A CARGA E O LIMITE, PUROS (Entregas V3 8.4, reaproveitados no 8.7).
 *
 * Duas perguntas que o retrato da Sinapse e a aplicacao do plano precisam
 * responder com a MESMA conta, ou o plano aprovado seria recusado (ou aceito)
 * por uma regra diferente da que o montou:
 *
 *  - quanto uma parada ocupa no bau, em "itens (aprox.)": a soma das
 *    quantidades dos itens do pedido; sem itens, as quantidades do JSON da
 *    entrega; sem nada, 1. Nao e volume nem peso;
 *  - quanto um entregador leva: o cadastro dele vence o padrao da filial, que
 *    vence o do sistema, com a fonte de cada numero.
 *
 * Sem Prisma e sem relogio: quem chama le as linhas (com tenant e filial
 * literais) e passa os numeros.
 */

export type CapacitySource = 'COURIER' | 'BRANCH' | 'SYSTEM';

export interface CapacityDefaults {
  defaultCapacityUnits: number;
  defaultMaxStops: number;
  defaultsSource: 'BRANCH' | 'SYSTEM';
}

export interface EffectiveCapacity {
  capacityUnits: number;
  maxStops: number;
  capacitySource: CapacitySource;
  maxStopsSource: CapacitySource;
}

/** Soma das quantidades (`qty`) do JSON de itens da entrega; `null` sem nenhuma. */
export function unitsFromItemsJson(
  items: Prisma.JsonValue | null,
): number | null {
  if (!Array.isArray(items)) return null;
  let total = 0;
  let counted = 0;
  for (const entry of items) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const qty = (entry as { qty?: unknown }).qty;
    if (typeof qty === 'number' && Number.isFinite(qty) && qty > 0) {
      total += qty;
      counted += 1;
    }
  }
  return counted > 0 ? total : null;
}

/** Ocupacao da parada em itens (aprox.): pedido, senao JSON da entrega, senao 1. */
export function stopUnits(
  orderItemQuantities: readonly number[],
  itemsJson: Prisma.JsonValue | null,
): number {
  const fromOrder = orderItemQuantities.reduce(
    (sum, quantity) => sum + Math.max(0, quantity),
    0,
  );
  return fromOrder > 0 ? fromOrder : (unitsFromItemsJson(itemsJson) ?? 1);
}

/** O cadastro da pessoa vence o padrao da filial, que vence o do sistema. */
export function effectiveCourierCapacity(
  courier: { capacityUnits: number | null; maxStops: number | null },
  defaults: CapacityDefaults,
): EffectiveCapacity {
  const own = (value: number | null | undefined) =>
    typeof value === 'number' && Number.isInteger(value) && value > 0
      ? value
      : null;
  const units = own(courier.capacityUnits);
  const stops = own(courier.maxStops);
  return {
    capacityUnits: units ?? defaults.defaultCapacityUnits,
    maxStops: stops ?? defaults.defaultMaxStops,
    capacitySource: units !== null ? 'COURIER' : defaults.defaultsSource,
    maxStopsSource: stops !== null ? 'COURIER' : defaults.defaultsSource,
  };
}
