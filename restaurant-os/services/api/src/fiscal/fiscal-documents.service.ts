import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import {
  toFiscalDocumentView,
  type FiscalDocumentView,
} from './documents/fiscal-document.view';
import { FiscalCancellationService } from './emission/fiscal-cancellation.service';
import { FiscalEmissionService } from './emission/fiscal-emission.service';
import { fiscalSnapshotReviewMessage } from './emission/fiscal-calculation-snapshot';
import { activeBranchRequired } from './fiscal-errors';

/**
 * A NOTA NA TELA (nota fiscal, passo F5): o que o caixa e o dono veem e fazem
 * com a NFC-e de uma conta, e a lista do dia para o contador.
 *
 *  - a nota da CONTA (a mais recente; o historico vem junto), com QR, link
 *    da consulta e os segundos que faltam para cancelar;
 *  - a LISTA DO DIA no fuso da filial, com o CSV do contador (chave, numero,
 *    serie, valor, situacao, hora) e os totais por situacao;
 *  - CANCELAR (F4), EMITIR DE NOVO a rejeitada e o "CPF NA NOTA" antes de ela
 *    sair: cada um so traduz o desfecho do servico para a resposta da rota.
 *
 * O CPF nunca sai inteiro: a visao (`toFiscalDocumentView`) ja mascara.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

/** Notas por dia que a lista devolve; o resto e "refine" (ninguem le 2.000). */
export const FISCAL_DAY_LIST_MAX = 2000;
/** Exportacao nunca corta linhas silenciosamente; acima disto falha. */
export const FISCAL_EXPORT_MAX_DOCUMENTS = 50_000;
const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u;
/** O BOM do UTF-8: o Excel em portugues abre o CSV com acento certo. */
const BOM = String.fromCharCode(0xfeff);

export type FiscalDayList = {
  day: string;
  timezone: string;
  documents: FiscalDocumentView[];
  truncated: boolean;
  totals: Record<string, { count: number; totalCents: number }>;
};

@Injectable()
export class FiscalDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly emission: FiscalEmissionService,
    private readonly cancellation: FiscalCancellationService,
  ) {}

  /** A nota da conta e o historico dela (a primeira e a mais recente). */
  async forBill(user: JwtPayload, billId: string, now: Date = new Date()) {
    const scope = scopeOf(user);
    const rows = await this.prisma.fiscalDocument.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        billId,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 20,
    });
    const documents = rows.map((row) => toFiscalDocumentView(row, now));
    // A tela da conta so oferece o CPF na nota (e espera a nota) com a nota
    // ligada na filial; desligada, o quadro nem aparece.
    const profile = await this.prisma.branchFiscalProfile.findUnique({
      where: { tenantId_branchId: scope },
      select: { issuanceEnabledAt: true },
    });
    return {
      billId,
      enabled: Boolean(profile?.issuanceEnabledAt),
      current: documents[0] ?? null,
      history: documents,
    };
  }

  async listDay(
    user: JwtPayload,
    rawDay: string | undefined,
    now: Date = new Date(),
    limit: number = FISCAL_DAY_LIST_MAX,
  ): Promise<FiscalDayList> {
    const scope = scopeOf(user);
    const branch = await this.prisma.branch.findFirst({
      where: { id: scope.branchId, tenantId: scope.tenantId },
      select: { timezone: true },
    });
    const timezone = branch?.timezone || 'America/Sao_Paulo';
    const day = rawDay ?? localDay(now, timezone);
    assertFiscalDay(day);
    const { start, end } = zonedDayRange(day, timezone);
    const rows = await this.prisma.fiscalDocument.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        createdAt: { gte: start, lt: end },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
    });
    const truncated = rows.length > limit;
    const documents = rows
      .slice(0, limit)
      .map((row) => toFiscalDocumentView(row, now));
    const totals: FiscalDayList['totals'] = {};
    for (const document of documents) {
      const entry = (totals[document.status] ??= { count: 0, totalCents: 0 });
      entry.count += 1;
      entry.totalCents += document.totalCents;
    }
    return { day, timezone, documents, truncated, totals };
  }

  /** O CSV do contador: uma linha por nota do dia, separador `;` (Excel BR). */
  async dayCsv(user: JwtPayload, rawDay: string | undefined) {
    const list = await this.listDay(
      user,
      rawDay,
      new Date(),
      FISCAL_EXPORT_MAX_DOCUMENTS,
    );
    if (list.truncated) throw fiscalExportTooLarge();
    return {
      filename: `notas-fiscais-${list.day}.csv`,
      content: fiscalDocumentsCsv(list.documents),
    };
  }

  async cancel(user: JwtPayload, documentId: string, reason: unknown) {
    const scope = scopeOf(user);
    const result = await this.cancellation.cancel(
      scope,
      documentId,
      reason,
      user.sub,
    );
    switch (result.outcome) {
      case 'CANCELLED':
        return this.documentView(scope, result.documentId);
      case 'NOT_FOUND':
        throw notFound();
      case 'INVALID_REASON':
        throw new UnprocessableEntityException({
          code: 'FISCAL_CANCEL_REASON_INVALID',
          message: 'Escreva o motivo do cancelamento (15 a 255 letras).',
        });
      case 'NOT_CANCELLABLE':
        throw new ConflictException({
          code: 'FISCAL_NOT_CANCELLABLE',
          message: 'So a nota autorizada pode ser cancelada.',
          status: result.status,
        });
      case 'WINDOW_CLOSED':
        throw new ConflictException({
          code: 'FISCAL_CANCEL_WINDOW_CLOSED',
          message:
            'Passou o prazo de 30 minutos para cancelar. Fale com o contador.',
        });
      case 'UNAVAILABLE':
        throw new ServiceUnavailableException({
          code: `FISCAL_CANCEL_${result.reason}`,
          message:
            'A nota fiscal desta filial nao esta disponivel agora. Fale com o suporte.',
        });
      case 'REVIEW_REQUIRED':
        throw new ConflictException({
          outcome: result.outcome,
          code: result.code,
          documentId: result.documentId,
          message: fiscalSnapshotReviewMessage(result.code),
        });
      case 'BUSY':
        throw new ConflictException({
          code: 'FISCAL_DOCUMENT_BUSY',
          message:
            'A nota esta sendo enviada agora. Tente de novo em instantes.',
        });
      case 'REFUSED':
        throw new UnprocessableEntityException({
          code: 'FISCAL_CANCEL_REFUSED',
          message: result.message
            ? `A SEFAZ recusou o cancelamento: ${result.message}`
            : 'A SEFAZ recusou o cancelamento.',
          providerCode: result.code,
        });
      case 'PENDING_RETRY':
        throw new ServiceUnavailableException({
          code: 'FISCAL_CANCEL_PENDING',
          message: 'A SEFAZ nao respondeu. Tente cancelar de novo.',
          providerCode: result.code,
        });
    }
  }

  /** "Emitir de novo": a rejeitada volta para a SEFAZ com o mesmo `ref`. */
  async reissue(user: JwtPayload, billId: string) {
    const scope = scopeOf(user);
    const result = await this.emission.reissueBill(scope, billId, user.sub);
    if (result.outcome === 'SKIPPED' && result.reason === 'BILL_NOT_FOUND') {
      throw notFound();
    }
    if (result.outcome === 'EXHAUSTED') {
      throw new ConflictException({
        code: 'FISCAL_ATTEMPTS_EXHAUSTED',
        message:
          'Esta conta ja tentou a nota muitas vezes. Fale com o suporte.',
      });
    }
    if (result.outcome === 'REVIEW_REQUIRED') {
      throw new ConflictException({
        code: result.code,
        outcome: result.outcome,
        documentId: result.documentId,
        message: fiscalSnapshotReviewMessage(result.code),
      });
    }
    if (result.outcome === 'BUSY') {
      throw new ConflictException({
        code: 'FISCAL_DOCUMENT_BUSY',
        message: 'A nota esta sendo enviada agora. Tente de novo em instantes.',
      });
    }
    return { ...result, ...(await this.forBill(user, billId)) };
  }

  /** O CPF (ou CNPJ) na nota da conta, antes de ela sair. */
  async recordRecipient(user: JwtPayload, billId: string, taxId: unknown) {
    const scope = scopeOf(user);
    const result = await this.emission.recordRecipient(
      scope,
      billId,
      typeof taxId === 'string' ? taxId : '',
      user.sub,
    );
    switch (result.outcome) {
      case 'RECORDED':
        return this.forBill(user, billId);
      case 'INVALID':
        throw new UnprocessableEntityException({
          code: 'FISCAL_RECIPIENT_INVALID',
          message: 'CPF ou CNPJ invalido. Confira os numeros.',
        });
      case 'LOCKED':
        throw new ConflictException({
          code: 'FISCAL_RECIPIENT_LOCKED',
          message: 'A nota desta conta ja saiu; o CPF nao muda mais.',
          status: result.status,
        });
      case 'BUSY':
        throw new ConflictException({
          code: 'FISCAL_DOCUMENT_BUSY',
          message:
            'A nota esta sendo enviada agora. Tente de novo em instantes.',
        });
      case 'SKIPPED':
        if (result.reason === 'BILL_NOT_FOUND') throw notFound();
        throw new ConflictException({
          code: 'FISCAL_RECIPIENT_NOT_APPLICABLE',
          message: 'Esta conta nao vai gerar nota fiscal.',
          reason: result.reason,
        });
    }
  }

  private async documentView(
    scope: { tenantId: string; branchId: string },
    documentId: string,
  ) {
    const row = await this.prisma.fiscalDocument.findFirst({
      where: {
        id: documentId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
      },
    });
    if (!row) throw notFound();
    return toFiscalDocumentView(row, new Date());
  }
}

function scopeOf(user: JwtPayload) {
  if (!user.branchId) throw activeBranchRequired();
  return { tenantId: user.tenantId, branchId: user.branchId };
}

function notFound() {
  return new NotFoundException({
    code: 'FISCAL_DOCUMENT_NOT_FOUND',
    message: 'Nota fiscal nao encontrada nesta filial.',
  });
}

/** Celula de CSV: aspas quando precisa, e nunca uma formula (=, +, -, @). */
export function csvCell(value: string | number): string {
  let text = String(value);
  if (/^[=+\-@\t\r]/u.test(text)) text = `'${text}`;
  return /[;"\r\n]/u.test(text) ? `"${text.replace(/"/gu, '""')}"` : text;
}

export function fiscalDocumentsCsv(documents: FiscalDocumentView[]): string {
  const header = [
    'data_hora',
    'situacao',
    'ambiente',
    'serie',
    'numero',
    'chave_acesso',
    'protocolo',
    'valor',
    'codigo',
    'cancelada_em',
  ];
  const lines = documents.map((document) =>
    [
      document.authorizedAt ?? document.createdAt,
      document.status,
      document.environment,
      document.series ?? '',
      document.number ?? '',
      document.accessKey ?? '',
      document.authorizationProtocol ?? '',
      (document.totalCents / 100).toFixed(2).replace('.', ','),
      document.statusCode ?? '',
      document.cancelledAt ?? '',
    ]
      .map(csvCell)
      .join(';'),
  );
  return `${BOM}${[header.join(';'), ...lines].join('\r\n')}\r\n`;
}

export function fiscalExportTooLarge() {
  return new BadRequestException({
    code: 'FISCAL_EXPORT_TOO_LARGE',
    message: 'O periodo ultrapassa o limite de exportacao. Exporte por dia.',
  });
}

/** Date.parse normaliza 31/02: confira a volta para nao exportar outro dia. */
export function assertFiscalDay(day: string): void {
  const parsed = Date.parse(`${day}T00:00:00Z`);
  if (
    !DAY.test(day) ||
    !Number.isFinite(parsed) ||
    new Date(parsed).toISOString().slice(0, 10) !== day
  ) {
    throw new BadRequestException({
      code: 'FISCAL_DAY_INVALID',
      message: 'Escolha um dia valido no formato AAAA-MM-DD.',
    });
  }
}

/** O deslocamento do fuso (ms) no instante dado: hora local menos UTC. */
function zoneOffsetMs(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant));
  const get = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  const local = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return local - Math.floor(instant / 1000) * 1000;
}

/** A meia-noite local do dia (AAAA-MM-DD) no fuso, como instante UTC. */
function zonedMidnight(day: string, timeZone: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  const guess = Date.UTC(year, month - 1, date);
  const first = guess - zoneOffsetMs(guess, timeZone);
  // Uma segunda passada acerta o dia em que o horario de verao muda.
  return new Date(guess - zoneOffsetMs(first, timeZone));
}

/** O intervalo [comeco, fim) do dia local da filial. */
export function zonedDayRange(day: string, timeZone: string) {
  const start = zonedMidnight(day, timeZone);
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + 24 * 60 * 60_000)
    .toISOString()
    .slice(0, 10);
  return { start, end: zonedMidnight(next, timeZone) };
}

/** O dia local (AAAA-MM-DD) do instante no fuso da filial. */
export function localDay(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}
