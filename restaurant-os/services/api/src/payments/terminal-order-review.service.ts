import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, type PaymentCharge } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { effectiveActorId } from '../auth/effective-actor';
import { PrismaService } from '../database/prisma.service';
import { lockBillForUpdate } from '../database/transaction-locks';
import { receivedCents } from '../bills/received-payment';
import {
  assertPaymentReservationCapacity,
  reservedPaymentCentsWithin,
  pendingReceiptCentsWithin,
} from './payment-target-reservations';
import { PaymentChargesService } from './payment-charges.service';
import {
  POINT_ORDERS_REGISTRY,
  type PointOrdersRegistry,
} from './point-orders.port';
import { RefundIntentService } from './refund-intent.service';
import {
  isLatePaymentMarker,
  TERMINAL_RELEASE_WATCH_MS,
} from './terminal-charge-machine';
import { provedorDaLinha } from './terminal-protocol-reader';

export type TerminalReviewVerdict =
  'approved_on_device' | 'not_approved_on_device';
export type TerminalReviewProof = {
  row: PaymentCharge;
  paymentId: string | null;
  orderStatus: string | null;
  observedAt: number;
  recoveredOrderId?: string;
};

/** Human intent is journaled separately from provider evidence. No network
 * runs while Bill/charge locks or the HTTP command transaction are held. */
@Injectable()
export class TerminalOrderReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly charges: PaymentChargesService,
    private readonly refunds: RefundIntentService,
    private readonly audit: AuditLogService,
    @Inject(POINT_ORDERS_REGISTRY)
    private readonly registry: PointOrdersRegistry,
  ) {}

  private scope(user: JwtPayload) {
    if (!user.branchId)
      throw new BadRequestException({ code: 'ACTIVE_BRANCH_REQUIRED' });
    return { tenantId: user.tenantId, branchId: user.branchId };
  }

  private async row(user: JwtPayload, id: string) {
    const { tenantId, branchId } = this.scope(user);
    const row = await this.prisma.paymentCharge.findFirst({
      where: {
        tenantId,
        branchId,
        id,
        rail: 'TERMINAL',
        terminalProtocol: 'orders',
      },
    });
    if (!row)
      throw new NotFoundException({ code: 'TERMINAL_CHARGE_NOT_FOUND' });
    return row;
  }

  async view(user: JwtPayload, id: string) {
    await this.row(user, id);
    return this.charges.terminalOrderView(user, id);
  }

  async live(user: JwtPayload, billId?: string) {
    const { tenantId, branchId } = this.scope(user);
    const rows = await this.prisma.paymentCharge.findMany({
      where: {
        tenantId,
        branchId,
        rail: 'TERMINAL',
        terminalProtocol: 'orders',
        ...(billId ? { billId } : {}),
        OR: [
          { status: 'PENDING' },
          { status: 'PAID', settledAt: null },
          {
            status: { in: ['EXPIRED', 'CANCELLED', 'FAILED'] },
            settleError: { startsWith: 'TERMINAL_LATE_PAYMENT' },
            refundIntent: { is: null },
          },
        ],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 101,
      select: { id: true },
    });
    return {
      charges: await Promise.all(
        rows
          .slice(0, 100)
          .map(({ id }) => this.charges.terminalOrderView(user, id)),
      ),
      truncated: rows.length > 100,
    };
  }

  /** Search failure, ambiguity or a changed receiving account can never be
   * interpreted as "not approved". The provider wins over the operator. */
  async prepare(
    user: JwtPayload,
    id: string,
    options: { orderId?: string; refund?: boolean } = {},
  ): Promise<TerminalReviewProof> {
    if (this.prisma.hasAmbientTransaction())
      throw new Error('TERMINAL_REVIEW_NETWORK_INSIDE_TRANSACTION');
    const row = await this.row(user, id);
    if (
      options.orderId &&
      (!/^[A-Za-z0-9_-]{1,64}$/.test(options.orderId) ||
        (row.terminalIntentId && options.orderId !== row.terminalIntentId))
    )
      throw new ConflictException({
        code: 'TERMINAL_REVIEW_IDENTITY_MISMATCH',
      });
    const resolved = await provedorDaLinha(this.registry, row);
    if (!resolved.ok)
      throw new ServiceUnavailableException({
        code: `TERMINAL_REVIEW_${resolved.motivo}`,
      });
    const provider = resolved.cliente;
    let orderStatus: string | null = null;
    let orderPaymentId: string | null = null;
    const orderId = row.terminalIntentId ?? options.orderId;
    if (orderId) {
      const order = await provider.getOrder(orderId);
      if (
        order.orderId !== orderId ||
        order.externalReference !== row.id ||
        order.terminalId !== row.terminalDeviceId
      ) {
        throw new ConflictException({
          code: 'TERMINAL_REVIEW_IDENTITY_MISMATCH',
        });
      }
      orderStatus = order.status;
      if (order.status === 'processed' || order.status === 'refunded') {
        orderPaymentId = order.payment?.referenceId ?? null;
        if (
          !orderPaymentId ||
          order.payment?.amountCents !== row.amountCents ||
          (order.status !== 'refunded' &&
            order.payment.paidCents !== row.amountCents) ||
          (order.status === 'refunded' && !options.refund)
        ) {
          throw new ConflictException({
            code: 'TERMINAL_REVIEW_PAYMENT_REQUIRES_RECONCILIATION',
          });
        }
      }
    }
    const hits = await provider.searchPaymentsByExternalReference(row.id);
    const matching = hits.filter(
      (hit) =>
        hit.externalReference === row.id &&
        hit.accountRef === row.accountRef &&
        hit.liveMode === (row.environment === 'production') &&
        hit.currency === 'BRL',
    );
    if (matching.length !== hits.length)
      throw new ConflictException({
        code: 'TERMINAL_REVIEW_IDENTITY_MISMATCH',
      });
    const paid = matching.filter(
      (hit) => hit.status === 'approved' && hit.statusDetail === 'accredited',
    );
    if (
      paid.length > 1 ||
      paid.some((hit) => hit.amountCents !== row.amountCents)
    ) {
      throw new ConflictException({
        code: 'TERMINAL_REVIEW_PAYMENT_AMBIGUOUS',
      });
    }
    const paymentId = paid[0]?.providerPaymentId ?? orderPaymentId;
    if (
      (orderPaymentId && paymentId !== orderPaymentId) ||
      (row.providerChargeId && paymentId !== row.providerChargeId)
    ) {
      throw new ConflictException({ code: 'TERMINAL_REVIEW_PAYMENT_CHANGED' });
    }
    // An indexed result still processing/refunded cannot justify releasing a bill.
    if (
      !paymentId &&
      matching.some((hit) => !['rejected', 'cancelled'].includes(hit.status))
    ) {
      throw new ConflictException({
        code: 'TERMINAL_REVIEW_PAYMENT_INDETERMINATE',
      });
    }
    return {
      row,
      paymentId,
      orderStatus,
      observedAt: Date.now(),
      ...(!row.terminalIntentId && orderId
        ? { recoveredOrderId: orderId }
        : {}),
    };
  }

  private async lock(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    proof: TerminalReviewProof,
  ) {
    const scope = this.scope(user);
    if (
      Date.now() - proof.observedAt > 30_000 ||
      proof.row.tenantId !== scope.tenantId ||
      proof.row.branchId !== scope.branchId
    ) {
      throw new ConflictException({ code: 'TERMINAL_REVIEW_EVIDENCE_STALE' });
    }
    if (
      !proof.row.billId ||
      !(await lockBillForUpdate(
        tx,
        scope.tenantId,
        scope.branchId,
        proof.row.billId,
      ))
    ) {
      throw new NotFoundException({ code: 'BILL_NOT_FOUND' });
    }
    const rows = await tx.$queryRaw<PaymentCharge[]>(
      Prisma.sql`SELECT * FROM "PaymentCharge" WHERE "id" = ${proof.row.id} AND "tenantId" = ${scope.tenantId} AND "branchId" = ${scope.branchId} FOR UPDATE`,
    );
    const row = rows[0];
    if (
      !row ||
      row.rail !== 'TERMINAL' ||
      row.terminalProtocol !== 'orders' ||
      row.billId !== proof.row.billId ||
      row.billSplitId !== proof.row.billSplitId ||
      row.amountCents !== proof.row.amountCents ||
      row.accountRef !== proof.row.accountRef ||
      row.environment !== proof.row.environment ||
      row.terminalIntentId !== proof.row.terminalIntentId ||
      row.terminalOrderStatus !== proof.row.terminalOrderStatus ||
      row.providerChargeId !== proof.row.providerChargeId ||
      row.status !== proof.row.status ||
      row.terminalReviewVerdict !== proof.row.terminalReviewVerdict
    ) {
      throw new ConflictException({ code: 'TERMINAL_REVIEW_STATE_CHANGED' });
    }
    return row;
  }

  private async auditWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    row: PaymentCharge,
    action: string,
    after: Prisma.InputJsonObject,
  ) {
    await this.audit.createWithin(tx, {
      ...this.scope(user),
      userId: effectiveActorId(user),
      action,
      entity: 'PaymentCharge',
      entityId: row.id,
      before: { status: row.status, verdict: row.terminalReviewVerdict },
      after,
    });
  }

  async reviewWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    proof: TerminalReviewProof,
    verdict: TerminalReviewVerdict,
  ) {
    const row = await this.lock(tx, user, proof);
    if (
      row.status !== 'PENDING' ||
      (row.terminalOrderStatus !== 'action_required' &&
        proof.orderStatus !== 'action_required')
    ) {
      throw new ConflictException({ code: 'TERMINAL_REVIEW_NOT_REQUIRED' });
    }
    // A provider which still says at_terminal/created did not invite release.
    if (!proof.paymentId && proof.orderStatus !== 'action_required')
      throw new ConflictException({ code: 'TERMINAL_REVIEW_STATE_CHANGED' });
    const release = !proof.paymentId && verdict === 'not_approved_on_device';
    const now = new Date();
    await tx.paymentCharge.update({
      where: { tenantId_branchId_id: { ...this.scope(user), id: row.id } },
      data: {
        terminalReviewVerdict: verdict,
        terminalReviewedBy: effectiveActorId(user),
        terminalReviewedAt: now,
        terminalWatchUntil: new Date(now.getTime() + TERMINAL_RELEASE_WATCH_MS),
        ...(proof.paymentId
          ? {
              providerChargeId: proof.paymentId,
              terminalOrderStatus: 'processed',
              settleError: null,
            }
          : {}),
        ...(release ? { status: 'CANCELLED', settleError: null } : {}),
      },
    });
    await this.auditWithin(tx, user, row, 'payment.terminal_charge.reviewed', {
      verdict,
      providerPaymentFound: Boolean(proof.paymentId),
      released: release,
    });
    return { chargeId: row.id };
  }

  async adoptWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    proof: TerminalReviewProof,
  ) {
    const row = await this.lock(tx, user, proof);
    if (
      !isLatePaymentMarker(row.settleError) ||
      !['EXPIRED', 'CANCELLED', 'FAILED'].includes(row.status) ||
      !proof.paymentId
    )
      throw new ConflictException({ code: 'TERMINAL_LATE_PAYMENT_REQUIRED' });
    if (!row.terminalIntentId && !proof.recoveredOrderId)
      throw new ConflictException({
        code: 'TERMINAL_ORDER_REFERENCE_REQUIRED',
      });
    const refund = await tx.refundIntent.findFirst({
      where: {
        tenantId: row.tenantId,
        branchId: row.branchId,
        paymentChargeId: row.id,
      },
    });
    if (refund)
      throw new ConflictException({
        code: 'TERMINAL_REFUND_ALREADY_REQUESTED',
      });
    const bill = await tx.bill.findFirst({
      where: {
        tenantId: row.tenantId,
        branchId: row.branchId,
        id: row.billId!,
      },
      include: { payments: { include: { reversals: true } } },
    });
    if (
      !bill ||
      bill.closedAt ||
      ['CLOSED', 'CANCELLED'].includes(bill.status) ||
      bill.totalCents - receivedCents(bill.payments) < row.amountCents
    )
      throw new ConflictException({ code: 'TERMINAL_TARGET_ALREADY_PAID' });
    const target = { ...this.scope(user), billId: bill.id };
    assertPaymentReservationCapacity({
      remainingCents: bill.totalCents - receivedCents(bill.payments),
      reservedCents: await reservedPaymentCentsWithin(tx, {
        ...target,
        excludeChargeId: row.id,
      }),
      receivingCents: row.amountCents,
    });
    if (row.billSplitId) {
      const split = await tx.billSplit.findFirst({
        where: {
          tenantId: row.tenantId,
          branchId: row.branchId,
          id: row.billSplitId,
          billId: bill.id,
        },
      });
      if (
        !split ||
        split.totalCents -
          receivedCents(
            bill.payments.filter((payment) => payment.billSplitId === split.id),
          ) <
          row.amountCents
      )
        throw new ConflictException({ code: 'TERMINAL_TARGET_ALREADY_PAID' });
      assertPaymentReservationCapacity({
        remainingCents:
          split.totalCents -
          receivedCents(
            bill.payments.filter((payment) => payment.billSplitId === split.id),
          ),
        reservedCents: await pendingReceiptCentsWithin(tx, {
          ...target,
          billSplitId: split.id,
        }),
        receivingCents: row.amountCents,
      });
    }
    const live = await tx.paymentCharge.findFirst({
      where: {
        tenantId: row.tenantId,
        branchId: row.branchId,
        billId: bill.id,
        id: { not: row.id },
        status: { in: ['PENDING', 'PAID', 'DISPUTED'] },
        OR: [
          { billSplitId: null },
          ...(row.billSplitId ? [{ billSplitId: row.billSplitId }] : [{}]),
        ],
      },
    });
    if (live)
      throw new ConflictException({ code: 'TERMINAL_TARGET_HAS_LIVE_CHARGE' });
    await tx.paymentCharge.update({
      where: { tenantId_branchId_id: { ...this.scope(user), id: row.id } },
      data: {
        status: 'PENDING',
        terminalIntentId: row.terminalIntentId ?? proof.recoveredOrderId,
        providerChargeId: proof.paymentId,
        terminalOrderStatus: 'processed',
        settleError: null,
        terminalWatchUntil: null,
      },
    });
    await this.auditWithin(
      tx,
      user,
      row,
      'payment.terminal_charge.late_adopted',
      {
        status: 'PENDING',
        billId: bill.id,
        orderReferenceRecovered: Boolean(proof.recoveredOrderId),
      },
    );
    return { chargeId: row.id };
  }

  async refundWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    proof: TerminalReviewProof,
    reason: string,
  ) {
    const row = await this.lock(tx, user, proof);
    if (
      !isLatePaymentMarker(row.settleError) ||
      !['EXPIRED', 'CANCELLED', 'FAILED'].includes(row.status) ||
      !proof.paymentId
    )
      throw new ConflictException({ code: 'TERMINAL_LATE_PAYMENT_REQUIRED' });
    if (!row.terminalIntentId && !proof.recoveredOrderId)
      throw new ConflictException({
        code: 'TERMINAL_ORDER_REFERENCE_REQUIRED',
      });
    const linked = !row.terminalIntentId
      ? await tx.paymentCharge.update({
          where: { tenantId_branchId_id: { ...this.scope(user), id: row.id } },
          data: { terminalIntentId: proof.recoveredOrderId },
        })
      : row;
    const intent = await this.refunds.createForLateTerminalWithin(tx, linked, {
      reason,
      createdBy: effectiveActorId(user) ?? user.sub,
    });
    await this.auditWithin(
      tx,
      user,
      row,
      'payment.terminal_charge.late_refund_requested',
      {
        refundIntentId: intent.id,
        orderReferenceRecovered: Boolean(proof.recoveredOrderId),
      },
    );
    return {
      chargeId: row.id,
      refundIntentId: intent.id,
      queued: true as const,
    };
  }
}
