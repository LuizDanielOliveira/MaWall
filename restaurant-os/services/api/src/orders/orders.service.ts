import { centralPrintStart } from '../documents/central-print-start';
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
  OrderChannel,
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
import { billRealtimeRef, orderRealtimeRef } from '../realtime/realtime-refs';
import {
  KITCHEN_STATION_OMIT,
  KITCHEN_TICKET_READ_OMIT,
  ORDER_ITEM_OMIT,
  ORDER_LIST_PRODUCT_OMIT,
  ORDER_LIST_TABLE_OMIT,
  ORDER_PRODUCT_OMIT,
} from './order-read-omit';
import {
  MENU_ORDER_MODIFIERS,
  MENU_ORDER_PRODUCT_INCLUDE,
  orderDetailInMenuOrder,
  orderItemsInMenuOrder,
  orderItemsInMenuOrderKeepingModifier,
  resolvedModifiersInMenuOrder,
} from './order-item-modifiers-menu-order';
import {
  sortModifiersByMenu,
  type MenuGroupPosition,
  type MenuOrderedModifier,
} from './modifier-menu-order';
import { SettingsService } from '../settings/settings.service';
import {
  type DefaultStation,
  findDefaultStation,
  itemStationId,
  needsDefaultStation,
  NO_ACTIVE_STATION_MESSAGE,
  productStationBlocker,
} from '../products/sale-availability';
import { StockService } from '../inventory/stock.service';
import { releaseOrderItemsWithin } from '../inventory/release-order-items';
import {
  cancellationTargetKey,
  loadLatestCancellationCommands,
  resolveChannelCancellation,
  type ChannelCancellationState,
} from '../integrations/channel-cancellation-state';
import {
  loadLatestReadyNotices,
  readyNoticeTargetKey,
  wantsReadyNotice,
  type ChannelReadyNotice,
} from '../integrations/channel-ready-notice-state';
import {
  DomainEventsService,
  NOOP_DOMAIN_EVENTS,
} from '../domain-events/domain-events.service';
import { assertBillTotalCoversPaid } from '../bills/bill-financial-floor';
import {
  billNeedsHouseServicePercent,
  billServiceFeeCents,
} from '../bills/bill-service-fee';
import {
  assertDiscountWithinItems,
  billItemsCents,
} from '../bills/bill-discount-floor';
import { DELIVERY_WITHOUT_DOOR_CODE } from '../delivery/delivery-door-code';
import { AddOrderItemDto } from './dto/add-order-item.dto';
import { CancelOrderDto } from './dto/cancel-order.dto';
import { CancelOrderItemDto } from './dto/cancel-order-item.dto';
import { CreateOrderDto } from './dto/create-order.dto';
import {
  OrderQueryDto,
  OrderSortMode,
  type OrderSummaryQueryDto,
} from './dto/order-query.dto';
import {
  loadCancellationProblemTargets,
  orderQueueViewWhere,
  type OrderQueueView,
} from './order-queue-view';
import {
  loadListConsumerCancellations,
  loadPendingConsumerCancellationOrderIds,
  type OrderListConsumerCancellation,
} from './order-list-consumer-cancellation';
import {
  loadOrderLinkPayments,
  type OrderLinkPayment,
} from './order-link-payment';
import { SendOrderDto } from './dto/send-order.dto';
import { UpdateOrderItemDto } from './dto/update-order-item.dto';
import { resolveModifiers } from './modifier-selection';
import {
  channelOriginLabel,
  isChannelOrderOrigin,
  orderOriginWhere,
} from './channel-origin';

type OrderReadFilters = {
  status?: OrderStatus;
  origin?: OrderOrigin;
  connectionPublicId?: string;
  brandId?: string;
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
      /**
       * Comanda de alteracao (`order-amend.service.ts`). O painel precisa dela
       * para imprimir o aviso CANCELADO de um pedido que caiu inteiro: sem
       * isto, "pedido cancelado nao imprime" engoliria justamente o aviso.
       */
      changeKind: string | null;
      /**
       * Uma Central do MaWall Desktop ja reservou ou imprimiu esta comanda: a
       * fila do NAVEGADOR nao abre previa dela (seria a segunda via).
       */
      printedByCentral: boolean;
      /**
       * A filial tem Central ativa (algum envio nas ultimas 6 h): a fila do
       * navegador da um respiro para a Central reservar a comanda nova antes
       * de decidir abrir a previa.
       */
      centralActive: boolean;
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
  /**
   * Quem leva a entrega: 'MERCHANT' (frota propria), 'IFOOD' ou '99FOOD'
   * (entregador do parceiro, `isPartnerDelivery`). O cartao decide por ele o
   * fluxo depois do pronto (Despachar ou "o entregador coleta"); ate 15/11 a
   * lista nao o trazia e a tela lia sempre `undefined`.
   */
  deliveredBy: string | null;
  connectionId: string;
  externalId: string;
  /**
   * O aviso de pronto ao parceiro (`channel-ready-notice-state.ts`), anotado
   * por `withReadyNotice` em toda linha com vinculo: nulo antes do pronto e
   * quando o diario nao tem linha `READY_TO_PICKUP`.
   */
  readyNotice?: ChannelReadyNotice | null;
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
  deliveredBy: true,
  connectionId: true,
  externalId: true,
} as const;

/*
 * A comanda de TOPO da lista e do detalhe (pronto pelo tempo, 15/11/2026): o
 * mesmo recorte de `KITCHEN_TICKET_READ_OMIT`, MENOS `readyById`, que
 * `withReadyByNames` le para achar o nome de quem deu o pronto e tira da
 * resposta antes de devolver. O tipo amarra as chaves: um campo novo no
 * recorte comum que nao entrar aqui nao compila.
 */
const KITCHEN_TICKET_AUTHOR_READ_OMIT: Omit<
  typeof KITCHEN_TICKET_READ_OMIT,
  'readyById'
> = {
  readySnoozedAt: true,
  readySnoozedFromAt: true,
};

/** So a comanda que ja saiu da praca tem autor do pronto para mostrar. */
const READY_AUTHOR_TICKET_STATUSES: ReadonlySet<KitchenTicketStatus> =
  new Set<KitchenTicketStatus>([
    KitchenTicketStatus.READY,
    KitchenTicketStatus.DELIVERED,
  ]);

/** O minimo que `withReadyByNames` le de cada comanda. */
type ReadyAuthorTicket = {
  status: KitchenTicketStatus;
  readyById: string | null;
};

/**
 * A comanda como a tela a recebe: sem `readyById`, com `readyByName` (nulo
 * na comanda viva, e no autor que nao e mais da conta, como o suporte na
 * impersonacao).
 */
type WithReadyByNames<T extends { kitchenTickets: ReadyAuthorTicket[] }> = Omit<
  T,
  'kitchenTickets'
> & {
  kitchenTickets: Array<
    Omit<T['kitchenTickets'][number], 'readyById'> & {
      readyByName: string | null;
    }
  >;
};

/**
 * UM PEDIDO INTEIRO, JA ENVIADO, PARA UMA MESA ABERTA (Loja App v5, D5).
 *
 * E a entrada do pedido do link publico feito pelo QR da mesa: os itens ja
 * foram escolhidos e conferidos pelo cliente, o operador (ou o sistema) aceita,
 * e o pedido precisa nascer ENVIADO — comanda na praca, linhas na conta da
 * mesa, estoque baixado — numa transacao so. O fluxo do PDV (rascunho →
 * item a item → enviar) nao serve aqui por dois motivos concretos: `create`
 * devolve o RASCUNHO que o garcom ja tem aberto na mesma sessao (o pedido do
 * link entraria no meio dos itens que ele ainda nao enviou), e tres transacoes
 * separadas deixariam o ticket publico sem como reivindicar o pedido no mesmo
 * commit que o materializa.
 *
 * `notes` por item e texto do cliente: quem chama ja o sanitizou na entrada
 * (`public-store/sanitize.ts`), e a impressora ainda o passa por
 * `printableText` na saida.
 */
export type SessionOrderInput = {
  tableSessionId: string;
  origin?: OrderOrigin;
  originRef?: string;
  customerName?: string;
  customerPhone?: string;
  fulfillmentNote?: string;
  /** Desconto ja decidido por quem tem autoridade sobre a promocao (cupom). */
  discountCents?: number;
  items: Array<{
    productId: string;
    quantity: number;
    notes?: string | null;
    modifiers?: Array<{ modifierId: string; quantity: number }>;
  }>;
};

export type SessionOrderCreated = {
  orderId: string;
  /** A conta da MESA — o pedido nao abre conta propria. */
  billId: string;
  tableSessionId: string;
  tableId: string;
  code: string;
  subtotalCents: number;
  /** `subtotal − desconto`, com piso em zero: o mesmo total que o cliente viu. */
  totalCents: number;
  lines: Array<{
    orderItemId: string;
    productId: string;
    name: string;
    quantity: number;
    unitPriceCents: number;
    kitchenStationId: string | null;
  }>;
};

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

  /**
   * O envio do rascunho obedece a mesma regra da venda: praca inativa trava, e
   * sem praca so trava se a filial nao tem nenhuma ativa.
   *
   * O dono pode desligar a praca entre o item entrar no rascunho e o garcom
   * enviar. Sem esta recusa a comanda abriria numa praca que ele acabou de
   * tirar de operacao.
   */
  private assertDraftStationsCanSend(
    items: Array<{
      kitchenStationId: string | null;
      kitchenStation?: { isActive: boolean } | null;
      product: { name: string; type: ProductType };
    }>,
    defaultStation: DefaultStation | null,
  ) {
    for (const item of items) {
      const blocker = productStationBlocker(
        {
          type: item.product.type,
          kitchenStationId: item.kitchenStationId,
          kitchenStation: item.kitchenStation ?? null,
        },
        false,
        defaultStation,
      );
      if (blocker === 'station_inactive') {
        throw new BadRequestException(
          `Praça inativa para ${item.product.name}.`,
        );
      }
      if (blocker === 'station_required') {
        throw new BadRequestException(NO_ACTIVE_STATION_MESSAGE);
      }
    }
  }

  /** Rascunho sem praca: o item guarda a praca, e o tipo vem do produto. */
  private draftItemNeedsDefaultStation(item: {
    kitchenStationId: string | null;
    product: { type: ProductType };
  }) {
    return needsDefaultStation({
      type: item.product.type,
      kitchenStationId: item.kitchenStationId,
    });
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
      ...orderOriginWhere(query),
      ...(query.brandId
        ? { brandId: query.brandId === 'none' ? null : query.brandId }
        : {}),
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
    // O recorte da fila (S1) entra por ultimo, ao lado da busca: sem `view`
    // o `where` e o mesmo objeto de sempre.
    if (query.view) {
      where.AND = [
        ...(Array.isArray(where.AND)
          ? where.AND
          : where.AND
            ? [where.AND]
            : []),
        await this.queueViewWhere(user, branchId, query.view, query.from, now),
      ];
    }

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

    const [found, total] = await this.prisma.$transaction([
      this.prisma.order.findMany({
        where,
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
        include: this.orderListInclude(),
      }),
      this.prisma.order.count({ where }),
    ]);
    // As opcoes na ordem do cardapio, sem os campos de apoio
    // (`order-item-modifiers-menu-order.ts`).
    const rows = found.map((order) => orderItemsInMenuOrder(order));
    // O aviso de pronto le os ids do vinculo: entra ANTES de
    // `withChannelCancellation`, que os tira da resposta.
    const noticed = await this.withReadyNotice(
      user,
      branchId,
      await this.withReadyByNames(user, rows),
    );
    const data = await this.withLinkPayment(
      user,
      branchId,
      await this.withConsumerCancellation(
        user,
        branchId,
        await this.withChannelCancellation(user, branchId, noticed),
      ),
    );

    return {
      data,
      total,
      page,
      limit,
      // A hora do SERVIDOR na resposta (pronto pelo tempo): a Tela de Tudo
      // conta o "deve estar pronta" de cada comanda contra este relogio, e
      // nao contra o do aparelho, que pode estar minutos fora.
      serverNow: new Date().toISOString(),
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
    // O cursor nao conhece o recorte da fila (a chave do cursor nao o guarda):
    // recusar e mais honesto que devolver a lista inteira como se fosse ele.
    if (query.view) {
      throw new BadRequestException({
        code: 'ORDER_CURSOR_VIEW_UNSUPPORTED',
        message:
          'Paginacao por cursor de pedidos nao suporta o recorte view; use a paginacao por pagina.',
      });
    }
    const branchId = this.getBranchId(user);
    const where = this.orderCursorWhere(user, branchId, query, request.asOf);
    const found = await this.prisma.order.findMany({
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
    const rows = found.map((order) => orderItemsInMenuOrder(order));
    // As mesmas anotacoes da pagina, na mesma ordem (ver `findAll`).
    const noticed = await this.withReadyNotice(
      user,
      branchId,
      await this.withReadyByNames(user, rows),
    );
    return this.withLinkPayment(
      user,
      branchId,
      await this.withConsumerCancellation(
        user,
        branchId,
        await this.withChannelCancellation(user, branchId, noticed),
      ),
    );
  }

  /**
   * Anota em `channelLink.readyNotice` o aviso de pronto ao parceiro (ver
   * `channel-ready-notice-state.ts`): UMA consulta ao diario para a pagina
   * inteira, e nenhuma quando nao ha pedido PRONTO (ou entregue) com vinculo.
   * Toda linha com vinculo ganha o campo (nulo antes do pronto); pedido sem
   * vinculo segue como veio.
   *
   * Roda ANTES de `withChannelCancellation`: e ele quem tira os ids internos
   * do vinculo, e o diario so e achado por eles.
   */
  private async withReadyNotice<
    T extends {
      status: OrderStatus;
      channelLink: ChannelLinkProjection | null;
    },
  >(user: JwtPayload, branchId: string, rows: T[]): Promise<T[]> {
    const targets = rows.flatMap((row) =>
      row.channelLink && wantsReadyNotice(row)
        ? [
            {
              connectionId: row.channelLink.connectionId,
              externalId: row.channelLink.externalId,
            },
          ]
        : [],
    );
    const notices = await loadLatestReadyNotices(
      this.prisma,
      { tenantId: user.tenantId, branchId },
      targets,
    );
    return rows.map((row) => {
      const link = row.channelLink;
      if (!link) return row;
      const readyNotice = wantsReadyNotice(row)
        ? (notices.get(readyNoticeTargetKey(link)) ?? null)
        : null;
      return { ...row, channelLink: { ...link, readyNotice } };
    });
  }

  /**
   * Troca o `readyById` de cada comanda pelo NOME de quem deu o pronto
   * (`readyByName`): UMA consulta a `User` para a pagina inteira, escopada
   * pela conta, e nenhuma quando nenhuma comanda pronta (ou entregue) tem
   * autor. O id nunca sai na resposta.
   *
   * O nome e lido na hora, e nao copiado na comanda: a anonimizacao do
   * funcionario (`data-retention`) continua valendo para o historico. Autor
   * que nao e da conta (o suporte na impersonacao grava o proprio id, que e
   * o ator efetivo) sai com o nome nulo.
   */
  private async withReadyByNames<
    T extends { kitchenTickets: ReadyAuthorTicket[] },
  >(user: JwtPayload, rows: T[]): Promise<Array<WithReadyByNames<T>>> {
    const authorIds = new Set<string>();
    for (const row of rows) {
      // Fakes de teste sem comandas passam como vieram (o cuidado de
      // `mapEach` em `order-item-modifiers-menu-order.ts`).
      const tickets: ReadyAuthorTicket[] | undefined = row.kitchenTickets;
      if (!tickets) continue;
      for (const ticket of tickets) {
        if (ticket.readyById && READY_AUTHOR_TICKET_STATUSES.has(ticket.status))
          authorIds.add(ticket.readyById);
      }
    }
    const nameById = new Map<string, string>();
    if (authorIds.size > 0) {
      const authors = await this.prisma.user.findMany({
        where: { id: { in: [...authorIds] }, tenantId: user.tenantId },
        select: { id: true, name: true },
      });
      for (const author of authors) nameById.set(author.id, author.name);
    }
    return rows.map((row) => {
      const tickets: ReadyAuthorTicket[] | undefined = row.kitchenTickets;
      if (!tickets) return row as unknown as WithReadyByNames<T>;
      return {
        ...row,
        // A copia rasa leva TODOS os campos da comanda (praca, itens, relogio);
        // o tipo de saida e o de `WithReadyByNames`.
        kitchenTickets: tickets.map((ticket) => {
          const { readyById, ...visible } = ticket;
          return {
            ...visible,
            readyByName:
              readyById && READY_AUTHOR_TICKET_STATUSES.has(ticket.status)
                ? (nameById.get(readyById) ?? null)
                : null,
          };
        }),
      } as unknown as WithReadyByNames<T>;
    });
  }

  /**
   * Anota `linkPayment` em TODA linha: a forma de pagamento que o cliente
   * escolheu no cardapio digital, o "paga com" do dinheiro e se a cobranca
   * online foi paga (ver `order-link-payment.ts`). `null` no pedido que nao e
   * do link, no pedido do link na mesa e no pedido sem ticket ligado. No
   * maximo duas consultas para a pagina inteira, nenhuma sem pedido do link.
   * So LE: nada e copiado para o pedido.
   */
  private async withLinkPayment<
    T extends {
      id: string;
      origin?: OrderOrigin | null;
      channel?: OrderChannel | null;
      bill?: { id: string } | null;
    },
  >(
    user: JwtPayload,
    branchId: string,
    rows: T[],
  ): Promise<Array<T & { linkPayment: OrderLinkPayment | null }>> {
    const byOrderId = await loadOrderLinkPayments(
      this.prisma,
      { tenantId: user.tenantId, branchId },
      rows,
    );
    return rows.map((row) => ({
      ...row,
      linkPayment: byOrderId.get(row.id) ?? null,
    }));
  }

  /**
   * Anota em `channelLink.consumerCancellation` o cancelamento pedido pelo
   * CLIENTE (ver `order-list-consumer-cancellation.ts`): no maximo duas
   * consultas para a pagina inteira, nenhuma quando nao ha pedido de canal.
   * So a LISTA anota; pedido sem vinculo segue como veio.
   */
  private async withConsumerCancellation<
    T extends { id: string; channelLink: ChannelLinkView | null },
  >(
    user: JwtPayload,
    branchId: string,
    rows: T[],
  ): Promise<
    Array<
      Omit<T, 'channelLink'> & {
        channelLink:
          | (ChannelLinkView & {
              consumerCancellation: OrderListConsumerCancellation | null;
            })
          | null;
      }
    >
  > {
    const byOrderId = await loadListConsumerCancellations(
      this.prisma,
      { tenantId: user.tenantId, branchId },
      rows.flatMap((row) => (row.channelLink ? [row.id] : [])),
    );
    return rows.map((row) =>
      row.channelLink
        ? {
            ...row,
            channelLink: {
              ...row.channelLink,
              consumerCancellation: byOrderId.get(row.id) ?? null,
            },
          }
        : (row as T & { channelLink: null }),
    );
  }

  /**
   * Bounded feed for device-owned production auto-print, including waiter
   * orders (INTERNAL). The origin describes who ordered, not whether the
   * kitchen/bar needs the ticket.
   *
   * One row is one kitchen ticket. The nested order intentionally carries
   * only that ticket: returning every sibling ticket for every row would
   * multiply print jobs while the client drains cursor pages.
   */
  async findAutoPrintCandidatePage(
    user: JwtPayload,
    since: Date,
    request: PreparedCursorRequest,
    central = false,
  ): Promise<AutoPrintCandidateCursorRow[]> {
    const branchId = this.getBranchId(user);
    if (central) since = await centralPrintStart(this.prisma, user);
    const rows = await this.prisma.kitchenTicket.findMany({
      where: {
        AND: [
          {
            tenantId: user.tenantId,
            branchId,
            ...(central ? { printDispatch: { is: null } } : {}),
            OR: [
              {
                cancelledAt: null,
                status: { not: KitchenTicketStatus.CANCELLED },
                order: {
                  is: {
                    tenantId: user.tenantId,
                    branchId,
                    status: {
                      notIn: [OrderStatus.DRAFT, OrderStatus.CANCELLED],
                    },
                  },
                },
              },
              /*
               * O AVISO de alteracao (`order-amend.service.ts`): RETIRAR e
               * CANCELADA nascem cancelados para nunca entrar na fila da
               * cozinha, mas precisam sair no papel — inclusive o do pedido que
               * caiu inteiro, que e justamente o CANCELADA.
               */
              {
                changeKind: { in: ['REMOVAL', 'CANCELLATION'] },
                order: {
                  is: {
                    tenantId: user.tenantId,
                    branchId,
                    status: { not: OrderStatus.DRAFT },
                  },
                },
              },
            ],
          },
          {
            OR: [
              { createdAt: central ? { gte: since } : { gt: since } },
              {
                order: {
                  is: { sentAt: central ? { gte: since } : { gt: since } },
                },
              },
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
        changeKind: true,
        kitchenStation: { select: { type: true } },
        printDispatch: { select: { id: true } },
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
    // A pergunta e da FILIAL, uma consulta por pagina: a Central imprime em
    // outro aparelho, e o navegador daqui so sabe dela por este sinal.
    const centralActive =
      !central &&
      rows.length > 0 &&
      Boolean(
        await this.prisma.productionPrintDispatch.findFirst({
          where: {
            tenantId: user.tenantId,
            branchId,
            claimedAt: { gte: new Date(Date.now() - 6 * 60 * 60_000) },
          },
          select: { id: true },
        }),
      );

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
              changeKind: ticket.changeKind,
              printedByCentral: Boolean(ticket.printDispatch),
              centralActive,
            },
          ],
        },
        cursorPosition: { createdAt: ticket.createdAt, id: ticket.id },
      };
    });
  }

  /** Accepted manual service lines have a cashier receipt, not a kitchen ticket. */
  async findAutoPrintReceiptPage(
    user: JwtPayload,
    since: Date,
    request: PreparedCursorRequest,
  ) {
    const branchId = this.getBranchId(user);
    since = await centralPrintStart(this.prisma, user);
    const rows = await this.prisma.order.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        cancelledAt: null,
        status: { notIn: [OrderStatus.DRAFT, OrderStatus.CANCELLED] },
        items: {
          some: {
            tenantId: user.tenantId,
            branchId,
            kitchenStationId: null,
            cancelledAt: null,
            sentAt: { not: null },
            status: {
              notIn: [
                OrderItemStatus.DRAFT,
                OrderItemStatus.QUEUED,
                OrderItemStatus.CANCELLED,
              ],
            },
            product: {
              is: {
                tenantId: user.tenantId,
                branchId,
                type: ProductType.SERVICE,
              },
            },
          },
        },
        printDispatches: { none: { documentType: 'ORDER_RECEIPT' } },
        AND: [
          { OR: [{ createdAt: { gte: since } }, { sentAt: { gte: since } }] },
          descendingDateIdWhere('createdAt', request) as Prisma.OrderWhereInput,
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: request.limit + 1,
      select: {
        id: true,
        origin: true,
        status: true,
        sentAt: true,
        createdAt: true,
      },
    });
    return rows.map(({ createdAt, ...order }) => ({
      orderId: order.id,
      documentType: 'ORDER_RECEIPT' as const,
      candidateAt: new Date(
        Math.max(
          createdAt.getTime(),
          order.sentAt?.getTime() ?? Number.NEGATIVE_INFINITY,
        ),
      ).toISOString(),
      order,
      cursorPosition: { createdAt, id: order.id },
    }));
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
    // O recorte da fila (S1) vale para TODAS as contagens do resumo, inclusive
    // `lateCount`. Sem `view`, a lista fica vazia e o `AND` e o de sempre.
    const viewWhere: Prisma.OrderWhereInput[] = query.view
      ? [
          await this.queueViewWhere(
            user,
            branchId,
            query.view,
            query.from,
            asOf,
          ),
        ]
      : [];
    const [groups, lateCount] = await Promise.all([
      this.prisma.order.groupBy({
        by: ['status', 'origin'],
        where: {
          tenantId: user.tenantId,
          branchId,
          AND: [where, ...viewWhere, { createdAt: { lte: asOf } }],
        },
        _count: { _all: true },
      }),
      this.prisma.order.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          AND: [lateWhere, ...viewWhere, { createdAt: { lte: asOf } }],
        },
      }),
    ]);
    const byStatus: Partial<Record<OrderStatus, number>> = {};
    const byOrigin: Partial<Record<OrderOrigin, number>> = {};
    // Preserve the status/origin intersection already returned by groupBy.
    // The client otherwise needs three more copies of this same aggregation.
    const activeByOrigin: Record<OrderOrigin, number> = {
      INTERNAL: 0,
      PUBLIC_LINK: 0,
      IFOOD: 0,
      NINETYNINE_FOOD: 0,
    };
    const activeStatuses = new Set<OrderStatus>([
      OrderStatus.DRAFT,
      OrderStatus.SENT,
      OrderStatus.IN_PREPARATION,
      OrderStatus.PARTIALLY_READY,
      OrderStatus.READY,
    ]);
    let total = 0;
    let awaitingChannel = 0;
    for (const group of groups) {
      const count = group._count._all;
      total += count;
      byStatus[group.status] = (byStatus[group.status] ?? 0) + count;
      byOrigin[group.origin] = (byOrigin[group.origin] ?? 0) + count;
      if (activeStatuses.has(group.status)) {
        activeByOrigin[group.origin] += count;
      }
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
      activeByOrigin,
      awaitingChannel,
      lateCount,
    };
  }

  async findBySession(user: JwtPayload, tableSessionId: string) {
    const branchId = this.getBranchId(user);

    await this.ensureSessionOpen(user.tenantId, branchId, tableSessionId);

    const orders = await this.prisma.order.findMany({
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
          omit: ORDER_ITEM_OMIT,
          include: {
            // Os passos so para ordenar as opcoes; saem da resposta.
            product: {
              omit: ORDER_PRODUCT_OMIT,
              include: MENU_ORDER_PRODUCT_INCLUDE,
            },
            modifiers: {
              include: {
                modifier: true,
              },
            },
            kitchenTicketItems: {
              include: {
                kitchenTicket: {
                  omit: KITCHEN_TICKET_READ_OMIT,
                  include: {
                    kitchenStation: { omit: KITCHEN_STATION_OMIT },
                  },
                },
              },
            },
          },
        },
        // A mesa le o relogio da comanda (nulo: a mesa nasce fora dele, D6)
        // e nunca o autor nem a memoria do +5 (`order-read-omit.ts`).
        kitchenTickets: {
          omit: KITCHEN_TICKET_READ_OMIT,
          include: {
            kitchenStation: { omit: KITCHEN_STATION_OMIT },
            items: true,
          },
        },
      },
    });
    // As opcoes na ordem do cardapio; o `modifier` inteiro ja era contrato.
    return orders.map((order) => orderItemsInMenuOrderKeepingModifier(order));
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
        brand: { select: { name: true } },
        // Sem o codigo da porta: so o cliente o tem (`delivery-door-code.ts`).
        delivery: DELIVERY_WITHOUT_DOOR_CODE,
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
          omit: ORDER_ITEM_OMIT,
          include: {
            // Os passos so para ordenar as opcoes; saem da resposta.
            product: {
              omit: ORDER_PRODUCT_OMIT,
              include: MENU_ORDER_PRODUCT_INCLUDE,
            },
            modifiers: {
              include: {
                modifier: true,
              },
            },
            kitchenTicketItems: {
              include: {
                kitchenTicket: {
                  omit: KITCHEN_TICKET_READ_OMIT,
                  include: {
                    kitchenStation: { omit: KITCHEN_STATION_OMIT },
                  },
                },
              },
            },
          },
        },
        // O relogio da comanda vai a tela; o autor do pronto sai como nome
        // (`withReadyByNames`), e a memoria do +5 fica so no servidor.
        kitchenTickets: {
          omit: KITCHEN_TICKET_AUTHOR_READ_OMIT,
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
    });

    if (!order) {
      throw new NotFoundException('Pedido não encontrado');
    }

    // As opcoes na ordem do cardapio (`order-item-modifiers-menu-order.ts`):
    // nos itens o `modifier` inteiro ja era contrato e fica; nas comandas a
    // posicao foi lida so para ordenar e sai.
    const ordered = orderDetailInMenuOrder(order);
    // O nome de quem deu o pronto e o aviso ao parceiro, como na lista; o
    // aviso le os ids do vinculo, entao vem antes do cancelamento de canal.
    const noticed = await this.withReadyNotice(
      user,
      branchId,
      await this.withReadyByNames(user, [ordered]),
    );
    const [annotated] = await this.withLinkPayment(
      user,
      branchId,
      await this.withChannelCancellation(user, branchId, noticed),
    );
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
        order: orderRealtimeRef(fullOrder),
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      order.tableSessionId,
      'order.updated',
      {
        order: orderRealtimeRef(fullOrder),
      },
    );

    return fullOrder;
  }

  /**
   * CRIA E ENVIA UM PEDIDO INTEIRO NA MESA ABERTA, NUMA TRANSACAO SO.
   *
   * Ver `SessionOrderInput` para o porque de nao reusar `create` + `addItem` +
   * `send`. O que este metodo faz e o que os tres fazem juntos, com as MESMAS
   * regras (produto ativo e disponivel, praca obrigatoria fora de servico,
   * complementos validados, estoque, conta aberta, portao comercial), e mais
   * uma coisa que nenhum deles oferece: `extend(tx, created)` roda na MESMA
   * transacao, depois de tudo materializado — e o que permite ao ticket do
   * link reivindicar o pedido no mesmo commit, como `DirectOrderService.create`
   * ja permite para retirada e entrega. Um `throw` dentro dele desfaz comanda,
   * linhas da conta e baixa de estoque juntos.
   *
   * OS COMPLEMENTOS SAO PRECIFICADOS POR `resolveModifiers`, e nao pelo
   * `validateModifierSelections` do PDV: e a MESMA funcao que montou o preco do
   * ticket publico (`PublicOrderService`) e que o `DirectOrderService` usa no
   * aceite de retirada/entrega. Ela conhece o `pricingMode` do grupo (D6: a
   * meia a meia cobra so o sabor mais caro), e o PDV nao — com duas regras o
   * total interno divergiria do que o cliente confirmou em todo pedido de mesa
   * com pizza meia a meia, e o aceite recusaria para sempre com "o total nao
   * bate". Uma regra so, nos tres caminhos.
   *
   * O PEDIDO ENTRA NA CONTA DA MESA. Diferente do canal sem mesa, aqui nao
   * nasce `Bill` nova: cada item vira `BillItem` da conta da sessao e o total e
   * recalculado por `recalculateBill`, como o `send` faz. O desconto (cupom do
   * link) soma em `Bill.discountCents` — o campo que a formula do total ja
   * subtrai, e nunca uma linha negativa (ver o comentario homologo em
   * `DirectOrderService`).
   *
   * As leituras e escritas de escopo repetem `tenantId` E `branchId` em cada
   * chamada porque as catracas (`check-tenant-query-scoping`) leem o argumento,
   * nao o metodo — e `updateMany` no lugar de `update` pela mesma razao: a
   * chave composta aninhada esconderia o escopo do gate.
   */
  async createSentForSession<T = undefined>(
    user: JwtPayload,
    input: SessionOrderInput,
    extend?: (
      tx: Prisma.TransactionClient,
      created: SessionOrderCreated,
    ) => Promise<T>,
  ) {
    const branchId = this.getBranchId(user);
    if (input.items.length === 0) {
      throw new BadRequestException('Pedido sem itens para enviar');
    }
    for (const requested of input.items) {
      if (!Number.isInteger(requested.quantity) || requested.quantity < 1) {
        throw new BadRequestException('Quantidade inválida no pedido');
      }
    }

    const session = await this.ensureSessionOpen(
      user.tenantId,
      branchId,
      input.tableSessionId,
    );
    await this.ensureOrderingAllowed(session, user.tenantId, branchId);
    if (!session.bill) {
      throw new ConflictException(
        'A conta da sessao nao existe. Atualize a mesa antes de aceitar o pedido.',
      );
    }
    const expectedBillId = session.bill.id;

    const productIds = [...new Set(input.items.map((item) => item.productId))];
    const products = await this.prisma.product.findMany({
      where: {
        id: { in: productIds },
        tenantId: user.tenantId,
        branchId,
        isActive: true,
      },
      include: {
        category: true,
        kitchenStation: true,
        recipe: {
          include: { items: { include: { ingredient: true } } },
        },
        modifierGroups: {
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          include: {
            modifierGroup: {
              include: {
                modifiers: { orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] },
              },
            },
          },
        },
      },
    });
    if (products.length !== productIds.length) {
      throw new BadRequestException(
        'Um ou mais produtos não existem ou não pertencem a esta filial.',
      );
    }
    const productById = new Map(
      products.map((product) => [product.id, product]),
    );
    const settings = await this.settingsService.ensureBranchSettings(
      user.tenantId,
      branchId,
    );
    // Sem praca propria o item vai para a padrao da filial, e a consulta so
    // acontece quando alguem precisa dela.
    const defaultStation = products.some(needsDefaultStation)
      ? await findDefaultStation(this.prisma, {
          tenantId: user.tenantId,
          branchId,
        })
      : null;

    // Resolucao por LINHA, e nao por produto: o mesmo hamburguer pode aparecer
    // duas vezes com pontos diferentes, e cada linha carrega o seu preco.
    const resolved = input.items.map((requested) => {
      const product = productById.get(requested.productId)!;
      if (!product.isAvailable) {
        throw new BadRequestException(`Produto indisponível: ${product.name}.`);
      }
      if (product.category && !product.category.isActive) {
        throw new BadRequestException(`Categoria inativa: ${product.name}.`);
      }
      const stationBlocker = productStationBlocker(
        product,
        false,
        defaultStation,
      );
      if (stationBlocker === 'station_inactive') {
        throw new BadRequestException(`Praça inativa para ${product.name}.`);
      }
      if (stationBlocker === 'station_required') {
        throw new BadRequestException(NO_ACTIVE_STATION_MESSAGE);
      }
      this.assertRecipeStockAvailable(
        settings.blockSaleWithoutStock,
        product,
        requested.quantity,
      );
      // A MESMA regra de preco do ticket publico e do `DirectOrderService`
      // (ver o cabecalho do metodo): o `pricingMode` do grupo vem da propria
      // linha do banco, e o retrato dos complementos ja sai com o preco cobrado
      // (o sabor mais barato da meia a meia a zero), que e o que a conta da
      // mesa e a comanda gravam.
      const resolution = resolveModifiers({
        productName: product.name,
        builderKind: product.builderKind,
        groups: product.modifierGroups.map(
          ({ modifierGroup }) => modifierGroup,
        ),
        options: product.modifierGroups.flatMap(({ modifierGroup }) =>
          modifierGroup.modifiers.map((modifier) => ({
            id: modifier.id,
            modifierGroupId: modifierGroup.id,
            name: modifier.name,
            priceCents: modifier.priceCents,
            priceMultiplierBps: modifier.priceMultiplierBps,
            isActive: modifier.isActive,
          })),
        ),
        selections: (requested.modifiers ?? []).map((modifier) => ({
          modifierId: modifier.modifierId,
          quantity: modifier.quantity,
        })),
      });
      if (!resolution.ok) throw new BadRequestException(resolution.error);
      const unitPriceCents = product.priceCents + resolution.extraCents;
      return {
        product,
        requested,
        // Na ordem do cardapio, e nao na da requisicao (a Comanda viva manda
        // as escolhas ordenadas por id): e a ordem do rotulo da conta.
        modifiers: resolvedModifiersInMenuOrder(
          resolution.modifiers,
          product.modifierGroups,
        ),
        unitPriceCents,
        stationId: itemStationId(product, defaultStation),
      };
    });

    const subtotalCents = resolved.reduce(
      (total, line) => total + line.unitPriceCents * line.requested.quantity,
      0,
    );
    const discountCents = Math.max(0, input.discountCents ?? 0);
    const totalCents = Math.max(0, subtotalCents - discountCents);
    const hasProduction = resolved.some((line) => Boolean(line.stationId));

    const outcome = await this.prisma.$transaction(async (tx) => {
      // O portao comercial PRIMEIRO, com o mesmo `tx` da escrita — como em
      // `create`: uma suspensao gravada entre a leitura e o INSERT nao pode
      // deixar passar o pedido que esta transacao ja deveria recusar.
      await this.posCoreGate.assertCanStartWithin(
        tx,
        user.tenantId,
        'ORDER_OPEN',
      );
      const lockedBill = await lockBillForUpdate(
        tx,
        user.tenantId,
        branchId,
        expectedBillId,
      );
      if (!lockedBill) {
        throw new ConflictException(
          'A conta mudou. Atualize a mesa antes de aceitar o pedido.',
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
          'A mesa mudou. Atualize o salão antes de aceitar o pedido.',
        );
      }

      // Re-leitura DEPOIS da trava: as checagens antes da transacao dao a
      // resposta rapida; estas sao as que valem sob concorrencia.
      const currentSession = await tx.tableSession.findFirst({
        where: {
          id: input.tableSessionId,
          tenantId: user.tenantId,
          branchId,
        },
        include: { table: true, bill: true },
      });
      if (
        !currentSession ||
        currentSession.status !== TableSessionStatus.OPEN ||
        currentSession.tableId !== session.tableId ||
        currentSession.table.currentSessionId !== input.tableSessionId ||
        currentSession.bill?.id !== expectedBillId
      ) {
        throw new ConflictException(
          'O atendimento mudou. Atualize a mesa antes de aceitar o pedido.',
        );
      }
      await this.ensureOrderingAllowed(currentSession, user.tenantId, branchId);

      const sentAt = new Date();
      const order = await tx.order.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: input.tableSessionId,
          channel: OrderChannel.DINE_IN,
          origin: input.origin ?? OrderOrigin.INTERNAL,
          originRef: input.originRef ?? null,
          customerName: input.customerName?.trim() || null,
          customerPhone: input.customerPhone?.trim() || null,
          fulfillmentNote: input.fulfillmentNote?.trim() || null,
          subtotalCents,
          totalCents,
          status: hasProduction
            ? OrderStatus.IN_PREPARATION
            : OrderStatus.DELIVERED,
          createdBy: user.sub,
          sentAt,
        },
      });
      // `M` de mesa, ao lado do `R` de retirada e do `D` de entrega que o canal
      // sem mesa ja usa: a comanda impressa e o KDS mostram de onde veio.
      const code = `#M-${order.id.slice(0, 6).toUpperCase()}`;
      await tx.order.updateMany({
        where: { tenantId: user.tenantId, branchId, id: order.id },
        data: { code },
      });

      const lines: SessionOrderCreated['lines'] = [];
      const byStation = new Map<string, string[]>();
      const immediateItemIds: string[] = [];
      for (const line of resolved) {
        const hasStation = Boolean(line.stationId);
        const item = await tx.orderItem.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            orderId: order.id,
            productId: line.product.id,
            kitchenStationId: line.stationId,
            quantity: line.requested.quantity,
            unitPriceCents: line.unitPriceCents,
            notes: line.requested.notes?.trim() || null,
            status: hasStation
              ? OrderItemStatus.IN_PREPARATION
              : OrderItemStatus.DELIVERED,
            sentAt,
            startedAt: hasStation ? sentAt : null,
            deliveredAt: hasStation ? null : sentAt,
          },
        });
        if (line.modifiers.length > 0) {
          await tx.orderItemModifier.createMany({
            data: line.modifiers.map((modifier) => ({
              tenantId: user.tenantId,
              branchId,
              orderItemId: item.id,
              modifierId: modifier.modifierId,
              groupNameSnapshot: modifier.groupName,
              nameSnapshot: modifier.name,
              priceCents: modifier.priceCents,
              quantity: modifier.quantity,
            })),
          });
        }
        // A linha da CONTA DA MESA, como o `send` cria para cada item enviado.
        await this.createBillItemFromOrderItem(
          tx,
          user.tenantId,
          branchId,
          expectedBillId,
          {
            id: item.id,
            product: { name: line.product.name },
            quantity: line.requested.quantity,
            unitPriceCents: line.unitPriceCents,
            modifiers: line.modifiers.map((modifier) => ({
              nameSnapshot: modifier.name,
              priceCents: modifier.priceCents,
              quantity: modifier.quantity,
            })),
          },
        );
        if (hasStation) {
          const stationId = line.stationId as string;
          const stationItems = byStation.get(stationId) ?? [];
          stationItems.push(item.id);
          byStation.set(stationId, stationItems);
        } else {
          immediateItemIds.push(item.id);
        }
        lines.push({
          orderItemId: item.id,
          productId: line.product.id,
          name: line.product.name,
          quantity: line.requested.quantity,
          unitPriceCents: line.unitPriceCents,
          kitchenStationId: line.stationId,
        });
      }

      for (const [kitchenStationId, orderItemIds] of byStation) {
        // D6 (pronto pelo tempo, 15/11/2026): a comanda da MESA nasce FORA do
        // relogio, sem `readyDueAt`/`readyDeadlineAt`, de proposito. Mesa nao
        // tem prazo de loja nem parceiro esperando o pronto: o salao segue o
        // anel do KDS e o "Pedido atrasado apos" da filial, como antes
        // (`kitchen/ready-clock.ts`, regra 1 de `planReadyClock`).
        const ticket = await tx.kitchenTicket.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            orderId: order.id,
            kitchenStationId,
            status: KitchenTicketStatus.IN_PREPARATION,
            startedAt: sentAt,
            priority: 0,
          },
        });
        await tx.kitchenTicketItem.createMany({
          data: orderItemIds.map((orderItemId) => ({
            kitchenTicketId: ticket.id,
            orderItemId,
          })),
        });
      }

      if (discountCents > 0) {
        await tx.bill.updateMany({
          where: { tenantId: user.tenantId, branchId, id: expectedBillId },
          data: { discountCents: { increment: discountCents } },
        });
      }

      await this.stockService.consumeOrderItemsAtTiming(
        tx,
        user,
        lines.map((line) => line.orderItemId),
        'ON_ORDER_SENT',
      );
      // Servico sem praca nasce entregue: atravessa pronto e entregue no mesmo
      // instante, e a baixa (idempotente) escolhe o evento que a filial marcou.
      if (immediateItemIds.length > 0) {
        await this.stockService.consumeOrderItemsAtTiming(
          tx,
          user,
          immediateItemIds,
          'ON_ITEM_READY',
        );
        await this.stockService.consumeOrderItemsAtTiming(
          tx,
          user,
          immediateItemIds,
          'ON_ITEM_DELIVERED',
        );
      }

      const totals = await this.recalculateBill(
        tx,
        expectedBillId,
        user.tenantId,
        branchId,
      );

      if (hasProduction) {
        await tx.restaurantTable.updateMany({
          where: { tenantId: user.tenantId, branchId, id: session.tableId },
          data: { status: TableStatus.ORDER_IN_PROGRESS },
        });
        await tx.tableStatusHistory.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            tableId: session.tableId,
            fromStatus: currentSession.table.status,
            toStatus: TableStatus.ORDER_IN_PROGRESS,
            reason: 'Pedido do link aceito na mesa',
            createdBy: user.sub,
          },
        });
      }

      await tx.tableSessionEvent.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: input.tableSessionId,
          type: 'order.sent',
          message: hasProduction
            ? 'Pedido do link enviado para cozinha/bar'
            : 'Pedido do link registrado na conta',
          createdBy: user.sub,
          metadata: this.toJson({
            orderId: order.id,
            origin: input.origin ?? OrderOrigin.INTERNAL,
            itemsCount: lines.length,
            billTotals: totals,
          }),
        },
      });

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Order',
        aggregateId: order.id,
        correlationId: input.tableSessionId,
        eventType: 'order.created',
        payload: this.toJson({
          orderId: order.id,
          tableSessionId: input.tableSessionId,
          channel: OrderChannel.DINE_IN,
          origin: input.origin ?? OrderOrigin.INTERNAL,
          status: OrderStatus.DRAFT,
        }),
        metadata: this.toJson({ source: 'OrdersService.createSentForSession' }),
        createdBy: user.sub,
      });
      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Order',
        aggregateId: order.id,
        correlationId: input.tableSessionId,
        eventType: 'order.sent',
        payload: this.toJson({
          orderId: order.id,
          tableSessionId: input.tableSessionId,
          billId: expectedBillId,
          status: hasProduction
            ? OrderStatus.IN_PREPARATION
            : OrderStatus.DELIVERED,
          itemsCount: lines.length,
          hasProductionItems: hasProduction,
          totals,
          items: lines.map((line) => ({
            orderItemId: line.orderItemId,
            productId: line.productId,
            status: line.kitchenStationId
              ? OrderItemStatus.IN_PREPARATION
              : OrderItemStatus.DELIVERED,
          })),
        }),
        metadata: this.toJson({
          source: 'OrdersService.createSentForSession',
          tableSessionId: input.tableSessionId,
        }),
        createdBy: user.sub,
      });

      const created: SessionOrderCreated = {
        orderId: order.id,
        billId: expectedBillId,
        tableSessionId: input.tableSessionId,
        tableId: session.tableId,
        code,
        subtotalCents,
        totalCents,
        lines,
      };
      // A ultima fase da transacao: quem chamou reivindica o que foi criado, e
      // um `throw` aqui reverte tudo o que este metodo escreveu.
      const extension = extend ? await extend(tx, created) : undefined;
      return { created, extension };
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'order.created',
      entity: 'Order',
      entityId: outcome.created.orderId,
      after: this.toJson({
        ...outcome.created,
        channel: OrderChannel.DINE_IN,
        origin: input.origin ?? OrderOrigin.INTERNAL,
      }),
      metadata: this.toJson({
        source: 'OrdersService.createSentForSession',
        itemsCount: outcome.created.lines.length,
      }),
    });

    // Os MESMOS avisos do `send`, depois do commit: fila da cozinha e do bar,
    // a mesa, a sessao e a conta. Sem eles o KDS so veria a comanda no proximo
    // refresh, e o salao continuaria mostrando a mesa "ocupada" sem pedido.
    const fullOrder = await this.findOne(user, outcome.created.orderId);
    const stationTypes = new Set(
      fullOrder.kitchenTickets.map((ticket) => ticket.kitchenStation.type),
    );
    this.realtimeService.emitToBranch(user.tenantId, branchId, 'order.sent', {
      order: orderRealtimeRef(fullOrder),
    });
    if ([...stationTypes].some((type) => type !== StationType.BAR)) {
      this.realtimeService.emitToKitchen(
        user.tenantId,
        branchId,
        'kitchen.queue_updated',
        { order: orderRealtimeRef(fullOrder) },
      );
    }
    if (stationTypes.has(StationType.BAR)) {
      this.realtimeService.emitToBar(
        user.tenantId,
        branchId,
        'bar.queue_updated',
        { order: orderRealtimeRef(fullOrder) },
      );
    }
    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      input.tableSessionId,
      'order.updated',
      { order: orderRealtimeRef(fullOrder) },
    );
    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'table_session.updated',
      { tableSessionId: input.tableSessionId, orderId: fullOrder.id },
    );
    if (fullOrder.session) {
      this.realtimeService.emitToBranch(
        user.tenantId,
        branchId,
        'table.updated',
        {
          table: fullOrder.session.table,
        },
      );
      this.realtimeService.emitToBranch(
        user.tenantId,
        branchId,
        'bill.updated',
        {
          bill: billRealtimeRef(fullOrder.session.bill),
        },
      );
    }

    return {
      order: fullOrder,
      created: outcome.created,
      extension: outcome.extension as T,
    };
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

    // Sem praca propria o item vai para a padrao da filial, e o rascunho ja
    // nasce com ela: o envio monta a comanda a partir do item.
    const defaultStation = needsDefaultStation(product)
      ? await findDefaultStation(this.prisma, {
          tenantId: user.tenantId,
          branchId,
        })
      : null;
    const stationBlocker = productStationBlocker(
      product,
      false,
      defaultStation,
    );
    if (stationBlocker === 'station_inactive') {
      throw new BadRequestException('A estação deste produto está inativa');
    }
    if (stationBlocker === 'station_required') {
      throw new BadRequestException(NO_ACTIVE_STATION_MESSAGE);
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
      product.builderKind,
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
          kitchenStationId: itemStationId(product, defaultStation),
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
        order: orderRealtimeRef(fullOrder),
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      fullOrder.tableSessionId,
      'order.updated',
      {
        order: orderRealtimeRef(fullOrder),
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
        order: orderRealtimeRef(fullOrder),
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      fullOrder.tableSessionId,
      'order.updated',
      {
        order: orderRealtimeRef(fullOrder),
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
        order: orderRealtimeRef(fullOrder),
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      fullOrder.tableSessionId,
      'order.updated',
      {
        order: orderRealtimeRef(fullOrder),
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
            kitchenStation: { select: { isActive: true } },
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

    // A resposta rapida; a que vale sob concorrencia e a re-leitura la dentro.
    this.assertDraftStationsCanSend(
      order.items,
      order.items.some((item) => this.draftItemNeedsDefaultStation(item))
        ? await findDefaultStation(this.prisma, {
            tenantId: user.tenantId,
            branchId,
          })
        : null,
    );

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
              // Os passos e as posicoes das opcoes: o rotulo da linha da
              // conta sai na ordem do cardapio (`createBillItemFromOrderItem`).
              product: { include: MENU_ORDER_PRODUCT_INCLUDE },
              modifiers: MENU_ORDER_MODIFIERS,
              kitchenStation: { select: { isActive: true } },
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
      /*
       * O ITEM SEM PRACA, com a padrao lida sob a trava.
       *
       * O `addItem` ja grava a padrao; quem chega nulo aqui e rascunho antigo, ou
       * item cuja praca foi apagada (`onDelete: SetNull`). A mesma regra de
       * sempre: vai para a padrao, e so recusa sem nenhuma praca ativa.
       */
      const sendDefaultStation = currentOrder.items.some((item) =>
        this.draftItemNeedsDefaultStation(item),
      )
        ? await findDefaultStation(tx, { tenantId: user.tenantId, branchId })
        : null;
      this.assertDraftStationsCanSend(currentOrder.items, sendDefaultStation);
      const routedItems = currentOrder.items.map((item) => ({
        ...item,
        kitchenStationId: itemStationId(
          {
            type: item.product.type,
            kitchenStationId: item.kitchenStationId,
          },
          sendDefaultStation,
        ),
      }));

      sentItemsCount = routedItems.length;
      const currentBillId = currentBill.id;
      const groupedByStation = new Map<string, typeof routedItems>();
      const serviceItems = routedItems.filter(
        (item) =>
          !item.kitchenStationId && item.product.type === ProductType.SERVICE,
      );

      for (const item of routedItems) {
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
        //
        // D6 (pronto pelo tempo, 15/11/2026): e so isso. A comanda da MESA
        // nasce FORA do relogio do pronto, sem `readyDueAt`/`readyDeadlineAt`,
        // de proposito: mesa nao tem prazo de loja nem parceiro esperando (ver
        // `createSentForSession` e `kitchen/ready-clock.ts`, regra 1).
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
              kitchenStationId: stationId,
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

      // Servicos sem praca nascem entregues: tambem atravessam pronto e
      // entregue. O timing congelado seleciona a baixa, que e idempotente.
      const serviceItemIds = serviceItems.map((item) => item.id);
      if (serviceItemIds.length > 0) {
        await this.stockService.consumeOrderItemsAtTiming(
          tx,
          user,
          serviceItemIds,
          'ON_ITEM_READY',
        );
        await this.stockService.consumeOrderItemsAtTiming(
          tx,
          user,
          serviceItemIds,
          'ON_ITEM_DELIVERED',
        );
      }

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
          // The note belongs to the order sent to production as well as its
          // audit event; otherwise the printer silently loses it.
          ...(dto.note !== undefined
            ? { fulfillmentNote: dto.note.trim() || null }
            : {}),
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
      const sentItems = routedItems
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
      order: orderRealtimeRef(fullOrder),
    });

    if (hasKitchenItems) {
      this.realtimeService.emitToKitchen(
        user.tenantId,
        branchId,
        'kitchen.queue_updated',
        {
          order: orderRealtimeRef(fullOrder),
        },
      );
    }

    if (hasBarItems) {
      this.realtimeService.emitToBar(
        user.tenantId,
        branchId,
        'bar.queue_updated',
        {
          order: orderRealtimeRef(fullOrder),
        },
      );
    }

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      fullOrder.tableSessionId,
      'order.updated',
      {
        order: orderRealtimeRef(fullOrder),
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
      bill: billRealtimeRef(fullOrder.session.bill),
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
    const include = {
      items: true,
      session: { include: { table: true, bill: true } },
      bill: { select: { id: true, status: true, paidCents: true } },
      channelLink: { select: { id: true } },
    } satisfies Prisma.OrderInclude;
    const snapshot = await this.prisma.order.findFirst({
      where: { id, tenantId: user.tenantId, branchId },
      include,
    });
    if (!snapshot) {
      throw new NotFoundException('Pedido não encontrado');
    }
    if (snapshot.status === OrderStatus.CANCELLED) {
      throw new BadRequestException('Pedido já cancelado');
    }

    const settings = await this.settingsService.ensureBranchSettings(
      user.tenantId,
      branchId,
    );
    if (settings.requireCancelReason && !dto.reason?.trim()) {
      throw new BadRequestException('Informe o motivo do cancelamento.');
    }

    const assertCancelable = (order: NonNullable<typeof snapshot>) => {
      if (order.status === OrderStatus.CANCELLED) {
        throw new BadRequestException('Pedido já cancelado');
      }
      // O vinculo exige cancelamento pelo parceiro. O CAN tem seu proprio
      // caminho transacional; esta operacao nao pode cancela-lo so localmente.
      if (isChannelOrderOrigin(order.origin) && order.channelLink) {
        const partner = channelOriginLabel(order.origin);
        throw new ConflictException({
          code: 'CHANNEL_ORDER_USE_PARTNER_CANCELLATION',
          message:
            `Pedido do ${partner}: cancele pelo ${partner}, com um motivo do catálogo do ` +
            'parceiro, para o cancelamento chegar ao cliente.',
        });
      }
      if (order.status !== OrderStatus.DRAFT) {
        if (!settings.allowCancelSentOrderBeforePreparation) {
          throw new BadRequestException({
            statusCode: 400,
            code: 'ORDER_DRAFT_ONLY',
            message:
              'Somente pedidos em rascunho podem ser cancelados por aqui.',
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
    };
    assertCancelable(snapshot);

    // Mesa usa a conta da sessao; balcao/delivery usam a conta direta.
    // Este snapshot serve apenas para localizar os locks, nunca para decidir
    // quais itens cancelar ou se o pedido ja foi enviado.
    const expectedBillId =
      snapshot.session?.bill?.id ?? snapshot.bill?.id ?? null;
    const expectedTableId = snapshot.session?.tableId ?? null;
    const {
      order: cancelled,
      delivery: cancelledDelivery,
      before,
    } = await this.prisma.$transaction(async (tx) => {
      // Mesma hierarquia de send/addItem/merge: Bill -> Table -> Order.
      // Nenhum item ou ingrediente e alterado antes de reler sob os locks.
      if (expectedBillId) {
        const lockedBill = await lockBillForUpdate(
          tx,
          user.tenantId,
          branchId,
          expectedBillId,
        );
        if (!lockedBill) {
          throw new ConflictException('A conta mudou. Atualize o pedido.');
        }
      }
      if (expectedTableId) {
        const lockedTable = await lockRestaurantTableForUpdate(
          tx,
          user.tenantId,
          branchId,
          expectedTableId,
        );
        if (!lockedTable) {
          throw new ConflictException('A mesa mudou. Atualize o pedido.');
        }
      }
      const lockedOrders = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT "id" FROM "Order"
            WHERE "id" = ${id}
              AND "tenantId" = ${user.tenantId}
              AND "branchId" = ${branchId}
            FOR UPDATE`,
      );
      const order = await tx.order.findFirst({
        where: { id, tenantId: user.tenantId, branchId },
        include,
      });
      if (order?.status === OrderStatus.CANCELLED) {
        throw new BadRequestException('Pedido já cancelado');
      }
      if (
        lockedOrders.length !== 1 ||
        !order ||
        order.status !== snapshot.status ||
        order.tableSessionId !== snapshot.tableSessionId ||
        (order.session?.tableId ?? null) !== expectedTableId ||
        (order.session?.bill?.id ?? null) !==
          (snapshot.session?.bill?.id ?? null) ||
        (order.bill?.id ?? null) !== (snapshot.bill?.id ?? null) ||
        (order.session &&
          (order.session.status !== TableSessionStatus.OPEN ||
            order.session.table.currentSessionId !== order.tableSessionId))
      ) {
        throw new ConflictException({
          code: 'ORDER_CHANGED',
          message: 'O pedido ou atendimento mudou. Atualize antes de cancelar.',
        });
      }
      assertCancelable(order);
      const isDraft = order.status === OrderStatus.DRAFT;
      const itemIds = order.items.map((item) => item.id);
      const sessionBillId = order.session?.bill?.id ?? null;
      const directBill = order.bill;
      const billId = sessionBillId ?? directBill?.id ?? null;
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
          // Cancelar pedido da mesa TIRA itens: a rede do desconto vale aqui.
          await this.recalculateBill(
            tx,
            sessionBillId,
            user.tenantId,
            branchId,
            { itemsRemoved: true },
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

      // O CAS reforca o estado elegivel relido sob o lock. Um cancelamento
      // nao pode reivindicar um pedido que avancou para outro status.
      const claimed = await tx.order.updateMany({
        where: {
          id: order.id,
          tenantId: user.tenantId,
          branchId,
          status: order.status,
          tableSessionId: order.tableSessionId,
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

      return { order: updatedOrder, delivery, before: order };
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'order.cancelled',
      entity: 'Order',
      entityId: before.id,
      before: this.toJson(before),
      after: this.toJson(cancelled),
      metadata: this.toJson({
        reason: dto.reason,
      }),
    });

    const fullOrder = await this.findOne(user, before.id);

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'order.cancelled',
      {
        order: orderRealtimeRef(fullOrder),
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      before.tableSessionId,
      'order.updated',
      {
        order: orderRealtimeRef(fullOrder),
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

  /**
   * O `where` do recorte `view` (ver `order-queue-view.ts`). Custa no maximo
   * quatro consultas fixas, qualquer que seja o tamanho da pagina: duas ao
   * diario (os cancelamentos com problema) e ate duas para o cancelamento
   * pedido pelo cliente (os vinculos do periodo e as decisoes em lote).
   */
  private async queueViewWhere(
    user: JwtPayload,
    branchId: string,
    view: OrderQueueView,
    from: string | undefined,
    now: Date,
  ): Promise<Prisma.OrderWhereInput> {
    // O recorte so existe DENTRO de um periodo: o painel sempre manda `from`
    // (hoje, 24 h ou 7 dias), e sem ele as consultas auxiliares leriam o
    // diario e os vinculos da filial desde sempre.
    if (!from) {
      throw new BadRequestException({
        code: 'ORDER_VIEW_REQUIRES_FROM',
        message: 'O recorte view exige o inicio do periodo (from).',
      });
    }
    const scope = { tenantId: user.tenantId, branchId };
    const since = new Date(from);
    const problemTargets = await loadCancellationProblemTargets(
      this.prisma,
      scope,
      since,
    );
    // O cliente pedindo cancelamento leva o pedido para `open` em qualquer
    // status, como no painel: ate duas consultas a mais, fixas.
    const consumerPendingOrderIds =
      await loadPendingConsumerCancellationOrderIds(
        this.prisma,
        scope,
        since,
        now,
      );
    return orderQueueViewWhere({
      view,
      scope,
      now,
      problemTargets,
      consumerPendingOrderIds,
    });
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
      ...orderOriginWhere(query),
      ...(query.brandId
        ? { brandId: query.brandId === 'none' ? null : query.brandId }
        : {}),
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
      brand: { select: { name: true } },
      // Sem o codigo da porta: so o cliente o tem (`delivery-door-code.ts`).
      delivery: DELIVERY_WITHOUT_DOOR_CODE,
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
          table: { omit: ORDER_LIST_TABLE_OMIT },
          bill: true,
        },
      },
      // As opcoes saem na ordem do cardapio: os passos do produto e o grupo e
      // a posicao de cada opcao entram SO para ordenar e saem da resposta
      // (`order-item-modifiers-menu-order.ts`), que fica do tamanho de antes.
      items: {
        omit: ORDER_ITEM_OMIT,
        include: {
          product: {
            omit: ORDER_LIST_PRODUCT_OMIT,
            include: MENU_ORDER_PRODUCT_INCLUDE,
          },
          modifiers: MENU_ORDER_MODIFIERS,
        },
      },
      // O relogio da comanda (`readyDueAt`, `readyDeadlineAt`, `readyHow`) vai
      // ao cartao; `readyById` e lido so para virar `readyByName`
      // (`withReadyByNames`), e a memoria do +5 nao sai do servidor.
      kitchenTickets: {
        omit: KITCHEN_TICKET_AUTHOR_READ_OMIT,
        include: {
          kitchenStation: { omit: KITCHEN_STATION_OMIT },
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
        builderRole?: string;
        pricingMode?: string;
        modifiers: Array<{
          id: string;
          name: string;
          priceCents: number;
          priceMultiplierBps?: number;
          isActive: boolean;
        }>;
      };
    }>,
    requested: Array<{
      modifierId: string;
      quantity?: number;
    }>,
    builderKind?: string,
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

    // 07/11/2026: grupo `MAX_OF_SELECTED` fora do montador explicito tambem
    // cobra so o mais caro — sem esta condicao a mesa somava os sabores de
    // qualquer meia a meia que nao fosse `HALF_AND_HALF` com papeis.
    if (
      activeGroups.some((group) => group.pricingMode === 'MAX_OF_SELECTED') ||
      (builderKind === 'HALF_AND_HALF' &&
        activeGroups.some(
          (group) => group.builderRole && group.builderRole !== 'STANDARD',
        ))
    ) {
      const resolution = resolveModifiers({
        productName: '',
        builderKind,
        groups: activeGroups,
        options: activeGroups.flatMap((group) =>
          group.modifiers.map((modifier) => ({
            ...modifier,
            modifierGroupId: group.id,
          })),
        ),
        selections: requested.map((item) => ({
          ...item,
          quantity: item.quantity ?? 1,
        })),
      });
      if (!resolution.ok) throw new BadRequestException(resolution.error);
      const prices = new Map(
        resolution.modifiers.map((modifier) => [
          modifier.modifierId,
          modifier.priceCents,
        ]),
      );
      return selections.map((selection) => ({
        ...selection,
        modifier: {
          ...selection.modifier,
          priceCents: prices.get(selection.modifier.id)!,
        },
      }));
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
      product: { name: string; modifierGroups?: MenuGroupPosition[] };
      quantity: number;
      unitPriceCents: number;
      modifiers: Array<
        MenuOrderedModifier & {
          nameSnapshot: string;
          priceCents: number;
          quantity: number;
        }
      >;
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

    // O rotulo congelado na linha da conta leva as opcoes na ordem do
    // cardapio, como a comanda: e ele que a divisao da conta, o pagamento, o
    // checkout do garcom e a nota fiscal mostram. Sem as posicoes (quem ja
    // manda a lista em ordem), a ordem recebida fica (`modifier-menu-order.ts`).
    const modifiers = sortModifiersByMenu(
      item.modifiers,
      item.product.modifierGroups,
    );
    const modifierLabel =
      modifiers.length > 0
        ? ` (${modifiers.map((modifier) => modifier.nameSnapshot).join(', ')})`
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
    /**
     * `itemsRemoved`: o chamador acabou de TIRAR itens (cancelar pedido da
     * mesa). So entao o desconto que ja esta na conta e conferido contra os
     * itens que sobram; criar e enviar pedido (itens entrando) nunca recusa.
     */
    options: { itemsRemoved?: boolean } = {},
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
    // Item que SAIU nunca deixa o desconto maior que os itens que sobram
    // (`bill-discount-floor.ts`): cancelar item da mesa ou dar cortesia de item
    // com desconto alto comeria o servico e a taxa em silencio.
    if (options.itemsRemoved) {
      assertDiscountWithinItems(
        bill.discountCents,
        billItemsCents(bill),
        Number.POSITIVE_INFINITY,
      );
    }

    // A taxa de servico acompanha o subtotal enquanto a conta esta OPEN e so
    // TRAVA ao solicitar a conta — a mesma regra de `BillsService`. Sem isto
    // a taxa ficava congelada no valor da abertura (zero): garcom e caixa viam
    // o total sem servico durante todo o consumo e a conta "pulava" 10% no
    // pedido de pagamento.
    //
    // O servico DESTA conta (`PATCH /bills/:id/service`) vence o da casa: a
    // regra mora em `bill-service-fee.ts`, a mesma de `BillsService`. Antes
    // daqui o proximo item da mesa desfazia o "sem servico" do caixa.
    const housePercent = billNeedsHouseServicePercent(bill)
      ? (await this.settingsService.ensureBranchSettings(tenantId, branchId))
          .serviceFeePercent
      : null;
    const serviceFeeCents = billServiceFeeCents(
      bill,
      subtotalCents,
      housePercent,
    );

    const totalCents = Math.max(
      subtotalCents + serviceFeeCents - bill.discountCents,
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
        serviceFeeCents,
        totalCents,
        status,
      },
    });

    return {
      subtotalCents,
      serviceFeeCents,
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
