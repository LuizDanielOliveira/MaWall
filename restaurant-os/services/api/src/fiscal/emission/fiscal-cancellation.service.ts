import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { FiscalDocument, FiscalDocumentAttempt } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { safeErrorDescriptor } from '../../observability/safe-log';
import { FiscalDocumentRepository } from '../documents/fiscal-document.repository';
import type {
  FiscalDocumentStatus,
  FiscalSefazEnvironment,
} from '../documents/fiscal-document.vocabulary';
import { readFiscalIssuanceCeiling } from '../fiscal-issuance-ceiling';
import { resolveFiscalDocumentCredential } from './fiscal-document-identity';
import {
  FiscalSnapshotError,
  fiscalSnapshotReviewMessage,
} from './fiscal-calculation-snapshot';
import {
  FISCAL_ISSUER,
  FiscalEmissionService,
  uncertainCancellationWhere,
} from './fiscal-emission.service';
import {
  FISCAL_ISSUER_CREDENTIALS,
  type FiscalIssuerCredentials,
} from './fiscal-issuer-credentials';
import {
  FocusNfeError,
  type FiscalIssuerPort,
  type FocusNfceCancelSnapshot,
} from './focus-nfe.port';

/**
 * O CANCELAMENTO DA NFC-e (nota fiscal, passo F4): a nota autorizada volta
 * atras dentro do prazo da SEFAZ (30 min da autorizacao), com a justificativa
 * de 15 a 255 caracteres que a SEFAZ exige.
 *
 * O MESMO DESENHO DA EMISSAO, em menor escala:
 *   1. so a AUTORIZADA, dentro do prazo (`cancellableUntil`), cancela; a ja
 *      cancelada devolve o mesmo desfecho (o segundo clique nao erra);
 *   2. o freio pelo ambiente da NOTA: a nota de producao so cancela com o teto
 *      aberto para producao, e com o token da empresa no ambiente dela;
 *   3. a TENTATIVA `CANCEL` com chave idempotente por conta
 *      (`nfce-cancel:<conta>:<n>`): uma viva por conta (indice do F2), e so
 *      quem vence o CAS PENDING -> SENDING fala com a Focus;
 *   4. o envio pelo `ref` da nota: o reenvio do mesmo cancelamento e seguro
 *      (a Focus responde `already_processed`, e o adaptador consulta);
 *   5. o desfecho: cancelada (hora, justificativa e o codigo da SEFAZ),
 *      recusada (a nota continua autorizada, com o motivo no diario) ou
 *      "tente de novo" (provedor fora, resposta que nao veio).
 *
 * Nada aqui vira 500 nem guarda corpo do provedor: o codigo sanitizado vai
 * para a tentativa e para o diario; a justificativa so na nota cancelada
 * (o CHECK do F2 so a aceita la).
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

export type FiscalCancelResult =
  | { outcome: 'CANCELLED'; documentId: string }
  | { outcome: 'NOT_FOUND' }
  /** Justificativa fora de 15 a 255 caracteres. */
  | { outcome: 'INVALID_REASON' }
  /** So a autorizada cancela (a criada, a enviada, a rejeitada nao). */
  | {
      outcome: 'NOT_CANCELLABLE';
      documentId: string;
      status: FiscalDocumentStatus;
    }
  /** Passou o prazo da SEFAZ: so um evento fiscal (fora daqui) resolve. */
  | { outcome: 'WINDOW_CLOSED'; documentId: string }
  /** Teto de producao fechado ou token da empresa ausente (equipe MaWall). */
  | {
      outcome: 'UNAVAILABLE';
      documentId: string;
      reason: 'PRODUCTION_CLOSED' | 'CREDENTIAL_MISSING';
    }
  /** Outra ida ao provedor desta conta esta acontecendo agora. */
  | { outcome: 'BUSY'; documentId: string }
  /** A SEFAZ (ou a Focus) recusou: a nota continua autorizada. */
  | {
      outcome: 'REFUSED';
      documentId: string;
      code: string;
      message: string | null;
    }
  /** Sem desfecho do provedor; tentar de novo e seguro (mesmo `ref`). */
  | { outcome: 'PENDING_RETRY'; documentId: string; code: string }
  | { outcome: 'REVIEW_REQUIRED'; documentId: string; code: string };

export const FISCAL_CANCEL_REASON_MIN = 15;
export const FISCAL_CANCEL_REASON_MAX = 255;
/** A tentativa SENDING mais velha que isto morreu no meio (a da emissao). */
const STALE_SENDING_MS = 2 * 60_000;

type Clock = () => Date;

class ClaimLost extends Error {}

/** A justificativa como a SEFAZ aceita: sem espacos nas pontas, 15 a 255. */
export function normalizeCancelReason(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.replace(/\s+/gu, ' ').trim();
  return value.length >= FISCAL_CANCEL_REASON_MIN &&
    value.length <= FISCAL_CANCEL_REASON_MAX
    ? value
    : null;
}

@Injectable()
export class FiscalCancellationService {
  private readonly logger = new Logger(FiscalCancellationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly documents: FiscalDocumentRepository,
    @Inject(FISCAL_ISSUER) private readonly issuer: FiscalIssuerPort,
    @Inject(FISCAL_ISSUER_CREDENTIALS)
    private readonly credentials: FiscalIssuerCredentials,
    private readonly emission: FiscalEmissionService,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  async cancel(
    inputScope: { tenantId: string; branchId: string },
    documentId: string,
    rawReason: unknown,
    actorId: string | null,
    now?: Date,
  ): Promise<FiscalCancelResult> {
    const scope = {
      tenantId: inputScope.tenantId,
      branchId: inputScope.branchId,
    };
    const clock: Clock = () => now ?? new Date();
    const reason = normalizeCancelReason(rawReason);
    if (!reason) return { outcome: 'INVALID_REASON' };

    const document = await this.prisma.fiscalDocument.findFirst({
      where: {
        id: documentId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
      },
    });
    if (!document) return { outcome: 'NOT_FOUND' };
    const status = document.status as FiscalDocumentStatus;
    if (status === 'CANCELLED') {
      return { outcome: 'CANCELLED', documentId: document.id };
    }
    if (status !== 'AUTHORIZED') {
      return { outcome: 'NOT_CANCELLABLE', documentId: document.id, status };
    }
    const windowClosed = () =>
      !document.cancellableUntil ||
      clock().getTime() >= document.cancellableUntil.getTime();
    const uncertain = await this.prisma.fiscalDocumentAttempt.findFirst({
      where: {
        documentId: document.id,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        ...uncertainCancellationWhere(clock()),
      },
      select: { id: true },
    });
    if (windowClosed() && !uncertain) {
      return { outcome: 'WINDOW_CLOSED', documentId: document.id };
    }

    const environment = document.sefazEnvironment as FiscalSefazEnvironment;
    const ceiling = readFiscalIssuanceCeiling(this.configService);
    if (environment === 'PRODUCAO' && !ceiling.productionAllowed) {
      return {
        outcome: 'UNAVAILABLE',
        documentId: document.id,
        reason: 'PRODUCTION_CLOSED',
      };
    }
    let resolution: Awaited<ReturnType<typeof resolveFiscalDocumentCredential>>;
    try {
      resolution = await resolveFiscalDocumentCredential(
        this.prisma,
        this.credentials,
        this.issuer,
        scope,
        document,
        actorId,
      );
    } catch (error) {
      if (error instanceof FocusNfeError)
        return {
          outcome: 'PENDING_RETRY',
          documentId: document.id,
          code: 'CANCELLATION_STATUS_PENDING',
        };
      if (!(error instanceof FiscalSnapshotError)) throw error;
      await this.prisma.fiscalDocument.updateMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: document.id,
          providerRef: document.providerRef,
          accessKey: document.accessKey,
          sefazEnvironment: document.sefazEnvironment,
          status: 'AUTHORIZED',
        },
        data: {
          statusCode: error.code,
          statusMessage: fiscalSnapshotReviewMessage(error.code),
        },
      });
      return {
        outcome: 'REVIEW_REQUIRED',
        documentId: document.id,
        code: error.code,
      };
    }
    if (!resolution) {
      return {
        outcome: 'UNAVAILABLE',
        documentId: document.id,
        reason: 'CREDENTIAL_MISSING',
      };
    }
    const { credential } = resolution;

    if (uncertain || resolution.snapshot) {
      try {
        const previous =
          resolution.snapshot ??
          (await this.issuer.getNfce(
            credential,
            environment,
            document.providerRef,
          ));
        if (previous.status === 'CANCELLED') {
          const recovered = await this.emission.reconcileCancellationSnapshot(
            scope,
            document.id,
            previous,
            { credential, environment },
            clock(),
          );
          return recovered.cancelled
            ? { outcome: 'CANCELLED', documentId: document.id }
            : {
                outcome: 'PENDING_RETRY',
                documentId: document.id,
                code: 'CANCELLATION_XML_PENDING',
              };
        }
        if (previous.status !== 'AUTHORIZED') {
          return {
            outcome: 'PENDING_RETRY',
            documentId: document.id,
            code: 'CANCELLATION_STATUS_PENDING',
          };
        }
      } catch (error) {
        this.logger.warn(
          JSON.stringify({
            event: 'fiscal_cancel_reconcile_failed',
            error: safeErrorDescriptor(error),
          }),
        );
        return {
          outcome: 'PENDING_RETRY',
          documentId: document.id,
          code: 'CANCELLATION_STATUS_PENDING',
        };
      }
    }
    if (windowClosed())
      return { outcome: 'WINDOW_CLOSED', documentId: document.id };
    const claim = await this.claim(scope, document, actorId, clock(), reason);
    if (!claim) return { outcome: 'BUSY', documentId: document.id };
    // A consulta e a disputa da tentativa podem atravessar o limite.
    if (windowClosed()) {
      await this.finishAttempt(scope, claim, {
        status: 'FAILED',
        outcomeCode: 'CANCEL_WINDOW_CLOSED',
        now: clock(),
      });
      return { outcome: 'WINDOW_CLOSED', documentId: document.id };
    }

    let snapshot: FocusNfceCancelSnapshot;
    try {
      snapshot = await this.issuer.cancelNfce(
        credential,
        environment,
        document.providerRef,
        reason,
      );
    } catch (error) {
      return this.applyError(scope, document, claim, error, clock());
    }
    const result = await this.applySnapshot(
      scope,
      document,
      claim,
      snapshot,
      reason,
      actorId,
      clock(),
    );
    if (result.outcome === 'CANCELLED') {
      await this.emission.reconcileCancellationSnapshot(
        scope,
        document.id,
        snapshot,
        { credential, environment },
        clock(),
      );
    }
    return result;
  }

  /**
   * A tentativa `CANCEL` da conta, com o diario `CANCEL_REQUESTED`. A PENDING
   * de uma ida que nem saiu e reaproveitada; a SENDING velha e encerrada;
   * qualquer outra viva (de outra nota ou da emissao) e `null` (BUSY).
   */
  private async claim(
    scope: { tenantId: string; branchId: string },
    document: FiscalDocument,
    actorId: string | null,
    now: Date,
    reason: string,
  ): Promise<{ attempt: FiscalDocumentAttempt; startedAt: Date } | null> {
    for (let round = 0; round < 3; round += 1) {
      const live = await this.prisma.fiscalDocumentAttempt.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          billId: document.billId,
          status: { in: ['PENDING', 'SENDING'] },
        },
      });
      let attempt: FiscalDocumentAttempt;
      if (live) {
        if (live.documentId !== document.id || live.kind !== 'CANCEL') {
          return null;
        }
        if (live.status === 'SENDING') {
          const startedAt = live.startedAt?.getTime() ?? 0;
          if (now.getTime() - startedAt < STALE_SENDING_MS) return null;
          await this.prisma.fiscalDocumentAttempt.updateMany({
            where: {
              id: live.id,
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              status: 'SENDING',
            },
            data: {
              status: 'FAILED',
              finishedAt: now,
              outcomeCode: 'STALE_SENDING',
            },
          });
          continue;
        }
        attempt = live;
      } else {
        const last = await this.prisma.fiscalDocumentAttempt.aggregate({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            billId: document.billId,
            kind: 'CANCEL',
          },
          _max: { sequence: true },
        });
        const opened = await this.documents.openAttempt(scope, {
          documentId: document.id,
          kind: 'CANCEL',
          sequence: (last._max.sequence ?? 0) + 1,
          requestedBy: actorId,
        });
        if (opened.outcome === 'BUSY' || opened.outcome === 'RETRY') continue;
        if (opened.outcome !== 'OPENED' && opened.outcome !== 'REPLAYED') {
          return null;
        }
        attempt = opened.attempt;
        if (attempt.status !== 'PENDING') continue;
      }
      try {
        await this.prisma.$transaction(async (tx) => {
          // A ordem de trava da emissao: a nota primeiro, a tentativa depois.
          await tx.$queryRaw`
            SELECT "id" FROM "FiscalDocument"
            WHERE "id" = ${document.id}
              AND "tenantId" = ${scope.tenantId}
              AND "branchId" = ${scope.branchId}
            FOR UPDATE
          `;
          const current = await tx.fiscalDocument.findFirst({
            where: {
              id: document.id,
              tenantId: scope.tenantId,
              branchId: scope.branchId,
            },
            select: { status: true },
          });
          if (current?.status !== 'AUTHORIZED') throw new ClaimLost();
          const won = await tx.fiscalDocumentAttempt.updateMany({
            where: {
              id: attempt.id,
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              status: 'PENDING',
            },
            data: {
              status: 'SENDING',
              startedAt: now,
              outcomeCode: null,
              httpStatus: null,
            },
          });
          if (won.count !== 1) throw new ClaimLost();
          await this.documents.appendEvent(
            scope,
            {
              documentId: document.id,
              attemptId: attempt.id,
              type: 'CANCEL_REQUESTED',
              fromStatus: 'AUTHORIZED',
              toStatus: 'AUTHORIZED',
              actorId,
              detail: {
                sequence: attempt.sequence,
                reasonLength: reason.length,
              },
            },
            tx,
          );
        });
      } catch (error) {
        if (error instanceof ClaimLost) return null;
        throw error;
      }
      return { attempt, startedAt: now };
    }
    return null;
  }

  private finishAttempt(
    scope: { tenantId: string; branchId: string },
    claim: { attempt: FiscalDocumentAttempt; startedAt: Date },
    input: {
      status: 'SUCCEEDED' | 'FAILED';
      outcomeCode: string;
      httpStatus?: number | null;
      now: Date;
    },
    tx: Pick<PrismaService, 'fiscalDocumentAttempt'> = this.prisma,
  ) {
    const finishedAt =
      input.now.getTime() < claim.startedAt.getTime()
        ? claim.startedAt
        : input.now;
    return tx.fiscalDocumentAttempt.updateMany({
      where: {
        id: claim.attempt.id,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        status: 'SENDING',
        startedAt: claim.startedAt,
      },
      data: {
        status: input.status,
        finishedAt,
        outcomeCode: input.outcomeCode.slice(0, 64),
        httpStatus:
          typeof input.httpStatus === 'number' &&
          input.httpStatus >= 100 &&
          input.httpStatus <= 599
            ? input.httpStatus
            : null,
      },
    });
  }

  private async applySnapshot(
    scope: { tenantId: string; branchId: string },
    document: FiscalDocument,
    claim: { attempt: FiscalDocumentAttempt; startedAt: Date },
    snapshot: FocusNfceCancelSnapshot,
    reason: string,
    actorId: string | null,
    now: Date,
  ): Promise<FiscalCancelResult> {
    const sefazCode = snapshot.sefazStatus
      ? `SEFAZ_${snapshot.sefazStatus}`
      : null;
    if (snapshot.status === 'CANCEL_REJECTED') {
      const code = sefazCode ?? 'CANCEL_REJECTED';
      await this.prisma.$transaction(async (tx) => {
        await this.finishAttempt(
          scope,
          claim,
          { status: 'FAILED', outcomeCode: code, now },
          tx,
        );
        await this.documents.appendEvent(
          scope,
          {
            documentId: document.id,
            attemptId: claim.attempt.id,
            type: 'CANCEL_REJECTED',
            fromStatus: 'AUTHORIZED',
            toStatus: 'AUTHORIZED',
            actorId,
            detail: { code },
          },
          tx,
        );
      });
      return {
        outcome: 'REFUSED',
        documentId: document.id,
        code,
        message: snapshot.sefazMessage,
      };
    }

    // A hora do cancelamento nunca antes da autorizacao (CHECK do F2).
    const cancelledAt =
      document.authorizedAt && now.getTime() < document.authorizedAt.getTime()
        ? document.authorizedAt
        : now;
    const moved = await this.prisma.$transaction(async (tx) => {
      // Mesma ordem da reconciliacao e do claim: nota antes da tentativa.
      const changed = await tx.fiscalDocument.updateMany({
        where: {
          id: document.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: 'AUTHORIZED',
        },
        data: {
          status: 'CANCELLED',
          cancelledAt,
          cancelReason: reason,
          statusCode: sefazCode,
          statusMessage: snapshot.sefazMessage,
        },
      });
      await this.finishAttempt(
        scope,
        claim,
        { status: 'SUCCEEDED', outcomeCode: 'CANCELLED', now },
        tx,
      );
      if (changed.count === 1) {
        await this.documents.appendEvent(
          scope,
          {
            documentId: document.id,
            attemptId: claim.attempt.id,
            type: 'CANCELLED',
            fromStatus: 'AUTHORIZED',
            toStatus: 'CANCELLED',
            actorId,
            detail: snapshot.sefazStatus
              ? { sefazStatus: snapshot.sefazStatus }
              : {},
          },
          tx,
        );
      }
      return changed.count === 1;
    });
    if (!moved) {
      // Outra execucao gravou o desfecho antes (o segundo clique): vale o dela.
      const current = await this.prisma.fiscalDocument.findFirst({
        where: {
          id: document.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        select: { status: true },
      });
      if (current?.status !== 'CANCELLED') {
        return { outcome: 'BUSY', documentId: document.id };
      }
    }
    return { outcome: 'CANCELLED', documentId: document.id };
  }

  private async applyError(
    scope: { tenantId: string; branchId: string },
    document: FiscalDocument,
    claim: { attempt: FiscalDocumentAttempt; startedAt: Date },
    error: unknown,
    now: Date,
  ): Promise<FiscalCancelResult> {
    if (!(error instanceof FocusNfeError)) {
      this.logger.error(
        JSON.stringify({
          event: 'fiscal_cancel_failed',
          error: safeErrorDescriptor(error),
        }),
      );
      await this.finishAttempt(scope, claim, {
        status: 'FAILED',
        outcomeCode: 'INTERNAL_ERROR',
        now,
      });
      return {
        outcome: 'PENDING_RETRY',
        documentId: document.id,
        code: 'INTERNAL_ERROR',
      };
    }
    const code = `FOCUS_NFE_${error.kind}`;
    await this.finishAttempt(scope, claim, {
      status: 'FAILED',
      outcomeCode: code,
      httpStatus: error.httpStatus ?? null,
      now,
    });
    // O que se resolve tentando de novo (provedor fora, resposta perdida,
    // limite de chamadas) volta como "tente de novo"; o resto e recusa.
    if (error.retryable) {
      return { outcome: 'PENDING_RETRY', documentId: document.id, code };
    }
    return {
      outcome: 'REFUSED',
      documentId: document.id,
      code,
      message: null,
    };
  }
}
