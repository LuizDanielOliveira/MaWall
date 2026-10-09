import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { JwtPayload } from '../../auth/auth.types';
import { PrismaService } from '../../database/prisma.service';
import type {
  ImportMercadoPagoSettlementDto,
  SettlementDaysQueryDto,
  SettlementEntriesQueryDto,
  SettlementImportsQueryDto,
} from '../dto/import-mercadopago-settlement.dto';
import {
  parseReleasedMoneyCsv,
  sha256Hex,
  SettlementCsvError,
  type SettlementParseWarning,
} from './mercadopago-released-money.parser';
import {
  dayInOffset,
  expectedReleaseAt,
  matchSettlementRows,
  SETTLEMENT_MATCH_STATUSES,
  type ChargeWithoutRelease,
  type SettlementDaySummary,
  type SettlementMatchStatus,
} from './settlement-matcher';

/**
 * CONCILIACAO D+1 DO RELATORIO DE LIBERACOES — o servico.
 *
 * Tres coisas, e so tres: importar um arquivo (parse + casamento + gravar as
 * linhas + trilha de auditoria, tudo numa transacao), listar o que foi
 * importado, e responder "como fechou cada dia?" recomputando as cobrancas sem
 * liberacao na LEITURA — porque uma cobranca pode liberar num relatorio
 * importado depois, e um numero congelado no import mentiria.
 *
 * ESTE IMPORT SO RELATA. Nao escreve `feeCents`/`netCents`/`settlementDate` na
 * cobranca casada (ver o comentario das tabelas no schema).
 *
 * IDEMPOTENCIA POR CONTEUDO, sem corrida. O mesmo arquivo (sha256) na mesma
 * filial e importado uma vez; a segunda chamada devolve `duplicate: true`.
 * Dois envios do MESMO arquivo em voo, com `Idempotency-Key` diferentes,
 * passariam ambos pelo `findUnique` e o segundo estouraria P2002 no unique —
 * um 500 dentro da transacao. Por isso a unidade de trabalho abre com
 * `pg_try_advisory_xact_lock` sobre (tenant, filial, sha256): quem nao pega o
 * lock recebe 409 `SETTLEMENT_IMPORT_IN_PROGRESS` na hora, e ao tentar de
 * novo encontra o import ja gravado. O lock e NAO bloqueante de proposito:
 * `statement_timeout` e 10 s e o kernel do recibo tem a propria transacao;
 * esperar la dentro trocaria um 500 por outro. Um P2002 residual (nunca
 * esperado com o lock) ainda vira `duplicate: true` fora da transacao ou 409
 * dentro dela — nunca 500 (`translateStorageFailure`).
 *
 * Todo `where` e `data` carrega `tenantId` LITERAL: e assim que o portao de
 * escopo (`scripts/check-tenant-query-scoping.mjs`) enxerga a consulta, e e
 * assim que o guard em runtime confere a linha.
 */

export const SETTLEMENT_PROVIDER = 'mercadopago';
export const SETTLEMENT_REPORT_KIND = 'released-money';
export const SETTLEMENT_AUDIT_ACTION = 'payment.settlement.imported';
export const SETTLEMENT_AUDIT_ENTITY = 'PaymentSettlementImport';
export const SETTLEMENT_REASON_MIN = 8;
export const SETTLEMENT_REASON_MAX = 200;
/** Uma leitura por dia cobre no maximo um trimestre. */
export const SETTLEMENT_DAYS_MAX_RANGE = 92;
/** O relatorio e impresso em horario de Brasilia. */
export const SETTLEMENT_REPORT_UTC_OFFSET = '-03:00';
/** 409 quando o MESMO arquivo esta sendo importado por outro envio em voo. */
export const SETTLEMENT_IMPORT_IN_PROGRESS = 'SETTLEMENT_IMPORT_IN_PROGRESS';

const SUMMARY_VERSION = 1;

/**
 * A violacao de CHECK das duas tabelas, como o adapter pg a entrega: o codigo
 * 23514 nao tem P-code proprio, entao ela chega como erro de request (conhecido
 * ou nao) com a mensagem original do PostgreSQL dentro. So as constraints das
 * tabelas DESTE modulo contam; qualquer outra continua sendo o erro que e.
 */
const SETTLEMENT_CHECK_VIOLATION =
  /violates check constraint\W{0,4}PaymentSettlement(?:Import|Entry)_\w+/u;

function isPrismaRequestError(
  error: unknown,
): error is
  | Prisma.PrismaClientKnownRequestError
  | Prisma.PrismaClientUnknownRequestError {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError ||
    error instanceof Prisma.PrismaClientUnknownRequestError
  );
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

function isSettlementCheckViolation(error: unknown): boolean {
  return (
    isPrismaRequestError(error) &&
    SETTLEMENT_CHECK_VIOLATION.test(error.message)
  );
}

/** O que fica em `PaymentSettlementImport.summary`. So numeros, codigos e ids. */
export type StoredSettlementSummary = {
  version: number;
  byStatus: Record<SettlementMatchStatus, number>;
  days: SettlementDaySummary[];
  creditsCents: number;
  debitsCents: number;
  feesCents: number;
  chargesWithoutRelease: ChargeWithoutRelease[];
  warnings: string[];
  parseWarnings: SettlementParseWarning[];
  ignoredColumns: string[];
  columns: string[];
  utcOffset: string;
};

export type SettlementImportView = {
  id: string;
  fileName: string | null;
  fileSha256: string;
  rowCount: number;
  ledgerRowCount: number;
  periodStart: string | null;
  periodEnd: string | null;
  openingBalanceCents: number | null;
  closingBalanceCents: number | null;
  balanceConsistent: boolean;
  importedAt: string;
  importedBy: string;
  byStatus: Record<SettlementMatchStatus, number>;
  chargesWithoutRelease: number;
  ignoredColumns: string[];
  warnings: string[];
};

/** A resposta do POST: pequena de proposito (vira recibo de idempotencia). */
export type SettlementImportReceipt = SettlementImportView & {
  duplicate: boolean;
};

export type SettlementEntryView = {
  id: string;
  lineNumber: number;
  sourceId: string | null;
  description: string;
  occurredAt: string | null;
  settlementDay: string | null;
  grossCents: number;
  netCreditCents: number;
  netDebitCents: number;
  feeCents: number;
  paymentMethod: string | null;
  paymentMethodType: string | null;
  matchStatus: SettlementMatchStatus;
  paymentChargeId: string | null;
  refundIntentId: string | null;
  mismatchDetail: string | null;
};

export type SettlementDaysView = {
  from: string;
  to: string;
  days: SettlementDaySummary[];
  imports: number;
  lastImportedAt: string | null;
};

type ImportRecord = {
  id: string;
  fileName: string | null;
  fileSha256: string;
  rowCount: number;
  ledgerRowCount: number;
  periodStart: Date | null;
  periodEnd: Date | null;
  openingBalanceCents: number | null;
  closingBalanceCents: number | null;
  balanceConsistent: boolean;
  importedAt: Date;
  importedBy: string;
  summary: Prisma.JsonValue;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/u;

function branchOf(user: JwtPayload): string {
  /*
   * SESSAO SEM FILIAL NAO IMPORTA RELATORIO. Mesma regra e mesmo codigo do
   * vinculo da conta (`mercadopago-oauth.controller.ts`): escolher uma filial
   * por uma sessao de escopo de conta seria o sistema decidindo DE QUEM e o
   * dinheiro do relatorio.
   */
  if (!user.branchId) {
    throw new BadRequestException({
      code: 'MERCADOPAGO_BRANCH_REQUIRED',
      message:
        'Entre na filial que recebe os pagamentos para conciliar o relatorio.',
    });
  }
  return user.branchId;
}

function emptyByStatus(): Record<SettlementMatchStatus, number> {
  const result = {} as Record<SettlementMatchStatus, number>;
  for (const status of SETTLEMENT_MATCH_STATUSES) result[status] = 0;
  return result;
}

function readSummary(value: Prisma.JsonValue): StoredSettlementSummary {
  const raw =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  const byStatus = emptyByStatus();
  const storedByStatus =
    raw.byStatus && typeof raw.byStatus === 'object'
      ? (raw.byStatus as Record<string, unknown>)
      : {};
  for (const status of SETTLEMENT_MATCH_STATUSES) {
    const count = storedByStatus[status];
    byStatus[status] = typeof count === 'number' ? count : 0;
  }
  const strings = (input: unknown): string[] =>
    Array.isArray(input)
      ? input.filter((item): item is string => typeof item === 'string')
      : [];
  return {
    version: typeof raw.version === 'number' ? raw.version : 0,
    byStatus,
    days: Array.isArray(raw.days) ? (raw.days as SettlementDaySummary[]) : [],
    creditsCents: typeof raw.creditsCents === 'number' ? raw.creditsCents : 0,
    debitsCents: typeof raw.debitsCents === 'number' ? raw.debitsCents : 0,
    feesCents: typeof raw.feesCents === 'number' ? raw.feesCents : 0,
    chargesWithoutRelease: Array.isArray(raw.chargesWithoutRelease)
      ? (raw.chargesWithoutRelease as ChargeWithoutRelease[])
      : [],
    warnings: strings(raw.warnings),
    parseWarnings: Array.isArray(raw.parseWarnings)
      ? (raw.parseWarnings as SettlementParseWarning[])
      : [],
    ignoredColumns: strings(raw.ignoredColumns),
    columns: strings(raw.columns),
    utcOffset:
      typeof raw.utcOffset === 'string'
        ? raw.utcOffset
        : SETTLEMENT_REPORT_UTC_OFFSET,
  };
}

function toView(record: ImportRecord): SettlementImportView {
  const summary = readSummary(record.summary);
  return {
    id: record.id,
    fileName: record.fileName,
    fileSha256: record.fileSha256,
    rowCount: record.rowCount,
    ledgerRowCount: record.ledgerRowCount,
    periodStart: record.periodStart?.toISOString() ?? null,
    periodEnd: record.periodEnd?.toISOString() ?? null,
    openingBalanceCents: record.openingBalanceCents,
    closingBalanceCents: record.closingBalanceCents,
    balanceConsistent: record.balanceConsistent,
    importedAt: record.importedAt.toISOString(),
    importedBy: record.importedBy,
    byStatus: summary.byStatus,
    chargesWithoutRelease: summary.chargesWithoutRelease.length,
    ignoredColumns: summary.ignoredColumns,
    warnings: summary.warnings,
  };
}

/** Fim do dia `YYYY-MM-DD` no offset do relatorio. */
function endOfDay(day: string, utcOffset: string): Date {
  return new Date(`${day}T23:59:59.999${utcOffset}`);
}

function startOfDay(day: string, utcOffset: string): Date {
  return new Date(`${day}T00:00:00.000${utcOffset}`);
}

function daysBetween(from: string, to: string): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );
}

const IMPORT_SELECT = {
  id: true,
  fileName: true,
  fileSha256: true,
  rowCount: true,
  ledgerRowCount: true,
  periodStart: true,
  periodEnd: true,
  openingBalanceCents: true,
  closingBalanceCents: true,
  balanceConsistent: true,
  importedAt: true,
  importedBy: true,
  summary: true,
} as const;

@Injectable()
export class PaymentSettlementService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Abre a unidade de trabalho e importa. Dentro de um recibo HTTP
   * (`execution: 'http'`) o proxy do Prisma encaminha este `$transaction` ao
   * tx ambiente; chamado direto (specs), abre a propria. O que o banco recusar
   * na gravacao e traduzido AQUI, ja fora (ou na borda) da transacao.
   */
  async import(
    user: JwtPayload,
    dto: ImportMercadoPagoSettlementDto,
  ): Promise<SettlementImportReceipt> {
    try {
      return await this.prisma.$transaction((tx) =>
        this.importWithin(tx, user, dto),
      );
    } catch (error) {
      return this.translateStorageFailure(error, user, dto);
    }
  }

  /**
   * O que a gravacao recusou vira resposta HTTP, nunca 500.
   *
   * - P2002 no unique do arquivo: chamado direto, a transacao ja desfez e o
   *   import vencedor pode ser relido — `duplicate: true`, o mesmo recibo que
   *   a segunda chamada normal recebe. Dentro de uma transacao ambiente
   *   (recibo `http`) a conexao esta abortada e nada pode ser relido nela:
   *   409 `SETTLEMENT_IMPORT_IN_PROGRESS`, e a proxima tentativa encontra o
   *   import gravado.
   * - CHECK das tabelas de conciliacao: uma linha que o parser deixou passar
   *   e o banco nao aceita e defeito de ARQUIVO para o operador (400), e a
   *   mensagem fica sem celula — so o motivo.
   */
  private async translateStorageFailure(
    error: unknown,
    user: JwtPayload,
    dto: ImportMercadoPagoSettlementDto,
  ): Promise<SettlementImportReceipt> {
    if (isUniqueViolation(error) && user.branchId) {
      if (this.prisma.hasAmbientTransaction()) {
        throw new ConflictException({
          code: SETTLEMENT_IMPORT_IN_PROGRESS,
          message:
            'Este arquivo esta sendo importado agora por outro envio. Aguarde alguns segundos e recarregue a conciliacao.',
        });
      }
      const existing =
        typeof dto.csvText === 'string' && dto.csvText.length > 0
          ? await this.prisma.paymentSettlementImport.findUnique({
              where: {
                tenantId_branchId_provider_fileSha256: {
                  tenantId: user.tenantId,
                  branchId: user.branchId,
                  provider: SETTLEMENT_PROVIDER,
                  fileSha256: sha256Hex(dto.csvText),
                },
              },
              select: IMPORT_SELECT,
            })
          : null;
      if (existing) {
        return { ...toView(existing), duplicate: true };
      }
    }
    if (isSettlementCheckViolation(error)) {
      throw new BadRequestException({
        code: 'SETTLEMENT_CSV_INVALID',
        message:
          'O relatorio tem uma linha sem data legivel ou sem descricao, e o banco a recusou. Nada foi gravado.',
      });
    }
    throw error;
  }

  /**
   * Um import por (tenant, filial, arquivo) em voo. Lock de transacao, nao
   * bloqueante: `false` quer dizer que OUTRA transacao esta importando este
   * mesmo arquivo agora (ver o comentario do modulo).
   */
  private async tryLockFile(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    fileSha256: string,
  ): Promise<boolean> {
    const rows = await tx.$queryRaw<Array<{ acquired: boolean }>>(
      Prisma.sql`SELECT pg_try_advisory_xact_lock(hashtextextended(${`payment-settlement-import:${tenantId}:${branchId}:${fileSha256}`}, 0)) AS "acquired"`,
    );
    return rows[0]?.acquired === true;
  }

  async importWithin(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    dto: ImportMercadoPagoSettlementDto,
  ): Promise<SettlementImportReceipt> {
    const branchId = branchOf(user);
    const reason = (dto.reason ?? '').trim();
    if (
      reason.length < SETTLEMENT_REASON_MIN ||
      reason.length > SETTLEMENT_REASON_MAX
    ) {
      throw new BadRequestException({
        code: 'SETTLEMENT_REASON_REQUIRED',
        message: `Informe o motivo da importacao (${SETTLEMENT_REASON_MIN} a ${SETTLEMENT_REASON_MAX} caracteres).`,
      });
    }
    if (typeof dto.csvText !== 'string' || dto.csvText.length === 0) {
      throw new BadRequestException({
        code: 'SETTLEMENT_CSV_INVALID',
        message: 'O relatorio chegou vazio.',
      });
    }

    const fileSha256 = sha256Hex(dto.csvText);
    if (dto.expectedSha256 && dto.expectedSha256 !== fileSha256) {
      throw new ConflictException({
        code: 'SETTLEMENT_HASH_MISMATCH',
        message:
          'O arquivo recebido nao e o que a tela calculou: envie de novo.',
      });
    }

    if (!(await this.tryLockFile(tx, user.tenantId, branchId, fileSha256))) {
      throw new ConflictException({
        code: SETTLEMENT_IMPORT_IN_PROGRESS,
        message:
          'Este arquivo esta sendo importado agora por outro envio. Aguarde alguns segundos e recarregue a conciliacao.',
      });
    }

    const existing = await tx.paymentSettlementImport.findUnique({
      where: {
        tenantId_branchId_provider_fileSha256: {
          tenantId: user.tenantId,
          branchId,
          provider: SETTLEMENT_PROVIDER,
          fileSha256,
        },
      },
      select: IMPORT_SELECT,
    });
    if (existing) {
      // Idempotencia por CONTEUDO: o mesmo arquivo ja esta conciliado. Nada e
      // escrito — nem uma segunda trilha de auditoria.
      return { ...toView(existing), duplicate: true };
    }

    let report;
    try {
      report = parseReleasedMoneyCsv(dto.csvText);
    } catch (error) {
      if (error instanceof SettlementCsvError) {
        // `line` e o numero da linha fisica (cabecalho = 1) quando a recusa e
        // de uma linha; a tela aponta onde olhar. Nunca uma celula.
        throw new BadRequestException({
          code: error.code,
          message: error.message,
          ...(error.line !== null ? { line: error.line } : {}),
        });
      }
      throw error;
    }

    const sourceIds = [
      ...new Set(
        report.rows
          .map((row) => row.sourceId)
          .filter((value): value is string => value !== null),
      ),
    ];
    const lastDay = report.rows
      .map((row) => row.settlementDay)
      .filter((value): value is string => value !== null)
      .sort()
      .at(-1);
    const windowStart = report.periodStart;
    const windowEnd = lastDay ? endOfDay(lastDay, report.utcOffset) : null;

    const charges = await tx.paymentCharge.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        provider: SETTLEMENT_PROVIDER,
        OR: [
          { providerChargeId: { in: sourceIds } },
          // Pagas na janela E com liberacao prevista na janela (pagas antes,
          // liberadas agora): o casador decide pela liberacao esperada
          // (`expectedReleaseAt`), mas so enxerga o que foi lido aqui.
          ...(windowStart && windowEnd
            ? [
                { paidAt: { gte: windowStart, lte: windowEnd } },
                { settlementDate: { gte: windowStart, lte: windowEnd } },
              ]
            : []),
        ],
      },
      select: {
        id: true,
        providerChargeId: true,
        amountCents: true,
        feeCents: true,
        netCents: true,
        status: true,
        rail: true,
        paidAt: true,
        settledAt: true,
        settlementDate: true,
      },
    });
    const refunds =
      charges.length > 0
        ? await tx.refundIntent.findMany({
            where: {
              tenantId: user.tenantId,
              branchId,
              paymentChargeId: { in: charges.map((charge) => charge.id) },
            },
            select: {
              id: true,
              paymentChargeId: true,
              amountCents: true,
              providerRefundedCents: true,
              status: true,
              outcome: true,
              providerConfirmedAt: true,
            },
          })
        : [];

    const { rows, summary } = matchSettlementRows(report, charges, refunds, {
      windowStart,
      windowEnd,
      utcOffset: report.utcOffset,
    });

    const stored: StoredSettlementSummary = {
      version: SUMMARY_VERSION,
      byStatus: summary.byStatus,
      days: summary.days,
      creditsCents: summary.creditsCents,
      debitsCents: summary.debitsCents,
      feesCents: summary.feesCents,
      chargesWithoutRelease: summary.chargesWithoutRelease,
      warnings: summary.warnings,
      parseWarnings: report.warnings,
      ignoredColumns: report.ignoredColumns,
      columns: report.columns,
      utcOffset: report.utcOffset,
    };

    const created = await tx.paymentSettlementImport.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        provider: SETTLEMENT_PROVIDER,
        reportKind: SETTLEMENT_REPORT_KIND,
        fileSha256,
        fileName: dto.fileName ?? null,
        rowCount: report.rows.length,
        ledgerRowCount: report.ledgerRowCount,
        periodStart: report.periodStart,
        periodEnd: report.periodEnd,
        openingBalanceCents: report.openingBalanceCents,
        closingBalanceCents: report.closingBalanceCents,
        balanceConsistent: report.balanceConsistent,
        summary: stored,
        importedBy: user.sub,
      },
      select: IMPORT_SELECT,
    });

    await tx.paymentSettlementEntry.createMany({
      data: rows.map((row) => ({
        tenantId: user.tenantId,
        branchId,
        importId: created.id,
        lineNumber: row.lineNumber,
        sourceId: row.sourceId,
        description: row.description,
        occurredAt: row.occurredAt,
        approvedAt: row.approvedAt,
        settlementDay: row.settlementDay,
        grossCents: row.grossCents,
        netCreditCents: row.netCreditCents,
        netDebitCents: row.netDebitCents,
        feeCents: row.feeCents,
        taxesCents: row.taxesCents,
        balanceCents: row.balanceCents,
        paymentMethod: row.paymentMethod,
        paymentMethodType: row.paymentMethodType,
        businessUnit: row.businessUnit,
        subUnit: row.subUnit,
        purchaseId: row.purchaseId,
        matchStatus: row.matchStatus,
        paymentChargeId: row.paymentChargeId,
        refundIntentId: row.refundIntentId,
        mismatchDetail: row.mismatchDetail,
      })),
    });

    /*
     * TRILHA NA MESMA TRANSACAO, no molde de `refund-intent.service.ts`. So
     * hash, contagens, motivo e nome do arquivo: nenhuma linha do relatorio
     * entra no `AuditLog`.
     */
    await tx.auditLog.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        userId: user.sub,
        action: SETTLEMENT_AUDIT_ACTION,
        entity: SETTLEMENT_AUDIT_ENTITY,
        entityId: created.id,
        after: {
          fileSha256,
          rowCount: report.rows.length,
          ledgerRowCount: report.ledgerRowCount,
          balanceConsistent: report.balanceConsistent,
          byStatus: summary.byStatus,
          chargesWithoutRelease: summary.chargesWithoutRelease.length,
        },
        metadata: {
          reason,
          fileName: dto.fileName ?? null,
          ignoredColumns: report.ignoredColumns,
          provider: SETTLEMENT_PROVIDER,
          reportKind: SETTLEMENT_REPORT_KIND,
        },
      },
    });

    return { ...toView(created), duplicate: false };
  }

  async listImports(
    user: JwtPayload,
    query: SettlementImportsQueryDto,
  ): Promise<{
    data: SettlementImportView[];
    total: number;
    page: number;
    limit: number;
  }> {
    const branchId = branchOf(user);
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(100, Math.max(1, query.limit ?? 20));
    const [records, total] = await Promise.all([
      this.prisma.paymentSettlementImport.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          provider: SETTLEMENT_PROVIDER,
        },
        orderBy: { importedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: IMPORT_SELECT,
      }),
      this.prisma.paymentSettlementImport.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          provider: SETTLEMENT_PROVIDER,
        },
      }),
    ]);
    return { data: records.map(toView), total, page, limit };
  }

  async getImport(
    user: JwtPayload,
    id: string,
    query: SettlementEntriesQueryDto,
  ): Promise<{
    import: SettlementImportView & { days: SettlementDaySummary[] };
    entries: {
      data: SettlementEntryView[];
      total: number;
      page: number;
      limit: number;
    };
  }> {
    const branchId = branchOf(user);
    const record = await this.prisma.paymentSettlementImport.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        id,
        provider: SETTLEMENT_PROVIDER,
      },
      select: IMPORT_SELECT,
    });
    if (!record) {
      throw new NotFoundException({
        code: 'SETTLEMENT_IMPORT_NOT_FOUND',
        message: 'Importacao nao encontrada nesta filial.',
      });
    }
    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(500, Math.max(1, query.limit ?? 100));
    const [entries, total] = await Promise.all([
      this.prisma.paymentSettlementEntry.findMany({
        where: { tenantId: user.tenantId, branchId, importId: record.id },
        orderBy: { lineNumber: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          lineNumber: true,
          sourceId: true,
          description: true,
          occurredAt: true,
          settlementDay: true,
          grossCents: true,
          netCreditCents: true,
          netDebitCents: true,
          feeCents: true,
          paymentMethod: true,
          paymentMethodType: true,
          matchStatus: true,
          paymentChargeId: true,
          refundIntentId: true,
          mismatchDetail: true,
        },
      }),
      this.prisma.paymentSettlementEntry.count({
        where: { tenantId: user.tenantId, branchId, importId: record.id },
      }),
    ]);
    const summary = readSummary(record.summary);
    return {
      import: { ...toView(record), days: summary.days },
      entries: {
        data: entries.map((entry) => ({
          ...entry,
          occurredAt: entry.occurredAt?.toISOString() ?? null,
          matchStatus: entry.matchStatus as SettlementMatchStatus,
        })),
        total,
        page,
        limit,
      },
    };
  }

  /**
   * COMO FECHOU CADA DIA — recomputado na leitura.
   *
   * As linhas do razao vem das importacoes; dois relatorios podem se sobrepor
   * (o mesmo mes exportado duas vezes), entao a mesma operacao presente em
   * mais de um import conta UMA vez — a do import MAIS RECENTE vence, e o
   * import vencedor entra INTEIRO. E por isso que a chave de dedupe nao
   * colapsa duas linhas identicas do mesmo arquivo: uma liberacao em dobro
   * (duas linhas `payment` do mesmo id) e a diferenca que o casador acusou
   * como AMOUNT_MISMATCH, e o dia precisa mostra-la, nao esconde-la.
   *
   * As cobrancas sem liberacao sao conferidas AGORA contra TODAS as
   * importacoes da filial, e so dentro dos periodos que algum relatorio cobre
   * — fora deles a ausencia nao prova nada.
   */
  async listDays(
    user: JwtPayload,
    query: SettlementDaysQueryDto,
  ): Promise<SettlementDaysView> {
    const branchId = branchOf(user);
    const { from, to } = query;
    if (
      !DAY.test(from) ||
      !DAY.test(to) ||
      Number.isNaN(Date.parse(`${from}T00:00:00Z`)) ||
      Number.isNaN(Date.parse(`${to}T00:00:00Z`)) ||
      from > to ||
      daysBetween(from, to) >= SETTLEMENT_DAYS_MAX_RANGE
    ) {
      throw new BadRequestException({
        code: 'SETTLEMENT_RANGE_INVALID',
        message: `Informe um intervalo de dias valido, de ate ${SETTLEMENT_DAYS_MAX_RANGE} dias.`,
      });
    }
    const offset = SETTLEMENT_REPORT_UTC_OFFSET;
    const rangeStart = startOfDay(from, offset);
    const rangeEnd = endOfDay(to, offset);

    const imports = await this.prisma.paymentSettlementImport.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        provider: SETTLEMENT_PROVIDER,
      },
      orderBy: { importedAt: 'desc' },
      select: {
        id: true,
        periodStart: true,
        periodEnd: true,
        importedAt: true,
      },
    });
    if (imports.length === 0) {
      return { from, to, days: [], imports: 0, lastImportedAt: null };
    }

    const entries = await this.prisma.paymentSettlementEntry.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        settlementDay: { gte: from, lte: to },
        matchStatus: { not: 'BALANCE_ROW' },
      },
      orderBy: [{ lineNumber: 'asc' }],
      select: {
        importId: true,
        lineNumber: true,
        sourceId: true,
        description: true,
        occurredAt: true,
        settlementDay: true,
        grossCents: true,
        netCreditCents: true,
        netDebitCents: true,
        feeCents: true,
        matchStatus: true,
      },
    });

    const days = new Map<string, SettlementDaySummary>();
    const dayOf = (day: string) => {
      let entry = days.get(day);
      if (!entry) {
        entry = {
          day,
          rows: 0,
          creditsCents: 0,
          debitsCents: 0,
          feesCents: 0,
          matched: 0,
          unmatchedNoCharge: 0,
          amountMismatch: 0,
          refundMatched: 0,
          refundMismatch: 0,
          refundWithoutIntent: 0,
          reserve: 0,
          ignored: 0,
          chargesWithoutRelease: 0,
        };
        days.set(day, entry);
      }
      return entry;
    };

    // Import mais recente primeiro (pela data do IMPORT, nao pelo relogio de
    // cada linha), linhas na ordem do arquivo dentro de cada import.
    const importRank = new Map(
      imports.map((record, index) => [record.id, index]),
    );
    const ordered = [...entries].sort(
      (a, b) =>
        (importRank.get(a.importId) ?? Number.MAX_SAFE_INTEGER) -
          (importRank.get(b.importId) ?? Number.MAX_SAFE_INTEGER) ||
        a.lineNumber - b.lineNumber,
    );

    // Dedupe por operacao ENTRE imports: a chave vista num import mais
    // recente e pulada nos anteriores; dentro do mesmo import, toda linha
    // conta (a dobra e diferenca, nao repeticao).
    const ownerImportByKey = new Map<string, string>();
    for (const entry of ordered) {
      if (!entry.settlementDay) continue;
      const key = [
        entry.sourceId ?? '',
        entry.description,
        entry.occurredAt?.toISOString() ?? '',
        entry.grossCents,
        entry.netCreditCents,
        entry.netDebitCents,
      ].join('|');
      const owner = ownerImportByKey.get(key);
      if (owner !== undefined && owner !== entry.importId) continue;
      ownerImportByKey.set(key, entry.importId);
      const day = dayOf(entry.settlementDay);
      day.rows += 1;
      switch (entry.matchStatus) {
        case 'MATCHED':
          day.matched += 1;
          break;
        case 'UNMATCHED_NO_CHARGE':
          day.unmatchedNoCharge += 1;
          break;
        case 'AMOUNT_MISMATCH':
          day.amountMismatch += 1;
          break;
        case 'REFUND_MATCHED':
          day.refundMatched += 1;
          break;
        case 'REFUND_MISMATCH':
          day.refundMismatch += 1;
          break;
        case 'REFUND_WITHOUT_INTENT':
          day.refundWithoutIntent += 1;
          break;
        case 'RESERVE':
          day.reserve += 1;
          break;
        case 'IGNORED':
          day.ignored += 1;
          break;
        default:
          break;
      }
      if (entry.description === 'payment') {
        day.creditsCents += entry.netCreditCents;
        day.feesCents += entry.feeCents;
      } else if (entry.description === 'refund') {
        day.debitsCents += entry.netDebitCents;
        day.feesCents += entry.feeCents;
      }
    }

    // A cobranca entra no dia em que o dinheiro DEVIA ser liberado
    // (`settlementDate`, o `money_release_date` do provedor), e so cai no
    // `paidAt` quando o provedor nao informou — o mesmo criterio do casador
    // (`expectedReleaseAt`). Cartao pago hoje com recebimento em 30 dias nao e
    // "cobranca sem liberacao" no relatorio de hoje.
    const charges = await this.prisma.paymentCharge.findMany({
      where: {
        tenantId: user.tenantId,
        branchId,
        provider: SETTLEMENT_PROVIDER,
        status: { in: ['PAID', 'SETTLED', 'DISPUTED'] },
        paidAt: { not: null },
        OR: [
          { settlementDate: { gte: rangeStart, lte: rangeEnd } },
          { settlementDate: null, paidAt: { gte: rangeStart, lte: rangeEnd } },
        ],
      },
      select: {
        id: true,
        providerChargeId: true,
        paidAt: true,
        settlementDate: true,
      },
    });
    const covered = (instant: Date) =>
      imports.some(
        (record) =>
          record.periodStart !== null &&
          record.periodEnd !== null &&
          instant.getTime() >= record.periodStart.getTime() &&
          instant.getTime() <=
            endOfDay(dayInOffset(record.periodEnd, offset), offset).getTime(),
      );
    const candidates = charges.filter((charge) => {
      const expected = expectedReleaseAt(charge);
      return (
        charge.paidAt !== null &&
        expected !== null &&
        charge.providerChargeId !== null &&
        covered(expected)
      );
    });
    if (candidates.length > 0) {
      const released = await this.prisma.paymentSettlementEntry.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          description: 'payment',
          sourceId: {
            in: candidates.map((charge) => charge.providerChargeId as string),
          },
        },
        select: { sourceId: true },
      });
      const releasedIds = new Set(released.map((entry) => entry.sourceId));
      for (const charge of candidates) {
        if (releasedIds.has(charge.providerChargeId)) continue;
        dayOf(
          dayInOffset(expectedReleaseAt(charge) as Date, offset),
        ).chargesWithoutRelease += 1;
      }
    }

    return {
      from,
      to,
      days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
      imports: imports.length,
      lastImportedAt: imports[0]?.importedAt.toISOString() ?? null,
    };
  }
}
