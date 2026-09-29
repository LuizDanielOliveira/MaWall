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
    /** Uma resposta por lote da reconferencia (o padrao e um lote so). */
    aindaPendentes?: LinhaPendente[] | LinhaPendente[][];
  }) {
    const consultas: Prisma.Sql[] = [];
    const lotes =
      options.aindaPendentes && Array.isArray(options.aindaPendentes[0])
        ? (options.aindaPendentes as LinhaPendente[][])
        : [(options.aindaPendentes ?? []) as LinhaPendente[]];
    const respostas = [options.recentes ?? [], ...lotes];
    const queryRaw = jest.fn((sql: Prisma.Sql) => {
      consultas.push(sql);
      return Promise.resolve(respostas.shift() ?? []);
    });
    const alertFindMany = jest
      .fn<
        Promise<Array<{ entityId: string | null }>>,
        [{ where: Record<string, unknown>; orderBy?: unknown; take?: number }]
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
          upsertAlert: (
            claim: unknown,
            input: AlertInput,
            serialize?: (tx: Prisma.TransactionClient) => Promise<void>,
          ) => Promise<void>;
        },
        'upsertAlert',
      )
      .mockResolvedValue(undefined);
    // "Fecha tudo o que NAO esta na lista" nao pode mais ser o fechamento
    // desta regra: o espiao existe para provar que ninguem o chama.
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
    const fechados: string[][] = [];
    const resolveReconfirmed = jest
      .spyOn(
        service as unknown as {
          resolveReconfirmedAlerts: (
            claim: unknown,
            types: string[],
            entity: string,
            ids: readonly string[],
          ) => Promise<void>;
        },
        'resolveReconfirmedAlerts',
      )
      .mockImplementation(
        (
          _claim: unknown,
          types: string[],
          entity: string,
          ids: readonly string[],
        ) => {
          expect(types).toEqual(['DELIVERY_PHYSICAL_EFFECT_PENDING']);
          expect(entity).toBe('DeliveryOrder');
          fechados.push([...ids]);
          return Promise.resolve();
        },
      );
    const run = () =>
      (
        service as unknown as EngineInternals
      ).checkDeliveryPhysicalEffectsPending(ctx, agora, {
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
      });
    return {
      consultas,
      alertFindMany,
      upsert,
      resolveStale,
      resolveReconfirmed,
      fechados,
      run,
    };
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

  /*
   * A CRIACAO E SERIALIZADA COM O NUCLEO, por entrega (27/09/2026): a
   * varredura entrega ao efeito uma trava de transacao a tomar ANTES de tudo
   * (antes da lease do job e da cerca da filial), com a MESMA identidade que o
   * nucleo usa. A prova de que ela resolve a corrida e no Postgres, em
   * `physical-pending-alert.integration.spec.ts`.
   */
  it('cria o alerta com a trava da entrega, tomada antes de tudo na transacao', async () => {
    const h = build({ recentes: [linha()], aindaPendentes: [linha()] });
    await h.run();

    const serialize = h.upsert.mock.calls[0][2];
    expect(serialize).toEqual(expect.any(Function));
    const travas: Prisma.Sql[] = [];
    await serialize?.({
      $queryRaw: (sql: Prisma.Sql) => {
        travas.push(sql);
        return Promise.resolve([{ locked: false }]);
      },
    } as unknown as Prisma.TransactionClient);
    expect(travas).toHaveLength(1);
    expect(travas[0].strings.join('?')).toBe(
      'SELECT pg_advisory_xact_lock(hashtextextended(?, 0)) IS NULL AS "locked"',
    );
    expect(travas[0].values).toEqual([
      `delivery-physical-effect-pending:${ctx.tenantId}:${ctx.branchId}:entrega-1`,
    ]);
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

  /*
   * "RECENTES" NAO SE ENCHE DE PENDENCIA JA ALERTADA (27/09/2026). O teto de
   * 25 pegava as mais velhas da janela, e as permanentes (alertadas, esperando
   * estoque) o ocupavam para sempre: uma pendencia nova nunca acendia. A
   * entrega com alerta ativo sai de "recentes" — no mesmo SQL, com tenant e
   * filial literais tambem no subselect — e continua reconferida pelo id.
   */
  it('recentes deixa de fora a entrega que ja tem alerta ativo desta regra', async () => {
    const h = build({});
    await h.run();

    const [recentes] = h.consultas;
    const texto = recentes.strings.join('?').replace(/\s+/g, ' ');
    expect(texto).toMatch(
      /AND NOT EXISTS \( SELECT 1 FROM "OperationalAlert" a WHERE a\."tenantId" = \? AND a\."branchId" = \? AND a\."type" = \? AND a\."entity" = 'DeliveryOrder' AND a\."entityId" = d\."id" AND a\."status" IN \('OPEN', 'ACKNOWLEDGED'\) \)/,
    );
    expect(recentes.values).toContain('DELIVERY_PHYSICAL_EFFECT_PENDING');
    expect(texto).not.toMatch(/\bOR\b/);
  });

  it('fecha SO o que reconferiu e viu deixar de pender — nunca "tudo o que nao esta na lista"', async () => {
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
    // A reconferencia NAO exclui as alertadas: e justamente delas que se trata.
    expect(reconferencia.strings.join('?')).not.toMatch(/OperationalAlert/);
    const leitura = h.alertFindMany.mock.calls[0][0];
    expect(leitura.where).toMatchObject({
      tenantId: ctx.tenantId,
      branchId: ctx.branchId,
      type: 'DELIVERY_PHYSICAL_EFFECT_PENDING',
    });
    // Ordem estavel e teto: o que fica alem dele espera a proxima passada.
    expect(leitura.orderBy).toEqual([{ createdAt: 'asc' }, { id: 'asc' }]);
    expect(leitura.take).toBe(500);
    expect(h.fechados).toEqual([['entrega-velha']]);
    expect(h.resolveStale).not.toHaveBeenCalled();
  });

  it('sem nada pendente e nada aberto: nenhuma reconsulta, e NADA se fecha', async () => {
    const h = build({});
    await h.run();
    expect(h.upsert).not.toHaveBeenCalled();
    // O seletor com lista vazia nem vai ao banco.
    expect(h.consultas).toHaveLength(1);
    // O que a varredura nao reconferiu nao e dela para fechar — inclusive um
    // alerta que o nucleo tenha acabado de commitar.
    expect(h.fechados).toEqual([[]]);
    expect(h.resolveStale).not.toHaveBeenCalled();
  });

  /*
   * A RECONFERENCIA VAI EM LOTES DO TETO (27/09/2026). Ate 500 abertos mais
   * ate 25 recentes numa consulta com teto de 500 cortavam as ultimas — que
   * viravam "deixou de pender" e tinham o alerta fechado.
   */
  it('501 entregas a reconferir: dois lotes, nenhuma cortada, nada fechado', async () => {
    const abertos = Array.from({ length: 500 }, (_, i) => `aberta-${i}`);
    const reconferir = ['recente', ...abertos];
    const h = build({
      recentes: [linha({ deliveryId: 'recente' })],
      abertos,
      aindaPendentes: [
        reconferir.slice(0, 500).map((deliveryId) => linha({ deliveryId })),
        [linha({ deliveryId: 'aberta-499' })],
      ],
    });
    await h.run();

    // recentes + dois lotes da reconferencia.
    expect(h.consultas).toHaveLength(3);
    const [, primeiro, segundo] = h.consultas;
    expect(primeiro.values).toEqual(expect.arrayContaining(['recente']));
    expect(primeiro.values).not.toContain('aberta-499');
    expect(primeiro.values).toContain(500);
    expect(segundo.values).toEqual(expect.arrayContaining(['aberta-499']));
    expect(segundo.values).toContain(1);
    expect(h.fechados).toEqual([[]]);
  });
});
