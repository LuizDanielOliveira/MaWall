import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuditActorContextService } from './audit-actor-context.service';
import { redactAuditPayload } from './audit-personal-data-redaction';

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
    /*
     * A REDACAO MORA AQUI, no unico ponto por onde toda trilha passa.
     *
     * Nao esta no chamador porque ja houve um chamador que esqueceu: os
     * `customer.created` e `customer.updated` copiavam a LINHA INTEIRA do
     * cliente — nome, telefone, e-mail, nascimento, preferencias — para
     * `before`/`after`. `AuditLog` e `ARCHIVE_ONLY` por 1.825 dias e a purga
     * recusa a classe por politica, entao apagar o cliente NAO apagava o
     * cliente: o direito de eliminacao respondia 200 e o dado seguia por cinco
     * anos numa tabela sem caminho de saida.
     *
     * Pedir a cada chamador que redija e pedir que ninguem esqueca, para
     * sempre. Aqui e uma linha que vale para todos — inclusive para o proximo,
     * que ainda nao existe.
     *
     * Ver `audit-personal-data-redaction.ts` para o que sobrevive e por que a
     * trilha continua respondendo o que uma trilha precisa responder.
     */
    return tx.auditLog.create({
      data: {
        ...(attributed.id ? { id: attributed.id } : {}),
        tenantId: attributed.tenantId,
        branchId: attributed.branchId ?? null,
        userId: attributed.userId ?? null,
        action: attributed.action,
        entity: attributed.entity,
        entityId: attributed.entityId ?? null,
        before: redactAuditPayload(attributed.before),
        after: redactAuditPayload(attributed.after),
        metadata: redactAuditPayload(attributed.metadata),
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
