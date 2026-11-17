import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BillStatus,
  DeliveryStatus,
  KitchenTicketStatus,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  Prisma,
  ProductType,
  StationType,
  TableStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { effectiveActorId, withAuditSubject } from '../auth/effective-actor';
import {
  AuditLogService,
  type CreateAuditLogInput,
} from '../audit/audit.service';
import {
  lockCurrentAiActionLease,
  markAiActionEffectCommitted,
  type AiActionLease,
} from '../database/ai-action-lease';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { ticketRealtimeRef } from '../realtime/realtime-refs';
import { CHANNEL_LEFT_KITCHEN_STATUSES } from '../integrations/channel-left-kitchen';
import {
  itemInMenuOrder,
  type ItemWithMenuSupport,
  MENU_ORDER_PRODUCT_INCLUDE,
} from '../orders/order-item-modifiers-menu-order';
import { StockService } from '../inventory/stock.service';
import {
  DomainEventsService,
  NOOP_DOMAIN_EVENTS,
} from '../domain-events/domain-events.service';
import { TicketActionDto } from './dto/ticket-action.dto';
import { TicketQueryDto } from './dto/ticket-query.dto';
import {
  KITCHEN_DELIVER_CHANNEL_ORDER,
  passMayConclude,
  passReleaseVerdict,
} from './pass-release-policy';
import { CHANNEL_ORDER_ORIGINS } from '../orders/channel-origin';
import { KITCHEN_TICKET_READ_OMIT } from '../orders/order-read-omit';
import {
  ORDER_READY_OVERDUE,
  READY_OVERDUE_ACTIVE_STATUSES,
  READY_OVERDUE_ENTITY,
  readyOverdueResolvedData,
} from '../operational-alerts/ready-overdue-alert';
import type { ReadyHow } from './ready-clock';

export type TicketScope = 'kitchen' | 'bar';

/** Comanda VIVA: na fila ou no fogo. So ela pode ficar pronta. */
const LIVE_TICKET_STATUSES: KitchenTicketStatus[] = [
  KitchenTicketStatus.OPEN,
  KitchenTicketStatus.IN_PREPARATION,
];

/**
 * 409 do nucleo do pronto: a comanda deixou de estar viva (ou saiu da conta,
 * da filial ou do pedido) entre a leitura de quem chamou e a escrita. E o
 * mesmo codigo da disputa do confirmar da Tela de Tudo.
 */
export const READY_CORE_CONCURRENT = 'ORDER_READY_CONCURRENT';

/** A praca do bar responde pelo escopo `bar`; todas as outras, por `kitchen`. */
export function ticketScopeOfStation(
  type: string | null | undefined,
): TicketScope {
  return type === StationType.BAR ? 'bar' : 'kitchen';
}

/**
 * Uma comanda como o nucleo do pronto a recebe, JA TRAVADA por quem chama
 * (o KDS trava comanda e pedido; o confirmar trava o pedido e depois as
 * comandas). `readyDueAt` e `readyDeadlineAt` so servem para `howOf` e para
 * saber se ha aviso de atraso a fechar: o nucleo nunca os grava.
 */
export type ReadyCoreTicket = {
  id: string;
  orderId: string;
  kitchenStationId: string;
  status: KitchenTicketStatus;
  startedAt: Date | null;
  readyDueAt: Date | null;
  readyDeadlineAt: Date | null;
  scope: TicketScope;
  stationName: string;
  tableSessionId: string | null;
  orderItemIds: readonly string[];
};

export type ReadyCoreInput = {
  tickets: ReadonlyArray<ReadyCoreTicket>;
  /** Como o pronto entra no historico: `KITCHEN` no KDS, o relogio no confirmar. */
  howOf: (ticket: ReadyCoreTicket) => ReadyHow;
  now: Date;
  /** Texto da linha do tempo da mesa (so pedido de mesa tem linha do tempo). */
  note?: string | null;
  /** `metadata.source` do evento de itens prontos. */
  source?: string;
  /**
   * Onde a trilha de cada comanda e gravada. `within` (padrao): na transacao,
   * junto com o pronto. `after-commit`: devolvida em `pendingAudits`, para
   * quem chama gravar depois do commit (o KDS, como sempre fez).
   */
  audit?: 'within' | 'after-commit';
};

export type ReadyCoreResult = {
  /** O ator efetivo gravado em `readyById` (`effectiveActorId`). */
  readyById: string;
  tickets: Array<{
    id: string;
    orderId: string;
    scope: TicketScope;
    statusBefore: KitchenTicketStatus;
    readyHow: ReadyHow;
    readyAt: Date;
  }>;
  /** O status de cada pedido depois da recontagem. */
  orders: Array<{ orderId: string; status: OrderStatus }>;
  /** Pedidos cujo aviso `ORDER_READY_OVERDUE` fechou nesta transacao. */
  resolvedOverdueOrderIds: string[];
  /** Trilhas a gravar depois do commit (so com `audit: 'after-commit'`). */
  pendingAudits: CreateAuditLogInput[];
};

/*
 * A comanda como a tela de producao a recebe: `ticketInclude` le os passos do
 * produto e a posicao e a data de cada opcao so para ordenar, e
 * `withMenuOrderedModifiers` os tira depois. Tipos condicionais para que a
 * comanda que nao traz itens (o teste que monta a linha pela metade) passe
 * como esta.
 */
type ScreenModifier<M> = Omit<M, 'modifier' | 'createdAt'>;
type ScreenProduct<P> = P extends { modifierGroups: unknown }
  ? Omit<P, 'modifierGroups'>
  : P;
type ScreenOrderItem<I> = I extends {
  modifiers: Array<infer M>;
  product: infer P;
}
  ? Omit<I, 'modifiers' | 'product'> & {
      modifiers: Array<ScreenModifier<M>>;
      product: ScreenProduct<P>;
    }
  : I;
type ScreenEntry<E> = E extends { orderItem: infer I }
  ? Omit<E, 'orderItem'> & { orderItem: ScreenOrderItem<I> }
  : E;
type KitchenScreenTicket<T> = T extends { items: Array<infer E> }
  ? Omit<T, 'items'> & { items: Array<ScreenEntry<E>> }
  : T;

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
    // So a fila ATIVA ganha o filtro do passe: o historico e a busca por
    // status explicito continuam vendo tudo. Ver `activePassOrderWhere`.
    const dashboard = query.view === 'dashboard';
    const onlyActive = !dashboard && !query.status && !query.includeFinished;
    const now = Date.now();

    const where: Prisma.KitchenTicketWhereInput = {
      tenantId: user.tenantId,
      branchId,
      status: query.status
        ? query.status
        : dashboard || query.includeFinished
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
        ...(onlyActive ? this.openOrderWhere() : {}),
      },
      ...(onlyActive ? { OR: this.passVisibleWhere() } : {}),
      // O painel precisa da fila viva e das entregas das ultimas duas horas,
      // nunca de todos os meses do restaurante. Tickets ainda ativos nao
      // recebem corte de idade; o filtro do passe acompanha o proprio KDS.
      ...(dashboard
        ? {
            OR: [
              ...this.passVisibleWhere(),
              {
                status: KitchenTicketStatus.DELIVERED,
                deliveredAt: {
                  gte: new Date(now - 2 * 60 * 60_000),
                  lte: new Date(now),
                },
              },
            ],
          }
        : {}),
    };
    const orderBy: Prisma.KitchenTicketOrderByWithRelationInput[] = [
      { priority: 'desc' },
      { createdAt: 'asc' },
      { id: 'asc' },
    ];
    const include = this.ticketInclude();
    // Pronto pelo tempo: a tela le o relogio e como o pronto foi dado, nunca
    // o id de quem deu o pronto nem a memoria do +5 (`order-read-omit.ts`).
    const omit = KITCHEN_TICKET_READ_OMIT;
    if (!dashboard && (query.includeFinished || query.status)) {
      // O historico continua completo. Hidratar todas as relacoes de meses
      // em uma unica consulta estoura o limite de parametros do Postgres.
      const ids = await this.prisma.kitchenTicket.findMany({
        where: { ...where, tenantId: user.tenantId },
        orderBy,
        select: { id: true },
      });
      type Ticket = Prisma.KitchenTicketGetPayload<{
        include: typeof include;
        omit: typeof omit;
      }>;
      const byId = new Map<string, Ticket>();
      for (let offset = 0; offset < ids.length; offset += 250) {
        const batch = await this.prisma.kitchenTicket.findMany({
          where: {
            ...where,
            tenantId: user.tenantId,
            id: { in: ids.slice(offset, offset + 250).map((row) => row.id) },
          },
          include,
          omit,
        });
        for (const ticket of batch) byId.set(ticket.id, ticket);
      }
      const tickets = ids.flatMap(({ id }) => {
        const ticket = byId.get(id);
        return ticket ? [ticket] : [];
      });
      return this.attachWaiterNames(user.tenantId, tickets);
    }
    const tickets = await this.prisma.kitchenTicket.findMany({
      where: { ...where, tenantId: user.tenantId },
      orderBy,
      include,
      omit,
    });

    return this.attachWaiterNames(user.tenantId, tickets);
  }

  /**
   * O PEDIDO QUE JA SAIU DA COZINHA POR OUTRO CAMINHO nao fica no passe.
   *
   * Desde 11/09/2026 o passe para em PRONTO para pedido do iFood e de entrega
   * da loja publica (`pass-release-policy.ts`). Quem conclui e o CON do
   * parceiro ou a baixa da corrida na Central de Rotas — e os dois FECHAM a
   * comanda junto com o pedido. Entre a saida e a conclusao, porem, a comida ja
   * saiu e a comanda continua READY: sem este filtro ela ficaria no trilho "No
   * passe" e nos contadores de prontos ate o CON ou a baixa chegarem.
   *
   * So LEITURA. Em pedido de salao nada vivo some: o pedido so vira DELIVERED
   * quando todas as comandas dele foram entregues.
   *
   * SO A COMANDA PRONTA SAI DO PASSE (14/11/2026). Antes o filtro valia para
   * qualquer comanda ativa, e o pedido 6124 do iFood (Caserita, marca Sabor
   * que Vicia) sumiu da cozinha EM PREPARO: "Despachar no iFood" mandou o DSP,
   * o vinculo virou DISPATCHED, a comanda deixou de aparecer e ninguem
   * conseguia marcar pronto — e sem pronto a Central recusa o despacho
   * ("O pedido precisa estar pronto antes de sair para entrega"). Comanda
   * ABERTA ou EM PREPARO aparece SEMPRE, diga o parceiro o que disser: so
   * quem pode tira-la da tela e a propria cozinha, marcando pronto.
   */
  private passVisibleWhere(): Prisma.KitchenTicketWhereInput[] {
    return [
      {
        status: {
          in: [KitchenTicketStatus.OPEN, KitchenTicketStatus.IN_PREPARATION],
        },
        order: this.openOrderWhere(),
      },
      {
        status: KitchenTicketStatus.READY,
        order: this.activePassOrderWhere(),
      },
    ];
  }

  /** Pedido encerrado (entregue ou cancelado) nao tem comanda viva no passe. */
  private openOrderWhere() {
    return {
      status: { notIn: [OrderStatus.DELIVERED, OrderStatus.CANCELLED] },
    } satisfies Prisma.OrderWhereInput;
  }

  private activePassOrderWhere() {
    return {
      ...this.openOrderWhere(),
      NOT: [
        {
          channelLink: {
            is: { externalStatus: { in: [...CHANNEL_LEFT_KITCHEN_STATUSES] } },
          },
        },
        {
          // Corrida em rota ou entregue so tira do passe pedido de CANAL: a
          // entrega interna continua sendo concluida pelo passe, como sempre.
          origin: { in: [...CHANNEL_ORDER_ORIGINS, OrderOrigin.PUBLIC_LINK] },
          delivery: {
            is: {
              status: {
                in: [DeliveryStatus.DISPATCHED, DeliveryStatus.DELIVERED],
              },
            },
          },
        },
      ],
    } satisfies Prisma.OrderWhereInput;
  }

  /**
   * As opcoes de cada item na ordem do cardapio, nao na do uuid: elas nascem
   * com o mesmo `createdAt` e a tela mostrava a 2a pizza antes da 1a
   * (`modifier-menu-order.ts`).
   *
   * Depois de ordenar, SAEM os campos lidos so para isso (15/11/2026): os
   * passos do produto (`product.modifierGroups`) e, em cada opcao, a posicao
   * (`modifier`) e o `createdAt`. E o mesmo corte de `itemInMenuOrder`
   * (`order-item-modifiers-menu-order.ts`), mais o `createdAt`, que a lista
   * de pedidos devolve e a comanda nunca devolveu. A resposta volta ao
   * contrato de `KitchenTicketOrderItem` (ver `ticketInclude`): esta e a
   * leitura mais quente da casa, e os passos de cada item quase dobravam o
   * que o servidor serializava para 400 comandas de pizza.
   */
  private withMenuOrderedModifiers<T>(ticket: T): KitchenScreenTicket<T> {
    const items = (ticket as { items?: unknown }).items;
    if (!Array.isArray(items)) return ticket as KitchenScreenTicket<T>;
    return {
      ...ticket,
      items: items.map((entry: unknown) => {
        const orderItem = (entry as { orderItem?: ItemWithMenuSupport | null })
          .orderItem;
        if (!orderItem || !Array.isArray(orderItem.modifiers)) return entry;
        const { modifiers, ...visible } = itemInMenuOrder(orderItem);
        return {
          ...(entry as object),
          orderItem: {
            ...visible,
            modifiers: modifiers.map(({ createdAt: _createdAt, ...option }) => {
              void _createdAt;
              return option;
            }),
          },
        };
      }),
    } as KitchenScreenTicket<T>;
  }

  /**
   * Anexa o nome do garçom (waiterId -> User.name) sem precisar de relação, e
   * devolve cada comanda como a tela a recebe (`withMenuOrderedModifiers`).
   */
  private async attachWaiterNames<
    T extends { order: { session: { waiterId: string | null } | null } | null },
  >(tenantId: string, tickets: T[]): Promise<Array<KitchenScreenTicket<T>>> {
    const waiterIds = Array.from(
      new Set(
        tickets
          .map((ticket) => ticket.order?.session?.waiterId)
          .filter((id): id is string => Boolean(id)),
      ),
    );

    const nameById = new Map<string, string>();
    for (let offset = 0; offset < waiterIds.length; offset += 250) {
      const users = await this.prisma.user.findMany({
        where: { id: { in: waiterIds.slice(offset, offset + 250) }, tenantId },
        select: { id: true, name: true },
      });
      for (const user of users) nameById.set(user.id, user.name);
    }

    for (const ticket of tickets) {
      const session = ticket.order?.session;
      if (session?.waiterId) {
        (session as { waiterName?: string | null }).waiterName =
          nameById.get(session.waiterId) ?? null;
      }
    }
    // A copia rasa de `withMenuOrderedModifiers` mantem o mesmo `order`: o
    // nome do garcom gravado acima segue junto.
    return tickets.map((ticket) => this.withMenuOrderedModifiers(ticket));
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
      omit: KITCHEN_TICKET_READ_OMIT,
    });

    if (!ticket) {
      throw new NotFoundException('Ticket não encontrado');
    }

    // Mutation responses are also used to update the KDS cache immediately.
    // Keep the same waiter enrichment as the queue snapshot.
    const [enriched] = await this.attachWaiterNames(user.tenantId, [ticket]);
    return enriched;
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

      // Reenvio da fila offline sobre um preparo que ja comecou: sucesso vazio.
      // Ver `jaCumprido`.
      if (this.jaCumprido(ticket.status, KitchenTicketStatus.IN_PREPARATION)) {
        return { jaCumprido: true as const };
      }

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

      // Another station may already have ready/delivered items. Derive the
      // aggregate under the order lock so starting this ticket cannot regress
      // PARTIALLY_READY and the order projection receives the same transition.
      await this.recalculateOrderStatus(tx, ticket.orderId);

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
      return {
        jaCumprido: false as const,
        updatedTicket,
        statusAnterior: ticket.status,
      };
    });

    // Nada mudou: sem trilha de auditoria e sem realtime. Emitir os dois aqui
    // faria cada reenvio parecer uma acao nova para quem le a trilha.
    if (updated.jaCumprido) return this.findOne(user, scope, ticketId);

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

      // Reenvio da fila offline sobre um ticket que ja ficou pronto (ou ja
      // saiu): sucesso vazio. Ver `jaCumprido`.
      if (this.jaCumprido(ticket.status, KitchenTicketStatus.READY)) {
        return { jaCumprido: true as const };
      }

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

      // O pronto do KDS passa pelo MESMO nucleo do confirmar da Tela de
      // Tudo (`readyTicketsWithin`): grava `KITCHEN` e o autor efetivo, com
      // a escrita presa a conta, a filial, ao pedido e ao status vivo. A
      // trilha continua saindo DEPOIS do commit, como sempre saiu aqui.
      const core = await this.readyTicketsWithin(tx, user, {
        tickets: [
          {
            id: ticket.id,
            orderId: ticket.orderId,
            kitchenStationId: ticket.kitchenStationId,
            status: ticket.status,
            startedAt: ticket.startedAt,
            readyDueAt: ticket.readyDueAt,
            readyDeadlineAt: ticket.readyDeadlineAt,
            scope,
            stationName: ticket.kitchenStation.name,
            tableSessionId: ticket.order.tableSessionId,
            orderItemIds: ticket.items.map((item) => item.orderItemId),
          },
        ],
        howOf: () => 'KITCHEN',
        now: new Date(),
        note: dto.note,
        source: 'KitchenService.readyTicket',
        audit: 'after-commit',
      });

      return { jaCumprido: false as const, core };
    });

    // Nada mudou — ver o mesmo trecho em `startTicket`.
    if (updated.jaCumprido) return this.findOne(user, scope, ticketId);

    for (const entry of updated.core.pendingAudits) {
      await this.auditLogService.create(entry);
    }

    const [fullTicket] = await this.publishReadyCommitted(user, updated.core);
    return fullTicket;
  }

  /**
   * O NUCLEO DO PRONTO (pronto pelo tempo, 15/11/2026): o UNICO lugar que
   * leva comanda viva a PRONTA, para o KDS (`readyTicket`) e para o confirmar
   * da Tela de Tudo. Roda dentro da transacao de quem chama, com as comandas
   * JA TRAVADAS e julgadas por ele.
   *
   * O relogio NUNCA chega aqui sozinho: este metodo so roda por toque de
   * pessoa, e o `readyById` gravado e sempre o ator efetivo
   * (`effectiveActorId`: na impersonacao, o suporte, nunca o funcionario).
   *
   * Por comanda: `updateMany` com conta, filial, pedido, id e status vivo,
   * conferindo `count === 1` (senao 409 `ORDER_READY_CONCURRENT`, sem escrever
   * mais nada); os itens com o mesmo escopo; o evento de itens prontos com
   * `readyHow`; a linha do tempo da mesa; a trilha (`${scope}.ticket_ready`,
   * com `readyHow` e o autor no `after`). Depois, uma baixa de estoque
   * `ON_ITEM_READY` para todos os itens, a recontagem de cada pedido e o
   * fechamento do aviso `ORDER_READY_OVERDUE` do pedido que ficou sem comanda
   * viva.
   */
  async readyTicketsWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    input: ReadyCoreInput,
  ): Promise<ReadyCoreResult> {
    const branchId = this.getBranchId(user);
    const readyById = effectiveActorId(user);
    const now = input.now;
    const result: ReadyCoreResult = {
      readyById,
      tickets: [],
      orders: [],
      resolvedOverdueOrderIds: [],
      pendingAudits: [],
    };

    const seen = new Set<string>();
    const tickets = input.tickets.filter((ticket) => {
      if (seen.has(ticket.id)) return false;
      seen.add(ticket.id);
      return true;
    });
    if (tickets.length === 0) return result;

    const allItemIds = new Set<string>();
    const orderIds: string[] = [];
    const clockedOrderIds = new Set<string>();

    for (const ticket of tickets) {
      const readyHow = input.howOf(ticket);
      const startedAt = ticket.startedAt ?? now;

      const claimed = await tx.kitchenTicket.updateMany({
        where: {
          id: ticket.id,
          tenantId: user.tenantId,
          branchId,
          orderId: ticket.orderId,
          status: { in: LIVE_TICKET_STATUSES },
        },
        data: {
          status: KitchenTicketStatus.READY,
          readyAt: now,
          startedAt,
          readyHow,
          readyById,
        },
      });
      if (claimed.count !== 1) {
        throw new ConflictException({
          code: READY_CORE_CONCURRENT,
          message: 'Este pedido mudou em outro aparelho. Confira de novo.',
        });
      }

      const orderItemIds = [...new Set(ticket.orderItemIds)];
      await tx.orderItem.updateMany({
        where: {
          id: { in: orderItemIds },
          tenantId: user.tenantId,
          branchId,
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
          startedAt,
        },
      });

      await this.emitItemsBatch(
        tx,
        user,
        branchId,
        ticket.orderId,
        ticket.tableSessionId,
        orderItemIds,
        OrderItemStatus.READY,
        'order.item.ready',
        input.source ?? 'KitchenService.readyTicketsWithin',
        readyHow,
      );

      await this.createTimelineEvent(tx, {
        tenantId: user.tenantId,
        branchId,
        tableSessionId: ticket.tableSessionId,
        createdBy: user.sub,
        type: `${ticket.scope}.ticket.ready`,
        message:
          input.note ??
          `${this.scopeLabel(ticket.scope)} marcou ticket como pronto`,
        metadata: {
          ticketId: ticket.id,
          stationId: ticket.kitchenStationId,
          stationName: ticket.stationName,
          readyHow,
        },
      });

      // A linha como ficou, para o `after` da trilha: o mesmo retrato inteiro
      // de antes, agora com `readyHow` e o autor.
      const written = await tx.kitchenTicket.findFirst({
        where: { id: ticket.id, tenantId: user.tenantId, branchId },
      });
      const audit: CreateAuditLogInput = {
        tenantId: user.tenantId,
        branchId,
        userId: readyById,
        action: `${ticket.scope}.ticket_ready`,
        entity: 'KitchenTicket',
        entityId: ticket.id,
        before: this.toJson({ status: ticket.status }),
        after: this.toJson(
          written ?? {
            id: ticket.id,
            status: KitchenTicketStatus.READY,
            readyAt: now,
            startedAt,
            readyHow,
            readyById,
          },
        ),
        metadata: this.toJson(withAuditSubject(user, { readyHow })),
      };
      if (input.audit === 'after-commit') {
        result.pendingAudits.push(audit);
      } else {
        await this.auditLogService.createWithin(tx, audit);
      }

      for (const id of orderItemIds) allItemIds.add(id);
      if (!orderIds.includes(ticket.orderId)) orderIds.push(ticket.orderId);
      if (ticket.readyDeadlineAt) clockedOrderIds.add(ticket.orderId);
      result.tickets.push({
        id: ticket.id,
        orderId: ticket.orderId,
        scope: ticket.scope,
        statusBefore: ticket.status,
        readyHow,
        readyAt: now,
      });
    }

    await this.stockService.consumeOrderItemsAtTiming(
      tx,
      user,
      [...allItemIds],
      'ON_ITEM_READY',
    );

    for (const orderId of orderIds) {
      const order = await this.recalculateOrderStatus(tx, orderId);
      result.orders.push({ orderId, status: order.status });
    }

    // So o pedido que tinha relogio pode ter aviso de atraso aberto. A
    // comanda fora do relogio (mesa, balcao desligado) nao paga as duas
    // leituras a mais no gesto mais frequente do passe; o aviso que sobrar
    // num caso torto o vigia fecha no tique seguinte.
    for (const orderId of orderIds) {
      if (!clockedOrderIds.has(orderId)) continue;
      const resolved = await this.resolveReadyOverdueWithin(
        tx,
        { tenantId: user.tenantId, branchId },
        orderId,
        now,
      );
      if (resolved > 0) result.resolvedOverdueOrderIds.push(orderId);
    }

    return result;
  }

  /**
   * FECHA O AVISO "PASSOU DO PRAZO SEM CONFIRMAR O PRONTO" do pedido que
   * ficou sem comanda viva. Dentro da transacao do toque, para a Central
   * nunca mostrar o aviso de um pedido que ja esta pronto. Pedido com outra
   * comanda viva fica com o aviso: quem decide se ele ainda vale e o vigia.
   * Devolve quantos avisos fecharam.
   */
  async resolveReadyOverdueWithin(
    tx: Prisma.TransactionClient,
    scope: { tenantId: string; branchId: string },
    orderId: string,
    now: Date,
  ): Promise<number> {
    const live = await tx.kitchenTicket.count({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        orderId,
        status: { in: LIVE_TICKET_STATUSES },
      },
    });
    if (live > 0) return 0;

    const resolved = await tx.operationalAlert.updateMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        type: ORDER_READY_OVERDUE,
        entity: READY_OVERDUE_ENTITY,
        entityId: orderId,
        status: { in: [...READY_OVERDUE_ACTIVE_STATUSES] },
      },
      data: readyOverdueResolvedData(now),
    });
    return resolved.count;
  }

  /**
   * DEPOIS DO COMMIT do nucleo: le de novo cada comanda como a tela a recebe,
   * anuncia `${scope}.ticket.ready` e, se um aviso de atraso fechou, avisa a
   * Central. Devolve as comandas na ordem do resultado.
   */
  async publishReadyCommitted(
    user: JwtPayload,
    result: ReadyCoreResult,
  ): Promise<Array<Awaited<ReturnType<KitchenService['findOne']>>>> {
    const branchId = this.getBranchId(user);
    const fullTickets: Array<Awaited<ReturnType<KitchenService['findOne']>>> =
      [];
    for (const ticket of result.tickets) {
      const fullTicket = await this.findOne(user, ticket.scope, ticket.id);
      this.emitTicketRealtime(
        user,
        branchId,
        ticket.scope,
        'ticket.ready',
        fullTicket,
      );
      fullTickets.push(fullTicket);
    }
    this.emitReadyOverdueResolved(
      user.tenantId,
      branchId,
      result.resolvedOverdueOrderIds,
    );
    return fullTickets;
  }

  /**
   * As comandas VIVAS de um pedido, no formato do nucleo, com a praca de
   * cada uma. Para o confirmar da Tela de Tudo: ler depois de travar o
   * pedido e as comandas, julgar (relogio, praca, permissao) e entregar ao
   * `readyTicketsWithin`.
   */
  async liveReadyTicketsWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    orderId: string,
  ): Promise<Array<ReadyCoreTicket & { stationType: StationType }>> {
    const branchId = this.getBranchId(user);
    const rows = await tx.kitchenTicket.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        orderId,
        status: { in: LIVE_TICKET_STATUSES },
      },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        orderId: true,
        kitchenStationId: true,
        status: true,
        startedAt: true,
        readyDueAt: true,
        readyDeadlineAt: true,
        kitchenStation: { select: { name: true, type: true } },
        order: { select: { tableSessionId: true } },
        items: { select: { orderItemId: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      orderId: row.orderId,
      kitchenStationId: row.kitchenStationId,
      status: row.status,
      startedAt: row.startedAt,
      readyDueAt: row.readyDueAt,
      readyDeadlineAt: row.readyDeadlineAt,
      scope: ticketScopeOfStation(row.kitchenStation.type),
      stationType: row.kitchenStation.type,
      stationName: row.kitchenStation.name,
      tableSessionId: row.order.tableSessionId,
      orderItemIds: row.items.map((item) => item.orderItemId),
    }));
  }

  /** O mesmo par de eventos de `OperationalAlertsService.resolveByReference`. */
  private emitReadyOverdueResolved(
    tenantId: string,
    branchId: string,
    orderIds: readonly string[],
  ) {
    if (orderIds.length === 0) return;
    for (const orderId of orderIds) {
      this.realtimeService.emitToBranch(
        tenantId,
        branchId,
        'operational_alert.resolved',
        { entity: READY_OVERDUE_ENTITY, entityId: orderId },
      );
    }
    this.realtimeService.emitToBranch(
      tenantId,
      branchId,
      'operational_alert.summary_updated',
      {},
    );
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

    const resultado = await this.prisma.$transaction(async (tx) => {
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
      // TICKET FORA DE JOGO — sai antes de qualquer efeito, e o `return` aqui
      // faz DOIS trabalhos:
      //
      //  1. reenvio da fila offline nao vira carta morta. Um `readyItem` cuja
      //     resposta se perdeu e cujo ticket foi entregue no meio tempo levava
      //     400 no replay, e a tela mandava o cozinheiro refazer o gesto;
      //  2. impede a RESSURREICAO do cartao. A recontagem la embaixo escreve
      //     `status: READY` sempre que todos os itens estao terminais — e itens
      //     CANCELLED contam como terminais. Num ticket CANCELLED isso o
      //     devolvia para a fila como pronto; num DELIVERED, o puxava de volta.
      //     Era o `throw` que segurava o caso entregue, e nada segurava o
      //     cancelado.
      if (
        ticket.status === KitchenTicketStatus.DELIVERED ||
        ticket.status === KitchenTicketStatus.CANCELLED
      ) {
        return { jaCumprido: true as const };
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

      // A settled ticket needs no recount or timestamp rewrite on replay.
      // Keep recounting incomplete tickets to repair the historical stuck
      // IN_PREPARATION case, even when this particular item is already ready.
      if (jaPronto && ticket.status === KitchenTicketStatus.READY) {
        return { jaCumprido: true as const };
      }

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
          'KITCHEN',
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
      // O ultimo item pronto leva a comanda a PRONTA pela mao da cozinha:
      // `KITCHEN` e o autor efetivo, como no `readyTicket`.
      const readyById = effectiveActorId(user);
      if (allDone) {
        await tx.kitchenTicket.update({
          where: { id: ticketId },
          data: {
            status: KitchenTicketStatus.READY,
            readyAt: now,
            startedAt: ticket.startedAt ?? now,
            readyHow: 'KITCHEN',
            readyById,
          },
        });
      }

      await this.recalculateOrderStatus(tx, ticket.orderId);

      // O mesmo fechamento do nucleo (`readyTicketsWithin`): so comanda com
      // relogio pode ter deixado aviso de atraso aberto.
      const resolvedOverdue =
        allDone && ticket.readyDeadlineAt
          ? await this.resolveReadyOverdueWithin(
              tx,
              { tenantId: user.tenantId, branchId },
              ticket.orderId,
              now,
            )
          : 0;

      // A TRILHA SO QUANDO ALGO MUDOU: o item virou pronto agora, ou a
      // recontagem levou a comanda a PRONTA (a cura da comanda presa). Toque
      // repetido num item ja pronto que nao fecha a comanda nao escreve nada
      // e nao deixa trilha.
      const statusDepois = allDone
        ? KitchenTicketStatus.READY
        : !jaPronto && ticket.status === KitchenTicketStatus.OPEN
          ? KitchenTicketStatus.IN_PREPARATION
          : ticket.status;
      return {
        jaCumprido: false as const,
        orderId: ticket.orderId,
        mudou: !jaPronto || allDone,
        antes: { status: ticket.status, itemStatus: statusDoItem },
        depois: {
          status: statusDepois,
          itemStatus: jaPronto ? statusDoItem : OrderItemStatus.READY,
          ...(allDone
            ? { readyAt: now, readyHow: 'KITCHEN' as const, readyById }
            : {}),
        },
        resolvedOverdue,
      };
    });

    // Nada mudou: devolve a verdade do ticket sem anunciar mudanca no realtime.
    if (resultado.jaCumprido) return this.findOne(user, scope, ticketId);

    if (resultado.mudou) {
      await this.auditLogService.create({
        tenantId: user.tenantId,
        branchId,
        userId: effectiveActorId(user),
        action: `${scope}.item_ready`,
        entity: 'KitchenTicket',
        entityId: ticketId,
        before: this.toJson(resultado.antes),
        after: this.toJson(resultado.depois),
        metadata: this.toJson(withAuditSubject(user, { orderItemId })),
      });
    }

    const fullTicket = await this.findOne(user, scope, ticketId);
    this.emitTicketRealtime(
      user,
      branchId,
      scope,
      'ticket.updated',
      fullTicket,
    );
    if (resultado.resolvedOverdue > 0) {
      this.emitReadyOverdueResolved(user.tenantId, branchId, [
        resultado.orderId,
      ]);
    }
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
        include: this.ticketActionInclude(),
      });
      if (!ticket) {
        throw new ConflictException(
          'O ticket mudou. Atualize a fila antes de entregar.',
        );
      }
      // Repetir uma entrega ja confirmada e sucesso idempotente sem efeitos.
      //
      // Ate 09/08/2026 isso valia SO para o modo garcom (`expectedTableSessionId`
      // presente), e o passe do KDS levava 409 no reenvio. Com a fila offline o
      // KDS reenvia pelos mesmos motivos que o garcom — resposta 2xx perdida no
      // caminho de volta — entao a regra vale para os dois. `jaCumprido` cobre
      // tambem o cartao cancelado depois do toque.
      if (this.jaCumprido(ticket.status, KitchenTicketStatus.DELIVERED)) {
        return {
          alreadyDelivered: true as const,
          ticket,
        };
      }
      if (ticket.status !== KitchenTicketStatus.READY) {
        throw new ConflictException('Apenas tickets READY podem ser entregues');
      }
      // O PASSE NAO CONCLUI PEDIDO DE CANAL (homologacao do iFood, 11/09/2026).
      //
      // O pedido 6374 — iFood, entrega propria — levou "Entregue ao salao" e
      // virou DELIVERED aqui: o detalhe escondeu "Saiu para entrega" e o
      // parceiro nunca recebeu DISPATCH_ORDER. Pedido do iFood e pedido de
      // entrega da loja com corrida param em PRONTO; quem conclui e o canal ou
      // a corrida. A guarda fica DEPOIS de `jaCumprido`, de proposito: o
      // reenvio de uma entrega ja gravada (fila offline) continua sucesso
      // vazio. E ANTES de qualquer escrita: comanda, itens, pedido e estoque
      // ficam intocados. As tres rotas (cozinha, bar e mesa) passam por aqui.
      const verdict = passReleaseVerdict(ticket.order);
      if (!passMayConclude(verdict)) {
        throw new ConflictException({
          code: KITCHEN_DELIVER_CHANNEL_ORDER,
          verdict,
          message:
            verdict === 'CHANNEL_OWNS_CONCLUSION'
              ? 'Pedido do iFood: o passe vai ate PRONTO. Quem conclui e o iFood (despacho, coleta do entregador ou retirada).'
              : // V3: quem conclui e o FATO FISICO — o "Entreguei" do
                // entregador (ou a baixa da Central, quando ele nao tocou).
                'Pedido da loja com entrega: o passe vai ate PRONTO. Quem conclui e o "Entreguei" do entregador (ou a baixa na Central de Rotas, se ele nao tocou).',
        });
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
      include: this.ticketActionInclude(),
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
   * O comando JA FOI CUMPRIDO — o ticket esta no estado pedido ou depois dele.
   *
   * POR QUE ISSO EXISTE. A fila offline do KDS (09/08/2026) so guarda o toque
   * quando NAO houve resposta do servidor. O caso classico e o pior: a
   * requisicao chegou, o servidor gravou, e a resposta se perdeu no caminho de
   * volta. No reenvio, a guarda de estado estrita respondia 4xx — e como as
   * antes da migracao IDEM-02 as rotas do passe nao tinham receipt HTTP para
   * devolver o resultado guardado. O item virava carta morta e a tela mandava o
   * cozinheiro REFAZER um trabalho que ja estava feito. A convergencia continua
   * sendo defesa de dominio mesmo com o receipt transacional atual.
   *
   * Entao a transicao converge em vez de recusar: pedir o que ja aconteceu e
   * sucesso sem efeito nenhum — sem escrita, sem evento, sem trilha. Recusa
   * continua valendo para transicao que nao aconteceu (entregar um ticket que
   * nunca ficou pronto segue sendo erro).
   *
   * CANCELLED conta como cumprido de proposito: o cartao foi cancelado depois
   * do toque, o comando perdeu o objeto, e insistir nele so criaria um ticket
   * zumbi. E a mesma regra que `readyItem` ja usa desde 63a5835b.
   *
   * FALHA FECHADA para status DESCONHECIDO. Um estado que nao esteja em `ORDEM`
   * responde `false`, e a guarda estrita de cada transicao volta a valer — e
   * por isso aqueles `throw` continuam la, mesmo hoje inalcancaveis pelos cinco
   * status existentes. Quem acrescentar um status novo ao enum vai bater na
   * recusa, que e o lado seguro de errar.
   */
  private jaCumprido(
    status: KitchenTicketStatus,
    alvo: KitchenTicketStatus,
  ): boolean {
    const ORDEM: KitchenTicketStatus[] = [
      KitchenTicketStatus.OPEN,
      KitchenTicketStatus.IN_PREPARATION,
      KitchenTicketStatus.READY,
      KitchenTicketStatus.DELIVERED,
    ];
    if (status === KitchenTicketStatus.CANCELLED) return true;
    const atual = ORDEM.indexOf(status);
    const desejado = ORDEM.indexOf(alvo);
    if (atual < 0 || desejado < 0) return false;
    return atual >= desejado;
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
      include: this.ticketActionInclude(),
    });
  }

  // Spine: emite transição em lote de itens do Order (order.item.ready /
  // order.item.delivered) para a projeção item-level. Append opcional.
  // Pronto pelo tempo: o `order.item.ready` leva `readyHow` (como o pronto
  // foi dado); os outros eventos e os de antes seguem sem o campo.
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
    readyHow?: ReadyHow,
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
      payload: readyHow
        ? { orderId, orderItemIds, status, readyHow }
        : { orderId, orderItemIds, status },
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
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        tableSessionId: true,
        status: true,
        items: {
          select: {
            status: true,
            kitchenStationId: true,
            product: { select: { type: true } },
          },
        },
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

    /*
     * O ITEM QUE NUNCA PASSA PELA COZINHA NAO SEGURA O PRONTO (15/11/2026).
     *
     * Sem praca e de produto SERVICE, ele nao ganha comanda, e nenhum toque da
     * cozinha o alcanca. No pedido interno e no direto ele ja nasce DELIVERED
     * no envio (`orders.service.ts`, `direct-order.service.ts`), e o
     * resultado aqui e o mesmo de antes. No pedido de canal ele nasce SENT e so
     * o CON do parceiro o leva adiante: com a pizza pronta, o pedido ficava
     * PARTIALLY_READY para sempre, a Central recusava a saida e o "Saiu para
     * entrega" sumia. Agora o pedido fica READY quando todo item ativo QUE
     * PASSA PELA COZINHA (com praca, ou sem praca de produto que nao e
     * SERVICE — o mesmo criterio de `strandedOrderFilter`) esta pronto ou
     * entregue, e ha pelo menos um.
     *
     * Nenhum status de item muda: marcar o servico DELIVERED aqui mexeria em
     * estoque e conta. DELIVERED do pedido continua exigindo TODO item
     * entregue, e o parcial continua contando todos os itens ativos.
     */
    const kitchenItems = activeItems.filter(
      (item) =>
        item.kitchenStationId !== null ||
        item.product.type !== ProductType.SERVICE,
    );

    const allReadyOrDelivered =
      kitchenItems.length > 0 &&
      kitchenItems.every((item) => isReadyOrDelivered(item.status));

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

    const productionStatuses = [
      OrderItemStatus.QUEUED,
      OrderItemStatus.SENT,
      OrderItemStatus.IN_PREPARATION,
      OrderItemStatus.READY,
    ];
    const session = await tx.tableSession.findUnique({
      where: {
        id: input.tableSessionId,
      },
      select: {
        table: { select: { id: true, status: true, currentSessionId: true } },
        bill: { select: { status: true } },
        orders: {
          where: {
            status: { not: OrderStatus.CANCELLED },
            items: { some: { status: { in: productionStatuses } } },
          },
          select: { id: true },
          take: 1,
        },
      },
    });

    if (!session || !session.table) {
      return null;
    }

    // Only existence matters. Do not hydrate every historical item from a
    // long table session on each delivery.
    const hasProductionItems = session.orders.length > 0;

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
    ticket: Parameters<typeof ticketRealtimeRef>[0],
  ) {
    const event = `${scope}.${eventSuffix}`;

    this.realtimeService.emitToBranch(user.tenantId, branchId, event, {
      ticket: ticketRealtimeRef(ticket),
    });
  }

  private ticketActionInclude() {
    // Mutations reload the public ticket for their response. State checks and
    // effects only need the fields below; do not also hydrate product details,
    // modifiers and table geometry during this locked read.
    return {
      kitchenStation: { select: { name: true } },
      order: {
        select: {
          tableSessionId: true,
          origin: true,
          channel: true,
          delivery: { select: { status: true } },
        },
      },
      items: {
        select: {
          orderItemId: true,
          orderItem: { select: { status: true } },
        },
      },
    } satisfies Prisma.KitchenTicketInclude;
  }

  /**
   * A COMANDA COMO A TELA DE PRODUCAO A LE — e so isso (19/10/2026).
   *
   * `findTickets` e relido a cada evento de pedido em todo KDS, no painel de
   * producao e no dashboard. Com o pedido, a mesa e o produto INTEIROS, 400
   * comandas ativas davam 1,7 MB por leitura e ~100 ms de CPU no servidor
   * (o banco respondia em ~4 ms; o resto era hidratar e serializar o que
   * ninguem le: descricao e custo do produto, receita congelada do item,
   * telefone do cliente, totais, geometria da mesa). Os campos abaixo sao o
   * contrato de `KitchenTicketOrder`/`KitchenTicketOrderItem` em
   * apps/web/src/lib/api.ts: campo novo na tela entra nos dois lados.
   *
   * `session.waiterId` fica porque `attachWaiterNames` le dele; `delivery` e
   * `channelLink.deliveredBy` sao o que o passe usa (`pass-release-policy`).
   * Os passos do produto e o `modifier` e o `createdAt` de cada opcao sao
   * lidos so para ordenar as opcoes e SAEM da resposta em
   * `withMenuOrderedModifiers`: nao fazem parte do contrato.
   */
  private ticketInclude() {
    return {
      kitchenStation: { select: { id: true, name: true, type: true } },
      order: {
        select: {
          id: true,
          tableSessionId: true,
          channel: true,
          origin: true,
          code: true,
          brand: { select: { name: true } },
          customerName: true,
          fulfillmentNote: true,
          status: true,
          sentAt: true,
          createdAt: true,
          updatedAt: true,
          session: {
            select: {
              id: true,
              tableId: true,
              status: true,
              partySize: true,
              waiterId: true,
              table: { select: { id: true, code: true, name: true } },
            },
          },
          // Ate onde o passe leva o pedido (`pass-release-policy`): a corrida
          // viva da loja publica e quem entrega o pedido do iFood. A tela le os
          // dois para trocar "Entregue ao salao" pela faixa do que falta.
          delivery: { select: { status: true } },
          channelLink: { select: { deliveredBy: true } },
        },
      },
      items: {
        include: {
          orderItem: {
            select: {
              id: true,
              orderId: true,
              productId: true,
              quantity: true,
              status: true,
              notes: true,
              sentAt: true,
              startedAt: true,
              readyAt: true,
              deliveredAt: true,
              cancelledAt: true,
              createdAt: true,
              updatedAt: true,
              product: {
                select: {
                  id: true,
                  name: true,
                  preparationTimeMinutes: true,
                  // Os passos na ordem do cardapio (`modifier-menu-order.ts`),
                  // com a data e o id do vinculo: no empate de passos a tela
                  // sai igual a comanda impressa e ao recibo. So para ordenar:
                  // saem em `withMenuOrderedModifiers`.
                  ...MENU_ORDER_PRODUCT_INCLUDE,
                },
              },
              modifiers: {
                select: {
                  id: true,
                  modifierId: true,
                  groupNameSnapshot: true,
                  nameSnapshot: true,
                  priceCents: true,
                  quantity: true,
                  createdAt: true,
                  modifier: {
                    select: { modifierGroupId: true, sortOrder: true },
                  },
                },
              },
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
