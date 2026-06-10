import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BillStatus,
  KitchenTicketStatus,
  OrderStatus,
  PaymentMethod,
  Prisma,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { ApplyDiscountDto } from './dto/apply-discount.dto';
import { CloseBillDto } from './dto/close-bill.dto';
import { RegisterPaymentDto } from './dto/register-payment.dto';
import { RequestPaymentDto } from './dto/request-payment.dto';

@Injectable()
export class BillsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
  ) {}

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }

    return user.branchId;
  }

  async findBySession(user: JwtPayload, tableSessionId: string) {
    const branchId = this.getBranchId(user);

    const bill = await this.prisma.bill.findFirst({
      where: {
        tableSessionId,
        tenantId: user.tenantId,
        branchId,
      },
      include: this.billInclude(),
    });

    if (!bill) {
      throw new NotFoundException('Conta não encontrada');
    }

    return bill;
  }

  async findOne(user: JwtPayload, billId: string) {
    const branchId = this.getBranchId(user);

    const bill = await this.prisma.bill.findFirst({
      where: {
        id: billId,
        tenantId: user.tenantId,
        branchId,
      },
      include: this.billInclude(),
    });

    if (!bill) {
      throw new NotFoundException('Conta não encontrada');
    }

    return bill;
  }

  async recalculateBySession(user: JwtPayload, tableSessionId: string) {
    const branchId = this.getBranchId(user);

    const bill = await this.prisma.bill.findFirst({
      where: {
        tableSessionId,
        tenantId: user.tenantId,
        branchId,
      },
    });

    if (!bill) {
      throw new NotFoundException('Conta não encontrada');
    }

    await this.prisma.$transaction(async (tx) => {
      await this.recalculateBill(tx, bill.id);
    });

    const fullBill = await this.findOne(user, bill.id);

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      tableSessionId,
      'bill.updated',
      {
        bill: fullBill,
      },
    );

    return fullBill;
  }

  async requestPayment(
    user: JwtPayload,
    billId: string,
    dto: RequestPaymentDto,
  ) {
    const branchId = this.getBranchId(user);

    const bill = await this.getBillForAction(user.tenantId, branchId, billId);

    if (bill.status === BillStatus.CANCELLED) {
      throw new BadRequestException('Conta cancelada');
    }

    if (bill.status === BillStatus.PAID && bill.closedAt) {
      throw new BadRequestException('Conta já fechada');
    }

    if (bill.session.table.status === TableStatus.WAITING_PAYMENT) {
      throw new BadRequestException('A conta já foi solicitada');
    }

    const draftOrder = await this.prisma.order.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        tableSessionId: bill.tableSessionId,
        status: OrderStatus.DRAFT,
      },
      select: {
        id: true,
      },
    });

    if (draftOrder) {
      throw new BadRequestException(
        'Existe um pedido em rascunho. Envie ou resolva o pedido antes de solicitar a conta.',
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
          tableSessionId: bill.tableSessionId,
        },
      },
      select: {
        id: true,
      },
    });

    if (pendingProduction) {
      throw new BadRequestException(
        'Existem itens em produção ou aguardando entrega. Finalize a produção antes de solicitar a conta.',
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const recalculated = await this.recalculateBill(tx, bill.id);

      await tx.restaurantTable.update({
        where: { id: bill.session.tableId },
        data: {
          status: TableStatus.WAITING_PAYMENT,
        },
      });

      await tx.tableStatusHistory.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableId: bill.session.tableId,
          fromStatus: bill.session.table.status,
          toStatus: TableStatus.WAITING_PAYMENT,
          reason: dto.note ?? 'Cliente solicitou conta',
          createdBy: user.sub,
        },
      });

      await tx.tableSessionEvent.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: bill.tableSessionId,
          type: 'bill.payment_requested',
          message: dto.note ?? 'Conta solicitada',
          createdBy: user.sub,
          metadata: this.toJson({
            billId: bill.id,
            totalCents: recalculated.totalCents,
          }),
        },
      });

      return recalculated;
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'bill.payment_requested',
      entity: 'Bill',
      entityId: bill.id,
      after: this.toJson(updated),
    });

    const fullBill = await this.findOne(user, bill.id);

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'bill.payment_requested',
      {
        bill: fullBill,
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      bill.tableSessionId,
      'bill.updated',
      {
        bill: fullBill,
      },
    );

    return fullBill;
  }

  async applyDiscount(user: JwtPayload, billId: string, dto: ApplyDiscountDto) {
    const branchId = this.getBranchId(user);

    const bill = await this.getBillForAction(user.tenantId, branchId, billId);

    if (bill.status === BillStatus.CANCELLED) {
      throw new BadRequestException('Conta cancelada');
    }

    if (bill.closedAt) {
      throw new BadRequestException('Conta já fechada');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.bill.update({
        where: { id: bill.id },
        data: {
          discountCents: dto.discountCents,
        },
      });

      const recalculated = await this.recalculateBill(tx, bill.id);

      await tx.tableSessionEvent.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: bill.tableSessionId,
          type: 'bill.discount_applied',
          message: dto.note ?? 'Desconto aplicado',
          createdBy: user.sub,
          metadata: this.toJson({
            billId: bill.id,
            discountCents: dto.discountCents,
            totalCents: recalculated.totalCents,
          }),
        },
      });

      return recalculated;
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'bill.discount_applied',
      entity: 'Bill',
      entityId: bill.id,
      before: this.toJson({
        discountCents: bill.discountCents,
        totalCents: bill.totalCents,
      }),
      after: this.toJson(updated),
      metadata: this.toJson({
        note: dto.note ?? null,
      }),
    });

    const fullBill = await this.findOne(user, bill.id);

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'bill.discount_applied',
      {
        bill: fullBill,
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      bill.tableSessionId,
      'bill.updated',
      {
        bill: fullBill,
      },
    );

    return fullBill;
  }

  async registerPayment(
    user: JwtPayload,
    billId: string,
    dto: RegisterPaymentDto,
  ) {
    const branchId = this.getBranchId(user);

    if (dto.method === PaymentMethod.PENDING) {
      throw new BadRequestException('PENDING não é método de pagamento válido');
    }

    const bill = await this.getBillForAction(user.tenantId, branchId, billId);

    if (bill.status === BillStatus.CANCELLED) {
      throw new BadRequestException('Conta cancelada');
    }

    if (bill.closedAt) {
      throw new BadRequestException('Conta já fechada');
    }

    if (bill.session.table.status !== TableStatus.WAITING_PAYMENT) {
      throw new BadRequestException(
        'Solicite a conta antes de registrar um pagamento.',
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const recalculatedBefore = await this.recalculateBill(tx, bill.id);

      const remainingCents =
        recalculatedBefore.totalCents - recalculatedBefore.paidCents;

      if (remainingCents <= 0) {
        throw new BadRequestException('Conta já está paga');
      }

      if (dto.amountCents > remainingCents) {
        throw new BadRequestException(
          `Pagamento maior que o valor restante. Restante: ${remainingCents}`,
        );
      }

      await tx.externalPaymentRecord.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          billId: bill.id,
          method: dto.method,
          amountCents: dto.amountCents,
          note: dto.note ?? null,
          createdBy: user.sub,
        },
      });

      const recalculatedAfter = await this.recalculateBill(tx, bill.id);

      await tx.tableSessionEvent.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: bill.tableSessionId,
          type: 'bill.payment_registered',
          message: dto.note ?? 'Pagamento externo registrado',
          createdBy: user.sub,
          metadata: this.toJson({
            billId: bill.id,
            method: dto.method,
            amountCents: dto.amountCents,
            paidCents: recalculatedAfter.paidCents,
            totalCents: recalculatedAfter.totalCents,
            status: recalculatedAfter.status,
          }),
        },
      });

      return recalculatedAfter;
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'bill.payment_registered',
      entity: 'Bill',
      entityId: bill.id,
      after: this.toJson(updated),
      metadata: this.toJson({
        method: dto.method,
        amountCents: dto.amountCents,
      }),
    });

    const fullBill = await this.findOne(user, bill.id);

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'bill.payment_registered',
      {
        bill: fullBill,
      },
    );

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      bill.tableSessionId,
      'bill.updated',
      {
        bill: fullBill,
      },
    );

    return fullBill;
  }

  async close(user: JwtPayload, billId: string, dto: CloseBillDto) {
    const branchId = this.getBranchId(user);

    const bill = await this.getBillForAction(user.tenantId, branchId, billId);

    if (bill.status === BillStatus.CANCELLED) {
      throw new BadRequestException('Conta cancelada');
    }

    if (bill.closedAt) {
      throw new BadRequestException('Conta já fechada');
    }

    if (
      bill.session.table.status !== TableStatus.WAITING_PAYMENT &&
      !dto.force
    ) {
      throw new BadRequestException('Solicite a conta antes de fechá-la.');
    }

    const closed = await this.prisma.$transaction(async (tx) => {
      const recalculated = await this.recalculateBill(tx, bill.id);

      if (recalculated.status !== BillStatus.PAID && !dto.force) {
        throw new BadRequestException(
          'Conta ainda não está paga. Registre o pagamento antes de fechar.',
        );
      }

      const now = new Date();

      const updatedBill = await tx.bill.update({
        where: { id: bill.id },
        data: {
          status: BillStatus.PAID,
          closedBy: user.sub,
          closedAt: now,
        },
      });

      await tx.tableSessionEvent.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId: bill.tableSessionId,
          type: 'bill.closed',
          message: dto.note ?? 'Conta fechada',
          createdBy: user.sub,
          metadata: this.toJson({
            billId: bill.id,
            totalCents: recalculated.totalCents,
            paidCents: recalculated.paidCents,
            force: dto.force ?? false,
          }),
        },
      });

      return updatedBill;
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'bill.closed',
      entity: 'Bill',
      entityId: bill.id,
      before: this.toJson(bill),
      after: this.toJson(closed),
      metadata: this.toJson({
        force: dto.force ?? false,
      }),
    });

    const fullBill = await this.findOne(user, bill.id);

    this.realtimeService.emitToBranch(user.tenantId, branchId, 'bill.closed', {
      bill: fullBill,
    });

    this.realtimeService.emitToSession(
      user.tenantId,
      branchId,
      bill.tableSessionId,
      'bill.updated',
      {
        bill: fullBill,
      },
    );

    return fullBill;
  }

  private async getBillForAction(
    tenantId: string,
    branchId: string,
    billId: string,
  ) {
    const bill = await this.prisma.bill.findFirst({
      where: {
        id: billId,
        tenantId,
        branchId,
      },
      include: this.billInclude(),
    });

    if (!bill) {
      throw new NotFoundException('Conta não encontrada');
    }

    if (bill.session.status !== TableSessionStatus.OPEN) {
      throw new BadRequestException('Sessão da mesa não está aberta');
    }

    return bill;
  }

  private async recalculateBill(tx: Prisma.TransactionClient, billId: string) {
    const bill = await tx.bill.findUnique({
      where: { id: billId },
      include: {
        items: true,
        payments: true,
      },
    });

    if (!bill) {
      throw new BadRequestException('Conta não encontrada');
    }

    if (bill.status === BillStatus.CANCELLED) {
      return bill;
    }

    const subtotalCents = bill.items.reduce(
      (total, item) => total + item.totalCents,
      0,
    );

    const totalCents = Math.max(
      subtotalCents + bill.serviceFeeCents - bill.discountCents,
      0,
    );

    const paidCents = bill.payments.reduce(
      (total, payment) => total + payment.amountCents,
      0,
    );

    const status =
      paidCents <= 0
        ? BillStatus.OPEN
        : paidCents < totalCents
          ? BillStatus.PARTIALLY_PAID
          : BillStatus.PAID;

    return tx.bill.update({
      where: { id: billId },
      data: {
        subtotalCents,
        totalCents,
        paidCents,
        status,
      },
    });
  }

  private billInclude() {
    return {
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
    } satisfies Prisma.BillInclude;
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
