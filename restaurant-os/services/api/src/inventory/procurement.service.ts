import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PurchaseOrderStatus } from '@prisma/client';
import {
  MAX_MONEY_INPUT_CENTS,
  MoneyInvariantError,
  assertCents,
  checkedAddCents,
} from '@restaurant-os/money-core';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import {
  lockCurrentAiActionLease,
  markAiActionEffectCommitted,
  type AiActionLease,
} from '../database/ai-action-lease';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { CreatePurchaseOrderDto } from './dto/purchase-order.dto';
import { CreateSupplierDto, UpdateSupplierDto } from './dto/supplier.dto';
import { StockService } from './stock.service';

@Injectable()
export class ProcurementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stockService: StockService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
  ) {}

  async findSuppliers(user: JwtPayload) {
    const branchId = this.getBranchId(user);
    return this.prisma.supplier.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
      },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      include: {
        _count: { select: { purchaseOrders: true } },
      },
    });
  }

  async createSupplier(user: JwtPayload, dto: CreateSupplierDto) {
    const branchId = this.getBranchId(user);
    const name = dto.name.trim();
    await this.ensureUniqueSupplierName(user.tenantId, branchId, name);
    const supplier = await this.prisma.supplier.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        name,
        phone: this.normalizeText(dto.phone),
        email: this.normalizeText(dto.email),
        document: this.normalizeText(dto.document),
        notes: this.normalizeText(dto.notes),
        isActive: dto.isActive ?? true,
      },
    });
    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'supplier.created',
      entity: 'Supplier',
      entityId: supplier.id,
      after: this.toJson(supplier),
    });
    this.emit(user, branchId, 'supplier.created', { supplier });
    return supplier;
  }

  async updateSupplier(user: JwtPayload, id: string, dto: UpdateSupplierDto) {
    const branchId = this.getBranchId(user);
    const current = await this.prisma.supplier.findFirst({
      where: { id, tenantId: user.tenantId, branchId },
    });
    if (!current) throw new NotFoundException('Fornecedor não encontrado');
    const name = dto.name?.trim();
    if (name && name.toLocaleLowerCase() !== current.name.toLocaleLowerCase()) {
      await this.ensureUniqueSupplierName(user.tenantId, branchId, name, id);
    }
    const supplier = await this.prisma.supplier.update({
      where: { id },
      data: {
        ...(name !== undefined ? { name } : {}),
        ...(dto.phone !== undefined
          ? { phone: this.normalizeText(dto.phone) }
          : {}),
        ...(dto.email !== undefined
          ? { email: this.normalizeText(dto.email) }
          : {}),
        ...(dto.document !== undefined
          ? { document: this.normalizeText(dto.document) }
          : {}),
        ...(dto.notes !== undefined
          ? { notes: this.normalizeText(dto.notes) }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });
    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'supplier.updated',
      entity: 'Supplier',
      entityId: id,
      before: this.toJson(current),
      after: this.toJson(supplier),
    });
    this.emit(user, branchId, 'supplier.updated', { supplier });
    return supplier;
  }

  async findPurchaseOrders(user: JwtPayload) {
    const branchId = this.getBranchId(user);
    const records = await this.prisma.purchaseOrder.findMany({
      where: { tenantId: user.tenantId, branchId },
      orderBy: { createdAt: 'desc' },
      include: {
        supplier: true,
        items: {
          include: { ingredient: true },
        },
      },
    });
    return records.map((record) => this.serializePurchaseOrder(record));
  }

  async createPurchaseOrder(
    user: JwtPayload,
    dto: CreatePurchaseOrderDto,
    options?: {
      /** DRAFT = sugestão para revisão do comprador (ação de IA). */
      status?: Extract<PurchaseOrderStatus, 'DRAFT' | 'ORDERED'>;
      actionLease?: AiActionLease;
    },
  ) {
    const branchId = this.getBranchId(user);
    if (dto.supplierId) {
      const supplier = await this.prisma.supplier.findFirst({
        where: {
          id: dto.supplierId,
          tenantId: user.tenantId,
          branchId,
          isActive: true,
        },
      });
      if (!supplier) throw new BadRequestException('Fornecedor inválido');
    }

    const ingredientIds = dto.items.map((item) => item.ingredientId);
    const ingredients = await this.prisma.ingredient.findMany({
      where: {
        id: { in: ingredientIds },
        tenantId: user.tenantId,
        branchId,
        isActive: true,
      },
      select: { id: true },
    });
    if (ingredients.length !== ingredientIds.length) {
      throw new BadRequestException(
        'Um ou mais ingredientes não pertencem a esta filial',
      );
    }

    let itemTotals: number[];
    let totalCents: number;
    try {
      itemTotals = dto.items.map((item) =>
        assertCents(
          Number(
            new Prisma.Decimal(item.quantity)
              .mul(item.unitCostCents)
              .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP),
          ),
          { maxCents: MAX_MONEY_INPUT_CENTS },
          'purchase item total',
        ),
      );
      totalCents = checkedAddCents(itemTotals, {
        maxCents: MAX_MONEY_INPUT_CENTS,
      });
    } catch (error) {
      if (error instanceof MoneyInvariantError) {
        throw new BadRequestException(
          'O total do pedido de compra excede o limite monetário permitido.',
        );
      }
      throw error;
    }
    const actionLease = options?.actionLease;
    const purchaseOrder = await this.prisma.$transaction(async (tx) => {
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

      const created = await tx.purchaseOrder.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          supplierId: dto.supplierId ?? null,
          status: options?.status ?? PurchaseOrderStatus.ORDERED,
          totalCents,
          notes: this.normalizeText(dto.notes),
          createdBy: user.sub,
          items: {
            create: dto.items.map((item, index) => ({
              ingredientId: item.ingredientId,
              quantity: item.quantity,
              unitCostCents: item.unitCostCents,
              totalCents: itemTotals[index],
            })),
          },
        },
        include: {
          supplier: true,
          items: { include: { ingredient: true } },
        },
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

      return created;
    });
    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'purchase_order.created',
      entity: 'PurchaseOrder',
      entityId: purchaseOrder.id,
      after: this.toJson(purchaseOrder),
    });
    this.emit(user, branchId, 'purchase_order.created', { purchaseOrder });
    return this.serializePurchaseOrder(purchaseOrder);
  }

  async receivePurchaseOrder(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);
    const result = await this.prisma.$transaction(async (tx) => {
      const purchaseOrder = await tx.purchaseOrder.findFirst({
        where: {
          id,
          tenantId: user.tenantId,
          branchId,
        },
        include: {
          supplier: true,
          items: { include: { ingredient: true } },
        },
      });
      if (!purchaseOrder) {
        throw new NotFoundException('Pedido de compra não encontrado');
      }
      if (
        purchaseOrder.status === PurchaseOrderStatus.RECEIVED ||
        purchaseOrder.status === PurchaseOrderStatus.CANCELLED
      ) {
        throw new BadRequestException(
          purchaseOrder.status === PurchaseOrderStatus.RECEIVED
            ? 'Este pedido de compra já foi recebido'
            : 'Pedido de compra cancelado não pode ser recebido',
        );
      }

      const stockResults = [];
      for (const item of purchaseOrder.items) {
        const remaining = item.quantity.minus(item.receivedQuantity);
        if (remaining.lte(0)) continue;
        stockResults.push(
          await this.stockService.receivePurchaseItem(tx, user, {
            purchaseOrderId: purchaseOrder.id,
            purchaseOrderItemId: item.id,
            ingredientId: item.ingredientId,
            quantity: remaining,
            unitCostCents: item.unitCostCents,
          }),
        );
        await tx.purchaseOrderItem.update({
          where: { id: item.id },
          data: { receivedQuantity: item.quantity },
        });
      }

      const updated = await tx.purchaseOrder.update({
        where: { id },
        data: {
          status: PurchaseOrderStatus.RECEIVED,
          receivedAt: new Date(),
        },
        include: {
          supplier: true,
          items: { include: { ingredient: true } },
        },
      });
      return { purchaseOrder: updated, stockResults };
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'purchase_order.received',
      entity: 'PurchaseOrder',
      entityId: id,
      after: this.toJson(result),
    });
    this.emit(user, branchId, 'purchase_order.received', {
      purchaseOrderId: id,
    });
    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'stock.updated',
      {
        reason: 'PURCHASE',
        purchaseOrderId: id,
      },
    );
    return this.serializePurchaseOrder(result.purchaseOrder);
  }

  private serializePurchaseOrder<
    T extends {
      items: Array<{
        quantity: Prisma.Decimal;
        receivedQuantity: Prisma.Decimal;
        ingredient: {
          currentStock: Prisma.Decimal;
          minimumStock: Prisma.Decimal;
          [key: string]: unknown;
        };
        [key: string]: unknown;
      }>;
    },
  >(record: T) {
    return {
      ...record,
      items: record.items.map((item) => ({
        ...item,
        quantity: Number(item.quantity),
        receivedQuantity: Number(item.receivedQuantity),
        ingredient: {
          ...item.ingredient,
          currentStock: Number(item.ingredient.currentStock),
          minimumStock: Number(item.ingredient.minimumStock),
        },
      })),
    };
  }

  private async ensureUniqueSupplierName(
    tenantId: string,
    branchId: string,
    name: string,
    ignoreId?: string,
  ) {
    const duplicate = await this.prisma.supplier.findFirst({
      where: {
        tenantId,
        branchId,
        name: { equals: name, mode: 'insensitive' },
        ...(ignoreId ? { NOT: { id: ignoreId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException('Já existe um fornecedor com esse nome');
    }
  }

  private emit(
    user: JwtPayload,
    branchId: string,
    event: string,
    data: unknown,
  ) {
    this.realtimeService.emitToBranch(user.tenantId, branchId, event, data);
  }

  private normalizeText(value?: string | null) {
    const normalized = value?.trim();
    return normalized || null;
  }

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return user.branchId;
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
