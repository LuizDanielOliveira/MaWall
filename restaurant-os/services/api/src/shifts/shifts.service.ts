import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BillStatus,
  CashRegisterStatus,
  OrderStatus,
  PaymentMethod,
  Prisma,
  ShiftStatus,
} from '@prisma/client';
import { formatDateTime } from '@restaurant-os/money-core';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { readBranchRegionalization } from '../settings/branch-regionalization';
import { CloseShiftDto, OpenShiftDto } from './dto/shift.dto';

@Injectable()
export class ShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
  ) {}

  async findCurrent(user: JwtPayload) {
    const branchId = this.getBranchId(user);
    const shift = await this.prisma.shift.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: ShiftStatus.OPEN,
      },
      orderBy: { openedAt: 'desc' },
    });
    return shift ? this.calculateSummary(user, shift) : null;
  }

  async findAll(user: JwtPayload) {
    const branchId = this.getBranchId(user);
    const shifts = await this.prisma.shift.findMany({
      where: { tenantId: user.tenantId, branchId },
      orderBy: { openedAt: 'desc' },
      take: 20,
    });
    return Promise.all(
      shifts.map((shift) => this.calculateSummary(user, shift)),
    );
  }

  async getSummary(user: JwtPayload, id: string) {
    const shift = await this.getShift(user, id);
    return this.calculateSummary(user, shift);
  }

  async open(user: JwtPayload, dto: OpenShiftDto) {
    const branchId = this.getBranchId(user);
    const [existing, regionalization] = await Promise.all([
      this.prisma.shift.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          status: ShiftStatus.OPEN,
        },
        select: { id: true },
      }),
      readBranchRegionalization(this.prisma, {
        tenantId: user.tenantId,
        branchId,
      }),
    ]);
    if (existing) {
      throw new ConflictException('Já existe um turno aberto nesta filial.');
    }

    let shift;
    try {
      shift = await this.prisma.$transaction(async (tx) => {
        const created = await tx.shift.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            name:
              this.normalizeText(dto.name) ??
              this.defaultShiftName(regionalization),
            status: ShiftStatus.OPEN,
            openedBy: user.sub,
            note: this.normalizeText(dto.note),
          },
        });
        await tx.cashRegister.updateMany({
          where: {
            tenantId: user.tenantId,
            branchId,
            status: CashRegisterStatus.OPEN,
            shiftId: null,
          },
          data: { shiftId: created.id },
        });
        return created;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Já existe um turno aberto nesta filial.');
      }
      throw error;
    }

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'shift.opened',
      entity: 'Shift',
      entityId: shift.id,
      after: this.toJson(shift),
    });
    this.emit(user, branchId, 'shift.opened', { shiftId: shift.id });
    return this.calculateSummary(user, shift);
  }

  async close(user: JwtPayload, id: string, dto: CloseShiftDto) {
    const branchId = this.getBranchId(user);
    const shift = await this.getShift(user, id);
    if (shift.status !== ShiftStatus.OPEN) {
      throw new BadRequestException('Este turno já foi fechado.');
    }
    const openCashRegister = await this.prisma.cashRegister.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        shiftId: shift.id,
        status: CashRegisterStatus.OPEN,
      },
      select: { id: true },
    });
    if (openCashRegister && !dto.force) {
      throw new BadRequestException(
        'Feche o caixa vinculado antes de encerrar o turno.',
      );
    }

    const closed = await this.prisma.shift.update({
      where: { id },
      data: {
        status: ShiftStatus.CLOSED,
        closedBy: user.sub,
        closedAt: new Date(),
        note: this.normalizeText(dto.note) ?? shift.note,
      },
    });
    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'shift.closed',
      entity: 'Shift',
      entityId: id,
      before: this.toJson(shift),
      after: this.toJson(closed),
      metadata: this.toJson({ forcedWithOpenCash: Boolean(openCashRegister) }),
    });
    this.emit(user, branchId, 'shift.closed', { shiftId: id });
    return this.calculateSummary(user, closed);
  }

  async calculateSummary(
    user: JwtPayload,
    shift: {
      id: string;
      tenantId: string;
      branchId: string;
      name: string | null;
      status: ShiftStatus;
      openedBy: string;
      closedBy: string | null;
      openedAt: Date;
      closedAt: Date | null;
      note: string | null;
      createdAt: Date;
      updatedAt: Date;
    },
  ) {
    const end = shift.closedAt ?? new Date();
    const [payments, bills, orders, cashRegisters, users] = await Promise.all([
      this.prisma.externalPaymentRecord.findMany({
        where: {
          tenantId: user.tenantId,
          branchId: shift.branchId,
          createdAt: { gte: shift.openedAt, lte: end },
        },
      }),
      this.prisma.bill.findMany({
        where: {
          tenantId: user.tenantId,
          branchId: shift.branchId,
          closedAt: { gte: shift.openedAt, lte: end },
        },
        select: {
          status: true,
          totalCents: true,
          discountCents: true,
        },
      }),
      this.prisma.order.findMany({
        where: {
          tenantId: user.tenantId,
          branchId: shift.branchId,
          createdAt: { gte: shift.openedAt, lte: end },
        },
        select: { status: true },
      }),
      this.prisma.cashRegister.findMany({
        where: { shiftId: shift.id },
        orderBy: { openedAt: 'asc' },
      }),
      this.prisma.user.findMany({
        where: {
          id: {
            in: [shift.openedBy, shift.closedBy].filter((id): id is string =>
              Boolean(id),
            ),
          },
        },
        select: { id: true, name: true, email: true },
      }),
    ]);
    const userMap = new Map(users.map((record) => [record.id, record]));
    const paymentSummary = Object.fromEntries(
      Object.values(PaymentMethod).map((method) => [
        method,
        {
          count: payments.filter((payment) => payment.method === method).length,
          amountCents: payments
            .filter((payment) => payment.method === method)
            .reduce((total, payment) => total + payment.amountCents, 0),
        },
      ]),
    );

    return {
      shift: {
        ...shift,
        openedByUser: userMap.get(shift.openedBy) ?? null,
        closedByUser: shift.closedBy
          ? (userMap.get(shift.closedBy) ?? null)
          : null,
      },
      period: { openedAt: shift.openedAt, closedAt: shift.closedAt },
      payments: paymentSummary,
      totals: {
        grossPaymentsCents: payments
          .filter((payment) => payment.method !== PaymentMethod.PENDING)
          .reduce((total, payment) => total + payment.amountCents, 0),
        closedBillsCount: bills.filter(
          (bill) => bill.status === BillStatus.CLOSED,
        ).length,
        salesCents: bills.reduce((total, bill) => total + bill.totalCents, 0),
        discountsCents: bills.reduce(
          (total, bill) => total + bill.discountCents,
          0,
        ),
        ordersCount: orders.length,
        cancelledOrdersCount: orders.filter(
          (order) => order.status === OrderStatus.CANCELLED,
        ).length,
        cashRegistersCount: cashRegisters.length,
        cashDifferenceCents: cashRegisters.reduce(
          (total, cashRegister) => total + (cashRegister.differenceCents ?? 0),
          0,
        ),
      },
      cashRegisters,
    };
  }

  private async getShift(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);
    const shift = await this.prisma.shift.findFirst({
      where: { id, tenantId: user.tenantId, branchId },
    });
    if (!shift) throw new NotFoundException('Turno não encontrado.');
    return shift;
  }

  private defaultShiftName(regionalization: {
    locale: string;
    timeZone: string;
  }) {
    return `Turno ${formatDateTime(new Date(), regionalization, {
      dateStyle: 'short',
    })}`;
  }

  private normalizeText(value?: string | null) {
    const normalized = value?.trim();
    return normalized || null;
  }

  private emit(
    user: JwtPayload,
    branchId: string,
    event: string,
    data: unknown,
  ) {
    this.realtimeService.emitToBranch(user.tenantId, branchId, event, data);
  }

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa.');
    }
    return user.branchId;
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
