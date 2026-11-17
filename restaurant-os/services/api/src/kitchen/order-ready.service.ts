import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { KitchenTicketStatus, OrderStatus, Prisma } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { effectiveActorId, withAuditSubject } from '../auth/effective-actor';
import { PrismaService } from '../database/prisma.service';
import { PARTNER_CANCELLED_STATUSES } from '../integrations/channel-cancellation-state';
import {
  enqueueReadySignalWithin,
  readySignalPlan,
  type ReadySignalNotice,
} from '../integrations/provider-command-enqueue';
import { RealtimeService } from '../realtime/realtime.service';
import {
  orderRealtimeRef,
  ticketRealtimeRef,
  type OrderRealtimeRef,
  type TicketRealtimeRef,
} from '../realtime/realtime-refs';
import type { ConfirmOrderReadyDto } from './dto/confirm-order-ready.dto';
import type { SnoozeOrderReadyDto } from './dto/snooze-order-ready.dto';
import type { UndoSnoozeOrderReadyDto } from './dto/undo-snooze-order-ready.dto';
import {
  KitchenService,
  READY_CORE_CONCURRENT,
  ticketScopeOfStation,
  type ReadyCoreResult,
  type ReadyCoreTicket,
  type TicketScope,
} from './kitchen.service';
import {
  governingClock,
  isReadyHow,
  readyClockConfigOf,
  readyHowAt,
  SNOOZE_MINUTES,
  SNOOZE_UNDO_WINDOW_MS,
  type GoverningClock,
  type ReadyAuthority,
  type ReadyHow,
  type ReadyOverdueAlert,
} from './ready-clock';

/**
 * AS ACOES DO PRONTO NA TELA DE TUDO (pronto pelo tempo, 15/11/2026).
 *
 * Tres escritas e uma leitura, um pedido por chamada:
 *  - `confirm`: leva TODAS as comandas vivas do pedido a PRONTA pelo nucleo
 *    unico (`KitchenService.readyTicketsWithin`), grava como (o relogio do
 *    servidor decide `TIME_CONFIRMED` ou `EARLY`) e quem, e decide na MESMA
 *    transacao o aviso ao parceiro (`readySignalPlan`);
 *  - `snooze` (+5 min): empurra o "deve estar pronta" das vivas. Nunca toca
 *    status, `readyAt` nem o prazo da loja;
 *  - `undoSnooze`: volta o +5, so o ultimo e so dentro da janela;
 *  - `clock`: a hora do servidor e o modo do pronto da filial.
 *
 * A TRAVA, comum as tres escritas (`lockOrderForReady`): o PEDIDO primeiro,
 * depois as comandas vivas por id, com `lock_timeout` de 500 ms so nessas
 * duas leituras. E a hierarquia da casa (a alteracao e o CAN do parceiro
 * travam na mesma ordem, sem ciclo). O KDS trava comanda e pedido num SELECT
 * so: contra ele o confirmar espera no maximo 500 ms, abaixo do
 * `deadlock_timeout` de fabrica (1 s), e cede com 409 antes de o KDS virar
 * vitima de impasse.
 *
 * O RELOGIO NUNCA GRAVA PRONTO: este servico so roda por toque de pessoa, e
 * o pronto passa pelo nucleo, que grava `readyById` = ator efetivo.
 *
 * Roda dentro da transacao ambiente do recibo HTTP (`execution: 'http'`):
 * `this.prisma.$transaction` cai no mesmo tx do recibo, e o tempo real fica
 * para depois do commit (`RealtimeService` adia sozinho). Chamado fora do
 * kernel (testes), abre a propria transacao.
 */

export const ORDER_READY_CODES = {
  notFound: 'ORDER_NOT_FOUND',
  cancelled: 'ORDER_READY_CANCELLED',
  ticketsChanged: 'ORDER_READY_TICKETS_CHANGED',
  offClock: 'ORDER_READY_OFF_CLOCK',
  stationForbidden: 'ORDER_READY_STATION_FORBIDDEN',
  concurrent: READY_CORE_CONCURRENT,
  alreadyReady: 'ORDER_READY_ALREADY_READY',
  undoStale: 'ORDER_READY_SNOOZE_UNDO_STALE',
  undoExpired: 'ORDER_READY_SNOOZE_UNDO_EXPIRED',
} as const;

/** A espera maxima pela trava do pedido e das comandas. */
export const ORDER_READY_LOCK_TIMEOUT = '500ms';

/** Quem pede o readyToPickup no diario, quando o confirmar enfileira. */
export const READY_SIGNAL_REQUESTED_BY = 'pronto-confirmado';

/**
 * O +5 que chega com o "deve estar pronta" ainda mais de 30 s no futuro e o
 * segundo aparelho: outro ja adiou. Nao grava nada e diz ate quando.
 */
export const SNOOZE_ALREADY_GIVEN_MS = 30_000;

const MINUTE_MS = 60_000;

const LIVE_TICKET_STATUSES: KitchenTicketStatus[] = [
  KitchenTicketStatus.OPEN,
  KitchenTicketStatus.IN_PREPARATION,
];

/** Os campos da filial que o relogio le (os de `readyClockConfigOf`). */
const READY_CLOCK_SETTINGS_SELECT = {
  publicStorePrepMinutesMin: true,
  publicStorePrepMinutesMax: true,
  lateOrderThresholdMinutes: true,
  publicDeliveryExtraMinutes: true,
  readyClockCounter: true,
  readyAuthority: true,
  readyOverdueAlert: true,
} as const;

export type ReadyClockResponse = {
  serverNow: string;
  authority: ReadyAuthority;
  counterOnClock: boolean;
  overdueAlert: ReadyOverdueAlert;
  lateAfterMinutes: number;
  prepMinutes: { min: number; max: number };
  deliveryExtraMinutes: number;
  snoozeMinutes: typeof SNOOZE_MINUTES;
  snoozeUndoWindowMs: typeof SNOOZE_UNDO_WINDOW_MS;
};

export type OrderReadyTicketView = {
  id: string;
  status: KitchenTicketStatus;
  readyAt: string | null;
  readyHow: ReadyHow | null;
  readyByName: string | null;
};

export type ConfirmOrderReadyResult = {
  orderId: string;
  outcome: 'CONFIRMED' | 'ALREADY_READY';
  orderStatus: OrderStatus;
  tickets: OrderReadyTicketView[];
  channelNotice: ReadySignalNotice;
  serverNow: string;
};

export type SnoozeOrderReadyResult = {
  orderId: string;
  outcome: 'SNOOZED' | 'ALREADY_SNOOZED';
  dueAt: string;
  deadlineAt: string;
  snoozeToken: string | null;
  serverNow: string;
};

export type UndoSnoozeOrderReadyResult = {
  orderId: string;
  outcome: 'UNDONE';
  dueAt: string | null;
  serverNow: string;
};

type Scope = { tenantId: string; branchId: string };
type LockedOrder = { id: string; status: OrderStatus };
type LiveTicket = ReadyCoreTicket & { stationType: string };
type RefreshedTicket = TicketRealtimeRef & { scope: TicketScope };

const READY_LOCK_SQLSTATES = new Set(['55P03', '40P01']);
const READY_LOCK_PRISMA_CODES = new Set(['P2034']);

/**
 * A trava que nao veio, o impasse e a disputa de escrita viram 409
 * `ORDER_READY_CONCURRENT`, nunca 500. O erro chega em varias formas: o
 * SQLSTATE direto (`55P03`, `40P01`), o Prisma do SQL cru (`P2010` com
 * `meta.code`), o Prisma da disputa (`P2034`) e o erro do adaptador
 * (`driverAdapterError.cause.originalCode`, `kind: TransactionWriteConflict`).
 * A busca anda por `meta`, `cause` e `driverAdapterError`, com teto.
 */
export function isReadyLockConflict(error: unknown): boolean {
  const pending: unknown[] = [error];
  for (let step = 0; step < 16 && pending.length > 0; step += 1) {
    const candidate = pending.shift();
    if (!candidate || typeof candidate !== 'object') continue;
    const record = candidate as {
      code?: unknown;
      originalCode?: unknown;
      kind?: unknown;
      meta?: unknown;
      cause?: unknown;
      driverAdapterError?: unknown;
    };
    const code = typeof record.code === 'string' ? record.code : null;
    if (
      code &&
      (READY_LOCK_SQLSTATES.has(code) || READY_LOCK_PRISMA_CODES.has(code))
    ) {
      return true;
    }
    if (
      typeof record.originalCode === 'string' &&
      READY_LOCK_SQLSTATES.has(record.originalCode)
    ) {
      return true;
    }
    if (record.kind === 'TransactionWriteConflict') return true;
    pending.push(record.meta, record.cause, record.driverAdapterError);
  }
  return false;
}

const LOCK_TIMEOUT_SETTING = /^\d+(?:\.\d+)?\s*(?:us|ms|s|min|h|d)?$/i;

/**
 * O `lock_timeout` de antes, para devolver depois das duas travas. O Postgres
 * o mostra como `0`, `500ms`, `2s`, `1min`; qualquer outra forma (que a guarda
 * de tenant recusaria no `set_config`) volta ao padrao `0`.
 */
export function restorableLockTimeout(value: unknown): string {
  return typeof value === 'string' && LOCK_TIMEOUT_SETTING.test(value.trim())
    ? value.trim()
    : '0';
}

function readyConcurrent() {
  return new ConflictException({
    code: ORDER_READY_CODES.concurrent,
    message: 'Este pedido mudou em outro aparelho. Confira de novo.',
  });
}

/** O 404 de pedido fora da conta e filial; o controlador o usa no id que nao e uuid. */
export function orderNotFound() {
  return new NotFoundException({
    code: ORDER_READY_CODES.notFound,
    message: 'Pedido não encontrado.',
  });
}

function iso(value: Date | null | undefined): string | null {
  return value ? value.toISOString() : null;
}

@Injectable()
export class OrderReadyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly kitchenService: KitchenService,
    private readonly auditLogService: AuditLogService,
    private readonly realtimeService: RealtimeService,
  ) {}

  // ===== Leitura =============================================================

  /**
   * A hora do servidor e o modo do pronto da filial. Filial sem linha de
   * `BranchSettings` le os padroes do schema e a linha continua sem existir.
   */
  async clock(user: JwtPayload): Promise<ReadyClockResponse> {
    const scope = this.scopeOf(user);
    const row = await this.prisma.branchSettings.findFirst({
      where: { tenantId: scope.tenantId, branchId: scope.branchId },
      select: READY_CLOCK_SETTINGS_SELECT,
    });
    const config = readyClockConfigOf(row);
    return {
      serverNow: new Date().toISOString(),
      authority: config.authority,
      counterOnClock: config.counterOnClock,
      overdueAlert: config.overdueAlert,
      lateAfterMinutes: config.lateAfter,
      prepMinutes: { min: config.prepMin, max: config.prepMax },
      deliveryExtraMinutes: config.deliveryExtra,
      snoozeMinutes: SNOOZE_MINUTES,
      snoozeUndoWindowMs: SNOOZE_UNDO_WINDOW_MS,
    };
  }

  // ===== Confirmar ===========================================================

  /**
   * CONFIRMA O PRONTO DO PEDIDO INTEIRO. A ordem das recusas e fixa (a mesma
   * da resposta e dos testes):
   *  1. pedido fora da conta e filial: 404;
   *  2. pedido cancelado (ou vinculo CAN): 409 `ORDER_READY_CANCELLED`;
   *  3. nenhuma comanda viva: 200 `ALREADY_READY`, sem escrita, sem trilha e
   *     sem tempo real;
   *  4. comanda viva que a tela nao via: 409 `ORDER_READY_TICKETS_CHANGED`;
   *  5. alguma viva fora do relogio: 409 `ORDER_READY_OFF_CLOCK`;
   *  6. falta a chave de alguma praca viva: 403
   *     `ORDER_READY_STATION_FORBIDDEN`.
   * Depois: o nucleo grava, o aviso ao parceiro e decidido e enfileirado, e
   * as trilhas sao gravadas, tudo na mesma transacao.
   */
  async confirm(
    user: JwtPayload,
    permissions: readonly string[],
    orderId: string,
    dto: ConfirmOrderReadyDto,
  ): Promise<ConfirmOrderReadyResult> {
    const scope = this.scopeOf(user);
    const may = new Set(permissions);

    const done = await this.inReadyTransaction(async (tx) => {
      const order = await this.lockOrderForReady(tx, scope, orderId);
      // O relogio do servidor, lido DEPOIS da trava: e o instante da escrita.
      const now = new Date();
      await this.refuseIfCancelled(tx, scope, order);

      const live = await this.liveTickets(tx, user, orderId);
      if (live.length === 0) {
        return {
          kind: 'ALREADY_READY' as const,
          now,
          orderStatus: order.status,
          tickets: await this.ticketViews(tx, scope, orderId),
        };
      }
      this.refuseIfTicketsChanged(live, dto.ticketIds);
      this.refuseIfOffClock(live);
      this.refuseIfStationForbidden(live, may);

      const core = await this.kitchenService.readyTicketsWithin(tx, user, {
        tickets: live,
        howOf: (ticket) => readyHowAt(ticket, now),
        now,
        source: 'OrderReadyService.confirm',
      });
      const orderStatus =
        core.orders.find((entry) => entry.orderId === orderId)?.status ??
        order.status;

      // O AVISO AO PARCEIRO, decidido sobre o pedido JA PRONTO nesta
      // transacao (linha 7 da tabela exige o pedido READY aqui dentro).
      const plan = await readySignalPlan(tx, scope, {
        orderId,
        mayNotifyReady: may.has('order.notify_ready'),
        now,
      });
      const enqueued = await enqueueReadySignalWithin(
        tx,
        plan,
        READY_SIGNAL_REQUESTED_BY,
      );
      const actorId = effectiveActorId(user);
      if (enqueued && plan.link) {
        const attemptEpoch =
          plan.command?.kind === 'ENQUEUE' ? plan.command.attemptEpoch : 0;
        await this.auditLogService.createWithin(tx, {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          userId: actorId,
          action: 'channel_order.ready_to_pickup',
          entity: 'Order',
          entityId: orderId,
          after: { externalId: plan.link.externalId },
          metadata: withAuditSubject(user, {
            source: READY_SIGNAL_REQUESTED_BY,
            ...(attemptEpoch > 0 ? { resent: true } : {}),
          }),
        });
      }

      await this.auditLogService.createWithin(tx, {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        userId: actorId,
        action: 'kitchen.order_ready_confirmed',
        entity: 'Order',
        entityId: orderId,
        before: {
          tickets: live.map((ticket) => ({
            id: ticket.id,
            status: ticket.status,
          })),
        },
        after: {
          tickets: core.tickets.map((ticket) => ({
            id: ticket.id,
            readyHow: ticket.readyHow,
          })),
          orderStatus,
        },
        metadata: withAuditSubject(user, {
          intent: dto.intent,
          via: dto.via,
          channelNotice: plan.notice,
        }),
      });

      return {
        kind: 'CONFIRMED' as const,
        now,
        core,
        orderStatus,
        notice: plan.notice,
        tickets: await this.ticketViews(tx, scope, orderId),
        orderRef: await this.orderRef(tx, scope, orderId),
      };
    });

    if (done.kind === 'ALREADY_READY') {
      return {
        orderId,
        outcome: 'ALREADY_READY',
        orderStatus: done.orderStatus,
        tickets: done.tickets,
        channelNotice: 'NONE',
        serverNow: done.now.toISOString(),
      };
    }

    await this.publishConfirmed(user, scope, done.core, done.orderRef);
    return {
      orderId,
      outcome: 'CONFIRMED',
      orderStatus: done.orderStatus,
      tickets: done.tickets,
      channelNotice: done.notice,
      serverNow: done.now.toISOString(),
    };
  }

  // ===== +5 min ==============================================================

  /**
   * EMPURRA O "DEVE ESTAR PRONTA" 5 MIN A PARTIR DE AGORA. Mesma trava e as
   * mesmas recusas do confirmar (1, 2, sem viva = 409 `ALREADY_READY`, 4, 5,
   * 6). Com o "deve estar pronta" do pedido mais de 30 s no futuro, outro
   * aparelho ja adiou: 200 `ALREADY_SNOOZED` sem escrita.
   *
   * Grava so `readyDueAt`, `readySnoozedAt` e `readySnoozedFromAt` das vivas
   * que venceriam antes do novo instante. O prazo da loja e o status NUNCA
   * mudam (o +5 depois do prazo deixa o "deve" alem do prazo, de proposito).
   */
  async snooze(
    user: JwtPayload,
    permissions: readonly string[],
    orderId: string,
    dto: SnoozeOrderReadyDto,
  ): Promise<SnoozeOrderReadyResult> {
    const scope = this.scopeOf(user);
    const may = new Set(permissions);

    const done = await this.inReadyTransaction(async (tx) => {
      const order = await this.lockOrderForReady(tx, scope, orderId);
      const now = new Date();
      await this.refuseIfCancelled(tx, scope, order);

      const live = await this.liveTickets(tx, user, orderId);
      if (live.length === 0) {
        throw new ConflictException({
          code: ORDER_READY_CODES.alreadyReady,
          message: 'Já estava pronto: nada mudou.',
        });
      }
      this.refuseIfTicketsChanged(live, dto.ticketIds);
      const governing = this.refuseIfOffClock(live);
      this.refuseIfStationForbidden(live, may);

      if (governing.dueAt.getTime() > now.getTime() + SNOOZE_ALREADY_GIVEN_MS) {
        return { kind: 'ALREADY_SNOOZED' as const, now, governing };
      }

      const newDue = new Date(now.getTime() + SNOOZE_MINUTES * MINUTE_MS);
      const pushed: Array<{ id: string; from: Date }> = [];
      for (const ticket of live) {
        const due = ticket.readyDueAt;
        if (!due || due.getTime() >= newDue.getTime()) continue;
        const claimed = await tx.kitchenTicket.updateMany({
          where: {
            id: ticket.id,
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            orderId,
            status: { in: LIVE_TICKET_STATUSES },
            readyDueAt: due,
          },
          data: {
            readySnoozedFromAt: due,
            readySnoozedAt: now,
            readyDueAt: newDue,
          },
        });
        if (claimed.count !== 1) throw readyConcurrent();
        pushed.push({ id: ticket.id, from: due });
      }

      const pushedIds = new Set(pushed.map((entry) => entry.id));
      const after =
        governingClock(
          live.map((ticket) => ({
            readyDueAt: pushedIds.has(ticket.id) ? newDue : ticket.readyDueAt,
            readyDeadlineAt: ticket.readyDeadlineAt,
            stationType: ticket.stationType,
          })),
        ) ?? governing;

      await this.auditLogService.createWithin(tx, {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        userId: effectiveActorId(user),
        action: 'kitchen.order_ready_snoozed',
        entity: 'Order',
        entityId: orderId,
        before: {
          dueAt: governing.dueAt.toISOString(),
          tickets: pushed.map((entry) => ({
            id: entry.id,
            readyDueAt: entry.from.toISOString(),
          })),
        },
        after: {
          dueAt: after.dueAt.toISOString(),
          deadlineAt: after.deadlineAt.toISOString(),
          tickets: pushed.map((entry) => ({
            id: entry.id,
            readyDueAt: newDue.toISOString(),
          })),
        },
        metadata: withAuditSubject(user, {
          minutes: SNOOZE_MINUTES,
          snoozeToken: now.toISOString(),
        }),
      });

      return {
        kind: 'SNOOZED' as const,
        now,
        governing: after,
        refreshed: await this.refreshedTickets(tx, scope, [...pushedIds]),
        orderRef: await this.orderRef(tx, scope, orderId),
      };
    });

    if (done.kind === 'ALREADY_SNOOZED') {
      return {
        orderId,
        outcome: 'ALREADY_SNOOZED',
        dueAt: done.governing.dueAt.toISOString(),
        deadlineAt: done.governing.deadlineAt.toISOString(),
        snoozeToken: null,
        serverNow: done.now.toISOString(),
      };
    }

    this.publishClockChange(
      scope,
      done.refreshed,
      done.orderRef,
      'READY_SNOOZED',
    );
    return {
      orderId,
      outcome: 'SNOOZED',
      dueAt: done.governing.dueAt.toISOString(),
      deadlineAt: done.governing.deadlineAt.toISOString(),
      snoozeToken: done.now.toISOString(),
      serverNow: done.now.toISOString(),
    };
  }

  // ===== Desfazer o +5 =======================================================

  /**
   * VOLTA O ULTIMO +5. O `snoozeToken` e o instante gravado em
   * `readySnoozedAt`; as vivas com esse instante voltam ao "deve" de antes
   * (`readySnoozedFromAt`) e os dois campos do +5 ficam nulos.
   *  - nenhuma viva com o token (outro +5 passou por cima, ou ficou pronto):
   *    409 `ORDER_READY_SNOOZE_UNDO_STALE`;
   *  - mais de 15 s depois do +5: 409 `ORDER_READY_SNOOZE_UNDO_EXPIRED`.
   * Status e prazo NUNCA mudam.
   */
  async undoSnooze(
    user: JwtPayload,
    permissions: readonly string[],
    orderId: string,
    dto: UndoSnoozeOrderReadyDto,
  ): Promise<UndoSnoozeOrderReadyResult> {
    const scope = this.scopeOf(user);
    const may = new Set(permissions);
    const token = new Date(dto.snoozeToken);
    if (!Number.isFinite(token.getTime())) {
      throw new BadRequestException('snoozeToken inválido.');
    }

    const done = await this.inReadyTransaction(async (tx) => {
      const order = await this.lockOrderForReady(tx, scope, orderId);
      const now = new Date();
      await this.refuseIfCancelled(tx, scope, order);

      const snoozed = await tx.kitchenTicket.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          orderId,
          status: { in: LIVE_TICKET_STATUSES },
          readySnoozedAt: token,
        },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          readyDueAt: true,
          readySnoozedFromAt: true,
          kitchenStation: { select: { type: true } },
        },
      });
      if (snoozed.length === 0) {
        throw new ConflictException({
          code: ORDER_READY_CODES.undoStale,
          message: 'Este pedido mudou em outro aparelho. Confira de novo.',
        });
      }
      if (now.getTime() - token.getTime() > SNOOZE_UNDO_WINDOW_MS) {
        throw new ConflictException({
          code: ORDER_READY_CODES.undoExpired,
          message: 'Passou o tempo de desfazer.',
        });
      }
      this.refuseIfStationForbidden(
        snoozed.map((ticket) => ({
          scope: ticketScopeOfStation(ticket.kitchenStation.type),
        })),
        may,
      );

      const restored: Array<{ id: string; from: Date; to: Date }> = [];
      for (const ticket of snoozed) {
        const previous = ticket.readySnoozedFromAt;
        if (!previous || !ticket.readyDueAt) throw readyConcurrent();
        const claimed = await tx.kitchenTicket.updateMany({
          where: {
            id: ticket.id,
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            orderId,
            status: { in: LIVE_TICKET_STATUSES },
            readySnoozedAt: token,
          },
          data: {
            readyDueAt: previous,
            readySnoozedAt: null,
            readySnoozedFromAt: null,
          },
        });
        if (claimed.count !== 1) throw readyConcurrent();
        restored.push({ id: ticket.id, from: ticket.readyDueAt, to: previous });
      }

      const governing = governingClock(
        await this.liveTickets(tx, user, orderId),
      );

      await this.auditLogService.createWithin(tx, {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        userId: effectiveActorId(user),
        action: 'kitchen.order_ready_snooze_undone',
        entity: 'Order',
        entityId: orderId,
        before: {
          tickets: restored.map((entry) => ({
            id: entry.id,
            readyDueAt: entry.from.toISOString(),
          })),
        },
        after: {
          dueAt: iso(governing?.dueAt),
          tickets: restored.map((entry) => ({
            id: entry.id,
            readyDueAt: entry.to.toISOString(),
          })),
        },
        metadata: withAuditSubject(user, {
          snoozeToken: token.toISOString(),
        }),
      });

      return {
        now,
        governing,
        refreshed: await this.refreshedTickets(
          tx,
          scope,
          restored.map((entry) => entry.id),
        ),
        orderRef: await this.orderRef(tx, scope, orderId),
      };
    });

    this.publishClockChange(
      scope,
      done.refreshed,
      done.orderRef,
      'READY_SNOOZE_UNDONE',
    );
    return {
      orderId,
      outcome: 'UNDONE',
      dueAt: iso(done.governing?.dueAt),
      serverNow: done.now.toISOString(),
    };
  }

  // ===== Trava e recusas =====================================================

  /**
   * A TRAVA DAS TRES ESCRITAS, nesta ordem:
   *  1. le o `lock_timeout` de agora (na mesma leitura que prova que o pedido
   *     existe na conta e filial; sem linha, 404) e poe 500 ms;
   *  2. `FOR UPDATE` no pedido;
   *  3. `FOR UPDATE` nas comandas vivas do pedido, por id;
   *  4. devolve o `lock_timeout` de antes: o resto da transacao (estoque,
   *     comandos) nao herda os 500 ms.
   * Trava que nao vem, impasse e disputa viram 409 `ORDER_READY_CONCURRENT`.
   */
  private async lockOrderForReady(
    tx: Prisma.TransactionClient,
    scope: Scope,
    orderId: string,
  ): Promise<LockedOrder> {
    const saved = await tx.$queryRaw<Array<{ lockTimeout: string }>>(
      Prisma.sql`
        SELECT current_setting('lock_timeout') AS "lockTimeout"
        FROM "Order"
        WHERE "id" = ${orderId}
          AND "tenantId" = ${scope.tenantId}
          AND "branchId" = ${scope.branchId}
      `,
    );
    if (saved.length === 0) throw orderNotFound();

    // Literal no texto (a guarda de tenant so aceita `SET LOCAL` com duracao
    // literal); `Prisma.raw` so evita duas fontes para os 500 ms.
    await tx.$executeRaw(
      Prisma.sql`SET LOCAL lock_timeout = ${Prisma.raw(
        `'${ORDER_READY_LOCK_TIMEOUT}'`,
      )}`,
    );

    let locked: Array<{ id: string; status: OrderStatus }>;
    try {
      locked = await tx.$queryRaw<Array<{ id: string; status: OrderStatus }>>(
        Prisma.sql`
          SELECT "id", "status"
          FROM "Order"
          WHERE "id" = ${orderId}
            AND "tenantId" = ${scope.tenantId}
            AND "branchId" = ${scope.branchId}
          FOR UPDATE
        `,
      );
      if (locked.length > 0) {
        await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`
            SELECT "id"
            FROM "KitchenTicket"
            WHERE "orderId" = ${orderId}
              AND "tenantId" = ${scope.tenantId}
              AND "branchId" = ${scope.branchId}
              AND "status" IN ('OPEN', 'IN_PREPARATION')
            ORDER BY "id"
            FOR UPDATE
          `,
        );
      }
    } catch (error) {
      if (isReadyLockConflict(error)) throw readyConcurrent();
      throw error;
    }
    if (locked.length === 0) throw orderNotFound();

    await tx.$queryRaw<Array<{ lockTimeout: string }>>(
      Prisma.sql`
        SELECT set_config('lock_timeout', ${restorableLockTimeout(
          saved[0].lockTimeout,
        )}, true) AS "lockTimeout"
      `,
    );
    return { id: locked[0].id, status: locked[0].status };
  }

  /** Recusa 2: o pedido (ou o vinculo do parceiro) foi cancelado. */
  private async refuseIfCancelled(
    tx: Prisma.TransactionClient,
    scope: Scope,
    order: LockedOrder,
  ) {
    const cancelled = () =>
      new ConflictException({
        code: ORDER_READY_CODES.cancelled,
        message: 'Este pedido foi cancelado. Nada foi confirmado.',
      });
    if (order.status === OrderStatus.CANCELLED) throw cancelled();
    const link = await tx.channelOrderLink.findFirst({
      where: {
        orderId: order.id,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
      },
      select: { externalStatus: true },
    });
    if (link && PARTNER_CANCELLED_STATUSES.has(link.externalStatus)) {
      throw cancelled();
    }
  }

  /**
   * Recusa 4: apareceu comanda viva que a tela nao via. As da lista que ja
   * nao estao vivas nao sao erro: vale a intersecao.
   */
  private refuseIfTicketsChanged(
    live: ReadonlyArray<{ id: string }>,
    ticketIds: readonly string[],
  ) {
    const asked = new Set(ticketIds);
    if (live.some((ticket) => !asked.has(ticket.id))) {
      throw new ConflictException({
        code: ORDER_READY_CODES.ticketsChanged,
        message: 'Este pedido mudou em outro aparelho. Confira de novo.',
      });
    }
  }

  /** Recusa 5: alguma viva sem relogio (o pedido inteiro fica fora). */
  private refuseIfOffClock(live: ReadonlyArray<LiveTicket>): GoverningClock {
    const governing = governingClock(
      live.map((ticket) => ({
        readyDueAt: ticket.readyDueAt,
        readyDeadlineAt: ticket.readyDeadlineAt,
        stationType: ticket.stationType,
      })),
    );
    if (!governing) {
      throw new ConflictException({
        code: ORDER_READY_CODES.offClock,
        message:
          'Este pedido não usa o tempo de preparo. Marque pronto por praça.',
      });
    }
    return governing;
  }

  /**
   * Recusa 6: cada praca viva cobra a chave dela. O bar pede
   * `bar.item.ready`; todas as outras, `kitchen.item.ready`. A cozinha e
   * conferida primeiro: e a praca que governa o pedido.
   */
  private refuseIfStationForbidden(
    tickets: ReadonlyArray<{ scope: TicketScope }>,
    may: ReadonlySet<string>,
  ) {
    const scopes = new Set(tickets.map((ticket) => ticket.scope));
    if (scopes.has('kitchen') && !may.has('kitchen.item.ready')) {
      throw new ForbiddenException({
        code: ORDER_READY_CODES.stationForbidden,
        message: 'Quem cuida da cozinha confirma.',
        station: 'KITCHEN',
      });
    }
    if (scopes.has('bar') && !may.has('bar.item.ready')) {
      throw new ForbiddenException({
        code: ORDER_READY_CODES.stationForbidden,
        message: 'Quem cuida do bar confirma a bebida.',
        station: 'BAR',
      });
    }
  }

  // ===== Leituras de apoio ===================================================

  /** As comandas vivas, relidas DEPOIS da trava, no formato do nucleo. */
  private liveTickets(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    orderId: string,
  ): Promise<LiveTicket[]> {
    return this.kitchenService.liveReadyTicketsWithin(tx, user, orderId);
  }

  /**
   * As comandas do pedido (menos as canceladas) como a resposta as leva:
   * quem marcou sai pelo NOME, resolvido na leitura e so dentro da conta
   * (o suporte na impersonacao fica `null`). Uma consulta de nomes por
   * chamada.
   */
  private async ticketViews(
    tx: Prisma.TransactionClient,
    scope: Scope,
    orderId: string,
  ): Promise<OrderReadyTicketView[]> {
    const rows = await tx.kitchenTicket.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        orderId,
        status: { not: KitchenTicketStatus.CANCELLED },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        status: true,
        readyAt: true,
        readyHow: true,
        readyById: true,
      },
    });
    const authorIds = [
      ...new Set(
        rows
          .map((row) => row.readyById)
          .filter((id): id is string => typeof id === 'string'),
      ),
    ];
    const authors =
      authorIds.length > 0
        ? await tx.user.findMany({
            where: { id: { in: authorIds }, tenantId: scope.tenantId },
            select: { id: true, name: true },
          })
        : [];
    const nameOf = new Map(authors.map((author) => [author.id, author.name]));
    return rows.map((row) => ({
      id: row.id,
      status: row.status,
      readyAt: iso(row.readyAt),
      readyHow: isReadyHow(row.readyHow) ? row.readyHow : null,
      readyByName: row.readyById ? (nameOf.get(row.readyById) ?? null) : null,
    }));
  }

  /** O pedido como o tempo real o anuncia (so a referencia). */
  private async orderRef(
    tx: Prisma.TransactionClient,
    scope: Scope,
    orderId: string,
  ): Promise<OrderRealtimeRef | null> {
    const order = await tx.order.findFirst({
      where: {
        id: orderId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
      },
      select: {
        id: true,
        code: true,
        status: true,
        origin: true,
        channel: true,
        tableSessionId: true,
        updatedAt: true,
      },
    });
    return order ? orderRealtimeRef(order) : null;
  }

  /** As comandas que o +5 (ou o desfazer) mexeu, como o tempo real as leva. */
  private async refreshedTickets(
    tx: Prisma.TransactionClient,
    scope: Scope,
    ids: readonly string[],
  ): Promise<RefreshedTicket[]> {
    if (ids.length === 0) return [];
    const rows = await tx.kitchenTicket.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id: { in: [...ids] },
      },
      orderBy: { id: 'asc' },
      select: {
        id: true,
        orderId: true,
        kitchenStationId: true,
        status: true,
        priority: true,
        updatedAt: true,
        kitchenStation: { select: { type: true } },
      },
    });
    return rows.map((row) => ({
      ...ticketRealtimeRef(row),
      scope: ticketScopeOfStation(row.kitchenStation.type),
    }));
  }

  // ===== Tempo real (depois do commit) =======================================

  private async publishConfirmed(
    user: JwtPayload,
    scope: Scope,
    core: ReadyCoreResult,
    orderRef: OrderRealtimeRef | null,
  ) {
    await this.kitchenService.publishReadyCommitted(user, core);
    if (orderRef) {
      this.realtimeService.emitToBranch(
        scope.tenantId,
        scope.branchId,
        'order.updated',
        { order: orderRef, reason: 'READY_CONFIRMED' },
      );
    }
  }

  private publishClockChange(
    scope: Scope,
    tickets: readonly RefreshedTicket[],
    orderRef: OrderRealtimeRef | null,
    reason: 'READY_SNOOZED' | 'READY_SNOOZE_UNDONE',
  ) {
    for (const { scope: ticketScope, ...ticket } of tickets) {
      this.realtimeService.emitToBranch(
        scope.tenantId,
        scope.branchId,
        `${ticketScope}.ticket.updated`,
        { ticket },
      );
    }
    if (orderRef) {
      this.realtimeService.emitToBranch(
        scope.tenantId,
        scope.branchId,
        'order.updated',
        { order: orderRef, reason },
      );
    }
  }

  // ===== Transacao ===========================================================

  /**
   * A transacao das escritas. Dentro do recibo HTTP, `$transaction` cai no tx
   * ambiente; fora dele, abre uma. Impasse ou disputa que escape da trava
   * (no estoque, no diario) tambem vira 409, nunca 500.
   */
  private async inReadyTransaction<T>(
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.prisma.$transaction(work);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (isReadyLockConflict(error)) throw readyConcurrent();
      throw error;
    }
  }

  private scopeOf(user: JwtPayload): Scope {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return { tenantId: user.tenantId, branchId: user.branchId };
  }
}
