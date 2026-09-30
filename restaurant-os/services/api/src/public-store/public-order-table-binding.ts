import { Prisma, TableSessionStatus } from '@prisma/client';
import {
  lockBillForUpdate,
  lockRestaurantTableForUpdate,
} from '../database/transaction-locks';
import type { ResolvedStore } from './public-store-resolver.service';
import { tableClosed, tableNotFound } from './public-store-error-copy';
import { ConflictException } from '@nestjs/common';
import { PUBLIC_TABLE_SESSION_CHANGED } from './public-store-error-copy';

/** Metadata de destino, nunca pagamento. Mesma hierarquia Bill -> Table. */
export async function lockBoundTableAdmission(
  tx: Prisma.TransactionClient,
  store: Pick<ResolvedStore, 'tenantId' | 'branchId'>,
  binding: { tableId: string; sessionId: string; tokenHash: string },
) {
  const session = await tx.tableSession.findFirst({
    where: {
      tenantId: store.tenantId,
      branchId: store.branchId,
      id: binding.sessionId,
      tableId: binding.tableId,
    },
    select: { id: true },
  });
  if (!session) throw sessionChanged();
  const bill = await tx.bill.findFirst({
    where: {
      tenantId: store.tenantId,
      branchId: store.branchId,
      tableSessionId: binding.sessionId,
    },
    select: { id: true },
  });
  if (
    bill &&
    !(await lockBillForUpdate(tx, store.tenantId, store.branchId, bill.id))
  ) {
    throw tableClosed();
  }
  if (
    !(await lockRestaurantTableForUpdate(
      tx,
      store.tenantId,
      store.branchId,
      binding.tableId,
    ))
  ) {
    throw tableNotFound();
  }
  // Nova statement APOS esperar as travas: close/reopen e QR rotate vencidos
  // durante a espera nao podem se esconder no snapshot da primeira leitura.
  const current = await tx.tableSession.findFirst({
    where: {
      tenantId: store.tenantId,
      branchId: store.branchId,
      id: binding.sessionId,
      tableId: binding.tableId,
    },
    select: { status: true },
  });
  const currentBill = await tx.bill.findFirst({
    where: {
      tenantId: store.tenantId,
      branchId: store.branchId,
      tableSessionId: binding.sessionId,
    },
    select: { id: true },
  });
  if (
    !current ||
    current.status !== TableSessionStatus.OPEN ||
    currentBill?.id !== bill?.id
  )
    throw sessionChanged();
  const qr = await tx.tableQrToken.findFirst({
    where: {
      tenantId: store.tenantId,
      branchId: store.branchId,
      tableId: binding.tableId,
      tokenHash: binding.tokenHash,
      active: true,
    },
    select: { id: true },
  });
  if (!qr) throw tableNotFound();
}

export function sessionChanged() {
  return new ConflictException({
    code: PUBLIC_TABLE_SESSION_CHANGED,
    message:
      'O atendimento da mesa mudou. Recupere o pedido original; nao envie para outra sessao.',
  });
}
