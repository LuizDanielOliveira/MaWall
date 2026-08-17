/**
 * UMA ACAO PRINCIPAL POR ESTADO — a regra, escrita uma vez e testavel.
 *
 * POR QUE ISTO EXISTE. O painel lateral da mesa oferecia varios botoes com o
 * mesmo peso visual: "Ver comanda", "Solicitar conta", "Transferir", "Juntar",
 * "Bloquear". Quem opera precisava INTERPRETAR o sistema para descobrir qual
 * era o proximo passo, em vez de a tela dizer. Aqui a decisao vira dado: o
 * estado entra, sai UMA acao com rotulo, contagem/valor e a permissao que ela
 * exige. A tela so pinta.
 *
 * O que este modulo NAO faz de proposito: nao traduz (devolve CHAVE i18n e
 * parametros) e nao navega. Assim ele roda em `node --test` sem React, sem
 * i18next e sem rede.
 *
 * ORDEM DE RESOLUCAO. Ela nao e a ordem em que os estados aparecem no dia; e a
 * ordem do RISCO de dinheiro:
 *
 *  1. Estados sem sessao (suja / bloqueada / livre) — nao ha conta em jogo.
 *  2. Conta quitada, depois pagamento parcial: dinheiro que ja entrou manda,
 *     porque nenhuma outra acao desfaz um pagamento registrado.
 *  3. Rascunho ANTES de "conta solicitada", enquanto nada foi pago: itens em
 *     rascunho nao estao na conta. Oferecer "Iniciar pagamento" com rascunho
 *     aberto cobra menos do que foi consumido — a tela precisa mandar fechar o
 *     pedido primeiro.
 *  4. Conta solicitada, mesa sem nenhum pedido, e por fim pedidos enviados.
 *
 * As permissoes espelham `resolveWaiterTable` (waiter/waiter-data.ts) de
 * proposito: a mesma transicao nao pode exigir permissao diferente conforme a
 * tela por onde o operador entrou.
 */

import { isActiveProductionTicket } from "./kitchen-production-status.js";

export const TABLE_INSPECTOR_STATES = Object.freeze([
  "dirty",
  "blocked",
  "free",
  "paid",
  "partial",
  "draft",
  "payment",
  "no-order",
  "sent",
]);

/** Prefixo unico das chaves de rotulo, para o contrato conferir o catalogo. */
export const INSPECTOR_ACTION_KEY_PREFIX = "floor.inspector.action.";

/** A sessao que esta valendo agora — no maximo uma, sempre OPEN. */
export function openSessionOfTable(table) {
  return table?.sessions?.find((session) => session.status === "OPEN") ?? null;
}

/**
 * Quantas UNIDADES ainda nao foram enviadas.
 *
 * Conta quantidade, nao linhas: "Revisar e enviar 2 itens" com duas unidades do
 * mesmo produto e o numero que o operador confere no balcao. Item cancelado
 * nao entra.
 */
export function tableDraftUnits(table) {
  const session = openSessionOfTable(table);
  let units = 0;
  for (const order of session?.orders ?? []) {
    if (order.status !== "DRAFT") continue;
    for (const item of order.items ?? []) {
      if (item.status === "CANCELLED") continue;
      units += item.quantity ?? 0;
    }
  }
  return units;
}

/** Ha ticket de cozinha que ainda prende a mesa? */
export function tableHasLiveProduction(table) {
  const session = openSessionOfTable(table);
  return (session?.orders ?? []).some((order) =>
    (order.kitchenTickets ?? []).some((ticket) =>
      isActiveProductionTicket(ticket.status),
    ),
  );
}

/**
 * O QUE UMA MOVIMENTACAO LEVA JUNTO — os numeros da frase de consequencia.
 *
 * "Tem certeza?" nao informa nada. "2 pessoas, 1 pedido, R$ 55,00 de conta" e
 * verificavel contra a mesa antes de agir.
 *
 * `billKnown` existe porque sem a permissao `bill.view` o servidor NAO manda o
 * objeto da conta — e ausencia de dado nao e R$ 0,00. Quem le decide se mostra
 * a linha do dinheiro ou a omite; o que nao pode e inventar zero.
 */
export function tableInspectorImpact(table) {
  const session = openSessionOfTable(table);
  const bill = session?.bill ?? null;
  const orders = (session?.orders ?? []).filter(
    (order) => order.status !== "DRAFT" && order.status !== "CANCELLED",
  );
  return {
    partySize: session?.partySize ?? 0,
    orders: orders.length,
    draftUnits: tableDraftUnits(table),
    billKnown: Boolean(bill),
    billCents: bill?.totalCents ?? 0,
    paidCents: bill?.paidCents ?? 0,
    remainingCents: bill
      ? Math.max(0, (bill.totalCents ?? 0) - (bill.paidCents ?? 0))
      : 0,
  };
}

function action(kind, labelKey, permissions, extra = {}) {
  return Object.freeze({
    kind,
    labelKey: `${INSPECTOR_ACTION_KEY_PREFIX}${labelKey}`,
    requiredPermissions: Object.freeze([...permissions]),
    count: null,
    amountCents: null,
    ...extra,
  });
}

function allow(candidate, granted) {
  const missing = candidate.requiredPermissions.find(
    (permission) => !granted(permission),
  );
  return Object.freeze({
    ...candidate,
    allowed: !missing,
    // So aponta permissao quando ela FALTA. Preencher sempre faria a tela
    // carimbar "sem permissao" em botao que funciona.
    missingPermission: missing ?? null,
  });
}

/**
 * A acao principal desta mesa, agora.
 *
 * `granted` e uma funcao lida NO INSTANTE da chamada — nunca um booleano
 * congelado. Quem chama deve passar uma leitura viva do perfil, para um perfil
 * revogado no meio do turno nao continuar valendo dentro de um callback antigo.
 */
export function resolveTableInspectorAction(table, granted = () => true) {
  const session = openSessionOfTable(table);
  const bill = session?.bill ?? null;
  const totalCents = bill?.totalCents ?? 0;
  const paidCents = bill?.paidCents ?? 0;
  const remainingCents = bill ? Math.max(0, totalCents - paidCents) : 0;
  const draftUnits = tableDraftUnits(table);
  const sentOrders = (session?.orders ?? []).filter(
    (order) => order.status !== "DRAFT" && order.status !== "CANCELLED",
  );

  const decide = (state, candidate) =>
    Object.freeze({ state, action: allow(candidate, granted) });

  // Mesa suja COM sessao aberta e incoerencia de dado, nao tarefa de limpeza:
  // liberar ali apagaria uma conta viva. A sessao manda, e o estado financeiro
  // decide abaixo.
  if (!session) {
    if (table.status === "DIRTY") {
      return decide(
        "dirty",
        action("finish-cleaning", "finishCleaning", ["table.manage"]),
      );
    }
    if (table.status === "BLOCKED") {
      return decide("blocked", action("unblock", "unblock", ["table.manage"]));
    }
    return decide(
      "free",
      action("open-and-order", "openAndOrder", ["table.session.open"]),
    );
  }

  if (
    bill &&
    totalCents > 0 &&
    remainingCents === 0 &&
    (bill.status === "PAID" ||
      bill.status === "CLOSED" ||
      paidCents >= totalCents)
  ) {
    // Conta ja fechada no servidor nao pede `bill.close` de novo.
    const required =
      bill.status === "CLOSED"
        ? ["table.session.close"]
        : ["bill.close", "table.session.close"];
    return decide(
      "paid",
      action("finish-and-release", "finishAndRelease", required),
    );
  }

  if (bill && paidCents > 0 && remainingCents > 0) {
    return decide(
      "partial",
      action(
        "receive-remaining",
        "receiveRemaining",
        ["bill.payment.register"],
        { amountCents: remainingCents },
      ),
    );
  }

  if (draftUnits > 0) {
    return decide(
      "draft",
      action("review-draft", "reviewDraft", ["order.item.add"], {
        count: draftUnits,
      }),
    );
  }

  if (
    table.status === "WAITING_PAYMENT" ||
    bill?.status === "PAYMENT_REQUESTED"
  ) {
    return decide(
      "payment",
      action("start-payment", "startPayment", ["bill.payment.register"]),
    );
  }

  if (sentOrders.length === 0) {
    return decide(
      "no-order",
      action("add-first-order", "addFirstOrder", [
        "order.create",
        "order.item.add",
      ]),
    );
  }

  return decide(
    "sent",
    action("add-order", "addOrder", ["order.create", "order.item.add"]),
  );
}

/**
 * MESAS ELEGIVEIS PARA RECEBER O ATENDIMENTO (mover).
 *
 * Livre de verdade: status AVAILABLE e sem sessao presa. `currentSessionId`
 * preenchido com status AVAILABLE e mesa em recuperacao — o servidor recusa o
 * destino e a tela nao deve oferecer.
 */
export function tableMoveTargets(tables, sourceTableId) {
  return (tables ?? []).filter(
    (table) =>
      table.id !== sourceTableId &&
      table.status === "AVAILABLE" &&
      !table.currentSessionId &&
      !openSessionOfTable(table),
  );
}

/**
 * MESAS ELEGIVEIS PARA ABSORVER A CONTA (juntar).
 *
 * O servidor recusa juntar sessao com dinheiro ja movimentado (pagamento,
 * divisao ou cobranca em curso). O payload do mapa enxerga o pagamento
 * (`paidCents`), entao esse caso e filtrado ANTES do toque, em vez de virar
 * erro depois. Divisao sem pagamento nao aparece aqui e ainda pode voltar
 * recusada do servidor — o filtro reduz a chance, nao substitui a guarda.
 */
export function tableMergeTargets(tables, sourceTableId) {
  return (tables ?? []).filter((table) => {
    if (table.id === sourceTableId) return false;
    const session = openSessionOfTable(table);
    if (!session) return false;
    return (session.bill?.paidCents ?? 0) === 0;
  });
}

/** A propria mesa pode ser fundida em outra? Mesma regra de dinheiro. */
export function tableCanBeMergedAway(table) {
  const session = openSessionOfTable(table);
  if (!session) return false;
  return (session.bill?.paidCents ?? 0) === 0;
}

/**
 * DESFAZER AINDA VALE?
 *
 * Vale enquanto a conta nao andou. Se o total mudou, entrou item novo; se o
 * pago mudou, entrou dinheiro. Nos dois casos "voltar a mesa anterior" deixou
 * de ser a operacao inversa, e o botao tem que sumir em vez de mentir.
 */
export function undoStillReversible(snapshot, table) {
  if (!snapshot || !table) return false;
  const session = openSessionOfTable(table);
  if (!session || session.id !== snapshot.sessionId) return false;
  const impact = tableInspectorImpact(table);
  if (impact.billKnown !== snapshot.billKnown) return false;
  return (
    impact.billCents === snapshot.billCents &&
    impact.paidCents === snapshot.paidCents
  );
}

/** Fotografia usada por `undoStillReversible`. */
export function undoSnapshotOf(table, fromTableId) {
  const session = openSessionOfTable(table);
  if (!session) return null;
  const impact = tableInspectorImpact(table);
  return Object.freeze({
    sessionId: session.id,
    fromTableId,
    billKnown: impact.billKnown,
    billCents: impact.billCents,
    paidCents: impact.paidCents,
  });
}
