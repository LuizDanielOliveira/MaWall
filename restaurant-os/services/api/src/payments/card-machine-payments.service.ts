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
 *
 * A CAIXA DE ENTRADA (PK-30, especificacao-v2 secao 4): o garcom com a Mini
 * nao abre o MaWall. O job `card-machine-inbox.sync` le a conta da filial e
 * grava cada pagamento aprovado como item (`CardMachineInboxService`); a tela
 * le a caixa (`listInbox`, so banco, e poe a passada na fila sem esperar) e
 * vincula com um toque pelo MESMO `registerLinkedWithin`, que baixa o item na
 * mesma transacao do comprovante. "Anexar comprovante" a um registro manual
 * que ja existia e `attachReceiptWithin`; "Nao e de conta", "Desfazer" e
 * "Nao vincular" sao CAS sobre o status do item.
 */

import {
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { BillStatus, PaymentMethod, Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { effectiveActorId } from '../auth/effective-actor';
import { AuditLogService } from '../audit/audit.service';
import { BackgroundJobsService } from '../background-jobs/background-jobs.service';
import { BackgroundJobName } from '../background-jobs/background-jobs.types';
import { BillsService } from '../bills/bills.service';
import { allowsDeferredCardMachineIntegration } from '../config/release-capabilities';
import { PrismaService } from '../database/prisma.service';
import { lockBillForUpdate } from '../database/transaction-locks';
import type { TransactionalIdempotencyCommandContext } from '../domain-events/idempotency.service';
import { RealtimeService } from '../realtime/realtime.service';
import {
  CARD_MACHINE_INBOX_SYNC_MIN_INTERVAL_MS,
  CardMachineInboxService,
  type CardMachineInboxAviso,
  inicioDoDiaLocal,
  type CardMachineInboxScope,
  type CardMachineInboxSyncResult,
  type CardMachineInboxView,
} from './card-machine-inbox.service';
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

/** Os motivos de "Nao e de conta" (D-30), na ordem da folha da tela. */
export const CARD_MACHINE_DISMISS_REASONS = [
  'NOT_A_BILL',
  'TIP',
  'OTHER_BRANCH',
  'TEST',
  'OVER_BILL',
  'OTHER',
] as const;
export type CardMachineDismissReason =
  (typeof CARD_MACHINE_DISMISS_REASONS)[number];

export type CardMachineAttachInput = { billId: string; paymentId: string };

/** O anexo conferido, pronto para o comprovante (fase 0 do anexo). */
export type PreparedCardMachineAttach =
  | { ok: true; itemId: string; snapshot: CardMachineLinkSnapshot }
  | { ok: false; error: Error };

/** O item da caixa como as rotas de escrita devolvem. */
export type CardMachineInboxItemOutcome = {
  itemId: string;
  status: string;
  dismissReason: string | null;
  dismissedAt: string | null;
  autoLinkHeld: boolean;
};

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
  /** A caixa de entrada: mesmo banco, mesmo registry, o MESMO crivo. */
  readonly inbox: CardMachineInboxService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: MercadoPagoCardMachineRegistry,
    private readonly bills: BillsService,
    private readonly audit: AuditLogService,
    /**
     * NOVOS E POR ULTIMO, `@Optional()`: as provas montam este servico por
     * posicao. O `ModuleRef` alcanca o produtor de jobs sem importar o modulo
     * dele (`BackgroundJobsModule` ja importa `PaymentsModule`; o inverso
     * fecharia um ciclo). Sem ele, o GET da caixa so le o banco.
     */
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly realtime?: RealtimeService,
    @Optional() private readonly config?: ConfigService,
  ) {
    this.inbox = new CardMachineInboxService(
      prisma,
      registry,
      cardMachineRejection,
      () => this.realtime,
    );
  }

  /** A tela mostra a busca? So se ha conta do Mercado Pago ativa na filial. */
  async availability(user: JwtPayload): Promise<{ available: boolean }> {
    const branchId = requireBranch(user);
    if (!this.integrationAvailable()) return { available: false };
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
    this.requireIntegration();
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
      this.requireIntegration();
      const branchId = requireBranch(user);
      const client = await this.clientFor(user.tenantId, branchId);
      let payment: CardMachinePayment | null;
      try {
        payment = await client.consult(input.providerPaymentId);
      } catch (error) {
        throw translateProviderError(error);
      }
      if (!payment || payment.providerPaymentId !== input.providerPaymentId) {
        await this.inboxItemGone(
          user,
          input.providerPaymentId,
          'NOT_FOUND',
          now,
        );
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
      if (rejection) {
        // A releitura diz que o dinheiro nao esta mais la (estornado, em
        // disputa): o item da caixa de entrada sai com a frase da S203, e nada
        // e registrado.
        if (rejection.code === 'CARD_MACHINE_PAYMENT_NOT_APPROVED') {
          await this.inboxItemGone(
            user,
            input.providerPaymentId,
            'NOT_APPROVED',
            now,
          );
        }
        throw conflict(rejection.code, rejection.message);
      }
      const taken = await this.alreadyTaken(user.tenantId, [
        payment.providerPaymentId,
      ]);
      if (taken.has(payment.providerPaymentId)) {
        throw await this.alreadyLinkedConflict(
          user.tenantId,
          payment.providerPaymentId,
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
    this.requireIntegration();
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
    await this.settleInboxItemWithin(command.tx, user, {
      providerPaymentId: snapshot.providerPaymentId,
      receiptId,
      linkMode: 'TAP',
    });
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

  /**
   * A BAIXA DO ITEM DA CAIXA DE ENTRADA, dentro da transacao do comprovante
   * (secao 4.4: "na mesma transacao"). O item desta filial vira LINKED (de
   * OPEN, ou de DISMISSED: o dinheiro foi parar numa conta, entao nao e "fora
   * de conta"); o mesmo pagamento aberto em OUTRA filial do tenant (a mesma
   * conta do Mercado Pago servindo duas filiais) vira GONE, com a frase da
   * S204. Sem item (o vinculo veio da busca antes da sincronizacao), nada a
   * baixar: a sincronizacao nunca cria item de pagamento com comprovante.
   */
  private async settleInboxItemWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    input: {
      providerPaymentId: string;
      receiptId: string;
      linkMode: 'TAP' | 'ATTACH';
      itemId?: string;
    },
  ): Promise<number> {
    const branchId = requireBranch(user);
    const now = new Date();
    const baixado = await tx.cardMachineInboxItem.updateMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        provider: MERCADOPAGO_PROVIDER,
        providerPaymentId: input.providerPaymentId,
        ...(input.itemId
          ? { id: input.itemId, status: 'OPEN' }
          : { status: { in: ['OPEN', 'DISMISSED'] } }),
      },
      data: {
        status: 'LINKED',
        linkMode: input.linkMode,
        linkedReceiptId: input.receiptId,
        linkedBy: effectiveActorId(user),
        linkedAt: now,
        dismissReason: null,
        dismissNote: null,
        dismissedBy: null,
        dismissedAt: null,
      },
    });
    await tx.cardMachineInboxItem.updateMany({
      where: {
        tenantId: user.tenantId,
        branchId: { not: branchId },
        provider: MERCADOPAGO_PROVIDER,
        providerPaymentId: input.providerPaymentId,
        status: 'OPEN',
      },
      data: { status: 'GONE', goneReason: 'OTHER_BRANCH', goneAt: now },
    });
    return baixado.count;
  }

  /**
   * Depois do commit de um vinculo ou anexo: a caixa desta filial e a das
   * outras filiais que tinham o mesmo pagamento releem. Nunca lanca.
   */
  async announceInboxLink(
    user: JwtPayload,
    providerPaymentId: string,
  ): Promise<void> {
    try {
      const itens = await this.prisma.cardMachineInboxItem.findMany({
        where: {
          tenantId: user.tenantId,
          provider: MERCADOPAGO_PROVIDER,
          providerPaymentId,
        },
        select: { branchId: true },
      });
      const filiais = new Set(itens.map((item) => item.branchId));
      if (user.branchId) filiais.add(user.branchId);
      for (const branchId of filiais) {
        await this.inbox.announce({ tenantId: user.tenantId, branchId });
      }
    } catch {
      /* aviso e conveniencia: a tela tambem rele pela cadencia */
    }
  }

  /**
   * A releitura no provedor disse que o pagamento nao esta aprovado (ou nao
   * existe): o item ABERTO desta filial sai da caixa como GONE. Fora de
   * transacao (fase 0), por CAS; falha aqui nao muda a recusa que o toque
   * recebe.
   */
  private async inboxItemGone(
    user: JwtPayload,
    providerPaymentId: string,
    reason: 'NOT_APPROVED' | 'NOT_FOUND',
    now: Date,
  ): Promise<void> {
    if (!user.branchId) return;
    try {
      // O id do item, para a auditoria ficar no mesmo rastro das outras
      // transicoes dele (dispensado, desfeito, "nao vincular").
      const item = await this.prisma.cardMachineInboxItem.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId: user.branchId,
          provider: MERCADOPAGO_PROVIDER,
          providerPaymentId,
          status: 'OPEN',
        },
        select: { id: true },
      });
      if (!item) return;
      const feito = await this.prisma.cardMachineInboxItem.updateMany({
        where: {
          tenantId: user.tenantId,
          branchId: user.branchId,
          id: item.id,
          status: 'OPEN',
        },
        data: { status: 'GONE', goneReason: reason, goneAt: now },
      });
      if (feito.count > 0) {
        await this.audit.create({
          tenantId: user.tenantId,
          branchId: user.branchId,
          userId: effectiveActorId(user),
          action: 'payment.card_machine.gone',
          entity: 'CardMachineInboxItem',
          entityId: item.id,
          after: { providerPaymentId, reason },
        });
        await this.inbox.announce(
          { tenantId: user.tenantId, branchId: user.branchId },
          now,
        );
      }
    } catch {
      /* a recusa do toque e o que importa; a passada seguinte reavalia */
    }
  }

  /**
   * A CAIXA DE ENTRADA DA TELA (`GET /payments/card-machine/inbox`). So le o
   * banco; a passada no Mercado Pago vai para a fila do job, sem esperar.
   *
   * Sem conta do Mercado Pago e sem historico na filial, a banda e `off` e a
   * secao nao monta. A conta que deixou de valer (o gerente desvinculou no
   * meio do turno, a renovacao falhou) nao esconde nada: os itens abertos, o
   * "fora de conta hoje" e os vencidos continuam, com a banda `revoked`
   * (S201), e nenhuma passada vai para a fila.
   */
  async listInbox(
    user: JwtPayload,
    now: Date = new Date(),
  ): Promise<CardMachineInboxView> {
    const branchId = requireBranch(user);
    const scope = { tenantId: user.tenantId, branchId };
    if (!this.integrationAvailable()) {
      const history = await this.inbox.read(scope, now);
      return {
        ...history,
        connection: { ...history.connection, state: 'off' },
      };
    }
    if (!(await this.registry.availableFor(scope))) {
      if (await this.inboxTemRastro(scope)) {
        return this.inbox.read(scope, now, { revoked: true });
      }
      return {
        serverNow: now.toISOString(),
        revision: 'off',
        count: 0,
        connection: {
          state: 'off',
          syncedAt: null,
          lastSuccessAt: null,
          errorCode: null,
        },
        items: [],
        recent: [],
        foot: {
          dismissed: { count: 0, amountCents: 0, items: [] },
          expired: { count: 0, amountCents: 0 },
        },
      };
    }
    this.requestInboxSync(scope, now);
    return this.inbox.read(scope, now);
  }

  /**
   * Ha o que mostrar com a conta fora? Uma conta do Mercado Pago que ja foi
   * autorizada (revogada, desligada) ou um cursor ou item da caixa na filial.
   * A conta so pendente de autorizacao, sem historico, e "sem conta".
   */
  private async inboxTemRastro(scope: CardMachineInboxScope): Promise<boolean> {
    const conta = await this.prisma.paymentProviderAccount.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        provider: MERCADOPAGO_PROVIDER,
        status: { not: 'PENDING_AUTHORIZATION' },
      },
      select: { id: true },
    });
    return conta !== null || (await this.inbox.temHistorico(scope));
  }

  /**
   * O aviso da caixa depois do COMMIT: sob o kernel HTTP (`execution:
   * 'http'`, a transacao ambiente), ele espera a transacao fechar; fora dela,
   * a transacao do proprio servico ja fechou e o aviso sai agora.
   */
  private async announceAfterCommit(
    scope: CardMachineInboxScope,
    now: Date,
  ): Promise<void> {
    const avisar = () => this.inbox.announce(scope, now);
    if (!this.prisma.deferAfterCommitIfActive(avisar)) await avisar();
  }

  /**
   * O 409 ALREADY_LINKED com quem vinculou e a que conta (S194: "Ana ja
   * vinculou a Mesa 7 / Nada foi registrado duas vezes"). Lido fora da
   * transacao que perdeu; sem comprovante, a recusa de sempre.
   */
  async alreadyLinkedConflict(
    tenantId: string,
    providerPaymentId: string,
  ): Promise<ConflictException> {
    const quem = await this.inbox
      .quemVinculou(tenantId, providerPaymentId)
      .catch(() => null);
    return new ConflictException({
      code: 'CARD_MACHINE_PAYMENT_ALREADY_LINKED',
      message: quem
        ? 'Este pagamento ja foi vinculado. Nada foi registrado duas vezes.'
        : 'Este pagamento ja esta vinculado ou e uma cobranca do proprio MaWall.',
      linkedBy: quem?.linkedBy ?? null,
      linkedTo: quem?.linkedTo ?? null,
    });
  }

  /**
   * Poe a passada da filial na fila do job, sem esperar e sem escrever no
   * banco. `jobId` por filial e janela de 8 s: dez telas abertas no mesmo
   * salao viram uma passada so. Produtor fora do ar e silencio: a tela le o
   * que o banco tem, e a banda mostra a idade da ultima passada.
   */
  requestInboxSync(scope: CardMachineInboxScope, now: Date = new Date()): void {
    if (!this.integrationAvailable()) return;
    let jobs: Pick<BackgroundJobsService, 'enqueueCritical'> | undefined;
    try {
      jobs = this.moduleRef?.get(BackgroundJobsService, { strict: false });
    } catch {
      jobs = undefined;
    }
    if (!jobs) return;
    const janela = Math.floor(
      now.getTime() / CARD_MACHINE_INBOX_SYNC_MIN_INTERVAL_MS,
    );
    void jobs
      .enqueueCritical(
        BackgroundJobName.CardMachineInboxSync,
        {
          schemaVersion: 2,
          source: 'on-demand',
          scheduledAt: new Date(
            janela * CARD_MACHINE_INBOX_SYNC_MIN_INTERVAL_MS,
          ).toISOString(),
          scope: { tenantId: scope.tenantId, branchId: scope.branchId },
        },
        { jobId: `cmi-sync-${scope.tenantId}-${scope.branchId}-${janela}` },
      )
      .catch(() => undefined);
  }

  /** O corpo do job por filial (so o job chama). */
  syncInbox(
    scope: CardMachineInboxScope,
    now: Date = new Date(),
    aviso?: CardMachineInboxAviso,
  ): Promise<CardMachineInboxSyncResult> {
    if (!this.integrationAvailable()) {
      return Promise.resolve({ ran: false, reason: 'RELEASE_DISABLED' });
    }
    return this.inbox.syncIfStale(scope, now, aviso);
  }

  /** O corpo do job periodico, sem filial: vence o que passou das 12 h. */
  expireInbox(
    now: Date = new Date(),
    aviso?: CardMachineInboxAviso,
  ): Promise<{ expired: number }> {
    return this.inbox.expireStale(now, aviso);
  }

  /**
   * "NAO E DE CONTA" (D-30, `cash_register.manage`). CAS sobre OPEN: duas
   * telas, uma dispensa; a outra recebe 409 e rele. O item continua visivel no
   * rodape "Fora de conta hoje" e no fechamento do caixa.
   */
  async dismissInboxItem(
    user: JwtPayload,
    itemId: string,
    input: { reason: CardMachineDismissReason; note?: string },
    now: Date = new Date(),
  ): Promise<CardMachineInboxItemOutcome> {
    const branchId = requireBranch(user);
    const actorId = effectiveActorId(user);
    const note = input.note?.trim() ? input.note.trim().slice(0, 200) : null;
    const outcome = await this.prisma.$transaction(async (tx) => {
      const feito = await tx.cardMachineInboxItem.updateMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          id: itemId,
          status: 'OPEN',
        },
        data: {
          status: 'DISMISSED',
          dismissReason: input.reason,
          dismissNote: note,
          dismissedBy: actorId,
          dismissedAt: now,
        },
      });
      if (feito.count === 0) throw await this.itemNotOpen(tx, user, itemId);
      await this.audit.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: actorId,
        action: 'payment.card_machine.dismissed',
        entity: 'CardMachineInboxItem',
        entityId: itemId,
        after: { reason: input.reason, hasNote: note !== null },
      });
      return this.itemOutcome(tx, user, itemId);
    });
    await this.announceAfterCommit({ tenantId: user.tenantId, branchId }, now);
    return outcome;
  }

  /** "DESFAZER" a dispensa, so no mesmo dia da filial (S193). */
  async restoreInboxItem(
    user: JwtPayload,
    itemId: string,
    now: Date = new Date(),
  ): Promise<CardMachineInboxItemOutcome> {
    const branchId = requireBranch(user);
    const actorId = effectiveActorId(user);
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: user.tenantId, branchId },
      select: { timezone: true },
    });
    const inicioDoDia = inicioDoDiaLocal(
      now,
      settings?.timezone ?? 'America/Sao_Paulo',
    );
    const outcome = await this.prisma.$transaction(async (tx) => {
      const antes = await tx.cardMachineInboxItem.findFirst({
        where: { tenantId: user.tenantId, branchId, id: itemId },
        select: { status: true, dismissReason: true, dismissedAt: true },
      });
      if (!antes) throw itemNotFound();
      if (antes.status !== 'DISMISSED') {
        throw conflict(
          'CARD_MACHINE_INBOX_ITEM_NOT_DISMISSED',
          'Este pagamento nao esta marcado como fora de conta.',
        );
      }
      const feito = await tx.cardMachineInboxItem.updateMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          id: itemId,
          status: 'DISMISSED',
          dismissedAt: { gte: inicioDoDia },
        },
        data: {
          status: 'OPEN',
          dismissReason: null,
          dismissNote: null,
          dismissedBy: null,
          dismissedAt: null,
        },
      });
      if (feito.count === 0) {
        throw conflict(
          'CARD_MACHINE_INBOX_RESTORE_EXPIRED',
          'So da para desfazer no mesmo dia. Chame o gerente.',
        );
      }
      await this.audit.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: actorId,
        action: 'payment.card_machine.restored',
        entity: 'CardMachineInboxItem',
        entityId: itemId,
        before: {
          reason: antes.dismissReason,
          dismissedAt: antes.dismissedAt?.toISOString() ?? null,
        },
      });
      return this.itemOutcome(tx, user, itemId);
    });
    await this.announceAfterCommit({ tenantId: user.tenantId, branchId }, now);
    return outcome;
  }

  /**
   * "NAO VINCULAR" (secao 4.3): segura o automatico deste item. O item
   * continua aberto, com a sugestao; so o toque vincula. Repetir e o mesmo
   * desfecho, sem segunda auditoria.
   */
  async stopInboxAutoLink(
    user: JwtPayload,
    itemId: string,
    now: Date = new Date(),
  ): Promise<CardMachineInboxItemOutcome> {
    const branchId = requireBranch(user);
    const actorId = effectiveActorId(user);
    const outcome = await this.prisma.$transaction(async (tx) => {
      const feito = await tx.cardMachineInboxItem.updateMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          id: itemId,
          status: 'OPEN',
          autoLinkStartedAt: null,
          autoLinkHeldBy: null,
        },
        data: { autoLinkHeldBy: actorId, autoLinkHeldAt: now },
      });
      if (feito.count === 0) {
        const atual = await tx.cardMachineInboxItem.findFirst({
          where: { tenantId: user.tenantId, branchId, id: itemId },
          select: {
            status: true,
            autoLinkHeldBy: true,
            autoLinkStartedAt: true,
          },
        });
        if (atual?.status === 'OPEN' && atual.autoLinkHeldBy !== null) {
          return this.itemOutcome(tx, user, itemId);
        }
        if (atual?.status === 'OPEN' && atual.autoLinkStartedAt !== null) {
          throw conflict(
            'CARD_MACHINE_AUTO_LINK_RUNNING',
            'O vinculo automatico ja comecou. Confira a conta em instantes.',
          );
        }
        throw await this.itemNotOpen(tx, user, itemId);
      }
      await this.audit.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: actorId,
        action: 'payment.card_machine.auto_link_held',
        entity: 'CardMachineInboxItem',
        entityId: itemId,
        after: { heldAt: now.toISOString() },
      });
      return this.itemOutcome(tx, user, itemId);
    });
    await this.announceAfterCommit({ tenantId: user.tenantId, branchId }, now);
    return outcome;
  }

  /**
   * FASE 0 DO ANEXO, fora de transacao: o item precisa ser desta filial, e o
   * pagamento e relido no Mercado Pago pelo MESMO crivo do vinculo (com o
   * valor do item). Nunca lanca: o erro volta embrulhado, como no
   * `prepareLink`, e so e lancado na precondicao do kernel.
   */
  async prepareAttach(
    user: JwtPayload,
    itemId: string,
    now: Date = new Date(),
  ): Promise<PreparedCardMachineAttach> {
    try {
      this.requireIntegration();
      const branchId = requireBranch(user);
      const item = await this.prisma.cardMachineInboxItem.findFirst({
        where: { tenantId: user.tenantId, branchId, id: itemId },
        select: { id: true, providerPaymentId: true, amountCents: true },
      });
      if (!item) throw itemNotFound();
      const prepared = await this.prepareLink(
        user,
        {
          providerPaymentId: item.providerPaymentId,
          amountCents: item.amountCents,
        },
        now,
      );
      if (!prepared.ok) throw prepared.error;
      return { ok: true, itemId: item.id, snapshot: prepared.snapshot };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error : new Error(String(error)),
      };
    }
  }

  /**
   * FASE 1 DO ANEXO, dentro do kernel: o comprovante vai para um registro
   * "Debito/Credito na maquininha" que JA existe (S184), sem dinheiro novo. O
   * registro tem de ser desta conta, sem comprovante, sem estorno, do mesmo
   * valor e do mesmo tipo do cartao (debito e pre-pago anotam debito).
   *
   * Tudo sob a trava da conta (secao 3.4), a MESMA do estorno
   * (`reversePayment`): sem ela, um estorno ainda sem commit nao aparece na
   * leitura do registro, o comprovante cola num registro estornado e a
   * unicidade dele impede vincular o cartao de novo.
   */
  async attachReceiptWithin(
    command: TransactionalIdempotencyCommandContext,
    user: JwtPayload,
    itemId: string,
    input: CardMachineAttachInput,
    snapshot: CardMachineLinkSnapshot,
  ): Promise<{
    itemId: string;
    status: 'LINKED';
    billId: string;
    paymentId: string;
    receiptId: string;
  }> {
    const branchId = requireBranch(user);
    this.requireIntegration();
    const actorId = effectiveActorId(user);
    const travada = await lockBillForUpdate(
      command.tx,
      user.tenantId,
      branchId,
      input.billId,
    );
    if (!travada) {
      throw new NotFoundException({
        code: 'CARD_MACHINE_ATTACH_PAYMENT_NOT_FOUND',
        message: 'Registro de pagamento nao encontrado nesta conta.',
      });
    }
    const item = await command.tx.cardMachineInboxItem.findFirst({
      where: { tenantId: user.tenantId, branchId, id: itemId },
      select: { status: true, providerPaymentId: true, amountCents: true },
    });
    if (!item || item.providerPaymentId !== snapshot.providerPaymentId) {
      throw itemNotFound();
    }
    if (item.status !== 'OPEN') {
      throw await this.itemNotOpen(command.tx, user, itemId);
    }
    const registro = await command.tx.externalPaymentRecord.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        id: input.paymentId,
        billId: input.billId,
      },
      select: {
        id: true,
        method: true,
        amountCents: true,
        reversals: { select: { id: true } },
        cardMachineReceipt: { select: { id: true } },
      },
    });
    if (!registro) {
      throw new NotFoundException({
        code: 'CARD_MACHINE_ATTACH_PAYMENT_NOT_FOUND',
        message: 'Registro de pagamento nao encontrado nesta conta.',
      });
    }
    if (registro.method !== paymentMethodForCard(snapshot.cardType)) {
      throw conflict(
        'CARD_MACHINE_ATTACH_METHOD_MISMATCH',
        snapshot.cardType === 'credit'
          ? 'Este cartao e de credito: anexe a um registro de credito na maquininha.'
          : 'Este cartao e de debito: anexe a um registro de debito na maquininha.',
      );
    }
    if (registro.reversals.length > 0) {
      throw conflict(
        'CARD_MACHINE_ATTACH_PAYMENT_REVERSED',
        'Este registro foi estornado e nao recebe comprovante.',
      );
    }
    if (registro.cardMachineReceipt) {
      throw conflict(
        'CARD_MACHINE_PAYMENT_ALREADY_LINKED',
        'Este registro ja tem comprovante.',
      );
    }
    if (
      registro.amountCents !== item.amountCents ||
      registro.amountCents !== snapshot.amountCents
    ) {
      throw conflict(
        'CARD_MACHINE_ATTACH_AMOUNT_MISMATCH',
        'O valor do registro e diferente do valor deste pagamento.',
      );
    }
    let receiptId: string;
    try {
      const receipt = await command.tx.cardMachineReceipt.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          paymentId: registro.id,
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
          amountCents: registro.amountCents,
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
    const baixados = await this.settleInboxItemWithin(command.tx, user, {
      providerPaymentId: snapshot.providerPaymentId,
      receiptId,
      linkMode: 'ATTACH',
      itemId,
    });
    if (baixados !== 1) throw await this.itemNotOpen(command.tx, user, itemId);
    await this.audit.createWithin(command.tx, {
      tenantId: user.tenantId,
      branchId,
      userId: actorId,
      action: 'payment.card_machine.attached',
      entity: 'CardMachineReceipt',
      entityId: receiptId,
      after: {
        itemId,
        billId: input.billId,
        paymentId: registro.id,
        provider: MERCADOPAGO_PROVIDER,
        providerPaymentId: snapshot.providerPaymentId,
        cardType: snapshot.cardType,
        cardBrand: snapshot.cardBrand,
        cardLast4: snapshot.cardLast4,
        amountCents: registro.amountCents,
      },
    });
    return {
      itemId,
      status: 'LINKED',
      billId: input.billId,
      paymentId: registro.id,
      receiptId,
    };
  }

  private integrationAvailable(): boolean {
    return allowsDeferredCardMachineIntegration(this.config?.get('NODE_ENV'));
  }

  private requireIntegration(): void {
    if (!this.integrationAvailable()) {
      throw new ConflictException({
        code: 'CARD_MACHINE_INTEGRATION_DEFERRED',
        message: 'A integracao da maquininha ainda nao esta liberada.',
      });
    }
  }

  /** O 409 que diz POR QUE o item nao esta aberto (S194: "Ana ja vinculou"). */
  private async itemNotOpen(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    itemId: string,
  ): Promise<Error> {
    const item = await tx.cardMachineInboxItem.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId: requireBranch(user),
        id: itemId,
      },
      select: {
        status: true,
        providerPaymentId: true,
        linkedBy: true,
        goneReason: true,
      },
    });
    if (!item) return itemNotFound();
    switch (item.status) {
      case 'LINKED': {
        // S194: quem vinculou (nome de exibicao) e a que conta.
        const quem = await this.inbox.quemVinculou(
          user.tenantId,
          item.providerPaymentId,
          tx,
        );
        return new ConflictException({
          code: 'CARD_MACHINE_PAYMENT_ALREADY_LINKED',
          message:
            'Este pagamento ja foi vinculado. Nada foi registrado duas vezes.',
          linkedBy: quem?.linkedBy ?? {
            userId: item.linkedBy,
            name: null,
          },
          linkedTo: quem?.linkedTo ?? null,
        });
      }
      case 'DISMISSED':
        return conflict(
          'CARD_MACHINE_INBOX_ITEM_DISMISSED',
          'Este pagamento esta marcado como fora de conta.',
        );
      case 'GONE':
        return new ConflictException({
          code: 'CARD_MACHINE_INBOX_ITEM_GONE',
          message: 'Este pagamento saiu da lista; nada foi registrado.',
          reason: item.goneReason,
        });
      case 'EXPIRED':
        return conflict(
          'CARD_MACHINE_INBOX_ITEM_EXPIRED',
          'Passou do prazo para vincular. Registre sem vinculo ou chame o gerente.',
        );
      default:
        return conflict(
          'CARD_MACHINE_INBOX_ITEM_CHANGED',
          'Este pagamento mudou. Atualize a lista.',
        );
    }
  }

  private async itemOutcome(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    itemId: string,
  ): Promise<CardMachineInboxItemOutcome> {
    const item = await tx.cardMachineInboxItem.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId: requireBranch(user),
        id: itemId,
      },
      select: {
        id: true,
        status: true,
        dismissReason: true,
        dismissedAt: true,
        autoLinkHeldBy: true,
      },
    });
    if (!item) throw itemNotFound();
    return {
      itemId: item.id,
      status: item.status,
      dismissReason: item.dismissReason,
      dismissedAt: item.dismissedAt?.toISOString() ?? null,
      autoLinkHeld: item.autoLinkHeldBy !== null,
    };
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

function itemNotFound() {
  return new NotFoundException({
    code: 'CARD_MACHINE_INBOX_ITEM_NOT_FOUND',
    message: 'Pagamento nao encontrado na caixa de entrada.',
  });
}
