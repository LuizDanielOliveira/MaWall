import { BadRequestException, Injectable } from '@nestjs/common';
import { formatMoney } from '@restaurant-os/money-core';
import type { JwtPayload } from '../auth/auth.types';
import { PAYMENT_WITHOUT_DESTINATION } from '../cash-registers/payment-destination';
import { PrismaService } from '../database/prisma.service';
import { readBranchRegionalization } from '../settings/branch-regionalization';
import { caixaEsperadoCents } from './caixa-esperado';

type Severity = 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

type Check = {
  key: string;
  label: string;
  severity: Severity;
  count: number;
  message: string;
  /** Pista de navegação para o frontend resolver. */
  action?: string;
};

const SEVERITY_RANK: Record<Severity, number> = {
  INFO: 0,
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

const STALE_MIN = 6 * 60;

/**
 * Health check operacional: varre o banco em busca de inconsistências de estado
 * (mesa↔sessão, conta↔pagamento, estoque, reservas/fila, RBAC...) e devolve um
 * laudo. É a prova de que os próprios dados do sistema batem.
 */
@Injectable()
export class OperationalConsistencyService {
  constructor(private readonly prisma: PrismaService) {}

  private getBranchId(user: JwtPayload) {
    if (!user.branchId)
      throw new BadRequestException('Usuário sem filial ativa');
    return user.branchId;
  }

  async check(user: JwtPayload) {
    const branchId = this.getBranchId(user);
    const where = { tenantId: user.tenantId, branchId };
    const staleCutoff = new Date(Date.now() - STALE_MIN * 60_000);
    const regionalization = await readBranchRegionalization(this.prisma, {
      tenantId: user.tenantId,
      branchId,
    });

    const checks: Check[] = [];

    // ---- Mesa ↔ Sessão ----------------------------------------------------
    const occupiedNoSession = await this.prisma.restaurantTable.count({
      where: {
        ...where,
        status: { in: ['OCCUPIED', 'ORDER_IN_PROGRESS', 'WAITING_PAYMENT'] },
        sessions: { none: { status: 'OPEN' } },
      },
    });
    checks.push({
      key: 'tables_occupied_no_session',
      label: 'Mesas ocupadas sem sessão aberta',
      severity: 'MEDIUM',
      count: occupiedNoSession,
      message:
        occupiedNoSession > 0
          ? `${occupiedNoSession} mesa(s) marcadas como ocupadas sem sessão aberta.`
          : 'Toda mesa ocupada tem sessão aberta.',
      action: 'floor',
    });

    const availableWithSession = await this.prisma.restaurantTable.count({
      where: {
        ...where,
        status: 'AVAILABLE',
        sessions: { some: { status: 'OPEN' } },
      },
    });
    checks.push({
      key: 'tables_available_with_session',
      label: 'Mesas disponíveis com sessão aberta',
      severity: 'MEDIUM',
      count: availableWithSession,
      message:
        availableWithSession > 0
          ? `${availableWithSession} mesa(s) disponíveis com sessão ainda aberta.`
          : 'Nenhuma mesa disponível com sessão aberta.',
      action: 'floor',
    });

    const closedNoTimestamp = await this.prisma.tableSession.count({
      where: { ...where, status: 'CLOSED', closedAt: null },
    });
    checks.push({
      key: 'sessions_closed_no_timestamp',
      label: 'Sessões fechadas sem data de fechamento',
      severity: 'HIGH',
      count: closedNoTimestamp,
      message:
        closedNoTimestamp > 0
          ? `${closedNoTimestamp} sessão(ões) fechadas sem closedAt — quebra o tempo médio de mesa.`
          : 'Toda sessão fechada tem data de fechamento.',
    });

    // ---- Conta ↔ Pagamento ------------------------------------------------
    /*
     * A INVARIANTE DE UMA CONTA FECHADA É "pago + devolvido = total", e não
     * "pago = total" — as duas eram a mesma frase enquanto estorno não existia.
     *
     * `Bill.paidCents` é LÍQUIDO: `recalculateBill` desconta cada
     * `PaymentReversal` (`bills/bills.service.ts:2605-2612`). Enquanto este
     * cheque comparava o líquido contra `totalCents` cru, TODA devolução
     * legítima deixava a conta permanentemente listada como "fechada com saldo a
     * pagar" — severidade HIGH, apontando para a tela de contas, sobre um
     * dinheiro que voltou ao cliente de propósito e não tem nada a receber.
     *
     * É o mesmo defeito que já foi curado em `sales_vs_payments` e em
     * `paidVsTotalBad` (ver o comentário longo em `reports.service.ts`,
     * `reconciliation`); esta era a terceira boca da mesma raiz, e a que sobrou
     * de fora porque mora noutro arquivo.
     *
     * Sem corte de período nos estornos, igual lá: `paidCents` é coluna
     * acumulada sobre a vida inteira da conta, então a pergunta aqui é "esta
     * conta fecha consigo mesma?" e não "o que aconteceu neste período?".
     */
    const closedBills = await this.prisma.bill.findMany({
      where: { ...where, status: 'CLOSED' },
      select: {
        paidCents: true,
        totalCents: true,
        payments: { select: { reversals: { select: { amountCents: true } } } },
      },
    });
    const billsRemaining = closedBills.filter((b) => {
      const devolvido = b.payments.reduce(
        (total, payment) =>
          total +
          payment.reversals.reduce(
            (soma, estorno) => soma + estorno.amountCents,
            0,
          ),
        0,
      );
      return b.paidCents + devolvido < b.totalCents;
    }).length;
    checks.push({
      key: 'bills_closed_with_remaining',
      label: 'Contas fechadas com saldo a pagar',
      severity: 'HIGH',
      count: billsRemaining,
      message:
        billsRemaining > 0
          ? `${billsRemaining} conta(s) fechadas com restante maior que zero.`
          : 'Nenhuma conta fechada com saldo pendente.',
      action: 'billing',
    });

    // A MESMA definição de "sem destino" que a tela de Caixa usa, e não uma
    // cópia das três colunas. Este laudo aponta para a ação `cash`, que abre
    // exatamente a lista de `findUnlinkedPayments`: enquanto ele contava o
    // dinheiro guardado na carteira e aquela lista não, o alerta ficava ligado
    // apontando para uma caixa de diálogo vazia. O operador não tinha gesto
    // nenhum capaz de apagá-lo — a não ser dar um SEGUNDO destino ao mesmo
    // dinheiro, que é justamente o que o sistema passou a impedir.
    const pending = await this.prisma.externalPaymentRecord.aggregate({
      where: { ...where, ...PAYMENT_WITHOUT_DESTINATION },
      _count: { _all: true },
      _sum: { amountCents: true },
    });
    checks.push({
      key: 'payments_without_cash',
      label: 'Pagamentos sem caixa pendentes de revisão',
      severity: 'MEDIUM',
      count: pending._count._all,
      message:
        pending._count._all > 0
          ? `${pending._count._all} pagamento(s) (${formatMoney(pending._sum.amountCents ?? 0, regionalization)}) fora de conferência de caixa.`
          : 'Todos os pagamentos estão conferidos.',
      action: 'cash',
    });

    // ---- Caixa: esperado vs recalculado -----------------------------------
    const registers = await this.prisma.cashRegister.findMany({
      where: { ...where, status: 'CLOSED' },
      include: {
        movements: true,
        paymentRecords: { include: { reversals: true } },
      },
    });
    let cashDrift = 0;
    for (const reg of registers) {
      // A MESMA fórmula que ESCREVE `expectedCashCents`, importada em vez de
      // recopiada. A cópia que morava aqui somava dinheiro bruto e ignorava
      // `ADJUSTMENT`: um ajuste de turno ou um estorno em espécie bastava para
      // este cheque acusar divergência num caixa que fechou certo. Ver o
      // cabeçalho de `caixa-esperado.ts`.
      const expected = caixaEsperadoCents(reg);
      if (reg.expectedCashCents != null && reg.expectedCashCents !== expected)
        cashDrift += 1;
    }
    checks.push({
      key: 'cash_expected_drift',
      label: 'Caixas com esperado divergente do recalculado',
      severity: 'MEDIUM',
      count: cashDrift,
      message:
        cashDrift > 0
          ? `${cashDrift} caixa(s) fechado(s) com esperado divergente — revise vínculos pós-fechamento.`
          : 'Conferência de gaveta consistente em todos os caixas fechados.',
      action: 'cash',
    });

    // ---- Estoque ----------------------------------------------------------
    const saleMoves = await this.prisma.stockMovement.findMany({
      where: { ...where, type: 'SALE_CONSUMPTION' },
      select: { referenceType: true, referenceId: true, ingredientId: true },
    });
    const seen = new Set<string>();
    let stockDupes = 0;
    for (const m of saleMoves) {
      const k = `${m.referenceType}:${m.referenceId}:${m.ingredientId}`;
      if (seen.has(k)) stockDupes += 1;
      else seen.add(k);
    }
    checks.push({
      key: 'stock_consumption_duplicates',
      label: 'Baixas de estoque duplicadas por item',
      severity: 'CRITICAL',
      count: stockDupes,
      message:
        stockDupes > 0
          ? `${stockDupes} baixa(s) de venda duplicadas — risco de CMV/estoque incorretos.`
          : 'Nenhuma baixa de estoque duplicada.',
      action: 'inventory',
    });

    const negativeStock = await this.prisma.ingredient.count({
      where: { ...where, currentStock: { lt: 0 } },
    });
    checks.push({
      key: 'ingredients_negative',
      label: 'Ingredientes com saldo negativo',
      severity: 'HIGH',
      count: negativeStock,
      message:
        negativeStock > 0
          ? `${negativeStock} ingrediente(s) com saldo negativo.`
          : 'Nenhum ingrediente com saldo negativo.',
      action: 'inventory',
    });

    // ---- Reservas / Fila --------------------------------------------------
    const staleReservations = await this.prisma.reservation.count({
      where: { ...where, status: 'CONFIRMED', startsAt: { lte: staleCutoff } },
    });
    checks.push({
      key: 'reservations_stale',
      label: 'Reservas antigas ainda confirmadas',
      severity: 'LOW',
      count: staleReservations,
      message:
        staleReservations > 0
          ? `${staleReservations} reserva(s) confirmadas há mais de 6h sem resolução.`
          : 'Nenhuma reserva antiga pendente.',
      action: 'reservations',
    });

    const staleWaitlist = await this.prisma.waitlistEntry.count({
      where: {
        ...where,
        status: { in: ['WAITING', 'CALLED'] },
        createdAt: { lte: staleCutoff },
      },
    });
    checks.push({
      key: 'waitlist_stale',
      label: 'Fila de espera antiga ainda ativa',
      severity: 'LOW',
      count: staleWaitlist,
      message:
        staleWaitlist > 0
          ? `${staleWaitlist} entrada(s) na fila há mais de 6h sem resolução.`
          : 'Fila de espera sem pendências antigas.',
      action: 'reservations',
    });

    // ---- Cardápio ---------------------------------------------------------
    const productsNoCategory = await this.prisma.product.count({
      where: { ...where, isActive: true, categoryId: null },
    });
    checks.push({
      key: 'products_no_category',
      label: 'Produtos ativos sem categoria',
      severity: 'LOW',
      count: productsNoCategory,
      message:
        productsNoCategory > 0
          ? `${productsNoCategory} produto(s) ativos sem categoria.`
          : 'Todo produto ativo tem categoria.',
      action: 'menu',
    });

    const productsNoStation = await this.prisma.product.count({
      where: {
        ...where,
        isActive: true,
        type: { not: 'SERVICE' },
        kitchenStationId: null,
      },
    });
    checks.push({
      key: 'products_no_station',
      label: 'Produtos ativos sem estação de produção',
      severity: 'LOW',
      count: productsNoStation,
      message:
        productsNoStation > 0
          ? `${productsNoStation} produto(s) ativos sem estação própria: vão para a praça padrão da filial.`
          : 'Todo produto que exige produção tem estação.',
      action: 'menu',
    });

    // ---- RBAC -------------------------------------------------------------
    const usersNoRole = await this.prisma.user.count({
      where: { tenantId: user.tenantId, status: 'ACTIVE', roles: { none: {} } },
    });
    checks.push({
      key: 'users_active_no_role',
      label: 'Usuários ativos sem cargo',
      severity: 'MEDIUM',
      count: usersNoRole,
      message:
        usersNoRole > 0
          ? `${usersNoRole} usuário(s) ativos sem cargo atribuído.`
          : 'Todo usuário ativo tem cargo.',
      action: 'settings',
    });

    const rolesNoPermissions = await this.prisma.role.count({
      where: { tenantId: user.tenantId, permissions: { none: {} } },
    });
    checks.push({
      key: 'roles_no_permissions',
      label: 'Cargos sem permissões',
      severity: 'MEDIUM',
      count: rolesNoPermissions,
      message:
        rolesNoPermissions > 0
          ? `${rolesNoPermissions} cargo(s) sem nenhuma permissão.`
          : 'Todo cargo tem ao menos uma permissão.',
      action: 'settings',
    });

    // ---- Laudo ------------------------------------------------------------
    const active = checks.filter((c) => c.count > 0);
    const worst = active.reduce(
      (max, c) => Math.max(max, SEVERITY_RANK[c.severity]),
      -1,
    );
    const status: 'OK' | 'WARNING' | 'CRITICAL' =
      worst < 0 ? 'OK' : worst >= SEVERITY_RANK.HIGH ? 'CRITICAL' : 'WARNING';

    return {
      status,
      checkedAt: new Date().toISOString(),
      totals: {
        checks: checks.length,
        ok: checks.length - active.length,
        issues: active.length,
      },
      checks: checks.sort(
        (a, b) =>
          (b.count > 0 ? 1 : 0) - (a.count > 0 ? 1 : 0) ||
          SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity],
      ),
    };
  }
}
