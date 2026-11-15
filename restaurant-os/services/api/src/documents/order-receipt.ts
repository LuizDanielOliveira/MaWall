import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  OrderItemStatus,
  OrderStatus,
  Prisma,
  ProductType,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import type {
  DocumentEnvelope,
  OrderReceiptDocumentData,
} from './documents.types';
import { sortModifiersByMenu } from '../orders/modifier-menu-order';
import { MENU_ORDER_PRODUCT_INCLUDE } from '../orders/order-item-modifiers-menu-order';

const code = (prefix: string, id: string) =>
  `${prefix}-${id.slice(0, 6).toUpperCase()}`;
const textOrNull = (value: string | null) => value?.trim() || null;

/**
 * A service line has no production ticket, but is still an accepted order.
 * Read the order, never the whole bill: previous rounds and the automatic
 * service fee are not part of this dispatch.
 */
export async function buildOrderReceipt(
  reader: Prisma.TransactionClient | PrismaService,
  user: JwtPayload,
  orderId: string,
): Promise<DocumentEnvelope<OrderReceiptDocumentData>> {
  const branchId = user.branchId;
  if (!branchId) throw new BadRequestException('Usuário sem filial ativa');

  const order = await reader.order.findFirst({
    where: { id: orderId, tenantId: user.tenantId, branchId },
    select: {
      id: true,
      code: true,
      origin: true,
      channel: true,
      brand: { select: { name: true } },
      customerName: true,
      fulfillmentNote: true,
      createdBy: true,
      sentAt: true,
      status: true,
      cancelledAt: true,
      session: {
        select: {
          table: { select: { code: true } },
          bill: { select: { id: true } },
        },
      },
      bill: { select: { id: true } },
      items: {
        where: {
          tenantId: user.tenantId,
          branchId,
          kitchenStationId: null,
          product: { type: ProductType.SERVICE },
          cancelledAt: null,
          status: {
            notIn: [
              OrderItemStatus.DRAFT,
              OrderItemStatus.QUEUED,
              OrderItemStatus.CANCELLED,
            ],
          },
          sentAt: { not: null },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          quantity: true,
          notes: true,
          // Os passos com a data e o id do vinculo: o empate de passos sai
          // pelo produto, igual na comanda e na cozinha, e nao pelo uuid das
          // opcoes que o `orderBy` abaixo traz (`modifier-menu-order.ts`).
          product: { select: { name: true, ...MENU_ORDER_PRODUCT_INCLUDE } },
          modifiers: {
            where: { tenantId: user.tenantId, branchId },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: {
              groupNameSnapshot: true,
              nameSnapshot: true,
              quantity: true,
              createdAt: true,
              modifier: { select: { modifierGroupId: true, sortOrder: true } },
            },
          },
        },
      },
    },
  });
  if (!order) throw new NotFoundException('Pedido não encontrado');
  if (order.cancelledAt || order.status === OrderStatus.CANCELLED) {
    throw new BadRequestException('Este pedido foi cancelado');
  }
  if (order.status === OrderStatus.DRAFT || !order.sentAt) {
    throw new BadRequestException('Este pedido ainda não foi enviado');
  }
  if (order.items.length === 0) {
    throw new BadRequestException(
      'Este pedido não possui itens de atendimento ativos',
    );
  }

  const branch = await reader.branch.findFirst({
    where: { id: branchId, tenantId: user.tenantId },
    select: { name: true, timezone: true, currency: true, locale: true },
  });
  if (!branch) throw new NotFoundException('Filial não encontrada');
  const author = await reader.user.findUnique({
    where: { id: order.createdBy, tenantId: user.tenantId },
    select: { name: true },
  });

  const billId = order.session?.bill?.id ?? order.bill?.id ?? null;
  const items = order.items.map((item) => ({
    quantity: item.quantity,
    name: item.product.name,
    notes: textOrNull(item.notes),
    // Na ordem do cardapio, nao na do uuid (`modifier-menu-order.ts`).
    modifiers: sortModifiersByMenu(
      item.modifiers,
      item.product.modifierGroups,
    ).map((modifier) => ({
      group: modifier.groupNameSnapshot,
      name:
        modifier.quantity > 1
          ? `${modifier.quantity}x ${modifier.nameSnapshot}`
          : modifier.nameSnapshot,
    })),
  }));
  return {
    type: 'ORDER_RECEIPT',
    title: 'Comanda de atendimento',
    issuedAt: new Date().toISOString(),
    layout: 'thermal-80mm',
    branch: order.brand ? { ...branch, name: order.brand.name } : branch,
    data: {
      orderId: order.id,
      receiptCode: code('A', order.id),
      orderCode: order.code ?? `#${order.id.slice(0, 6).toUpperCase()}`,
      billId,
      billCode: billId ? code('B', billId) : null,
      table: order.session?.table.code ?? null,
      registeredBy: author?.name ?? null,
      origin: order.origin,
      channelType: order.channel,
      customerName: textOrNull(order.customerName),
      orderNotes: textOrNull(order.fulfillmentNote),
      sentAt: order.sentAt.toISOString(),
      itemCount: items.reduce((count, item) => count + item.quantity, 0),
      items,
    },
    footer: ['Registro de pedido. O pagamento é conferido pelo caixa.'],
  };
}
