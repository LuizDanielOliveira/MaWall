import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BillStatus, Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { effectiveActorId, withAuditSubject } from '../auth/effective-actor';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { lockBillForUpdate } from '../database/transaction-locks';
import { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import {
  assertPaymentReservationCapacity,
  LIVE_PAYMENT_CHARGE_STATUSES,
  pendingReceiptCentsWithin,
  reservedPaymentCentsWithin,
} from '../payments/payment-target-reservations';
import { BillsService } from './bills.service';
import {
  DeclareReceiptDto,
  RECEIPT_DECLARATION_METHODS,
  RejectReceiptDto,
} from './dto/receipt-declaration.dto';
import {
  receiptBasisWithin,
  receiptConflict,
  receiptTargetRemaining,
} from './receipt-declaration-state';

/** Declarations are evidence awaiting review, never financial receipts. */
@Injectable()
export class BillReceiptDeclarationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billsService: BillsService,
    private readonly audit: AuditLogService,
    private readonly realtime: RealtimeService,
    private readonly settings: SettingsService,
  ) {}

  async declare(user: JwtPayload, billId: string, dto: DeclareReceiptDto) {
    const scope = this.scope(user, billId);
    if (
      !RECEIPT_DECLARATION_METHODS.includes(
        dto.method as (typeof RECEIPT_DECLARATION_METHODS)[number],
      )
    ) {
      throw new BadRequestException(
        'Método não permitido para declarar recebimento.',
      );
    }
    const note = dto.note?.trim() || null;
    const proofReference = dto.proofReference?.trim() || null;
    await this.prisma.$transaction(async (tx) => {
      // Business intent survives journal retention and concurrent different HTTP keys.
      const intentLock = `bill-receipt:${scope.tenantId}:${scope.branchId}:${dto.intentId}`;
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${intentLock}, 0)) IS NULL AS "locked"`,
      );
      const existing = await tx.billReceiptDeclaration.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          intentId: dto.intentId,
        },
      });
      if (existing) {
        if (
          existing.billId !== billId ||
          existing.declaredBy !== user.sub ||
          existing.method !== dto.method ||
          existing.amountCents !== dto.amountCents ||
          existing.billSplitId !== (dto.billSplitId ?? null) ||
          existing.note !== note ||
          existing.proofReference !== proofReference
        ) {
          receiptConflict(
            'RECEIPT_DECLARATION_INTENT_CONFLICT',
            'Esta intenção já identifica outro recebimento. Atualize a conta.',
          );
        }
        return;
      }
      await this.billsService.recalculateForReceiptWithin(tx, user, billId);
      const state = await receiptBasisWithin(tx, scope);
      if (!state.bill.tableSessionId || state.bill.channel !== 'DINE_IN') {
        throw new BadRequestException(
          'A declaração do garçom é exclusiva de contas de mesa.',
        );
      }
      const session = await tx.tableSession.findFirst({
        where: {
          id: state.bill.tableSessionId,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: 'OPEN',
        },
        select: { id: true },
      });
      if (!session)
        throw new BadRequestException(
          'O atendimento desta mesa não está aberto.',
        );
      if (
        state.bill.closedAt ||
        (state.bill.status !== BillStatus.PAYMENT_REQUESTED &&
          state.bill.status !== BillStatus.PARTIALLY_PAID)
      ) {
        throw new BadRequestException(
          'Solicite a conta antes de declarar o recebimento.',
        );
      }
      if (state.remainingCents !== dto.expectedRemainingCents) {
        receiptConflict(
          'RECEIPT_DECLARATION_STALE',
          'O saldo mudou. Atualize a conta e confira o recebimento.',
        );
      }
      const targetRemaining = receiptTargetRemaining(
        state,
        dto.billSplitId ?? null,
      );
      if (
        !Number.isInteger(dto.amountCents) ||
        dto.amountCents <= 0 ||
        dto.amountCents > targetRemaining
      ) {
        throw new BadRequestException(
          'Declare o valor líquido recebido, limitado ao saldo desta conta ou parte.',
        );
      }
      const settings = await this.settings.ensureBranchSettings(
        scope.tenantId,
        scope.branchId,
      );
      if (!settings.allowPartialPayments && dto.amountCents < targetRemaining) {
        throw new BadRequestException(
          'Pagamento parcial está desabilitado. Declare o valor integral da conta ou parte.',
        );
      }
      const activeCharge = await tx.paymentCharge.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          billId: scope.billId,
          billSplitId: dto.billSplitId ?? null,
          status: { in: LIVE_PAYMENT_CHARGE_STATUSES },
        },
        select: { id: true },
      });
      if (activeCharge) {
        receiptConflict(
          'PIX_CHARGE_ACTIVE',
          'Existe uma cobrança online para este saldo. Concilie ou cancele a cobrança antes de declarar outro recebimento.',
        );
      }
      assertPaymentReservationCapacity({
        remainingCents: state.remainingCents,
        reservedCents: await reservedPaymentCentsWithin(tx, scope),
        receivingCents: dto.amountCents,
      });
      assertPaymentReservationCapacity({
        remainingCents: targetRemaining,
        reservedCents: await pendingReceiptCentsWithin(tx, {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          billId: scope.billId,
          billSplitId: dto.billSplitId ?? null,
        }),
        receivingCents: dto.amountCents,
      });
      const actor = await tx.user.findFirstOrThrow({
        where: { id: user.sub, tenantId: user.tenantId },
        select: { name: true },
      });
      const declaration = await tx.billReceiptDeclaration.create({
        data: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          billId: scope.billId,
          intentId: dto.intentId,
          billSplitId: dto.billSplitId ?? null,
          method: dto.method,
          amountCents: dto.amountCents,
          note,
          proofReference,
          declaredBy: user.sub,
          declaredByName: actor.name,
          basisFingerprint: state.basisFingerprint,
        },
      });
      await this.recordChange(
        tx,
        user,
        scope,
        declaration.id,
        'bill.receipt_declared',
        {
          amountCents: dto.amountCents,
          method: dto.method,
          billSplitId: dto.billSplitId ?? null,
        },
      );
    });
    return this.freshBill(user, billId);
  }

  async reject(
    user: JwtPayload,
    billId: string,
    declarationId: string,
    dto: RejectReceiptDto,
  ) {
    const scope = this.scope(user, billId);
    const reason = dto.reason.trim();
    if (reason.length < 3)
      throw new BadRequestException('Informe o motivo da rejeição.');
    await this.prisma.$transaction(async (tx) => {
      await lockBillForUpdate(tx, scope.tenantId, scope.branchId, billId);
      const declaration = await tx.billReceiptDeclaration.findFirst({
        where: {
          id: declarationId,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          billId: scope.billId,
        },
      });
      if (!declaration)
        throw new NotFoundException('Declaração não encontrada nesta conta.');
      if (
        declaration.status !== 'PENDING_REVIEW' ||
        declaration.version !== dto.expectedVersion
      ) {
        receiptConflict(
          'RECEIPT_DECLARATION_REVIEWED',
          'Este recebimento já foi conferido. Atualize a conta.',
        );
      }
      const reviewer = await tx.user.findFirstOrThrow({
        where: { id: user.sub, tenantId: user.tenantId },
        select: { name: true },
      });
      await tx.billReceiptDeclaration.update({
        where: {
          id: declarationId,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          billId: scope.billId,
          status: 'PENDING_REVIEW',
          version: dto.expectedVersion,
        },
        data: {
          status: 'REJECTED',
          version: { increment: 1 },
          reviewedAt: new Date(),
          reviewedBy: user.sub,
          reviewedByName: reviewer.name,
          reviewNote: reason,
        },
      });
      await this.recordChange(
        tx,
        user,
        scope,
        declarationId,
        'bill.receipt_rejected',
        { declaredBy: declaration.declaredBy },
      );
    });
    return this.freshBill(user, billId);
  }

  private async recordChange(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    scope: { tenantId: string; branchId: string; billId: string },
    declarationId: string,
    action: string,
    metadata: Prisma.InputJsonObject,
  ) {
    const bill = await tx.bill.update({
      where: {
        id: scope.billId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
      },
      data: { updatedAt: new Date() },
      select: { tableSessionId: true },
    });
    const identifiers = { billId: scope.billId, declarationId, ...metadata };
    await this.audit.createWithin(tx, {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      userId: effectiveActorId(user),
      action,
      entity: 'BillReceiptDeclaration',
      entityId: declarationId,
      metadata: withAuditSubject(user, identifiers),
    });
    if (bill.tableSessionId) {
      await tx.tableSessionEvent.create({
        data: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          tableSessionId: bill.tableSessionId,
          type: action,
          createdBy: user.sub,
          message:
            action === 'bill.receipt_declared'
              ? 'Recebimento declarado, aguardando conferência do caixa'
              : 'Declaração de recebimento rejeitada pelo caixa',
          metadata: identifiers,
        },
      });
    }
  }

  private async freshBill(user: JwtPayload, billId: string) {
    const bill = await this.billsService.findOne(user, billId);
    this.realtime.emitToBranch(user.tenantId, user.branchId, 'bill.updated', {
      billId: bill.id,
      tableSessionId: bill.tableSessionId,
      updatedAt: bill.updatedAt,
    });
    return bill;
  }

  private scope(user: JwtPayload, billId: string) {
    if (!user.branchId)
      throw new BadRequestException('Usuário sem filial ativa.');
    return { tenantId: user.tenantId, branchId: user.branchId, billId };
  }
}
