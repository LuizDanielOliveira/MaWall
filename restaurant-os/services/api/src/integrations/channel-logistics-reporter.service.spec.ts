import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import {
  Prisma,
  ProviderCommandStatus,
  ProviderCommandType,
} from '@prisma/client';
import {
  BackgroundJobWatermarkLostError,
  type BackgroundJobWatermarkService,
} from '../background-jobs/background-job-watermark.service';
import type { PrismaService } from '../database/prisma.service';
import {
  arrivedAtOriginBasis,
  assignReportBlockReason,
  ChannelLogisticsReporterService,
  courierPhoneForPartner,
  dueTransitions,
  LOGISTICS_REPORTER_WATERMARK,
  REPORT_MAX_AGE_MS,
  REPORT_SCAN_OVERLAP_MS,
  transitionFacts,
  vehicleTypeForPartner,
} from './channel-logistics-reporter.service';
import { deriveCommandIdempotencyKey } from './provider-command-journal';

/**
 * Logistica reversa: entrega PROPRIA reportada ao parceiro via diario de
 * comandos. O que os testes protegem: uma transicao = um comando (idempotente
 * pela chave derivada), payload do ASSIGN com o motoboy LOCAL, o `arrivedAtOrigin`
 * so com base de presenca (26/09/2026), a varredura que retoma de um checkpoint
 * duravel em vez de uma janela fixa, e o upsert que nunca reabre comando
 * existente — nem o abandonado por decisao humana.
 */

describe('vehicleTypeForPartner', () => {
  it('traduz o vocabulario local e usa MOTORCYCLE como default do contrato', () => {
    expect(vehicleTypeForPartner('MOTO')).toBe('MOTORCYCLE');
    expect(vehicleTypeForPartner('BIKE')).toBe('BICYCLE');
    expect(vehicleTypeForPartner('CAR')).toBe('CAR');
    expect(vehicleTypeForPartner(null)).toBe('MOTORCYCLE');
    expect(vehicleTypeForPartner('naves')).toBe('MOTORCYCLE');
  });
});

/**
 * ATRIBUIDO NAO E CHEGOU A ORIGEM (26/09/2026).
 *
 * Ate esta data o `arrivedAtOrigin` nascia do `assignedAt` porque "ASSIGNED =
 * ja na loja". Com a Central RESERVANDO um entregador que ainda esta na rua
 * (corrida anterior sem `returnedAt`), o assign passou a ser feito com ele
 * fora da loja — e reportar "chegou a origem" ali mentia para o cliente do
 * parceiro. A decisao virou funcao pura para ser provada caso a caso.
 */
describe('arrivedAtOriginBasis', () => {
  const assignedAt = new Date('2026-09-26T12:00:00Z');
  const dispatchedAt = new Date('2026-09-26T12:20:00Z');
  const before = (minutes: number) =>
    new Date(assignedAt.getTime() - minutes * 60_000);
  const after = (minutes: number) =>
    new Date(assignedAt.getTime() + minutes * 60_000);

  it('sem outra entrega na rua, o assign E a presenca na loja', () => {
    expect(
      arrivedAtOriginBasis({ assignedAt, dispatchedAt: null }, []),
    ).toEqual({ at: assignedAt, basis: 'ASSIGNED_AT_STORE' });
  });

  it('corrida anterior ja retornada antes do assign nao muda nada', () => {
    expect(
      arrivedAtOriginBasis({ assignedAt, dispatchedAt: null }, [
        { dispatchedAt: before(60), returnedAt: before(5) },
      ]),
    ).toEqual({ at: assignedAt, basis: 'ASSIGNED_AT_STORE' });
  });

  it('corrida despachada DEPOIS do assign e irrelevante para a presenca no assign', () => {
    // E o caso das paradas irmas da mesma corrida: todas despachadas juntas,
    // depois de atribuidas. Nenhuma prova que ele estava na rua antes.
    expect(
      arrivedAtOriginBasis({ assignedAt, dispatchedAt }, [
        { dispatchedAt: after(1), returnedAt: null },
      ]),
    ).toEqual({ at: assignedAt, basis: 'ASSIGNED_AT_STORE' });
  });

  it('C07: reserva com o motoboy ainda na rua NAO reporta chegada a origem no assign', () => {
    // Despachou 30 min antes e ninguem registrou a volta: no instante do
    // assign ele esta, ate prova em contrario, na rua. Sem despacho desta
    // entrega nao ha base nenhuma — e a resposta e "nada", nao "chegou".
    expect(
      arrivedAtOriginBasis({ assignedAt, dispatchedAt: null }, [
        { dispatchedAt: before(30), returnedAt: null },
      ]),
    ).toEqual({ at: null, basis: 'NONE' });
  });

  it('com o motoboy na rua, o degrau sai no DESPACHO desta entrega', () => {
    // Sair com a sacola prova que ele passou pela loja: a presenca e fato no
    // `dispatchedAt`, e o degrau ancora ali — nunca no assign.
    expect(
      arrivedAtOriginBasis({ assignedAt, dispatchedAt }, [
        { dispatchedAt: before(30), returnedAt: null },
      ]),
    ).toEqual({ at: dispatchedAt, basis: 'DISPATCHED' });
  });

  it('volta registrada DEPOIS do assign confirma que ele estava na rua no assign', () => {
    expect(
      arrivedAtOriginBasis({ assignedAt, dispatchedAt }, [
        { dispatchedAt: before(30), returnedAt: after(10) },
      ]),
    ).toEqual({ at: dispatchedAt, basis: 'DISPATCHED' });
  });

  it('fronteiras: saiu no mesmo instante conta como na rua; voltou no mesmo instante conta como na loja', () => {
    expect(
      arrivedAtOriginBasis({ assignedAt, dispatchedAt: null }, [
        { dispatchedAt: assignedAt, returnedAt: null },
      ]).basis,
    ).toBe('NONE');
    expect(
      arrivedAtOriginBasis({ assignedAt, dispatchedAt: null }, [
        { dispatchedAt: before(30), returnedAt: assignedAt },
      ]).basis,
    ).toBe('ASSIGNED_AT_STORE');
  });

  it('basta UMA corrida na rua entre varias para tirar a base do assign', () => {
    expect(
      arrivedAtOriginBasis({ assignedAt, dispatchedAt: null }, [
        { dispatchedAt: before(90), returnedAt: before(50) },
        { dispatchedAt: before(30), returnedAt: null },
        { dispatchedAt: null, returnedAt: null },
      ]).basis,
    ).toBe('NONE');
  });

  it('sem assign nao ha escada: nem com despacho', () => {
    // A escada comeca no assignDriver; um `arrivedAtOrigin` orfao seria
    // recusado pelo parceiro e nao descreve nada que a Central tenha decidido.
    expect(
      arrivedAtOriginBasis({ assignedAt: null, dispatchedAt }, []),
    ).toEqual({ at: null, basis: 'NONE' });
  });
});

describe('transitionFacts / dueTransitions', () => {
  const since = new Date('2026-07-31T12:00:00Z');
  const recent = new Date('2026-07-31T12:05:00Z');
  const later = new Date('2026-07-31T12:07:00Z');
  const old = new Date('2026-07-31T11:00:00Z');

  it('reporta cada transicao recente na ORDEM da escada do parceiro', () => {
    // A escada da homologacao do modulo Logistics e
    // assignDriver > goingToOrigin > arrivedAtOrigin > dispatch >
    // arrivedAtDestination. O `arrivedAtOrigin` sai DEPOIS do assign do mesmo
    // instante, nunca antes — o parceiro le a sequencia, nao o carimbo.
    expect(
      dueTransitions(
        { assignedAt: recent, dispatchedAt: recent, arrivedAt: recent },
        since,
      ),
    ).toEqual([
      ProviderCommandType.REPORT_DRIVER_ASSIGNED,
      ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
      ProviderCommandType.REPORT_DISPATCHED,
      ProviderCommandType.REPORT_ARRIVED_AT_DESTINATION,
    ]);
  });

  it('sem outras corridas do entregador, o degrau da origem ancora no assignedAt', () => {
    // O caso normal da frota propria: atribuido na loja, sai da loja.
    const facts = transitionFacts({
      assignedAt: recent,
      dispatchedAt: later,
      arrivedAt: null,
    });
    expect(facts).toEqual([
      { type: ProviderCommandType.REPORT_DRIVER_ASSIGNED, at: recent },
      { type: ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN, at: recent },
      { type: ProviderCommandType.REPORT_DISPATCHED, at: later },
    ]);
  });

  it('com o entregador na rua no assign, a origem ancora no despacho e CONTINUA antes do dispatch', () => {
    // Mesmo carimbo do `dispatch`, degrau anterior na escada: o parceiro le a
    // sequencia de criacao, e a sequencia e a da escada.
    const facts = transitionFacts(
      { assignedAt: recent, dispatchedAt: later, arrivedAt: null },
      [{ dispatchedAt: old, returnedAt: null }],
    );
    expect(facts.map((fact) => fact.type)).toEqual([
      ProviderCommandType.REPORT_DRIVER_ASSIGNED,
      ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
      ProviderCommandType.REPORT_DISPATCHED,
    ]);
    expect(facts[1].at).toEqual(later);
  });

  it('C07: reservado na rua e ainda nao despachado, so o assign sai', () => {
    expect(
      dueTransitions(
        { assignedAt: recent, dispatchedAt: null, arrivedAt: null },
        since,
        [{ dispatchedAt: old, returnedAt: null }],
      ),
    ).toEqual([ProviderCommandType.REPORT_DRIVER_ASSIGNED]);
  });

  it('NUNCA reporta goingToOrigin: a frota propria nao tem essa perna', () => {
    // A ausencia e a decisao, e por isso ela e cravada. A casa nao viaja ate a
    // propria loja para coletar, e nenhuma coluna de `DeliveryOrder` registra
    // essa viagem — deriva-la do assign mandaria ao cliente do iFood um
    // trajeto que nunca aconteceu. O degrau existe no enum e no adapter para a
    // emissao deliberada da sessao (ver docs/homologacao-ifood.md).
    const todas = dueTransitions(
      { assignedAt: recent, dispatchedAt: recent, arrivedAt: recent },
      since,
    );
    expect(todas).not.toContain(ProviderCommandType.REPORT_GOING_TO_ORIGIN);
  });

  it('transicao antiga ou ausente fica fora de `since`', () => {
    expect(
      dueTransitions(
        { assignedAt: old, dispatchedAt: recent, arrivedAt: null },
        since,
      ),
    ).toEqual([ProviderCommandType.REPORT_DISPATCHED]);
    expect(
      dueTransitions(
        { assignedAt: null, dispatchedAt: null, arrivedAt: null },
        since,
      ),
    ).toEqual([]);
  });

  it('o "Cheguei" do portal continua virando arrivedAtDestination (contrato lido pelo spec de rotas)', () => {
    expect(
      dueTransitions(
        { assignedAt: null, dispatchedAt: null, arrivedAt: recent },
        since,
      ),
    ).toContain(ProviderCommandType.REPORT_ARRIVED_AT_DESTINATION);
  });
});

/**
 * O TELEFONE DO ENTREGADOR, que o parceiro exige com 9 a 13 digitos.
 *
 * Ate 29/08/2026 o reporte montava `workerPhone: null` e mandava assim mesmo;
 * `assignDriverBody` derrubava o campo fora da faixa (correcao de 22/08) e o
 * corpo saia SEM o campo obrigatorio. O desfecho era um REJECTED no diario com
 * uma reclamacao de campo que ninguem lia — falha muda.
 */
describe('courierPhoneForPartner / assignReportBlockReason', () => {
  it('aceita a faixa do parceiro e devolve digitos puros', () => {
    expect(courierPhoneForPartner('+55 (11) 99999-0000')).toBe('5511999990000');
    expect(courierPhoneForPartner('11912345678')).toBe('11912345678');
  });

  it('recusa fora da faixa de 9 a 13 digitos', () => {
    expect(courierPhoneForPartner('123')).toBeNull();
    expect(courierPhoneForPartner('12345678')).toBeNull();
    expect(courierPhoneForPartner('12345678901234')).toBeNull();
    expect(courierPhoneForPartner(null)).toBeNull();
  });

  it('telefone valido nao bloqueia o report', () => {
    expect(
      assignReportBlockReason({ name: 'Joana', phone: '11999990000' }),
    ).toBeNull();
  });

  it('motivo nomeia o entregador, o que ha no cadastro e o conserto', () => {
    const motivo = assignReportBlockReason({ name: 'Joana', phone: null });
    expect(motivo).toContain('Joana');
    expect(motivo).toContain('vazio no cadastro');
    expect(motivo).toContain('9 a 13 digitos');
    expect(motivo).toContain('Cadastre o telefone');
    // O caminho de reemissao esta escrito: sem ele o operador conserta o
    // cadastro e nunca entende por que o report nao saiu sozinho.
    expect(motivo).toContain('attemptEpoch');
  });

  it('motivo conta QUANTOS digitos vieram quando o cadastro tem lixo', () => {
    const motivo = assignReportBlockReason({ name: null, phone: '123' });
    expect(motivo).toContain('3 digito(s)');
    expect(motivo).toContain('sem nome no cadastro');
  });
});

/**
 * A LINHA que o diario recebe. Tipada de proposito, e nao lida como `any`
 * campo a campo: e ela que carrega a diferenca entre um comando que vai sair e
 * um comando que nasceu terminal, e um erro de nome de campo aqui (`status` vs
 * `state`) produziria um `undefined` que passa em qualquer `expect`.
 */
type JournalCreate = {
  tenantId: string;
  branchId: string;
  connectionId: string;
  type: ProviderCommandType;
  idempotencyKey: string;
  requestedBy: string;
  payload?: Record<string, unknown>;
  status?: ProviderCommandStatus;
  abandonReason?: string;
};

/** A linha criada por um upsert do harness, sem `any` no caminho. */
function created(
  upsert: Prisma.ProviderCommandJournalUpsertArgs,
): JournalCreate {
  return upsert.create as unknown as JournalCreate;
}

/** A linha de `DeliveryOrder` como a varredura a le (join ja feito). */
type Row = {
  id: string;
  tenantId: string;
  branchId: string;
  courierId: string | null;
  updatedAt: Date;
  assignedAt: Date | null;
  dispatchedAt: Date | null;
  arrivedAt: Date | null;
  connectionId: string;
  merchantRef: string;
  externalId: string;
  courierName: string | null;
  courierPhone: string | null;
  courierVehicle: string | null;
};

/** Outra entrega do entregador, como a consulta de concorrencia a devolve. */
type OtherRow = {
  id: string;
  tenantId: string;
  courierId: string;
  dispatchedAt: Date | null;
  returnedAt: Date | null;
};

type JournalSeed = {
  connectionId: string;
  idempotencyKey: string;
  status: ProviderCommandStatus;
};

type JournalKeyFilter = { in: string[] };

/** Texto do SQL com `?` no lugar de cada bind, para o harness reconhecer a consulta. */
function sqlText(query: Prisma.Sql): string {
  return query.strings.join('?');
}

function byUpdatedAtThenId(a: Row, b: Row): number {
  const delta = a.updatedAt.getTime() - b.updatedAt.getTime();
  return delta !== 0 ? delta : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * O CHECKPOINT falso reproduz a semantica real de `BackgroundJobWatermarkService`
 * (claim recusa slot concluido ou superado; complete exige o claim exato), para
 * os testes provarem o PROTOCOLO e nao so que "alguem foi chamado".
 */
function fakeCheckpoints(initial: Date | null = null) {
  const state = {
    lastClaimedAt: null as Date | null,
    lastCompletedAt: initial,
  };
  const claimSync = (at: Date): boolean => {
    if (
      state.lastCompletedAt &&
      state.lastCompletedAt.getTime() >= at.getTime()
    ) {
      return false;
    }
    if (state.lastClaimedAt && state.lastClaimedAt.getTime() > at.getTime()) {
      return false;
    }
    state.lastClaimedAt = at;
    return true;
  };
  const completeSync = (at: Date): void => {
    if (
      !state.lastClaimedAt ||
      state.lastClaimedAt.getTime() !== at.getTime()
    ) {
      throw new BackgroundJobWatermarkLostError();
    }
    state.lastCompletedAt = at;
  };
  const claim = jest.fn((_name: string, at: Date): Promise<boolean> =>
    Promise.resolve(claimSync(at)),
  );
  const complete = jest.fn((_name: string, at: Date): Promise<void> => {
    try {
      completeSync(at);
      return Promise.resolve();
    } catch (error) {
      return Promise.reject(error as Error);
    }
  });
  const lastCompletedAt = jest.fn(
    (names: readonly string[]): Promise<ReadonlyMap<string, Date>> => {
      const completed = state.lastCompletedAt;
      return Promise.resolve(
        completed
          ? new Map(names.map((name) => [name, completed]))
          : new Map<string, Date>(),
      );
    },
  );
  return { state, claim, complete, lastCompletedAt };
}

type Harness = ReturnType<typeof buildHarness>;

/**
 * O BANCO falso interpreta as tres consultas cruas da varredura (pagina por
 * (`updatedAt`, `id`), outras entregas do entregador, contagem fora da idade)
 * e mantem um diario em memoria alimentado pelos upserts — sem isso a
 * deduplicacao entre duas execucoes nao teria o que provar.
 */
function buildHarness(
  input: {
    rows?: Row[];
    others?: OtherRow[];
    journal?: JournalSeed[];
    checkpoint?: Date | null;
  } = {},
) {
  const rows = input.rows ?? [];
  const others = input.others ?? [];
  const journal = new Map<string, JournalSeed>(
    (input.journal ?? []).map((seed) => [
      `${seed.connectionId}\0${seed.idempotencyKey}`,
      seed,
    ]),
  );
  const upserts: Prisma.ProviderCommandJournalUpsertArgs[] = [];
  const pageQueries: Prisma.Sql[] = [];
  const concurrentQueries: Prisma.Sql[] = [];
  const countQueries: Prisma.Sql[] = [];

  const serve = (query: Prisma.Sql): unknown[] => {
    const text = sqlText(query);
    if (text.includes('COUNT(*)')) {
      countQueries.push(query);
      const [checkpoint, floor] = query.values as [Date, Date];
      return [
        {
          count: rows.filter(
            (row) =>
              row.updatedAt.getTime() >= checkpoint.getTime() &&
              row.updatedAt.getTime() < floor.getTime(),
          ).length,
        },
      ];
    }
    if (text.includes('FROM "DeliveryOrder" AS other')) {
      concurrentQueries.push(query);
      // Os binds dos pares (tenant, entregador) vem antes dos dois carimbos.
      const values = query.values;
      const pairs = new Set<string>();
      for (let index = 0; index + 1 < values.length - 2; index += 2) {
        pairs.add(`${String(values[index])}\0${String(values[index + 1])}`);
      }
      return others.filter((other) =>
        pairs.has(`${other.tenantId}\0${other.courierId}`),
      );
    }
    pageQueries.push(query);
    const limit = Number(/LIMIT (\d+)/.exec(text)?.[1] ?? '0');
    const sorted = rows
      .filter((row) => row.assignedAt || row.dispatchedAt || row.arrivedAt)
      .sort(byUpdatedAtThenId);
    let selected: Row[];
    if (text.includes('(delivery."updatedAt", delivery."id") >')) {
      const [afterAt, afterId] = query.values as [Date, string];
      selected = sorted.filter(
        (row) =>
          row.updatedAt.getTime() > afterAt.getTime() ||
          (row.updatedAt.getTime() === afterAt.getTime() && row.id > afterId),
      );
    } else {
      const [from] = query.values as [Date];
      selected = sorted.filter(
        (row) => row.updatedAt.getTime() >= from.getTime(),
      );
    }
    return selected.slice(0, limit);
  };
  const $queryRaw = jest.fn((query: Prisma.Sql): Promise<unknown[]> =>
    Promise.resolve(serve(query)),
  );

  const findMany = jest.fn(
    (
      args: Prisma.ProviderCommandJournalFindManyArgs,
    ): Promise<Array<{ connectionId: string; idempotencyKey: string }>> => {
      const where = args.where ?? {};
      const keys = (where.idempotencyKey as JournalKeyFilter).in;
      const connectionId = where.connectionId as string;
      return Promise.resolve(
        keys
          .filter((key) => journal.has(`${connectionId}\0${key}`))
          .map((key) => ({ connectionId, idempotencyKey: key })),
      );
    },
  );
  const upsert = jest.fn(
    (args: Prisma.ProviderCommandJournalUpsertArgs): Promise<unknown> => {
      upserts.push(args);
      const create = created(args);
      const key = `${create.connectionId}\0${create.idempotencyKey}`;
      if (!journal.has(key)) {
        journal.set(key, {
          connectionId: create.connectionId,
          idempotencyKey: create.idempotencyKey,
          status: create.status ?? ProviderCommandStatus.PENDING,
        });
      }
      return Promise.resolve(args.create);
    },
  );

  const prisma = { $queryRaw, providerCommandJournal: { findMany, upsert } };
  const checkpoints = fakeCheckpoints(input.checkpoint ?? null);
  const service = new ChannelLogisticsReporterService(
    prisma as unknown as PrismaService,
    checkpoints as unknown as BackgroundJobWatermarkService,
  );
  return {
    service,
    prisma,
    checkpoints,
    upserts,
    journal,
    pageQueries,
    concurrentQueries,
    countQueries,
    findMany,
  };
}

const NOW = new Date('2026-07-31T12:10:00Z');

function deliveryRow(overrides: Partial<Row> = {}): Row {
  const assignedAt =
    overrides.assignedAt === undefined
      ? new Date('2026-07-31T12:05:00Z')
      : overrides.assignedAt;
  return {
    id: 'entrega-001',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    courierId: 'courier-1',
    updatedAt: new Date('2026-07-31T12:05:00Z'),
    assignedAt,
    dispatchedAt: null,
    arrivedAt: null,
    connectionId: 'conn-1',
    merchantRef: 'merchant-1',
    externalId: 'pedido-1',
    courierName: 'Joana',
    courierPhone: '+55 11 99999-0000',
    courierVehicle: 'BIKE',
    ...overrides,
  };
}

function typesOf(h: Harness): ProviderCommandType[] {
  return h.upserts.map((u) => created(u).type);
}

function keyFor(row: Row, type: ProviderCommandType): string {
  return deriveCommandIdempotencyKey({
    connectionId: row.connectionId,
    merchantRef: row.merchantRef,
    externalId: row.externalId,
    type,
  });
}

describe('ChannelLogisticsReporterService', () => {
  /** O que o servico escreveu no log durante o caso, por nivel. */
  let warnings: string[];
  let logs: string[];
  let spies: jest.SpyInstance[];

  beforeEach(() => {
    warnings = [];
    logs = [];
    spies = [
      jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation((message: unknown) => {
          warnings.push(String(message));
        }),
      jest
        .spyOn(Logger.prototype, 'log')
        .mockImplementation((message: unknown) => {
          logs.push(String(message));
        }),
    ];
  });

  afterEach(() => {
    for (const spy of spies) spy.mockRestore();
  });

  it('varre tambem deliveredBy NULL — a mesma regra de entrega propria do aceite', async () => {
    // O aceite cria a rota quando `deliveredBy` esta AUSENTE (payload nem
    // sempre traz o campo) e o sync so grava o campo quando ele vem. Filtrar
    // apenas 'MERCHANT' deixaria essas entregas invisiveis ao reporte: o
    // cliente veria "preparando" ate a conclusao — a cegueira que este job
    // existe para curar.
    const h = buildHarness();
    await h.service.reportRecentTransitions(NOW);
    expect(h.pageQueries).toHaveLength(1);
    expect(sqlText(h.pageQueries[0])).toContain(
      `(link."deliveredBy" = 'MERCHANT' OR link."deliveredBy" IS NULL)`,
    );
  });

  it('enfileira REPORT_DRIVER_ASSIGNED com o motoboy LOCAL no payload', async () => {
    const h = buildHarness({ rows: [deliveryRow()] });
    const result = await h.service.reportRecentTransitions(NOW);
    // Dois degraus saem do MESMO assignedAt: quem assumiu e onde ele esta.
    expect(result).toMatchObject({
      scanned: 1,
      enqueued: 2,
      skipped: 0,
      alreadyJournaled: 0,
      expired: 0,
      drained: true,
    });
    expect(h.upserts).toHaveLength(2);
    const create = created(h.upserts[0]);
    expect(create.type).toBe(ProviderCommandType.REPORT_DRIVER_ASSIGNED);
    expect(create.tenantId).toBe('tenant-1');
    expect(create.requestedBy).toBe('logistica-reversa');
    expect(create.payload).toEqual({
      workerName: 'Joana',
      // Digitos puros ja aqui: o corpo que sai do diario e o corpo que o
      // parceiro aceita, sem depender de o adapter salvar a mascara.
      workerPhone: '5511999990000',
      workerVehicleType: 'BICYCLE',
    });
    // Reaberto nunca: o update do upsert e vazio por contrato do diario.
    expect(h.upserts[0].update).toEqual({});
  });

  it('o degrau da ORIGEM sai logo depois do assign, sem payload e sem chave repetida', async () => {
    const h = buildHarness({ rows: [deliveryRow()] });
    await h.service.reportRecentTransitions(NOW);
    expect(typesOf(h)).toEqual([
      ProviderCommandType.REPORT_DRIVER_ASSIGNED,
      ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
    ]);
    expect(created(h.upserts[1]).payload).toBeUndefined();
    // O TIPO entra na chave: dois degraus do mesmo instante nao se engolem.
    expect(created(h.upserts[0]).idempotencyKey).not.toBe(
      created(h.upserts[1]).idempotencyKey,
    );
  });

  it('uma linha com duas transicoes recentes gera os comandos da escada', async () => {
    const h = buildHarness({
      rows: [deliveryRow({ dispatchedAt: new Date('2026-07-31T12:07:00Z') })],
    });
    const result = await h.service.reportRecentTransitions(NOW);
    expect(result.enqueued).toBe(3);
    expect(typesOf(h)).toEqual([
      ProviderCommandType.REPORT_DRIVER_ASSIGNED,
      ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
      ProviderCommandType.REPORT_DISPATCHED,
    ]);
    // Transicoes distintas derivam chaves distintas — sem isso a segunda
    // engoliria a primeira no diario.
    expect(new Set(h.upserts.map((u) => created(u).idempotencyKey)).size).toBe(
      3,
    );
  });

  it('C07 (servico): reserva com o motoboy na rua so enfileira o assign; o despacho traz origem + dispatch', async () => {
    const row = deliveryRow();
    const naRua: OtherRow = {
      id: 'entrega-anterior',
      tenantId: 'tenant-1',
      courierId: 'courier-1',
      dispatchedAt: new Date('2026-07-31T11:40:00Z'),
      returnedAt: null,
    };
    const reservada = buildHarness({ rows: [row], others: [naRua] });
    await reservada.service.reportRecentTransitions(NOW);
    expect(typesOf(reservada)).toEqual([
      ProviderCommandType.REPORT_DRIVER_ASSIGNED,
    ]);
    // A consulta de concorrencia filtra por PAR (tenant, entregador), nunca so
    // pelo id do entregador — o mesmo cuidado de escopo das demais leituras.
    expect(reservada.concurrentQueries).toHaveLength(1);
    expect(reservada.concurrentQueries[0].values.slice(0, 2)).toEqual([
      'tenant-1',
      'courier-1',
    ]);

    // Depois: a mesma entrega saiu. A origem ancora no despacho e CONTINUA
    // antes do dispatch na ordem de criacao — a escada que o parceiro le.
    const despachada = buildHarness({
      rows: [
        {
          ...row,
          dispatchedAt: new Date('2026-07-31T12:08:00Z'),
          updatedAt: new Date('2026-07-31T12:08:00Z'),
        },
      ],
      others: [naRua],
      journal: [
        {
          connectionId: row.connectionId,
          idempotencyKey: keyFor(
            row,
            ProviderCommandType.REPORT_DRIVER_ASSIGNED,
          ),
          status: ProviderCommandStatus.SUCCEEDED,
        },
      ],
    });
    const result = await despachada.service.reportRecentTransitions(NOW);
    expect(typesOf(despachada)).toEqual([
      ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
      ProviderCommandType.REPORT_DISPATCHED,
    ]);
    expect(result).toMatchObject({ enqueued: 2, alreadyJournaled: 1 });
  });

  it('a corrida do entregador ja RECOLHIDA nao o mantem na rua (returnedAt coalescido com a corrida)', async () => {
    // A consulta devolve `returnedAt` ja coalescido com `DeliveryRun.returnedAt`;
    // aqui o harness entrega o valor coalescido. O que se prova e que uma
    // volta registrada ANTES do assign devolve a base ao assign.
    const h = buildHarness({
      rows: [deliveryRow()],
      others: [
        {
          id: 'entrega-anterior',
          tenantId: 'tenant-1',
          courierId: 'courier-1',
          dispatchedAt: new Date('2026-07-31T11:40:00Z'),
          returnedAt: new Date('2026-07-31T12:00:00Z'),
        },
      ],
    });
    await h.service.reportRecentTransitions(NOW);
    expect(typesOf(h)).toEqual([
      ProviderCommandType.REPORT_DRIVER_ASSIGNED,
      ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
    ]);
  });

  it('comando ja no diario nao e reenfileirado (varredura idempotente)', async () => {
    const row = deliveryRow();
    const h = buildHarness({
      rows: [row],
      journal: [
        ProviderCommandType.REPORT_DRIVER_ASSIGNED,
        ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
      ].map((type) => ({
        connectionId: row.connectionId,
        idempotencyKey: keyFor(row, type),
        status: ProviderCommandStatus.PENDING,
      })),
    });
    const result = await h.service.reportRecentTransitions(NOW);
    expect(result).toMatchObject({
      scanned: 1,
      enqueued: 0,
      skipped: 0,
      alreadyJournaled: 2,
    });
    expect(h.upserts).toHaveLength(0);
    // A pergunta ao diario e UMA por conexao e por pagina, com tenantId
    // literal — nao um findUnique por transicao.
    expect(h.findMany).toHaveBeenCalledTimes(1);
    expect(h.findMany.mock.calls[0][0].where).toMatchObject({
      tenantId: 'tenant-1',
      connectionId: 'conn-1',
    });
  });

  it('comando abandonado ou rejeitado por decisao NAO reabre', async () => {
    // O operador abandonou o assign com motivo escrito e o parceiro rejeitou a
    // origem. A varredura reencontra a linha (releitura pela sobreposicao, ou
    // a entrega foi reatualizada) e NAO pode desfazer nenhuma das duas
    // decisoes: reabrir seria a maquina brigando com o humano e com o
    // parceiro. A reemissao deliberada e por `attemptEpoch`.
    const row = deliveryRow();
    const h = buildHarness({
      rows: [row],
      journal: [
        {
          connectionId: row.connectionId,
          idempotencyKey: keyFor(
            row,
            ProviderCommandType.REPORT_DRIVER_ASSIGNED,
          ),
          status: ProviderCommandStatus.ABANDONED,
        },
        {
          connectionId: row.connectionId,
          idempotencyKey: keyFor(
            row,
            ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
          ),
          status: ProviderCommandStatus.REJECTED,
        },
      ],
    });
    const result = await h.service.reportRecentTransitions(NOW);
    expect(h.upserts).toHaveLength(0);
    expect(result).toMatchObject({ enqueued: 0, alreadyJournaled: 2 });
    expect(
      h.journal.get(
        `${row.connectionId}\0${keyFor(row, ProviderCommandType.REPORT_DRIVER_ASSIGNED)}`,
      )?.status,
    ).toBe(ProviderCommandStatus.ABANDONED);
  });

  it('entregador sem telefone: o assign NASCE ABANDONED com motivo legivel', async () => {
    // O caso que era mudo. Antes: payload com `workerPhone: null`, o adapter
    // derrubava o campo, o parceiro recusava por campo obrigatorio e o REJECTED
    // ficava no diario sem ninguem saber que a causa era o CADASTRO.
    const h = buildHarness({
      rows: [
        deliveryRow({
          courierName: 'Joana',
          courierPhone: null,
          courierVehicle: null,
        }),
      ],
    });
    const result = await h.service.reportRecentTransitions(NOW);

    const assign = created(h.upserts[0]);
    expect(assign.type).toBe(ProviderCommandType.REPORT_DRIVER_ASSIGNED);
    expect(assign.status).toBe(ProviderCommandStatus.ABANDONED);
    expect(assign.abandonReason).toContain('Joana');
    expect(assign.abandonReason).toContain('Cadastre o telefone');
    // Sem payload: nada de `workerPhone: null` viajando para o parceiro.
    expect(assign.payload).toBeUndefined();
    // Contado como PULADO, nao como enfileirado: "0 enfileirados" tem duas
    // causas opostas e o numero e o que separa as duas.
    expect(result).toMatchObject({ scanned: 1, enqueued: 1, skipped: 1 });
  });

  it('a falta do telefone NAO cala os outros degraus da escada', async () => {
    // Calar "saiu para entrega" e "chegou" por causa do cadastro deixaria o
    // cliente sem rastreio nenhum — o telefone so e exigido no assignDriver.
    const h = buildHarness({
      rows: [
        deliveryRow({
          courierPhone: '123',
          dispatchedAt: new Date('2026-07-31T12:07:00Z'),
          arrivedAt: new Date('2026-07-31T12:09:00Z'),
        }),
      ],
    });
    const result = await h.service.reportRecentTransitions(NOW);
    const porTipo = new Map(
      h.upserts.map((u) => [created(u).type, created(u).status]),
    );
    expect(porTipo.get(ProviderCommandType.REPORT_DRIVER_ASSIGNED)).toBe(
      ProviderCommandStatus.ABANDONED,
    );
    for (const type of [
      ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
      ProviderCommandType.REPORT_DISPATCHED,
      ProviderCommandType.REPORT_ARRIVED_AT_DESTINATION,
    ]) {
      expect(porTipo.has(type)).toBe(true);
      expect(porTipo.get(type)).toBeUndefined();
    }
    expect(result).toMatchObject({ scanned: 1, enqueued: 3, skipped: 1 });
  });

  it('transicao mais velha que a idade maxima fica FORA, contada e registrada — os degraus recentes saem', async () => {
    // Ate 26/09/2026 isto era a janela de 15 minutos calando em silencio. O
    // assign de 25 h atras nunca foi reportado (nao consta no diario) e agora e
    // historia: reporta-lo como novidade confundiria o cliente. Mas o "chegou"
    // de agora e fato novo e sai. E o que ficou fora aparece no log, nomeado.
    const h = buildHarness({
      rows: [
        deliveryRow({
          assignedAt: new Date(NOW.getTime() - REPORT_MAX_AGE_MS - 60 * 60_000),
          arrivedAt: new Date('2026-07-31T12:09:00Z'),
          updatedAt: new Date('2026-07-31T12:09:00Z'),
        }),
      ],
    });
    const result = await h.service.reportRecentTransitions(NOW);
    expect(typesOf(h)).toEqual([
      ProviderCommandType.REPORT_ARRIVED_AT_DESTINATION,
    ]);
    expect(created(h.upserts[0]).payload).toBeUndefined();
    expect(result).toMatchObject({ enqueued: 1, expired: 2 });
    expect(warnings).toHaveLength(1);
    const aviso = JSON.parse(warnings[0]) as {
      event: string;
      expired: number;
      samples: Array<{ externalId: string; type: string }>;
    };
    expect(aviso.event).toBe('channel_logistics_report_expired');
    expect(aviso.expired).toBe(2);
    expect(aviso.samples.map((sample) => sample.type)).toEqual([
      ProviderCommandType.REPORT_DRIVER_ASSIGNED,
      ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
    ]);
  });

  it('transicao antiga JA reportada nao vira alarme quando a linha e reatualizada', async () => {
    // A baixa de uma entrega de ontem empurra o `updatedAt` para hoje e a
    // linha volta a ser lida. Os degraus dela constam no diario ha um dia:
    // sao releitura esperada, nao "transicao expirada" — o diario e conferido
    // ANTES da idade justamente para o log nao gritar a cada baixa.
    const row = deliveryRow({
      assignedAt: new Date(NOW.getTime() - REPORT_MAX_AGE_MS - 60 * 60_000),
      updatedAt: new Date('2026-07-31T12:09:00Z'),
    });
    const h = buildHarness({
      rows: [row],
      journal: [
        ProviderCommandType.REPORT_DRIVER_ASSIGNED,
        ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
      ].map((type) => ({
        connectionId: row.connectionId,
        idempotencyKey: keyFor(row, type),
        status: ProviderCommandStatus.SUCCEEDED,
      })),
    });
    const result = await h.service.reportRecentTransitions(NOW);
    expect(result).toMatchObject({ expired: 0, alreadyJournaled: 2 });
    expect(warnings).toEqual([]);
  });

  describe('checkpoint duravel', () => {
    it('sem checkpoint, a varredura comeca no piso de idade e dura o updatedAt da ultima linha', async () => {
      const h = buildHarness({ rows: [deliveryRow()] });
      const result = await h.service.reportRecentTransitions(NOW);
      expect(h.pageQueries[0].values).toEqual([
        new Date(NOW.getTime() - REPORT_MAX_AGE_MS),
      ]);
      expect(h.checkpoints.claim).toHaveBeenCalledWith(
        LOGISTICS_REPORTER_WATERMARK,
        new Date('2026-07-31T12:05:00Z'),
      );
      expect(h.checkpoints.complete).toHaveBeenCalledWith(
        LOGISTICS_REPORTER_WATERMARK,
        new Date('2026-07-31T12:05:00Z'),
      );
      expect(h.checkpoints.state.lastCompletedAt).toEqual(
        new Date('2026-07-31T12:05:00Z'),
      );
      expect(result.checkpoint).toEqual(new Date('2026-07-31T12:05:00Z'));
    });

    it('C09: um worker parado por 40 minutos recupera TODAS as transicoes nao reportadas', async () => {
      // A janela fixa de 15 minutos perdia para sempre o que aconteceu entre
      // o minuto 40 e o minuto 15 antes da volta. Com o checkpoint, a
      // retomada e de onde parou: nada do intervalo se perde.
      const checkpoint = new Date(NOW.getTime() - 40 * 60_000);
      const minutosAtras = (min: number) =>
        new Date(NOW.getTime() - min * 60_000);
      const rows: Row[] = [
        deliveryRow({
          id: 'entrega-001',
          externalId: 'pedido-1',
          assignedAt: minutosAtras(38),
          updatedAt: minutosAtras(38),
        }),
        deliveryRow({
          id: 'entrega-002',
          externalId: 'pedido-2',
          assignedAt: minutosAtras(39),
          dispatchedAt: minutosAtras(25),
          updatedAt: minutosAtras(25),
        }),
        deliveryRow({
          id: 'entrega-003',
          externalId: 'pedido-3',
          assignedAt: minutosAtras(39),
          dispatchedAt: minutosAtras(30),
          arrivedAt: minutosAtras(3),
          updatedAt: minutosAtras(3),
        }),
      ];
      const h = buildHarness({ rows, checkpoint });
      const result = await h.service.reportRecentTransitions(NOW, {
        overlapMs: 0,
      });
      // Retomou EXATAMENTE do checkpoint (sobreposicao zerada no teste).
      expect(h.pageQueries[0].values).toEqual([checkpoint]);
      expect(result).toMatchObject({
        scanned: 3,
        enqueued: 2 + 3 + 4,
        expired: 0,
        drained: true,
        checkpoint: minutosAtras(3),
      });
      expect(
        new Set(h.upserts.map((u) => created(u).idempotencyKey)).size,
      ).toBe(9);
      expect(h.checkpoints.state.lastCompletedAt).toEqual(minutosAtras(3));
    });

    it('retoma com sobreposicao e a releitura cai no diario, nao em comando novo', async () => {
      // `updatedAt` e carimbado no statement e a linha aparece no COMMIT: uma
      // transacao longa pode surgir com carimbo anterior a um checkpoint ja
      // avancado. A sobreposicao a apanha; o preco e reler o que ja saiu.
      const checkpoint = new Date('2026-07-31T12:05:00Z');
      const row = deliveryRow({ updatedAt: checkpoint });
      const h = buildHarness({
        rows: [row],
        checkpoint,
        journal: [
          ProviderCommandType.REPORT_DRIVER_ASSIGNED,
          ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
        ].map((type) => ({
          connectionId: row.connectionId,
          idempotencyKey: keyFor(row, type),
          status: ProviderCommandStatus.SUCCEEDED,
        })),
      });
      const result = await h.service.reportRecentTransitions(NOW);
      expect(h.pageQueries[0].values).toEqual([
        new Date(checkpoint.getTime() - REPORT_SCAN_OVERLAP_MS),
      ]);
      expect(result).toMatchObject({
        scanned: 1,
        enqueued: 0,
        alreadyJournaled: 2,
      });
      expect(h.upserts).toHaveLength(0);
      // Nada novo: o claim e recusado (slot ja concluido) e o checkpoint fica.
      expect(h.checkpoints.complete).not.toHaveBeenCalled();
      expect(h.checkpoints.state.lastCompletedAt).toEqual(checkpoint);
    });

    it('checkpoint mais velho que o piso: conta o que ficou fora, registra e retoma do piso', async () => {
      // Worker parado por mais tempo que a idade maxima. O que esta entre o
      // checkpoint e o piso nao vira comando (seria noticia velha), mas
      // tambem nao vira silencio: conta e log.
      const checkpoint = new Date(
        NOW.getTime() - REPORT_MAX_AGE_MS - 3 * 60 * 60_000,
      );
      const foraDaIdade = deliveryRow({
        id: 'entrega-velha',
        externalId: 'pedido-velho',
        assignedAt: new Date(checkpoint.getTime() + 60_000),
        updatedAt: new Date(checkpoint.getTime() + 60_000),
      });
      const recente = deliveryRow({
        id: 'entrega-nova',
        externalId: 'pedido-novo',
      });
      const h = buildHarness({ rows: [foraDaIdade, recente], checkpoint });
      const result = await h.service.reportRecentTransitions(NOW);
      const floor = new Date(NOW.getTime() - REPORT_MAX_AGE_MS);
      expect(h.countQueries).toHaveLength(1);
      expect(h.countQueries[0].values).toEqual([checkpoint, floor]);
      expect(h.pageQueries[0].values).toEqual([floor]);
      expect(result).toMatchObject({
        skippedByAge: 1,
        scanned: 1,
        enqueued: 2,
      });
      expect(
        h.upserts.map(
          (u) => (u.create as unknown as { externalId: string }).externalId,
        ),
      ).toEqual(['pedido-novo', 'pedido-novo']);
      const aviso = JSON.parse(warnings[0]) as {
        event: string;
        rows: number;
      };
      expect(aviso.event).toBe('channel_logistics_report_skipped_by_age');
      expect(aviso.rows).toBe(1);
    });

    it('claim recusado (outro worker a frente) nao completa e nao lanca', async () => {
      const h = buildHarness({ rows: [deliveryRow()] });
      h.checkpoints.claim.mockResolvedValue(false);
      await expect(
        h.service.reportRecentTransitions(NOW),
      ).resolves.toMatchObject({ enqueued: 2 });
      expect(h.checkpoints.complete).not.toHaveBeenCalled();
    });

    it('complete que perdeu a posse do slot e absorvido: o checkpoint valido e o do outro', async () => {
      const h = buildHarness({ rows: [deliveryRow()] });
      h.checkpoints.complete.mockRejectedValue(
        new BackgroundJobWatermarkLostError(),
      );
      await expect(
        h.service.reportRecentTransitions(NOW),
      ).resolves.toMatchObject({ enqueued: 2 });
    });

    it('qualquer outro erro ao durar o checkpoint sobe para o chamador', async () => {
      const h = buildHarness({ rows: [deliveryRow()] });
      h.checkpoints.complete.mockRejectedValue(new Error('banco caiu'));
      await expect(h.service.reportRecentTransitions(NOW)).rejects.toThrow(
        'banco caiu',
      );
    });
  });

  describe('paginacao e teto', () => {
    const BASE = new Date('2026-07-31T11:00:00Z');

    /** 300 entregas com a escada COMPLETA, uma por segundo de `updatedAt`. */
    function trezentas(): Row[] {
      return Array.from({ length: 300 }, (_, index) => {
        const at = new Date(BASE.getTime() + index * 1_000);
        return deliveryRow({
          id: `entrega-${String(index).padStart(3, '0')}`,
          externalId: `pedido-${String(index).padStart(3, '0')}`,
          assignedAt: at,
          dispatchedAt: at,
          arrivedAt: at,
          updatedAt: at,
        });
      });
    }

    const ESCADA = [
      ProviderCommandType.REPORT_DRIVER_ASSIGNED,
      ProviderCommandType.REPORT_ARRIVED_AT_ORIGIN,
      ProviderCommandType.REPORT_DISPATCHED,
      ProviderCommandType.REPORT_ARRIVED_AT_DESTINATION,
    ];

    function escadaPorPedido(h: Harness): Map<string, ProviderCommandType[]> {
      const porPedido = new Map<string, ProviderCommandType[]>();
      for (const upsert of h.upserts) {
        const create = created(upsert) as JournalCreate & {
          externalId: string;
        };
        const lista = porPedido.get(create.externalId) ?? [];
        lista.push(create.type);
        porPedido.set(create.externalId, lista);
      }
      return porPedido;
    }

    it('C10: 300 transicoes pendentes — nenhuma perdida, nenhuma repetida, escada por pedido, lotes de 200', async () => {
      const h = buildHarness({ rows: trezentas() });
      const result = await h.service.reportRecentTransitions(NOW);

      // Duas paginas: 200 cheias + 100 (menor que o lote = drenou).
      expect(h.pageQueries).toHaveLength(2);
      expect(sqlText(h.pageQueries[0])).toContain('LIMIT 200');
      expect(sqlText(h.pageQueries[1])).toContain(
        '(delivery."updatedAt", delivery."id") >',
      );
      expect(h.pageQueries[1].values).toEqual([
        new Date(BASE.getTime() + 199 * 1_000),
        'entrega-199',
      ]);
      expect(result).toMatchObject({
        scanned: 300,
        enqueued: 1_200,
        skipped: 0,
        alreadyJournaled: 0,
        pages: 2,
        drained: true,
      });
      // Nenhuma repetida: 1.200 chaves distintas em 1.200 upserts.
      expect(h.upserts).toHaveLength(1_200);
      expect(
        new Set(h.upserts.map((u) => created(u).idempotencyKey)).size,
      ).toBe(1_200);
      // Nenhuma perdida e a ordem da escada preservada em CADA pedido.
      const porPedido = escadaPorPedido(h);
      expect(porPedido.size).toBe(300);
      for (const escada of porPedido.values()) expect(escada).toEqual(ESCADA);
      // O checkpoint e o `updatedAt` da ultima linha, durado a cada pagina.
      expect(h.checkpoints.complete).toHaveBeenCalledTimes(2);
      expect(h.checkpoints.state.lastCompletedAt).toEqual(
        new Date(BASE.getTime() + 299 * 1_000),
      );
    });

    it('o teto por execucao para no lote e o proximo tick continua de onde parou, sem reler o backlog', async () => {
      // O defeito antigo: com mais de 200 linhas na janela, todo tick relia
      // as MESMAS 200 e as posteriores esperavam a janela esvaziar. Agora o
      // teto e um ponto de parada com checkpoint, nao um lote unico.
      const h = buildHarness({ rows: trezentas() });
      const primeira = await h.service.reportRecentTransitions(NOW, {
        maxRowsPerSweep: 200,
        overlapMs: 0,
      });
      expect(primeira).toMatchObject({
        scanned: 200,
        enqueued: 800,
        drained: false,
        checkpoint: new Date(BASE.getTime() + 199 * 1_000),
      });
      expect(logs).toHaveLength(1);
      expect(logs[0]).toContain('channel_logistics_report_ceiling');
      // Uma pagina so: o teto coincide com o lote e a varredura para ali.
      expect(h.pageQueries).toHaveLength(1);

      const segunda = await h.service.reportRecentTransitions(NOW, {
        maxRowsPerSweep: 200,
        overlapMs: 0,
      });
      // Retomou do checkpoint (inclusivo): a linha 199 e relida e cai no
      // diario; as 100 restantes viram comando. Nada das 199 anteriores e
      // relido.
      expect(h.pageQueries[1].values).toEqual([
        new Date(BASE.getTime() + 199 * 1_000),
      ]);
      expect(segunda).toMatchObject({
        scanned: 101,
        enqueued: 400,
        alreadyJournaled: 4,
        drained: true,
      });
      expect(h.upserts).toHaveLength(1_200);
      expect(
        new Set(h.upserts.map((u) => created(u).idempotencyKey)).size,
      ).toBe(1_200);
      for (const escada of escadaPorPedido(h).values()) {
        expect(escada).toEqual(ESCADA);
      }

      // Terceiro tick sem nada novo: so a linha do checkpoint e relida, e
      // nenhum comando sai — "sem fome" e tambem "sem reler o lote".
      const terceira = await h.service.reportRecentTransitions(NOW, {
        overlapMs: 0,
      });
      expect(terceira).toMatchObject({
        scanned: 1,
        enqueued: 0,
        alreadyJournaled: 4,
        drained: true,
      });
      expect(h.upserts).toHaveLength(1_200);
    });

    it('linhas sem transicao nao ocupam a pagina', async () => {
      const h = buildHarness({
        rows: [
          deliveryRow({
            id: 'entrega-pendente',
            assignedAt: null,
            updatedAt: new Date('2026-07-31T12:01:00Z'),
          }),
          deliveryRow({ id: 'entrega-atribuida' }),
        ],
      });
      const result = await h.service.reportRecentTransitions(NOW);
      expect(result).toMatchObject({ scanned: 1, enqueued: 2 });
    });
  });
});

/**
 * O CABECALHO do servico e documentacao operacional: e o primeiro lugar que
 * alguem le ao investigar por que o cliente do iFood recebeu "entregador a
 * caminho" de uma entrega da frota propria.
 *
 * Ele afirmava que o caminho REST nao estava confirmado e que o adapter
 * respondia PERMANENT com um codigo IFOOD_LOGISTICS_PATH_UNCONFIRMED — um
 * estado inofensivo ("so registra a intencao") que o codigo ha muito deixou
 * de ter: o adapter faz POST real em /logistics/v1.0/orders/{id}/... com 202
 * provado por sonda, e o identificador nunca existiu em lugar nenhum do
 * repositorio. Quem lesse o cabecalho descartaria este servico como origem
 * do evento indevido — que e exatamente onde ele nasce.
 */
describe('cabecalho honesto do servico', () => {
  const source = readFileSync(
    join(__dirname, 'channel-logistics-reporter.service.ts'),
    'utf8',
  );

  it('nao promete um identificador que nao existe no repositorio', () => {
    expect(source).not.toContain('IFOOD_LOGISTICS_PATH_UNCONFIRMED');
  });

  it('diz que ESTE servico escreve no pedido do parceiro', () => {
    expect(source).toContain('ESTE SERVICO ESCREVE NO PEDIDO DO PARCEIRO');
    expect(source).toContain('/logistics/v1.0/orders/');
  });

  it('nomeia o degrau que a casa NAO reporta e para onde ir', () => {
    // Quem investigar "por que a homologacao do Logistics reprovou no
    // goingToOrigin" tem de achar a resposta aqui, na primeira leitura, e nao
    // descobrir por ausencia depois de ler a funcao inteira.
    expect(source).toContain('REPORT_GOING_TO_ORIGIN');
    expect(source).toContain('docs/homologacao-ifood.md');
  });

  it('nao afirma mais que atribuido e o mesmo que chegou a origem', () => {
    // A frase antiga da tabela era o defeito escrito: quem a lesse concluiria
    // que o assign prova presenca. A decisao agora tem nome e o cabecalho
    // aponta para ela.
    expect(source).not.toContain('`assignedAt` (ASSIGNED = ja na loja)');
    expect(source).toContain('arrivedAtOriginBasis');
    expect(source).toContain('ATRIBUIDO NAO E CHEGOU A ORIGEM');
  });
});
