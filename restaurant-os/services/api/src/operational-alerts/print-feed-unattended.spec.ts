import { AlertSeverity } from '@prisma/client';
import { AlertsEngineService } from './alerts-engine.service';
import { PRINT_FEED_UNATTENDED } from './alert.constants';
import type { AlertInput } from './operational-alerts.service';
import {
  summarizePrintFeedWatch,
  type PrintFeedWatchStatus,
} from '../edge-print/print-feed-watch';

/** O que este arquivo precisa enxergar do argumento da consulta. */
type ConsultaComEscopo = { where: Record<string, unknown> };

type EngineInternals = {
  checkPrintFeedUnattended(
    ctx: { tenantId: string; branchId: string },
    now: Date,
    claim: unknown,
  ): Promise<void>;
};

/**
 * A COMANDA QUE NAO SAIU PORQUE NINGUEM ESTAVA COM A ABA ABERTA.
 *
 * A impressao automatica depende de um navegador ligado na impressora — a
 * decisao e do dono e nao esta em teste aqui. O que estes testes fixam e o
 * AVISO que faltava, e principalmente os casos em que ele deve ficar CALADO:
 *
 *   1. ninguem vigiando + nenhuma comanda chegando = silencio (madrugada,
 *      loja fechada; alertar ali treina o operador a ignorar a lista);
 *   2. ninguem vigiando + comanda chegando = alerta, com a janela de chegada
 *      comecando no ultimo batimento conhecido;
 *   3. alguem vigiando = alerta se resolve sozinho, SEM consultar o banco;
 *   4. sem espelho configurado ou com leitura degradada = silencio, porque
 *      "ninguem imprimindo" e "nao consegui perguntar" nao sao a mesma coisa;
 *   5. escalada por volume na MESMA linha da filial;
 *   6. a consulta leva tenant e filial literais e so conta pedido de canal.
 */
describe('regra de impressao automatica desassistida (varredura)', () => {
  const ctx = { tenantId: 'tenant-a', branchId: 'branch-a' };
  const agora = new Date('2026-08-29T20:00:00.000Z');

  function statusDe(overrides: {
    watchers?: Array<{ deviceId: string; atMs: number }>;
    lastBeatAtMs?: number | null;
    configured?: boolean;
    error?: string | null;
  }): PrintFeedWatchStatus {
    return summarizePrintFeedWatch(
      {
        watchers: (overrides.watchers ?? []).map((watcher) => ({
          ...watcher,
          watchingSinceMs: null,
        })),
        lastBeatAtMs: overrides.lastBeatAtMs ?? null,
      },
      agora.getTime(),
      {
        configured: overrides.configured ?? true,
        error: overrides.error ?? null,
      },
    );
  }

  function build(options: {
    status: PrintFeedWatchStatus;
    pending?: number;
  }) {
    // Duble TIPADO: `jest.fn()` cru devolve `any`, e ler `mock.calls` de um
    // `any` apagaria justamente a afirmacao de que a consulta leva tenant e
    // filial.
    const count = jest
      .fn<Promise<number>, [ConsultaComEscopo]>()
      .mockResolvedValue(options.pending ?? 0);
    const prisma = { kitchenTicket: { count } };
    const watch = { status: jest.fn().mockResolvedValue(options.status) };

    const service = new AlertsEngineService(
      { get: jest.fn((_key: string, fallback: unknown) => fallback) } as never,
      prisma as never,
      null as never,
      null as never,
      null as never,
      null as never,
      undefined,
      watch as never,
    );

    const upsert = jest
      .spyOn(
        service as unknown as {
          upsertAlert: (claim: unknown, input: AlertInput) => Promise<void>;
        },
        'upsertAlert',
      )
      .mockResolvedValue(undefined);
    const resolveStale = jest
      .spyOn(
        service as unknown as {
          resolveStaleAlerts: (
            claim: unknown,
            types: string[],
            ids: string[],
          ) => Promise<void>;
        },
        'resolveStaleAlerts',
      )
      .mockResolvedValue(undefined);

    const run = () =>
      (service as unknown as EngineInternals).checkPrintFeedUnattended(
        ctx,
        agora,
        { tenantId: ctx.tenantId, branchId: ctx.branchId },
      );

    return { count, upsert, resolveStale, run, watch };
  }

  it('fica calado quando ninguem vigia mas nada esta chegando', async () => {
    const { upsert, resolveStale, run } = build({
      status: statusDe({ lastBeatAtMs: agora.getTime() - 30 * 60_000 }),
      pending: 0,
    });

    await run();

    expect(upsert).not.toHaveBeenCalled();
    // Resolve em vez de simplesmente calar: se um alerta ficou aberto do
    // movimento anterior, a loja parada e a prova de que ele acabou.
    expect(resolveStale).toHaveBeenCalledWith(
      expect.anything(),
      [PRINT_FEED_UNATTENDED],
      [],
    );
  });

  it('acende quando comanda de canal chega sem ninguem imprimindo', async () => {
    const ultimoBatimento = agora.getTime() - 8 * 60_000;
    const { upsert, count, run } = build({
      status: statusDe({ lastBeatAtMs: ultimoBatimento }),
      pending: 1,
    });

    await run();

    expect(upsert).toHaveBeenCalledTimes(1);
    const [, input] = upsert.mock.calls[0]!;
    expect(input.type).toBe(PRINT_FEED_UNATTENDED);
    expect(input.severity).toBe(AlertSeverity.WARNING);
    // Uma linha por filial: a condicao e da filial, nao de cada comanda.
    expect(input.entity).toBe('Branch');
    expect(input.entityId).toBe(ctx.branchId);
    expect(input.metadata).toMatchObject({
      pendingTickets: 1,
      unattendedForMinutes: 8,
    });

    // A janela comeca no ULTIMO BATIMENTO: comanda impressa antes da queda nao
    // pode entrar na conta e inflar o alerta.
    const [consulta] = count.mock.calls[0]!;
    expect(consulta.where.createdAt).toEqual({
      gte: new Date(ultimoBatimento),
    });
  });

  it('escala para critico quando o volume mostra que e o turno, nao uma comanda', async () => {
    const { upsert, run } = build({
      status: statusDe({ lastBeatAtMs: agora.getTime() - 10 * 60_000 }),
      pending: 3,
    });

    await run();

    const [, input] = upsert.mock.calls[0]!;
    expect(input.severity).toBe(AlertSeverity.CRITICAL);
    // MESMA linha da filial na escalada: senao a central vira carrossel do
    // mesmo aviso a cada varredura.
    expect(input.entityId).toBe(ctx.branchId);
  });

  it('resolve sozinho e nao consulta o banco quando existe aparelho imprimindo', async () => {
    const { upsert, count, resolveStale, run } = build({
      status: statusDe({
        watchers: [{ deviceId: 'caixa-1', atMs: agora.getTime() - 20_000 }],
      }),
      pending: 99,
    });

    await run();

    expect(upsert).not.toHaveBeenCalled();
    expect(count).not.toHaveBeenCalled();
    expect(resolveStale).toHaveBeenCalledWith(
      expect.anything(),
      [PRINT_FEED_UNATTENDED],
      [],
    );
  });

  it('nao inventa diagnostico sem espelho configurado', async () => {
    const { upsert, count, resolveStale, run } = build({
      status: statusDe({ configured: false }),
      pending: 5,
    });

    await run();

    expect(upsert).not.toHaveBeenCalled();
    expect(count).not.toHaveBeenCalled();
    expect(resolveStale).not.toHaveBeenCalled();
  });

  it('nao acende quando a leitura do registro degradou', async () => {
    const { upsert, resolveStale, run } = build({
      status: statusDe({ error: 'PRINT_FEED_WATCH_TIMEOUT' }),
      pending: 5,
    });

    await run();

    expect(upsert).not.toHaveBeenCalled();
    expect(resolveStale).not.toHaveBeenCalled();
  });

  it('conta so comanda de canal, com tenant e filial literais na consulta', async () => {
    const { count, run } = build({
      status: statusDe({ lastBeatAtMs: agora.getTime() - 5 * 60_000 }),
      pending: 2,
    });

    await run();

    const [consulta] = count.mock.calls[0]!;
    expect(consulta.where).toMatchObject({
      tenantId: ctx.tenantId,
      branchId: ctx.branchId,
      order: {
        is: expect.objectContaining({
          tenantId: ctx.tenantId,
          branchId: ctx.branchId,
          origin: { not: 'INTERNAL' },
        }),
      },
    });
  });

  it('pula a checagem inteira quando o registro de vigia nao existe', async () => {
    const count = jest.fn();
    const service = new AlertsEngineService(
      { get: jest.fn((_key: string, fallback: unknown) => fallback) } as never,
      { kitchenTicket: { count } } as never,
      null as never,
      null as never,
      null as never,
      null as never,
    );

    await (service as unknown as EngineInternals).checkPrintFeedUnattended(
      ctx,
      agora,
      {},
    );

    expect(count).not.toHaveBeenCalled();
  });
});
