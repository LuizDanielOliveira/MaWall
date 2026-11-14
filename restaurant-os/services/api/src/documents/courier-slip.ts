import {
  OrderChannel,
  OrderOrigin,
  PaymentMethod,
  type Prisma,
} from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import type { CourierSlip, CourierSlipPayment } from './documents.types';
import { isChannelOrderOrigin } from '../orders/channel-origin';

/**
 * VIA DO ENTREGADOR de todo pedido de ENTREGA que a casa despacha.
 *
 * O motoboy nao abre tela: tudo o que ele precisa para sair, achar a porta e
 * receber vem deste bloco. So a PRIMEIRA comanda do pedido carrega a via: um
 * pedido com pizza e bebida imprime uma via, nao duas.
 *
 * DUAS ORIGENS, O MESMO PAPEL (06/11/2026). Ate aqui so o cardapio digital
 * ganhava a via; a entrega lancada pela equipe no painel saia so com a
 * comanda da cozinha e o entregador ia sem endereco nem valor no bolso. A
 * Caserita pediu no primeiro dia real: "imprimir entrega e cozinha igual e
 * normalmente por link publico".
 *
 * - Cardapio digital (`PUBLIC_LINK`): os numeros sao os CONGELADOS no ticket
 *   publico (o troco combinado, nao um recalculo).
 * - Painel (`INTERNAL`): os numeros sao os da `DeliveryOrder` que o formulario
 *   de entrega criou junto com o pedido (endereco geocodificado, telefone,
 *   total com a taxa).
 * - iFood fica de fora: a comanda dele ja tem o bloco ENTREGA do parceiro.
 *
 * Nunca lanca: comanda sem via e melhor que cozinha sem comanda.
 */
export async function loadCourierSlip(
  reader: Prisma.TransactionClient | PrismaService,
  input: {
    tenantId: string;
    ticketId: string;
    itemCount: number;
    order: {
      id: string;
      origin: OrderOrigin;
      channel: OrderChannel;
      code: string | null;
    };
    /** Alteracao do pedido: a via sai de novo, com o total novo. */
    forceFirst?: boolean;
  },
): Promise<CourierSlip | null> {
  const { order } = input;
  if (
    order.channel !== OrderChannel.DELIVERY ||
    isChannelOrderOrigin(order.origin)
  ) {
    return null;
  }
  try {
    const first = await reader.kitchenTicket.findFirst({
      where: { tenantId: input.tenantId, orderId: order.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    if (!input.forceFirst && first?.id !== input.ticketId) return null;

    return order.origin === OrderOrigin.PUBLIC_LINK
      ? await publicLinkSlip(reader, input)
      : await storeSlip(reader, input);
  } catch {
    return null;
  }
}

type SlipInput = Parameters<typeof loadCourierSlip>[1];

function orderCodeOf(order: SlipInput['order']): string {
  return order.code ?? `#${order.id.slice(0, 6).toUpperCase()}`;
}

async function publicLinkSlip(
  reader: Prisma.TransactionClient | PrismaService,
  input: SlipInput,
): Promise<CourierSlip | null> {
  const { order } = input;
  const ticket = await reader.publicOrderTicket.findFirst({
    where: { tenantId: input.tenantId, orderId: order.id },
    select: {
      customerName: true,
      customerPhone: true,
      customerNote: true,
      paymentIntent: true,
      cashTenderedCents: true,
      cashChangeCents: true,
      addressLabel: true,
      addressStreet: true,
      addressNumber: true,
      addressComplement: true,
      addressDistrict: true,
      addressCity: true,
      addressState: true,
      addressReference: true,
      latitude: true,
      longitude: true,
      distanceMeters: true,
      totalCents: true,
    },
  });
  if (!ticket) return null;

  const street = [ticket.addressStreet, ticket.addressNumber]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(', ');
  const city = [ticket.addressCity, ticket.addressState]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' - ');

  return {
    orderCode: orderCodeOf(order),
    itemCount: input.itemCount,
    customerName: text(ticket.customerName),
    customerPhone: text(ticket.customerPhone),
    address: {
      // Sem rua estruturada (ticket antigo), o rotulo inteiro e a linha.
      line: street || text(ticket.addressLabel),
      complement: text(ticket.addressComplement),
      district: text(ticket.addressDistrict),
      city: city || null,
      reference: text(ticket.addressReference),
    },
    latitude: finite(ticket.latitude),
    longitude: finite(ticket.longitude),
    distanceMeters: finite(ticket.distanceMeters),
    customerNote: text(ticket.customerNote),
    payment: paymentOf(ticket),
  };
}

/**
 * Entrega lancada no painel: a `DeliveryOrder` mais recente do pedido. O
 * formulario guarda o endereco ja geocodificado numa linha so
 * (`addressLine`), entao complemento, cidade e referencia viajam dentro dela.
 */
async function storeSlip(
  reader: Prisma.TransactionClient | PrismaService,
  input: SlipInput,
): Promise<CourierSlip | null> {
  const { order } = input;
  const delivery = await reader.deliveryOrder.findFirst({
    where: { tenantId: input.tenantId, orderId: order.id },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: {
      customerName: true,
      phone: true,
      addressLine: true,
      neighborhood: true,
      latitude: true,
      longitude: true,
      distanceMeters: true,
      totalCents: true,
      paymentStatus: true,
      paymentMethod: true,
      amountReceivedCents: true,
      changeCents: true,
    },
  });
  if (!delivery) return null;

  return {
    orderCode: orderCodeOf(order),
    itemCount: input.itemCount,
    source: 'STORE',
    customerName: text(delivery.customerName),
    customerPhone: text(delivery.phone),
    address: {
      line: text(delivery.addressLine),
      complement: null,
      district: text(delivery.neighborhood),
      city: null,
      reference: null,
    },
    latitude: finite(delivery.latitude),
    longitude: finite(delivery.longitude),
    distanceMeters: finite(delivery.distanceMeters),
    customerNote: null,
    payment: storePaymentOf(delivery),
  };
}

/**
 * Pagamento da entrega do painel. Na hora da comanda quase sempre ainda nao
 * ha forma registrada (`paymentMethod` nulo): a via diz o total a cobrar e
 * "Confirmar com a loja", nunca uma forma inventada.
 */
export function storePaymentOf(delivery: {
  paymentStatus: string;
  paymentMethod: PaymentMethod | null;
  totalCents: number;
  amountReceivedCents: number | null;
  changeCents: number;
}): CourierSlipPayment {
  const method = delivery.paymentMethod;
  const kind: CourierSlipPayment['kind'] =
    delivery.paymentStatus === 'PREPAID' ||
    method === PaymentMethod.COURTESY ||
    method === PaymentMethod.CHANNEL_PREPAID ||
    method === PaymentMethod.PIX_ONLINE ||
    method === PaymentMethod.CARD_ONLINE
      ? 'PREPAID'
      : method === PaymentMethod.CASH
        ? 'CASH'
        : method === PaymentMethod.CREDIT_MACHINE ||
            method === PaymentMethod.DEBIT_MACHINE ||
            method === PaymentMethod.CARD_TERMINAL_CREDIT ||
            method === PaymentMethod.CARD_TERMINAL_DEBIT
          ? 'CARD'
          : method === PaymentMethod.PIX_EXTERNAL
            ? 'PIX'
            : method === PaymentMethod.VOUCHER
              ? 'VOUCHER'
              : 'UNKNOWN';
  return {
    kind,
    totalCents: delivery.totalCents,
    cashTenderedCents:
      kind === 'CASH' ? (delivery.amountReceivedCents ?? null) : null,
    cashChangeCents:
      kind === 'CASH' && delivery.changeCents > 0 ? delivery.changeCents : null,
  };
}

function paymentOf(ticket: {
  paymentIntent: string;
  totalCents: number;
  cashTenderedCents: number | null;
  cashChangeCents: number | null;
}): CourierSlipPayment {
  const kind: CourierSlipPayment['kind'] =
    ticket.paymentIntent === 'PIX_ONLINE' ||
    ticket.paymentIntent === 'CARD_ONLINE'
      ? 'PREPAID'
      : ticket.paymentIntent === 'CASH_ON_DELIVERY'
        ? 'CASH'
        : ticket.paymentIntent === 'CARD_ON_DELIVERY'
          ? 'CARD'
          : ticket.paymentIntent === 'PIX_ON_DELIVERY'
            ? 'PIX'
            : ticket.paymentIntent === 'VOUCHER_ON_DELIVERY'
              ? 'VOUCHER'
              : 'UNKNOWN';
  return {
    kind,
    totalCents: ticket.totalCents,
    cashTenderedCents: kind === 'CASH' ? ticket.cashTenderedCents : null,
    cashChangeCents: kind === 'CASH' ? ticket.cashChangeCents : null,
  };
}

function text(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function finite(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
