import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  OrderStatus,
  Prisma,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { canViewBillAmounts } from '../bills/bill-visibility';
import {
  type AiActionLease,
  lockCurrentAiActionLease,
  markAiActionEffectCommitted,
} from '../database/ai-action-lease';
import { PrismaService } from '../database/prisma.service';
import { lockRestaurantTableForUpdate } from '../database/transaction-locks';
import {
  DomainEventsService,
  NOOP_DOMAIN_EVENTS,
} from '../domain-events/domain-events.service';
import { RealtimeService } from '../realtime/realtime.service';
import { CreateTableDto } from './dto/create-table.dto';
import { UpdateTableStatusDto } from './dto/update-table-status.dto';
import { UpdateTableDto } from './dto/update-table.dto';

@Injectable()
export class TablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
    private readonly domainEventsService: DomainEventsService = NOOP_DOMAIN_EVENTS,
  ) {}

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }

    return user.branchId;
  }

  /**
   * `permissions` vem de `request.authUser` (decorator `@CurrentPermissions`),
   * NAO do `JwtPayload` — que nao carrega autoridade nenhuma. A rota exige
   * `table.view`; os valores da conta exigem `bill.view` a mais, e sem esta
   * separacao o payload compacto entregava total/pago/restante de cada mesa a
   * um cargo montado de proposito para nao ver dinheiro.
   */
  async findAll(user: JwtPayload, permissions?: readonly string[]) {
    const branchId = this.getBranchId(user);
    const showBill = canViewBillAmounts(permissions);

    return this.prisma.restaurantTable.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
      },
      orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }],
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        floorAreaId: true,
        code: true,
        name: true,
        capacity: true,
        minCapacity: true,
        status: true,
        currentSessionId: true,
        sortOrder: true,
        createdAt: true,
        updatedAt: true,
        floorArea: {
          select: {
            id: true,
            name: true,
          },
        },
        floorObjects: {
          select: {
            id: true,
            floorMapId: true,
            x: true,
            y: true,
            width: true,
            height: true,
            rotation: true,
            zIndex: true,
            metadata: true,
          },
        },
        sessions: {
          where: {
            status: TableSessionStatus.OPEN,
          },
          take: 1,
          orderBy: {
            openedAt: 'desc',
          },
          select: {
            id: true,
            partySize: true,
            waiterId: true,
            openedAt: true,
            status: true,
            customer: {
              select: {
                id: true,
                name: true,
              },
            },
            // Sem `bill.view` a conta simplesmente NAO viaja. O `id`/`status`
            // tambem saem: manter a casca com os valores fora deixaria a tela
            // imprimindo "R$ 0,00" numa mesa que deve dinheiro — trocar
            // vazamento por mentira e piorar, nao consertar.
            bill: showBill
              ? {
                  select: {
                    id: true,
                    status: true,
                    totalCents: true,
                    paidCents: true,
                    receiptDeclarations: {
                      where: { status: 'PENDING_REVIEW' },
                      select: {
                        id: true,
                        status: true,
                        amountCents: true,
                        version: true,
                      },
                    },
                  },
                }
              : false,
            orders: {
              where: {
                status: {
                  not: OrderStatus.CANCELLED,
                },
              },
              orderBy: {
                createdAt: 'desc',
              },
              select: {
                id: true,
                status: true,
                createdAt: true,
                sentAt: true,
                items: {
                  select: {
                    id: true,
                    quantity: true,
                    status: true,
                    readyAt: true,
                  },
                },
                kitchenTickets: {
                  select: {
                    id: true,
                    status: true,
                    createdAt: true,
                    readyAt: true,
                    kitchenStation: {
                      select: {
                        type: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
  }

  async findOne(user: JwtPayload, id: string, permissions?: readonly string[]) {
    const branchId = this.getBranchId(user);
    const showBill = canViewBillAmounts(permissions);

    const table = await this.prisma.restaurantTable.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        floorArea: true,
        floorObjects: {
          orderBy: {
            zIndex: 'asc',
          },
        },
        statusHistory: {
          orderBy: {
            createdAt: 'desc',
          },
          take: 20,
        },
        sessions: {
          orderBy: {
            openedAt: 'desc',
          },
          take: 10,
          include: {
            // Mesma regra da lista: dinheiro so viaja com `bill.view`.
            bill: showBill
              ? {
                  include: {
                    receiptDeclarations: {
                      where: { status: 'PENDING_REVIEW' },
                      select: {
                        id: true,
                        status: true,
                        amountCents: true,
                        version: true,
                      },
                    },
                  },
                }
              : false,
            orders: {
              orderBy: {
                createdAt: 'desc',
              },
              take: 5,
            },
          },
        },
      },
    });

    if (!table) {
      throw new NotFoundException('Mesa não encontrada');
    }

    return table;
  }

  async create(user: JwtPayload, dto: CreateTableDto) {
    const branchId = this.getBranchId(user);

    await this.validateFloorArea(user.tenantId, branchId, dto.floorAreaId);

    const duplicate = await this.prisma.restaurantTable.findFirst({
      where: {
        branchId,
        code: dto.code,
      },
    });

    if (duplicate) {
      throw new ConflictException('Já existe uma mesa com esse código');
    }

    const table = await this.prisma.restaurantTable.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        floorAreaId: dto.floorAreaId ?? null,
        code: dto.code,
        name: dto.name ?? null,
        capacity: dto.capacity,
        minCapacity: dto.minCapacity ?? null,
        sortOrder: dto.sortOrder ?? 0,
      },
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'table.created',
      entity: 'RestaurantTable',
      entityId: table.id,
      after: this.toJson(table),
    });

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table.created',
      {
        table,
      },
    );

    return table;
  }

  async update(user: JwtPayload, id: string, dto: UpdateTableDto) {
    const branchId = this.getBranchId(user);

    const current = await this.prisma.restaurantTable.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
    });

    if (!current) {
      throw new NotFoundException('Mesa não encontrada');
    }

    if (dto.floorAreaId !== undefined && dto.floorAreaId !== null) {
      await this.validateFloorArea(user.tenantId, branchId, dto.floorAreaId);
    }

    if (dto.code && dto.code !== current.code) {
      const duplicate = await this.prisma.restaurantTable.findFirst({
        where: {
          branchId,
          code: dto.code,
          NOT: {
            id,
          },
        },
      });

      if (duplicate) {
        throw new ConflictException('Já existe uma mesa com esse código');
      }
    }

    const data: Prisma.RestaurantTableUncheckedUpdateInput = {};

    if (dto.code !== undefined) data.code = dto.code;
    if (dto.name !== undefined) data.name = dto.name;
    if (dto.capacity !== undefined) data.capacity = dto.capacity;
    if (dto.minCapacity !== undefined) data.minCapacity = dto.minCapacity;
    if (dto.floorAreaId !== undefined) data.floorAreaId = dto.floorAreaId;
    if (dto.sortOrder !== undefined) data.sortOrder = dto.sortOrder;

    const updated = await this.prisma.restaurantTable.update({
      where: { id },
      data,
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'table.updated',
      entity: 'RestaurantTable',
      entityId: updated.id,
      before: this.toJson(current),
      after: this.toJson(updated),
    });

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table.updated',
      {
        table: updated,
      },
    );

    this.realtimeService.emitToTable(
      user.tenantId,
      branchId,
      updated.id,
      'table.updated',
      {
        table: updated,
      },
    );

    return updated;
  }

  async updateStatus(
    user: JwtPayload,
    id: string,
    dto: UpdateTableStatusDto,
    actionLease?: AiActionLease,
  ) {
    const branchId = this.getBranchId(user);

    const current = await this.prisma.restaurantTable.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
    });

    if (!current) {
      throw new NotFoundException('Mesa não encontrada');
    }

    if (dto.status === TableStatus.BLOCKED && current.currentSessionId) {
      throw new BadRequestException(
        'Não é possível bloquear uma mesa com atendimento aberto. Feche a sessão antes de bloquear.',
      );
    }

    if (dto.status === TableStatus.AVAILABLE && current.currentSessionId) {
      throw new BadRequestException(
        'A mesa possui atendimento aberto. Feche ou transfira a sessão antes de liberar.',
      );
    }

    if (current.status === dto.status) {
      if (actionLease) {
        throw new ConflictException(
          'A precondição da ação de IA não está mais vigente.',
        );
      }
      return current;
    }

    this.validateStatusTransition(current.status, dto.status);

    const transition = await this.prisma.$transaction(async (tx) => {
      if (
        actionLease &&
        !(await lockCurrentAiActionLease(
          tx,
          { tenantId: user.tenantId, branchId },
          actionLease,
        ))
      ) {
        throw new ConflictException(
          'A tentativa da ação de IA expirou ou foi substituída.',
        );
      }

      const locked = await lockRestaurantTableForUpdate(
        tx,
        user.tenantId,
        branchId,
        id,
      );
      if (!locked) {
        throw new NotFoundException('Mesa não encontrada');
      }

      // Revalida sob o mesmo lock usado pela abertura de sessão. Assim uma
      // limpeza/bloqueio não consegue sobrescrever OCCUPIED após uma abertura
      // concorrente, nem liberar uma mesa cuja sessão acabou de nascer.
      const lockedCurrent = await tx.restaurantTable.findFirst({
        where: { id, tenantId: user.tenantId, branchId },
      });
      if (!lockedCurrent) {
        throw new NotFoundException('Mesa não encontrada');
      }
      if (
        dto.status === TableStatus.BLOCKED &&
        lockedCurrent.currentSessionId
      ) {
        throw new BadRequestException(
          'Não é possível bloquear uma mesa com atendimento aberto. Feche a sessão antes de bloquear.',
        );
      }
      if (
        dto.status === TableStatus.AVAILABLE &&
        lockedCurrent.currentSessionId
      ) {
        throw new BadRequestException(
          'A mesa possui atendimento aberto. Feche ou transfira a sessão antes de liberar.',
        );
      }
      if (lockedCurrent.status === dto.status) {
        if (actionLease) {
          throw new ConflictException(
            'A precondição da ação de IA não está mais vigente.',
          );
        }
        return {
          updated: lockedCurrent,
          previous: lockedCurrent,
          changed: false,
        };
      }
      this.validateStatusTransition(lockedCurrent.status, dto.status);

      const table = await tx.restaurantTable.update({
        where: { id },
        data: {
          status: dto.status,
        },
      });

      await tx.tableStatusHistory.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableId: id,
          fromStatus: lockedCurrent.status,
          toStatus: dto.status,
          reason: dto.reason ?? null,
          createdBy: user.sub,
        },
      });

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'RestaurantTable',
        aggregateId: id,
        correlationId: lockedCurrent.currentSessionId ?? id,
        causationId: actionLease?.executionId,
        eventType: 'table.status_changed',
        payload: this.toJson({
          tableId: id,
          fromStatus: lockedCurrent.status,
          toStatus: dto.status,
          reason: dto.reason ?? null,
        }),
        metadata: this.toJson({ source: 'TablesService.updateStatus' }),
        createdBy: user.sub,
      });

      if (
        actionLease &&
        !(await markAiActionEffectCommitted(
          tx,
          { tenantId: user.tenantId, branchId },
          actionLease,
        ))
      ) {
        throw new ConflictException(
          'Não foi possível confirmar atomicamente a ação de IA.',
        );
      }

      return { updated: table, previous: lockedCurrent, changed: true };
    });

    if (!transition.changed) {
      return transition.updated;
    }

    const { updated, previous } = transition;

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'table.status_changed',
      entity: 'RestaurantTable',
      entityId: updated.id,
      before: this.toJson({ status: previous.status }),
      after: this.toJson({ status: updated.status }),
      metadata: this.toJson({ reason: dto.reason ?? null }),
    });

    const payload = {
      table: updated,
      fromStatus: previous.status,
      toStatus: updated.status,
      reason: dto.reason ?? null,
    };

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table.status_changed',
      payload,
    );

    this.realtimeService.emitToTable(
      user.tenantId,
      branchId,
      updated.id,
      'table.status_changed',
      payload,
    );

    return updated;
  }

  async remove(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);

    const current = await this.prisma.restaurantTable.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
    });

    if (!current) {
      throw new NotFoundException('Mesa não encontrada');
    }

    if (current.currentSessionId) {
      throw new BadRequestException(
        'Não é possível excluir uma mesa com atendimento aberto.',
      );
    }

    const [sessionsCount, reservationsCount] = await Promise.all([
      this.prisma.tableSession.count({
        where: {
          tableId: id,
          tenantId: user.tenantId,
          branchId,
        },
      }),
      this.prisma.reservation.count({
        where: {
          tableId: id,
          tenantId: user.tenantId,
          branchId,
        },
      }),
    ]);

    if (sessionsCount > 0 || reservationsCount > 0) {
      throw new BadRequestException(
        'Esta mesa possui histórico operacional. Ela não deve ser excluída fisicamente. Use bloqueio ou remova do layout em uma próxima etapa de arquivamento.',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.floorObject.deleteMany({
        where: {
          tableId: id,
          tenantId: user.tenantId,
          branchId,
        },
      });

      await tx.restaurantTable.delete({
        where: {
          id,
        },
      });
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'table.deleted',
      entity: 'RestaurantTable',
      entityId: id,
      before: this.toJson(current),
    });

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table.deleted',
      {
        tableId: id,
        table: current,
      },
    );

    return {
      deleted: true,
      id,
    };
  }

  private async validateFloorArea(
    tenantId: string,
    branchId: string,
    floorAreaId?: string | null,
  ) {
    if (!floorAreaId) {
      return;
    }

    const floorArea = await this.prisma.floorArea.findFirst({
      where: {
        id: floorAreaId,
        tenantId,
        branchId,
      },
    });

    if (!floorArea) {
      throw new BadRequestException('Área do salão inválida');
    }
  }

  private validateStatusTransition(from: TableStatus, to: TableStatus) {
    const allowed: Record<TableStatus, TableStatus[]> = {
      AVAILABLE: [
        TableStatus.OCCUPIED,
        TableStatus.WAITING_SERVICE,
        TableStatus.DIRTY,
        TableStatus.BLOCKED,
      ],
      OCCUPIED: [
        TableStatus.WAITING_SERVICE,
        TableStatus.ORDER_IN_PROGRESS,
        TableStatus.WAITING_PAYMENT,
        TableStatus.DIRTY,
        TableStatus.AVAILABLE,
        TableStatus.BLOCKED,
      ],
      WAITING_SERVICE: [
        TableStatus.OCCUPIED,
        TableStatus.ORDER_IN_PROGRESS,
        TableStatus.WAITING_PAYMENT,
        TableStatus.DIRTY,
        TableStatus.BLOCKED,
      ],
      ORDER_IN_PROGRESS: [
        TableStatus.OCCUPIED,
        TableStatus.WAITING_PAYMENT,
        TableStatus.DIRTY,
        TableStatus.BLOCKED,
      ],
      WAITING_PAYMENT: [
        TableStatus.OCCUPIED,
        TableStatus.DIRTY,
        TableStatus.AVAILABLE,
        TableStatus.BLOCKED,
      ],
      DIRTY: [TableStatus.AVAILABLE, TableStatus.BLOCKED],
      BLOCKED: [TableStatus.AVAILABLE, TableStatus.DIRTY],
    };

    if (!allowed[from].includes(to)) {
      throw new BadRequestException(`Transição inválida de ${from} para ${to}`);
    }
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
