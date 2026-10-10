import type { PrismaService } from '../database/prisma.service';
import type { TenantContextService } from '../database/tenant-context.service';
import { MONEY_COMMAND_SCOPES } from '../domain-events/money-command-scopes';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import { MERCADOPAGO_PROVIDER } from './mercadopago-provider.registry';
import type {
  PixOnlineProvider,
  PixOnlineProviderRegistry,
} from './pix-online-provider.port';

/**
 * VERIFICACAO DE UM PAGAMENTO DEVOLVIDO — so leitura, no PSP e no banco.
 *
 * Responde a pergunta que ficou aberta sobre o estorno Pix real de 25/09/2026
 * (pagamento 180817615060, visto so em captura de tela): o provedor devolveu
 * o valor inteiro, e o MaWall registrou essa devolucao UMA vez — RefundIntent
 * `SUCCEEDED/REFUNDED` e, se a cobranca e de uma conta, uma compensacao no
 * razao do mesmo valor?
 *
 * Nenhuma escrita: um GET autenticado no PSP, com a conta que recebeu, e
 * leituras no banco. O veredito e uma frase fechada:
 *
 *   CONFIRMED_REFUNDED_ONCE              PSP devolvido por inteiro, intent
 *                                        SUCCEEDED/REFUNDED, razao compensado
 *                                        uma vez (ou sem razao, no pre-pago);
 *   PSP_REFUNDED_RECORDED_OUTSIDE_INTENT devolvido no painel, sem RefundIntent:
 *                                        a cobranca virou CHARGED_BACK e o
 *                                        razao recebeu o estorno forcado uma
 *                                        vez (runbook de chargeback);
 *   PSP_REFUNDED_LOCAL_INCOMPLETE        o PSP devolveu e o MaWall ainda nao
 *                                        terminou de registrar;
 *   LEDGER_MISMATCH                      o razao nao bate com uma devolucao;
 *   PSP_NOT_REFUNDED                     o PSP nao mostra a devolucao;
 *   UNVERIFIABLE                         nao deu para ler com seguranca.
 */

export type PaymentRefundVerdict =
  | 'CONFIRMED_REFUNDED_ONCE'
  | 'PSP_REFUNDED_RECORDED_OUTSIDE_INTENT'
  | 'PSP_REFUNDED_LOCAL_INCOMPLETE'
  | 'LEDGER_MISMATCH'
  | 'PSP_NOT_REFUNDED'
  | 'UNVERIFIABLE';

/** O escopo de sistema so localiza a cobranca (ids); o resto e do tenant. */
export const PAYMENT_VERIFICATION_SYSTEM_SCOPE = {
  name: 'refund-dead-letter-disposition',
  owner: 'RefundDeadLetterDispositionCli.main',
  reason:
    'Localizar a cobranca de um pagamento conhecido do PSP para verificacao somente leitura (somente ids)',
} as const;

export type PaymentVerificationFacts = {
  charge: {
    amountCents: number;
    status: string;
    billId: string | null;
  } | null;
  intent: {
    status: string;
    outcome: string | null;
    providerRefundedCents: number | null;
  } | null;
  ledger: {
    paymentRecorded: boolean;
    reversals: Array<{ amountCents: number; kind: string }>;
  };
  provider:
    | { kind: 'UNAVAILABLE'; reason: string }
    | { kind: 'ERROR'; code: string }
    | {
        kind: 'PAYMENT';
        providerStatus: string;
        paid: boolean;
        refundedChargeId: string | null;
        refundedCents: number | null;
        providerRefundCount: number | null;
        providerChargeId: string;
      };
};

/** O veredito — funcao pura, cada regra com teste proprio. */
export function judgePaymentRefund(facts: PaymentVerificationFacts): {
  verdict: PaymentRefundVerdict;
  reason: string;
} {
  const { charge, intent, ledger, provider } = facts;
  if (!charge) {
    return { verdict: 'UNVERIFIABLE', reason: 'LOCAL_CHARGE_NOT_FOUND' };
  }
  if (provider.kind === 'UNAVAILABLE') {
    return { verdict: 'UNVERIFIABLE', reason: provider.reason };
  }
  if (provider.kind === 'ERROR') {
    return {
      verdict: 'UNVERIFIABLE',
      reason: `PROVIDER_ERROR:${provider.code}`,
    };
  }

  const status = (provider.providerStatus.split('/')[0] ?? '').toLowerCase();
  const refundedFull =
    status === 'refunded' &&
    provider.refundedChargeId === provider.providerChargeId &&
    provider.refundedCents === charge.amountCents;
  if (!refundedFull) {
    if (
      (provider.refundedCents ?? 0) > 0 ||
      (provider.providerRefundCount ?? 0) > 0
    ) {
      return {
        verdict: 'UNVERIFIABLE',
        reason: 'PROVIDER_PARTIAL_OR_IN_PROGRESS',
      };
    }
    return {
      verdict: 'PSP_NOT_REFUNDED',
      reason: `PROVIDER_STATUS:${provider.providerStatus || 'sem-status'}`,
    };
  }

  const reversedCents = ledger.reversals.reduce(
    (total, reversal) => total + reversal.amountCents,
    0,
  );
  if (charge.billId) {
    if (!ledger.paymentRecorded) {
      return { verdict: 'LEDGER_MISMATCH', reason: 'LEDGER_PAYMENT_MISSING' };
    }
    if (ledger.reversals.length === 0) {
      return {
        verdict: 'PSP_REFUNDED_LOCAL_INCOMPLETE',
        reason: 'LEDGER_NOT_COMPENSATED',
      };
    }
    if (
      ledger.reversals.length !== 1 ||
      reversedCents !== charge.amountCents ||
      ledger.reversals[0].kind !== 'REFUND'
    ) {
      return {
        verdict: 'LEDGER_MISMATCH',
        reason: `LEDGER_REVERSALS:${ledger.reversals.length}:${reversedCents}`,
      };
    }
  } else if (ledger.paymentRecorded || ledger.reversals.length > 0) {
    return { verdict: 'LEDGER_MISMATCH', reason: 'LEDGER_WITHOUT_BILL' };
  }

  if (
    intent?.status === 'SUCCEEDED' &&
    intent.outcome === 'REFUNDED' &&
    intent.providerRefundedCents === charge.amountCents
  ) {
    return { verdict: 'CONFIRMED_REFUNDED_ONCE', reason: 'INTENT_SUCCEEDED' };
  }
  if (!intent && charge.status === 'CHARGED_BACK') {
    return {
      verdict: 'PSP_REFUNDED_RECORDED_OUTSIDE_INTENT',
      reason: 'REFUNDED_IN_PROVIDER_PANEL',
    };
  }
  return {
    verdict: 'PSP_REFUNDED_LOCAL_INCOMPLETE',
    reason: intent ? `INTENT_${intent.status}` : 'INTENT_MISSING',
  };
}

export type PaymentVerificationReport = {
  schema: 'mawall-refund-payment-verification/1';
  observedAt: string;
  providerMethods: ['GET'];
  providerWrites: 0;
  databaseWrites: 0;
  providerPaymentId: string;
  local: {
    paymentChargeId: string | null;
    tenantId: string | null;
    branchId: string | null;
    chargeStatus: string | null;
    amountCents: number | null;
    billBound: boolean;
    refundIntent: {
      id: string;
      status: string;
      outcome: string | null;
      attempts: number;
      providerRefundedCents: number | null;
      lastErrorCode: string | null;
    } | null;
    ledger: {
      paymentRecorded: boolean;
      reversals: Array<{
        amountCents: number;
        kind: string;
        idempotencyKey: string;
        createdAt: string;
      }>;
    };
  };
  provider: PaymentVerificationFacts['provider'];
  verdict: PaymentRefundVerdict;
  reason: string;
};

export class RefundPaymentVerification {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly providers: PixOnlineProviderRegistry | null,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async verify(providerPaymentId: string): Promise<PaymentVerificationReport> {
    const matches = await this.tenantContext.runWithSystemScope(
      PAYMENT_VERIFICATION_SYSTEM_SCOPE,
      () =>
        this.prisma.paymentCharge.findMany({
          where: {
            provider: MERCADOPAGO_PROVIDER,
            providerChargeId: providerPaymentId,
          },
          select: { id: true, tenantId: true, branchId: true },
          take: 2,
        }),
    );
    const observedAt = this.clock().toISOString();
    const empty = {
      schema: 'mawall-refund-payment-verification/1' as const,
      observedAt,
      providerMethods: ['GET'] as ['GET'],
      providerWrites: 0 as const,
      databaseWrites: 0 as const,
      providerPaymentId,
    };
    if (matches.length !== 1) {
      const reason =
        matches.length === 0
          ? 'LOCAL_CHARGE_NOT_FOUND'
          : 'LOCAL_CHARGE_AMBIGUOUS';
      return {
        ...empty,
        local: {
          paymentChargeId: null,
          tenantId: null,
          branchId: null,
          chargeStatus: null,
          amountCents: null,
          billBound: false,
          refundIntent: null,
          ledger: { paymentRecorded: false, reversals: [] },
        },
        provider: { kind: 'UNAVAILABLE', reason },
        verdict: 'UNVERIFIABLE',
        reason,
      };
    }
    const [match] = matches;
    return this.tenantContext.runWithTenantScope(
      {
        tenantId: match.tenantId,
        branchId: match.branchId,
        source: 'internal',
      },
      async () => {
        const charge = await this.prisma.paymentCharge.findFirstOrThrow({
          where: {
            id: match.id,
            tenantId: match.tenantId,
            branchId: match.branchId,
          },
        });
        const intent = await this.prisma.refundIntent.findFirst({
          where: {
            tenantId: match.tenantId,
            branchId: match.branchId,
            paymentChargeId: charge.id,
          },
        });
        const command = await this.prisma.idempotencyKey.findFirst({
          where: {
            tenantId: match.tenantId,
            branchId: match.branchId,
            scope: MONEY_COMMAND_SCOPES.legacyRegisterPayment,
            key: `payment-charge:${charge.id}`,
          },
          select: { id: true },
        });
        const payment = command
          ? await this.prisma.externalPaymentRecord.findFirst({
              where: {
                tenantId: match.tenantId,
                branchId: match.branchId,
                idempotencyKeyId: command.id,
              },
              select: {
                reversals: {
                  select: {
                    amountCents: true,
                    kind: true,
                    idempotencyKey: true,
                    createdAt: true,
                  },
                  orderBy: { createdAt: 'asc' },
                },
              },
            })
          : null;
        const reversals = (payment?.reversals ?? []).map((reversal) => ({
          amountCents: reversal.amountCents,
          kind: reversal.kind,
          idempotencyKey: reversal.idempotencyKey,
          createdAt: reversal.createdAt.toISOString(),
        }));
        const provider = await this.observe(match, providerPaymentId, charge);
        const judged = judgePaymentRefund({
          charge: {
            amountCents: charge.amountCents,
            status: charge.status,
            billId: charge.billId,
          },
          intent: intent
            ? {
                status: intent.status,
                outcome: intent.outcome,
                providerRefundedCents: intent.providerRefundedCents,
              }
            : null,
          ledger: { paymentRecorded: Boolean(payment), reversals },
          provider,
        });
        return {
          ...empty,
          local: {
            paymentChargeId: charge.id,
            tenantId: charge.tenantId,
            branchId: charge.branchId,
            chargeStatus: charge.status,
            amountCents: charge.amountCents,
            billBound: Boolean(charge.billId),
            refundIntent: intent
              ? {
                  id: intent.id,
                  status: intent.status,
                  outcome: intent.outcome,
                  attempts: intent.attempts,
                  providerRefundedCents: intent.providerRefundedCents,
                  lastErrorCode: intent.lastErrorCode,
                }
              : null,
            ledger: { paymentRecorded: Boolean(payment), reversals },
          },
          provider,
          ...judged,
        };
      },
    );
  }

  /** O GET autenticado, na conta e no ambiente que receberam — ou nada. */
  private async observe(
    scope: { tenantId: string; branchId: string },
    providerPaymentId: string,
    charge: {
      id: string;
      amountCents: number;
      accountRef: string | null;
      environment: string;
    },
  ): Promise<PaymentVerificationFacts['provider']> {
    if (!this.providers) {
      return { kind: 'UNAVAILABLE', reason: 'PROVIDER_READ_NOT_CONFIGURED' };
    }
    let provedor: PixOnlineProvider;
    try {
      provedor = await this.providers.for(scope);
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
    try {
      const consulted = await provedor.consultCharge(providerPaymentId, {
        referenceId: charge.id,
        amountCents: charge.amountCents,
      });
      if (consulted.providerChargeId !== providerPaymentId) {
        return { kind: 'ERROR', code: 'PROVIDER_PAYMENT_ID_MISMATCH' };
      }
      return {
        kind: 'PAYMENT',
        providerChargeId: consulted.providerChargeId,
        providerStatus: consulted.providerStatus,
        paid: consulted.paid,
        refundedChargeId: consulted.refundedChargeId,
        refundedCents: consulted.refundedCents,
        providerRefundCount: consulted.providerRefundCount ?? null,
      };
    } catch (error) {
      return { kind: 'ERROR', code: errorCode(error) };
    }
  }
}

function errorCode(error: unknown): string {
  let raw = 'UNKNOWN';
  if (error instanceof IntegrationAdapterError) {
    raw = error.code;
  } else if (error instanceof Error) {
    raw = error.name;
  }
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9_:-]/g, '_')
    .slice(0, 120);
}
