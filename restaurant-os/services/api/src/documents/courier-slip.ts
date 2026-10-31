import { OrderChannel, OrderOrigin, type Prisma } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import type { CourierSlip, CourierSlipPayment } from './documents.types';

/**
 * VIA DO ENTREGADOR do pedido de entrega do cardapio digital.
 *
 * O motoboy nao abre tela: tudo o que ele precisa para sair, achar a porta e
 * receber vem deste bloco, e cada numero e o CONGELADO no ticket publico (o
 * troco combinado, nao um recalculo). So a PRIMEIRA comanda do pedido carrega
 * a via: um pedido com pizza e bebida imprime uma via, nao duas.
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
  },
): Promise<CourierSlip | null> {
  const { order } = input;
  if (
    order.origin !== OrderOrigin.PUBLIC_LINK ||
    order.channel !== OrderChannel.DELIVERY
  ) {
    return null;
  }
  try {
    const first = await reader.kitchenTicket.findFirst({
      where: { tenantId: input.tenantId, orderId: order.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    if (first?.id !== input.ticketId) return null;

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
      orderCode: order.code ?? `#${order.id.slice(0, 6).toUpperCase()}`,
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
  } catch {
    return null;
  }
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
