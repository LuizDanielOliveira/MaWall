import {
  OrderChannel,
  OrderOrigin,
  type Prisma,
  type PublicOrderPaymentIntent,
} from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import { storePaymentOf } from './courier-slip';
import { adjustmentReasonText, asciiUpper } from '../orders/order-adjustments';
import type {
  CourierSlip,
  TicketChannelInfo,
  TicketCharge,
  TicketChargeFull,
} from './documents.types';

/**
 * VALORES E PAGAMENTO NA COMANDA (06/11/2026).
 *
 * O dono da Caserita, no primeiro dia real: "a comanda de pedido balcao, ou
 * retirada ou entrega ate feito manualmente, nao tem os valores ... precisa
 * ser bem elaborada". A comanda so dizia o que preparar; quem entregava a
 * sacola no balcao ou na porta nao sabia quanto cobrar nem se ja estava pago.
 *
 * VALE PARA BALCAO, RETIRADA E ENTREGA, de qualquer origem (painel, cardapio
 * digital, iFood). A MESA fica de fora: o valor dela e a conta da mesa, que e
 * outro documento e muda a cada rodada.
 *
 * UMA FONTE SO, A CONTA DO PEDIDO (`Bill`): subtotal, taxa de entrega,
 * desconto, total e o que ja foi pago. E a mesma conta que o caixa fecha e que
 * a edicao do pedido atualiza, entao a comanda reimpressa bate com o caixa. Do
 * cardapio digital vem so o que a conta nao guarda: a intencao de pagamento
 * do cliente, o troco combinado e o codigo do cupom. Do pedido feito no painel
 * (balcao, retirada, entrega), a forma que o operador escolheu ao criar
 * (`Order.paymentIntent`, 07/11/2026); da entrega antiga do painel, a forma
 * registrada na entrega; do iFood, o pagamento congelado no vinculo.
 *
 * SO A PRIMEIRA COMANDA DO PEDIDO LEVA OS VALORES — a mesma regra da via do
 * entregador. Um pedido com pizza (cozinha) e refrigerante (bar) imprime o
 * total uma vez; a outra comanda diz em qual papel ele esta, para ninguem
 * cobrar duas vezes.
 *
 * Nunca lanca: comanda sem valores e melhor que cozinha sem comanda.
 */
export async function loadTicketCharge(
  reader: Prisma.TransactionClient | PrismaService,
  input: {
    tenantId: string;
    ticketId: string;
    /** Quantidade de itens NESTA comanda. */
    ticketItemCount: number;
    order: {
      id: string;
      origin: OrderOrigin;
      channel: OrderChannel;
      subtotalCents: number;
      totalCents: number;
      /** Forma escolhida no painel ao criar o pedido (so INTERNAL). */
      paymentIntent?: PublicOrderPaymentIntent | null;
      cashTenderedCents?: number | null;
    };
    /** Pagamento congelado do pedido de canal (iFood), quando houver. */
    channelPayment?: TicketChannelInfo['payment'] | null;
    channelBenefits?: TicketChannelInfo['benefits'] | null;
    /**
     * Comanda de ALTERACAO do pedido (`order-amend.service.ts`): o total mudou
     * e o bloco sai NELA, com os valores novos, nao so na primeira comanda.
     */
    forceFull?: boolean;
  },
): Promise<TicketCharge | null> {
  const { order } = input;
  if (order.channel === OrderChannel.DINE_IN) return null;
  try {
    const first = await reader.kitchenTicket.findFirst({
      where: { tenantId: input.tenantId, orderId: order.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, kitchenStation: { select: { type: true } } },
    });
    if (!input.forceFull && first && first.id !== input.ticketId) {
      const prefix = first.kitchenStation?.type === 'BAR' ? 'B' : 'K';
      return {
        kind: 'ELSEWHERE',
        ticketCode: `${prefix}-${first.id.slice(0, 6).toUpperCase()}`,
      };
    }

    const bill = await reader.bill.findFirst({
      where: { tenantId: input.tenantId, orderId: order.id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        subtotalCents: true,
        discountCents: true,
        discountReason: true,
        discountNote: true,
        discountApprovedByName: true,
        totalCents: true,
        paidCents: true,
        items: {
          select: {
            orderItemId: true,
            nameSnapshot: true,
            quantity: true,
            totalCents: true,
          },
        },
        payments: {
          where: { ignoredAt: null },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          select: {
            method: true,
            amountCents: true,
            tenderedCents: true,
            changeCents: true,
          },
        },
      },
    });

    const link =
      order.origin === OrderOrigin.PUBLIC_LINK
        ? await reader.publicOrderTicket.findFirst({
            where: { tenantId: input.tenantId, orderId: order.id },
            select: {
              paymentIntent: true,
              cashTenderedCents: true,
              cashChangeCents: true,
              subtotalCents: true,
              deliveryFeeCents: true,
              discountCents: true,
              totalCents: true,
              coupon: { select: { code: true } },
            },
          })
        : null;

    const delivery =
      order.origin === OrderOrigin.INTERNAL &&
      order.channel === OrderChannel.DELIVERY
        ? await reader.deliveryOrder.findFirst({
            where: { tenantId: input.tenantId, orderId: order.id },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            select: {
              deliveryFeeCents: true,
              totalCents: true,
              paymentStatus: true,
              paymentMethod: true,
              amountReceivedCents: true,
              changeCents: true,
              feeOverrideReason: true,
              feeOverrideNote: true,
              feeApprovedByName: true,
            },
          })
        : null;

    // ---- valores ---------------------------------------------------------
    let subtotalCents: number;
    let extras: TicketChargeFull['extras'];
    let discountCents: number;
    let totalCents: number;
    let paidCents: number;
    let orderItemCount: number;
    if (bill) {
      // Linhas sem item de pedido sao as taxas da conta ("Taxa de entrega").
      // Taxa trocada no painel sai com o motivo: TAXA DE ENTREGA (CORTESIA).
      const feeReason = adjustmentReasonText(
        delivery?.feeOverrideReason,
        delivery?.feeOverrideNote,
      );
      extras = bill.items
        .filter((item) => !item.orderItemId && item.totalCents !== 0)
        .map((item) => ({
          label:
            feeReason && item.nameSnapshot === 'Taxa de entrega'
              ? `TAXA DE ENTREGA (${feeReason})`
              : item.nameSnapshot,
          cents: item.totalCents,
        }));
      // Taxa trocada para GRATIS (revisao do #527): a conta nao tem a linha
      // (zero nao vira linha), mas o papel diz que a taxa foi perdoada e por
      // que: TAXA DE ENTREGA (CORTESIA) 0,00.
      if (
        feeReason &&
        !bill.items.some(
          (item) =>
            !item.orderItemId &&
            item.totalCents !== 0 &&
            item.nameSnapshot === 'Taxa de entrega',
        )
      ) {
        extras.push({ label: `TAXA DE ENTREGA (${feeReason})`, cents: 0 });
      }
      const extrasCents = extras.reduce((sum, item) => sum + item.cents, 0);
      subtotalCents = bill.subtotalCents - extrasCents;
      discountCents = bill.discountCents;
      totalCents = bill.totalCents;
      paidCents = Math.max(0, bill.paidCents);
      orderItemCount = bill.items
        .filter((item) => item.orderItemId)
        .reduce((sum, item) => sum + item.quantity, 0);
    } else {
      const fee = link?.deliveryFeeCents ?? delivery?.deliveryFeeCents ?? 0;
      extras = fee > 0 ? [{ label: 'Taxa de entrega', cents: fee }] : [];
      subtotalCents = link?.subtotalCents ?? order.subtotalCents;
      discountCents = link?.discountCents ?? 0;
      totalCents = link?.totalCents ?? order.totalCents;
      paidCents = 0;
      orderItemCount = input.ticketItemCount;
    }
    const dueCents = Math.max(0, totalCents - paidCents);

    const couponCode = link?.coupon?.code?.trim() || null;
    const channelDiscount = (input.channelBenefits ?? [])
      .map((benefit) =>
        benefit.sponsor === 'IFOOD'
          ? 'cupom iFood'
          : benefit.sponsor === 'MERCHANT'
            ? 'cupom da loja'
            : null,
      )
      .find(Boolean);
    const discountLabel = couponCode
      ? `cupom ${couponCode}`
      : (channelDiscount ?? null);

    // ---- pagamento -------------------------------------------------------
    const paidMethods = [
      ...new Set(
        (bill?.payments ?? [])
          .filter((payment) => payment.amountCents > 0)
          .map((payment) => payment.method as string),
      ),
    ];
    const onlineIntent =
      link?.paymentIntent === 'PIX_ONLINE' ||
      link?.paymentIntent === 'CARD_ONLINE';
    const channelPayments = input.channelPayment ?? [];
    const channelPrepaid =
      channelPayments.length > 0 &&
      channelPayments.every((payment) => payment.prepaid === true);

    const base = {
      kind: 'FULL' as const,
      orderItemCount,
      otherTicketItems: Math.max(0, orderItemCount - input.ticketItemCount),
      subtotalCents,
      extras,
      discountCents,
      discountLabel,
      discountReasonText: adjustmentReasonText(
        bill?.discountReason,
        bill?.discountNote,
      ),
      approvedBy: [
        ...new Set(
          [bill?.discountApprovedByName, delivery?.feeApprovedByName]
            .filter((name): name is string => Boolean(name?.trim()))
            .map(asciiUpper),
        ),
      ],
      totalCents,
      paidCents,
      dueCents,
    };

    if (totalCents <= 0 || dueCents === 0 || onlineIntent || channelPrepaid) {
      return {
        ...base,
        // Pago online e "nao cobrar" mesmo antes de a cobranca cair na conta:
        // e o que a via do entregador sempre disse para o cardapio digital.
        dueCents: 0,
        status: 'PAID',
        paidLabel: onlineIntent
          ? 'Pago online no cardápio digital'
          : channelPrepaid
            ? 'Pago no app do iFood'
            : null,
        paidMethods,
        method: null,
        cashTenderedCents: null,
        cashChangeCents: null,
      };
    }

    // A cobrar: a forma que o cliente escolheu, quando alguem registrou.
    let method: TicketChargeFull['method'] = 'UNKNOWN';
    let tendered: number | null = null;
    // O pedido do painel guarda a forma no proprio pedido; o do link, no
    // ticket. A do painel vem ANTES da entrega: a entrega so tem a forma
    // registrada no acerto, e cartao ali fica nulo de proposito.
    const panelIntent =
      order.origin === OrderOrigin.INTERNAL
        ? (order.paymentIntent ?? null)
        : null;
    if (link) {
      method = intentMethod(link.paymentIntent);
      tendered = method === 'CASH' ? link.cashTenderedCents : null;
    } else if (panelIntent) {
      method = intentMethod(panelIntent);
      tendered = method === 'CASH' ? (order.cashTenderedCents ?? null) : null;
    } else if (delivery) {
      const payment = storePaymentOf(delivery);
      method = payment.kind === 'PREPAID' ? 'UNKNOWN' : payment.kind;
      tendered = payment.kind === 'CASH' ? payment.cashTenderedCents : null;
    } else if (channelPayments.length > 0) {
      const toCharge =
        channelPayments.find((payment) => payment.prepaid !== true) ??
        channelPayments[0];
      method = channelMethod(toCharge.method);
      tendered = method === 'CASH' ? toCharge.changeForCents : null;
    }
    // Troco sempre recalculado sobre o que FALTA pagar: e o numero que o
    // caixa e o entregador conferem. Sem "paga com", sem troco.
    const change =
      tendered !== null && tendered > dueCents ? tendered - dueCents : null;

    return {
      ...base,
      status: 'TO_CHARGE',
      paidLabel: null,
      paidMethods,
      method,
      cashTenderedCents: change !== null ? tendered : null,
      cashChangeCents: change,
    };
  } catch {
    return null;
  }
}

/** A intencao do cliente (link ou painel) no vocabulario da comanda. */
function intentMethod(
  intent: PublicOrderPaymentIntent | null,
): TicketChargeFull['method'] {
  switch (intent) {
    case 'CASH_ON_DELIVERY':
      return 'CASH';
    case 'CARD_ON_DELIVERY':
      return 'CARD';
    case 'PIX_ON_DELIVERY':
      return 'PIX';
    case 'VOUCHER_ON_DELIVERY':
      return 'VOUCHER';
    default:
      return 'UNKNOWN';
  }
}

function channelMethod(method: string | null): TicketChargeFull['method'] {
  switch ((method ?? '').toUpperCase()) {
    case 'CASH':
      return 'CASH';
    case 'CREDIT':
    case 'DEBIT':
    case 'CREDIT_MACHINE':
    case 'DEBIT_MACHINE':
      return 'CARD';
    case 'PIX':
      return 'PIX';
    case 'MEAL_VOUCHER':
    case 'FOOD_VOUCHER':
    case 'VOUCHER':
      return 'VOUCHER';
    default:
      return 'UNKNOWN';
  }
}

/**
 * A via do entregador diz a MESMA coisa que a comanda: o que ja foi pago na
 * conta conta para os dois papeis. Sem isto, uma entrega do painel paga no
 * caixa antes de sair seguia com "COBRAR NA ENTREGA" na via.
 */
export function alignCourierWithCharge(
  courier: CourierSlip,
  charge: TicketCharge | null,
): CourierSlip {
  if (!charge || charge.kind !== 'FULL') return courier;
  if (charge.status === 'PAID') {
    return {
      ...courier,
      paidLabel:
        charge.paidLabel ??
        (courier.source === 'STORE' || charge.paidMethods.length > 0
          ? 'Pago na loja'
          : null),
      payment: {
        kind: 'PREPAID',
        totalCents: charge.totalCents,
        cashTenderedCents: null,
        cashChangeCents: null,
      },
    };
  }
  return {
    ...courier,
    payment: {
      kind: charge.method ?? 'UNKNOWN',
      totalCents: charge.dueCents,
      cashTenderedCents: charge.cashTenderedCents,
      cashChangeCents: charge.cashChangeCents,
    },
  };
}
