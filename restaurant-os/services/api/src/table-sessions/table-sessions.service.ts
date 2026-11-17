import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BillStatus,
  KitchenTicketStatus,
  OrderItemStatus,
  OrderStatus,
  Prisma,
  StationType,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { effectiveActorId } from '../auth/effective-actor';
import { AuditLogService } from '../audit/audit.service';
import { canViewBillAmounts } from '../bills/bill-visibility';
import { BillsService } from '../bills/bills.service';
import { receiptDeclarationSelect } from '../bills/receipt-declaration-state';
import { PrismaService } from '../database/prisma.service';
import {
  lockBillForUpdate,
  lockRestaurantTableForUpdate,
} from '../database/transaction-locks';
import {
  DomainEventsService,
  NOOP_DOMAIN_EVENTS,
} from '../domain-events/domain-events.service';
import { RealtimeService } from '../realtime/realtime.service';
import { sessionRealtimeRef } from '../realtime/realtime-refs';
import {
  KITCHEN_STATION_OMIT,
  KITCHEN_TICKET_READ_OMIT,
  ORDER_ITEM_OMIT,
  ORDER_PRODUCT_OMIT,
} from '../orders/order-read-omit';
import {
  entriesInMenuOrder,
  MENU_ORDER_MODIFIERS,
  MENU_ORDER_PRODUCT_INCLUDE,
  sessionOrdersInMenuOrder,
} from '../orders/order-item-modifiers-menu-order';
import { CancelTableSessionDto } from './dto/cancel-table-session.dto';
import { CloseTableSessionDto } from './dto/close-table-session.dto';
import { CreateTableSessionEventDto } from './dto/create-table-session-event.dto';
import { MergeTableSessionDto } from './dto/merge-table-session.dto';
import { OpenTableSessionDto } from './dto/open-table-session.dto';
import { TransferTableSessionDto } from './dto/transfer-table-session.dto';

@Injectable()
export class TableSessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
    private readonly domainEventsService: DomainEventsService = NOOP_DOMAIN_EVENTS,
    /** Sessão sem consumo encerra sua conta vazia pelo mesmo writer canônico. */
    private readonly billsService: BillsService,
  ) {}

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }

    return user.branchId;
  }

  /**
   * Estas duas leituras exigem apenas `table.view` na rota, mas devolviam a
   * conta INTEIRA — no detalhe, cada pagamento e cada rateio. Era a janela mais
   * larga do vazamento: a tela do garcom prefere `detail.bill` ao endpoint
   * canonico, entao cortar so `/tables` nao mudaria nada no que ele enxerga.
   */
  async findOpen(user: JwtPayload, permissions?: readonly string[]) {
    const branchId = this.getBranchId(user);
    const showBill = canViewBillAmounts(permissions);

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
          take: 10,
        },
      },
    });
  }

  async findOne(user: JwtPayload, id: string, permissions?: readonly string[]) {
    const branchId = this.getBranchId(user);
    const showBill = canViewBillAmounts(permissions);

    const session = await this.prisma.tableSession.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        table: true,
        customer: true,
        bill: showBill
          ? {
              include: {
                items: true,
                payments: true,
                receiptDeclarations: {
                  select: receiptDeclarationSelect,
                  orderBy: { declaredAt: 'asc' },
                },
                splits: {
                  include: {
                    items: true,
                  },
                },
              },
            }
          : false,
        orders: {
          orderBy: {
            createdAt: 'asc',
          },
          // As opcoes saem na ordem do cardapio: os passos do produto e o
          // grupo e a posicao de cada opcao entram SO para ordenar e saem da
          // resposta (`order-item-modifiers-menu-order.ts`).
          include: {
            items: {
              omit: ORDER_ITEM_OMIT,
              include: {
                product: {
                  omit: ORDER_PRODUCT_OMIT,
                  include: MENU_ORDER_PRODUCT_INCLUDE,
                },
                modifiers: MENU_ORDER_MODIFIERS,
              },
            },
            kitchenTickets: {
              // Sem quem deu o pronto e sem a memoria do +5 (defeito H4a-1):
              // o mesmo recorte das leituras de pedido, KDS e bar.
              omit: KITCHEN_TICKET_READ_OMIT,
              orderBy: {
                createdAt: 'asc',
              },
              include: {
                kitchenStation: { omit: KITCHEN_STATION_OMIT },
                items: {
                  include: {
                    orderItem: {
                      omit: ORDER_ITEM_OMIT,
                      include: {
                        product: {
                          omit: ORDER_PRODUCT_OMIT,
                          include: MENU_ORDER_PRODUCT_INCLUDE,
                        },
                        modifiers: MENU_ORDER_MODIFIERS,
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

    return sessionOrdersInMenuOrder(session);
  }

  /**
   * Resolve o escopo de um ticket pronto ou já entregue na sessão informada.
   * O endpoint do garçom usa esta validação antes de delegar a transição ao
   * mesmo serviço de produção, preservando estoque, timeline e realtime.
   */
  async readyTicketScope(
    user: JwtPayload,
    sessionId: string,
    ticketId: string,
  ): Promise<'kitchen' | 'bar'> {
    const branchId = this.getBranchId(user);
    const ticket = await this.prisma.kitchenTicket.findFirst({
      where: {
        id: ticketId,
        tenantId: user.tenantId,
        branchId,
        order: {
          tableSessionId: sessionId,
        },
      },
      select: {
        status: true,
        kitchenStation: {
          select: { type: true },
        },
      },
    });

    if (!ticket) {
      throw new NotFoundException('Ticket não encontrado nesta sessão de mesa');
    }
    if (
      ticket.status !== KitchenTicketStatus.READY &&
      ticket.status !== KitchenTicketStatus.DELIVERED
    ) {
      throw new ConflictException('Apenas tickets prontos podem ser entregues');
    }

    return ticket.kitchenStation.type === StationType.BAR ? 'bar' : 'kitchen';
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
              omit: ORDER_ITEM_OMIT,
              include: {
                // So para ordenar as opcoes; saem da resposta.
                product: {
                  omit: ORDER_PRODUCT_OMIT,
                  include: MENU_ORDER_PRODUCT_INCLUDE,
                },
                modifiers: MENU_ORDER_MODIFIERS,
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

    return entriesInMenuOrder(bill);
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
      throw new ConflictException('Mesa já possui sessão aberta');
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
        session: sessionRealtimeRef(fullSession),
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      session.id,
      'table_session.updated',
      {
        session: sessionRealtimeRef(fullSession),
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
      { session: sessionRealtimeRef(fullSession) },
    );
    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table_session.updated',
      { session: sessionRealtimeRef(fullSession) },
    );

    return fullSession;
  }

  private async hasActiveConsumption(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    tableSessionId: string,
    billId?: string,
  ): Promise<boolean> {
    // Total zero pode ser cortesia, desconto integral ou produto grátis.
    // As leituras ocorrem sob as mesmas travas de conta/mesa usadas pelo
    // envio e cancelamento de pedidos, antes de qualquer alteração na sessão.
    if (
      billId &&
      (await tx.billItem.findFirst({
        where: {
          tenantId,
          branchId,
          billId,
          OR: [
            { orderItemId: null },
            {
              orderItem: {
                status: {
                  notIn: [OrderItemStatus.DRAFT, OrderItemStatus.CANCELLED],
                },
                order: { status: { not: OrderStatus.CANCELLED } },
              },
            },
          ],
        },
        select: { id: true },
      }))
    ) {
      return true;
    }
    // Também cobre pedidos enviados cuja projeção da conta ainda não existe.
    return Boolean(
      await tx.orderItem.findFirst({
        where: {
          tenantId,
          branchId,
          status: {
            notIn: [OrderItemStatus.DRAFT, OrderItemStatus.CANCELLED],
          },
          order: {
            tableSessionId,
            status: { not: OrderStatus.CANCELLED },
          },
        },
        select: { id: true },
      }),
    );
  }

  private async assertNoPendingReceipt(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    billId?: string,
  ): Promise<void> {
    // Mesmo após cancelar os itens, a declaração continua sendo uma obrigação
    // de conferência. Esta leitura ocorre sob a trava da conta.
    if (
      billId &&
      (await tx.billReceiptDeclaration.count({
        where: { tenantId, branchId, billId, status: 'PENDING_REVIEW' },
      })) > 0
    ) {
      throw new ConflictException({
        code: 'RECEIPT_DECLARATION_PENDING',
        message:
          'Confira ou rejeite o recebimento pendente no caixa antes de liberar a mesa.',
      });
    }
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
      if (session.bill) {
        const lockedBill = await lockBillForUpdate(
          tx,
          user.tenantId,
          branchId,
          session.bill.id,
        );
        if (!lockedBill) {
          throw new ConflictException(
            'A conta mudou. Atualize o salao antes de fechar.',
          );
        }
      }

      const lockedTable = await lockRestaurantTableForUpdate(
        tx,
        user.tenantId,
        branchId,
        session.tableId,
      );
      if (!lockedTable) {
        throw new ConflictException(
          'A sessao mudou. Atualize o salao antes de fechar.',
        );
      }

      const currentSession = await tx.tableSession.findFirst({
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
      if (
        !currentSession ||
        currentSession.status !== TableSessionStatus.OPEN ||
        currentSession.tableId !== session.tableId ||
        currentSession.table.currentSessionId !== id ||
        currentSession.bill?.id !== session.bill?.id
      ) {
        throw new ConflictException(
          'A sessao mudou. Atualize o salao antes de fechar.',
        );
      }

      const currentHasPendingBill =
        currentSession.bill &&
        currentSession.bill.totalCents > 0 &&
        currentSession.bill.status !== BillStatus.CLOSED;
      if (currentHasPendingBill) {
        throw new BadRequestException(
          'A conta ainda não está fechada. Feche a conta antes de fechar a sessão.',
        );
      }

      const draftOrder = await tx.order.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: id,
          status: OrderStatus.DRAFT,
        },
        select: { id: true },
      });
      if (draftOrder) {
        throw new BadRequestException(
          'Existe um pedido em rascunho. Envie ou cancele o pedido antes de fechar a sessao.',
        );
      }

      const pendingProduction = await tx.kitchenTicket.findFirst({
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

      await this.assertNoPendingReceipt(
        tx,
        user.tenantId,
        branchId,
        currentSession.bill?.id,
      );

      if (
        currentSession.bill?.status !== BillStatus.CLOSED &&
        (await this.hasActiveConsumption(
          tx,
          user.tenantId,
          branchId,
          id,
          currentSession.bill?.id,
        ))
      ) {
        throw new ConflictException({
          code: 'SESSION_BILL_REQUIRES_CASHIER',
          message:
            'Há consumo nesta conta, mesmo com total zero. O caixa precisa concluir a conta antes de liberar a mesa.',
        });
      }

      const updatedSession = await tx.tableSession.update({
        where: { id },
        data: {
          status: TableSessionStatus.CLOSED,
          closedBy: user.sub,
          closedAt: new Date(),
        },
      });

      await tx.restaurantTable.update({
        where: { id: currentSession.tableId },
        data: {
          status: postCloseStatus,
          currentSessionId: null,
        },
      });

      await tx.tableStatusHistory.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableId: currentSession.tableId,
          fromStatus: currentSession.table.status,
          toStatus: postCloseStatus,
          reason: dto.note ?? 'Sessão fechada',
          createdBy: user.sub,
        },
      });

      // Somente a conta realmente vazia pode ser concluída junto da sessão.
      // O writer canônico mantém o evento e a projeção de fechamento.
      if (
        currentSession.bill &&
        currentSession.bill.totalCents === 0 &&
        currentSession.bill.status !== BillStatus.CLOSED &&
        currentSession.bill.status !== BillStatus.CANCELLED
      ) {
        await this.billsService.closeBillWithin(tx, user, {
          billId: currentSession.bill.id,
          orderId: null,
          tableSessionId: id,
          source: 'TableSessionsService.close',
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
          tableId: currentSession.tableId,
          tableCode: currentSession.table.code,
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
        session: sessionRealtimeRef(fullSession),
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      id,
      'table_session.updated',
      {
        session: sessionRealtimeRef(fullSession),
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
      if (session.bill) {
        const lockedBill = await lockBillForUpdate(
          tx,
          user.tenantId,
          branchId,
          session.bill.id,
        );
        if (!lockedBill) {
          throw new ConflictException(
            'A conta mudou. Atualize o salao antes de cancelar a sessao.',
          );
        }
      }

      const lockedTable = await lockRestaurantTableForUpdate(
        tx,
        user.tenantId,
        branchId,
        session.tableId,
      );
      if (!lockedTable) {
        throw new ConflictException(
          'A mesa mudou. Atualize o salao antes de cancelar a sessao.',
        );
      }

      const currentSession = await tx.tableSession.findFirst({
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
      if (
        !currentSession ||
        currentSession.status !== TableSessionStatus.OPEN ||
        currentSession.tableId !== session.tableId ||
        currentSession.table.currentSessionId !== id ||
        currentSession.bill?.id !== session.bill?.id
      ) {
        throw new ConflictException(
          'A sessao mudou. Atualize o salao antes de cancelar.',
        );
      }

      const currentBlockingOrders = currentSession.orders.filter(
        (order) =>
          order.status !== OrderStatus.CANCELLED &&
          order.status !== OrderStatus.DRAFT,
      );
      if (currentBlockingOrders.length > 0) {
        throw new ConflictException(
          'A sessao recebeu pedidos enquanto era cancelada. Atualize o atendimento.',
        );
      }

      await this.assertNoPendingReceipt(
        tx,
        user.tenantId,
        branchId,
        currentSession.bill?.id,
      );

      // Cancelar uma sessão não pode apagar consumo manual da conta nem
      // contornar o fechamento pelo caixa. Rascunhos e itens cancelados
      // continuam descartáveis, pois não constituem consumo ativo.
      if (
        await this.hasActiveConsumption(
          tx,
          user.tenantId,
          branchId,
          id,
          currentSession.bill?.id,
        )
      ) {
        throw new ConflictException({
          code: 'SESSION_BILL_REQUIRES_CASHIER',
          message:
            'Há consumo nesta conta. O caixa precisa concluir a conta antes de liberar a mesa.',
        });
      }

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
        where: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: id,
          status: OrderStatus.DRAFT,
        },
        data: {
          status: OrderStatus.CANCELLED,
          cancelledAt: new Date(),
          cancelReason: dto.reason ?? 'Sessão cancelada',
        },
      });

      await tx.restaurantTable.update({
        where: { id: currentSession.tableId },
        data: {
          status: TableStatus.AVAILABLE,
          currentSessionId: null,
        },
      });

      await tx.tableStatusHistory.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableId: currentSession.tableId,
          fromStatus: currentSession.table.status,
          toStatus: TableStatus.AVAILABLE,
          reason: dto.reason ?? 'Sessão cancelada',
          createdBy: user.sub,
        },
      });

      if (currentSession.bill) {
        await tx.bill.update({
          where: { id: currentSession.bill.id },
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
          tableId: currentSession.tableId,
          tableCode: currentSession.table.code,
          reason: dto.reason ?? null,
          draftOrdersCancelled: currentSession.orders.filter(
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
        session: sessionRealtimeRef(fullSession),
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      id,
      'table_session.updated',
      {
        session: sessionRealtimeRef(fullSession),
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
      // Serializa origem e destino em ordem estavel; sem isso dois operadores
      // poderiam ocupar a mesma mesa depois das validacoes do fast path.
      for (const tableId of [session.tableId, targetTable.id].sort()) {
        const locked = await lockRestaurantTableForUpdate(
          tx,
          user.tenantId,
          branchId,
          tableId,
        );
        if (!locked) throw new NotFoundException('Mesa nao encontrada.');
      }
      const currentSession = await tx.tableSession.findFirst({
        where: { id, tenantId: user.tenantId, branchId },
        include: { table: true },
      });
      const currentTarget = await tx.restaurantTable.findFirst({
        where: {
          id: targetTable.id,
          tenantId: user.tenantId,
          branchId,
        },
      });
      if (!currentSession || !currentTarget) {
        throw new NotFoundException('Sessao ou mesa destino nao encontrada.');
      }
      if (
        currentSession.status !== TableSessionStatus.OPEN ||
        currentSession.table.currentSessionId !== currentSession.id ||
        currentSession.tableId !== session.tableId
      ) {
        throw new ConflictException(
          'A sessao mudou. Atualize o salao antes de transferir.',
        );
      }
      if (
        currentTarget.currentSessionId ||
        currentTarget.status !== TableStatus.AVAILABLE
      ) {
        throw new ConflictException(
          'A mesa destino deixou de estar disponivel. Atualize o salao.',
        );
      }

      // A mesa destino herda o estado do atendimento: uma conta ja pedida
      // continua "aguardando pagamento". Marcar OCCUPIED aqui deixava a conta
      // impossivel de fechar depois de paga (o fechamento exige a mesa em
      // WAITING_PAYMENT) e a mesa presa ate alguem intervir no banco.
      const carriedStatus =
        currentSession.table.status === TableStatus.WAITING_PAYMENT
          ? TableStatus.WAITING_PAYMENT
          : TableStatus.OCCUPIED;

      await tx.restaurantTable.update({
        where: { id: currentSession.tableId },
        data: {
          status: TableStatus.AVAILABLE,
          currentSessionId: null,
        },
      });

      await tx.restaurantTable.update({
        where: { id: targetTable.id },
        data: {
          status: carriedStatus,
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
          tableId: currentSession.tableId,
          fromStatus: currentSession.table.status,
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
          toStatus: carriedStatus,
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
            fromTableId: currentSession.tableId,
            fromTableCode: currentSession.table.code,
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
        session: sessionRealtimeRef(fullSession),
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
        session: sessionRealtimeRef(fullSession),
      },
    );

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table.status_changed',
      {
        fromTableId: session.tableId,
        toTableId: targetTable.id,
        session: sessionRealtimeRef(fullSession),
        reason: dto.reason ?? null,
      },
    );

    return fullSession;
  }

  /**
   * Consolida dois atendimentos abertos em uma unica mesa/conta.
   *
   * O merge e deliberadamente bloqueado depois que qualquer uma das contas
   * recebeu pagamento, split ou cobranca externa: mover dinheiro parcialmente
   * liquidado criaria uma segunda fonte de verdade. Os itens da conta de origem
   * permanecem no bill cancelado como trilha historica e sao copiados para a
   * conta destino; os pedidos passam a pertencer somente a sessao destino.
   */
  async merge(user: JwtPayload, id: string, dto: MergeTableSessionDto) {
    const branchId = this.getBranchId(user);
    if (id === dto.targetSessionId) {
      throw new BadRequestException(
        'A sessao de origem e a sessao de destino sao a mesma.',
      );
    }

    const initial = await this.prisma.tableSession.findMany({
      where: {
        id: { in: [id, dto.targetSessionId] },
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        table: true,
        bill: {
          include: {
            items: true,
            payments: true,
            splits: true,
            paymentCharges: true,
            receiptDeclarations: { select: { id: true } },
          },
        },
      },
    });
    const initialSource = initial.find((session) => session.id === id);
    const initialTarget = initial.find(
      (session) => session.id === dto.targetSessionId,
    );
    if (!initialSource || !initialTarget) {
      throw new NotFoundException('Sessao de mesa nao encontrada.');
    }
    this.assertSessionsCanMerge(initialSource, initialTarget);

    const merged = await this.prisma.$transaction(
      async (tx) => {
        // Ordem global: contas primeiro, depois mesas. Dentro de cada classe,
        // IDs ordenados evitam deadlock em consolidacoes concorrentes.
        for (const billId of [
          initialSource.bill!.id,
          initialTarget.bill!.id,
        ].sort()) {
          const locked = await lockBillForUpdate(
            tx,
            user.tenantId,
            branchId,
            billId,
          );
          if (!locked) throw new NotFoundException('Conta nao encontrada.');
        }
        for (const tableId of [
          initialSource.tableId,
          initialTarget.tableId,
        ].sort()) {
          const locked = await lockRestaurantTableForUpdate(
            tx,
            user.tenantId,
            branchId,
            tableId,
          );
          if (!locked) throw new NotFoundException('Mesa nao encontrada.');
        }

        const current = await tx.tableSession.findMany({
          where: {
            id: { in: [id, dto.targetSessionId] },
            tenantId: user.tenantId,
            branchId,
          },
          include: {
            table: true,
            bill: {
              include: {
                items: true,
                payments: true,
                splits: true,
                paymentCharges: true,
                receiptDeclarations: { select: { id: true } },
              },
            },
          },
        });
        const source = current.find((session) => session.id === id);
        const target = current.find(
          (session) => session.id === dto.targetSessionId,
        );
        if (!source || !target) {
          throw new NotFoundException('Sessao de mesa nao encontrada.');
        }
        if (
          source.tableId !== initialSource.tableId ||
          target.tableId !== initialTarget.tableId ||
          source.bill?.id !== initialSource.bill?.id ||
          target.bill?.id !== initialTarget.bill?.id
        ) {
          // Os locks acima pertencem ao snapshot do preflight. Se uma sessao
          // mudou de mesa/conta enquanto esperavamos, o novo recurso nao esta
          // sob lock nesta transacao; prosseguir poderia deixar a mesa real
          // ocupada por uma sessao ja consolidada. Falha fechada e o cliente
          // refaz a operacao a partir do snapshot vencedor.
          throw new ConflictException(
            'As sessoes mudaram de mesa ou conta. Atualize o salao antes de juntar.',
          );
        }
        this.assertSessionsCanMerge(source, target);

        const sourceBill = source.bill!;
        const targetBill = target.bill!;
        /*
         * SERVICO DIFERENTE NAO SE JUNTA (revisao do #527, 11/11/2026). A conta
         * de destino recalcula pelo servico DELA: juntar "sem servico" numa
         * mesa com 10% cobraria o serviço que o caixa tirou com motivo (ou o
         * contrario perdoaria o da outra mesa). Nada some calado: o caixa
         * iguala o serviço das duas contas antes.
         */
        if (
          (sourceBill.serviceFeeOverridePercent ?? null) !==
          (targetBill.serviceFeeOverridePercent ?? null)
        ) {
          throw new ConflictException({
            statusCode: 409,
            code: 'MERGE_SERVICE_MISMATCH',
            message:
              'As duas mesas estão com serviço diferente. Iguale o serviço nas duas contas antes de juntar.',
          });
        }
        const now = new Date();
        const reason =
          dto.reason ??
          `Atendimento da mesa ${source.table.code} consolidado na mesa ${target.table.code}`;

        if (sourceBill.items.length > 0) {
          await tx.billItem.createMany({
            data: sourceBill.items.map((item) => ({
              tenantId: user.tenantId,
              branchId,
              billId: targetBill.id,
              orderItemId: item.orderItemId,
              nameSnapshot: item.nameSnapshot,
              quantity: item.quantity,
              unitPriceCents: item.unitPriceCents,
              totalCents: item.totalCents,
            })),
          });
        }

        await tx.order.updateMany({
          where: {
            tenantId: user.tenantId,
            branchId,
            tableSessionId: source.id,
          },
          data: { tableSessionId: target.id },
        });

        /*
         * OS DESCONTOS SE SOMAM (revisao do #527). O motivo e o gerente da
         * conta de destino ficam nas colunas (ou os da origem, se o destino nao
         * tinha); "acima do limite" vale se qualquer um passou. A trilha guarda
         * os DOIS lados inteiros, e a conta de origem (que vira CANCELLED e sai
         * do relatorio) nao leva o desconto aprovado para o esquecimento.
         */
        const targetHasDiscount = targetBill.discountCents > 0;
        const kept = targetHasDiscount ? targetBill : sourceBill;
        await tx.bill.update({
          where: { id: targetBill.id, tenantId: user.tenantId },
          data: {
            discountCents: targetBill.discountCents + sourceBill.discountCents,
            discountReason: kept.discountReason,
            discountNote: kept.discountNote,
            discountApprovedById: kept.discountApprovedById,
            discountApprovedByName: kept.discountApprovedByName,
            discountOverLimit:
              targetBill.discountOverLimit || sourceBill.discountOverLimit,
          },
        });
        if (sourceBill.discountCents > 0) {
          const side = (bill: typeof sourceBill) => ({
            billId: bill.id,
            discountCents: bill.discountCents,
            reason: bill.discountReason,
            note: bill.discountNote,
            approvedById: bill.discountApprovedById,
            overLimit: bill.discountOverLimit,
          });
          // Pela redacao da trilha: `note` de cada lado sai redigida.
          await this.auditLogService.createWithin(tx, {
            tenantId: user.tenantId,
            branchId,
            userId: effectiveActorId(user),
            action: 'bill.discount_merged',
            entity: 'Bill',
            entityId: targetBill.id,
            metadata: {
              source: side(sourceBill),
              target: side(targetBill),
              discountCents:
                targetBill.discountCents + sourceBill.discountCents,
            },
          });
        }
        // Ambas as contas ainda estão OPEN: a taxa acompanha o subtotal
        // consolidado e a configuração vigente, pelo mesmo writer da cobrança.
        // Somar taxas já arredondadas faria o total mudar ao pedir a conta.
        await this.billsService.recalculateForReceiptWithin(
          tx,
          user,
          targetBill.id,
        );
        await tx.bill.update({
          where: { id: sourceBill.id, tenantId: user.tenantId },
          data: {
            status: BillStatus.CANCELLED,
            closedAt: now,
            closedBy: user.sub,
          },
        });

        await tx.tableSession.update({
          where: { id: target.id, tenantId: user.tenantId },
          data: {
            partySize:
              (target.partySize ?? 0) + (source.partySize ?? 0) || null,
            customerId: target.customerId ?? source.customerId,
          },
        });
        await tx.tableSession.update({
          where: { id: source.id, tenantId: user.tenantId },
          data: {
            status: TableSessionStatus.CLOSED,
            closedAt: now,
            closedBy: user.sub,
          },
        });
        await tx.restaurantTable.update({
          where: { id: source.tableId, tenantId: user.tenantId },
          data: {
            status: TableStatus.DIRTY,
            currentSessionId: null,
          },
        });

        await tx.tableStatusHistory.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            tableId: source.tableId,
            fromStatus: source.table.status,
            toStatus: TableStatus.DIRTY,
            reason,
            createdBy: user.sub,
          },
        });
        await tx.tableSessionEvent.createMany({
          data: [
            {
              tenantId: user.tenantId,
              branchId,
              tableSessionId: source.id,
              type: 'session.merged',
              message: reason,
              metadata: this.toJson({
                targetSessionId: target.id,
                targetTableId: target.tableId,
                targetTableCode: target.table.code,
              }),
              createdBy: user.sub,
            },
            {
              tenantId: user.tenantId,
              branchId,
              tableSessionId: target.id,
              type: 'session.merge_received',
              message: reason,
              metadata: this.toJson({
                sourceSessionId: source.id,
                sourceTableId: source.tableId,
                sourceTableCode: source.table.code,
              }),
              createdBy: user.sub,
            },
          ],
        });
        await this.domainEventsService.appendWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          aggregateType: 'TableSession',
          aggregateId: target.id,
          correlationId: source.id,
          eventType: 'table_session.merged',
          payload: {
            sourceSessionId: source.id,
            targetSessionId: target.id,
            sourceBillId: sourceBill.id,
            targetBillId: targetBill.id,
          },
          metadata: { source: 'TableSessionsService.merge', reason },
          createdBy: user.sub,
        });

        return {
          targetSessionId: target.id,
          sourceTableId: source.tableId,
          targetTableId: target.tableId,
          sourceTableCode: source.table.code,
          targetTableCode: target.table.code,
          reason,
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      },
    );

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'table_session.merged',
      entity: 'TableSession',
      entityId: merged.targetSessionId,
      before: this.toJson({
        sourceSessionId: id,
        sourceTableId: merged.sourceTableId,
        targetSessionId: dto.targetSessionId,
        targetTableId: merged.targetTableId,
      }),
      after: this.toJson({
        targetSessionId: merged.targetSessionId,
        releasedTableId: merged.sourceTableId,
      }),
      metadata: this.toJson({ reason: merged.reason }),
    });

    const session = await this.findOne(user, merged.targetSessionId);
    const sessionRef = sessionRealtimeRef(session);
    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table_session.merged',
      {
        session: sessionRef,
        sourceSessionId: id,
        sourceTableId: merged.sourceTableId,
        targetTableId: merged.targetTableId,
      },
    );
    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      merged.targetSessionId,
      'table_session.updated',
      { session: sessionRef },
    );

    return {
      session,
      mergedSessionId: id,
      releasedTableId: merged.sourceTableId,
    };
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

  private assertSessionsCanMerge(
    source: {
      id: string;
      status: TableSessionStatus;
      tableId: string;
      table: { currentSessionId: string | null };
      bill: {
        id: string;
        status: BillStatus;
        paidCents: number;
        payments: unknown[];
        splits: unknown[];
        paymentCharges: unknown[];
        receiptDeclarations: unknown[];
      } | null;
    },
    target: {
      id: string;
      status: TableSessionStatus;
      tableId: string;
      table: { currentSessionId: string | null };
      bill: {
        id: string;
        status: BillStatus;
        paidCents: number;
        payments: unknown[];
        splits: unknown[];
        paymentCharges: unknown[];
        receiptDeclarations: unknown[];
      } | null;
    },
  ) {
    if (
      source.status !== TableSessionStatus.OPEN ||
      target.status !== TableSessionStatus.OPEN
    ) {
      throw new ConflictException(
        'As duas sessoes precisam estar abertas para serem consolidadas.',
      );
    }
    if (
      source.table.currentSessionId !== source.id ||
      target.table.currentSessionId !== target.id
    ) {
      throw new ConflictException(
        'O estado das mesas mudou. Atualize o salao antes de juntar.',
      );
    }
    if (!source.bill || !target.bill) {
      throw new ConflictException('Cada sessao precisa possuir uma conta.');
    }
    for (const bill of [source.bill, target.bill]) {
      if (
        bill.status !== BillStatus.OPEN ||
        bill.paidCents > 0 ||
        bill.payments.length > 0 ||
        bill.splits.length > 0 ||
        bill.paymentCharges.length > 0 ||
        bill.receiptDeclarations.length > 0
      ) {
        throw new ConflictException(
          'Nao e possivel juntar mesas depois de dividir, cobrar ou receber a conta.',
        );
      }
    }
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
