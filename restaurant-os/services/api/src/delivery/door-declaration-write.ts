import { ConflictException, HttpException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { internalError } from '../observability/safe-log';
import {
  doorDeclarationCompatColumns,
  doorPaymentView,
  paymentBasisRefusal,
  validateDoorPayment,
  type DoorPaymentAccepted,
  type DoorPaymentBasis,
  type DoorPaymentInput,
  type DoorPaymentPolicy,
  type DoorPaymentRefusal,
  type DoorPaymentRelease,
  type DoorPaymentView,
} from './door-payment';
import {
  declarationOfAttempt,
  DOOR_POLICY_SETTINGS_SELECT,
  needsTicketCharges,
  policyForStop,
  readDoorPaymentFacts,
  type DoorDeclarationRecord,
} from './door-payment-read';

/**
 * A ESCRITA DA DECLARACAO DA PORTA (Entregas V3 4.3) — sob as travas que o
 * comando ja segura (conta -> entrega, incremento 2), dentro da transacao
 * ambiente do kernel do portal.
 *
 * Tres pecas, e nenhuma move dinheiro:
 *
 *   - `lockedDoorContextWithin`: a porta como ela e AGORA, lida das linhas
 *     travadas (a conta e a entrega) — nunca da leitura sem trava que o corpo
 *     legado ainda usa;
 *   - `assertDoorCommandWithin`: a base que o motoboy viu ainda e a verdade
 *     (409 `COURIER_PAYMENT_BASIS_CHANGED` ANTES de qualquer escrita — PAY06,
 *     PAY10) e o pagamento cabe na politica e no saldo (400, PAY09);
 *   - `recordDoorDeclarationWithin`: o UNICO escritor da tabela.
 */

/** O envelope v2 do pagamento, como o controller o entrega ao servico. */
export type DoorCommand = {
  intentId: string;
  basis: DoorPaymentBasis;
  payment: DoorPaymentInput | null;
};

/** As colunas da entrega TRAVADA que a porta precisa. */
export const LOCKED_DOOR_STOP_SELECT = {
  id: true,
  status: true,
  settledAt: true,
  totalCents: true,
  paymentStatus: true,
  paymentMethod: true,
  courierDeclaredPaymentMethod: true,
  courierDeclaredTenderedCents: true,
  courierDeclaredAt: true,
  orderId: true,
  runId: true,
  attemptNo: true,
  courierId: true,
} satisfies Prisma.DeliveryOrderSelect;

export type LockedDoorStop = Prisma.DeliveryOrderGetPayload<{
  select: typeof LOCKED_DOOR_STOP_SELECT;
}>;

export type LockedDoorContext = {
  view: DoorPaymentView;
  policy: DoorPaymentPolicy;
  /** A revisao mais recente da tentativa atual, ou nula. */
  latest: DoorDeclarationRecord | null;
  runCollectedAt: Date | null;
  /**
   * "JA RECEBI DO CLIENTE" (Entregas V3 4.4, §1.7): na porta que a vista diz
   * PAGA, o que o motoboy pode declarar ter recebido e o TOTAL da conta (ou do
   * pedido, sem conta) — o cliente pagou online e tambem na porta. Nulo quando
   * a porta nao esta paga ou e de parceiro.
   */
  paidConflictDueCents: number | null;
};

type DoorTx = Pick<
  Prisma.TransactionClient,
  | 'bill'
  | 'publicOrderTicket'
  | 'branchSettings'
  | 'deliveryRun'
  | 'order'
  | 'paymentCharge'
  | 'deliveryDoorDeclaration'
>;

/**
 * A PORTA SOB A TRAVA. A conta ja esta travada pelo comando (e por isso e
 * lida pelo id que ele travou); a entrega tambem. Ticket, cobrancas, origem e
 * declaracoes sao lidos na mesma transacao. `withRun` le a corrida (so a
 * correcao precisa de `collectedAt`).
 */
export async function lockedDoorContextWithin(
  tx: DoorTx,
  scope: { tenantId: string; branchId: string },
  stop: LockedDoorStop,
  billId: string | null,
  release: DoorPaymentRelease,
  options: { withRun?: boolean } = {},
): Promise<LockedDoorContext> {
  const { tenantId, branchId } = scope;
  const [bill, ticket, settings, run] = await Promise.all([
    billId
      ? tx.bill.findFirst({
          where: { id: billId, tenantId, branchId },
          select: { totalCents: true, paidCents: true },
        })
      : Promise.resolve(null),
    stop.orderId
      ? tx.publicOrderTicket.findFirst({
          where: { tenantId, branchId, orderId: stop.orderId },
          select: { paymentIntent: true, cashTenderedCents: true },
        })
      : Promise.resolve(null),
    tx.branchSettings.findFirst({
      where: { tenantId, branchId },
      select: DOOR_POLICY_SETTINGS_SELECT,
    }),
    options.withRun && stop.runId
      ? tx.deliveryRun.findFirst({
          where: { id: stop.runId, tenantId, branchId },
          select: { collectedAt: true },
        })
      : Promise.resolve(null),
  ]);
  const facts = await readDoorPaymentFacts(tx, scope, {
    orderIds: stop.orderId ? [stop.orderId] : [],
    chargeOrderIds:
      stop.orderId && needsTicketCharges(ticket, bill !== null)
        ? [stop.orderId]
        : [],
    deliveryIds: [stop.id],
  });
  const policy = policyForStop({
    order: stop.orderId ? facts.orders.get(stop.orderId) : null,
    hasBill: bill !== null,
    settings,
    release,
  });
  const latest = declarationOfAttempt(
    facts.declarations.get(stop.id),
    stop.attemptNo,
  );
  const runCollectedAt = run?.collectedAt ?? null;
  const view = doorPaymentView({
    row: stop,
    ticket: ticket ?? undefined,
    bill: bill ?? undefined,
    ticketCharges: stop.orderId ? facts.charges.get(stop.orderId) : undefined,
    declaration: latest,
    policy,
    runCollectedAt,
  });
  const paidConflictDueCents =
    view.state === 'PAID' && policy.refusal === null
      ? (bill?.totalCents ?? stop.totalCents)
      : null;
  return { view, policy, latest, runCollectedAt, paidConflictDueCents };
}

/** A recusa pura vira a excecao HTTP, com o corpo inteiro (sem PII). */
export function doorRefusalException(
  refusal: DoorPaymentRefusal,
  extra: Record<string, unknown> = {},
): HttpException {
  const { status, ...body } = refusal;
  return new HttpException({ ...body, ...extra }, status);
}

/**
 * A BASE E O PAGAMENTO, conferidos ANTES de qualquer escrita.
 *
 * 409 `COURIER_PAYMENT_BASIS_CHANGED` quando a base que o motoboy viu nao e a
 * de agora — com a base e a porta atuais, para a tela mostrar o valor novo
 * sem reinterpretar o que ele disse (um R$ 100 velho nao vira R$ 60 em
 * silencio). Com `requireRevision` (a correcao), a revisao da declaracao entra
 * no CAS. Depois, a validacao do pagamento contra o saldo SOB A TRAVA e a
 * politica (400: forma recusada pela loja, soma, parceiro).
 */
export function assertDoorCommandWithin(
  context: LockedDoorContext,
  command: DoorCommand,
  options: { requireRevision?: boolean } = {},
): DoorPaymentAccepted | null {
  const changed = paymentBasisRefusal(command.basis, context.view.basis, {
    paymentPresent: command.payment !== null,
    requireRevision: options.requireRevision,
  });
  if (changed) {
    throw doorRefusalException(changed, { payment: context.view });
  }
  if (command.payment === null) return null;
  /*
   * A PORTA PAGA COM DINHEIRO RECEBIDO (§1.7, "Ja recebi do cliente"): o
   * motoboy viu a porta mudar para paga (409 da base) e disse, com uma
   * intencao nova, que ja tinha recebido o valor inteiro. So `RECEIVED`, so
   * na correcao nao, e contra o total da conta: o que ele declara vira
   * custodia no recolhimento, nunca venda, e a ocorrencia de conflito leva o
   * caso ao financeiro.
   */
  const paidConflict =
    context.view.state === 'PAID' &&
    context.paidConflictDueCents !== null &&
    command.basis.state === 'PAID' &&
    command.payment.outcome === 'RECEIVED' &&
    options.requireRevision !== true;
  const validation = validateDoorPayment(
    command.payment,
    paidConflict ? context.paidConflictDueCents : context.view.dueCents,
    context.policy,
  );
  if (!validation.ok) throw doorRefusalException(validation.refusal);
  return validation.payment;
}

/**
 * O UNICO ESCRITOR DE `DeliveryDoorDeclaration`.
 *
 * Insere a revisao (1 no "Concluir entrega", n+1 na correcao, apontando para a
 * anterior) e, NA MESMA transacao, reescreve a projecao de compatibilidade na
 * entrega: `courierDeclaredPaymentMethod`/`TenderedCents` com a declaracao
 * ATUAL quando ela cabe nas colunas antigas (recebido de uma forma so), nulos
 * quando nao cabe, e `courierDeclaredAt` com a hora da revisao.
 *
 * `courierDeclaredAt` SO CRESCE: a hora da revisao e a do relogio, ou um
 * milissegundo depois da anterior quando o relogio nao andou. E isso que faz
 * TODA escrita desta tabela mudar uma coluna observada pelo gatilho da
 * revisao do portal (`DeliveryOrder_courier_portal_update`) — a declaracao nao
 * precisa de gatilho proprio, e a migracao fica sem funcao.
 */
export async function recordDoorDeclarationWithin(
  tx: Pick<
    Prisma.TransactionClient,
    'deliveryDoorDeclaration' | 'deliveryOrder'
  >,
  input: {
    tenantId: string;
    branchId: string;
    stop: Pick<
      LockedDoorStop,
      'id' | 'runId' | 'attemptNo' | 'courierId' | 'courierDeclaredAt'
    >;
    actor: string;
    intentId: string;
    accepted: DoorPaymentAccepted;
    basis: DoorPaymentBasis;
    dueAtAcceptCents: number | null;
    previous: { id: string; revision: number } | null;
    now: Date;
    /** A ocorrencia de pagamento que esta revisao abriu (4.4/4.5), ou nula. */
    incidentId?: string | null;
  },
): Promise<{ id: string; revision: number; at: Date }> {
  const { tenantId, branchId, stop, accepted } = input;
  const before = stop.courierDeclaredAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  const at = input.now.getTime() > before ? input.now : new Date(before + 1);
  const revision = (input.previous?.revision ?? 0) + 1;
  const created = await tx.deliveryDoorDeclaration.create({
    data: {
      tenantId,
      branchId,
      deliveryId: stop.id,
      runId: stop.runId,
      attemptNo: stop.attemptNo,
      courierId: stop.courierId,
      revision,
      supersedesId: input.previous?.id ?? null,
      source: 'COURIER',
      actor: input.actor,
      intentId: input.intentId,
      outcome: accepted.outcome,
      reasonCode: accepted.reasonCode,
      parts: accepted.parts.map((part) => ({
        method: part.method,
        amountCents: part.amountCents,
        tenderedCents: part.tenderedCents,
      })),
      receivedCents: accepted.receivedCents,
      cashAmountCents: accepted.cashAmountCents,
      cashTenderedCents: accepted.cashTenderedCents,
      changeCents: accepted.changeCents,
      basisDueCents: input.basis.dueCents,
      basisState: input.basis.state,
      basisRevision: input.basis.declarationRevision,
      dueAtAcceptCents: input.dueAtAcceptCents,
      incidentId: input.incidentId ?? null,
      createdAt: at,
    },
    select: { id: true },
  });
  // A projecao segue a declaracao ATUAL (a correcao incluida): as colunas
  // antigas nunca dizem uma forma que a revisao de agora desmentiu.
  const compat = doorDeclarationCompatColumns(accepted, 1);
  const projected = await tx.deliveryOrder.updateMany({
    where: { id: stop.id, tenantId, branchId },
    data: {
      courierDeclaredPaymentMethod:
        compat?.courierDeclaredPaymentMethod ?? null,
      courierDeclaredTenderedCents:
        compat?.courierDeclaredTenderedCents ?? null,
      courierDeclaredAt: at,
    },
  });
  if (projected.count !== 1) {
    // A entrega esta travada por quem chama: sumir aqui e defeito, nunca
    // corrida — e a transacao inteira volta.
    throw internalError(
      'DOOR_DECLARATION_PROJECTION_LOST',
      'A entrega travada nao recebeu a projecao da declaracao.',
    );
  }
  return { id: created.id, revision, at };
}

const NOT_CORRECTABLE_MESSAGES: Record<string, string> = {
  NOT_DELIVERED:
    'A entrega ainda não foi concluída; o pagamento vai junto do "Concluir".',
  REVISION_LIMIT:
    'Esta declaração já foi corrigida o máximo de vezes. Fale com a loja.',
};

/** A correcao que ja nao cabe (D2): pt-BR, sem dado pessoal. */
export function declarationNotCorrectable(reason: string): ConflictException {
  return new ConflictException({
    code: 'COURIER_DECLARATION_NOT_CORRECTABLE',
    reason,
    message:
      NOT_CORRECTABLE_MESSAGES[reason] ??
      'A loja já acertou esta entrega; a correção agora é com ela.',
  });
}
