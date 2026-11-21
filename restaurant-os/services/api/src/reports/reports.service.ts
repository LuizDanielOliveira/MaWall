import { BadRequestException, Injectable } from '@nestjs/common';
import {
  BillStatus,
  CashRegisterStatus,
  DeliveryStatus,
  KitchenTicketStatus,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  PaymentChargeRail,
  PaymentChargeStatus,
  PaymentMethod,
  ReservationStatus,
  StockMovementType,
  TableSessionStatus,
} from '@prisma/client';
import {
  formatMoney,
  localDateKey,
  resolveBranchDateRange,
  type Regionalization,
} from '@restaurant-os/money-core';
import type { JwtPayload } from '../auth/auth.types';
import {
  PAYMENT_IN_WALLET,
  PAYMENT_WITHOUT_DESTINATION,
} from '../cash-registers/payment-destination';
import { ORDER_ITEM_COGS_SELECT, resolveOrderItemCogs } from '../costing/cogs';
import { PrismaService } from '../database/prisma.service';
import { readBranchRegionalization } from '../settings/branch-regionalization';
import { caixaEsperadoCents } from './caixa-esperado';
import { readPaymentReversals } from '../payments/payment-reversal-report';
import { BrandReportQueryDto, ReportQueryDto } from './dto/report-query.dto';
import type { SalesPaceQueryDto } from './dto/sales-pace-query.dto';
import { CHANNEL_ORDER_ORIGINS } from '../orders/channel-origin';
import {
  NOT_SOLD_ORDER_STATUSES,
  SOLD_VALUE_ORDER_SELECT,
  isSoldOrder,
  soldOrderBrandWhere,
  soldValueCents,
} from './sold-value';

type Range = {
  start: Date;
  endExclusive: Date;
  from: string;
  to: string;
  regionalization: Regionalization;
};

const CLOSED_BILL = { status: BillStatus.CLOSED } as const;

/**
 * QUAL LINHA DO RELATÓRIO A COBRANÇA ALIMENTA — espelho de `lancamentoDoTrilho`
 * (`payment-charges.service.ts`), que é quem escolhe o `PaymentMethod` na hora
 * de liquidar.
 *
 * Espelho e não importação porque aquela função é privada do módulo de
 * pagamentos de propósito: ela decide sobre DINHEIRO ENTRANDO, e o relatório só
 * lê. Enquanto forem duas, elas podem divergir — e é por isso que a divergência
 * é medida: `reports-extrato-do-gateway.spec.ts` exige que a soma bruta do
 * bloco do gateway caia exatamente nas mesmas linhas de método que o
 * `ExternalPaymentRecord` produziu para o mesmo período.
 */
function methodOfRail(
  rail: PaymentChargeRail,
  terminalKind: string | null,
): PaymentMethod {
  if (rail === PaymentChargeRail.TERMINAL) {
    // Sem `terminalKind` a escolha é CRÉDITO, pelo mesmo motivo da liquidação:
    // é o trilho mais lento a cair, então errar nessa direção atrasa um
    // reconhecimento em vez de antecipar dinheiro que ainda não chegou.
    return terminalKind === 'debit'
      ? PaymentMethod.CARD_TERMINAL_DEBIT
      : PaymentMethod.CARD_TERMINAL_CREDIT;
  }
  if (rail === PaymentChargeRail.CARD) return PaymentMethod.CARD_ONLINE;
  return PaymentMethod.PIX_ONLINE;
}

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * ESTORNO DESCONTA DO FATURAMENTO — e desconta NO DIA EM QUE ELE ACONTECEU.
   *
   * O DEFEITO QUE ISTO FECHA. `PaymentReversal` é lançamento compensatório: o
   * pagamento original permanece imutável (é o que permite reconstruir o que
   * aconteceu) e quem desconta é `Bill.paidCents`, recalculado em
   * `bills.service`. Todo agregado de pagamento daqui, porém, somava
   * `ExternalPaymentRecord.amountCents` BRUTO, sem nenhum join com estornos —
   * então uma venda estornada continuava contando cheia no faturamento por
   * método, na cobertura de pagamento e na reconciliação. O dono devolvia o
   * dinheiro e o relatório continuava dizendo que ele o tinha.
   *
   * AS DUAS LEITURAS, E POR QUE ESTA. Existe a leitura "abate no período do
   * PAGAMENTO" (a venda de terça vira zero retroativamente) e a leitura "abate
   * no período do ESTORNO" (terça continua com a venda, e o dia do estorno
   * carrega a saída). Escolhemos a segunda, e o critério é o único que importa
   * aqui: qual delas o dono consegue conferir CONTRA O EXTRATO.
   *
   *  - No extrato do banco e no do gateway a devolução é um lançamento PRÓPRIO,
   *    com a data DELE. Não existe extrato que reescreva a linha de terça;
   *    logo, um relatório que reescreve terça nunca vai bater com o papel.
   *  - Um período já conferido não pode mudar depois de conferido. Com a
   *    primeira leitura, o caixa fechado na terça e o mês fechado com o contador
   *    passariam a discordar do relatório no dia de um estorno — e a diferença
   *    apareceria sem nome, semanas depois, em cima de um número que ninguém
   *    mais consegue reconstituir.
   *  - No dinheiro em espécie a segunda leitura é literal: a nota SAI da gaveta
   *    no dia da devolução, não no dia da venda.
   *
   * O PREÇO DA ESCOLHA, dito por inteiro: estornar hoje uma venda do mês
   * passado deixa a linha daquele método NEGATIVA no período de hoje se não
   * houve venda nova por ela. É o comportamento certo — é exatamente assim que
   * o extrato mostra —, e por isso as linhas não são achatadas em zero: um piso
   * em zero esconderia a saída e faria a soma das partes discordar do total.
   *
   * A repartição por destino existe para a partição do relatório de pagamentos
   * continuar fechando (`recebido = em caixa + fora`): cada estorno abate no
   * MESMO balde em que o pagamento dele foi contado, nunca em outro.
   */
  private async reversalsInRange(
    tenantId: string,
    branchId: string,
    range: Range,
  ) {
    return readPaymentReversals(
      this.prisma,
      { tenantId, branchId },
      this.between(range),
    );
  }

  // ---- Descontos por motivo e por quem aprovou (10/11/2026) --------------

  /**
   * OS DESCONTOS DO PERIODO, POR MOTIVO E POR GERENTE. Contas FECHADAS no
   * periodo (a mesma regua do `overview`), so as que tiveram desconto. Conta
   * sem motivo (anterior aos ajustes, ou desconto de cupom) aparece como
   * `reason: null`; desconto do proprio caixa (sem gerente), como
   * `approverName: null`.
   */
  async discounts(user: JwtPayload, query: ReportQueryDto) {
    const branchId = this.getBranchId(user);
    const range = await this.resolveRange(user, query);
    const rows = await this.prisma.bill.groupBy({
      by: [
        'discountReason',
        'discountApprovedById',
        'discountApprovedByName',
        'discountOverLimit',
      ],
      where: {
        tenantId: user.tenantId,
        branchId,
        ...CLOSED_BILL,
        closedAt: this.between(range),
        discountCents: { gt: 0 },
      },
      _sum: { discountCents: true },
      _count: { _all: true },
    });
    const sum = <K extends string | null>(
      key: (row: (typeof rows)[number]) => K,
    ) => {
      const totals = new Map<K, { cents: number; count: number }>();
      for (const row of rows) {
        const current = totals.get(key(row)) ?? { cents: 0, count: 0 };
        current.cents += row._sum.discountCents ?? 0;
        current.count += row._count._all;
        totals.set(key(row), current);
      }
      return [...totals.entries()]
        .map(([value, total]) => ({ value, ...total }))
        .sort((a, b) => b.cents - a.cents);
    };
    return {
      period: { from: range.from, to: range.to },
      totalCents: rows.reduce(
        (total, row) => total + (row._sum.discountCents ?? 0),
        0,
      ),
      billsCount: rows.reduce((total, row) => total + row._count._all, 0),
      byReason: sum((row) => row.discountReason).map(({ value, ...rest }) => ({
        reason: value,
        ...rest,
      })),
      // Pelo ID do gerente (revisao do #527): dois "Marcos" nao viram um, e o
      // gerente que trocou de nome nao vira dois. O nome mostrado e o gravado.
      byApprover: sum((row) => row.discountApprovedById).map(
        ({ value, ...rest }) => ({
          approverId: value,
          approverName:
            rows.find((row) => row.discountApprovedById === value)
              ?.discountApprovedByName ?? null,
          ...rest,
        }),
      ),
      // Os que passaram do limite % da filial com o gerente (11/11/2026).
      overLimit: rows
        .filter((row) => row.discountOverLimit)
        .reduce(
          (total, row) => ({
            cents: total.cents + (row._sum.discountCents ?? 0),
            count: total.count + row._count._all,
          }),
          { cents: 0, count: 0 },
        ),
    };
  }

  // ---- Overview ----------------------------------------------------------

  async overview(user: JwtPayload, query: ReportQueryDto) {
    const branchId = this.getBranchId(user);
    const range = await this.resolveRange(user, query);

    const [
      bills,
      payments,
      reversals,
      sessions,
      reservations,
      stock,
      lowStock,
      itemsAgg,
    ] = await Promise.all([
      this.prisma.bill.aggregate({
        where: {
          tenantId: user.tenantId,
          branchId,
          ...CLOSED_BILL,
          closedAt: this.between(range),
        },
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
        where: {
          tenantId: user.tenantId,
          branchId,
          createdAt: this.between(range),
        },
        _sum: { amountCents: true },
        _count: { _all: true },
      }),
      this.reversalsInRange(user.tenantId, branchId, range),
      this.prisma.tableSession.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          closedAt: this.between(range),
        },
        select: { openedAt: true, closedAt: true, tableId: true },
      }),
      this.prisma.reservation.groupBy({
        by: ['status'],
        where: {
          tenantId: user.tenantId,
          branchId,
          startsAt: this.between(range),
        },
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
          tenantId: user.tenantId,
          branchId,
          status: { not: OrderItemStatus.CANCELLED },
          // So o que esta em conta: e o divisor de `averageItemsPerBill`.
          order: this.billedOrderWhere(range),
        },
        _sum: { quantity: true },
      }),
    ]);

    const billsClosed = bills._count._all;
    const netSalesCents = bills._sum.totalCents ?? 0;
    const grossSalesCents = bills._sum.subtotalCents ?? 0;
    const ticketProd = await this.prisma.kitchenTicket.aggregate({
      where: {
        tenantId: user.tenantId,
        branchId,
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
    // Líquido de estorno em TODAS as linhas — inclusive em `totalCents`, que é
    // o numerador de `paymentCoveragePercent` logo abaixo. Enquanto ele era
    // bruto, uma conta inteiramente estornada mantinha a cobertura em 100%.
    const paymentTotals = this.paymentTotals(payments, reversals.byMethod);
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
      /*
       * O ESTORNO COM NOME, ao lado dos números que ele já mudou.
       *
       * Ele mora aqui e NÃO dentro de `payments` por uma razão de contrato: as
       * linhas de `payments` são as barras do gráfico, e a soma delas tem de
       * fechar com `totalCents` (há prova disso em
       * `reports-card-terminal-totals.spec.ts`, para TODO o enum). Uma linha de
       * estorno lá dentro seria somada como se fosse mais uma forma de
       * pagamento e a soma passaria a discordar do total — o mesmo defeito que
       * aquela prova existe para impedir. Aqui ele é o que é: quanto do
       * recebido do período já voltou para o cliente.
       */
      reversedPaymentsCents: reversals.totalCents,
      reversedPaymentsCount: reversals.count,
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
        regionalization: range.regionalization,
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
    const range = await this.resolveRange(user, query);
    const base = {
      tenantId: user.tenantId,
      branchId,
      createdAt: this.between(range),
      method: { not: PaymentMethod.PENDING },
    };
    const [
      grouped,
      inCash,
      reviewedOutside,
      inWallet,
      pendingOutside,
      reversals,
      gateway,
    ] = await Promise.all([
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
      // A CARTEIRA DA FILIAL É UMA LINHA, não um resto. Enquanto ela caía
      // dentro de `pendingOutsideCents`, o dono lia como "pendente de revisão"
      // um dinheiro que já tinha destino declarado — e a única tela capaz de
      // apagar essa pendência mostrava zero. Fora dali sem linha própria seria
      // pior ainda: o dinheiro sumiria da soma em vez de mudar de coluna.
      this.prisma.externalPaymentRecord.aggregate({
        // `tenantId` explícito, além do que `base` já traz: o gate de escopo
        // de tenant lê o call site e não resolve spread. Consulta de dinheiro
        // é o último lugar onde vale "confie no spread".
        where: { ...base, ...PAYMENT_IN_WALLET, tenantId: user.tenantId },
        _sum: { amountCents: true },
      }),
      this.prisma.externalPaymentRecord.aggregate({
        where: { ...base, ...PAYMENT_WITHOUT_DESTINATION },
        _sum: { amountCents: true },
      }),
      this.reversalsInRange(user.tenantId, branchId, range),
      this.gatewayStatement(user.tenantId, branchId, range),
    ]);
    // Cada balde abate o SEU estorno, e só ele. É o que mantém a partição
    // fechando (`recebido = em caixa + fora`) depois de uma devolução: abater
    // tudo no total e nada nos destinos faria o relatório deixar de bater
    // consigo mesmo no dia do primeiro estorno.
    const total =
      grouped.reduce((t, g) => t + (g._sum.amountCents ?? 0), 0) -
      reversals.totalCents;
    const inCashCents =
      (inCash._sum.amountCents ?? 0) - reversals.inCashRegisterCents;
    const reviewedOutsideCents =
      (reviewedOutside._sum.amountCents ?? 0) - reversals.reviewedOutsideCents;
    const inWalletCents =
      (inWallet._sum.amountCents ?? 0) - reversals.inWalletCents;
    const pendingOutsideCents =
      (pendingOutside._sum.amountCents ?? 0) - reversals.pendingOutsideCents;
    return {
      period: { from: range.from, to: range.to },
      totalCents: total,
      /*
       * QUANTO VOLTOU, dito em voz alta. `totalCents` já está líquido — sem
       * esta linha o dono veria um total menor sem nenhuma explicação na folha,
       * que é a segunda pior forma de errar depois de mostrar o bruto.
       */
      grossCents: total + reversals.totalCents,
      reversedCents: reversals.totalCents,
      reversedCount: reversals.count,
      refunds: reversals.detail,
      /**
       * O EXTRATO DO GATEWAY: quanto ele reteve, quanto sobra e quando cai.
       * Ver `gatewayStatement`.
       */
      gateway,
      // Reconciliação: recebido no sistema vs conferido em caixa vs fora de caixa.
      reconciliation: {
        receivedCents: total,
        inCashRegisterCents: inCashCents,
        // Os quatro destinos particionam o recebido: gaveta, conferido/ignorado
        // fora, carteira e ainda-sem-destino. `outsideCashCents` continua sendo
        // TUDO que não está numa gaveta, para que `recebido = em caixa + fora`
        // continue fechando; a carteira só deixou de se esconder dentro do
        // pendente.
        outsideCashCents:
          reviewedOutsideCents + inWalletCents + pendingOutsideCents,
        reviewedOutsideCents,
        inWalletCents,
        pendingOutsideCents,
      },
      methods: Object.values(PaymentMethod)
        .map((method) => {
          const row = grouped.find((g) => g.method === method);
          const reversedCents = reversals.byMethod.get(method) ?? 0;
          const amount = (row?._sum.amountCents ?? 0) - reversedCents;
          return {
            method,
            count: row?._count._all ?? 0,
            amountCents: amount,
            grossCents: row?._sum.amountCents ?? 0,
            reversedCents,
            percent: total > 0 ? Math.round((amount / total) * 1000) / 10 : 0,
          };
        })
        /*
         * `amountCents !== 0` e não `> 0`, mais o estorno como terceiro
         * critério. Um estorno de uma venda de OUTRO período deixa a linha com
         * contagem zero e valor negativo — e com o filtro antigo ela seria
         * descartada JUSTAMENTE por isso, enquanto `totalCents` continuaria
         * subtraindo o valor. A soma das partes discordaria do total, sem nada
         * na folha apontando onde.
         */
        .filter(
          (m) => m.amountCents !== 0 || m.count > 0 || m.reversedCents > 0,
        ),
    };
  }

  /**
   * O EXTRATO DO GATEWAY — quanto ele reteve, quanto sobra, e QUANDO cai.
   *
   * O DEFEITO QUE ISTO FECHA. `feeCents`, `netCents` e `settlementDate` são
   * gravados por cobrança desde que a conciliação existe, e NINGUÉM os lia: o
   * relatório de pagamentos separava as linhas por extrato de provedor — com
   * comentários dizendo que cada uma "bate contra o extrato" — e exibia só o
   * BRUTO. O financeiro não conseguia responder as duas perguntas que fecham o
   * mês: quanto o gateway reteve, e quanto cai (e quando). Os dados estavam no
   * banco o tempo todo; o que faltava era leitura.
   *
   * SÓ `SETTLED`, e isso é uma escolha. É o estado em que a cobrança virou
   * `ExternalPaymentRecord` — ou seja, o único conjunto cujo bruto é o MESMO
   * que as linhas de método logo acima somam. Incluir `PAID` (dinheiro no
   * gateway que o domínio recusou registrar) faria o bloco do gateway
   * discordar do resto do relatório por um valor sem nome; esse dinheiro tem
   * lugar próprio, e é a listagem de cobranças que exigem atenção.
   *
   * CORTE POR `paidAt`, e não pelo `createdAt` do lançamento. É a data que o
   * provedor usa no extrato dele — e o extrato é contra o que este bloco
   * existe para ser conferido. Os dois instantes distam segundos no caminho
   * normal (a liquidação é imediata) e podem distar dias quando um webhook se
   * perde e a varredura conclui depois; nesse caso é a data do provedor que
   * está certa.
   *
   * NULO NÃO VIRA ZERO, em nenhuma das três colunas. Zero afirmaria "taxa
   * nenhuma", que é a mentira mais cara possível num relatório de taxa. Uma
   * cobrança sem taxa informada entra em `unreportedCount` e no bruto, e fica
   * FORA de `feeCents`/`netCents` — o dono lê "de N cobranças, M ainda não
   * têm taxa informada pelo provedor" em vez de ler um líquido inventado.
   */
  private async gatewayStatement(
    tenantId: string,
    branchId: string,
    range: Range,
  ) {
    const charges = await this.prisma.paymentCharge.findMany({
      where: {
        tenantId,
        branchId,
        status: PaymentChargeStatus.SETTLED,
        paidAt: this.between(range),
      },
      select: {
        amountCents: true,
        feeCents: true,
        netCents: true,
        settlementDate: true,
        rail: true,
        terminalKind: true,
      },
    });

    type MethodBucket = {
      method: PaymentMethod;
      count: number;
      grossCents: number;
      feeCents: number;
      netCents: number;
      unreportedCount: number;
    };
    const byMethod = new Map<PaymentMethod, MethodBucket>();
    const bySettlementDate = new Map<
      string,
      { date: string; count: number; netCents: number; unreportedCount: number }
    >();

    let grossCents = 0;
    let feeCents = 0;
    let netCents = 0;
    let unreportedCount = 0;
    let unreportedGrossCents = 0;
    let unscheduledCount = 0;
    let unscheduledNetCents = 0;

    for (const charge of charges) {
      const method = methodOfRail(charge.rail, charge.terminalKind);
      const bucket = byMethod.get(method) ?? {
        method,
        count: 0,
        grossCents: 0,
        feeCents: 0,
        netCents: 0,
        unreportedCount: 0,
      };
      bucket.count += 1;
      bucket.grossCents += charge.amountCents;
      grossCents += charge.amountCents;

      // As duas colunas andam juntas: o líquido é CONFIRMADO pelo provedor,
      // nunca derivado aqui. Ter uma sem a outra é o mesmo que não ter — e
      // derivar `amountCents - feeCents` inventaria um número que o extrato
      // contradiz no primeiro parcelamento.
      const informed = charge.feeCents !== null && charge.netCents !== null;
      if (informed) {
        bucket.feeCents += charge.feeCents!;
        bucket.netCents += charge.netCents!;
        feeCents += charge.feeCents!;
        netCents += charge.netCents!;
      } else {
        bucket.unreportedCount += 1;
        unreportedCount += 1;
        unreportedGrossCents += charge.amountCents;
      }
      byMethod.set(method, bucket);

      if (charge.settlementDate === null) {
        // Liquidada aqui, sem data de repasse do provedor: dinheiro que já é
        // nosso e cuja DATA de chegada ainda não dá para prometer. Contado à
        // parte para não sumir da soma nem virar uma data inventada.
        unscheduledCount += 1;
        unscheduledNetCents += charge.netCents ?? 0;
        continue;
      }
      // Dia do REPASSE no fuso da filial: quem confere abre o extrato no dia
      // dele, não em UTC. Numa filial a oeste, agrupar em UTC joga o repasse
      // do fim da tarde para o dia seguinte.
      const key = localDateKey(
        charge.settlementDate,
        range.regionalization.timeZone,
      );
      const day = bySettlementDate.get(key) ?? {
        date: key,
        count: 0,
        netCents: 0,
        unreportedCount: 0,
      };
      day.count += 1;
      if (charge.netCents !== null) day.netCents += charge.netCents;
      else day.unreportedCount += 1;
      bySettlementDate.set(key, day);
    }

    return {
      chargesCount: charges.length,
      grossCents,
      feeCents,
      netCents,
      /**
       * A taxa como PERCENTUAL do que teve taxa informada — e não do bruto
       * inteiro. Dividir pelo bruto todo faria o MDR parecer menor toda vez que
       * uma cobrança chegasse sem taxa, que é justamente quando o número mais
       * engana.
       */
      feePercent: percent(feeCents, grossCents - unreportedGrossCents),
      unreportedCount,
      unreportedGrossCents,
      byMethod: [...byMethod.values()].sort(
        (a, b) => b.grossCents - a.grossCents,
      ),
      /** O previsto a receber, por data de repasse. */
      expectedSettlements: [...bySettlementDate.values()].sort((a, b) =>
        a.date.localeCompare(b.date),
      ),
      unscheduledCount,
      unscheduledNetCents,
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
    const range = await this.resolveRange(user, query);
    const where = { tenantId: user.tenantId, branchId };

    /*
     * OS DOIS LADOS DA COMPARAÇÃO PASSAM A FALAR A MESMA LÍNGUA — e é a mesma
     * raiz do estorno que some do faturamento, vista de outro ângulo.
     *
     * `bill.paidCents` é escrito por `recalculateBill`: ele PULA os registros
     * `PENDING` (que não são dinheiro) e desconta os estornos de cada
     * pagamento. O lado de cá somava `bill.payments` BRUTO, com PENDING dentro
     * e sem estorno nenhum. Resultado: todo estorno legítimo acendia
     * `sales_vs_payments` E incrementava `paidVsTotalBad` em
     * `bills_integrity` — dois vermelhos, nenhum defeito. O operador que
     * devolve dinheiro ao cliente ganhava um laudo dizendo que a contabilidade
     * dele estava quebrada, e o dia em que a contabilidade quebrasse de
     * verdade o alarme já teria a cor do ruído.
     *
     * O `Math.max(0, ...)` por pagamento é cópia deliberada da mesma linha de
     * `recalculateBill`: aqui a comparação é com o VALOR QUE AQUELE CÓDIGO
     * ESCREVEU, então o que vale não é o que parece mais correto, é o que ele
     * faz. Divergir num detalhe é reintroduzir o falso positivo em outro lugar.
     *
     * Sem corte de período nos estornos, de propósito: `paidCents` é uma coluna
     * acumulada sobre a vida inteira da conta. O recorte do período está em
     * QUAIS contas entram no conjunto (`closedAt`), não em quais estornos
     * contam. É o oposto da regra do faturamento por período logo acima — e as
     * duas estão certas, porque respondem perguntas diferentes: lá "quanto
     * entrou e saiu neste período", aqui "esta conta fecha consigo mesma".
     */
    const bills = await this.prisma.bill.findMany({
      // Escopo escrito aqui, e não herdado do `where` de cima: a catraca de
      // isolamento lê o argumento da chamada, e este conjunto de contas
      // alimenta o laudo que decide se o dinheiro do dia bate.
      where: {
        tenantId: user.tenantId,
        branchId,
        ...CLOSED_BILL,
        closedAt: this.between(range),
      },
      include: { payments: { include: { reversals: true } }, items: true },
    });
    let billTotal = 0;
    let billPaid = 0;
    let payForBills = 0;
    let reversedForBills = 0;
    let formulaBad = 0;
    let itemsBad = 0;
    let paidVsTotalBad = 0;
    for (const bill of bills) {
      billTotal += bill.totalCents;
      billPaid += bill.paidCents;
      let pay = 0;
      let reversed = 0;
      for (const payment of bill.payments) {
        if (payment.method === PaymentMethod.PENDING) continue;
        const reversedHere = payment.reversals.reduce(
          (s, r) => s + r.amountCents,
          0,
        );
        reversed += reversedHere;
        pay += Math.max(0, payment.amountCents - reversedHere);
      }
      payForBills += pay;
      reversedForBills += reversed;
      if (
        bill.subtotalCents + bill.serviceFeeCents - bill.discountCents !==
        bill.totalCents
      )
        formulaBad += 1;
      if (
        bill.items.reduce((s, i) => s + i.totalCents, 0) !== bill.subtotalCents
      )
        itemsBad += 1;
      // A invariante de conta FECHADA não é "pago = total": é "pago + devolvido
      // = total". As duas eram a mesma frase enquanto estorno não existia.
      if (bill.paidCents + reversed !== bill.totalCents) paidVsTotalBad += 1;
    }

    // 2. Pagamentos no período
    const paymentsWhere = {
      ...where,
      createdAt: this.between(range),
      method: { not: PaymentMethod.PENDING },
    };
    const [payAll, payInCash, payOutCash, periodReversals] = await Promise.all([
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
      this.reversalsInRange(user.tenantId, branchId, range),
    ]);
    // Estorno do PERÍODO abatendo em cada metade, para `payments_split`
    // continuar fechando (`recebido = em caixa + fora`) depois da devolução.
    const outOfCashReversals =
      periodReversals.totalCents - periodReversals.inCashRegisterCents;
    const payTotal =
      (payAll._sum.amountCents ?? 0) - periodReversals.totalCents;
    const inCash =
      (payInCash._sum.amountCents ?? 0) - periodReversals.inCashRegisterCents;
    const outCash = (payOutCash._sum.amountCents ?? 0) - outOfCashReversals;

    // 3. Caixas fechados no período: esperado salvo vs recalculado
    const registers = await this.prisma.cashRegister.findMany({
      where: { ...where, status: 'CLOSED', closedAt: this.between(range) },
      // `reversals` entra junto porque o dinheiro da gaveta é LÍQUIDO: devolver
      // em espécie tira nota da gaveta sem gerar `CashMovement` nenhum.
      include: {
        movements: true,
        paymentRecords: { include: { reversals: true } },
      },
    });
    let cashDriftCount = 0;
    let cashDriftCents = 0;
    for (const reg of registers) {
      // A MESMA fórmula do escritor da coluna, e não uma terceira cópia dela.
      // Enquanto esta linha recalculava à mão, ela somava dinheiro BRUTO e
      // ignorava `ADJUSTMENT` — então todo caixa com um ajuste de turno ou um
      // estorno em espécie acendia este cheque para sempre. Ver `caixa-esperado.ts`.
      const expected = caixaEsperadoCents(reg);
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
          ? `${bills.length} conta(s) conferida(s): total = subtotal + taxa − desconto, pago + estornado = total, subtotal = itens.`
          : `Divergências — fórmula: ${formulaBad}, itens: ${itemsBad}, pago+estornado≠total: ${paidVsTotalBad}.`,
      },
      {
        key: 'sales_vs_payments',
        label: 'Recebido = pagamentos das contas',
        leftLabel: 'Pago nas contas',
        leftCents: billPaid,
        // "Σ pagamentos líquido de estorno", e não "Σ pagamentos": o rótulo
        // muda porque o número mudou. Um rótulo que promete o bruto sobre um
        // valor líquido faz o leitor procurar defeito na diferença.
        rightLabel: 'Σ pagamentos (líquido de estorno)',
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
            : `${cashDriftCount} caixa(s) com divergência (Σ ${formatMoney(cashDriftCents, range.regionalization)}). Verifique pagamentos vinculados após o fechamento.`,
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
          /** Devolvido nas contas do conjunto, sobre a vida inteira delas. */
          reversedCents: reversedForBills,
        },
        payments: {
          totalCents: payTotal,
          inCashCents: inCash,
          outCashCents: outCash,
          /** Devolvido NO PERÍODO — a leitura de extrato, ver `reversalsInRange`. */
          reversedCents: periodReversals.totalCents,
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

  async products(user: JwtPayload, query: BrandReportQueryDto) {
    const branchId = this.getBranchId(user);
    const range = await this.resolveRange(user, query);
    const items = await this.prisma.orderItem.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: { not: OrderItemStatus.CANCELLED },
        order: {
          ...(query.brandId
            ? { brandId: query.brandId === 'none' ? null : query.brandId }
            : {}),
          ...this.soldOrderWhere(range),
        },
      },
      select: {
        quantity: true,
        unitPriceCents: true,
        productId: true,
        // Custo NUNCA sai daqui direto. `ORDER_ITEM_COGS_SELECT` carrega os
        // três degraus (congelado, receita, manual) e `resolveOrderItemCogs`
        // decide — era ler `product.costCents` sozinho aqui, enquanto o
        // `overview()` lia o razão do estoque, que fazia o MESMO relatório
        // (`full()`) devolver dois custos para o mesmo prato.
        ...ORDER_ITEM_COGS_SELECT,
        product: {
          select: {
            name: true,
            category: { select: { name: true } },
            ...ORDER_ITEM_COGS_SELECT.product.select,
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
        /** Unidades cujo custo a autoridade não conhece. */
        unknownCostUnits: number;
        /**
         * Unidades cujo custo veio de uma receita com ingrediente SEM PREÇO —
         * o número existe, mas é um PISO. Sem esta contagem, margem
         * superestimada e margem apurada ficam indistinguíveis na tela.
         */
        partialCostUnits: number;
        sources: Set<string>;
      }
    >();
    for (const item of items) {
      const acc = map.get(item.productId) ?? {
        name: item.product.name,
        category: item.product.category?.name ?? 'Sem categoria',
        quantity: 0,
        revenue: 0,
        cost: 0,
        unknownCostUnits: 0,
        partialCostUnits: 0,
        sources: new Set<string>(),
      };
      const cogs = resolveOrderItemCogs(item);
      acc.quantity += item.quantity;
      acc.revenue += item.unitPriceCents * item.quantity;
      acc.cost += cogs.unitCostCents * item.quantity;
      if (!cogs.known) acc.unknownCostUnits += item.quantity;
      if (cogs.partial) acc.partialCostUnits += item.quantity;
      acc.sources.add(cogs.source);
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
        // PROCEDÊNCIA DO NÚMERO, junto do número. Sem isto, "custo 12,00" é
        // indistinguível de "não sei o custo, assumi zero" — e a segunda
        // aparece na tela como margem 100%. Campos ADITIVOS: a forma antiga
        // (costCents/marginCents/marginPercent) segue idêntica para quem já
        // consome o relatório.
        costSources: [...v.sources].sort(),
        unitsWithoutCost: v.unknownCostUnits,
        /**
         * Unidades cujo custo é PISO, não custo: a receita respondeu com
         * ingrediente sem preço. `costSources` continua sendo o conjunto
         * fechado de degraus (o front tipa isso); a ressalva vem aqui, num
         * campo próprio, para não alargar o enum a cada nuance.
         */
        unitsWithPartialCost: v.partialCostUnits,
        marginCents: v.revenue - v.cost,
        marginPercent:
          v.revenue > 0
            ? Math.round(((v.revenue - v.cost) / v.revenue) * 1000) / 10
            : 0,
      }))
      .sort((a, b) => b.revenueCents - a.revenueCents);

    return { period: { from: range.from, to: range.to }, products: rows };
  }

  async categories(user: JwtPayload, query: BrandReportQueryDto) {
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
    const range = await this.resolveRange(user, query);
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

    const reversals = await this.reversalsInRange(
      user.tenantId,
      branchId,
      range,
    );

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
      refunds: reversals.detail,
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
    const range = await this.resolveRange(user, query);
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
    const range = await this.resolveRange(user, query);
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
        readyHow: true,
        kitchenStation: { select: { name: true } },
        // Para `summary.lateTickets` (app do dono, 20/11/2026).
        cancelledAt: true,
        // O carimbo de reserva da comanda CANCELADA sem `cancelledAt` (ver
        // `lateTickets`): coluna da propria linha, sem consulta a mais.
        updatedAt: true,
        readyDeadlineAt: true,
        // O limite de atraso da filial vem junto das comandas, e nao numa
        // consulta propria: periodo sem comanda nao paga leitura nenhuma, e
        // com comanda o Prisma resolve a relacao numa ida so ao banco.
        branch: {
          select: {
            settings: { select: { lateOrderThresholdMinutes: true } },
          },
        },
      },
    });

    // Pronto pelo tempo (15/11/2026): a media de preparo e o tempo de cozinha
    // medido, entao so conta o pronto que a cozinha deu (`KITCHEN`) e o de
    // antes da coluna (NULL, legado). O pronto confirmado pelo tempo
    // (`TIME_CONFIRMED`) e o marcado antes do tempo (`EARLY`) dizem quando
    // alguem confirmou, nao quando a comida ficou pronta: ficam fora das duas
    // medias do pronto e aparecem so em `readyHowCounts`. A entrega
    // (`deliveredAt`) e um toque proprio e segue contando todas.
    const kitchenTimed = tickets.filter(
      (ticket) =>
        (ticket.readyHow ?? null) === null || ticket.readyHow === 'KITCHEN',
    );

    // Creation cohort, observed only through the selected period's end.
    const observedUntil = new Date(
      Math.min(Date.now(), range.endExclusive.getTime()),
    );
    const eventWithin = (value: Date | null) =>
      value && value < observedUntil ? value : null;
    const diff = (a: Date | null, b: Date | null) =>
      a && b && a >= b ? (a.getTime() - b.getTime()) / 60_000 : null;
    const timing = (values: (number | null)[]) => {
      const valid = values.filter(
        (value): value is number =>
          value !== null && Number.isFinite(value) && value >= 0,
      );
      return {
        averageMinutes: valid.length
          ? Math.round(
              (valid.reduce((sum, value) => sum + value, 0) / valid.length) *
                10,
            ) / 10
          : null,
        sampleCount: valid.length,
        excludedCount: values.length - valid.length,
      };
    };
    const prep = timing(
      kitchenTimed.map((ticket) =>
        diff(eventWithin(ticket.readyAt), ticket.startedAt),
      ),
    );
    const toReady = timing(
      kitchenTimed.map((ticket) =>
        diff(eventWithin(ticket.readyAt), ticket.createdAt),
      ),
    );
    // O tamanho de cada amostra do pronto, entre as comandas que ficaram
    // prontas dentro da janela observada: comanda ainda em preparo tem
    // `readyHow` NULL e nao e "legado".
    const readyHowCounts = {
      kitchen: 0,
      timeConfirmed: 0,
      early: 0,
      legacy: 0,
    };
    for (const ticket of tickets) {
      if (!eventWithin(ticket.readyAt)) continue;
      if (ticket.readyHow === 'KITCHEN') readyHowCounts.kitchen += 1;
      else if (ticket.readyHow === 'TIME_CONFIRMED')
        readyHowCounts.timeConfirmed += 1;
      else if (ticket.readyHow === 'EARLY') readyHowCounts.early += 1;
      else if ((ticket.readyHow ?? null) === null) readyHowCounts.legacy += 1;
    }
    const toDeliver = timing(
      tickets.map((ticket) =>
        diff(eventWithin(ticket.deliveredAt), ticket.createdAt),
      ),
    );
    /*
     * COMANDAS QUE PASSARAM DO LIMITE — o mesmo criterio do aviso de atraso
     * (`AlertsEngineService.checkLateTickets`,
     * `operational-alerts/alerts-engine.service.ts`). Replicado aqui, e nao
     * importado, porque aquela regra e privada do motor e mora dentro de uma
     * varredura que grava aviso; o relatorio so le. Se uma mudar, mude a outra:
     *
     *  - Fica fora a comanda com prazo da loja (`readyDeadlineAt`): ela e
     *    vigiada pelo prazo dela (`ORDER_READY_OVERDUE`), nao por este limite.
     *  - A comanda esta "na fila" (OPEN/IN_PREPARATION) da criacao ate o
     *    primeiro de: pronto, entregue ou cancelada; a que segue na fila conta
     *    ate o fim da janela observada. Atrasou se esse tempo, em minutos
     *    inteiros (`minutesSince` do motor), chegou ao limite.
     *  - O limite e o `lateOrderThresholdMinutes` ATUAL da filial: a
     *    configuracao nao guarda historico, entao um periodo antigo e julgado
     *    pelo limite de hoje. Sem linha de configuracao vale o padrao do
     *    schema (20), o mesmo que `ensureBranchSettings` gravaria para o motor.
     *
     * Diferenca honesta: o motor olha a cada varredura, entao uma comanda que
     * passou do limite por segundos pode nunca ter virado aviso; aqui ela conta.
     *
     * A comanda CANCELADA SEM `cancelledAt`: o cancelamento que vem do parceiro
     * (`integration-sync.service.ts`, junto de `settlePartnerCancellation`)
     * grava so o status, sem o carimbo. Sem cuidado ela "seguia na fila" ate o
     * fim da janela e contava como atrasada uma comanda que ninguem ia fazer.
     * Vale entao o carimbo que existe de verdade, `updatedAt` (o `updateMany`
     * do cancelamento o renova): na cancelada ele e o momento do cancelamento
     * ou depois, nunca antes, entao no maximo alonga a fila de quem foi tocada
     * de novo depois de cancelada. Sem nenhum carimbo, ela fica fora.
     */
    const lateThresholdMinutes =
      tickets[0]?.branch?.settings?.lateOrderThresholdMinutes ?? 20;
    const lateTickets = tickets.filter((ticket) => {
      if ((ticket.readyDeadlineAt ?? null) !== null) return false;
      const cancelledAt =
        ticket.cancelledAt ??
        (ticket.status === KitchenTicketStatus.CANCELLED
          ? ticket.updatedAt
          : null);
      if (ticket.status === KitchenTicketStatus.CANCELLED && !cancelledAt) {
        return false;
      }
      const leftQueueAt = [
        eventWithin(ticket.readyAt),
        eventWithin(ticket.deliveredAt),
        eventWithin(cancelledAt),
      ].reduce<Date>(
        (first, value) => (value && value < first ? value : first),
        observedUntil,
      );
      const minutes = Math.max(
        0,
        Math.floor(
          (leftQueueAt.getTime() - ticket.createdAt.getTime()) / 60_000,
        ),
      );
      return minutes >= lateThresholdMinutes;
    }).length;

    const byStation = new Map<string, (number | null)[]>();
    for (const ticket of tickets) {
      const name = ticket.kitchenStation?.name ?? 'Sem estação';
      const values = byStation.get(name) ?? [];
      values.push(diff(eventWithin(ticket.deliveredAt), ticket.createdAt));
      byStation.set(name, values);
    }
    return {
      period: { from: range.from, to: range.to },
      cohort: 'created-in-period' as const,
      observedUntil: observedUntil.toISOString(),
      summary: {
        ticketsCreated: tickets.length,
        ticketsDelivered: tickets.filter((ticket) =>
          eventWithin(ticket.deliveredAt),
        ).length,
        avgPrepMinutes: prep.averageMinutes,
        avgToReadyMinutes: toReady.averageMinutes,
        avgToDeliverMinutes: toDeliver.averageMinutes,
        prepSampleCount: prep.sampleCount,
        prepExcludedCount: prep.excludedCount,
        toReadySampleCount: toReady.sampleCount,
        toReadyExcludedCount: toReady.excludedCount,
        toDeliverSampleCount: toDeliver.sampleCount,
        toDeliverExcludedCount: toDeliver.excludedCount,
        lateTickets,
      },
      readyHowCounts,
      stations: [...byStation.entries()].map(([station, values]) => {
        const sample = timing(values);
        return {
          station,
          tickets: values.length,
          avgMinutes: sample.averageMinutes,
          sampleCount: sample.sampleCount,
          excludedCount: sample.excludedCount,
        };
      }),
    };
  }

  // ---- Inventory ---------------------------------------------------------

  async inventory(user: JwtPayload, query: ReportQueryDto) {
    const branchId = this.getBranchId(user);
    const range = await this.resolveRange(user, query);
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
    const range = await this.resolveRange(user, query);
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
    const range = await this.resolveRange(user, query);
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
    regionalization: Regionalization;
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
        message: `Diferenca de ${formatMoney(paymentDelta, input.regionalization)} entre recebido e vendas liquidas.`,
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
        message: `Perdas somam ${formatMoney(input.wasteCents, input.regionalization)} no periodo.`,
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
    /**
     * O que foi ESTORNADO no período, por método. Ausente vale "nenhum": os
     * chamadores que não têm a informação continuam lendo o bruto em vez de
     * receber um líquido silenciosamente errado.
     */
    reversedByMethod: ReadonlyMap<PaymentMethod, number> = new Map(),
  ) {
    const get = (method: PaymentMethod) =>
      (grouped.find((g) => g.method === method)?._sum.amountCents ?? 0) -
      (reversedByMethod.get(method) ?? 0);
    return {
      cashCents: get(PaymentMethod.CASH),
      creditMachineCents: get(PaymentMethod.CREDIT_MACHINE),
      debitMachineCents: get(PaymentMethod.DEBIT_MACHINE),
      pixExternalCents: get(PaymentMethod.PIX_EXTERNAL),
      // Separado de `pixExternalCents` porque responde outra pergunta: o
      // externo o dono confere no extrato do banco dele, este no extrato do
      // gateway — e so este chega liquido de taxa.
      pixOnlineCents: get(PaymentMethod.PIX_ONLINE),
      // Ao lado de `pixOnlineCents` e NAO somado a `creditMachineCents`: os
      // dois valores de maquininha o dono confere no extrato da adquirente
      // dele, este no extrato do PagSeguro. Somar faria as duas conferencias
      // discordarem do relatorio ao mesmo tempo, e nenhuma delas apontaria onde.
      // Tambem e a unica linha que responde "quanto o gateway ainda me deve em
      // cartao" — no credito o repasse e D+30, ou por parcela.
      cardOnlineCents: get(PaymentMethod.CARD_ONLINE),
      // DUAS linhas, e nem uma nem tres. Nao entram em `creditMachineCents` /
      // `debitMachineCents` porque a adquirente da casa nao tem essa venda no
      // extrato — quem cobrou foi o sistema, e o dinheiro caiu na conta Mercado
      // Pago da filial. Nao entram em `cardOnlineCents` porque aquela linha
      // responde pelo cartao do LINK, que nunca encostou em aparelho nenhum:
      // juntar as duas cobrancas numa linha so faria o dono conferir contra um
      // extrato o total de outro, e nenhuma das duas conferencias apontaria
      // onde.
      //
      // E sao duas entre si porque o debito liquida em D+1 e o credito em D+30
      // (ou por parcela). Uma linha unica somaria dinheiro que ja esta na conta
      // com dinheiro que o provedor ainda deve — que e exatamente a pergunta
      // que estas linhas existem para responder, e a mesma razao pela qual
      // `CREDIT_MACHINE` e `DEBIT_MACHINE` sempre foram dois valores.
      cardTerminalCreditCents: get(PaymentMethod.CARD_TERMINAL_CREDIT),
      cardTerminalDebitCents: get(PaymentMethod.CARD_TERMINAL_DEBIT),
      voucherCents: get(PaymentMethod.VOUCHER),
      /*
       * AS DUAS LINHAS QUE FALTAVAM, e o defeito que a ausencia delas causava.
       *
       * `totalCents` soma TODO metodo que nao e `PENDING`. As linhas nomeadas
       * acima sao o que a tela desenha como barras. Enquanto `COURTESY` e
       * `CHANNEL_PREPAID` existiam no enum e nao aqui, um periodo com qualquer
       * um dos dois produzia um grafico cuja soma das barras era MENOR que o
       * total impresso ao lado — e nada ficava vermelho. O dono olha um
       * relatorio que nao bate consigo mesmo e nao tem como descobrir por que.
       *
       * Elas nao se juntam a nenhuma linha existente, pela mesma regra que
       * separa todas as outras: cada uma responde "onde esta o dinheiro e
       * contra o que se confere". Cortesia nao esta em lugar nenhum — foi
       * perdoada, e some da conferencia de caixa; pre-pago de canal esta com o
       * marketplace e vira repasse, nao recebimento da casa.
       */
      courtesyCents: get(PaymentMethod.COURTESY),
      channelPrepaidCents: get(PaymentMethod.CHANNEL_PREPAID),
      pendingCents: get(PaymentMethod.PENDING),
      /*
       * O total desce pelo mesmo caminho das linhas: bruto do período menos
       * estorno do período. `PENDING` fica de fora dos DOIS lados — registro
       * pendente não é dinheiro, e `bills.service` recusa estornar um.
       */
      totalCents:
        grouped
          .filter((g) => g.method !== PaymentMethod.PENDING)
          .reduce((t, g) => t + (g._sum.amountCents ?? 0), 0) -
        [...reversedByMethod.entries()]
          .filter(([method]) => method !== PaymentMethod.PENDING)
          .reduce((t, [, cents]) => t + cents, 0),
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
    const range = await this.resolveRange(user, query);
    const normalizedQuery: ReportQueryDto = {
      from: range.from,
      to: range.to,
    };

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
      this.overview(user, normalizedQuery),
      this.payments(user, normalizedQuery),
      this.products(user, normalizedQuery),
      this.categories(user, normalizedQuery),
      this.cash(user, normalizedQuery),
      this.tables(user, normalizedQuery),
      this.production(user, normalizedQuery),
      this.inventory(user, normalizedQuery),
      this.customers(user, normalizedQuery),
      this.reservations(user, normalizedQuery),
      this.reconciliation(user, normalizedQuery),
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
      unlinkedReversals,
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
      // linha que mais some de relatório e mais aparece na conferência — e por
      // isso ela usa a MESMA definição de "sem destino" da tela de Caixa. O
      // dinheiro guardado na carteira JÁ foi resolvido: contá-lo aqui acendia um
      // vermelho permanente no painel do dono, sem gesto nenhum capaz de apagá-lo.
      this.prisma.externalPaymentRecord.aggregate({
        where: { ...where, ...PAYMENT_WITHOUT_DESTINATION },
        _sum: { amountCents: true },
        _count: true,
      }),
      /*
       * O QUE JÁ VOLTOU DESSE DINHEIRO SEM DESTINO — sem corte de período,
       * porque este bloco não tem período: ele responde "o que está em aberto
       * NESTE instante". Um pagamento inteiramente estornado deixa de ser
       * dinheiro parado no mesmo segundo em que a devolução é lançada, e sem
       * este desconto o painel do dono continuaria mostrando um valor que já
       * não existe — um vermelho sem gesto capaz de apagá-lo, que é como um
       * alarme deixa de ser lido.
       *
       * `tenantId`/`branchId` repetidos DENTRO do filtro do pagamento, além do
       * de fora: o guard de escopo lê o call site e não atravessa relação.
       */
      this.prisma.paymentReversal.aggregate({
        where: {
          ...where,
          payment: { ...where, ...PAYMENT_WITHOUT_DESTINATION },
        },
        _sum: { amountCents: true },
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
      /*
       * A CONTAGEM CONTINUA SENDO DE REGISTROS, e o valor é que fica líquido.
       *
       * Parece incoerente ver `1 pendência, R$ 0,00` e não é: a lista que
       * resolve a pendência (`findUnlinkedPayments`, na tela de Caixa) enxerga
       * o REGISTRO, e ele continua lá pedindo um destino declarado mesmo
       * depois de o valor voltar ao cliente. Fazer a contagem divergir da
       * lista devolveria, por outro caminho, o defeito que este bloco existe
       * para não ter: um número no painel do dono que a única tela capaz de
       * apagá-lo não confirma.
       */
      unresolvedPaymentsCount: unlinkedPayments._count,
      unresolvedPaymentsCents:
        (unlinkedPayments._sum.amountCents ?? 0) -
        (unlinkedReversals._sum.amountCents ?? 0),
    };
  }

  // ---- Canais de venda ---------------------------------------------------

  /**
   * Receita, volume e ticket por ORIGEM COMERCIAL.
   *
   * Nao reaproveita `products()` de proposito. Aquele relatorio parte da conta
   * FECHADA de uma sessao de mesa — e pedido de iFood e de link publico nao tem
   * sessao nem conta. Reusar aquele caminho contaria o marketplace como zero e
   * o dono concluiria que o canal nao vende nada.
   *
   * Corta pelo `createdAt` do pedido, nao pelo fechamento da conta, pelo mesmo
   * motivo: e o unico marco temporal que os tres canais compartilham.
   */
  async channels(user: JwtPayload, query: BrandReportQueryDto) {
    const branchId = this.getBranchId(user);
    const range = await this.resolveRange(user, query);

    const orders = await this.prisma.order.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        createdAt: this.between(range),
        ...soldOrderBrandWhere(query.brandId),
        // Cancelado nao e venda, mas e contado a parte: a taxa de recusa por
        // canal e um numero operacional que o dono precisa ver.
      },
      select: {
        brand: { select: { id: true, name: true } },
        id: true,
        origin: true,
        channel: true,
        status: true,
        totalCents: true,
        subtotalCents: true,
        createdAt: true,
        sentAt: true,
        // Financeiro CONGELADO do pedido de canal (ChannelOrderLink). E de la,
        // e nao da configuracao atual, que sai a comissao: a configuracao de
        // hoje nao pode reescrever a margem de pedidos passados. Pedido
        // interno/link publico nao tem vinculo — e portanto nao tem comissao.
        channelLink: {
          select: {
            grossCents: true,
            deliveryFeeCents: true,
            commissionCents: true,
            paymentFeeCents: true,
            netCents: true,
            // 'PARTNER' = conciliado nos eventos financeiros reais do
            // parceiro; qualquer outra coisa e estimativa local.
            financeSource: true,
          },
        },
        items: {
          select: {
            quantity: true,
            unitPriceCents: true,
            productId: true,
            cancelledAt: true,
            // `Order` nao tem marco de entrega; quem tem e o item. O pedido so
            // esta pronto quando o ULTIMO item saiu.
            deliveredAt: true,
            // Mesma autoridade de custo do relatorio de produtos. A comissao ja
            // era congelada por pedido (`channelLink`); o CUSTO do prato nao
            // era, e a margem do canal se movia sozinha quando o cadastro
            // mudava.
            ...ORDER_ITEM_COGS_SELECT,
            product: {
              select: {
                name: true,
                ...ORDER_ITEM_COGS_SELECT.product.select,
              },
            },
          },
        },
      },
    });

    type Bucket = {
      orders: number;
      cancelled: number;
      revenueCents: number;
      costCents: number;
      items: number;
      acceptanceMs: number[];
      fulfillmentMs: number[];
      products: Map<
        string,
        { name: string; quantity: number; revenueCents: number }
      >;
      // Por canal de atendimento dentro da origem: pedidos e dinheiro. O
      // dinheiro e o que separa o Salao (DINE_IN) do Balcao e do telefone
      // dentro do INTERNAL na tela do dono.
      channels: Map<string, { orders: number; revenueCents: number }>;
      // Financeiro dos vinculos de canal. Somas separadas das CONTAGENS de
      // nao-null porque "soma zero de zero pedidos" e "comissao configurada em
      // 0%" precisam sair diferentes no relatorio — o primeiro e ausencia, o
      // segundo e um numero.
      finance: {
        linkedOrders: number;
        grossCents: number;
        grossCount: number;
        deliveryFeeCents: number;
        deliveryFeeCount: number;
        commissionCents: number;
        commissionCount: number;
        paymentFeeCents: number;
        paymentFeeCount: number;
        netCents: number;
        netCount: number;
        ordersWithoutCommission: number;
        ordersWithoutTotal: number;
        reconciledOrders: number;
      };
    };
    const buckets = new Map<OrderOrigin, Bucket>();
    const bucketFor = (origin: OrderOrigin) => {
      const found = buckets.get(origin);
      if (found) return found;
      const created: Bucket = {
        orders: 0,
        cancelled: 0,
        revenueCents: 0,
        costCents: 0,
        items: 0,
        acceptanceMs: [],
        fulfillmentMs: [],
        products: new Map(),
        channels: new Map(),
        finance: {
          linkedOrders: 0,
          grossCents: 0,
          grossCount: 0,
          deliveryFeeCents: 0,
          deliveryFeeCount: 0,
          commissionCents: 0,
          commissionCount: 0,
          paymentFeeCents: 0,
          paymentFeeCount: 0,
          netCents: 0,
          netCount: 0,
          ordersWithoutCommission: 0,
          ordersWithoutTotal: 0,
          reconciledOrders: 0,
        },
      };
      buckets.set(origin, created);
      return created;
    };

    const vendasPorMarca = new Map<
      string,
      { brandId: string; name: string; orders: number; totalCents: number }
    >();
    // A regra de venda (o que conta e quanto vale; a mesa vale pelos itens)
    // mora em `sold-value.ts`, compartilhada com `salesPace`: a curva do dono e
    // este total precisam fechar no mesmo centavo.
    const valorDoPedido = soldValueCents;

    const semMarca = { orders: 0, totalCents: 0 };
    for (const order of orders) {
      if (!isSoldOrder(order)) continue;
      if (!order.brand) {
        semMarca.orders += 1;
        semMarca.totalCents += valorDoPedido(order);
        continue;
      }
      const linha = vendasPorMarca.get(order.brand.id) ?? {
        brandId: order.brand.id,
        name: order.brand.name,
        orders: 0,
        totalCents: 0,
      };
      linha.orders += 1;
      linha.totalCents += valorDoPedido(order);
      vendasPorMarca.set(order.brand.id, linha);
    }

    for (const order of orders) {
      if (order.status === OrderStatus.DRAFT) continue;
      const bucket = bucketFor(order.origin);
      if (order.status === OrderStatus.CANCELLED) {
        bucket.cancelled += 1;
        // Segue sem somar receita: pedido cancelado nao virou dinheiro.
        continue;
      }
      bucket.orders += 1;
      const valor = valorDoPedido(order);
      bucket.revenueCents += valor;
      const porCanal = bucket.channels.get(order.channel) ?? {
        orders: 0,
        revenueCents: 0,
      };
      porCanal.orders += 1;
      porCanal.revenueCents += valor;
      bucket.channels.set(order.channel, porCanal);

      // Financeiro do canal: so pedidos com vinculo (marketplace). Cancelado
      // ja saiu no `continue` acima — comissao de venda que nao aconteceu nao
      // e custo. Null NUNCA entra na soma como zero: um pedido sem comissao
      // configurada e contado a parte, para a tela pedir configuracao em vez
      // de mostrar uma taxa menor que a real.
      const link = order.channelLink;
      if (link) {
        const finance = bucket.finance;
        finance.linkedOrders += 1;
        // Bruto e taxa de entrega seguem a MESMA regra da comissao: soma so o
        // que o payload informou, contando quantos informaram. `?? 0` aqui
        // faria um pedido sem total entrar como R$ 0,00 no Bruto — a soma
        // parcial passaria por bruto do canal inteiro, sem aviso, e as
        // colunas parariam de fechar entre si (o pedido ficaria fora de
        // comissao/liquido mas dentro do Bruto).
        if (link.grossCents !== null) {
          finance.grossCents += link.grossCents;
          finance.grossCount += 1;
        } else {
          finance.ordersWithoutTotal += 1;
        }
        if (link.deliveryFeeCents !== null) {
          finance.deliveryFeeCents += link.deliveryFeeCents;
          finance.deliveryFeeCount += 1;
        }
        if (link.commissionCents !== null) {
          finance.commissionCents += link.commissionCents;
          finance.commissionCount += 1;
        } else {
          finance.ordersWithoutCommission += 1;
        }
        // Taxa de pagamento online: mesma disciplina — soma so o que existe.
        // Null com prepaid desconhecido e "nao sei", ja fora das somas; NAO ha
        // contador de aviso proprio de proposito (ordersWithoutCommission
        // continua sendo o unico chamado para configurar taxas).
        // `?? null` tolera vinculos lidos por selects antigos em teste.
        const paymentFeeCents = link.paymentFeeCents ?? null;
        if (paymentFeeCents !== null) {
          finance.paymentFeeCents += paymentFeeCents;
          finance.paymentFeeCount += 1;
        }
        if (link.netCents !== null) {
          finance.netCents += link.netCents;
          finance.netCount += 1;
        }
        // Quantos pedidos ja tem o financeiro REAL do parceiro: e o numero
        // que separa "estimativa" de "extrato" na tela.
        if ((link.financeSource ?? null) === 'PARTNER') {
          finance.reconciledOrders += 1;
        }
      }

      if (order.sentAt) {
        bucket.acceptanceMs.push(
          order.sentAt.getTime() - order.createdAt.getTime(),
        );
      }
      // So conta o tempo de entrega quando TODOS os itens sairam: um pedido
      // meio entregue nao esta pronto, e mediria rapido demais.
      const deliveredTimes = order.items
        .filter((item) => !item.cancelledAt)
        .map((item) => (item.deliveredAt ? item.deliveredAt.getTime() : null));
      if (
        deliveredTimes.length > 0 &&
        deliveredTimes.every((at) => at !== null)
      ) {
        bucket.fulfillmentMs.push(
          Math.max(...deliveredTimes) - order.createdAt.getTime(),
        );
      }

      for (const item of order.items) {
        // A receita ja ignora o que foi cancelado: custo e campeoes tambem.
        if (item.cancelledAt) continue;
        bucket.items += item.quantity;
        bucket.costCents +=
          resolveOrderItemCogs(item).unitCostCents * item.quantity;
        const line = bucket.products.get(item.productId) ?? {
          name: item.product.name,
          quantity: 0,
          revenueCents: 0,
        };
        line.quantity += item.quantity;
        line.revenueCents += item.unitPriceCents * item.quantity;
        bucket.products.set(item.productId, line);
      }
    }

    const rows = [...buckets.entries()]
      .map(([origin, b]) => ({
        origin,
        orders: b.orders,
        cancelledOrders: b.cancelled,
        // Sobre o TOTAL que entrou pelo canal, nao sobre os concluidos: e a
        // taxa que responde "quanto do que chega eu perco".
        cancellationRate: percent(b.cancelled, b.orders + b.cancelled),
        revenueCents: b.revenueCents,
        costCents: b.costCents,
        marginCents: b.revenueCents - b.costCents,
        marginPercent: percent(b.revenueCents - b.costCents, b.revenueCents),
        itemsSold: b.items,
        averageTicketCents:
          b.orders > 0 ? Math.round(b.revenueCents / b.orders) : 0,
        medianAcceptanceSeconds: medianSeconds(b.acceptanceMs),
        medianFulfillmentSeconds: medianSeconds(b.fulfillmentMs),
        // Financeiro ESTIMADO do canal (a comissao vem da configuracao da
        // conexao, congelada por pedido — o parceiro nao expoe a real).
        // Null quando a origem nao tem vinculo de canal: pedido interno e de
        // link publico nao paga comissao, e "R$ 0 de taxa" diria outra coisa.
        finance:
          b.finance.linkedOrders === 0
            ? null
            : {
                // Soma so dos totais informados; se NENHUM pedido informou,
                // null — "R$ 0,00 de bruto" afirmaria um canal que vendeu
                // zero, que e mentira quando o payload so nao disse o valor.
                grossCents:
                  b.finance.grossCount > 0 ? b.finance.grossCents : null,
                // Soma so dos configurados; se NENHUM pedido tem comissao,
                // null — zero aqui esconderia a taxa, que e exatamente a
                // reclamacao que este relatorio responde.
                commissionCents:
                  b.finance.commissionCount > 0
                    ? b.finance.commissionCents
                    : null,
                deliveryFeeCents:
                  b.finance.deliveryFeeCount > 0
                    ? b.finance.deliveryFeeCents
                    : null,
                // Taxa de pagamento online (3,2% so em pedido prepago).
                // Mesma regra: soma so do que existe; nenhum informado = null.
                paymentFeeCents:
                  b.finance.paymentFeeCount > 0
                    ? b.finance.paymentFeeCents
                    : null,
                netCents: b.finance.netCount > 0 ? b.finance.netCents : null,
                // > 0 => a tela avisa "configure a comissao da conexao".
                ordersWithoutCommission: b.finance.ordersWithoutCommission,
                // > 0 => o Bruto exibido e PARCIAL: pedido sem total informado
                // fica FORA da soma, e a tela avisa em vez de fingir completo.
                ordersWithoutTotal: b.finance.ordersWithoutTotal,
                // Pedidos cujo financeiro veio CONCILIADO do parceiro
                // (financeSource='PARTNER') — o resto e estimativa local.
                reconciledOrders: b.finance.reconciledOrders,
              },
        byChannel: [...b.channels.entries()]
          .map(([channel, line]) => ({
            channel,
            orders: line.orders,
            revenueCents: line.revenueCents,
          }))
          .sort((a, b2) => b2.orders - a.orders),
        topProducts: [...b.products.entries()]
          .map(([productId, line]) => ({ productId, ...line }))
          .sort((a, b2) => b2.revenueCents - a.revenueCents)
          .slice(0, 10),
      }))
      .sort((a, b) => b.revenueCents - a.revenueCents);

    const totalRevenue = rows.reduce((sum, row) => sum + row.revenueCents, 0);
    return {
      byBrand: [...vendasPorMarca.values()].sort(
        (a, b) => b.totalCents - a.totalCents,
      ),
      withoutBrand: semMarca,
      period: { from: range.from, to: range.to },
      totals: {
        orders: rows.reduce((sum, row) => sum + row.orders, 0),
        cancelledOrders: rows.reduce(
          (sum, row) => sum + row.cancelledOrders,
          0,
        ),
        revenueCents: totalRevenue,
      },
      channels: rows.map((row) => ({
        ...row,
        revenueSharePercent: percent(row.revenueCents, totalRevenue),
      })),
    };
  }

  // ---- Ritmo da venda (app do dono, 20/11/2026) --------------------------

  /**
   * A CURVA DA VENDA CONTRA O PERIODO EQUIVALENTE, CORTADO NA MESMA HORA.
   *
   * Venda e a MESMA de `channels` (pedido criado na janela, fora rascunho e
   * cancelado, a mesa valendo pelos itens: `sold-value.ts`), para a soma da
   * curva fechar no centavo com o total de "Hoje".
   *
   * `today` — baldes por HORA do dia de calendario da filial. O anterior e a
   * mesma data menos 7 dias (o mesmo dia da semana). A venda depois da
   * meia-noite pertence ao dia de calendario em que aconteceu, como em todos
   * os relatorios: a pizzaria que abre as 18h e fecha a 1h tem, no dia dela, a
   * cauda da madrugada (00h-01h) e o servico da noite (18h-23h).
   *   - `current.buckets` vai da hora da PRIMEIRA venda de qualquer um dos dois
   *     dias ate a hora de agora (as horas sem venda no meio saem com zero).
   *     Sem venda nenhuma, so a hora de agora. O corte e o mesmo nos dois dias
   *     para as curvas se alinharem hora a hora; e a hora final se estende ate
   *     a ultima venda de hoje se o relogio de algum pedido estiver a frente do
   *     servidor, para a soma dos baldes nunca ficar abaixo do total.
   *   - `previous.buckets` e o dia anterior INTEIRO (00h a 23h; 23 baldes no
   *     dia em que o horario de verao comeca e 24 no em que termina, com a
   *     hora repetida somada num balde so).
   *
   * `7d` / `30d` — baldes por DIA da filial: `current` = hoje e os N-1 dias
   * anteriores; `previous` = os N dias imediatamente antes, cada um inteiro.
   *
   * `previous.totalUntilSameTimeCents` — o que o periodo anterior tinha vendido
   * ate o MESMO horario local de agora, no instante (nao na hora cheia): no
   * `today`, o dia anterior ate esse horario; no `7d`/`30d`, os N-1 primeiros
   * dias inteiros mais o ULTIMO cortado nesse horario — para o "hoje" parcial
   * ser comparado com um dia tambem parcial. O corte e inclusivo
   * (`createdAt <= corte`).
   *
   * Custo: UMA consulta por chamada, so com os campos da regra de venda e o
   * `createdAt` (no `30d`, 60 dias de pedidos), agrupada em memoria.
   */
  async salesPace(user: JwtPayload, query: SalesPaceQueryDto) {
    const branchId = this.getBranchId(user);
    const { timeZone } = await readBranchRegionalization(this.prisma, {
      tenantId: user.tenantId,
      branchId,
    });
    const now = new Date();
    const todayKey = localDateKey(now, timeZone);
    const days = query.period === '30d' ? 30 : query.period === '7d' ? 7 : 1;
    const today = query.period === 'today';

    // As chaves de dia (AAAA-MM-DD) de cada periodo, em ordem.
    const currentKeys = Array.from({ length: days }, (_, index) =>
      shiftDateKey(todayKey, index - (days - 1)),
    );
    const previousKeys = today
      ? [shiftDateKey(todayKey, -7)]
      : Array.from({ length: days }, (_, index) =>
          shiftDateKey(todayKey, index - (2 * days - 1)),
        );
    const dayWindow = (key: string) => {
      const range = resolveBranchDateRange({ from: key, timeZone });
      return { key, start: range.startAt, end: range.endExclusiveAt };
    };
    const currentDays = currentKeys.map(dayWindow);
    const previousDays = previousKeys.map(dayWindow);

    // `today` le dois dias com 6 de distancia entre eles; o OR evita ler a
    // semana do meio. `7d`/`30d` sao contiguos: uma janela so.
    const createdAtWindows = today
      ? [previousDays[0], currentDays[0]]
      : [{ start: previousDays[0].start, end: currentDays[days - 1].end }];
    const orders = await this.prisma.order.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        ...soldOrderBrandWhere(query.brandId),
        status: { notIn: [...NOT_SOLD_ORDER_STATUSES] },
        OR: createdAtWindows.map((window) => ({
          createdAt: { gte: window.start, lt: window.end },
        })),
      },
      select: { createdAt: true, ...SOLD_VALUE_ORDER_SELECT },
    });

    type Sale = { at: Date; cents: number };
    const sales: Sale[] = orders
      .filter((order) => isSoldOrder(order))
      .map((order) => ({ at: order.createdAt, cents: soldValueCents(order) }));
    const inWindow = (sale: Sale, window: { start: Date; end: Date }) =>
      sale.at >= window.start && sale.at < window.end;

    const lastPreviousDay = previousDays[previousDays.length - 1];
    const cut = sameLocalTimeOn(now, lastPreviousDay, timeZone);
    const previousSales = sales.filter((sale) =>
      inWindow(sale, {
        start: previousDays[0].start,
        end: lastPreviousDay.end,
      }),
    );
    const untilSameTime = previousSales.filter((sale) => sale.at <= cut);

    let currentBuckets: PaceBucket[];
    let previousBuckets: PaceBucket[];
    if (today) {
      const todayHours = hourBuckets(currentDays[0], timeZone);
      const previousHours = hourBuckets(previousDays[0], timeZone);
      const todaySales = sales.filter((sale) => inWindow(sale, currentDays[0]));
      fillBuckets(todayHours, todaySales);
      fillBuckets(previousHours, previousSales);
      const hourOfNow = localHour(now, timeZone);
      const soldHours = [...todayHours, ...previousHours]
        .filter((bucket) => bucket.orders > 0)
        .map((bucket) => bucket.hour);
      const lastTodayHour = Math.max(
        hourOfNow,
        ...todayHours
          .filter((bucket) => bucket.orders > 0)
          .map((bucket) => bucket.hour),
      );
      const firstHour = Math.min(hourOfNow, ...soldHours);
      currentBuckets = todayHours.filter(
        (bucket) => bucket.hour >= firstHour && bucket.hour <= lastTodayHour,
      );
      previousBuckets = previousHours;
    } else {
      const todayDays = currentDays.map(emptyBucket);
      const earlierDays = previousDays.map(emptyBucket);
      fillBuckets(todayDays, sales);
      fillBuckets(earlierDays, sales);
      currentBuckets = todayDays;
      previousBuckets = earlierDays;
    }

    const sum = (rows: Array<{ cents: number }>) =>
      rows.reduce((total, row) => total + row.cents, 0);
    const output = (bucket: PaceBucket) => ({
      start: bucket.start.toISOString(),
      revenueCents: bucket.revenueCents,
      orders: bucket.orders,
    });
    const totalOf = (buckets: PaceBucket[]) =>
      buckets.reduce((total, bucket) => total + bucket.revenueCents, 0);
    const ordersOf = (buckets: PaceBucket[]) =>
      buckets.reduce((total, bucket) => total + bucket.orders, 0);
    return {
      asOf: now.toISOString(),
      timeZone,
      period: query.period,
      bucket: today ? ('hour' as const) : ('day' as const),
      current: {
        buckets: currentBuckets.map(output),
        totalCents: totalOf(currentBuckets),
        orders: ordersOf(currentBuckets),
      },
      previous: {
        buckets: previousBuckets.map(output),
        totalCents: totalOf(previousBuckets),
        orders: ordersOf(previousBuckets),
        totalUntilSameTimeCents: sum(untilSameTime),
        ordersUntilSameTime: untilSameTime.length,
      },
    };
  }

  /** Pedido em conta fechada no periodo: de mesa, ou a propria do pedido. */
  private billedOrderWhere(range: Range) {
    const closedInRange = {
      ...CLOSED_BILL,
      closedAt: this.between(range),
    };
    return {
      OR: [{ session: { bill: closedInRange } }, { bill: closedInRange }],
    };
  }

  /**
   * O pedido que conta como vendido no periodo. O iFood corta pela criacao, tenha
   * conta ou nao: o pre-pago nasce com a dele paga e nunca fecha, e so olhar conta
   * tiraria dos produtos o que `channels` conta como vendido.
   */
  private soldOrderWhere(range: Range) {
    return {
      OR: [
        {
          origin: { notIn: [...CHANNEL_ORDER_ORIGINS] },
          ...this.billedOrderWhere(range),
        },
        {
          origin: { in: [...CHANNEL_ORDER_ORIGINS] },
          createdAt: this.between(range),
          status: { notIn: [OrderStatus.DRAFT, OrderStatus.CANCELLED] },
        },
      ],
    };
  }

  private between(range: Range) {
    return { gte: range.start, lt: range.endExclusive };
  }

  private async resolveRange(
    user: JwtPayload,
    query: ReportQueryDto,
  ): Promise<Range> {
    const branchId = this.getBranchId(user);
    const regionalization = await readBranchRegionalization(this.prisma, {
      tenantId: user.tenantId,
      branchId,
    });
    try {
      const range = resolveBranchDateRange({
        from: query.from,
        to: query.to,
        timeZone: regionalization.timeZone,
      });
      return {
        from: range.from,
        to: range.to,
        start: range.startAt,
        endExclusive: range.endExclusiveAt,
        regionalization,
      };
    } catch {
      throw new BadRequestException('Período inválido.');
    }
  }

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa.');
    }
    return user.branchId;
  }
}

/** Percentual com uma casa. Base zero devolve 0 em vez de NaN/Infinity. */
function percent(part: number, whole: number) {
  if (whole <= 0) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

/**
 * Mediana, nao media.
 *
 * Um pedido esquecido a noite toda distorce a media de aceite e faz um canal
 * saudavel parecer lento. A mediana descreve o dia tipico.
 */
function medianSeconds(values: number[]) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const ms =
    sorted.length % 2 === 0
      ? (sorted[middle - 1] + sorted[middle]) / 2
      : sorted[middle];
  return Math.round(ms / 1000);
}

// ---- Relogio da filial para o ritmo da venda (`salesPace`) ---------------

/**
 * Um balde da curva: `[start, end)`. `hour` e a hora local do inicio (0 a 23)
 * no balde por hora; no balde por dia e a meia-noite local, 0.
 */
type PaceBucket = {
  start: Date;
  end: Date;
  hour: number;
  revenueCents: number;
  orders: number;
};

type DayWindow = { key: string; start: Date; end: Date };

const HOUR_MS = 3_600_000;

/** Soma dias a uma chave AAAA-MM-DD no calendario puro (sem fuso). */
function shiftDateKey(key: string, days: number): string {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

function wallClockParts(value: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(value)
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)]),
  );
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
  };
}

function localHour(value: Date, timeZone: string): number {
  return wallClockParts(value, timeZone).hour;
}

/** O relogio de parede do instante, escrito como se fosse UTC (em ms). */
function wallClockAsUtc(value: Date, timeZone: string): number {
  const parts = wallClockParts(value, timeZone);
  return (
    Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    ) + value.getUTCMilliseconds()
  );
}

/**
 * O instante, no dia `day` da filial, em que o relogio de parede marca o mesmo
 * horario que marca agora. E a conversao do `zonedMidnightToUtc` do
 * `money-core` (que so faz a meia-noite) para qualquer horario: chuta o
 * instante com o horario escrito em UTC e corrige pela diferenca de fuso ate
 * fechar. Fica preso dentro do dia, porque no dia em que o horario de verao
 * pula uma hora o horario de agora pode nao existir naquele dia.
 */
function sameLocalTimeOn(now: Date, day: DayWindow, timeZone: string): Date {
  const [year, month, date] = day.key.split('-').map(Number);
  const wall = wallClockParts(now, timeZone);
  const desired = Date.UTC(
    year,
    month - 1,
    date,
    wall.hour,
    wall.minute,
    wall.second,
    now.getUTCMilliseconds(),
  );
  let candidate = desired;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const correction = desired - wallClockAsUtc(new Date(candidate), timeZone);
    candidate += correction;
    if (correction === 0) break;
  }
  return new Date(
    Math.min(Math.max(candidate, day.start.getTime()), day.end.getTime() - 1),
  );
}

/**
 * As horas do dia da filial, de hora em hora a partir da meia-noite local.
 * No dia de 23 h falta uma hora; no de 25 h a hora repetida vira um balde so
 * (rotulado pela hora local, com a janela das duas).
 */
function hourBuckets(day: DayWindow, timeZone: string): PaceBucket[] {
  const buckets: PaceBucket[] = [];
  for (let at = day.start.getTime(); at < day.end.getTime(); at += HOUR_MS) {
    const end = new Date(Math.min(at + HOUR_MS, day.end.getTime()));
    const hour = localHour(new Date(at), timeZone);
    const last = buckets[buckets.length - 1];
    if (last && last.hour === hour) {
      last.end = end;
      continue;
    }
    buckets.push({
      start: new Date(at),
      end,
      hour,
      revenueCents: 0,
      orders: 0,
    });
  }
  return buckets;
}

function emptyBucket(day: DayWindow): PaceBucket {
  return {
    start: day.start,
    end: day.end,
    hour: 0,
    revenueCents: 0,
    orders: 0,
  };
}

/**
 * Soma cada venda no balde que a contem. Os baldes vem em ordem e sem buraco
 * entre si; venda fora de todos e ignorada (quem chama passa so as do dia ou
 * do periodo). Busca binaria: 60 dias de pedidos contra 60 baldes.
 */
function fillBuckets(
  buckets: PaceBucket[],
  sales: ReadonlyArray<{ at: Date; cents: number }>,
) {
  for (const sale of sales) {
    const time = sale.at.getTime();
    let low = 0;
    let high = buckets.length - 1;
    let found: PaceBucket | null = null;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const bucket = buckets[middle];
      if (time < bucket.start.getTime()) high = middle - 1;
      else if (time >= bucket.end.getTime()) low = middle + 1;
      else {
        found = bucket;
        break;
      }
    }
    if (!found) continue;
    found.revenueCents += sale.cents;
    found.orders += 1;
  }
}
