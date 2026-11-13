import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AlertSeverity,
  BillStatus,
  CashMovementType,
  CashRegisterStatus,
  PaymentMethod,
  Prisma,
  ShiftStatus,
  TableSessionStatus,
} from '@prisma/client';
import { formatMoney } from '@restaurant-os/money-core';
import type { JwtPayload } from '../auth/auth.types';
import { effectiveActorId, withAuditSubject } from '../auth/effective-actor';
import { AuditLogService } from '../audit/audit.service';
import { OPEN_POS_CORE_GATE, PosCoreGate } from '../commercial/pos-core.gate';
import { PrismaService } from '../database/prisma.service';
import {
  readPaymentReversals,
  summarizePaymentReceipts,
} from '../payments/payment-reversal-report';
import { lockCashRegisterForUpdate } from '../database/transaction-locks';
import {
  DomainEventsService,
  NOOP_DOMAIN_EVENTS,
} from '../domain-events/domain-events.service';
import { RealtimeService } from '../realtime/realtime.service';
import { dinheiroEmEspecie } from '../reports/caixa-esperado';
import { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';
import { SettingsService } from '../settings/settings.service';
import {
  PAYMENT_WITHOUT_DESTINATION,
  claimPaymentDestination,
} from './payment-destination';
import { CashRegisterQueryDto } from './dto/cash-register-query.dto';
import { CloseCashRegisterDto } from './dto/close-cash-register.dto';
import { CreateCashMovementDto } from './dto/create-cash-movement.dto';
import { OpenCashRegisterDto } from './dto/open-cash-register.dto';

const paymentMethods = Object.values(PaymentMethod);
const manualMovementTypes: CashMovementType[] = [
  CashMovementType.IN,
  CashMovementType.OUT,
  CashMovementType.WITHDRAWAL,
  CashMovementType.ADJUSTMENT,
];
/**
 * O que o operador CONFERE no fechamento — cada item aqui e um total que ele
 * consegue bater contra algo fisico: a gaveta, o comprovante da maquininha, o
 * extrato Pix da chave da casa, o vale.
 *
 * NAO E a lista de tudo que entrou. `CHANNEL_PREPAID`, `PIX_ONLINE` e
 * `CARD_ONLINE` ficam de fora DE PROPOSITO: esse dinheiro esta no marketplace e
 * no gateway, nao na casa. Somar qualquer um dos tres aqui pede ao operador que
 * confira, contra um extrato onde o valor nao aparece, dinheiro que ele nunca
 * tocou — e o fechamento nasce com uma diferenca que nao existe.
 *
 * `CARD_ONLINE` engana mais que os outros dois, porque a palavra "cartao" ja
 * esta nesta lista duas vezes. `CREDIT_MACHINE` e `DEBIT_MACHINE` estao aqui
 * porque existe um comprovante de papel com NSU na mao do operador; o cartao do
 * link nunca passou por maquininha nenhuma, nao tem comprovante, e a adquirente
 * da casa nao vai ter essa venda no extrato. Ele se confere contra o extrato do
 * PagSeguro, no fim do mes, e nao contra nada que esteja no balcao hoje a noite.
 *
 * `CARD_TERMINAL_CREDIT` e `CARD_TERMINAL_DEBIT` ficam de fora tambem, e sao os
 * que mais parecem pertencer: o cartao ENCOSTOU num aparelho que esta no
 * balcao, sai comprovante e o comprovante tem NSU. So que o NSU nao e o
 * criterio — o criterio e contra QUAL papel o operador confere, e essa venda
 * nao esta no extrato da adquirente da casa: ela foi cobrada pelo sistema e
 * caiu na conta Mercado Pago da filial, o mesmo lugar de `PIX_ONLINE` e
 * `CARD_ONLINE`. Somadas aqui, elas inflariam o total de "cartao" que o
 * operador bate contra a pilha de comprovantes da adquirente, e o turno
 * fecharia com uma diferenca que ninguem consegue explicar porque ela nao
 * existe — o mesmo defeito dos outros tres, com a agravante de que aqui existe
 * um papel na mao dele para reforcar a ilusao de que o numero devia bater.
 * Repare que o operador nao digitou nada: quem mandou a ordem e recebeu a
 * resposta foi o sistema, entao nao ha conferencia humana a fazer.
 *
 * Adicionar um metodo novo a esta lista e uma decisao de conciliacao, nao um
 * detalhe de completude. A pergunta e sempre a mesma: contra QUAL papel o
 * operador confere isso?
 */
const reconciliationMethods: PaymentMethod[] = [
  PaymentMethod.CASH,
  PaymentMethod.CREDIT_MACHINE,
  PaymentMethod.DEBIT_MACHINE,
  PaymentMethod.PIX_EXTERNAL,
  PaymentMethod.VOUCHER,
];

@Injectable()
export class CashRegistersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
    private readonly settingsService: SettingsService,
    private readonly alertsService: OperationalAlertsService,
    private readonly domainEventsService: DomainEventsService = NOOP_DOMAIN_EVENTS,
    private readonly posCoreGate: PosCoreGate = OPEN_POS_CORE_GATE,
  ) {}

  async findCurrent(user: JwtPayload) {
    const branchId = this.getBranchId(user);
    const cashRegister = await this.prisma.cashRegister.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: CashRegisterStatus.OPEN,
      },
      orderBy: { openedAt: 'desc' },
    });
    if (!cashRegister) return null;
    return this.calculateSummary(user, cashRegister);
  }

  /**
   * QUAIS contas estão travando o fechamento — e quanto falta em cada uma.
   *
   * O contador sozinho (`pendingBillsCount`) dizia "2 contas em pagamento" e o
   * fechamento respondia "Resolva as contas em pagamento antes de fechar o
   * caixa". Nenhum dos dois dizia QUAIS. Quem opera à meia-noite ficava
   * abrindo mesa por mesa no mapa do salão procurando as duas que faltavam —
   * e as contas que travam podem nem ter mesa (balcão, retirada, entrega),
   * então o mapa do salão às vezes nem tinha o que mostrar.
   *
   * Aqui elas viram uma lista com nome, valor e restante, e a tela leva o
   * operador até cada uma.
   */
  async findPendingBills(user: JwtPayload) {
    const branchId = this.getBranchId(user);
    const bills = await this.prisma.bill.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: {
          in: [
            BillStatus.PAYMENT_REQUESTED,
            BillStatus.PARTIALLY_PAID,
            BillStatus.PAID,
          ],
        },
      },
      orderBy: { createdAt: 'asc' },
      take: 100,
      select: {
        id: true,
        status: true,
        totalCents: true,
        paidCents: true,
        createdAt: true,
        tableSessionId: true,
        session: {
          select: {
            id: true,
            table: { select: { id: true, code: true } },
          },
        },
        order: {
          select: {
            code: true,
            channel: true,
            delivery: { select: { status: true } },
          },
        },
      },
    });

    return {
      count: bills.length,
      remainingCents: bills.reduce(
        (total, bill) => total + Math.max(0, bill.totalCents - bill.paidCents),
        0,
      ),
      bills: bills.map((bill) => ({
        id: bill.id,
        status: bill.status,
        totalCents: bill.totalCents,
        paidCents: bill.paidCents,
        remainingCents: Math.max(0, bill.totalCents - bill.paidCents),
        createdAt: bill.createdAt,
        tableSessionId: bill.tableSessionId,
        tableId: bill.session?.table?.id ?? null,
        tableCode: bill.session?.table?.code ?? null,
        // Conta sem mesa existe: balcão, retirada e entrega fecham por aqui do
        // mesmo jeito. Sem o código do pedido, essas ficariam sem nome nenhum
        // na lista — que é exatamente o caso mais difícil de achar.
        orderCode: bill.order?.code ?? null,
        channel: bill.order?.channel ?? null,
        // Entrega cancelada com a conta ainda aberta: pagamento comum e
        // recusado, entao o caixa precisa das duas saidas explicitas
        // ("receber mesmo assim" ou "fechar sem receber").
        deliveryCancelled: bill.order?.delivery?.status === 'CANCELLED',
      })),
    };
  }

  async findUnlinkedPayments(user: JwtPayload) {
    const branchId = this.getBranchId(user);
    const where: Prisma.ExternalPaymentRecordWhereInput = {
      ...PAYMENT_WITHOUT_DESTINATION,
      tenantId: user.tenantId,
      branchId,
    };
    const [records, count] = await Promise.all([
      this.prisma.externalPaymentRecord.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: {
          reversals: { select: { amountCents: true } },
          bill: {
            select: {
              id: true,
              status: true,
              session: { select: { table: { select: { code: true } } } },
            },
          },
        },
      }),
      this.prisma.externalPaymentRecord.count({ where }),
    ]);

    const users = await this.userMap(records.map((record) => record.createdBy));

    return {
      count,
      amountCents: records.reduce(
        (total, record) =>
          total +
          record.amountCents -
          record.reversals.reduce(
            (reversed, reversal) => reversed + reversal.amountCents,
            0,
          ),
        0,
      ),
      records: records.map((record) => ({
        id: record.id,
        method: record.method,
        amountCents:
          record.amountCents -
          record.reversals.reduce(
            (reversed, reversal) => reversed + reversal.amountCents,
            0,
          ),
        note: record.note,
        createdAt: record.createdAt,
        createdBy: record.createdBy,
        createdByName: users.get(record.createdBy)?.name ?? null,
        billId: record.billId,
        billStatus: record.bill?.status ?? null,
        tableCode: record.bill?.session?.table?.code ?? null,
      })),
    };
  }

  /**
   * Vincula pagamentos órfãos (sem caixa) a um caixa para conferência.
   *
   * A escrita passa por `claimPaymentDestination` porque o filtro de relação
   * (`walletEntry is null`) NÃO sobrevive à concorrência dentro de um
   * `updateMany`: ele vira subconsulta, e o Postgres reexecuta subconsulta com
   * o snapshot antigo quando reavalia o `WHERE` de uma linha que estava
   * travada. Traduzindo: sem o primitivo, este vínculo carimbava a gaveta num
   * dinheiro que outra transação acabara de guardar na carteira.
   */
  async linkPayments(
    user: JwtPayload,
    cashRegisterId: string,
    paymentIds: string[],
  ) {
    const branchId = this.getBranchId(user);
    const cashRegister = await this.getCashRegister(user, cashRegisterId);

    if (paymentIds.length === 0) {
      return { linked: 0, cashRegisterId };
    }

    const { claimed, statusAtLink } = await this.prisma.$transaction(
      async (tx) => {
        const locked = await lockCashRegisterForUpdate(
          tx,
          user.tenantId,
          branchId,
          cashRegisterId,
        );
        if (!locked) {
          throw new NotFoundException('Caixa não encontrado.');
        }
        const current = await tx.cashRegister.findFirst({
          where: { id: cashRegisterId, tenantId: user.tenantId, branchId },
          select: { status: true },
        });
        if (!current) {
          throw new NotFoundException('Caixa não encontrado.');
        }
        const claimed = await claimPaymentDestination(tx, {
          tenantId: user.tenantId,
          branchId,
          paymentIds,
          destination: { kind: 'CASH_REGISTER', cashRegisterId },
        });
        if (claimed.length > 0) {
          await this.auditLogService.createWithin(tx, {
            tenantId: user.tenantId,
            branchId,
            userId: effectiveActorId(user),
            action: 'cash_register.payments_linked',
            entity: 'CashRegister',
            entityId: cashRegisterId,
            metadata: withAuditSubject(user, {
              cashRegisterName: cashRegister.name,
              // Os pagamentos CONQUISTADOS, não os pedidos: o livro registra o
              // que entrou nesta gaveta, e quem perdeu a corrida não é auditado.
              paymentIds: claimed.map((payment) => payment.paymentId),
              linkedCount: claimed.length,
              amountCents: claimed.reduce(
                (total, payment) => total + payment.amountCents,
                0,
              ),
            }),
          });
        }
        return { claimed, statusAtLink: current.status };
      },
    );

    if (claimed.length > 0) {
      // Vincular a um caixa já fechado muda a conferência de gaveta: recalcula
      // o esperado/diferença para o resumo não ficar inconsistente (drift).
      if (statusAtLink === CashRegisterStatus.CLOSED) {
        await this.recomputeClosedRegister(cashRegisterId);
      }
      this.realtimeService.emitToBranch(
        user.tenantId,
        branchId,
        'cash_register.updated',
        { cashRegisterId, linkedPayments: claimed.length },
      );
    }

    return { linked: claimed.length, cashRegisterId };
  }

  /** Recalcula esperado/diferença de um caixa fechado após mudança de vínculos. */
  private async recomputeClosedRegister(id: string) {
    const reg = await this.prisma.cashRegister.findUnique({
      where: { id },
      include: {
        movements: true,
        paymentRecords: { include: { reversals: true } },
      },
    });
    if (!reg || reg.status !== 'CLOSED') return;
    const cash = reg.paymentRecords
      .filter((p) => p.method === 'CASH')
      .reduce(
        (sum, payment) =>
          sum +
          payment.amountCents -
          payment.reversals.reduce(
            (reversed, reversal) =>
              reg.closedAt && reversal.createdAt > reg.closedAt
                ? reversed
                : reversed + reversal.amountCents,
            0,
          ),
        0,
      );
    const sum = (type: string) =>
      reg.movements
        .filter((m) => m.type === type)
        .reduce((s, m) => s + m.amountCents, 0);
    // ADJUSTMENT entra com o PROPRIO sinal, igual as outras duas somas do
    // esperado (`calculateFinancialSnapshot` e `calculateSummary`). Sem esta
    // parcela, vincular um pagamento a um caixa ja fechado recalculava o
    // esperado JOGANDO FORA todo ajuste do turno — o numero da tela mudava
    // sozinho depois do fechamento.
    const expected =
      reg.openingAmountCents +
      cash +
      sum('IN') -
      sum('OUT') -
      sum('WITHDRAWAL') +
      sum('ADJUSTMENT');
    const difference = reg.closingAmountCents - expected;
    await this.prisma.cashRegister.update({
      where: { id },
      data: { expectedCashCents: expected, differenceCents: difference },
    });
  }

  /** Marca pagamentos órfãos como "conferidos fora do caixa" (saem da pendência). */
  async markReviewedOutside(user: JwtPayload, paymentIds: string[]) {
    const branchId = this.getBranchId(user);

    if (paymentIds.length === 0) {
      return { reviewed: 0 };
    }

    const claimed = await this.prisma.$transaction(async (tx) => {
      const claimed = await claimPaymentDestination(tx, {
        tenantId: user.tenantId,
        branchId,
        paymentIds,
        destination: { kind: 'REVIEWED_OUTSIDE', reviewedBy: user.sub },
      });
      if (claimed.length > 0) {
        await this.auditLogService.createWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          userId: effectiveActorId(user),
          action: 'cash_register.payments_reviewed_outside',
          entity: 'ExternalPaymentRecord',
          metadata: withAuditSubject(user, {
            paymentIds: claimed.map((payment) => payment.paymentId),
            reviewedCount: claimed.length,
            amountCents: claimed.reduce(
              (total, payment) => total + payment.amountCents,
              0,
            ),
          }),
        });
      }
      return claimed;
    });

    if (claimed.length > 0) {
      this.realtimeService.emitToBranch(
        user.tenantId,
        branchId,
        'cash_register.updated',
        { reviewedOutsidePayments: claimed.length },
      );
    }

    return { reviewed: claimed.length };
  }

  /** Ignora pagamentos órfãos com justificativa (saem da pendência). */
  async ignorePayments(user: JwtPayload, paymentIds: string[], note: string) {
    const branchId = this.getBranchId(user);
    const reason = note?.trim();
    if (!reason) {
      throw new BadRequestException('Informe a justificativa para ignorar.');
    }
    if (paymentIds.length === 0) {
      return { ignored: 0 };
    }

    const claimed = await this.prisma.$transaction(async (tx) => {
      const claimed = await claimPaymentDestination(tx, {
        tenantId: user.tenantId,
        branchId,
        paymentIds,
        destination: { kind: 'IGNORED', ignoredBy: user.sub, reason },
      });
      if (claimed.length > 0) {
        await this.auditLogService.createWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          userId: effectiveActorId(user),
          action: 'cash_register.payments_ignored',
          entity: 'ExternalPaymentRecord',
          metadata: withAuditSubject(user, {
            paymentIds: claimed.map((payment) => payment.paymentId),
            ignoredCount: claimed.length,
            amountCents: claimed.reduce(
              (total, payment) => total + payment.amountCents,
              0,
            ),
            reason,
          }),
        });
      }
      return claimed;
    });

    if (claimed.length > 0) {
      this.realtimeService.emitToBranch(
        user.tenantId,
        branchId,
        'cash_register.updated',
        { ignoredPayments: claimed.length },
      );
    }

    return { ignored: claimed.length };
  }

  async findAll(
    user: JwtPayload,
    query: CashRegisterQueryDto = new CashRegisterQueryDto(),
  ) {
    const branchId = this.getBranchId(user);
    const where: Prisma.CashRegisterWhereInput = {
      tenantId: user.tenantId,
      branchId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };
    const skip = (query.page - 1) * query.limit;
    const [records, total] = await this.prisma.$transaction([
      this.prisma.cashRegister.findMany({
        where,
        skip,
        take: query.limit,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      }),
      this.prisma.cashRegister.count({ where }),
    ]);
    const data = await Promise.all(
      records.map((record) => this.calculateSummary(user, record)),
    );
    return { data, total, page: query.page, limit: query.limit };
  }

  async findOne(user: JwtPayload, id: string) {
    const cashRegister = await this.getCashRegister(user, id);
    return this.calculateSummary(user, cashRegister);
  }

  async getSummary(user: JwtPayload, id: string) {
    const cashRegister = await this.getCashRegister(user, id);
    return this.calculateSummary(user, cashRegister);
  }

  async open(user: JwtPayload, dto: OpenCashRegisterDto) {
    const branchId = this.getBranchId(user);
    const existing = await this.prisma.cashRegister.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: CashRegisterStatus.OPEN,
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('Já existe um caixa aberto nesta filial.');
    }

    const currentShift = await this.prisma.shift.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: ShiftStatus.OPEN,
      },
      select: { id: true },
    });

    let cashRegister;
    try {
      cashRegister = await this.prisma.$transaction(async (tx) => {
        const now = new Date();
        /*
         * O PORTAO DO CONTRATO (`commercial/pos-core.gate.ts`).
         *
         * Abrir caixa e COMECAR um turno, e comecar e a unica coisa que a
         * doutrina fecha. Fechar caixa, movimentar, conferir e reabrir um caixa
         * ja existente continuam livres mesmo com a assinatura bloqueada — quem
         * esta no meio do servico termina o servico.
         *
         * Com o mesmo `tx` e o mesmo `now` da escrita: ler o contrato fora da
         * transacao abriria uma janela entre a checagem e o INSERT.
         */
        await this.posCoreGate.assertCanStartWithin(
          tx,
          user.tenantId,
          'CASH_REGISTER_OPEN',
          now,
        );
        const created = await tx.cashRegister.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            shiftId: currentShift?.id ?? null,
            name: 'Caixa Principal',
            status: CashRegisterStatus.OPEN,
            openedBy: user.sub,
            openedAt: now,
            openingAmountCents: dto.openingAmountCents,
            closingAmountCents: 0,
            note: this.normalizeText(dto.note),
          },
        });
        await tx.cashMovement.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            cashRegisterId: created.id,
            type: CashMovementType.OPENING,
            amountCents: dto.openingAmountCents,
            reason: 'Abertura do caixa',
            note: this.normalizeText(dto.note),
            createdBy: user.sub,
            createdAt: now,
          },
        });

        await this.domainEventsService.appendWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          aggregateType: 'CashRegister',
          aggregateId: created.id,
          eventType: 'cash_register.opened',
          payload: this.toJson({
            cashRegisterId: created.id,
            shiftId: currentShift?.id ?? null,
            openingAmountCents: dto.openingAmountCents,
            openedAt: now,
          }),
          metadata: this.toJson({
            source: 'CashRegistersService.open',
          }),
          createdBy: user.sub,
        });

        await this.auditLogService.createWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          userId: effectiveActorId(user),
          action: 'cash_register.opened',
          entity: 'CashRegister',
          entityId: created.id,
          after: this.toJson(created),
          ...(user.act
            ? { metadata: this.toJson(withAuditSubject(user, {})) }
            : {}),
        });

        return created;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException('Já existe um caixa aberto nesta filial.');
      }
      throw error;
    }

    this.emit(user, branchId, 'cash_register.opened', {
      cashRegisterId: cashRegister.id,
    });
    return this.calculateSummary(user, cashRegister);
  }

  async createMovement(
    user: JwtPayload,
    id: string,
    dto: CreateCashMovementDto,
  ) {
    const branchId = this.getBranchId(user);
    if (!manualMovementTypes.includes(dto.type)) {
      throw new BadRequestException(
        'Use esta ação apenas para entrada, saída, sangria ou ajuste.',
      );
    }
    if (
      (
        [
          CashMovementType.OUT,
          CashMovementType.WITHDRAWAL,
        ] as CashMovementType[]
      ).includes(dto.type) &&
      !this.normalizeText(dto.reason)
    ) {
      throw new BadRequestException('Informe o motivo da movimentação.');
    }
    if (
      dto.type === CashMovementType.ADJUSTMENT &&
      (!dto.adjustmentDirection || !this.normalizeText(dto.reason))
    ) {
      throw new BadRequestException('Informe a direção e o motivo do ajuste.');
    }

    const cashRegister = await this.getCashRegister(user, id);
    if (cashRegister.status !== CashRegisterStatus.OPEN) {
      throw new BadRequestException('Este caixa já foi fechado.');
    }
    // O AJUSTE E UM DELTA, E O DELTA CARREGA O SINAL NO VALOR.
    //
    // O corpo da requisicao sempre traz `amountCents` positivo mais a direcao;
    // quem grava a linha e que decide o sinal. Toda soma do esperado
    // (`calculateFinancialSnapshot`, `calculateSummary`,
    // `recomputeClosedRegister`) soma ADJUSTMENT com o proprio sinal, e a tela
    // ja desenha valor negativo em vermelho com o modulo ao lado. A checagem
    // `CashMovement_amount_money01_check` acompanha esse contrato desde
    // 20260815170000: negativo so no ajuste, e zero em nenhum tipo.
    const storedAmount =
      dto.type === CashMovementType.ADJUSTMENT &&
      dto.adjustmentDirection === 'OUT'
        ? -dto.amountCents
        : dto.amountCents;
    const movement = await this.prisma.$transaction(async (tx) => {
      const locked = await lockCashRegisterForUpdate(
        tx,
        user.tenantId,
        branchId,
        cashRegister.id,
      );
      if (!locked) {
        throw new NotFoundException('Caixa não encontrado.');
      }
      const current = await tx.cashRegister.findFirst({
        where: {
          id: cashRegister.id,
          tenantId: user.tenantId,
          branchId,
        },
      });
      if (!current) {
        throw new NotFoundException('Caixa não encontrado.');
      }
      if (current.status !== CashRegisterStatus.OPEN) {
        throw new BadRequestException('Este caixa já foi fechado.');
      }

      const created = await tx.cashMovement.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          cashRegisterId: cashRegister.id,
          type: dto.type,
          amountCents: storedAmount,
          reason:
            this.normalizeText(dto.reason) ??
            this.defaultMovementReason(dto.type),
          note: this.normalizeText(dto.note),
          createdBy: user.sub,
        },
      });

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'CashMovement',
        aggregateId: created.id,
        eventType: 'cash_register.movement_created',
        payload: this.toJson({
          cashRegisterId: cashRegister.id,
          movementId: created.id,
          type: dto.type,
          amountCents: storedAmount,
          reason: created.reason,
        }),
        metadata: this.toJson({
          source: 'CashRegistersService.createMovement',
        }),
        createdBy: user.sub,
      });

      await this.auditLogService.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: effectiveActorId(user),
        action: 'cash_register.movement_created',
        entity: 'CashMovement',
        entityId: created.id,
        after: this.toJson(created),
        ...(user.act
          ? { metadata: this.toJson(withAuditSubject(user, {})) }
          : {}),
      });

      return created;
    });
    this.emit(user, branchId, 'cash_register.movement_created', {
      cashRegisterId: cashRegister.id,
      movement,
    });
    return this.calculateSummary(user, cashRegister);
  }

  async close(user: JwtPayload, id: string, dto: CloseCashRegisterDto) {
    const branchId = this.getBranchId(user);
    const cashRegister = await this.getCashRegister(user, id);
    if (cashRegister.status !== CashRegisterStatus.OPEN) {
      throw new BadRequestException('Este caixa já foi fechado.');
    }

    const settings = await this.settingsService.getEffectiveSettings(user);

    if (settings.blockCashCloseWithPendingBills) {
      const pendingBills = await this.prisma.bill.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          status: {
            in: [BillStatus.PAYMENT_REQUESTED, BillStatus.PARTIALLY_PAID],
          },
        },
      });
      if (pendingBills > 0) {
        // `code` para a tela abrir a lista das contas em vez de mostrar uma
        // frase que não diz QUAIS são. Reconhecer o texto quebraria na
        // primeira tradução; o código não.
        throw new BadRequestException({
          statusCode: 400,
          code: 'PENDING_BILLS_BLOCK_CLOSE',
          pendingBills,
          message: `Há ${pendingBills} conta(s) em pagamento. Resolva antes de fechar o caixa.`,
        });
      }
    }

    const note = this.normalizeText(dto.note);
    const confirmationMap = new Map(
      (dto.methodConfirmations ?? []).map((confirmation) => [
        confirmation.method,
        confirmation.confirmedAmountCents,
      ]),
    );
    const closeResult = await this.prisma.$transaction(async (tx) => {
      const locked = await lockCashRegisterForUpdate(
        tx,
        user.tenantId,
        branchId,
        id,
      );
      if (!locked) {
        throw new NotFoundException('Caixa não encontrado.');
      }

      const current = await tx.cashRegister.findFirst({
        where: {
          id,
          tenantId: user.tenantId,
          branchId,
          status: CashRegisterStatus.OPEN,
        },
      });
      if (!current) {
        throw new BadRequestException('Este caixa já foi fechado.');
      }

      // Calculate the drawer while the register row is locked. Every manual
      // movement uses the same row lock and payments hold a SHARE lock, so no
      // amount can enter between this snapshot and the close transition.
      const before = await this.calculateFinancialSnapshot(tx, current);
      const expectedCashCents = before.cash.expectedCashCents;
      const differenceCents = dto.countedCashCents - expectedCashCents;
      if (
        settings.requireCloseNoteOnCashDifference &&
        differenceCents !== 0 &&
        !note
      ) {
        throw new BadRequestException(
          'Explique a diferença da gaveta antes de fechar o caixa.',
        );
      }
      const reconciliations = reconciliationMethods.map((method) => {
        const systemAmountCents =
          method === PaymentMethod.CASH
            ? expectedCashCents
            : before.payments[method].amountCents;
        const confirmedAmountCents =
          method === PaymentMethod.CASH
            ? dto.countedCashCents
            : (confirmationMap.get(method) ?? systemAmountCents);

        return {
          tenantId: user.tenantId,
          branchId,
          cashRegisterId: id,
          closureSequence: current.reopenCount + 1,
          method,
          systemAmountCents,
          confirmedAmountCents,
          differenceCents: confirmedAmountCents - systemAmountCents,
          note,
          confirmedBy: user.sub,
        };
      });

      // Use the same database clock as refunds, after the locked snapshot.
      // A host clock behind PostgreSQL would exclude a refund already summed
      // above from the closed-drawer cutoff. Keep legacy/future timestamps
      // included too, so reopening or a clock correction cannot move it back.
      const [clock] = await tx.$queryRaw<{ closedAt: Date }[]>(Prisma.sql`
        SELECT clock_timestamp() AS "closedAt"
        FROM "CashRegister"
        WHERE "id" = ${id}
          AND "tenantId" = ${user.tenantId}
          AND "branchId" = ${branchId}
      `);
      const now = new Date(
        Math.max(
          clock.closedAt.getTime(),
          current.openedAt?.getTime() ?? 0,
          before.latestReversalAtMs,
        ),
      );
      await tx.cashMovement.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          cashRegisterId: id,
          type: CashMovementType.CLOSING,
          amountCents: dto.countedCashCents,
          reason: 'Fechamento do caixa',
          note,
          createdBy: user.sub,
          createdAt: now,
        },
      });
      await tx.cashMethodReconciliation.createMany({
        data: reconciliations,
      });
      const updated = await tx.cashRegister.update({
        where: { id },
        data: {
          status: CashRegisterStatus.CLOSED,
          closedBy: user.sub,
          closedAt: now,
          closingAmountCents: dto.countedCashCents,
          expectedCashCents,
          differenceCents,
          note: note ?? current.note,
        },
      });

      await this.domainEventsService.appendWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        aggregateType: 'CashRegister',
        aggregateId: id,
        eventType: 'cash_register.closed',
        payload: this.toJson({
          cashRegisterId: id,
          expectedCashCents,
          countedCashCents: dto.countedCashCents,
          differenceCents,
          closedAt: now,
        }),
        metadata: this.toJson({
          source: 'CashRegistersService.close',
          reconciliations,
        }),
        createdBy: user.sub,
      });

      await this.auditLogService.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: effectiveActorId(user),
        action: 'cash_register.closed',
        entity: 'CashRegister',
        entityId: id,
        before: this.toJson(cashRegister),
        after: this.toJson(updated),
        metadata: this.toJson(
          withAuditSubject(user, {
            openingAmountCents: cashRegister.openingAmountCents,
            expectedCashCents,
            countedCashCents: dto.countedCashCents,
            differenceCents,
            paymentsSummary: before.payments,
            movementsSummary: before.cash,
            reconciliations,
          }),
        ),
      });

      return {
        closed: updated,
        expectedCashCents,
        differenceCents,
      };
    });
    const { closed, expectedCashCents, differenceCents } = closeResult;

    this.emit(user, branchId, 'cash_register.closed', {
      cashRegisterId: id,
      expectedCashCents,
      countedCashCents: dto.countedCashCents,
      differenceCents,
    });

    if (differenceCents !== 0) {
      const absDiff = Math.abs(differenceCents);
      await this.alertsService.createOrUpdate({
        tenantId: user.tenantId,
        branchId,
        type: 'CASH_REGISTER_DIFFERENCE',
        severity:
          absDiff >= 5000 ? AlertSeverity.CRITICAL : AlertSeverity.WARNING,
        title: 'Caixa fechado com diferença',
        message: `Caixa fechado com ${differenceCents < 0 ? 'falta' : 'sobra'} de ${formatMoney(absDiff, settings)}.`,
        entity: 'CashRegister',
        entityId: id,
        metadata: {
          differenceCents,
          expectedCashCents,
          countedCashCents: dto.countedCashCents,
        },
      });
    }

    return this.calculateSummary(user, closed);
  }

  /** Reabre um caixa fechado (uso administrativo). Gateado pela filial. */
  async reopen(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);
    const cashRegister = await this.getCashRegister(user, id);

    const settings = await this.settingsService.getEffectiveSettings(user);
    if (!settings.allowCashRegisterReopen) {
      throw new BadRequestException(
        'Reabertura de caixa está desabilitada nas configurações da filial.',
      );
    }
    if (cashRegister.status !== CashRegisterStatus.CLOSED) {
      throw new BadRequestException(
        'Somente caixas fechados podem ser reabertos.',
      );
    }
    let reopenOutcome: {
      previous: typeof cashRegister;
      reopened: typeof cashRegister;
    };
    try {
      reopenOutcome = await this.prisma.$transaction(async (tx) => {
        const locked = await lockCashRegisterForUpdate(
          tx,
          user.tenantId,
          branchId,
          id,
        );
        if (!locked) {
          throw new NotFoundException('Caixa não encontrado.');
        }

        const current = await tx.cashRegister.findFirst({
          where: { id, tenantId: user.tenantId, branchId },
        });
        if (!current) {
          throw new NotFoundException('Caixa não encontrado.');
        }
        if (current.status !== CashRegisterStatus.CLOSED) {
          throw new BadRequestException(
            'Somente caixas fechados podem ser reabertos.',
          );
        }

        const openExists = await tx.cashRegister.findFirst({
          where: {
            tenantId: user.tenantId,
            branchId,
            status: CashRegisterStatus.OPEN,
          },
          select: { id: true },
        });
        if (openExists) {
          throw new ConflictException(
            'Já existe um caixa aberto. Feche-o antes de reabrir outro.',
          );
        }

        const updated = await tx.cashRegister.update({
          where: { id },
          data: {
            status: CashRegisterStatus.OPEN,
            closedBy: null,
            closedAt: null,
            closingAmountCents: 0,
            expectedCashCents: null,
            differenceCents: null,
            reopenCount: { increment: 1 },
          },
        });

        await this.domainEventsService.appendWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          aggregateType: 'CashRegister',
          aggregateId: id,
          eventType: 'cash_register.reopened',
          payload: this.toJson({
            cashRegisterId: id,
            reopenCount: updated.reopenCount,
            previousClosure: {
              closedBy: current.closedBy,
              closedAt: current.closedAt,
              closingAmountCents: current.closingAmountCents,
              expectedCashCents: current.expectedCashCents,
              differenceCents: current.differenceCents,
            },
          }),
          metadata: this.toJson({ source: 'CashRegistersService.reopen' }),
          createdBy: user.sub,
        });

        await this.auditLogService.createWithin(tx, {
          tenantId: user.tenantId,
          branchId,
          userId: effectiveActorId(user),
          action: 'cash_register.reopened',
          entity: 'CashRegister',
          entityId: id,
          before: this.toJson(current),
          after: this.toJson(updated),
          ...(user.act
            ? { metadata: this.toJson(withAuditSubject(user, {})) }
            : {}),
        });

        return { previous: current, reopened: updated };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'Já existe um caixa aberto. Feche-o antes de reabrir outro.',
        );
      }
      throw error;
    }

    const { reopened } = reopenOutcome;
    this.emit(user, branchId, 'cash_register.reopened', {
      cashRegisterId: id,
    });

    return this.calculateSummary(user, reopened);
  }

  private async calculateFinancialSnapshot(
    tx: Prisma.TransactionClient,
    cashRegister: { id: string; openingAmountCents: number },
  ) {
    const [paymentRecords, movements] = await Promise.all([
      tx.externalPaymentRecord.findMany({
        where: { cashRegisterId: cashRegister.id },
        select: {
          method: true,
          amountCents: true,
          reversals: { select: { amountCents: true, createdAt: true } },
        },
      }),
      tx.cashMovement.findMany({
        where: { cashRegisterId: cashRegister.id },
        select: { type: true, amountCents: true },
      }),
    ]);

    const payments = Object.fromEntries(
      paymentMethods.map((method) => {
        const records = paymentRecords.filter(
          (record) => record.method === method,
        );
        return [
          method,
          {
            count: records.length,
            amountCents: records.reduce(
              (total, record) =>
                total +
                record.amountCents -
                record.reversals.reduce(
                  (reversed, reversal) => reversed + reversal.amountCents,
                  0,
                ),
              0,
            ),
          },
        ];
      }),
    ) as Record<PaymentMethod, { count: number; amountCents: number }>;
    const sumMovement = (type: CashMovementType) =>
      movements
        .filter((movement) => movement.type === type)
        .reduce((total, movement) => total + movement.amountCents, 0);
    const cashPaymentsCents = payments.CASH.amountCents;
    const manualInCents = sumMovement(CashMovementType.IN);
    const manualOutCents = sumMovement(CashMovementType.OUT);
    const withdrawalsCents = sumMovement(CashMovementType.WITHDRAWAL);
    const adjustmentsCents = sumMovement(CashMovementType.ADJUSTMENT);
    const expectedCashCents =
      cashRegister.openingAmountCents +
      cashPaymentsCents +
      manualInCents -
      manualOutCents -
      withdrawalsCents +
      adjustmentsCents;

    const latestReversalAtMs = paymentRecords.reduce(
      (latest, payment) =>
        payment.reversals.reduce(
          (instant, reversal) =>
            Math.max(instant, reversal.createdAt.getTime()),
          latest,
        ),
      0,
    );
    return {
      payments,
      latestReversalAtMs,
      cash: {
        openingAmountCents: cashRegister.openingAmountCents,
        cashPaymentsCents,
        manualInCents,
        manualOutCents,
        withdrawalsCents,
        adjustmentsCents,
        expectedCashCents,
      },
    };
  }

  async calculateSummary(
    user: JwtPayload,
    cashRegister: {
      id: string;
      tenantId: string;
      branchId: string;
      shiftId: string | null;
      name: string;
      status: CashRegisterStatus;
      openedBy: string | null;
      closedBy: string | null;
      openedAt: Date | null;
      closedAt: Date | null;
      openingAmountCents: number;
      closingAmountCents: number;
      expectedCashCents: number | null;
      differenceCents: number | null;
      reopenCount?: number;
      note: string | null;
      createdAt: Date;
      updatedAt: Date;
    },
  ) {
    const start = cashRegister.openedAt ?? cashRegister.createdAt;
    const end = cashRegister.closedAt ?? new Date();
    const [
      paymentRecords,
      movements,
      reconciliations,
      closedBillsCount,
      openBillsCount,
      paymentRequestedBillsCount,
      partiallyPaidBillsCount,
      paidUnclosedBillsCount,
      openSessionsCount,
      periodReversals,
    ] = await Promise.all([
      this.prisma.externalPaymentRecord.findMany({
        where: {
          tenantId: user.tenantId,
          branchId: cashRegister.branchId,
          cashRegisterId: cashRegister.id,
        },
        include: {
          reversals: { select: { amountCents: true, createdAt: true } },
        },
        orderBy: { createdAt: 'asc' },
      }),
      this.prisma.cashMovement.findMany({
        where: { cashRegisterId: cashRegister.id },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.cashMethodReconciliation.findMany({
        where: {
          cashRegisterId: cashRegister.id,
          closureSequence: (cashRegister.reopenCount ?? 0) + 1,
        },
        orderBy: { method: 'asc' },
      }),
      this.prisma.bill.count({
        where: {
          tenantId: user.tenantId,
          branchId: cashRegister.branchId,
          status: BillStatus.CLOSED,
          closedAt: { gte: start, lte: end },
        },
      }),
      this.prisma.bill.count({
        where: {
          tenantId: user.tenantId,
          branchId: cashRegister.branchId,
          status: BillStatus.OPEN,
        },
      }),
      this.prisma.bill.count({
        where: {
          tenantId: user.tenantId,
          branchId: cashRegister.branchId,
          status: BillStatus.PAYMENT_REQUESTED,
        },
      }),
      this.prisma.bill.count({
        where: {
          tenantId: user.tenantId,
          branchId: cashRegister.branchId,
          status: BillStatus.PARTIALLY_PAID,
        },
      }),
      this.prisma.bill.count({
        where: {
          tenantId: user.tenantId,
          branchId: cashRegister.branchId,
          status: BillStatus.PAID,
          closedAt: null,
        },
      }),
      this.prisma.tableSession.count({
        where: {
          tenantId: user.tenantId,
          branchId: cashRegister.branchId,
          status: TableSessionStatus.OPEN,
        },
      }),
      readPaymentReversals(
        this.prisma,
        { tenantId: user.tenantId, branchId: cashRegister.branchId },
        { gte: start, lte: end },
        cashRegister.id,
      ),
    ]);

    const receiptTotals = summarizePaymentReceipts(paymentRecords);
    const { payments } = receiptTotals;
    const sumMovement = (type: CashMovementType) =>
      movements
        .filter((movement) => movement.type === type)
        .reduce((total, movement) => total + movement.amountCents, 0);
    const manualInCents = sumMovement(CashMovementType.IN);
    const manualOutCents = sumMovement(CashMovementType.OUT);
    const withdrawalsCents = sumMovement(CashMovementType.WITHDRAWAL);
    const adjustmentsCents = sumMovement(CashMovementType.ADJUSTMENT);
    const cashPaymentsCents = dinheiroEmEspecie(
      paymentRecords,
      cashRegister.status === CashRegisterStatus.CLOSED
        ? cashRegister.closedAt
        : null,
    );
    const calculatedExpectedCashCents =
      cashRegister.openingAmountCents +
      cashPaymentsCents +
      manualInCents -
      manualOutCents -
      withdrawalsCents +
      adjustmentsCents;
    const expectedCashCents =
      cashRegister.status === CashRegisterStatus.CLOSED &&
      cashRegister.expectedCashCents !== null
        ? cashRegister.expectedCashCents
        : calculatedExpectedCashCents;
    const countedCashCents =
      cashRegister.status === CashRegisterStatus.CLOSED
        ? cashRegister.closingAmountCents
        : null;
    const differenceCents =
      cashRegister.status === CashRegisterStatus.CLOSED
        ? (cashRegister.differenceCents ??
          cashRegister.closingAmountCents - expectedCashCents)
        : null;
    const users = await this.userMap([
      cashRegister.openedBy,
      cashRegister.closedBy,
      ...movements.map((movement) => movement.createdBy),
    ]);

    return {
      cashRegister: {
        ...cashRegister,
        openedByUser: cashRegister.openedBy
          ? (users.get(cashRegister.openedBy) ?? null)
          : null,
        closedByUser: cashRegister.closedBy
          ? (users.get(cashRegister.closedBy) ?? null)
          : null,
      },
      period: { openedAt: start, closedAt: cashRegister.closedAt },
      payments,
      cash: {
        openingAmountCents: cashRegister.openingAmountCents,
        cashPaymentsCents,
        manualInCents,
        manualOutCents,
        withdrawalsCents,
        adjustmentsCents,
        expectedCashCents,
        countedCashCents,
        differenceCents,
      },
      // Branch-wide compensations in this register's time window, including
      // older/unlinked payments. These are not added again to drawer totals.
      refunds: periodReversals.detail,
      totals: {
        /** @deprecated Historical API name; value remains NET for old clients. */
        grossPaymentsCents: receiptTotals.netPaymentsCents,
        receivedPaymentsCents: receiptTotals.receivedPaymentsCents,
        reversedPaymentsCents: receiptTotals.reversedPaymentsCents,
        reversedPaymentsCount: receiptTotals.reversedPaymentsCount,
        netPaymentsCents: receiptTotals.netPaymentsCents,
        paymentRecordsCount: paymentRecords.length,
        closedBillsCount,
        openBillsCount,
        pendingBillsCount: paymentRequestedBillsCount + partiallyPaidBillsCount,
        paymentRequestedBillsCount,
        partiallyPaidBillsCount,
        paidUnclosedBillsCount,
        openSessionsCount,
      },
      reconciliations,
      movements: movements.map((movement) => ({
        ...movement,
        createdByUser: users.get(movement.createdBy) ?? null,
      })),
    };
  }

  private async getCashRegister(user: JwtPayload, id: string) {
    const branchId = this.getBranchId(user);
    const cashRegister = await this.prisma.cashRegister.findFirst({
      where: { id, tenantId: user.tenantId, branchId },
    });
    if (!cashRegister) throw new NotFoundException('Caixa não encontrado.');
    return cashRegister;
  }

  private async userMap(ids: Array<string | null>) {
    const uniqueIds = [
      ...new Set(ids.filter((id): id is string => Boolean(id))),
    ];
    const users = await this.prisma.user.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, name: true, email: true },
    });
    return new Map(users.map((user) => [user.id, user]));
  }

  private defaultMovementReason(type: CashMovementType) {
    return {
      OPENING: 'Abertura do caixa',
      IN: 'Entrada manual',
      OUT: 'Saída manual',
      WITHDRAWAL: 'Sangria',
      CLOSING: 'Fechamento do caixa',
      ADJUSTMENT: 'Ajuste operacional',
    }[type];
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
      throw new BadRequestException('Usuário sem filial ativa.');
    }
    return user.branchId;
  }

  private toJson(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }
}
