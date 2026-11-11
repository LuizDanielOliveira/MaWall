import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  descendingDateIdWhere,
  OpaqueCursorCodec,
  type CursorPage,
} from '../common/pagination/cursor-page';
import { PrismaService } from '../database/prisma.service';
import {
  parseRunKey,
  RUN_HEAD_SELECT,
  RUN_STOP_SELECT,
  toRunStopInput,
} from './delivery-run-collect';
import {
  buildRunReceiptProjection,
  receiptUserIdsOf,
  receiptV1FieldsOf,
  runHistoryItemOf,
  toCourierView,
  type CourierRunReceiptView,
  type RunHistoryItem,
  type RunReceiptHead,
  type RunReceiptProjection,
  type RunReceiptStop,
  type RunReceiptV1Fields,
} from './delivery-run-receipt-projection';
import type { DeliveryConfig } from './delivery-zones';
import type { RunHistoryQueryDto, RunHistoryState } from './delivery.dto';
import { courierRangeBoundary, DeliveryService } from './delivery.service';

/**
 * O RECIBO DA CORRIDA, A UNICA LEITURA (Entregas V3 6.2).
 *
 * Doca (`GET /delivery/runs/:id/receipt`, `delivery.view`), caixa
 * (`GET /delivery/finance/runs/:id/receipt`, `cash_register.view`) e, no 6.6,
 * o portal leem o recibo por AQUI, e so por aqui: a cabeca da corrida, as
 * revisoes na ordem, as paradas e um lote so de nomes, entregues a projecao
 * pura (`buildRunReceiptProjection`). As duas rotas da equipe devolvem o MESMO
 * objeto; a do entregador, a reducao dele (`toCourierView`).
 *
 * O HISTORICO (`list`) e o mesmo recibo em uma linha por corrida, com uma
 * quantidade FIXA de comandos SQL — cinco — qualquer que seja o tamanho da
 * loja ou o filtro (P30): a filial (fuso e selo das pendentes), a pagina e,
 * pela relacao em lote, o entregador, as paradas (so o id) e as revisoes.
 */

/** Quem le. O entregador so le a propria corrida: outra e o mesmo 404. */
export type ReceiptScope =
  { kind: 'STAFF' } | { kind: 'COURIER'; courierId: string };

export const STAFF_RECEIPT_SCOPE = Object.freeze({ kind: 'STAFF' as const });

/** O recibo da equipe: a projecao v2 mais os campos v1 (P1, por uma versao). */
export type StaffRunReceipt = RunReceiptProjection & RunReceiptV1Fields;

export type RunHistoryPage = CursorPage<RunHistoryItem> & {
  /** Recolhidas e nao fechadas, de qualquer dia (o selo da tela). */
  pendingCount: number;
};

export const RUN_HISTORY_DEFAULT_LIMIT = 30;

/** O historico do entregador (6.6, P8): 30 dias, 20 por pagina. */
export const COURIER_RUN_HISTORY_DAYS = 30;
export const COURIER_RUN_HISTORY_LIMIT = 20;

/**
 * A linha do historico NO PORTAL: a da equipe sem o entregador (e ele mesmo)
 * e sem id de recibo. Os numeros sao os da mesma linha (`runHistoryItemOf`).
 */
export type CourierRunHistoryItem = Omit<
  RunHistoryItem,
  'courier' | 'revisionCount' | 'latestReceiptId' | 'legacy'
>;

export type CourierRunHistoryPage = CursorPage<CourierRunHistoryItem> & {
  pendingCount: number;
};

/**
 * A busca pelo codigo da corrida ou do recibo e por SUFIXO de id — sem
 * indice. Ela fica presa ao periodo pedido e, sem periodo, aos ultimos 31
 * dias; a busca pelo codigo da PARADA usa o indice e nao tem esse limite.
 */
const CODE_SEARCH_DEFAULT_WINDOW_MS = 31 * 24 * 60 * 60 * 1_000;

const RECEIPT_REVISION_READ_SELECT = {
  id: true,
  seq: true,
  kind: true,
  supersedesId: true,
  commandId: true,
  actorId: true,
  createdAt: true,
  settlement: true,
  settlementPendingReason: true,
  expectedCashCents: true,
  countKind: true,
  countedCashCents: true,
  differenceCents: true,
  countReason: true,
  cashSalesCents: true,
  changeFundCents: true,
  prepaidCents: true,
  electronicCents: true,
  notReceivedCents: true,
  cashRegisterIds: true,
  body: true,
} satisfies Prisma.DeliveryRunReceiptRevisionSelect;

/** A parada do recibo: o resumo, mais o que a remuneracao mede. Sem PII. */
const RECEIPT_STOP_SELECT = {
  ...RUN_STOP_SELECT,
  totalTravelMeters: true,
  plannedLegMeters: true,
  deliveryFeeCents: true,
  quotedFeeCents: true,
} satisfies Prisma.DeliveryOrderSelect;

/** O entregador: nome e a regua de pagamento (so o calculo a le). */
const RECEIPT_COURIER_SELECT = {
  id: true,
  name: true,
  payModel: true,
  payFixedCents: true,
  payPerKmCents: true,
  payPercentBps: true,
  payZoneCents: true,
} satisfies Prisma.CourierSelect;

@Injectable()
export class DeliveryRunReceiptService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly delivery: DeliveryService,
    /*
     * O cursor assinado do historico. `@Optional()` pelo contrato de sempre
     * (specs constroem por posicao); sem ele o recibo funciona e o historico
     * responde 503 legivel. Em producao o `DeliveryModule` o injeta, e
     * `grafo-de-injecao.spec.ts` confere.
     */
    @Optional() private readonly cursors?: OpaqueCursorCodec,
  ) {}

  /**
   * O RECIBO. 404 para a chave legada (um grupo legado nunca foi recolhido) e
   * para a corrida nem recolhida nem fechada; 200 para recolhida, pendente,
   * fechada pelo caminho unitario e recolhida antes da tabela (adaptador P2).
   */
  receipt(
    tenantId: string,
    branchId: string,
    runKey: string,
    scope: { kind: 'STAFF' },
  ): Promise<StaffRunReceipt>;
  receipt(
    tenantId: string,
    branchId: string,
    runKey: string,
    scope: { kind: 'COURIER'; courierId: string },
  ): Promise<CourierRunReceiptView>;
  async receipt(
    tenantId: string,
    branchId: string,
    runKey: string,
    scope: ReceiptScope,
  ): Promise<StaffRunReceipt | CourierRunReceiptView> {
    const { projection, head } = await this.project(
      tenantId,
      branchId,
      runKey,
      scope,
      false,
    );
    // 6. A reducao do entregador, ou o recibo da equipe com os campos v1.
    if (scope.kind === 'COURIER') return toCourierView(projection);
    return {
      ...projection,
      ...receiptV1FieldsOf(head, projection.current.receiptId),
    };
  }

  /**
   * O RECIBO VISTO PELO ENTREGADOR (Entregas V3 6.6, FIN06) — a MESMA projecao
   * da doca e do caixa, reduzida por `toCourierView` (sem operador, sem texto
   * do motivo, sem referencias do razao). Duas diferencas da leitura da
   * equipe, e so elas:
   *
   *   - A CORRIDA DE OUTRO ENTREGADOR E O MESMO 404 da inexistente (o
   *     `courierId` do token entra no `where`).
   *   - ANTES DO RECOLHIMENTO, a parte pre-recolhimento da mesma projecao (o
   *     resumo ao vivo, `buildCollectSummary`): e o que ele apresenta a loja
   *     na volta. Nenhum numero e calculado fora da projecao. Corrida FECHADA
   *     sem recibo registrado continua 404 — o resumo ao vivo de uma corrida
   *     fechada nao e recibo de nada.
   *
   * Chave legada ou fora do formato: o mesmo 404 (o portal nao distingue).
   */
  async courierReceipt(
    tenantId: string,
    branchId: string,
    courierId: string,
    runKey: string,
  ): Promise<CourierRunReceiptView> {
    if (parseRunKey(runKey)?.kind !== 'PERSISTED') {
      throw new NotFoundException('Corrida não encontrada');
    }
    const { projection } = await this.project(
      tenantId,
      branchId,
      runKey,
      { kind: 'COURIER', courierId },
      true,
    );
    return toCourierView(projection);
  }

  /**
   * AS CORRIDAS DO PROPRIO ENTREGADOR (Entregas V3 6.6, P8): as recolhidas ou
   * fechadas dos ultimos 30 dias, pela MESMA leitura do historico da equipe
   * (a linha de `runHistoryItemOf`), com o entregador do token e a janela
   * fixos — o cursor assinado prende os dois. A linha sai sem o entregador
   * (e ele mesmo) e sem id de recibo.
   */
  async courierRuns(
    tenantId: string,
    branchId: string,
    courierId: string,
    cursor: string | undefined,
    now: Date = new Date(),
  ): Promise<CourierRunHistoryPage> {
    const page = await this.list(
      tenantId,
      branchId,
      {
        courierId,
        cursor,
        limit: COURIER_RUN_HISTORY_LIMIT,
        sinceDays: COURIER_RUN_HISTORY_DAYS,
      },
      now,
    );
    return {
      ...page,
      items: page.items.map((item) => ({
        runId: item.runId,
        code: item.code,
        dispatchedAt: item.dispatchedAt,
        returnedAt: item.returnedAt,
        collectedAt: item.collectedAt,
        closedAt: item.closedAt,
        stopCount: item.stopCount,
        financialState: item.financialState,
        pendingReason: item.pendingReason,
        expectedCashCents: item.expectedCashCents,
        countedCashCents: item.countedCashCents,
        differenceCents: item.differenceCents,
      })),
    };
  }

  /**
   * A LEITURA UNICA do recibo: cabeca, revisoes, paradas, filial e nomes, e a
   * projecao pura. `live` (so o do entregador) aceita a corrida ainda nao
   * recolhida — o resumo ao vivo da mesma projecao.
   */
  private async project(
    tenantId: string,
    branchId: string,
    runKey: string,
    scope: ReceiptScope,
    live: boolean,
  ): Promise<{ projection: RunReceiptProjection; head: RunReceiptHead }> {
    const parsed = parseRunKey(runKey);
    if (!parsed) throw new BadRequestException('Chave de corrida inválida.');
    if (parsed.kind === 'LEGACY') {
      // Um grupo legado, por definicao, nunca foi recolhido: o recolhimento o
      // materializa e a chave passa a ser o id persistido.
      throw new NotFoundException('Esta corrida ainda não foi recolhida');
    }
    // 1. A cabeca, com o entregador. No escopo do entregador, a corrida de
    // outro nao existe (o mesmo 404 de corrida inexistente).
    const run = await this.prisma.deliveryRun.findFirst({
      where: {
        id: parsed.runId,
        tenantId,
        branchId,
        ...(scope.kind === 'COURIER' ? { courierId: scope.courierId } : {}),
      },
      select: {
        ...RUN_HEAD_SELECT,
        courier: { select: RECEIPT_COURIER_SELECT },
      },
    });
    if (!run) throw new NotFoundException('Corrida não encontrada');
    if (!live && !run.collectedAt && !run.closedAt) {
      throw new NotFoundException('Esta corrida ainda não foi recolhida');
    }
    // 2 e 3. As revisoes, na ordem, e as paradas (com a regua da filial).
    const [revisionRows, stopRows, branch] = await Promise.all([
      this.prisma.deliveryRunReceiptRevision.findMany({
        where: { tenantId, branchId, runId: run.id },
        orderBy: { seq: 'asc' },
        select: RECEIPT_REVISION_READ_SELECT,
      }),
      this.prisma.deliveryOrder.findMany({
        where: { tenantId, branchId, runId: run.id },
        select: RECEIPT_STOP_SELECT,
        orderBy: [{ routeSeq: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.branch.findFirst({
        where: { tenantId, id: branchId },
        select: { deliveryConfig: true, locale: true, currency: true },
      }),
    ]);
    const head: RunReceiptHead = {
      ...run,
      courier: { id: run.courier.id, name: run.courier.name },
    };
    // 4. Os tickets do resumo e — so para a equipe — os nomes, num lote.
    const userIds =
      scope.kind === 'STAFF' ? receiptUserIdsOf(head, revisionRows) : [];
    const [tickets, users] = await Promise.all([
      this.delivery.runTicketsByOrder(
        tenantId,
        branchId,
        stopRows.map((stop) => stop.orderId).filter((id): id is string => !!id),
      ),
      userIds.length > 0
        ? this.prisma.user.findMany({
            where: { tenantId, id: { in: userIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
    ]);
    const stops: RunReceiptStop[] = stopRows.map((row) => ({
      ...toRunStopInput(row, row.orderId ? tickets.get(row.orderId) : null),
      code: row.code,
      totalTravelMeters: row.totalTravelMeters,
      distanceMeters: row.distanceMeters,
      plannedLegMeters: row.plannedLegMeters,
      deliveryFeeCents: row.deliveryFeeCents,
      quotedFeeCents: row.quotedFeeCents,
    }));
    // 5. A projecao pura.
    const projection = buildRunReceiptProjection({
      head,
      stops,
      revisionRows,
      names: new Map(users.map((user) => [user.id, user.name])),
      pay: {
        config: {
          payModel: run.courier.payModel,
          payFixedCents: run.courier.payFixedCents,
          payPerKmCents: run.courier.payPerKmCents,
          payPercentBps: run.courier.payPercentBps,
          payZoneCents: run.courier.payZoneCents,
        },
        deliveryConfig: (branch?.deliveryConfig ??
          null) as DeliveryConfig | null,
        regionalization: branch
          ? { locale: branch.locale, currency: branch.currency }
          : undefined,
      },
    });
    if (
      projection.current.source === 'LIVE' &&
      (!live || run.collectedAt || run.closedAt)
    ) {
      // Fechada sem recolhimento e sem revisao (antes da tabela), ou um recibo
      // ilegivel: nao ha recibo registrado, e o resumo ao vivo de uma corrida
      // fechada nao e recibo de nada.
      throw new NotFoundException('Esta corrida não tem recibo registrado');
    }
    return { projection, head };
  }

  /**
   * O HISTORICO DE CORRIDAS. Keyset em `(dispatchedAt desc, id desc)` — a
   * saida nunca muda, entao as paginas sao estaveis (P11) —, com `asOf` no
   * cursor para a corrida que sai durante a leitura nao empurrar a pagina. O
   * cursor e assinado com o escopo E os filtros: nao se reaproveita com outro
   * filtro, outra filial ou outro tenant.
   */
  async list(
    tenantId: string,
    branchId: string,
    query: RunHistoryQueryDto & {
      cashRegisterId?: string;
      /** Janela movel do entregador (6.6), medida do `asOf` do cursor. */
      sinceDays?: number;
    },
    now: Date = new Date(),
  ): Promise<RunHistoryPage> {
    const cursors = this.cursorCodec();
    const filters = {
      state: query.state ?? 'ALL',
      courierId: query.courierId ?? null,
      from: query.from ?? null,
      to: query.to ?? null,
      q: normalizeRunSearch(query.q),
      cashRegisterId: query.cashRegisterId ?? null,
      sinceDays: query.sinceDays ?? null,
    };
    const request = cursors.prepare(
      { cursor: query.cursor, limit: query.limit ?? RUN_HISTORY_DEFAULT_LIMIT },
      { tenantId, branchId, resource: 'delivery-runs', filters },
      now,
    );
    const scoped: Prisma.DeliveryRunWhereInput[] = [];
    if (filters.courierId) scoped.push({ courierId: filters.courierId });
    if (filters.cashRegisterId) {
      scoped.push({
        receiptRevisions: {
          some: {
            tenantId,
            branchId,
            cashRegisterIds: { has: filters.cashRegisterId },
          },
        },
      });
    }
    /*
     * 1. A FILIAL, NUM COMANDO SO: o fuso (para "de/ate") e o selo das
     * pendentes — recolhidas e nao fechadas, de qualquer dia, com os mesmos
     * filtros de entregador e caixa. Sempre lida, filtro ou nao: a quantidade
     * de comandos do historico nao muda com o pedido nem com a loja.
     */
    const branch = await this.prisma.branch.findFirst({
      where: { tenantId, id: branchId },
      select: {
        timezone: true,
        _count: {
          select: {
            deliveryRuns: {
              where: {
                tenantId,
                branchId,
                collectedAt: { not: null },
                closedAt: null,
                AND: scoped,
              },
            },
          },
        },
      },
    });
    if (!branch) throw new NotFoundException('Filial não encontrada');
    const window = localWindow(branch.timezone, filters.from, filters.to);

    const conditions: Prisma.DeliveryRunWhereInput[] = [
      stateWhere(filters.state),
      descendingDateIdWhere('dispatchedAt', request),
      ...scoped,
    ];
    if (window.from) conditions.push({ dispatchedAt: { gte: window.from } });
    // A janela do portal conta do `asOf` do cursor, e nao do relogio de cada
    // pagina: a pagina 2 ve a mesma janela da 1.
    if (filters.sinceDays !== null) {
      conditions.push({
        dispatchedAt: {
          gte: new Date(
            request.asOf.getTime() - filters.sinceDays * 24 * 60 * 60 * 1_000,
          ),
        },
      });
    }
    if (window.to) conditions.push({ dispatchedAt: { lte: window.to } });
    if (filters.q) {
      conditions.push(
        searchWhere(
          tenantId,
          branchId,
          filters.q,
          window.from ??
            new Date(request.asOf.getTime() - CODE_SEARCH_DEFAULT_WINDOW_MS),
        ),
      );
    }

    /*
     * 2. A PAGINA, e pela relacao, em lote (um comando cada, pelo indice
     * `runId`): o entregador, as paradas (so o id — a contagem) e as revisoes.
     * NAO `_count.stops`: o Prisma o monta como agregado de TODAS as paradas da
     * filial juntado a pagina, que cresce com a loja (medido no P30: 115 ms
     * com 10.000 corridas, e 70 s sem estatistica, com o agregado refeito por
     * linha).
     */
    const rows = await this.prisma.deliveryRun.findMany({
      where: { tenantId, branchId, AND: conditions },
      orderBy: [{ dispatchedAt: 'desc' }, { id: 'desc' }],
      take: request.limit + 1,
      select: {
        id: true,
        dispatchedAt: true,
        returnedAt: true,
        collectedAt: true,
        closedAt: true,
        settlementPendingReason: true,
        collectionSummary: true,
        courier: { select: { id: true, name: true } },
        stops: { where: { tenantId, branchId }, select: { id: true } },
        receiptRevisions: {
          where: { tenantId, branchId },
          orderBy: { seq: 'asc' },
          select: RECEIPT_REVISION_READ_SELECT,
        },
      },
    });
    const page = cursors.page(rows, request, (row) => ({
      createdAt: row.dispatchedAt,
      id: row.id,
    }));
    return {
      ...page,
      items: page.items.map((row) =>
        runHistoryItemOf({
          run: row,
          revisionRows: row.receiptRevisions,
          stopCount: row.stops.length,
        }),
      ),
      pendingCount: branch._count.deliveryRuns,
    };
  }

  private cursorCodec(): OpaqueCursorCodec {
    if (!this.cursors) {
      throw new ServiceUnavailableException({
        code: 'CURSOR_PAGINATION_UNAVAILABLE',
        message: 'Paginacao por cursor indisponivel.',
      });
    }
    return this.cursors;
  }
}

/** "De" e "ate" em dias LOCAIS da filial, pela regra do relatorio. */
function localWindow(
  timeZone: string,
  from: string | null,
  to: string | null,
): { from: Date | null; to: Date | null } {
  const window = {
    from: from ? courierRangeBoundary(from, 'start', timeZone) : null,
    to: to ? courierRangeBoundary(to, 'end', timeZone) : null,
  };
  if (window.from && window.to && window.from > window.to) {
    throw new BadRequestException('Período inválido');
  }
  return window;
}

function stateWhere(state: RunHistoryState): Prisma.DeliveryRunWhereInput {
  switch (state) {
    case 'PENDING':
      return { collectedAt: { not: null }, closedAt: null };
    case 'CLOSED':
      return { closedAt: { not: null } };
    case 'ALL':
      return {
        OR: [{ collectedAt: { not: null } }, { closedAt: { not: null } }],
      };
  }
}

/** Espacos somem, `#` e hifen ficam: `# d-1042 ` vira `#d-1042`. */
export function normalizeRunSearch(raw: string | undefined): string | null {
  const value = raw?.replace(/\s+/g, '') ?? '';
  return value.length > 0 ? value : null;
}

/**
 * O que a busca aceita: o codigo EXATO da parada (pelo indice
 * `DeliveryOrder(tenantId, branchId, code)`, com e sem `#`, como digitado e em
 * maiusculas) ou, com seis caracteres, o codigo da corrida ou de um recibo
 * dela (sufixo do id, preso ao periodo).
 */
function searchWhere(
  tenantId: string,
  branchId: string,
  search: string,
  codeWindowStart: Date,
): Prisma.DeliveryRunWhereInput {
  const typed = [search, search.toUpperCase()];
  const stopCodes = [
    ...new Set(
      typed.flatMap((value) =>
        value.startsWith('#') ? [value] : [value, `#${value}`],
      ),
    ),
  ];
  const alternatives: Prisma.DeliveryRunWhereInput[] = [
    { stops: { some: { tenantId, branchId, code: { in: stopCodes } } } },
  ];
  const compact = search.replace(/[^A-Za-z0-9]/g, '');
  if (compact.length === 6) {
    const suffix = { endsWith: compact, mode: 'insensitive' as const };
    alternatives.push({
      AND: [
        { dispatchedAt: { gte: codeWindowStart } },
        {
          OR: [
            { id: suffix },
            { collectionReceiptId: suffix },
            {
              receiptRevisions: {
                some: { tenantId, branchId, id: suffix },
              },
            },
          ],
        },
      ],
    });
  }
  return { OR: alternatives };
}
