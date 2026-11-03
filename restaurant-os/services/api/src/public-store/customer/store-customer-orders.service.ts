import { Injectable } from '@nestjs/common';
// Importe de VALOR, e nao `import type`: o Nest injeta por `design:paramtypes`.
import { ConfigService } from '@nestjs/config';
import { OrderChannel, StorefrontSlugStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { journeyStepOf, type JourneyStep } from '../public-order-tracking';
import { derivedTrackingTokenForHash } from '../public-order.service';
import { publicStoreTokenKeyring } from '../public-store-token-keyring';
import {
  maskPhoneE164,
  normalizeBrazilianMobile,
} from './store-customer-phone';

/** Os ultimos 20 pedidos da conta, na rede inteira (plano §3.2). */
export const ME_ORDERS_LIMIT = 20;
const ITEMS_TEXT_MAX = 120;

export type StoreCustomerOrderView = {
  /** Reconstruido do id do ticket (`derivedTrackingToken`); `null` se nao derivavel. */
  trackingToken: string | null;
  branchSlug: string | null;
  branchLabel: string | null;
  displayCode: string | null;
  placedAt: string;
  totalCents: number;
  fulfillment: 'PICKUP' | 'DELIVERY' | 'TABLE';
  serviceMode: 'TABLE' | null;
  itemsText: string;
  lines: CustomerReorderLine[] | null;
  journeyStep: JourneyStep;
  rating: number | null;
  /** O telefone digitado NO PEDIDO, mascarado — nunca o cru (S-09). */
  phoneMasked: string;
};

type SnapshotLineLike = { name?: unknown; quantity?: unknown };

/**
 * "MEUS PEDIDOS" — pelo VINCULO DA CONTA, e nunca pelo telefone (S-09).
 *
 * `PublicOrderTicket.storeCustomerAccountId` e gravado no `POST /orders` sob um
 * Bearer valido; e a UNICA ponte entre conta e pedido. Uma busca por
 * `customerPhone` devolveria pedidos de OUTRAS pessoas que digitaram aquele
 * numero (erro de digitacao, numero de familia, numero reciclado) — cada um
 * com nome, endereco e coordenada. Este arquivo nao tem `customerPhone` em
 * `where` nenhum, e o spec dele faz o grep negativo.
 *
 * ATRAVESSA FILIAIS DE PROPOSITO: a conta e da rede. A leitura dos tickets e a
 * unica de tenant inteiro (allowlist D24, identidade `storeCustomerAccountId`);
 * tudo o que a completa — filial, slug, pedido interno, corrida, avaliacao —
 * e lido POR FILIAL com `tenantId` + `branchId` literais, agrupando os tickets
 * pela filial deles. Sao poucos ida-e-volta (≤ 20 tickets, poucas filiais) e
 * nenhum `include`.
 */
@Injectable()
export class StoreCustomerOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async listForAccount(input: {
    tenantId: string;
    accountId: string;
  }): Promise<StoreCustomerOrderView[]> {
    const tickets = await this.prisma.publicOrderTicket.findMany({
      where: {
        tenantId: input.tenantId,
        storeCustomerAccountId: input.accountId,
      },
      orderBy: { createdAt: 'desc' },
      take: ME_ORDERS_LIMIT,
      select: {
        id: true,
        branchId: true,
        brandId: true,
        status: true,
        channel: true,
        totalCents: true,
        createdAt: true,
        reviewedAt: true,
        rejectReason: true,
        orderId: true,
        customerPhone: true,
        itemsSnapshot: true,
        trackingTokenHash: true,
        releasedToStoreAt: true,
        scheduledFor: true,
        tableId: true,
      },
    });
    if (tickets.length === 0) return [];

    const keyring = publicStoreTokenKeyring(this.config);
    const byBranch = new Map<string, typeof tickets>();
    for (const ticket of tickets) {
      const list = byBranch.get(ticket.branchId) ?? [];
      list.push(ticket);
      byBranch.set(ticket.branchId, list);
    }

    const views = new Map<string, StoreCustomerOrderView>();
    for (const [branchId, branchTickets] of byBranch) {
      const orderIds = branchTickets
        .map((ticket) => ticket.orderId)
        .filter((id): id is string => typeof id === 'string');
      const ticketIds = branchTickets.map((ticket) => ticket.id);

      // Pedido de marca volta para a loja dela, com o nome dela.
      const brandIds = [
        ...new Set(
          branchTickets
            .map((ticket) => ticket.brandId)
            .filter((id): id is string => Boolean(id)),
        ),
      ];
      const [brandRows, brandSlugs] = brandIds.length
        ? await Promise.all([
            this.prisma.brand.findMany({
              where: {
                tenantId: input.tenantId,
                branchId,
                id: { in: brandIds },
              },
              select: { id: true, name: true },
            }),
            this.prisma.branchStorefrontSlug.findMany({
              where: {
                tenantId: input.tenantId,
                branchId,
                brandId: { in: brandIds },
                status: StorefrontSlugStatus.ACTIVE,
                // Marca fora do ar responde 404: nao ha para onde levar.
                brand: { isActive: true },
              },
              select: { brandId: true, slug: true },
            }),
          ])
        : [[], []];
      const brandNameOf = new Map(brandRows.map((row) => [row.id, row.name]));
      const brandSlugOf = new Map(
        brandSlugs.map((row) => [row.brandId, row.slug]),
      );

      const [branch, slugRow, orders, deliveries, reviews] = await Promise.all([
        this.prisma.branch.findFirst({
          where: { tenantId: input.tenantId, id: branchId },
          select: { name: true, publicStoreLabel: true },
        }),
        this.prisma.branchStorefrontSlug.findFirst({
          where: {
            tenantId: input.tenantId,
            branchId,
            brandId: null,
            status: StorefrontSlugStatus.ACTIVE,
          },
          select: { slug: true },
          orderBy: [{ createdAt: 'asc' }],
        }),
        orderIds.length === 0
          ? Promise.resolve([])
          : this.prisma.order.findMany({
              where: {
                tenantId: input.tenantId,
                branchId,
                id: { in: orderIds },
              },
              select: { id: true, status: true, code: true },
            }),
        orderIds.length === 0
          ? Promise.resolve([])
          : this.prisma.deliveryOrder.findMany({
              where: {
                tenantId: input.tenantId,
                branchId,
                orderId: { in: orderIds },
              },
              select: { orderId: true, status: true },
            }),
        this.prisma.storeOrderReview.findMany({
          where: {
            tenantId: input.tenantId,
            branchId,
            ticketId: { in: ticketIds },
          },
          select: { ticketId: true, rating: true },
        }),
      ]);

      const orderById = new Map(orders.map((order) => [order.id, order]));
      const deliveryByOrder = new Map(
        deliveries.map((delivery) => [delivery.orderId, delivery]),
      );
      const ratingByTicket = new Map(
        reviews.map((review) => [review.ticketId, review.rating]),
      );

      for (const ticket of branchTickets) {
        const order = ticket.orderId ? orderById.get(ticket.orderId) : null;
        const delivery = ticket.orderId
          ? deliveryByOrder.get(ticket.orderId)
          : null;
        const journeyStep = journeyStepOf({
          ticket: {
            status: ticket.status,
            channel: ticket.channel,
            totalCents: ticket.totalCents,
            createdAt: ticket.createdAt,
            reviewedAt: ticket.reviewedAt,
            rejectReason: ticket.rejectReason,
            releasedToStoreAt: ticket.releasedToStoreAt,
            scheduledFor: ticket.scheduledFor,
          },
          order: order ? { status: order.status, code: order.code } : null,
          delivery: delivery
            ? {
                status: delivery.status,
                promisedAt: null,
                promisedDeadlineAt: null,
              }
            : null,
          prepMinutes: null,
          charge: null,
        });
        const isTable =
          ticket.channel === OrderChannel.DINE_IN || ticket.tableId !== null;
        views.set(ticket.id, {
          trackingToken:
            derivedTrackingTokenForHash(
              ticket.id,
              ticket.trackingTokenHash,
              keyring.verification,
            )?.token ?? null,
          branchSlug: ticket.brandId
            ? (brandSlugOf.get(ticket.brandId) ?? null)
            : (slugRow?.slug ?? null),
          branchLabel: ticket.brandId
            ? (brandNameOf.get(ticket.brandId) ?? null)
            : (branch?.publicStoreLabel ?? branch?.name ?? null),
          displayCode: order?.code ?? null,
          placedAt: ticket.createdAt.toISOString(),
          totalCents: ticket.totalCents,
          fulfillment: isTable
            ? 'TABLE'
            : ticket.channel === OrderChannel.DELIVERY
              ? 'DELIVERY'
              : 'PICKUP',
          serviceMode: isTable ? 'TABLE' : null,
          itemsText: itemsTextOf(ticket.itemsSnapshot),
          lines: reorderLinesOf(ticket.itemsSnapshot),
          journeyStep,
          rating: ratingByTicket.get(ticket.id) ?? null,
          // O ticket guarda o telefone como o cliente digitou (sanitizado, sem
          // `+55`); normaliza antes de mascarar para a tela ler o mesmo formato
          // do perfil. Forma irreconhecivel sai como `•••`, nunca crua.
          phoneMasked: maskPhoneE164(
            normalizeBrazilianMobile(ticket.customerPhone) ?? '',
          ),
        });
      }
    }

    // A ordem de chegada (mais novo primeiro) e a do `findMany`; o `Map` por
    // filial a perderia.
    return tickets
      .map((ticket) => views.get(ticket.id))
      .filter((view): view is StoreCustomerOrderView => view !== undefined);
  }
}

export type CustomerReorderLine = {
  productId: string;
  name: string;
  quantity: number;
  note: string | null;
  modifiers: Array<{ modifierId: string; quantity: number }>;
};
/** Presentation-only historical choices. Current catalog and server pricing decide the new order. */
export function reorderLinesOf(
  snapshot: unknown,
): CustomerReorderLine[] | null {
  if (!Array.isArray(snapshot) || !snapshot.length || snapshot.length > 50)
    return null;
  const result: CustomerReorderLine[] = [];
  for (const entry of snapshot) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry))
      return null;
    const row = entry as Record<string, unknown>;
    if (
      typeof row.productId !== 'string' ||
      !row.productId.length ||
      row.productId.length > 64 ||
      typeof row.name !== 'string' ||
      !row.name.trim() ||
      !Number.isInteger(row.quantity) ||
      Number(row.quantity) < 1 ||
      Number(row.quantity) > 20
    )
      return null;
    if (
      row.note != null &&
      (typeof row.note !== 'string' || row.note.length > 280)
    )
      return null;
    const modifiers: CustomerReorderLine['modifiers'] = [];
    if (
      row.modifiers !== undefined &&
      (!Array.isArray(row.modifiers) || row.modifiers.length > 20)
    )
      return null;
    for (const value of Array.isArray(row.modifiers) ? row.modifiers : []) {
      if (!value || typeof value !== 'object' || Array.isArray(value))
        return null;
      const modifier = value as Record<string, unknown>;
      if (
        typeof modifier.modifierId !== 'string' ||
        !modifier.modifierId.length ||
        modifier.modifierId.length > 64 ||
        !Number.isInteger(modifier.quantity) ||
        Number(modifier.quantity) < 1 ||
        Number(modifier.quantity) > 10
      )
        return null;
      modifiers.push({
        modifierId: modifier.modifierId,
        quantity: Number(modifier.quantity),
      });
    }
    result.push({
      productId: row.productId,
      name: row.name.trim().slice(0, 240),
      quantity: Number(row.quantity),
      note: typeof row.note === 'string' ? row.note : null,
      modifiers,
    });
  }
  return result;
}

/** "2x Pizza calabresa, 1x Refri 2L" — nunca a nota do item (texto livre). */
export function itemsTextOf(snapshot: unknown): string {
  if (!Array.isArray(snapshot)) return '';
  const parts: string[] = [];
  for (const line of snapshot as SnapshotLineLike[]) {
    if (!line || typeof line !== 'object') continue;
    const name = typeof line.name === 'string' ? line.name.trim() : '';
    if (!name) continue;
    const quantity =
      typeof line.quantity === 'number' && Number.isFinite(line.quantity)
        ? Math.max(1, Math.trunc(line.quantity))
        : 1;
    parts.push(`${quantity}x ${name}`);
  }
  const text = parts.join(', ');
  return text.length > ITEMS_TEXT_MAX
    ? `${text.slice(0, ITEMS_TEXT_MAX - 1)}…`
    : text;
}
