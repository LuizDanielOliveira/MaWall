import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  Optional,
  NotFoundException,
} from '@nestjs/common';
import {
  AlertSeverity,
  AlertStatus,
  PaymentReversalKind,
  Prisma,
  RefundIntentOutcome,
  RefundIntentStatus,
} from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { lockBillForUpdate } from '../database/transaction-locks';
import {
  partitionKeyForEvent,
  topicForEvent,
} from '../domain-events/event-topics';
import { MONEY_COMMAND_SCOPES } from '../domain-events/money-command-scopes';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import { opaqueOperationalRef } from '../observability/safe-log';
import {
  PAYMENT_CHARGE_STUCK,
  PAYMENT_REFUND_DEAD_LETTER,
} from '../operational-alerts/alert.constants';
import { MERCADOPAGO_PROVIDER } from './mercadopago-provider.registry';
import { PAGBANK_PROVIDER } from './pagbank-account.client';
import {
  ONLINE_PAYMENT_ROUTER,
  type OnlinePaymentRouter,
} from './online-payment-router';
import { MercadoPagoPixClient } from './mercadopago.client';
import {
  POINT_ORDERS_REGISTRY,
  type PointOrdersRegistry,
} from './point-orders.port';
import { provedorDaLinha } from './terminal-protocol-reader';
import { isLatePaymentMarker } from './terminal-charge-machine';
import { PagSeguroClient } from './pagseguro.client';
import {
  PIX_ONLINE_PROVIDER_REGISTRY,
  type PixOnlineProvider,
  type PixOnlineProviderRegistry,
} from './pix-online-provider.port';

/**
 * Os trilhos que sabem devolver dinheiro.
 *
 * Lista, e nao uma negacao contra o provedor antigo. A pergunta certa e "este
 * provedor sabe estornar?", e nao "este provedor e aquele que eu conheco" — a
 * diferenca apareceu no dia em que o trilho vivo virou outro e a negacao passou
 * a recusar exatamente as cobrancas que existiam.
 */
const ESTORNAVEIS: readonly string[] = [
  'pagseguro',
  MERCADOPAGO_PROVIDER,
  PAGBANK_PROVIDER,
];

/**
 * O AGREGADO, e nao o destino.
 *
 * Aqui morava `const REFUND_TOPIC = 'restaurant.payments.v1'` — um nome que
 * nunca existiu no catalogo (`event-topics.ts`), nunca foi criado no broker
 * (auto topic creation e falsa) e nunca esteve na allowlist do consumidor.
 * Entre 27 e 29/08/2026 isso gerou 16 avisos e entregou zero: 8 morreram em
 * dead-letter depois de 10 tentativas e os outros 8 nunca chegaram a ser
 * tentados, porque o claim do outbox exige que nao exista predecessor
 * nao-PUBLICADO na mesma `partitionKey` (`outbox.service.ts:389-397`) — cada
 * morto trava para sempre o proximo aviso do MESMO estorno.
 *
 * A `partitionKey` escrita a mao tinha o mesmo vicio e era o segundo tiro:
 * `${tenant}:${branch}:${id}` tem tres segmentos, e `assertKafkaRouting`
 * (`kafka-inbox-consumer.service.ts:849-864`) recalcula quatro, com o
 * `aggregateType` no meio, e rejeita a mensagem como rota invalida. Consertar
 * so o topico deixaria o aviso morrendo do outro lado do cano, na quarentena.
 *
 * A cura das duas e a mesma: parar de escrever o endereco e perguntar ao
 * catalogo, exatamente como faz `DomainEventsService.appendWithin`.
 */
const REFUND_AGGREGATE = 'RefundIntent';

/**
 * OS MOTIVOS QUE ENCERRAM UM ESTORNO MORTO SEM DEVOLVER — vocabulario FECHADO.
 *
 * Um so, e a lista curta e a parte honesta. `SEM_CAPTURA` diz "nao ha o que
 * devolver porque o dinheiro nunca entrou", e ele mapeia para um desfecho que o
 * dominio ja conhecia (`RefundIntentOutcome.NOT_CAPTURED`) e que, por
 * construcao, nao toca o razao.
 *
 * O motivo que NAO esta aqui e o que explica a lista existir: "ja devolvi por
 * fora". Ele exigiria gravar `REFUNDED` sem reverter o pagamento no livro, e o
 * resultado seria um estorno que o relatorio conta e o caixa nao — divergencia
 * de dinheiro criada por um clique. Esse caso tem caminho proprio, no caixa.
 */
export const REFUND_DEAD_LETTER_CLOSE_REASONS = ['SEM_CAPTURA'] as const;
export type RefundDeadLetterCloseReason =
  (typeof REFUND_DEAD_LETTER_CLOSE_REASONS)[number];

/**
 * OS DOIS DESFECHOS QUE A DISPOSICAO DOS ESTORNOS MORTOS PODE GRAVAR — e so
 * eles, porque sao os unicos que nao pedem dinheiro novo ao provedor.
 * `NOT_REFUNDED` e `UNKNOWN` existem na classificacao e nao existem aqui: sao
 * decisao de um humano, e o caminho dele continua sendo o redrive/caixa.
 */
export const REFUND_DEAD_LETTER_PROVIDER_RECONCILIATIONS = [
  'NEVER_CHARGED',
  'ALREADY_REFUNDED_AT_PSP',
] as const;
export type RefundDeadLetterProviderReconciliation =
  (typeof REFUND_DEAD_LETTER_PROVIDER_RECONCILIATIONS)[number];

/** A prova lida com GET que sustenta a conciliacao; o digest e dela. */
export type RefundDeadLetterProviderEvidence = {
  classification: RefundDeadLetterProviderReconciliation;
  evidenceKind: 'PAYMENT_GET' | 'REFERENCE_SEARCH';
  /** Pagamento observado; null so quando a busca exata voltou vazia. */
  providerChargeId: string | null;
  /** Comprovante da devolucao; null em NEVER_CHARGED. */
  providerRefundId: string | null;
  providerStatus: string;
  refundedCents: number;
  observedAt: Date;
};

/** Quem assina a trilha da conciliacao; o operador vai em metadata. */
export const REFUND_DISPOSITION_ACTOR = 'refund-dead-letter-disposition';

/**
 * POR QUE O PSP NAO PODE SER LIDO — os unicos motivos que abrem a porta da
 * declaracao do dono. Os dois falam da CONTA que recebeu: sem a credencial
 * dela, ou com o vinculo trocado, nenhuma leitura do provedor responde sobre
 * esta cobranca. Erro de rede, busca incompleta ou estado ambiguo nao estao
 * aqui: neles o PSP responde, so que ainda nao de forma conclusiva.
 */
export const OWNER_ATTESTATION_PROVIDER_BLOCKS = [
  'ORIGINAL_CREDENTIAL_UNAVAILABLE',
  'ORIGINAL_RECEIVER_OR_ENVIRONMENT_UNAVAILABLE',
] as const;
export type OwnerAttestationProviderBlock =
  (typeof OWNER_ATTESTATION_PROVIDER_BLOCKS)[number];

/** A declaracao do dono, identificada pelo hash do arquivo que ele assinou. */
export type RefundDeadLetterOwnerAttestation = {
  statementSha256: string;
  statementBytes: number;
  providerReadBlockedBy: OwnerAttestationProviderBlock;
};

const MAX_ATTEMPTS = 8;
const CLAIM_STALE_MS = 5 * 60_000;
const MAX_BATCH = 50;

type LockedCharge = {
  id: string;
  tenantId: string;
  branchId: string;
  billId: string | null;
  publicOrderTicketId: string | null;
  provider: string;
  providerChargeId: string | null;
  amountCents: number;
  status: string;
  paidAt: Date | null;
};

type ClaimedRefund = {
  id: string;
  tenantId: string;
  branchId: string;
  paymentChargeId: string;
  deliveryOrderId: string | null;
  publicOrderTicketId: string | null;
  reason: string;
  amountCents: number;
  provider: string;
  providerChargeId: string | null;
  attempts: number;
  lockedBy: string;
};

export type RefundIntentBatchResult = {
  claimed: number;
  succeeded: number;
  retried: number;
  deadLettered: number;
};

/**
 * PX-02 — journal e executor da devolucao automatica.
 *
 * A decisao operacional chama apenas os metodos `create*Within`, passando a
 * mesma TransactionClient que muda o pedido/entrega. Nenhum fio externo e
 * tocado ali. O worker faz provider-first e, somente com recibo autoritativo,
 * compensa o razao e conclui o intent.
 */
@Injectable()
export class RefundIntentService {
  private readonly logger = new Logger(RefundIntentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pagseguro: PagSeguroClient,
    private readonly bills: BillsService,
    private readonly tenantContext: TenantContextService = new TenantContextService(),
    /*
     * OPCIONAL e POR ULTIMO, pela regra que ja vale nos outros construtores
     * deste repositorio: specs montam por POSICAO, e uma dependencia nova no
     * meio desloca em silencio todas as seguintes.
     */
    @Optional()
    @Inject(PIX_ONLINE_PROVIDER_REGISTRY)
    private readonly pixProviders?: PixOnlineProviderRegistry,
    @Optional()
    @Inject(POINT_ORDERS_REGISTRY)
    private readonly pointOrders?: PointOrdersRegistry,
    /** A conta PagBank da filial, para estornar cobranca `pagbank`. */
    @Optional()
    @Inject(ONLINE_PAYMENT_ROUTER)
    private readonly router?: OnlinePaymentRouter,
  ) {}

  /**
   * O worker de estorno esta vivo?
   *
   * Perguntava so ao PagBank, e isso o matava EM SILENCIO no dia em que o
   * token dele saisse: `processDue` devolvia {claimed:0} sem lancar, e o
   * monitor so registra quando claimou algo. Fila de estorno parada, nada
   * vermelho, dinheiro de cliente sem caminho de volta.
   *
   * E a mesma familia do defeito ja corrigido na varredura de stuck-paid,
   * no arquivo ao lado — ninguem tinha vindo a este.
   */
  providerEnabled(): boolean {
    return (
      this.pagseguro.enabled() ||
      Boolean(this.pixProviders) ||
      Boolean(this.router)
    );
  }

  /** Caller already holds Bill then PaymentCharge. A late capture has no
   * ledger entry; returning it must not invent a receipt to reverse. */
  async createForLateTerminalWithin(
    tx: Prisma.TransactionClient,
    charge: import('@prisma/client').PaymentCharge,
    input: { reason: string; createdBy: string },
  ) {
    if (
      charge.rail !== 'TERMINAL' ||
      charge.terminalProtocol !== 'orders' ||
      !isLatePaymentMarker(charge.settleError) ||
      !['EXPIRED', 'CANCELLED', 'FAILED'].includes(charge.status) ||
      !charge.providerChargeId ||
      !charge.terminalIntentId
    ) {
      throw new ConflictException({ code: 'TERMINAL_LATE_PAYMENT_REQUIRED' });
    }
    if (input.reason.trim().length < 3 || input.reason.trim().length > 280)
      throw new BadRequestException({ code: 'REFUND_REASON_REQUIRED' });
    return this.createWithin(tx, charge, {
      billId: charge.billId,
      deliveryOrderId: null,
      publicOrderTicketId: null,
      ...input,
    });
  }

  /**
   * Porta unica do endpoint autenticado. A transacao termina no journal e no
   * outbox; nenhuma chamada ao PSP acontece no request. A unique por charge
   * deduplica manual x cancelamento x expiracao.
   */
  async createForManualCharge(input: {
    tenantId: string;
    branchId: string;
    paymentChargeId: string;
    amountCents?: number;
    reason: string;
    createdBy: string;
  }) {
    const preflight = await this.prisma.paymentCharge.findFirst({
      where: {
        id: input.paymentChargeId,
        tenantId: input.tenantId,
        branchId: input.branchId,
      },
      select: {
        id: true,
        billId: true,
        publicOrderTicketId: true,
        amountCents: true,
        provider: true,
      },
    });
    if (!preflight) throw new NotFoundException('Cobranca nao encontrada.');
    const requestedAmount = input.amountCents ?? preflight.amountCents;
    if (requestedAmount !== preflight.amountCents) {
      throw new BadRequestException(
        'O piloto aceita somente estorno total da cobranca.',
      );
    }
    if (input.reason.trim().length < 3) {
      throw new BadRequestException('Informe o motivo do estorno.');
    }
    if (!ESTORNAVEIS.includes(preflight.provider)) {
      throw new BadRequestException('Provedor sem estorno integrado.');
    }

    return this.prisma.$transaction(async (tx) => {
      if (preflight.billId) {
        const locked = await lockBillForUpdate(
          tx,
          input.tenantId,
          input.branchId,
          preflight.billId,
        );
        if (!locked) throw new NotFoundException('Conta nao encontrada.');
      }
      const rows = await tx.$queryRaw<LockedCharge[]>(Prisma.sql`
        SELECT
          "id", "tenantId", "branchId", "billId", "publicOrderTicketId",
          "provider", "providerChargeId", "amountCents", "status", "paidAt"
        FROM "PaymentCharge"
        WHERE "id" = ${input.paymentChargeId}
          AND "tenantId" = ${input.tenantId}
          AND "branchId" = ${input.branchId}
        FOR UPDATE
      `);
      const charge = rows[0];
      if (!charge) throw new NotFoundException('Cobranca nao encontrada.');
      if (!['PAID', 'SETTLED'].includes(charge.status)) {
        const existing = await tx.refundIntent.findUnique({
          where: {
            tenantId_branchId_paymentChargeId: {
              tenantId: input.tenantId,
              branchId: input.branchId,
              paymentChargeId: charge.id,
            },
          },
        });
        if (existing) return { intent: existing, replayed: true } as const;
        throw new ConflictException(
          'Somente cobranca paga aceita estorno integrado.',
        );
      }

      const existing = await tx.refundIntent.findUnique({
        where: {
          tenantId_branchId_paymentChargeId: {
            tenantId: input.tenantId,
            branchId: input.branchId,
            paymentChargeId: charge.id,
          },
        },
      });
      if (existing) return { intent: existing, replayed: true } as const;

      let deliveryOrderId: string | null = null;
      if (charge.billId) {
        const bill = await tx.bill.findFirst({
          where: {
            id: charge.billId,
            tenantId: input.tenantId,
            branchId: input.branchId,
          },
          select: { orderId: true },
        });
        if (!bill) throw new NotFoundException('Conta nao encontrada.');
        if (bill.orderId) {
          const delivery = await tx.deliveryOrder.findFirst({
            where: {
              tenantId: input.tenantId,
              branchId: input.branchId,
              orderId: bill.orderId,
            },
            select: { id: true },
          });
          deliveryOrderId = delivery?.id ?? null;
        }
      }

      const intent = await this.createWithin(tx, charge, {
        billId:
          charge.billId && !deliveryOrderId && !charge.publicOrderTicketId
            ? charge.billId
            : null,
        deliveryOrderId,
        publicOrderTicketId: charge.publicOrderTicketId,
        reason: input.reason,
        createdBy: input.createdBy,
      });
      return { intent, replayed: false } as const;
    });
  }

  /**
   * Recusa, expiracao e cancelamento do cliente usam a mesma porta. A linha da
   * charge e travada mesmo quando ainda esta PENDING: se o callback PAID chegar
   * depois da decisao, o intent ja existe e o worker devolve o dinheiro.
   */
  async createForPublicOrderWithin(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      branchId: string;
      publicOrderTicketId: string;
      reason: string;
      createdBy: string;
    },
  ) {
    const charges = await tx.$queryRaw<LockedCharge[]>(Prisma.sql`
      SELECT
        "id", "tenantId", "branchId", "billId", "publicOrderTicketId",
        "provider", "providerChargeId", "amountCents", "status", "paidAt"
      FROM "PaymentCharge"
      WHERE "tenantId" = ${input.tenantId}
        AND "branchId" = ${input.branchId}
        AND "publicOrderTicketId" = ${input.publicOrderTicketId}
        AND "status" IN (
          'PENDING'::"PaymentChargeStatus",
          'PAID'::"PaymentChargeStatus",
          'SETTLED'::"PaymentChargeStatus"
        )
      ORDER BY "createdAt" ASC, "id" ASC
      FOR UPDATE
    `);

    const intents = [];
    for (const charge of charges) {
      intents.push(
        await this.createWithin(tx, charge, {
          billId: null,
          publicOrderTicketId: input.publicOrderTicketId,
          deliveryOrderId: null,
          reason: input.reason,
          createdBy: input.createdBy,
        }),
      );
    }
    return intents;
  }

  /**
   * A MESMA PORTA, PARA QUEM NAO TEM TRANSACAO ABERTA — e ela existe porque o
   * unico caminho de dinheiro que precisava dela rodava, por desenho, fora de
   * qualquer transacao.
   *
   * O QUE ACONTECEU. A fase 2 do cartao do link publico fala com o provedor
   * DEPOIS do commit (uma ida a rede com transacao aberta segura a conexao do
   * Postgres pelo tempo do timeout do PSP), entao quem decide o desfecho do
   * cartao nao tem `tx` nenhuma na mao. Sem esta porta, o desafio 3DS recusava
   * o ticket sem abrir devolucao alguma — a cobranca continuava viva no
   * provedor e o dinheiro capturado depois nao tinha volta.
   *
   * POR QUE UMA IRMA E NAO UM PARAMETRO OPCIONAL EM `...Within`. Aquela
   * assinatura EXIGE a transacao de quem decide, e e essa exigencia que amarra
   * a decisao ao journal: recusa, expiracao e cancelamento gravam a mudanca do
   * ticket e a intencao juntas ou nao gravam nada. Afrouxar isso para atender
   * um chamador sem transacao apagaria a garantia dos tres. Aqui a transacao e
   * so desta escrita, e o chamador ordena os dois passos por conta propria —
   * ver `abrirDevolucaoDoDesafio` em `public-order.service.ts`, que grava a
   * intencao ANTES de recusar justamente porque nao pode grava-las juntas.
   *
   * Mesma porta, mesma unique por cobranca: chamar duas vezes devolve a
   * intencao que ja existe em vez de criar a segunda.
   */
  async createForPublicOrderTicket(input: {
    tenantId: string;
    branchId: string;
    publicOrderTicketId: string;
    reason: string;
    createdBy: string;
  }) {
    return this.prisma.$transaction((tx) =>
      this.createForPublicOrderWithin(tx, input),
    );
  }

  /**
   * Delivery pago so pode ser cancelado automaticamente quando UM Pix
   * integrado explica o saldo inteiro. Dinheiro, maquininha ou mistura exige o
   * fluxo humano de estorno; inventar um provider intent seria uma mentira.
   */
  async createForPaidDeliveryWithin(
    tx: Prisma.TransactionClient,
    input: {
      tenantId: string;
      branchId: string;
      billId: string;
      deliveryOrderId: string;
      paidCents: number;
      reason: string;
      createdBy: string;
    },
  ) {
    const charges = await tx.$queryRaw<LockedCharge[]>(Prisma.sql`
      SELECT
        "id", "tenantId", "branchId", "billId", "publicOrderTicketId",
        "provider", "providerChargeId", "amountCents", "status", "paidAt"
      FROM "PaymentCharge"
      WHERE "tenantId" = ${input.tenantId}
        AND "branchId" = ${input.branchId}
        AND "billId" = ${input.billId}
        -- Os DOIS trilhos, e nao a constante do provedor antigo. Com pagseguro
        -- cravado aqui, cancelar uma entrega paga no Mercado Pago nao
        -- encontrava a cobranca, caia em DELIVERY_CANCEL_REQUIRES_REFUND e
        -- mandava estornar pelo caixa — onde a outra trava recusava. O
        -- operador ficava sem nenhuma saida, com o dinheiro do cliente parado.
        AND "provider" IN ('pagseguro', 'mercadopago', 'pagbank')
        AND "status" IN (
          'PENDING'::"PaymentChargeStatus",
          'PAID'::"PaymentChargeStatus",
          'SETTLED'::"PaymentChargeStatus"
        )
      ORDER BY "createdAt" ASC, "id" ASC
      FOR UPDATE
    `);

    if (charges.length === 0 && input.paidCents === 0) return null;
    if (
      charges.length !== 1 ||
      (input.paidCents > 0 && charges[0].amountCents !== input.paidCents)
    ) {
      throw new ConflictException({
        code: 'DELIVERY_CANCEL_REQUIRES_REFUND',
        message:
          'O pagamento desta entrega nao corresponde a um unico Pix integrado totalmente estornavel. Estorne os recebimentos no caixa antes de cancelar.',
        billId: input.billId,
        paidCents: input.paidCents,
      });
    }

    return this.createWithin(tx, charges[0], {
      billId: null,
      publicOrderTicketId: null,
      deliveryOrderId: input.deliveryOrderId,
      reason: input.reason,
      createdBy: input.createdBy,
    });
  }

  /**
   * TENTAR DE NOVO — devolve o estorno morto a janela de `processDue`.
   *
   * O QUE ESTAVA FECHADO. `processDue` reivindica PENDING, RETRYING e
   * PROCESSING velho; `DEAD_LETTER` esta fora do claim de proposito (uma
   * devolucao que falhou oito vezes nao pode voltar a tentar sozinha e gastar
   * a nona no mesmo defeito). O que faltava era a porta do HUMANO: ele
   * revincula a conta do Mercado Pago, ou o PSP volta do incidente, e ai o
   * intent PODE tentar de novo — so que ninguem no sistema inteiro conseguia
   * limpar `deadLetteredAt`, e sem isso a linha ficava presa para sempre.
   *
   * AS TRES ESCRITAS QUE IMPORTAM, e nenhuma delas e cosmetica:
   *
   *   - `deadLetteredAt: null` porque a constraint `RefundIntent_terminal_shape`
   *     recusa status nao-terminal com campo terminal preenchido, e porque
   *     `attentionOf` (`payment-attention.query.ts`) le exatamente esta coluna
   *     para decidir que o dinheiro esta preso;
   *   - `attempts: 0` porque o teto e `attempts >= MAX_ATTEMPTS`. Sem zerar, a
   *     primeira falha re-mata o intent no mesmo segundo e o operador conclui,
   *     com razao, que o botao nao faz nada;
   *   - `nextAttemptAt: now` porque a janela do claim e `nextAttemptAt <= now`.
   *
   * `lastErrorCode` NAO e apagado: ele e o registro de como o estorno morreu, e
   * o proximo humano precisa dele para saber se a causa foi mesmo removida.
   */
  async redriveDeadLetter(
    user: JwtPayload,
    id: string,
    input: { confirmation: string; reason: string },
  ) {
    const reason = this.assertDeadLetterCommand(
      id,
      `REDRIVE:REFUND:${id}`,
      input,
    );
    const branchId = this.requireBranch(user);
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      const intent = await this.findDeadLetterWithin(tx, user, branchId, id);
      await this.auditDeadLetterWithin(tx, user, branchId, intent, {
        action: 'payment.refund.dead_letter_redriven',
        reason,
        after: {
          status: RefundIntentStatus.PENDING,
          attempts: 0,
          nextAttemptAt: now.toISOString(),
        },
      });

      const updated = await tx.refundIntent.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          branchId,
          status: RefundIntentStatus.DEAD_LETTER,
        },
        data: {
          status: RefundIntentStatus.PENDING,
          attempts: 0,
          nextAttemptAt: now,
          deadLetteredAt: null,
          outcome: null,
          completedAt: null,
          lockedAt: null,
          lockedBy: null,
        },
      });
      if (updated.count !== 1) throw this.deadLetterRace();

      await this.appendOutboxWithin(
        tx,
        intent,
        'payment.refund.dead_letter_redriven',
        {
          refundIntentId: intent.id,
          paymentChargeId: intent.paymentChargeId,
          amountCents: intent.amountCents,
          status: RefundIntentStatus.PENDING,
          previousAttempts: intent.attempts,
        },
      );
      const alertsResolved = await this.closeDeadLetterAlertWithin(
        tx,
        user,
        branchId,
        id,
        'Estorno recolocado na fila pelo operador.',
      );

      return {
        refundIntentId: intent.id,
        status: RefundIntentStatus.PENDING,
        outcome: null,
        deadLetteredAt: null,
        nextAttemptAt: now.toISOString(),
        alertsResolved,
      };
    });
  }

  /**
   * ENCERRAR SEM DEVOLVER — o caso real dos estornos presos hoje.
   *
   * O operador deve conferir a ausencia de captura no provedor antes de usar
   * este caminho. Expiracao local ou falta de providerChargeId nao comprovam
   * isso. A declaracao tambem nao pode contrariar evidencia local de pagamento:
   * a cobranca e relida sob lock antes de encerrar a intencao e o alerta.
   *
   * O DESFECHO NAO E INVENTADO AQUI. `NOT_CAPTURED` ja e o que o worker escreve
   * quando o PROVEDOR confirma que nao capturou (`resolveMercadoPagoRefund`), e
   * ja e o unico desfecho que nao toca o razao — repare em `executeClaimed`:
   * `bills.reversePayment` so e chamado com `outcome === REFUNDED`. Este metodo
   * apenas permite que um humano declare o mesmo fato quando o PSP nao
   * respondeu de forma conclusiva em oito tentativas.
   *
   * O QUE ESTE CAMINHO SE RECUSA A ESCREVER: `providerReceiptDigest` e
   * `providerRefundId`. Os dois sao PROVA vinda do provedor, e aqui nao houve
   * chamada de rede nenhuma. Fabrica-los seria falsificar exatamente o recibo
   * que `RefundIntent_receipt_digest_shape` existe para guardar. O rastro deste
   * encerramento e outro, e esta em `AuditLog` com o nome de quem clicou.
   *
   * NAO EXISTE opcao "ja devolvi por fora": ela pareceria simetrica e nao e.
   * Marcar `REFUNDED` sem reverter o razao criaria um estorno que os relatorios
   * contam e o livro caixa nao — a divergencia que este modulo inteiro existe
   * para impedir. Quem devolveu por fora registra o estorno no caixa, pelo
   * caminho que mexe no razao.
   */
  async closeDeadLetter(
    user: JwtPayload,
    id: string,
    input: {
      confirmation: string;
      reason: string;
      closeReason: RefundDeadLetterCloseReason;
    },
  ) {
    if (!REFUND_DEAD_LETTER_CLOSE_REASONS.includes(input.closeReason)) {
      throw new ForbiddenException(
        'Motivo de encerramento fora do vocabulario declarado.',
      );
    }
    const reason = this.assertDeadLetterCommand(
      id,
      `CLOSE:REFUND:${id}`,
      input,
    );
    const branchId = this.requireBranch(user);
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      const intent = await this.findDeadLetterWithin(tx, user, branchId, id);
      await this.assertUncapturedChargeWithin(tx, intent);
      await this.auditDeadLetterWithin(tx, user, branchId, intent, {
        action: 'payment.refund.dead_letter_closed',
        reason,
        closeReason: input.closeReason,
        after: {
          status: RefundIntentStatus.SUCCEEDED,
          outcome: RefundIntentOutcome.NOT_CAPTURED,
          completedAt: now.toISOString(),
        },
      });

      const updated = await tx.refundIntent.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          branchId,
          status: RefundIntentStatus.DEAD_LETTER,
        },
        data: {
          status: RefundIntentStatus.SUCCEEDED,
          outcome: RefundIntentOutcome.NOT_CAPTURED,
          completedAt: now,
          deadLetteredAt: null,
          // Zero DECLARADO e diferente de nulo: afirma "nenhum centavo voltou",
          // enquanto nulo diria "ainda nao sei".
          providerRefundedCents: 0,
          lockedAt: null,
          lockedBy: null,
        },
      });
      if (updated.count !== 1) throw this.deadLetterRace();

      await this.appendOutboxWithin(
        tx,
        intent,
        'payment.refund.dead_letter_closed',
        {
          refundIntentId: intent.id,
          paymentChargeId: intent.paymentChargeId,
          amountCents: intent.amountCents,
          status: RefundIntentStatus.SUCCEEDED,
          outcome: RefundIntentOutcome.NOT_CAPTURED,
          closeReason: input.closeReason,
        },
      );
      const alertsResolved = await this.closeDeadLetterAlertWithin(
        tx,
        user,
        branchId,
        id,
        'Estorno encerrado pelo operador sem devolucao: nada foi capturado.',
      );

      return {
        refundIntentId: intent.id,
        status: RefundIntentStatus.SUCCEEDED,
        outcome: RefundIntentOutcome.NOT_CAPTURED,
        deadLetteredAt: null,
        closeReason: input.closeReason,
        alertsResolved,
      };
    });
  }

  /**
   * CONCILIAR UM ESTORNO MORTO COM A PROVA DO PROVEDOR — sem mover dinheiro.
   *
   * E o par de `closeDeadLetter` para quem LEU o PSP: a disposicao dos
   * estornos mortos (`refund-dead-letter-disposition.ts`) consulta o provedor
   * so com GET, classifica, e so os dois desfechos que nao pedem dinheiro novo
   * chegam aqui:
   *
   *   - `NEVER_CHARGED`: o provedor diz que nada foi capturado. Mesmo desfecho
   *     de `closeDeadLetter` (`NOT_CAPTURED`, zero devolvido) e a MESMA trava
   *     local (`assertUncapturedChargeWithin`): a prova externa nao passa por
   *     cima de evidencia de pagamento no nosso banco;
   *   - `ALREADY_REFUNDED_AT_PSP`: o provedor ja devolveu o valor inteiro. O
   *     desfecho e `REFUNDED` com o comprovante lido e, se a cobranca e de uma
   *     conta, a compensacao no razao pela MESMA chave do worker
   *     (`refund-intent:{id}`), entao repetir e replay e nunca um segundo
   *     lancamento. Razao com estorno de outra origem nao e decidido aqui.
   *
   * O QUE ESTE METODO NUNCA FAZ: chamar o provedor. A prova chega pronta e o
   * digest gravado e o dela; quem chama e responsavel por ter lido com GET.
   * NOT_REFUNDED e UNKNOWN nao tem porta aqui — sao decisao de um humano.
   */
  async reconcileDeadLetterFromProvider(input: {
    tenantId: string;
    branchId: string;
    refundIntentId: string;
    operator: string;
    reason: string;
    evidence: RefundDeadLetterProviderEvidence;
  }) {
    const { evidence } = input;
    if (
      !REFUND_DEAD_LETTER_PROVIDER_RECONCILIATIONS.includes(
        evidence.classification,
      )
    ) {
      throw new ForbiddenException(
        'Somente NEVER_CHARGED ou ALREADY_REFUNDED_AT_PSP podem ser conciliados.',
      );
    }
    const reason = input.reason?.trim() ?? '';
    const operator = input.operator?.trim() ?? '';
    if (reason.length < 8 || reason.length > 200 || !operator) {
      throw new ForbiddenException(
        'Informe operador e motivo (8 a 200 caracteres) para conciliar.',
      );
    }
    const refunded = evidence.classification === 'ALREADY_REFUNDED_AT_PSP';
    if (
      refunded
        ? !evidence.providerChargeId || !evidence.providerRefundId
        : evidence.refundedCents !== 0 || evidence.providerRefundId !== null
    ) {
      throw this.reconciliationEvidenceMismatch();
    }

    const actor: JwtPayload = {
      ...this.refundActor(input.tenantId, input.branchId),
      sub: REFUND_DISPOSITION_ACTOR,
    };
    const preflight = await this.prisma.refundIntent.findFirst({
      where: {
        id: input.refundIntentId,
        tenantId: input.tenantId,
        branchId: input.branchId,
        status: RefundIntentStatus.DEAD_LETTER,
      },
    });
    if (!preflight) {
      throw new NotFoundException('Estorno em dead-letter nao encontrado.');
    }
    const charge = await this.prisma.paymentCharge.findFirst({
      where: {
        id: preflight.paymentChargeId,
        tenantId: input.tenantId,
        branchId: input.branchId,
      },
    });
    if (
      !charge ||
      charge.provider !== preflight.provider ||
      charge.amountCents !== preflight.amountCents
    ) {
      throw this.reconciliationEvidenceMismatch();
    }

    let ledgerReversed = false;
    if (refunded) {
      const knownChargeId =
        preflight.providerChargeId ?? charge.providerChargeId;
      if (
        evidence.refundedCents !== preflight.amountCents ||
        (knownChargeId !== null && knownChargeId !== evidence.providerChargeId)
      ) {
        throw this.reconciliationEvidenceMismatch();
      }
      if (charge.billId) {
        const payment = await this.ledgerPaymentForCharge(preflight, charge.id);
        const ownKey = `refund-intent:${preflight.id}`;
        const foreignReversals = (payment?.reversals ?? []).filter(
          (reversal) => reversal.idempotencyKey !== ownKey,
        );
        if (!payment || foreignReversals.length > 0) {
          throw new ConflictException({
            code: 'REFUND_RECONCILIATION_REQUIRES_LEDGER_REVIEW',
            message:
              'O razao desta cobranca nao tem o pagamento ou ja tem estorno de outra origem. Concilie o caixa antes.',
          });
        }
        const own = payment.reversals.find(
          (reversal) => reversal.idempotencyKey === ownKey,
        );
        if (own) {
          // A compensacao deste intent ja foi lancada (pelo worker, antes de
          // morrer): conferida pelo valor, nunca lancada de novo.
          if (own.amountCents !== preflight.amountCents) {
            throw this.reconciliationEvidenceMismatch();
          }
        } else {
          await this.bills.reversePayment(
            this.refundActor(input.tenantId, input.branchId),
            charge.billId,
            payment.id,
            {
              kind: PaymentReversalKind.REFUND,
              amountCents: preflight.amountCents,
              reason: preflight.reason,
              providerReference: evidence.providerRefundId ?? undefined,
            },
            ownKey,
          );
          ledgerReversed = true;
        }
      }
    }

    const outcome = refunded
      ? RefundIntentOutcome.REFUNDED
      : RefundIntentOutcome.NOT_CAPTURED;
    const receiptDigest = this.receiptDigest({
      provider: preflight.provider,
      providerChargeId: evidence.providerChargeId,
      providerRefundId: evidence.providerRefundId,
      providerStatus: evidence.providerStatus,
      refundedCents: evidence.refundedCents,
      outcome,
      evidenceKind: evidence.evidenceKind,
      observedAt: evidence.observedAt.toISOString(),
    });
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      const intent = await this.findDeadLetterWithin(
        tx,
        actor,
        input.branchId,
        input.refundIntentId,
      );
      if (refunded) {
        await this.closeRefundedChargeWithin(tx, preflight, charge);
      } else {
        await this.assertUncapturedChargeWithin(tx, intent);
      }
      await tx.auditLog.create({
        data: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          userId: REFUND_DISPOSITION_ACTOR,
          action: 'payment.refund.dead_letter_reconciled',
          entity: REFUND_AGGREGATE,
          entityId: intent.id,
          before: {
            status: RefundIntentStatus.DEAD_LETTER,
            attempts: intent.attempts,
            lastErrorCode: intent.lastErrorCode,
            deadLetteredAt: intent.deadLetteredAt?.toISOString() ?? null,
          },
          after: {
            status: RefundIntentStatus.SUCCEEDED,
            outcome,
            providerRefundedCents: evidence.refundedCents,
            completedAt: now.toISOString(),
          },
          metadata: {
            reason,
            operator: operator.slice(0, 120),
            classification: evidence.classification,
            evidenceKind: evidence.evidenceKind,
            providerStatus: evidence.providerStatus.slice(0, 120),
            observedAt: evidence.observedAt.toISOString(),
            receiptDigest,
            ledgerReversed,
            amountCents: intent.amountCents,
            provider: intent.provider,
            providerMoneyMovement: false,
          },
        },
      });

      const updated = await tx.refundIntent.updateMany({
        where: {
          id: intent.id,
          tenantId: input.tenantId,
          branchId: input.branchId,
          status: RefundIntentStatus.DEAD_LETTER,
        },
        data: {
          status: RefundIntentStatus.SUCCEEDED,
          outcome,
          completedAt: now,
          deadLetteredAt: null,
          providerChargeId:
            evidence.providerChargeId ?? preflight.providerChargeId,
          providerRefundId: evidence.providerRefundId,
          providerReceiptDigest: receiptDigest,
          providerRefundedCents: evidence.refundedCents,
          providerConfirmedAt: evidence.observedAt,
          lockedAt: null,
          lockedBy: null,
        },
      });
      if (updated.count !== 1) throw this.deadLetterRace();

      await this.appendOutboxWithin(
        tx,
        intent,
        'payment.refund.dead_letter_reconciled',
        {
          refundIntentId: intent.id,
          paymentChargeId: intent.paymentChargeId,
          amountCents: intent.amountCents,
          status: RefundIntentStatus.SUCCEEDED,
          outcome,
          classification: evidence.classification,
        },
      );
      const alertsResolved = await this.closeDeadLetterAlertWithin(
        tx,
        actor,
        input.branchId,
        intent.id,
        refunded
          ? 'Estorno conciliado: o provedor ja tinha devolvido o valor.'
          : 'Estorno conciliado: o provedor confirma que nada foi cobrado.',
      );

      return {
        refundIntentId: intent.id,
        status: RefundIntentStatus.SUCCEEDED,
        outcome,
        classification: evidence.classification,
        ledgerReversed,
        alertsResolved,
      };
    });
  }

  /**
   * A cobranca do link publico devolvida no PSP sai de PAID/SETTLED/PENDING
   * para CANCELLED, como no worker. Ja terminal sem dinheiro (EXPIRED, FAILED,
   * CANCELLED) fica como esta; disputa/chargeback nao e decidido aqui.
   */
  /**
   * ENCERRAR UM ESTORNO MORTO PELA DECLARACAO DO DONO — quando ler o PSP e
   * impossivel, e so entao.
   *
   * Existe para um caso medido: cobrancas de cartao do link publico que nunca
   * receberam id do provedor e cuja conta recebedora original nao tem mais
   * credencial (recibo de 23/09/2026). Nenhuma leitura do PSP e possivel na
   * conta certa, e perguntar a outra conta seria pior que nao perguntar.
   *
   * A declaracao NAO e prova do provedor, e este metodo nao finge que e:
   *   - nao grava `providerReceiptDigest` nem `providerConfirmedAt` (os dois
   *     sao prova vinda do PSP, como em `closeDeadLetter`);
   *   - passa pela MESMA trava local de `closeDeadLetter`
   *     (`assertUncapturedChargeWithin`): qualquer sinal de pagamento no nosso
   *     banco recusa, com declaracao ou sem;
   *   - grava na auditoria o SHA-256 do arquivo da declaracao, quem rodou, o
   *     motivo e por que o PSP nao pode ser lido.
   * O desfecho e o mesmo de "nada capturado" (`NOT_CAPTURED`, zero
   * devolvido), que por construcao nao toca o razao nem o provedor.
   */
  async closeDeadLetterByOwnerAttestation(input: {
    tenantId: string;
    branchId: string;
    refundIntentId: string;
    operator: string;
    reason: string;
    attestation: RefundDeadLetterOwnerAttestation;
  }) {
    const { attestation } = input;
    const reason = input.reason?.trim() ?? '';
    const operator = input.operator?.trim() ?? '';
    if (reason.length < 8 || reason.length > 200 || !operator) {
      throw new ForbiddenException(
        'Informe operador e motivo (8 a 200 caracteres) para encerrar.',
      );
    }
    if (
      !/^[0-9a-f]{64}$/.test(attestation.statementSha256) ||
      !Number.isInteger(attestation.statementBytes) ||
      attestation.statementBytes <= 0 ||
      !OWNER_ATTESTATION_PROVIDER_BLOCKS.includes(
        attestation.providerReadBlockedBy,
      )
    ) {
      throw new ForbiddenException(
        'Declaracao do dono invalida ou PSP legivel: use a conciliacao com prova do provedor.',
      );
    }
    const actor: JwtPayload = {
      ...this.refundActor(input.tenantId, input.branchId),
      sub: REFUND_DISPOSITION_ACTOR,
    };
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      const intent = await this.findDeadLetterWithin(
        tx,
        actor,
        input.branchId,
        input.refundIntentId,
      );
      await this.assertUncapturedChargeWithin(tx, intent);
      await tx.auditLog.create({
        data: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          userId: REFUND_DISPOSITION_ACTOR,
          action: 'payment.refund.dead_letter_owner_attested',
          entity: REFUND_AGGREGATE,
          entityId: intent.id,
          before: {
            status: RefundIntentStatus.DEAD_LETTER,
            attempts: intent.attempts,
            lastErrorCode: intent.lastErrorCode,
            deadLetteredAt: intent.deadLetteredAt?.toISOString() ?? null,
          },
          after: {
            status: RefundIntentStatus.SUCCEEDED,
            outcome: RefundIntentOutcome.NOT_CAPTURED,
            providerRefundedCents: 0,
            completedAt: now.toISOString(),
          },
          metadata: {
            reason,
            operator: operator.slice(0, 120),
            classification: 'OWNER_ATTESTED_NO_CHARGE',
            evidenceKind: 'OWNER_ATTESTATION',
            ownerStatementSha256: attestation.statementSha256,
            ownerStatementBytes: attestation.statementBytes,
            providerReadBlockedBy: attestation.providerReadBlockedBy,
            providerRead: false,
            providerMoneyMovement: false,
            amountCents: intent.amountCents,
            provider: intent.provider,
          },
        },
      });

      const updated = await tx.refundIntent.updateMany({
        where: {
          id: intent.id,
          tenantId: input.tenantId,
          branchId: input.branchId,
          status: RefundIntentStatus.DEAD_LETTER,
        },
        data: {
          status: RefundIntentStatus.SUCCEEDED,
          outcome: RefundIntentOutcome.NOT_CAPTURED,
          completedAt: now,
          deadLetteredAt: null,
          // Zero DECLARADO pelo dono; sem recibo do provedor.
          providerRefundedCents: 0,
          lockedAt: null,
          lockedBy: null,
        },
      });
      if (updated.count !== 1) throw this.deadLetterRace();

      await this.appendOutboxWithin(
        tx,
        intent,
        'payment.refund.dead_letter_owner_attested',
        {
          refundIntentId: intent.id,
          paymentChargeId: intent.paymentChargeId,
          amountCents: intent.amountCents,
          status: RefundIntentStatus.SUCCEEDED,
          outcome: RefundIntentOutcome.NOT_CAPTURED,
          evidenceKind: 'OWNER_ATTESTATION',
        },
      );
      const alertsResolved = await this.closeDeadLetterAlertWithin(
        tx,
        actor,
        input.branchId,
        intent.id,
        'Estorno encerrado pela declaracao do dono: o sistema nunca registrou cobranca.',
      );

      return {
        refundIntentId: intent.id,
        status: RefundIntentStatus.SUCCEEDED,
        outcome: RefundIntentOutcome.NOT_CAPTURED,
        classification: 'OWNER_ATTESTED_NO_CHARGE' as const,
        alertsResolved,
      };
    });
  }

  private async closeRefundedChargeWithin(
    tx: Prisma.TransactionClient,
    intent: { paymentChargeId: string; tenantId: string; branchId: string },
    charge: { publicOrderTicketId: string | null; billId: string | null },
  ): Promise<void> {
    const [locked] = await tx.$queryRaw<Array<{ status: string }>>(Prisma.sql`
      SELECT "status"
      FROM "PaymentCharge"
      WHERE "id" = ${intent.paymentChargeId}
        AND "tenantId" = ${intent.tenantId}
        AND "branchId" = ${intent.branchId}
      FOR UPDATE
    `);
    if (!locked || ['DISPUTED', 'CHARGED_BACK'].includes(locked.status)) {
      throw this.reconciliationEvidenceMismatch();
    }
    if (
      charge.publicOrderTicketId &&
      !charge.billId &&
      ['PENDING', 'PAID', 'SETTLED'].includes(locked.status)
    ) {
      await tx.paymentCharge.updateMany({
        where: {
          id: intent.paymentChargeId,
          tenantId: intent.tenantId,
          branchId: intent.branchId,
          status: locked.status as 'PENDING' | 'PAID' | 'SETTLED',
        },
        data: { status: 'CANCELLED', settleError: null },
      });
    }
  }

  private reconciliationEvidenceMismatch(): ConflictException {
    return new ConflictException({
      code: 'REFUND_RECONCILIATION_EVIDENCE_MISMATCH',
      message:
        'A prova do provedor nao corresponde a esta cobranca. Nada foi alterado.',
    });
  }

  private async assertUncapturedChargeWithin(
    tx: Prisma.TransactionClient,
    intent: {
      paymentChargeId: string;
      tenantId: string;
      branchId: string;
      provider: string;
      amountCents: number;
      providerRefundedCents: number | null;
    },
  ) {
    // Only Charge -> RefundIntent are locked here; no Bill/Table/Order is
    // acquired afterwards. Settlement or a webhook that already holds the
    // charge lock completes before this snapshot is accepted.
    const [charge] = await tx.$queryRaw<
      Array<{
        provider: string;
        amountCents: number;
        status: string;
        paidAt: Date | null;
        settledAt: Date | null;
      }>
    >(Prisma.sql`
      SELECT "provider", "amountCents", "status", "paidAt", "settledAt"
      FROM "PaymentCharge"
      WHERE "id" = ${intent.paymentChargeId}
        AND "tenantId" = ${intent.tenantId}
        AND "branchId" = ${intent.branchId}
      FOR UPDATE
    `);
    const conflictingCharge =
      !charge ||
      charge.provider !== intent.provider ||
      charge.amountCents !== intent.amountCents ||
      !['EXPIRED', 'FAILED', 'CANCELLED'].includes(charge.status) ||
      charge.paidAt !== null ||
      charge.settledAt !== null ||
      (intent.providerRefundedCents ?? 0) > 0;
    const journal = conflictingCharge
      ? null
      : await tx.idempotencyKey.findFirst({
          where: {
            tenantId: intent.tenantId,
            branchId: intent.branchId,
            scope: MONEY_COMMAND_SCOPES.legacyRegisterPayment,
            key: `payment-charge:${intent.paymentChargeId}`,
          },
          select: { id: true },
        });
    const payment = journal
      ? await tx.externalPaymentRecord.findFirst({
          where: {
            tenantId: intent.tenantId,
            branchId: intent.branchId,
            idempotencyKeyId: journal.id,
          },
          select: { id: true },
        })
      : null;
    // The immutable payment remains evidence of capture even after a reversal
    // or inconsistent legacy timestamps; it must never become NOT_CAPTURED.
    if (conflictingCharge || payment) {
      throw new ConflictException({
        code: 'REFUND_NO_CAPTURE_DECLARATION_CONFLICT',
        message:
          'A cobranca esta pendente, tem registro de pagamento ou mudou de identidade. Concilie com o provedor antes de encerrar o estorno.',
      });
    }
  }

  /**
   * Confirmacao DERIVADA e motivo com piso — a disciplina copiada de
   * `OutboxService.redriveDeadLetter`.
   *
   * A confirmacao nao e senha: e a prova de que quem chamou leu QUAL linha vai
   * mexer. Um corpo generico ("{confirm:true}") serviria para qualquer estorno
   * do sistema, e o dia em que a tela mandar o id errado ninguem descobre.
   */
  private assertDeadLetterCommand(
    id: string,
    expected: string,
    input: { confirmation: string; reason: string },
  ): string {
    if (!id || input.confirmation !== expected) {
      throw new ForbiddenException('Confirmacao invalida para este estorno.');
    }
    const reason = input.reason?.trim() ?? '';
    if (reason.length < 8 || reason.length > 200) {
      throw new ForbiddenException(
        'Descreva o motivo em pelo menos 8 caracteres.',
      );
    }
    return reason;
  }

  private requireBranch(user: JwtPayload): string {
    if (!user.branchId) {
      throw new BadRequestException('Usuario sem filial ativa.');
    }
    return user.branchId;
  }

  private deadLetterRace(): ConflictException {
    return new ConflictException({
      code: 'REFUND_DEAD_LETTER_CHANGED',
      message:
        'Este estorno mudou de estado enquanto voce decidia. Recarregue a ocorrencia.',
    });
  }

  private async findDeadLetterWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    branchId: string,
    id: string,
  ) {
    const intent = await tx.refundIntent.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId,
        status: RefundIntentStatus.DEAD_LETTER,
      },
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        paymentChargeId: true,
        amountCents: true,
        provider: true,
        attempts: true,
        lastErrorCode: true,
        deadLetteredAt: true,
        providerRefundedCents: true,
      },
    });
    if (!intent) {
      throw new NotFoundException('Estorno em dead-letter nao encontrado.');
    }
    return intent;
  }

  /** Rastro ANTES da mutacao: acao de dinheiro sem nome nao pode existir. */
  private auditDeadLetterWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    branchId: string,
    intent: {
      id: string;
      attempts: number;
      lastErrorCode: string | null;
      deadLetteredAt: Date | null;
      amountCents: number;
      provider: string;
    },
    entry: {
      action: string;
      reason: string;
      closeReason?: RefundDeadLetterCloseReason;
      after: Prisma.InputJsonObject;
    },
  ) {
    return tx.auditLog.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: entry.action,
        entity: REFUND_AGGREGATE,
        entityId: intent.id,
        before: {
          status: RefundIntentStatus.DEAD_LETTER,
          attempts: intent.attempts,
          lastErrorCode: intent.lastErrorCode,
          deadLetteredAt: intent.deadLetteredAt?.toISOString() ?? null,
        },
        after: entry.after,
        metadata: {
          reason: entry.reason,
          ...(entry.closeReason ? { closeReason: entry.closeReason } : {}),
          amountCents: intent.amountCents,
          provider: intent.provider,
        },
      },
    });
  }

  /**
   * O AVISO FECHA JUNTO COM A CAUSA, na mesma transacao.
   *
   * Sem isto o operador faria a acao de verdade e o cartao critico continuaria
   * aberto, obrigando um segundo clique em "Marcar resolvida" que ele nao tem
   * como adivinhar que precisa dar. `updateMany` (e nao `update`) porque o alvo
   * e "todo alerta ainda ativo sobre este estorno": se dois nasceram, os dois
   * fecham, e se nenhum existe a conta e zero em vez de excecao.
   *
   * `autoResolved: false` de proposito — quem resolveu foi uma pessoa, com nome
   * gravado. A tela mostra "Resolvida automaticamente" so quando o motor fecha
   * sozinho, e essa distincao e a diferenca entre uma trilha util e um carimbo.
   */
  private async closeDeadLetterAlertWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    branchId: string,
    refundIntentId: string,
    resolvedReason: string,
  ): Promise<number> {
    const now = new Date();
    const closed = await tx.operationalAlert.updateMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        type: PAYMENT_REFUND_DEAD_LETTER,
        entityId: refundIntentId,
        status: { in: [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED] },
      },
      data: {
        status: AlertStatus.RESOLVED,
        resolvedBy: user.sub,
        resolvedAt: now,
        autoResolved: false,
        resolvedReason,
      },
    });
    return closed.count;
  }

  /** Claim global com SKIP LOCKED; o I/O do PSP acontece fora da transacao. */
  async processDue(limit = 10): Promise<RefundIntentBatchResult> {
    const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), MAX_BATCH);
    if (!this.providerEnabled()) {
      return { claimed: 0, succeeded: 0, retried: 0, deadLettered: 0 };
    }

    const workerId = `refund-${process.pid}-${randomUUID()}`;
    const now = new Date();
    const staleBefore = new Date(now.getTime() - CLAIM_STALE_MS);
    const claimed = await this.tenantContext.runWithSystemScope(
      {
        name: 'payment-reconciliation-sweep',
        owner: 'RefundIntentService.processDue',
        reason: 'Claim global allowlisted do worker PX-02',
      },
      () =>
        this.prisma.$transaction((tx) =>
          tx.$queryRaw<ClaimedRefund[]>(Prisma.sql`
            WITH candidates AS (
              SELECT "id"
              FROM "RefundIntent"
              WHERE (
                ("status" IN (
                  'PENDING'::"RefundIntentStatus",
                  'RETRYING'::"RefundIntentStatus"
                ) AND "nextAttemptAt" <= ${now})
                OR
                ("status" = 'PROCESSING'::"RefundIntentStatus"
                  AND "lockedAt" < ${staleBefore})
              )
              ORDER BY "nextAttemptAt" ASC, "createdAt" ASC, "id" ASC
              FOR UPDATE SKIP LOCKED
              LIMIT ${safeLimit}
            )
            UPDATE "RefundIntent" AS intent
            SET
              "status" = 'PROCESSING'::"RefundIntentStatus",
              "attempts" = intent."attempts" + 1,
              "lockedAt" = ${now},
              "lockedBy" = ${workerId},
              "updatedAt" = ${now}
            FROM candidates
            WHERE intent."id" = candidates."id"
            RETURNING
              intent."id", intent."tenantId", intent."branchId",
              intent."paymentChargeId", intent."deliveryOrderId",
              intent."publicOrderTicketId", intent."reason",
              intent."amountCents", intent."provider",
              intent."providerChargeId", intent."attempts", intent."lockedBy"
          `),
        ),
    );

    const result: RefundIntentBatchResult = {
      claimed: claimed.length,
      succeeded: 0,
      retried: 0,
      deadLettered: 0,
    };
    for (const intent of claimed) {
      try {
        await this.tenantContext.runWithTenantScope(
          {
            tenantId: intent.tenantId,
            branchId: intent.branchId,
            source: 'internal',
          },
          () => this.executeClaimed(intent),
        );
        result.succeeded += 1;
      } catch (error) {
        const terminal = await this.recordFailure(intent, error);
        if (terminal) result.deadLettered += 1;
        else result.retried += 1;
      }
    }
    return result;
  }

  private async createWithin(
    tx: Prisma.TransactionClient,
    charge: LockedCharge,
    origin: {
      billId: string | null;
      deliveryOrderId: string | null;
      publicOrderTicketId: string | null;
      reason: string;
      createdBy: string;
    },
  ) {
    const existing = await tx.refundIntent.findUnique({
      where: {
        tenantId_branchId_paymentChargeId: {
          tenantId: charge.tenantId,
          branchId: charge.branchId,
          paymentChargeId: charge.id,
        },
      },
    });
    if (existing) return existing;

    const createdAt = new Date();
    const intent = await tx.refundIntent.create({
      data: {
        tenantId: charge.tenantId,
        branchId: charge.branchId,
        paymentChargeId: charge.id,
        billId: origin.billId,
        deliveryOrderId: origin.deliveryOrderId,
        publicOrderTicketId: origin.publicOrderTicketId,
        commandId: `refund:${charge.id}`,
        reason: origin.reason.trim().slice(0, 280),
        amountCents: charge.amountCents,
        provider: charge.provider,
        providerChargeId: charge.providerChargeId,
        createdBy: origin.createdBy,
        createdAt,
        // `@updatedAt` e preenchido pelo Prisma, mas nao tem DEFAULT no banco.
        // Deixar explicito preserva o contrato da migration para qualquer
        // cliente N-1 que atravesse esta unica porta durante o rolling deploy.
        updatedAt: createdAt,
      },
    });
    await this.appendOutboxWithin(tx, intent, 'payment.refund.requested', {
      refundIntentId: intent.id,
      paymentChargeId: intent.paymentChargeId,
      amountCents: intent.amountCents,
      status: intent.status,
    });
    return intent;
  }

  /**
   * O DESFECHO DE UM ESTORNO NO MERCADO PAGO.
   *
   * Espelha a logica do PagBank sem espelhar a FORMA dela, porque os dois
   * modelos sao diferentes de verdade: la o pedido e a cobranca sao entidades
   * separadas e o que se cancela e a segunda; aqui o pagamento e um so e o
   * estorno e um recurso filho dele.
   *
   * A ordem das tres perguntas e a mesma, e ela importa: primeiro "ja foi
   * estornado?" (para a retentativa de uma resposta perdida nao devolver duas
   * vezes), depois "esta pago?" (o unico caso que devolve dinheiro), e so entao
   * "morreu sem capturar?" (que fecha o intent sem mover centavo).
   */
  private async resolveMercadoPagoRefund(
    intent: ClaimedRefund,
    charge: {
      id: string;
      tenantId: string;
      branchId: string;
      accountRef: string | null;
      environment: string;
      amountCents: number;
      providerChargeId: string | null;
      paidAt: Date | null;
      status: string;
    },
    providerChargeId: string,
    antesDeDevolver?: () => Promise<void>,
  ): Promise<{
    outcome: RefundIntentOutcome;
    providerRefundId: string;
    refundedCents: number;
    providerStatus: string;
  }> {
    if (!this.pixProviders) {
      throw new RefundWorkerError('REFUND_PROVIDER_UNSUPPORTED');
    }
    let provedor: PixOnlineProvider;
    try {
      provedor = await this.pixProviders.for({
        tenantId: charge.tenantId,
        branchId: charge.branchId,
      });
    } catch {
      /*
       * Vinculo revogado depois da cobranca. NAO e desfecho: e ausencia de
       * caminho. O intent volta para retentativa, porque o lojista pode
       * reautorizar em um clique e o dinheiro do cliente continua la.
       */
      throw new RefundWorkerError('REFUND_PROVIDER_UNSUPPORTED');
    }

    if (
      provedor.provider !== MERCADOPAGO_PROVIDER ||
      !charge.accountRef ||
      provedor.accountRef !== charge.accountRef ||
      provedor.environment !== charge.environment
    ) {
      throw new RefundWorkerError('REFUND_PROVIDER_ACCOUNT_CHANGED');
    }
    if (
      intent.amountCents !== charge.amountCents ||
      (charge.providerChargeId !== null &&
        charge.providerChargeId !== providerChargeId)
    ) {
      throw new RefundWorkerError('REFUND_PROVIDER_RECEIPT_MISMATCH');
    }

    const consulted = await provedor.consultCharge(providerChargeId, {
      referenceId: charge.id,
      amountCents: charge.amountCents,
    });
    if (consulted.providerChargeId !== providerChargeId) {
      throw new RefundWorkerError('REFUND_PROVIDER_RECEIPT_MISMATCH');
    }

    if (consulted.refundedChargeId) {
      /*
       * JA ESTORNADO. O comprovante e conferido POR CENTAVO antes de virar
       * linha no razao — sem isso, a retentativa de uma resposta perdida
       * aceitaria como prova um estorno de OUTRO valor.
       */
      if (
        consulted.refundedChargeId !== providerChargeId ||
        consulted.refundedCents !== intent.amountCents
      ) {
        throw new RefundWorkerError('REFUND_PROVIDER_RECEIPT_MISMATCH');
      }
      return {
        outcome: RefundIntentOutcome.REFUNDED,
        providerRefundId: consulted.refundedChargeId,
        refundedCents: consulted.refundedCents,
        providerStatus: consulted.providerStatus,
      };
    }

    /*
     * DEVOLUCAO JA COMECADA NO PROVEDOR, MAS NAO INTEIRA — nunca mandar outra.
     *
     * `refunded` so aparece quando o pagamento foi devolvido por inteiro. A
     * devolucao PARCIAL feita no painel deixa o pagamento `approved` com
     * `transaction_amount_refunded > 0` (limite registrado em
     * docs/runbooks/chargeback.md), e a devolucao ainda em andamento aparece
     * so na lista `refunds`. Nos dois casos o ramo "pago" abaixo mandaria um
     * POST do valor inteiro por cima do que ja saiu. Retentavel de proposito:
     * a devolucao em andamento termina e a proxima consulta ve `refunded`; a
     * parcial nunca termina sozinha e morre na fila para um humano decidir.
     */
    if (
      (consulted.refundedCents ?? 0) > 0 ||
      (consulted.providerRefundCount ?? 0) > 0
    ) {
      throw new RefundWorkerError('REFUND_PROVIDER_REFUND_ALREADY_STARTED');
    }

    if (consulted.paid && consulted.refundableChargeId) {
      if (
        consulted.refundableChargeId !== providerChargeId ||
        consulted.paidCents !== charge.amountCents
      ) {
        throw new RefundWorkerError('REFUND_PROVIDER_RECEIPT_MISMATCH');
      }
      await antesDeDevolver?.();
      const refund = await provedor.refundPixCharge({
        refundableChargeId: consulted.refundableChargeId,
        amountCents: intent.amountCents,
        // A MESMA chave do trilho antigo: o intent e a identidade do estorno,
        // e ela nao pode mudar por causa do provedor.
        idempotencyKey: `refund-intent:${intent.id}`,
      });
      if (
        !refund.providerRefundId ||
        refund.refundedCents !== intent.amountCents
      ) {
        throw new RefundWorkerError('REFUND_PROVIDER_RECEIPT_MISMATCH');
      }
      if (refund.status !== 'approved') {
        throw new RefundWorkerError('REFUND_PROVIDER_NOT_TERMINAL');
      }
      return {
        outcome: RefundIntentOutcome.REFUNDED,
        providerRefundId: refund.providerRefundId,
        refundedCents: refund.refundedCents,
        providerStatus: refund.status,
      };
    }

    if (
      this.isProviderNotCapturedTerminal(consulted.providerStatus) &&
      !charge.paidAt &&
      charge.status !== 'PAID' &&
      charge.status !== 'SETTLED'
    ) {
      return {
        outcome: RefundIntentOutcome.NOT_CAPTURED,
        providerRefundId: providerChargeId,
        refundedCents: 0,
        providerStatus: consulted.providerStatus,
      };
    }

    /*
     * Nem estornado, nem pago, nem terminalmente nao-capturado: o provedor
     * ainda nao decidiu. Erro RETENTAVEL, e nunca um desfecho inventado — a
     * unica coisa pior que demorar para estornar e registrar um estorno que
     * nao aconteceu.
     */
    throw new RefundWorkerError('REFUND_PROVIDER_NOT_TERMINAL');
  }

  private async resolveTerminalOrdersRefund(
    intent: ClaimedRefund,
    charge: import('@prisma/client').PaymentCharge,
    providerChargeId: string,
  ) {
    if (
      !charge.terminalIntentId ||
      intent.amountCents !== charge.amountCents ||
      providerChargeId !== charge.providerChargeId
    )
      throw new RefundWorkerError('REFUND_PROVIDER_RECEIPT_MISMATCH');
    const resolved = await provedorDaLinha(this.pointOrders, charge);
    if (!resolved.ok)
      throw new RefundWorkerError(`REFUND_TERMINAL_${resolved.motivo}`);
    const order = await resolved.cliente.getOrder(charge.terminalIntentId);
    if (
      order.orderId !== charge.terminalIntentId ||
      order.externalReference !== charge.id ||
      order.terminalId !== charge.terminalDeviceId ||
      order.payment?.referenceId !== providerChargeId ||
      order.payment.amountCents !== intent.amountCents
    )
      throw new RefundWorkerError('REFUND_PROVIDER_RECEIPT_MISMATCH');
    const provider = await this.pixProviders?.for({
      tenantId: charge.tenantId,
      branchId: charge.branchId,
    });
    if (
      !(provider instanceof MercadoPagoPixClient) ||
      provider.accountRef !== charge.accountRef ||
      provider.environment !== charge.environment
    )
      throw new RefundWorkerError('REFUND_PROVIDER_ACCOUNT_CHANGED');
    // The order proves payment ownership; the payment proves capture/refund.
    // HTTP 201 can still mean processing, so it never completes the journal.
    const payment = await provider.consultCharge(providerChargeId, {
      referenceId: null,
      chargeId: charge.id,
      amountCents: charge.amountCents,
    });
    if (payment.providerChargeId !== providerChargeId)
      throw new RefundWorkerError('REFUND_PROVIDER_RECEIPT_MISMATCH');
    if (
      payment.refundedChargeId === providerChargeId &&
      payment.refundedCents === intent.amountCents
    )
      return {
        outcome: RefundIntentOutcome.REFUNDED,
        providerRefundId: providerChargeId,
        refundedCents: intent.amountCents,
        providerStatus: payment.providerStatus,
      };
    if (
      (payment.refundedCents ?? 0) > 0 ||
      (payment.providerRefundCount ?? 0) > 0 ||
      order.status === 'refunded'
    )
      throw new RefundWorkerError('REFUND_PROVIDER_REFUND_ALREADY_STARTED');
    if (
      !payment.paid ||
      payment.paidCents !== intent.amountCents ||
      order.status !== 'processed'
    )
      throw new RefundWorkerError('REFUND_PROVIDER_NOT_TERMINAL');
    await this.assertLedgerAbsorbsRefund(intent, charge);
    if (
      isLatePaymentMarker(charge.settleError) &&
      (await this.ledgerPaymentForCharge(intent, charge.id))
    )
      throw new RefundWorkerError('REFUND_LATE_PAYMENT_ALREADY_POSTED');
    const result = await resolved.cliente.refundOrder({
      orderId: charge.terminalIntentId,
      idempotencyKey: `refund-intent:${intent.id}`,
    });
    throw new RefundWorkerError(`REFUND_TERMINAL_${result}`);
  }

  private async executeClaimed(intent: ClaimedRefund): Promise<void> {
    const charge = await this.prisma.paymentCharge.findFirst({
      where: {
        id: intent.paymentChargeId,
        tenantId: intent.tenantId,
        branchId: intent.branchId,
      },
    });
    if (!charge) throw new RefundWorkerError('REFUND_CHARGE_MISSING');
    if (
      !ESTORNAVEIS.includes(charge.provider) ||
      charge.provider !== intent.provider
    ) {
      /*
       * A igualdade entre os dois provedores continua exigida, e nao e
       * formalidade: `providerChargeId` so e unico DENTRO de um provedor
       * (`@@unique([provider, providerChargeId])`). Um intent gravado sob um
       * provedor executando contra a cobranca de outro devolveria dinheiro da
       * transacao errada.
       */
      throw new RefundWorkerError('REFUND_PROVIDER_UNSUPPORTED');
    }
    const providerChargeId = intent.providerChargeId ?? charge.providerChargeId;
    if (!providerChargeId) {
      throw new RefundWorkerError('REFUND_PROVIDER_CHARGE_PENDING');
    }

    /*
     * O MERCADO PAGO TEM O PROPRIO CAMINHO, e nao um adaptador que finge
     * simetria.
     *
     * Os dois modelos de estorno sao genuinamente diferentes: no PagBank o
     * pedido (ORDE_) e a cobranca (CHAR_) sao entidades separadas e o que se
     * cancela e a segunda, entao ha `paidChargeId` e `canceledChargeId` para
     * desencontrar; no Mercado Pago pagamento e um so e o estorno e um recurso
     * filho dele. Espremer os dois numa interface comum criaria campos que
     * significam coisas diferentes conforme o provedor — que e o tipo de
     * abstracao que engana quem le e nao ajuda quem escreve.
     */
    let outcome: RefundIntentOutcome;
    let providerRefundId: string;
    let refundedCents: number;
    let providerStatus: string;

    if (
      charge.provider === MERCADOPAGO_PROVIDER &&
      charge.rail === 'TERMINAL' &&
      charge.terminalProtocol === 'orders'
    ) {
      ({ outcome, providerRefundId, refundedCents, providerStatus } =
        await this.resolveTerminalOrdersRefund(
          intent,
          charge,
          providerChargeId,
        ));
    } else if (charge.provider === MERCADOPAGO_PROVIDER) {
      /*
       * SO O DESFECHO e resolvido por provedor. Tudo que vem depois — a
       * reversao no razao, o digest do recibo, a transicao da cobranca e a
       * conclusao transacional do intent — continua sendo UM caminho so.
       *
       * Duplicar aquela metade criaria uma segunda fonte de verdade sobre
       * dinheiro devolvido, e as duas divergiriam no primeiro conserto feito
       * so num lado.
       */
      ({ outcome, providerRefundId, refundedCents, providerStatus } =
        await this.resolveMercadoPagoRefund(
          intent,
          charge,
          providerChargeId,
          () => this.assertLedgerAbsorbsRefund(intent, charge),
        ));
    } else {
      /*
       * PagBank: o mesmo modelo de pedido/charge do trilho antigo, entao o
       * mesmo caminho — mas com o cliente da CONTA QUE RECEBEU, nunca o
       * global. Conta trocada desde a cobranca nao estorna dinheiro alheio.
       */
      const pagbank =
        charge.provider === PAGBANK_PROVIDER
          ? await this.pagbankClientFor(charge)
          : this.pagseguro;
      const consulted = await pagbank.consultCharge(providerChargeId);

      if (consulted.canceledChargeId) {
        if (consulted.refundedCents !== intent.amountCents) {
          throw new RefundWorkerError('REFUND_PROVIDER_RECEIPT_MISMATCH');
        }
        outcome = RefundIntentOutcome.REFUNDED;
        providerRefundId = consulted.canceledChargeId;
        refundedCents = consulted.refundedCents;
        providerStatus = 'CANCELED';
      } else if (consulted.paid && consulted.paidChargeId) {
        // Mesma regra do Mercado Pago: devolucao parcial ja feita no PagBank
        // (`amount.summary.refunded > 0` com a charge ainda PAID) nunca recebe
        // um segundo cancelamento por cima.
        if ((consulted.refundedCents ?? 0) > 0) {
          throw new RefundWorkerError('REFUND_PROVIDER_REFUND_ALREADY_STARTED');
        }
        await this.assertLedgerAbsorbsRefund(intent, charge);
        const refund = await pagbank.refundPixCharge({
          providerPaidChargeId: consulted.paidChargeId,
          amountCents: intent.amountCents,
          idempotencyKey: `refund-intent:${intent.id}`,
        });
        outcome = RefundIntentOutcome.REFUNDED;
        providerRefundId = refund.providerRefundId;
        refundedCents = refund.refundedCents;
        providerStatus = refund.status;
      } else if (
        this.isProviderNotCapturedTerminal(consulted.providerStatus) &&
        !charge.paidAt &&
        charge.status !== 'PAID' &&
        charge.status !== 'SETTLED'
      ) {
        outcome = RefundIntentOutcome.NOT_CAPTURED;
        providerRefundId = providerChargeId;
        refundedCents = 0;
        providerStatus = consulted.providerStatus;
      } else {
        throw new RefundWorkerError('REFUND_PROVIDER_NOT_TERMINAL');
      }
    }

    const lateUnposted =
      charge.rail === 'TERMINAL' &&
      charge.terminalProtocol === 'orders' &&
      isLatePaymentMarker(charge.settleError) &&
      ['EXPIRED', 'CANCELLED', 'FAILED'].includes(charge.status);
    if (lateUnposted && (await this.ledgerPaymentForCharge(intent, charge.id)))
      throw new RefundWorkerError('REFUND_LATE_PAYMENT_ALREADY_POSTED');
    if (
      outcome === RefundIntentOutcome.REFUNDED &&
      charge.billId &&
      !lateUnposted
    ) {
      const paymentId = await this.paymentIdForCharge(intent, charge.id);
      /*
       * A COMPENSACAO DESTE INTENT JA EXISTE? — reconhecida pela CHAVE.
       *
       * Queda entre `reversePayment` (commitado) e a conclusao do intent: na
       * retentativa o Mercado Pago ja responde `refunded`, e o comprovante
       * passa a ser o id do PAGAMENTO, nao o id da DEVOLUCAO que veio no POST.
       * `reversePayment` compara `providerReference` no replay e recusava a
       * mesma chave com outra referencia — o intent nunca concluia e morria na
       * fila com o dinheiro ja devolvido e o razao ja certo. A reversao com a
       * chave deste intent E a compensacao dele; basta conferir pagamento e
       * valor.
       */
      const own = await this.prisma.paymentReversal.findFirst({
        where: {
          tenantId: intent.tenantId,
          branchId: intent.branchId,
          idempotencyKey: `refund-intent:${intent.id}`,
        },
        select: { paymentId: true, amountCents: true },
      });
      if (own) {
        if (
          own.paymentId !== paymentId ||
          own.amountCents !== intent.amountCents
        ) {
          throw new RefundWorkerError('REFUND_LEDGER_COMPENSATION_MISMATCH');
        }
      } else {
        await this.bills.reversePayment(
          this.refundActor(intent.tenantId, intent.branchId),
          charge.billId,
          paymentId,
          {
            kind: PaymentReversalKind.REFUND,
            amountCents: intent.amountCents,
            reason: intent.reason,
            providerReference: providerRefundId,
          },
          `refund-intent:${intent.id}`,
        );
      }
    }

    const confirmedAt = new Date();
    const receiptDigest = this.receiptDigest({
      provider: intent.provider,
      providerChargeId,
      providerRefundId,
      providerStatus,
      refundedCents,
      outcome,
    });

    await this.prisma.$transaction(async (tx) => {
      if (
        charge.rail === 'TERMINAL' &&
        charge.terminalProtocol === 'orders' &&
        outcome === RefundIntentOutcome.REFUNDED
      ) {
        const changed = await tx.paymentCharge.updateMany({
          where: {
            id: charge.id,
            tenantId: intent.tenantId,
            branchId: intent.branchId,
            status: charge.status,
            providerChargeId,
            ...(lateUnposted ? { settleError: charge.settleError } : {}),
          },
          data: {
            terminalOrderStatus: 'refunded',
            settleError: null,
            terminalWatchUntil: null,
          },
        });
        if (changed.count !== 1)
          throw new RefundWorkerError('REFUND_CHARGE_TARGET_CHANGED');
        await tx.operationalAlert.updateMany({
          where: {
            tenantId: intent.tenantId,
            branchId: intent.branchId,
            type: PAYMENT_CHARGE_STUCK,
            entity: 'PaymentCharge',
            entityId: charge.id,
            status: { in: [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED] },
          },
          data: {
            status: AlertStatus.RESOLVED,
            resolvedAt: confirmedAt,
            autoResolved: true,
            resolvedReason: 'Estorno confirmado pelo provedor.',
          },
        });
      }
      if (charge.publicOrderTicketId) {
        const transitioned = await tx.paymentCharge.updateMany({
          where: {
            id: charge.id,
            tenantId: intent.tenantId,
            branchId: intent.branchId,
            billId: null,
            publicOrderTicketId: charge.publicOrderTicketId,
            // Expiry can win before the worker consults the PSP. A terminal
            // no-capture receipt may close that intent, but never overwrite
            // a payment recorded while the provider request was in flight.
            ...(outcome === RefundIntentOutcome.NOT_CAPTURED
              ? {
                  status: { in: ['PENDING', 'EXPIRED'] as const },
                  paidAt: null,
                }
              : { status: { in: ['PENDING', 'PAID', 'SETTLED'] as const } }),
          },
          data: {
            status:
              outcome === RefundIntentOutcome.REFUNDED
                ? 'CANCELLED'
                : 'EXPIRED',
            settleError: null,
          },
        });
        if (transitioned.count !== 1) {
          /*
           * O PSP ja pode ter confirmado o estorno, mas o alvo local mudou
           * enquanto havia I/O de rede. Nao concluir com o snapshot velho: o
           * worker volta para RETRYING e, na proxima consulta idempotente,
           * reencontra a charge na Bill e reverte o journal correto.
           */
          throw new RefundWorkerError('REFUND_CHARGE_TARGET_CHANGED');
        }
      }

      const completed = await tx.refundIntent.updateMany({
        where: {
          id: intent.id,
          tenantId: intent.tenantId,
          branchId: intent.branchId,
          status: RefundIntentStatus.PROCESSING,
          lockedBy: intent.lockedBy,
        },
        data: {
          status: RefundIntentStatus.SUCCEEDED,
          outcome,
          providerChargeId,
          providerRefundId,
          providerReceiptDigest: receiptDigest,
          providerRefundedCents: refundedCents,
          providerConfirmedAt: confirmedAt,
          completedAt: confirmedAt,
          lockedAt: null,
          lockedBy: null,
          lastErrorCode: null,
        },
      });
      if (completed.count !== 1) {
        throw new RefundWorkerError('REFUND_CLAIM_LOST');
      }
      await this.appendOutboxWithin(tx, intent, 'payment.refund.completed', {
        refundIntentId: intent.id,
        paymentChargeId: intent.paymentChargeId,
        amountCents: intent.amountCents,
        outcome,
        status: RefundIntentStatus.SUCCEEDED,
      });
    });
  }

  /**
   * O RAZAO CONSEGUE ABSORVER ESTA DEVOLUCAO? — perguntado ANTES do POST.
   *
   * O worker e provider-first: devolve no PSP e so depois compensa o razao por
   * `bills.reversePayment`, cujo teto (saldo reversivel) era a unica trava de
   * "devolvido <= recebido". Se o pagamento ja tinha estorno no caixa — um
   * estorno manual de Pix/cartao online lancado com qualquer comprovante, ou
   * dinheiro devolvido no balcao —, o PSP devolvia DE NOVO, o teto recusava a
   * compensacao e o intent morria com o dinheiro saindo duas vezes.
   *
   * Agora o mesmo teto e lido antes da rede: qualquer reversao ja lancada
   * sobre o pagamento desta cobranca (inclusive a deste intent, que so existe
   * depois de um estorno aprovado) trava o POST. Retentavel: se o estorno era
   * nosso, a proxima consulta ve `refunded` e concilia sem POST; se era de
   * outro caminho, o intent morre na fila e um humano decide.
   *
   * Cobranca sem conta (pre-pagamento do link) ou ainda sem pagamento no razao
   * nao tem o que conferir: nada foi lancado, entao nada pode ser contado duas
   * vezes.
   */
  private async assertLedgerAbsorbsRefund(
    intent: Pick<ClaimedRefund, 'tenantId' | 'branchId' | 'amountCents'>,
    charge: { id: string; billId: string | null },
  ): Promise<void> {
    if (!charge.billId) return;
    const payment = await this.ledgerPaymentForCharge(intent, charge.id);
    if (!payment) return;
    const reversedCents = payment.reversals.reduce(
      (total, reversal) => total + reversal.amountCents,
      0,
    );
    if (reversedCents > 0) {
      throw new RefundWorkerError('REFUND_LEDGER_ALREADY_REVERSED');
    }
    if (payment.amountCents < intent.amountCents) {
      throw new RefundWorkerError('REFUND_LEDGER_BALANCE_SHORT');
    }
  }

  /** O pagamento que a liquidacao registrou para a cobranca, ou null. */
  private async ledgerPaymentForCharge(
    intent: Pick<ClaimedRefund, 'tenantId' | 'branchId'>,
    chargeId: string,
  ): Promise<{
    id: string;
    amountCents: number;
    reversals: Array<{ amountCents: number; idempotencyKey: string }>;
  } | null> {
    const command = await this.prisma.idempotencyKey.findFirst({
      where: {
        tenantId: intent.tenantId,
        branchId: intent.branchId,
        scope: MONEY_COMMAND_SCOPES.legacyRegisterPayment,
        key: `payment-charge:${chargeId}`,
      },
      select: { id: true },
    });
    if (!command) return null;
    return this.prisma.externalPaymentRecord.findFirst({
      where: {
        tenantId: intent.tenantId,
        branchId: intent.branchId,
        idempotencyKeyId: command.id,
      },
      select: {
        id: true,
        amountCents: true,
        reversals: { select: { amountCents: true, idempotencyKey: true } },
      },
    });
  }

  private async paymentIdForCharge(
    intent: ClaimedRefund,
    chargeId: string,
  ): Promise<string> {
    const command = await this.prisma.idempotencyKey.findFirst({
      where: {
        tenantId: intent.tenantId,
        branchId: intent.branchId,
        // Escopo CRU: a liquidacao da cobranca entra pelo caminho legado
        // (`IdempotencyService.run`), que nao particiona por filial. Ler daqui
        // impede que a releitura envelheca em silencio como envelheceu no
        // caminho HTTP (409 em todo pagamento ate 15/08/2026).
        scope: MONEY_COMMAND_SCOPES.legacyRegisterPayment,
        key: `payment-charge:${chargeId}`,
      },
      select: { id: true },
    });
    if (!command) throw new RefundWorkerError('REFUND_PAYMENT_JOURNAL_MISSING');
    const payment = await this.prisma.externalPaymentRecord.findFirst({
      where: {
        tenantId: intent.tenantId,
        branchId: intent.branchId,
        idempotencyKeyId: command.id,
      },
      select: { id: true },
    });
    if (!payment) throw new RefundWorkerError('REFUND_PAYMENT_RECORD_MISSING');
    return payment.id;
  }

  private async recordFailure(
    intent: ClaimedRefund,
    error: unknown,
  ): Promise<boolean> {
    const errorCode = this.errorCode(error);
    const terminal = intent.attempts >= MAX_ATTEMPTS;
    const now = new Date();
    const nextAttemptAt = new Date(
      now.getTime() + this.backoffMs(intent.attempts),
    );

    await this.tenantContext.runWithTenantScope(
      {
        tenantId: intent.tenantId,
        branchId: intent.branchId,
        source: 'internal',
      },
      () =>
        this.prisma.$transaction(async (tx) => {
          const updated = await tx.refundIntent.updateMany({
            where: {
              id: intent.id,
              tenantId: intent.tenantId,
              branchId: intent.branchId,
              status: RefundIntentStatus.PROCESSING,
              lockedBy: intent.lockedBy,
            },
            data: terminal
              ? {
                  status: RefundIntentStatus.DEAD_LETTER,
                  lastErrorCode: errorCode,
                  deadLetteredAt: now,
                  lockedAt: null,
                  lockedBy: null,
                }
              : {
                  status: RefundIntentStatus.RETRYING,
                  lastErrorCode: errorCode,
                  nextAttemptAt,
                  lockedAt: null,
                  lockedBy: null,
                },
          });
          if (updated.count !== 1) return;

          if (terminal) {
            await tx.operationalAlert.create({
              data: {
                tenantId: intent.tenantId,
                branchId: intent.branchId,
                severity: AlertSeverity.CRITICAL,
                type: PAYMENT_REFUND_DEAD_LETTER,
                title: 'Estorno Pix exige conciliacao',
                message:
                  'A devolucao automatica esgotou as tentativas. Consulte o comprovante no PSP antes de qualquer redrive.',
                entity: 'RefundIntent',
                entityId: intent.id,
                metadata: {
                  /*
                   * 'SYSTEM', e nao 'billing' — 29/08/2026.
                   *
                   * `'billing'` nao existe em `AlertModule` (os valores sao
                   * KITCHEN, BAR, TABLES, BILLS, CASH, INVENTORY, RESERVATIONS,
                   * WAITLIST, SYSTEM). Nao quebrava a listagem por sorte: quem
                   * decide o modulo na leitura e `moduleOfType(alert.type)`
                   * (`operational-alerts.service.ts:959-964`), que ignora este
                   * campo e cai em 'SYSTEM' por default. Ou seja, o valor daqui
                   * era dado morto que CONTRADIZIA a leitura — e a primeira
                   * pessoa a filtrar por `metadata.module` acreditaria nele.
                   *
                   * O valor certo e o mesmo que `createOrUpdate` escreveria
                   * sozinho neste tipo, e agora os dois concordam.
                   */
                  module: 'SYSTEM',
                  refundRef: opaqueOperationalRef(intent.id),
                  attempts: intent.attempts,
                  errorCode,
                },
              },
            });
            await this.appendOutboxWithin(
              tx,
              intent,
              'payment.refund.dead_lettered',
              {
                refundIntentId: intent.id,
                paymentChargeId: intent.paymentChargeId,
                status: RefundIntentStatus.DEAD_LETTER,
                attempts: intent.attempts,
                errorCode,
              },
            );
          }
        }),
    );

    this.logger.warn(
      JSON.stringify({
        event: terminal
          ? 'payment_refund_dead_lettered'
          : 'payment_refund_retry_scheduled',
        refundRef: opaqueOperationalRef(intent.id),
        attempts: intent.attempts,
        errorCode,
      }),
    );
    return terminal;
  }

  private appendOutboxWithin(
    tx: Prisma.TransactionClient,
    intent: Pick<
      ClaimedRefund,
      'id' | 'tenantId' | 'branchId' | 'paymentChargeId' | 'amountCents'
    >,
    eventType: string,
    payload: Prisma.InputJsonObject,
  ) {
    return tx.outboxEvent.create({
      data: {
        tenantId: intent.tenantId,
        branchId: intent.branchId,
        aggregateType: REFUND_AGGREGATE,
        aggregateId: intent.id,
        eventType,
        topic: topicForEvent(eventType, REFUND_AGGREGATE),
        partitionKey: partitionKeyForEvent({
          tenantId: intent.tenantId,
          branchId: intent.branchId,
          aggregateType: REFUND_AGGREGATE,
          aggregateId: intent.id,
        }),
        payload,
        metadata: {
          source: 'RefundIntentService',
          schemaVersion: 1,
        },
      },
    });
  }

  private refundActor(tenantId: string, branchId: string): JwtPayload {
    return {
      sub: 'refund-saga',
      tenantId,
      branchId,
      email: 'refunds@system',
      authVersion: 1,
    };
  }

  private receiptDigest(receipt: Record<string, unknown>): string {
    return createHash('sha256').update(JSON.stringify(receipt)).digest('hex');
  }

  /**
   * "O PROVEDOR JA DECIDIU QUE NAO CAPTUROU" — e a comparacao era com a string
   * inteira, que no Mercado Pago nunca e so o status.
   *
   * O QUE ACONTECIA. `mercadopago.client.ts` monta `providerStatus` como
   * `${status}/${status_detail}` (linha 272), porque o detalhe e a unica coisa
   * que distingue "cartao sem saldo" de "cartao bloqueado" e o journal precisa
   * dos dois. Entao o que chega aqui e `cancelled/expired` ou
   * `rejected/cc_rejected_3ds_challenge` — e NENHUM desses casa com uma lista de
   * status puros.
   *
   * O efeito nao era perda de dinheiro, era RUIDO CARO: um desafio 3DS
   * abandonado, ou um QR que venceu, batia em `REFUND_PROVIDER_NOT_TERMINAL`,
   * retentava oito vezes com backoff (~8,5 min) e terminava em dead-letter com
   * um OperationalAlert CRITICAL. Abandono e o caso NORMAL desses trilhos. Um
   * alerta critico que dispara no caso normal e como se treina uma equipe a
   * ignorar alerta critico — e ai o proximo, que era de verdade, passa junto.
   *
   * `REJECTED` entra na lista pelo mesmo motivo: e o status do Mercado Pago
   * para pagamento recusado, e recusa e exatamente "nao capturou".
   *
   * O QUE NAO ENTRA, de proposito: `charged_back` e `in_mediation`. Os dois
   * falam de dinheiro que FOI capturado e esta em disputa. Trata-los como
   * nao-capturado fecharia o intent afirmando que nao havia o que devolver,
   * sobre dinheiro que o cliente esta contestando. Eles continuam caindo no
   * caminho retentavel, que termina num humano — que e onde chargeback pertence.
   *
   * A guarda de captura NAO mora so aqui: quem chama tambem exige `!paidAt` e
   * status local fora de PAID/SETTLED. Esta funcao responde pelo provedor; o
   * nosso proprio registro responde por nos.
   */
  private isProviderNotCapturedTerminal(status: string): boolean {
    const [statusPuro] = status.split('/');
    return [
      'EXPIRED',
      'CANCELED',
      'CANCELLED',
      'DECLINED',
      'REJECTED',
      'FAILED',
    ].includes(statusPuro.toUpperCase());
  }

  private backoffMs(attempts: number): number {
    return Math.min(5 * 60_000, 2_000 * 2 ** Math.max(0, attempts - 1));
  }

  private errorCode(error: unknown): string {
    const raw =
      error instanceof IntegrationAdapterError ||
      error instanceof RefundWorkerError
        ? error.code
        : error instanceof Error
          ? error.name
          : 'UNKNOWN';
    const sanitized = raw.toUpperCase().replace(/[^A-Z0-9_:-]/g, '_');
    return (sanitized || 'UNKNOWN').slice(0, 120);
  }

  /** O cliente da conta PagBank que RECEBEU esta cobranca, ou recusa tipada. */
  private async pagbankClientFor(charge: {
    tenantId: string;
    branchId: string;
    accountRef: string | null;
    environment: string;
  }) {
    if (!this.router) {
      throw new RefundWorkerError('REFUND_PROVIDER_UNSUPPORTED');
    }
    let cliente;
    try {
      cliente = await this.router.pagbankClient({
        tenantId: charge.tenantId,
        branchId: charge.branchId,
      });
    } catch {
      throw new RefundWorkerError('REFUND_PROVIDER_UNSUPPORTED');
    }
    if (
      !charge.accountRef ||
      cliente.credential.accountRef !== charge.accountRef ||
      cliente.environment() !== charge.environment
    ) {
      throw new RefundWorkerError('REFUND_PROVIDER_ACCOUNT_CHANGED');
    }
    return cliente;
  }
}

class RefundWorkerError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'RefundWorkerError';
  }
}
