import type { Prisma } from '@prisma/client';
import { AlertsEngineService } from './alerts-engine.service';
import type { AlertInput } from './operational-alerts.service';

type EngineInternals = {
  checkDeliveryPhysicalEffectsPending(
    ctx: { tenantId: string; branchId: string },
    now: Date,
    claim: unknown,
  ): Promise<void>;
};

type LinhaPendente = {
  deliveryId: string;
  orderId: string;
  runId: string | null;
  code: string;
  deliveredAt: Date;
  courierReportedDeliveredAt: Date | null;
  orderStatus: string;
  readyTickets: number;
  readyItems: number;
  dueUnconsumedItems: number;
  orderConcludable: number;
};

/**
 * V3 — A VARREDURA DA ENTREGA QUE ACONTECEU E NAO CONCLUIU POR DENTRO.
 *
 * O nucleo da conclusao fisica ja abre o alerta na transacao do fato quando a
 * regra de estoque recusa a baixa. Esta varredura cobre o resto — a linha
 * legada, de antes da V3 — e, principalmente, FECHA o alerta quando a
 * pendencia some. O que estes testes fixam:
 *
 *   1. o predicado e o do seletor unico, com tenant e filial LITERAIS no SQL e
 *      sem `OR` (o guard de tenant recusaria);
 *   2. um alerta por entrega, CRITICAL, sem dado pessoal;
 *   3. o que ja esta aberto e reconferido PELO ID, sem janela: um alerta que o
 *      nucleo abriu antes da carencia nao e fechado so porque ainda e novo, e
 *      um legado velho nao e fechado so porque saiu da janela.
 */
describe('regra da entrega com efeito fisico pendente (varredura)', () => {
  const ctx = { tenantId: 'tenant-a', branchId: 'branch-a' };
  const agora = new Date('2026-09-27T21:00:00.000Z');

  function linha(overrides: Partial<LinhaPendente> = {}): LinhaPendente {
    return {
      deliveryId: 'entrega-1',
      orderId: 'pedido-1',
      runId: 'corrida-1',
      code: '#D-1042',
      deliveredAt: new Date('2026-09-27T20:40:00.000Z'),
      courierReportedDeliveredAt: new Date('2026-09-27T20:40:00.000Z'),
      orderStatus: 'READY',
      readyTickets: 1,
      readyItems: 2,
      dueUnconsumedItems: 0,
      orderConcludable: 0,
      ...overrides,
    };
  }

  function build(options: {
    recentes?: LinhaPendente[];
    abertos?: string[];
    aindaPendentes?: LinhaPendente[];
  }) {
    const consultas: Prisma.Sql[] = [];
    const respostas = [options.recentes ?? [], options.aindaPendentes ?? []];
    const queryRaw = jest.fn((sql: Prisma.Sql) => {
      consultas.push(sql);
      return Promise.resolve(respostas.shift() ?? []);
    });
    const alertFindMany = jest
      .fn<
        Promise<Array<{ entityId: string | null }>>,
        [{ where: Record<string, unknown> }]
      >()
      .mockResolvedValue(
        (options.abertos ?? []).map((entityId) => ({ entityId })),
      );
    const prisma = {
      $queryRaw: queryRaw,
      operationalAlert: { findMany: alertFindMany },
    };
    const service = new AlertsEngineService(
      { get: jest.fn((_key: string, fallback: unknown) => fallback) } as never,
      prisma as never,
      null as never,
      null as never,
      null as never,
      null as never,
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
      (
        service as unknown as EngineInternals
      ).checkDeliveryPhysicalEffectsPending(ctx, agora, {
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
      });
    return { consultas, alertFindMany, upsert, resolveStale, run };
  }

  it('acende um alerta por entrega pendente, CRITICAL e sem dado pessoal', async () => {
    const h = build({ recentes: [linha()], aindaPendentes: [linha()] });
    await h.run();

    expect(h.upsert).toHaveBeenCalledTimes(1);
    const alerta = h.upsert.mock.calls[0][1];
    expect(alerta).toMatchObject({
      tenantId: ctx.tenantId,
      branchId: ctx.branchId,
      type: 'DELIVERY_PHYSICAL_EFFECT_PENDING',
      severity: 'CRITICAL',
      entity: 'DeliveryOrder',
      entityId: 'entrega-1',
      metadata: {
        deliveryId: 'entrega-1',
        orderId: 'pedido-1',
        deliveryCode: '#D-1042',
        evidence: 'COURIER_REPORT',
        readyTickets: 1,
        readyItems: 2,
        minutesSincePhysical: 20,
      },
    });
    expect(alerta.message).toContain('#D-1042');
    // O nome, o telefone e o endereco do cliente nem sao lidos.
    expect(JSON.stringify(alerta)).not.toMatch(/customer|Cliente|phone/);
  });

  it('o SQL leva tenant e filial LITERAIS, a carencia, a janela — e nenhum OR', async () => {
    const h = build({});
    await h.run();

    const [recentes] = h.consultas;
    const texto = recentes.strings.join('?');
    expect(texto).not.toMatch(/\bOR\b/);
    expect(texto).not.toMatch(/\bUNION\b/);
    expect(texto).toMatch(/d\."tenantId" = \?/);
    expect(texto).toMatch(/d\."branchId" = \?/);
    expect(recentes.values).toContain(ctx.tenantId);
    expect(recentes.values).toContain(ctx.branchId);
    // Carencia de dois minutos e janela de trinta dias, pela hora FISICA.
    expect(recentes.values).toContainEqual(
      new Date(agora.getTime() - 2 * 60_000),
    );
    expect(recentes.values).toContainEqual(
      new Date(agora.getTime() - 30 * 24 * 3_600_000),
    );
  });

  it('fecha o que deixou de pender, reconferindo os abertos PELO ID (sem janela)', async () => {
    const h = build({
      recentes: [],
      // O nucleo abriu o de `entrega-nova` (dentro da carencia) e ha um legado
      // velho aberto; so o legado deixou de pender.
      abertos: ['entrega-nova', 'entrega-velha'],
      aindaPendentes: [linha({ deliveryId: 'entrega-nova' })],
    });
    await h.run();

    const [, reconferencia] = h.consultas;
    expect(reconferencia.values).toEqual(
      expect.arrayContaining(['entrega-nova', 'entrega-velha']),
    );
    expect(h.alertFindMany.mock.calls[0][0].where).toMatchObject({
      tenantId: ctx.tenantId,
      branchId: ctx.branchId,
      type: 'DELIVERY_PHYSICAL_EFFECT_PENDING',
    });
    expect(h.resolveStale).toHaveBeenCalledWith(
      { tenantId: ctx.tenantId, branchId: ctx.branchId },
      ['DELIVERY_PHYSICAL_EFFECT_PENDING'],
      ['entrega-nova'],
    );
  });

  it('sem nada pendente e nada aberto: nenhuma reconsulta, e o que houver se resolve', async () => {
    const h = build({});
    await h.run();
    expect(h.upsert).not.toHaveBeenCalled();
    // O seletor com lista vazia nem vai ao banco.
    expect(h.consultas).toHaveLength(1);
    expect(h.resolveStale).toHaveBeenCalledWith(
      { tenantId: ctx.tenantId, branchId: ctx.branchId },
      ['DELIVERY_PHYSICAL_EFFECT_PENDING'],
      [],
    );
  });
});
