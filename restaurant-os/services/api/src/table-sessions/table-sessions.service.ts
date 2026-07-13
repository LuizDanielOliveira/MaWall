import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BillStatus,
  KitchenTicketStatus,
  OrderStatus,
  Prisma,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { lockRestaurantTableForUpdate } from '../database/transaction-locks';
import {
  DomainEventsService,
  NOOP_DOMAIN_EVENTS,
} from '../domain-events/domain-events.service';
import { RealtimeService } from '../realtime/realtime.service';
import { CancelTableSessionDto } from './dto/cancel-table-session.dto';
import { CloseTableSessionDto } from './dto/close-table-session.dto';
import { CreateTableSessionEventDto } from './dto/create-table-session-event.dto';
import { OpenTableSessionDto } from './dto/open-table-session.dto';
import { TransferTableSessionDto } from './dto/transfer-table-session.dto';

@Injectable()
export class TableSessionsService {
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

  async findOpen(user: JwtPayload) {
    const branchId = this.getBranchId(user);

    return this.prisma.tableSession.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: TableSessionStatus.OPEN,
      },
      orderBy: {
        openedAt: 'asc',
      },
      include: {
        table: true,
        customer: true,
        bill: true,
        orders: {
          orderBy: {
            createdAt: 'desc',
          },
          take: 10,
        },
      },
    });
  }

  async findOne(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);

    const session = await this.prisma.tableSession.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        table: true,
        customer: true,
        bill: {
          include: {
            items: true,
            payments: true,
            splits: {
              include: {
                items: true,
              },
            },
          },
        },
        orders: {
          orderBy: {
            createdAt: 'asc',
          },
          include: {
            items: {
              include: {
                product: true,
                modifiers: true,
              },
            },
            kitchenTickets: {
              orderBy: {
                createdAt: 'asc',
              },
              include: {
                kitchenStation: true,
                items: {
                  include: {
                    orderItem: {
                      include: {
                        product: true,
                        modifiers: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
        events: {
          orderBy: {
            createdAt: 'asc',
          },
        },
      },
    });

    if (!session) {
      throw new NotFoundException('Sessão de mesa não encontrada');
    }

    return session;
  }

  async findBill(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);

    const bill = await this.prisma.bill.findFirst({
      where: {
        tableSessionId: id,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        session: {
          include: {
            table: true,
            customer: true,
            events: {
              orderBy: {
                createdAt: 'asc',
              },
            },
          },
        },
        items: {
          orderBy: {
            createdAt: 'asc',
          },
          include: {
            orderItem: {
              include: {
                product: true,
                modifiers: true,
                order: {
                  select: {
                    id: true,
                  },
                },
              },
            },
          },
        },
        payments: {
          orderBy: {
            createdAt: 'asc',
          },
        },
        splits: {
          include: {
            items: true,
          },
        },
      },
    });

    if (!bill) {
      throw new NotFoundException('Conta nÃ£o encontrada');
    }

    return bill;
  }

  async open(user: JwtPayload, dto: OpenTableSessionDto) {
    const branchId = this.getBranchId(user);

    const table = await this.prisma.restaurantTable.findFirst({
      where: {
        id: dto.tableId,
        tenantId: user.tenantId,
        branchId,
      },
    });

    if (!table) {
      throw new NotFoundException('Mesa não encontrada');
    }

    if (table.currentSessionId) {
      throw new BadRequestException('Mesa já possui sessão aberta');
    }

    if (table.status === TableStatus.BLOCKED) {
      throw new BadRequestException('Mesa bloqueada');
    }

    // Config da filial: exigir limpeza (mesa não-suja) antes de abrir sessão.
    const openSettings = await this.prisma.branchSettings.findUnique({
      where: { branchId },
      select: { requireCleanBeforeNewSession: true },
    });
    const cleanRequired = openSettings?.requireCleanBeforeNewSession ?? true;

    if (table.status === TableStatus.DIRTY && cleanRequired) {
      throw new BadRequestException(
        'Mesa suja. Marque como disponível antes de abrir',
      );
    }

    const allowedStatuses: TableStatus[] = [
      TableStatus.AVAILABLE,
      TableStatus.WAITING_SERVICE,
    ];
    if (!cleanRequired) allowedStatuses.push(TableStatus.DIRTY);
    if (!allowedStatuses.includes(table.status)) {
      throw new BadRequestException(
        `Mesa não está disponível. Status atual: ${table.status}`,
      );
    }

    if (dto.customerId) {
      const customer = await this.prisma.customer.findFirst({
        where: {
          id: dto.customerId,
          tenantId: user.tenantId,
          branchId,
        },
      });

      if (!customer) {
        throw new BadRequestException('Cliente inválido');
      }
    }

    let tableAtOpen = table;
    const session = await this.prisma
      .$transaction(async (tx) => {
        const locked = await lockRestaurantTableForUpdate(
          tx,
          user.tenantId,
          branchId,
          table.id,
        );
        if (!locked) {
          throw new NotFoundException('Mesa não encontrada');
        }

        // Re-read after acquiring the row lock. The checks before the
        // transaction improve the fast-path response, while these checks are
        // the ones that make the transition safe under concurrency.
        const currentTable = await tx.restaurantTable.findFirst({
          where: {
            id: table.id,
            tenantId: user.tenantId,
            branchId,
          },
        });
        if (!currentTable) {
          throw new NotFoundException('Mesa não encontrada');
        }
        this.assertTableCanOpen(currentTable, cleanRequired);
        tableAtOpen = currentTable;

        const createdSession = await tx.tableSession.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            tableId: table.id,
            customerId: dto.customerId ?? null,
            partySize: dto.partySize ?? null,
            openedBy: user.sub,
            waiterId: dto.waiterId ?? user.sub,
            status: TableSessionStatus.OPEN,
          },
        });

        const createdBill = await tx.bill.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            tableSessionId: createdSession.id,
            status: BillStatus.OPEN,
            subtotalCents: 0,
            serviceFeeCents: 0,
            discountCents: 0,
            totalCents: 0,
            paidCents: 0,
          },
        });

        // Spine (A2): abre o agregado Bill no event store.
        await this.domainEventsService.appendWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          aggregateType: 'Bill',
          aggregateId: createdBill.id,
          correlationId: createdSession.id,
          eventType: 'bill.opened',
          payload: {
            billId: createdBill.id,
            tableSessionId: createdSession.id,
          },
          metadata: { source: 'TableSessionsService.open' },
          createdBy: user.sub,
        });

        await tx.restaurantTable.update({
          where: { id: table.id },
          data: {
            status: TableStatus.OCCUPIED,
            currentSessionId: createdSession.id,
          },
        });

        await tx.tableStatusHistory.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            tableId: table.id,
            fromStatus: currentTable.status,
            toStatus: TableStatus.OCCUPIED,
            reason: dto.note ?? 'Sessão aberta',
            createdBy: user.sub,
          },
        });

        await tx.tableSessionEvent.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            tableSessionId: createdSession.id,
            type: 'session.opened',
            message: dto.note ?? 'Mesa aberta',
            createdBy: user.sub,
            metadata: this.toJson({
              tableCode: table.code,
              partySize: dto.partySize ?? null,
            }),
          },
        });

        await this.domainEventsService.appendWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          aggregateType: 'TableSession',
          aggregateId: createdSession.id,
          correlationId: createdSession.id,
          eventType: 'table_session.opened',
          payload: this.toJson({
            tableSessionId: createdSession.id,
            tableId: table.id,
            tableCode: table.code,
            partySize: dto.partySize ?? null,
            customerId: dto.customerId ?? null,
            waiterId: dto.waiterId ?? user.sub,
          }),
          metadata: this.toJson({
            source: 'TableSessionsService.open',
          }),
          createdBy: user.sub,
        });

        return createdSession;
      })
      .catch((error: unknown) => {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          throw new ConflictException('Mesa já possui sessão aberta');
        }
        throw error;
      });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'table_session.opened',
      entity: 'TableSession',
      entityId: session.id,
      after: this.toJson(session),
    });

    const fullSession = await this.findOne(user, session.id);

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table_session.opened',
      {
        session: fullSession,
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      session.id,
      'table_session.updated',
      {
        session: fullSession,
      },
    );

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table.status_changed',
      {
        table: fullSession.table,
        fromStatus: tableAtOpen.status,
        toStatus: fullSession.table.status,
        reason: dto.note ?? 'Sessão aberta',
      },
    );

    return fullSession;
  }

  /** Vincula (ou desvincula) um cliente a uma sessão aberta — em qualquer
   *  momento do atendimento (ao abrir, durante, antes de fechar). */
  async setCustomer(user: JwtPayload, id: string, customerId: string | null) {
    const branchId = this.getBranchId(user);

    const session = await this.prisma.tableSession.findFirst({
      where: { id, tenantId: user.tenantId, branchId },
    });
    if (!session) {
      throw new NotFoundException('Sessão não encontrada');
    }
    if (session.status !== TableSessionStatus.OPEN) {
      throw new BadRequestException(
        'Só é possível alterar o cliente de uma sessão aberta.',
      );
    }

    let customerName: string | null = null;
    if (customerId) {
      const customer = await this.prisma.customer.findFirst({
        where: { id: customerId, tenantId: user.tenantId, branchId },
        select: { name: true },
      });
      if (!customer) {
        throw new BadRequestException('Cliente inválido');
      }
      customerName = customer.name;
    }

    await this.prisma.tableSession.update({
      where: { id },
      data: { customerId },
    });

    await this.prisma.tableSessionEvent.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        tableSessionId: id,
        type: customerId
          ? 'session.customer_linked'
          : 'session.customer_unlinked',
        message: customerId
          ? `Cliente vinculado: ${customerName}`
          : 'Cliente desvinculado',
        createdBy: user.sub,
      },
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: customerId
        ? 'table_session.customer_linked'
        : 'table_session.customer_unlinked',
      entity: 'TableSession',
      entityId: id,
      metadata: this.toJson({ customerId, customerName }),
    });

    const fullSession = await this.findOne(user, id);

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      id,
      'table_session.updated',
      { session: fullSession },
    );
    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table_session.updated',
      { session: fullSession },
    );

    return fullSession;
  }

  async close(user: JwtPayload, id: string, dto: CloseTableSessionDto) {
    const branchId = this.getBranchId(user);

    const session = await this.prisma.tableSession.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        table: true,
        bill: true,
      },
    });

    if (!session) {
      throw new NotFoundException('Sessão de mesa não encontrada');
    }

    if (session.status !== TableSessionStatus.OPEN) {
      throw new BadRequestException('A sessão não está aberta');
    }

    const hasPendingBill =
      session.bill &&
      session.bill.totalCents > 0 &&
      session.bill.status !== BillStatus.CLOSED;

    if (hasPendingBill) {
      throw new BadRequestException(
        'A conta ainda não está fechada. Feche a conta antes de fechar a sessão.',
      );
    }

    const pendingProduction = await this.prisma.kitchenTicket.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: {
          in: [
            KitchenTicketStatus.OPEN,
            KitchenTicketStatus.IN_PREPARATION,
            KitchenTicketStatus.READY,
          ],
        },
        order: {
          tableSessionId: id,
        },
      },
      select: {
        id: true,
      },
    });

    if (pendingProduction) {
      throw new BadRequestException(
        'Existem itens em produção ou aguardando entrega. Finalize a produção antes de fechar a sessão.',
      );
    }

    // Config da filial: marcar a mesa como suja ao fechar (senão, liberar direto).
    const closeSettings = await this.prisma.branchSettings.findUnique({
      where: { branchId },
      select: { autoSetTableDirtyAfterSessionClose: true },
    });
    const postCloseStatus =
      (closeSettings?.autoSetTableDirtyAfterSessionClose ?? true)
        ? TableStatus.DIRTY
        : TableStatus.AVAILABLE;

    const closed = await this.prisma.$transaction(async (tx) => {
      const updatedSession = await tx.tableSession.update({
        where: { id },
        data: {
          status: TableSessionStatus.CLOSED,
          closedBy: user.sub,
          closedAt: new Date(),
        },
      });

      await tx.restaurantTable.update({
        where: { id: session.tableId },
        data: {
          status: postCloseStatus,
          currentSessionId: null,
        },
      });

      await tx.tableStatusHistory.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableId: session.tableId,
          fromStatus: session.table.status,
          toStatus: postCloseStatus,
          reason: dto.note ?? 'Sessão fechada',
          createdBy: user.sub,
        },
      });

      if (session.bill && session.bill.totalCents === 0) {
        await tx.bill.update({
          where: { id: session.bill.id },
          data: {
            status: BillStatus.CLOSED,
            closedBy: user.sub,
            closedAt: new Date(),
          },
        });
      }

      await tx.tableSessionEvent.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: id,
          type: 'session.closed',
          message: dto.note ?? 'Sessão fechada',
          createdBy: user.sub,
        },
      });

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'TableSession',
        aggregateId: id,
        correlationId: id,
        eventType: 'table_session.closed',
        payload: this.toJson({
          tableSessionId: id,
          tableId: session.tableId,
          tableCode: session.table.code,
          postCloseTableStatus: postCloseStatus,
          force: dto.force ?? false,
        }),
        metadata: this.toJson({
          source: 'TableSessionsService.close',
        }),
        createdBy: user.sub,
      });

      return updatedSession;
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'table_session.closed',
      entity: 'TableSession',
      entityId: id,
      before: this.toJson(session),
      after: this.toJson(closed),
      metadata: this.toJson({
        force: dto.force ?? false,
      }),
    });

    const fullSession = await this.findOne(user, id);

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table_session.closed',
      {
        session: fullSession,
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      id,
      'table_session.updated',
      {
        session: fullSession,
      },
    );

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table.status_changed',
      {
        table: fullSession.table,
        fromStatus: session.table.status,
        toStatus: fullSession.table.status,
        reason: dto.note ?? 'Sessão fechada',
      },
    );

    return fullSession;
  }

  async cancel(user: JwtPayload, id: string, dto: CancelTableSessionDto) {
    const branchId = this.getBranchId(user);

    const session = await this.prisma.tableSession.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        table: true,
        bill: true,
        orders: true,
      },
    });

    if (!session) {
      throw new NotFoundException('Sessão de mesa não encontrada');
    }

    if (session.status !== TableSessionStatus.OPEN) {
      throw new BadRequestException('A sessão não está aberta');
    }

    // Pedidos cancelados não impedem; rascunhos são cancelados junto. Só pedidos
    // reais (enviados/entregues) exigem o fluxo de pedidos e conta.
    const blockingOrders = session.orders.filter(
      (order) =>
        order.status !== OrderStatus.CANCELLED &&
        order.status !== OrderStatus.DRAFT,
    );

    if (blockingOrders.length > 0) {
      throw new BadRequestException(
        'Sessões com pedidos enviados devem ser fechadas pelo fluxo de pedidos e conta.',
      );
    }

    const cancelled = await this.prisma.$transaction(async (tx) => {
      const updatedSession = await tx.tableSession.update({
        where: { id },
        data: {
          status: TableSessionStatus.CANCELLED,
          closedBy: user.sub,
          closedAt: new Date(),
        },
      });

      // Cancela rascunhos pendentes junto com a sessão.
      await tx.order.updateMany({
        where: { tableSessionId: id, status: OrderStatus.DRAFT },
        data: {
          status: OrderStatus.CANCELLED,
          cancelledAt: new Date(),
          cancelReason: dto.reason ?? 'Sessão cancelada',
        },
      });

      await tx.restaurantTable.update({
        where: { id: session.tableId },
        data: {
          status: TableStatus.AVAILABLE,
          currentSessionId: null,
        },
      });

      await tx.tableStatusHistory.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableId: session.tableId,
          fromStatus: session.table.status,
          toStatus: TableStatus.AVAILABLE,
          reason: dto.reason ?? 'Sessão cancelada',
          createdBy: user.sub,
        },
      });

      if (session.bill) {
        await tx.bill.update({
          where: { id: session.bill.id },
          data: {
            status: BillStatus.CANCELLED,
            closedBy: user.sub,
            closedAt: new Date(),
          },
        });
      }

      await tx.tableSessionEvent.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: id,
          type: 'session.cancelled',
          message: dto.reason ?? 'Sessão cancelada',
          createdBy: user.sub,
        },
      });

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'TableSession',
        aggregateId: id,
        correlationId: id,
        eventType: 'table_session.cancelled',
        payload: this.toJson({
          tableSessionId: id,
          tableId: session.tableId,
          tableCode: session.table.code,
          reason: dto.reason ?? null,
          draftOrdersCancelled: session.orders.filter(
            (order) => order.status === OrderStatus.DRAFT,
          ).length,
        }),
        metadata: this.toJson({
          source: 'TableSessionsService.cancel',
        }),
        createdBy: user.sub,
      });

      return updatedSession;
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'table_session.cancelled',
      entity: 'TableSession',
      entityId: id,
      before: this.toJson(session),
      after: this.toJson(cancelled),
      metadata: this.toJson({
        reason: dto.reason ?? null,
      }),
    });

    const fullSession = await this.findOne(user, id);

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table_session.cancelled',
      {
        session: fullSession,
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      id,
      'table_session.updated',
      {
        session: fullSession,
      },
    );

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table.status_changed',
      {
        table: fullSession.table,
        fromStatus: session.table.status,
        toStatus: fullSession.table.status,
        reason: dto.reason ?? 'Sessão cancelada',
      },
    );

    return fullSession;
  }

  async transfer(user: JwtPayload, id: string, dto: TransferTableSessionDto) {
    const branchId = this.getBranchId(user);

    const session = await this.prisma.tableSession.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        table: true,
      },
    });

    if (!session) {
      throw new NotFoundException('Sessão de mesa não encontrada');
    }

    if (session.status !== TableSessionStatus.OPEN) {
      throw new BadRequestException('A sessão não está aberta');
    }

    if (session.tableId === dto.toTableId) {
      throw new BadRequestException('A mesa destino é a mesma mesa atual');
    }

    const targetTable = await this.prisma.restaurantTable.findFirst({
      where: {
        id: dto.toTableId,
        tenantId: user.tenantId,
        branchId,
      },
    });

    if (!targetTable) {
      throw new NotFoundException('Mesa destino não encontrada');
    }

    if (targetTable.currentSessionId) {
      throw new BadRequestException('Mesa destino já possui sessão aberta');
    }

    if (targetTable.status !== TableStatus.AVAILABLE) {
      throw new BadRequestException(
        `Mesa destino não está disponível. Status atual: ${targetTable.status}`,
      );
    }

    const transferred = await this.prisma.$transaction(async (tx) => {
      await tx.restaurantTable.update({
        where: { id: session.tableId },
        data: {
          status: TableStatus.AVAILABLE,
          currentSessionId: null,
        },
      });

      await tx.restaurantTable.update({
        where: { id: targetTable.id },
        data: {
          status: TableStatus.OCCUPIED,
          currentSessionId: id,
        },
      });

      const updatedSession = await tx.tableSession.update({
        where: { id },
        data: {
          tableId: targetTable.id,
        },
      });

      await tx.tableStatusHistory.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableId: session.tableId,
          fromStatus: session.table.status,
          toStatus: TableStatus.AVAILABLE,
          reason: dto.reason ?? `Transferida para mesa ${targetTable.code}`,
          createdBy: user.sub,
        },
      });

      await tx.tableStatusHistory.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableId: targetTable.id,
          fromStatus: targetTable.status,
          toStatus: TableStatus.OCCUPIED,
          reason: dto.reason ?? `Recebeu sessão da mesa ${session.table.code}`,
          createdBy: user.sub,
        },
      });

      await tx.tableSessionEvent.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: id,
          type: 'session.transferred',
          message:
            dto.reason ??
            `Sessão transferida da mesa ${session.table.code} para ${targetTable.code}`,
          createdBy: user.sub,
          metadata: this.toJson({
            fromTableId: session.tableId,
            fromTableCode: session.table.code,
            toTableId: targetTable.id,
            toTableCode: targetTable.code,
          }),
        },
      });

      return updatedSession;
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'table_session.transferred',
      entity: 'TableSession',
      entityId: id,
      before: this.toJson({
        tableId: session.tableId,
        tableCode: session.table.code,
      }),
      after: this.toJson({
        tableId: targetTable.id,
        tableCode: targetTable.code,
      }),
    });

    const fullSession = await this.findOne(user, transferred.id);

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table_session.transferred',
      {
        session: fullSession,
        fromTableId: session.tableId,
        toTableId: targetTable.id,
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      transferred.id,
      'table_session.updated',
      {
        session: fullSession,
      },
    );

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table.status_changed',
      {
        fromTableId: session.tableId,
        toTableId: targetTable.id,
        session: fullSession,
        reason: dto.reason ?? null,
      },
    );

    return fullSession;
  }

  async addEvent(
    user: JwtPayload,
    id: string,
    dto: CreateTableSessionEventDto,
  ) {
    const branchId = this.getBranchId(user);

    const session = await this.prisma.tableSession.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
    });

    if (!session) {
      throw new NotFoundException('Sessão de mesa não encontrada');
    }

    const event = await this.prisma.tableSessionEvent.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        tableSessionId: id,
        type: dto.type,
        message: dto.message ?? null,
        metadata: dto.metadata ? this.toJson(dto.metadata) : undefined,
        createdBy: user.sub,
      },
    });

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      id,
      'table_session.event_created',
      {
        event,
      },
    );

    return event;
  }

  private assertTableCanOpen(
    table: { currentSessionId: string | null; status: TableStatus },
    cleanRequired: boolean,
  ) {
    if (table.currentSessionId) {
      throw new ConflictException('Mesa já possui sessão aberta');
    }
    if (table.status === TableStatus.BLOCKED) {
      throw new BadRequestException('Mesa bloqueada');
    }
    if (table.status === TableStatus.DIRTY && cleanRequired) {
      throw new BadRequestException(
        'Mesa suja. Marque como disponível antes de abrir',
      );
    }

    const allowedStatuses: TableStatus[] = [
      TableStatus.AVAILABLE,
      TableStatus.WAITING_SERVICE,
    ];
    if (!cleanRequired) allowedStatuses.push(TableStatus.DIRTY);
    if (!allowedStatuses.includes(table.status)) {
      throw new BadRequestException(
        `Mesa não está disponível. Status atual: ${table.status}`,
      );
    }
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
