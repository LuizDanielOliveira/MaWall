import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CashRegisterStatus,
  CashWalletEntryStatus,
  PaymentMethod,
  Prisma,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';

/**
 * CARTEIRA DA FILIAL — o destino que faltava.
 *
 * O CAMINHO SEM SAÍDA QUE ISTO SUBSTITUI. Com a exigência de caixa aberto
 * ligada, um pagamento fora do horário do caixa era recusado com "abra o caixa
 * ou desative a exigência nas Configurações" — as duas saídas ruins: fingir um
 * caixa que ninguém vai conferir, ou desligar a proteção do dia inteiro para
 * atender uma pessoa. Com a exigência desligada, o pagamento entrava sem caixa
 * e virava um registro órfão.
 *
 * Nos dois casos o dinheiro já era real e o sistema não tinha ONDE colocá-lo.
 *
 * A carteira é esse lugar. Tem saldo, tem dono, e o dinheiro só sai por uma
 * porta declarada:
 *   - VARRER para um caixa (quando um abre) — o pagamento passa a pertencer
 *     àquele caixa e entra na conferência de gaveta dele;
 *   - RETIRAR com justificativa (cofre, depósito, sangria).
 *
 * O que ela NÃO faz: criar dinheiro. Toda entrada aponta para um
 * `ExternalPaymentRecord` que já existe. A carteira move a responsabilidade,
 * nunca o valor.
 */
@Injectable()
export class CashWalletService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
  ) {}

  /** Saldo e extrato. `HELD` é o que ainda espera destino. */
  async overview(user: JwtPayload) {
    const branchId = this.getBranchId(user);
    const where = { tenantId: user.tenantId, branchId };

    const [entries, held] = await Promise.all([
      this.prisma.cashWalletEntry.findMany({
        where: { tenantId: where.tenantId, branchId: where.branchId },
        orderBy: { createdAt: 'desc' },
        take: 200,
        include: {
          payment: {
            select: {
              billId: true,
              bill: {
                select: {
                  session: { select: { table: { select: { code: true } } } },
                },
              },
            },
          },
        },
      }),
      this.prisma.cashWalletEntry.groupBy({
        by: ['method'],
        where: {
          tenantId: where.tenantId,
          branchId: where.branchId,
          status: CashWalletEntryStatus.HELD,
        },
        _sum: { amountCents: true },
        _count: true,
      }),
    ]);

    const actorIds = [
      ...new Set(
        entries
          .flatMap((entry) => [
            entry.createdBy,
            entry.settledBy,
            entry.withdrawnBy,
          ])
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const actors = await this.prisma.user.findMany({
      where: { id: { in: actorIds }, tenantId: user.tenantId },
      select: { id: true, name: true },
    });
    const actorName = new Map(actors.map((actor) => [actor.id, actor.name]));

    return {
      balanceCents: held.reduce(
        (total, row) => total + (row._sum.amountCents ?? 0),
        0,
      ),
      heldCount: held.reduce((total, row) => total + row._count, 0),
      byMethod: held.map((row) => ({
        method: row.method,
        amountCents: row._sum.amountCents ?? 0,
        count: row._count,
      })),
      entries: entries.map((entry) => ({
        id: entry.id,
        paymentId: entry.paymentId,
        method: entry.method,
        amountCents: entry.amountCents,
        reason: entry.reason,
        status: entry.status,
        tableCode: entry.payment?.bill?.session?.table?.code ?? null,
        createdAt: entry.createdAt,
        createdByName: actorName.get(entry.createdBy) ?? null,
        settledAt: entry.settledAt,
        settledByName: entry.settledBy
          ? (actorName.get(entry.settledBy) ?? null)
          : null,
        settledCashRegisterId: entry.settledCashRegisterId,
        withdrawnAt: entry.withdrawnAt,
        withdrawnByName: entry.withdrawnBy
          ? (actorName.get(entry.withdrawnBy) ?? null)
          : null,
        withdrawNote: entry.withdrawNote,
      })),
    };
  }

  /**
   * Manda pagamentos órfãos para a carteira.
   *
   * Só entra o que ainda não tem destino: já vinculado a um caixa, já conferido
   * fora, já ignorado ou já na carteira não entra de novo. A verificação é uma
   * consulta, e a garantia de verdade é o índice único em `paymentId` — dois
   * cliques simultâneos no mesmo botão não podem dobrar o saldo.
   */
  async hold(user: JwtPayload, paymentIds: string[], reason: string) {
    const branchId = this.getBranchId(user);
    const trimmed = reason?.trim() ?? '';
    if (trimmed.length < 3) {
      throw new BadRequestException(
        'Informe o motivo de mandar para a carteira.',
      );
    }
    if (paymentIds.length === 0) return { held: 0, amountCents: 0 };

    const payments = await this.prisma.externalPaymentRecord.findMany({
      where: {
        id: { in: paymentIds },
        tenantId: user.tenantId,
        branchId,
        cashRegisterId: null,
        reviewedOutsideCashAt: null,
        ignoredAt: null,
        walletEntry: { is: null },
      },
      select: { id: true, method: true, amountCents: true },
    });
    if (payments.length === 0) {
      throw new BadRequestException(
        'Nenhum destes pagamentos está sem destino. Recarregue a lista.',
      );
    }

    const created = await this.prisma.cashWalletEntry.createMany({
      data: payments.map((payment) => ({
        tenantId: user.tenantId,
        branchId,
        paymentId: payment.id,
        method: payment.method,
        amountCents: payment.amountCents,
        reason: trimmed,
        createdBy: user.sub,
      })),
      skipDuplicates: true,
    });

    const amountCents = payments.reduce(
      (total, payment) => total + payment.amountCents,
      0,
    );

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'cash_wallet.held',
      entity: 'CashWalletEntry',
      metadata: {
        paymentIds: payments.map((payment) => payment.id),
        heldCount: created.count,
        amountCents,
        reason: trimmed,
      },
    });
    this.emit(user.tenantId, branchId);

    return { held: created.count, amountCents };
  }

  /**
   * Aceita um pagamento NOVO direto na carteira — o caminho do balcão quando não
   * há caixa aberto. Chamado de dentro da transação que cria o pagamento, para
   * que dinheiro e destino nasçam juntos: um `create` solto depois deixaria uma
   * janela em que o pagamento existe sem lugar nenhum.
   */
  async holdWithin(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      branchId: string;
      paymentId: string;
      method: PaymentMethod;
      amountCents: number;
      reason: string;
      createdBy: string;
    },
  ) {
    await tx.cashWalletEntry.create({
      data: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        paymentId: input.paymentId,
        method: input.method,
        amountCents: input.amountCents,
        reason: input.reason,
        createdBy: input.createdBy,
      },
    });
  }

  /**
   * VARRE a carteira para um caixa.
   *
   * O vínculo do pagamento muda junto (`cashRegisterId`): sem isso o caixa
   * fecharia sem esse dinheiro na conferência de gaveta e a diferença apareceria
   * como falta. Mover a entrada da carteira sem mover o pagamento seria trocar
   * um problema de destino por um problema de conferência.
   */
  async settle(user: JwtPayload, cashRegisterId: string, entryIds: string[]) {
    const branchId = this.getBranchId(user);

    const register = await this.prisma.cashRegister.findFirst({
      where: { id: cashRegisterId, tenantId: user.tenantId, branchId },
      select: { id: true, name: true, status: true },
    });
    if (!register) throw new NotFoundException('Caixa não encontrado.');
    if (register.status !== CashRegisterStatus.OPEN) {
      throw new BadRequestException(
        'Só é possível levar a carteira para um caixa ABERTO.',
      );
    }

    const settled = await this.prisma.$transaction(async (tx) => {
      const entries = await tx.cashWalletEntry.findMany({
        where: {
          id: entryIds.length > 0 ? { in: entryIds } : undefined,
          tenantId: user.tenantId,
          branchId,
          status: CashWalletEntryStatus.HELD,
        },
        select: { id: true, paymentId: true, amountCents: true },
      });
      if (entries.length === 0) return { count: 0, amountCents: 0 };

      const now = new Date();
      await tx.cashWalletEntry.updateMany({
        where: {
          id: { in: entries.map((entry) => entry.id) },
          tenantId: user.tenantId,
        },
        data: {
          status: CashWalletEntryStatus.SETTLED,
          settledCashRegisterId: cashRegisterId,
          settledAt: now,
          settledBy: user.sub,
        },
      });
      await tx.externalPaymentRecord.updateMany({
        where: {
          id: { in: entries.map((entry) => entry.paymentId) },
          tenantId: user.tenantId,
          branchId,
          cashRegisterId: null,
        },
        data: { cashRegisterId },
      });

      return {
        count: entries.length,
        amountCents: entries.reduce(
          (total, entry) => total + entry.amountCents,
          0,
        ),
      };
    });

    if (settled.count > 0) {
      await this.auditLogService.create({
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: 'cash_wallet.settled',
        entity: 'CashRegister',
        entityId: cashRegisterId,
        metadata: {
          cashRegisterName: register.name,
          settledCount: settled.count,
          amountCents: settled.amountCents,
        },
      });
      this.emit(user.tenantId, branchId, { cashRegisterId });
    }

    return settled;
  }

  /**
   * RETIRA da carteira: o dinheiro saiu do sistema por uma porta que não é o
   * caixa (cofre, depósito, dono levou). Exige justificativa — uma retirada sem
   * motivo é indistinguível de um desvio, e o registro existe justamente para
   * essa distinção ser possível seis meses depois.
   */
  async withdraw(user: JwtPayload, entryIds: string[], note: string) {
    const branchId = this.getBranchId(user);
    const reason = note?.trim() ?? '';
    if (reason.length < 3) {
      throw new BadRequestException('Informe o motivo da retirada.');
    }
    if (entryIds.length === 0) return { withdrawn: 0, amountCents: 0 };

    const entries = await this.prisma.cashWalletEntry.findMany({
      where: {
        id: { in: entryIds },
        tenantId: user.tenantId,
        branchId,
        status: CashWalletEntryStatus.HELD,
      },
      select: { id: true, amountCents: true },
    });
    if (entries.length === 0) {
      throw new BadRequestException(
        'Nenhuma destas entradas está na carteira. Recarregue a lista.',
      );
    }

    const now = new Date();
    const result = await this.prisma.cashWalletEntry.updateMany({
      where: {
        id: { in: entries.map((entry) => entry.id) },
        tenantId: user.tenantId,
        status: CashWalletEntryStatus.HELD,
      },
      data: {
        status: CashWalletEntryStatus.WITHDRAWN,
        withdrawnAt: now,
        withdrawnBy: user.sub,
        withdrawNote: reason,
      },
    });

    const amountCents = entries.reduce(
      (total, entry) => total + entry.amountCents,
      0,
    );

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'cash_wallet.withdrawn',
      entity: 'CashWalletEntry',
      metadata: {
        entryIds: entries.map((entry) => entry.id),
        withdrawnCount: result.count,
        amountCents,
        reason,
      },
    });
    this.emit(user.tenantId, branchId);

    return { withdrawn: result.count, amountCents };
  }

  private emit(
    tenantId: string,
    branchId: string,
    extra: Record<string, unknown> = {},
  ) {
    // Reusa o evento do caixa: quem escuta a tela de Caixa já recarrega tudo,
    // e a carteira é parte dessa mesma tela.
    this.realtimeService.emitToBranch(
      tenantId,
      branchId,
      'cash_register.updated',
      { wallet: true, ...extra },
    );
  }

  private getBranchId(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa.');
    }
    return user.branchId;
  }
}
