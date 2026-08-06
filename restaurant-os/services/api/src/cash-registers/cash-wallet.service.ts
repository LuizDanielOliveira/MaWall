import {
  BadRequestException,
  ConflictException,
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
import { lockOpenCashRegisterForPayment } from '../database/transaction-locks';
import { RealtimeService } from '../realtime/realtime.service';

/** As linhas que uma reivindicação de fato conquistou (`RETURNING`). */
type ClaimedEntry = {
  id: string;
  paymentId: string;
  amountCents: number;
};

/** Dinheiro que ainda é dinheiro: o que entrou menos o que já voltou. */
function netCents(amountCents: number, reversedCents: number) {
  return Math.max(0, amountCents - reversedCents);
}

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
 *
 * DUAS REGRAS DE OURO governam este arquivo:
 *
 * 1. UMA ENTRADA, UM DESTINO. Sair da carteira é uma REIVINDICAÇÃO, nunca um
 *    "ler agora, escrever depois". Toda saída é um UPDATE condicional a
 *    `status = 'HELD'` cujas linhas devolvidas (`RETURNING`) são a única
 *    verdade sobre o que foi conquistado — quem lê primeiro e escreve por id
 *    sobrescreve o destino que outra transação já tinha decidido.
 *
 *    O pagamento por trás da entrada tem QUATRO destinos mutuamente
 *    exclusivos, e só um deles escreve `cashRegisterId`: vinculado a um caixa,
 *    conferido fora do caixa (`reviewedOutsideCashAt`), ignorado com
 *    justificativa (`ignoredAt`) e guardado aqui na carteira. A exclusão é
 *    verificada nos DOIS sentidos: a varredura recusa o dinheiro que já foi
 *    para um dos outros três (`settle`), e os outros três recusam o dinheiro
 *    que está na carteira (`CashRegistersService`). Guardar essa regra num
 *    lado só é o mesmo que não guardá-la: bastam dois cliques, sem corrida
 *    nenhuma, para o mesmo dinheiro ser conferido duas vezes.
 *
 * 2. O SALDO É DERIVADO, NUNCA REESCRITO. A entrada guarda o valor que de fato
 *    entrou e não é corrigida depois. O que a carteira tem HOJE é esse valor
 *    menos as compensações (`PaymentReversal`) já lançadas contra o pagamento
 *    de origem. Dinheiro devolvido ao cliente não é dinheiro esperando destino.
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
      // O saldo NÃO é um `groupBy` do valor bruto: um pagamento estornado
      // continua na carteira com o valor cheio e some do saldo por subtração.
      this.prisma.cashWalletEntry.findMany({
        where: {
          tenantId: where.tenantId,
          branchId: where.branchId,
          status: CashWalletEntryStatus.HELD,
        },
        select: { id: true, paymentId: true, method: true, amountCents: true },
      }),
    ]);

    const reversedByPayment = await this.reversedByPayment(
      this.prisma,
      user.tenantId,
      branchId,
      [...entries, ...held].map((entry) => entry.paymentId),
    );

    const byMethod = new Map<
      PaymentMethod,
      { amountCents: number; count: number }
    >();
    for (const entry of held) {
      const row = byMethod.get(entry.method) ?? { amountCents: 0, count: 0 };
      row.amountCents += netCents(
        entry.amountCents,
        reversedByPayment.get(entry.paymentId) ?? 0,
      );
      row.count += 1;
      byMethod.set(entry.method, row);
    }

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
      balanceCents: [...byMethod.values()].reduce(
        (total, row) => total + row.amountCents,
        0,
      ),
      heldCount: held.length,
      byMethod: [...byMethod.entries()].map(([method, row]) => ({
        method,
        amountCents: row.amountCents,
        count: row.count,
      })),
      entries: entries.map((entry) => ({
        id: entry.id,
        paymentId: entry.paymentId,
        method: entry.method,
        // `amountCents` é histórico: o valor que entrou, imutável. O que ainda
        // vale como dinheiro na carteira é `netAmountCents`.
        amountCents: entry.amountCents,
        reversedCents: reversedByPayment.get(entry.paymentId) ?? 0,
        netAmountCents: netCents(
          entry.amountCents,
          reversedByPayment.get(entry.paymentId) ?? 0,
        ),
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
   *
   * A varredura REIVINDICA. Ela não lê a lista de `HELD` para depois escrever
   * por id: um `UPDATE ... WHERE status = 'HELD' ... RETURNING` conquista as
   * linhas e devolve exatamente as que venceu. Quem chegou atrás não leva nada
   * — e, principalmente, não repinta o destino de uma entrada que já pertence a
   * outra gaveta. Sem isso, uma varredura pendurada na virada de turno carimba
   * a entrada no caixa que fechou enquanto o dinheiro ficou no que abriu, e as
   * DUAS varreduras reportam o valor inteiro.
   *
   * E a gaveta tem de estar aberta na hora da ESCRITA, não na hora da leitura:
   * a checagem de fora da transação decidia com um estado que o fechamento
   * podia invalidar no caminho. O fechamento calcula a conferência sob a trava
   * da linha do caixa acreditando que "todo recebimento segura uma trava
   * SHARE" — a carteira era o único recebimento que não segurava nenhuma.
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
      const now = new Date();
      // PRIMEIRA instrução da transação, antes de qualquer escrita: a mesma
      // trava SHARE que o pagamento normal toma. Fechar o caixa pede trava de
      // UPDATE, então ou o fechamento espera esta varredura terminar, ou esta
      // varredura acorda depois dele e não encontra mais o caixa aberto.
      const openRegister = await lockOpenCashRegisterForPayment(
        tx,
        user.tenantId,
        branchId,
      );
      if (!openRegister || openRegister.id !== cashRegisterId) {
        throw new BadRequestException(
          'Este caixa foi fechado enquanto a carteira era levada para ele. Recarregue e escolha o caixa aberto.',
        );
      }
      // Lista vazia continua significando "leve tudo o que está na carteira".
      const scope =
        entryIds.length > 0
          ? Prisma.sql`AND "id" IN (${Prisma.join(entryIds)})`
          : Prisma.empty;
      const claimed = await tx.$queryRaw<ClaimedEntry[]>(Prisma.sql`
        UPDATE "CashWalletEntry"
           SET "status" = 'SETTLED'::"CashWalletEntryStatus",
               "settledCashRegisterId" = ${cashRegisterId},
               "settledAt" = ${now},
               "settledBy" = ${user.sub},
               "updatedAt" = ${now}
         WHERE "tenantId" = ${user.tenantId}
           AND "branchId" = ${branchId}
           AND "status" = 'HELD'::"CashWalletEntryStatus"
           ${scope}
        RETURNING "id", "paymentId", "amountCents"
      `);
      if (claimed.length === 0) {
        return { count: 0, amountCents: 0, grossCents: 0, reversedCents: 0 };
      }

      const paymentIds = claimed.map((entry) => entry.paymentId);
      // UM PAGAMENTO, UM DESTINO — e destino não é só "outra gaveta". O próprio
      // `hold` acima declara quatro: vinculado a um caixa, conferido fora do
      // caixa, ignorado com justificativa, guardado na carteira. Os dois do
      // meio deixam `cashRegisterId` NULO, então uma reivindicação que só
      // olhasse essa coluna varreria para a gaveta um dinheiro que já tinha
      // sido assinado como conferido em outro lugar — sem corrida nenhuma, com
      // auditoria dos dois lados, contando o MESMO dinheiro duas vezes no
      // fechamento.
      const linked = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        UPDATE "ExternalPaymentRecord"
           SET "cashRegisterId" = ${cashRegisterId}
         WHERE "tenantId" = ${user.tenantId}
           AND "branchId" = ${branchId}
           AND "cashRegisterId" IS NULL
           AND "reviewedOutsideCashAt" IS NULL
           AND "ignoredAt" IS NULL
           AND "id" IN (${Prisma.join(paymentIds)})
        RETURNING "id"
      `);

      // O vínculo do pagamento é a segunda metade do mesmo ato. Se ele não veio
      // junto, este dinheiro já tem outro destino: abortar devolve a entrada
      // para a carteira INTEIRA, em vez de deixá-la carimbada aqui e conferida
      // lá.
      if (linked.length !== claimed.length) {
        const wonIds = new Set(linked.map((row) => row.id));
        const lost = paymentIds.filter((id) => !wonIds.has(id));
        const rows = await tx.externalPaymentRecord.findMany({
          where: { id: { in: lost }, tenantId: user.tenantId, branchId },
          select: {
            id: true,
            cashRegisterId: true,
            reviewedOutsideCashAt: true,
            ignoredAt: true,
          },
        });
        // A comparação é feita aqui, e não no `where`, porque "outro caixa"
        // envolve NULL: um filtro `NOT` sobre coluna anulável responde
        // "desconhecido" justamente para as linhas que interessam.
        const takenElsewhere = rows.filter(
          (row) =>
            (row.cashRegisterId !== null &&
              row.cashRegisterId !== cashRegisterId) ||
            row.reviewedOutsideCashAt !== null ||
            row.ignoredAt !== null,
        );
        if (takenElsewhere.length > 0) {
          throw new ConflictException(
            'Um destes pagamentos já tem outro destino (outro caixa, conferido fora do caixa ou ignorado). Recarregue a carteira.',
          );
        }
      }

      const reversedByPayment = await this.reversedByPayment(
        tx,
        user.tenantId,
        branchId,
        paymentIds,
      );
      const grossCents = claimed.reduce(
        (total, entry) => total + entry.amountCents,
        0,
      );
      const amountCents = claimed.reduce(
        (total, entry) =>
          total +
          netCents(
            entry.amountCents,
            reversedByPayment.get(entry.paymentId) ?? 0,
          ),
        0,
      );

      return {
        count: claimed.length,
        amountCents,
        grossCents,
        reversedCents: grossCents - amountCents,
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
          grossCents: settled.grossCents,
          reversedCents: settled.reversedCents,
        },
      });
      this.emit(user.tenantId, branchId, { cashRegisterId });
    }

    return { count: settled.count, amountCents: settled.amountCents };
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

    // Mesma reivindicação da varredura: o que vale é a linha conquistada, não a
    // linha lida. Reportar o valor da leitura registraria no livro uma retirada
    // que a varredura concorrente levou para a gaveta.
    const now = new Date();
    const withdrawn = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.$queryRaw<ClaimedEntry[]>(Prisma.sql`
        UPDATE "CashWalletEntry"
           SET "status" = 'WITHDRAWN'::"CashWalletEntryStatus",
               "withdrawnAt" = ${now},
               "withdrawnBy" = ${user.sub},
               "withdrawNote" = ${reason},
               "updatedAt" = ${now}
         WHERE "tenantId" = ${user.tenantId}
           AND "branchId" = ${branchId}
           AND "status" = 'HELD'::"CashWalletEntryStatus"
           AND "id" IN (${Prisma.join(entryIds)})
        RETURNING "id", "paymentId", "amountCents"
      `);
      if (claimed.length === 0) return { claimed, amountCents: 0 };

      const reversedByPayment = await this.reversedByPayment(
        tx,
        user.tenantId,
        branchId,
        claimed.map((entry) => entry.paymentId),
      );
      return {
        claimed,
        amountCents: claimed.reduce(
          (total, entry) =>
            total +
            netCents(
              entry.amountCents,
              reversedByPayment.get(entry.paymentId) ?? 0,
            ),
          0,
        ),
      };
    });

    if (withdrawn.claimed.length === 0) {
      throw new BadRequestException(
        'Nenhuma destas entradas está na carteira. Recarregue a lista.',
      );
    }

    await this.auditLogService.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'cash_wallet.withdrawn',
      entity: 'CashWalletEntry',
      metadata: {
        entryIds: withdrawn.claimed.map((entry) => entry.id),
        withdrawnCount: withdrawn.claimed.length,
        amountCents: withdrawn.amountCents,
        reason,
      },
    });
    this.emit(user.tenantId, branchId);

    return {
      withdrawn: withdrawn.claimed.length,
      amountCents: withdrawn.amountCents,
    };
  }

  /**
   * TRAVA A ENTRADA ENQUANTO UMA COMPENSAÇÃO É LANÇADA.
   *
   * Chamado de dentro da transação do estorno (`BillsService.reversePayment`).
   * O saldo da carteira é derivado das compensações do pagamento, e derivação
   * sem trava tem uma janela: a varredura lê a entrada ainda cheia, o estorno
   * confirma um instante depois, e a gaveta recebe — com auditoria e tudo — um
   * dinheiro que já voltou ao cliente. Com a trava, quem chegar por último
   * enxerga o razão completo.
   *
   * É uma trava de LINHA, e só existe entrada de carteira para pagamento que
   * ficou sem caixa: no caminho normal ela não encontra nada e não custa nada.
   */
  async lockEntryForCompensation(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    paymentId: string,
  ) {
    await tx.$queryRaw(Prisma.sql`
      SELECT "id"
      FROM "CashWalletEntry"
      WHERE "tenantId" = ${tenantId}
        AND "branchId" = ${branchId}
        AND "paymentId" = ${paymentId}
      FOR UPDATE
    `);
  }

  /**
   * Quanto já foi devolvido ao cliente, por pagamento. O razão de estornos é
   * append-only: a carteira lê essa soma, nunca corrige a entrada original.
   */
  private async reversedByPayment(
    client: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    paymentIds: string[],
  ) {
    const unique = [...new Set(paymentIds)];
    if (unique.length === 0) return new Map<string, number>();

    const rows = await client.paymentReversal.groupBy({
      by: ['paymentId'],
      where: { tenantId, branchId, paymentId: { in: unique } },
      _sum: { amountCents: true },
    });
    return new Map(
      rows.map((row) => [row.paymentId, row._sum.amountCents ?? 0]),
    );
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
