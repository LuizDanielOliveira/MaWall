import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { receivedCents } from './received-payment';
import type { RegisterPaymentDto } from './dto/register-payment.dto';

/** No internal commercial fingerprint or unrelated user data in API responses. */
export const receiptDeclarationSelect = {
  id: true,
  version: true,
  intentId: true,
  billSplitId: true,
  method: true,
  amountCents: true,
  status: true,
  note: true,
  proofReference: true,
  declaredBy: true,
  declaredByName: true,
  declaredAt: true,
  reviewedBy: true,
  reviewedByName: true,
  reviewedAt: true,
  reviewNote: true,
  paymentId: true,
} satisfies Prisma.BillReceiptDeclarationSelect;

export async function receiptBasisWithin(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; branchId: string; billId: string },
) {
  const bill = await tx.bill.findFirst({
    where: {
      id: scope.billId,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
    },
    include: {
      items: { orderBy: { id: 'asc' } },
      splits: {
        orderBy: { id: 'asc' },
        include: { items: { orderBy: { id: 'asc' } } },
      },
      payments: { include: { reversals: true } },
    },
  });
  if (!bill) throw new NotFoundException('Conta não encontrada.');
  const basisFingerprint = createHash('sha256')
    .update(
      JSON.stringify({
        session: bill.tableSessionId,
        order: bill.orderId,
        channel: bill.channel,
        subtotal: bill.subtotalCents,
        fee: bill.serviceFeeCents,
        discount: bill.discountCents,
        total: bill.totalCents,
        items: bill.items.map((item) => [
          item.id,
          item.orderItemId,
          item.nameSnapshot,
          item.quantity,
          item.unitPriceCents,
          item.totalCents,
        ]),
        splits: bill.splits.map((split) => [
          split.id,
          split.totalCents,
          split.items.map((item) => [
            item.billItemId,
            item.quantity,
            item.totalCents,
          ]),
        ]),
      }),
    )
    .digest('hex');
  const remainingCents = Math.max(
    0,
    bill.totalCents - receivedCents(bill.payments),
  );
  return { bill, basisFingerprint, remainingCents };
}

export function receiptTargetRemaining(
  state: Awaited<ReturnType<typeof receiptBasisWithin>>,
  billSplitId: string | null,
): number {
  const { bill, remainingCents } = state;
  if (billSplitId) {
    const split = bill.splits.find((item) => item.id === billSplitId);
    if (!split)
      throw new BadRequestException('A parte não pertence a esta conta.');
    return Math.min(
      remainingCents,
      Math.max(
        0,
        split.totalCents -
          receivedCents(
            bill.payments.filter(
              (payment) => payment.billSplitId === billSplitId,
            ),
          ),
      ),
    );
  }
  if (bill.splits.length === 0) return remainingCents;
  return Math.min(
    remainingCents,
    Math.max(
      0,
      bill.totalCents -
        bill.splits.reduce((total, split) => total + split.totalCents, 0) -
        receivedCents(bill.payments.filter((payment) => !payment.billSplitId)),
    ),
  );
}

export function receiptConflict(code: string, message: string): never {
  throw new ConflictException({ code, message });
}

export function assertReceiptConfirmationEnvelope(
  dto: RegisterPaymentDto,
): void {
  const fields = [
    dto.receiptDeclarationId,
    dto.expectedDeclarationVersion,
    dto.expectedRemainingCents,
  ];
  if (
    fields.some((field) => field !== undefined) &&
    fields.some((field) => field === undefined)
  ) {
    throw new BadRequestException(
      'Informe a declaração, sua versão e o saldo conferido juntos.',
    );
  }
}

/** Bill FOR UPDATE is already held by the canonical payment writer. */
export async function validateReceiptConfirmationWithin(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; branchId: string; billId: string },
  dto: RegisterPaymentDto,
) {
  assertReceiptConfirmationEnvelope(dto);
  if (!dto.receiptDeclarationId) return null;
  const declaration = await tx.billReceiptDeclaration.findFirst({
    where: {
      id: dto.receiptDeclarationId,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      billId: scope.billId,
    },
  });
  if (!declaration)
    throw new NotFoundException('Declaração não encontrada nesta conta.');
  if (
    declaration.status !== 'PENDING_REVIEW' ||
    declaration.version !== dto.expectedDeclarationVersion
  ) {
    receiptConflict(
      'RECEIPT_DECLARATION_REVIEWED',
      'Este recebimento já foi conferido. Atualize a conta.',
    );
  }
  if (
    declaration.method !== dto.method ||
    declaration.amountCents !== dto.amountCents ||
    declaration.billSplitId !== (dto.billSplitId ?? null)
  ) {
    receiptConflict(
      'RECEIPT_DECLARATION_MISMATCH',
      'Método, valor e parte devem corresponder ao recebimento declarado. Rejeite a declaração para corrigi-la.',
    );
  }
  const state = await receiptBasisWithin(tx, scope);
  if (
    state.remainingCents !== dto.expectedRemainingCents ||
    state.basisFingerprint !== declaration.basisFingerprint
  ) {
    receiptConflict(
      'RECEIPT_DECLARATION_STALE',
      'A conta mudou desde a declaração ou conferência. Atualize e confira o recebimento novamente; se o consumo mudou, rejeite e refaça a declaração.',
    );
  }
  return declaration;
}
