import type { Server } from 'node:http';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
  type ExecutionContext,
  type INestApplication,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import {
  IntegrationAuthorityMode,
  IntegrationConnectionStatus,
  KitchenTicketStatus,
  OrderChannel,
  OrderOrigin,
  OrderStatus,
  Prisma,
  ProviderCommandStatus,
  ProviderCommandType,
  StationType,
} from '@prisma/client';
import request from 'supertest';
import type {
  AuditLogService,
  CreateAuditLogInput,
} from '../audit/audit.service';
import type {
  AuthenticatedRequest,
  AuthUser,
  JwtPayload,
} from '../auth/auth.types';
import { effectiveActorId } from '../auth/effective-actor';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { PrismaService } from '../database/prisma.service';
import { canonicalizeCommand } from '../domain-events/canonical-command-fingerprint';
import { HttpIdempotencyInterceptor } from '../domain-events/http-idempotency.interceptor';
import { IdempotencyService } from '../domain-events/idempotency.service';
import {
  REQUIRE_IDEMPOTENCY,
  type RequiredIdempotencyPolicy,
} from '../domain-events/require-idempotency.decorator';
import type { ChannelLogisticsEvent } from '../integrations/channel-order-materializer';
import { deriveCommandIdempotencyKey } from '../integrations/provider-command-journal';
import type { RealtimeService } from '../realtime/realtime.service';
import { consumerCancellationRequested } from '../testing/ready-clock-world';
import { UsersService } from '../users/users.service';
import type {
  KitchenService,
  ReadyCoreInput,
  ReadyCoreResult,
  ReadyCoreTicket,
} from './kitchen.service';
import {
  ORDER_READY_IDEMPOTENCY,
  OrderReadyController,
} from './order-ready.controller';
import {
  isReadyLockConflict,
  ORDER_READY_CODES,
  ORDER_READY_LOCK_TIMEOUT,
  OrderReadyService,
  READY_SIGNAL_REQUESTED_BY,
  restorableLockTimeout,
} from './order-ready.service';
import {
  READY_ACTION_PERMISSIONS,
  ReadyActionAuthorityGuard,
} from './ready-action-authority.guard';
import {
  READY_CLOCK_DEFAULTS,
  SNOOZE_MINUTES,
  SNOOZE_UNDO_WINDOW_MS,
  type ReadyHow,
} from './ready-clock';

/**
 * AS ROTAS DO PRONTO PELO TEMPO (onda C, C1, 15/11/2026), em unidade.
 *
 * O servico roda contra dubles TIPADOS da transacao, da cozinha, da
 * auditoria e do tempo real. Os dubles REGISTRAM cada chamada em listas em
 * vez de as assercoes lerem `.mock.calls` (que devolve `any` e conta no
 * orcamento de lint). O aviso ao parceiro NAO e dublado: `readySignalPlan` e
 * `enqueueReadySignalWithin` de verdade leem o pedido, o vinculo e o diario
 * dublados, entao a tabela de 1.4 e provada pela funcao que o servidor usa.
 *
 * O que fica travado aqui:
 *  - a ORDEM das travas (pedido, depois comandas por id) e o `lock_timeout`
 *    de 500 ms posto e devolvido;
 *  - cada recusa com o codigo exato, na ordem fixa da tabela;
 *  - `ALREADY_READY` sem escrita, sem trilha e sem tempo real;
 *  - o `readyHow` pelo relogio do SERVIDOR (o `intent` da tela nao manda);
 *  - o aviso ao parceiro, linha a linha;
 *  - trava, impasse e disputa viram 409;
 *  - o +5 e o desfazer NUNCA escrevem status (proxy que lanca);
 *  - o guarda recusa ANTES de o recibo de idempotencia abrir transacao.
 */

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const ORDER = 'order-1';
const ENTRADA = new Date('2026-11-15T19:00:00.000Z');
const DEVE = new Date('2026-11-15T19:40:00.000Z');
const PRAZO = new Date('2026-11-15T20:00:00.000Z');
const MIN = 60_000;

const COZINHA_PERMS = [
  'order.view',
  'kitchen.item.ready',
  'order.notify_ready',
];
const BAR_PERMS = ['order.view', 'bar.item.ready', 'order.notify_ready'];
const GERENTE_PERMS = [
  'order.view',
  'kitchen.item.ready',
  'bar.item.ready',
  'order.notify_ready',
];

const cozinheira: JwtPayload = {
  sub: 'cozinheira-1',
  tenantId: TENANT,
  branchId: BRANCH,
  email: 'cozinheira@relogio.invalid',
};
/** Sessao de suporte dentro da conta: quem toca de verdade e o suporte. */
const suporte: JwtPayload = { ...cozinheira, act: { sub: 'suporte-1' } };

type LiveTicket = ReadyCoreTicket & { stationType: StationType };

function viva(
  id: string,
  scope: 'kitchen' | 'bar',
  clock: { due: Date | null; deadline: Date | null } = {
    due: DEVE,
    deadline: PRAZO,
  },
): LiveTicket {
  return {
    id,
    orderId: ORDER,
    kitchenStationId: `station-${scope}`,
    status: KitchenTicketStatus.IN_PREPARATION,
    startedAt: ENTRADA,
    readyDueAt: clock.due,
    readyDeadlineAt: clock.deadline,
    scope,
    stationType: scope === 'bar' ? StationType.BAR : StationType.KITCHEN,
    stationName: scope === 'bar' ? 'Bar' : 'Cozinha',
    tableSessionId: null,
    orderItemIds: [`item-${id}`],
  };
}

type Registro = Record<string, unknown>;
type SqlChamada = {
  kind: 'query' | 'execute';
  text: string;
  values: unknown[];
};
type Comando = { type: ProviderCommandType; status: ProviderCommandStatus };

type Sinal = {
  origin?: OrderOrigin;
  channel?: OrderChannel;
  /** `null` = sem vinculo de canal. */
  link?: {
    externalStatus?: string;
    deliveredBy?: string | null;
    preparationStartAt?: Date | null;
    logisticsEvents?: ChannelLogisticsEvent[];
  } | null;
  policy?: IntegrationAuthorityMode;
  /** O status da conexao do vinculo (padrao ACTIVE). */
  connectionStatus?: IntegrationConnectionStatus;
  commands?: Comando[];
};

type Montagem = {
  live?: LiveTicket[];
  /** O status do pedido na trava. */
  orderStatus?: OrderStatus;
  /** O status depois do nucleo (padrao READY). */
  orderAfter?: OrderStatus;
  sinal?: Sinal;
  missingOrder?: boolean;
  lockError?: Error;
  ticketLockError?: Error;
  lockTimeoutBefore?: string;
  /** As comandas com o +5 gravado (para o desfazer). */
  snoozed?: Array<{
    id: string;
    scope: 'kitchen' | 'bar';
    snoozedAt: Date;
    dueAt: Date;
    fromAt: Date;
  }>;
  /** Quem existe NA CONTA (id -> nome); o suporte fica de fora. */
  authors?: Record<string, string>;
  settingsRow?: Registro | null;
  /** Envolve a transacao (o proxy que lanca em escrita de status). */
  wrapTx?: (tx: Registro) => Registro;
};

const LINK_PADRAO = {
  connectionId: 'conn-1',
  merchantRef: 'merchant-1',
  externalId: 'ext-1',
};

function politica(mode: IntegrationAuthorityMode) {
  const sor = mode === IntegrationAuthorityMode.RESTAURANT_OS_SOR;
  return {
    authorityMode: mode,
    ownsOrderLifecycle: sor,
    ownsStockEffects: sor,
    ownsKitchenTickets: sor,
    ownsBilling: false,
    ownsFiscal: false,
  };
}

function montar(opcoes: Montagem = {}) {
  const sql: SqlChamada[] = [];
  const escritas: Array<{ model: string; op: string; args: Registro }> = [];
  const auditorias: CreateAuditLogInput[] = [];
  const nucleo: Array<{
    user: JwtPayload;
    ids: string[];
    hows: ReadyHow[];
    now: Date;
  }> = [];
  const publicados: ReadyCoreResult[] = [];
  const emitidos: Array<{ event: string; data: unknown }> = [];
  const upserts: Registro[] = [];
  const sequencia: string[] = [];
  const estado = { nucleoRodou: false };
  const live = opcoes.live ?? [viva('comanda-cozinha', 'kitchen')];
  const sinal: Sinal = opcoes.sinal ?? {
    origin: OrderOrigin.INTERNAL,
    channel: OrderChannel.TAKEAWAY,
    link: null,
  };
  const origin = sinal.origin ?? OrderOrigin.IFOOD;
  const channel = sinal.channel ?? OrderChannel.DELIVERY;
  const link =
    sinal.link === null
      ? null
      : {
          ...LINK_PADRAO,
          externalStatus: sinal.link?.externalStatus ?? 'CONFIRMED',
          deliveredBy:
            sinal.link?.deliveredBy !== undefined
              ? sinal.link.deliveredBy
              : 'IFOOD',
          preparationStartAt: sinal.link?.preparationStartAt ?? null,
          logisticsEvents: sinal.link?.logisticsEvents ?? [],
          connection: {
            status:
              sinal.connectionStatus ?? IntegrationConnectionStatus.ACTIVE,
            authorityPolicies: [
              politica(
                sinal.policy ?? IntegrationAuthorityMode.RESTAURANT_OS_SOR,
              ),
            ],
          },
        };
  const authors = opcoes.authors ?? { 'cozinheira-1': 'Cozinheira do teste' };

  const statusDoPedido = () =>
    estado.nucleoRodou
      ? (opcoes.orderAfter ?? OrderStatus.READY)
      : (opcoes.orderStatus ?? OrderStatus.IN_PREPARATION);

  const txBase: Registro = {
    $queryRaw: jest.fn((query: Prisma.Sql) => {
      const text = query.strings.join('?');
      sql.push({ kind: 'query', text, values: [...query.values] });
      if (text.includes('current_setting')) {
        return Promise.resolve(
          opcoes.missingOrder
            ? []
            : [{ lockTimeout: opcoes.lockTimeoutBefore ?? '0' }],
        );
      }
      if (text.includes('FROM "Order"') && text.includes('FOR UPDATE')) {
        if (opcoes.lockError) return Promise.reject(opcoes.lockError);
        return Promise.resolve([
          {
            id: ORDER,
            status: opcoes.orderStatus ?? OrderStatus.IN_PREPARATION,
          },
        ]);
      }
      if (text.includes('FROM "KitchenTicket"')) {
        if (opcoes.ticketLockError) {
          return Promise.reject(opcoes.ticketLockError);
        }
        return Promise.resolve(live.map((ticket) => ({ id: ticket.id })));
      }
      if (text.includes('set_config')) {
        return Promise.resolve([{ lockTimeout: query.values[0] }]);
      }
      return Promise.reject(new Error(`SQL inesperado: ${text}`));
    }),
    $executeRaw: jest.fn((query: Prisma.Sql) => {
      sql.push({
        kind: 'execute',
        text: query.strings.join('?'),
        values: [...query.values],
      });
      return Promise.resolve(0);
    }),
    channelOrderLink: {
      findFirst: jest.fn(() =>
        Promise.resolve(link ? { externalStatus: link.externalStatus } : null),
      ),
    },
    kitchenTicket: {
      findMany: jest.fn(
        (args: { where?: Registro; select?: Registro }): Promise<unknown[]> => {
          const select = args.select ?? {};
          if ('readySnoozedFromAt' in select) {
            const token = args.where?.readySnoozedAt;
            return Promise.resolve(
              (opcoes.snoozed ?? [])
                .filter(
                  (row) =>
                    token instanceof Date &&
                    row.snoozedAt.getTime() === token.getTime(),
                )
                .map((row) => ({
                  id: row.id,
                  readyDueAt: row.dueAt,
                  readySnoozedFromAt: row.fromAt,
                  kitchenStation: {
                    type:
                      row.scope === 'bar'
                        ? StationType.BAR
                        : StationType.KITCHEN,
                  },
                })),
            );
          }
          if ('priority' in select) {
            const ids = (args.where?.id as { in?: string[] } | undefined)?.in;
            return Promise.resolve(
              (ids ?? []).map((id) => ({
                id,
                orderId: ORDER,
                kitchenStationId: 'station',
                status: KitchenTicketStatus.IN_PREPARATION,
                priority: 0,
                updatedAt: ENTRADA,
                kitchenStation: {
                  type: id.includes('bar')
                    ? StationType.BAR
                    : StationType.KITCHEN,
                },
              })),
            );
          }
          // As comandas da resposta (quem marcou, como e quando).
          return Promise.resolve(
            live.map((ticket) => ({
              id: ticket.id,
              status: estado.nucleoRodou
                ? KitchenTicketStatus.READY
                : ticket.status,
              readyAt: estado.nucleoRodou ? new Date() : null,
              readyHow: estado.nucleoRodou ? 'TIME_CONFIRMED' : null,
              readyById: estado.nucleoRodou
                ? nucleo[0]?.user
                  ? effectiveActorId(nucleo[0].user)
                  : null
                : null,
            })),
          );
        },
      ),
      updateMany: jest.fn((args: Registro) => {
        escritas.push({ model: 'kitchenTicket', op: 'updateMany', args });
        return Promise.resolve({ count: 1 });
      }),
    },
    user: {
      findMany: jest.fn((args: { where: { id: { in: string[] } } }) =>
        Promise.resolve(
          args.where.id.in
            .filter((id) => id in authors)
            .map((id) => ({ id, name: authors[id] })),
        ),
      ),
    },
    order: {
      findFirst: jest.fn(() =>
        Promise.resolve({
          id: ORDER,
          code: 'A1',
          status: statusDoPedido(),
          origin,
          channel,
          tableSessionId: null,
          updatedAt: ENTRADA,
          channelLink: link,
        }),
      ),
    },
    providerCommandJournal: {
      findMany: jest.fn(() =>
        Promise.resolve(
          (sinal.commands ?? []).map((command, index) => ({
            id: `cmd-${index}`,
            type: command.type,
            status: command.status,
            createdAt: new Date(ENTRADA.getTime() - index * MIN),
            lastError: null,
            abandonReason: null,
          })),
        ),
      ),
      // A escrita do diario e o `createMany` com `skipDuplicates` (o
      // `INSERT ... ON CONFLICT DO NOTHING`, 16/11/2026). `upserts` guarda
      // cada linha gravada como { create, skipDuplicates }; o nome e o
      // rotulo 'upsert' da sequencia sao de antes.
      createMany: jest.fn(
        (args: { data: Registro[]; skipDuplicates?: boolean }) => {
          for (const row of args.data) {
            upserts.push({ create: row, skipDuplicates: args.skipDuplicates });
          }
          sequencia.push('upsert');
          return Promise.resolve({ count: args.data.length });
        },
      ),
    },
    integrationConnection: {
      findUniqueOrThrow: jest.fn(() =>
        Promise.resolve({
          tenantId: TENANT,
          branchId: BRANCH,
          executionRevision: 1,
          provider: origin === OrderOrigin.IFOOD ? 'ifood' : '99food',
        }),
      ),
    },
    integrationExternalRecord: {
      findFirst: jest.fn(() => Promise.resolve({ executionRevision: 1 })),
    },
  };
  const tx = opcoes.wrapTx ? opcoes.wrapTx(txBase) : txBase;

  const prisma = {
    $transaction: jest.fn((work: (client: unknown) => Promise<unknown>) =>
      work(tx).then((value) => {
        sequencia.push('commit');
        return value;
      }),
    ),
    branchSettings: {
      findFirst: jest.fn(() =>
        Promise.resolve(
          opcoes.settingsRow === undefined ? null : opcoes.settingsRow,
        ),
      ),
    },
  };

  const kitchen = {
    liveReadyTicketsWithin: jest.fn(() =>
      Promise.resolve(estado.nucleoRodou ? [] : live),
    ),
    readyTicketsWithin: jest.fn(
      (_tx: unknown, user: JwtPayload, input: ReadyCoreInput) => {
        nucleo.push({
          user,
          ids: input.tickets.map((ticket) => ticket.id),
          hows: input.tickets.map((ticket) => input.howOf(ticket)),
          now: input.now,
        });
        sequencia.push('nucleo');
        estado.nucleoRodou = true;
        const result: ReadyCoreResult = {
          readyById: effectiveActorId(user),
          tickets: input.tickets.map((ticket) => ({
            id: ticket.id,
            orderId: ticket.orderId,
            scope: ticket.scope,
            statusBefore: ticket.status,
            readyHow: input.howOf(ticket),
            readyAt: input.now,
          })),
          orders: [
            { orderId: ORDER, status: opcoes.orderAfter ?? OrderStatus.READY },
          ],
          resolvedOverdueOrderIds: [],
          pendingAudits: [],
        };
        return Promise.resolve(result);
      },
    ),
    publishReadyCommitted: jest.fn(
      (_user: JwtPayload, result: ReadyCoreResult) => {
        publicados.push(result);
        sequencia.push('publicou');
        return Promise.resolve([]);
      },
    ),
  };

  const audit = {
    createWithin: jest.fn((_tx: unknown, input: CreateAuditLogInput) => {
      auditorias.push(input);
      sequencia.push(`trilha:${input.action}`);
      return Promise.resolve({});
    }),
  };

  const realtime = {
    emitToBranch: jest.fn(
      (_tenant: string, _branch: string, event: string, data: unknown) => {
        emitidos.push({ event, data });
        sequencia.push(`emitiu:${event}`);
      },
    ),
  };

  const service = new OrderReadyService(
    prisma as unknown as PrismaService,
    kitchen as unknown as KitchenService,
    audit as unknown as AuditLogService,
    realtime as unknown as RealtimeService,
  );

  return {
    service,
    sql,
    escritas,
    auditorias,
    nucleo,
    publicados,
    emitidos,
    upserts,
    sequencia,
    prisma,
  };
}

/** O codigo do corpo da recusa HTTP (o que a tela le). */
async function recusa(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (
      error instanceof ConflictException ||
      error instanceof ForbiddenException ||
      error instanceof NotFoundException ||
      error instanceof BadRequestException
    ) {
      return {
        status: error.getStatus(),
        body: error.getResponse() as Registro,
      };
    }
    throw error;
  }
  throw new Error('a acao deveria ter sido recusada');
}

/** So o `Date` congela: promessas e timers seguem de verdade. */
function congelarRelogio(at: Date) {
  jest.useFakeTimers({
    now: at,
    doNotFake: [
      'nextTick',
      'queueMicrotask',
      'setImmediate',
      'clearImmediate',
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'hrtime',
      'performance',
    ],
  });
}

function confirmar(
  m: ReturnType<typeof montar>,
  opcoes: {
    user?: JwtPayload;
    permissions?: string[];
    ticketIds?: string[];
    intent?: 'DUE' | 'EARLY';
  } = {},
) {
  return m.service.confirm(
    opcoes.user ?? cozinheira,
    opcoes.permissions ?? GERENTE_PERMS,
    ORDER,
    {
      ticketIds: opcoes.ticketIds ?? ['comanda-cozinha', 'comanda-bar'],
      intent: opcoes.intent ?? 'DUE',
      via: 'card',
    },
  );
}

afterEach(() => {
  jest.useRealTimers();
});

// ===========================================================================

describe('OrderReadyService: a trava do pedido e das comandas', () => {
  it('trava o pedido, depois as comandas vivas por id, com 500 ms postos e o valor de antes devolvido', async () => {
    const m = montar({ lockTimeoutBefore: '2s' });

    await confirmar(m);

    const idx = (pattern: RegExp) =>
      m.sql.findIndex((entry) => pattern.test(entry.text));
    const leitura = idx(/current_setting\('lock_timeout'\)/);
    const poe = idx(/^SET LOCAL lock_timeout = '500ms'$/);
    const pedido = idx(/FROM "Order"[\s\S]*FOR UPDATE/);
    const comandas = idx(
      /FROM "KitchenTicket"[\s\S]*ORDER BY "id"[\s\S]*FOR UPDATE/,
    );
    const devolve = idx(/set_config\('lock_timeout'/);
    expect([leitura, poe, pedido, comandas, devolve].every((i) => i >= 0)).toBe(
      true,
    );
    expect(leitura).toBeLessThan(poe);
    expect(poe).toBeLessThan(pedido);
    expect(pedido).toBeLessThan(comandas);
    expect(comandas).toBeLessThan(devolve);
    expect(m.sql[poe].kind).toBe('execute');
    expect(ORDER_READY_LOCK_TIMEOUT).toBe('500ms');
    // O valor de antes volta, e nada antes da trava ja gravou.
    expect(m.sql[devolve].values).toEqual(['2s']);
    // Toda leitura de linha leva conta e filial.
    for (const i of [leitura, pedido, comandas]) {
      expect(m.sql[i].values).toEqual([ORDER, TENANT, BRANCH]);
      expect(m.sql[i].text).toMatch(/"tenantId" = \?/);
      expect(m.sql[i].text).toMatch(/"branchId" = \?/);
    }
    expect(m.sql[comandas].text).toMatch(
      /"status" IN \('OPEN', 'IN_PREPARATION'\)/,
    );
  });

  it('pedido fora da conta e filial: 404 ORDER_NOT_FOUND, sem por trava nem gravar', async () => {
    const m = montar({ missingOrder: true });

    const { status, body } = await recusa(confirmar(m));

    expect(status).toBe(404);
    expect(body).toMatchObject({ code: ORDER_READY_CODES.notFound });
    expect(m.sql.some((entry) => entry.kind === 'execute')).toBe(false);
    expect(m.nucleo).toHaveLength(0);
    expect(m.auditorias).toHaveLength(0);
  });

  const conflitos: Array<[string, Error]> = [
    ['55P03 direto', Object.assign(new Error('lock'), { code: '55P03' })],
    ['40P01 direto', Object.assign(new Error('deadlock'), { code: '40P01' })],
    [
      'P2034 do Prisma',
      new Prisma.PrismaClientKnownRequestError('write conflict', {
        code: 'P2034',
        clientVersion: 'teste',
      }),
    ],
    [
      'P2010 com meta.code 40P01',
      new Prisma.PrismaClientKnownRequestError('raw failed', {
        code: 'P2010',
        clientVersion: 'teste',
        meta: { code: '40P01' },
      }),
    ],
    [
      'P2010 com o erro do adaptador (55P03)',
      new Prisma.PrismaClientKnownRequestError('raw failed', {
        code: 'P2010',
        clientVersion: 'teste',
        meta: {
          driverAdapterError: {
            cause: { originalCode: '55P03', kind: 'postgres' },
          },
        },
      }),
    ],
  ];

  it.each(conflitos)(
    'trava do pedido que nao vem (%s): 409 ORDER_READY_CONCURRENT, sem gravar',
    async (_nome, erro) => {
      const m = montar({ lockError: erro });

      const { status, body } = await recusa(confirmar(m));

      expect(status).toBe(409);
      expect(body).toMatchObject({ code: ORDER_READY_CODES.concurrent });
      expect(m.nucleo).toHaveLength(0);
      expect(m.auditorias).toHaveLength(0);
      expect(m.upserts).toHaveLength(0);
    },
  );

  it('trava das comandas que nao vem tambem vira 409', async () => {
    const m = montar({
      ticketLockError: Object.assign(new Error('lock'), { code: '55P03' }),
    });

    const { status, body } = await recusa(confirmar(m));

    expect(status).toBe(409);
    expect(body).toMatchObject({ code: ORDER_READY_CODES.concurrent });
  });

  it('erro que nao e de trava sobe como veio (nunca vira 409 mentiroso)', async () => {
    const boom = new Error('boom');
    const m = montar({ lockError: boom });

    await expect(confirmar(m)).rejects.toBe(boom);
  });

  it('isReadyLockConflict reconhece as formas do erro e mais nenhuma', () => {
    for (const [, erro] of conflitos) {
      expect(isReadyLockConflict(erro)).toBe(true);
    }
    expect(
      isReadyLockConflict({
        code: 'P2034',
        meta: {
          driverAdapterError: { cause: { kind: 'TransactionWriteConflict' } },
        },
      }),
    ).toBe(true);
    expect(isReadyLockConflict(new Error('outra coisa'))).toBe(false);
    expect(isReadyLockConflict({ code: '23505' })).toBe(false);
    expect(isReadyLockConflict(null)).toBe(false);
  });

  it('restorableLockTimeout devolve as formas do Postgres e cai em 0 no resto', () => {
    for (const valor of ['0', '500ms', '2s', '1min', '1h', '1d']) {
      expect(restorableLockTimeout(valor)).toBe(valor);
    }
    expect(restorableLockTimeout(' 2s ')).toBe('2s');
    expect(restorableLockTimeout('dois segundos')).toBe('0');
    expect(restorableLockTimeout(undefined)).toBe('0');
  });
});

// ===========================================================================

describe('OrderReadyService.confirm: a ordem fixa das recusas', () => {
  it('2. pedido CANCELLED: 409 ORDER_READY_CANCELLED antes de olhar comanda', async () => {
    const m = montar({ orderStatus: OrderStatus.CANCELLED, live: [] });

    const { status, body } = await recusa(confirmar(m));

    expect(status).toBe(409);
    expect(body).toMatchObject({
      code: ORDER_READY_CODES.cancelled,
      message: 'Este pedido foi cancelado. Nada foi confirmado.',
    });
  });

  it.each(['CAN', 'CANCELLED'])(
    '2. vinculo do parceiro %s: 409 ORDER_READY_CANCELLED',
    async (externalStatus) => {
      const m = montar({
        sinal: { link: { externalStatus } },
      });

      const { status, body } = await recusa(confirmar(m));

      expect(status).toBe(409);
      expect(body).toMatchObject({ code: ORDER_READY_CODES.cancelled });
      expect(m.nucleo).toHaveLength(0);
    },
  );

  it('3. nenhuma comanda viva: 200 ALREADY_READY sem escrita, sem trilha e sem tempo real (antes de CHANGED e OFF_CLOCK)', async () => {
    const m = montar({ live: [], orderStatus: OrderStatus.READY });

    const result = await confirmar(m, { ticketIds: ['comanda-que-sumiu'] });

    expect(result).toMatchObject({
      orderId: ORDER,
      outcome: 'ALREADY_READY',
      orderStatus: OrderStatus.READY,
      channelNotice: 'NONE',
    });
    expect(m.nucleo).toHaveLength(0);
    expect(m.escritas).toHaveLength(0);
    expect(m.auditorias).toHaveLength(0);
    expect(m.upserts).toHaveLength(0);
    expect(m.emitidos).toHaveLength(0);
    expect(m.publicados).toHaveLength(0);
  });

  it('4. comanda viva fora da lista: 409 TICKETS_CHANGED, antes de OFF_CLOCK', async () => {
    const m = montar({
      live: [
        viva('comanda-cozinha', 'kitchen'),
        viva('comanda-acrescimo', 'kitchen', { due: null, deadline: null }),
      ],
    });

    const { status, body } = await recusa(
      confirmar(m, { ticketIds: ['comanda-cozinha'] }),
    );

    expect(status).toBe(409);
    expect(body).toMatchObject({
      code: ORDER_READY_CODES.ticketsChanged,
      message: 'Este pedido mudou em outro aparelho. Confira de novo.',
    });
    expect(m.nucleo).toHaveLength(0);
  });

  it('4. comandas da lista que ja nao estao vivas nao sao erro: vale a intersecao', async () => {
    const m = montar({ live: [viva('comanda-cozinha', 'kitchen')] });

    const result = await confirmar(m, {
      ticketIds: ['comanda-cozinha', 'comanda-bar-ja-pronta'],
    });

    expect(result.outcome).toBe('CONFIRMED');
    expect(m.nucleo[0].ids).toEqual(['comanda-cozinha']);
  });

  it('5. alguma viva sem relogio: 409 OFF_CLOCK, antes da praca', async () => {
    const m = montar({
      live: [
        viva('comanda-cozinha', 'kitchen'),
        viva('comanda-bar', 'bar', { due: null, deadline: null }),
      ],
    });

    // A Cozinha nao pode o bar, mas o pedido fora do relogio responde antes.
    const { status, body } = await recusa(
      confirmar(m, { permissions: COZINHA_PERMS }),
    );

    expect(status).toBe(409);
    expect(body).toMatchObject({
      code: ORDER_READY_CODES.offClock,
      message:
        'Este pedido não usa o tempo de preparo. Marque pronto por praça.',
    });
  });

  it('6. a Cozinha com o bar vivo: 403 de praca BAR', async () => {
    const m = montar({
      live: [viva('comanda-cozinha', 'kitchen'), viva('comanda-bar', 'bar')],
    });

    const { status, body } = await recusa(
      confirmar(m, { permissions: COZINHA_PERMS }),
    );

    expect(status).toBe(403);
    expect(body).toMatchObject({
      code: ORDER_READY_CODES.stationForbidden,
      station: 'BAR',
      message: 'Quem cuida do bar confirma a bebida.',
    });
    expect(m.nucleo).toHaveLength(0);
  });

  it('6. o Bar com a cozinha viva: 403 de praca KITCHEN', async () => {
    const m = montar({
      live: [viva('comanda-cozinha', 'kitchen'), viva('comanda-bar', 'bar')],
    });

    const { status, body } = await recusa(
      confirmar(m, { permissions: BAR_PERMS }),
    );

    expect(status).toBe(403);
    expect(body).toMatchObject({
      code: ORDER_READY_CODES.stationForbidden,
      station: 'KITCHEN',
      message: 'Quem cuida da cozinha confirma.',
    });
  });

  it('6. bebida ja pronta (so a cozinha viva): a Cozinha confirma', async () => {
    const m = montar({ live: [viva('comanda-cozinha', 'kitchen')] });

    const result = await confirmar(m, { permissions: COZINHA_PERMS });

    expect(result.outcome).toBe('CONFIRMED');
  });
});

// ===========================================================================

describe('OrderReadyService.confirm: grava pelo relogio do servidor', () => {
  it('o readyHow sai do relogio do servidor, nao do intent da tela (19:39:59 com o deve 19:40 e EARLY)', async () => {
    congelarRelogio(new Date(DEVE.getTime() - 1_000));
    const m = montar({
      live: [
        viva('comanda-cozinha', 'kitchen'),
        viva('comanda-bar', 'bar', {
          due: new Date(ENTRADA.getTime() + 10 * MIN),
          deadline: new Date(ENTRADA.getTime() + 10 * MIN),
        }),
      ],
    });

    await confirmar(m, { intent: 'DUE' });

    expect(m.nucleo).toHaveLength(1);
    expect(m.nucleo[0].hows).toEqual(['EARLY', 'TIME_CONFIRMED']);
    expect(m.nucleo[0].now.getTime()).toBe(DEVE.getTime() - 1_000);
    const trilha = m.auditorias.find(
      (entry) => entry.action === 'kitchen.order_ready_confirmed',
    );
    expect(trilha).toMatchObject({
      entity: 'Order',
      entityId: ORDER,
      after: {
        tickets: [
          { id: 'comanda-cozinha', readyHow: 'EARLY' },
          { id: 'comanda-bar', readyHow: 'TIME_CONFIRMED' },
        ],
        orderStatus: OrderStatus.READY,
      },
      metadata: { intent: 'DUE', via: 'card', channelNotice: 'NONE' },
    });
  });

  it('no instante do deve (19:40:00) ja conta como no tempo, mesmo com intent EARLY', async () => {
    congelarRelogio(DEVE);
    const m = montar();

    await confirmar(m, { intent: 'EARLY', ticketIds: ['comanda-cozinha'] });

    expect(m.nucleo[0].hows).toEqual(['TIME_CONFIRMED']);
  });

  it('CONFIRMED: resposta, trilha na transacao e tempo real so depois do commit', async () => {
    const m = montar();

    const result = await confirmar(m, { ticketIds: ['comanda-cozinha'] });

    expect(result).toMatchObject({
      orderId: ORDER,
      outcome: 'CONFIRMED',
      orderStatus: OrderStatus.READY,
      channelNotice: 'NONE',
      tickets: [
        {
          id: 'comanda-cozinha',
          status: KitchenTicketStatus.READY,
          readyHow: 'TIME_CONFIRMED',
          readyByName: 'Cozinheira do teste',
        },
      ],
    });
    expect(typeof result.serverNow).toBe('string');
    expect(m.publicados).toHaveLength(1);
    expect(m.emitidos).toEqual([
      {
        event: 'order.updated',
        data: {
          order: {
            id: ORDER,
            code: 'A1',
            status: OrderStatus.READY,
            origin: OrderOrigin.INTERNAL,
            channel: OrderChannel.TAKEAWAY,
            tableSessionId: null,
            updatedAt: ENTRADA,
          },
          reason: 'READY_CONFIRMED',
        },
      },
    ]);
    // O nucleo e a trilha dentro da transacao; o anuncio depois do commit.
    expect(m.sequencia).toEqual([
      'nucleo',
      'trilha:kitchen.order_ready_confirmed',
      'commit',
      'publicou',
      'emitiu:order.updated',
    ]);
  });

  it('impersonacao: a trilha leva o ator (suporte) e o sujeito; o nome do suporte nao sai', async () => {
    const m = montar();

    const result = await confirmar(m, {
      user: suporte,
      ticketIds: ['comanda-cozinha'],
    });

    expect(m.nucleo[0].user).toBe(suporte);
    expect(effectiveActorId(m.nucleo[0].user)).toBe('suporte-1');
    const trilha = m.auditorias.find(
      (entry) => entry.action === 'kitchen.order_ready_confirmed',
    );
    expect(trilha).toMatchObject({
      userId: 'suporte-1',
      metadata: { subjectUserId: 'cozinheira-1' },
    });
    // O autor gravado e o suporte, que nao e da conta: sem nome.
    expect(result.tickets[0].readyByName).toBeNull();
  });
});

// ===========================================================================

describe('OrderReadyService.confirm: o aviso ao parceiro (readySignalPlan)', () => {
  const IFOOD_ENTREGA: Sinal = {
    origin: OrderOrigin.IFOOD,
    channel: OrderChannel.DELIVERY,
    link: { deliveredBy: 'IFOOD' },
  };

  function chaveDoPronto(attemptEpoch = 0) {
    return deriveCommandIdempotencyKey({
      ...LINK_PADRAO,
      type: ProviderCommandType.READY_TO_PICKUP,
      ...(attemptEpoch ? { attemptEpoch } : {}),
    });
  }

  it('iFood com entregador do iFood: IFOOD_COURIER_QUEUED e UMA linha READY_TO_PICKUP pedida pelo pronto confirmado, na mesma transacao', async () => {
    const m = montar({ sinal: IFOOD_ENTREGA });

    const result = await confirmar(m, { ticketIds: ['comanda-cozinha'] });

    expect(result.channelNotice).toBe('IFOOD_COURIER_QUEUED');
    expect(m.upserts).toHaveLength(1);
    expect(m.upserts[0]).toMatchObject({
      create: {
        type: ProviderCommandType.READY_TO_PICKUP,
        requestedBy: READY_SIGNAL_REQUESTED_BY,
        idempotencyKey: chaveDoPronto(),
        tenantId: TENANT,
        branchId: BRANCH,
      },
      skipDuplicates: true,
    });
    expect(READY_SIGNAL_REQUESTED_BY).toBe('pronto-confirmado');
    expect(
      m.auditorias.find(
        (entry) => entry.action === 'channel_order.ready_to_pickup',
      ),
    ).toMatchObject({
      entity: 'Order',
      entityId: ORDER,
      after: { externalId: LINK_PADRAO.externalId },
      metadata: { source: 'pronto-confirmado' },
    });
    // O comando entra ANTES do commit, junto com o pronto.
    expect(m.sequencia.indexOf('upsert')).toBeLessThan(
      m.sequencia.indexOf('commit'),
    );
    expect(m.sequencia.indexOf('nucleo')).toBeLessThan(
      m.sequencia.indexOf('upsert'),
    );
  });

  // Toda linha tem os TRES elementos (o terceiro pode ser `undefined`): o
  // jest-each compara o tamanho da linha com a aridade da funcao, e numa linha
  // com 2 elementos o terceiro parametro vira o callback `done` (o teste
  // recebia uma funcao em `permissions` e esperava o `done` ate estourar).
  const semUmaCondicao: Array<[string, Montagem, string[] | undefined]> = [
    [
      'o pedido nao ficou READY nesta transacao',
      { orderAfter: OrderStatus.PARTIALLY_READY },
      undefined,
    ],
    [
      'o preparo ainda nao foi liberado (agendado)',
      {
        sinal: {
          ...IFOOD_ENTREGA,
          link: {
            deliveredBy: 'IFOOD',
            preparationStartAt: new Date(Date.now() + 60 * MIN),
          },
        },
      },
      undefined,
    ],
    [
      'a matriz nao deixa mandar comando',
      {
        sinal: {
          ...IFOOD_ENTREGA,
          policy: IntegrationAuthorityMode.CONTROL_PLANE_READ,
        },
      },
      undefined,
    ],
    // H2-3 (conta de teste local, 16/11/2026): com a conexao pausada pelo
    // dono, o confirmar prometia o entregador e a linha saia sozinha ao
    // reativar, 77 s depois do toque.
    [
      'a conexao esta pausada pelo dono',
      {
        sinal: {
          ...IFOOD_ENTREGA,
          connectionStatus: IntegrationConnectionStatus.PAUSED,
        },
      },
      undefined,
    ],
    [
      'a conexao foi desconectada',
      {
        sinal: {
          ...IFOOD_ENTREGA,
          connectionStatus: IntegrationConnectionStatus.DISCONNECTED,
        },
      },
      undefined,
    ],
    [
      'o aceite ainda nao foi confirmado no parceiro',
      {
        sinal: {
          ...IFOOD_ENTREGA,
          commands: [
            {
              type: ProviderCommandType.ACCEPT_ORDER,
              status: ProviderCommandStatus.PENDING,
            },
          ],
        },
      },
      undefined,
    ],
    [
      'quem tocou nao tem order.notify_ready',
      {},
      ['order.view', 'kitchen.item.ready'],
    ],
  ];

  it.each(semUmaCondicao)(
    'linha 7 sem uma condicao (%s): MANUAL e nenhuma linha',
    async (_nome, extra, permissions) => {
      const m = montar({ sinal: IFOOD_ENTREGA, ...extra });

      const result = await confirmar(m, {
        ticketIds: ['comanda-cozinha'],
        permissions: permissions ?? GERENTE_PERMS,
      });

      expect(result.channelNotice).toBe('MANUAL');
      expect(m.upserts).toHaveLength(0);
      expect(
        m.auditorias.some(
          (entry) => entry.action === 'channel_order.ready_to_pickup',
        ),
      ).toBe(false);
    },
  );

  it('cliente pediu cancelamento: HELD e nenhuma linha', async () => {
    const m = montar({
      sinal: {
        ...IFOOD_ENTREGA,
        link: {
          deliveredBy: 'IFOOD',
          logisticsEvents: [
            consumerCancellationRequested(new Date(Date.now() - MIN)),
          ],
        },
      },
    });

    const result = await confirmar(m, { ticketIds: ['comanda-cozinha'] });

    expect(result.channelNotice).toBe('HELD');
    expect(m.upserts).toHaveLength(0);
  });

  it('nosso pedido de cancelamento ainda aberto: HELD e nenhuma linha', async () => {
    const m = montar({
      sinal: {
        ...IFOOD_ENTREGA,
        commands: [
          {
            type: ProviderCommandType.REQUEST_CANCELLATION,
            status: ProviderCommandStatus.IN_FLIGHT,
          },
        ],
      },
    });

    const result = await confirmar(m, { ticketIds: ['comanda-cozinha'] });

    expect(result.channelNotice).toBe('HELD');
    expect(m.upserts).toHaveLength(0);
  });

  it('o parceiro ja sabe (RTP por fora): NONE e nenhuma linha', async () => {
    const m = montar({
      sinal: { ...IFOOD_ENTREGA, link: { externalStatus: 'RTP' } },
    });

    const result = await confirmar(m, { ticketIds: ['comanda-cozinha'] });

    expect(result.channelNotice).toBe('NONE');
    expect(m.upserts).toHaveLength(0);
  });

  it('99Food com entregador da 99Food: MANUAL e NUNCA comando daqui', async () => {
    const m = montar({
      sinal: {
        origin: OrderOrigin.NINETYNINE_FOOD,
        channel: OrderChannel.DELIVERY,
        link: { deliveredBy: '99FOOD' },
      },
    });

    const result = await confirmar(m, { ticketIds: ['comanda-cozinha'] });

    expect(result.channelNotice).toBe('MANUAL');
    expect(m.upserts).toHaveLength(0);
  });

  it.each([OrderOrigin.IFOOD, OrderOrigin.NINETYNINE_FOOD])(
    'retirada de marketplace (%s): PARTNER_SWEEP, sem comando direto (a varredura avisa)',
    async (origin) => {
      const m = montar({
        sinal: {
          origin,
          channel: OrderChannel.TAKEAWAY,
          link: { deliveredBy: null },
        },
      });

      const result = await confirmar(m, { ticketIds: ['comanda-cozinha'] });

      expect(result.channelNotice).toBe('PARTNER_SWEEP');
      expect(m.upserts).toHaveLength(0);
    },
  );

  it('entrega com motoboy da loja: ON_DISPATCH, sem comando', async () => {
    const m = montar({
      sinal: { ...IFOOD_ENTREGA, link: { deliveredBy: null } },
    });

    const result = await confirmar(m, { ticketIds: ['comanda-cozinha'] });

    expect(result.channelNotice).toBe('ON_DISPATCH');
    expect(m.upserts).toHaveLength(0);
  });

  it('readyToPickup ja na fila ou ja valeu: IFOOD_COURIER_QUEUED sem linha nova', async () => {
    const m = montar({
      sinal: {
        ...IFOOD_ENTREGA,
        commands: [
          {
            type: ProviderCommandType.READY_TO_PICKUP,
            status: ProviderCommandStatus.SUCCEEDED,
          },
        ],
      },
    });

    const result = await confirmar(m, { ticketIds: ['comanda-cozinha'] });

    expect(result.channelNotice).toBe('IFOOD_COURIER_QUEUED');
    expect(m.upserts).toHaveLength(0);
  });

  it('readyToPickup recusado antes: linha NOVA com o epoch seguinte, e a trilha diz reenvio', async () => {
    const m = montar({
      sinal: {
        ...IFOOD_ENTREGA,
        commands: [
          {
            type: ProviderCommandType.READY_TO_PICKUP,
            status: ProviderCommandStatus.REJECTED,
          },
        ],
      },
    });

    const result = await confirmar(m, { ticketIds: ['comanda-cozinha'] });

    expect(result.channelNotice).toBe('IFOOD_COURIER_QUEUED');
    expect(m.upserts).toHaveLength(1);
    expect(m.upserts[0]).toMatchObject({
      create: { idempotencyKey: chaveDoPronto(1) },
    });
    expect(
      m.auditorias.find(
        (entry) => entry.action === 'channel_order.ready_to_pickup',
      ),
    ).toMatchObject({
      metadata: { source: 'pronto-confirmado', resent: true },
    });
  });

  it('pedido do painel (sem vinculo): NONE', async () => {
    const m = montar();

    const result = await confirmar(m, { ticketIds: ['comanda-cozinha'] });

    expect(result.channelNotice).toBe('NONE');
    expect(m.upserts).toHaveLength(0);
  });
});

// ===========================================================================

const ESCRITAS = new Set([
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
]);
const CAMPOS_PROIBIDOS = [
  'status',
  'readyAt',
  'readyHow',
  'readyById',
  'readyDeadlineAt',
  'startedAt',
];

/**
 * A TRANSACAO QUE LANCA em qualquer escrita fora das colunas do +5: status,
 * `readyAt`, autor e prazo da comanda, qualquer escrita em outro modelo
 * (pedido, item, diario de comandos) e qualquer SQL cru que nao seja o
 * `SET LOCAL` da trava.
 */
function semEscritaDeStatus(tx: Registro): Registro {
  return new Proxy(tx, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (prop === '$executeRaw') {
        return (query: Prisma.Sql) => {
          const text = query.strings.join('?');
          if (!/^SET LOCAL lock_timeout = '500ms'$/.test(text)) {
            throw new Error(`SQL de escrita proibido no +5: ${text}`);
          }
          return (value as (q: Prisma.Sql) => Promise<number>)(query);
        };
      }
      if (
        typeof prop !== 'string' ||
        prop.startsWith('$') ||
        !value ||
        typeof value !== 'object'
      ) {
        return value;
      }
      const model = prop;
      return new Proxy(value, {
        get(delegate, op, inner) {
          const fn = Reflect.get(delegate, op, inner) as unknown;
          if (
            typeof op !== 'string' ||
            !ESCRITAS.has(op) ||
            typeof fn !== 'function'
          ) {
            return fn;
          }
          return (args: { data?: Registro }) => {
            if (model !== 'kitchenTicket') {
              throw new Error(`escrita proibida no +5: ${model}.${op}`);
            }
            const proibidos = Object.keys(args.data ?? {}).filter((campo) =>
              CAMPOS_PROIBIDOS.includes(campo),
            );
            if (proibidos.length > 0) {
              throw new Error(`o +5 tentou gravar ${proibidos.join(', ')}`);
            }
            return (fn as (a: unknown) => Promise<unknown>)(args);
          };
        },
      });
    },
  });
}

describe('OrderReadyService.snooze: +5 min', () => {
  it('E3: empurra o deve para agora + 5 min, sem tocar status nem prazo, e devolve o token', async () => {
    const agora = new Date(DEVE.getTime() + 2 * MIN);
    congelarRelogio(agora);
    const m = montar({ wrapTx: semEscritaDeStatus });

    const result = await m.service.snooze(cozinheira, COZINHA_PERMS, ORDER, {
      ticketIds: ['comanda-cozinha'],
    });

    const novoDeve = new Date(agora.getTime() + SNOOZE_MINUTES * MIN);
    expect(result).toEqual({
      orderId: ORDER,
      outcome: 'SNOOZED',
      dueAt: novoDeve.toISOString(),
      deadlineAt: PRAZO.toISOString(),
      snoozeToken: agora.toISOString(),
      serverNow: agora.toISOString(),
    });
    expect(m.escritas).toHaveLength(1);
    expect(m.escritas[0].args).toEqual({
      where: {
        id: 'comanda-cozinha',
        tenantId: TENANT,
        branchId: BRANCH,
        orderId: ORDER,
        status: {
          in: [KitchenTicketStatus.OPEN, KitchenTicketStatus.IN_PREPARATION],
        },
        readyDueAt: DEVE,
      },
      data: {
        readySnoozedFromAt: DEVE,
        readySnoozedAt: agora,
        readyDueAt: novoDeve,
      },
    });
    expect(m.nucleo).toHaveLength(0);
    expect(m.upserts).toHaveLength(0);
    expect(m.auditorias.map((entry) => entry.action)).toEqual([
      'kitchen.order_ready_snoozed',
    ]);
    expect(m.emitidos.map((entry) => entry.event)).toEqual([
      'kitchen.ticket.updated',
      'order.updated',
    ]);
    expect(m.emitidos[1].data).toMatchObject({ reason: 'READY_SNOOZED' });
    expect(m.sequencia.indexOf('commit')).toBeLessThan(
      m.sequencia.indexOf('emitiu:kitchen.ticket.updated'),
    );
  });

  it('+5 depois do prazo: o deve passa do prazo e o prazo fica intocado', async () => {
    const agora = new Date(PRAZO.getTime() + 10 * MIN);
    congelarRelogio(agora);
    const m = montar({ wrapTx: semEscritaDeStatus });

    const result = await m.service.snooze(cozinheira, COZINHA_PERMS, ORDER, {
      ticketIds: ['comanda-cozinha'],
    });

    expect(new Date(result.dueAt).getTime()).toBeGreaterThan(PRAZO.getTime());
    expect(result.deadlineAt).toBe(PRAZO.toISOString());
  });

  it('outro aparelho ja adiou (deve mais de 30 s no futuro): ALREADY_SNOOZED sem escrita nem trilha', async () => {
    congelarRelogio(new Date(DEVE.getTime() - 31_000));
    const m = montar({ wrapTx: semEscritaDeStatus });

    const result = await m.service.snooze(cozinheira, COZINHA_PERMS, ORDER, {
      ticketIds: ['comanda-cozinha'],
    });

    expect(result).toMatchObject({
      outcome: 'ALREADY_SNOOZED',
      dueAt: DEVE.toISOString(),
      deadlineAt: PRAZO.toISOString(),
      snoozeToken: null,
    });
    expect(m.escritas).toHaveLength(0);
    expect(m.auditorias).toHaveLength(0);
    expect(m.emitidos).toHaveLength(0);
  });

  it('empurra o bar que venceria antes do novo deve; o que ja passa dele fica', async () => {
    const agora = new Date(DEVE.getTime() + MIN);
    congelarRelogio(agora);
    const longe = new Date(agora.getTime() + 30 * MIN);
    // A cozinha governa (o bar nunca governa com cozinha viva), entao o bar
    // de 30 min nao faz o pedido parecer "ja adiado".
    const m = montar({
      wrapTx: semEscritaDeStatus,
      live: [
        viva('comanda-cozinha', 'kitchen'),
        viva('comanda-bar', 'bar', {
          due: new Date(ENTRADA.getTime() + 10 * MIN),
          deadline: new Date(ENTRADA.getTime() + 10 * MIN),
        }),
        viva('comanda-bar-demorada', 'bar', { due: longe, deadline: longe }),
      ],
    });

    await m.service.snooze(cozinheira, GERENTE_PERMS, ORDER, {
      ticketIds: ['comanda-cozinha', 'comanda-bar', 'comanda-bar-demorada'],
    });

    expect(m.escritas.map((entry) => entry.args.where)).toMatchObject([
      { id: 'comanda-cozinha' },
      { id: 'comanda-bar' },
    ]);
  });

  it('sem comanda viva: 409 ORDER_READY_ALREADY_READY', async () => {
    const m = montar({ live: [], wrapTx: semEscritaDeStatus });

    const { status, body } = await recusa(
      m.service.snooze(cozinheira, COZINHA_PERMS, ORDER, {
        ticketIds: ['comanda-cozinha'],
      }),
    );

    expect(status).toBe(409);
    expect(body).toMatchObject({
      code: ORDER_READY_CODES.alreadyReady,
      message: 'Já estava pronto: nada mudou.',
    });
  });

  it('sem a chave da praca viva: 403', async () => {
    const m = montar({
      live: [viva('comanda-bar', 'bar')],
      wrapTx: semEscritaDeStatus,
    });

    const { status, body } = await recusa(
      m.service.snooze(cozinheira, COZINHA_PERMS, ORDER, {
        ticketIds: ['comanda-bar'],
      }),
    );

    expect(status).toBe(403);
    expect(body).toMatchObject({ station: 'BAR' });
  });

  it('comanda viva fora da lista: 409 TICKETS_CHANGED', async () => {
    const m = montar({
      live: [
        viva('comanda-cozinha', 'kitchen'),
        viva('comanda-nova', 'kitchen'),
      ],
      wrapTx: semEscritaDeStatus,
    });

    const { body } = await recusa(
      m.service.snooze(cozinheira, COZINHA_PERMS, ORDER, {
        ticketIds: ['comanda-cozinha'],
      }),
    );

    expect(body).toMatchObject({ code: ORDER_READY_CODES.ticketsChanged });
  });

  it('o proxy pega mesmo: escrita de status na transacao do +5 lanca', () => {
    const tx = semEscritaDeStatus({
      kitchenTicket: { updateMany: () => Promise.resolve({ count: 1 }) },
      order: { updateMany: () => Promise.resolve({ count: 1 }) },
    });
    const kitchenTicket = tx.kitchenTicket as {
      updateMany: (args: Registro) => Promise<unknown>;
    };
    const order = tx.order as {
      updateMany: (args: Registro) => Promise<unknown>;
    };
    expect(() =>
      kitchenTicket.updateMany({ data: { status: 'READY' } }),
    ).toThrow('o +5 tentou gravar status');
    expect(() => order.updateMany({ data: {} })).toThrow(
      'escrita proibida no +5: order.updateMany',
    );
  });
});

describe('OrderReadyService.undoSnooze: desfazer o +5', () => {
  const TOKEN = new Date(DEVE.getTime() + 2 * MIN);
  const NOVO_DEVE = new Date(TOKEN.getTime() + SNOOZE_MINUTES * MIN);
  const ADIADA = {
    id: 'comanda-cozinha',
    scope: 'kitchen' as const,
    snoozedAt: TOKEN,
    dueAt: NOVO_DEVE,
    fromAt: DEVE,
  };

  it('token certo dentro da janela: volta o deve de antes e limpa o +5, sem tocar status', async () => {
    const agora = new Date(TOKEN.getTime() + 2_000);
    congelarRelogio(agora);
    const m = montar({ snoozed: [ADIADA], wrapTx: semEscritaDeStatus });

    const result = await m.service.undoSnooze(
      cozinheira,
      COZINHA_PERMS,
      ORDER,
      {
        snoozeToken: TOKEN.toISOString(),
      },
    );

    expect(result).toMatchObject({
      orderId: ORDER,
      outcome: 'UNDONE',
      serverNow: agora.toISOString(),
    });
    expect(m.escritas).toHaveLength(1);
    expect(m.escritas[0].args).toEqual({
      where: {
        id: 'comanda-cozinha',
        tenantId: TENANT,
        branchId: BRANCH,
        orderId: ORDER,
        status: {
          in: [KitchenTicketStatus.OPEN, KitchenTicketStatus.IN_PREPARATION],
        },
        readySnoozedAt: TOKEN,
      },
      data: {
        readyDueAt: DEVE,
        readySnoozedAt: null,
        readySnoozedFromAt: null,
      },
    });
    expect(m.auditorias.map((entry) => entry.action)).toEqual([
      'kitchen.order_ready_snooze_undone',
    ]);
    expect(m.emitidos[m.emitidos.length - 1].data).toMatchObject({
      reason: 'READY_SNOOZE_UNDONE',
    });
  });

  it('token errado (outro +5 passou por cima): 409 STALE', async () => {
    congelarRelogio(new Date(TOKEN.getTime() + 2_000));
    const m = montar({ snoozed: [ADIADA], wrapTx: semEscritaDeStatus });

    const { status, body } = await recusa(
      m.service.undoSnooze(cozinheira, COZINHA_PERMS, ORDER, {
        snoozeToken: new Date(TOKEN.getTime() - 1_000).toISOString(),
      }),
    );

    expect(status).toBe(409);
    expect(body).toMatchObject({ code: ORDER_READY_CODES.undoStale });
    expect(m.escritas).toHaveLength(0);
  });

  it('depois de 15 s: 409 EXPIRED', async () => {
    congelarRelogio(new Date(TOKEN.getTime() + SNOOZE_UNDO_WINDOW_MS + 1));
    const m = montar({ snoozed: [ADIADA], wrapTx: semEscritaDeStatus });

    const { status, body } = await recusa(
      m.service.undoSnooze(cozinheira, COZINHA_PERMS, ORDER, {
        snoozeToken: TOKEN.toISOString(),
      }),
    );

    expect(status).toBe(409);
    expect(body).toMatchObject({
      code: ORDER_READY_CODES.undoExpired,
      message: 'Passou o tempo de desfazer.',
    });
    expect(m.escritas).toHaveLength(0);
  });

  it('token que nao e data: 400', async () => {
    const m = montar();

    const { status } = await recusa(
      m.service.undoSnooze(cozinheira, COZINHA_PERMS, ORDER, {
        snoozeToken: 'ontem',
      }),
    );

    expect(status).toBe(400);
  });
});

// ===========================================================================

describe('OrderReadyService.clock: a hora do servidor e o modo da filial', () => {
  it('filial sem linha: os padroes do schema, sem gravar nada', async () => {
    const m = montar({ settingsRow: null });

    const result = await m.service.clock(cozinheira);

    expect(result).toMatchObject({
      authority: READY_CLOCK_DEFAULTS.authority,
      counterOnClock: READY_CLOCK_DEFAULTS.counterOnClock,
      overdueAlert: READY_CLOCK_DEFAULTS.overdueAlert,
      lateAfterMinutes: READY_CLOCK_DEFAULTS.lateAfter,
      prepMinutes: {
        min: READY_CLOCK_DEFAULTS.prepMin,
        max: READY_CLOCK_DEFAULTS.prepMax,
      },
      deliveryExtraMinutes: READY_CLOCK_DEFAULTS.deliveryExtra,
      snoozeMinutes: 5,
      snoozeUndoWindowMs: 15_000,
    });
    expect(Number.isFinite(Date.parse(result.serverNow))).toBe(true);
    // O duble do Prisma so tem leitura: qualquer escrita lancaria.
    expect(Object.keys(m.prisma.branchSettings)).toEqual(['findFirst']);
  });

  it('filial com linha: le a faixa, o modo e o aviso dela', async () => {
    const m = montar({
      settingsRow: {
        publicStorePrepMinutesMin: 40,
        publicStorePrepMinutesMax: 60,
        lateOrderThresholdMinutes: 25,
        publicDeliveryExtraMinutes: 10,
        readyClockCounter: true,
        readyAuthority: 'TIME_CONFIRM',
        readyOverdueAlert: 'AFTER_5',
      },
    });

    const result = await m.service.clock(cozinheira);

    expect(result).toMatchObject({
      authority: 'TIME_CONFIRM',
      counterOnClock: true,
      overdueAlert: 'AFTER_5',
      lateAfterMinutes: 25,
      prepMinutes: { min: 40, max: 60 },
      deliveryExtraMinutes: 10,
    });
  });
});

// ===========================================================================

function contexto(authUser?: Partial<AuthUser>): ExecutionContext {
  const req = { authUser } as unknown as AuthenticatedRequest;
  return {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

describe('ReadyActionAuthorityGuard', () => {
  const guard = new ReadyActionAuthorityGuard();

  it('sem authUser (fora da cadeia): 401, nunca passa', () => {
    expect(() => guard.canActivate(contexto())).toThrow(UnauthorizedException);
  });

  it.each([
    ['Garcom', ['order.view', 'order.notify_ready']],
    ['Caixa da Tela de Tudo', ['order.view']],
    ['Visualizador', ['order.view', 'report.view']],
  ])('%s, sem nenhuma chave de pronto: 403', (_nome, permissions) => {
    expect(() =>
      guard.canActivate(contexto({ permissions: [...permissions] })),
    ).toThrow(ForbiddenException);
  });

  it.each(READY_ACTION_PERMISSIONS.map((permission) => [permission]))(
    'com %s passa (a praca e cobrada no servico)',
    (permission) => {
      expect(
        guard.canActivate(
          contexto({ permissions: ['order.view', permission] }),
        ),
      ).toBe(true);
    },
  );
});

describe('OrderReadyController: os metadados das rotas', () => {
  const proto = OrderReadyController.prototype as unknown as Record<
    string,
    object
  >;
  const politicaDe = (handler: string) =>
    Reflect.getMetadata(REQUIRE_IDEMPOTENCY, proto[handler]) as
      RequiredIdempotencyPolicy | undefined;
  const guardsDe = (handler: string) =>
    (Reflect.getMetadata(GUARDS_METADATA, proto[handler]) as
      unknown[] | undefined) ?? [];

  it.each([
    ['confirm', 'order-ready.confirm', ['/body/ticketIds']],
    ['snooze', 'order-ready.snooze', ['/body/ticketIds']],
    ['undoSnooze', 'order-ready.undo-snooze', undefined],
  ])(
    '%s: recibo %s com execucao http e o guarda do pronto',
    (handler, scope, unorderedArrayPaths) => {
      expect(politicaDe(handler)).toMatchObject({
        scope,
        receiptVersion: 1,
        execution: 'http',
      });
      expect(politicaDe(handler)?.unorderedArrayPaths).toEqual(
        unorderedArrayPaths,
      );
      expect(guardsDe(handler)).toContain(ReadyActionAuthorityGuard);
    },
  );

  it('o GET da hora do servidor nao tem recibo nem o guarda das acoes', () => {
    expect(politicaDe('clock')).toBeUndefined();
    expect(guardsDe('clock')).not.toContain(ReadyActionAuthorityGuard);
  });

  it('a mesma lista de comandas em outra ordem e o mesmo comando assinado', () => {
    const assinar = (ticketIds: string[]) =>
      canonicalizeCommand(
        {
          params: { orderId: ORDER },
          query: {},
          body: { ticketIds, intent: 'DUE', via: 'card' },
        },
        {
          unorderedArrayPaths:
            ORDER_READY_IDEMPOTENCY.confirm.unorderedArrayPaths,
        },
      );
    expect(assinar(['a', 'b'])).toBe(assinar(['b', 'a']));
    expect(assinar(['a', 'b'])).not.toBe(assinar(['a']));
  });
});

/**
 * A CADEIA DE VERDADE: guard de sessao dublado, `PermissionGuard` e
 * `ReadyActionAuthorityGuard` reais, e o `HttpIdempotencyInterceptor` real com
 * um kernel que so registra. O Garcom recebe 403 ANTES de o interceptor abrir
 * a transacao do recibo: nenhuma chamada ao kernel, nenhum recibo.
 */
describe('OrderReadyController: o guarda recusa antes do recibo', () => {
  let app: INestApplication<Server>;
  const kernel: Array<{
    scope: string;
    unorderedArrayPaths?: readonly string[];
  }> = [];
  const servico: string[] = [];
  const PAPEIS: Record<string, string[]> = {
    garcom: ['order.view', 'order.notify_ready'],
    caixaTudo: ['order.view'],
    cozinha: COZINHA_PERMS,
  };

  beforeAll(async () => {
    const orderReady = {
      clock: jest.fn(() => Promise.resolve({})),
      confirm: jest.fn(() => {
        servico.push('confirm');
        return Promise.resolve({ outcome: 'CONFIRMED' });
      }),
      snooze: jest.fn(() => {
        servico.push('snooze');
        return Promise.resolve({ outcome: 'SNOOZED' });
      }),
      undoSnooze: jest.fn(() => {
        servico.push('undoSnooze');
        return Promise.resolve({ outcome: 'UNDONE' });
      }),
    };
    const idempotency = {
      runTransactional: jest.fn(
        (options: {
          scope: string;
          unorderedArrayPaths?: readonly string[];
          handler: (context: { id: string }) => Promise<unknown>;
        }) => {
          kernel.push({
            scope: options.scope,
            unorderedArrayPaths: options.unorderedArrayPaths,
          });
          return options.handler({ id: 'cmd-1' });
        },
      ),
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [OrderReadyController],
      providers: [
        { provide: OrderReadyService, useValue: orderReady },
        { provide: IdempotencyService, useValue: idempotency },
        { provide: UsersService, useValue: {} },
        { provide: APP_INTERCEPTOR, useClass: HttpIdempotencyInterceptor },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
          const papel = String(req.headers['x-papel'] ?? 'garcom');
          const user: JwtPayload = {
            sub: `user-${papel}`,
            tenantId: TENANT,
            branchId: BRANCH,
            email: `${papel}@relogio.invalid`,
            authVersion: 1,
          };
          req.user = user;
          req.authUser = {
            id: user.sub,
            tenantId: TENANT,
            branchId: BRANCH,
            email: user.email,
            name: papel,
            authVersion: 1,
            operationalView: 'FULL',
            roles: [papel],
            permissions: PAPEIS[papel] ?? [],
          };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    kernel.length = 0;
    servico.length = 0;
  });

  // O id da rota e uuid (o que nao e vira 404 antes do servico: H4b-1,
  // `order-ready.controller.spec.ts`).
  const ORDER_DA_ROTA = '3f1c2a9e-7b4d-4c1e-9a2f-0d6e8b5c4a17';
  const rotas: Array<[string, string, Registro]> = [
    [
      'confirmar',
      `/kitchen/orders/${ORDER_DA_ROTA}/ready`,
      { ticketIds: ['comanda-cozinha'], intent: 'DUE', via: 'card' },
    ],
    [
      '+5',
      `/kitchen/orders/${ORDER_DA_ROTA}/snooze`,
      { ticketIds: ['comanda-cozinha'] },
    ],
    [
      'desfazer',
      `/kitchen/orders/${ORDER_DA_ROTA}/snooze/undo`,
      { snoozeToken: DEVE.toISOString() },
    ],
  ];

  it.each(rotas)(
    '%s: Garcom e Caixa da Tela de Tudo levam 403 sem abrir o recibo',
    async (_nome, path, body) => {
      for (const papel of ['garcom', 'caixaTudo']) {
        await request(app.getHttpServer())
          .patch(path)
          .set('x-papel', papel)
          .set('Idempotency-Key', 'chave-do-teste-0001')
          .send(body)
          .expect(403);
      }
      expect(kernel).toHaveLength(0);
      expect(servico).toHaveLength(0);
    },
  );

  it('a Cozinha passa e o recibo abre com o escopo e a lista sem ordem', async () => {
    await request(app.getHttpServer())
      .patch(`/kitchen/orders/${ORDER_DA_ROTA}/ready`)
      .set('x-papel', 'cozinha')
      .set('Idempotency-Key', 'chave-do-teste-0002')
      .send({ ticketIds: ['comanda-cozinha'], intent: 'DUE', via: 'card' })
      .expect(200);

    expect(kernel).toEqual([
      {
        scope: 'order-ready.confirm',
        unorderedArrayPaths: ['/body/ticketIds'],
      },
    ]);
    expect(servico).toEqual(['confirm']);
  });
});
