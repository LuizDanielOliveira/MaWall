import { Injectable, Logger } from '@nestjs/common';
import {
  AlertSeverity,
  AlertStatus,
  KitchenTicketStatus,
  OrderStatus,
  Prisma,
  type OperationalAlert as OperationalAlertRecord,
} from '@prisma/client';
import {
  BackgroundJobLeaseLostError,
  type BackgroundJobLeaseExecutionContext,
} from '../background-jobs/background-job-lease.service';
import { PrismaService } from '../database/prisma.service';
import { safeErrorDescriptor } from '../observability/safe-log';
import {
  ORDER_READY_OVERDUE,
  READY_OVERDUE_FINISHED_ORDER_STATUSES,
  moduleOfType,
  readyOverdueVerdict,
  type ReadyOverdueVerdict,
} from '../operational-alerts/alert.constants';
import {
  OperationalAlertsService,
  type AlertInput,
} from '../operational-alerts/operational-alerts.service';
import {
  READY_OVERDUE_ACTIVE_STATUSES,
  READY_OVERDUE_ENTITY,
  READY_OVERDUE_TITLE,
  readyOverdueMessage,
  readyOverdueSeverity,
} from '../operational-alerts/ready-overdue-alert';
import { PARTNER_CLOSED_EXTERNAL_STATUSES } from '../orders/order-queue-view';
import { readyClockConfigOf, type ReadyClockConfig } from './ready-clock';

/**
 * O VIGIA DO PRONTO VENCIDO (pronto pelo tempo, 15/11/2026, S6).
 *
 * A cada tique (job `kitchen.ready-overdue.scan`, lane critica, 30 s) acha o
 * pedido cujo prazo da loja (`KitchenTicket.readyDeadlineAt`, congelado quando
 * a comanda nasceu) passou, mais a folga que a filial escolheu em
 * Configuracoes ("Avisar o gerente"), sem ninguem confirmar o pronto, e AVISA
 * na Central (`ORDER_READY_OVERDUE`). Fecha o aviso quando o pedido deixa de
 * estar vencido. Com a Tela de Tudo fechada, e ele quem avisa do pedido
 * parado.
 *
 * A TRAVA QUE NAO SE NEGOCIA: o vigia so avisa. Ele NUNCA escreve `Order`,
 * `KitchenTicket` nem `OrderItem` (o relogio nunca grava pronto, e virar
 * pronto sozinho chamaria o cliente e o entregador sem a comida). O unico
 * efeito e na linha do aviso. Tres provas travam isso: o proxy do spec
 * unitario (lanca em qualquer escrita fora de `operationalAlert`), a foto do
 * banco no spec com banco e a catraca de escritores.
 *
 * COMO UM TIQUE ANDA:
 *  1. duas leituras GLOBAIS em SQL cru (excecao declarada, como as varreduras
 *     de canal): a eleicao das comandas vivas vencidas e os avisos abertos de
 *     qualquer filial. So chaves e prazos;
 *  2. por filial, na uniao das duas listas, transacoes CURTAS (no maximo
 *     `READY_OVERDUE_TX_BATCH` pedidos cada), com `lock_timeout` de 500 ms e a
 *     lease conferida (`assertOwnedWithin`) antes de qualquer efeito;
 *  3. cada pedido e travado em `FOR SHARE SKIP LOCKED`. Pulou = o confirmar
 *     (ou o KDS) esta gravando o pedido agora, e o nucleo do pronto fecha o
 *     aviso na mesma transacao dele; o vigia nao cria nem fecha nada ali.
 *     Nao pulou = RELE o pedido e as comandas vivas e julga pela regra unica
 *     (`readyOverdueVerdict`): so entao abre, atualiza ou fecha;
 *  4. depois do commit, publica (Central e push) so o que mudou.
 *
 * NUNCA FECHA POR AUSENCIA. Um aviso so fecha quando o pedido DELE foi relido
 * e deixou de estar vencido. Com o teto da eleicao atingido, "nao apareceu na
 * lista" nao prova nada; o que ficou de fora entra no tique seguinte.
 *
 * O TETO NAO PRENDE O VIGIA (R1-1). Pedido abandonado (vencido e nunca
 * confirmado nem fechado) nao sai sozinho, e 500 deles nao podem tomar as duas
 * leituras para sempre:
 *  - a eleicao so traz quem PRECISA de aviso novo: o pedido que ja tem aviso
 *    na Central e relido pela lista dos avisos abertos, e o aviso ignorado no
 *    MESMO prazo nao volta (H3b-6). O pedido novo vencido entra no tique
 *    seguinte;
 *  - os avisos abertos de pedido encerrado (cancelado, pronto, entregue, que
 *    sumiu, parceiro fechado, filial que desligou o aviso) vem NA FRENTE: o do
 *    pedido cancelado fecha no tique seguinte;
 *  - as duas leituras andam por CURSOR (chave da ordem, na memoria do
 *    processo): pagina cheia, o tique seguinte continua de onde parou; pagina
 *    curta, recomeca do inicio. Processo novo comeca do inicio.
 */

/** Teto da eleicao e da leitura dos avisos abertos, por tique. */
export const READY_OVERDUE_SCAN_LIMIT = 500;

/**
 * Quantos avisos ignorados de um pedido a criacao confere (o mais recente
 * primeiro). Cada um so nasce de um toque de gente no "Ignorar".
 */
const READY_OVERDUE_DISMISSED_LOOKBACK = 20;

/**
 * O prazo como o vigia o grava em `metadata.deadlineAt` (`toISOString`), para
 * a eleicao comparar em SQL com a coluna `timestamp(3)` (que guarda UTC).
 */
const ISO_UTC_FORMAT = 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"';

/**
 * Pedidos por transacao curta. Cada pedido fica em `FOR SHARE` ate o commit, e
 * o KDS que marca pronto nele espera: a transacao precisa ser curta.
 */
export const READY_OVERDUE_TX_BATCH = 20;

/** Orcamento de um tique: o intervalo padrao e 30 s. */
export const READY_OVERDUE_SCAN_BUDGET_MS = 20_000;

/** O `@default` de `criticalOrderThresholdMinutes` no schema. */
const CRITICAL_ORDER_THRESHOLD_DEFAULT = 35;

/** O fuso de quem nao tem filial legivel (o `@default` de `Branch.timezone`). */
const FALLBACK_TIMEZONE = 'America/Sao_Paulo';

const LIVE_TICKET_STATUSES: KitchenTicketStatus[] = [
  KitchenTicketStatus.OPEN,
  KitchenTicketStatus.IN_PREPARATION,
];

export type ReadyOverdueElected = {
  tenantId: string;
  branchId: string;
  orderId: string;
  /** O prazo de quem governa o pedido (a cozinha; o bar so sem cozinha viva). */
  deadlineAt: Date;
};

export type ReadyOverdueOpenAlert = {
  id: string;
  tenantId: string;
  branchId: string;
  orderId: string;
  createdAt: Date;
  /**
   * O pedido do aviso encerrou (ou sumiu, ou a filial desligou o aviso): a
   * leitura o poe na frente, e ele nao anda o cursor.
   */
  closable: boolean;
};

/** Onde a eleicao parou: a chave da ordem (prazo, pedido) do ultimo eleito. */
type ElectionCursor = { deadlineAt: Date; orderId: string };

/** Onde a leitura dos avisos parou: a chave (criacao, id) do ultimo lido. */
type OpenAlertsCursor = { createdAt: Date; id: string };

/** O que as duas leituras globais trouxeram, antes de qualquer efeito. */
export type ReadyOverdueScanPlan = {
  elected: ReadyOverdueElected[];
  open: ReadyOverdueOpenAlert[];
  /** Alguma das duas leituras bateu no teto: o resto fica para o tique seguinte. */
  limitReached: boolean;
};

export type ReadyOverdueScanResult = {
  /** Pedidos que a eleicao em SQL trouxe. */
  elected: number;
  /** Avisos abertos que a segunda leitura trouxe. */
  openAlerts: number;
  /** Filiais visitadas. */
  branches: number;
  /** Avisos novos. */
  raised: number;
  /** Avisos que mudaram de gravidade ou de texto. */
  updated: number;
  /** Pedidos vencidos com o aviso ja igual (nada escrito, nada publicado). */
  unchanged: number;
  /**
   * Pedidos vencidos cujo aviso foi IGNORADO na Central no mesmo prazo: o
   * aviso nao volta enquanto o prazo do pedido nao muda (H3b-6).
   */
  keptDismissed: number;
  /** Avisos fechados porque o pedido deixou de estar vencido. */
  resolved: number;
  /** Pedidos pulados porque alguem os estava gravando (SKIP LOCKED). */
  skippedLocked: number;
  /** Filiais em que alguma transacao falhou (o tique seguinte tenta de novo). */
  failedBranches: number;
  limitReached: boolean;
  /** `TIME`: o orcamento acabou antes da ultima filial. */
  stopped: 'DONE' | 'TIME';
};

export type ReadyOverdueScanOptions = {
  /** Teto das duas leituras globais (padrao `READY_OVERDUE_SCAN_LIMIT`). */
  limit?: number;
  /** Orcamento do tique em ms (padrao `READY_OVERDUE_SCAN_BUDGET_MS`). */
  budgetMs?: number;
};

type BranchWork = {
  tenantId: string;
  branchId: string;
  /** A uniao dos pedidos eleitos e dos pedidos com aviso aberto, ordenada. */
  orderIds: string[];
  /** Os avisos abertos de cada pedido (normalmente um so). */
  alertIdsByOrder: Map<string, string[]>;
};

type Publication = { input: AlertInput; record: OperationalAlertRecord };

type ChunkOutcome = {
  raised: number;
  updated: number;
  unchanged: number;
  keptDismissed: number;
  resolved: number;
  skippedLocked: number;
  publications: Publication[];
  /** Avisos em que so o alvo (a comanda) mudou: a Central rele, sem push. */
  retargeted: Array<Pick<OperationalAlertRecord, 'id' | 'severity' | 'type'>>;
};

/** A comanda viva como o vigia a rele (o alvo do aviso sai dela). */
type LiveTicketRow = {
  id: string;
  readyDueAt: Date | null;
  readyDeadlineAt: Date | null;
  kitchenStation: { type: string };
};

/** A parte da linha de `BranchSettings` que o vigia le. */
type SettingsRow = {
  lateOrderThresholdMinutes: number;
  criticalOrderThresholdMinutes: number;
  readyAuthority: string;
  readyOverdueAlert: string;
  enableOperationalAlerts: boolean;
};

type OrderRow = {
  id: string;
  code: string | null;
  status: OrderStatus;
  channel: string;
  origin: string;
  customerName: string | null;
  createdAt: Date;
  channelLink: { externalStatus: string | null } | null;
};

@Injectable()
export class ReadyOverdueWatchService {
  private readonly logger = new Logger(ReadyOverdueWatchService.name);

  /**
   * Onde cada leitura global parou no tique anterior (R1-1). Na memoria do
   * processo de proposito: perder o cursor (processo novo, outro worker com a
   * lease) so faz a leitura recomecar do inicio; nada fica para tras de vez.
   */
  private electionCursor: ElectionCursor | null = null;
  private openAlertsCursor: OpenAlertsCursor | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly alerts: OperationalAlertsService,
  ) {}

  /**
   * Um tique inteiro: as duas leituras globais e, filial por filial, a
   * releitura e o aviso. `now` e o relogio de AGORA (nunca o instante do
   * slot do job: um slot atrasado julgaria o pedido com um relogio velho e
   * fecharia um aviso que ainda vale).
   */
  async scan(
    now: Date = new Date(),
    execution?: BackgroundJobLeaseExecutionContext,
    options: ReadyOverdueScanOptions = {},
  ): Promise<ReadyOverdueScanResult> {
    const plan = await this.collect(now, execution, options);
    return this.settle(plan, now, execution, options);
  }

  /** As duas leituras globais. Nada e escrito aqui. */
  async collect(
    now: Date,
    execution?: BackgroundJobLeaseExecutionContext,
    options: ReadyOverdueScanOptions = {},
  ): Promise<ReadyOverdueScanPlan> {
    const limit = options.limit ?? READY_OVERDUE_SCAN_LIMIT;
    execution?.signal.throwIfAborted();
    const elected = await this.electOverdue(now, limit, this.electionCursor);
    // Pagina cheia: o tique seguinte continua depois do ultimo eleito. Pagina
    // curta: leu tudo, recomeca do inicio.
    const lastElected = elected[elected.length - 1];
    this.electionCursor =
      elected.length >= limit && lastElected
        ? { deadlineAt: lastElected.deadlineAt, orderId: lastElected.orderId }
        : null;
    execution?.signal.throwIfAborted();
    const open = await this.readOpenAlerts(limit, this.openAlertsCursor);
    this.openAlertsCursor = nextOpenAlertsCursor(
      open,
      limit,
      this.openAlertsCursor,
    );
    return {
      elected,
      open,
      limitReached: elected.length >= limit || open.length >= limit,
    };
  }

  /**
   * Filial por filial, a releitura e os efeitos. Uma filial que falha nao
   * derruba as outras; o tique so falha (e o BullMQ tenta de novo) quando
   * TODAS falharam, ou quando a lease se perdeu.
   */
  async settle(
    plan: ReadyOverdueScanPlan,
    now: Date,
    execution?: BackgroundJobLeaseExecutionContext,
    options: ReadyOverdueScanOptions = {},
  ): Promise<ReadyOverdueScanResult> {
    const startedAtMs = Date.now();
    const budgetMs = options.budgetMs ?? READY_OVERDUE_SCAN_BUDGET_MS;
    const outOfTime = () => Date.now() - startedAtMs >= budgetMs;
    const result: ReadyOverdueScanResult = {
      elected: plan.elected.length,
      openAlerts: plan.open.length,
      branches: 0,
      raised: 0,
      updated: 0,
      unchanged: 0,
      keptDismissed: 0,
      resolved: 0,
      skippedLocked: 0,
      failedBranches: 0,
      limitReached: plan.limitReached,
      stopped: 'DONE',
    };

    for (const branch of groupByBranch(plan)) {
      if (outOfTime()) {
        result.stopped = 'TIME';
        break;
      }
      execution?.signal.throwIfAborted();
      result.branches += 1;
      for (const chunk of chunked(branch.orderIds, READY_OVERDUE_TX_BATCH)) {
        if (outOfTime()) {
          result.stopped = 'TIME';
          break;
        }
        let outcome: ChunkOutcome;
        try {
          outcome = await this.settleChunk(branch, chunk, now, execution);
        } catch (error) {
          if (isLeaseLoss(error, execution)) throw error;
          result.failedBranches += 1;
          this.logger.error(
            JSON.stringify({
              event: 'ready_overdue_branch_failed',
              orders: chunk.length,
              ...safeErrorDescriptor(error),
            }),
          );
          break;
        }
        // DEPOIS DO COMMIT: a Central e o push so ouvem o que ja e verdade.
        this.publish(branch, outcome);
        result.raised += outcome.raised;
        result.updated += outcome.updated;
        result.unchanged += outcome.unchanged;
        result.keptDismissed += outcome.keptDismissed;
        result.resolved += outcome.resolved;
        result.skippedLocked += outcome.skippedLocked;
      }
      if (result.stopped === 'TIME') break;
    }

    if (
      result.failedBranches > 0 &&
      result.failedBranches === result.branches
    ) {
      throw new Error('Ready overdue scan failed in every branch');
    }
    if (
      result.raised + result.updated + result.resolved > 0 ||
      result.failedBranches > 0 ||
      result.stopped === 'TIME'
    ) {
      this.logger.log(
        JSON.stringify({ event: 'ready_overdue_scan', ...result }),
      );
    }
    return result;
  }

  /**
   * A ELEICAO (SQL cru e global, excecao declarada). So uma pre-selecao: o
   * pedido com comanda viva cujo prazo de quem governa, mais a folga da
   * filial, ja passou. Quem governa e a cozinha; o bar so sem cozinha viva
   * (`COALESCE ... FILTER`, a mesma regra de `governingClock`). Uma comanda
   * viva sem prazo tira o pedido inteiro (`bool_and`). Filial sem linha de
   * `BranchSettings` le os padroes do schema (`LEFT JOIN` e `COALESCE`).
   *
   * So entra quem PRECISA de aviso novo (`NOT EXISTS`, R1-1): o pedido com
   * aviso aberto ja e relido pela lista dos avisos abertos, e o aviso ignorado
   * no MESMO prazo nao volta (H3b-6, a mesma regra de
   * `dismissedAtSameDeadline`). Assim o pedido abandonado ja avisado nao toma
   * a vaga do pedido novo. Com `cursor`, continua depois do ultimo eleito.
   */
  private async electOverdue(
    now: Date,
    limit: number,
    cursor: ElectionCursor | null,
  ): Promise<ReadyOverdueElected[]> {
    const rows = await this.prisma.$queryRaw<
      Array<{
        tenantId: string;
        branchId: string;
        orderId: string;
        deadlineAt: Date;
      }>
    >(Prisma.sql`
      SELECT
        candidato."tenantId",
        candidato."branchId",
        candidato."orderId",
        candidato."deadlineAt"
      FROM (
        SELECT
          t."tenantId" AS "tenantId",
          t."branchId" AS "branchId",
          t."orderId" AS "orderId",
          COALESCE(s."readyOverdueAlert", 'AT_DEADLINE') AS "alert",
          bool_and(t."readyDeadlineAt" IS NOT NULL) AS "clocked",
          COALESCE(
            MAX(t."readyDeadlineAt") FILTER (WHERE st."type" <> 'BAR'::"StationType"),
            MAX(t."readyDeadlineAt")
          ) AS "deadlineAt"
        FROM "KitchenTicket" AS t
        JOIN "KitchenStation" AS st
          ON st."id" = t."kitchenStationId"
         AND st."tenantId" = t."tenantId"
        JOIN "Order" AS o
          ON o."id" = t."orderId"
         AND o."tenantId" = t."tenantId"
         AND o."branchId" = t."branchId"
        LEFT JOIN "BranchSettings" AS s
          ON s."tenantId" = t."tenantId"
         AND s."branchId" = t."branchId"
        LEFT JOIN "ChannelOrderLink" AS link
          ON link."orderId" = o."id"
         AND link."tenantId" = o."tenantId"
         AND link."branchId" = o."branchId"
        WHERE t."status" IN ('OPEN'::"KitchenTicketStatus", 'IN_PREPARATION'::"KitchenTicketStatus")
          AND o."status"::text NOT IN (${Prisma.join([
            ...READY_OVERDUE_FINISHED_ORDER_STATUSES,
          ])})
          AND (
            link."externalStatus" IS NULL
            OR link."externalStatus" NOT IN (${Prisma.join(
              PARTNER_CLOSED_EXTERNAL_STATUSES,
            )})
          )
          AND COALESCE(s."readyOverdueAlert", 'AT_DEADLINE') <> 'OFF'
          AND COALESCE(s."enableOperationalAlerts", true) = true
        GROUP BY
          t."tenantId",
          t."branchId",
          t."orderId",
          COALESCE(s."readyOverdueAlert", 'AT_DEADLINE')
      ) AS candidato
      WHERE candidato."clocked"
        AND candidato."deadlineAt" + make_interval(mins => CASE candidato."alert"
          WHEN 'AFTER_5' THEN 5
          WHEN 'AFTER_10' THEN 10
          ELSE 0
        END) <= ${now}
        AND NOT EXISTS (
          SELECT 1
          FROM "OperationalAlert" AS a
          WHERE a."tenantId" = candidato."tenantId"
            AND a."branchId" = candidato."branchId"
            AND a."type" = ${ORDER_READY_OVERDUE}
            AND a."entity" = ${READY_OVERDUE_ENTITY}
            AND a."entityId" = candidato."orderId"
            AND (
              a."status"::text IN (${Prisma.join([
                ...READY_OVERDUE_ACTIVE_STATUSES,
              ])})
              OR (
                a."status"::text = ${AlertStatus.DISMISSED}
                AND a."metadata"->>'deadlineAt' = to_char(candidato."deadlineAt", ${ISO_UTC_FORMAT})
              )
            )
        )
        ${
          cursor
            ? Prisma.sql`AND (candidato."deadlineAt", candidato."orderId") > (${cursor.deadlineAt}, ${cursor.orderId})`
            : Prisma.empty
        }
      ORDER BY candidato."deadlineAt" ASC, candidato."orderId" ASC
      LIMIT ${limit}
    `);
    return rows.map((row) => ({
      tenantId: row.tenantId,
      branchId: row.branchId,
      orderId: row.orderId,
      deadlineAt: row.deadlineAt,
    }));
  }

  /**
   * OS AVISOS ABERTOS (SQL cru e global, excecao declarada): todo
   * `ORDER_READY_OVERDUE` em OPEN ou ACKNOWLEDGED, de QUALQUER filial. E por
   * esta lista que o aviso de um pedido que saiu da eleicao (pronto,
   * cancelado, filial que desligou o aviso) e relido e fechado.
   *
   * O aviso de pedido ENCERRADO vem na frente (`closable`, R1-1): pedido que
   * sumiu, pronto, entregue ou cancelado, parceiro fechado, filial que
   * desligou o aviso. E so a ORDEM da leitura: quem fecha continua sendo a
   * releitura pela regra unica. Os outros andam por `cursor` (criacao, id),
   * para os avisos eternos de pedidos abandonados nao prenderem a leitura.
   */
  private async readOpenAlerts(
    limit: number,
    cursor: OpenAlertsCursor | null,
  ): Promise<ReadyOverdueOpenAlert[]> {
    const closable = Prisma.sql`(
          o."id" IS NULL
          OR o."status"::text IN (${Prisma.join([
            ...READY_OVERDUE_FINISHED_ORDER_STATUSES,
          ])})
          OR COALESCE(link."externalStatus" IN (${Prisma.join(
            PARTNER_CLOSED_EXTERNAL_STATUSES,
          )}), false)
          OR COALESCE(s."readyOverdueAlert", 'AT_DEADLINE') = 'OFF'
          OR COALESCE(s."enableOperationalAlerts", true) = false
        )`;
    const rows = await this.prisma.$queryRaw<
      Array<{
        id: string;
        tenantId: string;
        branchId: string;
        orderId: string;
        createdAt: Date;
        closable: boolean;
      }>
    >(Prisma.sql`
      SELECT
        a."id",
        a."tenantId",
        a."branchId",
        a."entityId" AS "orderId",
        a."createdAt",
        ${closable} AS "closable"
      FROM "OperationalAlert" AS a
      LEFT JOIN "Order" AS o
        ON o."id" = a."entityId"
       AND o."tenantId" = a."tenantId"
       AND o."branchId" = a."branchId"
      LEFT JOIN "ChannelOrderLink" AS link
        ON link."orderId" = o."id"
       AND link."tenantId" = o."tenantId"
       AND link."branchId" = o."branchId"
      LEFT JOIN "BranchSettings" AS s
        ON s."tenantId" = a."tenantId"
       AND s."branchId" = a."branchId"
      WHERE a."type" = ${ORDER_READY_OVERDUE}
        AND a."entity" = ${READY_OVERDUE_ENTITY}
        AND a."entityId" IS NOT NULL
        AND a."status"::text IN (${Prisma.join([
          ...READY_OVERDUE_ACTIVE_STATUSES,
        ])})
        ${
          cursor
            ? Prisma.sql`AND (${closable} OR (a."createdAt", a."id") > (${cursor.createdAt}, ${cursor.id}))`
            : Prisma.empty
        }
      ORDER BY "closable" DESC, a."createdAt" ASC, a."id" ASC
      LIMIT ${limit}
    `);
    return rows.map((row) => ({
      id: row.id,
      tenantId: row.tenantId,
      branchId: row.branchId,
      orderId: row.orderId,
      createdAt: row.createdAt,
      closable: row.closable === true,
    }));
  }

  /**
   * Uma transacao curta de uma filial: lease conferida, `lock_timeout` de
   * 500 ms, cada pedido travado em `FOR SHARE SKIP LOCKED`, relido e julgado.
   * So a linha do aviso e escrita.
   */
  private async settleChunk(
    branch: BranchWork,
    orderIds: readonly string[],
    now: Date,
    execution?: BackgroundJobLeaseExecutionContext,
  ): Promise<ChunkOutcome> {
    const { tenantId, branchId } = branch;
    return this.prisma.$transaction(
      async (tx) => {
        await execution?.assertOwnedWithin(tx);
        execution?.signal.throwIfAborted();
        await tx.$executeRaw(Prisma.sql`SET LOCAL lock_timeout = '500ms'`);

        const settings: SettingsRow | null = await tx.branchSettings.findUnique(
          {
            where: { tenantId_branchId: { tenantId, branchId } },
            select: {
              lateOrderThresholdMinutes: true,
              criticalOrderThresholdMinutes: true,
              readyAuthority: true,
              readyOverdueAlert: true,
              enableOperationalAlerts: true,
            },
          },
        );
        const branchRow = await tx.branch.findUnique({
          where: { tenantId_id: { tenantId, id: branchId } },
          select: { timezone: true },
        });
        const clock = readyClockConfigOf(settings);
        const alertsEnabled = settings?.enableOperationalAlerts ?? true;
        const timeZone = branchRow?.timezone || FALLBACK_TIMEZONE;

        const outcome: ChunkOutcome = {
          raised: 0,
          updated: 0,
          unchanged: 0,
          keptDismissed: 0,
          resolved: 0,
          skippedLocked: 0,
          publications: [],
          retargeted: [],
        };
        const toResolve: string[] = [];

        for (const orderId of orderIds) {
          execution?.signal.throwIfAborted();
          const alertIds = branch.alertIdsByOrder.get(orderId) ?? [];
          const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
            SELECT "id"
            FROM "Order"
            WHERE "id" = ${orderId}
              AND "tenantId" = ${tenantId}
              AND "branchId" = ${branchId}
            FOR SHARE SKIP LOCKED
          `);
          const order: OrderRow | null = await tx.order.findFirst({
            where: { id: orderId, tenantId, branchId },
            select: {
              id: true,
              code: true,
              status: true,
              channel: true,
              origin: true,
              customerName: true,
              createdAt: true,
              channelLink: { select: { externalStatus: true } },
            },
          });
          if (locked.length === 0) {
            // Existe e esta travado: o confirmar (ou o KDS) esta gravando e o
            // nucleo do pronto cuida do aviso. Nao existe mais: o aviso nao
            // tem o que avisar.
            if (order) outcome.skippedLocked += 1;
            else toResolve.push(...alertIds);
            continue;
          }
          if (!order) {
            toResolve.push(...alertIds);
            continue;
          }

          const live: LiveTicketRow[] = await tx.kitchenTicket.findMany({
            where: {
              tenantId,
              branchId,
              orderId,
              status: { in: LIVE_TICKET_STATUSES },
            },
            select: {
              id: true,
              readyDueAt: true,
              readyDeadlineAt: true,
              kitchenStation: { select: { type: true } },
            },
          });
          const verdict = readyOverdueVerdict({
            orderStatus: order.status,
            partnerStatus: order.channelLink?.externalStatus ?? null,
            live: live.map((ticket) => ({
              readyDueAt: ticket.readyDueAt,
              readyDeadlineAt: ticket.readyDeadlineAt,
              stationType: ticket.kitchenStation.type,
            })),
            alert: clock.overdueAlert,
            alertsEnabled,
            now,
          });
          if (!verdict.overdue) {
            toResolve.push(...alertIds);
            continue;
          }

          const input = this.alertInput({
            tenantId,
            branchId,
            order,
            verdict,
            clock,
            criticalAfterMinutes:
              settings?.criticalOrderThresholdMinutes ??
              CRITICAL_ORDER_THRESHOLD_DEFAULT,
            timeZone,
            now,
            ticket: governingTicket(live, verdict.deadlineAt),
          });
          // O aviso ja igual (mesma gravidade e mesmo texto) nao e reescrito
          // nem republicado: e isso que impede o push a cada 30 s.
          const existing = await tx.operationalAlert.findFirst({
            where: {
              tenantId,
              branchId,
              type: ORDER_READY_OVERDUE,
              entity: READY_OVERDUE_ENTITY,
              entityId: orderId,
              status: { in: [...READY_OVERDUE_ACTIVE_STATUSES] },
            },
            select: {
              id: true,
              type: true,
              severity: true,
              message: true,
              metadata: true,
            },
          });
          if (
            existing &&
            existing.severity === input.severity &&
            existing.message === input.message
          ) {
            if (
              metadataText(existing.metadata, 'kitchenTicketId') ===
              metadataText(input.metadata, 'kitchenTicketId')
            ) {
              outcome.unchanged += 1;
              continue;
            }
            // So a comanda que governa mudou (a alteracao trocou a comanda,
            // ou o aviso e de antes de o vigia anotar a comanda): o alvo da
            // Central acompanha, sem push (R2-3). So a linha do aviso.
            await tx.operationalAlert.updateMany({
              where: { id: existing.id, tenantId, branchId },
              // A mesma forma que `createOrUpdate` grava (com o `module`).
              data: {
                metadata: JSON.parse(
                  JSON.stringify({
                    ...input.metadata,
                    module: moduleOfType(input.type),
                  }),
                ) as Prisma.InputJsonValue,
              },
            });
            outcome.retargeted.push(existing);
            outcome.updated += 1;
            continue;
          }
          // IGNORAR SEGURA O AVISO (H3b-6): o aviso dispensado na Central nao
          // volta enquanto o prazo de quem governa o pedido e o mesmo. Se a
          // alteracao (ou outra comanda) leva o prazo para outro instante, e
          // uma situacao nova e o aviso nasce de novo.
          if (
            !existing &&
            (await this.dismissedAtSameDeadline(
              tx,
              tenantId,
              branchId,
              orderId,
              verdict.deadlineAt,
            ))
          ) {
            outcome.keptDismissed += 1;
            continue;
          }
          const record = await this.alerts.createOrUpdate(input, tx, false);
          outcome.publications.push({ input, record });
          if (existing) outcome.updated += 1;
          else outcome.raised += 1;
        }

        if (toResolve.length > 0) {
          outcome.resolved = await this.alerts.resolveByIds(
            tenantId,
            branchId,
            toResolve,
            tx,
            false,
          );
        }
        return outcome;
      },
      { maxWait: 5_000, timeout: 30_000 },
    );
  }

  /**
   * O aviso como a Central o mostra. A mensagem e ESTAVEL entre dois tiques
   * (nome, origem, forma e "prazo era HH:MM" no fuso da filial): so a
   * gravidade sobe, de WARNING a CRITICAL, depois do mesmo intervalo que
   * separa "Pedido atrasado apos" de "prioridade critica".
   */
  private alertInput(input: {
    tenantId: string;
    branchId: string;
    order: OrderRow;
    verdict: Extract<ReadyOverdueVerdict, { overdue: true }>;
    clock: ReadyClockConfig;
    criticalAfterMinutes: number;
    timeZone: string;
    now: Date;
    /** A comanda viva que governa o prazo: o alvo "cozinha" ou "bar". */
    ticket: { id: string; stationType: string } | null;
  }): AlertInput {
    const { order, verdict, clock } = input;
    const severity =
      readyOverdueSeverity({
        deadlineAt: verdict.deadlineAt,
        alert: clock.overdueAlert,
        lateAfterMinutes: clock.lateAfter,
        criticalAfterMinutes: input.criticalAfterMinutes,
        now: input.now,
      }) ?? AlertSeverity.WARNING;
    const name =
      order.customerName?.trim() ||
      (order.code ? `Pedido ${order.code}` : null);
    return {
      tenantId: input.tenantId,
      branchId: input.branchId,
      type: ORDER_READY_OVERDUE,
      severity,
      title: READY_OVERDUE_TITLE,
      message: readyOverdueMessage({
        name,
        origin: order.origin,
        channel: order.channel,
        deadlineClock: clockInZone(verdict.deadlineAt, input.timeZone),
      }),
      entity: READY_OVERDUE_ENTITY,
      entityId: order.id,
      metadata: {
        orderId: order.id,
        orderCode: order.code,
        deadlineAt: verdict.deadlineAt.toISOString(),
        authority: clock.authority,
        origin: order.origin,
        channel: order.channel,
        // O alvo do aviso (Tela de Tudo ou cozinha) e decidido na LEITURA
        // pela idade do pedido (`OperationalAlertsService.targetFor`).
        orderCreatedAt: order.createdAt.toISOString(),
        // Na cozinha (ou no bar) o alvo e a COMANDA: o KDS foca pelo id dela
        // (`data-kds-ticket-id`), como nos outros avisos da cozinha (R2-3).
        kitchenTicketId: input.ticket?.id,
        stationType: input.ticket?.stationType,
      },
    };
  }

  /**
   * O aviso deste pedido foi IGNORADO na Central com o MESMO prazo de agora?
   * (H3b-6). Mesma regra do `NOT EXISTS` da eleicao: `metadata.deadlineAt`
   * igual ao prazo de quem governa. So leitura.
   */
  private async dismissedAtSameDeadline(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    orderId: string,
    deadlineAt: Date,
  ): Promise<boolean> {
    const dismissed = await tx.operationalAlert.findMany({
      where: {
        tenantId,
        branchId,
        type: ORDER_READY_OVERDUE,
        entity: READY_OVERDUE_ENTITY,
        entityId: orderId,
        status: AlertStatus.DISMISSED,
      },
      select: { metadata: true },
      orderBy: { createdAt: 'desc' },
      take: READY_OVERDUE_DISMISSED_LOOKBACK,
    });
    const deadline = deadlineAt.toISOString();
    return dismissed.some(
      (alert) => metadataText(alert.metadata, 'deadlineAt') === deadline,
    );
  }

  /** Depois do commit: o aviso novo ou mudado (Central e push) e os fechados. */
  private publish(branch: BranchWork, outcome: ChunkOutcome): void {
    for (const publication of outcome.publications) {
      this.alerts.publishUpsert(publication.input, publication.record);
    }
    for (const alert of outcome.retargeted) {
      this.alerts.publishRetarget(branch.tenantId, branch.branchId, alert);
    }
    if (outcome.resolved > 0) {
      this.alerts.publishResolvedStale(branch.tenantId, branch.branchId, [
        ORDER_READY_OVERDUE,
      ]);
    }
  }
}

/**
 * As duas listas agrupadas por filial, na ordem em que a filial aparece
 * primeiro (a eleicao vem ordenada pelo prazo mais antigo). Os pedidos de
 * cada filial saem em ordem de id: a ordem de trava e sempre a mesma.
 */
function groupByBranch(plan: ReadyOverdueScanPlan): BranchWork[] {
  const byKey = new Map<
    string,
    {
      tenantId: string;
      branchId: string;
      orderIds: Set<string>;
      alertIdsByOrder: Map<string, string[]>;
    }
  >();
  const branchOf = (tenantId: string, branchId: string) => {
    const key = `${tenantId}\u0000${branchId}`;
    let entry = byKey.get(key);
    if (!entry) {
      entry = {
        tenantId,
        branchId,
        orderIds: new Set(),
        alertIdsByOrder: new Map(),
      };
      byKey.set(key, entry);
    }
    return entry;
  };
  for (const row of plan.elected) {
    branchOf(row.tenantId, row.branchId).orderIds.add(row.orderId);
  }
  for (const alert of plan.open) {
    const entry = branchOf(alert.tenantId, alert.branchId);
    entry.orderIds.add(alert.orderId);
    const ids = entry.alertIdsByOrder.get(alert.orderId) ?? [];
    ids.push(alert.id);
    entry.alertIdsByOrder.set(alert.orderId, ids);
  }
  return [...byKey.values()].map((entry) => ({
    tenantId: entry.tenantId,
    branchId: entry.branchId,
    orderIds: [...entry.orderIds].sort(),
    alertIdsByOrder: entry.alertIdsByOrder,
  }));
}

/**
 * Onde a leitura dos avisos abertos continua no tique seguinte (R1-1). Pagina
 * curta: leu tudo, recomeca do inicio. Pagina cheia: depois do ultimo aviso
 * que ANDA na fila (o de pedido encerrado vem na frente sempre e fecha na
 * releitura). Pagina cheia so de encerrados: o cursor fica onde estava.
 */
function nextOpenAlertsCursor(
  rows: readonly ReadyOverdueOpenAlert[],
  limit: number,
  previous: OpenAlertsCursor | null,
): OpenAlertsCursor | null {
  if (rows.length < limit) return null;
  const rotating = rows.filter((row) => !row.closable);
  const last = rotating[rotating.length - 1];
  return last ? { createdAt: last.createdAt, id: last.id } : previous;
}

/**
 * A comanda viva que governa o prazo do pedido, para o alvo do aviso: a da
 * cozinha (o bar so sem cozinha viva, como `governingClock`) cujo prazo e o
 * do veredito; empate, o menor id. Nula so sem comanda viva.
 */
function governingTicket(
  live: readonly LiveTicketRow[],
  deadlineAt: Date,
): { id: string; stationType: string } | null {
  const kitchen = live.filter((ticket) => ticket.kitchenStation.type !== 'BAR');
  const pool = [...(kitchen.length > 0 ? kitchen : live)].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const chosen =
    pool.find(
      (ticket) => ticket.readyDeadlineAt?.getTime() === deadlineAt.getTime(),
    ) ?? pool[0];
  return chosen
    ? { id: chosen.id, stationType: chosen.kitchenStation.type }
    : null;
}

/** Um texto do metadado do aviso (gravado ou a gravar), ou nulo. */
function metadataText(metadata: unknown, key: string): string | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return null;
  }
  const value = (metadata as Record<string, unknown>)[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function chunked<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

/** A lease se perdeu: nenhuma outra filial pode ser tocada neste tique. */
function isLeaseLoss(
  error: unknown,
  execution: BackgroundJobLeaseExecutionContext | undefined,
): boolean {
  return (
    error instanceof BackgroundJobLeaseLostError ||
    execution?.signal.aborted === true
  );
}

/** "HH:MM" no fuso da filial; fuso torto cai no padrao do schema. */
export function clockInZone(at: Date, timeZone: string): string {
  const format = (zone: string) =>
    new Intl.DateTimeFormat('pt-BR', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(at);
  try {
    return format(timeZone);
  } catch {
    return format(FALLBACK_TIMEZONE);
  }
}
