import { BadRequestException, Injectable } from '@nestjs/common';
import {
  BillStatus,
  CashRegisterStatus,
  DeliveryStatus,
  KitchenTicketStatus,
  PaymentMethod,
  ReservationStatus,
  StockMovementType,
  TableSessionStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { ReportQueryDto } from './dto/report-query.dto';

type Range = { start: Date; end: Date; from: string; to: string };

const CLOSED_BILL = { status: BillStatus.CLOSED } as const;

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  // ---- Overview ----------------------------------------------------------

  async overview(user: JwtPayload, query: ReportQueryDto) {
    const branchId = this.getBranchId(user);
    const range = this.resolveRange(query);
    const where = { tenantId: user.tenantId, branchId };

    const [bills, payments, sessions, reservations, stock, lowStock, itemsAgg] =
      await Promise.all([
        this.prisma.bill.aggregate({
          where: { ...where, ...CLOSED_BILL, closedAt: this.between(range) },
          _sum: {
            totalCents: true,
            subtotalCents: true,
            serviceFeeCents: true,
            discountCents: true,
          },
          _count: { _all: true },
        }),
        this.prisma.externalPaymentRecord.groupBy({
          by: ['method'],
          where: { ...where, createdAt: this.between(range) },
          _sum: { amountCents: true },
          _count: { _all: true },
        }),
        this.prisma.tableSession.findMany({
          where: { ...where, closedAt: this.between(range) },
          select: { openedAt: true, closedAt: true, tableId: true },
        }),
        this.prisma.reservation.groupBy({
          by: ['status'],
          where: { ...where, startsAt: this.between(range) },
          _count: { _all: true },
        }),
        this.prisma.stockMovement.groupBy({
          by: ['type'],
          where: {
            ingredient: { tenantId: user.tenantId, branchId },
            createdAt: this.between(range),
          },
          _sum: { totalCostCents: true },
        }),
        this.lowStockCount(user.tenantId, branchId),
        this.prisma.orderItem.aggregate({
          where: {
            ...where,
            order: {
              session: {
                bill: { ...CLOSED_BILL, closedAt: this.between(range) },
              },
            },
          },
          _sum: { quantity: true },
        }),
      ]);

    const billsClosed = bills._count._all;
    const netSalesCents = bills._sum.totalCents ?? 0;
    const grossSalesCents = bills._sum.subtotalCents ?? 0;
    const ticketProd = await this.prisma.kitchenTicket.aggregate({
      where: {
        ...where,
        createdAt: this.between(range),
        deliveredAt: { not: null },
      },
      _count: { _all: true },
    });

    const cmvCents = this.sumStock(stock, StockMovementType.SALE_CONSUMPTION);
    const wasteCents = this.sumStock(stock, StockMovementType.WASTE);
    const purchasesCents = this.sumStock(stock, StockMovementType.PURCHASE);

    const sessionMinutes = sessions
      .filter((s) => s.closedAt)
      .map((s) => (s.closedAt!.getTime() - s.openedAt.getTime()) / 60_000);
    const avgSession =
      sessionMinutes.length > 0
        ? Math.round(
            sessionMinutes.reduce((a, b) => a + b, 0) / sessionMinutes.length,
          )
        : 0;

    const reservationsCount = reservations.reduce(
      (t, r) => t + r._count._all,
      0,
    );
    const noShowCount =
      reservations.find((r) => r.status === ReservationStatus.NO_SHOW)?._count
        ._all ?? 0;
    const paymentTotals = this.paymentTotals(payments);
    const grossMarginPercent =
      netSalesCents > 0
        ? Math.round(((netSalesCents - cmvCents) / netSalesCents) * 1000) / 10
        : 0;
    const paymentCoveragePercent =
      netSalesCents > 0
        ? Math.round((paymentTotals.totalCents / netSalesCents) * 1000) / 10
        : 0;
    const noShowRate =
      reservationsCount > 0
        ? Math.round((noShowCount / reservationsCount) * 1000) / 10
        : 0;
    const indicators = {
      paymentCoveragePercent,
      grossMarginPercent,
      serviceFeePercent:
        grossSalesCents > 0
          ? Math.round(
              ((bills._sum.serviceFeeCents ?? 0) / grossSalesCents) * 1000,
            ) / 10
          : 0,
      averageItemsPerBill:
        billsClosed > 0
          ? Math.round(((itemsAgg._sum.quantity ?? 0) / billsClosed) * 10) / 10
          : 0,
      receiptsVsClosedBillsDeltaCents: paymentTotals.totalCents - netSalesCents,
      noShowRate,
    };

    return {
      period: { from: range.from, to: range.to },
      sales: {
        grossSalesCents,
        netSalesCents,
        serviceFeeCents: bills._sum.serviceFeeCents ?? 0,
        discountCents: bills._sum.discountCents ?? 0,
        billsClosed,
        itemsSold: itemsAgg._sum.quantity ?? 0,
        averageTicketCents:
          billsClosed > 0 ? Math.round(netSalesCents / billsClosed) : 0,
      },
      payments: paymentTotals,
      operations: {
        sessionsCount: sessions.length,
        averageSessionMinutes: avgSession,
        ticketsDelivered: ticketProd._count._all,
        tablesServed: new Set(sessions.map((s) => s.tableId)).size,
        reservationsCount,
        noShowCount,
      },
      inventory: {
        cmvCents,
        cmvPercent:
          netSalesCents > 0
            ? Math.round((cmvCents / netSalesCents) * 1000) / 10
            : 0,
        marginCents: netSalesCents - cmvCents,
        wasteCostCents: wasteCents,
        purchasesCents,
        lowStockCount: lowStock,
      },
      indicators,
      diagnostics: this.overviewDiagnostics({
        billsClosed,
        netSalesCents,
        grossSalesCents,
        paymentsTotalCents: paymentTotals.totalCents,
        cmvCents,
        cmvPercent:
          netSalesCents > 0
            ? Math.round((cmvCents / netSalesCents) * 1000) / 10
            : 0,
        grossMarginPercent,
        paymentCoveragePercent,
        averageSessionMinutes: avgSession,
        itemsSold: itemsAgg._sum.quantity ?? 0,
        reservationsCount,
        noShowRate,
        lowStockCount: lowStock,
        wasteCents,
      }),
    };
  }

  // ---- Payments ----------------------------------------------------------

  async payments(user: JwtPayload, query: ReportQueryDto) {
    const branchId = this.getBranchId(user);
    const range = this.resolveRange(query);
    const base = {
      tenantId: user.tenantId,
      branchId,
      createdAt: this.between(range),
    };
    const [grouped, inCash, reviewedOutside, pendingOutside] =
      await Promise.all([
        this.prisma.externalPaymentRecord.groupBy({
          by: ['method'],
          where: base,
          _sum: { amountCents: true },
          _count: { _all: true },
        }),
        this.prisma.externalPaymentRecord.aggregate({
          where: { ...base, cashRegisterId: { not: null } },
          _sum: { amountCents: true },
        }),
        this.prisma.externalPaymentRecord.aggregate({
          where: {
            ...base,
            cashRegisterId: null,
            OR: [
              { reviewedOutsideCashAt: { not: null } },
              { ignoredAt: { not: null } },
            ],
          },
          _sum: { amountCents: true },
        }),
        this.prisma.externalPaymentRecord.aggregate({
          where: {
            ...base,
            cashRegisterId: null,
            reviewedOutsideCashAt: null,
            ignoredAt: null,
          },
          _sum: { amountCents: true },
        }),
      ]);
    const total = grouped.reduce((t, g) => t + (g._sum.amountCents ?? 0), 0);
    const inCashCents = inCash._sum.amountCents ?? 0;
    const reviewedOutsideCents = reviewedOutside._sum.amountCents ?? 0;
    const pendingOutsideCents = pendingOutside._sum.amountCents ?? 0;
    return {
      period: { from: range.from, to: range.to },
      totalCents: total,
      // Reconciliação: recebido no sistema vs conferido em caixa vs fora de caixa.
      reconciliation: {
        receivedCents: total,
        inCashRegisterCents: inCashCents,
        outsideCashCents: reviewedOutsideCents + pendingOutsideCents,
        reviewedOutsideCents,
        pendingOutsideCents,
      },
      methods: Object.values(PaymentMethod)
        .map((method) => {
          const row = grouped.find((g) => g.method === method);
          const amount = row?._sum.amountCents ?? 0;
          return {
            method,
            count: row?._count._all ?? 0,
            amountCents: amount,
            percent: total > 0 ? Math.round((amount / total) * 1000) / 10 : 0,
          };
        })
        .filter((m) => m.amountCents > 0 || m.count > 0),
    };
  }

  // ---- Reconciliação -----------------------------------------------------

  /**
   * Camada de reconciliação: cruza invariantes contábeis de fontes
   * independentes e expõe divergências (vendas=contas, recebido=pagamentos,
   * caixa esperado=recalculado, etc.). É a prova de que os dados batem.
   */
  async reconciliation(user: JwtPayload, query: ReportQueryDto) {
    const branchId = this.getBranchId(user);
    const range = this.resolveRange(query);
    const where = { tenantId: user.tenantId, branchId };

    // 1. Contas fechadas no período
    const bills = await this.prisma.bill.findMany({
      where: { ...where, ...CLOSED_BILL, closedAt: this.between(range) },
      include: { payments: true, items: true },
    });
    let billTotal = 0;
    let billPaid = 0;
    let payForBills = 0;
    let formulaBad = 0;
    let itemsBad = 0;
    let paidVsTotalBad = 0;
    for (const bill of bills) {
      billTotal += bill.totalCents;
      billPaid += bill.paidCents;
      const pay = bill.payments.reduce((s, p) => s + p.amountCents, 0);
      payForBills += pay;
      if (
        bill.subtotalCents + bill.serviceFeeCents - bill.discountCents !==
        bill.totalCents
      )
        formulaBad += 1;
      if (
        bill.items.reduce((s, i) => s + i.totalCents, 0) !== bill.subtotalCents
      )
        itemsBad += 1;
      if (bill.paidCents !== bill.totalCents) paidVsTotalBad += 1;
    }

    // 2. Pagamentos no período
    const paymentsWhere = { ...where, createdAt: this.between(range) };
    const [payAll, payInCash, payOutCash] = await Promise.all([
      this.prisma.externalPaymentRecord.aggregate({
        where: paymentsWhere,
        _sum: { amountCents: true },
      }),
      this.prisma.externalPaymentRecord.aggregate({
        where: { ...paymentsWhere, cashRegisterId: { not: null } },
        _sum: { amountCents: true },
      }),
      this.prisma.externalPaymentRecord.aggregate({
        where: { ...paymentsWhere, cashRegisterId: null },
        _sum: { amountCents: true },
      }),
    ]);
    const payTotal = payAll._sum.amountCents ?? 0;
    const inCash = payInCash._sum.amountCents ?? 0;
    const outCash = payOutCash._sum.amountCents ?? 0;

    // 3. Caixas fechados no período: esperado salvo vs recalculado
    const registers = await this.prisma.cashRegister.findMany({
      where: { ...where, status: 'CLOSED', closedAt: this.between(range) },
      include: { movements: true, paymentRecords: true },
    });
    let cashDriftCount = 0;
    let cashDriftCents = 0;
    for (const reg of registers) {
      const cash = reg.paymentRecords
        .filter((p) => p.method === 'CASH')
        .reduce((s, p) => s + p.amountCents, 0);
      const sum = (type: string) =>
        reg.movements
          .filter((m) => m.type === type)
          .reduce((s, m) => s + m.amountCents, 0);
      const expected =
        reg.openingAmountCents +
        cash +
        sum('IN') -
        sum('OUT') -
        sum('WITHDRAWAL');
      if (reg.expectedCashCents != null && reg.expectedCashCents !== expected) {
        cashDriftCount += 1;
        cashDriftCents += Math.abs(reg.expectedCashCents - expected);
      }
    }

    // 4. Custos do período
    const stockSum = async (type: string) =>
      (
        await this.prisma.stockMovement.aggregate({
          where: {
            ...where,
            type: type as never,
            createdAt: this.between(range),
          },
          _sum: { totalCostCents: true },
        })
      )._sum.totalCostCents ?? 0;
    const [cmvCents, wasteCents, purchasesCents] = await Promise.all([
      stockSum('SALE_CONSUMPTION'),
      stockSum('WASTE'),
      stockSum('PURCHASE'),
    ]);

    const billsIntegrityOk =
      formulaBad === 0 && itemsBad === 0 && paidVsTotalBad === 0;
    const checks = [
      {
        key: 'bills_integrity',
        label: 'Integridade das contas fechadas',
        ok: billsIntegrityOk,
        note: billsIntegrityOk
          ? `${bills.length} conta(s) conferida(s): total = subtotal + taxa − desconto, pago = total, subtotal = itens.`
          : `Divergências — fórmula: ${formulaBad}, itens: ${itemsBad}, pago≠total: ${paidVsTotalBad}.`,
      },
      {
        key: 'sales_vs_payments',
        label: 'Recebido = pagamentos das contas',
        leftLabel: 'Pago nas contas',
        leftCents: billPaid,
        rightLabel: 'Σ pagamentos',
        rightCents: payForBills,
        deltaCents: billPaid - payForBills,
        ok: billPaid === payForBills,
      },
      {
        key: 'payments_split',
        label: 'Pagamentos: em caixa + fora = recebido',
        leftLabel: 'Recebido (período)',
        leftCents: payTotal,
        rightLabel: 'Em caixa + fora',
        rightCents: inCash + outCash,
        deltaCents: payTotal - (inCash + outCash),
        ok: payTotal === inCash + outCash,
      },
      {
        key: 'cash_expected',
        label: 'Caixa: esperado salvo = recalculado',
        ok: cashDriftCount === 0,
        note:
          cashDriftCount === 0
            ? `${registers.length} caixa(s) fechado(s) sem divergência.`
            : `${cashDriftCount} caixa(s) com divergência (Σ ${(cashDriftCents / 100).toFixed(2)}). Verifique pagamentos vinculados após o fechamento.`,
        driftCents: cashDriftCount > 0 ? cashDriftCents : undefined,
      },
    ];

    return {
      period: { from: range.from, to: range.to },
      allOk: checks.every((c) => c.ok),
      checks,
      summary: {
        sales: {
          closedBills: bills.length,
          totalCents: billTotal,
          paidCents: billPaid,
        },
        payments: {
          totalCents: payTotal,
          inCashCents: inCash,
          outCashCents: outCash,
        },
        cost: { cmvCents, wasteCents, purchasesCents },
        cash: {
          closedRegisters: registers.length,
          driftCount: cashDriftCount,
          driftCents: cashDriftCents,
        },
      },
    };
  }

  // ---- Products & categories --------------------------------------------

  async products(user: JwtPayload, query: ReportQueryDto) {
    const branchId = this.getBranchId(user);
    const range = this.resolveRange(query);
    const items = await this.prisma.orderItem.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        order: {
          session: { bill: { ...CLOSED_BILL, closedAt: this.between(range) } },
        },
      },
      select: {
        quantity: true,
        unitPriceCents: true,
        productId: true,
        product: {
          select: {
            name: true,
            costCents: true,
            category: { select: { name: true } },
          },
        },
      },
    });

    const map = new Map<
      string,
      {
        name: string;
        category: string;
        quantity: number;
        revenue: number;
        cost: number;
      }
    >();
    for (const item of items) {
      const acc = map.get(item.productId) ?? {
        name: item.product.name,
        category: item.product.category?.name ?? 'Sem categoria',
        quantity: 0,
        revenue: 0,
        cost: 0,
      };
      acc.quantity += item.quantity;
      acc.revenue += item.unitPriceCents * item.quantity;
      acc.cost += (item.product.costCents ?? 0) * item.quantity;
      map.set(item.productId, acc);
    }

    const rows = [...map.entries()]
      .map(([productId, v]) => ({
        productId,
        name: v.name,
        category: v.category,
        quantitySold: v.quantity,
        revenueCents: v.revenue,
        costCents: v.cost,
        marginCents: v.revenue - v.cost,
        marginPercent:
          v.revenue > 0
            ? Math.round(((v.revenue - v.cost) / v.revenue) * 1000) / 10
            : 0,
      }))
      .sort((a, b) => b.revenueCents - a.revenueCents);

    return { period: { from: range.from, to: range.to }, products: rows };
  }

  async categories(user: JwtPayload, query: ReportQueryDto) {
    const data = await this.products(user, query);
    const map = new Map<
      string,
      { quantity: number; revenue: number; margin: number }
    >();
    for (const p of data.products) {
      const acc = map.get(p.category) ?? { quantity: 0, revenue: 0, margin: 0 };
      acc.quantity += p.quantitySold;
      acc.revenue += p.revenueCents;
      acc.margin += p.marginCents;
      map.set(p.category, acc);
    }
    const total = [...map.values()].reduce((t, v) => t + v.revenue, 0);
    return {
      period: data.period,
      categories: [...map.entries()]
        .map(([category, v]) => ({
          category,
          quantitySold: v.quantity,
          revenueCents: v.revenue,
          marginCents: v.margin,
          percent: total > 0 ? Math.round((v.revenue / total) * 1000) / 10 : 0,
        }))
        .sort((a, b) => b.revenueCents - a.revenueCents),
    };
  }

  // ---- Cash --------------------------------------------------------------

  async cash(user: JwtPayload, query: ReportQueryDto) {
    const branchId = this.getBranchId(user);
    const range = this.resolveRange(query);
    const registers = await this.prisma.cashRegister.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        closedAt: this.between(range),
      },
      orderBy: { closedAt: 'desc' },
      include: {
        movements: { select: { type: true, amountCents: true } },
      },
    });

    const userIds = [
      ...new Set(
        registers
          .flatMap((r) => [r.openedBy, r.closedBy])
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const users = await this.prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, name: true },
    });
    const userName = new Map(users.map((u) => [u.id, u.name]));

    const rows = registers.map((r) => ({
      id: r.id,
      openedByUser: r.openedBy ? (userName.get(r.openedBy) ?? null) : null,
      closedByUser: r.closedBy ? (userName.get(r.closedBy) ?? null) : null,
      openedAt: r.openedAt,
      closedAt: r.closedAt,
      openingAmountCents: r.openingAmountCents,
      expectedCashCents: r.expectedCashCents ?? 0,
      countedCashCents: r.closingAmountCents,
      differenceCents: r.differenceCents ?? 0,
      withdrawalsCents: this.sumMovements(r.movements, 'WITHDRAWAL'),
      manualInCents: this.sumMovements(r.movements, 'IN'),
      manualOutCents: this.sumMovements(r.movements, 'OUT'),
    }));

    return {
      period: { from: range.from, to: range.to },
      registers: rows,
      summary: {
        closedCount: rows.length,
        positiveDifferenceCents: rows
          .filter((r) => r.differenceCents > 0)
          .reduce((t, r) => t + r.differenceCents, 0),
        negativeDifferenceCents: rows
          .filter((r) => r.differenceCents < 0)
          .reduce((t, r) => t + r.differenceCents, 0),
        withdrawalsCents: rows.reduce((t, r) => t + r.withdrawalsCents, 0),
        manualInCents: rows.reduce((t, r) => t + r.manualInCents, 0),
        manualOutCents: rows.reduce((t, r) => t + r.manualOutCents, 0),
      },
    };
  }

  // ---- Tables ------------------------------------------------------------

  async tables(user: JwtPayload, query: ReportQueryDto) {
    const branchId = this.getBranchId(user);
    const range = this.resolveRange(query);
    const sessions = await this.prisma.tableSession.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        closedAt: this.between(range),
      },
      select: {
        openedAt: true,
        closedAt: true,
        tableId: true,
        table: { select: { code: true, name: true } },
        bill: { select: { totalCents: true, status: true } },
      },
    });

    const map = new Map<
      string,
      { label: string; sessions: number; revenue: number; minutes: number }
    >();
    for (const s of sessions) {
      const label = s.table.name ?? `Mesa ${s.table.code}`;
      const acc = map.get(s.tableId) ?? {
        label,
        sessions: 0,
        revenue: 0,
        minutes: 0,
      };
      acc.sessions += 1;
      if (s.bill?.status === BillStatus.CLOSED)
        acc.revenue += s.bill.totalCents;
      if (s.closedAt)
        acc.minutes += (s.closedAt.getTime() - s.openedAt.getTime()) / 60_000;
      map.set(s.tableId, acc);
    }

    return {
      period: { from: range.from, to: range.to },
      tables: [...map.entries()]
        .map(([tableId, v]) => ({
          tableId,
          label: v.label,
          sessions: v.sessions,
          revenueCents: v.revenue,
          averageTicketCents:
            v.sessions > 0 ? Math.round(v.revenue / v.sessions) : 0,
          averageMinutes:
            v.sessions > 0 ? Math.round(v.minutes / v.sessions) : 0,
        }))
        .sort((a, b) => b.revenueCents - a.revenueCents),
    };
  }

  // ---- Production --------------------------------------------------------

  async production(user: JwtPayload, query: ReportQueryDto) {
    const branchId = this.getBranchId(user);
    const range = this.resolveRange(query);
    const tickets = await this.prisma.kitchenTicket.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        createdAt: this.between(range),
      },
      select: {
        status: true,
        createdAt: true,
        startedAt: true,
        readyAt: true,
        deliveredAt: true,
        kitchenStation: { select: { name: true } },
      },
    });

    const diff = (a: Date | null, b: Date | null) =>
      a && b ? (a.getTime() - b.getTime()) / 60_000 : null;
    const avg = (values: (number | null)[]) => {
      const v = values.filter((x): x is number => x !== null && x >= 0);
      return v.length
        ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10
        : 0;
    };

    const byStation = new Map<
      string,
      { count: number; prep: (number | null)[] }
    >();
    for (const t of tickets) {
      const name = t.kitchenStation?.name ?? 'Sem estação';
      const acc = byStation.get(name) ?? { count: 0, prep: [] };
      acc.count += 1;
      acc.prep.push(diff(t.deliveredAt, t.createdAt));
      byStation.set(name, acc);
    }

    return {
      period: { from: range.from, to: range.to },
      summary: {
        ticketsCreated: tickets.length,
        ticketsDelivered: tickets.filter((t) => t.deliveredAt).length,
        avgPrepMinutes: avg(tickets.map((t) => diff(t.readyAt, t.startedAt))),
        avgToReadyMinutes: avg(
          tickets.map((t) => diff(t.readyAt, t.createdAt)),
        ),
        avgToDeliverMinutes: avg(
          tickets.map((t) => diff(t.deliveredAt, t.createdAt)),
        ),
      },
      stations: [...byStation.entries()].map(([station, v]) => ({
        station,
        tickets: v.count,
        avgMinutes: avg(v.prep),
      })),
    };
  }

  // ---- Inventory ---------------------------------------------------------

  async inventory(user: JwtPayload, query: ReportQueryDto) {
    const branchId = this.getBranchId(user);
    const range = this.resolveRange(query);
    const movements = await this.prisma.stockMovement.findMany({
      where: {
        ingredient: { tenantId: user.tenantId, branchId },
        createdAt: this.between(range),
        type: {
          in: [
            StockMovementType.SALE_CONSUMPTION,
            StockMovementType.WASTE,
            StockMovementType.PURCHASE,
          ],
        },
      },
      select: {
        type: true,
        quantity: true,
        totalCostCents: true,
        ingredient: { select: { name: true, unit: true } },
      },
    });

    const consumption = this.groupIngredient(
      movements,
      StockMovementType.SALE_CONSUMPTION,
    );
    const waste = this.groupIngredient(movements, StockMovementType.WASTE);
    const purchases = this.groupIngredient(
      movements,
      StockMovementType.PURCHASE,
    );
    const cmv = consumption.reduce((t, r) => t + r.costCents, 0);

    return {
      period: { from: range.from, to: range.to },
      cmvCents: cmv,
      wasteCostCents: waste.reduce((t, r) => t + r.costCents, 0),
      purchasesCents: purchases.reduce((t, r) => t + r.costCents, 0),
      consumption,
      waste,
      purchases,
    };
  }

  // ---- Customers ---------------------------------------------------------

  async customers(user: JwtPayload, query: ReportQueryDto) {
    const branchId = this.getBranchId(user);
    const range = this.resolveRange(query);
    const sessions = await this.prisma.tableSession.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        closedAt: this.between(range),
        customerId: { not: null },
      },
      select: {
        customerId: true,
        closedAt: true,
        customer: { select: { name: true } },
        bill: { select: { totalCents: true, status: true } },
      },
    });

    const map = new Map<
      string,
      { name: string; visits: number; spent: number; last: Date | null }
    >();
    for (const s of sessions) {
      if (!s.customerId) continue;
      const acc = map.get(s.customerId) ?? {
        name: s.customer?.name ?? '—',
        visits: 0,
        spent: 0,
        last: null,
      };
      acc.visits += 1;
      if (s.bill?.status === BillStatus.CLOSED) acc.spent += s.bill.totalCents;
      if (!acc.last || (s.closedAt && s.closedAt > acc.last))
        acc.last = s.closedAt;
      map.set(s.customerId, acc);
    }

    return {
      period: { from: range.from, to: range.to },
      customers: [...map.entries()]
        .map(([customerId, v]) => ({
          customerId,
          name: v.name,
          visits: v.visits,
          totalSpentCents: v.spent,
          averageTicketCents: v.visits > 0 ? Math.round(v.spent / v.visits) : 0,
          lastVisitAt: v.last,
        }))
        .sort((a, b) => b.totalSpentCents - a.totalSpentCents),
    };
  }

  // ---- Reservations ------------------------------------------------------

  async reservations(user: JwtPayload, query: ReportQueryDto) {
    const branchId = this.getBranchId(user);
    const range = this.resolveRange(query);
    const grouped = await this.prisma.reservation.groupBy({
      by: ['status'],
      where: {
        tenantId: user.tenantId,
        branchId,
        startsAt: this.between(range),
      },
      _count: { _all: true },
    });
    const count = (status: ReservationStatus) =>
      grouped.find((g) => g.status === status)?._count._all ?? 0;
    const total = grouped.reduce((t, g) => t + g._count._all, 0);
    const seated = count(ReservationStatus.SEATED);
    const noShow = count(ReservationStatus.NO_SHOW);

    return {
      period: { from: range.from, to: range.to },
      total,
      confirmed: count(ReservationStatus.CONFIRMED),
      seated,
      cancelled: count(ReservationStatus.CANCELLED),
      noShow,
      noShowRate: total > 0 ? Math.round((noShow / total) * 1000) / 10 : 0,
      conversionRate: total > 0 ? Math.round((seated / total) * 1000) / 10 : 0,
    };
  }

  // ---- Helpers -----------------------------------------------------------

  private overviewDiagnostics(input: {
    billsClosed: number;
    netSalesCents: number;
    grossSalesCents: number;
    paymentsTotalCents: number;
    cmvCents: number;
    cmvPercent: number;
    grossMarginPercent: number;
    paymentCoveragePercent: number;
    averageSessionMinutes: number;
    itemsSold: number;
    reservationsCount: number;
    noShowRate: number;
    lowStockCount: number;
    wasteCents: number;
  }) {
    const items: Array<{
      key: string;
      severity: 'LOW' | 'MEDIUM' | 'HIGH';
      title: string;
      message: string;
      reason: string;
      action: string;
      source: string;
    }> = [];

    const paymentDelta = input.paymentsTotalCents - input.netSalesCents;
    if (Math.abs(paymentDelta) > 0) {
      items.push({
        key: 'payments_vs_closed_bills',
        severity: Math.abs(paymentDelta) >= 5000 ? 'HIGH' : 'MEDIUM',
        title: 'Recebido nao bate exatamente com contas fechadas',
        message: `Diferenca de R$ ${(paymentDelta / 100).toFixed(2)} entre recebido e vendas liquidas.`,
        reason:
          'Compara pagamentos criados no periodo contra contas fechadas no periodo. Diferenca pode indicar recebimento fora do intervalo, conta fechada depois do pagamento ou pagamento pendente de caixa.',
        action:
          'Abrir Reconciliação e Pagamentos antes de tomar decisao financeira.',
        source: 'Bill.closedAt + ExternalPaymentRecord.createdAt',
      });
    }

    if (input.billsClosed === 0) {
      items.push({
        key: 'no_closed_bills',
        severity: 'LOW',
        title: 'Sem contas fechadas no periodo',
        message:
          'A visao financeira ainda nao tem base suficiente para leitura de venda.',
        reason:
          'Vendas liquidas, ticket medio e margem dependem de contas fechadas para evitar contar mesas ainda abertas.',
        action:
          'Use a Central de pedidos, Mesas e Caixa para acompanhar o turno em aberto.',
        source: 'Bill.status = CLOSED',
      });
    }

    if (input.netSalesCents > 0 && input.cmvPercent >= 45) {
      items.push({
        key: 'high_cmv',
        severity: 'HIGH',
        title: 'CMV acima do ponto saudavel',
        message: `CMV estimado em ${input.cmvPercent}% das vendas liquidas.`,
        reason:
          'CMV vem das baixas de estoque geradas por venda. Percentual alto reduz margem e pode indicar ficha tecnica, custo ou baixa incorreta.',
        action: 'Revisar Produtos, ficha tecnica e Consumo por ingrediente.',
        source: 'StockMovement SALE_CONSUMPTION',
      });
    } else if (input.netSalesCents > 0 && input.cmvPercent >= 35) {
      items.push({
        key: 'attention_cmv',
        severity: 'MEDIUM',
        title: 'CMV merece acompanhamento',
        message: `CMV estimado em ${input.cmvPercent}% das vendas liquidas.`,
        reason:
          'A margem ainda pode estar aceitavel, mas o consumo de ingredientes ja pesa no resultado.',
        action: 'Comparar Produtos e Estoque para achar itens que puxam custo.',
        source: 'StockMovement SALE_CONSUMPTION',
      });
    }

    if (input.netSalesCents > 0 && input.grossMarginPercent < 45) {
      items.push({
        key: 'low_margin',
        severity: 'MEDIUM',
        title: 'Margem bruta estimada baixa',
        message: `Margem estimada em ${input.grossMarginPercent}%.`,
        reason:
          'Margem = vendas liquidas menos CMV estimado. Ela mede quanto sobra antes de despesas fixas e variaveis externas.',
        action: 'Revisar precos, custos e itens mais vendidos.',
        source: 'Bill.totalCents + StockMovement SALE_CONSUMPTION',
      });
    }

    if (input.averageSessionMinutes >= 180) {
      items.push({
        key: 'long_sessions',
        severity: 'MEDIUM',
        title: 'Tempo medio de mesa muito longo',
        message: `Media de ${input.averageSessionMinutes} min por sessao fechada.`,
        reason:
          'Tempo medio usa abertura e fechamento real da sessao. Alto demais reduz giro de mesas e pode esconder mesa esquecida aberta.',
        action:
          'Abrir Mesas e verificar atendimentos antigos ou fechamento pendente.',
        source: 'TableSession.openedAt + TableSession.closedAt',
      });
    }

    if (input.lowStockCount > 0) {
      items.push({
        key: 'low_stock',
        severity: input.lowStockCount >= 3 ? 'HIGH' : 'MEDIUM',
        title: 'Ingredientes abaixo do minimo',
        message: `${input.lowStockCount} ingrediente(s) em nivel baixo.`,
        reason:
          'O estoque baixo vem do saldo atual comparado ao minimo configurado por ingrediente.',
        action: 'Abrir Estoque e priorizar compra/reposicao.',
        source: 'Ingredient.currentStock <= Ingredient.minimumStock',
      });
    }

    if (input.wasteCents > 0) {
      items.push({
        key: 'stock_waste',
        severity: input.wasteCents >= 5000 ? 'MEDIUM' : 'LOW',
        title: 'Perdas de estoque registradas',
        message: `Perdas somam R$ ${(input.wasteCents / 100).toFixed(2)} no periodo.`,
        reason:
          'Perdas entram separadas do CMV de venda para mostrar desperdicio, avaria ou ajuste operacional.',
        action: 'Verificar movimentacoes de estoque e motivo das perdas.',
        source: 'StockMovement WASTE',
      });
    }

    if (input.reservationsCount > 0 && input.noShowRate >= 20) {
      items.push({
        key: 'no_show_rate',
        severity: 'MEDIUM',
        title: 'No-show de reservas alto',
        message: `${input.noShowRate}% das reservas do periodo viraram no-show.`,
        reason:
          'A taxa usa reservas com inicio no periodo e status NO_SHOW sobre o total de reservas.',
        action: 'Revisar politica de confirmacao e tolerancia de chegada.',
        source: 'Reservation.startsAt + Reservation.status',
      });
    }

    if (items.length === 0) {
      items.push({
        key: 'healthy_period',
        severity: 'LOW',
        title: 'Periodo sem alerta operacional relevante',
        message:
          'Vendas, pagamentos, margem, estoque e operacao estao dentro dos limites basicos.',
        reason:
          'Nenhum indicador calculado passou dos limites de atencao definidos para a visao geral.',
        action: 'Use as abas especificas para auditoria detalhada.',
        source:
          'Resumo cruzado de contas, pagamentos, estoque, mesas e reservas',
      });
    }

    const worst = items.reduce(
      (max, item) => Math.max(max, this.diagnosticRank(item.severity)),
      0,
    );
    return {
      status: worst >= 3 ? 'CRITICAL' : worst >= 2 ? 'ATTENTION' : 'OK',
      title:
        worst >= 3
          ? 'Pontos criticos no periodo'
          : worst >= 2
            ? 'Periodo pede revisao'
            : 'Periodo operacionalmente saudavel',
      message:
        worst >= 2
          ? 'A leitura abaixo mostra o motivo de cada alerta e onde conferir a origem.'
          : 'Os indicadores principais nao apontam divergencia relevante.',
      items,
    };
  }

  private diagnosticRank(severity: 'LOW' | 'MEDIUM' | 'HIGH') {
    return { LOW: 1, MEDIUM: 2, HIGH: 3 }[severity];
  }

  private async lowStockCount(tenantId: string, branchId: string) {
    const ingredients = await this.prisma.ingredient.findMany({
      where: { tenantId, branchId },
      select: { currentStock: true, minimumStock: true },
    });
    return ingredients.filter(
      (i) => Number(i.currentStock) <= Number(i.minimumStock),
    ).length;
  }

  private groupIngredient(
    movements: Array<{
      type: StockMovementType;
      quantity: unknown;
      totalCostCents: number | null;
      ingredient: { name: string; unit: string };
    }>,
    type: StockMovementType,
  ) {
    const map = new Map<
      string,
      { unit: string; quantity: number; costCents: number }
    >();
    for (const m of movements.filter((x) => x.type === type)) {
      const acc = map.get(m.ingredient.name) ?? {
        unit: m.ingredient.unit,
        quantity: 0,
        costCents: 0,
      };
      acc.quantity += Math.abs(Number(m.quantity));
      acc.costCents += m.totalCostCents ?? 0;
      map.set(m.ingredient.name, acc);
    }
    return [...map.entries()]
      .map(([name, v]) => ({
        name,
        unit: v.unit,
        quantity: Math.round(v.quantity * 1000) / 1000,
        costCents: v.costCents,
      }))
      .sort((a, b) => b.costCents - a.costCents);
  }

  private sumStock(
    grouped: Array<{
      type: StockMovementType;
      _sum: { totalCostCents: number | null };
    }>,
    type: StockMovementType,
  ) {
    return grouped.find((g) => g.type === type)?._sum.totalCostCents ?? 0;
  }

  private sumMovements(
    movements: Array<{ type: string; amountCents: number }>,
    type: string,
  ) {
    return movements
      .filter((m) => m.type === type)
      .reduce((t, m) => t + Math.abs(m.amountCents), 0);
  }

  private paymentTotals(
    grouped: Array<{
      method: PaymentMethod;
      _sum: { amountCents: number | null };
      _count: { _all: number };
    }>,
  ) {
    const get = (method: PaymentMethod) =>
      grouped.find((g) => g.method === method)?._sum.amountCents ?? 0;
    return {
      cashCents: get(PaymentMethod.CASH),
      creditMachineCents: get(PaymentMethod.CREDIT_MACHINE),
      debitMachineCents: get(PaymentMethod.DEBIT_MACHINE),
      pixExternalCents: get(PaymentMethod.PIX_EXTERNAL),
      voucherCents: get(PaymentMethod.VOUCHER),
      pendingCents: get(PaymentMethod.PENDING),
      totalCents: grouped
        .filter((g) => g.method !== PaymentMethod.PENDING)
        .reduce((t, g) => t + (g._sum.amountCents ?? 0), 0),
    };
  }

  // ---- Relatório completo ------------------------------------------------

  /**
   * TODO O SISTEMA, NUMA CHAMADA SÓ.
   *
   * POR QUE ISTO EXISTE. A tela de relatórios tinha doze abas e cada aba era
   * uma requisição. Quem queria o quadro inteiro — o dono no fim do dia, o
   * contador no fim do mês — clicava doze vezes, e cada clique buscava um
   * recorte num INSTANTE diferente. Imprimir era pior: a impressão pegava a aba
   * aberta, então "imprimir o relatório" imprimia um pedaço dele.
   *
   * Aqui as seções são lidas EM PARALELO e trazem o mesmo carimbo de tempo.
   * Duas linhas do relatório impresso nunca discordam por terem sido buscadas
   * com dez minutos de diferença — que é o tipo de divergência que faz alguém
   * perder uma tarde conferindo um caixa que estava certo.
   *
   * O bloco `now` é o que o dia ainda tem em aberto: mesa servindo, comanda sem
   * pagar, ficha na produção, entrega na rua, caixa aberto. Ele responde a
   * pergunta que nenhum recorte de período responde — "o que ainda está
   * acontecendo agora?" — e é o que separa um relatório de um retrato antigo.
   */
  async full(user: JwtPayload, query: ReportQueryDto) {
    const branchId = this.getBranchId(user);
    const range = this.resolveRange(query);

    const [
      overview,
      payments,
      products,
      categories,
      cash,
      tables,
      production,
      inventory,
      customers,
      reservations,
      reconciliation,
      now,
      branch,
    ] = await Promise.all([
      this.overview(user, query),
      this.payments(user, query),
      this.products(user, query),
      this.categories(user, query),
      this.cash(user, query),
      this.tables(user, query),
      this.production(user, query),
      this.inventory(user, query),
      this.customers(user, query),
      this.reservations(user, query),
      this.reconciliation(user, query),
      this.liveSnapshot(user.tenantId, branchId),
      this.prisma.branch.findFirst({
        where: { id: branchId, tenantId: user.tenantId },
        select: { name: true, addressLabel: true },
      }),
    ]);

    return {
      generatedAt: new Date().toISOString(),
      period: { from: range.from, to: range.to },
      branch: {
        name: branch?.name ?? null,
        addressLabel: branch?.addressLabel ?? null,
      },
      now,
      overview,
      payments,
      products,
      categories,
      cash,
      tables,
      production,
      inventory,
      customers,
      reservations,
      reconciliation,
    };
  }

  /** O que está em aberto NESTE instante — independe do período escolhido. */
  private async liveSnapshot(tenantId: string, branchId: string) {
    const where = { tenantId, branchId };
    const [
      openSessions,
      openBills,
      ticketsInProduction,
      deliveriesInFlight,
      openRegister,
      unlinkedPayments,
    ] = await Promise.all([
      this.prisma.tableSession.count({
        where: { ...where, status: TableSessionStatus.OPEN },
      }),
      this.prisma.bill.count({ where: { ...where, status: BillStatus.OPEN } }),
      this.prisma.kitchenTicket.count({
        where: {
          ...where,
          status: {
            in: [
              KitchenTicketStatus.OPEN,
              KitchenTicketStatus.IN_PREPARATION,
              // READY conta: a ficha está pronta e ainda não saiu — é trabalho
              // que a operação já fez e ainda deve ao cliente.
              KitchenTicketStatus.READY,
            ],
          },
        },
      }),
      this.prisma.deliveryOrder.count({
        where: {
          ...where,
          status: {
            in: [
              DeliveryStatus.PENDING,
              DeliveryStatus.ASSIGNED,
              DeliveryStatus.DISPATCHED,
            ],
          },
        },
      }),
      this.prisma.cashRegister.findFirst({
        where: { ...where, status: CashRegisterStatus.OPEN },
        select: { id: true, openedAt: true, openingAmountCents: true },
        orderBy: { openedAt: 'desc' },
      }),
      // Dinheiro que entrou sem caixa aberto e ainda não foi resolvido. É a
      // linha que mais some de relatório e mais aparece na conferência.
      this.prisma.externalPaymentRecord.aggregate({
        where: {
          ...where,
          cashRegisterId: null,
          reviewedOutsideCashAt: null,
          ignoredAt: null,
        },
        _sum: { amountCents: true },
        _count: true,
      }),
    ]);

    return {
      at: new Date().toISOString(),
      openSessions,
      openBills,
      ticketsInProduction,
      deliveriesInFlight,
      cashRegisterOpen: openRegister !== null,
      cashRegisterOpenedAt: openRegister?.openedAt?.toISOString() ?? null,
      unresolvedPaymentsCount: unlinkedPayments._count,
      unresolvedPaymentsCents: unlinkedPayments._sum.amountCents ?? 0,
    };
  }

  private between(range: Range) {
    return { gte: range.start, lte: range.end };
  }

  private resolveRange(query: ReportQueryDto): Range {
    const today = this.localDate(new Date());
    const from = query.from ?? today;
    const to = query.to ?? from;
    const start = new Date(`${from}T00:00:00`);
    const end = new Date(`${to}T23:59:59.999`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('Período inválido.');
    }
    if (start > end) {
      throw new BadRequestException(
        'A data inicial não pode ser depois da final.',
      );
    }
    return { start, end, from, to };
  }

  private localDate(date: Date): string {
    const offset = date.getTimezoneOffset() * 60_000;
    return new Date(date.getTime() - offset).toISOString().slice(0, 10);
  }

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa.');
    }
    return user.branchId;
  }
}
