import { Injectable } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { buildBrainFlow, type BrainFlow } from './brain-flow';

const ACTIVITY_WINDOW_MIN = 10;

export interface BrainStage {
  id: string;
  label: string;
  count: number;
}

export interface BrainState {
  capturedAt: Date;
  orders: {
    activeCount: number;
    createdLastHour: number;
    windowStartsAt: Date;
    windowEndsAt: Date;
  };
  riskLevel: string;
  pulse: number;
  stages: BrainStage[];
  flow: BrainFlow['edges'];
}

/**
 * Estado do "cérebro" operacional (Fase 8): estágios (das projeções) + fluxo
 * neural (eventos recentes). Deriva 100% do spine, só leitura, off-critical.
 */
@Injectable()
export class BrainService {
  constructor(private readonly prisma: PrismaService) {}

  async state(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<BrainState> {
    const since = new Date(now.getTime() - ACTIVITY_WINDOW_MIN * 60000);
    const where = { tenantId, branchId } as const;

    const [
      openSessions,
      activeOrders,
      ordersLastHour,
      inPrep,
      ready,
      awaitingPayment,
      openRegisters,
      snapshot,
      recentEvents,
    ] = await Promise.all([
      this.prisma.tableSessionStateView.count({
        where: { ...where, status: 'OPEN' },
      }),
      this.prisma.order.count({
        where: {
          ...where,
          status: {
            in: ['SENT', 'IN_PREPARATION', 'PARTIALLY_READY', 'READY'],
          },
        },
      }),
      this.prisma.order.count({
        where: {
          tenantId,
          branchId,
          status: { notIn: ['DRAFT', 'CANCELLED'] },
          createdAt: { gte: new Date(now.getTime() - 60 * 60_000), lte: now },
        },
      }),
      this.prisma.orderItemStateView.count({
        where: { ...where, status: 'IN_PREPARATION' },
      }),
      this.prisma.orderItemStateView.count({
        where: { ...where, status: 'READY' },
      }),
      this.prisma.billStateView.count({
        where: {
          ...where,
          status: { in: ['PAYMENT_REQUESTED', 'PARTIALLY_PAID'] },
        },
      }),
      this.prisma.cashRegisterStateView.count({
        where: { ...where, status: 'OPEN' },
      }),
      this.prisma.operationalMetricSnapshot.findFirst({
        where,
        orderBy: { capturedAt: 'desc' },
        select: { riskLevel: true },
      }),
      this.prisma.eventStoreEntry.groupBy({
        by: ['eventType'],
        where: { ...where, occurredAt: { gte: since } },
        _count: { eventType: true },
      }),
    ]);

    const flow = buildBrainFlow(
      recentEvents.map((e) => ({
        eventType: e.eventType,
        count: e._count.eventType,
      })),
    );

    return {
      capturedAt: now,
      orders: {
        activeCount: activeOrders,
        createdLastHour: ordersLastHour,
        windowStartsAt: new Date(now.getTime() - 60 * 60_000),
        windowEndsAt: now,
      },
      riskLevel: snapshot?.riskLevel ?? 'NORMAL',
      pulse: flow.pulse,
      stages: [
        { id: 'mesas', label: 'Mesas abertas', count: openSessions },
        { id: 'pedidos', label: 'Pedidos ativos', count: activeOrders },
        { id: 'cozinha', label: 'Em preparo', count: inPrep },
        { id: 'prontos', label: 'Prontos', count: ready },
        { id: 'contas', label: 'Aguardando pgto', count: awaitingPayment },
        { id: 'caixa', label: 'Caixas abertos', count: openRegisters },
      ],
      flow: flow.edges,
    };
  }
}
