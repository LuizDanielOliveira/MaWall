/**
 * EDITAR PEDIDO JA FEITO — a decisao, pura (06/11/2026).
 *
 * Pedido do dono: "de como atualizar o pedido ja feito e seja inteligente,
 * cancele o atual ou atualize com novas comandas". Decisao dele ("o sistema
 * decide"): o que a cozinha ainda nao comecou se refaz; o que ja comecou fica,
 * e a diferenca sai em papel proprio.
 *
 * Este arquivo nao le banco nem grava nada: recebe os itens ativos do pedido,
 * a sacola nova e o estado das comandas, e devolve o que manter, o que retirar,
 * o que acrescentar e, POR PRACA, que papel sai:
 *
 * - so acrescimo                         -> comanda ACRESCIMO (so o que entrou);
 * - so retirada                          -> aviso RETIRAR (ou CANCELADA, quando
 *                                           a praca fica sem nada);
 * - retirada + acrescimo, nada pronto    -> PEDIDO ALTERADO: uma comanda nova com
 *                                           a lista inteira da praca, que
 *                                           substitui a anterior;
 * - retirada + acrescimo, algo ja pronto -> RETIRAR e ACRESCIMO separados: o que
 *                                           ja esta pronto continua valendo.
 *
 * "Comecou" e o que o banco consegue provar: item READY ou DELIVERED, ou comanda
 * READY/DELIVERED. O item da venda direta nasce IN_PREPARATION no proprio
 * envio (`direct-order.service.ts`), entao "em preparo" sozinho nao prova que
 * alguem acendeu o forno.
 *
 * A praca que nao mudou nao imprime nada.
 */

export type AmendItemStatus =
  'DRAFT' | 'SENT' | 'IN_PREPARATION' | 'READY' | 'DELIVERED' | 'CANCELLED';

export type AmendCurrentItem = {
  id: string;
  productId: string;
  quantity: number;
  status: AmendItemStatus;
  stationId: string | null;
  /** `productId` + escolhas, no formato de `selectionSignature` da tela. */
  signature: string;
};

export type AmendRequestedLine = {
  /** Posicao na sacola enviada (para achar produto e complementos). */
  lineIndex: number;
  productId: string;
  quantity: number;
  signature: string;
  stationId: string | null;
};

export type AmendTicketState = {
  id: string;
  stationId: string;
  status: 'OPEN' | 'IN_PREPARATION' | 'READY' | 'DELIVERED' | 'CANCELLED';
};

export type AmendAddition = { lineIndex: number; quantity: number };

export type StationPaper =
  | { kind: 'REPLACEMENT' }
  | {
      kind: 'SPLIT';
      removal: 'REMOVAL' | 'CANCELLATION' | null;
      addition: boolean;
    };

export type AmendStationPlan = {
  stationId: string;
  started: boolean;
  keptItemIds: string[];
  removedItemIds: string[];
  /** Indices em `AmendPlan.additions`. */
  additionRefs: number[];
  paper: StationPaper;
};

export type AmendPlan = {
  keptItemIds: string[];
  removedItemIds: string[];
  additions: AmendAddition[];
  stations: AmendStationPlan[];
  /** Nada muda: mesma sacola. */
  unchanged: boolean;
};

const STARTED_ITEM: ReadonlySet<AmendItemStatus> = new Set([
  'READY',
  'DELIVERED',
]);
const STARTED_TICKET: ReadonlySet<AmendTicketState['status']> = new Set([
  'READY',
  'DELIVERED',
]);

/** Mesma assinatura da sacola da tela (`direct-cart.js#selectionSignature`). */
export function amendSignature(
  productId: string,
  modifiers: ReadonlyArray<{
    modifierId: string;
    quantity?: number | null;
  }> = [],
): string {
  const parts = modifiers
    .map((choice) => ({
      modifierId: choice.modifierId,
      quantity: Math.max(1, Math.trunc(choice.quantity ?? 1)),
    }))
    .filter((choice) => Boolean(choice.modifierId))
    .map((choice) => `${choice.modifierId}x${choice.quantity}`)
    .sort();
  return parts.length > 0 ? `${productId}::${parts.join('|')}` : productId;
}

export function planOrderAmendment(input: {
  current: readonly AmendCurrentItem[];
  requested: readonly AmendRequestedLine[];
  tickets: readonly AmendTicketState[];
}): AmendPlan {
  const active = input.current.filter((item) => item.status !== 'CANCELLED');

  // Sacola agrupada por assinatura: a tela ja junta, mas o servidor nao confia.
  const wanted = new Map<
    string,
    { quantity: number; lineIndex: number; stationId: string | null }
  >();
  for (const line of input.requested) {
    const entry = wanted.get(line.signature);
    if (entry) entry.quantity += line.quantity;
    else
      wanted.set(line.signature, {
        quantity: line.quantity,
        lineIndex: line.lineIndex,
        stationId: line.stationId,
      });
  }

  const bySignature = new Map<string, AmendCurrentItem[]>();
  for (const item of active) {
    const list = bySignature.get(item.signature) ?? [];
    list.push(item);
    bySignature.set(item.signature, list);
  }

  const kept: AmendCurrentItem[] = [];
  const removed: AmendCurrentItem[] = [];
  const additions: Array<AmendAddition & { stationId: string | null }> = [];

  for (const [signature, items] of bySignature) {
    let remaining = wanted.get(signature)?.quantity ?? 0;
    // O que ja esta pronto fica primeiro: tirar o prato feito e refazer o
    // mesmo prato seria desperdicio sem motivo.
    const ordered = [...items].sort(
      (a, b) =>
        Number(STARTED_ITEM.has(b.status)) -
          Number(STARTED_ITEM.has(a.status)) || b.quantity - a.quantity,
    );
    for (const item of ordered) {
      if (item.quantity <= remaining) {
        kept.push(item);
        remaining -= item.quantity;
      } else {
        removed.push(item);
      }
    }
    const request = wanted.get(signature);
    if (request && remaining > 0) {
      additions.push({
        lineIndex: request.lineIndex,
        quantity: remaining,
        stationId: request.stationId,
      });
    }
  }
  for (const [signature, request] of wanted) {
    if (bySignature.has(signature)) continue;
    additions.push({
      lineIndex: request.lineIndex,
      quantity: request.quantity,
      stationId: request.stationId,
    });
  }
  additions.sort((a, b) => a.lineIndex - b.lineIndex);

  const stationIds = new Set<string>();
  for (const item of removed)
    if (item.stationId) stationIds.add(item.stationId);
  for (const addition of additions)
    if (addition.stationId) stationIds.add(addition.stationId);

  const stations: AmendStationPlan[] = [...stationIds]
    .sort()
    .map((stationId) => {
      const keptHere = kept.filter((item) => item.stationId === stationId);
      const removedHere = removed.filter(
        (item) => item.stationId === stationId,
      );
      const additionRefs = additions.flatMap((addition, index) =>
        addition.stationId === stationId ? [index] : [],
      );
      const started =
        [...keptHere, ...removedHere].some((item) =>
          STARTED_ITEM.has(item.status),
        ) ||
        input.tickets.some(
          (ticket) =>
            ticket.stationId === stationId && STARTED_TICKET.has(ticket.status),
        );
      const paper: StationPaper =
        removedHere.length > 0 && additionRefs.length > 0 && !started
          ? { kind: 'REPLACEMENT' }
          : {
              kind: 'SPLIT',
              removal:
                removedHere.length === 0
                  ? null
                  : keptHere.length === 0 && additionRefs.length === 0
                    ? 'CANCELLATION'
                    : 'REMOVAL',
              addition: additionRefs.length > 0,
            };
      return {
        stationId,
        started,
        keptItemIds: keptHere.map((item) => item.id),
        removedItemIds: removedHere.map((item) => item.id),
        additionRefs,
        paper,
      };
    });

  return {
    keptItemIds: kept.map((item) => item.id),
    removedItemIds: removed.map((item) => item.id),
    additions: additions.map(({ lineIndex, quantity }) => ({
      lineIndex,
      quantity,
    })),
    stations,
    unchanged: removed.length === 0 && additions.length === 0,
  };
}
