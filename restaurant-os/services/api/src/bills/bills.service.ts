import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  BillStatus,
  IdempotencyKeyStatus,
  KitchenTicketStatus,
  OrderStatus,
  PaymentMethod,
  Prisma,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import {
  type AiActionLease,
  lockCurrentAiActionLease,
  markAiActionEffectCommitted,
} from '../database/ai-action-lease';
import { PrismaService } from '../database/prisma.service';
import {
  lockBillForUpdate,
  lockOpenCashRegisterForPayment,
} from '../database/transaction-locks';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { StockService } from '../inventory/stock.service';
import {
  DomainEventsService,
  NOOP_DOMAIN_EVENTS,
} from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { requireIdempotencyKey } from '../domain-events/idempotency-key';
import { ApplyDiscountDto } from './dto/apply-discount.dto';
import { BillQueryDto, BillSortMode } from './dto/bill-query.dto';
import { CloseBillDto } from './dto/close-bill.dto';
import { RegisterPaymentDto } from './dto/register-payment.dto';
import { RequestPaymentDto } from './dto/request-payment.dto';

const PERMANENT_PAYMENT_IDEMPOTENCY_EXPIRY = new Date(
  '9999-12-31T23:59:59.999Z',
);

const paymentMethodSearchTerms: Record<PaymentMethod, string[]> = {
  CASH: ['cash', 'dinheiro'],
  CREDIT_MACHINE: ['credit_machine', 'credito', 'cartao credito'],
  DEBIT_MACHINE: ['debit_machine', 'debito', 'cartao debito'],
  PIX_EXTERNAL: ['pix_external', 'pix'],
  VOUCHER: ['voucher', 'vale'],
  COURTESY: ['courtesy', 'cortesia'],
  PENDING: ['pending', 'pendente'],
};

@Injectable()
export class BillsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
    private readonly settingsService: SettingsService,
    private readonly stockService: StockService,
    private readonly domainEventsService: DomainEventsService = NOOP_DOMAIN_EVENTS,
    @Optional()
    private readonly idempotencyService?: IdempotencyService,
  ) {}

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }

    return user.branchId;
  }

  async findAll(user: JwtPayload, query: BillQueryDto = new BillQueryDto()) {
    const branchId = this.getBranchId(user);
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const search = query.search?.trim();
    const normalizedSearch = search
      ?.normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    const paymentMethods = search
      ? Object.values(PaymentMethod).filter((method) =>
          paymentMethodSearchTerms[method].some((term) =>
            term.includes(normalizedSearch ?? ''),
          ),
        )
      : [];
    const where: Prisma.BillWhereInput = {
      tenantId: user.tenantId,
      branchId,
      ...(query.status ? { status: query.status } : {}),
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
      ...(search
        ? {
            OR: [
              {
                id: {
                  contains: search,
                  mode: 'insensitive',
                },
              },
              {
                tableSessionId: {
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
                order: {
                  OR: [
                    { code: { contains: search, mode: 'insensitive' } },
                    { customerName: { contains: search, mode: 'insensitive' } },
                    {
                      customerPhone: { contains: search, mode: 'insensitive' },
                    },
                    {
                      delivery: {
                        addressLine: { contains: search, mode: 'insensitive' },
                      },
                    },
                  ],
                },
              },
              ...(paymentMethods.length > 0
                ? [
                    {
                      payments: {
                        some: {
                          method: {
                            in: paymentMethods,
                          },
                        },
                      },
                    } satisfies Prisma.BillWhereInput,
                  ]
                : []),
            ],
          }
        : {}),
    };

    if (query.sort === BillSortMode.REMAINING) {
      const [summaries, total] = await this.prisma.$transaction([
        this.prisma.bill.findMany({
          where,
          select: {
            id: true,
            totalCents: true,
            paidCents: true,
            createdAt: true,
          },
        }),
        this.prisma.bill.count({ where }),
      ]);
      const pageIds = summaries
        .sort(
          (a, b) =>
            b.totalCents - b.paidCents - (a.totalCents - a.paidCents) ||
            b.createdAt.getTime() - a.createdAt.getTime(),
        )
        .slice((page - 1) * limit, page * limit)
        .map((bill) => bill.id);
      const records = await this.prisma.bill.findMany({
        where: { id: { in: pageIds } },
        include: this.billInclude(),
      });
      const recordById = new Map(records.map((bill) => [bill.id, bill]));

      return {
        data: pageIds
          .map((id) => recordById.get(id))
          .filter((bill): bill is NonNullable<typeof bill> => Boolean(bill)),
        total,
        page,
        limit,
      };
    }

    const orderBy: Prisma.BillOrderByWithRelationInput[] =
      query.sort === BillSortMode.OLDEST
        ? [{ createdAt: 'asc' }]
        : query.sort === BillSortMode.HIGHEST
          ? [{ totalCents: 'desc' }, { createdAt: 'desc' }]
          : query.sort === BillSortMode.LOWEST
            ? [{ totalCents: 'asc' }, { createdAt: 'desc' }]
            : query.sort === BillSortMode.TABLE
              ? [{ session: { table: { code: 'asc' } } }, { createdAt: 'desc' }]
              : query.sort === BillSortMode.STATUS
                ? [{ status: 'asc' }, { createdAt: 'desc' }]
                : [{ createdAt: 'desc' }];

    const [data, total] = await this.prisma.$transaction([
      this.prisma.bill.findMany({
        where,
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
        include: this.billInclude(),
      }),
      this.prisma.bill.count({ where }),
    ]);

    return {
      data,
      total,
      page,
      limit,
    };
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
      await this.recalculateBill(tx, bill.id, user.tenantId, branchId);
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
    actionLease?: AiActionLease,
  ) {
    const branchId = this.getBranchId(user);

    const bill = await this.getBillForAction(user.tenantId, branchId, billId);

    if (bill.status === BillStatus.CANCELLED) {
      throw new BadRequestException('Conta cancelada');
    }

    if (bill.status === BillStatus.CLOSED || bill.closedAt) {
      throw new BadRequestException('Conta já fechada');
    }

    if (bill.status !== BillStatus.OPEN) {
      throw new BadRequestException('A conta já foi solicitada');
    }

    if (!bill.session || !bill.tableSessionId) {
      throw new BadRequestException(
        'A conta deste canal já nasce em recebimento.',
      );
    }

    const session = bill.session;
    const tableSessionId = bill.tableSessionId;

    const draftOrder = await this.prisma.order.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        tableSessionId,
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

    // Config da filial: bloquear solicitar conta com produção pendente, se exigido.
    const billSettings = await this.settingsService.ensureBranchSettings(
      user.tenantId,
      branchId,
    );
    if (billSettings.blockBillRequestWithPendingProduction) {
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
            tableSessionId,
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

      const recalculated = await this.recalculateBill(
        tx,
        bill.id,
        user.tenantId,
        branchId,
      );
      if (recalculated.status !== BillStatus.OPEN) {
        throw new BadRequestException('A conta já foi solicitada');
      }
      const nextStatus =
        recalculated.totalCents <= recalculated.paidCents
          ? BillStatus.PAID
          : BillStatus.PAYMENT_REQUESTED;

      await tx.bill.update({
        where: { id: bill.id },
        data: {
          status: nextStatus,
        },
      });

      await tx.restaurantTable.update({
        where: { id: session.tableId },
        data: {
          status: TableStatus.WAITING_PAYMENT,
        },
      });

      await tx.tableStatusHistory.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableId: session.tableId,
          fromStatus: session.table.status,
          toStatus: TableStatus.WAITING_PAYMENT,
          reason: dto.note ?? 'Cliente solicitou conta',
          createdBy: user.sub,
        },
      });

      await tx.tableSessionEvent.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId,
          type: 'bill.payment_requested',
          message: dto.note ?? 'Conta solicitada',
          createdBy: user.sub,
          metadata: this.toJson({
            billId: bill.id,
            totalCents: recalculated.totalCents,
          }),
        },
      });

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Bill',
        aggregateId: bill.id,
        correlationId: tableSessionId,
        causationId: actionLease?.executionId,
        eventType: 'bill.payment_requested',
        payload: this.toJson({
          billId: bill.id,
          tableSessionId,
          status: nextStatus,
          totalCents: recalculated.totalCents,
          paidCents: recalculated.paidCents,
        }),
        metadata: this.toJson({ source: 'BillsService.requestPayment' }),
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
          'Não foi possível confirmar atomicamente a ação de IA.',
        );
      }

      return {
        ...recalculated,
        status: nextStatus,
      };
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

  async resume(user: JwtPayload, billId: string) {
    const branchId = this.getBranchId(user);

    const bill = await this.getBillForAction(user.tenantId, branchId, billId);

    if (!bill.session || !bill.tableSessionId) {
      throw new BadRequestException(
        'Contas de balcão, retirada e entrega não podem retomar consumo.',
      );
    }

    const session = bill.session;
    const tableSessionId = bill.tableSessionId;

    if (bill.status === BillStatus.CANCELLED) {
      throw new BadRequestException('Conta cancelada');
    }

    if (bill.status === BillStatus.CLOSED || bill.closedAt) {
      throw new BadRequestException('Conta jÃ¡ fechada');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.recalculateBill(tx, bill.id, user.tenantId, branchId);

      const resumedBill = await tx.bill.update({
        where: { id: bill.id },
        data: {
          status: BillStatus.OPEN,
        },
      });

      if (session.table.status === TableStatus.WAITING_PAYMENT) {
        await tx.restaurantTable.update({
          where: { id: session.tableId },
          data: {
            status: TableStatus.OCCUPIED,
          },
        });

        await tx.tableStatusHistory.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            tableId: session.tableId,
            fromStatus: session.table.status,
            toStatus: TableStatus.OCCUPIED,
            reason: 'Conta retomada para novo consumo',
            createdBy: user.sub,
          },
        });
      }

      await tx.tableSessionEvent.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          tableSessionId,
          type: 'bill.resumed',
          message: 'Conta retomada para novo consumo',
          createdBy: user.sub,
          metadata: this.toJson({
            billId: bill.id,
            previousStatus: bill.status,
          }),
        },
      });

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Bill',
        aggregateId: bill.id,
        correlationId: tableSessionId,
        eventType: 'bill.resumed',
        payload: this.toJson({
          billId: bill.id,
          tableSessionId,
          previousStatus: bill.status,
        }),
        metadata: this.toJson({ source: 'BillsService.resume' }),
        createdBy: user.sub,
      });

      return resumedBill;
    });

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'bill.resumed',
      entity: 'Bill',
      entityId: bill.id,
      before: this.toJson(bill),
      after: this.toJson(updated),
    });

    const fullBill = await this.findOne(user, bill.id);

    this.realtimeService.emitToBranch(user.tenantId, branchId, 'bill.resumed', {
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

  async applyDiscount(user: JwtPayload, billId: string, dto: ApplyDiscountDto) {
    const branchId = this.getBranchId(user);

    const bill = await this.getBillForAction(user.tenantId, branchId, billId);

    if (bill.status === BillStatus.CANCELLED) {
      throw new BadRequestException('Conta cancelada');
    }

    if (bill.status === BillStatus.CLOSED || bill.closedAt) {
      throw new BadRequestException('Conta já fechada');
    }

    // Config da filial: desconto só vale se habilitado, com motivo (se exigido)
    // e dentro do limite percentual configurado.
    const settings = await this.settingsService.ensureBranchSettings(
      user.tenantId,
      branchId,
    );
    if (!settings.allowDiscounts) {
      throw new BadRequestException(
        'Descontos estão desabilitados nas configurações da filial.',
      );
    }
    if (settings.requireDiscountReason && !dto.note?.trim()) {
      throw new BadRequestException('Informe o motivo do desconto.');
    }
    const subtotalCents = bill.items.reduce(
      (total, item) => total + item.totalCents,
      0,
    );
    const discountPercent =
      subtotalCents > 0 ? (dto.discountCents / subtotalCents) * 100 : 0;
    if (discountPercent > settings.defaultDiscountLimitPercent) {
      throw new BadRequestException(
        `Desconto de ${Math.round(discountPercent)}% excede o limite de ${settings.defaultDiscountLimitPercent}% permitido nas configurações.`,
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.bill.update({
        where: { id: bill.id },
        data: {
          discountCents: dto.discountCents,
        },
      });

      const recalculated = await this.recalculateBill(
        tx,
        bill.id,
        user.tenantId,
        branchId,
      );

      if (bill.tableSessionId) {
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
      }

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
    idempotencyKey: unknown,
  ) {
    const branchId = this.getBranchId(user);
    const key = requireIdempotencyKey(idempotencyKey);

    if (this.idempotencyService) {
      return this.idempotencyService.run({
        tenantId: user.tenantId,
        branchId,
        scope: 'bill.register-payment',
        key,
        request: {
          billId,
          dto,
        },
        expiresAt: PERMANENT_PAYMENT_IDEMPOTENCY_EXPIRY,
        resourceType: 'Bill',
        resourceId: billId,
        serializeResult: (result) => ({ billId: result.id }),
        replayResult: () => this.findOne(user, billId),
        recoverResult: ({ id }) =>
          this.recoverRegisteredPayment(user, billId, branchId, id),
        handler: ({ id }) =>
          this.registerPaymentInternal(user, billId, dto, branchId, id),
      });
    }

    throw new ServiceUnavailableException(
      'Journal de idempotência indisponível para registrar pagamentos.',
    );
  }

  private async recoverRegisteredPayment(
    user: JwtPayload,
    billId: string,
    branchId: string,
    idempotencyKeyId: string,
  ) {
    const payment = await this.prisma.externalPaymentRecord.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        idempotencyKeyId,
      },
      select: { id: true, billId: true },
    });
    if (!payment) return null;
    if (payment.billId !== billId) {
      throw new ConflictException({
        code: 'PAYMENT_IDEMPOTENCY_EFFECT_CONFLICT',
        message:
          'O comando idempotente esta vinculado a outra conta. Escale para investigacao antes de tentar novamente.',
      });
    }
    return { result: await this.findOne(user, billId) };
  }

  private async registerPaymentInternal(
    user: JwtPayload,
    billId: string,
    dto: RegisterPaymentDto,
    branchId: string,
    idempotencyKeyId: string,
  ) {
    const bill = await this.getBillForAction(user.tenantId, branchId, billId);

    if (bill.status === BillStatus.CANCELLED) {
      throw new BadRequestException('Conta cancelada');
    }

    if (bill.status === BillStatus.CLOSED || bill.closedAt) {
      throw new BadRequestException('Conta já fechada');
    }

    if (
      bill.status !== BillStatus.PAYMENT_REQUESTED &&
      bill.status !== BillStatus.PARTIALLY_PAID
    ) {
      throw new BadRequestException(
        'Solicite a conta antes de registrar um pagamento.',
      );
    }

    const settings = await this.settingsService.ensureBranchSettings(
      user.tenantId,
      branchId,
    );

    // Config da filial: cortesia só é permitida se habilitada.
    if (dto.method === PaymentMethod.COURTESY && !settings.allowCourtesy) {
      throw new BadRequestException(
        'Cortesia está desabilitada nas configurações da filial.',
      );
    }
    if (
      dto.method === PaymentMethod.COURTESY &&
      settings.requireCourtesyReason &&
      !dto.note?.trim()
    ) {
      throw new BadRequestException('Informe o motivo da cortesia.');
    }

    let linkedCashRegisterId: string | null = null;
    let creditedAmountCents = 0;
    let changeAmountCents = 0;
    const updated = await this.prisma.$transaction(async (tx) => {
      const lockedCommand = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT "id"
          FROM "IdempotencyKey"
          WHERE "id" = ${idempotencyKeyId}
            AND "tenantId" = ${user.tenantId}
            AND "branchId" = ${branchId}
            AND "scope" = 'bill.register-payment'
            AND "status" = 'IN_PROGRESS'
          FOR UPDATE`,
      );
      if (lockedCommand.length !== 1) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_COMMAND_NOT_EXECUTABLE',
          message:
            'O comando de pagamento nao esta mais executavel. Consulte a conta antes de criar uma nova intencao.',
        });
      }
      const recalculatedBefore = await this.recalculateBill(
        tx,
        bill.id,
        user.tenantId,
        branchId,
      );
      if (
        recalculatedBefore.status === BillStatus.CANCELLED ||
        recalculatedBefore.status === BillStatus.CLOSED ||
        recalculatedBefore.closedAt
      ) {
        throw new BadRequestException('Conta não aceita mais pagamentos');
      }
      if (
        recalculatedBefore.status !== BillStatus.PAYMENT_REQUESTED &&
        recalculatedBefore.status !== BillStatus.PARTIALLY_PAID
      ) {
        throw new BadRequestException(
          'Solicite a conta antes de registrar um pagamento.',
        );
      }

      const openCashRegister = await lockOpenCashRegisterForPayment(
        tx,
        user.tenantId,
        branchId,
      );
      linkedCashRegisterId = openCashRegister?.id ?? null;

      // Config da filial: bloquear pagamento sem caixa aberto, se exigido.
      if (!openCashRegister && settings.requireOpenCashRegisterForPayments) {
        throw new BadRequestException(
          'É necessário um caixa aberto para registrar pagamentos. Abra o caixa ou desative a exigência nas Configurações.',
        );
      }

      const remainingCents =
        recalculatedBefore.totalCents - recalculatedBefore.paidCents;

      if (remainingCents <= 0) {
        throw new BadRequestException('Conta já está paga');
      }

      // Config da filial: pagamento maior que o restante só com troco habilitado.
      if (dto.amountCents > remainingCents && !settings.allowOverpayment) {
        throw new BadRequestException(
          `Pagamento maior que o valor restante. Restante: ${this.formatMoney(remainingCents)}.`,
        );
      }
      if (
        dto.amountCents > remainingCents &&
        dto.method !== PaymentMethod.CASH
      ) {
        throw new BadRequestException(
          'Pagamento acima do restante só é permitido em dinheiro, para cálculo de troco.',
        );
      }

      // Config da filial: pagamento parcial só se habilitado.
      if (dto.amountCents < remainingCents && !settings.allowPartialPayments) {
        throw new BadRequestException(
          `Pagamento parcial está desabilitado. Registre o valor total. Restante: ${this.formatMoney(remainingCents)}.`,
        );
      }

      const creditedCents = Math.min(dto.amountCents, remainingCents);
      const changeCents = Math.max(0, dto.amountCents - creditedCents);
      creditedAmountCents = creditedCents;
      changeAmountCents = changeCents;

      await tx.externalPaymentRecord.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          billId: bill.id,
          idempotencyKeyId,
          cashRegisterId: openCashRegister?.id ?? null,
          method: dto.method,
          amountCents: creditedCents,
          tenderedCents: dto.amountCents,
          changeCents,
          note: dto.note ?? null,
          createdBy: user.sub,
        },
      });

      const recalculatedAfter = await this.recalculateBill(
        tx,
        bill.id,
        user.tenantId,
        branchId,
      );

      if (bill.tableSessionId) {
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
              amountCents: creditedCents,
              tenderedCents: dto.amountCents,
              changeCents,
              paidCents: recalculatedAfter.paidCents,
              totalCents: recalculatedAfter.totalCents,
              status: recalculatedAfter.status,
              cashRegisterId: openCashRegister?.id ?? null,
            }),
          },
        });
      }

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Bill',
        aggregateId: bill.id,
        correlationId: bill.tableSessionId,
        eventType: 'bill.payment_registered',
        payload: this.toJson({
          billId: bill.id,
          tableSessionId: bill.tableSessionId,
          method: dto.method,
          amountCents: creditedCents,
          tenderedCents: dto.amountCents,
          changeCents,
          paidCents: recalculatedAfter.paidCents,
          totalCents: recalculatedAfter.totalCents,
          status: recalculatedAfter.status,
          cashRegisterId: openCashRegister?.id ?? null,
        }),
        metadata: this.toJson({
          source: 'BillsService.registerPayment',
          tableSessionId: bill.tableSessionId,
        }),
        createdBy: user.sub,
      });

      const finalized = await tx.idempotencyKey.updateMany({
        where: {
          id: idempotencyKeyId,
          tenantId: user.tenantId,
          branchId,
          scope: 'bill.register-payment',
          status: IdempotencyKeyStatus.IN_PROGRESS,
        },
        data: {
          status: IdempotencyKeyStatus.COMPLETED,
          response: this.toJson({ billId: bill.id }),
          resourceType: 'Bill',
          resourceId: bill.id,
        },
      });
      if (finalized.count !== 1) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_COMMAND_FINALIZATION_RACE',
          message:
            'O comando mudou durante o pagamento; a transacao foi revertida com seguranca.',
        });
      }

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
        amountCents: creditedAmountCents,
        tenderedCents: dto.amountCents,
        changeCents: changeAmountCents,
        cashRegisterId: linkedCashRegisterId,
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

    this.realtimeService.emitToBranch(
      user.tenantId,
      branchId,
      'cash_register.payment_recorded',
      {
        billId: bill.id,
        method: dto.method,
        amountCents: dto.amountCents,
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

    if (bill.status === BillStatus.CLOSED || bill.closedAt) {
      throw new BadRequestException('Conta já fechada');
    }

    if (
      bill.session &&
      bill.session.table.status !== TableStatus.WAITING_PAYMENT
    ) {
      throw new BadRequestException('Solicite a conta antes de fechá-la.');
    }

    const closed = await this.prisma.$transaction(async (tx) => {
      const recalculated = await this.recalculateBill(
        tx,
        bill.id,
        user.tenantId,
        branchId,
      );

      if (recalculated.status !== BillStatus.PAID) {
        const remainingCents = Math.max(
          recalculated.totalCents - recalculated.paidCents,
          0,
        );
        throw new BadRequestException(
          `Conta ainda não está paga. Registre o pagamento antes de fechar. Restante: ${this.formatMoney(remainingCents)}.`,
        );
      }

      const now = new Date();

      const updatedBill = await tx.bill.update({
        where: { id: bill.id },
        data: {
          status: BillStatus.CLOSED,
          closedBy: user.sub,
          closedAt: now,
        },
      });

      // Config da filial: baixar estoque ao fechar a conta, se for esse o momento.
      const sessionItems = await tx.orderItem.findMany({
        where: {
          order: {
            ...(bill.orderId
              ? { id: bill.orderId }
              : { tableSessionId: bill.tableSessionId }),
            tenantId: user.tenantId,
            branchId,
          },
        },
        select: { id: true },
      });
      await this.stockService.consumeOrderItemsAtTiming(
        tx,
        user,
        sessionItems.map((item) => item.id),
        'ON_BILL_CLOSED',
      );

      if (bill.tableSessionId) {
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
      }

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'Bill',
        aggregateId: bill.id,
        correlationId: bill.tableSessionId,
        eventType: 'bill.closed',
        payload: this.toJson({
          billId: bill.id,
          tableSessionId: bill.tableSessionId,
          status: updatedBill.status,
          closedAt: now,
        }),
        metadata: this.toJson({
          source: 'BillsService.close',
          tableSessionId: bill.tableSessionId,
        }),
        createdBy: user.sub,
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

    if (bill.session && bill.session.status !== TableSessionStatus.OPEN) {
      throw new BadRequestException('Sessão da mesa não está aberta');
    }

    return bill;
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
        payments: true,
      },
    });

    if (!bill) {
      throw new BadRequestException('Conta não encontrada');
    }

    if (
      bill.status === BillStatus.CANCELLED ||
      bill.status === BillStatus.CLOSED
    ) {
      return bill;
    }

    const subtotalCents = bill.items.reduce(
      (total, item) => total + item.totalCents,
      0,
    );

    // Taxa de serviço configurável: acompanha o subtotal enquanto a conta está
    // OPEN e TRAVA ao solicitar a conta (não muda contas já solicitadas/pagas).
    let serviceFeeCents = bill.serviceFeeCents;
    if (bill.status === BillStatus.OPEN) {
      const settings = await this.settingsService.ensureBranchSettings(
        bill.tenantId,
        bill.branchId,
      );
      serviceFeeCents = Math.round(
        subtotalCents * (settings.serviceFeePercent / 100),
      );
    }

    const totalCents = Math.max(
      subtotalCents + serviceFeeCents - bill.discountCents,
      0,
    );

    const paidCents = bill.payments.reduce(
      (total, payment) =>
        payment.method === PaymentMethod.PENDING
          ? total
          : total + payment.amountCents,
      0,
    );

    const status =
      bill.status === BillStatus.OPEN
        ? BillStatus.OPEN
        : bill.status === BillStatus.PAYMENT_REQUESTED &&
            totalCents <= paidCents
          ? BillStatus.PAID
          : paidCents <= 0
            ? bill.status === BillStatus.PAYMENT_REQUESTED
              ? BillStatus.PAYMENT_REQUESTED
              : BillStatus.OPEN
            : paidCents < totalCents
              ? BillStatus.PARTIALLY_PAID
              : BillStatus.PAID;

    return tx.bill.update({
      where: { id: billId },
      data: {
        subtotalCents,
        serviceFeeCents,
        totalCents,
        paidCents,
        status,
      },
    });
  }

  private billInclude() {
    return {
      order: {
        include: {
          delivery: true,
        },
      },
      session: {
        include: {
          table: true,
          customer: true,
          events: {
            orderBy: {
              createdAt: 'asc',
            },
          },
          orders: {
            select: {
              id: true,
              status: true,
              kitchenTickets: {
                select: {
                  id: true,
                  status: true,
                },
              },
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
            include: {
              product: true,
              modifiers: true,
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
    } satisfies Prisma.BillInclude;
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  private formatMoney(amountCents: number) {
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL',
    }).format(amountCents / 100);
  }
}
