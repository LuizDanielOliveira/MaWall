import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type ProductionPrintDispatch } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  renderEnvelopeToEscPos,
  SINGLE_COPIES,
  type PrintCopies,
} from '../printing/escpos-documents';
import { DocumentsService } from './documents.service';
import type {
  ClaimProductionPrintDto,
  ConfirmProductionPrintDto,
  ProductionPrintResultDto,
  ReprintProductionPrintDto,
} from './dto/production-print.dto';

type Kind = 'KITCHEN' | 'BAR' | 'ORDER';
const unitKey = (kind: Kind, id: string) => `${kind}:${id}`;
const REPRINT_ACTIVE_WINDOW_MS = 120_000;
const hash = (value: string | Uint8Array) =>
  createHash('sha256').update(value).digest('hex');

/**
 * A committed reservation grants exactly one automatic handoff. Reservations
 * never expire: if the client crashes after touching the spooler, retrying
 * could print twice. An operator must review/reprint that uncertain outcome.
 * Only /confirm means somebody actually checked the paper.
 */
@Injectable()
export class ProductionPrintService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly documents: DocumentsService,
    private readonly audit: AuditLogService,
  ) {}

  async activate(user: JwtPayload, permissions: readonly string[]) {
    const branchId = this.branchOf(user);
    if (
      !permissions.some((permission) =>
        [
          'document.print_kitchen',
          'document.print_bar',
          'document.print_bill',
        ].includes(permission),
      )
    ) {
      throw new ForbiddenException('Permissão de impressão necessária');
    }
    return this.prisma.$transaction(async (tx) => {
      const branches = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT "id" FROM "Branch" WHERE "id" = ${branchId} AND "tenantId" = ${user.tenantId} FOR UPDATE`,
      );
      if (branches.length !== 1)
        throw new NotFoundException('Filial não encontrada');
      const settings = await tx.branchSettings.upsert({
        where: { branchId, tenantId: user.tenantId },
        create: { tenantId: user.tenantId, branchId },
        update: {},
        select: { centralPrintStartedAt: true },
      });
      if (settings.centralPrintStartedAt)
        return { watchingSince: settings.centralPrintStartedAt.toISOString() };
      const startedAt = new Date();
      await tx.branchSettings.updateMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          centralPrintStartedAt: null,
        },
        data: { centralPrintStartedAt: startedAt },
      });
      await this.audit.createWithin(tx, {
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: 'document.central.activated',
        entity: 'Branch',
        entityId: branchId,
        metadata: { watchingSince: startedAt.toISOString() },
      });
      return { watchingSince: startedAt.toISOString() };
    });
  }

  async claim(
    user: JwtPayload,
    ticketId: string,
    kind: Kind,
    dto: ClaimProductionPrintDto,
  ) {
    const branchId = this.branchOf(user);
    return this.prisma.$transaction(async (tx) => {
      const orderId = await this.lockUnit(tx, user, branchId, ticketId, kind);
      const existing = await tx.productionPrintDispatch.findFirst({
        where: {
          tenantId: user.tenantId,
          branchId,
          unitKey: unitKey(kind, ticketId),
        },
      });
      if (existing) return { claimed: false, dispatch: snapshot(existing) };
      const envelope = await this.document(tx, user, ticketId, kind);
      // A primeira impressao da comanda e a automatica: sai com as vias que a
      // filial escolheu. A reimpressao (abaixo) sai com uma de cada.
      const bytes = renderEnvelopeToEscPos(
        envelope,
        await this.autoPrintCopies(tx, user.tenantId, branchId),
      );
      const claimToken = randomUUID();
      const row = await tx.productionPrintDispatch.create({
        data: {
          tenantId: user.tenantId,
          branchId,
          ticketId: kind === 'ORDER' ? null : ticketId,
          orderId,
          unitKey: unitKey(kind, ticketId),
          referenceCode: envelope.data.orderCode,
          documentType: envelope.type,
          deviceId: dto.deviceId,
          printerName: dto.printerName,
          claimTokenHash: hash(claimToken),
          payloadSha256: hash(bytes),
          byteLength: bytes.length,
          createdBy: user.sub,
          claimedBy: user.sub,
        },
      });
      await this.record(tx, user, row, 'document.dispatch.reserved');
      return grant(row, claimToken, bytes);
    });
  }

  async result(
    user: JwtPayload,
    ticketId: string,
    kind: Kind,
    dto: ProductionPrintResultDto,
  ) {
    const branchId = this.branchOf(user);
    return this.prisma.$transaction(async (tx) => {
      await this.lockUnit(tx, user, branchId, ticketId, kind);
      const row = await this.existing(tx, user, branchId, ticketId, kind);
      if (
        row.deviceId !== dto.deviceId ||
        row.claimTokenHash !== hash(dto.claimToken)
      ) {
        throw new ConflictException(
          'Esta tentativa pertence a outro envio. Atualize a central.',
        );
      }
      if (row.state !== 'RESERVED') {
        // Duplicate delivery of the same receipt is harmless. It cannot undo
        // a human confirmation or convert a terminal outcome into a retry.
        if (row.state === dto.outcome || row.state === 'CONFIRMED')
          return snapshot(row);
        throw new ConflictException(
          'O resultado deste envio já foi registrado. Confira a impressão.',
        );
      }
      const updated = await tx.productionPrintDispatch.update({
        where: { id: row.id, tenantId: user.tenantId, branchId },
        data: {
          state: dto.outcome,
          failureCode:
            dto.outcome === 'SUBMITTED'
              ? null
              : (dto.failureCode ?? 'LOCAL_HANDOFF_UNCERTAIN'),
          submittedAt: dto.outcome === 'SUBMITTED' ? new Date() : null,
        },
      });
      await this.record(
        tx,
        user,
        updated,
        `document.dispatch.${dto.outcome.toLowerCase()}`,
      );
      return snapshot(updated);
    });
  }

  async reprint(
    user: JwtPayload,
    ticketId: string,
    kind: Kind,
    dto: ReprintProductionPrintDto,
  ) {
    if (dto.acknowledgeDuplicateRisk !== true || dto.reason.trim().length < 6) {
      throw new BadRequestException(
        'Confirme a conferência da impressão e informe o motivo.',
      );
    }
    const branchId = this.branchOf(user);
    return this.prisma.$transaction(async (tx) => {
      await this.lockUnit(tx, user, branchId, ticketId, kind);
      const row = await this.existing(tx, user, branchId, ticketId, kind);
      if (row.lastReprintRequestId === dto.requestId)
        return { claimed: false, dispatch: snapshot(row) };
      if (row.attempt !== dto.expectedAttempt)
        throw new ConflictException(
          'A tentativa mudou. Atualize antes de conferir a impressão.',
        );
      if (
        row.state === 'RESERVED' &&
        Date.now() - row.claimedAt.getTime() < REPRINT_ACTIVE_WINDOW_MS
      ) {
        throw new ConflictException(
          'O envio ainda pode estar em andamento. Aguarde dois minutos e confira a impressora.',
        );
      }
      // A human-requested new attempt reflects cancellations since the first
      // print. Its bytes are frozen again; cancelled items never reappear.
      const envelope = await this.document(tx, user, ticketId, kind);
      // A primeira impressao automatica falhou ANTES do papel (FAILED na
      // tentativa 1: fila local bloqueada ou rota trocada antes do envio).
      // A nova tentativa e a mesma impressao: sai com as vias da filial e sem
      // o aviso de reimpressao, porque nada saiu nem foi preparado por ela.
      // Depois de algo sair (ou poder ter saido), reimprimir e uma de cada.
      const neverPrinted = row.state === 'FAILED' && row.attempt === 1;
      if (!neverPrinted)
        envelope.footer.push('REIMPRESSAO - confira os itens ja preparados.');
      const bytes = renderEnvelopeToEscPos(
        envelope,
        neverPrinted
          ? await this.autoPrintCopies(tx, user.tenantId, branchId)
          : SINGLE_COPIES,
      );
      const claimToken = randomUUID();
      const updated = await tx.productionPrintDispatch.update({
        where: { id: row.id, tenantId: user.tenantId, branchId },
        data: {
          state: 'RESERVED',
          deviceId: dto.deviceId,
          printerName: dto.printerName,
          claimTokenHash: hash(claimToken),
          claimedBy: user.sub,
          lastReprintRequestId: dto.requestId,
          payloadSha256: hash(bytes),
          byteLength: bytes.length,
          attempt: { increment: 1 },
          claimedAt: new Date(),
          failureCode: null,
          submittedAt: null,
          confirmedAt: null,
        },
      });
      await this.record(
        tx,
        user,
        updated,
        'document.dispatch.reprint_requested',
        { previousState: row.state, reason: dto.reason.trim() },
      );
      return grant(updated, claimToken, bytes);
    });
  }

  async confirm(
    user: JwtPayload,
    ticketId: string,
    kind: Kind,
    dto: ConfirmProductionPrintDto,
  ) {
    if (dto.paperConfirmed !== true)
      throw new BadRequestException('Confirme que o papel saiu.');
    const branchId = this.branchOf(user);
    return this.prisma.$transaction(async (tx) => {
      await this.lockUnit(tx, user, branchId, ticketId, kind);
      const row = await this.existing(tx, user, branchId, ticketId, kind);
      if (row.attempt !== dto.expectedAttempt)
        throw new ConflictException(
          'A tentativa mudou. Atualize antes de conferir a impressão.',
        );
      if (row.state === 'CONFIRMED') return snapshot(row);
      if (
        row.state === 'RESERVED' &&
        Date.now() - row.claimedAt.getTime() < REPRINT_ACTIVE_WINDOW_MS
      )
        throw new ConflictException(
          'O envio ainda pode estar em andamento. Aguarde e confira a impressora.',
        );
      const updated = await tx.productionPrintDispatch.update({
        where: { id: row.id, tenantId: user.tenantId, branchId },
        data: {
          state: 'CONFIRMED',
          confirmedAt: new Date(),
          failureCode: null,
        },
      });
      await this.record(tx, user, updated, 'document.dispatch.paper_confirmed');
      return snapshot(updated);
    });
  }

  async pending(
    user: JwtPayload,
    permissions: readonly string[],
    state?: 'SUBMITTED',
  ) {
    const branchId = this.branchOf(user);
    const documentTypes: string[] = [];
    if (permissions.includes('document.print_kitchen'))
      documentTypes.push('KITCHEN_TICKET');
    if (permissions.includes('document.print_bar'))
      documentTypes.push('BAR_TICKET');
    if (permissions.includes('document.print_bill'))
      documentTypes.push('ORDER_RECEIPT');
    if (documentTypes.length === 0) return { items: [] };
    const rows = await this.prisma.productionPrintDispatch.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        documentType: { in: documentTypes },
        ...(state === 'SUBMITTED'
          ? {
              state,
              submittedAt: { gte: new Date(Date.now() - 24 * 60 * 60_000) },
            }
          : { state: { in: ['RESERVED', 'FAILED', 'UNCERTAIN'] } }),
      },
      orderBy:
        state === 'SUBMITTED'
          ? [{ submittedAt: 'desc' }, { id: 'desc' }]
          : [{ claimedAt: 'asc' }, { id: 'asc' }],
      take: 100,
      // Do not read customer notes/payloads or bearer capabilities in a list.
      select: dispatchSelection,
    });
    return { items: rows.map(snapshot) };
  }

  private branchOf(user: JwtPayload) {
    if (!user.branchId)
      throw new BadRequestException('Usuário sem filial ativa');
    return user.branchId;
  }

  /** Vias da impressao automatica da filial; sem configuracao, uma de cada. */
  private async autoPrintCopies(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
  ): Promise<PrintCopies> {
    const settings = await tx.branchSettings.findFirst({
      where: { tenantId, branchId },
      select: { autoPrintTicketCopies: true, autoPrintCourierCopies: true },
    });
    if (!settings) return SINGLE_COPIES;
    return {
      ticket: settings.autoPrintTicketCopies,
      courier: settings.autoPrintCourierCopies,
    };
  }

  private async lockUnit(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    branchId: string,
    ticketId: string,
    kind: Kind,
  ) {
    if (kind === 'ORDER') {
      const rows = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT "id" FROM "Order" WHERE "id" = ${ticketId} AND "tenantId" = ${user.tenantId} AND "branchId" = ${branchId} FOR UPDATE`,
      );
      if (rows.length !== 1)
        throw new NotFoundException('Pedido não encontrado');
      return rows[0].id;
    }
    const rows = await tx.$queryRaw<
      Array<{ id: string; orderId: string }>
    >(Prisma.sql`
      SELECT t."id", t."orderId" FROM "KitchenTicket" t
      JOIN "KitchenStation" s ON s."id" = t."kitchenStationId" AND s."tenantId" = t."tenantId" AND s."branchId" = t."branchId"
      WHERE t."id" = ${ticketId} AND t."tenantId" = ${user.tenantId} AND t."branchId" = ${branchId}
      AND ${kind === 'BAR' ? Prisma.sql`s."type" = 'BAR'` : Prisma.sql`s."type" <> 'BAR'`}
      FOR UPDATE OF t`);
    if (rows.length !== 1)
      throw new NotFoundException('Comanda não encontrada para este destino');
    return rows[0].orderId;
  }

  private document(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    id: string,
    kind: Kind,
  ) {
    return kind === 'ORDER'
      ? this.documents.orderReceipt(user, id, tx)
      : this.documents.ticket(user, id, kind, tx);
  }

  private async existing(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    branchId: string,
    ticketId: string,
    kind: Kind,
  ) {
    const row = await tx.productionPrintDispatch.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        unitKey: unitKey(kind, ticketId),
      },
    });
    if (!row) throw new NotFoundException('Envio de impressão não encontrado');
    return row;
  }

  private async record(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    row: ProductionPrintDispatch,
    action: string,
    extra: Prisma.InputJsonObject = {},
  ) {
    await this.audit.createWithin(tx, {
      tenantId: user.tenantId,
      branchId: row.branchId,
      userId: user.sub,
      action,
      entity: 'ProductionPrintDispatch',
      entityId: row.id,
      metadata: {
        ticketId: row.ticketId,
        orderId: row.orderId,
        documentType: row.documentType,
        state: row.state,
        attempt: row.attempt,
        payloadSha256: row.payloadSha256,
        ...extra,
      },
    });
  }
}

const dispatchSelection = {
  id: true,
  ticketId: true,
  orderId: true,
  referenceCode: true,
  documentType: true,
  state: true,
  deviceId: true,
  printerName: true,
  attempt: true,
  claimedAt: true,
  updatedAt: true,
  submittedAt: true,
  confirmedAt: true,
  failureCode: true,
} satisfies Prisma.ProductionPrintDispatchSelect;
type SnapshotRow = Prisma.ProductionPrintDispatchGetPayload<{
  select: typeof dispatchSelection;
}>;
function snapshot(row: SnapshotRow) {
  return {
    id: row.id,
    ticketId: row.ticketId,
    orderId: row.orderId,
    referenceCode: row.referenceCode,
    documentType: row.documentType,
    state: row.state,
    deviceId: row.deviceId,
    printerName: row.printerName,
    attempt: row.attempt,
    claimedAt: row.claimedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    submittedAt: row.submittedAt?.toISOString() ?? null,
    confirmedAt: row.confirmedAt?.toISOString() ?? null,
    failureCode: row.failureCode,
  };
}
function grant(
  row: ProductionPrintDispatch,
  claimToken: string,
  bytes: Uint8Array,
) {
  return {
    claimed: true,
    dispatch: snapshot(row),
    claimToken,
    payload: {
      encoding: 'escpos' as const,
      base64: Buffer.from(bytes).toString('base64'),
      byteLength: row.byteLength,
      sha256: row.payloadSha256,
      version: row.payloadVersion,
    },
  };
}
