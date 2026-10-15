/**
 * O CARTAO NA MAQUININHA NAO INTEGRADA, PROVADO PELA CONTA DO MERCADO PAGO.
 *
 * O fluxo, do lado de quem esta no caixa (decisao do dono de 15/10/2026: a
 * maquininha e a Point Mini NFC 2, que nenhum sistema comanda):
 *   1. cobra na Mini pelo app do Mercado Pago, como sempre;
 *   2. toca "Debito" ou "Credito" no MaWall com o valor;
 *   3. a tela pergunta os candidatos (`listCandidates`): pagamentos aprovados de
 *      cartao, do MESMO valor, na conta da filial, desde que a tela armou a
 *      busca (`since`, nunca antes de 30 min); "Cobrou outro valor?" pede
 *      qualquer valor (`anyAmount`) e cada candidato diz se cabe no que falta;
 *   4. um toque no candidato registra o pagamento E guarda o comprovante, numa
 *      transacao so (`registerLinkedWithin`).
 * Sem candidato, o caixa registra como hoje, sem vinculo. Nada aqui cobra
 * ninguem: o dinheiro ja entrou na Mini; o MaWall so le e anota.
 *
 * DUAS METADES, pelo mesmo motivo do Pix e da Point integrada: a releitura no
 * Mercado Pago (`prepareLink`) e rede e NAO pode acontecer com transacao aberta;
 * o registro e o comprovante vao para o kernel transacional junto com o recibo
 * de idempotencia. Comentario sem acento de proposito (catraca de i18n).
 */

import {
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { BillStatus, PaymentMethod, Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { effectiveActorId } from '../auth/effective-actor';
import { AuditLogService } from '../audit/audit.service';
import { BillsService } from '../bills/bills.service';
import { PrismaService } from '../database/prisma.service';
import type { TransactionalIdempotencyCommandContext } from '../domain-events/idempotency.service';
import {
  CardMachineProviderUnavailableError,
  type CardMachineCardType,
  type CardMachinePayment,
} from './mercadopago-card-machine.client';
import { MercadoPagoCardMachineRegistry } from './mercadopago-card-machine.registry';
import { MERCADOPAGO_PROVIDER } from './mercadopago-provider.registry';
import {
  LIVE_PAYMENT_CHARGE_STATUSES,
  reservedPaymentCentsWithin,
} from './payment-target-reservations';

/**
 * A janela da busca: o cliente acabou de passar o cartao na Mini. E tambem o
 * piso do `since`: a tela que pede antes disso ganha estes 30 min ("Ja cobrei").
 */
export const CARD_MACHINE_CANDIDATE_WINDOW_MINUTES = 30;
/** Tolerancia de relogio entre o MaWall e o provedor. */
const CLOCK_SKEW_MS = 2 * 60_000;
/**
 * O minuto que a tela ja tira do `armedAt` ao mandar o `since`. Com o relogio
 * da tela certo, `since <= agora - 60 s` sempre (a tela armou antes de agora).
 */
const SINCE_MARGIN_MS = 60_000;
/**
 * Ate quando um pagamento ainda pode ser vinculado. Passou disso, o caixa
 * registra sem vinculo: um comprovante de ontem provando a conta de hoje e
 * exatamente o erro que o vinculo existe para impedir.
 */
export const CARD_MACHINE_LINK_MAX_AGE_HOURS = 12;
/** Quantos candidatos a tela mostra. Mais do que isso e ruido no balcao. */
const MAX_CANDIDATES = 5;

export type CardMachineCandidate = {
  providerPaymentId: string;
  approvedAt: string;
  /** O valor do proprio pagamento: e o que o vinculo registra. */
  amountCents: number;
  /**
   * Cabe no que falta? Menor ou igual ao valor que a tela pediu, ao que a
   * conta ainda deve no banco agora e ao que nenhuma cobranca viva reserva.
   * Menor e pagamento parcial ("faltam R$ 9,00"), e so cabe se a filial
   * aceita parcial; maior e o cracha "acima da conta", que a tela nao deixa
   * usar. Com cobranca viva na conta inteira (Smart, Pix), nada cabe: o
   * registro recusaria o toque (especificacao v1, secao 1.4).
   */
  fitsRemaining: boolean;
  cardType: CardMachineCardType;
  cardBrand: string | null;
  cardLast4: string | null;
  installments: number | null;
};

/**
 * A pergunta da tela. `amountCents` e o que falta no alvo (conta ou parte);
 * `since` e o comeco da busca (a hora em que a tela armou, menos 60 s);
 * `anyAmount` larga o valor: cada candidato volta com o proprio valor.
 */
export type CardMachineCandidatesQuery = {
  amountCents: number;
  since?: Date | string;
  anyAmount?: boolean;
};

export type CardMachineLinkInput = {
  providerPaymentId: string;
  amountCents: number;
  billSplitId?: string;
  walletReason?: string;
};

/** O pagamento conferido, pronto para o comprovante. */
export type CardMachineLinkSnapshot = CardMachinePayment & {
  accountRef: string;
  liveMode: boolean;
  amountCents: number;
  approvedAt: string;
  cardType: CardMachineCardType;
};

export type PreparedCardMachineLink =
  { ok: true; snapshot: CardMachineLinkSnapshot } | { ok: false; error: Error };

/** Debito e pre-pago entram no caixa como debito; credito como credito. */
export function paymentMethodForCard(
  cardType: CardMachineCardType,
): PaymentMethod {
  return cardType === 'credit'
    ? PaymentMethod.CREDIT_MACHINE
    : PaymentMethod.DEBIT_MACHINE;
}

/**
 * O comeco da busca. O `since` (armedAt - 60 s) vale como veio: e ele que deixa
 * de fora o cartao de mesmo valor da mesa anterior. So duas bordas:
 *   - piso agora - 30 min: mais longe que isso e um comprovante de outra mesa;
 *   - teto agora - 60 s: um `since` depois disso e relogio de tela adiantado (a
 *     tela nao pode ter armado no futuro), e o servidor o trata como se ela
 *     tivesse armado agora, para nao esconder o cartao que acabou de passar.
 * Com o relogio da tela certo o teto nunca morde. Ilegivel ou ausente: os 30
 * min de sempre ("Ja cobrei").
 */
export function cardMachineSearchBegin(
  since: Date | string | undefined,
  now: Date,
): Date {
  const floor = now.getTime() - CARD_MACHINE_CANDIDATE_WINDOW_MINUTES * 60_000;
  const asked = since === undefined ? Number.NaN : new Date(since).getTime();
  if (!Number.isFinite(asked)) return new Date(floor);
  return new Date(
    Math.min(Math.max(asked, floor), now.getTime() - SINCE_MARGIN_MS),
  );
}

function conflict(code: string, message: string) {
  return new ConflictException({ code, message });
}

function unavailable(reason: string) {
  return new ServiceUnavailableException({
    code: 'CARD_MACHINE_PROVIDER_UNAVAILABLE',
    reason,
    message:
      'O Mercado Pago nao respondeu agora. Tente de novo ou registre sem vinculo.',
  });
}

/**
 * O MESMO crivo para a lista e para o vinculo: o que aparece como candidato e
 * exatamente o que o vinculo aceitaria, e vice-versa. Devolve o motivo da
 * recusa, ou `null` quando o pagamento serve. `amountCents: null` e "qualquer
 * valor" (a busca larga e a caixa de entrada): o pagamento ainda precisa de um
 * valor legivel, porque e ele que o vinculo vai registrar.
 */
export function cardMachineRejection(
  payment: CardMachinePayment,
  expected: {
    accountRef: string;
    liveMode: boolean;
    amountCents: number | null;
    now: Date;
    maxAgeMs: number;
  },
): { code: string; message: string } | null {
  if (payment.accountRef !== expected.accountRef) {
    return {
      code: 'CARD_MACHINE_PAYMENT_OTHER_ACCOUNT',
      message: 'Este pagamento e de outra conta do Mercado Pago.',
    };
  }
  if (payment.liveMode !== expected.liveMode || payment.currency !== 'BRL') {
    return {
      code: 'CARD_MACHINE_PAYMENT_OTHER_ACCOUNT',
      message: 'Este pagamento nao e da conta de producao da filial.',
    };
  }
  if (payment.status !== 'approved' || payment.statusDetail !== 'accredited') {
    return {
      code: 'CARD_MACHINE_PAYMENT_NOT_APPROVED',
      message: 'Este pagamento nao esta aprovado no Mercado Pago.',
    };
  }
  if (!payment.cardType) {
    return {
      code: 'CARD_MACHINE_PAYMENT_NOT_CARD',
      message: 'Este pagamento nao e de cartao.',
    };
  }
  if (
    expected.amountCents === null
      ? payment.amountCents === null || payment.amountCents < 1
      : payment.amountCents !== expected.amountCents
  ) {
    return {
      code: 'CARD_MACHINE_PAYMENT_AMOUNT_MISMATCH',
      message: 'O valor deste pagamento e diferente do valor a registrar.',
    };
  }
  const approvedAt = payment.approvedAt
    ? new Date(payment.approvedAt).getTime()
    : Number.NaN;
  if (
    !Number.isFinite(approvedAt) ||
    approvedAt > expected.now.getTime() + CLOCK_SKEW_MS ||
    expected.now.getTime() - approvedAt > expected.maxAgeMs
  ) {
    return {
      code: 'CARD_MACHINE_PAYMENT_TOO_OLD',
      message:
        'Pagamento fora da janela do vinculo: registre o cartao sem vinculo.',
    };
  }
  return null;
}

@Injectable()
export class CardMachinePaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: MercadoPagoCardMachineRegistry,
    private readonly bills: BillsService,
    private readonly audit: AuditLogService,
  ) {}

  /** A tela mostra a busca? So se ha conta do Mercado Pago ativa na filial. */
  async availability(user: JwtPayload): Promise<{ available: boolean }> {
    const branchId = requireBranch(user);
    return {
      available: await this.registry.availableFor({
        tenantId: user.tenantId,
        branchId,
      }),
    };
  }

  /**
   * Os candidatos para um valor. Lista vazia e "nao achei agora", e a tela
   * deixa o caixa registrar sem vinculo; provedor fora do ar e 503 com nome.
   *
   * So entra o que foi aprovado DEPOIS do comeco da busca: com `since`, o
   * cartao de R$ 54,00 da mesa anterior nao vira candidato da mesa de agora.
   */
  async listCandidates(
    user: JwtPayload,
    billId: string,
    input: CardMachineCandidatesQuery,
    now: Date = new Date(),
  ): Promise<{ candidates: CardMachineCandidate[] }> {
    const branchId = requireBranch(user);
    const bill = await this.requireBill(user.tenantId, branchId, billId);
    const client = await this.clientFor(user.tenantId, branchId);
    const begin = cardMachineSearchBegin(input.since, now);
    let payments: CardMachinePayment[];
    try {
      payments = await client.searchApproved({
        begin,
        end: new Date(now.getTime() + CLOCK_SKEW_MS),
      });
    } catch (error) {
      throw translateProviderError(error);
    }
    const expected = {
      accountRef: client.accountRef,
      liveMode: client.liveMode,
      amountCents: input.anyAmount === true ? null : input.amountCents,
      now,
      maxAgeMs: now.getTime() - begin.getTime(),
    };
    // O "cabe" mede as mesmas regras do registro (`registerPaymentWithinCommand`)
    // com o banco de agora, para uma tela parada nao chamar de "cabe" o que o
    // toque vai ver recusado: conta que nao recebe (aberta, fechada,
    // cancelada) nao tem saldo; cobranca viva no proprio alvo (Smart, Pix)
    // recusa todo vinculo; o alvo e o que a tela pediu, nunca mais do que a
    // conta deve; o teto ainda desconta o que as cobrancas vivas das outras
    // partes reservam; e, sem parcial na filial, so o valor exato do alvo
    // cabe. A parte da divisao o registro ainda confere no toque: a pergunta
    // nao a carrega.
    const targetCents = Math.min(input.amountCents, bill.remainingCents);
    const ceilingCents = Math.min(
      targetCents,
      bill.remainingCents - bill.reservedCents,
    );
    const fits = (amountCents: number) =>
      !bill.liveChargeOnTarget &&
      amountCents <= ceilingCents &&
      (bill.allowPartialPayments || amountCents === targetCents);
    const usable = payments.filter(
      (payment) =>
        cardMachineRejection(payment, expected) === null &&
        // Pagamento com referencia nossa ou de outro sistema nao e da Mini:
        // a cobranca feita pelo app da maquininha nasce sem referencia.
        !payment.externalReference,
    );
    const taken = await this.alreadyTaken(
      user.tenantId,
      usable.map((payment) => payment.providerPaymentId),
    );
    const candidates = usable
      .filter((payment) => !taken.has(payment.providerPaymentId))
      .sort((a, b) => (b.approvedAt ?? '').localeCompare(a.approvedAt ?? ''))
      .slice(0, MAX_CANDIDATES)
      .map((payment) => ({
        providerPaymentId: payment.providerPaymentId,
        approvedAt: payment.approvedAt as string,
        amountCents: payment.amountCents as number,
        fitsRemaining: fits(payment.amountCents as number),
        cardType: payment.cardType as CardMachineCardType,
        cardBrand: payment.cardBrand,
        cardLast4: payment.cardLast4,
        installments: payment.installments,
      }));
    return { candidates };
  }

  /**
   * FASE 0, fora de qualquer transacao: relê o pagamento no Mercado Pago e
   * confere tudo. NUNCA lanca: o erro volta embrulhado e o controller o lanca
   * so na precondicao do kernel, que um replay ja concluido pula — o recibo de
   * um vinculo feito nao pode depender de o provedor estar no ar depois.
   */
  async prepareLink(
    user: JwtPayload,
    input: CardMachineLinkInput,
    now: Date = new Date(),
  ): Promise<PreparedCardMachineLink> {
    try {
      const branchId = requireBranch(user);
      const client = await this.clientFor(user.tenantId, branchId);
      let payment: CardMachinePayment | null;
      try {
        payment = await client.consult(input.providerPaymentId);
      } catch (error) {
        throw translateProviderError(error);
      }
      if (!payment || payment.providerPaymentId !== input.providerPaymentId) {
        throw conflict(
          'CARD_MACHINE_PAYMENT_NOT_FOUND',
          'Pagamento nao encontrado na conta do Mercado Pago da filial.',
        );
      }
      // Pagamento de cobranca integrada (a Smart, o Pix, o cartao online) nunca
      // vira cartao da Mini: a cobranca orfa da Smart cujo dinheiro chegou e
      // caso da fila de atencao, que liquida a PROPRIA cobranca. Vinculada
      // aqui, a mesma venda entraria duas vezes no razao. A lista ja esconde
      // todo pagamento com referencia; isto fecha o id digitado.
      if (
        payment.externalReference &&
        (await this.isIntegratedCharge(
          user.tenantId,
          payment.externalReference,
        ))
      ) {
        throw conflict(
          'CARD_MACHINE_PAYMENT_INTEGRATED_CHARGE',
          'Este pagamento e de cobranca integrada. O gerente resolve na fila de atencao.',
        );
      }
      const rejection = cardMachineRejection(payment, {
        accountRef: client.accountRef,
        liveMode: client.liveMode,
        amountCents: input.amountCents,
        now,
        maxAgeMs: CARD_MACHINE_LINK_MAX_AGE_HOURS * 3_600_000,
      });
      if (rejection) throw conflict(rejection.code, rejection.message);
      const taken = await this.alreadyTaken(user.tenantId, [
        payment.providerPaymentId,
      ]);
      if (taken.has(payment.providerPaymentId)) {
        throw conflict(
          'CARD_MACHINE_PAYMENT_ALREADY_LINKED',
          'Este pagamento ja esta vinculado ou e uma cobranca do proprio MaWall.',
        );
      }
      return {
        ok: true,
        snapshot: {
          ...payment,
          accountRef: client.accountRef,
          liveMode: client.liveMode,
          amountCents: input.amountCents,
          approvedAt: payment.approvedAt as string,
          cardType: payment.cardType as CardMachineCardType,
        },
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error : new Error(String(error)),
      };
    }
  }

  /**
   * FASE 1, dentro do kernel: o registro de sempre (todas as regras do
   * recebimento manual valem: conta aberta, parte, caixa ou carteira, saldo) e
   * o comprovante, na mesma transacao. Se o mesmo pagamento for vinculado por
   * duas pessoas ao mesmo tempo, a unicidade do banco derruba a segunda
   * inteira, registro incluido.
   */
  async registerLinkedWithin(
    command: TransactionalIdempotencyCommandContext,
    user: JwtPayload,
    billId: string,
    input: CardMachineLinkInput,
    snapshot: CardMachineLinkSnapshot,
    idempotencyKey: unknown,
  ) {
    const branchId = requireBranch(user);
    const bill = await this.bills.registerPaymentWithinCommand(
      user,
      billId,
      {
        method: paymentMethodForCard(snapshot.cardType),
        amountCents: input.amountCents,
        ...(input.billSplitId ? { billSplitId: input.billSplitId } : {}),
        ...(input.walletReason ? { walletReason: input.walletReason } : {}),
      },
      command.id,
      idempotencyKey,
      command.journalScope,
    );
    const payment = await command.tx.externalPaymentRecord.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        idempotencyKeyId: command.id,
      },
      select: { id: true },
    });
    if (!payment) {
      throw conflict(
        'CARD_MACHINE_PAYMENT_NOT_RECORDED',
        'O pagamento nao foi registrado. Tente de novo.',
      );
    }
    const actorId = effectiveActorId(user);
    let receiptId: string;
    try {
      const receipt = await command.tx.cardMachineReceipt.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          paymentId: payment.id,
          provider: MERCADOPAGO_PROVIDER,
          providerPaymentId: snapshot.providerPaymentId,
          accountRef: snapshot.accountRef,
          liveMode: snapshot.liveMode,
          cardType: snapshot.cardType,
          cardBrand: snapshot.cardBrand,
          cardLast4: snapshot.cardLast4,
          installments: snapshot.installments,
          authorizationCode: snapshot.authorizationCode,
          acquirerReference: snapshot.acquirerReference,
          amountCents: input.amountCents,
          feeCents: snapshot.feeCents,
          netCents: snapshot.netCents,
          settlementDate: snapshot.settlementDate
            ? new Date(snapshot.settlementDate)
            : null,
          approvedAt: new Date(snapshot.approvedAt),
          linkedBy: actorId,
        },
        select: { id: true },
      });
      receiptId = receipt.id;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw conflict(
          'CARD_MACHINE_PAYMENT_ALREADY_LINKED',
          'Este pagamento ja esta vinculado ou e uma cobranca do proprio MaWall.',
        );
      }
      throw error;
    }
    await this.audit.createWithin(command.tx, {
      tenantId: user.tenantId,
      branchId,
      userId: actorId,
      action: 'payment.card_machine.linked',
      entity: 'CardMachineReceipt',
      entityId: receiptId,
      after: {
        billId,
        paymentId: payment.id,
        provider: MERCADOPAGO_PROVIDER,
        providerPaymentId: snapshot.providerPaymentId,
        cardType: snapshot.cardType,
        cardBrand: snapshot.cardBrand,
        cardLast4: snapshot.cardLast4,
        amountCents: input.amountCents,
      },
    });
    return bill;
  }

  private async clientFor(tenantId: string, branchId: string) {
    try {
      return await this.registry.for({ tenantId, branchId });
    } catch (error) {
      throw translateProviderError(error);
    }
  }

  /**
   * A conta da filial e o que o "cabe" precisa saber dela: quanto ainda deve
   * (zero se ela nao recebe pagamento), quanto as cobrancas vivas reservam, se
   * uma delas e da conta inteira e se a filial aceita parcial. Leitura sem
   * trava: e uma dica para a tela; quem decide e o registro, com a conta presa.
   */
  private async requireBill(
    tenantId: string,
    branchId: string,
    billId: string,
  ): Promise<{
    remainingCents: number;
    reservedCents: number;
    allowPartialPayments: boolean;
    /** Ha cobranca viva no alvo da pergunta (a conta inteira)? */
    liveChargeOnTarget: boolean;
  }> {
    const bill = await this.prisma.bill.findFirst({
      where: { tenantId, branchId, id: billId },
      select: {
        id: true,
        status: true,
        closedAt: true,
        totalCents: true,
        paidCents: true,
      },
    });
    if (!bill) throw new NotFoundException('Conta nao encontrada.');
    const [reservedCents, settings, liveCharge] = await Promise.all([
      reservedPaymentCentsWithin(this.prisma, {
        tenantId,
        branchId,
        billId: bill.id,
      }),
      this.prisma.branchSettings.findFirst({
        where: { tenantId, branchId },
        select: { allowPartialPayments: true },
      }),
      // A mesma busca da guarda do registro (`registerPaymentInternal`): com
      // cobranca viva no alvo, todo registro que nao e o dela e recusado
      // (PIX_CHARGE_ACTIVE), inclusive o vinculo da Mini. A pergunta nao
      // carrega a parte, entao o alvo e a conta inteira (`billSplitId` nulo).
      this.prisma.paymentCharge.findFirst({
        where: {
          tenantId,
          branchId,
          billId: bill.id,
          billSplitId: null,
          status: { in: LIVE_PAYMENT_CHARGE_STATUSES },
        },
        select: { id: true },
      }),
    ]);
    // So conta pedida (PAYMENT_REQUESTED) ou paga em parte recebe pagamento:
    // o registro recusa aberta ("Solicite a conta"), cancelada e fechada. Fora
    // disso nada cabe, por mais que o saldo diga que falta.
    const acceptsPayment =
      !bill.closedAt &&
      (bill.status === BillStatus.PAYMENT_REQUESTED ||
        bill.status === BillStatus.PARTIALLY_PAID);
    return {
      remainingCents: acceptsPayment
        ? Math.max(0, bill.totalCents - bill.paidCents)
        : 0,
      reservedCents,
      liveChargeOnTarget: liveCharge !== null,
      // Sem linha de configuracao, vale o padrao do banco (parcial ligado),
      // o mesmo que `ensureBranchSettings` gravaria no registro.
      allowPartialPayments: settings?.allowPartialPayments ?? true,
    };
  }

  /**
   * O `external_reference` e o id de uma cobranca deste tenant? E o que todo
   * trilho integrado grava (`external_reference = charge.id`).
   */
  private async isIntegratedCharge(
    tenantId: string,
    externalReference: string,
  ): Promise<boolean> {
    const charge = await this.prisma.paymentCharge.findFirst({
      where: { tenantId, id: externalReference },
      select: { id: true },
    });
    return charge !== null;
  }

  /**
   * Ja vinculado a outra conta, ou e cobranca do proprio MaWall (Pix e cartao
   * online aparecem na mesma busca do Mercado Pago).
   */
  private async alreadyTaken(
    tenantId: string,
    providerPaymentIds: string[],
  ): Promise<Set<string>> {
    if (providerPaymentIds.length === 0) return new Set();
    const [receipts, charges] = await Promise.all([
      this.prisma.cardMachineReceipt.findMany({
        where: {
          tenantId,
          provider: MERCADOPAGO_PROVIDER,
          providerPaymentId: { in: providerPaymentIds },
        },
        select: { providerPaymentId: true },
      }),
      this.prisma.paymentCharge.findMany({
        where: { tenantId, providerChargeId: { in: providerPaymentIds } },
        select: { providerChargeId: true },
      }),
    ]);
    return new Set([
      ...receipts.map((receipt) => receipt.providerPaymentId),
      ...charges
        .map((charge) => charge.providerChargeId)
        .filter((id): id is string => id !== null),
    ]);
  }
}

function requireBranch(user: JwtPayload): string {
  if (!user.branchId) {
    throw new ConflictException({
      code: 'ACTIVE_BRANCH_REQUIRED',
      message: 'Usuario sem filial ativa.',
    });
  }
  return user.branchId;
}

function translateProviderError(error: unknown): Error {
  if (error instanceof CardMachineProviderUnavailableError) {
    if (error.reason === 'NO_ACCOUNT_LINKED') {
      return conflict(
        'CARD_MACHINE_NO_ACCOUNT',
        'Vincule a conta do Mercado Pago da filial para achar o pagamento.',
      );
    }
    return unavailable(error.reason);
  }
  if (
    error instanceof ConflictException ||
    error instanceof NotFoundException ||
    error instanceof ServiceUnavailableException
  ) {
    return error;
  }
  return unavailable('PROVIDER_ERROR');
}
