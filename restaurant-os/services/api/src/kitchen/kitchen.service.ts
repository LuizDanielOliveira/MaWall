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
  TableStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import {
  lockCurrentAiActionLease,
  markAiActionEffectCommitted,
  type AiActionLease,
} from '../database/ai-action-lease';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { StockService } from '../inventory/stock.service';
import {
  DomainEventsService,
  NOOP_DOMAIN_EVENTS,
} from '../domain-events/domain-events.service';
import { TicketActionDto } from './dto/ticket-action.dto';
import { TicketQueryDto } from './dto/ticket-query.dto';

type TicketScope = 'kitchen' | 'bar';

@Injectable()
export class KitchenService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
    private readonly stockService: StockService,
    private readonly domainEventsService: DomainEventsService = NOOP_DOMAIN_EVENTS,
  ) {}

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }

    return user.branchId;
  }

  async findTickets(
    user: JwtPayload,
    scope: TicketScope,
    query: TicketQueryDto = {},
  ) {
    const branchId = this.getBranchId(user);
    const activeStatuses = [
      KitchenTicketStatus.OPEN,
      KitchenTicketStatus.IN_PREPARATION,
      KitchenTicketStatus.READY,
    ];

    const tickets = await this.prisma.kitchenTicket.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: query.status
          ? query.status
          : query.includeFinished
            ? undefined
            : { in: activeStatuses },
        kitchenStation: {
          ...this.getStationWhere(scope),
          ...(query.stationId ? { id: query.stationId } : {}),
        },
        order: {
          ...(query.orderId ? { id: query.orderId } : {}),
          ...(query.tableId
            ? {
                session: {
                  tableId: query.tableId,
                },
              }
            : {}),
        },
      },
      orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }],
      include: this.ticketInclude(),
    });

    return this.attachWaiterNames(user.tenantId, tickets);
  }

  /** Anexa o nome do garçom (waiterId -> User.name) sem precisar de relação. */
  private async attachWaiterNames<
    T extends { order: { session: { waiterId: string | null } | null } | null },
  >(tenantId: string, tickets: T[]): Promise<T[]> {
    const waiterIds = Array.from(
      new Set(
        tickets
          .map((ticket) => ticket.order?.session?.waiterId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    if (waiterIds.length === 0) return tickets;

    const users = await this.prisma.user.findMany({
      where: { id: { in: waiterIds }, tenantId },
      select: { id: true, name: true },
    });
    const nameById = new Map(users.map((u) => [u.id, u.name]));

    for (const ticket of tickets) {
      const session = ticket.order?.session;
      if (session?.waiterId) {
        (session as { waiterName?: string | null }).waiterName =
          nameById.get(session.waiterId) ?? null;
      }
    }
    return tickets;
  }

  async findOne(user: JwtPayload, scope: TicketScope, ticketId: string) {
    const branchId = this.getBranchId(user);

    const ticket = await this.prisma.kitchenTicket.findFirst({
      where: {
        id: ticketId,
        tenantId: user.tenantId,
        branchId,
        kitchenStation: this.getStationWhere(scope),
      },
      include: this.ticketInclude(),
    });

    if (!ticket) {
      throw new NotFoundException('Ticket não encontrado');
    }

    return ticket;
  }

  async startTicket(
    user: JwtPayload,
    scope: TicketScope,
    ticketId: string,
    dto: TicketActionDto,
  ) {
    const branchId = this.getBranchId(user);

    const updated = await this.prisma.$transaction(async (tx) => {
      // TRAVA, RELE, JULGA — nesta ordem. A leitura e a guarda de estado moraram
      // fora da transacao ate 09/08/2026, o que fazia dois monitores tocando o
      // mesmo cartao passarem os dois pela mesma guarda. Ver
      // `lockTicketForUpdate`.
      const locked = await this.lockTicketForUpdate(tx, {
        tenantId: user.tenantId,
        branchId,
        ticketId,
      });
      if (!locked) throw new NotFoundException('Ticket não encontrado');

      const ticket = await this.loadLockedTicket(tx, {
        tenantId: user.tenantId,
        branchId,
        scope,
        ticketId,
      });
      if (!ticket) throw new NotFoundException('Ticket não encontrado');

      if (ticket.status !== KitchenTicketStatus.OPEN) {
        throw new BadRequestException(
          'Apenas tickets OPEN podem iniciar preparo',
        );
      }

      const now = new Date();

      const updatedTicket = await tx.kitchenTicket.update({
        where: { id: ticketId },
        data: {
          status: KitchenTicketStatus.IN_PREPARATION,
          startedAt: now,
        },
      });

      const orderItemIds = ticket.items.map((item) => item.orderItemId);

      await tx.orderItem.updateMany({
        where: {
          id: { in: orderItemIds },
          status: {
            in: [OrderItemStatus.QUEUED, OrderItemStatus.SENT],
          },
        },
        data: {
          status: OrderItemStatus.IN_PREPARATION,
          startedAt: now,
        },
      });

      await tx.order.update({
        where: { id: ticket.orderId },
        data: {
          status: OrderStatus.IN_PREPARATION,
        },
      });

      await this.createTimelineEvent(tx, {
        tenantId: user.tenantId,
        branchId,
        tableSessionId: ticket.order.tableSessionId,
        createdBy: user.sub,
        type: `${scope}.ticket.started`,
        message: dto.note ?? `${this.scopeLabel(scope)} iniciou preparo`,
        metadata: {
          ticketId,
          stationId: ticket.kitchenStationId,
          stationName: ticket.kitchenStation.name,
        },
      });

      // O status ANTERIOR sai da transacao junto: ele foi lido DEPOIS da trava,
      // e e o unico valor confiavel para a auditoria dizer de onde o ticket
      // veio. Reler aqui fora devolveria o estado ja alterado.
      return { updatedTicket, statusAnterior: ticket.status };
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: `${scope}.ticket_started`,
      entity: 'KitchenTicket',
      entityId: ticketId,
      before: this.toJson({ status: updated.statusAnterior }),
      after: this.toJson(updated.updatedTicket),
    });

    const fullTicket = await this.findOne(user, scope, ticketId);

    this.emitTicketRealtime(
      user,
      branchId,
      scope,
      'ticket.started',
      fullTicket,
    );

    return fullTicket;
  }

  async readyTicket(
    user: JwtPayload,
    scope: TicketScope,
    ticketId: string,
    dto: TicketActionDto,
  ) {
    const branchId = this.getBranchId(user);

    const updated = await this.prisma.$transaction(async (tx) => {
      // TRAVA, RELE, JULGA — ver `lockTicketForUpdate`.
      const locked = await this.lockTicketForUpdate(tx, {
        tenantId: user.tenantId,
        branchId,
        ticketId,
      });
      if (!locked) throw new NotFoundException('Ticket não encontrado');

      const ticket = await this.loadLockedTicket(tx, {
        tenantId: user.tenantId,
        branchId,
        scope,
        ticketId,
      });
      if (!ticket) throw new NotFoundException('Ticket não encontrado');

      const canMarkReady =
        ticket.status === KitchenTicketStatus.OPEN ||
        ticket.status === KitchenTicketStatus.IN_PREPARATION;

      if (!canMarkReady) {
        throw new BadRequestException(
          'Apenas tickets OPEN ou IN_PREPARATION podem ficar prontos',
        );
      }

      // Config da filial: pular o preparo (OPEN -> READY direto) só se
      // permitido. A leitura entrou na transacao junto com o resto porque ela e
      // CONDICIONAL ao status, e o status so e confiavel depois da trava —
      // deixa-la de fora significaria decidir se pergunta pela configuracao com
      // base num valor que pode ter mudado.
      if (ticket.status === KitchenTicketStatus.OPEN) {
        const settings = await tx.branchSettings.findUnique({
          where: { branchId },
          select: { allowDirectReadyFromOpen: true },
        });
        if (!(settings?.allowDirectReadyFromOpen ?? false)) {
          throw new BadRequestException(
            'Inicie o preparo antes de marcar como pronto.',
          );
        }
      }

      const now = new Date();

      const updatedTicket = await tx.kitchenTicket.update({
        where: { id: ticketId },
        data: {
          status: KitchenTicketStatus.READY,
          readyAt: now,
          startedAt: ticket.startedAt ?? now,
        },
      });

      const orderItemIds = ticket.items.map((item) => item.orderItemId);

      await tx.orderItem.updateMany({
        where: {
          id: { in: orderItemIds },
          status: {
            in: [
              OrderItemStatus.QUEUED,
              OrderItemStatus.SENT,
              OrderItemStatus.IN_PREPARATION,
            ],
          },
        },
        data: {
          status: OrderItemStatus.READY,
          readyAt: now,
          startedAt: ticket.startedAt ?? now,
        },
      });

      await this.emitItemsBatch(
        tx,
        user,
        branchId,
        ticket.orderId,
        ticket.order.tableSessionId,
        orderItemIds,
        OrderItemStatus.READY,
        'order.item.ready',
        'KitchenService.readyTicket',
      );

      await this.stockService.consumeOrderItemsAtTiming(
        tx,
        user,
        orderItemIds,
        'ON_ITEM_READY',
      );

      await this.recalculateOrderStatus(tx, ticket.orderId);

      await this.createTimelineEvent(tx, {
        tenantId: user.tenantId,
        branchId,
        tableSessionId: ticket.order.tableSessionId,
        createdBy: user.sub,
        type: `${scope}.ticket.ready`,
        message:
          dto.note ?? `${this.scopeLabel(scope)} marcou ticket como pronto`,
        metadata: {
          ticketId,
          stationId: ticket.kitchenStationId,
          stationName: ticket.kitchenStation.name,
        },
      });

      // Mesma razao do `startTicket`: o status anterior foi lido depois da
      // trava e e o unico confiavel para a trilha.
      return { updatedTicket, statusAnterior: ticket.status };
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: `${scope}.ticket_ready`,
      entity: 'KitchenTicket',
      entityId: ticketId,
      before: this.toJson({ status: updated.statusAnterior }),
      after: this.toJson(updated.updatedTicket),
    });

    const fullTicket = await this.findOne(user, scope, ticketId);

    this.emitTicketRealtime(user, branchId, scope, 'ticket.ready', fullTicket);

    return fullTicket;
  }

  /**
   * Marca UM item do ticket como pronto (bump por item). Inicia o preparo se o
   * ticket estava OPEN, baixa estoque (se ON_ITEM_READY) e, quando todos os
   * itens ficam prontos, o ticket inteiro vira READY automaticamente.
   */
  async readyItem(
    user: JwtPayload,
    scope: TicketScope,
    ticketId: string,
    orderItemId: string,
  ) {
    const branchId = this.getBranchId(user);

    await this.prisma.$transaction(async (tx) => {
      // TRAVA, RELE, JULGA. Este e o gesto MAIS FREQUENTE do passe e era o
      // unico dos tres sem guarda nenhuma sobre o ITEM — ver o bloco abaixo.
      const locked = await this.lockTicketForUpdate(tx, {
        tenantId: user.tenantId,
        branchId,
        ticketId,
      });
      if (!locked) throw new NotFoundException('Ticket não encontrado');

      const ticket = await this.loadLockedTicket(tx, {
        tenantId: user.tenantId,
        branchId,
        scope,
        ticketId,
      });
      if (!ticket) throw new NotFoundException('Ticket não encontrado');

      const ticketItem = ticket.items.find(
        (item) => item.orderItemId === orderItemId,
      );
      if (!ticketItem) {
        throw new BadRequestException('Item não pertence a este ticket.');
      }
      if (ticket.status === KitchenTicketStatus.DELIVERED) {
        throw new BadRequestException('Ticket já entregue.');
      }

      // A GUARDA QUE FALTAVA, e o cuidado de NAO tirar junto uma coisa util.
      //
      // O `updateMany` abaixo ja filtra por status, entao um segundo toque no
      // mesmo item nao reescrevia a linha — mas `emitItemsBatch` disparava
      // INCONDICIONALMENTE, e `appendWithin` nao tem dedupe: cada repeticao
      // virava um EventStoreEntry e um OutboxEvent que PUBLICA. Com fila
      // offline isso deixa de ser hipotese: replay e o funcionamento normal.
      //
      // O que este `jaPronto` NAO faz e sair da funcao. Re-tocar um item ja
      // pronto e hoje a valvula de escape de um ticket preso em IN_PREPARATION
      // (a recontagem la embaixo o vira para READY). Um `return` aqui mataria
      // essa cura junto com o evento duplicado — entao o efeito colateral e
      // suprimido e a RECONTAGEM continua acontecendo.
      // O status mora no `orderItem` ANINHADO, nao no item do ticket: o
      // KitchenTicketItem e a ligacao, o estado e da linha do pedido. Escrevi
      // errado na primeira versao e o compilador pegou — vale a nota, porque a
      // leitura errada aqui produziria uma guarda sempre falsa, e uma guarda
      // sempre falsa e indistinguivel de nao ter guarda.
      const statusDoItem = ticketItem.orderItem.status;
      const jaPronto =
        statusDoItem === OrderItemStatus.READY ||
        statusDoItem === OrderItemStatus.DELIVERED ||
        statusDoItem === OrderItemStatus.CANCELLED;

      const now = new Date();

      if (!jaPronto) {
        await tx.orderItem.updateMany({
          where: {
            id: orderItemId,
            status: {
              in: [
                OrderItemStatus.QUEUED,
                OrderItemStatus.SENT,
                OrderItemStatus.IN_PREPARATION,
              ],
            },
          },
          data: {
            status: OrderItemStatus.READY,
            readyAt: now,
            startedAt: ticket.startedAt ?? now,
          },
        });

        await this.emitItemsBatch(
          tx,
          user,
          branchId,
          ticket.orderId,
          ticket.order.tableSessionId,
          [orderItemId],
          OrderItemStatus.READY,
          'order.item.ready',
          'KitchenService.readyItem',
        );

        if (ticket.status === KitchenTicketStatus.OPEN) {
          await tx.kitchenTicket.update({
            where: { id: ticketId },
            data: {
              status: KitchenTicketStatus.IN_PREPARATION,
              startedAt: ticket.startedAt ?? now,
            },
          });
        }

        // A baixa de estoque JA e idempotente por `stockConsumedAt`
        // (stock.service.ts: `if (!item || item.stockConsumedAt) continue`), mas
        // ela fica aqui dentro assim mesmo: chamar de novo so para o guard
        // interno recusar e trabalho de banco por nada, num caminho que passa a
        // rodar em replay.
        await this.stockService.consumeOrderItemsAtTiming(
          tx,
          user,
          [orderItemId],
          'ON_ITEM_READY',
        );
      }

      // A RECONTAGEM RODA SEMPRE, inclusive quando o item ja estava pronto: e
      // ela que cura um ticket preso em IN_PREPARATION com todos os itens
      // READY. Sob a trava desta transacao ela deixou de ser uma corrida — dois
      // toques concorrentes em itens diferentes do mesmo ticket nao leem mais o
      // estado um do outro pela metade.
      const items = await tx.orderItem.findMany({
        where: { id: { in: ticket.items.map((i) => i.orderItemId) } },
        select: { status: true },
      });
      const allDone = items.every(
        (i) =>
          i.status === OrderItemStatus.READY ||
          i.status === OrderItemStatus.DELIVERED ||
          i.status === OrderItemStatus.CANCELLED,
      );
      if (allDone) {
        await tx.kitchenTicket.update({
          where: { id: ticketId },
          data: {
            status: KitchenTicketStatus.READY,
            readyAt: now,
            startedAt: ticket.startedAt ?? now,
          },
        });
      }

      await this.recalculateOrderStatus(tx, ticket.orderId);
    });

    const fullTicket = await this.findOne(user, scope, ticketId);
    this.emitTicketRealtime(
      user,
      branchId,
      scope,
      'ticket.updated',
      fullTicket,
    );
    return fullTicket;
  }

  async deliverTicket(
    user: JwtPayload,
    scope: TicketScope,
    ticketId: string,
    dto: TicketActionDto,
    expectedTableSessionId?: string,
  ) {
    const branchId = this.getBranchId(user);

    const result = await this.prisma.$transaction(async (tx) => {
      const lockedTickets = expectedTableSessionId
        ? await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
            SELECT ticket."id"
            FROM "KitchenTicket" AS ticket
            INNER JOIN "Order" AS restaurant_order
              ON restaurant_order."id" = ticket."orderId"
              AND restaurant_order."tenantId" = ticket."tenantId"
              AND restaurant_order."branchId" = ticket."branchId"
            WHERE ticket."id" = ${ticketId}
              AND ticket."tenantId" = ${user.tenantId}
              AND ticket."branchId" = ${branchId}
              AND restaurant_order."tableSessionId" = ${expectedTableSessionId}
            FOR UPDATE OF ticket, restaurant_order
          `)
        : await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
            SELECT ticket."id"
            FROM "KitchenTicket" AS ticket
            INNER JOIN "Order" AS restaurant_order
              ON restaurant_order."id" = ticket."orderId"
              AND restaurant_order."tenantId" = ticket."tenantId"
              AND restaurant_order."branchId" = ticket."branchId"
            WHERE ticket."id" = ${ticketId}
              AND ticket."tenantId" = ${user.tenantId}
              AND ticket."branchId" = ${branchId}
            FOR UPDATE OF ticket, restaurant_order
          `);

      if (lockedTickets.length === 0) {
        if (expectedTableSessionId) {
          throw new ConflictException(
            'O ticket mudou de sessao. Atualize a mesa antes de entregar.',
          );
        }
        throw new NotFoundException('Ticket não encontrado');
      }

      const ticket = await tx.kitchenTicket.findFirst({
        where: {
          id: ticketId,
          tenantId: user.tenantId,
          branchId,
          kitchenStation: this.getStationWhere(scope),
          order: expectedTableSessionId
            ? { tableSessionId: expectedTableSessionId }
            : undefined,
        },
        include: this.ticketInclude(),
      });
      if (!ticket) {
        throw new ConflictException(
          'O ticket mudou. Atualize a fila antes de entregar.',
        );
      }
      if (
        expectedTableSessionId &&
        ticket.status === KitchenTicketStatus.DELIVERED
      ) {
        // O modo garcom pode repetir a mesma entrega quando a resposta 2xx se
        // perde ou quando um lote teve sucesso parcial. Para a mesma sessao, o
        // estado terminal ja confirmado e um sucesso idempotente sem efeitos.
        return {
          alreadyDelivered: true as const,
          ticket,
        };
      }
      if (ticket.status !== KitchenTicketStatus.READY) {
        throw new ConflictException('Apenas tickets READY podem ser entregues');
      }

      const now = new Date();

      const updatedTicket = await tx.kitchenTicket.update({
        where: { id: ticketId },
        data: {
          status: KitchenTicketStatus.DELIVERED,
          deliveredAt: now,
        },
      });

      const orderItemIds = ticket.items.map((item) => item.orderItemId);

      await tx.orderItem.updateMany({
        where: {
          id: { in: orderItemIds },
          status: OrderItemStatus.READY,
        },
        data: {
          status: OrderItemStatus.DELIVERED,
          deliveredAt: now,
        },
      });

      await this.emitItemsBatch(
        tx,
        user,
        branchId,
        ticket.orderId,
        ticket.order.tableSessionId,
        orderItemIds,
        OrderItemStatus.DELIVERED,
        'order.item.delivered',
        'KitchenService.deliverTicket',
      );

      const stockChanges = await this.stockService.consumeOrderItemsAtTiming(
        tx,
        user,
        orderItemIds,
        'ON_ITEM_DELIVERED',
      );

      await this.recalculateOrderStatus(tx, ticket.orderId);

      const tableChange = await this.recalculateSessionTableStatus(tx, {
        tenantId: user.tenantId,
        branchId,
        tableSessionId: ticket.order.tableSessionId,
        createdBy: user.sub,
        reason: `${this.scopeLabel(scope)} entregou ticket`,
      });

      await this.createTimelineEvent(tx, {
        tenantId: user.tenantId,
        branchId,
        tableSessionId: ticket.order.tableSessionId,
        createdBy: user.sub,
        type: `${scope}.ticket.delivered`,
        message:
          dto.note ?? `${this.scopeLabel(scope)} marcou ticket como entregue`,
        metadata: {
          ticketId,
          stationId: ticket.kitchenStationId,
          stationName: ticket.kitchenStation.name,
        },
      });

      return {
        alreadyDelivered: false as const,
        beforeTicket: ticket,
        updatedTicket,
        tableChange,
        stockChanges,
      };
    });

    if (result.alreadyDelivered) {
      return this.findOne(user, scope, ticketId);
    }

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: `${scope}.ticket_delivered`,
      entity: 'KitchenTicket',
      entityId: ticketId,
      before: this.toJson({ status: result.beforeTicket.status }),
      after: this.toJson(result.updatedTicket),
    });

    await this.stockService.auditConsumption(user, result.stockChanges, {
      ticketId,
      scope,
    });

    const fullTicket = await this.findOne(user, scope, ticketId);

    this.emitTicketRealtime(
      user,
      branchId,
      scope,
      'ticket.delivered',
      fullTicket,
    );

    if (result.tableChange) {
      this.realtimeService.emitToBranch(
        user.tenantId,
        branchId,
        'table.status_changed',
        {
          table: result.tableChange.table,
          fromStatus: result.tableChange.fromStatus,
          toStatus: result.tableChange.toStatus,
          reason: result.tableChange.reason,
        },
      );
    }

    return fullTicket;
  }

  /**
   * Fura a fila: o ticket passa a valer max(prioridade ativa)+1 na estação do
   * escopo. Precondição otimista (status+updatedAt) contra corrida com bump;
   * quando chamado pela IA, o lease é validado e o efeito marcado NA MESMA
   * transação (contrato de ai-action-lease).
   */
  async prioritizeTicket(
    user: JwtPayload,
    scope: TicketScope,
    ticketId: string,
    dto: TicketActionDto = {},
    actionLease?: AiActionLease,
  ) {
    const branchId = this.getBranchId(user);

    const ticket = await this.getTicketForAction(
      user.tenantId,
      branchId,
      scope,
      ticketId,
    );

    if (
      ticket.status !== KitchenTicketStatus.OPEN &&
      ticket.status !== KitchenTicketStatus.IN_PREPARATION
    ) {
      throw new BadRequestException(
        'Apenas tickets na fila ou em preparo podem ser priorizados',
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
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

      const top = await tx.kitchenTicket.aggregate({
        where: {
          tenantId: user.tenantId,
          branchId,
          status: {
            in: [KitchenTicketStatus.OPEN, KitchenTicketStatus.IN_PREPARATION],
          },
          kitchenStation: this.getStationWhere(scope),
        },
        _max: { priority: true },
      });
      const nextPriority = Math.max(
        (top._max.priority ?? 0) + 1,
        ticket.priority + 1,
      );

      const claimed = await tx.kitchenTicket.updateMany({
        where: {
          id: ticketId,
          tenantId: user.tenantId,
          branchId,
          status: ticket.status,
          updatedAt: ticket.updatedAt,
        },
        data: { priority: nextPriority },
      });
      if (claimed.count !== 1) {
        throw new ConflictException(
          'O ticket mudou enquanto a priorização era aplicada.',
        );
      }

      await this.createTimelineEvent(tx, {
        tenantId: user.tenantId,
        branchId,
        tableSessionId: ticket.order.tableSessionId,
        createdBy: user.sub,
        type: `${scope}.ticket.prioritized`,
        message: dto.note ?? `${this.scopeLabel(scope)} priorizou o preparo`,
        metadata: {
          ticketId,
          stationId: ticket.kitchenStationId,
          stationName: ticket.kitchenStation.name,
          priority: nextPriority,
        },
      });

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'KitchenTicket',
        aggregateId: ticketId,
        correlationId: ticket.order.tableSessionId,
        causationId: actionLease?.executionId,
        eventType: `${scope === 'bar' ? 'bar' : 'kitchen'}.ticket.prioritized`,
        payload: {
          ticketId,
          orderId: ticket.orderId,
          priority: nextPriority,
          previousPriority: ticket.priority,
        },
        metadata: { source: 'KitchenService.prioritizeTicket' },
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
          'Não foi possível registrar o efeito da ação de IA.',
        );
      }

      return tx.kitchenTicket.findFirst({
        where: { id: ticketId, tenantId: user.tenantId, branchId },
      });
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: `${scope}.ticket_prioritized`,
      entity: 'KitchenTicket',
      entityId: ticketId,
      before: this.toJson({ priority: ticket.priority }),
      after: this.toJson({ priority: updated?.priority ?? null }),
    });

    const fullTicket = await this.findOne(user, scope, ticketId);

    this.emitTicketRealtime(
      user,
      branchId,
      scope,
      'ticket.updated',
      fullTicket,
    );

    return fullTicket;
  }

  private async getTicketForAction(
    tenantId: string,
    branchId: string,
    scope: TicketScope,
    ticketId: string,
  ) {
    const ticket = await this.prisma.kitchenTicket.findFirst({
      where: {
        id: ticketId,
        tenantId,
        branchId,
        kitchenStation: this.getStationWhere(scope),
      },
      include: this.ticketInclude(),
    });

    if (!ticket) {
      throw new NotFoundException('Ticket não encontrado');
    }

    return ticket;
  }

  /**
   * TRAVA A LINHA DO TICKET E O RECARREGA DENTRO DA TRANSACAO.
   *
   * POR QUE ISTO PRECISOU SAIR DE DENTRO DO `deliverTicket`. Ate 09/08/2026 so a
   * ENTREGA travava a linha; `startTicket`, `readyTicket` e `readyItem` liam por
   * `getTicketForAction` — um `findFirst` puro, SEM trava e FORA de qualquer
   * transacao — e so entao avaliavam a guarda de estado. Guarda de estado sobre
   * leitura sem trava nao garante nada sob concorrencia, e a cozinha e o lugar
   * do sistema onde a concorrencia e a REGRA: dois monitores mostram o mesmo
   * cartao, e duas pessoas tocam nele ao mesmo tempo o tempo todo.
   *
   * O QUE A FALTA DE TRAVA PRODUZIA, e nao e cosmetico:
   *
   *  - EVENTO DE DOMINIO DUPLICADO. Em `readyItem`, o `updateMany` filtra por
   *    status (entao a segunda chamada nao reescreve o item), mas o
   *    `emitItemsBatch` disparava INCONDICIONALMENTE. `appendWithin` nao tem
   *    dedupe, entao cada duplicata virava um EventStoreEntry E um OutboxEvent
   *    que PUBLICA — ou seja, vazava para fora do sistema.
   *  - TICKET PRESO EM PREPARO. Dois `readyItem` concorrentes em itens
   *    DIFERENTES do mesmo ticket liam a recontagem sob READ COMMITTED antes de
   *    o outro commitar; os dois concluiam "ainda falta item" e o ticket ficava
   *    IN_PREPARATION com todos os itens READY.
   *
   * Serializar POR TICKET resolve os dois de uma vez, e o custo e aceitavel: as
   * transacoes sao curtas e o passe ja e, na pratica, um gesto por ticket.
   *
   * `expectedTableSessionId` existe porque a entrega precisa provar que o ticket
   * nao trocou de sessao de mesa no meio do caminho — quem nao passa esse
   * argumento simplesmente nao faz essa checagem.
   */
  private async lockTicketForUpdate(
    tx: Prisma.TransactionClient,
    params: {
      tenantId: string;
      branchId: string;
      ticketId: string;
      expectedTableSessionId?: string | null;
    },
  ): Promise<boolean> {
    const { tenantId, branchId, ticketId, expectedTableSessionId } = params;
    // Duas variantes literais em vez de um `where` montado: o gate
    // `check-tenant-query-scoping` le o TEXTO dos argumentos e nao enxerga
    // interpolacao condicional — escrever as duas e o que deixa a catraca
    // conseguir provar o escopo que ja era verdade.
    const locked = expectedTableSessionId
      ? await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT ticket."id"
          FROM "KitchenTicket" AS ticket
          INNER JOIN "Order" AS restaurant_order
            ON restaurant_order."id" = ticket."orderId"
            AND restaurant_order."tenantId" = ticket."tenantId"
            AND restaurant_order."branchId" = ticket."branchId"
          WHERE ticket."id" = ${ticketId}
            AND ticket."tenantId" = ${tenantId}
            AND ticket."branchId" = ${branchId}
            AND restaurant_order."tableSessionId" = ${expectedTableSessionId}
          FOR UPDATE OF ticket, restaurant_order
        `)
      : await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT ticket."id"
          FROM "KitchenTicket" AS ticket
          INNER JOIN "Order" AS restaurant_order
            ON restaurant_order."id" = ticket."orderId"
            AND restaurant_order."tenantId" = ticket."tenantId"
            AND restaurant_order."branchId" = ticket."branchId"
          WHERE ticket."id" = ${ticketId}
            AND ticket."tenantId" = ${tenantId}
            AND ticket."branchId" = ${branchId}
          FOR UPDATE OF ticket, restaurant_order
        `);
    return locked.length > 0;
  }

  /**
   * O ticket relido DEPOIS da trava — a unica leitura em que a guarda de estado
   * pode confiar. Ler antes da trava e o mesmo que nao ter guarda: o valor pode
   * ter mudado entre a leitura e a escrita.
   */
  private async loadLockedTicket(
    tx: Prisma.TransactionClient,
    params: {
      tenantId: string;
      branchId: string;
      scope: TicketScope;
      ticketId: string;
    },
  ) {
    return tx.kitchenTicket.findFirst({
      where: {
        id: params.ticketId,
        tenantId: params.tenantId,
        branchId: params.branchId,
        kitchenStation: this.getStationWhere(params.scope),
      },
      include: this.ticketInclude(),
    });
  }

  // Spine: emite transição em lote de itens do Order (order.item.ready /
  // order.item.delivered) para a projeção item-level. Append opcional.
  private async emitItemsBatch(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    branchId: string,
    orderId: string,
    tableSessionId: string | null,
    orderItemIds: string[],
    status: OrderItemStatus,
    eventType: string,
    source: string,
  ) {
    if (orderItemIds.length === 0) {
      return;
    }
    await this.domainEventsService.appendWithin(tx, {
      tenantId: user.tenantId,
      branchId,
      aggregateType: 'Order',
      aggregateId: orderId,
      correlationId: tableSessionId,
      eventType,
      payload: { orderId, orderItemIds, status },
      metadata: { source },
      createdBy: user.sub,
    });
  }

  private async recalculateOrderStatus(
    tx: Prisma.TransactionClient,
    orderId: string,
  ) {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: {
        items: true,
      },
    });

    if (!order) {
      throw new BadRequestException('Pedido não encontrado');
    }

    const activeItems = order.items.filter(
      (item) => item.status !== OrderItemStatus.CANCELLED,
    );

    if (activeItems.length === 0) {
      return order;
    }

    const allDelivered = activeItems.every(
      (item) => item.status === OrderItemStatus.DELIVERED,
    );

    const isReadyOrDelivered = (status: OrderItemStatus) =>
      status === OrderItemStatus.READY || status === OrderItemStatus.DELIVERED;

    const allReadyOrDelivered = activeItems.every((item) =>
      isReadyOrDelivered(item.status),
    );

    const someReadyOrDelivered = activeItems.some((item) =>
      isReadyOrDelivered(item.status),
    );

    const someInPreparation = activeItems.some(
      (item) => item.status === OrderItemStatus.IN_PREPARATION,
    );

    let nextStatus = order.status;

    if (allDelivered) {
      nextStatus = OrderStatus.DELIVERED;
    } else if (allReadyOrDelivered) {
      nextStatus = OrderStatus.READY;
    } else if (someReadyOrDelivered) {
      nextStatus = OrderStatus.PARTIALLY_READY;
    } else if (someInPreparation) {
      nextStatus = OrderStatus.IN_PREPARATION;
    }

    if (nextStatus === order.status) {
      return order;
    }

    const updated = await tx.order.update({
      where: { id: orderId },
      data: {
        status: nextStatus,
      },
    });

    // Spine: status pós-envio progride aqui (cozinha/bar). Emite o evento de
    // Order para a projeção refletir o lifecycle completo, não congelar em SENT.
    await this.domainEventsService.appendWithin(tx, {
      tenantId: order.tenantId,
      branchId: order.branchId,
      aggregateType: 'Order',
      aggregateId: orderId,
      correlationId: order.tableSessionId,
      eventType: 'order.status.changed',
      payload: {
        orderId,
        fromStatus: order.status,
        status: nextStatus,
      },
      metadata: { source: 'KitchenService.recalculateOrderStatus' },
    });

    return updated;
  }

  private async recalculateSessionTableStatus(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      branchId: string;
      tableSessionId: string | null;
      createdBy: string;
      reason: string;
    },
  ) {
    if (!input.tableSessionId) {
      return null;
    }

    const session = await tx.tableSession.findUnique({
      where: {
        id: input.tableSessionId,
      },
      include: {
        table: true,
        bill: true,
        orders: {
          include: {
            items: true,
          },
        },
      },
    });

    if (!session || !session.table) {
      return null;
    }

    const activeOrders = session.orders.filter(
      (order) => order.status !== OrderStatus.CANCELLED,
    );

    const activeItems = activeOrders.flatMap((order) =>
      order.items.filter((item) => item.status !== OrderItemStatus.CANCELLED),
    );

    const isProductionItemStatus = (status: OrderItemStatus) =>
      status === OrderItemStatus.QUEUED ||
      status === OrderItemStatus.SENT ||
      status === OrderItemStatus.IN_PREPARATION ||
      status === OrderItemStatus.READY;

    const hasProductionItems = activeItems.some((item) =>
      isProductionItemStatus(item.status),
    );

    const hasPaymentFlow =
      session.table.status === TableStatus.WAITING_PAYMENT ||
      session.bill?.status === BillStatus.PARTIALLY_PAID ||
      session.bill?.status === BillStatus.PAID;

    let nextStatus = session.table.status;

    if (hasProductionItems) {
      nextStatus = TableStatus.ORDER_IN_PROGRESS;
    } else if (hasPaymentFlow) {
      nextStatus = TableStatus.WAITING_PAYMENT;
    } else if (session.table.currentSessionId) {
      nextStatus = TableStatus.OCCUPIED;
    }

    if (nextStatus === session.table.status) {
      return null;
    }

    const updatedTable = await tx.restaurantTable.update({
      where: {
        id: session.table.id,
      },
      data: {
        status: nextStatus,
      },
    });

    await tx.tableStatusHistory.create({
      data: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        tableId: session.table.id,
        fromStatus: session.table.status,
        toStatus: nextStatus,
        reason: input.reason,
        createdBy: input.createdBy,
      },
    });

    return {
      table: updatedTable,
      fromStatus: session.table.status,
      toStatus: nextStatus,
      reason: input.reason,
    };
  }

  private async createTimelineEvent(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      branchId: string;
      tableSessionId: string | null;
      type: string;
      message: string;
      createdBy: string;
      metadata?: Record<string, unknown>;
    },
  ) {
    if (!input.tableSessionId) {
      return null;
    }

    return tx.tableSessionEvent.create({
      data: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        tableSessionId: input.tableSessionId,
        type: input.type,
        message: input.message,
        createdBy: input.createdBy,
        metadata: input.metadata ? this.toJson(input.metadata) : undefined,
      },
    });
  }

  private getStationWhere(scope: TicketScope) {
    if (scope === 'bar') {
      return {
        type: StationType.BAR,
      };
    }

    return {
      type: {
        in: [
          StationType.KITCHEN,
          StationType.GRILL,
          StationType.DESSERT,
          StationType.SUSHI,
          StationType.COFFEE,
          StationType.OTHER,
        ],
      },
    };
  }

  private scopeLabel(scope: TicketScope) {
    return scope === 'bar' ? 'Bar' : 'Cozinha';
  }

  private emitTicketRealtime(
    user: JwtPayload,
    branchId: string,
    scope: TicketScope,
    eventSuffix: string,
    ticket: unknown,
  ) {
    const event = `${scope}.${eventSuffix}`;

    this.realtimeService.emitToBranch(user.tenantId, branchId, event, {
      ticket,
    });
  }

  private ticketInclude() {
    return {
      kitchenStation: true,
      order: {
        include: {
          session: {
            include: {
              table: true,
            },
          },
        },
      },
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
    } satisfies Prisma.KitchenTicketInclude;
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
