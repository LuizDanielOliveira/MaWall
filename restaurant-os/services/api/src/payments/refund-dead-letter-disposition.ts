import { HttpException } from '@nestjs/common';
import { OutboxEventStatus, RefundIntentStatus } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { PrismaService } from '../database/prisma.service';
import type { TenantContextService } from '../database/tenant-context.service';
import { MONEY_COMMAND_SCOPES } from '../domain-events/money-command-scopes';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import { MERCADOPAGO_PROVIDER } from './mercadopago-provider.registry';
import type {
  PixOnlineChargeStatus,
  PixOnlineProvider,
  PixOnlineProviderRegistry,
} from './pix-online-provider.port';
import {
  OWNER_ATTESTATION_PROVIDER_BLOCKS,
  type OwnerAttestationProviderBlock,
  type RefundDeadLetterProviderEvidence,
  type RefundIntentService,
} from './refund-intent.service';

/**
 * DISPOSICAO DOS ESTORNOS MORTOS — classificar com GET, conciliar sem dinheiro.
 *
 * Um `RefundIntent` em DEAD_LETTER e uma pergunta aberta: o cliente esta sem o
 * dinheiro, ou o registro e so contabilidade velha? Responder no chute tem dois
 * modos de falha caros — redirigir (o worker manda uma SEGUNDA devolucao se o
 * dinheiro ja voltou por outro caminho) ou deixar morto para sempre (o sistema
 * conta "dinheiro devido" que nao existe).
 *
 * Este modulo responde com o provedor, e so com leitura:
 *
 *   ALREADY_REFUNDED_AT_PSP  o PSP ja devolveu o valor inteiro desta cobranca;
 *   NEVER_CHARGED            o PSP confirma que nada foi capturado;
 *   NOT_REFUNDED             o PSP tem o dinheiro e nada foi devolvido;
 *   UNKNOWN                  qualquer outra coisa (credencial ausente, conta ou
 *                            ambiente diferentes, busca incompleta, parcial,
 *                            disputa, contradicao com o nosso banco, erro).
 *
 * So as duas primeiras podem ser conciliadas, e so com `apply` explicito: a
 * conciliacao grava auditoria e o desfecho, e nunca chama o provedor. As duas
 * ultimas saem no relatorio para um humano decidir — este modulo nao tem
 * caminho que devolva dinheiro.
 */

export const REFUND_DISPOSITION_CLASSES = [
  'ALREADY_REFUNDED_AT_PSP',
  'NEVER_CHARGED',
  'NOT_REFUNDED',
  'UNKNOWN',
] as const;
export type RefundDispositionClass =
  (typeof REFUND_DISPOSITION_CLASSES)[number];

/** O escopo de sistema da descoberta (lista ids e outbox, nada mais). */
export const REFUND_DISPOSITION_SYSTEM_SCOPE = {
  name: 'refund-dead-letter-disposition',
  owner: 'RefundDeadLetterDispositionCli.main',
  reason:
    'Listar estornos em dead-letter e seus avisos de outbox para disposicao operada por humano (somente ids)',
} as const;

/** O que uma consulta autenticada ao PSP disse sobre UM pagamento. */
export type ProviderPaymentObservation = {
  providerChargeId: string;
  providerStatus: string;
  paid: boolean;
  refundedChargeId: string | null;
  refundedCents: number | null;
  providerRefundCount: number | null;
  dispute: string | null;
};

export type ProviderObservation =
  | { kind: 'UNAVAILABLE'; reason: string }
  | { kind: 'ERROR'; code: string }
  | { kind: 'PAYMENT'; observation: ProviderPaymentObservation }
  | {
      kind: 'SEARCH';
      complete: boolean;
      observations: ProviderPaymentObservation[];
    };

export type DispositionFacts = {
  intent: {
    id: string;
    amountCents: number;
    provider: string;
    providerChargeId: string | null;
    providerRefundedCents: number | null;
  };
  charge: {
    id: string;
    provider: string;
    amountCents: number;
    status: string;
    paid: boolean;
    settled: boolean;
    billId: string | null;
    providerChargeId: string | null;
  } | null;
  ledger: { paymentRecorded: boolean; reversedCents: number };
  provider: ProviderObservation;
  observedAt: Date;
};

export type DispositionVerdict = {
  classification: RefundDispositionClass;
  /** Por que esta classe, em codigo estavel (vai para relatorio e auditoria). */
  reason: string;
  /** true so quando `apply` pode conciliar este intent agora. */
  applicable: boolean;
  /** Por que uma classe conciliavel ainda nao pode ser aplicada. */
  blockedReason: string | null;
  evidence: RefundDeadLetterProviderEvidence | null;
  /**
   * true so quando o PSP NAO PODE ser lido na conta que recebeu e o nosso
   * banco prova que nada foi capturado: a unica situacao em que a declaracao
   * do dono (`OWNER_ATTESTED_NO_CHARGE`) pode encerrar o estorno.
   */
  ownerAttestable: boolean;
  /** O motivo do PSP ilegivel, quando `ownerAttestable`. */
  providerReadBlockedBy: OwnerAttestationProviderBlock | null;
};

const NAO_CAPTURADO_TERMINAL = new Set([
  'EXPIRED',
  'CANCELED',
  'CANCELLED',
  'DECLINED',
  'REJECTED',
  'FAILED',
]);
const STATUS_LOCAL_SEM_DINHEIRO = new Set(['EXPIRED', 'FAILED', 'CANCELLED']);
const STATUS_LOCAL_COM_DINHEIRO = new Set([
  'PAID',
  'SETTLED',
  'DISPUTED',
  'CHARGED_BACK',
]);

type Leitura =
  'REFUNDED_FULL' | 'CAPTURED_NOT_REFUNDED' | 'NOT_CAPTURED' | 'AMBIGUOUS';

function statusPuro(providerStatus: string): string {
  return (providerStatus.split('/')[0] ?? '').trim().toUpperCase();
}

/** Uma observacao, lida pela regra mais estreita que a sustenta. */
function lerPagamento(
  observation: ProviderPaymentObservation,
  amountCents: number,
): Leitura {
  const devolvido = observation.refundedCents ?? 0;
  const listadas = observation.providerRefundCount ?? 0;
  if (observation.dispute && observation.dispute !== 'REFUNDED') {
    return 'AMBIGUOUS';
  }
  if (
    statusPuro(observation.providerStatus) === 'REFUNDED' &&
    observation.refundedChargeId === observation.providerChargeId &&
    observation.refundedCents === amountCents
  ) {
    return 'REFUNDED_FULL';
  }
  if (devolvido > 0 || listadas > 0) return 'AMBIGUOUS';
  if (observation.paid) return 'CAPTURED_NOT_REFUNDED';
  if (NAO_CAPTURADO_TERMINAL.has(statusPuro(observation.providerStatus))) {
    return 'NOT_CAPTURED';
  }
  return 'AMBIGUOUS';
}

function unknown(reason: string): DispositionVerdict {
  return {
    classification: 'UNKNOWN',
    reason,
    applicable: false,
    blockedReason: null,
    evidence: null,
    ownerAttestable: false,
    providerReadBlockedBy: null,
  };
}

function isOwnerAttestationBlock(
  reason: string,
): reason is OwnerAttestationProviderBlock {
  return (OWNER_ATTESTATION_PROVIDER_BLOCKS as readonly string[]).includes(
    reason,
  );
}

/**
 * A CLASSIFICACAO — funcao pura, para cada regra ter teste proprio.
 *
 * A ordem e a da prudencia: qualquer leitura ambigua derruba tudo para
 * UNKNOWN; qualquer pagamento com dinheiro e sem devolucao vence (NOT_REFUNDED,
 * mesmo que haja outras tentativas mortas); so entao "devolvido por inteiro"
 * ou "nunca capturado". Contradicao com o nosso banco nunca vira
 * NEVER_CHARGED: a prova externa nao apaga um pagamento que registramos.
 */
export function classifyRefundDeadLetter(
  facts: DispositionFacts,
): DispositionVerdict {
  const { intent, charge, ledger, provider } = facts;
  if (!charge) return unknown('LOCAL_CHARGE_MISSING');
  if (
    charge.provider !== intent.provider ||
    charge.amountCents !== intent.amountCents
  ) {
    return unknown('LOCAL_INTENT_CONTRADICTS_CHARGE');
  }
  if (provider.kind === 'UNAVAILABLE') {
    const verdict = unknown(provider.reason);
    /*
     * A PORTA DA DECLARACAO DO DONO. So abre quando o PSP e ilegivel NA CONTA
     * QUE RECEBEU e o nosso banco prova, sozinho, que nada foi capturado:
     * status terminal sem dinheiro, sem `paidAt`/`settledAt`, sem pagamento
     * no razao e sem centavo devolvido. O servico confere tudo de novo, sob
     * lock, antes de gravar.
     */
    if (
      isOwnerAttestationBlock(provider.reason) &&
      STATUS_LOCAL_SEM_DINHEIRO.has(charge.status) &&
      !charge.paid &&
      !charge.settled &&
      !ledger.paymentRecorded &&
      (intent.providerRefundedCents ?? 0) === 0
    ) {
      verdict.ownerAttestable = true;
      verdict.providerReadBlockedBy = provider.reason;
    }
    return verdict;
  }
  if (provider.kind === 'ERROR')
    return unknown(`PROVIDER_ERROR:${provider.code}`);
  if (provider.kind === 'SEARCH' && !provider.complete) {
    return unknown('PROVIDER_SEARCH_INCOMPLETE');
  }

  const observations =
    provider.kind === 'PAYMENT'
      ? [provider.observation]
      : provider.observations;
  const leituras = observations.map((observation) =>
    lerPagamento(observation, intent.amountCents),
  );
  const ambigua = leituras.findIndex((leitura) => leitura === 'AMBIGUOUS');
  if (ambigua >= 0) {
    return unknown(
      `PROVIDER_STATE_AMBIGUOUS:${observations[ambigua].providerStatus || 'sem-status'}`,
    );
  }
  if (leituras.includes('CAPTURED_NOT_REFUNDED')) {
    return {
      classification: 'NOT_REFUNDED',
      reason: 'PROVIDER_CAPTURED_WITHOUT_REFUND',
      applicable: false,
      blockedReason: 'HUMAN_DECISION_REQUIRED',
      evidence: null,
      ownerAttestable: false,
      providerReadBlockedBy: null,
    };
  }

  const localCaptured =
    charge.paid ||
    charge.settled ||
    STATUS_LOCAL_COM_DINHEIRO.has(charge.status) ||
    ledger.paymentRecorded;
  const evidenceKind =
    provider.kind === 'PAYMENT' ? 'PAYMENT_GET' : 'REFERENCE_SEARCH';
  const unico = observations.length === 1 ? observations[0] : null;

  const devolvidos = observations.filter(
    (_observation, index) => leituras[index] === 'REFUNDED_FULL',
  );
  if (devolvidos.length > 1)
    return unknown('PROVIDER_MULTIPLE_REFUNDED_PAYMENTS');
  if (devolvidos.length === 1) {
    const devolvido = devolvidos[0];
    const conhecido = intent.providerChargeId ?? charge.providerChargeId;
    if (conhecido && conhecido !== devolvido.providerChargeId) {
      return unknown('PROVIDER_REFUND_FOR_OTHER_PAYMENT');
    }
    const ledgerBlocked = charge.billId
      ? !ledger.paymentRecorded
        ? 'LEDGER_PAYMENT_MISSING'
        : ledger.reversedCents > 0
          ? 'LEDGER_ALREADY_REVERSED'
          : null
      : null;
    if (['DISPUTED', 'CHARGED_BACK'].includes(charge.status)) {
      return unknown('LOCAL_CHARGE_IN_DISPUTE');
    }
    return {
      classification: 'ALREADY_REFUNDED_AT_PSP',
      reason: 'PROVIDER_REFUNDED_FULL_AMOUNT',
      applicable: ledgerBlocked === null,
      blockedReason: ledgerBlocked,
      ownerAttestable: false,
      providerReadBlockedBy: null,
      evidence: {
        classification: 'ALREADY_REFUNDED_AT_PSP',
        evidenceKind,
        providerChargeId: devolvido.providerChargeId,
        providerRefundId: devolvido.refundedChargeId,
        providerStatus: devolvido.providerStatus,
        refundedCents: intent.amountCents,
        observedAt: facts.observedAt,
      },
    };
  }

  // Daqui em diante toda observacao e NOT_CAPTURED (ou a busca veio vazia).
  if (localCaptured) return unknown('LOCAL_CAPTURE_CONTRADICTS_PROVIDER');
  if ((intent.providerRefundedCents ?? 0) > 0) {
    return unknown('LOCAL_INTENT_ALREADY_REFUNDED_CENTS');
  }
  const localTerminal = STATUS_LOCAL_SEM_DINHEIRO.has(charge.status);
  return {
    classification: 'NEVER_CHARGED',
    reason:
      observations.length === 0
        ? 'PROVIDER_NO_PAYMENT_FOR_REFERENCE'
        : 'PROVIDER_TERMINAL_WITHOUT_CAPTURE',
    applicable: localTerminal,
    blockedReason: localTerminal ? null : 'LOCAL_CHARGE_NOT_TERMINAL',
    ownerAttestable: false,
    providerReadBlockedBy: null,
    evidence: {
      classification: 'NEVER_CHARGED',
      evidenceKind,
      providerChargeId:
        unico?.providerChargeId ??
        intent.providerChargeId ??
        charge.providerChargeId,
      providerRefundId: null,
      providerStatus:
        observations.length === 0
          ? 'search:empty'
          : observations.map((item) => item.providerStatus).join(','),
      refundedCents: 0,
      observedAt: facts.observedAt,
    },
  };
}

export type RefundDispositionItem = {
  refundIntentId: string;
  tenantId: string;
  branchId: string;
  paymentChargeId: string;
  provider: string;
  environment: string | null;
  amountCents: number;
  attempts: number;
  lastErrorCode: string | null;
  createdAt: string;
  deadLetteredAt: string | null;
  localChargeStatus: string | null;
  localPaid: boolean;
  ledgerPaymentRecorded: boolean;
  ledgerReversedCents: number;
  providerChargeIdKnown: boolean;
  observation: {
    kind: ProviderObservation['kind'];
    detail: string | null;
    payments: Array<{
      providerChargeId: string;
      providerStatus: string;
      paid: boolean;
      refundedCents: number | null;
      providerRefundCount: number | null;
    }>;
    /** SHA-256 da observacao inteira: o que a auditoria pode citar. */
    digest: string;
  };
  classification: RefundDispositionClass;
  reason: string;
  applicable: boolean;
  blockedReason: string | null;
  /** Pode ser encerrado pela declaracao do dono (PSP ilegivel na conta). */
  ownerAttestable: boolean;
  providerReadBlockedBy: string | null;
  action:
    | 'NONE'
    | 'NOT_SELECTED'
    | 'APPLIED'
    | 'APPLIED_OWNER_ATTESTATION'
    | 'APPLY_FAILED';
  applyError: string | null;
  outbox: Array<{
    id: string;
    eventType: string;
    status: string;
    createdAt: string;
  }>;
};

export type RefundDispositionReport = {
  schema: 'mawall-refund-dead-letter-disposition/1';
  mode: 'dry-run' | 'apply';
  startedAt: string;
  finishedAt: string;
  providerMethods: ['GET'];
  providerWrites: 0;
  scanned: number;
  summary: Record<RefundDispositionClass, number>;
  applied: number;
  /** Quantos dos `applied` foram pela declaracao do dono. */
  appliedByOwnerAttestation: number;
  /** SHA-256 da declaracao usada nesta execucao, ou null. */
  ownerStatementSha256: string | null;
  applyFailed: number;
  items: RefundDispositionItem[];
  /**
   * Avisos de estorno no outbox que nunca foram publicados, de QUALQUER
   * intent (inclusive os ja conciliados). Sao notificacoes: nenhum consumidor
   * deles move dinheiro, e o relatorio so os lista.
   */
  unpublishedRefundOutbox: Array<{
    id: string;
    tenantId: string;
    refundIntentId: string;
    eventType: string;
    status: string;
    createdAt: string;
  }>;
};

export type RefundDispositionOptions = {
  mode: 'dry-run' | 'apply';
  /** Ids escolhidos; obrigatorios em `apply`. Null = todos os mortos. */
  intentIds: string[] | null;
  tenantId: string | null;
  operator: string;
  reason: string;
  /**
   * A declaracao do dono, ja lida e com hash. Sem ela, nenhum estorno e
   * encerrado por declaracao; com ela, so os `ownerAttestable` cujo id
   * completo aparece no texto.
   */
  ownerStatement?: OwnerStatement | null;
};

export type OwnerStatement = {
  sha256: string;
  bytes: number;
  text: string;
};

type DeadLetterRow = {
  id: string;
  tenantId: string;
  branchId: string;
};

export class RefundDeadLetterDisposition {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly refunds: Pick<
      RefundIntentService,
      'reconcileDeadLetterFromProvider' | 'closeDeadLetterByOwnerAttestation'
    >,
    private readonly providers: PixOnlineProviderRegistry | null,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async run(
    options: RefundDispositionOptions,
  ): Promise<RefundDispositionReport> {
    if (options.mode === 'apply' && !options.intentIds?.length) {
      throw new Error(
        'apply exige a lista explicita de intents (--intent=<id>[,<id>]).',
      );
    }
    const startedAt = this.clock();
    const { rows, outbox } = await this.tenantContext.runWithSystemScope(
      REFUND_DISPOSITION_SYSTEM_SCOPE,
      async () => ({
        rows: await this.prisma.refundIntent.findMany({
          where: {
            status: RefundIntentStatus.DEAD_LETTER,
            ...(options.tenantId ? { tenantId: options.tenantId } : {}),
            ...(options.intentIds ? { id: { in: options.intentIds } } : {}),
          },
          select: { id: true, tenantId: true, branchId: true },
          orderBy: [{ deadLetteredAt: 'asc' }, { id: 'asc' }],
        }),
        outbox: await this.prisma.outboxEvent.findMany({
          where: {
            aggregateType: 'RefundIntent',
            status: {
              notIn: [
                OutboxEventStatus.PUBLISHED,
                OutboxEventStatus.SUPERSEDED_NOTIFICATION,
              ],
            },
            ...(options.tenantId ? { tenantId: options.tenantId } : {}),
          },
          select: {
            id: true,
            tenantId: true,
            aggregateId: true,
            eventType: true,
            status: true,
            createdAt: true,
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        }),
      }),
    );

    const items: RefundDispositionItem[] = [];
    for (const row of rows as DeadLetterRow[]) {
      items.push(
        await this.tenantContext.runWithTenantScope(
          {
            tenantId: row.tenantId,
            branchId: row.branchId,
            source: 'internal',
          },
          () => this.dispose(row, options),
        ),
      );
    }

    const outboxByIntent = new Map<string, RefundDispositionItem['outbox']>();
    for (const event of outbox) {
      const list = outboxByIntent.get(event.aggregateId) ?? [];
      list.push({
        id: event.id,
        eventType: event.eventType,
        status: event.status,
        createdAt: event.createdAt.toISOString(),
      });
      outboxByIntent.set(event.aggregateId, list);
    }
    for (const item of items) {
      item.outbox = outboxByIntent.get(item.refundIntentId) ?? [];
    }

    const summary: Record<RefundDispositionClass, number> = {
      ALREADY_REFUNDED_AT_PSP: 0,
      NEVER_CHARGED: 0,
      NOT_REFUNDED: 0,
      UNKNOWN: 0,
    };
    for (const item of items) summary[item.classification] += 1;

    return {
      schema: 'mawall-refund-dead-letter-disposition/1',
      mode: options.mode,
      startedAt: startedAt.toISOString(),
      finishedAt: this.clock().toISOString(),
      providerMethods: ['GET'],
      providerWrites: 0,
      scanned: items.length,
      summary,
      applied: items.filter(
        (item) =>
          item.action === 'APPLIED' ||
          item.action === 'APPLIED_OWNER_ATTESTATION',
      ).length,
      appliedByOwnerAttestation: items.filter(
        (item) => item.action === 'APPLIED_OWNER_ATTESTATION',
      ).length,
      ownerStatementSha256: options.ownerStatement?.sha256 ?? null,
      applyFailed: items.filter((item) => item.action === 'APPLY_FAILED')
        .length,
      items,
      unpublishedRefundOutbox: outbox.map((event) => ({
        id: event.id,
        tenantId: event.tenantId,
        refundIntentId: event.aggregateId,
        eventType: event.eventType,
        status: event.status,
        createdAt: event.createdAt.toISOString(),
      })),
    };
  }

  private async dispose(
    row: DeadLetterRow,
    options: RefundDispositionOptions,
  ): Promise<RefundDispositionItem> {
    const intent = await this.prisma.refundIntent.findFirstOrThrow({
      where: { id: row.id, tenantId: row.tenantId, branchId: row.branchId },
    });
    const charge = await this.prisma.paymentCharge.findFirst({
      where: {
        id: intent.paymentChargeId,
        tenantId: row.tenantId,
        branchId: row.branchId,
      },
    });
    const ledger = await this.ledgerFacts(row, intent.paymentChargeId);
    const observedAt = this.clock();
    const provider = charge
      ? await this.observe(row, intent, charge)
      : ({ kind: 'UNAVAILABLE', reason: 'LOCAL_CHARGE_MISSING' } as const);

    const verdict = classifyRefundDeadLetter({
      intent: {
        id: intent.id,
        amountCents: intent.amountCents,
        provider: intent.provider,
        providerChargeId: intent.providerChargeId,
        providerRefundedCents: intent.providerRefundedCents,
      },
      charge: charge
        ? {
            id: charge.id,
            provider: charge.provider,
            amountCents: charge.amountCents,
            status: charge.status,
            paid: charge.paidAt !== null,
            settled: charge.settledAt !== null,
            billId: charge.billId,
            providerChargeId: charge.providerChargeId,
          }
        : null,
      ledger,
      provider,
      observedAt,
    });

    const item: RefundDispositionItem = {
      refundIntentId: intent.id,
      tenantId: intent.tenantId,
      branchId: intent.branchId,
      paymentChargeId: intent.paymentChargeId,
      provider: intent.provider,
      environment: charge?.environment ?? null,
      amountCents: intent.amountCents,
      attempts: intent.attempts,
      lastErrorCode: intent.lastErrorCode,
      createdAt: intent.createdAt.toISOString(),
      deadLetteredAt: intent.deadLetteredAt?.toISOString() ?? null,
      localChargeStatus: charge?.status ?? null,
      localPaid: Boolean(charge?.paidAt || charge?.settledAt),
      ledgerPaymentRecorded: ledger.paymentRecorded,
      ledgerReversedCents: ledger.reversedCents,
      providerChargeIdKnown: Boolean(
        intent.providerChargeId ?? charge?.providerChargeId,
      ),
      observation: describeObservation(provider),
      classification: verdict.classification,
      reason: verdict.reason,
      applicable: verdict.applicable,
      blockedReason: verdict.blockedReason,
      ownerAttestable: verdict.ownerAttestable,
      providerReadBlockedBy: verdict.providerReadBlockedBy,
      action: 'NONE',
      applyError: null,
      outbox: [],
    };

    if (options.mode !== 'apply') return item;
    if (!options.intentIds?.includes(intent.id)) {
      item.action = 'NOT_SELECTED';
      return item;
    }
    if (
      !verdict.applicable &&
      verdict.ownerAttestable &&
      verdict.providerReadBlockedBy &&
      options.ownerStatement
    ) {
      return this.attest(
        item,
        intent,
        options,
        options.ownerStatement,
        verdict.providerReadBlockedBy,
      );
    }
    if (!verdict.applicable || !verdict.evidence) {
      item.action = 'NONE';
      return item;
    }
    try {
      await this.refunds.reconcileDeadLetterFromProvider({
        tenantId: intent.tenantId,
        branchId: intent.branchId,
        refundIntentId: intent.id,
        operator: options.operator,
        reason: options.reason,
        evidence: verdict.evidence,
      });
      item.action = 'APPLIED';
    } catch (error) {
      item.action = 'APPLY_FAILED';
      item.applyError = errorCode(error);
    }
    return item;
  }

  /**
   * O ENCERRAMENTO PELA DECLARACAO — so para o intent que a declaracao NOMEIA.
   * Uma declaracao generica ("recebi tudo") nao vale para um id que ela nao
   * cita: o dono assina estorno por estorno.
   */
  private async attest(
    item: RefundDispositionItem,
    intent: { id: string; tenantId: string; branchId: string },
    options: RefundDispositionOptions,
    statement: OwnerStatement,
    providerReadBlockedBy: OwnerAttestationProviderBlock,
  ): Promise<RefundDispositionItem> {
    if (!statement.text.toLowerCase().includes(intent.id.toLowerCase())) {
      item.action = 'APPLY_FAILED';
      item.applyError = 'OWNER_STATEMENT_DOES_NOT_NAME_INTENT';
      return item;
    }
    try {
      await this.refunds.closeDeadLetterByOwnerAttestation({
        tenantId: intent.tenantId,
        branchId: intent.branchId,
        refundIntentId: intent.id,
        operator: options.operator,
        reason: options.reason,
        attestation: {
          statementSha256: statement.sha256,
          statementBytes: statement.bytes,
          providerReadBlockedBy,
        },
      });
      item.action = 'APPLIED_OWNER_ATTESTATION';
    } catch (error) {
      item.action = 'APPLY_FAILED';
      item.applyError = errorCode(error);
    }
    return item;
  }

  private async ledgerFacts(
    row: DeadLetterRow,
    chargeId: string,
  ): Promise<DispositionFacts['ledger']> {
    const command = await this.prisma.idempotencyKey.findFirst({
      where: {
        tenantId: row.tenantId,
        branchId: row.branchId,
        scope: MONEY_COMMAND_SCOPES.legacyRegisterPayment,
        key: `payment-charge:${chargeId}`,
      },
      select: { id: true },
    });
    const payment = command
      ? await this.prisma.externalPaymentRecord.findFirst({
          where: {
            tenantId: row.tenantId,
            branchId: row.branchId,
            idempotencyKeyId: command.id,
          },
          select: { reversals: { select: { amountCents: true } } },
        })
      : null;
    return {
      paymentRecorded: Boolean(payment),
      reversedCents: (payment?.reversals ?? []).reduce(
        (total, reversal) => total + reversal.amountCents,
        0,
      ),
    };
  }

  /**
   * A LEITURA DO PSP — a mesma conta e o mesmo ambiente que receberam, ou
   * nada. O registry entrega a conta ATIVA da filial; se ela nao e a que
   * recebeu esta cobranca (vinculo trocado, credencial revogada), a resposta
   * e UNAVAILABLE e nunca uma consulta em outra conta, que diria "nao achei"
   * sobre dinheiro que esta do outro lado.
   */
  private async observe(
    row: DeadLetterRow,
    intent: { providerChargeId: string | null },
    charge: {
      id: string;
      provider: string;
      amountCents: number;
      accountRef: string | null;
      environment: string;
      providerChargeId: string | null;
    },
  ): Promise<ProviderObservation> {
    if (charge.provider !== MERCADOPAGO_PROVIDER) {
      return { kind: 'UNAVAILABLE', reason: 'PROVIDER_NOT_SUPPORTED' };
    }
    if (!this.providers) {
      return { kind: 'UNAVAILABLE', reason: 'PROVIDER_READ_NOT_CONFIGURED' };
    }
    let provedor: PixOnlineProvider;
    try {
      provedor = await this.providers.for({
        tenantId: row.tenantId,
        branchId: row.branchId,
      });
    } catch {
      return { kind: 'UNAVAILABLE', reason: 'ORIGINAL_CREDENTIAL_UNAVAILABLE' };
    }
    if (
      provedor.provider !== MERCADOPAGO_PROVIDER ||
      !charge.accountRef ||
      provedor.accountRef !== charge.accountRef ||
      provedor.environment !== charge.environment
    ) {
      return {
        kind: 'UNAVAILABLE',
        reason: 'ORIGINAL_RECEIVER_OR_ENVIRONMENT_UNAVAILABLE',
      };
    }

    const identity = {
      referenceId: charge.id,
      amountCents: charge.amountCents,
    };
    const known = intent.providerChargeId ?? charge.providerChargeId;
    try {
      if (known) {
        const consulted = await provedor.consultCharge(known, identity);
        if (consulted.providerChargeId !== known) {
          return { kind: 'ERROR', code: 'PROVIDER_PAYMENT_ID_MISMATCH' };
        }
        return { kind: 'PAYMENT', observation: toObservation(consulted) };
      }
      if (!provedor.listChargesByReference) {
        return { kind: 'UNAVAILABLE', reason: 'REFERENCE_SEARCH_UNSUPPORTED' };
      }
      const search = await provedor.listChargesByReference(charge.id);
      if (!search.complete) {
        return { kind: 'SEARCH', complete: false, observations: [] };
      }
      const observations: ProviderPaymentObservation[] = [];
      for (const id of search.providerChargeIds) {
        const consulted = await provedor.consultCharge(id, identity);
        if (consulted.providerChargeId !== id) {
          return { kind: 'ERROR', code: 'PROVIDER_PAYMENT_ID_MISMATCH' };
        }
        observations.push(toObservation(consulted));
      }
      return { kind: 'SEARCH', complete: true, observations };
    } catch (error) {
      return { kind: 'ERROR', code: errorCode(error) };
    }
  }
}

function toObservation(
  consulted: PixOnlineChargeStatus,
): ProviderPaymentObservation {
  return {
    providerChargeId: consulted.providerChargeId,
    providerStatus: consulted.providerStatus,
    paid: consulted.paid,
    refundedChargeId: consulted.refundedChargeId,
    refundedCents: consulted.refundedCents,
    providerRefundCount: consulted.providerRefundCount ?? null,
    dispute: consulted.dispute ?? null,
  };
}

function describeObservation(
  provider: ProviderObservation,
): RefundDispositionItem['observation'] {
  const payments =
    provider.kind === 'PAYMENT'
      ? [provider.observation]
      : provider.kind === 'SEARCH'
        ? provider.observations
        : [];
  return {
    kind: provider.kind,
    detail:
      provider.kind === 'UNAVAILABLE'
        ? provider.reason
        : provider.kind === 'ERROR'
          ? provider.code
          : provider.kind === 'SEARCH'
            ? `complete=${provider.complete};results=${payments.length}`
            : null,
    payments: payments.map((payment) => ({
      providerChargeId: payment.providerChargeId,
      providerStatus: payment.providerStatus,
      paid: payment.paid,
      refundedCents: payment.refundedCents,
      providerRefundCount: payment.providerRefundCount,
    })),
    digest: createHash('sha256').update(JSON.stringify(provider)).digest('hex'),
  };
}

function errorCode(error: unknown): string {
  let raw = 'UNKNOWN';
  if (error instanceof IntegrationAdapterError) {
    raw = error.code;
  } else if (error instanceof HttpException) {
    const response = error.getResponse();
    raw =
      response && typeof response === 'object' && 'code' in response
        ? String(response.code)
        : error.name;
  } else if (error instanceof Error) {
    raw = error.name;
  }
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9_:-]/g, '_')
    .slice(0, 120);
}
