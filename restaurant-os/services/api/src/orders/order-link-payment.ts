import {
  OrderChannel,
  OrderOrigin,
  PaymentChargeRail,
  PublicOrderPaymentIntent,
  type Prisma,
} from '@prisma/client';

/**
 * OS MARCADORES DO ESTORNO ANTIGO, COPIADOS DE PROPOSITO.
 *
 * Eles moram em `payments/payment-attention.query.ts`, mas importar de la traz
 * `payment-charges.service.ts` para dentro do fecho de `OrdersService`, e isso
 * fecha um ciclo de import (cobrancas -> contas -> pedidos -> este arquivo ->
 * cobrancas): `BillsService` chega indefinido ao construtor de
 * `PaymentChargesService` e a API nao sobe (`grafo-de-injecao.spec.ts` pega).
 * Por isso este modulo so importa do Prisma. A copia e medida:
 * `order-link-payment.spec.ts` exige que ela seja igual a de
 * `payment-attention.query.ts`, cuja spec a confere contra
 * `payment-charges.service.ts`.
 */
export const LEGACY_REFUND_ATTEMPT_PREFIX = 'REFUND_ATTEMPT:';
export const LEGACY_REFUND_UNSETTLED_PREFIX = 'REFUND_UNSETTLED:';

/**
 * COMO O PEDIDO DO LINK FOI PAGO, NA LISTA E NO DETALHE (Onda 2, PR S2).
 *
 * O cliente escolhe a forma no cardapio digital e ela fica no TICKET
 * (`PublicOrderTicket.paymentIntent`, e o "paga com" em `cashTenderedCents`).
 * No aceite o ticket vira `Order` (origem `PUBLIC_LINK`) e fica ligado a ele
 * por `PublicOrderTicket.orderId` — mas a forma NAO e copiada para o pedido, e
 * nem pode ser: o banco recusa intencao online em `Order.paymentIntent`
 * (CHECK `Order_paymentIntent_door_check`), e o ticket e a fonte que a edicao
 * do pedido mantem (`order-amend.service.ts` regrava o troco nele). O papel
 * impresso, a via do entregador e o recolhimento ja leem pelo vinculo; a
 * lista e o detalhe nao liam nada, e a tela nao tinha como dizer "COBRAR" ou
 * "PAGO NO LINK". Este modulo so LE.
 *
 * "PAGO ONLINE" E DINHEIRO CONFIRMADO, e nao a intencao. O aceite permite Pix
 * pendente de proposito (o QR ainda e pagavel), entao a intencao `PIX_ONLINE`
 * sozinha nao prova nada. O fato vem da mesma tabela que o aceite consulta
 * (`PaymentCharge`, status `PAID`/`SETTLED`), com as mesmas regras:
 *
 *   - o TRILHO da intencao: Pix para `PIX_ONLINE`, cartao para `CARD_ONLINE`;
 *   - `PAID` (o provedor confirmou) ou `SETTLED` (ja foi ao razao). PENDING,
 *     EXPIRED, CANCELLED, FAILED, DISPUTED e CHARGED_BACK nao contam;
 *   - sem `RefundIntent` (devolucao pedida nao e dinheiro que fica — o mesmo
 *     filtro do CAS de migracao do aceite) e sem os marcadores do estorno
 *     antigo em `settleError` (`REFUND_ATTEMPT:`/`REFUND_UNSETTLED:`, de antes
 *     do `RefundIntent`: a linha segue SETTLED com o dinheiro ja devolvido ou
 *     a meio caminho);
 *   - valor que cobre o total do ticket (a cobranca do link nasce com o total
 *     EXATO do ticket; um Pix parcial gerado no painel nao "paga o link");
 *   - alvo: o proprio ticket (antes do aceite, ou o Pix pago depois dele) OU
 *     a conta do pedido nascido do ticket (o aceite migra a cobranca paga).
 *
 * NUMERO FIXO DE CONSULTAS, qualquer que seja o tamanho da pagina, sempre com
 * `tenantId` e `branchId` literais no `where`: ver cada funcao.
 */

/** O trilho da cobranca que paga cada intencao online; as da porta nao tem. */
export function onlineRailOf(
  intent: PublicOrderPaymentIntent,
): PaymentChargeRail | null {
  if (intent === PublicOrderPaymentIntent.PIX_ONLINE) {
    return PaymentChargeRail.PIX;
  }
  if (intent === PublicOrderPaymentIntent.CARD_ONLINE) {
    return PaymentChargeRail.CARD;
  }
  return null;
}

/** O que a lista e o detalhe do pedido devolvem em `linkPayment`. */
export type OrderLinkPayment = {
  paymentIntent: PublicOrderPaymentIntent;
  /** "Paga com", so no dinheiro; `null` = leva contado ou outra forma. */
  cashTenderedCents: number | null;
  /** Dinheiro online confirmado; `null` quando a forma e da porta. */
  onlinePaid: boolean | null;
};

/** O pagamento do link a partir do ticket (puro). */
export function linkPaymentOf(
  ticket: {
    paymentIntent: PublicOrderPaymentIntent;
    cashTenderedCents: number | null;
  },
  onlinePaid: boolean,
): OrderLinkPayment {
  const online = onlineRailOf(ticket.paymentIntent) !== null;
  return {
    paymentIntent: ticket.paymentIntent,
    // O CHECK do ticket ja so deixa "paga com" no dinheiro; zerar aqui e a
    // segunda trava, para a tela nunca calcular troco de cartao.
    cashTenderedCents:
      ticket.paymentIntent === PublicOrderPaymentIntent.CASH_ON_DELIVERY
        ? ticket.cashTenderedCents
        : null,
    onlinePaid: online ? onlinePaid : null,
  };
}

type TicketPaymentRow = {
  id: string;
  orderId: string | null;
  paymentIntent: PublicOrderPaymentIntent;
  cashTenderedCents: number | null;
  totalCents: number;
};

type PaidChargeRow = {
  publicOrderTicketId: string | null;
  billId: string | null;
  rail: PaymentChargeRail;
  amountCents: number;
};

type BillOrderRow = { id: string; orderId: string | null };

export type OnlinePaidPrisma = {
  paymentCharge: {
    findMany: (
      args: Prisma.PaymentChargeFindManyArgs,
    ) => Promise<PaidChargeRow[]>;
  };
};

export type OrderLinkPaymentPrisma = OnlinePaidPrisma & {
  publicOrderTicket: {
    findMany: (
      args: Prisma.PublicOrderTicketFindManyArgs,
    ) => Promise<TicketPaymentRow[]>;
  };
};

export type TicketOnlinePaidPrisma = OnlinePaidPrisma & {
  bill: {
    findMany: (args: Prisma.BillFindManyArgs) => Promise<BillOrderRow[]>;
  };
};

type Scope = { tenantId: string; branchId: string };

/** Um ticket do link e a conta que nasceu dele (se ja foi aceito). */
export type OnlinePaidTarget = {
  ticketId: string;
  billId: string | null;
  paymentIntent: PublicOrderPaymentIntent;
  totalCents: number;
};

/**
 * Quais tickets com intencao online tem dinheiro confirmado: UMA consulta a
 * `PaymentCharge` para todos, e nenhuma quando nenhum e online. O mapa so tem
 * os tickets online (`true` ou `false`).
 */
export async function loadOnlinePaid(
  prisma: OnlinePaidPrisma,
  scope: Scope,
  targets: readonly OnlinePaidTarget[],
): Promise<Map<string, boolean>> {
  const online = targets.flatMap((target) => {
    const rail = onlineRailOf(target.paymentIntent);
    return rail ? [{ ...target, rail }] : [];
  });
  const paid = new Map<string, boolean>();
  if (online.length === 0) return paid;
  const ticketIds = new Set<string>();
  const billIds = new Set<string>();
  for (const target of online) {
    ticketIds.add(target.ticketId);
    if (target.billId) billIds.add(target.billId);
  }
  const charges = await prisma.paymentCharge.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      status: { in: ['PAID', 'SETTLED'] },
      rail: { in: [PaymentChargeRail.PIX, PaymentChargeRail.CARD] },
      refundIntent: { is: null },
      // O estorno antigo, sem `RefundIntent`. `settleError: null` em ramo
      // proprio: no SQL, NOT (null LIKE ...) e nulo e tiraria a linha limpa.
      AND: [
        {
          OR: [
            { settleError: null },
            {
              NOT: [
                { settleError: { startsWith: LEGACY_REFUND_ATTEMPT_PREFIX } },
                { settleError: { startsWith: LEGACY_REFUND_UNSETTLED_PREFIX } },
              ],
            },
          ],
        },
      ],
      OR: [
        { publicOrderTicketId: { in: [...ticketIds] } },
        ...(billIds.size > 0 ? [{ billId: { in: [...billIds] } }] : []),
      ],
    },
    select: {
      publicOrderTicketId: true,
      billId: true,
      rail: true,
      amountCents: true,
    },
  });
  for (const target of online) {
    paid.set(
      target.ticketId,
      charges.some(
        (charge) =>
          charge.rail === target.rail &&
          charge.amountCents >= target.totalCents &&
          (charge.publicOrderTicketId === target.ticketId ||
            (target.billId !== null && charge.billId === target.billId)),
      ),
    );
  }
  return paid;
}

/** O pedido que pode ter `linkPayment`: do link e fora da mesa. */
function isLinkOrder(order: {
  origin?: OrderOrigin | null;
  channel?: OrderChannel | null;
}): boolean {
  // A MESA fica de fora: o valor dela e a conta da mesa, e nao o do ticket (a
  // mesma regra de `documents/ticket-charge.ts`).
  return (
    order.origin === OrderOrigin.PUBLIC_LINK &&
    order.channel !== OrderChannel.DINE_IN
  );
}

/**
 * O `linkPayment` de cada pedido da pagina, por id. No maximo DUAS consultas:
 * os tickets ligados aos pedidos do link da pagina (nenhuma se nao ha pedido
 * do link) e as cobrancas pagas deles (nenhuma se nenhum e online). Pedido
 * sem ticket ligado nao entra no mapa.
 */
export async function loadOrderLinkPayments(
  prisma: OrderLinkPaymentPrisma,
  scope: Scope,
  orders: ReadonlyArray<{
    id: string;
    origin?: OrderOrigin | null;
    channel?: OrderChannel | null;
    bill?: { id: string } | null;
  }>,
): Promise<Map<string, OrderLinkPayment>> {
  const byOrderId = new Map<string, OrderLinkPayment>();
  const linkOrders = orders.filter(isLinkOrder);
  if (linkOrders.length === 0) return byOrderId;
  const tickets = await prisma.publicOrderTicket.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      orderId: { in: linkOrders.map((order) => order.id) },
    },
    select: {
      id: true,
      orderId: true,
      paymentIntent: true,
      cashTenderedCents: true,
      totalCents: true,
    },
  });
  const billOf = new Map<string, string | null>();
  for (const order of linkOrders) billOf.set(order.id, order.bill?.id ?? null);
  const targets: OnlinePaidTarget[] = [];
  for (const ticket of tickets) {
    if (!ticket.orderId) continue;
    targets.push({
      ticketId: ticket.id,
      billId: billOf.get(ticket.orderId) ?? null,
      paymentIntent: ticket.paymentIntent,
      totalCents: ticket.totalCents,
    });
  }
  const paid = await loadOnlinePaid(prisma, scope, targets);
  for (const ticket of tickets) {
    if (!ticket.orderId) continue;
    byOrderId.set(
      ticket.orderId,
      linkPaymentOf(ticket, paid.get(ticket.id) ?? false),
    );
  }
  return byOrderId;
}

/**
 * O `onlinePaid` de cada ticket da fila do link, por id. No maximo DUAS
 * consultas: as contas dos tickets ja aceitos (so quando a fila pedida tem
 * ticket online aceito — a fila padrao, `PENDING_REVIEW`, nunca tem) e as
 * cobrancas pagas (so quando ha ticket online). Ticket da porta nao entra.
 */
export async function loadTicketOnlinePaid(
  prisma: TicketOnlinePaidPrisma,
  scope: Scope,
  tickets: ReadonlyArray<{
    id: string;
    orderId: string | null;
    paymentIntent: PublicOrderPaymentIntent;
    totalCents: number;
  }>,
): Promise<Map<string, boolean>> {
  const online = tickets.filter(
    (ticket) => onlineRailOf(ticket.paymentIntent) !== null,
  );
  if (online.length === 0) return new Map();
  const orderIds = online.flatMap((ticket) =>
    ticket.orderId ? [ticket.orderId] : [],
  );
  const bills =
    orderIds.length > 0
      ? await prisma.bill.findMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            orderId: { in: orderIds },
          },
          select: { id: true, orderId: true },
        })
      : [];
  const billOfOrder = new Map<string, string>();
  for (const bill of bills) {
    if (bill.orderId) billOfOrder.set(bill.orderId, bill.id);
  }
  return loadOnlinePaid(
    prisma,
    scope,
    online.map((ticket) => ({
      ticketId: ticket.id,
      billId: billOfOrder.get(ticket.orderId ?? '') ?? null,
      paymentIntent: ticket.paymentIntent,
      totalCents: ticket.totalCents,
    })),
  );
}
