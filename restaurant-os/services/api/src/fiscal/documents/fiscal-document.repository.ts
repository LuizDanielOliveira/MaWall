import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type {
  FiscalDocument,
  FiscalDocumentAttempt,
  FiscalDocumentEvent,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import {
  FISCAL_ATTEMPT_MAX_SEQUENCE,
  fiscalAttemptKey,
  focusRefForDocument,
} from './fiscal-document-keys';
import {
  DEFAULT_FISCAL_ISSUER_PROVIDER,
  LIVE_FISCAL_ATTEMPT_STATUSES,
  LIVE_FISCAL_DOCUMENT_STATUSES,
  OPEN_FISCAL_DOCUMENT_STATUSES,
  type FiscalAttemptKind,
  type FiscalDocumentEventType,
  type FiscalDocumentStatus,
  type FiscalPresenceIndicator,
  type FiscalSefazEnvironment,
} from './fiscal-document.vocabulary';

/**
 * O DOCUMENTO FISCAL NO BANCO (nota fiscal, passo F2): a leitura, e as duas
 * guardas de escrita que o passo F3 vai usar.
 *
 * Toda consulta leva o tenant E a filial: a nota de outra filial nao existe
 * para esta, nem pelo id. As guardas nao confiam em "ler e depois gravar":
 * quem decide e o indice do banco (uma nota viva por conta, uma tentativa
 * viva por conta, a chave idempotente unica), e a corrida perde no `INSERT
 * ... ON CONFLICT DO NOTHING`, nunca numa chamada ao provedor.
 *
 * A corrida tem um canto estreito: o INSERT perde para a linha de outra
 * replica, e essa linha deixa de segurar a conta antes da leitura seguinte
 * (a nota denegada, cancelada ou descartada, a tentativa terminada). Entao a
 * conta esta livre de novo: a guarda tenta o INSERT outra vez, e, se a
 * disputa durar, devolve `RETRY`, um desfecho nomeado que o F3 trata (nunca
 * um erro cru que viraria 500 numa rota).
 *
 * Nada aqui fala com a Focus nem muda a situacao da nota: isso e do F3, pela
 * maquina de estados de `fiscal-document.vocabulary.ts`.
 */

export type FiscalScope = { tenantId: string; branchId: string };

type Db = PrismaService | Prisma.TransactionClient;

export type OpenFiscalDocumentInput = {
  billId: string;
  environment: FiscalSefazEnvironment;
  totalCents: number;
  presenceIndicator: FiscalPresenceIndicator;
  /** CPF ou CNPJ so de digitos (CNPJ pode ter letras); nulo sem destinatario. */
  recipientTaxId?: string | null;
  /** Quem pediu; nulo = o sistema (fechamento da conta, despacho). */
  actorId?: string | null;
};

export type OpenFiscalDocumentOutcome =
  | { outcome: 'CREATED'; document: FiscalDocument }
  /** A conta ja tem nota viva: e ela que volta (D6). */
  | { outcome: 'EXISTING'; document: FiscalDocument }
  /**
   * A conta tem nota REJEITADA: e ela que volta, para ser reenviada com o
   * mesmo `ref` (REJECTED -> PROCESSING). Nenhuma nota nova nasce.
   */
  | { outcome: 'RESUBMIT'; document: FiscalDocument }
  /** A disputa pela conta nao assentou; nada foi criado, tente de novo. */
  | { outcome: 'RETRY' };

export type OpenFiscalAttemptInput = {
  documentId: string;
  kind: FiscalAttemptKind;
  sequence: number;
  requestedBy?: string | null;
};

export type OpenFiscalAttemptOutcome =
  /** A tentativa nasceu agora. */
  | { outcome: 'OPENED'; attempt: FiscalDocumentAttempt }
  /** A mesma chave ja existia para a mesma nota: e a mesma tentativa. */
  | { outcome: 'REPLAYED'; attempt: FiscalDocumentAttempt }
  /** Outra tentativa da conta esta viva; nada foi criado. */
  | { outcome: 'BUSY'; live: FiscalDocumentAttempt }
  /** A chave ja serviu a OUTRA nota ou a outro tipo da mesma conta. */
  | { outcome: 'KEY_TAKEN'; attempt: FiscalDocumentAttempt }
  | { outcome: 'DOCUMENT_NOT_FOUND' }
  /**
   * A conta ja gastou as `FISCAL_ATTEMPT_MAX_SEQUENCE` tentativas deste tipo
   * (o teto da CHECK). Nada foi criado; tentar de novo nao adianta: o F3
   * mostra a nota como travada (a rejeitada pode ser descartada).
   */
  | { outcome: 'EXHAUSTED'; maxSequence: number }
  /** A disputa pela conta nao assentou; nada foi criado, tente de novo. */
  | { outcome: 'RETRY' };

export type AppendFiscalEventInput = {
  documentId: string;
  type: FiscalDocumentEventType;
  attemptId?: string | null;
  fromStatus?: FiscalDocumentStatus | null;
  toStatus?: FiscalDocumentStatus | null;
  actorId?: string | null;
  /** Codigos e valores, nunca o XML nem o CPF (CHECK limita a 4 KB). */
  detail?: Prisma.InputJsonObject | null;
};

const LIVE_DOCUMENT = [...LIVE_FISCAL_DOCUMENT_STATUSES];
const OPEN_DOCUMENT = [...OPEN_FISCAL_DOCUMENT_STATUSES];
const LIVE_ATTEMPT = [...LIVE_FISCAL_ATTEMPT_STATUSES];
const DAY_LIST_MAX = 200;
/** Quantas vezes a guarda tenta o INSERT antes de devolver `RETRY`. */
export const FISCAL_GUARD_INSERT_ROUNDS = 3;

@Injectable()
export class FiscalDocumentRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(
    scope: FiscalScope,
    documentId: string,
    db: Db = this.prisma,
  ): Promise<FiscalDocument | null> {
    return db.fiscalDocument.findUnique({
      where: {
        tenantId_branchId_id: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          id: documentId,
        },
      },
    });
  }

  /** A nota viva da conta (no maximo uma, pelo indice parcial). */
  findLiveByBill(
    scope: FiscalScope,
    billId: string,
    db: Db = this.prisma,
  ): Promise<FiscalDocument | null> {
    return db.fiscalDocument.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        billId,
        status: { in: LIVE_DOCUMENT },
      },
    });
  }

  /**
   * A nota ABERTA da conta: a viva ou a rejeitada a reenviar (no maximo uma,
   * pelo indice parcial `FiscalDocument_one_open_per_bill`).
   */
  findOpenByBill(
    scope: FiscalScope,
    billId: string,
    db: Db = this.prisma,
  ): Promise<FiscalDocument | null> {
    return db.fiscalDocument.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        billId,
        status: { in: OPEN_DOCUMENT },
      },
    });
  }

  /** Todas as notas da conta, da mais nova para a mais antiga. */
  listByBill(
    scope: FiscalScope,
    billId: string,
    db: Db = this.prisma,
  ): Promise<FiscalDocument[]> {
    return db.fiscalDocument.findMany({
      where: { tenantId: scope.tenantId, branchId: scope.branchId, billId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  /**
   * A nota viva do PEDIDO (delivery, link, balcao): o pedido chega pela conta
   * dele (`Bill.orderId`, unico), a mesma ligacao que o resto da casa usa.
   */
  findLiveByOrder(
    scope: FiscalScope,
    orderId: string,
    db: Db = this.prisma,
  ): Promise<FiscalDocument | null> {
    return db.fiscalDocument.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        status: { in: LIVE_DOCUMENT },
        bill: { orderId },
      },
    });
  }

  /**
   * As notas criadas na janela `[from, to)` (a lista do dia), da mais nova
   * para a mais antiga, com teto por pagina.
   */
  listCreatedBetween(
    scope: FiscalScope,
    window: { from: Date; to: Date; take?: number },
    db: Db = this.prisma,
  ): Promise<FiscalDocument[]> {
    const take = Math.min(Math.max(window.take ?? 50, 1), DAY_LIST_MAX);
    return db.fiscalDocument.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        createdAt: { gte: window.from, lt: window.to },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
    });
  }

  listAttempts(
    scope: FiscalScope,
    documentId: string,
    db: Db = this.prisma,
  ): Promise<FiscalDocumentAttempt[]> {
    return db.fiscalDocumentAttempt.findMany({
      where: { tenantId: scope.tenantId, branchId: scope.branchId, documentId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  /** O diario da nota, na ordem em que aconteceu. */
  listEvents(
    scope: FiscalScope,
    documentId: string,
    db: Db = this.prisma,
  ): Promise<FiscalDocumentEvent[]> {
    return db.fiscalDocumentEvent.findMany({
      where: { tenantId: scope.tenantId, branchId: scope.branchId, documentId },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    });
  }

  /**
   * ABRE A NOTA DA CONTA, ou devolve a aberta que ja existe (D6): a viva volta
   * `EXISTING`, a rejeitada volta `RESUBMIT` para ser reenviada com o mesmo
   * `ref`. Nota nova so nasce numa conta sem nota aberta (nunca teve, ou a
   * ultima foi denegada, cancelada ou descartada). O `ref` da Focus nasce do
   * id, e a nota nova ganha o evento `CREATED` na mesma transacao. O total e o
   * destinatario da rejeitada sao os da primeira abertura: o reenvio do F3
   * monta o pedido ao provedor de novo a partir da conta.
   */
  openDocument(
    scope: FiscalScope,
    input: OpenFiscalDocumentInput,
    tx?: Prisma.TransactionClient,
  ): Promise<OpenFiscalDocumentOutcome> {
    return this.inTransaction(tx, async (db) => {
      for (let round = 0; round < FISCAL_GUARD_INSERT_ROUNDS; round += 1) {
        const id = randomUUID();
        const created = await db.fiscalDocument.createMany({
          data: [
            {
              id,
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              billId: input.billId,
              issuerProvider: DEFAULT_FISCAL_ISSUER_PROVIDER,
              providerRef: focusRefForDocument(id),
              status: 'PENDING',
              sefazEnvironment: input.environment,
              totalCents: input.totalCents,
              presenceIndicator: input.presenceIndicator,
              recipientTaxId: input.recipientTaxId ?? null,
            },
          ],
          skipDuplicates: true,
        });
        if (created.count === 1) {
          await this.appendEvent(
            scope,
            {
              documentId: id,
              type: 'CREATED',
              toStatus: 'PENDING',
              actorId: input.actorId ?? null,
            },
            db,
          );
          const document = await this.findById(scope, id, db);
          if (!document) throw new Error('Nota recem-criada nao encontrada.');
          return { outcome: 'CREATED', document };
        }
        // O `ON CONFLICT DO NOTHING` so cala o indice da nota aberta por conta
        // (o id e o `ref` sao novos): a aberta existe, e e ela que volta.
        const open = await this.findOpenByBill(scope, input.billId, db);
        if (open) {
          return open.status === 'REJECTED'
            ? { outcome: 'RESUBMIT', document: open }
            : { outcome: 'EXISTING', document: open };
        }
        // A aberta que calou o INSERT foi denegada, cancelada ou descartada
        // antes desta leitura: a conta ficou livre, e o INSERT tenta de novo.
      }
      return { outcome: 'RETRY' };
    });
  }

  /**
   * ABRE UMA TENTATIVA com a chave idempotente POR CONTA. Repetir a mesma
   * chave devolve a mesma tentativa; uma segunda tentativa viva na conta (outra
   * chave) perde no indice e volta `BUSY`, com a que esta viva. A sequencia
   * acima do teto volta `EXHAUSTED` (desfecho nomeado, nunca um erro cru
   * numa rota de reemitir); sequencia que nao e inteiro positivo e defeito
   * de quem chama e lanca `FiscalKeyError`.
   */
  openAttempt(
    scope: FiscalScope,
    input: OpenFiscalAttemptInput,
    tx?: Prisma.TransactionClient,
  ): Promise<OpenFiscalAttemptOutcome> {
    if (
      Number.isInteger(input.sequence) &&
      input.sequence > FISCAL_ATTEMPT_MAX_SEQUENCE
    ) {
      return Promise.resolve({
        outcome: 'EXHAUSTED',
        maxSequence: FISCAL_ATTEMPT_MAX_SEQUENCE,
      });
    }
    return this.inTransaction(tx, async (db) => {
      const document = await this.findById(scope, input.documentId, db);
      if (!document) return { outcome: 'DOCUMENT_NOT_FOUND' };
      const idempotencyKey = fiscalAttemptKey({
        kind: input.kind,
        billId: document.billId,
        sequence: input.sequence,
      });
      for (let round = 0; round < FISCAL_GUARD_INSERT_ROUNDS; round += 1) {
        const created = await db.fiscalDocumentAttempt.createMany({
          data: [
            {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              billId: document.billId,
              documentId: document.id,
              kind: input.kind,
              sequence: input.sequence,
              idempotencyKey,
              status: 'PENDING',
              requestedBy: input.requestedBy ?? null,
            },
          ],
          skipDuplicates: true,
        });
        const byKey = await db.fiscalDocumentAttempt.findUnique({
          where: {
            tenantId_branchId_idempotencyKey: {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              idempotencyKey,
            },
          },
        });
        if (byKey) {
          if (created.count === 1) return { outcome: 'OPENED', attempt: byKey };
          if (byKey.documentId === document.id && byKey.kind === input.kind) {
            return { outcome: 'REPLAYED', attempt: byKey };
          }
          return { outcome: 'KEY_TAKEN', attempt: byKey };
        }
        // A chave e nova e nada nasceu: quem calou o INSERT foi o indice da
        // tentativa viva por conta.
        const live = await db.fiscalDocumentAttempt.findFirst({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            billId: document.billId,
            status: { in: LIVE_ATTEMPT },
          },
        });
        if (live) return { outcome: 'BUSY', live };
        // A viva terminou antes desta leitura: a conta ficou livre, e o
        // INSERT tenta de novo.
      }
      return { outcome: 'RETRY' };
    });
  }

  /** Acrescenta ao diario. Nunca altera nem apaga um evento. */
  async appendEvent(
    scope: FiscalScope,
    input: AppendFiscalEventInput,
    db: Db = this.prisma,
  ): Promise<void> {
    await db.fiscalDocumentEvent.create({
      data: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        documentId: input.documentId,
        attemptId: input.attemptId ?? null,
        type: input.type,
        fromStatus: input.fromStatus ?? null,
        toStatus: input.toStatus ?? null,
        actorId: input.actorId ?? null,
        ...(input.detail ? { detail: input.detail } : {}),
      },
    });
  }

  private inTransaction<T>(
    tx: Prisma.TransactionClient | undefined,
    work: (db: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return tx ? work(tx) : this.prisma.$transaction((db) => work(db));
  }
}
