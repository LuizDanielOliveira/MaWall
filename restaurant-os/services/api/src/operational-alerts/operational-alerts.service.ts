import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AlertSeverity, AlertStatus, Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  ALERT_MODULE_PERMISSIONS,
  MODULES,
  SEVERITY_ORDER,
  moduleOfType,
  type AlertModule,
} from './alert.constants';

export type AlertInput = {
  tenantId: string;
  branchId: string;
  type: string;
  severity: AlertSeverity;
  title: string;
  message: string;
  entity?: string | null;
  entityId?: string | null;
  metadata?: Record<string, unknown>;
};

const ACTIVE: AlertStatus[] = [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED];

@Injectable()
export class OperationalAlertsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
  ) {}

  /** Cria, ou atualiza se já existe um alerta ativo igual (anti-duplicidade). */
  async createOrUpdate(input: AlertInput) {
    const where: Prisma.OperationalAlertWhereInput = {
      tenantId: input.tenantId,
      branchId: input.branchId,
      type: input.type,
      entity: input.entity ?? null,
      entityId: input.entityId ?? null,
      status: { in: ACTIVE },
    };
    const existing = await this.prisma.operationalAlert.findFirst({ where });
    const metadata = {
      ...(input.metadata ?? {}),
      module: moduleOfType(input.type),
    };

    if (existing) {
      if (
        existing.severity === input.severity &&
        existing.message === input.message
      ) {
        return existing;
      }
      const updated = await this.prisma.operationalAlert.update({
        where: { id: existing.id },
        data: {
          severity: input.severity,
          title: input.title,
          message: input.message,
          metadata: this.toJson(metadata),
        },
      });
      this.emit(input.tenantId, input.branchId, 'operational_alert.updated', {
        alertId: updated.id,
      });
      return updated;
    }

    const created = await this.prisma.operationalAlert.create({
      data: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        type: input.type,
        severity: input.severity,
        status: AlertStatus.OPEN,
        title: input.title,
        message: input.message,
        entity: input.entity ?? null,
        entityId: input.entityId ?? null,
        metadata: this.toJson(metadata),
      },
    });
    this.emit(input.tenantId, input.branchId, 'operational_alert.created', {
      alertId: created.id,
      severity: created.severity,
      type: created.type,
    });
    return created;
  }

  /** Resolve automaticamente alertas ativos cuja condição não vale mais. */
  async resolveByReference(
    tenantId: string,
    branchId: string,
    types: string[],
    entity: string,
    entityId: string,
  ) {
    const result = await this.prisma.operationalAlert.updateMany({
      where: {
        tenantId,
        branchId,
        type: { in: types },
        entity,
        entityId,
        status: { in: ACTIVE },
      },
      data: { status: AlertStatus.RESOLVED, resolvedAt: new Date() },
    });
    if (result.count > 0) {
      this.emit(tenantId, branchId, 'operational_alert.resolved', {
        entity,
        entityId,
      });
    }
    return result.count;
  }

  /** Resolve alertas de um tipo cujo entityId não está mais na lista de ativos. */
  async resolveStale(
    tenantId: string,
    branchId: string,
    types: string[],
    activeEntityIds: string[],
  ) {
    const result = await this.prisma.operationalAlert.updateMany({
      where: {
        tenantId,
        branchId,
        type: { in: types },
        status: { in: ACTIVE },
        entityId: { notIn: activeEntityIds.length ? activeEntityIds : ['__none__'] },
      },
      data: { status: AlertStatus.RESOLVED, resolvedAt: new Date() },
    });
    if (result.count > 0) {
      this.emit(tenantId, branchId, 'operational_alert.resolved', { types });
    }
    return result.count;
  }

  async list(
    user: JwtPayload,
    query: {
      status?: AlertStatus;
      severity?: AlertSeverity;
      module?: AlertModule;
    },
  ) {
    const branchId = this.getBranchId(user);
    const allowed = this.allowedModules(await this.userPermissions(user.sub));

    const alerts = await this.prisma.operationalAlert.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        ...(query.status ? { status: query.status } : { status: { in: ACTIVE } }),
        ...(query.severity ? { severity: query.severity } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });

    return alerts
      .map((alert) => ({ ...alert, module: moduleOfType(alert.type) }))
      .filter((alert) => allowed.has(alert.module))
      .filter((alert) => !query.module || alert.module === query.module)
      .sort(
        (a, b) =>
          SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      );
  }

  async summary(user: JwtPayload) {
    const branchId = this.getBranchId(user);
    const allowed = this.allowedModules(await this.userPermissions(user.sub));
    const alerts = await this.prisma.operationalAlert.findMany({
      where: { tenantId: user.tenantId, branchId, status: { in: ACTIVE } },
      select: { type: true, severity: true },
    });

    const visible = alerts.filter((a) => allowed.has(moduleOfType(a.type)));
    const byModule = {} as Record<AlertModule, number>;
    const bySeverity: Record<AlertSeverity, number> = {
      CRITICAL: 0,
      WARNING: 0,
      INFO: 0,
    };
    for (const module of MODULES) byModule[module] = 0;
    for (const alert of visible) {
      byModule[moduleOfType(alert.type)] += 1;
      bySeverity[alert.severity] += 1;
    }

    return {
      totalOpen: visible.length,
      totalCritical: bySeverity.CRITICAL,
      totalWarning: bySeverity.WARNING,
      byModule,
      bySeverity,
    };
  }

  async acknowledge(user: JwtPayload, id: string) {
    return this.transition(user, id, AlertStatus.ACKNOWLEDGED, 'alert.acknowledged', {
      acknowledgedBy: user.sub,
      acknowledgedAt: new Date(),
    });
  }

  async resolve(user: JwtPayload, id: string) {
    return this.transition(user, id, AlertStatus.RESOLVED, 'alert.resolved', {
      resolvedBy: user.sub,
      resolvedAt: new Date(),
    });
  }

  async dismiss(user: JwtPayload, id: string) {
    return this.transition(user, id, AlertStatus.DISMISSED, 'alert.dismissed', {
      resolvedBy: user.sub,
      resolvedAt: new Date(),
    });
  }

  private async transition(
    user: JwtPayload,
    id: string,
    status: AlertStatus,
    action: string,
    extra: Prisma.OperationalAlertUpdateInput,
  ) {
    const branchId = this.getBranchId(user);
    const alert = await this.prisma.operationalAlert.findFirst({
      where: { id, tenantId: user.tenantId, branchId },
    });
    if (!alert) throw new NotFoundException('Alerta não encontrado.');
    if (
      alert.status === AlertStatus.RESOLVED ||
      alert.status === AlertStatus.DISMISSED
    ) {
      throw new BadRequestException('Este alerta já foi encerrado.');
    }

    const updated = await this.prisma.operationalAlert.update({
      where: { id },
      data: { status, ...extra },
    });
    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action,
      entity: 'OperationalAlert',
      entityId: id,
      metadata: this.toJson({
        type: alert.type,
        severity: alert.severity,
        statusBefore: alert.status,
        statusAfter: status,
      }),
    });
    this.emit(user.tenantId, branchId, 'operational_alert.updated', { alertId: id });
    return { ...updated, module: moduleOfType(updated.type) };
  }

  private async userPermissions(userId: string): Promise<Set<string>> {
    const roles = await this.prisma.userRole.findMany({
      where: { userId },
      select: {
        role: { select: { permissions: { select: { permission: { select: { key: true } } } } } },
      },
    });
    const set = new Set<string>();
    for (const userRole of roles) {
      for (const rp of userRole.role.permissions) set.add(rp.permission.key);
    }
    return set;
  }

  private allowedModules(permissions: Set<string>) {
    const set = new Set<AlertModule>();
    for (const module of MODULES) {
      const required = ALERT_MODULE_PERMISSIONS[module];
      if (required.length === 0 || required.some((p) => permissions.has(p))) {
        set.add(module);
      }
    }
    return set;
  }

  private emit(
    tenantId: string,
    branchId: string,
    event: string,
    data: unknown,
  ) {
    this.realtimeService.emitToBranch(tenantId, branchId, event, data);
    this.realtimeService.emitToBranch(
      tenantId,
      branchId,
      'operational_alert.summary_updated',
      {},
    );
  }

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa.');
    }
    return user.branchId;
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
