import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  BillStatus,
  KitchenTicketStatus,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  PaymentChargeRail,
  Prisma,
  ProductType,
  StationType,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { OPEN_POS_CORE_GATE, PosCoreGate } from '../commercial/pos-core.gate';
import { PrismaService } from '../database/prisma.service';
import { cancelDeliveryWithin } from '../delivery/cancel-delivery-within';
import {
  descendingDateIdWhere,
  type PreparedCursorRequest,
} from '../common/pagination/cursor-page';
import {
  lockBillForUpdate,
  lockRestaurantTableForUpdate,
} from '../database/transaction-locks';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { StockService } from '../inventory/stock.service';
import { releaseOrderItemsWithin } from '../inventory/release-order-items';
import {
  cancellationTargetKey,
  loadLatestCancellationCommands,
  resolveChannelCancellation,
  type ChannelCancellationState,
} from '../integrations/channel-cancellation-state';
import {
  DomainEventsService,
  NOOP_DOMAIN_EVENTS,
} from '../domain-events/domain-events.service';
import { assertBillTotalCoversPaid } from '../bills/bill-financial-floor';
import { AddOrderItemDto } from './dto/add-order-item.dto';
import { CancelOrderDto } from './dto/cancel-order.dto';
import { CancelOrderItemDto } from './dto/cancel-order-item.dto';
import { CreateOrderDto } from './dto/create-order.dto';
import {
  OrderQueryDto,
  OrderSortMode,
  type OrderSummaryQueryDto,
} from './dto/order-query.dto';
import { SendOrderDto } from './dto/send-order.dto';
import { UpdateOrderItemDto } from './dto/update-order-item.dto';

type OrderReadFilters = {
  status?: OrderStatus;
  origin?: OrderOrigin;
  connectionPublicId?: string;
  tableId?: string;
  tableSessionId?: string;
  search?: string;
  from?: string;
  to?: string;
  lateOnly?: boolean;
};

const LATE_ORDER_STATUSES = [
  OrderStatus.SENT,
  OrderStatus.IN_PREPARATION,
  OrderStatus.PARTIALLY_READY,
  OrderStatus.READY,
] as const;

function lateStatusFilter(status: OrderStatus | undefined) {
  if (!status) return { in: [...LATE_ORDER_STATUSES] };
  return LATE_ORDER_STATUSES.includes(
    status as (typeof LATE_ORDER_STATUSES)[number],
  )
    ? status
    : { in: [] as OrderStatus[] };
}

export type AutoPrintCandidate = {
  ticketId: string;
  candidateAt: string;
  order: {
    id: string;
    origin: OrderOrigin;
    status: OrderStatus;
    sentAt: Date | null;
    kitchenTickets: Array<{
      id: string;
      createdAt: Date;
      kitchenStation: { type: StationType };
    }>;
  };
};

export type AutoPrintCandidateCursorRow = AutoPrintCandidate & {
  cursorPosition: { createdAt: Date; id: string };
};

/**
 * Devolve a timeline da sessao a ordem CRESCENTE.
 *
 * A consulta busca os eventos em ordem decrescente porque so as ultimas linhas
 * interessam e trazer a sessao inteira custava caro a cada toque. Inverter aqui
 * mantem o contrato da API exatamente como estava — a tela continua recebendo
 * do mais antigo para o mais novo e nao precisa saber de nada disso.
 *
 * Muta o objeto do Prisma de proposito: ele acabou de ser criado por esta
 * consulta e nao e compartilhado com ninguem; clonar a arvore inteira so para
 * virar um array seria pagar de novo o custo que este ajuste veio economizar.
 */
function reverterEventosDaSessao<
  T extends { session?: { events?: unknown[] } | null },
>(pedido: T): T {
  const eventos = pedido.session?.events;
  if (Array.isArray(eventos)) eventos.reverse();
  return pedido;
}

/**
 * O vinculo de canal como a LISTA e o DETALHE o devolvem.
 *
 * `connectionId`/`externalId` sao lidos so para achar a linha do diario (e
 * ficam de fora da resposta: ids internos de integracao nao sao contrato da
 * tela); `externalStatus` e `cancellation` entram porque o cartao precisa
 * distinguir "cancelamento solicitado ao iFood" de "cancelado pelo iFood" e
 * de "o iFood recusou" — sem uma chamada de logistica por pedido da lista.
 */
type ChannelLinkProjection = {
  orderTiming: string | null;
  scheduledTo: Date | null;
  preparationStartAt: Date | null;
  /** Relogio do PARCEIRO (A-06): o SLA de aceite do cartao conta daqui. */
  partnerCreatedAt: Date | null;
  externalStatus: string;
  connectionId: string;
  externalId: string;
};

type ChannelLinkView = Omit<
  ChannelLinkProjection,
  'connectionId' | 'externalId'
> & {
  cancellation: ChannelCancellationState | null;
};

const CHANNEL_LINK_SELECT = {
  orderTiming: true,
  scheduledTo: true,
  preparationStartAt: true,
  partnerCreatedAt: true,
  externalStatus: true,
  connectionId: true,
  externalId: true,
} as const;

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
    private readonly settingsService: SettingsService,
    private readonly stockService: StockService,
    private readonly domainEventsService: DomainEventsService = NOOP_DOMAIN_EVENTS,
    private readonly posCoreGate: PosCoreGate = OPEN_POS_CORE_GATE,
  ) {}

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }

    return user.branchId;
  }

  private assertRecipeStockAvailable(
    blockSaleWithoutStock: boolean,
    product: {
      name: string;
      recipe: {
        items: Array<{
          quantity: Prisma.Decimal;
          ingredient: {
            name: string;
            currentStock: Prisma.Decimal;
          };
        }>;
      } | null;
    },
    quantity: number,
  ) {
    if (!blockSaleWithoutStock || !product.recipe) {
      return;
    }

    for (const recipeItem of product.recipe.items) {
      const required = recipeItem.quantity.mul(quantity);
      if (recipeItem.ingredient.currentStock.lessThan(required)) {
        throw new BadRequestException(
          `Estoque insuficiente de "${recipeItem.ingredient.name}" para vender ${quantity}x "${product.name}".`,
        );
      }
    }
  }

  async findAll(user: JwtPayload, query: OrderQueryDto = new OrderQueryDto()) {
    const branchId = this.getBranchId(user);
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const search = query.search?.trim();
    const now = new Date();
    const lateCutoff = new Date(now.getTime() - 20 * 60 * 1000);
    const statusFilter: Prisma.OrderWhereInput = query.lateOnly
      ? {
          status: lateStatusFilter(query.status),
          sentAt: {
            lte: lateCutoff,
          },
          // AGENDADO cuja hora de preparo ainda NAO chegou nunca e atraso.
          //
          // O aceite grava `sentAt = agora` mesmo quando a cozinha fica
          // adiada (aceitar e assumir o compromisso; produzir e outra
          // decisao). Sem esta clausula, um pedido para amanha as 20h aceito
          // as 10h aparecia em "So atrasados" as 10h20 e ficava la o dia
          // inteiro, misturado com os atrasos de verdade — e alguem mandava a
          // cozinha produzir.
          OR: [
            { channelLink: { is: null } },
            { channelLink: { preparationStartAt: null } },
            { channelLink: { preparationStartAt: { lte: lateCutoff } } },
          ],
        }
      : query.status
        ? { status: query.status }
        : {};
    const where: Prisma.OrderWhereInput = {
      tenantId: user.tenantId,
      branchId,
      ...statusFilter,
      ...(query.origin ? { origin: query.origin } : {}),
      ...(query.connectionPublicId
        ? {
            channelLink: {
              is: { connection: { publicId: query.connectionPublicId } },
            },
          }
        : {}),
      ...(query.tableSessionId ? { tableSessionId: query.tableSessionId } : {}),
      ...(query.tableId
        ? {
            session: {
              tableId: query.tableId,
            },
          }
        : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
      // A BUSCA VIVE DENTRO DE `AND`, e nao no topo. Isto conserta uma
      // regressao real: `statusFilter` ja traz a chave `OR` (a guarda de
      // pedido agendado, logo acima), e espalhar um segundo `OR` no MESMO
      // literal fazia o segundo VENCER — semantica de spread, o ultimo ganha.
      //
      // O efeito era exatamente o que o comentario da guarda diz ter vindo
      // impedir: marcar "So atrasados" E digitar qualquer coisa na busca
      // descartava a guarda, e um pedido agendado para amanha as 20h voltava a
      // aparecer como atraso. As duas condicoes precisam valer JUNTAS —
      // (guarda) E (busca) —, que e o que o `AND` expressa sem poder colidir.
      ...(search
        ? {
            AND: [
              {
                OR: [
                  {
                    id: {
                      contains: search,
                      mode: 'insensitive',
                    },
                  },
                  {
                    code: {
                      contains: search,
                      mode: 'insensitive',
                    },
                  },
                  {
                    customerName: {
                      contains: search,
                      mode: 'insensitive',
                    },
                  },
                  {
                    session: {
                      table: {
                        OR: [
                          {
                            code: {
                              contains: search,
                              mode: 'insensitive',
                            },
                          },
                          {
                            name: {
                              contains: search,
                              mode: 'insensitive',
                            },
                          },
                        ],
                      },
                    },
                  },
                  {
                    items: {
                      some: {
                        product: {
                          name: {
                            contains: search,
                            mode: 'insensitive',
                          },
                        },
                      },
                    },
                  },
                ],
              },
            ],
          }
        : {}),
    };

    const orderBy: Prisma.OrderOrderByWithRelationInput[] =
      query.sort === OrderSortMode.OLDEST
        ? [{ createdAt: 'asc' }]
        : query.sort === OrderSortMode.LATE
          ? [{ sentAt: 'asc' }, { createdAt: 'asc' }]
          : query.sort === OrderSortMode.TABLE
            ? [{ session: { table: { code: 'asc' } } }, { createdAt: 'desc' }]
            : query.sort === OrderSortMode.STATUS
              ? [{ status: 'asc' }, { createdAt: 'desc' }]
              : [{ createdAt: 'desc' }];

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({
        where,
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
        include: this.orderListInclude(),
      }),
      this.prisma.order.count({ where }),
    ]);
    const data = await this.withChannelCancellation(user, branchId, rows);

    return {
      data,
      total,
      page,
      limit,
    };
  }

  /**
   * Anota em `channelLink.cancellation` o estado do cancelamento de canal
   * (ver `channel-cancellation-state.ts`) — UMA consulta ao diario para a
   * pagina inteira, e so quando ha pedido do iFood cancelado nela. Os ids
   * internos do vinculo saem da resposta.
   */
  private async withChannelCancellation<
    T extends {
      status: OrderStatus;
      channelLink: ChannelLinkProjection | null;
    },
  >(
    user: JwtPayload,
    branchId: string,
    rows: T[],
  ): Promise<
    Array<Omit<T, 'channelLink'> & { channelLink: ChannelLinkView | null }>
  > {
    const targets = rows.flatMap((row) =>
      row.status === OrderStatus.CANCELLED && row.channelLink
        ? [
            {
              connectionId: row.channelLink.connectionId,
              externalId: row.channelLink.externalId,
            },
          ]
        : [],
    );
    const commands = await loadLatestCancellationCommands(
      this.prisma,
      { tenantId: user.tenantId, branchId },
      targets,
    );
    return rows.map((row) => {
      const { channelLink, ...rest } = row;
      // Pedido sem vinculo segue como veio: a forma da linha e a do Prisma.
      if (!channelLink)
        return row as Omit<T, 'channelLink'> & { channelLink: null };
      const { connectionId, externalId, ...visible } = channelLink;
      const resolved =
        row.status === OrderStatus.CANCELLED
          ? resolveChannelCancellation({
              orderStatus: row.status,
              externalStatus: channelLink.externalStatus,
              command:
                commands.get(
                  cancellationTargetKey({ connectionId, externalId }),
                ) ?? null,
              // A lista nao carrega a linha do tempo (Json por pedido): o
              // "recusou depois do 202" so aparece no detalhe, que a le.
              timeline: [],
            })
          : null;
      return {
        ...rest,
        channelLink: { ...visible, cancellation: resolved?.state ?? null },
      };
    });
  }

  async findCursorPage(
    user: JwtPayload,
    query: OrderQueryDto,
    request: PreparedCursorRequest,
  ) {
    if ((query.sort ?? OrderSortMode.RECENT) !== OrderSortMode.RECENT) {
      throw new BadRequestException({
        code: 'ORDER_CURSOR_SORT_UNSUPPORTED',
        message:
          'Paginacao por cursor de pedidos suporta apenas a ordem recent.',
      });
    }
    const branchId = this.getBranchId(user);
    const where = this.orderCursorWhere(user, branchId, query, request.asOf);
    const rows = await this.prisma.order.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        AND: [
          where,
          descendingDateIdWhere('createdAt', request) as Prisma.OrderWhereInput,
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: request.limit + 1,
      include: this.orderListInclude(),
    });
    return this.withChannelCancellation(user, branchId, rows);
  }

  /**
   * Bounded feed for browser-owned channel auto-print.
   *
   * One row is one kitchen ticket. The nested order intentionally carries
   * only that ticket: returning every sibling ticket for every row would
   * multiply print jobs while the client drains cursor pages.
   */
  async findAutoPrintCandidatePage(
    user: JwtPayload,
    since: Date,
    request: PreparedCursorRequest,
  ): Promise<AutoPrintCandidateCursorRow[]> {
    const branchId = this.getBranchId(user);
    const rows = await this.prisma.kitchenTicket.findMany({
      where: {
        AND: [
          {
            tenantId: user.tenantId,
            branchId,
            order: {
              is: {
                tenantId: user.tenantId,
                branchId,
                origin: { not: OrderOrigin.INTERNAL },
                status: {
                  notIn: [OrderStatus.DRAFT, OrderStatus.CANCELLED],
                },
              },
            },
          },
          {
            OR: [
              { createdAt: { gt: since } },
              { order: { is: { sentAt: { gt: since } } } },
            ],
          },
          descendingDateIdWhere(
            'createdAt',
            request,
          ) as Prisma.KitchenTicketWhereInput,
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: request.limit + 1,
      select: {
        id: true,
        createdAt: true,
        kitchenStation: { select: { type: true } },
        order: {
          select: {
            id: true,
            origin: true,
            status: true,
            sentAt: true,
          },
        },
      },
    });

    return rows.map((ticket) => {
      const candidateAt = new Date(
        Math.max(
          ticket.createdAt.getTime(),
          ticket.order.sentAt?.getTime() ?? Number.NEGATIVE_INFINITY,
        ),
      ).toISOString();
      return {
        ticketId: ticket.id,
        candidateAt,
        order: {
          ...ticket.order,
          kitchenTickets: [
            {
              id: ticket.id,
              createdAt: ticket.createdAt,
              kitchenStation: ticket.kitchenStation,
            },
          ],
        },
        cursorPosition: { createdAt: ticket.createdAt, id: ticket.id },
      };
    });
  }

  async summary(user: JwtPayload, query: OrderSummaryQueryDto = {}) {
    const branchId = this.getBranchId(user);
    const asOf = new Date();
    const where = this.orderCursorWhere(user, branchId, query, asOf);
    const lateWhere = this.orderCursorWhere(
      user,
      branchId,
      { ...query, lateOnly: true },
      asOf,
    );
    const [groups, lateCount] = await Promise.all([
      this.prisma.order.groupBy({
        by: ['status', 'origin'],
        where: {
          tenantId: user.tenantId,
          branchId,
          AND: [where, { createdAt: { lte: asOf } }],
        },
        _count: { _all: true },
      }),
      this.prisma.order.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          AND: [lateWhere, { createdAt: { lte: asOf } }],
        },
      }),
    ]);
    const byStatus: Partial<Record<OrderStatus, number>> = {};
    const byOrigin: Partial<Record<OrderOrigin, number>> = {};
    let total = 0;
    let awaitingChannel = 0;
    for (const group of groups) {
      const count = group._count._all;
      total += count;
      byStatus[group.status] = (byStatus[group.status] ?? 0) + count;
      byOrigin[group.origin] = (byOrigin[group.origin] ?? 0) + count;
      if (
        group.status === OrderStatus.DRAFT &&
        group.origin !== OrderOrigin.INTERNAL
      ) {
        awaitingChannel += count;
      }
    }
    return {
      asOf: asOf.toISOString(),
      total,
      byStatus,
      byOrigin,
      awaitingChannel,
      lateCount,
    };
  }

  async findBySession(user: JwtPayload, tableSessionId: string) {
    const branchId = this.getBranchId(user);

    await this.ensureSessionOpen(user.tenantId, branchId, tableSessionId);

    return this.prisma.order.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        tableSessionId,
      },
      orderBy: {
        createdAt: 'asc',
      },
      include: {
        items: {
          include: {
            product: true,
            modifiers: {
              include: {
                modifier: true,
              },
            },
            kitchenTicketItems: {
              include: {
                kitchenTicket: {
                  include: {
                    kitchenStation: true,
                  },
                },
              },
            },
          },
        },
        kitchenTickets: {
          include: {
            kitchenStation: true,
            items: true,
          },
        },
      },
    });
  }

  async findOne(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);

    const order = await this.prisma.order.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        // Mesmo agendamento da lista: o painel de detalhe aplica a MESMA
        // regra de atraso, e duas fontes divergiriam.
        channelLink: { select: CHANNEL_LINK_SELECT },
        delivery: true,
        bill: {
          include: { items: true, payments: true },
        },
        session: {
          include: {
            table: true,
            bill: {
              include: {
                items: true,
              },
            },
            // A TIMELINE E LIMITADA — antes vinha a sessao INTEIRA.
            //
            // A tela mostra os 5 eventos mais recentes
            // (TableActionDrawer: `.slice(-5).reverse()`), e este `findOne` roda
            // depois de CADA item lancado e de CADA envio para a cozinha. Numa
            // mesa aberta desde o almoco isso trazia centenas de linhas por
            // toque, todas para exibir cinco.
            //
            // `desc` + `take` pega as mais novas; `reverterEventosDaSessao`
            // devolve a ordem crescente logo depois, para o contrato da API
            // continuar exatamente o mesmo.
            events: {
              orderBy: {
                createdAt: 'desc',
              },
              take: 20,
            },
          },
        },
        items: {
          include: {
            product: true,
            modifiers: {
              include: {
                modifier: true,
              },
            },
            kitchenTicketItems: {
              include: {
                kitchenTicket: {
                  include: {
                    kitchenStation: true,
                  },
                },
              },
            },
          },
        },
        kitchenTickets: {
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
    });

    if (!order) {
      throw new NotFoundException('Pedido não encontrado');
    }

    const [annotated] = await this.withChannelCancellation(user, branchId, [
      order,
    ]);
    return reverterEventosDaSessao(annotated);
  }

  async create(user: JwtPayload, dto: CreateOrderDto) {
    const branchId = this.getBranchId(user);

    const session = await this.ensureSessionOpen(
      user.tenantId,
      branchId,
      dto.tableSessionId,
    );
    await this.ensureOrderingAllowed(session, user.tenantId, branchId);
    if (!session.bill) {
      throw new ConflictException(
        'A conta da sessao nao existe. Atualize a mesa antes de criar o pedido.',
      );
    }

    const existingDraft = await this.prisma.order.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        tableSessionId: dto.tableSessionId,
        status: OrderStatus.DRAFT,
      },
      select: { id: true },
    });

    if (existingDraft) {
      return this.findOne(user, existingDraft.id);
    }

    const outcome = await this.prisma.$transaction(async (tx) => {
      /*
       * O PORTAO DO CONTRATO — a checagem que faltava para "assinatura" segurar
       * o produto (`commercial/pos-core.gate.ts`).
       *
       * DEPOIS do atalho de rascunho acima, e nao antes: devolver um DRAFT que
       * ja existe e leitura, nao abrir pedido novo, e a doutrina so fecha o que
       * COMECA. Uma mesa ja aberta continua sendo atendida ate fechar a conta.
       *
       * DENTRO da transacao, e com o mesmo `tx` da escrita: fora dele, uma
       * suspensao gravada entre a leitura e o INSERT deixaria passar o pedido
       * que esta mesma transacao ja deveria recusar. Fica como PRIMEIRA linha,
       * antes dos locks, para nao esticar o tempo de lock com duas consultas.
       */
      await this.posCoreGate.assertCanStartWithin(
        tx,
        user.tenantId,
        'ORDER_OPEN',
      );
      const lockedBill = await lockBillForUpdate(
        tx,
        user.tenantId,
        branchId,
        session.bill!.id,
      );
      if (!lockedBill) {
        throw new ConflictException(
          'A conta mudou. Atualize a mesa antes de criar o pedido.',
        );
      }
      const lockedTable = await lockRestaurantTableForUpdate(
        tx,
        user.tenantId,
        branchId,
        session.tableId,
      );
      if (!lockedTable) {
        throw new ConflictException(
          'A mesa mudou. Atualize o salao antes de criar o pedido.',
        );
      }

      const currentSession = await tx.tableSession.findFirst({
        where: {
          id: dto.tableSessionId,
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
        currentSession.table.currentSessionId !== dto.tableSessionId ||
        currentSession.bill?.id !== session.bill!.id
      ) {
        throw new ConflictException(
          'O atendimento mudou. Atualize a mesa antes de criar o pedido.',
        );
      }
      await this.ensureOrderingAllowed(currentSession, user.tenantId, branchId);

      const concurrentDraft = await tx.order.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: dto.tableSessionId,
          status: OrderStatus.DRAFT,
        },
        select: { id: true },
      });
      if (concurrentDraft) {
        return { order: concurrentDraft, created: false as const };
      }

      const created = await tx.order.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: dto.tableSessionId,
          status: OrderStatus.DRAFT,
          createdBy: user.sub,
        },
      });

      await tx.tableSessionEvent.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: dto.tableSessionId,
          type: 'order.created',
          message: 'Pedido criado',
          createdBy: user.sub,
          metadata: this.toJson({
            orderId: created.id,
          }),
        },
      });

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Order',
        aggregateId: created.id,
        correlationId: dto.tableSessionId,
        eventType: 'order.created',
        payload: this.toJson({
          orderId: created.id,
          tableSessionId: dto.tableSessionId,
          status: OrderStatus.DRAFT,
        }),
        metadata: this.toJson({ source: 'OrdersService.create' }),
        createdBy: user.sub,
      });

      return { order: created, created: true as const };
    });

    if (!outcome.created) {
      return this.findOne(user, outcome.order.id);
    }
    const order = outcome.order;

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'order.created',
      entity: 'Order',
      entityId: order.id,
      after: this.toJson(order),
    });

    const fullOrder = await this.findOne(user, order.id);

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'order.created',
      {
        order: fullOrder,
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      order.tableSessionId,
      'order.updated',
      {
        order: fullOrder,
      },
    );

    return fullOrder;
  }

  async addItem(user: JwtPayload, orderId: string, dto: AddOrderItemDto) {
    const branchId = this.getBranchId(user);

    const order = await this.getDraftOrder(user.tenantId, branchId, orderId);
    if (!order.tableSessionId || !order.session || !order.session.bill) {
      throw new ConflictException(
        'O atendimento mudou. Atualize a mesa antes de alterar o pedido.',
      );
    }
    const draftMutationScope = {
      orderId,
      tableSessionId: order.tableSessionId,
      tableId: order.session.tableId,
      billId: order.session.bill.id,
    };

    const product = await this.prisma.product.findFirst({
      where: {
        id: dto.productId,
        tenantId: user.tenantId,
        branchId,
        isActive: true,
      },
      include: {
        category: true,
        kitchenStation: true,
        recipe: {
          include: {
            items: { include: { ingredient: true } },
          },
        },
        modifierGroups: {
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          include: {
            modifierGroup: {
              include: {
                modifiers: {
                  orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
                },
              },
            },
          },
        },
      },
    });

    if (!product) {
      throw new NotFoundException('Produto não encontrado');
    }

    if (!product.isAvailable) {
      throw new BadRequestException('Produto indisponível');
    }

    if (product.category && !product.category.isActive) {
      throw new BadRequestException('A categoria deste produto está inativa');
    }

    if (product.kitchenStation && !product.kitchenStation.isActive) {
      throw new BadRequestException('A estação deste produto está inativa');
    }

    if (product.type !== ProductType.SERVICE && !product.kitchenStationId) {
      throw new BadRequestException(
        'Produto vendável precisa de uma estação de preparo',
      );
    }

    // Blindagem de estoque: bloqueia a venda quando a receita não pode ser
    // atendida pelo saldo atual de ingredientes (apenas se a filial exigir).
    const settings = await this.settingsService.ensureBranchSettings(
      user.tenantId,
      branchId,
    );
    this.assertRecipeStockAvailable(
      settings.blockSaleWithoutStock,
      product,
      dto.quantity,
    );

    const requestedModifiers = dto.modifiers ?? [];
    const validatedModifiers = this.validateModifierSelections(
      product.modifierGroups,
      requestedModifiers,
    );
    const modifiersTotalCents = validatedModifiers.reduce(
      (total, selection) =>
        total + selection.modifier.priceCents * selection.quantity,
      0,
    );
    const unitPriceCents = product.priceCents + modifiersTotalCents;

    const orderItem = await this.prisma.$transaction(async (tx) => {
      const current = await this.lockDraftTableOrderForMutation(
        tx,
        user,
        branchId,
        draftMutationScope,
      );

      const item = await tx.orderItem.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          orderId,
          productId: product.id,
          kitchenStationId: product.kitchenStationId,
          quantity: dto.quantity,
          unitPriceCents,
          notes: dto.notes ?? null,
          status: OrderItemStatus.DRAFT,
        },
      });

      for (const selection of validatedModifiers) {
        await tx.orderItemModifier.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            orderItemId: item.id,
            modifierId: selection.modifier.id,
            groupNameSnapshot: selection.group.name,
            nameSnapshot: selection.modifier.name,
            priceCents: selection.modifier.priceCents,
            quantity: selection.quantity,
          },
        });
      }

      await tx.tableSessionEvent.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: current.tableSessionId,
          type: 'order.item.added',
          message: `${product.name} adicionado ao pedido`,
          createdBy: user.sub,
          metadata: this.toJson({
            orderId,
            orderItemId: item.id,
            productId: product.id,
            productName: product.name,
            quantity: dto.quantity,
            unitPriceCents,
            modifiers: validatedModifiers.map((selection) => ({
              modifierId: selection.modifier.id,
              groupName: selection.group.name,
              name: selection.modifier.name,
              priceCents: selection.modifier.priceCents,
              quantity: selection.quantity,
            })),
          }),
        },
      });

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Order',
        aggregateId: orderId,
        correlationId: current.tableSessionId,
        eventType: 'order.item.added',
        payload: this.toJson({
          orderId,
          orderItemId: item.id,
          productId: product.id,
          quantity: dto.quantity,
          unitPrice: unitPriceCents,
          status: OrderItemStatus.DRAFT,
        }),
        metadata: this.toJson({
          source: 'OrdersService.addItem',
          tableSessionId: current.tableSessionId,
        }),
        createdBy: user.sub,
      });

      return item;
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'order.item_added',
      entity: 'OrderItem',
      entityId: orderItem.id,
      after: this.toJson({
        ...orderItem,
        modifiers: validatedModifiers.map((selection) => ({
          modifierId: selection.modifier.id,
          groupNameSnapshot: selection.group.name,
          nameSnapshot: selection.modifier.name,
          priceCents: selection.modifier.priceCents,
          quantity: selection.quantity,
        })),
      }),
      metadata: this.toJson({
        productName: product.name,
        basePriceCents: product.priceCents,
        modifiersTotalCents,
        finalUnitPriceCents: unitPriceCents,
      }),
    });

    const fullOrder = await this.findOne(user, orderId);

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'order.item_added',
      {
        order: fullOrder,
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      fullOrder.tableSessionId,
      'order.updated',
      {
        order: fullOrder,
      },
    );

    return fullOrder;
  }

  async updateItem(
    user: JwtPayload,
    orderId: string,
    itemId: string,
    dto: UpdateOrderItemDto,
  ) {
    const branchId = this.getBranchId(user);

    const order = await this.getDraftOrder(user.tenantId, branchId, orderId);
    if (!order.tableSessionId || !order.session || !order.session.bill) {
      throw new ConflictException(
        'O atendimento mudou. Atualize a mesa antes de alterar o pedido.',
      );
    }
    const draftMutationScope = {
      orderId,
      tableSessionId: order.tableSessionId,
      tableId: order.session.tableId,
      billId: order.session.bill.id,
    };

    const item = await this.prisma.orderItem.findFirst({
      where: {
        id: itemId,
        orderId,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        product: {
          include: {
            recipe: {
              include: {
                items: { include: { ingredient: true } },
              },
            },
          },
        },
      },
    });

    if (!item) {
      throw new NotFoundException('Item não encontrado');
    }

    if (item.status !== OrderItemStatus.DRAFT) {
      throw new BadRequestException('Apenas itens em draft podem ser editados');
    }

    const product = item.product;

    if (dto.quantity !== undefined && dto.quantity !== item.quantity) {
      const settings = await this.settingsService.ensureBranchSettings(
        user.tenantId,
        branchId,
      );
      this.assertRecipeStockAvailable(
        settings.blockSaleWithoutStock,
        product,
        dto.quantity,
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockDraftTableOrderForMutation(
        tx,
        user,
        branchId,
        draftMutationScope,
      );

      const currentItem = await tx.orderItem.findFirst({
        where: {
          id: itemId,
          orderId,
          tenantId: user.tenantId,
          branchId,
          status: OrderItemStatus.DRAFT,
        },
        include: {
          product: {
            include: {
              recipe: {
                include: {
                  items: { include: { ingredient: true } },
                },
              },
            },
          },
        },
      });
      if (!currentItem) {
        throw new ConflictException(
          'O item mudou. Atualize o pedido antes de editar.',
        );
      }

      if (dto.quantity !== undefined && dto.quantity !== currentItem.quantity) {
        const currentSettings = await this.settingsService.ensureBranchSettings(
          user.tenantId,
          branchId,
        );
        this.assertRecipeStockAvailable(
          currentSettings.blockSaleWithoutStock,
          currentItem.product,
          dto.quantity,
        );
      }

      const currentItemBefore: Record<string, unknown> = { ...currentItem };
      delete currentItemBefore.product;
      const updated = await tx.orderItem.update({
        where: { id: itemId },
        data: {
          quantity: dto.quantity ?? currentItem.quantity,
          notes: dto.notes !== undefined ? dto.notes : currentItem.notes,
        },
      });

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Order',
        aggregateId: orderId,
        correlationId: order.tableSessionId,
        eventType: 'order.item_updated',
        payload: this.toJson({
          orderId,
          orderItemId: itemId,
          quantity: updated.quantity,
          notes: updated.notes,
        }),
        metadata: this.toJson({ source: 'OrdersService.updateItem' }),
        createdBy: user.sub,
      });

      return { before: currentItemBefore, updated };
    });
    const updated = result.updated;

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'order.item_updated',
      entity: 'OrderItem',
      entityId: itemId,
      before: this.toJson(result.before),
      after: this.toJson(updated),
    });

    const fullOrder = await this.findOne(user, orderId);

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'order.item_updated',
      {
        order: fullOrder,
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      fullOrder.tableSessionId,
      'order.updated',
      {
        order: fullOrder,
      },
    );

    return fullOrder;
  }

  async cancelItem(
    user: JwtPayload,
    orderId: string,
    itemId: string,
    dto: CancelOrderItemDto,
  ) {
    const branchId = this.getBranchId(user);

    const order = await this.getDraftOrder(user.tenantId, branchId, orderId);
    if (!order.tableSessionId || !order.session || !order.session.bill) {
      throw new ConflictException(
        'O atendimento mudou. Atualize a mesa antes de alterar o pedido.',
      );
    }
    const draftMutationScope = {
      orderId,
      tableSessionId: order.tableSessionId,
      tableId: order.session.tableId,
      billId: order.session.bill.id,
    };

    const item = await this.prisma.orderItem.findFirst({
      where: {
        id: itemId,
        orderId,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        product: true,
      },
    });

    if (!item) {
      throw new NotFoundException('Item não encontrado');
    }

    if (item.status !== OrderItemStatus.DRAFT) {
      throw new BadRequestException(
        'Cancelamento de item já enviado será tratado no fluxo de cozinha/conta',
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const current = await this.lockDraftTableOrderForMutation(
        tx,
        user,
        branchId,
        draftMutationScope,
      );

      const currentItem = await tx.orderItem.findFirst({
        where: {
          id: itemId,
          orderId,
          tenantId: user.tenantId,
          branchId,
          status: OrderItemStatus.DRAFT,
        },
        include: {
          product: true,
        },
      });
      if (!currentItem) {
        throw new ConflictException(
          'O item mudou. Atualize o pedido antes de cancelar.',
        );
      }

      const cancelled = await tx.orderItem.update({
        where: { id: itemId },
        data: {
          status: OrderItemStatus.CANCELLED,
          cancelledAt: new Date(),
          cancelledBy: user.sub,
          cancelReason: dto.reason ?? null,
        },
      });

      await tx.tableSessionEvent.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: current.tableSessionId,
          type: 'order.item.cancelled',
          message: `${currentItem.product.name} removido/cancelado do pedido`,
          createdBy: user.sub,
          metadata: this.toJson({
            orderId,
            orderItemId: itemId,
            reason: dto.reason ?? null,
          }),
        },
      });

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Order',
        aggregateId: orderId,
        correlationId: current.tableSessionId,
        eventType: 'order.item.cancelled',
        payload: this.toJson({
          orderId,
          orderItemId: itemId,
          reason: dto.reason ?? null,
        }),
        metadata: this.toJson({
          source: 'OrdersService.cancelItem',
          tableSessionId: current.tableSessionId,
        }),
        createdBy: user.sub,
      });

      return { before: currentItem, cancelled };
    });
    const updated = result.cancelled;

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'order.item_cancelled',
      entity: 'OrderItem',
      entityId: itemId,
      before: this.toJson(result.before),
      after: this.toJson(updated),
    });

    const fullOrder = await this.findOne(user, orderId);

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'order.item_cancelled',
      {
        order: fullOrder,
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      fullOrder.tableSessionId,
      'order.updated',
      {
        order: fullOrder,
      },
    );

    return fullOrder;
  }

  async send(user: JwtPayload, orderId: string, dto: SendOrderDto) {
    const startedAt = Date.now();
    const branchId = this.getBranchId(user);

    const order = await this.prisma.order.findFirst({
      where: {
        id: orderId,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        session: {
          include: {
            table: true,
            bill: true,
          },
        },
        items: {
          where: {
            status: OrderItemStatus.DRAFT,
          },
          include: {
            product: true,
            modifiers: true,
          },
        },
      },
    });

    if (!order) {
      throw new NotFoundException('Pedido não encontrado');
    }

    if (order.status !== OrderStatus.DRAFT) {
      throw new BadRequestException(
        'Apenas pedidos em draft podem ser enviados',
      );
    }

    if (!order.tableSessionId || !order.session) {
      throw new BadRequestException(
        'Pedidos de balcão, retirada e entrega usam o fluxo omnicanal.',
      );
    }

    const tableSessionId = order.tableSessionId;
    const session = order.session;

    if (session.status !== TableSessionStatus.OPEN) {
      throw new BadRequestException('Sessão da mesa não está aberta');
    }

    if (!session.bill) {
      throw new BadRequestException('Conta da sessão não encontrada');
    }
    const expectedBillId = session.bill.id;

    await this.ensureOrderingAllowed(session, user.tenantId, branchId);

    if (order.items.length === 0) {
      throw new BadRequestException('Pedido sem itens para enviar');
    }

    const itemsWithoutStation = order.items.filter(
      (item) =>
        !item.kitchenStationId && item.product.type !== ProductType.SERVICE,
    );

    if (itemsWithoutStation.length > 0) {
      throw new BadRequestException(
        'Produtos comuns precisam ter estação de preparo antes do envio',
      );
    }

    let sentItemsCount = order.items.length;
    const sentOrder = await this.prisma.$transaction(async (tx) => {
      const lockedBill = await lockBillForUpdate(
        tx,
        user.tenantId,
        branchId,
        expectedBillId,
      );
      if (!lockedBill) {
        throw new ConflictException(
          'A conta mudou. Atualize a mesa antes de enviar o pedido.',
        );
      }

      const lockedTable = await lockRestaurantTableForUpdate(
        tx,
        user.tenantId,
        branchId,
        session.tableId,
      );
      if (!lockedTable) {
        throw new ConflictException(
          'A mesa mudou. Atualize o atendimento antes de enviar o pedido.',
        );
      }

      const lockedOrders = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT "id"
          FROM "Order"
          WHERE "id" = ${orderId}
            AND "tenantId" = ${user.tenantId}
            AND "branchId" = ${branchId}
          FOR UPDATE`,
      );
      if (lockedOrders.length !== 1) {
        throw new ConflictException(
          'O pedido mudou. Atualize a mesa antes de enviar.',
        );
      }

      const currentOrder = await tx.order.findFirst({
        where: {
          id: orderId,
          tenantId: user.tenantId,
          branchId,
        },
        include: {
          session: {
            include: {
              table: true,
              bill: true,
            },
          },
          items: {
            where: {
              status: OrderItemStatus.DRAFT,
            },
            include: {
              product: true,
              modifiers: true,
            },
          },
        },
      });
      if (
        !currentOrder ||
        currentOrder.status !== OrderStatus.DRAFT ||
        currentOrder.tableSessionId !== tableSessionId ||
        !currentOrder.session ||
        currentOrder.session.status !== TableSessionStatus.OPEN ||
        currentOrder.session.tableId !== session.tableId ||
        currentOrder.session.table.currentSessionId !== tableSessionId
      ) {
        throw new ConflictException(
          'O atendimento mudou. Atualize a mesa antes de enviar o pedido.',
        );
      }
      const currentSession = currentOrder.session;
      const currentBill = currentSession.bill;
      if (!currentBill) {
        throw new ConflictException(
          'A conta mudou. Atualize a mesa antes de enviar o pedido.',
        );
      }
      if (currentBill.id !== expectedBillId) {
        throw new ConflictException(
          'A conta mudou. Atualize a mesa antes de enviar o pedido.',
        );
      }
      await this.ensureOrderingAllowed(currentSession, user.tenantId, branchId);
      if (currentOrder.items.length === 0) {
        throw new ConflictException(
          'O pedido nao possui mais itens em rascunho.',
        );
      }
      if (
        currentOrder.items.some(
          (item) =>
            !item.kitchenStationId && item.product.type !== ProductType.SERVICE,
        )
      ) {
        throw new ConflictException(
          'Um item mudou de praca. Atualize o pedido antes de enviar.',
        );
      }

      sentItemsCount = currentOrder.items.length;
      const currentBillId = currentBill.id;
      const groupedByStation = new Map<string, typeof currentOrder.items>();
      const serviceItems = currentOrder.items.filter(
        (item) =>
          !item.kitchenStationId && item.product.type === ProductType.SERVICE,
      );

      for (const item of currentOrder.items) {
        if (!item.kitchenStationId) {
          continue;
        }

        const stationId = item.kitchenStationId;
        const currentItems = groupedByStation.get(stationId) ?? [];
        currentItems.push(item);
        groupedByStation.set(stationId, currentItems);
      }

      const sentAt = new Date();
      for (const [stationId, stationItems] of groupedByStation.entries()) {
        // Auto-inicia o preparo no envio: o ticket já nasce IN_PREPARATION com
        // startedAt, para o timer (tempo de preparo do cardápio) começar a contar.
        const ticket = await tx.kitchenTicket.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            orderId,
            kitchenStationId: stationId,
            status: KitchenTicketStatus.IN_PREPARATION,
            startedAt: sentAt,
            priority: 0,
          },
        });

        for (const item of stationItems) {
          await tx.orderItem.update({
            where: { id: item.id },
            data: {
              status: OrderItemStatus.IN_PREPARATION,
              sentAt,
              startedAt: sentAt,
            },
          });

          await tx.kitchenTicketItem.create({
            data: {
              kitchenTicketId: ticket.id,
              orderItemId: item.id,
            },
          });

          await this.createBillItemFromOrderItem(
            tx,
            user.tenantId,
            branchId,
            currentBillId,
            item,
          );
        }
      }

      for (const item of serviceItems) {
        const deliveredAt = new Date();

        await tx.orderItem.update({
          where: { id: item.id },
          data: {
            status: OrderItemStatus.DELIVERED,
            sentAt: deliveredAt,
            deliveredAt,
          },
        });

        await this.createBillItemFromOrderItem(
          tx,
          user.tenantId,
          branchId,
          currentBillId,
          item,
        );
      }

      // Config da filial: baixar estoque já no envio, se for esse o momento.
      await this.stockService.consumeOrderItemsAtTiming(
        tx,
        user,
        currentOrder.items.map((item) => item.id),
        'ON_ORDER_SENT',
      );

      const hasProductionItems = groupedByStation.size > 0;
      const totals = await this.recalculateBill(
        tx,
        currentBillId,
        user.tenantId,
        branchId,
      );

      const updatedOrder = await tx.order.update({
        where: { id: orderId },
        data: {
          status: hasProductionItems
            ? OrderStatus.IN_PREPARATION
            : OrderStatus.DELIVERED,
          sentAt: new Date(),
        },
      });

      if (hasProductionItems) {
        await tx.restaurantTable.update({
          where: { id: currentSession.tableId },
          data: {
            status: TableStatus.ORDER_IN_PROGRESS,
          },
        });

        await tx.tableStatusHistory.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            tableId: currentSession.tableId,
            fromStatus: currentSession.table.status,
            toStatus: TableStatus.ORDER_IN_PROGRESS,
            reason: dto.note ?? 'Pedido enviado para preparo',
            createdBy: user.sub,
          },
        });
      }

      await tx.tableSessionEvent.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId,
          type: 'order.sent',
          message:
            dto.note ??
            (hasProductionItems
              ? 'Pedido enviado para cozinha/bar'
              : 'Serviço registrado na conta'),
          createdBy: user.sub,
          metadata: this.toJson({
            orderId,
            itemsCount: currentOrder.items.length,
            billTotals: totals,
          }),
        },
      });

      // Estado por-item resultante do envio, para a projeção item-level:
      // produção → IN_PREPARATION, serviço → DELIVERED.
      const sentItems = currentOrder.items
        .map(
          (
            item,
          ): {
            orderItemId: string;
            status: OrderItemStatus;
            productId: string;
            prepMinutes: number | null;
          } | null => {
            if (item.kitchenStationId) {
              return {
                orderItemId: item.id,
                status: OrderItemStatus.IN_PREPARATION,
                productId: item.productId,
                prepMinutes: item.product.preparationTimeMinutes ?? null,
              };
            }
            if (item.product.type === ProductType.SERVICE) {
              return {
                orderItemId: item.id,
                status: OrderItemStatus.DELIVERED,
                productId: item.productId,
                prepMinutes: null,
              };
            }
            return null;
          },
        )
        .filter((entry) => entry !== null);

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Order',
        aggregateId: orderId,
        correlationId: currentOrder.tableSessionId,
        eventType: 'order.sent',
        payload: this.toJson({
          orderId,
          tableSessionId: currentOrder.tableSessionId,
          billId: currentBillId,
          status: updatedOrder.status,
          itemsCount: currentOrder.items.length,
          hasProductionItems,
          totals,
          items: sentItems,
        }),
        metadata: this.toJson({
          source: 'OrdersService.send',
          tableSessionId: currentOrder.tableSessionId,
        }),
        createdBy: user.sub,
      });

      return updatedOrder;
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'order.sent',
      entity: 'Order',
      entityId: orderId,
      before: this.toJson({ status: order.status }),
      after: this.toJson(sentOrder),
      metadata: this.toJson({
        itemsCount: sentItemsCount,
      }),
    });

    const fullOrder = await this.findOne(user, orderId);
    if (!fullOrder.session || !fullOrder.tableSessionId) {
      throw new BadRequestException('Sessão da mesa não encontrada.');
    }
    const stationTypes = new Set(
      fullOrder.kitchenTickets.map((ticket) => ticket.kitchenStation.type),
    );
    const hasBarItems = stationTypes.has(StationType.BAR);
    const hasKitchenItems = [...stationTypes].some(
      (type) => type !== StationType.BAR,
    );

    this.realtimeService.emitToBranch(user.tenantId, branchId, 'order.sent', {
      order: fullOrder,
    });

    if (hasKitchenItems) {
      this.realtimeService.emitToKitchen(
        user.tenantId,
        branchId,
        'kitchen.queue_updated',
        {
          order: fullOrder,
        },
      );
    }

    if (hasBarItems) {
      this.realtimeService.emitToBar(
        user.tenantId,
        branchId,
        'bar.queue_updated',
        {
          order: fullOrder,
        },
      );
    }

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      fullOrder.tableSessionId,
      'order.updated',
      {
        order: fullOrder,
      },
    );

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table_session.updated',
      {
        tableSessionId: fullOrder.tableSessionId,
        orderId: fullOrder.id,
      },
    );

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table.updated',
      {
        table: fullOrder.session.table,
      },
    );

    this.realtimeService.emitToBranch(user.tenantId, branchId, 'bill.updated', {
      bill: fullOrder.session.bill,
    });

    this.logger.log(
      `Order sent order=${orderId} tenant=${user.tenantId} branch=${branchId} kitchen=${hasKitchenItems} bar=${hasBarItems} durationMs=${Date.now() - startedAt}`,
    );

    return fullOrder;
  }

  private async lockDraftTableOrderForMutation(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    branchId: string,
    expected: {
      orderId: string;
      tableSessionId: string;
      tableId: string;
      billId: string;
    },
  ) {
    const lockedBill = await lockBillForUpdate(
      tx,
      user.tenantId,
      branchId,
      expected.billId,
    );
    if (!lockedBill) {
      throw new ConflictException(
        'A conta mudou. Atualize a mesa antes de alterar o pedido.',
      );
    }

    const lockedTable = await lockRestaurantTableForUpdate(
      tx,
      user.tenantId,
      branchId,
      expected.tableId,
    );
    if (!lockedTable) {
      throw new ConflictException(
        'A mesa mudou. Atualize o atendimento antes de alterar o pedido.',
      );
    }

    const lockedOrders = await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT "id"
        FROM "Order"
        WHERE "id" = ${expected.orderId}
          AND "tenantId" = ${user.tenantId}
          AND "branchId" = ${branchId}
        FOR UPDATE`,
    );
    if (lockedOrders.length !== 1) {
      throw new ConflictException(
        'O pedido mudou. Atualize a mesa antes de continuar.',
      );
    }

    const currentOrder = await tx.order.findFirst({
      where: {
        id: expected.orderId,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        session: {
          include: {
            table: true,
            bill: true,
          },
        },
      },
    });
    if (
      !currentOrder ||
      currentOrder.status !== OrderStatus.DRAFT ||
      currentOrder.tableSessionId !== expected.tableSessionId ||
      !currentOrder.session
    ) {
      throw new ConflictException(
        'O pedido mudou. Atualize a mesa antes de continuar.',
      );
    }

    const currentSession = currentOrder.session;
    if (
      currentSession.status !== TableSessionStatus.OPEN ||
      currentSession.tableId !== expected.tableId ||
      currentSession.table.currentSessionId !== expected.tableSessionId
    ) {
      throw new ConflictException(
        'O atendimento mudou. Atualize a mesa antes de continuar.',
      );
    }

    const currentBill = currentSession.bill;
    if (!currentBill || currentBill.id !== expected.billId) {
      throw new ConflictException(
        'A conta mudou. Atualize a mesa antes de alterar o pedido.',
      );
    }

    await this.ensureOrderingAllowed(currentSession, user.tenantId, branchId);

    return {
      order: currentOrder,
      session: currentSession,
      bill: currentBill,
      tableSessionId: expected.tableSessionId,
    };
  }

  private async ensureSessionOpen(
    tenantId: string,
    branchId: string,
    tableSessionId: string,
  ) {
    const session = await this.prisma.tableSession.findFirst({
      where: {
        id: tableSessionId,
        tenantId,
        branchId,
        status: TableSessionStatus.OPEN,
      },
      include: {
        table: true,
        bill: true,
      },
    });

    if (!session) {
      throw new BadRequestException('Sessão de mesa aberta não encontrada');
    }

    return session;
  }

  private async getDraftOrder(
    tenantId: string,
    branchId: string,
    orderId: string,
  ) {
    const order = await this.prisma.order.findFirst({
      where: {
        id: orderId,
        tenantId,
        branchId,
        status: OrderStatus.DRAFT,
      },
      include: {
        session: {
          include: {
            table: true,
            bill: true,
          },
        },
      },
    });

    if (!order) {
      throw new BadRequestException('Pedido em draft não encontrado');
    }

    if (!order.tableSessionId || !order.session) {
      throw new BadRequestException(
        'Pedidos de balcão, retirada e entrega usam o fluxo omnicanal.',
      );
    }

    if (!order.session.bill) {
      throw new ConflictException(
        'A conta da sessao nao existe. Atualize a mesa antes de alterar o pedido.',
      );
    }

    await this.ensureOrderingAllowed(order.session, tenantId, branchId);

    return {
      ...order,
      tableSessionId: order.tableSessionId,
      session: {
        ...order.session,
        bill: order.session.bill,
      },
    };
  }

  async cancel(user: JwtPayload, id: string, dto: CancelOrderDto) {
    const branchId = this.getBranchId(user);

    const order = await this.prisma.order.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
      },
      include: {
        items: true,
        session: { select: { bill: { select: { id: true } } } },
        // A conta DIRETA do pedido (`Bill.orderId`, relacao `DirectOrderBill`):
        // balcao, delivery, link publico aceito e canal/iFood pago na entrega.
        // Ver "A CONTA DO PEDIDO TEM DOIS ENDERECOS", abaixo.
        bill: { select: { id: true, status: true, paidCents: true } },
        // So o id: a pergunta aqui e "este pedido tem para quem pedir
        // cancelamento no parceiro?", e a resposta e a existencia do vinculo.
        channelLink: { select: { id: true } },
      },
    });

    if (!order) {
      throw new NotFoundException('Pedido não encontrado');
    }

    if (order.status === OrderStatus.CANCELLED) {
      throw new BadRequestException('Pedido já cancelado');
    }

    /*
     * PEDIDO DO IFOOD NAO SE CANCELA POR AQUI.
     *
     * Este metodo cancela LOCALMENTE: pedido, comandas e corrida caem, e o
     * parceiro nunca fica sabendo — o iFood segue com o pedido vivo, o cliente
     * esperando e a loja penalizada por um cancelamento que nunca foi pedido.
     * Era o bypass que deixava o "Cancelar pedido" generico contornar a recusa
     * com motivo do catalogo (DRAFT) e o cancelamento com aviso ao parceiro
     * (aceito), os dois em `ChannelOrderReviewService`.
     *
     * O criterio e origem IFOOD COM vinculo: e o vinculo que da ao comando
     * REQUEST_CANCELLATION um destino. Pedido reclassificado a mao (sem
     * vinculo) continua cancelavel aqui, porque nao ha parceiro para avisar.
     * O sync do parceiro (CAN) nao passa por este metodo — ele tem o caminho
     * proprio dentro da transacao do polling.
     */
    if (order.origin === OrderOrigin.IFOOD && order.channelLink) {
      throw new ConflictException({
        code: 'CHANNEL_ORDER_USE_PARTNER_CANCELLATION',
        message:
          'Pedido do iFood: cancele pelo iFood, com um motivo do catálogo do ' +
          'parceiro, para o cancelamento chegar ao cliente.',
      });
    }

    const settings = await this.settingsService.ensureBranchSettings(
      user.tenantId,
      branchId,
    );

    // Config da filial: motivo obrigatório no cancelamento.
    if (settings.requireCancelReason && !dto.reason?.trim()) {
      throw new BadRequestException('Informe o motivo do cancelamento.');
    }

    const isDraft = order.status === OrderStatus.DRAFT;

    if (!isDraft) {
      // Cancelar pedido JÁ ENVIADO só se a filial permitir e nada entrou em
      // preparo (Configurações → Pedidos e conta).
      if (!settings.allowCancelSentOrderBeforePreparation) {
        throw new BadRequestException({
          statusCode: 400,
          code: 'ORDER_DRAFT_ONLY',
          message: 'Somente pedidos em rascunho podem ser cancelados por aqui.',
        });
      }
      const startedStatuses: OrderItemStatus[] = [
        OrderItemStatus.IN_PREPARATION,
        OrderItemStatus.READY,
        OrderItemStatus.DELIVERED,
      ];
      if (order.items.some((item) => startedStatuses.includes(item.status))) {
        throw new BadRequestException(
          'Pedido já entrou em preparo e não pode ser cancelado.',
        );
      }
    }

    const itemIds = order.items.map((item) => item.id);
    /*
     * A CONTA DO PEDIDO TEM DOIS ENDERECOS — e ate 02/09/2026 so um era lido.
     *
     * Mesa: a conta e da SESSAO (`Bill.tableSessionId`) e o pedido chega a ela
     * por `order.session.bill`. Balcao, delivery, link publico aceito e
     * canal/iFood pago na entrega: a conta e do PEDIDO (`Bill.orderId`,
     * `tableSessionId` nulo — `DirectOrderService.create`, `channel-bill.ts`).
     * A conta direta ACEITA reserva de QR pelo painel (`POST
     * bills/:billId/pix-charges` so exige PAYMENT_REQUESTED|PARTIALLY_PAID), e
     * a guarda de cobranca ativa la embaixo nao a enxergava: pedido do iFood
     * pago na entrega, materializado com itens SENT e reclassificado a mao
     * (sem vinculo — o caso que a guarda de origem acima mantem cancelavel),
     * com um QR PENDING na conta direta, era cancelado sem NENHUMA leitura de
     * cobranca. O pedido caia, o estoque voltava e o QR continuava vivo para
     * o cliente pagar um pedido cancelado. E como `send` e o balcao carimbam
     * IN_PREPARATION no proprio envio, os unicos pedidos enviados que chegam
     * ate aqui com itens SENT sao justamente os de canal — os que tem a conta
     * direta. A guarda cobria a conta que nao chegava e ignorava a que chega.
     *
     * `Bill.orderId` e unico, entao ha no maximo uma conta direta por pedido.
     * A da sessao tem precedencia por ser a que as linhas do pedido alimentam
     * (`addBillItem`); as duas nunca coexistem nos escritores atuais.
     */
    const sessionBillId = order.session?.bill?.id ?? null;
    const directBill = order.bill;
    const billId = sessionBillId ?? directBill?.id ?? null;
    // A transacao devolve as DUAS coisas em vez de escrever numa variavel de
    // fora: o aviso de tempo real da corrida so pode sair DEPOIS do commit, e o
    // compilador nao enxerga atribuicao feita dentro do callback — devolver e o
    // que mantem o tipo honesto sem asserção.
    const { order: cancelled, delivery: cancelledDelivery } =
      await this.prisma.$transaction(async (tx) => {
        const now = new Date();

        await tx.orderItem.updateMany({
          where: {
            orderId: order.id,
            status: { not: OrderItemStatus.CANCELLED },
          },
          data: {
            status: OrderItemStatus.CANCELLED,
            cancelledAt: now,
            cancelledBy: user.sub,
            cancelReason: dto.reason,
          },
        });

        // Pedido enviado: desfaz tickets de produção e itens da conta gerados.
        if (!isDraft && itemIds.length > 0) {
          if (billId) {
            /*
             * A CONTA VEM ANTES DOS INGREDIENTES — e a ordem e o ponto.
             *
             * `send` trava a conta na PRIMEIRA linha da transacao
             * (`lockBillForUpdate`) e so depois baixa estoque
             * (`consumeOrderItemsAtTiming` -> UPDATE em Ingredient); o
             * fechamento da conta (`bills.service.ts`, consumo ON_BILL_CLOSED)
             * segue a mesma hierarquia conta -> ingredientes. Em 02/09/2026 a
             * primeira versao desta devolucao tomava os ingredientes ANTES da
             * conta: cancelar o pedido A enquanto outro operador enviava o
             * pedido B na MESMA conta com ingrediente em comum fechava ciclo
             * (o envio segura a conta e espera o ingrediente; o cancelamento
             * segura o ingrediente e espera a conta), o Postgres abortava um
             * dos dois (40P01 -> P2034) e, como este metodo nao tem retry, o
             * garcom via um 500. Travar a conta primeiro poe o cancelamento na
             * mesma fila do envio: quem chega depois espera o commit do outro e
             * segue. Prova com duas conexoes reais em
             * `order-cancel-stock-release.integration.spec.ts`.
             *
             * COBRANCA ONLINE ATIVA TRAVA O CANCELAMENTO (achado CACE-MONEY-04).
             *
             * Todo caminho de `BillsService` que REDUZ o total de uma conta
             * confere antes se existe cobranca online viva para aquele saldo
             * (`applyDiscount`, `registerPaymentInternal`). Este metodo reduzia
             * o total pelo outro lado — apagando as linhas da conta — sem olhar
             * para cobranca nenhuma: o pedido caia, o total ia a zero, e o QR
             * continuava cobravel pelo valor antigo do lado do provedor. O piso
             * `total >= pago` nao segura isso porque PENDING nao e dinheiro
             * recebido.
             *
             * Nao ha porta para cancelar um QR PENDING no provedor (a porta de
             * Pix so cria, consulta e estorna; `terminal/cancel` e so da
             * maquininha), entao a regra e a conservadora: RECUSAR, com o mesmo
             * codigo que a conta ja usa. O caminho real do operador e conciliar
             * ou esperar o QR expirar (`CHARGE_EXPIRES_MIN`, 30 min) e atualizar
             * a cobranca (`POST charges/:id/refresh`, ou a varredura) para ela
             * virar EXPIRED — e e isso que a mensagem diz. `PAID` tambem trava:
             * o dinheiro ja entrou e ainda nao virou lancamento; derrubar o
             * total agora e decisao de estorno no caixa, nao efeito de um botao.
             *
             * A guarda fica ANTES da devolucao de estoque de proposito: a recusa
             * sai sem ter escrito ajuste nenhum. E o lock da conta vem antes da
             * leitura: a reserva de cobranca toma o mesmo lock, entao uma
             * cobranca que nasca no meio ou espera este cancelamento commitar
             * (e nasce sobre a conta ja recalculada) ou commita antes e e vista
             * aqui. Vale para as DUAS contas — da sessao e direta —, porque as
             * duas aceitam reserva pela mesma porta.
             */
            const locked = await lockBillForUpdate(
              tx,
              user.tenantId,
              branchId,
              billId,
            );
            if (!locked) {
              throw new BadRequestException('Conta não encontrada');
            }
            const activeCharge = await tx.paymentCharge.findFirst({
              where: {
                tenantId: user.tenantId,
                branchId,
                billId,
                /*
                 * DISPUTED ENTRA PELO MESMO ARGUMENTO DE PAID (02/09/2026).
                 *
                 * A lista nasceu com os dois unicos estados vivos que existiam.
                 * O chargeback trouxe DISPUTED, que vem de PAID: o cliente
                 * contestou, e na mediacao o razao NAO muda (reverter agora
                 * seria devolver duas vezes se a casa ganhar), entao a conta
                 * segue com `paidCents: 0`. E literalmente o estado que o
                 * comentario acima descreve — dinheiro que entrou e ainda nao
                 * virou lancamento —, e era o unico que a guarda deixava
                 * passar: o cancelamento seguia, o estoque voltava e a conta
                 * direta caia pelo CAS de `paidCents: 0`; se a casa ganhasse a
                 * disputa, a cobranca voltava a PAID apontando para uma conta
                 * CANCELADA.
                 *
                 * CHARGED_BACK fica de fora de proposito: ali o dinheiro ja
                 * saiu e o razao ja recebeu o estorno forcado — nao ha
                 * cobranca viva segurando este pedido.
                 */
                status: { in: ['PENDING', 'PAID', 'DISPUTED'] },
              },
              select: { id: true, rail: true },
            });
            if (activeCharge) {
              // O codigo e um so (a conta e o painel ja o tratam); a FRASE e
              // por trilho, porque o gesto do operador e outro: intencao armada
              // na maquininha se conclui ou se cancela na propria maquininha
              // (`POST charges/:id/terminal/cancel`), nao esperando QR expirar.
              throw new ConflictException({
                code: 'PIX_CHARGE_ACTIVE',
                message:
                  activeCharge.rail === PaymentChargeRail.TERMINAL
                    ? 'Existe uma cobrança armada na maquininha para esta conta. ' +
                      'Conclua ou cancele a cobrança na maquininha antes de ' +
                      'cancelar o pedido.'
                    : 'Existe uma cobrança online ativa nesta conta. Concilie a ' +
                      'cobrança, ou aguarde o QR expirar e atualize a cobrança, ' +
                      'antes de cancelar o pedido.',
              });
            }
          }

          /*
           * O ESTOQUE VOLTA — e ate 02/09/2026 nao voltava (achado CACE-02).
           *
           * `send` baixa estoque no envio quando o momento da filial e
           * ON_ORDER_SENT. Este metodo desfazia TUDO menos isso: itens,
           * comandas, linhas da conta e corrida caiam, e o ingrediente ficava
           * baixado para sempre — cada cancelamento antes do preparo era uma
           * perda de inventario sem nenhum movimento que a explicasse.
           *
           * O primitivo e o MESMO do CAN do iFood (`releaseOrderItemsWithin`):
           * grava o inverso de cada SALE_CONSUMPTION congelado como ADJUSTMENT
           * referenciando o item, e e idempotente pela chave unica — a segunda
           * chamada encontra o ajuste e nao devolve de novo. Chamado direto no
           * `tx`, como `cancelDeliveryWithin` logo abaixo: ele opera so sobre a
           * transacao que ja esta aberta.
           *
           * DEPOIS da conta, de proposito — ver o bloco acima: e a ordem de
           * `send` e do fechamento da conta (conta -> ingredientes), e os tres
           * caminhos nunca cruzam locks em sentidos opostos.
           *
           * ANTES DE APAGAR AS COMANDAS, tambem de proposito.
           * `preparationStartedItemIds` le DUAS fontes de evidencia de preparo:
           * os carimbos do item e as comandas READY/DELIVERED
           * (`kitchenTicket.items`). Ate 02/09/2026 o `deleteMany` de
           * `kitchenTicketItem` rodava antes desta chamada, entao a segunda
           * fonte chegava aqui sempre vazia — o primitivo foi desenhado com
           * duas fontes e era chamado com uma so.
           *
           * `PREPARATION_STARTED` derruba a transacao inteira: ingrediente que
           * ja virou prato e desperdicio, nao estoque, e a guarda de status la
           * em cima nao enxerga os carimbos de tempo que este primitivo le.
           */
          const devolucao = await releaseOrderItemsWithin(
            tx,
            {
              tenantId: user.tenantId,
              branchId,
              orderId: order.id,
              actorId: user.sub,
            },
            itemIds,
            dto.reason?.trim()
              ? `Devolucao ao estoque: pedido cancelado (${dto.reason.trim().slice(0, 200)})`
              : 'Devolucao ao estoque: pedido cancelado antes do preparo.',
          );
          if (devolucao.outcome === 'PREPARATION_STARTED') {
            throw new BadRequestException(
              'Pedido já entrou em preparo e não pode ser cancelado.',
            );
          }

          await tx.kitchenTicketItem.deleteMany({
            where: { orderItemId: { in: itemIds } },
          });
          // Cancela tickets que ficaram sem itens.
          const emptyTickets = await tx.kitchenTicket.findMany({
            where: { orderId: order.id, items: { none: {} } },
            select: { id: true },
          });
          if (emptyTickets.length > 0) {
            await tx.kitchenTicket.updateMany({
              where: { id: { in: emptyTickets.map((t) => t.id) } },
              data: { status: 'CANCELLED', cancelledAt: now },
            });
          }

          if (sessionBillId) {
            // A conta ja esta travada la em cima; aqui so caem as linhas do
            // pedido e o total e recalculado sem elas (`recalculateBill` retoma
            // o mesmo lock, o que dentro da mesma transacao nao espera nada).
            await tx.billItem.deleteMany({
              where: { billId: sessionBillId, orderItemId: { in: itemIds } },
            });
            await this.recalculateBill(
              tx,
              sessionBillId,
              user.tenantId,
              branchId,
            );
          } else if (directBill && directBill.status !== BillStatus.CANCELLED) {
            /*
             * A CONTA DIRETA CAI JUNTO — como no CAN do parceiro
             * (`settlePartnerCancellation`, integration-sync.service.ts).
             *
             * Sem mesa consumindo, a conta direta e a venda deste pedido e so
             * dele. Deixa-la PAYMENT_REQUESTED depois do cancelamento era
             * deixar o caixa receber por um pedido que nao existe mais — o
             * mesmo furo do QR, pela porta do dinheiro fisico. As linhas ficam
             * (sao o historico do que foi vendido e cancelado, e a conta
             * cancelada nao entra em soma nenhuma); o que muda e o status, por
             * CAS sobre `paidCents: 0`, ja sob o lock tomado la em cima.
             *
             * Conta com dinheiro registrado NAO cai — e NAO deixa cancelar.
             * Dinheiro que entrou precisa de estorno, e estorno e decisao humana
             * no caixa (`bills/:id/reversals`), nao efeito colateral de um
             * botao: o mesmo criterio da cobranca PAID acima e da corrida ja
             * baixada em `cancelDeliveryWithin`. A recusa derruba a transacao
             * inteira, como as outras.
             */
            const cancelledBill = await tx.bill.updateMany({
              where: {
                id: directBill.id,
                tenantId: user.tenantId,
                branchId,
                status: { in: [BillStatus.OPEN, BillStatus.PAYMENT_REQUESTED] },
                paidCents: 0,
              },
              data: {
                status: BillStatus.CANCELLED,
                closedAt: now,
                closedBy: user.sub,
              },
            });
            if (cancelledBill.count !== 1) {
              throw new ConflictException({
                code: 'BILL_HAS_PAYMENT',
                message:
                  'A conta deste pedido já tem pagamento registrado ou foi ' +
                  'fechada. Estorne o pagamento no caixa antes de cancelar o ' +
                  'pedido.',
              });
            }
          }
        }

        /*
         * CAS NO STATUS, DENTRO DA TRANSACAO (PAY-FINANCIAL-FLOOR-001).
         *
         * A leitura la em cima ("Pedido ja cancelado") acontece FORA desta
         * transacao. Em 23/08/2026 a prova de concorrencia mostrou o furo: seis
         * cancelamentos do mesmo pedido disparados no mesmo tick liam todos
         * SENT, entravam todos aqui e todos commitavam — seis eventos de
         * sessao, seis linhas de auditoria e o carimbo `cancelledAt` reescrito
         * pelo ultimo. O piso `total >= pago` ja segurava (a conta e travada
         * por `recalculateBill`), mas "um so vence" nao.
         *
         * `updateMany` com `status != CANCELLED` e o compare-and-set: o segundo
         * contendor espera o lock da linha, reavalia o WHERE ja com o commit do
         * primeiro, afeta zero linhas e a transacao inteira reverte — evento,
         * auditoria e mudanca de itens incluidos. A ordem dos locks (itens ->
         * conta -> ingredientes -> comandas -> conta -> pedido) e compativel
         * com `send` e com o fechamento da conta, de proposito.
         */
        const claimed = await tx.order.updateMany({
          where: {
            id: order.id,
            tenantId: user.tenantId,
            branchId,
            status: { not: OrderStatus.CANCELLED },
          },
          data: {
            status: OrderStatus.CANCELLED,
            cancelledAt: now,
            cancelReason: dto.reason,
          },
        });
        if (claimed.count !== 1) {
          throw new BadRequestException('Pedido já cancelado');
        }
        const updatedOrder = await tx.order.findFirstOrThrow({
          where: { id: order.id, tenantId: user.tenantId, branchId },
        });

        if (order.tableSessionId) {
          await tx.tableSessionEvent.create({
            data: {
              tenantId: user.tenantId,
              branchId,
              tableSessionId: order.tableSessionId,
              type: 'order.cancelled',
              message: `Pedido cancelado: ${dto.reason ?? 'sem motivo'}`,
              createdBy: user.sub,
              metadata: this.toJson({
                orderId: order.id,
                reason: dto.reason ?? null,
              }),
            },
          });
        }

        await this.domainEventsService.appendWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          aggregateType: 'Order',
          aggregateId: order.id,
          correlationId: order.tableSessionId,
          eventType: 'order.cancelled',
          payload: this.toJson({
            orderId: order.id,
            tableSessionId: order.tableSessionId,
            status: updatedOrder.status,
            reason: dto.reason ?? null,
            itemIds,
          }),
          metadata: this.toJson({
            source: 'OrdersService.cancel',
            tableSessionId: order.tableSessionId,
          }),
          createdBy: user.sub,
        });

        /*
         * A CORRIDA CAI JUNTO, NA MESMA TRANSACAO (C3(c) do plano do link
         * publico).
         *
         * `DeliveryStatus.CANCELLED` existia no enum sem escritor nenhum: o
         * pedido era cancelado e a corrida ficava presa em PENDING/ASSIGNED,
         * contando em `stats.pending` e em `awaitingSettlement` para sempre — e,
         * pior que o contador, o entregador continuava a caminho de um endereco
         * onde ninguem espera mais nada.
         *
         * Aqui DENTRO, e nao depois do commit: um cancelamento que commita e so
         * depois derruba a corrida deixa exatamente essa janela aberta. Se a
         * transacao do pedido reverter, este cancelamento reverte junto.
         *
         * A funcao vem de `delivery/cancel-delivery-within` e nao de
         * `DeliveryService` porque `DeliveryModule` ja importa `OrdersModule` — a
         * seta de volta fecharia um ciclo de modulos. Ela e pura em relacao ao
         * servico: so mexe neste `tx`.
         *
         * Corrida ja baixada LANCA (`DELIVERY_ALREADY_SETTLED`) e aborta o
         * cancelamento inteiro, de proposito: cancelar um pedido cuja entrega ja
         * aconteceu mexe com dinheiro recebido e mercadoria entregue, e isso e
         * decisao de estorno no caixa, nao efeito colateral de um botao.
         */
        const delivery = await cancelDeliveryWithin(
          tx,
          { tenantId: user.tenantId, branchId, orderId: order.id },
          { reason: dto.reason ?? 'Pedido cancelado', cancelledById: user.sub },
        );

        return { order: updatedOrder, delivery };
      });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'order.cancelled',
      entity: 'Order',
      entityId: order.id,
      before: this.toJson(order),
      after: this.toJson(cancelled),
      metadata: this.toJson({
        reason: dto.reason,
      }),
    });

    const fullOrder = await this.findOne(user, order.id);

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'order.cancelled',
      {
        order: fullOrder,
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      order.tableSessionId,
      'order.updated',
      {
        order: fullOrder,
      },
    );

    // A Central precisa saber que a corrida caiu, e o aviso sai DEPOIS do
    // commit — antes dele o fato ainda pode reverter, e um tablet que apagasse
    // a linha cedo demais mostraria uma entrega que voltou a existir.
    if (cancelledDelivery) {
      this.realtimeService.emitToBranch(
        user.tenantId,
        branchId,
        'delivery.updated',
        {
          deliveryOrderId: cancelledDelivery.deliveryId,
          transition: 'cancel',
        },
      );
    }

    return fullOrder;
  }

  private async ensureOrderingAllowed(
    session: {
      table: {
        status: TableStatus;
      };
      bill: {
        status: BillStatus;
        closedAt: Date | null;
      } | null;
    },
    tenantId: string,
    branchId: string,
  ) {
    // Conta paga/fechada/cancelada SEMPRE bloqueia (não há o que alterar).
    const hardBlocked =
      session.bill?.status === BillStatus.PAID ||
      session.bill?.status === BillStatus.CLOSED ||
      session.bill?.status === BillStatus.CANCELLED ||
      Boolean(session.bill?.closedAt);
    if (hardBlocked) {
      throw new BadRequestException(
        'A conta já foi fechada. Não é possível alterar pedidos.',
      );
    }

    // Conta solicitada (mas não paga): só bloqueia se a filial não permitir
    // novos pedidos após a conta solicitada (Configurações → Pedidos e conta).
    const billRequested =
      session.bill?.status === BillStatus.PAYMENT_REQUESTED ||
      session.bill?.status === BillStatus.PARTIALLY_PAID ||
      session.table.status === TableStatus.WAITING_PAYMENT;
    if (billRequested) {
      const settings = await this.settingsService.ensureBranchSettings(
        tenantId,
        branchId,
      );
      if (!settings.allowNewOrdersAfterBillRequested) {
        throw new BadRequestException(
          'A conta já foi solicitada. Não é possível alterar pedidos.',
        );
      }
    }
  }

  private orderCursorWhere(
    user: JwtPayload,
    branchId: string,
    query: OrderReadFilters,
    now: Date,
  ): Prisma.OrderWhereInput {
    const search = query.search?.trim();
    const lateCutoff = new Date(now.getTime() - 20 * 60 * 1_000);
    const statusFilter: Prisma.OrderWhereInput = query.lateOnly
      ? {
          status: lateStatusFilter(query.status),
          sentAt: { lte: lateCutoff },
          // Scheduled orders only become late after preparation may start.
          OR: [
            { channelLink: { is: null } },
            { channelLink: { preparationStartAt: null } },
            { channelLink: { preparationStartAt: { lte: lateCutoff } } },
          ],
        }
      : query.status
        ? { status: query.status }
        : {};
    return {
      tenantId: user.tenantId,
      branchId,
      ...statusFilter,
      ...(query.origin ? { origin: query.origin } : {}),
      ...(query.connectionPublicId
        ? {
            channelLink: {
              is: { connection: { publicId: query.connectionPublicId } },
            },
          }
        : {}),
      ...(query.tableSessionId ? { tableSessionId: query.tableSessionId } : {}),
      ...(query.tableId ? { session: { tableId: query.tableId } } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
      // Mesma correcao do caminho por offset (ver `findAll`): a busca entra em
      // `AND` porque o topo ja pode ter um `OR` — a guarda de pedido agendado.
      // Dois `OR` espalhados no mesmo literal fazem o segundo apagar o
      // primeiro, e a guarda sumia sempre que alguem digitava na busca.
      ...(search
        ? {
            AND: [
              {
                OR: [
                  { id: { contains: search, mode: 'insensitive' } },
                  { code: { contains: search, mode: 'insensitive' } },
                  { customerName: { contains: search, mode: 'insensitive' } },
                  {
                    session: {
                      table: {
                        OR: [
                          { code: { contains: search, mode: 'insensitive' } },
                          { name: { contains: search, mode: 'insensitive' } },
                        ],
                      },
                    },
                  },
                  {
                    items: {
                      some: {
                        product: {
                          name: { contains: search, mode: 'insensitive' },
                        },
                      },
                    },
                  },
                ],
              },
            ],
          }
        : {}),
    };
  }

  private orderListInclude() {
    return {
      delivery: true,
      bill: true,
      // Agendamento congelado no vinculo de canal.
      //
      // Sem ele a lista nao distingue um agendado das 20h de amanha de um
      // imediato "atrasando ha 10 horas": o chip AGENDADO so existia enquanto
      // o pedido estava na fila de aceite (que so devolve DRAFT) e sumia
      // exatamente no instante em que o `sentAt` do aceite comecava a contar.
      channelLink: { select: CHANNEL_LINK_SELECT },
      session: {
        include: {
          table: true,
          bill: true,
        },
      },
      items: {
        include: {
          product: true,
          modifiers: true,
        },
      },
      kitchenTickets: {
        include: {
          kitchenStation: true,
        },
      },
    } satisfies Prisma.OrderInclude;
  }

  private validateModifierSelections(
    productGroups: Array<{
      modifierGroup: {
        id: string;
        name: string;
        isActive: boolean;
        isRequired: boolean;
        minSelected: number;
        maxSelected: number;
        modifiers: Array<{
          id: string;
          name: string;
          priceCents: number;
          isActive: boolean;
        }>;
      };
    }>,
    requested: Array<{
      modifierId: string;
      quantity?: number;
    }>,
  ) {
    const uniqueIds = new Set(requested.map((item) => item.modifierId));
    if (uniqueIds.size !== requested.length) {
      throw new BadRequestException(
        'Não envie o mesmo modificador mais de uma vez',
      );
    }

    const activeGroups = productGroups
      .map((association) => association.modifierGroup)
      .filter((group) => group.isActive);
    const modifierLookup = new Map(
      activeGroups.flatMap((group) =>
        group.modifiers
          .filter((modifier) => modifier.isActive)
          .map((modifier) => [modifier.id, { modifier, group }] as const),
      ),
    );
    const selections = requested.map((item) => {
      const match = modifierLookup.get(item.modifierId);

      if (!match) {
        throw new BadRequestException(
          'Este adicional não está disponível para este produto',
        );
      }

      return {
        ...match,
        quantity: item.quantity ?? 1,
      };
    });

    for (const group of activeGroups) {
      const groupSelections = selections.filter(
        (selection) => selection.group.id === group.id,
      );
      const selectedCount = groupSelections.reduce(
        (total, selection) => total + selection.quantity,
        0,
      );
      const minimum = group.isRequired
        ? Math.max(1, group.minSelected)
        : group.minSelected;

      if (selectedCount < minimum) {
        throw new BadRequestException(
          `Escolha ${minimum} opção(ões) em ${group.name}`,
        );
      }

      if (selectedCount > group.maxSelected) {
        throw new BadRequestException(
          `Selecione no máximo ${group.maxSelected} opção(ões) em ${group.name}`,
        );
      }
    }

    return selections;
  }

  private async createBillItemFromOrderItem(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    billId: string,
    item: {
      id: string;
      product: { name: string };
      quantity: number;
      unitPriceCents: number;
      modifiers: Array<{
        nameSnapshot: string;
        priceCents: number;
        quantity: number;
      }>;
    },
  ) {
    const existingBillItem = await tx.billItem.findFirst({
      where: {
        billId,
        orderItemId: item.id,
      },
    });

    if (existingBillItem) {
      return existingBillItem;
    }

    const totalCents = item.unitPriceCents * item.quantity;

    const modifierLabel =
      item.modifiers.length > 0
        ? ` (${item.modifiers.map((modifier) => modifier.nameSnapshot).join(', ')})`
        : '';

    return tx.billItem.create({
      data: {
        tenantId,
        branchId,
        billId,
        orderItemId: item.id,
        nameSnapshot: `${item.product.name}${modifierLabel}`,
        quantity: item.quantity,
        unitPriceCents: item.unitPriceCents,
        totalCents,
      },
    });
  }

  private async recalculateBill(
    tx: Prisma.TransactionClient,
    billId: string,
    tenantId: string,
    branchId: string,
  ) {
    const locked = await lockBillForUpdate(tx, tenantId, branchId, billId);
    if (!locked) {
      throw new BadRequestException('Conta não encontrada');
    }

    const bill = await tx.bill.findUnique({
      where: { id: billId },
      include: {
        items: true,
      },
    });

    if (!bill) {
      throw new BadRequestException('Conta não encontrada');
    }
    if (
      bill.status === BillStatus.CLOSED ||
      bill.status === BillStatus.CANCELLED ||
      bill.closedAt
    ) {
      throw new BadRequestException('Conta não aceita mais alterações');
    }

    const subtotalCents = bill.items.reduce(
      (total, item) => total + item.totalCents,
      0,
    );

    const totalCents = Math.max(
      subtotalCents + bill.serviceFeeCents - bill.discountCents,
      0,
    );

    assertBillTotalCoversPaid({ totalCents, paidCents: bill.paidCents });

    const status =
      bill.status === BillStatus.OPEN
        ? BillStatus.OPEN
        : bill.paidCents <= 0
          ? bill.status === BillStatus.PAYMENT_REQUESTED
            ? BillStatus.PAYMENT_REQUESTED
            : BillStatus.OPEN
          : bill.paidCents < totalCents
            ? BillStatus.PARTIALLY_PAID
            : BillStatus.PAID;

    await tx.bill.update({
      where: { id: billId },
      data: {
        subtotalCents,
        totalCents,
        status,
      },
    });

    return {
      subtotalCents,
      serviceFeeCents: bill.serviceFeeCents,
      discountCents: bill.discountCents,
      paidCents: bill.paidCents,
      totalCents,
      status,
    };
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
