import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { FiscalDocument, Prisma } from '@prisma/client';
import { zipSync } from 'fflate';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { toFiscalDocumentView } from './documents/fiscal-document.view';
import {
  FiscalXmlStorageError,
  type FiscalXmlStore,
} from './documents/fiscal-xml-storage';
import { FISCAL_XML_STORE } from './emission/fiscal-emission.service';
import { deliveriesAwaitingRecipient } from './emission/fiscal-delivery-queries';
import {
  FISCAL_EXPORT_MAX_DOCUMENTS,
  fiscalDocumentsCsv,
  fiscalExportTooLarge,
  zonedDayRange,
} from './fiscal-documents.service';
import { activeBranchRequired } from './fiscal-errors';

const MAX_XML_BYTES = 100 * 1024 * 1024;
const ALERT_SAMPLE = 20;
const DAY_MS = 86_400_000;

export type FiscalAlertCode =
  | 'CERTIFICATE_EXPIRED'
  | 'CERTIFICATE_EXPIRING'
  | 'DOCUMENTS_REJECTED'
  | 'DOCUMENTS_REPEATEDLY_REJECTED'
  | 'DOCUMENTS_PENDING'
  | 'DELIVERY_AWAITS_RECIPIENT'
  | 'XML_MISSING'
  | 'XML_STORAGE_UNAVAILABLE';

export type FiscalAlert = {
  code: FiscalAlertCode;
  severity: 'warning' | 'error';
  count: number;
  /** Amostra limitada, sempre da filial ativa; nenhum CPF ou corpo do provedor. */
  documentIds: string[];
  /** Entregas ainda sem nota, limitadas ao mesmo escopo da amostra. */
  billIds?: string[];
};

@Injectable()
export class FiscalReportsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(FISCAL_XML_STORE) private readonly xmlStore: FiscalXmlStore,
  ) {}

  async monthlyCsv(user: JwtPayload, rawMonth: unknown) {
    const report = await this.monthRows(user, rawMonth);
    return {
      filename: `notas-fiscais-${report.month}.csv`,
      content: fiscalDocumentsCsv(
        report.rows.map((row) => toFiscalDocumentView(row, report.now)),
      ),
    };
  }

  /**
   * ZIP completo, com XML autorizado e evento de cancelamento. Toda leitura
   * confere escopo e SHA pelo store privado; nenhum link publico ou fetch
   * ao provedor. Se faltar uma nota, a resposta falha antes de enviar bytes.
   */
  async monthlyZip(user: JwtPayload, rawMonth: unknown) {
    const report = await this.monthRows(user, rawMonth);
    const voids = await this.prisma.fiscalNumberVoid.findMany({
      where: {
        tenantId: report.scope.tenantId,
        branchId: report.scope.branchId,
        OR: [{ createdAt: report.range }, { updatedAt: report.range }],
      },
      select: {
        year: true,
        series: true,
        firstNumber: true,
        lastNumber: true,
        sefazEnvironment: true,
        status: true,
        protocol: true,
        xmlStorageKey: true,
        xmlSha256: true,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: FISCAL_EXPORT_MAX_DOCUMENTS + 1,
    });
    if (voids.length + report.rows.length > FISCAL_EXPORT_MAX_DOCUMENTS)
      throw fiscalExportTooLarge();
    if (
      voids.some(
        (row) =>
          row.status === 'AUTHORIZED' && (!row.xmlStorageKey || !row.xmlSha256),
      )
    ) {
      throw new ConflictException({
        code: 'FISCAL_EXPORT_XML_PENDING',
        message: 'Ainda falta o XML de uma inutilizacao deste periodo.',
      });
    }
    const missing = report.rows.filter(missingRequiredXml);
    if (missing.length) {
      throw new ConflictException({
        code: 'FISCAL_EXPORT_XML_PENDING',
        message:
          'Ainda faltam XMLs deste periodo. Aguarde a recuperacao e tente novamente.',
        count: missing.length,
        documentIds: missing.slice(0, ALERT_SAMPLE).map((row) => row.id),
      });
    }
    const files: Record<string, Uint8Array> = {};
    let totalBytes = 0;
    let xmlCount = 0;
    for (const row of report.rows) {
      for (const [key, sha, suffix] of [
        [row.xmlStorageKey, row.xmlSha256, 'nfce'],
        [
          row.cancellationXmlStorageKey,
          row.cancellationXmlSha256,
          'cancelamento',
        ],
      ] as const) {
        if (!key || !sha) continue;
        // Nome deriva da chave fiscal validada, nunca de dado humano.
        if (!row.accessKey || !/^[0-9A-Z]{44}$/u.test(row.accessKey)) {
          throw new ConflictException({
            code: 'FISCAL_EXPORT_INVALID_DOCUMENT',
            message:
              'Uma nota do periodo precisa de verificacao antes da exportacao.',
          });
        }
        let bytes: Buffer;
        try {
          bytes = await this.xmlStore.get(report.scope, key, sha);
        } catch (error) {
          if (!(error instanceof FiscalXmlStorageError)) throw error;
          throw new ServiceUnavailableException({
            code: 'FISCAL_EXPORT_XML_UNAVAILABLE',
            message:
              'Nao foi possivel conferir todos os XMLs. Tente novamente.',
          });
        }
        totalBytes += bytes.byteLength;
        if (totalBytes > MAX_XML_BYTES) throw fiscalExportTooLarge();
        files[`xml/${row.accessKey}-${suffix}.xml`] = bytes;
        xmlCount += 1;
      }
    }
    for (const row of voids) {
      if (row.status !== 'AUTHORIZED' || !row.xmlStorageKey || !row.xmlSha256)
        continue;
      let bytes: Buffer;
      try {
        bytes = await this.xmlStore.get(
          report.scope,
          row.xmlStorageKey,
          row.xmlSha256,
        );
      } catch {
        throw new ServiceUnavailableException({
          code: 'FISCAL_EXPORT_XML_UNAVAILABLE',
          message:
            'Nao foi possivel conferir o XML de uma inutilizacao. Tente novamente.',
        });
      }
      totalBytes += bytes.byteLength;
      if (totalBytes > MAX_XML_BYTES) throw fiscalExportTooLarge();
      files[`xml/inutilizacoes/${row.xmlSha256}.xml`] = bytes;
      xmlCount += 1;
    }
    if (voids.length) {
      const csvCell = (value: string | number | null) =>
        `"${String(value ?? '').replace(/"/gu, '""')}"`;
      files['inutilizacoes.csv'] = Buffer.from(
        '\uFEFF' +
          [
            'ANO;SERIE;NUMERO_INICIAL;NUMERO_FINAL;AMBIENTE;SITUACAO;PROTOCOLO',
            ...voids.map((row) =>
              [
                row.year,
                row.series,
                row.firstNumber,
                row.lastNumber,
                row.sefazEnvironment,
                row.status,
                row.protocol,
              ]
                .map(csvCell)
                .join(';'),
            ),
          ].join('\r\n') +
          '\r\n',
      );
    }
    files['notas.csv'] = Buffer.from(
      fiscalDocumentsCsv(
        report.rows.map((row) => toFiscalDocumentView(row, report.now)),
      ),
    );
    files['manifesto.json'] = Buffer.from(
      JSON.stringify(
        {
          month: report.month,
          timezone: report.timezone,
          generatedAt: report.now.toISOString(),
          documents: report.rows.length,
          xmlFiles: xmlCount,
          numberVoids: voids.length,
          pendingNumberVoids: voids.filter((row) =>
            ['PROCESSING', 'UNKNOWN'].includes(row.status),
          ).length,
          numberVoidSelection: 'requested_or_updated_in_month',
          selection:
            'authorized_in_month_or_pending_created_in_month_or_cancelled_in_month',
          pendingDocuments: report.rows.filter((row) =>
            ['PENDING', 'PROCESSING', 'CONTINGENCY'].includes(row.status),
          ).length,
          // A selecao inclui cancelamentos no mes de notas autorizadas antes.
          complete: true,
        },
        null,
        2,
      ),
    );
    return {
      filename: `notas-fiscais-${report.month}.zip`,
      // STORE: XML assinado e preservado byte a byte, sem comprimir no event loop.
      content: Buffer.from(zipSync(files, { level: 0 })),
    };
  }

  /** Alertas calculados da autoridade atual, sem fila paralela ou duplicacao. */
  async alerts(user: JwtPayload, now: Date = new Date()) {
    const scope = scopeOf(user);
    const profile = await this.prisma.branchFiscalProfile.findUnique({
      where: { tenantId_branchId: scope },
      select: { certificateValidUntil: true, issuanceEnabledAt: true },
    });
    const alerts: FiscalAlert[] = [];
    const validUntil = profile?.certificateValidUntil ?? null;
    const daysRemaining = validUntil
      ? Math.ceil((validUntil.getTime() - now.getTime()) / DAY_MS)
      : null;
    if (validUntil && daysRemaining !== null && daysRemaining <= 30) {
      alerts.push({
        code:
          validUntil <= now ? 'CERTIFICATE_EXPIRED' : 'CERTIFICATE_EXPIRING',
        severity: validUntil <= now ? 'error' : 'warning',
        count: 1,
        documentIds: [],
      });
    }
    if (profile?.issuanceEnabledAt && this.xmlStore.driver === 'disabled') {
      alerts.push({
        code: 'XML_STORAGE_UNAVAILABLE',
        severity: 'error',
        count: 1,
        documentIds: [],
      });
    }
    const checks: Array<{
      code: FiscalAlertCode;
      severity: 'warning' | 'error';
      where: Prisma.FiscalDocumentWhereInput;
    }> = [
      {
        code: 'DOCUMENTS_REJECTED',
        severity: 'error',
        where: { status: { in: ['REJECTED', 'DENIED'] } },
      },
      {
        code: 'DOCUMENTS_PENDING',
        severity: 'warning',
        where: {
          OR: [
            {
              status: { in: ['PROCESSING', 'CONTINGENCY'] },
              createdAt: { lte: new Date(now.getTime() - 15 * 60_000) },
            },
            {
              status: 'PENDING',
              bill: {
                OR: [
                  {
                    status: 'CLOSED',
                    closedAt: { lte: new Date(now.getTime() - 15 * 60_000) },
                  },
                  {
                    order: {
                      delivery: {
                        dispatchedAt: {
                          lte: new Date(now.getTime() - 15 * 60_000),
                        },
                      },
                    },
                  },
                ],
              },
            },
          ],
        },
      },
      {
        code: 'XML_MISSING',
        severity: 'error',
        where: {
          OR: [
            {
              status: { in: ['AUTHORIZED', 'CANCELLED'] },
              OR: [{ xmlStorageKey: null }, { xmlSha256: null }],
            },
            {
              status: 'CANCELLED',
              OR: [
                { cancellationXmlStorageKey: null },
                { cancellationXmlSha256: null },
              ],
            },
          ],
        },
      },
    ];
    const results = await Promise.all(
      checks.map(async (check) => {
        const [count, rows] = await Promise.all([
          this.prisma.fiscalDocument.count({
            where: {
              ...check.where,
              tenantId: scope.tenantId,
              branchId: scope.branchId,
            },
          }),
          this.prisma.fiscalDocument.findMany({
            where: {
              ...check.where,
              tenantId: scope.tenantId,
              branchId: scope.branchId,
            },
            select: { id: true },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            take: ALERT_SAMPLE,
          }),
        ]);
        return {
          code: check.code,
          severity: check.severity,
          count,
          documentIds: rows.map((row) => row.id),
        };
      }),
    );
    alerts.push(...results.filter((result) => result.count > 0));
    if (profile?.issuanceEnabledAt) {
      const waiting = await deliveriesAwaitingRecipient(
        this.prisma,
        scope,
        profile.issuanceEnabledAt,
        now,
        ALERT_SAMPLE,
      );
      if (waiting.count > 0)
        alerts.push({
          code: 'DELIVERY_AWAITS_RECIPIENT',
          severity: 'warning',
          count: waiting.count,
          documentIds: [],
          billIds: waiting.billIds,
        });
    }
    // Tentativa >= 2 tambem pode ser rede que caiu; conte recusas efetivas
    // no diario para nao chamar timeout de segunda rejeicao da SEFAZ.
    const repeated = await this.prisma.fiscalDocumentEvent.groupBy({
      by: ['documentId'],
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        type: 'REJECTED',
        document: { status: 'REJECTED' },
      },
      _count: { id: true },
      having: { id: { _count: { gte: 2 } } },
      orderBy: { documentId: 'asc' },
    });
    if (repeated.length)
      alerts.push({
        code: 'DOCUMENTS_REPEATEDLY_REJECTED',
        severity: 'error',
        count: repeated.length,
        documentIds: repeated
          .slice(0, ALERT_SAMPLE)
          .map((row) => row.documentId),
      });
    return {
      checkedAt: now.toISOString(),
      certificate: validUntil
        ? { validUntil: validUntil.toISOString(), daysRemaining }
        : null,
      alerts,
      truncated: alerts.some(
        (alert) =>
          alert.count > ALERT_SAMPLE &&
          (alert.documentIds.length > 0 || (alert.billIds?.length ?? 0) > 0),
      ),
    };
  }

  private async monthRows(user: JwtPayload, rawMonth: unknown) {
    const scope = scopeOf(user);
    const month = fiscalMonth(rawMonth);
    const branch = await this.prisma.branch.findFirst({
      where: { id: scope.branchId, tenantId: scope.tenantId },
      select: { timezone: true },
    });
    const timezone = branch?.timezone || 'America/Sao_Paulo';
    const { start, end } = zonedMonthRange(month, timezone);
    const range = { gte: start, lt: end };
    const rows = await this.prisma.fiscalDocument.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        OR: [
          { authorizedAt: range },
          { authorizedAt: null, createdAt: range },
          { cancelledAt: range },
        ],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: FISCAL_EXPORT_MAX_DOCUMENTS + 1,
    });
    if (rows.length > FISCAL_EXPORT_MAX_DOCUMENTS) throw fiscalExportTooLarge();
    return { scope, month, timezone, rows, range, now: new Date() };
  }
}

function scopeOf(user: JwtPayload) {
  if (!user.branchId) throw activeBranchRequired();
  return { tenantId: user.tenantId, branchId: user.branchId };
}

export function fiscalMonth(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^20[0-9]{2}-(0[1-9]|1[0-2])$/u.test(value)
  ) {
    throw new BadRequestException({
      code: 'FISCAL_MONTH_INVALID',
      message: 'Escolha um mes valido no formato AAAA-MM.',
    });
  }
  return value;
}

export function zonedMonthRange(month: string, timezone: string) {
  fiscalMonth(month);
  const [year, number] = month.split('-').map(Number);
  const next = new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 10);
  return {
    start: zonedDayRange(`${month}-01`, timezone).start,
    end: zonedDayRange(next, timezone).start,
  };
}

function missingRequiredXml(row: FiscalDocument): boolean {
  return (
    (['AUTHORIZED', 'CANCELLED'].includes(row.status) &&
      (!row.xmlStorageKey || !row.xmlSha256)) ||
    (row.status === 'CANCELLED' &&
      (!row.cancellationXmlStorageKey || !row.cancellationXmlSha256))
  );
}
