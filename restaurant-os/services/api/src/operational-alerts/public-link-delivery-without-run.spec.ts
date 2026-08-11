import { AlertsEngineService } from './alerts-engine.service';
import type { AlertInput } from './operational-alerts.service';

type PedidoSemCorrida = {
  id: string;
  code: string | null;
  customerName: string | null;
  createdAt: Date;
};

/** O que este arquivo precisa enxergar do argumento da consulta. */
type ConsultaComEscopo = {
  where: Record<string, unknown>;
  take?: number;
};

type EngineInternals = {
  checkPublicLinkDeliveryWithoutRun(
    ctx: { tenantId: string; branchId: string },
    publicOrderingEnabled: boolean,
    now: Date,
    claim: unknown,
  ): Promise<void>;
};

/**
 * A1 — A VARREDURA QUE ACENDE QUANDO A COMIDA SAI SEM CORRIDA.
 *
 * A metade do lado do aceite (a resposta dizer `deliveryCreated: false`) vive em
 * `public-store/public-order-inbox-delivery-run.spec.ts`. Esta metade e a que
 * sobrevive ao operador que fechou a tela: se ninguem resolveu o endereco na
 * Central, a condicao continua de pe e alguem precisa ser avisado ANTES de a
 * comida ficar pronta.
 *
 * O que estes testes fixam:
 *
 *   1. carencia — o alerta nao dispara no minuto do aceite, senao acenderia na
 *      operacao normal e treinaria o operador a ignorar a lista inteira;
 *   2. janela — pedido de doze horas atras nao e pendencia, e historia;
 *   3. cancelado nao alerta — senao cancelar seria a unica acao que NAO apaga o
 *      aviso, e o operador procuraria endereco para um pedido que nao existe;
 *   4. um alerta POR PEDIDO, que se resolve sozinho quando a corrida nasce;
 *   5. filial sem link publico nao paga consulta nenhuma por varredura.
 */
describe('regra de pedido do link sem corrida (varredura)', () => {
  const ctx = { tenantId: 'tenant-a', branchId: 'branch-a' };
  const agora = new Date('2026-08-11T20:00:00.000Z');

  function build(pedidos: PedidoSemCorrida[] = []) {
    // Duble TIPADO: `jest.fn()` cru devolve `any`, e ler `mock.calls` de um
    // `any` apagaria justamente a afirmacao de que a consulta leva tenant e
    // filial.
    const findMany = jest
      .fn<Promise<PedidoSemCorrida[]>, [ConsultaComEscopo]>()
      .mockResolvedValue(pedidos);
    const prisma = { order: { findMany } };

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

    const run = (publicOrderingEnabled = true) =>
      (service as unknown as EngineInternals).checkPublicLinkDeliveryWithoutRun(
        ctx,
        publicOrderingEnabled,
        agora,
        { tenantId: ctx.tenantId, branchId: ctx.branchId },
      );

    return { prisma, findMany, upsert, resolveStale, run };
  }

  it('nao toca no banco quando a filial nao tem link publico', async () => {
    const { prisma, run, resolveStale } = build();

    await run(false);

    expect(prisma.order.findMany).not.toHaveBeenCalled();
    expect(resolveStale).not.toHaveBeenCalled();
  });

  it('acende um alerta por pedido, nomeando o pedido e o tempo sem corrida', async () => {
    const { run, upsert } = build([
      {
        id: 'pedido-1',
        code: 'P-042',
        customerName: 'Ana',
        createdAt: new Date('2026-08-11T19:45:00.000Z'),
      },
    ]);

    await run();

    expect(upsert).toHaveBeenCalledTimes(1);
    const alerta = upsert.mock.calls[0][1];
    expect(alerta).toMatchObject({
      type: 'PUBLIC_LINK_DELIVERY_WITHOUT_RUN',
      severity: 'CRITICAL',
      entity: 'Order',
      // Por PEDIDO: cada um exige confirmar um endereco diferente na Central.
      entityId: 'pedido-1',
      metadata: { orderCode: 'P-042', minutesWithoutRun: 15 },
    });
    expect(alerta.message).toContain('P-042');
    expect(alerta.message).toContain('Ana');
    expect(alerta.message).toContain('15 min');
  });

  it('a consulta pede a carencia, a janela e a ausencia de corrida — com tenant e filial literais', async () => {
    const { run, findMany } = build();

    await run();

    const where = findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      origin: 'PUBLIC_LINK',
      channel: 'DELIVERY',
      // Sem corrida e a condicao inteira. Filtro de RELACAO, e nao `include`:
      // o que volta continua sendo linha de topo de `Order`.
      delivery: { is: null },
      status: { not: 'CANCELLED' },
    });

    const createdAt = where.createdAt as { gte: Date; lte: Date };
    // Carencia de 10 min: o aceite acabou de acontecer e o operador ainda esta
    // resolvendo o endereco.
    expect(agora.getTime() - createdAt.lte.getTime()).toBe(10 * 60_000);
    // Janela de 12 h: depois disso e historia, e alerta perpetuo treina o
    // operador a ignorar a lista.
    expect(agora.getTime() - createdAt.gte.getTime()).toBe(12 * 3_600_000);
    // A lista existe para ser agida, nao lida.
    expect(findMany.mock.calls[0][0].take).toBe(25);
  });

  it('sem pedido orfao, encerra o que estava aberto e nao cria nada', async () => {
    const { run, upsert, resolveStale } = build([]);

    await run();

    expect(upsert).not.toHaveBeenCalled();
    // Lista de ativos vazia: a corrida nasceu (ou o pedido foi cancelado) e o
    // alerta se fecha sozinho, sem ninguem clicar.
    expect(resolveStale).toHaveBeenCalledWith(
      expect.anything(),
      ['PUBLIC_LINK_DELIVERY_WITHOUT_RUN'],
      [],
    );
  });

  it('o alerta recem-criado nao e encerrado pela mesma varredura', async () => {
    const { run, resolveStale } = build([
      {
        id: 'pedido-1',
        code: 'P-042',
        customerName: 'Ana',
        createdAt: new Date('2026-08-11T19:30:00.000Z'),
      },
      {
        id: 'pedido-2',
        code: null,
        customerName: null,
        createdAt: new Date('2026-08-11T19:31:00.000Z'),
      },
    ]);

    await run();

    expect(resolveStale).toHaveBeenCalledWith(
      expect.anything(),
      ['PUBLIC_LINK_DELIVERY_WITHOUT_RUN'],
      ['pedido-1', 'pedido-2'],
    );
  });

  it('pedido sem codigo e sem nome ainda produz mensagem util', async () => {
    // O `code` e opcional no schema. Uma mensagem com "undefined" no meio e
    // pior que nenhuma: o operador nao consegue nem procurar o pedido.
    const { run, upsert } = build([
      {
        id: 'pedido-2',
        code: null,
        customerName: null,
        createdAt: new Date('2026-08-11T19:30:00.000Z'),
      },
    ]);

    await run();

    const alerta = upsert.mock.calls[0][1];
    expect(alerta.message).toContain('pedido-2');
    expect(alerta.message).toContain('cliente do link');
    expect(alerta.message).not.toContain('undefined');
  });
});
