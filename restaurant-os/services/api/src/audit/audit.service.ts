import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuditActorContextService } from './audit-actor-context.service';

export type CreateAuditLogInput = {
  id?: string;
  tenantId: string;
  branchId?: string | null;
  userId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  before?: Prisma.InputJsonValue;
  after?: Prisma.InputJsonValue;
  metadata?: Prisma.InputJsonValue;
};

@Injectable()
export class AuditLogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly actorContext: AuditActorContextService = new AuditActorContextService(),
  ) {}

  async create(input: CreateAuditLogInput) {
    return this.createWithin(this.prisma, input);
  }

  async createWithin(
    tx: Prisma.TransactionClient | PrismaService,
    input: CreateAuditLogInput,
  ) {
    const attributed = this.actorContext.attribute(input);
    return tx.auditLog.create({
      data: {
        ...(attributed.id ? { id: attributed.id } : {}),
        tenantId: attributed.tenantId,
        branchId: attributed.branchId ?? null,
        userId: attributed.userId ?? null,
        action: attributed.action,
        entity: attributed.entity,
        entityId: attributed.entityId ?? null,
        before: attributed.before,
        after: attributed.after,
        metadata: attributed.metadata,
      },
    });
  }

  /** Leitura da trilha de auditoria (rastreabilidade), escopada à filial. */
  async findMany(
    tenantId: string,
    branchId: string | null,
    filters: {
      entity?: string;
      entityId?: string;
      action?: string;
      userId?: string;
      limit?: number;
    } = {},
  ) {
    const take = Math.min(Math.max(filters.limit ?? 50, 1), 200);
    const logs = await this.prisma.auditLog.findMany({
      where: {
        tenantId,
        ...(branchId ? { branchId } : {}),
        ...(filters.entity ? { entity: filters.entity } : {}),
        ...(filters.entityId ? { entityId: filters.entityId } : {}),
        ...(filters.action ? { action: { contains: filters.action } } : {}),
        ...(filters.userId ? { userId: filters.userId } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take,
    });

    const userIds = [
      ...new Set(
        logs.map((log) => log.userId).filter((id): id is string => Boolean(id)),
      ),
    ];
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, name: true },
    });
    const nameById = new Map(users.map((user) => [user.id, user.name]));

    return logs.map((log) => ({
      ...log,
      userName: log.userId ? (nameById.get(log.userId) ?? null) : null,
    }));
  }
}
