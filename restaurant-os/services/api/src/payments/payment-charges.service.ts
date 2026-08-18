import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PaymentMethod, Prisma, PublicOrderTicketStatus } from '@prisma/client';
import type { PaymentCharge } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { lockBillForUpdate } from '../database/transaction-locks';
import {
  opaqueOperationalRef,
  safeErrorDescriptor,
} from '../observability/safe-log';
import { PagSeguroClient } from './pagseguro.client';
import { RefundIntentService } from './refund-intent.service';

const CHARGE_EXPIRES_MIN = 30;

/**
 * Marcador de estorno feito no provedor mas ainda nao espelhado no dominio
 * (crash entre o cancel e o reversePayment). Formato:
 * `REFUND_UNSETTLED:{amountCents}:{providerRefundId}` — a retentativa le o
 * marcador e pula o provedor, indo direto para a compensacao local.
 */
const REFUND_UNSETTLED_PREFIX = 'REFUND_UNSETTLED:';

/**
 * Marcador de INTENCAO de estorno, persistido ANTES da chamada ao provedor.
 * Formato: `REFUND_ATTEMPT:{amountCents}`. Enquanto ele existir, o desfecho
 * no provedor e desconhecido e TODA retentativa e obrigada a repetir o MESMO
 * valor — sem ele, uma resposta cacheada pela chave de idempotencia (o cancel
 * da 1a tentativa) poderia virar comprovante de um valor DIFERENTE no razao.
 */
const REFUND_ATTEMPT_PREFIX = 'REFUND_ATTEMPT:';

function isRefundMarker(settleError: string | null): boolean {
  return Boolean(
    settleError?.startsWith(REFUND_UNSETTLED_PREFIX) ||
    settleError?.startsWith(REFUND_ATTEMPT_PREFIX),
  );
}

export interface StuckChargeReconciliationSummary {
  scanned: number;
  settled: number;
  stillPending: number;
  expired: number;
  /**
   * Dinheiro em transito exigindo humano: PAID com settleError (dominio
   * recusou o registro) ou SETTLED com estorno interrompido no meio
   * (REFUND_ATTEMPT/REFUND_UNSETTLED aguardando retentativa).
   */
  requiresManual: number;
  /**
   * Pre-pagamento do link RECEBIDO e parado em PAID sobre o ticket, esperando
   * alguem aceitar ou recusar. NAO e pendencia e NAO e erro — e a unica classe
   * de dinheiro que este sistema guarda de proposito, e por isso tem contador
   * proprio.
   *
   * Antes deste contador ele caia em `stillPending`, ou seja: dinheiro que ja
   * entrou na conta do provedor era reportado, uma vez por minuto e para
   * sempre, como "o cliente ainda nao pagou". Quem lesse o resumo da varredura
   * concluiria que nao havia nada a conciliar exatamente no caso em que havia.
   */
  prepaidAwaitingReview: number;
  failed: number;
}

type PaymentChargeLocator = Pick<PaymentCharge, 'id' | 'tenantId' | 'branchId'>;

/** Ator-sistema do settle: quem "clica" é a confirmação do provedor. */
function settlementActor(tenantId: string, branchId: string): JwtPayload {
  return {
    sub: 'pagseguro-settlement',
    tenantId,
    branchId,
    email: 'payments@system',
    authVersion: 1,
  };
}

/**
 * M3 — cobrança Pix integrada (PagSeguro) com liquidação exactly-once.
 *
 * O jornal PaymentCharge nasce PENDING com o QR; o dinheiro só entra na conta
 * quando `settleIfPaid` CONSULTA o provedor (webhook nunca é confiado) e o
 * registro passa pelas regras financeiras REAIS do bills.registerPayment —
 * com a chave de idempotência derivada da cobrança, reprocessar webhook ou
 * poll repetido nunca duplica pagamento. Se o domínio recusar (ex.: caixa
 * fechado), a cobrança fica PAID com `settleError` visível para conciliação
 * manual — dinheiro recebido jamais some silenciosamente.
 */
@Injectable()
export class PaymentChargesService {
  private readonly logger = new Logger(PaymentChargesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pagseguro: PagSeguroClient,
    private readonly bills: BillsService,
    private readonly tenantContext: TenantContextService = new TenantContextService(),
    @Optional()
    private readonly refunds?: RefundIntentService,
  ) {}

  /** Mantem o callback publico invisivel enquanto a integracao externa esta off. */
  webhookEnabled(): boolean {
    return this.pagseguro.enabled();
  }

  /**
   * FASE 1 — A INTENCAO DURAVEL, SEM UMA UNICA CHAMADA DE REDE.
   *
   * Esta metade e o que pode viver dentro de uma transacao: trava a conta,
   * valida o saldo devido e grava (ou reencontra) o `PaymentCharge` PENDING. O
   * `tx` vem de fora porque o dono da unidade de trabalho e quem chama — o
   * kernel de idempotencia quando a porta e a rota HTTP, e `createPixCharge`
   * quando o chamador e interno.
   *
   * Devolve so o ID. O objeto completo nao serve como recibo: no momento do
   * commit ele ainda nao tem QR nenhum, e um recibo que congelasse essa versao
   * devolveria para sempre uma cobranca sem QR em todo replay.
   */
  async reservePixChargeWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    billId: string,
    input: { amountCents: number; billSplitId?: string },
  ): Promise<{ chargeId: string }> {
    this.requirePixEnabled();
    const branchId = this.requireBranch(user);
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
      throw new BadRequestException('Valor da cobranca invalido.');
    }

    // PaymentCharge is the durable provider intent. Creation and active-target
    // lookup happen under the bill lock; a retry reuses the same row and the
    // same provider idempotency key instead of minting a second QR.
    const locked = await lockBillForUpdate(tx, user.tenantId, branchId, billId);
    if (!locked) throw new NotFoundException('Conta nao encontrada.');

    const bill = await tx.bill.findFirst({
      where: { id: billId, tenantId: user.tenantId, branchId },
      select: { id: true, status: true, totalCents: true, paidCents: true },
    });
    if (!bill) throw new NotFoundException('Conta nao encontrada.');
    if (
      bill.status !== 'PAYMENT_REQUESTED' &&
      bill.status !== 'PARTIALLY_PAID'
    ) {
      throw new BadRequestException(
        'Solicite a conta antes de gerar cobranca Pix.',
      );
    }

    const billRemainingCents = Math.max(0, bill.totalCents - bill.paidCents);
    let dueCents = billRemainingCents;
    if (input.billSplitId) {
      const split = await tx.billSplit.findFirst({
        where: {
          id: input.billSplitId,
          billId,
          tenantId: user.tenantId,
          branchId,
        },
        include: { payments: { include: { reversals: true } } },
      });
      if (!split) {
        throw new BadRequestException(
          'A parte selecionada nao pertence a esta conta.',
        );
      }
      const paidCents = split.payments.reduce(
        (total, payment) =>
          total +
          payment.amountCents -
          payment.reversals.reduce(
            (reversed, reversal) => reversed + reversal.amountCents,
            0,
          ),
        0,
      );
      dueCents = Math.max(0, split.totalCents - paidCents);
    } else if (
      (await tx.billSplit.count({
        where: { tenantId: user.tenantId, branchId, billId },
      })) > 0
    ) {
      // Mesma regra do bills.registerPayment: as partes cobrem o SNAPSHOT do
      // total no momento da divisao. Consumo retomado depois disso vira saldo
      // sem dono, que `split()` nao consegue mais rateiar (ele se tranca no
      // primeiro pagamento). Exigir um quinhao para esse excedente deixava a
      // conta impagavel tambem pelo Pix — a porta paralela tem de aceitar o
      // mesmo que o registro manual aceita, senao o QR mente sobre a regra.
      const allocated = await tx.billSplit.aggregate({
        where: { tenantId: user.tenantId, branchId, billId },
        _sum: { totalCents: true },
      });
      const unallocatedCents = Math.max(
        0,
        bill.totalCents - (allocated._sum.totalCents ?? 0),
      );
      // O saldo fora das partes desconta o que ja foi pago sem quinhao, senao
      // ele seria um balde estatico e o mesmo excedente renderia um QR novo a
      // cada clique.
      const unallocatedPayments = await tx.externalPaymentRecord.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          billId,
          billSplitId: null,
          // Mesma regra de `paidCents`: pendencia nao e dinheiro recebido.
          method: { not: PaymentMethod.PENDING },
        },
        select: {
          amountCents: true,
          reversals: { select: { amountCents: true } },
        },
      });
      const unallocatedPaidCents = unallocatedPayments.reduce(
        (total, payment) =>
          total +
          Math.max(
            0,
            payment.amountCents -
              payment.reversals.reduce(
                (reversed, reversal) => reversed + reversal.amountCents,
                0,
              ),
          ),
        0,
      );
      dueCents = Math.max(0, unallocatedCents - unallocatedPaidCents);
      if (dueCents <= 0) {
        throw new BadRequestException(
          'Selecione uma parte da divisao para gerar o Pix.',
        );
      }
    }
    // Nenhum alvo cobra mais do que a CONTA ainda deve. Na conta sadia
    // soma(partes) == total e o teto nunca morde; com desconto aplicado
    // depois da divisao o quinhao fica MAIOR que o saldo, e sem este Math.min
    // o Pix emitiria um QR a maior — dinheiro que entra de verdade no
    // provedor e que o dominio depois recusa em `registerPayment`.
    dueCents = Math.min(dueCents, billRemainingCents);
    if (input.amountCents > dueCents) {
      throw new BadRequestException(
        `Cobranca (${input.amountCents}) maior que o saldo devido (${dueCents}).`,
      );
    }

    const active = await tx.paymentCharge.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        billId,
        billSplitId: input.billSplitId ?? null,
        provider: 'pagseguro',
        status: { in: ['PENDING', 'PAID'] },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (active) {
      if (active.amountCents !== input.amountCents) {
        throw new ConflictException(
          'Ja existe uma cobranca Pix ativa para este saldo. Use-a ou concilie-a antes de gerar outro valor.',
        );
      }
      return { chargeId: active.id };
    }

    const expiresAt = new Date(Date.now() + CHARGE_EXPIRES_MIN * 60_000);
    const created = await tx.paymentCharge.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        billId,
        billSplitId: input.billSplitId ?? null,
        provider: 'pagseguro',
        environment: this.pagseguro.environment(),
        amountCents: input.amountCents,
        status: 'PENDING',
        createdBy: user.sub,
        expiresAt,
      },
      select: { id: true },
    });
    return { chargeId: created.id };
  }

  /**
   * FASE 2 — A EMISSAO EXTERNA, SEMPRE FORA DE TRANSACAO.
   *
   * Chame DEPOIS do commit da fase 1, nunca dentro dele: segurar uma conexao
   * de banco (e a trava da conta) esperando o PagBank responder e o
   * anti-padrao que o contrato de idempotencia existe para impedir.
   *
   * A releitura da linha nao e desperdicio, e o que torna a repeticao gratuita:
   * quando a intencao ja saiu com QR — replay do recibo, duplo clique, segunda
   * aba — a cobranca volta do banco ja emitida e `emitirQrNoProvedor`
   * curto-circuita sem tocar na rede.
   */
  async issuePixChargeQr(
    user: JwtPayload,
    chargeId: string,
  ): Promise<PaymentCharge> {
    const branchId = this.requireBranch(user);
    const charge = await this.prisma.paymentCharge.findUnique({
      where: {
        tenantId_branchId_id: {
          tenantId: user.tenantId,
          branchId,
          id: chargeId,
        },
      },
    });
    if (!charge) throw new NotFoundException('Cobranca nao encontrada.');
    return this.emitirQrNoProvedor(charge);
  }

  /**
   * Porta interna das duas fases em sequencia, para quem NAO passa pela rota
   * HTTP (specs de ciclo de vida, chamadas internas). A rota autenticada usa as
   * duas metades separadas porque o recibo do kernel tem de fechar entre elas.
   */
  async createPixCharge(
    user: JwtPayload,
    billId: string,
    input: { amountCents: number; billSplitId?: string },
  ): Promise<PaymentCharge> {
    this.requirePixEnabled();
    this.requireBranch(user);
    const { chargeId } = await this.prisma.$transaction((tx) =>
      this.reservePixChargeWithin(tx, user, billId, input),
    );
    return this.issuePixChargeQr(user, chargeId);
  }

  private requirePixEnabled(): void {
    if (!this.pagseguro.enabled()) {
      throw new ServiceUnavailableException(
        'Pix integrado desligado — configure PAGSEGURO_TOKEN.',
      );
    }
  }

  /**
   * PRE-PAGAMENTO DO LINK PUBLICO — a cobranca nasce sobre o TICKET.
   *
   * Este e o produtor que faltava para o alvo `publicOrderTicketId` existir na
   * pratica: a coluna e a invariante do banco vieram na migracao
   * `20260810210000_loja_publica_confiavel`, mas nada no repositorio escrevia
   * nela — so o aceite, que a LIMPA. Sem este metodo o desacoplamento
   * `PaymentCharge → Bill` era schema sem caminho de dados.
   *
   * TRES DIFERENCAS DELIBERADAS EM RELACAO AO ALVO CONTA:
   *
   * 1. NAO HA `JwtPayload`. Quem paga e anonimo; exigir ator autenticado aqui
   *    obrigaria o chamador a inventar um usuario-sistema, e um ator falso no
   *    trilho do dinheiro e como uma auditoria futura para de responder "quem
   *    fez isso". O escopo vem explicito (tenant/filial/ticket).
   *
   * 2. NAO HA `lockBillForUpdate`, porque nao ha conta. Ha CAS no TICKET: a
   *    linha e travada e o estado exigido (PENDING_REVIEW e dentro do prazo) e
   *    reavaliado DEPOIS da trava. Sem isso, um aceite ou uma recusa que
   *    commitam no meio deixariam um QR vivo para um pedido ja decidido — e o
   *    cliente pagaria por comida que ninguem vai fazer.
   *
   * 3. O VALOR TEM DE SER O TOTAL DO TICKET, exato. Pre-pagamento parcial nao
   *    tem onde guardar o resto: nao existe `Bill`, nao existe razao, nao
   *    existe saldo devedor que alguem possa cobrar depois. O parametro existe
   *    para o chamador DECLARAR o que acha que esta cobrando e ser desmentido
   *    em voz alta se discordar — derivar em silencio esconderia a divergencia.
   */
  async createTicketPixCharge(input: {
    tenantId: string;
    branchId: string;
    ticketId: string;
    amountCents: number;
  }) {
    if (!this.pagseguro.enabled()) {
      throw new ServiceUnavailableException(
        'Pix integrado desligado — configure PAGSEGURO_TOKEN.',
      );
    }
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
      throw new BadRequestException('Valor da cobranca invalido.');
    }

    const charge = await this.prisma.$transaction(async (tx) => {
      // CAS do ticket: trava a LINHA e so entao reavalia o estado. A leitura
      // sem trava seria um TOCTOU classico — o aceite committa entre o SELECT
      // e o INSERT e a cobranca nasce orfa de decisao.
      const travado = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
        SELECT "id"
        FROM "PublicOrderTicket"
        WHERE "id" = ${input.ticketId}
          AND "tenantId" = ${input.tenantId}
          AND "branchId" = ${input.branchId}
        FOR UPDATE
      `);
      if (travado.length === 0) {
        throw new NotFoundException('Pedido nao encontrado.');
      }

      const ticket = await tx.publicOrderTicket.findFirst({
        where: {
          id: input.ticketId,
          tenantId: input.tenantId,
          branchId: input.branchId,
        },
        select: { id: true, status: true, totalCents: true, expiresAt: true },
      });
      if (!ticket) throw new NotFoundException('Pedido nao encontrado.');
      if (ticket.status !== PublicOrderTicketStatus.PENDING_REVIEW) {
        throw new ConflictException('Este pedido ja foi revisado.');
      }
      if (ticket.expiresAt.getTime() <= Date.now()) {
        // Cobrar um ticket vencido e receber dinheiro por um pedido que o job
        // de expiracao vai fechar em minutos — estorno garantido, com o
        // cliente descobrindo pelo extrato.
        throw new ConflictException('Este pedido expirou.');
      }
      if (input.amountCents !== ticket.totalCents) {
        throw new BadRequestException(
          `Pre-pagamento tem de ser o total do pedido (${ticket.totalCents}), e veio ${input.amountCents}.`,
        );
      }

      /*
       * UM QR POR TICKET. Dois QRs vivos para o mesmo pedido e a rota mais
       * curta para dupla cobranca: o cliente paga os dois, o aceite migra as
       * DUAS cobrancas para a mesma `Bill` e o razao recebe o dobro. A
       * reutilizacao tambem preserva a chave de idempotencia no provedor.
       */
      const ativa = await tx.paymentCharge.findFirst({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          publicOrderTicketId: input.ticketId,
          provider: 'pagseguro',
          status: { in: ['PENDING', 'PAID'] },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (ativa) {
        if (ativa.amountCents !== input.amountCents) {
          throw new ConflictException(
            'Ja existe uma cobranca Pix ativa para este pedido com outro valor.',
          );
        }
        return ativa;
      }

      return tx.paymentCharge.create({
        data: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          // `billId` fica nulo: a invariante do banco
          // (`PaymentCharge_exactly_one_target`) exige exatamente um alvo, e o
          // alvo desta cobranca e o ticket ate alguem aceitar.
          publicOrderTicketId: input.ticketId,
          provider: 'pagseguro',
          environment: this.pagseguro.environment(),
          amountCents: input.amountCents,
          status: 'PENDING',
          createdBy: 'public-store',
          // O QR morre ANTES do ticket, nunca depois: um QR que sobrevive a
          // decisao e um pagamento que chega quando nao ha mais o que pagar.
          expiresAt: new Date(
            Math.min(
              Date.now() + CHARGE_EXPIRES_MIN * 60_000,
              ticket.expiresAt.getTime(),
            ),
          ),
        },
      });
    });

    return this.emitirQrNoProvedor(charge);
  }

  /**
   * Emite (ou reaproveita) o QR no provedor para uma intencao ja persistida.
   *
   * Comum aos dois alvos de proposito: a chave de idempotencia e SEMPRE o id
   * da cobranca, entao retentativa depois de resposta perdida bate na mesma
   * chave no PagBank e nunca produz um segundo QR.
   */
  private async emitirQrNoProvedor(
    charge: PaymentCharge,
  ): Promise<PaymentCharge> {
    if (
      charge.status === 'PAID' ||
      (charge.providerChargeId && charge.qrText)
    ) {
      return charge;
    }

    try {
      const created = await this.pagseguro.createPixCharge({
        referenceId: charge.id,
        amountCents: charge.amountCents,
        expiresAtIso: (
          charge.expiresAt ?? new Date(Date.now() + CHARGE_EXPIRES_MIN * 60_000)
        ).toISOString(),
        idempotencyKey: charge.id,
      });
      return await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: {
          providerChargeId: created.providerChargeId,
          qrText: created.qrText,
          qrImageUrl: created.qrImageUrl,
          settleError: null,
        },
      });
    } catch (error) {
      // A resposta pode ter se perdido depois de o PagBank criar o pedido.
      // Mantemos a intencao PENDING: novo clique reutiliza a mesma chave no
      // provedor. Marcar FAILED e criar outra linha abriria overcollection.
      await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: {
          settleError: safeErrorDescriptor(error).errorType,
        },
      });
      throw error;
    }
  }

  async getCharge(user: JwtPayload, chargeId: string) {
    const branchId = this.requireBranch(user);
    const charge = await this.prisma.paymentCharge.findFirst({
      where: { id: chargeId, tenantId: user.tenantId, branchId },
    });
    if (!charge) throw new NotFoundException('Cobranca nao encontrada.');
    return charge;
  }

  /**
   * Poll da UI: consulta o provedor e liquida se pago. Idempotente — pode ser
   * chamado quantas vezes for; a chave de idempotencia trava o registro.
   */
  async refreshAndSettle(user: JwtPayload, chargeId: string) {
    const charge = await this.getCharge(user, chargeId);
    return this.settleIfPaid(charge);
  }

  /**
   * Webhook: recebe SO o id de referencia e re-consulta o provedor
   * (anti-spoof por construcao — payload do webhook nunca decide nada).
   */
  async settleFromWebhook(referenceOrProviderId: string): Promise<void> {
    const charge = await this.lookupWebhookCharge(referenceOrProviderId);
    if (!charge) return;
    try {
      await this.settleIfPaid(charge);
    } catch (error) {
      this.logger.warn(
        JSON.stringify({
          event: 'pix_charge_webhook_settle_failed',
          chargeRef: opaqueOperationalRef(charge.id),
          ...safeErrorDescriptor(error),
        }),
      );
    }
  }

  private lookupWebhookCharge(
    referenceOrProviderId: string,
  ): Promise<PaymentChargeLocator | null> {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'payment-webhook-lookup',
        owner: 'PaymentChargesService.lookupWebhookCharge',
        reason: 'Resolver somente o tenant dono de um callback PagSeguro',
      },
      () =>
        this.prisma.paymentCharge.findFirst({
          where: {
            provider: 'pagseguro',
            OR: [
              { id: referenceOrProviderId },
              { providerChargeId: referenceOrProviderId },
            ],
          },
          select: { id: true, tenantId: true, branchId: true },
        }),
    );
  }

  /**
   * Cobranca viva do ticket, para o cliente ANONIMO acompanhar.
   *
   * Escopo explicito em vez de `JwtPayload` pelo mesmo motivo de
   * `createTicketPixCharge`: quem paga nao tem sessao, e forjar um ator para
   * satisfazer a assinatura poluiria a auditoria com um usuario que nao existe.
   * O ticket ja e o segredo (`trackingTokenHash`), entao quem chega aqui com
   * tenant+filial+ticket ja provou que e o dono do pedido.
   */
  findTicketCharge(tenantId: string, branchId: string, ticketId: string) {
    return this.prisma.paymentCharge.findFirst({
      where: {
        tenantId,
        branchId,
        publicOrderTicketId: ticketId,
        provider: 'pagseguro',
        status: { in: ['PENDING', 'PAID'] },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Leva ao razao os pre-pagamentos que o ACEITE acabou de migrar para a conta.
   *
   * POR QUE PRECISA EXISTIR. A migracao troca o alvo da cobranca dentro da
   * transacao do aceite, e so. A cobranca fica `PAID` apontando para uma
   * `Bill` com `paidCents = 0`, e quem a converteria em pagamento e a
   * varredura de stuck-paid — que e DEFAULT-OFF em duas camadas
   * (`PIX_CHARGE_RECONCILER_ENABLED` + `PAGSEGURO_TOKEN`). Numa instalacao com
   * a flag desligada esse dinheiro nunca chega na conta, e o operador tambem
   * nao consegue registrar na mao: a trava anti-dupla-cobranca de
   * `bills.registerPayment` recusa qualquer chave que nao seja
   * `payment-charge:{id}`. A conta fica impagavel pelos dois lados.
   *
   * Chamar DEPOIS do commit do aceite, nunca dentro dele: `registerPayment`
   * abre a propria transacao (trava a conta, trava o caixa aberto) e aninhar
   * isso na transacao que ainda esta materializando pedido, comanda e estoque
   * troca uma janela de conciliacao por um deadlock.
   *
   * Idempotente pelos mesmos dois mecanismos de sempre — `settleIfPaid`
   * curto-circuita em `SETTLED` e a chave `payment-charge:{id}` trava o
   * registro — entao repetir por retentativa ou por corrida com o
   * reconciliador nao duplica dinheiro.
   */
  async settleMigratedCharges(
    tenantId: string,
    branchId: string,
    billId: string,
  ): Promise<void> {
    const migradas = await this.prisma.paymentCharge.findMany({
      where: { tenantId, branchId, billId, status: 'PAID' },
      select: { id: true, tenantId: true, branchId: true },
    });
    for (const charge of migradas) {
      try {
        await this.settleIfPaid(charge);
      } catch (error) {
        // O pedido JA foi aceito e a comida ja esta sendo feita. Derrubar isso
        // por uma falha de liquidacao seria trocar um atraso de conciliacao
        // por um pedido perdido; a cobranca fica visivel na varredura.
        this.logger.warn(
          JSON.stringify({
            event: 'pix_charge_post_accept_settle_failed',
            chargeRef: opaqueOperationalRef(charge.id),
            ...safeErrorDescriptor(error),
          }),
        );
      }
    }
  }

  private settleIfPaid(locator: PaymentChargeLocator) {
    return this.tenantContext.runWithTenantScope(
      {
        tenantId: locator.tenantId,
        branchId: locator.branchId,
        source: 'provider-webhook',
      },
      () => this.settleIfPaidWithinTenant(locator),
    );
  }

  private async settleIfPaidWithinTenant(locator: PaymentChargeLocator) {
    const charge = await this.prisma.paymentCharge.findUnique({
      where: {
        tenantId_branchId_id: {
          tenantId: locator.tenantId,
          branchId: locator.branchId,
          id: locator.id,
        },
      },
    });
    if (!charge) throw new NotFoundException('Cobranca nao encontrada.');
    if (charge.status === 'SETTLED') return charge;
    if (
      charge.status === 'CANCELLED' ||
      charge.status === 'FAILED' ||
      !charge.providerChargeId
    ) {
      return charge;
    }

    /*
     * PRE-PAGAMENTO JA RECONHECIDO NAO SE RE-CONSULTA.
     *
     * Cobranca de ticket para em PAID por construcao (ver o bloco grande
     * abaixo). Consultar de novo nao pode mudar nada — nao ha `Bill` para
     * receber o registro — e a varredura de stuck-paid casa esta linha em
     * TODO ciclo, porque `updatedAt` congela quando ela para. Sem este corte
     * era uma chamada de rede por cobranca por minuto, para sempre, so para
     * reconfirmar um fato que ja esta gravado.
     */
    if (charge.status === 'PAID' && charge.publicOrderTicketId) return charge;

    const consulted = await this.pagseguro.consultCharge(
      charge.providerChargeId,
    );
    if (!consulted.paid) {
      if (
        charge.expiresAt &&
        charge.expiresAt.getTime() < Date.now() &&
        charge.status === 'PENDING'
      ) {
        return this.prisma.paymentCharge.update({
          where: {
            tenantId_branchId_id: {
              tenantId: charge.tenantId,
              branchId: charge.branchId,
              id: charge.id,
            },
          },
          data: { status: 'EXPIRED' },
        });
      }
      return charge;
    }

    const paid = await this.prisma.paymentCharge.update({
      where: {
        tenantId_branchId_id: {
          tenantId: charge.tenantId,
          branchId: charge.branchId,
          id: charge.id,
        },
      },
      data: {
        status: 'PAID',
        paidAt: charge.paidAt ?? new Date(),
        /*
         * O QUE O PROVEDOR AFIRMOU — e so isso.
         *
         * `netCents` sai de `amountCents - feeCents` unicamente quando a taxa
         * VEIO na resposta. Sem ela o liquido tambem fica nulo: derivar do
         * bruto gravaria "nada foi retido", que e o que `PIX_EXTERNAL`
         * significa e o que esta cobranca justamente nao e — e o numero so
         * seria contestado no extrato, um mes depois.
         *
         * Os `?? undefined` preservam o que ja estava gravado: uma reconsulta
         * cujo corpo veio sem a taxa nao pode APAGAR a taxa que uma resposta
         * anterior trouxe.
         */
        feeCents: consulted.feeCents ?? undefined,
        // `== null` cobre nulo E ausente. Com `=== null`, uma resposta sem a
        // chave (`undefined`) escapava para a subtracao e gravava `NaN`, que o
        // Prisma recusa numa coluna `Int` — a liquidacao inteira morreria por
        // causa de um campo opcional. O tipo diz `number | null`, mas quem
        // constroi o objeto nem sempre e o client tipado.
        netCents:
          consulted.feeCents == null
            ? undefined
            : charge.amountCents - consulted.feeCents,
        settlementDate: consulted.settlementDateIso
          ? new Date(consulted.settlementDateIso)
          : undefined,
      },
    });

    /*
     * COBRANCA DE TICKET PARA NA LIQUIDACAO PROVISORIA, e isso e proposital.
     *
     * O pedido do link ainda nao tem `Bill` — e criar uma aqui refaria o erro
     * que a arquitetura inteira existe para impedir: comida, comanda e estoque
     * nascendo de uma intencao anonima, sem humano nenhum no meio. O dinheiro
     * fica reconhecido como PAGO no jornal da cobranca; quem o leva para o
     * caixa e o ACEITE, que cria a conta e migra a cobranca para ela (ver
     * `migrarCobrancaDoTicket` no inbox).
     *
     * Se o pedido for recusado ou expirar, o mesmo caminho estorna — o dinheiro
     * nunca fica preso num limbo sem dono.
     */
    if (!paid.billId) return paid;

    try {
      await this.bills.registerPayment(
        settlementActor(charge.tenantId, charge.branchId),
        paid.billId,
        {
          /*
           * `PIX_ONLINE`, NAO `PIX_EXTERNAL`. Os dois sao Pix; o dinheiro esta
           * em lugares diferentes. `PIX_EXTERNAL` afirma que o cliente
           * transferiu para a chave da casa — cai na conta do dono, no dia,
           * sem taxa, e por isso entra na conferencia do fechamento. Este aqui
           * caiu no gateway, chega liquido de MDR e so bate contra o extrato do
           * PagSeguro. Enquanto compartilhavam o mesmo valor, o turno fechava
           * conferindo dinheiro ausente do extrato do operador.
           */
          method: 'PIX_ONLINE',
          amountCents: charge.amountCents,
          billSplitId: charge.billSplitId ?? undefined,
          note: `Pix integrado PagSeguro (${charge.providerChargeId})`,
        },
        `payment-charge:${charge.id}`,
      );
      return await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            id: charge.id,
          },
        },
        data: { status: 'SETTLED', settledAt: new Date(), settleError: null },
      });
    } catch (error) {
      const descriptor = safeErrorDescriptor(error);
      this.logger.warn(
        JSON.stringify({
          event: 'pix_charge_paid_unsettled',
          chargeRef: opaqueOperationalRef(paid.id),
          ...descriptor,
        }),
      );
      return await this.prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: paid.tenantId,
            branchId: paid.branchId,
            id: paid.id,
          },
        },
        data: {
          settleError: descriptor.errorType.slice(0, 500),
        },
      });
    }
  }

  /**
   * O request apenas grava RefundIntent + outbox na mesma transacao. O worker
   * compartilhado consulta/cancela o PSP depois do commit e converge o razao.
   * O piloto aceita somente estorno total.
   */
  async refundSettledCharge(
    user: JwtPayload,
    chargeId: string,
    input: { amountCents?: number; reason: string },
  ) {
    const branchId = this.requireBranch(user);
    const charge = await this.prisma.paymentCharge.findFirst({
      where: { id: chargeId, tenantId: user.tenantId, branchId },
    });
    if (!charge) throw new NotFoundException('Cobranca nao encontrada.');
    if (charge.provider !== 'pagseguro') {
      throw new BadRequestException('Provedor sem estorno integrado.');
    }
    const amountCents = input.amountCents ?? charge.amountCents;
    if (
      !Number.isInteger(amountCents) ||
      amountCents <= 0 ||
      amountCents > charge.amountCents
    ) {
      throw new BadRequestException('Valor do estorno invalido.');
    }
    const reason = input.reason.trim();
    if (reason.length < 3) {
      throw new BadRequestException('Informe o motivo do estorno.');
    }

    if (!this.refunds) {
      throw new ServiceUnavailableException(
        'Journal de estorno indisponivel; nenhuma chamada ao provedor foi feita.',
      );
    }
    const queued = await this.refunds.createForManualCharge({
      tenantId: user.tenantId,
      branchId,
      paymentChargeId: charge.id,
      amountCents,
      reason,
      createdBy: user.sub,
    });
    return {
      queued: true as const,
      replayed: queued.replayed,
      refundIntent: {
        id: queued.intent.id,
        status: queued.intent.status,
        amountCents: queued.intent.amountCents,
        outcome: queued.intent.outcome,
        createdAt: queued.intent.createdAt,
      },
    };
  }

  /**
   * Reconciliador de stuck-paid: cobranca PAID no provedor e pendente local
   * (webhook perdido, crash entre o PAID e o registerPayment) e detectada e
   * convergida re-consultando o provedor — a MESMA rotina idempotente do
   * settle, com a mesma chave. `scope` explicito: o monitor varre o sistema
   * inteiro; a rota autenticada so varre o tenant/filial do operador.
   *
   * O que ele NUNCA faz: reexecutar um registerPayment cujo desfecho ficou
   * ambiguo no journal de idempotencia. Esses casos saem como requiresManual
   * e seguem para o runbook de conciliacao (IdempotencyService.listAmbiguous).
   */
  async reconcileStuckCharges(options: {
    scope: { tenantId: string; branchId: string } | 'SYSTEM_SWEEP';
    now?: Date;
    limit?: number;
    graceMs?: number;
  }): Promise<StuckChargeReconciliationSummary> {
    const summary: StuckChargeReconciliationSummary = {
      scanned: 0,
      settled: 0,
      stillPending: 0,
      expired: 0,
      requiresManual: 0,
      prepaidAwaitingReview: 0,
      failed: 0,
    };
    // Default-off por construcao: sem token nao existe consulta autoritativa,
    // entao nao existe varredura — e nenhuma chamada de rede.
    if (!this.pagseguro.enabled()) return summary;

    const now = options.now ?? new Date();
    const graceMs = options.graceMs ?? 60_000;
    const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);
    const query = {
      where: {
        provider: 'pagseguro',
        providerChargeId: { not: null },
        updatedAt: { lt: new Date(now.getTime() - graceMs) },
        OR: [
          { status: { in: ['PENDING', 'PAID'] } },
          // Estorno interrompido no meio (intencao com desfecho desconhecido
          // ou cancel confirmado sem compensacao local): a charge e SETTLED,
          // mas ha dinheiro em transito — a varredura LISTA o caso em vez de
          // deixa-lo invisivel ate alguem conferir o extrato do provedor.
          {
            status: 'SETTLED',
            settleError: { startsWith: REFUND_ATTEMPT_PREFIX },
          },
          {
            status: 'SETTLED',
            settleError: { startsWith: REFUND_UNSETTLED_PREFIX },
          },
        ],
        ...(options.scope === 'SYSTEM_SWEEP'
          ? {}
          : {
              tenantId: options.scope.tenantId,
              branchId: options.scope.branchId,
            }),
      },
      orderBy: { updatedAt: 'asc' },
      take: limit,
      select: { id: true, tenantId: true, branchId: true },
    } satisfies Prisma.PaymentChargeFindManyArgs;
    const stuck =
      options.scope === 'SYSTEM_SWEEP'
        ? await this.listSystemSweepCharges(query)
        : await this.tenantContext.runWithTenantScope(
            { ...options.scope, source: 'internal' },
            () => this.prisma.paymentCharge.findMany(query),
          );
    summary.scanned = stuck.length;

    for (const locator of stuck) {
      try {
        const { outcome, awaitingReview } =
          await this.tenantContext.runWithTenantScope(
            {
              tenantId: locator.tenantId,
              branchId: locator.branchId,
              source: 'internal',
            },
            async () => {
              const outcome = await this.settleIfPaidWithinTenant(locator);
              const awaitingReview =
                outcome.status === 'PAID' && outcome.publicOrderTicketId
                  ? await this.esperandoDecisaoHumana(
                      outcome.tenantId,
                      outcome.branchId,
                      outcome.publicOrderTicketId,
                    )
                  : false;
              return { outcome, awaitingReview };
            },
          );
        if (outcome.status === 'SETTLED') {
          // SETTLED com marcador de estorno = fila de conciliacao (a
          // retentativa do estorno e quem converge; a varredura so reporta).
          if (isRefundMarker(outcome.settleError)) summary.requiresManual += 1;
          else summary.settled += 1;
        } else if (outcome.status === 'EXPIRED') summary.expired += 1;
        else if (outcome.status === 'PAID' && outcome.settleError) {
          summary.requiresManual += 1;
        } else if (outcome.status === 'PAID' && outcome.publicOrderTicketId) {
          // Pre-pagamento recebido. Nao e pendencia: o dinheiro ESTA la.
          // Contar como `stillPending` era dizer ao operador que nao havia
          // nada para conciliar justamente na unica classe de dinheiro que
          // fica parada de proposito. QUAL das duas classes ele e depende do
          // ticket, nao da cobranca — ver `esperandoDecisaoHumana`.
          if (awaitingReview) {
            summary.prepaidAwaitingReview += 1;
          } else {
            summary.requiresManual += 1;
          }
        } else summary.stillPending += 1;
      } catch (error) {
        // Uma cobranca com o provedor fora do ar nao pode travar a varredura
        // das demais — ela volta no proximo ciclo.
        summary.failed += 1;
        this.logger.warn(
          JSON.stringify({
            event: 'pix_charge_reconcile_failed',
            chargeRef: opaqueOperationalRef(locator.id),
            ...safeErrorDescriptor(error),
          }),
        );
      }
    }
    return summary;
  }

  private listSystemSweepCharges(
    query: Prisma.PaymentChargeFindManyArgs,
  ): Promise<PaymentChargeLocator[]> {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'payment-reconciliation-sweep',
        owner: 'PaymentChargesService.listSystemSweepCharges',
        reason: 'Listar somente os donos de cobrancas PagSeguro pendentes',
      },
      () =>
        this.prisma.paymentCharge.findMany(query) as Promise<
          PaymentChargeLocator[]
        >,
    );
  }

  /** Varredura confinada ao tenant/filial do operador autenticado. */
  reconcileForUser(
    user: JwtPayload,
  ): Promise<StuckChargeReconciliationSummary> {
    const branchId = this.requireBranch(user);
    return this.reconcileStuckCharges({
      scope: { tenantId: user.tenantId, branchId },
      graceMs: 0,
    });
  }

  /**
   * O pre-pagamento parado ainda esta esperando alguem decidir?
   *
   * A PERGUNTA E SOBRE O TICKET, e e por isso que ela existe. Um pre-pagamento
   * `PAID` sobre um ticket `PENDING_REVIEW` e normal: o dinheiro fica guardado
   * ate alguem aceitar ou recusar. O MESMO pre-pagamento sobre um ticket
   * `REJECTED` ou `EXPIRED` e outra coisa inteiramente — e dinheiro que ja
   * devia ter voltado para o cliente e nao voltou.
   *
   * Isso acontece hoje por dois caminhos reais: o estorno da recusa falhou (o
   * chamador registra e segue, para nao desfazer a decisao operacional) ou o
   * ticket expirou sem ninguem olhar — e a expiracao NAO estorna
   * (`public-store/public-order-expiry.service.ts` nao conhece cobranca
   * alguma). Sem esta distincao os dois casos se escondiam atras do mesmo
   * contador tranquilizador.
   *
   * `ACCEPTED` tambem cai no lado ruim: se o ticket foi aceito, a cobranca
   * deveria ter MIGRADO para a conta na mesma transacao. Ainda apontar para o
   * ticket significa que a migracao nao aconteceu, e isso e conciliacao.
   */
  private async esperandoDecisaoHumana(
    tenantId: string,
    branchId: string,
    ticketId: string,
  ): Promise<boolean> {
    const ticket = await this.prisma.publicOrderTicket.findFirst({
      where: { id: ticketId, tenantId, branchId },
      select: { status: true },
    });
    // Ticket sumido tambem e conciliacao: dinheiro apontando para um pedido
    // que nao existe mais nao pode ser reportado como "aguardando".
    return ticket?.status === PublicOrderTicketStatus.PENDING_REVIEW;
  }

  private requireBranch(user: JwtPayload): string {
    if (!user.branchId) {
      throw new BadRequestException('Usuario sem filial ativa.');
    }
    return user.branchId;
  }
}
