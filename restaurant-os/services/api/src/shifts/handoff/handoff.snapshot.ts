import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { JwtPayload } from '../../auth/auth.types';
import type { PrismaService } from '../../database/prisma.service';
import { listChargesNeedingAttention } from '../../payments/payment-attention.query';
import {
  HANDOFF_FRESH_MS,
  type HandoffDomain,
  type HandoffItem,
  type HandoffSnapshot,
} from './handoff.types';

export const HANDOFF_SOURCE_LIMIT = 50;
const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const role = (ref: string) => ({ kind: 'role' as const, ref });
/** Canonical bounded sources; the GET caller uses repeatable read. Mutation
 * handlers recheck them in the command transaction without locking operations. */
export async function readHandoffSnapshot(
  tx: Prisma.TransactionClient,
  user: JwtPayload & { branchId: string },
): Promise<HandoffSnapshot> {
  const tenantId = user.tenantId;
  const branchId = user.branchId;
  const take = HANDOFF_SOURCE_LIMIT + 1;
  const [bills, cash, charges, refunds, deliveries, tickets, incidents] =
    await Promise.all([
      tx.bill.findMany({
        where: {
          tenantId,
          branchId,
          status: { in: ['OPEN', 'PAYMENT_REQUESTED', 'PARTIALLY_PAID'] },
        },
        select: {
          id: true,
          status: true,
          updatedAt: true,
          totalCents: true,
          paidCents: true,
        },
        orderBy: { id: 'asc' },
        take,
      }),
      tx.cashRegister.findMany({
        where: { tenantId, branchId, status: 'OPEN' },
        select: { id: true, openedBy: true, updatedAt: true },
        orderBy: { id: 'asc' },
        take,
      }),
      // Reuse the canonical classification; provider IDs, errors and card data
      // returned internally by it never enter this minimized handoff receipt.
      listChargesNeedingAttention(tx as PrismaService, user, {
        page: 1,
        limit: take,
      }),
      tx.refundIntent.findMany({
        where: { tenantId, branchId, status: { not: 'SUCCEEDED' } },
        select: {
          id: true,
          status: true,
          updatedAt: true,
          paymentChargeId: true,
        },
        orderBy: { id: 'asc' },
        take,
      }),
      tx.deliveryOrder.findMany({
        where: {
          tenantId,
          branchId,
          OR: [
            { status: { in: ['PENDING', 'ASSIGNED', 'DISPATCHED'] } },
            { status: 'DELIVERED', settledAt: null },
          ],
        },
        select: {
          id: true,
          status: true,
          courierId: true,
          version: true,
          updatedAt: true,
          settledAt: true,
        },
        orderBy: { id: 'asc' },
        take,
      }),
      tx.kitchenTicket.findMany({
        where: {
          tenantId,
          branchId,
          status: { in: ['OPEN', 'IN_PREPARATION', 'READY'] },
        },
        select: {
          id: true,
          status: true,
          kitchenStationId: true,
          updatedAt: true,
        },
        orderBy: { id: 'asc' },
        take,
      }),
      tx.deliveryIncident.findMany({
        where: {
          tenantId,
          branchId,
          status: { in: ['OPEN', 'IN_REVIEW', 'ROUTED'] },
        },
        select: {
          id: true,
          deliveryId: true,
          status: true,
          version: true,
          updatedAt: true,
        },
        orderBy: { id: 'asc' },
        take,
      }),
    ]);
  charges.data.sort((a, b) => a.id.localeCompare(b.id));
  const moneyItems: HandoffItem[] = [
    ...bills.slice(0, HANDOFF_SOURCE_LIMIT).map((row) => ({
      id: row.id,
      label: 'Conta pendente',
      status: row.status,
      sourceRef: `bill:${row.id}`,
      destination: { section: 'billing' as const, entityId: row.id },
      responsible: role('cashier'),
    })),
    ...cash.slice(0, HANDOFF_SOURCE_LIMIT).map((row) => ({
      id: row.id,
      label: 'Caixa aberto',
      status: 'OPEN',
      sourceRef: `cash-register:${row.id}`,
      destination: { section: 'cash' as const, entityId: row.id },
      responsible: row.openedBy
        ? { kind: 'user' as const, ref: row.openedBy }
        : role('cashier'),
    })),
    ...charges.data.slice(0, HANDOFF_SOURCE_LIMIT).map((row) => ({
      id: row.id,
      label: 'Cobrança requer conferência',
      status: row.attention,
      sourceRef: `charge:${row.id}`,
      destination: {
        section: 'reports' as const,
        report: 'gateway' as const,
        entityId: row.id,
        attention: row.attention,
      },
      responsible: role('cashier'),
    })),
    ...refunds.slice(0, HANDOFF_SOURCE_LIMIT).map((row) => ({
      id: row.id,
      label: 'Devolução pendente',
      status: row.status,
      sourceRef: `refund:${row.id}`,
      destination: {
        section: 'reports' as const,
        report: 'gateway' as const,
        entityId: row.paymentChargeId,
      },
      responsible: role('cashier'),
    })),
  ];
  const domain = (
    key: HandoffDomain['key'],
    sources: string[],
    items: HandoffItem[],
    limited: boolean,
  ): HandoffDomain => ({
    key,
    status: limited ? 'unknown' : 'known',
    reason: limited ? 'limit' : null,
    sources,
    items,
  });
  const domains: HandoffDomain[] = [
    domain(
      'money',
      ['Bill', 'CashRegister', 'PaymentCharge:attention', 'RefundIntent'],
      moneyItems,
      bills.length > HANDOFF_SOURCE_LIMIT ||
        cash.length > HANDOFF_SOURCE_LIMIT ||
        charges.total > HANDOFF_SOURCE_LIMIT ||
        refunds.length > HANDOFF_SOURCE_LIMIT,
    ),
    domain(
      'delivery',
      [
        'DeliveryOrder:active-or-unsettled',
        'DeliveryIncident:open-review-routed',
      ],
      [
        ...deliveries
          .slice(0, HANDOFF_SOURCE_LIMIT)
          .map((row): HandoffItem => ({
            id: row.id,
            label:
              row.status === 'DELIVERED'
                ? 'Entrega aguarda acerto'
                : 'Entrega em andamento',
            status: row.status,
            sourceRef: `delivery:${row.id}`,
            destination: {
              section: 'delivery',
              entity: 'delivery',
              entityId: row.id,
            },
            responsible: row.courierId
              ? { kind: 'courier', ref: row.courierId }
              : role('dispatcher'),
          })),
        ...incidents.slice(0, HANDOFF_SOURCE_LIMIT).map((row) => ({
          id: row.id,
          label: 'Ocorrência de entrega pendente',
          status: row.status,
          sourceRef: `delivery-incident:${row.id}`,
          destination: {
            section: 'delivery' as const,
            entity: 'incident' as const,
            entityId: row.id,
          },
          responsible: role('dispatcher'),
        })),
      ],
      deliveries.length > HANDOFF_SOURCE_LIMIT ||
        incidents.length > HANDOFF_SOURCE_LIMIT,
    ),
    domain(
      'production',
      ['KitchenTicket:open-preparing-ready'],
      tickets.slice(0, HANDOFF_SOURCE_LIMIT).map((row) => ({
        id: row.id,
        label:
          row.status === 'READY'
            ? 'Comanda pronta para saída'
            : 'Comanda em produção',
        status: row.status,
        sourceRef: `kitchen-ticket:${row.id}`,
        destination: { section: 'kitchen', entityId: row.id },
        responsible: { kind: 'station', ref: row.kitchenStationId },
      })),
      tickets.length > HANDOFF_SOURCE_LIMIT,
    ),
  ];
  const observedAt = new Date();
  return {
    schemaVersion: 1,
    observedAt: observedAt.toISOString(),
    freshUntil: new Date(observedAt.getTime() + HANDOFF_FRESH_MS).toISOString(),
    version: hash({
      tenantId,
      branchId,
      bills,
      cash,
      charges: charges.data.map((row) => ({
        id: row.id,
        status: row.status,
        attention: row.attention,
        amountCents: row.amountCents,
        updatedAt: row.updatedAt,
        refund: row.refundIntent,
      })),
      refunds,
      deliveries,
      tickets,
      incidents,
      domains,
    }),
    domains,
  };
}

export function unavailableHandoffSnapshot(): HandoffSnapshot {
  const observedAt = new Date();
  return {
    schemaVersion: 1,
    observedAt: observedAt.toISOString(),
    freshUntil: observedAt.toISOString(),
    version: hash({ status: 'unavailable' }),
    domains: (['money', 'delivery', 'production'] as const).map((key) => ({
      key,
      status: 'unknown',
      reason: 'unavailable',
      sources: [],
      items: [],
    })),
  };
}
