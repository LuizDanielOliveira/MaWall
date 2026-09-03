import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  BillStatus,
  CashRegisterStatus,
  KitchenTicketStatus,
  OrderStatus,
  PaymentMethod,
  Prisma,
  ShiftStatus,
  TableSessionStatus,
} from '@prisma/client';
import { formatDateTime } from '@restaurant-os/money-core';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { lockShiftForUpdate } from '../database/transaction-locks';
import { RealtimeService } from '../realtime/realtime.service';
import { readBranchRegionalization } from '../settings/branch-regionalization';
import {
  CloseShiftDto,
  OpenShiftDto,
  SHIFT_FORCE_REASON_MIN_LENGTH,
} from './dto/shift.dto';

/**
 * O que segura o fechamento do turno, contado por tipo.
 *
 * A tela precisa DIZER o que falta, nao so recusar: cada contador aqui vira
 * uma linha da lista que o gerente resolve antes de encerrar o dia. Zero em
 * todos = o turno fecha sem `force`.
 */
export type ShiftCloseBlockers = {
  openCashRegisters: number;
  openTableSessions: number;
  unsettledBills: number;
  pendingKitchenTickets: number;
  total: number;
};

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

  /**
   * FECHAMENTO DO TURNO — o que mudou em 02/09/2026 e por que.
   *
   * Ate esta data `close` verificava UMA coisa (caixa OPEN vinculado), lia o
   * status FORA da transacao e gravava com um `prisma.shift.update` cru. Tres
   * defeitos somados:
   *
   *  (a) ESCOPO. O caixa — que e o agregado ABAIXO do turno — ja recusava
   *      fechar com conta pendente (`PENDING_BILLS_BLOCK_CLOSE`). O turno, que
   *      e o agregador acima, fechava com mesa aberta, conta em aberto e
   *      producao pendente. O relatorio do dia nascia mentindo e o proximo
   *      turno herdava o salao sem nome.
   *  (b) `force` SEM PORTEIRO. O booleano desligava o unico bloqueio sem pedir
   *      nada em troca e sem deixar rastro do PORQUE.
   *  (c) SEM CAS. Dois fechamentos concorrentes passavam os dois pela guarda e
   *      o ultimo sobrescrevia `closedBy`/`closedAt` — duas linhas de auditoria
   *      `shift.closed` para um turno so.
   *
   * Agora: os quatro bloqueios sao contados e devolvidos com `code` proprio
   * (`SHIFT_CLOSE_BLOCKED`) para a tela abrir a lista; `force` EXIGE motivo
   * (`SHIFT_FORCE_REASON_REQUIRED`), que vai para a auditoria e para a nota do
   * turno; e a escrita e um `updateMany` com `status: OPEN` no WHERE, dentro
   * de uma transacao que trava a linha antes — o segundo fechamento encontra
   * `count === 0` e recebe "Este turno ja foi fechado.".
   *
   * O QUE `force` NAO ATROPELA (03/09/2026). Caixa aberto sai da lista do que
   * `force` derruba e ganha `code` proprio (`SHIFT_CLOSE_CASH_OPEN`): motivo
   * nenhum derruba essa recusa. A revisao de 03/09 expos `force` no painel —
   * antes ele so existia na API — e um `force` que valesse para os quatro
   * bloqueios juntos transformaria a contagem do dinheiro num aviso opcional.
   * Mesa, conta e comanda sao operacao, e o gerente assume por escrito o que
   * ficou em pe; caixa aberto e dinheiro nao conferido, e a saida dele e
   * fechar o caixa — tela, conferencia e auditoria que ja existem.
   *
   * CONSERVADOR DE PROPOSITO: na duvida entre recusar e fechar, recusa. Turno
   * fechado e periodo congelado; reabrir nao existe neste dominio.
   */
  async close(user: JwtPayload, id: string, dto: CloseShiftDto) {
    const branchId = this.getBranchId(user);
    const shift = await this.getShift(user, id);
    if (shift.status !== ShiftStatus.OPEN) {
      throw new BadRequestException('Este turno já foi fechado.');
    }

    const blockers = await this.collectCloseBlockers(user, branchId, shift);
    const force = Boolean(dto.force);
    const forceReason = this.normalizeText(dto.forceReason);

    if (blockers.openCashRegisters > 0) {
      // DINHEIRO NAO CONFERIDO NAO SE FORCA (03/09/2026). Ate esta data
      // `force` desligava os QUATRO bloqueios juntos, inclusive o caixa. Com
      // o caminho de `force` exposto na tela isso viraria um clique: dez
      // caracteres de motivo e o turno fechava com a gaveta aberta — sem
      // contagem, sem quebra apurada e sem ninguem responsavel pelo dinheiro
      // que estava la. Mesa, conta e comanda sao OPERACAO: o gerente sabe o
      // que ficou em pe e assume por escrito. Caixa aberto e a CONTAGEM do
      // dinheiro, e a saida dele e uma so — fechar o caixa, que ja tem tela,
      // conferencia e auditoria proprias em `cash-registers.service.ts`.
      // Este `code` e proprio para a tela nao oferecer o campo de motivo
      // numa recusa que motivo nenhum derruba.
      throw new BadRequestException({
        statusCode: 400,
        code: 'SHIFT_CLOSE_CASH_OPEN',
        blockers,
        message: this.describeCashOpen(blockers),
      });
    }

    if (force && (forceReason?.length ?? 0) < SHIFT_FORCE_REASON_MIN_LENGTH) {
      // O motivo e cobrado SEMPRE que `force` chega verdadeiro, mesmo sem
      // pendencia: quem pede para atropelar a guarda esta declarando uma
      // excecao, e excecao sem nome nao vira auditoria utilizavel.
      throw new BadRequestException({
        statusCode: 400,
        code: 'SHIFT_FORCE_REASON_REQUIRED',
        blockers,
        message:
          'Explique por que este turno está sendo encerrado à força (mínimo de 10 caracteres).',
      });
    }

    if (blockers.total > 0 && !force) {
      // `code` para a tela abrir a lista do que falta em vez de mostrar uma
      // frase que não diz QUAIS são — o mesmo contrato do fechamento de caixa.
      throw new BadRequestException({
        statusCode: 400,
        code: 'SHIFT_CLOSE_BLOCKED',
        blockers,
        message: this.describeBlockers(blockers),
      });
    }

    const closedAt = new Date();
    const note = this.normalizeText(dto.note) ?? shift.note;
    const closed = await this.prisma.$transaction(async (tx) => {
      const locked = await lockShiftForUpdate(tx, user.tenantId, branchId, id);
      if (!locked) {
        throw new NotFoundException('Turno não encontrado.');
      }
      // COMPARE-AND-SET: a transicao só acontece se a linha AINDA estiver
      // aberta. Sem o `status` no WHERE, o segundo fechamento sobrescrevia o
      // primeiro em silêncio.
      const transitioned = await tx.shift.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          branchId,
          status: ShiftStatus.OPEN,
        },
        data: {
          status: ShiftStatus.CLOSED,
          closedBy: user.sub,
          closedAt,
          note: this.appendForceReason(note, force ? forceReason : null),
        },
      });
      if (transitioned.count === 0) {
        throw new BadRequestException('Este turno já foi fechado.');
      }
      return tx.shift.findFirstOrThrow({
        where: { id, tenantId: user.tenantId, branchId },
      });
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
      metadata: this.toJson({
        forced: force,
        forceReason: force ? forceReason : null,
        blockers,
        // Compatibilidade com o rastro antigo: quem lê auditoria por este
        // campo continua encontrando a mesma resposta. Desde 03/09/2026 ele é
        // sempre `false` por construção — a guarda acima recusa o fechamento
        // com caixa aberto ANTES de chegar aqui, com ou sem `force`. Fica no
        // rastro justamente para dizer isso a quem lê a auditoria de hoje.
        forcedWithOpenCash: force && blockers.openCashRegisters > 0,
      }),
    });
    this.emit(user, branchId, 'shift.closed', { shiftId: id });
    return this.calculateSummary(user, closed);
  }

  /**
   * O que ainda está vivo no salão quando alguém pede para encerrar o dia.
   *
   * A janela é a do TURNO (`openedAt` até agora) para produção e contas, e a
   * filial inteira para mesa aberta — uma mesa aberta antes do turno começar
   * continua sendo salão ocupado quando ele termina.
   *
   * O CODIGO NAO CUMPRIA ESTE COMENTARIO (corrigido em 03/09/2026). Ate esta
   * data conta e comanda eram contadas na FILIAL INTEIRA, sem janela, e o
   * `openedAt` que a assinatura recebe nunca era lido. Como toda sessao de
   * mesa nasce com um `Bill` OPEN (`table-sessions.service.ts`) e todo pedido
   * de canal a receber nasce `PAYMENT_REQUESTED` (`integrations/channel-bill`),
   * uma mesa esquecida ha dias somava DOIS bloqueios permanentes e um
   * `KitchenTicket` travado somava para sempre: nenhum turno seguinte fechava
   * mais pelo painel — que ate agora nao oferecia `force`. E fechar o turno e
   * o que congela o relatorio do dia.
   *
   * POR QUE A JANELA, E NAO TIRAR `BillStatus.OPEN` DA LISTA. Conta em aberto
   * DENTRO do turno e exatamente o que o gerente tem de resolver antes de
   * encerrar — e o mesmo que o caixa ja cobra em `cash-registers.service.ts`,
   * so que sem o buraco de ignorar `OPEN`. O que nao pode e o turno de hoje
   * responder por heranca que ele nao criou. Mesa aberta continua sem janela
   * de proposito: e o unico bloqueio que um gesto do gerente resolve, e salao
   * ocupado no fim do turno e salao ocupado.
   */
  private async collectCloseBlockers(
    user: JwtPayload,
    branchId: string,
    shift: { id: string; openedAt: Date },
  ): Promise<ShiftCloseBlockers> {
    /** A janela do turno: nada de antes de `openedAt` responde por ele. */
    const naJanelaDoTurno = { gte: shift.openedAt };
    const [
      openCashRegisters,
      openTableSessions,
      unsettledBills,
      pendingKitchenTickets,
    ] = await Promise.all([
      this.prisma.cashRegister.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          shiftId: shift.id,
          status: CashRegisterStatus.OPEN,
        },
      }),
      this.prisma.tableSession.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          status: TableSessionStatus.OPEN,
        },
      }),
      this.prisma.bill.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          createdAt: naJanelaDoTurno,
          status: {
            in: [
              BillStatus.OPEN,
              BillStatus.PAYMENT_REQUESTED,
              BillStatus.PARTIALLY_PAID,
            ],
          },
        },
      }),
      this.prisma.kitchenTicket.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          createdAt: naJanelaDoTurno,
          status: {
            in: [KitchenTicketStatus.OPEN, KitchenTicketStatus.IN_PREPARATION],
          },
        },
      }),
    ]);
    return {
      openCashRegisters,
      openTableSessions,
      unsettledBills,
      pendingKitchenTickets,
      total:
        openCashRegisters +
        openTableSessions +
        unsettledBills +
        pendingKitchenTickets,
    };
  }

  /**
   * A recusa do caixa aberto diz o que fazer, nao so o que falta: a saida e
   * fechar o caixa, e ela existe na propria tela do caixa. Se houver mais
   * pendencia junto, ela vem na mesma frase — o gerente resolve tudo numa
   * passada em vez de descobrir uma de cada vez.
   */
  private describeCashOpen(blockers: ShiftCloseBlockers) {
    const resto = this.blockerPhrases(blockers).slice(1);
    const junto =
      resto.length > 0 ? ` Também ficou em pé: ${resto.join(', ')}.` : '';
    return (
      `Confira e feche ${blockers.openCashRegisters} caixa(s) deste turno antes de encerrá-lo. ` +
      `Caixa aberto não pode ser encerrado à força: o dinheiro precisa ser contado por alguém.${junto}`
    );
  }

  /** As frases de cada bloqueio, na ordem fixa caixa, mesa, conta, comanda. */
  private blockerPhrases(blockers: ShiftCloseBlockers) {
    const partes: string[] = [];
    if (blockers.openCashRegisters > 0) {
      partes.push(`${blockers.openCashRegisters} caixa(s) aberto(s)`);
    }
    if (blockers.openTableSessions > 0) {
      partes.push(`${blockers.openTableSessions} mesa(s) aberta(s)`);
    }
    if (blockers.unsettledBills > 0) {
      partes.push(`${blockers.unsettledBills} conta(s) em aberto`);
    }
    if (blockers.pendingKitchenTickets > 0) {
      partes.push(`${blockers.pendingKitchenTickets} comanda(s) em produção`);
    }
    return partes;
  }

  private describeBlockers(blockers: ShiftCloseBlockers) {
    const partes = this.blockerPhrases(blockers);
    return `Resolva antes de encerrar o turno: ${partes.join(', ')}.`;
  }

  /** O motivo do `force` fica na nota do turno, atrás do que já estava lá. */
  private appendForceReason(note: string | null, forceReason: string | null) {
    if (!forceReason) return note;
    const marcado = `Encerrado à força: ${forceReason}`;
    return note ? `${note}\n${marcado}` : marcado;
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
