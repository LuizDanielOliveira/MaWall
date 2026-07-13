import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AlertSeverity,
  KitchenTicketStatus,
  ReservationStatus,
  TableSessionStatus,
  TableStatus,
  WaitlistStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { SettingsService } from '../settings/settings.service';
import { OperationalAlertsService } from './operational-alerts.service';

const SCAN_INTERVAL_MS = 60_000;

/**
 * Janela operacional: além disso, uma reserva atrasada ou uma espera na fila
 * deixam de ser "problema atual" e viram pendência abandonada → o sistema
 * encerra o registro automaticamente (no-show / expirada) em vez de alertar
 * eternamente com minutos absurdos.
 */
const STALE_OPERATIONAL_MIN = 6 * 60;

@Injectable()
export class AlertsEngineService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AlertsEngineService.name);
  private bootTimer: ReturnType<typeof setTimeout> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
    private readonly alerts: OperationalAlertsService,
    private readonly audit: AuditLogService,
  ) {}

  onModuleInit() {
    if (this.config.get<string>('ALERTS_ENGINE_ENABLED', 'auto') === 'false') {
      this.logger.log('Alerts engine desabilitado (flag)');
      return;
    }
    // Primeira varredura logo apos o boot, depois a cada minuto.
    this.bootTimer = setTimeout(() => void this.runAllChecks(), 8_000);
    this.timer = setInterval(() => void this.runAllChecks(), SCAN_INTERVAL_MS);
    this.bootTimer.unref?.();
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.bootTimer) {
      clearTimeout(this.bootTimer);
      this.bootTimer = null;
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runAllChecks() {
    if (this.running) return;
    this.running = true;
    try {
      const branches = await this.prisma.branch.findMany({
        select: { id: true, tenantId: true },
      });
      for (const branch of branches) {
        const settings = await this.settingsService.ensureBranchSettings(
          branch.tenantId,
          branch.id,
        );
        if (!settings.enableOperationalAlerts) continue;
        const ctx = { tenantId: branch.tenantId, branchId: branch.id };
        await this.checkLateTickets(ctx, settings);
        await this.checkTables(ctx, settings);
        await this.checkLowStock(ctx, settings);
        await this.checkReservations(ctx, settings);
        await this.checkWaitlist(ctx, settings);
      }
    } catch (error) {
      this.logger.error('Falha na varredura de alertas', error as Error);
    } finally {
      this.running = false;
    }
  }

  // ---- Cozinha / Bar atrasados ------------------------------------------

  private async checkLateTickets(
    ctx: Ctx,
    settings: {
      lateOrderThresholdMinutes: number;
      criticalOrderThresholdMinutes: number;
    },
  ) {
    const tickets = await this.prisma.kitchenTicket.findMany({
      where: {
        ...ctx,
        status: {
          in: [KitchenTicketStatus.OPEN, KitchenTicketStatus.IN_PREPARATION],
        },
      },
      select: {
        id: true,
        createdAt: true,
        kitchenStation: { select: { type: true } },
        order: {
          select: {
            session: {
              select: { table: { select: { code: true, name: true } } },
            },
          },
        },
      },
    });

    const kitchenLate: string[] = [];
    const kitchenCritical: string[] = [];
    const barLate: string[] = [];
    const barCritical: string[] = [];
    for (const ticket of tickets) {
      const minutes = minutesSince(ticket.createdAt);
      if (minutes < settings.lateOrderThresholdMinutes) continue;
      const critical = minutes >= settings.criticalOrderThresholdMinutes;
      const isBar = ticket.kitchenStation.type === 'BAR';
      const type = isBar
        ? critical
          ? 'BAR_TICKET_CRITICAL'
          : 'BAR_TICKET_LATE'
        : critical
          ? 'KITCHEN_TICKET_CRITICAL'
          : 'KITCHEN_TICKET_LATE';
      if (type === 'BAR_TICKET_CRITICAL') barCritical.push(ticket.id);
      else if (type === 'BAR_TICKET_LATE') barLate.push(ticket.id);
      else if (type === 'KITCHEN_TICKET_CRITICAL')
        kitchenCritical.push(ticket.id);
      else kitchenLate.push(ticket.id);
      const label = tableLabel(ticket.order?.session?.table);
      await this.alerts.createOrUpdate({
        ...ctx,
        type,
        severity: critical ? AlertSeverity.CRITICAL : AlertSeverity.WARNING,
        title: critical
          ? `Pedido crítico ${isBar ? 'no bar' : 'na produção'}`
          : `Pedido atrasado ${isBar ? 'no bar' : 'na produção'}`,
        message: `${label} está há ${minutes} min ${isBar ? 'no bar' : 'em produção'}.`,
        entity: 'KitchenTicket',
        entityId: ticket.id,
        metadata: {
          elapsedMinutes: minutes,
          stationType: ticket.kitchenStation.type,
        },
      });
    }
    await this.alerts.resolveStale(
      ctx.tenantId,
      ctx.branchId,
      ['KITCHEN_TICKET_LATE'],
      kitchenLate,
    );
    await this.alerts.resolveStale(
      ctx.tenantId,
      ctx.branchId,
      ['KITCHEN_TICKET_CRITICAL'],
      kitchenCritical,
    );
    await this.alerts.resolveStale(
      ctx.tenantId,
      ctx.branchId,
      ['BAR_TICKET_LATE'],
      barLate,
    );
    await this.alerts.resolveStale(
      ctx.tenantId,
      ctx.branchId,
      ['BAR_TICKET_CRITICAL'],
      barCritical,
    );
  }

  // ---- Mesas -------------------------------------------------------------

  private async checkTables(
    ctx: Ctx,
    settings: {
      occupiedTableAlertMinutes: number;
      waitingPaymentAlertMinutes: number;
      dirtyTableAlertMinutes: number;
    },
  ) {
    const tables = await this.prisma.restaurantTable.findMany({
      where: { ...ctx },
      select: {
        id: true,
        code: true,
        name: true,
        status: true,
        updatedAt: true,
        sessions: {
          where: { status: TableSessionStatus.OPEN },
          select: { openedAt: true },
          take: 1,
          orderBy: { openedAt: 'desc' },
        },
      },
    });

    const occupied: string[] = [];
    const waiting: string[] = [];
    const dirty: string[] = [];

    for (const table of tables) {
      const label = tableLabel(table);
      if (
        table.status === TableStatus.WAITING_PAYMENT &&
        settings.waitingPaymentAlertMinutes > 0 &&
        minutesSince(table.updatedAt) >= settings.waitingPaymentAlertMinutes
      ) {
        waiting.push(table.id);
        await this.alerts.createOrUpdate({
          ...ctx,
          type: 'TABLE_WAITING_PAYMENT_TOO_LONG',
          severity: AlertSeverity.WARNING,
          title: 'Conta aguardando pagamento',
          message: `${label} está aguardando pagamento há ${minutesSince(table.updatedAt)} min.`,
          entity: 'RestaurantTable',
          entityId: table.id,
        });
      }

      if (
        table.status === TableStatus.DIRTY &&
        settings.dirtyTableAlertMinutes > 0 &&
        minutesSince(table.updatedAt) >= settings.dirtyTableAlertMinutes
      ) {
        dirty.push(table.id);
        await this.alerts.createOrUpdate({
          ...ctx,
          type: 'TABLE_DIRTY_TOO_LONG',
          severity: AlertSeverity.INFO,
          title: 'Mesa suja',
          message: `${label} está suja há ${minutesSince(table.updatedAt)} min.`,
          entity: 'RestaurantTable',
          entityId: table.id,
        });
      }

      const openedAt = table.sessions[0]?.openedAt;
      if (
        openedAt &&
        settings.occupiedTableAlertMinutes > 0 &&
        minutesSince(openedAt) >= settings.occupiedTableAlertMinutes
      ) {
        occupied.push(table.id);
        await this.alerts.createOrUpdate({
          ...ctx,
          type: 'TABLE_OCCUPIED_TOO_LONG',
          severity: AlertSeverity.INFO,
          title: 'Mesa ocupada há muito tempo',
          message: `${label} está ocupada há ${formatElapsed(minutesSince(openedAt))}.`,
          entity: 'RestaurantTable',
          entityId: table.id,
        });
      }
    }

    await this.alerts.resolveStale(
      ctx.tenantId,
      ctx.branchId,
      ['TABLE_WAITING_PAYMENT_TOO_LONG'],
      waiting,
    );
    await this.alerts.resolveStale(
      ctx.tenantId,
      ctx.branchId,
      ['TABLE_DIRTY_TOO_LONG'],
      dirty,
    );
    await this.alerts.resolveStale(
      ctx.tenantId,
      ctx.branchId,
      ['TABLE_OCCUPIED_TOO_LONG'],
      occupied,
    );
  }

  // ---- Estoque -----------------------------------------------------------

  private async checkLowStock(
    ctx: Ctx,
    settings: { lowStockAlertEnabled: boolean },
  ) {
    if (!settings.lowStockAlertEnabled) {
      await this.alerts.resolveStale(
        ctx.tenantId,
        ctx.branchId,
        ['LOW_STOCK', 'OUT_OF_STOCK'],
        [],
      );
      return;
    }
    const ingredients = await this.prisma.ingredient.findMany({
      where: { ...ctx, isActive: true },
      select: {
        id: true,
        name: true,
        unit: true,
        currentStock: true,
        minimumStock: true,
      },
    });

    const low: string[] = [];
    const out: string[] = [];
    for (const ing of ingredients) {
      const current = Number(ing.currentStock);
      const min = Number(ing.minimumStock);
      if (current <= 0) {
        out.push(ing.id);
        await this.alerts.createOrUpdate({
          ...ctx,
          type: 'OUT_OF_STOCK',
          severity: AlertSeverity.CRITICAL,
          title: 'Ingrediente zerado',
          message: `${ing.name} está sem estoque.`,
          entity: 'Ingredient',
          entityId: ing.id,
          metadata: { current, min },
        });
      } else if (current <= min) {
        low.push(ing.id);
        await this.alerts.createOrUpdate({
          ...ctx,
          type: 'LOW_STOCK',
          severity: AlertSeverity.WARNING,
          title: 'Estoque baixo',
          message: `${ing.name} está abaixo do mínimo: ${current} ${ing.unit} (mín. ${min}).`,
          entity: 'Ingredient',
          entityId: ing.id,
          metadata: { current, min },
        });
      }
    }
    await this.alerts.resolveStale(
      ctx.tenantId,
      ctx.branchId,
      ['OUT_OF_STOCK'],
      out,
    );
    await this.alerts.resolveStale(
      ctx.tenantId,
      ctx.branchId,
      ['LOW_STOCK'],
      low,
    );
  }

  // ---- Reservas ----------------------------------------------------------

  private async checkReservations(
    ctx: Ctx,
    settings: {
      reservationArrivalToleranceMinutes: number;
      reservationNoShowAfterMinutes: number;
    },
  ) {
    const now = Date.now();
    const horizon = new Date(now + 60 * 60_000);
    const reservations = await this.prisma.reservation.findMany({
      where: {
        ...ctx,
        status: ReservationStatus.CONFIRMED,
        startsAt: { lte: horizon },
      },
      select: { id: true, name: true, partySize: true, startsAt: true },
    });

    const upcoming: string[] = [];
    const delayed: string[] = [];
    const noShow: string[] = [];
    for (const r of reservations) {
      const diffMin = Math.round((r.startsAt.getTime() - now) / 60_000);
      const lateBy = -diffMin;
      // Reserva muito atrasada (fora da janela operacional) = abandonada:
      // encerra como no-show automaticamente, sem alerta vivo.
      if (lateBy >= STALE_OPERATIONAL_MIN) {
        await this.prisma.reservation.update({
          where: { id: r.id },
          data: { status: ReservationStatus.NO_SHOW },
        });
        await this.audit.create({
          tenantId: ctx.tenantId,
          branchId: ctx.branchId,
          action: 'reservation.auto_no_show',
          entity: 'Reservation',
          entityId: r.id,
          metadata: {
            lateMinutes: lateBy,
            reason: 'stale_confirmed_reservation',
          },
        });
        continue;
      }
      if (lateBy >= settings.reservationNoShowAfterMinutes) {
        noShow.push(r.id);
        await this.alerts.createOrUpdate({
          ...ctx,
          type: 'RESERVATION_NO_SHOW_SUGGESTED',
          severity: AlertSeverity.WARNING,
          title: 'Possível no-show',
          message: `Reserva de ${r.name} está atrasada há ${lateBy} min. Avalie marcar no-show.`,
          entity: 'Reservation',
          entityId: r.id,
        });
      } else if (lateBy >= settings.reservationArrivalToleranceMinutes) {
        delayed.push(r.id);
        await this.alerts.createOrUpdate({
          ...ctx,
          type: 'RESERVATION_ARRIVAL_DELAYED',
          severity: AlertSeverity.WARNING,
          title: 'Reserva atrasada',
          message: `Reserva de ${r.name} (${r.partySize}p) está atrasada há ${lateBy} min.`,
          entity: 'Reservation',
          entityId: r.id,
        });
      } else if (diffMin >= 0 && diffMin <= 30) {
        upcoming.push(r.id);
        await this.alerts.createOrUpdate({
          ...ctx,
          type: 'RESERVATION_UPCOMING',
          severity: AlertSeverity.INFO,
          title: 'Reserva chegando',
          message: `Reserva de ${r.name} (${r.partySize}p) chega em ${diffMin} min.`,
          entity: 'Reservation',
          entityId: r.id,
        });
      }
    }
    await this.alerts.resolveStale(
      ctx.tenantId,
      ctx.branchId,
      ['RESERVATION_UPCOMING'],
      upcoming,
    );
    await this.alerts.resolveStale(
      ctx.tenantId,
      ctx.branchId,
      ['RESERVATION_ARRIVAL_DELAYED'],
      delayed,
    );
    await this.alerts.resolveStale(
      ctx.tenantId,
      ctx.branchId,
      ['RESERVATION_NO_SHOW_SUGGESTED'],
      noShow,
    );
  }

  // ---- Fila --------------------------------------------------------------

  private async checkWaitlist(ctx: Ctx, _settings: unknown) {
    void _settings;
    const entries = await this.prisma.waitlistEntry.findMany({
      where: { ...ctx, status: WaitlistStatus.WAITING },
      select: {
        id: true,
        name: true,
        quotedWaitMinutes: true,
        createdAt: true,
      },
    });
    const active: string[] = [];
    for (const entry of entries) {
      const waited = minutesSince(entry.createdAt);
      const quote = entry.quotedWaitMinutes ?? 30;
      // Espera fora da janela operacional = cliente foi embora: expira a entrada
      // automaticamente, sem alerta vivo com minutos absurdos.
      if (waited >= STALE_OPERATIONAL_MIN) {
        await this.prisma.waitlistEntry.update({
          where: { id: entry.id },
          data: { status: WaitlistStatus.EXPIRED },
        });
        await this.audit.create({
          tenantId: ctx.tenantId,
          branchId: ctx.branchId,
          action: 'waitlist.auto_expired',
          entity: 'WaitlistEntry',
          entityId: entry.id,
          metadata: { waitedMinutes: waited, reason: 'stale_waitlist_entry' },
        });
        continue;
      }
      if (waited < quote) continue;
      active.push(entry.id);
      await this.alerts.createOrUpdate({
        ...ctx,
        type: 'WAITLIST_WAITING_TOO_LONG',
        severity: AlertSeverity.WARNING,
        title: 'Cliente esperando demais',
        message: `${entry.name} está na fila há ${waited} min (previsão ${quote} min).`,
        entity: 'WaitlistEntry',
        entityId: entry.id,
      });
    }
    await this.alerts.resolveStale(
      ctx.tenantId,
      ctx.branchId,
      ['WAITLIST_WAITING_TOO_LONG'],
      active,
    );
  }
}

type Ctx = { tenantId: string; branchId: string };

function minutesSince(date: Date): number {
  return Math.max(0, Math.floor((Date.now() - date.getTime()) / 60_000));
}

function formatElapsed(minutes: number): string {
  if (minutes < 60) return `${minutes}min`;
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}`;
}

function tableLabel(
  table: { code: string; name: string | null } | null | undefined,
): string {
  if (!table) return 'Mesa';
  return table.name ?? `Mesa ${table.code}`;
}
