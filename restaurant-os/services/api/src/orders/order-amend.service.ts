import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BillStatus,
  DeliveryStatus,
  KitchenTicketStatus,
  OrderChannel,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  PaymentChargeRail,
  Prisma,
  StationType,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { lockBillForUpdate } from '../database/transaction-locks';
import { cancelDeliveryWithin } from '../delivery/cancel-delivery-within';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { releaseConsumedOrderItemsWithin } from '../inventory/release-order-items';
import { StockService } from '../inventory/stock.service';
import { RealtimeService } from '../realtime/realtime.service';
import { orderRealtimeRef } from '../realtime/realtime-refs';
import { DirectOrderService } from './direct-order.service';
import { amendedCouponDiscount } from './order-amend-coupon';
import {
  amendSignature,
  planOrderAmendment,
  type AmendItemStatus,
  type AmendPlan,
  type AmendTicketState,
} from './order-amend-plan';
import { OrdersService } from './orders.service';
import { assertDiscountWithinItems } from '../bills/bill-discount-floor';
import { channelOriginArticle, isChannelOrderOrigin } from './channel-origin';
import {
  inheritClock,
  type ReadyClockPlan,
  type TicketClock,
} from '../kitchen/ready-clock';
import {
  readyClockColumns,
  readyClockForNewTickets,
} from '../kitchen/ready-clock-context';
import {
  sortModifiersByMenu,
  type MenuGroupPosition,
} from './modifier-menu-order';
import {
  chosenModifiersInMenuOrder,
  MENU_ORDER_MODIFIERS,
  MENU_ORDER_PRODUCT_INCLUDE,
} from './order-item-modifiers-menu-order';

/**
 * EDITAR E CANCELAR O PEDIDO JA FEITO, PELA TELA DE PEDIDOS (06/11/2026).
 *
 * Vale para o pedido SEM MESA lancado no painel (balcao, retirada, entrega) e
 * para o do link publico pago na entrega. Fica de fora, cada um com a sua
 * frase: iFood (quem manda e o parceiro), mesa (o fluxo da mesa ja edita item
 * a item), pedido entregue ou cancelado, conta com pagamento ou cobranca viva,
 * entrega que ja saiu e link pago online.
 *
 * A decisao de que papel sai na cozinha e pura (`order-amend-plan.ts`). Aqui
 * mora a gravacao, numa transacao so, na hierarquia de travas de `send` e
 * `cancel`: conta -> pedido -> ingredientes.
 */

export type AmendOrderItemInput = {
  productId: string;
  quantity: number;
  modifiers?: Array<{ modifierId: string; quantity?: number }>;
};

export type AmendOrderInput = {
  items: AmendOrderItemInput[];
  reason?: string;
  /**
   * Os itens ATIVOS do pedido quando a tela abriu a edicao. Se outro operador
   * mexeu no pedido nesse meio tempo, a sacola desta tela esta velha: sem esta
   * conferencia, o acrescimo do outro viraria uma retirada desta.
   */
  baseItemIds?: string[];
};

export type AmendPaperKind =
  'ADDITION' | 'REPLACEMENT' | 'REMOVAL' | 'CANCELLATION';

export type AmendPreviewLine = {
  name: string;
  quantity: number;
  detail: string;
};

export type AmendPreviewPaper = {
  stationName: string;
  kind: AmendPaperKind;
  /** Na substituicao, a lista inteira nova da praca; nos outros, so a diferenca. */
  lines: AmendPreviewLine[];
};

export type AmendPreview = {
  unchanged: boolean;
  beforeCents: number;
  afterCents: number;
  papers: AmendPreviewPaper[];
  /** Itens sem praca (saem do balcao): entram ou saem sem papel. */
  counter: { added: AmendPreviewLine[]; removed: AmendPreviewLine[] };
};

const EDITABLE_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set([
  OrderStatus.SENT,
  OrderStatus.IN_PREPARATION,
  OrderStatus.PARTIALLY_READY,
  OrderStatus.READY,
]);
const EDITABLE_BILL_STATUSES: ReadonlySet<BillStatus> = new Set([
  BillStatus.OPEN,
  BillStatus.PAYMENT_REQUESTED,
]);
const EDITABLE_DELIVERY_STATUSES: ReadonlySet<DeliveryStatus> = new Set([
  DeliveryStatus.PENDING,
  DeliveryStatus.ASSIGNED,
]);
/**
 * CANCELAR O PEDIDO DEPOIS QUE A ENTREGA JA FOI CANCELADA (10/11/2026).
 *
 * A Central de Rotas cancela SO a corrida (`DeliveryService.cancelDelivery`):
 * o pedido segue em preparo, a conta segue aberta no caixa e a comanda segue
 * na praca. Ate aqui o cancelamento do pedido recusava justamente esse caso
 * ("A entrega deste pedido foi cancelada"), e nao sobrava caminho nenhum: o
 * pedido ficava preso para sempre, sem fechar nem cancelar. Corrida cancelada
 * nao tem mercadoria na rua nem dinheiro recebido — o que falta e exatamente
 * o que este cancelamento faz (aviso CANCELADA, conta cai, estoque volta), e
 * `cancelDeliveryWithin` ja trata a corrida cancelada como nada a fazer.
 * Editar continua recusando: nao ha corrida para levar a sacola nova.
 */
const CANCELLABLE_DELIVERY_STATUSES: ReadonlySet<DeliveryStatus> = new Set([
  ...EDITABLE_DELIVERY_STATUSES,
  DeliveryStatus.CANCELLED,
]);
const PREPAID_INTENTS = new Set(['PIX_ONLINE', 'CARD_ONLINE']);

/** A marca que fixa UM item por id no planejador (nunca casa outra linha). */
function pinnedSignature(itemId: string) {
  return `fixado:${itemId}`;
}

/**
 * QUEM CANCELA O PEDIDO POR OUTRA PORTA (12/11/2026, revisao do #523). O
 * "fechar sem receber" da conta de uma entrega cancelada perdoa a conta
 * INTEIRA: o pedido nao pode ficar vivo na fila e nos relatorios com a conta
 * cancelada. Ele passa por AQUI — aviso CANCELADA por praca, estoque do que
 * nao virou prato, conta e evento `order.cancelled` — em vez de um CAS avulso
 * na conta. `within` roda na transacao, sob conta -> pedido, depois das regras
 * do cancelamento e antes de qualquer escrita.
 */
export type OrderCancelOptions = {
  source?: string;
  within?: (
    tx: Prisma.TransactionClient,
    order: { id: string; billId: string | null },
  ) => Promise<void>;
  /**
   * O PEDIDO DO LINK PAGO ONLINE CUJO DINHEIRO JA VOLTOU (revisao do #523,
   * caso d). A entrega cancelada abre a devolucao do Pix; quando ela termina,
   * o pago da conta volta a zero, mas `paymentIntent` continua PIX_ONLINE e
   * `ORDER_EDIT_PREPAID` recusaria para sempre. So o "fechar sem receber"
   * liga isto, e so depois de provar no `within`, sob a trava da conta, que nao
   * ha pagamento, cobranca viva nem devolucao em curso. A rota HTTP de
   * cancelamento nao passa `options`: esta porta nao e alcancavel por ela.
   */
  prepaidMoneyResolved?: boolean;
};

type PreparedLine = {
  lineIndex: number;
  productId: string;
  name: string;
  quantity: number;
  stationId: string | null;
  unitPriceCents: number;
  modifiers: Array<{
    modifierId: string;
    groupName: string;
    name: string;
    priceCents: number;
    quantity: number;
  }>;
  signature: string;
  /**
   * De onde vieram os dados da linha:
   * - `catalog`: venda nova, validada por `prepareLines` (`validatedQuantity`);
   * - `stored`: a unidade que FICA quando a quantidade diminui. O plano tira o
   *   item inteiro e devolve o resto; o resto usa o item gravado (preco,
   *   escolhas, praca) e nao e venda nova;
   * - `kept`: a linha so mantem o que o pedido ja tem.
   */
  source: 'catalog' | 'stored' | 'kept';
  /** Quanto desta linha passou por `prepareLines` (so `catalog`). */
  validatedQuantity: number;
};
type PlanLine = Pick<
  PreparedLine,
  'lineIndex' | 'productId' | 'quantity' | 'signature' | 'stationId'
>;
/** O cupom do link com o valor da sacola nova (`order-amend-coupon.ts`). */
type CouponEdit = {
  ticketId: string;
  subtotalCents: number;
  previousCents: number;
  nextCents: number;
  /** A regra do cupom mudou depois do pedido: o desconto ficou congelado. */
  frozen: boolean;
};
const AMEND_REASON = 'Pedido alterado';
const ITEM_CANCEL_PERMISSION = 'order.item.cancel';

function orderInclude() {
  return {
    items: {
      include: {
        // Os passos do produto e o grupo e a posicao de cada opcao: a previa
        // descreve o papel, e o papel impresso sai com as opcoes na ordem do
        // cardapio (`modifier-menu-order.ts`). Ordenadas em `load`.
        product: { select: { name: true, ...MENU_ORDER_PRODUCT_INCLUDE } },
        modifiers: MENU_ORDER_MODIFIERS,
      },
    },
    kitchenTickets: {
      select: {
        id: true,
        kitchenStationId: true,
        status: true,
        kitchenStation: { select: { name: true, type: true } },
      },
    },
    bill: {
      select: {
        id: true,
        status: true,
        paidCents: true,
        discountCents: true,
        serviceFeeCents: true,
        totalCents: true,
      },
    },
    delivery: { select: { id: true, status: true } },
  } satisfies Prisma.OrderInclude;
}

type EditableOrder = Prisma.OrderGetPayload<{
  include: ReturnType<typeof orderInclude>;
}>;
type EditableItem = EditableOrder['items'][number];

/**
 * AS OPCOES NA ORDEM DO CARDAPIO (14/11/2026). Opcoes gravadas juntas, no
 * mesmo `createdAt`, voltam do banco na ordem do uuid: a 2a pizza antes da 1a
 * e a borda de uma no meio dos sabores da outra. Tudo o que le o pedido
 * carregado (a linha que fica, a que sai e a unidade devolvida na reducao)
 * passa a ve-las na ordem da comanda impressa. A assinatura
 * (`amendSignature`) ordena por conta propria e nao muda.
 */
function inMenuOrder(order: EditableOrder): EditableOrder {
  return {
    ...order,
    items: order.items.map((item) => ({
      ...item,
      modifiers: sortModifiersByMenu(
        item.modifiers,
        item.product.modifierGroups,
      ),
    })),
  };
}

function money(cents: number): string {
  return `R$ ${(cents / 100).toFixed(2).replace('.', ',')}`;
}

function itemDetail(item: {
  modifiers: Array<{ nameSnapshot: string; quantity: number }>;
}): string {
  return item.modifiers
    .map((modifier) =>
      modifier.quantity > 1
        ? `${modifier.quantity}x ${modifier.nameSnapshot}`
        : modifier.nameSnapshot,
    )
    .join(' · ');
}

@Injectable()
export class OrderAmendService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly directOrders: DirectOrderService,
    private readonly orders: OrdersService,
    private readonly stock: StockService,
    private readonly events: DomainEventsService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditLogService,
  ) {}

  // ---- leitura ----------------------------------------------------------

  async preview(
    user: JwtPayload,
    orderId: string,
    input: AmendOrderInput,
    permissions: readonly string[],
  ): Promise<AmendPreview> {
    const branchId = this.branchOf(user);
    const order = await this.load(this.prisma, user, branchId, orderId);
    await this.assertEditable(this.prisma, user, branchId, order);
    this.assertSameBase(order, input);
    const requested = await this.prepare(user, branchId, order, input);
    const plan = this.plan(order, requested);
    this.assertAdditionsValidated(order, plan, requested);
    this.assertMayRemove(plan, permissions);
    this.assertRemovable(order, plan);
    const coupon = plan.unchanged
      ? null
      : await this.couponAfterEdit(
          this.prisma,
          user,
          branchId,
          order,
          requested,
          plan,
        );
    const names = await this.stationNames(this.prisma, user, branchId, plan);
    return this.describe(order, requested, plan, names, coupon);
  }

  // ---- edicao -----------------------------------------------------------

  async amend(
    user: JwtPayload,
    orderId: string,
    input: AmendOrderInput,
    permissions: readonly string[],
  ) {
    const branchId = this.branchOf(user);
    const snapshot = await this.load(this.prisma, user, branchId, orderId);
    await this.assertEditable(this.prisma, user, branchId, snapshot);
    this.assertSameBase(snapshot, input);
    const requested = await this.prepare(user, branchId, snapshot, input);
    const reason = input.reason?.trim().slice(0, 200) || AMEND_REASON;

    const result = await this.prisma.$transaction(async (tx) => {
      const order = await this.lockAndReload(tx, user, branchId, snapshot);
      await this.assertEditable(tx, user, branchId, order);
      this.assertSameBase(order, input);
      const plan = this.plan(order, requested);
      this.assertAdditionsValidated(order, plan, requested);
      this.assertMayRemove(plan, permissions);
      this.assertRemovable(order, plan);
      if (plan.unchanged)
        return { plan, preview: null, changed: false, coupon: null };
      const coupon = await this.couponAfterEdit(
        tx,
        user,
        branchId,
        order,
        requested,
        plan,
      );
      const names = await this.stationNames(tx, user, branchId, plan);
      const preview = this.describe(order, requested, plan, names, coupon);
      const now = new Date();
      const removed = order.items.filter((item) =>
        plan.removedItemIds.includes(item.id),
      );

      // 1. O que saiu: item cancelado, estoque de volta, linha fora da conta.
      await this.retireItems(tx, user, branchId, order, removed, reason, now);

      // 2. O que entrou: itens, complementos e linhas da conta, como a venda.
      const added = await this.createItems(
        tx,
        user,
        branchId,
        order,
        requested,
        plan,
        now,
      );

      // 3. O papel de cada praca.
      await this.writeTickets(tx, user, branchId, order, plan, added, now);

      // 4. Estoque do que entrou, no mesmo momento da venda nova.
      if (added.length > 0) {
        await this.stock.consumeOrderItemsAtTiming(
          tx,
          user,
          added.map((item) => item.id),
          'ON_ORDER_SENT',
        );
        const immediate = added
          .filter((item) => !item.stationId)
          .map((item) => item.id);
        if (immediate.length > 0) {
          await this.stock.consumeOrderItemsAtTiming(
            tx,
            user,
            immediate,
            'ON_ITEM_READY',
          );
          await this.stock.consumeOrderItemsAtTiming(
            tx,
            user,
            immediate,
            'ON_ITEM_DELIVERED',
          );
        }
      }

      // 5. Conta, pedido, entrega e ticket do link com o total novo.
      const totals = await this.settle(tx, user, branchId, order, coupon);

      for (const item of removed) {
        await this.events.appendWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          aggregateType: 'Order',
          aggregateId: order.id,
          correlationId: order.id,
          eventType: 'order.item.cancelled',
          payload: this.json({ orderId: order.id, orderItemId: item.id }),
          metadata: this.json({ source: 'OrderAmendService.amend' }),
          createdBy: user.sub,
        });
      }
      for (const item of added) {
        await this.events.appendWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          aggregateType: 'Order',
          aggregateId: order.id,
          correlationId: order.id,
          eventType: 'order.item.added',
          payload: this.json({
            orderId: order.id,
            orderItemId: item.id,
            productId: item.productId,
            quantity: item.quantity,
            unitPrice: item.unitPriceCents,
            status: item.stationId
              ? OrderItemStatus.IN_PREPARATION
              : OrderItemStatus.DELIVERED,
          }),
          metadata: this.json({ source: 'OrderAmendService.amend' }),
          createdBy: user.sub,
        });
      }
      if (totals.status !== order.status) {
        await this.events.appendWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          aggregateType: 'Order',
          aggregateId: order.id,
          correlationId: order.id,
          eventType: 'order.status.changed',
          payload: this.json({
            orderId: order.id,
            fromStatus: order.status,
            status: totals.status,
          }),
          metadata: this.json({ source: 'OrderAmendService.amend' }),
          createdBy: user.sub,
        });
      }
      if (order.bill) {
        await this.events.appendWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          aggregateType: 'Bill',
          aggregateId: order.bill.id,
          correlationId: order.id,
          eventType: 'bill.payment_requested',
          payload: this.json({
            billId: order.bill.id,
            tableSessionId: null,
            orderId: order.id,
            channel: order.channel,
            status: order.bill.status,
            totalCents: totals.billTotalCents,
            paidCents: 0,
          }),
          metadata: this.json({ source: 'OrderAmendService.amend' }),
          createdBy: user.sub,
        });
      }
      return { plan, preview, changed: true, coupon };
    });

    if (result.changed && result.preview) {
      await this.audit.create({
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: 'order.amended',
        entity: 'Order',
        entityId: orderId,
        metadata: this.json({
          reason,
          beforeCents: result.preview.beforeCents,
          afterCents: result.preview.afterCents,
          papers: result.preview.papers.map((paper) => ({
            station: paper.stationName,
            kind: paper.kind,
            lines: paper.lines.length,
          })),
          removed: result.plan.removedItemIds.length,
          added: result.plan.additions.length,
          ...(result.coupon
            ? {
                couponDiscountCents: {
                  before: result.coupon.previousCents,
                  after: result.coupon.nextCents,
                  frozen: result.coupon.frozen,
                },
              }
            : {}),
        }),
      });
    }
    return this.broadcast(user, branchId, orderId, 'order.updated');
  }

  // ---- cancelamento do pedido enviado ------------------------------------

  /**
   * CANCELAR O PEDIDO DO PAINEL QUE JA FOI PARA A COZINHA.
   *
   * `OrdersService.cancel` so cancela antes do preparo, e o pedido sem mesa
   * nasce em preparo: na pratica o botao so existia no rascunho. Aqui cada praca
   * recebe o aviso CANCELADA (sai sozinho na impressora, como toda comanda
   * nova), a conta cai, a corrida cai e o estoque do que nao virou prato volta.
   */
  async cancel(
    user: JwtPayload,
    orderId: string,
    input: { reason: string },
    options: OrderCancelOptions = {},
  ) {
    const branchId = this.branchOf(user);
    const source = options.source ?? 'OrderAmendService.cancel';
    const reason = input.reason?.trim().slice(0, 200) ?? '';
    if (reason.length < 3)
      throw new BadRequestException('Informe o motivo do cancelamento.');
    const snapshot = await this.load(this.prisma, user, branchId, orderId);
    const rules = {
      skipPrepaid: options.prepaidMoneyResolved === true && !!options.within,
    };
    await this.assertEditable(
      this.prisma,
      user,
      branchId,
      snapshot,
      'cancel',
      rules,
    );

    const outcome = await this.prisma.$transaction(async (tx) => {
      const order = await this.lockAndReload(tx, user, branchId, snapshot);
      await this.assertEditable(tx, user, branchId, order, 'cancel', rules);
      const plan = this.plan(order, []);
      this.assertRemovable(order, plan);
      // As regras de quem chama (o "fechar sem receber" da conta), sob as
      // mesmas travas conta -> pedido e ANTES de qualquer escrita: a recusa
      // dele sai sem ter mexido em item, comanda, estoque ou conta.
      await options.within?.(tx, {
        id: order.id,
        billId: order.bill?.id ?? null,
      });
      const now = new Date();
      const removed = order.items.filter((item) =>
        plan.removedItemIds.includes(item.id),
      );
      await this.retireItems(tx, user, branchId, order, removed, reason, now, {
        keepBillLines: true,
      });
      await this.writeTickets(tx, user, branchId, order, plan, [], now);

      if (order.bill) {
        const cancelledBill = await tx.bill.updateMany({
          where: {
            id: order.bill.id,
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
        if (cancelledBill.count !== 1) throw this.billHasPayment();
      }

      const claimed = await tx.order.updateMany({
        where: {
          id: order.id,
          tenantId: user.tenantId,
          branchId,
          status: order.status,
        },
        data: {
          status: OrderStatus.CANCELLED,
          cancelledAt: now,
          cancelReason: reason,
        },
      });
      if (claimed.count !== 1)
        throw new ConflictException('O pedido mudou. Atualize a tela.');

      await this.events.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Order',
        aggregateId: order.id,
        correlationId: order.id,
        eventType: 'order.cancelled',
        payload: this.json({
          orderId: order.id,
          tableSessionId: null,
          status: OrderStatus.CANCELLED,
          reason,
          itemIds: removed.map((item) => item.id),
        }),
        metadata: this.json({ source }),
        createdBy: user.sub,
      });

      const delivery = await cancelDeliveryWithin(
        tx,
        { tenantId: user.tenantId, branchId, orderId: order.id },
        { reason, cancelledById: user.sub },
      );
      return { delivery, before: order };
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'order.cancelled',
      entity: 'Order',
      entityId: orderId,
      metadata: this.json({
        reason,
        source,
        status: outcome.before.status,
      }),
    });
    const order = await this.broadcast(
      user,
      branchId,
      orderId,
      'order.cancelled',
    );
    if (outcome.delivery) {
      this.realtime.emitToBranch(user.tenantId, branchId, 'delivery.updated', {
        deliveryOrderId: outcome.delivery.deliveryId,
        transition: 'cancel',
      });
    }
    return order;
  }

  /**
   * O PEDIDO PELA METADE DO "FECHAR SEM RECEBER" (revisao do #523, A). Um
   * item ja saiu ENTREGUE e outro ainda esta na praca: o pedido nao pode ser
   * cancelado (o item entregue nao volta), mas a cozinha tambem nao pode
   * seguir fazendo comida para uma entrega cancelada. Aqui saem SO os itens
   * ainda nao entregues, pela mesma retirada da alteracao do pedido: aviso
   * CANCELADA na praca, o insumo do que nao virou prato volta (o prato pronto
   * e desperdicio), eventos `order.item.cancelled` e o status refeito. Os
   * entregues ficam. As linhas da conta ficam (ela cai inteira logo depois,
   * pelo chamador). Roda na transacao de quem chama, que ja segura conta ->
   * pedido.
   */
  async retireUndeliveredWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    orderId: string,
    reason: string,
  ): Promise<{ deliveredItems: number; retiredItems: number }> {
    const branchId = this.branchOf(user);
    const order = await this.load(tx, user, branchId, orderId);
    const active = order.items.filter(
      (item) => item.status !== OrderItemStatus.CANCELLED,
    );
    const delivered = active.filter(
      (item) => item.status === OrderItemStatus.DELIVERED,
    );
    if (delivered.length === active.length) {
      return { deliveredItems: delivered.length, retiredItems: 0 };
    }
    /*
     * QUEM SAI E DECIDIDO POR ID E ESTADO, nao pelo planejador. Com duas
     * linhas iguais (mesmo produto, assinatura e quantidade), uma DELIVERED e
     * outra READY, o planejador poderia manter a pronta e retirar a entregue
     * — o empate dependia da ordem em que o banco devolve as linhas. Cada
     * entregue entra FIXADA pela propria id; o planejador so desenha o papel
     * de cada praca para o que sai.
     */
    const pinned = new Set(delivered.map((item) => item.id));
    const plan = this.plan(
      order,
      delivered.map((item, lineIndex) => ({
        lineIndex,
        productId: item.productId,
        quantity: item.quantity,
        signature: pinnedSignature(item.id),
        stationId: item.kitchenStationId,
      })),
      pinned,
    );
    const removed = active.filter((item) => !pinned.has(item.id));
    const planned = new Set(plan.removedItemIds);
    if (
      planned.size !== removed.length ||
      removed.some((item) => !planned.has(item.id))
    ) {
      throw new ConflictException({
        code: 'ORDER_CHANGED',
        message: 'O pedido mudou. Atualize e tente novamente.',
      });
    }
    const now = new Date();
    await this.retireItems(tx, user, branchId, order, removed, reason, now, {
      keepBillLines: true,
    });
    await this.writeTickets(tx, user, branchId, order, plan, [], now);
    /*
     * A COMANDA QUE SOBROU SO COM O ENTREGUE SAI DA FILA. A praca tinha o
     * refri entregue e a calabresa no forno: a comanda seguia IN_PREPARATION
     * por causa da calabresa. Sem ela, o que resta ja foi entregue — e a
     * comanda viva prenderia o pedido no KDS para sempre.
     */
    const alive = await tx.kitchenTicket.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        orderId: order.id,
        status: {
          in: [
            KitchenTicketStatus.OPEN,
            KitchenTicketStatus.IN_PREPARATION,
            KitchenTicketStatus.READY,
          ],
        },
      },
      select: {
        id: true,
        items: { select: { orderItem: { select: { status: true } } } },
      },
    });
    for (const ticket of alive) {
      const left = ticket.items
        .map((link) => link.orderItem.status)
        .filter((status) => status !== OrderItemStatus.CANCELLED);
      if (left.length === 0) {
        await tx.kitchenTicket.updateMany({
          where: { id: ticket.id, tenantId: user.tenantId, branchId },
          data: { status: KitchenTicketStatus.CANCELLED, cancelledAt: now },
        });
      } else if (left.every((status) => status === OrderItemStatus.DELIVERED)) {
        await tx.kitchenTicket.updateMany({
          where: { id: ticket.id, tenantId: user.tenantId, branchId },
          data: { status: KitchenTicketStatus.DELIVERED, deliveredAt: now },
        });
      }
    }
    const remaining = order.items.filter(
      (item) =>
        item.status !== OrderItemStatus.CANCELLED &&
        !plan.removedItemIds.includes(item.id),
    );
    const status = this.nextStatus(remaining, order.status);
    await tx.order.updateMany({
      where: { id: order.id, tenantId: user.tenantId, branchId },
      data: { status },
    });
    for (const item of removed) {
      await this.events.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Order',
        aggregateId: order.id,
        correlationId: order.id,
        eventType: 'order.item.cancelled',
        payload: this.json({ orderId: order.id, orderItemId: item.id }),
        metadata: this.json({
          source: 'OrderAmendService.retireUndeliveredWithin',
        }),
        createdBy: user.sub,
      });
    }
    if (status !== order.status) {
      await this.events.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Order',
        aggregateId: order.id,
        correlationId: order.id,
        eventType: 'order.status.changed',
        payload: this.json({
          orderId: order.id,
          fromStatus: order.status,
          status,
        }),
        metadata: this.json({
          source: 'OrderAmendService.retireUndeliveredWithin',
        }),
        createdBy: user.sub,
      });
    }
    return { deliveredItems: delivered.length, retiredItems: removed.length };
  }

  /** O aviso de praca e de Pedidos depois do commit de quem retirou itens. */
  async announceOrderUpdated(user: JwtPayload, orderId: string) {
    await this.broadcast(user, this.branchOf(user), orderId, 'order.updated');
  }

  // ---- regras -------------------------------------------------------------

  private async load(
    reader: Prisma.TransactionClient | PrismaService,
    user: JwtPayload,
    branchId: string,
    orderId: string,
  ): Promise<EditableOrder> {
    const order = await reader.order.findFirst({
      where: { id: orderId, tenantId: user.tenantId, branchId },
      include: orderInclude(),
    });
    if (!order) throw new NotFoundException('Pedido não encontrado');
    return inMenuOrder(order);
  }

  private async assertEditable(
    reader: Prisma.TransactionClient | PrismaService,
    user: JwtPayload,
    branchId: string,
    order: EditableOrder,
    intent: 'amend' | 'cancel' = 'amend',
    rules: { skipPrepaid?: boolean } = {},
  ) {
    if (isChannelOrderOrigin(order.origin)) {
      // Com o artigo do parceiro: "Pedido do iFood ... pelo iFood", mas
      // "Pedido da 99Food ... pela 99Food".
      throw new ConflictException({
        code: 'ORDER_EDIT_CHANNEL',
        message: `Pedido ${channelOriginArticle(order.origin, 'do')}: altere ou cancele ${channelOriginArticle(order.origin, 'pelo')}.`,
      });
    }
    if (order.tableSessionId || order.channel === OrderChannel.DINE_IN) {
      throw new ConflictException({
        code: 'ORDER_EDIT_TABLE',
        message: 'Pedido de mesa: altere pela mesa.',
      });
    }
    if (!EDITABLE_ORDER_STATUSES.has(order.status)) {
      throw new ConflictException({
        code: 'ORDER_EDIT_STATUS',
        message:
          order.status === OrderStatus.CANCELLED
            ? 'Pedido já cancelado.'
            : order.status === OrderStatus.DELIVERED
              ? 'Pedido já entregue: lance um pedido novo.'
              : 'Este pedido ainda não foi enviado.',
      });
    }
    if (
      !order.bill ||
      !EDITABLE_BILL_STATUSES.has(order.bill.status) ||
      order.bill.paidCents > 0
    ) {
      throw this.billHasPayment();
    }
    const deliveryStatuses =
      intent === 'cancel'
        ? CANCELLABLE_DELIVERY_STATUSES
        : EDITABLE_DELIVERY_STATUSES;
    if (order.delivery && !deliveryStatuses.has(order.delivery.status)) {
      throw new ConflictException({
        code: 'ORDER_EDIT_DELIVERY_LEFT',
        message:
          order.delivery.status === DeliveryStatus.CANCELLED
            ? 'A entrega deste pedido foi cancelada.'
            : 'A entrega já saiu: não dá para alterar o pedido.',
      });
    }
    const charge = await reader.paymentCharge.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        billId: order.bill.id,
        status: { in: ['PENDING', 'PAID', 'DISPUTED'] },
      },
      select: { rail: true },
    });
    if (charge) {
      throw new ConflictException({
        code: 'PIX_CHARGE_ACTIVE',
        message:
          charge.rail === PaymentChargeRail.TERMINAL
            ? 'Há uma cobrança armada na maquininha: conclua ou cancele antes.'
            : 'Há uma cobrança online ativa: concilie ou espere o QR expirar.',
      });
    }
    if (order.origin === OrderOrigin.PUBLIC_LINK && !rules.skipPrepaid) {
      const ticket = await reader.publicOrderTicket.findFirst({
        where: { tenantId: user.tenantId, branchId, orderId: order.id },
        select: { paymentIntent: true },
      });
      if (ticket && PREPAID_INTENTS.has(ticket.paymentIntent)) {
        throw new ConflictException({
          code: 'ORDER_EDIT_PREPAID',
          message: 'Pedido pago online: estorne no caixa antes de alterar.',
        });
      }
    }
  }

  private billHasPayment() {
    return new ConflictException({
      code: 'BILL_HAS_PAYMENT',
      message:
        'A conta deste pedido já tem pagamento ou foi fechada: estorne no caixa antes.',
    });
  }

  /** Item ENTREGUE ao cliente nao volta para a cozinha nem sai da conta. */
  private assertRemovable(order: EditableOrder, plan: AmendPlan) {
    const delivered = order.items.find(
      (item) =>
        plan.removedItemIds.includes(item.id) &&
        item.kitchenStationId &&
        item.status === OrderItemStatus.DELIVERED,
    );
    if (delivered) {
      throw new ConflictException({
        code: 'ORDER_EDIT_ITEM_DELIVERED',
        message: `“${delivered.product.name}” já foi entregue: não dá para retirar.`,
      });
    }
  }

  private async prepare(
    user: JwtPayload,
    branchId: string,
    order: EditableOrder,
    input: AmendOrderInput,
  ): Promise<PreparedLine[]> {
    const items = Array.isArray(input.items) ? input.items : [];
    if (items.length < 1 || items.length > 50) {
      throw new BadRequestException('O pedido deve ter entre 1 e 50 itens.');
    }
    for (const item of items) {
      if (
        !item.productId ||
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        item.quantity > 100
      ) {
        throw new BadRequestException('Produto ou quantidade inválida.');
      }
    }
    const normalized = items.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
      modifiers: (item.modifiers ?? []).map((modifier) => ({
        modifierId: modifier.modifierId,
        quantity: modifier.quantity ?? 1,
      })),
    }));

    /*
     * SO O QUE ENTRA E VALIDADO (revisao do #506, 06-07/11/2026).
     *
     * O defeito: a sacola INTEIRA passava por `prepareLines` (produto ativo e
     * disponivel, categoria, marca, sabor ativo, estoque). Um produto do
     * pedido pausado ou desligado depois (as copias orfas da marca, um sabor
     * que acabou) travava a edicao ate o operador tira-lo: por uma Coca a
     * mais, o cliente perdia a pizza que ja estava no forno.
     *
     * Agora a primeira passada do plano, so com as assinaturas, diz o que
     * entra. Por assinatura, tres casos:
     * - a sacola pede MAIS do que o pedido tem: so as unidades a mais sao
     *   venda nova e passam por `prepareLines`, na quantidade que entra;
     * - a sacola pede MENOS (2 viram 1): o plano tira o item inteiro e devolve
     *   o resto. O resto nao e venda nova: usa o item gravado (preco,
     *   escolhas, praca), mesmo com o produto pausado ou com preco novo;
     * - o resto fica como esta, com os dados gravados.
     * Mais unidades do produto pausado continuam recusadas: sao venda nova.
     *
     * A sacola pode repetir a mesma assinatura em duas linhas (a tela junta,
     * mas o servidor nao confia). O plano usa a PRIMEIRA linha de cada
     * assinatura; as outras copiam os dados dela.
     */
    const signatures = normalized.map((item) =>
      amendSignature(item.productId, item.modifiers),
    );
    const firstIndexOf = new Map<string, number>();
    const wanted = new Map<string, number>();
    signatures.forEach((signature, lineIndex) => {
      if (!firstIndexOf.has(signature)) firstIndexOf.set(signature, lineIndex);
      wanted.set(
        signature,
        (wanted.get(signature) ?? 0) + normalized[lineIndex].quantity,
      );
    });
    const firstPass = this.plan(
      order,
      normalized.map((item, lineIndex) => ({
        lineIndex,
        productId: item.productId,
        quantity: item.quantity,
        signature: signatures[lineIndex],
        stationId: null,
      })),
    );
    const active = this.activeBySignature(order);
    const removed = new Set(firstPass.removedItemIds);
    const reducing = (signature: string) =>
      (active.get(signature)?.quantity ?? 0) > (wanted.get(signature) ?? 0);
    const entering = firstPass.additions.filter(
      (addition) => !reducing(signatures[addition.lineIndex]),
    );
    const prepared =
      entering.length > 0
        ? await this.directOrders.prepareLines(user, branchId, {
            items: entering.map((addition) => ({
              ...normalized[addition.lineIndex],
              quantity: addition.quantity,
            })),
            brandId: order.brandId ?? undefined,
          })
        : null;
    const validated = new Map(
      entering.map((addition, index) => [
        addition.lineIndex,
        { index, quantity: addition.quantity },
      ]),
    );
    // As escolhas da venda nova voltam da resolucao na ordem da requisicao;
    // a previa e o papel as mostram na ordem do cardapio. Uma consulta so, e
    // so quando entra item com escolha.
    const positionOf = await this.optionPositions(user, branchId, prepared);

    const fromStored = (
      item: EditableItem,
      lineIndex: number,
      quantity: number,
      source: 'stored' | 'kept',
    ): PreparedLine => ({
      lineIndex,
      productId: item.productId,
      name: item.product.name,
      quantity,
      stationId: item.kitchenStationId,
      unitPriceCents: item.unitPriceCents,
      modifiers: item.modifiers.map((modifier) => ({
        modifierId: modifier.modifierId,
        groupName: modifier.groupNameSnapshot,
        name: modifier.nameSnapshot,
        priceCents: modifier.priceCents,
        quantity: modifier.quantity,
      })),
      signature: signatures[lineIndex],
      source,
      validatedQuantity: 0,
    });

    const lines: PreparedLine[] = [];
    normalized.forEach((item, lineIndex) => {
      const signature = signatures[lineIndex];
      const first = firstIndexOf.get(signature)!;
      // Linha repetida: os dados da primeira, com a quantidade desta.
      if (first !== lineIndex) {
        lines.push({
          ...lines[first],
          lineIndex,
          quantity: item.quantity,
          validatedQuantity: 0,
        });
        return;
      }
      const check = validated.get(lineIndex);
      if (check && prepared) {
        const product = prepared.productById.get(item.productId)!;
        const chosen = prepared.resolvedByLine.get(check.index);
        const stationId = prepared.streetSale
          ? null
          : prepared.stationIdOf(product);
        lines.push({
          lineIndex,
          productId: product.id,
          name: product.name,
          quantity: item.quantity,
          stationId,
          unitPriceCents: product.priceCents + (chosen?.extraCents ?? 0),
          modifiers: chosenModifiersInMenuOrder(
            chosen?.modifiers ?? [],
            product.modifierGroups,
            positionOf,
          ),
          signature: amendSignature(
            product.id,
            (chosen?.modifiers ?? []).map((modifier) => ({
              modifierId: modifier.modifierId,
              quantity: modifier.quantity,
            })),
          ),
          source: 'catalog',
          validatedQuantity: check.quantity,
        });
        return;
      }
      const stored = active.get(signature)?.items ?? [];
      if (stored.length === 0) throw this.changedWhileEditing();
      // Na reducao, o resto devolvido herda o item que saiu (o preco que o
      // cliente viu); sem reducao, qualquer item da assinatura serve.
      const source = reducing(signature)
        ? (stored.find((candidate) => removed.has(candidate.id)) ?? stored[0])
        : stored[0];
      lines.push(
        fromStored(
          source,
          lineIndex,
          item.quantity,
          reducing(signature) ? 'stored' : 'kept',
        ),
      );
    });
    return lines;
  }

  private itemSignature(item: EditableItem): string {
    return amendSignature(
      item.productId,
      item.modifiers.map((modifier) => ({
        modifierId: modifier.modifierId,
        quantity: modifier.quantity,
      })),
    );
  }

  /**
   * O plano dentro da transacao e refeito com o pedido travado. Se ele pedir
   * para acrescentar algo que nao passou pela validacao (o pedido mudou entre
   * a leitura e a trava), a edicao para: nada entra sem ser conferido. A
   * unidade devolvida (`stored`) so vale se, no pedido travado, ainda e
   * reducao: o pedido tem mais daquilo do que a sacola pede.
   */
  private assertAdditionsValidated(
    order: EditableOrder,
    plan: AmendPlan,
    requested: readonly PreparedLine[],
  ) {
    const active = this.activeBySignature(order);
    const wanted = new Map<string, number>();
    for (const line of requested)
      wanted.set(
        line.signature,
        (wanted.get(line.signature) ?? 0) + line.quantity,
      );
    for (const addition of plan.additions) {
      const line = requested[addition.lineIndex];
      if (!line) throw this.changedWhileEditing();
      if (line.source === 'catalog') {
        if (line.validatedQuantity < addition.quantity)
          throw this.changedWhileEditing();
        continue;
      }
      const has = active.get(line.signature)?.quantity ?? 0;
      if (line.source !== 'stored' || has <= (wanted.get(line.signature) ?? 0))
        throw this.changedWhileEditing();
    }
  }

  /** Os itens ativos do pedido por assinatura, com a quantidade somada. */
  private activeBySignature(
    order: EditableOrder,
  ): Map<string, { quantity: number; items: EditableItem[] }> {
    const bySignature = new Map<
      string,
      { quantity: number; items: EditableItem[] }
    >();
    for (const item of order.items) {
      if (item.status === OrderItemStatus.CANCELLED) continue;
      const signature = this.itemSignature(item);
      const entry = bySignature.get(signature) ?? { quantity: 0, items: [] };
      entry.quantity += item.quantity;
      entry.items.push(item);
      bySignature.set(signature, entry);
    }
    return bySignature;
  }

  /**
   * A tela mandou os itens de quando abriu a edicao: se o pedido travado tem
   * outros itens ativos, outro operador mexeu nele e a sacola esta velha. Vem
   * ANTES da permissao: quem so acrescenta nao deve ouvir "pede permissao de
   * cancelar" por causa do acrescimo de outra pessoa.
   */
  private assertSameBase(order: EditableOrder, input: AmendOrderInput) {
    if (!Array.isArray(input.baseItemIds)) return;
    const base = new Set(input.baseItemIds);
    const active = order.items
      .filter((item) => item.status !== OrderItemStatus.CANCELLED)
      .map((item) => item.id);
    if (active.length !== base.size || active.some((id) => !base.has(id)))
      throw this.changedWhileEditing();
  }

  private changedWhileEditing() {
    return new ConflictException({
      code: 'ORDER_EDIT_STALE',
      message: 'O pedido mudou enquanto você editava: revise de novo.',
    });
  }

  /**
   * TIRAR ITEM E CANCELAR ITEM (revisao do #506). A rota abre com
   * `order.item.add`; quando a sacola nova retira alguma coisa, vale tambem a
   * permissao do cancelamento comum de item. As permissoes chegam por
   * `@CurrentPermissions()`: o `JwtPayload` nao as carrega.
   */
  private assertMayRemove(plan: AmendPlan, permissions: readonly string[]) {
    if (plan.removedItemIds.length === 0) return;
    if (
      Array.isArray(permissions) &&
      permissions.includes(ITEM_CANCEL_PERMISSION)
    )
      return;
    throw new ForbiddenException({
      code: 'ORDER_EDIT_NEEDS_CANCEL',
      message: 'Tirar item do pedido pede a permissão de cancelar item.',
    });
  }

  private plan(
    order: EditableOrder,
    requested: readonly PlanLine[],
    pinned: ReadonlySet<string> = new Set(),
  ): AmendPlan {
    return planOrderAmendment({
      current: order.items.map((item) => ({
        id: item.id,
        productId: item.productId,
        quantity: item.quantity,
        status: item.status as AmendItemStatus,
        stationId: item.kitchenStationId,
        // Item FIXADO por id: so a linha pedida com a mesma marca o mantem.
        signature: pinned.has(item.id)
          ? pinnedSignature(item.id)
          : this.itemSignature(item),
      })),
      requested: requested.map((line) => ({
        lineIndex: line.lineIndex,
        productId: line.productId,
        quantity: line.quantity,
        signature: line.signature,
        stationId: line.stationId,
      })),
      tickets: order.kitchenTickets
        .filter((ticket) => ticket.status !== KitchenTicketStatus.CANCELLED)
        .map((ticket): AmendTicketState => ({
          id: ticket.id,
          stationId: ticket.kitchenStationId,
          status: ticket.status,
        })),
    });
  }

  private describe(
    order: EditableOrder,
    requested: PreparedLine[],
    plan: AmendPlan,
    names: ReadonlyMap<string, string>,
    coupon: CouponEdit | null,
  ): AmendPreview {
    const itemLine = (item: EditableItem): AmendPreviewLine => ({
      name: item.product.name,
      quantity: item.quantity,
      detail: itemDetail(item),
    });
    const additionLine = (index: number): AmendPreviewLine => {
      const addition = plan.additions[index];
      const line = requested[addition.lineIndex];
      return {
        name: line.name,
        quantity: addition.quantity,
        detail: line.modifiers
          .map((modifier) =>
            modifier.quantity > 1
              ? `${modifier.quantity}x ${modifier.name}`
              : modifier.name,
          )
          .join(' · '),
      };
    };
    const byId = new Map(order.items.map((item) => [item.id, item]));

    const papers: AmendPreviewPaper[] = [];
    for (const station of plan.stations) {
      const name = names.get(station.stationId) ?? 'Cozinha';
      const kept = station.keptItemIds.map((id) => itemLine(byId.get(id)!));
      const removed = station.removedItemIds.map((id) =>
        itemLine(byId.get(id)!),
      );
      const added = station.additionRefs.map(additionLine);
      if (station.paper.kind === 'REPLACEMENT') {
        papers.push({
          stationName: name,
          kind: 'REPLACEMENT',
          lines: [...kept, ...added],
        });
        continue;
      }
      if (station.paper.removal)
        papers.push({
          stationName: name,
          kind: station.paper.removal,
          lines: removed,
        });
      if (station.paper.addition)
        papers.push({ stationName: name, kind: 'ADDITION', lines: added });
    }

    const counterRemoved = order.items
      .filter(
        (item) =>
          plan.removedItemIds.includes(item.id) && !item.kitchenStationId,
      )
      .map(itemLine);
    const counterAdded = plan.additions.flatMap((addition, index) =>
      requested[addition.lineIndex].stationId ? [] : [additionLine(index)],
    );

    const foodBefore = order.items
      .filter((item) => item.status !== OrderItemStatus.CANCELLED)
      .reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0);
    const foodAfter = this.cartAfter(order, requested, plan).subtotalCents;
    // O cupom percentual acompanha a sacola: a diferenca do desconto da CONTA
    // (o mesmo helper da gravacao) entra no total.
    // O desconto nunca passa dos itens que sobram, com ou sem motivo
    // (`bill-discount-floor.ts`): o excesso comeria a taxa e o acrescimo.
    if (order.bill) {
      assertDiscountWithinItems(
        this.billDiscountAfter(order.bill, coupon),
        foodAfter,
        foodBefore,
      );
    }
    const discountDelta = order.bill
      ? this.billDiscountAfter(order.bill, coupon) - order.bill.discountCents
      : 0;
    const beforeCents = order.bill?.totalCents ?? order.totalCents;
    const afterCents = Math.max(
      0,
      beforeCents - foodBefore + foodAfter - discountDelta,
    );
    return {
      unchanged: plan.unchanged,
      beforeCents,
      afterCents,
      papers,
      counter: { added: counterAdded, removed: counterRemoved },
    };
  }

  // ---- gravacao -----------------------------------------------------------

  private async lockAndReload(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    branchId: string,
    snapshot: EditableOrder,
  ) {
    // Conta -> pedido: a mesma hierarquia de `send` e `cancel`.
    if (snapshot.bill) {
      const locked = await lockBillForUpdate(
        tx,
        user.tenantId,
        branchId,
        snapshot.bill.id,
      );
      if (!locked)
        throw new ConflictException('A conta mudou. Atualize a tela.');
    }
    const lockedOrders = await tx.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT "id" FROM "Order"
          WHERE "id" = ${snapshot.id}
            AND "tenantId" = ${user.tenantId}
            AND "branchId" = ${branchId}
          FOR UPDATE`,
    );
    if (lockedOrders.length !== 1)
      throw new NotFoundException('Pedido não encontrado');
    return this.load(tx, user, branchId, snapshot.id);
  }

  private async retireItems(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    branchId: string,
    order: EditableOrder,
    removed: EditableItem[],
    reason: string,
    now: Date,
    options: { keepBillLines?: boolean } = {},
  ) {
    if (removed.length === 0) return;
    const ids = removed.map((item) => item.id);
    await tx.orderItem.updateMany({
      where: {
        id: { in: ids },
        tenantId: user.tenantId,
        branchId,
        status: { not: OrderItemStatus.CANCELLED },
      },
      data: {
        status: OrderItemStatus.CANCELLED,
        cancelledAt: now,
        cancelledBy: user.sub,
        cancelReason: reason,
      },
    });
    // Ingrediente de prato PRONTO e desperdicio, nao estoque: so volta o que
    // ainda nao virou prato (o item sem praca nasce entregue no balcao e volta).
    const releasable = removed
      .filter(
        (item) =>
          !item.kitchenStationId ||
          (item.status !== OrderItemStatus.READY &&
            item.status !== OrderItemStatus.DELIVERED),
      )
      .map((item) => item.id);
    if (releasable.length > 0) {
      await releaseConsumedOrderItemsWithin(
        tx,
        {
          tenantId: user.tenantId,
          branchId,
          orderId: order.id,
          actorId: user.sub,
        },
        releasable,
        `Devolucao ao estoque: ${reason.slice(0, 200)}`,
      );
    }
    if (order.bill && !options.keepBillLines) {
      await tx.billItem.deleteMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          billId: order.bill.id,
          orderItemId: { in: ids },
        },
      });
    }
  }

  private async createItems(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    branchId: string,
    order: EditableOrder,
    requested: PreparedLine[],
    plan: AmendPlan,
    now: Date,
  ) {
    const created: Array<{
      id: string;
      additionIndex: number;
      productId: string;
      quantity: number;
      unitPriceCents: number;
      stationId: string | null;
      /**
       * A unidade que FICA quando a quantidade diminui (`source: 'stored'`):
       * nao e trabalho novo da cozinha, e a comanda dela herda o relogio de
       * quem seguia o item (pronto pelo tempo, `writeTickets`).
       */
      remainder: boolean;
    }> = [];
    for (const [additionIndex, addition] of plan.additions.entries()) {
      const line = requested[addition.lineIndex];
      const hasStation = Boolean(line.stationId);
      const item = await tx.orderItem.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          orderId: order.id,
          productId: line.productId,
          kitchenStationId: line.stationId,
          quantity: addition.quantity,
          unitPriceCents: line.unitPriceCents,
          status: hasStation
            ? OrderItemStatus.IN_PREPARATION
            : OrderItemStatus.DELIVERED,
          sentAt: now,
          startedAt: hasStation ? now : null,
          deliveredAt: hasStation ? null : now,
        },
        select: { id: true },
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
      if (order.bill) {
        await tx.billItem.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            billId: order.bill.id,
            orderItemId: item.id,
            nameSnapshot: line.name,
            quantity: addition.quantity,
            unitPriceCents: line.unitPriceCents,
            totalCents: line.unitPriceCents * addition.quantity,
          },
        });
      }
      created.push({
        id: item.id,
        additionIndex,
        productId: line.productId,
        quantity: addition.quantity,
        unitPriceCents: line.unitPriceCents,
        stationId: line.stationId,
        remainder: line.source === 'stored',
      });
    }
    return created;
  }

  private async writeTickets(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    branchId: string,
    order: EditableOrder,
    plan: AmendPlan,
    added: Array<{ id: string; additionIndex: number; remainder?: boolean }>,
    now: Date,
  ) {
    const clocks = await this.amendClocks(
      tx,
      user,
      branchId,
      order,
      plan,
      added,
      now,
    );
    const relink = async (ticketId: string, orderItemIds: string[]) => {
      if (orderItemIds.length === 0) return;
      await tx.kitchenTicketItem.deleteMany({
        where: { orderItemId: { in: orderItemIds } },
      });
      await tx.kitchenTicketItem.createMany({
        data: orderItemIds.map((orderItemId) => ({
          kitchenTicketId: ticketId,
          orderItemId,
        })),
        skipDuplicates: true,
      });
    };
    const ticket = (
      stationId: string,
      changeKind: AmendPaperKind,
      notice: boolean,
    ) =>
      tx.kitchenTicket.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          orderId: order.id,
          kitchenStationId: stationId,
          changeKind,
          // O AVISO nasce cancelado: sai no papel (a fila de impressao o
          // aceita pelo `changeKind`) e nunca aparece na fila da cozinha.
          status: notice
            ? KitchenTicketStatus.CANCELLED
            : KitchenTicketStatus.IN_PREPARATION,
          startedAt: notice ? null : now,
          cancelledAt: notice ? now : null,
          // O relogio do pronto: o aviso nunca tem (nao e trabalho da
          // cozinha); o acrescimo e a substituicao, o de `amendClocks`.
          ...readyClockColumns(notice ? null : clocks.get(stationId)),
          // O MESMO instante para todo o lote: e por ele que a comanda acha o
          // primeiro papel da alteracao, o que leva valores e via do
          // entregador atualizados (`DocumentsService.isChangeBatchLead`).
          createdAt: now,
        },
        select: { id: true },
      });

    for (const station of plan.stations) {
      const addedHere = added
        .filter((item) => station.additionRefs.includes(item.additionIndex))
        .map((item) => item.id);
      if (station.paper.kind === 'REPLACEMENT') {
        const replacement = await ticket(
          station.stationId,
          'REPLACEMENT',
          false,
        );
        await tx.kitchenTicketItem.deleteMany({
          where: { orderItemId: { in: station.removedItemIds } },
        });
        await relink(replacement.id, [...station.keptItemIds, ...addedHere]);
        continue;
      }
      if (station.paper.removal) {
        const notice = await ticket(
          station.stationId,
          station.paper.removal,
          true,
        );
        await relink(notice.id, station.removedItemIds);
      }
      if (station.paper.addition) {
        const addition = await ticket(station.stationId, 'ADDITION', false);
        await relink(addition.id, addedHere);
      }
    }

    // Comanda que ficou sem item cai, como no cancelamento.
    const empty = await tx.kitchenTicket.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        orderId: order.id,
        status: { not: KitchenTicketStatus.CANCELLED },
        items: { none: {} },
      },
      select: { id: true },
    });
    if (empty.length > 0) {
      await tx.kitchenTicket.updateMany({
        where: {
          id: { in: empty.map((row) => row.id) },
          tenantId: user.tenantId,
          branchId,
        },
        data: { status: KitchenTicketStatus.CANCELLED, cancelledAt: now },
      });
    }
  }

  /**
   * O RELOGIO DO PRONTO DAS COMANDAS VIVAS QUE A ALTERACAO ABRE (pronto pelo
   * tempo, 15/11/2026), por praca. Cada praca abre no maximo uma comanda
   * viva: a SUBSTITUICAO ou o ACRESCIMO. O aviso de remocao e de
   * cancelamento nasce cancelado e nunca tem relogio.
   *
   * - ACRESCIMO de item novo: o plano de agora (`readyClockForNewTickets`),
   *   que governa o pedido se vencer por ultimo.
   * - SUBSTITUICAO: herda o relogio das comandas VIVAS que seguravam os itens
   *   da praca (os mantidos e os que sairam), lidas ANTES de a alteracao
   *   mover os itens. O pedido nao "ganha tempo" so porque um item saiu ou a
   *   quantidade diminuiu; com item novo, vale o maior entre o herdado e o
   *   plano de agora (`inheritClock`). Comanda anterior fora do relogio deixa
   *   a nova fora tambem.
   * - A SOBRA da quantidade que diminuiu (`remainder`) nao e trabalho novo:
   *   o acrescimo que a leva herda, pela mesma regra, o relogio de quem
   *   seguia o item que saiu.
   * - Sem comanda viva antes (as anteriores ja estavam prontas, como na
   *   alteracao de pedido PRONTO), tudo o que entra conta como novo: o plano
   *   de agora sobre todos os itens da comanda.
   */
  private async amendClocks(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    branchId: string,
    order: EditableOrder,
    plan: AmendPlan,
    added: Array<{ id: string; additionIndex: number; remainder?: boolean }>,
    now: Date,
  ): Promise<Map<string, ReadyClockPlan | null>> {
    const papers = plan.stations.flatMap((station) => {
      const here = added.filter((item) =>
        station.additionRefs.includes(item.additionIndex),
      );
      if (station.paper.kind === 'REPLACEMENT') {
        return [
          {
            stationId: station.stationId,
            here,
            predecessorItemIds: [
              ...station.keptItemIds,
              ...station.removedItemIds,
            ],
          },
        ];
      }
      if (!station.paper.addition || here.length === 0) return [];
      return [
        {
          stationId: station.stationId,
          here,
          predecessorItemIds: here.some((item) => item.remainder)
            ? station.removedItemIds
            : [],
        },
      ];
    });
    const clocks = new Map<string, ReadyClockPlan | null>();
    if (papers.length === 0) return clocks;

    const previous = await this.liveClocksOfItems(
      tx,
      user,
      branchId,
      papers.flatMap((paper) => paper.predecessorItemIds),
    );
    const decided = papers.map((paper) => {
      const tickets = new Map<string, TicketClock>();
      for (const itemId of paper.predecessorItemIds) {
        for (const live of previous.get(itemId) ?? []) {
          tickets.set(live.id, live);
        }
      }
      const prevLive = [...tickets.values()];
      return {
        ...paper,
        prevLive,
        // Com antecessora viva, so o item NOVO conta para o plano de agora;
        // sem ela, tudo o que a comanda leva e trabalho de agora.
        planItemIds: (prevLive.length > 0
          ? paper.here.filter((item) => !item.remainder)
          : paper.here
        ).map((item) => item.id),
      };
    });
    const planned = await readyClockForNewTickets(
      tx,
      { tenantId: user.tenantId, branchId },
      order.id,
      decided
        .filter((paper) => paper.planItemIds.length > 0)
        .map((paper) => ({
          kitchenStationId: paper.stationId,
          orderItemIds: paper.planItemIds,
        })),
      now,
    );
    for (const paper of decided) {
      const fresh = planned.get(paper.stationId) ?? null;
      clocks.set(
        paper.stationId,
        paper.prevLive.length > 0 ? inheritClock(paper.prevLive, fresh) : fresh,
      );
    }
    return clocks;
  }

  /**
   * O relogio das comandas VIVAS (`OPEN`/`IN_PREPARATION`) que seguram estes
   * itens, por item. Lido pelo item da comanda com a comanda filtrada pela
   * conta e filial.
   */
  private async liveClocksOfItems(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    branchId: string,
    orderItemIds: readonly string[],
  ): Promise<Map<string, Array<TicketClock & { id: string }>>> {
    const byItem = new Map<string, Array<TicketClock & { id: string }>>();
    if (orderItemIds.length === 0) return byItem;
    const rows = await tx.kitchenTicketItem.findMany({
      where: {
        orderItemId: { in: [...new Set(orderItemIds)] },
        kitchenTicket: {
          tenantId: user.tenantId,
          branchId,
          status: {
            in: [KitchenTicketStatus.OPEN, KitchenTicketStatus.IN_PREPARATION],
          },
        },
      },
      select: {
        orderItemId: true,
        kitchenTicket: {
          select: { id: true, readyDueAt: true, readyDeadlineAt: true },
        },
      },
    });
    for (const row of rows) {
      const list = byItem.get(row.orderItemId) ?? [];
      list.push(row.kitchenTicket);
      byItem.set(row.orderItemId, list);
    }
    return byItem;
  }

  private async settle(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    branchId: string,
    order: EditableOrder,
    coupon: CouponEdit | null,
  ) {
    const items = await tx.orderItem.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        orderId: order.id,
        status: { not: OrderItemStatus.CANCELLED },
      },
      include: { product: { select: { name: true } }, modifiers: true },
      orderBy: { createdAt: 'asc' },
    });
    const subtotalCents = items.reduce(
      (sum, item) => sum + item.unitPriceCents * item.quantity,
      0,
    );
    // O cupom foi medido pela sacola do plano; a gravada precisa ser a mesma.
    if (coupon && coupon.subtotalCents !== subtotalCents)
      throw this.changedWhileEditing();

    let billTotalCents = order.totalCents;
    if (order.bill) {
      const lines = await tx.billItem.findMany({
        where: { tenantId: user.tenantId, branchId, billId: order.bill.id },
        select: { totalCents: true },
      });
      const billSubtotal = lines.reduce(
        (sum, line) => sum + line.totalCents,
        0,
      );
      const billDiscountCents = this.billDiscountAfter(order.bill, coupon);
      assertDiscountWithinItems(
        billDiscountCents,
        subtotalCents,
        order.items
          .filter((item) => item.status !== OrderItemStatus.CANCELLED)
          .reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0),
      );
      billTotalCents = Math.max(
        0,
        billSubtotal + order.bill.serviceFeeCents - billDiscountCents,
      );
      const updated = await tx.bill.updateMany({
        where: {
          id: order.bill.id,
          tenantId: user.tenantId,
          branchId,
          paidCents: 0,
          status: { in: [BillStatus.OPEN, BillStatus.PAYMENT_REQUESTED] },
        },
        data: {
          subtotalCents: billSubtotal,
          totalCents: billTotalCents,
          ...(billDiscountCents !== order.bill.discountCents
            ? { discountCents: billDiscountCents }
            : {}),
        },
      });
      if (updated.count !== 1) throw this.billHasPayment();
    }

    const status = this.nextStatus(items, order.status);
    await tx.order.updateMany({
      where: { id: order.id, tenantId: user.tenantId, branchId },
      data: { subtotalCents, totalCents: billTotalCents, status },
    });

    if (order.delivery) {
      const moved = await tx.deliveryOrder.updateMany({
        where: {
          id: order.delivery.id,
          tenantId: user.tenantId,
          branchId,
          status: { in: [...EDITABLE_DELIVERY_STATUSES] },
        },
        data: {
          items: items.map((item) => ({
            name: item.product.name,
            qty: item.quantity,
          })),
          totalCents: billTotalCents,
        },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'ORDER_EDIT_DELIVERY_LEFT',
          message: 'A entrega saiu durante a alteração. Atualize a tela.',
        });
      }
    }

    if (order.origin === OrderOrigin.PUBLIC_LINK) {
      const ticket = await tx.publicOrderTicket.findFirst({
        where: { tenantId: user.tenantId, branchId, orderId: order.id },
        select: {
          id: true,
          deliveryFeeCents: true,
          discountCents: true,
          cashTenderedCents: true,
          paymentIntent: true,
        },
      });
      if (ticket) {
        // O cliente acompanha o pedido pelo instantaneo do ticket, e a via do
        // entregador cobra pelo total dele: os dois precisam do pedido novo.
        const discountCents =
          coupon && coupon.ticketId === ticket.id
            ? coupon.nextCents
            : ticket.discountCents;
        const total = Math.max(
          0,
          subtotalCents + ticket.deliveryFeeCents - discountCents,
        );
        let cashChangeCents: number | null = null;
        if (
          ticket.paymentIntent === 'CASH_ON_DELIVERY' &&
          ticket.cashTenderedCents !== null
        ) {
          if (ticket.cashTenderedCents < total) {
            throw new ConflictException({
              code: 'ORDER_EDIT_CASH_SHORT',
              message: `O cliente paga com ${money(ticket.cashTenderedCents)}, menos que o novo total ${money(total)}.`,
            });
          }
          cashChangeCents = ticket.cashTenderedCents - total;
        }
        await tx.publicOrderTicket.updateMany({
          where: { id: ticket.id, tenantId: user.tenantId, branchId },
          data: {
            subtotalCents,
            discountCents,
            totalCents: total,
            ...(ticket.paymentIntent === 'CASH_ON_DELIVERY'
              ? { cashChangeCents }
              : {}),
            itemsSnapshot: items.map((item) => ({
              productId: item.productId,
              name: item.product.name,
              quantity: item.quantity,
              unitPriceCents: item.unitPriceCents,
              note: item.notes ?? null,
              modifiers: item.modifiers.map((modifier) => ({
                modifierId: modifier.modifierId,
                groupName: modifier.groupNameSnapshot,
                name: modifier.nameSnapshot,
                priceCents: modifier.priceCents,
                quantity: modifier.quantity,
              })),
            })),
          },
        });
      }
    }
    return { status, billTotalCents };
  }

  /** A sacola depois da edicao: o que fica mais o que entra. */
  private cartAfter(
    order: EditableOrder,
    requested: readonly PreparedLine[],
    plan: AmendPlan,
  ): { subtotalCents: number; productIds: string[] } {
    const kept = order.items.filter(
      (item) =>
        item.status !== OrderItemStatus.CANCELLED &&
        plan.keptItemIds.includes(item.id),
    );
    const subtotalCents =
      kept.reduce((sum, item) => sum + item.unitPriceCents * item.quantity, 0) +
      plan.additions.reduce(
        (sum, addition) =>
          sum +
          requested[addition.lineIndex].unitPriceCents * addition.quantity,
        0,
      );
    const productIds = [
      ...new Set([
        ...kept.map((item) => item.productId),
        ...plan.additions.map(
          (addition) => requested[addition.lineIndex].productId,
        ),
      ]),
    ];
    return { subtotalCents, productIds };
  }

  /**
   * O CUPOM DO LINK SEGUE A REGRA DELE (revisao do #506, 06/11/2026).
   *
   * O defeito: `settle` mantinha o `discountCents` do ticket e da conta. Com o
   * BEMVINDO10 (10%), tirar item dava mais de 10% e por item dava menos. Agora
   * o valor sai de `amendedCouponDiscount`, com a conta da criacao, e o piso do
   * cupom recusa a edicao com uma frase. Pedido sem cupom: nada muda.
   *
   * A regra so e refeita se a de HOJE reproduz o desconto gravado sobre o
   * subtotal gravado (o dono pode ter mudado o cupom depois do pedido). Se nao
   * reproduz, o desconto fica congelado, limitado ao subtotal novo.
   */
  private async couponAfterEdit(
    reader: Prisma.TransactionClient | PrismaService,
    user: JwtPayload,
    branchId: string,
    order: EditableOrder,
    requested: readonly PreparedLine[],
    plan: AmendPlan,
  ): Promise<CouponEdit | null> {
    if (order.origin !== OrderOrigin.PUBLIC_LINK) return null;
    const ticket = await reader.publicOrderTicket.findFirst({
      where: { tenantId: user.tenantId, branchId, orderId: order.id },
      select: {
        id: true,
        couponId: true,
        subtotalCents: true,
        discountCents: true,
        deliveryFeeCents: true,
      },
    });
    if (!ticket?.couponId) return null;
    // Sem filtro de `active`: o cupom ja foi debitado neste pedido. Desligar
    // a promocao depois nao tira o desconto de quem ja pediu.
    const coupon = await reader.coupon.findFirst({
      where: { id: ticket.couponId, tenantId: user.tenantId, branchId },
      select: {
        code: true,
        type: true,
        percentOff: true,
        amountOffCents: true,
        minSubtotalCents: true,
        rewardProductId: true,
      },
    });
    if (!coupon) return null;
    const cart = this.cartAfter(order, requested, plan);
    const beforeProductIds = [
      ...new Set(
        order.items
          .filter((item) => item.status !== OrderItemStatus.CANCELLED)
          .map((item) => item.productId),
      ),
    ];

    // Brinde: o teto e o preco do produto (ou da copia dele na marca) que
    // segue no pedido, como em `CouponsService.rewardCeiling`, mas sem exigir
    // que esteja ativo: o item que fica nao e revalidado.
    const rewardCeiling = async (
      productIds: string[],
    ): Promise<number | null | undefined> => {
      if (!coupon.rewardProductId) return undefined;
      if (productIds.length === 0) return null;
      const reward = await reader.product.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          id: { in: productIds },
          OR: [
            { id: coupon.rewardProductId },
            { sourceProductId: coupon.rewardProductId },
          ],
        },
        select: { priceCents: true },
      });
      return reward ? reward.priceCents : null;
    };

    const outcome = amendedCouponDiscount({
      coupon,
      deliveryFeeCents: ticket.deliveryFeeCents,
      before: {
        subtotalCents: ticket.subtotalCents,
        discountCents: ticket.discountCents,
        rewardCeilingCents: await rewardCeiling(beforeProductIds),
      },
      after: {
        subtotalCents: cart.subtotalCents,
        rewardCeilingCents: await rewardCeiling(cart.productIds),
      },
    });
    if (!outcome.ok) {
      throw new ConflictException({
        code: 'ORDER_EDIT_COUPON',
        message:
          outcome.reason === 'BELOW_MINIMUM'
            ? `O cupom ${coupon.code} vale a partir de ${money(outcome.minSubtotalCents)}: o pedido ficaria em ${money(cart.subtotalCents)}.`
            : `O cupom ${coupon.code} é o brinde de um item que saiu: mantenha o item no pedido.`,
      });
    }
    return {
      ticketId: ticket.id,
      subtotalCents: cart.subtotalCents,
      previousCents: ticket.discountCents,
      nextCents: outcome.discountCents,
      frozen: outcome.frozen,
    };
  }

  /**
   * O DESCONTO NOVO DA CONTA, num lugar so (a previa e a gravacao usam este).
   *
   * A conta do link nasce com o desconto do cupom; o caixa pode aplicar um
   * desconto por cima, e `BillsService.applyDiscount` SUBSTITUI o valor. Se a
   * conta tem pelo menos o cupom, so a parte do cupom muda e o resto (o manual)
   * fica. Se tem menos, o caixa ja trocou o desconto do cupom: a conta nao e
   * mexida, e so o ticket acompanha o cupom.
   */
  private billDiscountAfter(
    bill: { discountCents: number },
    coupon: CouponEdit | null,
  ): number {
    if (!coupon || bill.discountCents < coupon.previousCents)
      return bill.discountCents;
    return bill.discountCents - coupon.previousCents + coupon.nextCents;
  }

  /** A mesma regra de `KitchenService.recalculateOrderStatus`. */
  private nextStatus(
    items: Array<{ status: OrderItemStatus }>,
    current: OrderStatus,
  ): OrderStatus {
    if (items.length === 0) return current;
    const done = (status: OrderItemStatus) =>
      status === OrderItemStatus.READY || status === OrderItemStatus.DELIVERED;
    if (items.every((item) => item.status === OrderItemStatus.DELIVERED))
      return OrderStatus.DELIVERED;
    if (items.every((item) => done(item.status))) return OrderStatus.READY;
    if (items.some((item) => done(item.status)))
      return OrderStatus.PARTIALLY_READY;
    if (items.some((item) => item.status === OrderItemStatus.IN_PREPARATION))
      return OrderStatus.IN_PREPARATION;
    return current;
  }

  private async broadcast(
    user: JwtPayload,
    branchId: string,
    orderId: string,
    event: 'order.updated' | 'order.cancelled',
  ) {
    const order = await this.orders.findOne(user, orderId);
    const ref = orderRealtimeRef(order);
    this.realtime.emitToBranch(user.tenantId, branchId, event, { order: ref });
    const types = new Set(
      (order.kitchenTickets ?? []).map(
        (ticket: { kitchenStation?: { type?: StationType } | null }) =>
          ticket.kitchenStation?.type,
      ),
    );
    if ([...types].some((type) => type && type !== StationType.BAR)) {
      this.realtime.emitToKitchen(
        user.tenantId,
        branchId,
        'kitchen.queue_updated',
        { order: ref },
      );
    }
    if (types.has(StationType.BAR)) {
      this.realtime.emitToBar(user.tenantId, branchId, 'bar.queue_updated', {
        order: ref,
      });
    }
    return order;
  }

  /** O grupo e a posicao de cada opcao escolhida nas linhas que entram. */
  private async optionPositions(
    user: JwtPayload,
    branchId: string,
    prepared: {
      resolvedByLine: ReadonlyMap<
        number,
        { modifiers: ReadonlyArray<{ modifierId: string }> }
      >;
    } | null,
  ): Promise<Map<string, MenuGroupPosition>> {
    const ids = [
      ...new Set(
        [...(prepared?.resolvedByLine.values() ?? [])].flatMap((resolution) =>
          resolution.modifiers.map((modifier) => modifier.modifierId),
        ),
      ),
    ];
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.modifier.findMany({
      where: { id: { in: ids }, tenantId: user.tenantId, branchId },
      select: { id: true, modifierGroupId: true, sortOrder: true },
    });
    return new Map(
      rows.map((row) => [
        row.id,
        { modifierGroupId: row.modifierGroupId, sortOrder: row.sortOrder },
      ]),
    );
  }

  private async stationNames(
    reader: Prisma.TransactionClient | PrismaService,
    user: JwtPayload,
    branchId: string,
    plan: AmendPlan,
  ): Promise<Map<string, string>> {
    const ids = plan.stations.map((station) => station.stationId);
    if (ids.length === 0) return new Map();
    const rows = await reader.kitchenStation.findMany({
      where: { id: { in: ids }, tenantId: user.tenantId, branchId },
      select: { id: true, name: true },
    });
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  private branchOf(user: JwtPayload) {
    if (!user.branchId)
      throw new BadRequestException('Usuário sem filial ativa.');
    return user.branchId;
  }

  private json(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
