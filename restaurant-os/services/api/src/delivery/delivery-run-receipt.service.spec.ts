import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { OpaqueCursorCodec } from '../common/pagination/cursor-page';
import {
  DeliveryRunReceiptService,
  STAFF_RECEIPT_SCOPE,
} from './delivery-run-receipt.service';

/**
 * A LEITURA DO RECIBO E DO HISTORICO, com o banco dublado (Entregas V3 6.2).
 * O que se prova aqui e o que o servico decide ANTES da projecao pura: o
 * escopo de cada consulta, os 404, o lote de nomes, a reducao do entregador e
 * o cursor preso aos filtros. O Postgres de verdade esta em
 * `delivery-run-receipt-read.integration.spec.ts`.
 */

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const RUN_ID = 'run-1';
const COURIER_ID = 'courier-1';
const OPERATOR = 'operador-1';

function runRow(over: Record<string, unknown> = {}) {
  return {
    id: RUN_ID,
    tenantId: TENANT,
    branchId: BRANCH,
    courierId: COURIER_ID,
    version: 2,
    dispatchedAt: new Date('2026-09-26T19:00:00.000Z'),
    dispatchedBy: 'despachante-1',
    changeFundCents: 3_000,
    returnDueAt: null,
    courierReportedReturnAt: null,
    returnedAt: new Date('2026-09-26T20:00:00.000Z'),
    returnedBy: OPERATOR,
    returnSource: 'COLLECT',
    collectedAt: null,
    collectedBy: null,
    collectedCashCents: null,
    collectionSummary: null,
    collectionReceiptId: null,
    settlementPendingReason: null,
    closedAt: null,
    receiptSeq: 0,
    courier: {
      id: COURIER_ID,
      name: 'Joao da moto',
      payModel: 'UNSET',
      payFixedCents: null,
      payPerKmCents: null,
      payPercentBps: null,
      payZoneCents: [],
    },
    ...over,
  };
}

function revisionRow(over: Record<string, unknown> = {}) {
  return {
    id: 'cmd-1',
    seq: 1,
    kind: 'COLLECT',
    supersedesId: null,
    commandId: 'cmd-1',
    actorId: OPERATOR,
    createdAt: new Date('2026-09-26T20:00:00.000Z'),
    settlement: 'PENDING',
    settlementPendingReason: 'CASH_REGISTER_CLOSED',
    expectedCashCents: 10_000,
    countKind: 'COUNTED',
    countedCashCents: 9_000,
    differenceCents: -1_000,
    countReason: 'Faltou uma nota de 10',
    cashSalesCents: 7_000,
    changeFundCents: 3_000,
    prepaidCents: 0,
    electronicCents: 0,
    notReceivedCents: 0,
    cashRegisterIds: [],
    body: {
      schema: 2,
      collectedAt: '2026-09-26T20:00:00.000Z',
      returnedAt: '2026-09-26T20:00:00.000Z',
      summaryVersion: 'v',
      alreadySettledCents: 0,
      electronic: [],
      notReceived: [],
      stops: [],
      stopsChanged: [],
      resolvedPendingReason: null,
      closedByStopId: null,
      legacyMaterialized: false,
      supersedesLegacyReceiptId: null,
    },
    ...over,
  };
}

function fakePrisma(options: {
  run: ReturnType<typeof runRow> | null;
  revisions?: Array<ReturnType<typeof revisionRow>>;
  users?: Array<{ id: string; name: string }>;
}) {
  return {
    deliveryRun: {
      findFirst: jest.fn().mockResolvedValue(options.run),
      findMany: jest.fn().mockResolvedValue([]),
    },
    deliveryRunReceiptRevision: {
      findMany: jest.fn().mockResolvedValue(options.revisions ?? []),
    },
    deliveryOrder: { findMany: jest.fn().mockResolvedValue([]) },
    branch: {
      findFirst: jest.fn().mockResolvedValue({
        deliveryConfig: null,
        locale: 'pt-BR',
        currency: 'BRL',
        timezone: 'America/Sao_Paulo',
        _count: { deliveryRuns: 0 },
      }),
    },
    user: { findMany: jest.fn().mockResolvedValue(options.users ?? []) },
  };
}

function service(
  prisma: ReturnType<typeof fakePrisma>,
  cursors?: OpaqueCursorCodec,
) {
  const delivery = {
    runTicketsByOrder: jest.fn().mockResolvedValue(new Map()),
  };
  return new DeliveryRunReceiptService(
    prisma as never,
    delivery as never,
    cursors,
  );
}

function codec(): OpaqueCursorCodec {
  return new OpaqueCursorCodec({
    getOrThrow: () => 'segredo-de-teste-do-cursor-com-32-caracteres!!',
  } as unknown as ConfigService);
}

describe('o recibo (26/09/2026, leitura unica desde o 6.2)', () => {
  /*
   * Movido de `delivery-run.service.spec.ts` junto com a leitura. O JSON v1 da
   * fixture ganhou `receivedCashCents`, que o recolhimento sempre gravou: o
   * adaptador do legado (P2) le o contado dali, e um recibo v1 sem ele nunca
   * existiu.
   */
  it('`closed` e `settlement` vem da LINHA da corrida, nunca do JSON gravado', async () => {
    // A corrida foi recolhida PENDENTE e fechada depois pelo caminho unitario
    // (`refreshRunClosureWithin` carimba `closedAt` e limpa a pendencia sem
    // reescrever `collectionSummary`).
    const fechadaDepois = new Date('2026-09-27T10:00:00.000Z');
    const prisma = fakePrisma({
      run: runRow({
        collectedAt: new Date('2026-09-26T20:00:00.000Z'),
        collectedBy: 'operador-1',
        collectionReceiptId: 'cmd-1',
        collectionSummary: {
          schema: 1,
          receiptId: 'cmd-1',
          closed: false,
          settlement: 'PENDING',
          settlementPendingReason: 'CASH_REGISTER_CLOSED',
          expectedCashCents: 10_000,
          receivedCashCents: 10_000,
        },
        closedAt: fechadaDepois,
        settlementPendingReason: null,
      }),
    });

    const recibo = await service(prisma).receipt(
      TENANT,
      BRANCH,
      RUN_ID,
      STAFF_RECEIPT_SCOPE,
    );

    expect(prisma.deliveryRun.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: RUN_ID, tenantId: TENANT, branchId: BRANCH },
      }),
    );
    expect(recibo).toMatchObject({
      receiptId: 'cmd-1',
      closedAt: fechadaDepois.toISOString(),
      settlementPendingReason: null,
      summary: {
        // A composicao gravada continua; o estado e o da linha.
        expectedCashCents: 10_000,
        closed: true,
        settlement: 'SETTLED',
        settlementPendingReason: null,
      },
    });
    // E o v2 diz o mesmo, pela linha.
    expect(recibo.state.settlement).toBe('SETTLED');
    expect(recibo.legacy).toBe(true);
  });

  it('404 para a chave legada e para a corrida nem recolhida nem fechada; 400 para chave invalida', async () => {
    const aberta = fakePrisma({ run: runRow() });
    await expect(
      service(aberta).receipt(
        TENANT,
        BRANCH,
        `legacy:${COURIER_ID}@2026-09-26T19:00:00.000Z`,
        STAFF_RECEIPT_SCOPE,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(aberta.deliveryRun.findFirst).not.toHaveBeenCalled();
    await expect(
      service(aberta).receipt(TENANT, BRANCH, RUN_ID, STAFF_RECEIPT_SCOPE),
    ).rejects.toThrow('Esta corrida ainda não foi recolhida');
    await expect(
      service(aberta).receipt(
        TENANT,
        BRANCH,
        'id com espaco',
        STAFF_RECEIPT_SCOPE,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    const inexistente = fakePrisma({ run: null });
    await expect(
      service(inexistente).receipt(TENANT, BRANCH, RUN_ID, STAFF_RECEIPT_SCOPE),
    ).rejects.toThrow('Corrida não encontrada');
  });

  it('fechada sem recolhimento e sem revisao (antes da tabela) nao tem recibo: 404, e nao o resumo ao vivo', async () => {
    const prisma = fakePrisma({
      run: runRow({ closedAt: new Date('2026-09-26T21:00:00.000Z') }),
    });
    await expect(
      service(prisma).receipt(TENANT, BRANCH, RUN_ID, STAFF_RECEIPT_SCOPE),
    ).rejects.toThrow('Esta corrida não tem recibo registrado');
  });

  it('a equipe: toda consulta com tenant e filial, e os nomes num lote so', async () => {
    const prisma = fakePrisma({
      run: runRow({
        collectedAt: new Date('2026-09-26T20:00:00.000Z'),
        collectedBy: OPERATOR,
        collectionReceiptId: 'cmd-1',
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
        receiptSeq: 1,
      }),
      revisions: [revisionRow()],
      users: [
        { id: OPERATOR, name: 'Operadora Ana' },
        { id: 'despachante-1', name: 'Despachante Bia' },
      ],
    });
    const recibo = await service(prisma).receipt(
      TENANT,
      BRANCH,
      RUN_ID,
      STAFF_RECEIPT_SCOPE,
    );
    expect(prisma.deliveryRunReceiptRevision.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: TENANT, branchId: BRANCH, runId: RUN_ID },
        orderBy: { seq: 'asc' },
      }),
    );
    expect(prisma.deliveryOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: TENANT, branchId: BRANCH, runId: RUN_ID },
      }),
    );
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.user.findMany).toHaveBeenCalledWith({
      where: { tenantId: TENANT, id: { in: ['despachante-1', OPERATOR] } },
      select: { id: true, name: true },
    });
    expect(recibo.times.collectedBy).toEqual({
      kind: 'USER',
      id: OPERATOR,
      name: 'Operadora Ana',
    });
    expect(recibo.run.dispatchedBy?.name).toBe('Despachante Bia');
    expect(recibo.state.financial).toBe('PENDING_REGISTER_CLOSED');
    expect(recibo.current.custody.count?.reason).toBe('Faltou uma nota de 10');
  });

  it('o entregador: so a propria corrida (courierId no where), sem nomes e sem motivo', async () => {
    const prisma = fakePrisma({
      run: runRow({
        collectedAt: new Date('2026-09-26T20:00:00.000Z'),
        collectedBy: OPERATOR,
        collectionReceiptId: 'cmd-1',
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
        receiptSeq: 1,
      }),
      revisions: [revisionRow()],
    });
    const visao = await service(prisma).receipt(TENANT, BRANCH, RUN_ID, {
      kind: 'COURIER',
      courierId: COURIER_ID,
    });
    expect(prisma.deliveryRun.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: RUN_ID,
          tenantId: TENANT,
          branchId: BRANCH,
          courierId: COURIER_ID,
        },
      }),
    );
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(visao.scope).toBe('COURIER');
    expect(JSON.stringify(visao)).not.toContain('Faltou uma nota de 10');
    expect(JSON.stringify(visao)).not.toContain(OPERATOR);
    expect(visao.current.custody.count).toMatchObject({
      countedCashCents: 9_000,
      differenceCents: -1_000,
      hasReason: true,
    });

    // A corrida de OUTRO entregador e o mesmo 404 de corrida inexistente.
    const outro = fakePrisma({ run: null });
    await expect(
      service(outro).receipt(TENANT, BRANCH, RUN_ID, {
        kind: 'COURIER',
        courierId: 'outro-entregador',
      }),
    ).rejects.toThrow('Corrida não encontrada');
  });
});

describe('o historico de corridas', () => {
  const NOW = new Date('2026-09-27T12:00:00.000Z');

  function historyRow(id: string, dispatchedAt: Date) {
    return {
      id,
      dispatchedAt,
      returnedAt: null,
      collectedAt: dispatchedAt,
      closedAt: dispatchedAt,
      settlementPendingReason: null,
      collectionSummary: null,
      courier: { id: COURIER_ID, name: 'Joao da moto' },
      receiptRevisions: [],
      stops: [{ id: `${id}-s1` }, { id: `${id}-s2` }],
    };
  }

  it('sem o codec do cursor, 503 legivel — e nenhuma consulta', async () => {
    const prisma = fakePrisma({ run: null });
    await expect(
      service(prisma).list(TENANT, BRANCH, {}, NOW),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(prisma.deliveryRun.findMany).not.toHaveBeenCalled();
  });

  it('pagina por (dispatchedAt, id) com limite+1, conta as pendentes junto com a filial e prende o cursor aos filtros', async () => {
    const prisma = fakePrisma({ run: null });
    prisma.deliveryRun.findMany.mockResolvedValue([
      historyRow('run-b', new Date('2026-09-27T10:00:00.000Z')),
      historyRow('run-a', new Date('2026-09-27T09:00:00.000Z')),
    ]);
    prisma.branch.findFirst.mockResolvedValue({
      deliveryConfig: null,
      locale: 'pt-BR',
      currency: 'BRL',
      timezone: 'America/Sao_Paulo',
      _count: { deliveryRuns: 3 },
    });
    const cursors = codec();
    const leitura = service(prisma, cursors);

    const pagina = await leitura.list(
      TENANT,
      BRANCH,
      { state: 'CLOSED', limit: 1 },
      NOW,
    );
    expect(pagina.items.map((item) => item.runId)).toEqual(['run-b']);
    expect(pagina.items[0]).toMatchObject({
      stopCount: 2,
      financialState: 'SETTLED',
      revisionCount: 0,
      latestReceiptId: null,
    });
    expect(pagina.hasMore).toBe(true);
    expect(pagina.pendingCount).toBe(3);
    expect(pagina.nextCursor).toEqual(expect.any(String));
    const [[primeira]] = prisma.deliveryRun.findMany.mock.calls as unknown as [
      [{ where: unknown; orderBy: unknown; take: number }],
    ];
    expect(primeira).toMatchObject({
      where: { tenantId: TENANT, branchId: BRANCH },
      orderBy: [{ dispatchedAt: 'desc' }, { id: 'desc' }],
      take: 2,
    });
    // O selo das pendentes vem no MESMO comando do fuso da filial.
    expect(prisma.branch.findFirst).toHaveBeenCalledWith({
      where: { tenantId: TENANT, id: BRANCH },
      select: {
        timezone: true,
        _count: {
          select: {
            deliveryRuns: {
              where: {
                tenantId: TENANT,
                branchId: BRANCH,
                collectedAt: { not: null },
                closedAt: null,
                AND: [],
              },
            },
          },
        },
      },
    });

    // O cursor so vale com os MESMOS filtros.
    await expect(
      leitura.list(
        TENANT,
        BRANCH,
        { state: 'PENDING', limit: 1, cursor: pagina.nextCursor ?? '' },
        NOW,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      leitura.list(
        'outro-tenant',
        BRANCH,
        { state: 'CLOSED', limit: 1, cursor: pagina.nextCursor ?? '' },
        NOW,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.deliveryRun.findMany.mockClear();
    await leitura.list(
      TENANT,
      BRANCH,
      { state: 'CLOSED', limit: 1, cursor: pagina.nextCursor ?? '' },
      NOW,
    );
    const [[args]] = prisma.deliveryRun.findMany.mock.calls as unknown as [
      [{ where: { AND: unknown[] } }],
    ];
    expect(args.where.AND).toEqual(
      expect.arrayContaining([
        { closedAt: { not: null } },
        {
          AND: [
            { dispatchedAt: { lte: NOW } },
            {
              OR: [
                { dispatchedAt: { lt: new Date('2026-09-27T10:00:00.000Z') } },
                {
                  dispatchedAt: new Date('2026-09-27T10:00:00.000Z'),
                  id: { lt: 'run-b' },
                },
              ],
            },
          ],
        },
      ]),
    );
  });

  it('30 por padrao; periodo em dias da filial; a busca e por codigo, com o sufixo de id preso ao periodo', async () => {
    const prisma = fakePrisma({ run: null });
    const leitura = service(prisma, codec());
    await leitura.list(
      TENANT,
      BRANCH,
      {
        courierId: '6b1f7a52-4a57-4a5d-8d6c-0e6f1d7c9a10',
        from: '2026-09-20',
        to: '2026-09-26',
        q: ' #d-1042 ',
        cashRegisterId: '0c3f6a2e-1111-4b2a-9d1e-2e3f4a5b6c7d',
      },
      NOW,
    );
    // O selo das pendentes respeita entregador e caixa (e so eles: o estado,
    // o periodo e a busca nao mudam "quantas estao pendentes").
    expect(prisma.branch.findFirst).toHaveBeenCalledWith({
      where: { tenantId: TENANT, id: BRANCH },
      select: {
        timezone: true,
        _count: {
          select: {
            deliveryRuns: {
              where: {
                tenantId: TENANT,
                branchId: BRANCH,
                collectedAt: { not: null },
                closedAt: null,
                AND: [
                  { courierId: '6b1f7a52-4a57-4a5d-8d6c-0e6f1d7c9a10' },
                  {
                    receiptRevisions: {
                      some: {
                        tenantId: TENANT,
                        branchId: BRANCH,
                        cashRegisterIds: {
                          has: '0c3f6a2e-1111-4b2a-9d1e-2e3f4a5b6c7d',
                        },
                      },
                    },
                  },
                ],
              },
            },
          },
        },
      },
    });
    const [[args]] = prisma.deliveryRun.findMany.mock.calls as unknown as [
      [{ take: number; where: { AND: unknown[] } }],
    ];
    expect(args.take).toBe(31);
    // 20/09 00:00 e 26/09 23:59:59.999 em Sao Paulo (UTC-3).
    expect(args.where.AND).toEqual(
      expect.arrayContaining([
        { OR: [{ collectedAt: { not: null } }, { closedAt: { not: null } }] },
        { courierId: '6b1f7a52-4a57-4a5d-8d6c-0e6f1d7c9a10' },
        {
          receiptRevisions: {
            some: {
              tenantId: TENANT,
              branchId: BRANCH,
              cashRegisterIds: { has: '0c3f6a2e-1111-4b2a-9d1e-2e3f4a5b6c7d' },
            },
          },
        },
        { dispatchedAt: { gte: new Date('2026-09-20T03:00:00.000Z') } },
        { dispatchedAt: { lte: new Date('2026-09-27T02:59:59.999Z') } },
        {
          OR: [
            {
              stops: {
                some: {
                  tenantId: TENANT,
                  branchId: BRANCH,
                  code: { in: ['#d-1042', '#D-1042'] },
                },
              },
            },
          ],
        },
      ]),
    );

    // Seis caracteres: tambem o codigo da corrida ou do recibo, preso a janela.
    prisma.deliveryRun.findMany.mockClear();
    await leitura.list(TENANT, BRANCH, { q: '4faa11' }, NOW);
    const [[porCodigo]] = prisma.deliveryRun.findMany.mock.calls as unknown as [
      [{ where: { AND: unknown[] } }],
    ];
    const suffix = { endsWith: '4faa11', mode: 'insensitive' };
    expect(porCodigo.where.AND).toEqual(
      expect.arrayContaining([
        {
          OR: [
            {
              stops: {
                some: {
                  tenantId: TENANT,
                  branchId: BRANCH,
                  code: { in: ['4faa11', '#4faa11', '4FAA11', '#4FAA11'] },
                },
              },
            },
            {
              AND: [
                {
                  dispatchedAt: {
                    gte: new Date(NOW.getTime() - 31 * 24 * 60 * 60 * 1_000),
                  },
                },
                {
                  OR: [
                    { id: suffix },
                    { collectionReceiptId: suffix },
                    {
                      receiptRevisions: {
                        some: {
                          tenantId: TENANT,
                          branchId: BRANCH,
                          id: suffix,
                        },
                      },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ]),
    );
    // Uma leitura da filial por pagina, com ou sem periodo: a quantidade de
    // comandos nao muda com o filtro.
    expect(prisma.branch.findFirst).toHaveBeenCalledTimes(2);
  });

  it('"de" depois de "ate" e 400', async () => {
    const prisma = fakePrisma({ run: null });
    await expect(
      service(prisma, codec()).list(
        TENANT,
        BRANCH,
        { from: '2026-09-26', to: '2026-09-20' },
        NOW,
      ),
    ).rejects.toThrow('Período inválido');
    expect(prisma.deliveryRun.findMany).not.toHaveBeenCalled();
  });
});

describe('o recibo e as corridas no portal (Entregas V3 6.6, FIN06)', () => {
  const NOW = new Date('2026-09-27T12:00:00.000Z');

  it('antes do recolhimento: a parte pre-recolhimento da MESMA projecao, so da propria corrida e sem nomes', async () => {
    const prisma = fakePrisma({ run: runRow({ returnedAt: null }) });
    const visao = await service(prisma).courierReceipt(
      TENANT,
      BRANCH,
      COURIER_ID,
      RUN_ID,
    );
    expect(prisma.deliveryRun.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: RUN_ID,
          tenantId: TENANT,
          branchId: BRANCH,
          courierId: COURIER_ID,
        },
      }),
    );
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(visao.scope).toBe('COURIER');
    expect(visao.current.source).toBe('LIVE');
    expect(visao.state.financial).toBe('NOT_COLLECTED');
    // O fundo e a especie esperada vem do resumo do recolhimento, e nao ha
    // contagem antes dele.
    expect(visao.current.custody).toMatchObject({
      expectedCashCents: 3_000,
      changeFundCents: 3_000,
      count: null,
    });
    // E a leitura da equipe da MESMA corrida, nessa hora, continua 404.
    await expect(
      service(prisma).receipt(TENANT, BRANCH, RUN_ID, STAFF_RECEIPT_SCOPE),
    ).rejects.toThrow('Esta corrida ainda não foi recolhida');
  });

  it('depois do recolhimento: o mesmo recibo da equipe, reduzido', async () => {
    const prisma = fakePrisma({
      run: runRow({
        collectedAt: new Date('2026-09-26T20:00:00.000Z'),
        collectedBy: OPERATOR,
        collectionReceiptId: 'cmd-1',
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
        receiptSeq: 1,
      }),
      revisions: [revisionRow()],
    });
    const leitura = service(prisma);
    const portal = await leitura.courierReceipt(
      TENANT,
      BRANCH,
      COURIER_ID,
      RUN_ID,
    );
    const equipe = await leitura.receipt(TENANT, BRANCH, RUN_ID, {
      kind: 'COURIER',
      courierId: COURIER_ID,
    });
    expect(portal).toEqual(equipe);
    expect(portal.current.custody.count).toMatchObject({
      countedCashCents: 9_000,
      differenceCents: -1_000,
    });
    expect(JSON.stringify(portal)).not.toContain('Faltou uma nota de 10');
  });

  it('404 para a corrida de outro entregador, a chave legada, a chave torta e a fechada sem recibo', async () => {
    const outro = fakePrisma({ run: null });
    await expect(
      service(outro).courierReceipt(TENANT, BRANCH, 'outro', RUN_ID),
    ).rejects.toThrow('Corrida não encontrada');
    const aberta = fakePrisma({ run: runRow() });
    for (const key of [
      `legacy:${COURIER_ID}@2026-09-26T19:00:00.000Z`,
      'id com espaco',
    ]) {
      await expect(
        service(aberta).courierReceipt(TENANT, BRANCH, COURIER_ID, key),
      ).rejects.toBeInstanceOf(NotFoundException);
    }
    expect(aberta.deliveryRun.findFirst).not.toHaveBeenCalled();
    const fechada = fakePrisma({
      run: runRow({ closedAt: new Date('2026-09-26T21:00:00.000Z') }),
    });
    await expect(
      service(fechada).courierReceipt(TENANT, BRANCH, COURIER_ID, RUN_ID),
    ).rejects.toThrow('Esta corrida não tem recibo registrado');
  });

  it('as corridas: so as do entregador do token, 30 dias contados do cursor, 20 por pagina, sem o entregador na linha', async () => {
    const prisma = fakePrisma({ run: null });
    const row = (id: string, dispatchedAt: Date) => ({
      id,
      dispatchedAt,
      returnedAt: null,
      collectedAt: new Date(dispatchedAt.getTime() + 30 * 60_000),
      closedAt: null,
      settlementPendingReason: 'CASH_REGISTER_CLOSED',
      collectionSummary: null,
      courier: { id: COURIER_ID, name: 'Joao da moto' },
      receiptRevisions: [],
      stops: [{ id: `${id}-s1` }],
    });
    prisma.deliveryRun.findMany.mockResolvedValue([
      row('run-b', new Date('2026-09-27T10:00:00.000Z')),
    ]);
    const leitura = service(prisma, codec());
    const pagina = await leitura.courierRuns(
      TENANT,
      BRANCH,
      COURIER_ID,
      undefined,
      NOW,
    );
    expect(pagina.items).toEqual([
      {
        runId: 'run-b',
        code: expect.any(String) as unknown,
        dispatchedAt: '2026-09-27T10:00:00.000Z',
        returnedAt: null,
        collectedAt: '2026-09-27T10:30:00.000Z',
        closedAt: null,
        stopCount: 1,
        financialState: 'PENDING_REGISTER_CLOSED',
        pendingReason: 'CASH_REGISTER_CLOSED',
        expectedCashCents: null,
        countedCashCents: null,
        differenceCents: null,
      },
    ]);
    const [[args]] = prisma.deliveryRun.findMany.mock.calls as unknown as [
      [{ where: { AND: unknown[] }; take: number }],
    ];
    expect(args.take).toBe(21);
    expect(args.where.AND).toEqual(
      expect.arrayContaining([
        { courierId: COURIER_ID },
        {
          dispatchedAt: {
            gte: new Date(NOW.getTime() - 30 * 24 * 60 * 60 * 1_000),
          },
        },
      ]),
    );
    // O cursor fica preso ao entregador e a janela do portal.
    prisma.deliveryRun.findMany.mockResolvedValue(
      Array.from({ length: 21 }, (_, index) =>
        row(`run-${index}`, new Date(NOW.getTime() - (index + 1) * 60_000)),
      ),
    );
    const cheia = await leitura.courierRuns(
      TENANT,
      BRANCH,
      COURIER_ID,
      undefined,
      NOW,
    );
    expect(cheia.items).toHaveLength(20);
    expect(cheia.nextCursor).toEqual(expect.any(String));
    await expect(
      leitura.courierRuns(
        TENANT,
        BRANCH,
        'outro-entregador',
        cheia.nextCursor ?? '',
        NOW,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    // Nem a rota da equipe com o MESMO entregador (sem a janela do portal).
    await expect(
      leitura.list(
        TENANT,
        BRANCH,
        { courierId: COURIER_ID, limit: 20, cursor: cheia.nextCursor ?? '' },
        NOW,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
