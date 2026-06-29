/**
 * Comparação PURA entre o read model (OrderStateView) e a verdade CRUD atual
 * (tabela Order + items). É a rede de segurança antes de inverter a fonte da
 * verdade: roda no diagnóstico e mostra se a projeção bate com o estado real.
 *
 * Categorização importa: o agregado Order é dono COMPLETO dos eventos de
 * contagem (item.added/item.cancelled) → divergência ali é BUG. Já o status
 * pós-envio progride via kitchen/bills SEM eventos de Order (ainda) → essa
 * divergência é um gap CONHECIDO (knownGap=true), não um bug.
 */
export interface OrderStateProjectionRow {
  orderId: string;
  status: string;
  itemCount: number;
  cancelledItems: number;
}

export interface OrderSourceRow {
  status: string;
  items: ReadonlyArray<{ status: string }>;
}

export type OrderStateDriftKind =
  | 'missing_in_source'
  | 'item_count'
  | 'cancelled_count'
  | 'status';

export interface OrderStateDrift {
  orderId: string;
  kind: OrderStateDriftKind;
  expected: string | number;
  actual: string | number;
  knownGap: boolean;
}

const CANCELLED = 'CANCELLED';
const DRAFT = 'DRAFT';
const SENT = 'SENT';

export function diffOrderState(
  view: OrderStateProjectionRow,
  source: OrderSourceRow | null,
): OrderStateDrift[] {
  if (!source) {
    return [
      {
        orderId: view.orderId,
        kind: 'missing_in_source',
        expected: 'order row',
        actual: 'null',
        knownGap: false,
      },
    ];
  }

  const drift: OrderStateDrift[] = [];

  const activeItems = source.items.filter((i) => i.status !== CANCELLED).length;
  const cancelledItems = source.items.filter(
    (i) => i.status === CANCELLED,
  ).length;

  if (activeItems !== view.itemCount) {
    drift.push({
      orderId: view.orderId,
      kind: 'item_count',
      expected: activeItems,
      actual: view.itemCount,
      knownGap: false,
    });
  }

  if (cancelledItems !== view.cancelledItems) {
    drift.push({
      orderId: view.orderId,
      kind: 'cancelled_count',
      expected: cancelledItems,
      actual: view.cancelledItems,
      knownGap: false,
    });
  }

  if (source.status !== view.status) {
    // A projeção congela o status em SENT; se a fonte avançou além de
    // DRAFT/SENT/CANCELLED, é o lifecycle downstream ainda não eventado.
    const knownGap =
      view.status === SENT &&
      source.status !== DRAFT &&
      source.status !== SENT &&
      source.status !== CANCELLED;
    drift.push({
      orderId: view.orderId,
      kind: 'status',
      expected: source.status,
      actual: view.status,
      knownGap,
    });
  }

  return drift;
}

export interface OrderConsistencyReport {
  checked: number;
  bugs: OrderStateDrift[];
  knownGaps: OrderStateDrift[];
}

/** Agrega os diffs separando bug real de gap conhecido. */
export function summarizeConsistency(
  pairs: ReadonlyArray<{
    view: OrderStateProjectionRow;
    source: OrderSourceRow | null;
  }>,
): OrderConsistencyReport {
  const bugs: OrderStateDrift[] = [];
  const knownGaps: OrderStateDrift[] = [];

  for (const { view, source } of pairs) {
    for (const d of diffOrderState(view, source)) {
      (d.knownGap ? knownGaps : bugs).push(d);
    }
  }

  return { checked: pairs.length, bugs, knownGaps };
}
