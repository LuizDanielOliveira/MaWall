import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';

export type CreateAuditLogInput = {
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
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateAuditLogInput) {
    return this.createWithin(this.prisma, input);
  }

  async createWithin(
    tx: Prisma.TransactionClient | PrismaService,
    input: CreateAuditLogInput,
  ) {
    return tx.auditLog.create({
      data: {
        tenantId: input.tenantId,
        branchId: input.branchId ?? null,
        userId: input.userId ?? null,
        action: input.action,
        entity: input.entity,
        entityId: input.entityId ?? null,
        before: input.before,
        after: input.after,
        metadata: input.metadata,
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
