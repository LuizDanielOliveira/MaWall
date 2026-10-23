import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { gunzipSync } from 'node:zlib';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { AdapterRegistryService } from './adapter-registry.service';
import type {
  IfoodFinancialEvent,
  IfoodFinancialEventsPage,
  IfoodOnDemandReconciliation,
  IfoodReconciliationFile,
  IfoodSale,
  IfoodSalesPage,
  IfoodSettlementsPage,
} from './adapters/ifood.adapter';
import {
  IFOOD_FINANCIAL_EVENTS_MAX_WINDOW_DAYS,
  IFOOD_SALES_MAX_WINDOW_DAYS,
} from './adapters/ifood.adapter';
import {
  splitSettlements,
  type SettlementSplit,
} from './channel-settlement-split';
import type { AdapterContext } from './contracts/integration-adapter';
import { IntegrationConnectionsService } from './integration-connections.service';

/**
 * Financeiro do canal LIDO DO PARCEIRO (Financial v3), por conexao.
 *
 * E o que a homologacao do modulo Financial cobra na tela: vendas com
 * comissao/taxas/saldo por pedido, eventos com data esperada de repasse,
 * liquidacoes e antecipacoes, conciliacao mensal (CSV.gz) e sob demanda,
 * exportacao CSV e indicador de quando cada bloco foi lido. A estimativa que
 * a materializacao congela no vinculo continua sendo a NOSSA conta; o que
 * vem daqui e a conta DO PARCEIRO — a tela mostra as duas lado a lado e a
 * diferenca, nunca uma fingindo ser a outra.
 *
 * Shapes PROVADOS por sonda no sandbox em 22/08/2026 (ver o adapter). A
 * janela de `sales` e de 8 dias e a de eventos, 33 — o servico recusa antes
 * da rede, com codigo proprio, em vez de devolver o 400 cru do parceiro.
 */

type FinancialCapable = {
  fetchSales?: (
    context: AdapterContext,
    range: { beginDate: string; endDate: string; page?: number },
  ) => Promise<IfoodSalesPage>;
  fetchFinancialEvents?: (
    context: AdapterContext,
    range: { beginDate: string; endDate: string; page?: number; size?: number },
  ) => Promise<IfoodFinancialEventsPage>;
  fetchSettlements?: (
    context: AdapterContext,
    range: { beginDate: string; endDate: string },
  ) => Promise<IfoodSettlementsPage>;
  fetchAnticipations?: (
    context: AdapterContext,
    range: { beginDate: string; endDate: string },
  ) => Promise<IfoodSettlementsPage>;
  fetchReconciliationFile?: (
    context: AdapterContext,
    competence: string,
  ) => Promise<IfoodReconciliationFile>;
  requestOnDemandReconciliation?: (
    context: AdapterContext,
    range: { beginDate: string; endDate: string },
  ) => Promise<IfoodOnDemandReconciliation>;
  fetchOnDemandReconciliation?: (
    context: AdapterContext,
    requestId: string,
  ) => Promise<IfoodOnDemandReconciliation>;
};

export type FinanceUnavailable = {
  unavailable: true;
  /** `FINANCIAL_UNAVAILABLE` (credencial sem o modulo), `ADAPTER_UNSUPPORTED`... */
  reason: string;
  detail: string | null;
};

export type FinanceRange = { beginDate: string; endDate: string };

/** Uma venda do parceiro ao lado do NOSSO vinculo (quando o pedido e nosso). */
export type FinanceSaleRow = {
  sale: IfoodSale;
  /** Totais do `billingSummary`, por nome, em centavos com sinal. */
  partner: {
    commissionCents: number | null;
    paymentFeeCents: number | null;
    serviceFeeCents: number | null;
    subsidyCents: number | null;
    deliveryFeeCents: number | null;
    balanceCents: number | null;
  };
  local: {
    orderId: string | null;
    orderCode: string | null;
    grossCents: number | null;
    commissionCents: number | null;
    paymentFeeCents: number | null;
    netCents: number | null;
    financeSource: string | null;
    /** Nossa conta menos a do parceiro (comissao): zero = bateu. */
    commissionDivergenceCents: number | null;
  } | null;
};

export type FinanceSalesReport = {
  range: FinanceRange;
  fetchedAt: string;
  /** Paginas lidas x anunciadas pelo parceiro; `truncated` quando bateu no teto. */
  pages: { read: number; announced: number | null; truncated: boolean };
  summary: {
    count: number;
    concluded: number;
    cancelled: number;
    grossBagCents: number;
    commissionCents: number;
    paymentFeeCents: number;
    serviceFeeCents: number;
    subsidyCents: number;
    deliveryFeeCents: number;
    balanceCents: number;
    /** Vendas do parceiro que nao tem vinculo nosso (pedido anterior a conexao, outro sistema). */
    unmatched: number;
  };
  rows: FinanceSaleRow[];
};

export type FinanceEventsReport = {
  range: FinanceRange;
  fetchedAt: string;
  pages: { read: number; truncated: boolean };
  summary: {
    count: number;
    transferImpactCents: number;
    byName: Array<{
      name: string;
      count: number;
      valueCents: number;
      transferImpact: boolean;
    }>;
    /** Datas esperadas de repasse presentes nos eventos, ordenadas. */
    expectedSettlementDates: string[];
  };
  events: IfoodFinancialEvent[];
};

export type FinanceSettlementsReport = IfoodSettlementsPage & {
  range: FinanceRange;
  fetchedAt: string;
  /**
   * REPASSE NORMAL x REPASSE ANTECIPADO no mesmo envelope, com a TAXA da
   * antecipacao somada a parte e as linhas cujos tres numeros nao fecham
   * nomeadas uma a uma (ver `channel-settlement-split.ts`). Sem isto o dono
   * lia uma soma unica e nao sabia quanto do dinheiro dele foi antecipado
   * nem quanto isso lhe custou.
   */
  split: SettlementSplit;
};

export type ReconciliationRow = Record<string, string>;

export type ReconciliationSummary = {
  rows: number;
  /** Linhas com `impacto_no_repasse = SIM` e a soma delas (o liquido conciliado). */
  transferImpactRows: number;
  transferImpactCents: number;
  byType: Array<{ type: string; count: number; valueCents: number }>;
  /** Pedidos iFood distintos referenciados (`pedido_associado_ifood`). */
  orders: number;
  columns: string[];
  /** Primeiras linhas, SEM colunas de documento (cnpj). */
  sample: ReconciliationRow[];
};

export type FinanceReconciliationReport = {
  competence: string;
  fetchedAt: string;
  file: IfoodReconciliationFile;
  /** `null` quando o arquivo nao pode ser baixado/lido; `reason` explica. */
  summary: ReconciliationSummary | null;
  summaryReason: string | null;
};

export type FinanceOnDemandReport = IfoodOnDemandReconciliation & {
  fetchedAt: string;
  summary: ReconciliationSummary | null;
  summaryReason: string | null;
};

/**
 * Pedido de conciliacao sob demanda PERSISTIDO (ChannelFinanceOnDemandRequest).
 * E o que a tela lista e sonda: o `requestId` do parceiro deixa de viver so no
 * estado do navegador, e o arquivo que fica pronto minutos depois continua
 * alcancavel depois de fechar a aba.
 */
export type FinanceOnDemandRequestRow = {
  id: string;
  requestId: string;
  beginDate: string;
  endDate: string;
  competence: string | null;
  status: string | null;
  downloadPath: string | null;
  requestedById: string | null;
  createdAt: string;
  updatedAt: string;
  lastCheckedAt: string | null;
};

export type FinanceOnDemandList = {
  fetchedAt: string;
  items: FinanceOnDemandRequestRow[];
};

/** Quantos pedidos sob demanda a tela lista por conexao (os mais recentes). */
export const ON_DEMAND_LIST_LIMIT = 20;

export type FinanceResult<T> = T | FinanceUnavailable;

/** Cache positivo curto: o operador alterna abas; o parceiro tem cota. */
const CACHE_TTL_MS = 60_000;
const FAILURE_TTL_MS = 10_000;
const REFRESH_MIN_INTERVAL_MS = 5_000;
/** Teto de paginas por leitura: alem disso, `truncated` na resposta. */
const MAX_PAGES = 20;
const EVENTS_PAGE_SIZE = 100;
/** CSV.gz de conciliacao: um mes de loja grande cabe folgado em 20 MB. */
const RECONCILIATION_MAX_BYTES = 20 * 1024 * 1024;
/**
 * Teto do CSV DESCOMPRIMIDO. O limite de 20 MB acima e do download; um gzip
 * de texto repetitivo expande 50-100x, e `gunzipSync` sem teto alocaria o
 * arquivo inteiro na memoria do processo da API (gzip bomb, ou so um mes
 * anormal). Estourar vira `FILE_TOO_LARGE` — o link para baixar continua.
 */
export const RECONCILIATION_MAX_INFLATED_BYTES = 64 * 1024 * 1024;
const RECONCILIATION_DOWNLOAD_TIMEOUT_MS = 20_000;
const RECONCILIATION_SAMPLE_ROWS = 200;
/** Colunas do CSV que nunca saem para a tela. */
const RECONCILIATION_PRIVATE_COLUMNS = new Set(['cnpj']);

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/u;
const COMPETENCE = /^\d{4}-(0[1-9]|1[0-2])$/u;

function isUnavailable<T>(
  value: FinanceResult<T>,
): value is FinanceUnavailable {
  return (value as FinanceUnavailable).unavailable === true;
}

function errorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    return String(error.code).slice(0, 120);
  }
  return 'CHANNEL_FINANCE_READ_FAILED';
}

function errorDetail(error: unknown): string | null {
  return error instanceof Error ? error.message.slice(0, 300) : null;
}

/**
 * Valida a janela ANTES da rede: ISO, ordenada e dentro do teto do parceiro.
 * Devolve 400 com codigo proprio — a tela traduz em vez de mostrar o 400 cru.
 */
export function assertFinanceRange(
  range: { beginDate?: string; endDate?: string },
  maxDays: number,
): FinanceRange {
  const beginDate = range.beginDate?.trim() ?? '';
  const endDate = range.endDate?.trim() ?? '';
  if (!ISO_DAY.test(beginDate) || !ISO_DAY.test(endDate)) {
    throw new BadRequestException({
      code: 'CHANNEL_FINANCE_RANGE_INVALID',
      message: 'Informe beginDate e endDate como YYYY-MM-DD.',
    });
  }
  const begin = Date.parse(`${beginDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(begin) || !Number.isFinite(end) || end < begin) {
    throw new BadRequestException({
      code: 'CHANNEL_FINANCE_RANGE_INVALID',
      message: 'Periodo invalido: o fim vem antes do inicio.',
    });
  }
  const days = Math.round((end - begin) / 86_400_000) + 1;
  if (days > maxDays) {
    throw new BadRequestException({
      code: 'CHANNEL_FINANCE_RANGE_TOO_LONG',
      message: `O parceiro aceita no maximo ${maxDays} dias por consulta (pedido: ${days}).`,
      maxDays,
      days,
    });
  }
  return { beginDate, endDate };
}

/** `-7.18` (string ou numero) -> centavos com sinal; vazio/invalido = null. */
export function decimalToCents(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim().replace(',', '.');
  if (!text) return null;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : null;
}

/**
 * CSV de conciliacao do parceiro: `;` como separador, cabecalho na primeira
 * linha (32 colunas na sonda), sem aspas na pratica — mas aspas sao
 * respeitadas quando aparecem. Devolve linhas como objetos pelo cabecalho.
 */
export function parseReconciliationCsv(text: string): {
  columns: string[];
  rows: ReconciliationRow[];
} {
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) return { columns: [], rows: [] };
  const split = (line: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let quoted = false;
    for (let index = 0; index < line.length; index += 1) {
      const char = line[index];
      if (char === '"') {
        if (quoted && line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          quoted = !quoted;
        }
        continue;
      }
      if (char === ';' && !quoted) {
        cells.push(current);
        current = '';
        continue;
      }
      current += char;
    }
    cells.push(current);
    return cells.map((cell) => cell.trim());
  };
  const columns = split(lines[0]).map((column) =>
    column.replace(/^\uFEFF/u, '').toLowerCase(),
  );
  const rows = lines.slice(1).map((line) => {
    const cells = split(line);
    const row: ReconciliationRow = {};
    columns.forEach((column, index) => {
      row[column] = cells[index] ?? '';
    });
    return row;
  });
  return { columns, rows };
}

/** Resumo que a tela mostra: liquido conciliado (impacto SIM), por tipo, amostra. */
export function summarizeReconciliation(parsed: {
  columns: string[];
  rows: ReconciliationRow[];
}): ReconciliationSummary {
  let transferImpactRows = 0;
  let transferImpactCents = 0;
  const byType = new Map<string, { count: number; valueCents: number }>();
  const orders = new Set<string>();
  for (const row of parsed.rows) {
    const valueCents = decimalToCents(row.valor) ?? 0;
    const impact = (row.impacto_no_repasse ?? '').toUpperCase() === 'SIM';
    if (impact) {
      transferImpactRows += 1;
      transferImpactCents += valueCents;
    }
    const type = row.tipo_lancamento || row.fato_gerador || '(sem tipo)';
    const bucket = byType.get(type) ?? { count: 0, valueCents: 0 };
    bucket.count += 1;
    bucket.valueCents += valueCents;
    byType.set(type, bucket);
    const order = row.pedido_associado_ifood?.trim();
    if (order) orders.add(order);
  }
  const publicColumns = parsed.columns.filter(
    (column) => !RECONCILIATION_PRIVATE_COLUMNS.has(column),
  );
  return {
    rows: parsed.rows.length,
    transferImpactRows,
    transferImpactCents,
    byType: [...byType]
      .map(([type, bucket]) => ({ type, ...bucket }))
      .sort((a, b) => b.count - a.count),
    orders: orders.size,
    columns: publicColumns,
    sample: parsed.rows
      .slice(0, RECONCILIATION_SAMPLE_ROWS)
      .map((row) =>
        Object.fromEntries(
          publicColumns.map((column) => [column, row[column] ?? '']),
        ),
      ),
  };
}

/** Soma das entradas do `billingSummary` com um dado nome (null quando nao ha). */
function billingEntry(sale: IfoodSale, name: string): number | null {
  const entries = sale.billing.entries.filter((entry) => entry.name === name);
  if (entries.length === 0) return null;
  return entries.reduce((total, entry) => total + (entry.valueCents ?? 0), 0);
}

/**
 * Linha da exportacao CSV (nossa), uma por venda do parceiro.
 *
 * UMA convencao de sinal no arquivo inteiro: debito NEGATIVO, como o parceiro
 * publica. A nossa estimativa de comissao e guardada POSITIVA (custo) no
 * vinculo e, ate 22/08/2026, saia assim no CSV ao lado do `-7.18` do iFood —
 * duas colunas vizinhas com sinais opostos para o mesmo dinheiro, e a
 * divergencia (custo - custo) sem sinal de referencia. Aqui as duas colunas
 * nossas viram debito: `nossa_comissao_estimada` sai negativa e
 * `divergencia_comissao` e (parceiro - nossa) no mesmo sinal, entao valor
 * NEGATIVO = o parceiro cobrou MAIS do que estimamos. A primeira linha do
 * arquivo e um comentario com a convencao, para quem abre no Excel.
 */
export const SALES_CSV_SIGN_NOTE =
  '# convencao de sinal: debito negativo em todas as colunas de dinheiro (comissao_ifood, taxa_pagamento, nossa_comissao_estimada); divergencia_comissao = comissao_ifood - nossa_comissao_estimada (negativo = o iFood cobrou mais que a estimativa)';

export function salesReportToCsv(report: FinanceSalesReport): string {
  const header = [
    'pedido_ifood',
    'pedido_curto',
    'criado_em',
    'status',
    'canal',
    'entrega',
    'bruto_sacola',
    'taxa_entrega',
    'taxa_servico',
    'comissao_ifood',
    'taxa_pagamento',
    'subsidio_ifood',
    'saldo_venda',
    'nosso_pedido',
    'nossa_comissao_estimada',
    'nosso_liquido',
    'fonte_nossa',
    'divergencia_comissao',
  ];
  const money = (cents: number | null) =>
    cents === null ? '' : (cents / 100).toFixed(2);
  const cell = (value: string | null | undefined) => {
    let text = value ?? '';
    // Text from the partner must stay text when opened in a spreadsheet.
    // Monetary columns bypass this helper: negative debits remain numbers.
    let start = 0;
    while (
      start < text.length &&
      (text.charCodeAt(start) <= 0x1f || /\s/u.test(text[start]))
    ) {
      start += 1;
    }
    if (/^[=+\-@]/u.test(text.slice(start))) text = `'${text}`;
    return /[;"\r\n]/u.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [SALES_CSV_SIGN_NOTE, header.join(';')];
  for (const row of report.rows) {
    // Nossa estimativa e custo positivo no vinculo; no arquivo vira debito.
    const ourCommissionDebit =
      row.local?.commissionCents === null ||
      row.local?.commissionCents === undefined
        ? null
        : -row.local.commissionCents;
    // Divergencia no MESMO sinal das colunas ao lado: (comissao_ifood -
    // nossa), os dois como debito = (-P) - (-N) = N - P, que e exatamente o
    // `commissionDivergenceCents` do relatorio (nossa - parceiro, em custo).
    // Negativo = o iFood cobrou MAIS do que a estimativa.
    const divergenceDebit = row.local?.commissionDivergenceCents ?? null;
    lines.push(
      [
        cell(row.sale.id),
        cell(row.sale.shortId),
        cell(row.sale.createdAt),
        cell(row.sale.currentStatus),
        cell(row.sale.salesChannel),
        cell(row.sale.delivery.logisticProvider),
        money(row.sale.gross.bagCents),
        money(row.sale.gross.deliveryFeeCents),
        money(row.partner.serviceFeeCents),
        money(row.partner.commissionCents),
        money(row.partner.paymentFeeCents),
        money(row.partner.subsidyCents),
        money(row.partner.balanceCents),
        cell(row.local?.orderCode ?? row.local?.orderId ?? null),
        money(ourCommissionDebit),
        money(row.local?.netCents ?? null),
        cell(row.local?.financeSource ?? null),
        money(divergenceDebit),
      ].join(';'),
    );
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

@Injectable()
export class ChannelFinanceService {
  private readonly cache = new Map<
    string,
    { expiresAt: number; forcedAt: number; value: unknown }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: IntegrationConnectionsService,
    private readonly registry: AdapterRegistryService,
  ) {}

  async sales(
    user: JwtPayload,
    publicId: string,
    input: { beginDate?: string; endDate?: string; refresh?: boolean },
  ): Promise<FinanceResult<FinanceSalesReport>> {
    const range = assertFinanceRange(input, IFOOD_SALES_MAX_WINDOW_DAYS);
    return this.cached(
      user,
      publicId,
      `sales:${range.beginDate}:${range.endDate}`,
      input.refresh === true,
      async ({ adapter, context, connection }) => {
        if (typeof adapter.fetchSales !== 'function') {
          return unsupported();
        }
        const sales: IfoodSale[] = [];
        let announced: number | null = null;
        let read = 0;
        let truncated = false;
        for (let page = 1; page <= MAX_PAGES; page += 1) {
          const result = await adapter.fetchSales(context, { ...range, page });
          read += 1;
          sales.push(...result.sales);
          announced = result.pageCount ?? announced;
          const last =
            result.pageCount === null
              ? result.sales.length === 0
              : page >= result.pageCount;
          if (last) break;
          if (page === MAX_PAGES) truncated = true;
        }
        const rows = await this.attachLocalLinks(
          user.tenantId,
          connection.id,
          sales,
        );
        return {
          range,
          fetchedAt: new Date().toISOString(),
          pages: { read, announced, truncated },
          summary: summarizeSales(rows),
          rows,
        };
      },
    );
  }

  async events(
    user: JwtPayload,
    publicId: string,
    input: { beginDate?: string; endDate?: string; refresh?: boolean },
  ): Promise<FinanceResult<FinanceEventsReport>> {
    const range = assertFinanceRange(
      input,
      IFOOD_FINANCIAL_EVENTS_MAX_WINDOW_DAYS,
    );
    return this.cached(
      user,
      publicId,
      `events:${range.beginDate}:${range.endDate}`,
      input.refresh === true,
      async ({ adapter, context }) => {
        if (typeof adapter.fetchFinancialEvents !== 'function') {
          return unsupported();
        }
        const events: IfoodFinancialEvent[] = [];
        let read = 0;
        let truncated = false;
        for (let page = 1; page <= MAX_PAGES; page += 1) {
          const result = await adapter.fetchFinancialEvents(context, {
            ...range,
            page,
            size: EVENTS_PAGE_SIZE,
          });
          read += 1;
          events.push(...result.financialEvents);
          if (!result.hasNextPage) break;
          if (page === MAX_PAGES) truncated = true;
        }
        return {
          range,
          fetchedAt: new Date().toISOString(),
          pages: { read, truncated },
          summary: summarizeEvents(events),
          events,
        };
      },
    );
  }

  settlements(
    user: JwtPayload,
    publicId: string,
    input: { beginDate?: string; endDate?: string; refresh?: boolean },
  ) {
    return this.settlementLike(user, publicId, input, 'settlements');
  }

  anticipations(
    user: JwtPayload,
    publicId: string,
    input: { beginDate?: string; endDate?: string; refresh?: boolean },
  ) {
    return this.settlementLike(user, publicId, input, 'anticipations');
  }

  private settlementLike(
    user: JwtPayload,
    publicId: string,
    input: { beginDate?: string; endDate?: string; refresh?: boolean },
    kind: 'settlements' | 'anticipations',
  ): Promise<FinanceResult<FinanceSettlementsReport>> {
    // Liquidacoes nao tem teto documentado de janela; 93 dias (um trimestre)
    // e o que a tela oferece e protege a cota do parceiro.
    const range = assertFinanceRange(input, 93);
    return this.cached(
      user,
      publicId,
      `${kind}:${range.beginDate}:${range.endDate}`,
      input.refresh === true,
      async ({ adapter, context }) => {
        const fetcher =
          kind === 'settlements'
            ? adapter.fetchSettlements
            : adapter.fetchAnticipations;
        if (typeof fetcher !== 'function') return unsupported();
        const page = await fetcher.call(adapter, context, range);
        return {
          ...page,
          range,
          fetchedAt: new Date().toISOString(),
          // A separacao vale para os DOIS relatorios: o de liquidacao porque
          // um repasse antecipado pode aparecer ali, e o de antecipacao
          // porque e onde a taxa mora.
          split: splitSettlements(page.settlements ?? []),
        };
      },
    );
  }

  async reconciliation(
    user: JwtPayload,
    publicId: string,
    input: { competence?: string; refresh?: boolean },
  ): Promise<FinanceResult<FinanceReconciliationReport>> {
    const competence = input.competence?.trim() ?? '';
    if (!COMPETENCE.test(competence)) {
      throw new BadRequestException({
        code: 'CHANNEL_FINANCE_COMPETENCE_INVALID',
        message: 'Informe a competencia como YYYY-MM.',
      });
    }
    return this.cached(
      user,
      publicId,
      `reconciliation:${competence}`,
      input.refresh === true,
      async ({ adapter, context }) => {
        if (typeof adapter.fetchReconciliationFile !== 'function') {
          return unsupported();
        }
        const file = await adapter.fetchReconciliationFile(context, competence);
        const summary = await this.downloadSummary(file.downloadPath);
        return {
          competence,
          fetchedAt: new Date().toISOString(),
          file,
          ...summary,
        };
      },
    );
  }

  async requestOnDemand(
    user: JwtPayload,
    publicId: string,
    input: { beginDate?: string; endDate?: string },
  ): Promise<FinanceResult<FinanceOnDemandReport>> {
    const range = assertFinanceRange(
      input,
      IFOOD_FINANCIAL_EVENTS_MAX_WINDOW_DAYS,
    );
    const partner = await this.partner(user, publicId);
    if (
      !partner ||
      typeof partner.adapter.requestOnDemandReconciliation !== 'function'
    ) {
      return unsupported();
    }
    const branchId = user.branchId as string;
    let request: IfoodOnDemandReconciliation;
    try {
      request = await partner.adapter.requestOnDemandReconciliation(
        partner.context,
        range,
      );
    } catch (error) {
      if (errorCode(error) === 'IFOOD_RECONCILIATION_ON_DEMAND_EXISTING') {
        // 409 SEM requestId no corpo: o parceiro diz que ja existe pedido
        // igual em andamento mas nao devolve o ponteiro. A ultima linha
        // persistida do MESMO periodo e esse ponteiro — reaproveitar e o
        // caminho; sem linha, a verdade e "existe la e nao temos o id".
        const previous =
          await this.prisma.channelFinanceOnDemandRequest.findFirst({
            where: {
              tenantId: user.tenantId,
              connectionId: partner.connection.id,
              beginDate: range.beginDate,
              endDate: range.endDate,
            },
            orderBy: { createdAt: 'desc' },
          });
        if (!previous) return unavailableFrom(error);
        return {
          requestId: previous.requestId,
          status: previous.status,
          competence: previous.competence,
          downloadPath: previous.downloadPath,
          fetchedAt: new Date().toISOString(),
          summary: null,
          summaryReason: null,
        };
      }
      return unavailableFrom(error);
    }
    // Persistido ANTES de responder: o 202 do parceiro e a unica vez que o
    // requestId aparece, e a tela que fechar perde o arquivo sem esta linha.
    // O 409 com requestId cai na MESMA linha (chave connectionId+requestId).
    await this.prisma.channelFinanceOnDemandRequest.upsert({
      where: {
        connectionId_requestId: {
          connectionId: partner.connection.id,
          requestId: request.requestId,
        },
      },
      create: {
        tenantId: user.tenantId,
        branchId,
        connectionId: partner.connection.id,
        beginDate: range.beginDate,
        endDate: range.endDate,
        competence: request.competence,
        requestId: request.requestId,
        status: request.status ?? 'created',
        downloadPath: request.downloadPath,
        requestedById: user.sub,
      },
      update: {
        status: request.status ?? 'existing',
        competence: request.competence ?? undefined,
        downloadPath: request.downloadPath ?? undefined,
      },
    });
    return {
      ...request,
      fetchedAt: new Date().toISOString(),
      summary: null,
      summaryReason: null,
    };
  }

  /** Pedidos sob demanda PERSISTIDOS desta conexao, do mais novo ao mais velho. */
  async listOnDemand(
    user: JwtPayload,
    publicId: string,
  ): Promise<FinanceOnDemandList> {
    const partner = await this.partner(user, publicId);
    const items = partner
      ? await this.prisma.channelFinanceOnDemandRequest.findMany({
          where: {
            tenantId: user.tenantId,
            branchId: user.branchId as string,
            connectionId: partner.connection.id,
          },
          orderBy: { createdAt: 'desc' },
          take: ON_DEMAND_LIST_LIMIT,
        })
      : [];
    return {
      fetchedAt: new Date().toISOString(),
      items: items.map((row) => ({
        id: row.id,
        requestId: row.requestId,
        beginDate: row.beginDate,
        endDate: row.endDate,
        competence: row.competence,
        status: row.status,
        downloadPath: row.downloadPath,
        requestedById: row.requestedById,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
      })),
    };
  }

  async onDemandStatus(
    user: JwtPayload,
    publicId: string,
    requestId: string,
  ): Promise<FinanceResult<FinanceOnDemandReport>> {
    const id = requestId.trim();
    if (!id || id.length > 120 || !/^[A-Za-z0-9_-]+$/u.test(id)) {
      throw new BadRequestException({
        code: 'CHANNEL_FINANCE_REQUEST_ID_INVALID',
        message: 'requestId invalido.',
      });
    }
    const partner = await this.partner(user, publicId);
    if (
      !partner ||
      typeof partner.adapter.fetchOnDemandReconciliation !== 'function'
    ) {
      return unsupported();
    }
    try {
      const status = await partner.adapter.fetchOnDemandReconciliation(
        partner.context,
        id,
      );
      // A linha persistida acompanha o parceiro: status, competencia e o
      // downloadPath assim que existir (nunca apagado por uma leitura que
      // veio sem ele — o link assinado e o que a tela oferece depois).
      await this.prisma.channelFinanceOnDemandRequest.updateMany({
        where: {
          tenantId: user.tenantId,
          connectionId: partner.connection.id,
          requestId: id,
        },
        data: {
          status: status.status ?? undefined,
          competence: status.competence ?? undefined,
          downloadPath: status.downloadPath ?? undefined,
          lastCheckedAt: new Date(),
        },
      });
      const summary = status.downloadPath
        ? await this.downloadSummary(status.downloadPath)
        : { summary: null, summaryReason: null };
      return { ...status, fetchedAt: new Date().toISOString(), ...summary };
    } catch (error) {
      if (errorCode(error) === 'IFOOD_RECONCILIATION_ON_DEMAND_NOT_FOUND') {
        throw new NotFoundException({
          code: 'CHANNEL_FINANCE_REQUEST_NOT_FOUND',
          message: 'O parceiro nao encontrou este pedido de conciliacao.',
        });
      }
      return unavailableFrom(error);
    }
  }

  async exportSalesCsv(
    user: JwtPayload,
    publicId: string,
    input: { beginDate?: string; endDate?: string },
  ): Promise<{ filename: string; csv: string } | FinanceUnavailable> {
    const report = await this.sales(user, publicId, {
      ...input,
      refresh: false,
    });
    if (isUnavailable(report)) return report;
    return {
      filename: `ifood-vendas-${report.range.beginDate}-${report.range.endDate}.csv`,
      csv: salesReportToCsv(report),
    };
  }

  /**
   * Baixa e resume o CSV.gz do parceiro. O link e assinado (S3) e expira;
   * falha de download vira `summaryReason`, nunca derruba o ponteiro do
   * arquivo — o operador ainda pode baixar pelo link.
   */
  private async downloadSummary(downloadPath: string): Promise<{
    summary: ReconciliationSummary | null;
    summaryReason: string | null;
  }> {
    if (!/^https:\/\//u.test(downloadPath)) {
      return { summary: null, summaryReason: 'DOWNLOAD_URL_NOT_HTTPS' };
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(),
        RECONCILIATION_DOWNLOAD_TIMEOUT_MS,
      );
      let response: Response;
      try {
        response = await fetch(downloadPath, { signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
      if (!response.ok) {
        return {
          summary: null,
          summaryReason: `DOWNLOAD_HTTP_${response.status}`,
        };
      }
      const declared = Number(response.headers.get('content-length') ?? '0');
      if (declared > RECONCILIATION_MAX_BYTES) {
        return { summary: null, summaryReason: 'DOWNLOAD_TOO_LARGE' };
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.byteLength > RECONCILIATION_MAX_BYTES) {
        return { summary: null, summaryReason: 'DOWNLOAD_TOO_LARGE' };
      }
      let text: string;
      try {
        text = decodeReconciliationBuffer(buffer);
      } catch (error) {
        if (isInflateTooLarge(error)) {
          return { summary: null, summaryReason: 'FILE_TOO_LARGE' };
        }
        throw error;
      }
      const parsed = parseReconciliationCsv(text);
      if (parsed.columns.length === 0) {
        return { summary: null, summaryReason: 'FILE_EMPTY' };
      }
      return { summary: summarizeReconciliation(parsed), summaryReason: null };
    } catch (error) {
      return {
        summary: null,
        summaryReason:
          error instanceof Error && error.name === 'AbortError'
            ? 'DOWNLOAD_TIMEOUT'
            : 'DOWNLOAD_FAILED',
      };
    }
  }

  /**
   * Cruza as vendas do parceiro com os NOSSOS vinculos (externalId = id da
   * venda). Venda sem vinculo e legitima (pedido anterior a conexao, outro
   * sistema) e aparece como `local: null`, contada em `unmatched`.
   */
  private async attachLocalLinks(
    tenantId: string,
    connectionId: string,
    sales: IfoodSale[],
  ): Promise<FinanceSaleRow[]> {
    const ids = sales.map((sale) => sale.id);
    const links =
      ids.length === 0
        ? []
        : await this.prisma.channelOrderLink.findMany({
            where: { tenantId, connectionId, externalId: { in: ids } },
            select: {
              externalId: true,
              orderId: true,
              grossCents: true,
              commissionCents: true,
              paymentFeeCents: true,
              netCents: true,
              financeSource: true,
              order: { select: { code: true } },
            },
          });
    const byExternal = new Map(links.map((link) => [link.externalId, link]));
    return sales.map((sale) => {
      const link = byExternal.get(sale.id) ?? null;
      const partner = {
        commissionCents: billingEntry(sale, 'ORDER_COMMISSION'),
        paymentFeeCents: billingEntry(sale, 'PAYMENT_TRANSACTION_FEE'),
        serviceFeeCents: billingEntry(sale, 'SERVICE_FEE'),
        subsidyCents: billingEntry(sale, 'IFOOD_SUBSIDY'),
        deliveryFeeCents: billingEntry(sale, 'DELIVERY_FEE_IFOOD'),
        balanceCents: sale.billing.saleBalanceCents,
      };
      // O parceiro grava a comissao NEGATIVA (debito); a nossa e positiva
      // (custo). A divergencia compara custo com custo.
      const partnerCommissionCost =
        partner.commissionCents === null ? null : -partner.commissionCents;
      return {
        sale,
        partner,
        local: link
          ? {
              orderId: link.orderId,
              orderCode: link.order?.code ?? null,
              grossCents: link.grossCents,
              commissionCents: link.commissionCents,
              paymentFeeCents: link.paymentFeeCents,
              netCents: link.netCents,
              financeSource: link.financeSource,
              commissionDivergenceCents:
                link.commissionCents === null || partnerCommissionCost === null
                  ? null
                  : link.commissionCents - partnerCommissionCost,
            }
          : null,
      };
    });
  }

  private async cached<T>(
    user: JwtPayload,
    publicId: string,
    key: string,
    refresh: boolean,
    read: (partner: {
      adapter: FinancialCapable;
      context: AdapterContext;
      connection: { id: string };
    }) => Promise<FinanceResult<T>>,
  ): Promise<FinanceResult<T>> {
    const partner = await this.partner(user, publicId);
    if (!partner) return unsupported();
    const cacheKey = `${user.tenantId}:${partner.connection.id}:${key}`;
    const cached = this.cache.get(cacheKey);
    const now = Date.now();
    const forced =
      refresh && (!cached || now - cached.forcedAt >= REFRESH_MIN_INTERVAL_MS);
    if (!forced && cached && cached.expiresAt > now) {
      return cached.value as FinanceResult<T>;
    }
    let value: FinanceResult<T>;
    try {
      value = await read(partner);
    } catch (error) {
      value = unavailableFrom(error);
    }
    const fetchedAt = Date.now();
    this.cache.set(cacheKey, {
      forcedAt: forced ? fetchedAt : (cached?.forcedAt ?? 0),
      expiresAt:
        fetchedAt + (isUnavailable(value) ? FAILURE_TTL_MS : CACHE_TTL_MS),
      value,
    });
    return value;
  }

  private async partner(user: JwtPayload, publicId: string) {
    if (!user.branchId) {
      throw new BadRequestException('Usuario sem filial ativa.');
    }
    const connection = await this.connections.findScoped(
      user.tenantId,
      user.branchId,
      publicId,
    );
    try {
      const adapter = this.registry.get(
        connection.provider,
        connection.adapterVersion,
      ) as unknown as FinancialCapable;
      return {
        adapter,
        context: this.connections.context(connection),
        connection,
      };
    } catch {
      return null;
    }
  }
}

function unsupported(): FinanceUnavailable {
  return { unavailable: true, reason: 'ADAPTER_UNSUPPORTED', detail: null };
}

function unavailableFrom(error: unknown): FinanceUnavailable {
  // Erros de validacao (400) sobem como 400; o resto degrada com motivo.
  if (error instanceof BadRequestException) throw error;
  return {
    unavailable: true,
    reason: errorCode(error),
    detail: errorDetail(error),
  };
}

/**
 * gzip (magic 1f 8b) ou texto puro — o S3 do parceiro serve os dois.
 *
 * `maxOutputLength` e o teto do INFLADO: sem ele, 20 MB de gzip podem virar
 * gigabytes na memoria da API. Estourar lanca `ERR_BUFFER_TOO_LARGE`, que
 * `downloadSummary` traduz em `FILE_TOO_LARGE`.
 */
export function decodeReconciliationBuffer(buffer: Buffer): string {
  const gzip = buffer.length > 2 && buffer[0] === 0x1f && buffer[1] === 0x8b;
  const bytes = gzip
    ? gunzipSync(buffer, { maxOutputLength: RECONCILIATION_MAX_INFLATED_BYTES })
    : buffer;
  return bytes.toString('utf8');
}

/** zlib estourou `maxOutputLength` (codigo `ERR_BUFFER_TOO_LARGE`). */
export function isInflateTooLarge(error: unknown): boolean {
  return (
    !!error &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ERR_BUFFER_TOO_LARGE'
  );
}

function summarizeSales(rows: FinanceSaleRow[]): FinanceSalesReport['summary'] {
  const summary = {
    count: rows.length,
    concluded: 0,
    cancelled: 0,
    grossBagCents: 0,
    commissionCents: 0,
    paymentFeeCents: 0,
    serviceFeeCents: 0,
    subsidyCents: 0,
    deliveryFeeCents: 0,
    balanceCents: 0,
    unmatched: 0,
  };
  for (const row of rows) {
    const status = row.sale.currentStatus ?? '';
    if (status === 'CONCLUDED') summary.concluded += 1;
    if (status === 'CANCELLED') summary.cancelled += 1;
    summary.grossBagCents += row.sale.gross.bagCents ?? 0;
    summary.commissionCents += row.partner.commissionCents ?? 0;
    summary.paymentFeeCents += row.partner.paymentFeeCents ?? 0;
    summary.serviceFeeCents += row.partner.serviceFeeCents ?? 0;
    summary.subsidyCents += row.partner.subsidyCents ?? 0;
    summary.deliveryFeeCents += row.partner.deliveryFeeCents ?? 0;
    summary.balanceCents += row.partner.balanceCents ?? 0;
    if (!row.local) summary.unmatched += 1;
  }
  return summary;
}

function summarizeEvents(
  events: IfoodFinancialEvent[],
): FinanceEventsReport['summary'] {
  const byName = new Map<
    string,
    { count: number; valueCents: number; transferImpact: boolean }
  >();
  let transferImpactCents = 0;
  const dates = new Set<string>();
  for (const event of events) {
    const cents = decimalToCents(event.amount.value) ?? 0;
    const impact = event.hasTransferImpact === true;
    if (impact) transferImpactCents += cents;
    const name = event.name ?? '(sem nome)';
    const bucket = byName.get(name) ?? {
      count: 0,
      valueCents: 0,
      transferImpact: impact,
    };
    bucket.count += 1;
    bucket.valueCents += cents;
    bucket.transferImpact = bucket.transferImpact || impact;
    byName.set(name, bucket);
    if (event.settlement.expectedDate) dates.add(event.settlement.expectedDate);
  }
  return {
    count: events.length,
    transferImpactCents,
    byName: [...byName]
      .map(([name, bucket]) => ({ name, ...bucket }))
      .sort((a, b) => b.count - a.count),
    expectedSettlementDates: [...dates].sort(),
  };
}
