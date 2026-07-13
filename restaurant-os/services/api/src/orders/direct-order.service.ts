import { BadRequestException, Injectable } from '@nestjs/common';
import {
  BillStatus,
  KitchenTicketStatus,
  OrderChannel,
  OrderItemStatus,
  OrderStatus,
  Prisma,
  ProductType,
  StationType,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { StockService } from '../inventory/stock.service';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';

export type DirectOrderInput = {
  channel: Exclude<OrderChannel, 'DINE_IN'>;
  code?: string;
  customerName?: string;
  customerPhone?: string;
  fulfillmentNote?: string;
  extraFeeCents?: number;
  items: Array<{ productId: string; quantity: number }>;
};

export type DirectOrderLine = {
  orderItemId: string;
  productId: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  kitchenStationId: string | null;
};

export type DirectOrderCreated = {
  orderId: string;
  billId: string;
  code: string;
  subtotalCents: number;
  totalCents: number;
  lines: DirectOrderLine[];
};

/**
 * Entrada comercial sem mesa. Balcão, retirada e delivery passam pelo MESMO
 * agregado Order, pelas mesmas praças, estoque, eventos e auditoria do salão.
 */
@Injectable()
export class DirectOrderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly settings: SettingsService,
    private readonly events: DomainEventsService,
    private readonly realtime: RealtimeService,
    private readonly audit: AuditLogService,
  ) {}

  async create<T = undefined>(
    user: JwtPayload,
    input: DirectOrderInput,
    extend?: (
      tx: Prisma.TransactionClient,
      created: DirectOrderCreated,
    ) => Promise<T>,
  ) {
    const branchId = this.requireBranch(user);
    this.validateInput(input);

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
        modifierGroups: { include: { modifierGroup: true } },
        recipe: {
          include: { items: { include: { ingredient: true } } },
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
    const branchSettings = await this.settings.ensureBranchSettings(
      user.tenantId,
      branchId,
    );

    for (const requested of input.items) {
      const product = productById.get(requested.productId)!;
      if (!product.isAvailable) {
        throw new BadRequestException(`Produto indisponível: ${product.name}.`);
      }
      if (product.category && !product.category.isActive) {
        throw new BadRequestException(`Categoria inativa: ${product.name}.`);
      }
      if (product.type !== ProductType.SERVICE && !product.kitchenStationId) {
        throw new BadRequestException(
          `${product.name} precisa de uma praça de produção.`,
        );
      }
      if (product.kitchenStation && !product.kitchenStation.isActive) {
        throw new BadRequestException(`Praça inativa para ${product.name}.`);
      }
      const requiresChoice = product.modifierGroups.some(
        ({ modifierGroup }) =>
          modifierGroup.isActive &&
          (modifierGroup.isRequired || modifierGroup.minSelected > 0),
      );
      if (requiresChoice) {
        throw new BadRequestException(
          `${product.name} exige complementos. Use o compositor completo do pedido.`,
        );
      }
      if (branchSettings.blockSaleWithoutStock && product.recipe) {
        for (const recipeItem of product.recipe.items) {
          const required = recipeItem.quantity.mul(requested.quantity);
          if (recipeItem.ingredient.currentStock.lessThan(required)) {
            throw new BadRequestException(
              `Estoque insuficiente de ${recipeItem.ingredient.name} para ${product.name}.`,
            );
          }
        }
      }
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const subtotalCents = input.items.reduce((sum, requested) => {
        const product = productById.get(requested.productId)!;
        return sum + product.priceCents * requested.quantity;
      }, 0);
      const totalCents = subtotalCents + Math.max(0, input.extraFeeCents ?? 0);
      const hasProduction = input.items.some((requested) =>
        Boolean(productById.get(requested.productId)?.kitchenStationId),
      );
      const sentAt = new Date();

      const order = await tx.order.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: null,
          channel: input.channel,
          code: input.code ?? null,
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
      const code =
        input.code ??
        `#${this.channelPrefix(input.channel)}-${order.id.slice(0, 6).toUpperCase()}`;
      if (!input.code) {
        await tx.order.update({ where: { id: order.id }, data: { code } });
      }

      const lines: DirectOrderLine[] = [];
      const byStation = new Map<string, string[]>();

      for (const requested of input.items) {
        const product = productById.get(requested.productId)!;
        const hasStation = Boolean(product.kitchenStationId);
        const item = await tx.orderItem.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            orderId: order.id,
            productId: product.id,
            kitchenStationId: product.kitchenStationId,
            quantity: requested.quantity,
            unitPriceCents: product.priceCents,
            status: hasStation
              ? OrderItemStatus.IN_PREPARATION
              : OrderItemStatus.DELIVERED,
            sentAt,
            startedAt: hasStation ? sentAt : null,
            deliveredAt: hasStation ? null : sentAt,
          },
        });

        lines.push({
          orderItemId: item.id,
          productId: product.id,
          name: product.name,
          quantity: requested.quantity,
          unitPriceCents: product.priceCents,
          kitchenStationId: product.kitchenStationId,
        });

        if (product.kitchenStationId) {
          const stationItems = byStation.get(product.kitchenStationId) ?? [];
          stationItems.push(item.id);
          byStation.set(product.kitchenStationId, stationItems);
        }
      }

      for (const [kitchenStationId, orderItemIds] of byStation) {
        const ticket = await tx.kitchenTicket.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            orderId: order.id,
            kitchenStationId,
            status: KitchenTicketStatus.IN_PREPARATION,
            startedAt: sentAt,
          },
        });
        await tx.kitchenTicketItem.createMany({
          data: orderItemIds.map((orderItemId) => ({
            kitchenTicketId: ticket.id,
            orderItemId,
          })),
        });
      }

      // Todo canal comercial nasce com uma conta real. Para canais sem mesa,
      // ela já entra em recebimento e pode ser conciliada no mesmo caixa.
      const bill = await tx.bill.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: null,
          orderId: order.id,
          channel: input.channel,
          status: BillStatus.PAYMENT_REQUESTED,
          subtotalCents,
          serviceFeeCents: 0,
          totalCents,
        },
      });
      await tx.billItem.createMany({
        data: [
          ...lines.map((line) => ({
            tenantId: user.tenantId,
            branchId,
            billId: bill.id,
            orderItemId: line.orderItemId,
            nameSnapshot: line.name,
            quantity: line.quantity,
            unitPriceCents: line.unitPriceCents,
            totalCents: line.unitPriceCents * line.quantity,
          })),
          ...((input.extraFeeCents ?? 0) > 0
            ? [
                {
                  tenantId: user.tenantId,
                  branchId,
                  billId: bill.id,
                  orderItemId: null,
                  nameSnapshot: 'Taxa de entrega',
                  quantity: 1,
                  unitPriceCents: input.extraFeeCents ?? 0,
                  totalCents: input.extraFeeCents ?? 0,
                },
              ]
            : []),
        ],
      });

      await this.stock.consumeOrderItemsAtTiming(
        tx,
        user,
        lines.map((line) => line.orderItemId),
        'ON_ORDER_SENT',
      );

      await this.events.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Order',
        aggregateId: order.id,
        correlationId: order.id,
        eventType: 'order.created',
        payload: this.json({
          orderId: order.id,
          tableSessionId: null,
          channel: input.channel,
          status: OrderStatus.DRAFT,
        }),
        metadata: this.json({ source: 'DirectOrderService.create' }),
        createdBy: user.sub,
      });
      for (const line of lines) {
        await this.events.appendWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          aggregateType: 'Order',
          aggregateId: order.id,
          correlationId: order.id,
          eventType: 'order.item.added',
          payload: this.json({
            orderId: order.id,
            orderItemId: line.orderItemId,
            productId: line.productId,
            quantity: line.quantity,
            unitPrice: line.unitPriceCents,
            status: OrderItemStatus.DRAFT,
          }),
          metadata: this.json({ source: 'DirectOrderService.create' }),
          createdBy: user.sub,
        });
      }
      await this.events.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Order',
        aggregateId: order.id,
        correlationId: order.id,
        eventType: 'order.sent',
        payload: this.json({
          orderId: order.id,
          tableSessionId: null,
          channel: input.channel,
          billId: bill.id,
          status: hasProduction
            ? OrderStatus.IN_PREPARATION
            : OrderStatus.DELIVERED,
          itemsCount: lines.length,
          hasProductionItems: hasProduction,
          items: lines.map((line) => ({
            orderItemId: line.orderItemId,
            productId: line.productId,
            status: line.kitchenStationId
              ? OrderItemStatus.IN_PREPARATION
              : OrderItemStatus.DELIVERED,
          })),
        }),
        metadata: this.json({ source: 'DirectOrderService.create' }),
        createdBy: user.sub,
      });

      await this.events.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Bill',
        aggregateId: bill.id,
        correlationId: order.id,
        eventType: 'bill.opened',
        payload: this.json({
          billId: bill.id,
          tableSessionId: null,
          orderId: order.id,
          channel: input.channel,
        }),
        metadata: this.json({ source: 'DirectOrderService.create' }),
        createdBy: user.sub,
      });
      await this.events.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Bill',
        aggregateId: bill.id,
        correlationId: order.id,
        eventType: 'bill.payment_requested',
        payload: this.json({
          billId: bill.id,
          tableSessionId: null,
          orderId: order.id,
          channel: input.channel,
          status: BillStatus.PAYMENT_REQUESTED,
          totalCents,
          paidCents: 0,
        }),
        metadata: this.json({ source: 'DirectOrderService.create' }),
        createdBy: user.sub,
      });

      const created: DirectOrderCreated = {
        orderId: order.id,
        billId: bill.id,
        code,
        subtotalCents,
        totalCents,
        lines,
      };
      const extension = extend ? await extend(tx, created) : undefined;
      return { created, extension };
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'order.direct_created',
      entity: 'Order',
      entityId: result.created.orderId,
      after: this.json({ ...result.created, channel: input.channel }),
    });

    const order = await this.prisma.order.findUnique({
      where: { id: result.created.orderId },
      include: {
        session: { include: { table: true, bill: true } },
        delivery: true,
        bill: { include: { items: true, payments: true } },
        items: { include: { product: true, modifiers: true } },
        kitchenTickets: { include: { kitchenStation: true } },
      },
    });
    this.realtime.emitToBranch(user.tenantId, branchId, 'order.sent', {
      order,
    });

    const stationTypes = new Set(
      order?.kitchenTickets.map((ticket) => ticket.kitchenStation.type) ?? [],
    );
    if ([...stationTypes].some((type) => type !== StationType.BAR)) {
      this.realtime.emitToKitchen(
        user.tenantId,
        branchId,
        'kitchen.queue_updated',
        { order },
      );
    }
    if (stationTypes.has(StationType.BAR)) {
      this.realtime.emitToBar(user.tenantId, branchId, 'bar.queue_updated', {
        order,
      });
    }

    return { order, extension: result.extension };
  }

  private validateInput(input: DirectOrderInput) {
    if (
      !Array.isArray(input.items) ||
      input.items.length < 1 ||
      input.items.length > 50
    ) {
      throw new BadRequestException('O pedido deve ter entre 1 e 50 itens.');
    }
    for (const item of input.items) {
      if (
        !item.productId ||
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        item.quantity > 100
      ) {
        throw new BadRequestException('Produto ou quantidade inválida.');
      }
    }
  }

  private channelPrefix(channel: DirectOrderInput['channel']) {
    if (channel === OrderChannel.DELIVERY) return 'D';
    if (channel === OrderChannel.TAKEAWAY) return 'R';
    return 'B';
  }

  private requireBranch(user: JwtPayload) {
    if (!user.branchId)
      throw new BadRequestException('Usuário sem filial ativa.');
    return user.branchId;
  }

  private json(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
