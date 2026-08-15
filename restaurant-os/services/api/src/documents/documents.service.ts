import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BillStatus, CashMovementType, PaymentMethod } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { ReportsService } from '../reports/reports.service';
import { ReportQueryDto } from '../reports/dto/report-query.dto';
import { PrintLogDto } from './dto/print-log.dto';
import type {
  DocumentBranchInfo,
  DocumentEnvelope,
  DocumentLayout,
  DocumentType,
} from './documents.types';

@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly reportsService: ReportsService,
  ) {}

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }

    return user.branchId;
  }

  private async branchInfo(user: JwtPayload): Promise<DocumentBranchInfo> {
    const branchId = this.getBranchId(user);
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, tenantId: user.tenantId },
      select: { name: true, timezone: true, currency: true, locale: true },
    });
    if (!branch) throw new NotFoundException('Filial não encontrada');
    return branch;
  }

  private code(prefix: string, id: string) {
    return `${prefix}-${id.slice(0, 6).toUpperCase()}`;
  }

  private async userName(id?: string | null) {
    if (!id) return null;
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { name: true },
    });
    return user?.name ?? null;
  }

  private envelope<T>(
    type: DocumentType,
    title: string,
    layout: DocumentLayout,
    branch: DocumentBranchInfo,
    data: T,
    footer: string[] = [],
  ): DocumentEnvelope<T> {
    return {
      type,
      title,
      issuedAt: new Date().toISOString(),
      layout,
      branch,
      data,
      footer,
    };
  }

  // ---- Comanda cozinha / bar --------------------------------------------

  async ticket(user: JwtPayload, ticketId: string, expect: 'KITCHEN' | 'BAR') {
    const branchId = this.getBranchId(user);
    const ticket = await this.prisma.kitchenTicket.findFirst({
      where: { id: ticketId, tenantId: user.tenantId, branchId },
      include: {
        kitchenStation: true,
        order: { include: { session: { include: { table: true } } } },
        items: {
          include: {
            orderItem: { include: { product: true, modifiers: true } },
          },
        },
      },
    });

    if (!ticket) {
      throw new NotFoundException('Comanda não encontrada');
    }

    if (ticket.cancelledAt) {
      throw new BadRequestException('Esta comanda foi cancelada');
    }

    const isBar = ticket.kitchenStation.type === 'BAR';

    if (expect === 'KITCHEN' && isBar) {
      throw new BadRequestException('Esta comanda pertence ao bar');
    }
    if (expect === 'BAR' && !isBar) {
      throw new BadRequestException('Esta comanda pertence à cozinha');
    }

    const items = ticket.items
      .filter((entry) => !entry.orderItem.cancelledAt)
      .map((entry) => {
        const orderItem = entry.orderItem;
        return {
          quantity: orderItem.quantity,
          name: orderItem.product.name,
          notes: orderItem.notes ?? null,
          modifiers: orderItem.modifiers.map((modifier) => ({
            group: modifier.groupNameSnapshot,
            name: modifier.nameSnapshot,
          })),
        };
      });

    const data = {
      ticketCode: this.code(isBar ? 'B' : 'K', ticket.id),
      station: ticket.kitchenStation.name,
      table:
        ticket.order.session?.table.code ??
        ticket.order.code ??
        'Pedido avulso',
      orderCode: `#${ticket.order.id.slice(0, 6).toUpperCase()}`,
      attendant: await this.userName(ticket.order.createdBy),
      sentAt: (ticket.order.sentAt ?? ticket.createdAt).toISOString(),
      itemCount: items.reduce((total, item) => total + item.quantity, 0),
      items,
    };

    const branch = await this.branchInfo(user);

    return this.envelope(
      isBar ? 'BAR_TICKET' : 'KITCHEN_TICKET',
      isBar ? 'Comanda Bar' : 'Comanda Cozinha',
      'thermal-80mm',
      branch,
      data,
    );
  }

  // ---- Pré-conta / conta final ------------------------------------------

  private async loadBill(user: JwtPayload, billId: string) {
    const branchId = this.getBranchId(user);
    const bill = await this.prisma.bill.findFirst({
      where: { id: billId, tenantId: user.tenantId, branchId },
      include: {
        items: { orderBy: { createdAt: 'asc' } },
        session: { include: { table: true } },
        order: true,
        payments: { orderBy: { createdAt: 'asc' } },
      },
    });

    if (!bill) {
      throw new NotFoundException('Conta não encontrada');
    }

    return bill;
  }

  private billItems(
    items: {
      quantity: number;
      nameSnapshot: string;
      unitPriceCents: number;
      totalCents: number;
    }[],
  ) {
    return items.map((item) => ({
      quantity: item.quantity,
      name: item.nameSnapshot,
      unitPriceCents: item.unitPriceCents,
      totalCents: item.totalCents,
    }));
  }

  async preBill(user: JwtPayload, billId: string) {
    const bill = await this.loadBill(user, billId);

    if (bill.status === BillStatus.CANCELLED) {
      throw new BadRequestException('Esta conta foi cancelada');
    }

    const data = {
      table: bill.session?.table.code ?? bill.order?.code ?? bill.channel,
      openedAt: (bill.session?.openedAt ?? bill.createdAt).toISOString(),
      items: this.billItems(bill.items),
      subtotalCents: bill.subtotalCents,
      serviceFeeCents: bill.serviceFeeCents,
      discountCents: bill.discountCents,
      totalCents: bill.totalCents,
    };

    const branch = await this.branchInfo(user);

    return this.envelope(
      'CUSTOMER_PRE_BILL',
      'Pré-conta',
      'thermal-80mm',
      branch,
      data,
      ['Não é documento fiscal.'],
    );
  }

  async finalBill(user: JwtPayload, billId: string) {
    const bill = await this.loadBill(user, billId);

    if (bill.status !== BillStatus.PAID && bill.status !== BillStatus.CLOSED) {
      throw new BadRequestException('Esta conta ainda não está fechada');
    }

    const data = {
      billCode: this.code('B', bill.id),
      table: bill.session?.table.code ?? bill.order?.code ?? bill.channel,
      openedAt: (bill.session?.openedAt ?? bill.createdAt).toISOString(),
      closedAt: bill.closedAt?.toISOString() ?? null,
      items: this.billItems(bill.items),
      subtotalCents: bill.subtotalCents,
      serviceFeeCents: bill.serviceFeeCents,
      discountCents: bill.discountCents,
      totalCents: bill.totalCents,
      paidCents: bill.paidCents,
      status: bill.status,
      payments: bill.payments.map((payment) => ({
        method: payment.method,
        amountCents: payment.amountCents,
      })),
    };

    const branch = await this.branchInfo(user);

    return this.envelope(
      'CUSTOMER_FINAL_BILL',
      'Conta final',
      'thermal-80mm',
      branch,
      data,
      ['Não é documento fiscal.'],
    );
  }

  // ---- Recibo interno de pagamento --------------------------------------

  async paymentReceipt(user: JwtPayload, paymentId: string) {
    const branchId = this.getBranchId(user);
    const record = await this.prisma.externalPaymentRecord.findFirst({
      where: { id: paymentId, tenantId: user.tenantId, branchId },
      include: {
        bill: {
          include: {
            session: { include: { table: true } },
            order: true,
          },
        },
        cashRegister: true,
      },
    });

    if (!record) {
      throw new NotFoundException('Pagamento não encontrado');
    }

    const data = {
      table:
        record.bill.session?.table.code ??
        record.bill.order?.code ??
        record.bill.channel,
      billCode: this.code('B', record.billId),
      method: record.method,
      amountCents: record.amountCents,
      tenderedCents: record.tenderedCents ?? record.amountCents,
      changeCents: record.changeCents,
      createdAt: record.createdAt.toISOString(),
      registeredBy: await this.userName(record.createdBy),
      note: record.note ?? null,
      cashRegister: record.cashRegister?.name ?? null,
    };

    const branch = await this.branchInfo(user);

    return this.envelope(
      'PAYMENT_RECEIPT',
      'Recibo interno de pagamento',
      'thermal-80mm',
      branch,
      data,
      [
        'Este recibo apenas registra pagamento externo no sistema.',
        'Não substitui comprovante fiscal ou bancário.',
      ],
    );
  }

  // ---- Resumo de caixa ---------------------------------------------------

  async cashSummary(user: JwtPayload, cashRegisterId: string) {
    const branchId = this.getBranchId(user);
    const register = await this.prisma.cashRegister.findFirst({
      where: { id: cashRegisterId, tenantId: user.tenantId, branchId },
      include: {
        movements: true,
        paymentRecords: true,
      },
    });

    if (!register) {
      throw new NotFoundException('Caixa não encontrado');
    }

    const partial = register.status !== 'CLOSED';

    const sumMovement = (type: CashMovementType) =>
      register.movements
        .filter((movement) => movement.type === type)
        .reduce((total, movement) => total + movement.amountCents, 0);

    const cashReceived = register.paymentRecords
      .filter((payment) => payment.method === PaymentMethod.CASH)
      .reduce((total, payment) => total + payment.amountCents, 0);

    const opening = register.openingAmountCents;
    const entradas = sumMovement(CashMovementType.IN);
    const saidas = sumMovement(CashMovementType.OUT);
    const sangrias = sumMovement(CashMovementType.WITHDRAWAL);
    // ADJUSTMENT ja soma com o proprio sinal no dominio (positivo aumenta o
    // esperado, negativo reduz). Fora desta conta, o resumo PARCIAL impresso
    // divergia da tela em todo caixa que tivesse um ajuste — e a folha de papel
    // e justamente o numero que o operador confere contra a gaveta.
    const ajustes = sumMovement(CashMovementType.ADJUSTMENT);

    const expected =
      register.expectedCashCents ??
      opening + cashReceived + entradas - saidas - sangrias + ajustes;
    const counted = partial ? null : register.closingAmountCents;
    const difference =
      register.differenceCents ??
      (counted === null ? null : counted - expected);

    const paymentTotals = Object.values(PaymentMethod)
      .map((method) => ({
        method,
        amountCents: register.paymentRecords
          .filter((payment) => payment.method === method)
          .reduce((total, payment) => total + payment.amountCents, 0),
      }))
      .filter((row) => row.amountCents > 0);

    const data = {
      registerCode: this.code('C', register.id),
      name: register.name,
      partial,
      openedBy: await this.userName(register.openedBy),
      closedBy: await this.userName(register.closedBy),
      openedAt: register.openedAt?.toISOString() ?? null,
      closedAt: register.closedAt?.toISOString() ?? null,
      drawer: {
        opening,
        cashReceived,
        entradas,
        saidas,
        sangrias,
        ajustes,
        expected,
        counted,
        difference,
      },
      payments: paymentTotals,
      note: register.note ?? null,
    };

    const branch = await this.branchInfo(user);

    return this.envelope(
      'CASH_REGISTER_SUMMARY',
      partial ? 'Resumo parcial de caixa' : 'Resumo de caixa',
      'a4',
      branch,
      data,
    );
  }

  // ---- Relatório diário --------------------------------------------------

  async dailyReport(user: JwtPayload, query: ReportQueryDto) {
    const [overview, payments, products] = await Promise.all([
      this.reportsService.overview(user, query),
      this.reportsService.payments(user, query),
      this.reportsService.products(user, query),
    ]);

    const data = {
      overview,
      payments,
      topProducts: products.products.slice(0, 10),
    };

    const branch = await this.branchInfo(user);

    return this.envelope(
      'DAILY_REPORT',
      'Relatório diário',
      'a4',
      branch,
      data,
    );
  }

  // ---- Pedido de compra --------------------------------------------------

  async purchaseOrder(user: JwtPayload, purchaseOrderId: string) {
    const branchId = this.getBranchId(user);
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id: purchaseOrderId, tenantId: user.tenantId, branchId },
      include: {
        supplier: true,
        items: { include: { ingredient: true } },
      },
    });

    if (!order) {
      throw new NotFoundException('Pedido de compra não encontrado');
    }

    const data = {
      code: `#PO-${order.id.slice(0, 6).toUpperCase()}`,
      supplier: order.supplier?.name ?? 'Sem fornecedor',
      status: order.status,
      createdAt: order.createdAt.toISOString(),
      expectedAt: order.expectedAt?.toISOString() ?? null,
      receivedAt: order.receivedAt?.toISOString() ?? null,
      items: order.items.map((item) => ({
        name: item.ingredient.name,
        unit: item.ingredient.unit,
        quantity: Number(item.quantity),
        unitCostCents: item.unitCostCents,
        totalCents: item.totalCents,
      })),
      totalCents: order.totalCents,
      notes: order.notes ?? null,
    };

    const branch = await this.branchInfo(user);

    return this.envelope(
      'PURCHASE_ORDER',
      'Pedido de compra',
      'a4',
      branch,
      data,
    );
  }

  // ---- Auditoria de impressão -------------------------------------------

  async logPrint(user: JwtPayload, dto: PrintLogDto) {
    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId: user.branchId ?? null,
      userId: user.sub,
      action: dto.action,
      entity: 'Document',
      entityId: dto.referenceId,
      metadata: {
        documentType: dto.documentType,
        referenceType: dto.referenceType,
        referenceId: dto.referenceId,
        layout: dto.layout ?? null,
      },
    });

    return { ok: true };
  }
}
