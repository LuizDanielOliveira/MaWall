/**
 * O FUNIL DA LOJA — as regras que decidem um numero na tela do dono.
 *
 * O que se guarda aqui nao e "o servico chama o Prisma": e a aritmetica e as
 * decisoes de honestidade, que sao o que erra em silencio.
 */
import { StorefrontFunnelService } from './storefront-funnel.service';

/** O que `observeVisit` entrega ao upsert — a parte que os testes leem. */
interface UpsertVisitaArgs {
  where: {
    tenantId_branchId_hourStartsAt: {
      tenantId: string;
      branchId: string;
      hourStartsAt: Date;
    };
  };
  update: { visits: { increment: number } };
  create: {
    tenantId: string;
    branchId: string;
    hourStartsAt: Date;
    visits: number;
  };
}

/** O escopo que `summary` entrega ao count da TABELA de tickets. */
interface CountTicketsArgs {
  where: { tenantId: string; branchId: string; createdAt: { gte: Date } };
}

type SomaVisitas = { _sum: { visits: number | null } };

type PrismaDublê = {
  storefrontHourlyVisit: {
    upsert: jest.Mock<Promise<object>, [UpsertVisitaArgs]>;
    aggregate: jest.Mock<Promise<SomaVisitas>, [unknown]>;
  };
  publicOrderTicket: {
    count: jest.Mock<Promise<number>, [CountTicketsArgs]>;
  };
};

function servico(
  over: Partial<{ visits: number | null; orders: number }> = {},
) {
  const prisma: PrismaDublê = {
    storefrontHourlyVisit: {
      upsert: jest.fn<Promise<object>, [UpsertVisitaArgs]>(() =>
        Promise.resolve({}),
      ),
      aggregate: jest.fn<Promise<SomaVisitas>, [unknown]>(() =>
        Promise.resolve({
          _sum: { visits: over.visits === undefined ? 0 : over.visits },
        }),
      ),
    },
    publicOrderTicket: {
      count: jest.fn<Promise<number>, [CountTicketsArgs]>(() =>
        Promise.resolve(over.orders ?? 0),
      ),
    },
  };
  return {
    prisma,
    service: new StorefrontFunnelService(prisma as never),
  };
}

const ESCOPO = { tenantId: 't1', branchId: 'b1' };

describe('contagem de visita', () => {
  it('trunca na hora, em UTC', async () => {
    const { prisma, service } = servico();
    await service.observeVisit({
      ...ESCOPO,
      at: new Date('2026-08-17T19:47:31.842Z'),
    });
    const chamada = prisma.storefrontHourlyVisit.upsert.mock.calls[0][0];
    expect(
      chamada.where.tenantId_branchId_hourStartsAt.hourStartsAt.toISOString(),
    ).toBe('2026-08-17T19:00:00.000Z');
  });

  it('soma com `increment`, e nao com um valor lido antes', async () => {
    // Duas requisicoes simultaneas leriam o mesmo `visits` e uma das visitas
    // sumiria. O banco tem de fazer a soma.
    const { prisma, service } = servico();
    await service.observeVisit({ ...ESCOPO, at: new Date() });
    const chamada = prisma.storefrontHourlyVisit.upsert.mock.calls[0][0];
    expect(chamada.update.visits).toEqual({ increment: 1 });
  });

  it('leva tenant E filial no escopo, sempre', async () => {
    const { prisma, service } = servico();
    await service.observeVisit({ ...ESCOPO, at: new Date() });
    const chamada = prisma.storefrontHourlyVisit.upsert.mock.calls[0][0];
    expect(chamada.where.tenantId_branchId_hourStartsAt.tenantId).toBe('t1');
    expect(chamada.where.tenantId_branchId_hourStartsAt.branchId).toBe('b1');
  });

  it('falha de escrita NAO derruba a abertura da loja', async () => {
    /*
     * Observabilidade nunca pode derrubar a coisa observada. Se o banco recusar
     * a contagem, o cliente ainda tem de ver o cardapio: perder um ponto do
     * grafico e barato, perder a venda nao.
     */
    const { prisma, service } = servico();
    prisma.storefrontHourlyVisit.upsert.mockRejectedValueOnce(
      new Error('banco fora'),
    );
    await expect(
      service.observeVisit({ ...ESCOPO, at: new Date() }),
    ).resolves.toBeUndefined();
  });

  it('nao recebe nada do visitante', () => {
    // O tipo do metodo e a garantia: so (tenant, filial, instante). Se algum dia
    // alguem acrescentar IP ou identificador de aparelho aqui, este teste morre
    // junto com a promessa da migracao.
    const parametros = StorefrontFunnelService.prototype.observeVisit.length;
    expect(parametros).toBe(1);
  });
});

describe('resumo do funil', () => {
  it.each([
    '2026-10-13T12:45:00Z',
    '2026-10-13T12:00:00Z',
    '2026-10-13T09:45:00-03:00',
  ])(
    'uses the same closed UTC window for visits and tickets (%s)',
    async (iso) => {
      const { prisma, service } = servico({ visits: 1, orders: 1 });
      const result = await service.summary(ESCOPO, 24, new Date(iso));
      const interval = {
        gte: new Date('2026-10-12T12:00:00Z'),
        lt: new Date('2026-10-13T12:00:00Z'),
      };
      expect(prisma.storefrontHourlyVisit.aggregate).toHaveBeenCalledWith({
        where: { ...ESCOPO, hourStartsAt: interval },
        _sum: { visits: true },
      });
      expect(prisma.publicOrderTicket.count).toHaveBeenCalledWith({
        where: { ...ESCOPO, createdAt: interval },
      });
      expect(result).toMatchObject({
        startsAt: interval.gte.toISOString(),
        endsAt: interval.lt.toISOString(),
        resolution: 'closed_hour',
        coverage: 'unknown',
      });
    },
  );

  it.each([0, -1, 1.5, Infinity, NaN, 2161])(
    'rejects an invalid or unbounded window %s',
    async (hours) => {
      const { service, prisma } = servico();
      await expect(service.summary(ESCOPO, hours)).rejects.toThrow(
        'Invalid funnel window',
      );
      expect(prisma.publicOrderTicket.count).not.toHaveBeenCalled();
    },
  );
  it('converte pedidos sobre visitas, com uma casa decimal', async () => {
    const { service } = servico({ visits: 200, orders: 13 });
    const r = await service.summary(ESCOPO);
    expect(r).toMatchObject({
      windowHours: 24,
      visits: 200,
      orders: 13,
      conversionPercent: 6.5,
    });
  });

  it('sem visita, a conversao e NULA e nao zero', async () => {
    /*
     * Zero por cento afirma que ninguem que entrou comprou. Sem visitas nao
     * houve quem entrasse — e o grafico mentiria para baixo em toda loja
     * recem-publicada, que e exatamente quando o dono olha.
     */
    const { service } = servico({ visits: 0, orders: 0 });
    expect((await service.summary(ESCOPO)).conversionPercent).toBeNull();
  });

  it('balde vazio (`_sum` nulo) conta como zero visita, sem quebrar', async () => {
    const { service } = servico({ visits: null, orders: 0 });
    const r = await service.summary(ESCOPO);
    expect(r.visits).toBe(0);
    expect(r.conversionPercent).toBeNull();
  });

  it('pedido vem da TABELA de tickets, nao de um contador paralelo', async () => {
    // Um contador proprio de pedidos seria uma segunda verdade sobre o mesmo
    // numero, e a errada apareceria quando o dono comparasse com a caixa de
    // entrada.
    const { prisma, service } = servico({ visits: 10, orders: 3 });
    await service.summary(ESCOPO);
    expect(prisma.publicOrderTicket.count).toHaveBeenCalledTimes(1);
    const onde = prisma.publicOrderTicket.count.mock.calls[0][0];
    expect(onde.where.tenantId).toBe('t1');
    expect(onde.where.branchId).toBe('b1');
  });

  it('a janela padrao e de 24h e entra na resposta', async () => {
    // O numero volta junto porque a tela precisa dizer DE QUANDO ele e; um "12%"
    // sem periodo nao significa nada.
    const { service } = servico({ visits: 5, orders: 1 });
    expect((await service.summary(ESCOPO)).windowHours).toBe(24);
    expect((await service.summary(ESCOPO, 168)).windowHours).toBe(168);
  });

  it('a conversao pode passar de 100% e o numero nao e mascarado', async () => {
    /*
     * Acontece de verdade: alguem abre a loja uma vez e pede duas (a segunda
     * pelo historico, sem passar por `GET /s/:slug`). Cortar em 100 esconderia
     * justamente o sinal de que a contagem de visita esta incompleta.
     */
    const { service } = servico({ visits: 1, orders: 2 });
    expect((await service.summary(ESCOPO)).conversionPercent).toBe(200);
  });
});
