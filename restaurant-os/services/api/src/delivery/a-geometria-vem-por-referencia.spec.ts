import { NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { JwtPayload } from '../auth/auth.types';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { requiredPermissions } from '../testing/controller-metadata';
import { DeliveryController } from './delivery.controller';
import {
  DeliveryMapGeometryQueryDto,
  DeliveryMapSnapshotQueryDto,
} from './delivery.dto';
import { DeliveryService } from './delivery.service';
import {
  MAP_GEOMETRY_MAX_REFS,
  mapGeometryRef,
  type LngLat,
} from './map-geometry-ref';

/**
 * V2-P23 — A GEOMETRIA ESTAVEL NAO VOLTA EM TODA RELEITURA (Entregas V3).
 *
 * O instantaneo do mapa e relido a cada 30 s e a cada evento de entrega; as
 * pernas gravadas pelo roteirizador eram 81% a 91% dele comprimido e voltavam
 * iguais toda vez. O modo por referencia (`?geometry=ref`) troca as
 * coordenadas de cada perna gravada pela referencia do conteudo, e
 * `GET /delivery/map-geometry` devolve as coordenadas das referencias que o
 * cliente ainda nao tem. Este spec prova, sobre o `DeliveryService` real com o
 * banco dublado:
 *  - o modo antigo e o de sempre (sem o parametro, nenhuma referencia);
 *  - o modo por referencia nao leva coordenada de perna gravada, e hidratado
 *    pela leitura da geometria ele e o modo antigo BYTE A BYTE;
 *  - a leitura da geometria e escopada (tenant + filial do token): a
 *    referencia de outra filial nao e achada;
 *  - a referencia e estavel: a mesma perna da a mesma referencia.
 * A prova contra o Postgres de verdade, com duas filiais, esta em
 * `delivery-snapshot-load.integration.spec.ts` (V2-P23).
 */

const NOW = new Date('2026-09-29T15:00:00.000Z');
const TENANT = 'tenant';
const BRANCH = 'branch';
const OUTRA = 'outra-filial';
const branch = {
  name: 'Loja',
  latitude: -23.55,
  longitude: -46.63,
  addressLabel: 'Centro',
  deliveryConfig: null,
  timezone: 'America/Sao_Paulo',
};

/** Uma perna "de rua": n pontos saindo de um canto, 6 casas como o roteirizador grava. */
function perna(n: number, lng: number, lat: number): LngLat[] {
  return Array.from({ length: n }, (_, i) => [
    Math.round((lng - i * 0.000137) * 1e6) / 1e6,
    Math.round((lat - i * 0.000091) * 1e6) / 1e6,
  ]);
}

type Status = 'PENDING' | 'DISPATCHED' | 'DELIVERED';

function row(
  id: string,
  status: Status,
  geometry: { route?: LngLat[] | null; back?: LngLat[] | null } = {},
  branchId = BRANCH,
) {
  const out = status !== 'PENDING';
  return {
    tenantId: TENANT,
    branchId,
    id,
    version: 1,
    code: `#${id}`,
    customerName: 'Cliente',
    phone: '15000000000',
    addressLine: 'Rua Um',
    neighborhood: 'Centro',
    latitude: -23.561,
    longitude: -46.641,
    items: [{ name: 'Prato', qty: 1 }],
    totalCents: 2500,
    status,
    courierId: out ? 'courier' : null,
    routeSeq: out ? 1 : null,
    distanceMeters: 1800,
    plannedLegMeters: null,
    etaMinutes: 12,
    plannedEtaMinutes: null,
    placedAt: new Date('2026-09-29T14:00:00.000Z'),
    promisedAt: null,
    promisedDeadlineAt: null,
    dispatchedAt: out ? new Date('2026-09-29T14:30:00.000Z') : null,
    deliveredAt:
      status === 'DELIVERED' ? new Date('2026-09-29T14:50:00.000Z') : null,
    routeGeometry: geometry.route ?? null,
    returnGeometry: geometry.back ?? null,
    routeDurationSec: 600,
    routeSource: 'mapbox',
    routeChoiceIndex: 0,
    routeLabel: 'Mais rápida',
    routeCongestion: 'LOW',
    deliveryFeeCents: 500,
    returnDistanceMeters: 900,
    totalTravelMeters: 2700,
    returnRouteDurationSec: 300,
    arrivedAt: null,
    settledAt: null,
    returnedAt: null,
    paymentStatus: 'PENDING',
    paymentMethod: null,
    amountReceivedCents: null,
    changeCents: 0,
    channelDriverRequest: null,
  };
}

type Row = ReturnType<typeof row>;

/** As entregas das duas filiais do mesmo tenant. */
function linhas(): Row[] {
  return [
    // Na bancada: a perna gravada NAO sai no mapa (nao esta na rua).
    row('bancada', 'PENDING', { route: perna(4, -46.62, -23.54) }),
    // Na rua, com ida e volta gravadas.
    row('ida-e-volta', 'DISPATCHED', {
      route: perna(5, -46.63, -23.55),
      back: perna(4, -46.64, -23.56),
    }),
    // Perna longa: o servidor afina para 800 pontos nos dois modos.
    row('longa', 'DISPATCHED', { route: perna(1000, -46.65, -23.57) }),
    // Sem perna gravada: o trecho reto da loja ao cliente vai inline.
    row('reta', 'DISPATCHED'),
    // Perna gravada de dois pontos: menor que a referencia, vai inline.
    row('dois-pontos', 'DISPATCHED', { route: perna(2, -46.66, -23.58) }),
    // Entregue sem volta registrada: ainda na rua, a perna sai no mapa.
    row('entregue', 'DELIVERED', { route: perna(3, -46.67, -23.59) }),
    // A outra filial do mesmo tenant, com a perna dela.
    row('alheia', 'DISPATCHED', { route: perna(6, -46.7, -23.6) }, OUTRA),
  ];
}

interface FindManyArgs {
  where: {
    tenantId?: string;
    branchId?: string;
    returnedAt?: unknown;
    OR?: unknown[];
  };
  select?: Record<string, unknown>;
}

const isGeometryLookup = (args: FindManyArgs) =>
  args.select !== undefined &&
  Object.keys(args.select).sort().join() === 'returnGeometry,routeGeometry';

/** Na rua, pelo mesmo recorte do mapa (despachada, ou entregue sem volta). */
const naRua = (d: Row) =>
  d.status === 'DISPATCHED' || (d.status === 'DELIVERED' && !d.returnedAt);

/** O que o banco devolveria para a consulta, pelo `where` que ela manda. */
function responder(rows: Row[], args: FindManyArgs): unknown[] {
  const mine = rows.filter(
    (d) =>
      d.tenantId === args.where.tenantId && d.branchId === args.where.branchId,
  );
  if (isGeometryLookup(args)) {
    return mine.filter(naRua).map((d) => ({
      routeGeometry: d.routeGeometry,
      returnGeometry: d.returnGeometry,
    }));
  }
  // O historico retornado do dia: nenhum nesta bancada.
  if (args.where.returnedAt) return [];
  return mine;
}

function fixture(rows: Row[] = linhas()) {
  const findMany = jest.fn((args: FindManyArgs) =>
    Promise.resolve(responder(rows, args)),
  );
  const prisma = {
    branch: {
      findFirst: jest.fn((args: { where: { tenantId: string; id: string } }) =>
        Promise.resolve(
          args.where.tenantId === TENANT &&
            [BRANCH, OUTRA].includes(args.where.id)
            ? branch
            : null,
        ),
      ),
    },
    courier: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          { id: 'courier', name: 'Ana', status: 'BUSY', isActive: true },
        ]),
    },
    courierRunToken: { findMany: jest.fn().mockResolvedValue([]) },
    deliveryRun: { findMany: jest.fn().mockResolvedValue([]) },
    deliveryIncident: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
    },
    deliveryOrder: {
      findMany,
      count: jest.fn().mockResolvedValue(0),
    },
  };
  const transactional = {
    ...prisma,
    $transaction: jest.fn(
      async (read: (tx: typeof prisma) => Promise<unknown>) => read(prisma),
    ),
  };
  const service = new DeliveryService(
    transactional as never,
    { hasLiveTraffic: true, publicMapboxToken: 'pk.public' } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, findMany, prisma: transactional };
}

type RefDelivery = Record<string, unknown> & {
  id: string;
  routeGeometry: LngLat[] | null;
  returnGeometry: LngLat[] | null;
  routeGeometryRef?: string;
  returnGeometryRef?: string;
};

function refsOf(snapshot: { deliveries: RefDelivery[] }): string[] {
  return snapshot.deliveries.flatMap((d) =>
    [d.routeGeometryRef, d.returnGeometryRef].filter(
      (ref): ref is string => typeof ref === 'string',
    ),
  );
}

/** O que o cliente faz (`apps/web/src/components/delivery/snapshot-geometry.ts`). */
function hydrate<T extends { deliveries: RefDelivery[] }>(
  snapshot: T,
  lines: Record<string, LngLat[]>,
): T {
  const copy = JSON.parse(JSON.stringify(snapshot)) as T;
  for (const d of copy.deliveries) {
    for (const key of ['routeGeometry', 'returnGeometry'] as const) {
      const ref = d[`${key}Ref`];
      if (!ref) continue;
      d[key] = lines[ref];
      delete d[`${key}Ref`];
    }
  }
  return copy;
}

describe('V2-P23 — a referencia da perna', () => {
  it('e funcao so das coordenadas: a mesma perna da a mesma referencia, e um micrograu a menos da outra', () => {
    const a = perna(5, -46.63, -23.55);
    const copia = JSON.parse(JSON.stringify(a)) as LngLat[];
    expect(mapGeometryRef(copia)).toBe(mapGeometryRef(a));
    const mexida = a.map(([lng, lat], i) =>
      i === 2 ? ([lng, lat - 0.000001] as LngLat) : ([lng, lat] as LngLat),
    );
    expect(mapGeometryRef(mexida)).not.toBe(mapGeometryRef(a));
    // Fixada: sha256 do JSON das coordenadas, 16 primeiros hex. Mudar a conta
    // invalida o cache de todo tablet aberto (cada um rebaixa a geometria uma
    // vez) — mudanca que precisa aparecer aqui.
    expect(
      mapGeometryRef([
        [-46.63, -23.55],
        [-46.631, -23.551],
        [-46.632, -23.552],
      ]),
    ).toBe('0b81bed088c45658');
  });

  it('duas releituras da mesma rua trazem as mesmas referencias', async () => {
    const primeira = await fixture().service.mapSnapshotByRef(
      TENANT,
      BRANCH,
      false,
      NOW,
    );
    const segunda = await fixture().service.mapSnapshotByRef(
      TENANT,
      BRANCH,
      false,
      new Date(NOW.getTime() + 30_000),
    );
    expect(refsOf(segunda)).toEqual(refsOf(primeira));
    // ida, volta, a longa e a entregue; a bancada, a reta e a de dois
    // pontos nao tem referencia.
    expect(refsOf(primeira)).toHaveLength(4);
  });
});

describe('V2-P23 — o instantaneo por referencia', () => {
  it('o modo antigo e o de sempre: nenhuma referencia, as coordenadas inteiras (afinadas como antes)', async () => {
    const h = fixture();
    const antigo = await h.service.mapSnapshot(TENANT, BRANCH, false, NOW);
    const json = JSON.stringify(antigo);
    expect(json).not.toContain('GeometryRef');
    const porId = new Map(antigo.deliveries.map((d) => [d.id, d]));
    expect(porId.get('ida-e-volta')?.routeGeometry).toEqual(
      perna(5, -46.63, -23.55),
    );
    expect(porId.get('ida-e-volta')?.returnGeometry).toEqual(
      perna(4, -46.64, -23.56),
    );
    expect(porId.get('longa')?.routeGeometry).toHaveLength(800);
    expect(porId.get('bancada')?.routeGeometry).toBeNull();
    // Nenhuma leitura de geometria a mais no modo antigo.
    expect(
      h.findMany.mock.calls.filter(([args]) => isGeometryLookup(args)),
    ).toHaveLength(0);
  });

  it('o modo por referencia nao leva coordenada de perna gravada; o trecho reto e a perna de dois pontos seguem inline', async () => {
    const h = fixture();
    const porRef = await h.service.mapSnapshotByRef(TENANT, BRANCH, false, NOW);
    const porId = new Map(porRef.deliveries.map((d) => [d.id, d]));
    for (const id of ['ida-e-volta', 'longa', 'entregue']) {
      expect(porId.get(id)?.routeGeometry).toBeNull();
      expect(porId.get(id)?.routeGeometryRef).toMatch(/^[0-9a-f]{16}$/);
    }
    expect(porId.get('ida-e-volta')?.returnGeometry).toBeNull();
    expect(porId.get('ida-e-volta')?.returnGeometryRef).toBe(
      mapGeometryRef(perna(4, -46.64, -23.56)),
    );
    expect(porId.get('reta')?.routeGeometry).toEqual([
      [-46.63, -23.55],
      [-46.641, -23.561],
    ]);
    expect(porId.get('reta')).not.toHaveProperty('routeGeometryRef');
    expect(porId.get('dois-pontos')?.routeGeometry).toHaveLength(2);
    expect(porId.get('dois-pontos')).not.toHaveProperty('routeGeometryRef');
    // Nenhum vertice de perna gravada no corpo: o primeiro ponto de cada uma
    // (o que so a perna tem) nao aparece.
    const json = JSON.stringify(porRef);
    for (const [lng, lat] of [
      [-46.63, -23.55],
      [-46.64, -23.56],
      [-46.65, -23.57],
      [-46.67, -23.59],
    ]) {
      const segundo = perna(2, lng, lat)[1];
      expect(json).not.toContain(JSON.stringify(segundo));
    }
    // O corpo encolhe pelo tamanho das pernas referenciadas, menos as
    // referencias (18 B cada) e as chaves novas.
    const antigo = await fixture().service.mapSnapshot(
      TENANT,
      BRANCH,
      false,
      NOW,
    );
    const pernas = antigo.deliveries
      .flatMap((d) => [d.routeGeometry, d.returnGeometry])
      .filter((line) => (line?.length ?? 0) > 2)
      .reduce((soma, line) => soma + JSON.stringify(line).length, 0);
    expect(pernas).toBeGreaterThan(15_000);
    expect(JSON.stringify(antigo).length - json.length).toBeGreaterThan(
      pernas - 4 * 64,
    );
  });

  it('hidratado pela leitura da geometria, o modo por referencia e o modo antigo BYTE A BYTE (ordem das chaves inclusive)', async () => {
    const h = fixture();
    const antigo = await h.service.mapSnapshot(TENANT, BRANCH, false, NOW);
    const porRef = await h.service.mapSnapshotByRef(TENANT, BRANCH, false, NOW);
    const refs = refsOf(porRef);
    const lines = await h.service.mapGeometry(TENANT, BRANCH, refs, NOW);
    expect(Object.keys(lines).sort()).toEqual([...new Set(refs)].sort());
    expect(JSON.stringify(hydrate(porRef, lines))).toBe(JSON.stringify(antigo));
  });

  it('com o historico (`includeReturned`) a regra e a mesma', async () => {
    const h = fixture();
    const antigo = await h.service.mapSnapshot(TENANT, BRANCH, true, NOW);
    const porRef = await h.service.mapSnapshotByRef(TENANT, BRANCH, true, NOW);
    const lines = await h.service.mapGeometry(
      TENANT,
      BRANCH,
      refsOf(porRef),
      NOW,
    );
    expect(JSON.stringify(hydrate(porRef, lines))).toBe(JSON.stringify(antigo));
  });
});

describe('V2-P23 — a leitura da geometria e escopada', () => {
  it('le so as pernas na rua da filial de quem pede, pelo mesmo recorte do mapa, e so duas colunas', async () => {
    const h = fixture();
    const refs = refsOf(
      await h.service.mapSnapshotByRef(TENANT, BRANCH, false, NOW),
    );
    h.findMany.mockClear();
    await h.service.mapGeometry(TENANT, BRANCH, refs, NOW);
    expect(h.findMany).toHaveBeenCalledTimes(1);
    expect(h.findMany).toHaveBeenCalledWith({
      where: {
        tenantId: TENANT,
        branchId: BRANCH,
        OR: [
          { status: 'DISPATCHED' },
          {
            status: 'DELIVERED',
            returnedAt: null,
            OR: [
              { courierId: { not: null } },
              // Meia-noite em Sao Paulo, o mesmo inicio de dia do mapa.
              { deliveredAt: { gte: new Date('2026-09-29T03:00:00.000Z') } },
            ],
          },
        ],
      },
      select: { routeGeometry: true, returnGeometry: true },
    });
    expect(h.prisma.branch.findFirst).toHaveBeenCalledWith({
      where: { tenantId: TENANT, id: BRANCH },
      select: { timezone: true },
    });
  });

  it('a referencia de outra filial nao e achada — saber o hash nao abre o dado', async () => {
    const h = fixture();
    const daOutra = refsOf(
      await h.service.mapSnapshotByRef(TENANT, OUTRA, false, NOW),
    );
    expect(daOutra).toEqual([mapGeometryRef(perna(6, -46.7, -23.6))]);
    // Pedida da filial do token: nada volta.
    await expect(
      h.service.mapGeometry(TENANT, BRANCH, daOutra, NOW),
    ).resolves.toEqual({});
    // Da propria filial, volta.
    await expect(
      h.service.mapGeometry(TENANT, OUTRA, daOutra, NOW),
    ).resolves.toEqual({ [daOutra[0]]: perna(6, -46.7, -23.6) });
    // De outro tenant, a filial nem existe.
    await expect(
      h.service.mapGeometry('outro-tenant', OUTRA, daOutra, NOW),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a perna fora da rua (na bancada) nao e achada, nem a que mudou depois do instantaneo', async () => {
    const h = fixture();
    const bancada = mapGeometryRef(perna(4, -46.62, -23.54));
    const velha = mapGeometryRef(perna(7, -46.63, -23.55));
    await expect(
      h.service.mapGeometry(TENANT, BRANCH, [bancada, velha], NOW),
    ).resolves.toEqual({});
  });

  it('lista vazia nao vai ao banco', async () => {
    const h = fixture();
    await expect(
      h.service.mapGeometry(TENANT, BRANCH, [], NOW),
    ).resolves.toEqual({});
    expect(h.prisma.branch.findFirst).not.toHaveBeenCalled();
    expect(h.findMany).not.toHaveBeenCalled();
  });
});

describe('V2-P23 — as rotas', () => {
  const USER: JwtPayload = {
    sub: 'operador',
    tenantId: TENANT,
    branchId: BRANCH,
    email: 'operador@mawall.invalid',
    authVersion: 1,
  };

  function controller() {
    const service = {
      mapSnapshot: jest.fn().mockResolvedValue({ modo: 'inteiro' }),
      mapSnapshotByRef: jest.fn().mockResolvedValue({ modo: 'ref' }),
      mapGeometry: jest.fn(),
    };
    return {
      service,
      controller: new DeliveryController(service as unknown as DeliveryService),
    };
  }

  it('sem `geometry=ref` o map-snapshot le o instantaneo de sempre; com ele, o por referencia', async () => {
    const { service, controller: c } = controller();
    await expect(c.mapSnapshot(USER, {})).resolves.toEqual({ modo: 'inteiro' });
    await expect(
      c.mapSnapshot(USER, { includeReturned: 'true' }),
    ).resolves.toEqual({ modo: 'inteiro' });
    await expect(
      c.mapSnapshot(USER, { includeReturned: 'false', geometry: 'ref' }),
    ).resolves.toEqual({ modo: 'ref' });
    expect(service.mapSnapshot.mock.calls).toEqual([
      [TENANT, BRANCH, false],
      [TENANT, BRANCH, true],
    ]);
    expect(service.mapSnapshotByRef.mock.calls).toEqual([
      [TENANT, BRANCH, false],
    ]);
  });

  it('map-geometry e leitura de quem ve o mapa, escopada pela filial do token', async () => {
    const { service, controller: c } = controller();
    service.mapGeometry.mockResolvedValue({});
    await c.mapGeometry(
      USER,
      { refs: `${'a'.repeat(16)},${'b'.repeat(16)},${'a'.repeat(16)}` },
      { setHeader: jest.fn() },
    );
    // A repetida vai uma vez.
    expect(service.mapGeometry).toHaveBeenCalledWith(TENANT, BRANCH, [
      'a'.repeat(16),
      'b'.repeat(16),
    ]);
    expect(
      requiredPermissions(
        REQUIRED_PERMISSIONS_KEY,
        DeliveryController.prototype,
        'mapGeometry',
      ),
    ).toEqual(['delivery.view']);
  });

  it('Cache-Control: imutavel so com a resposta completa; com falta, `no-store`', async () => {
    const { service, controller: c } = controller();
    const a = 'a'.repeat(16);
    const b = 'b'.repeat(16);
    const response = { setHeader: jest.fn() };
    service.mapGeometry.mockResolvedValue({ [a]: [], [b]: [] });
    await c.mapGeometry(USER, { refs: `${a},${b}` }, response);
    service.mapGeometry.mockResolvedValue({ [a]: [] });
    await c.mapGeometry(USER, { refs: `${a},${b}` }, response);
    expect(response.setHeader.mock.calls).toEqual([
      ['Cache-Control', 'private, max-age=31536000, immutable'],
      ['Cache-Control', 'no-store'],
    ]);
  });

  async function errosDe<T extends object>(
    cls: new () => T,
    query: Record<string, unknown>,
  ) {
    return (await validate(plainToInstance(cls, query))).map((e) => e.property);
  }

  it('o parametro do modo e fechado: so `ref`', async () => {
    await expect(
      errosDe(DeliveryMapSnapshotQueryDto, { geometry: 'ref' }),
    ).resolves.toEqual([]);
    await expect(errosDe(DeliveryMapSnapshotQueryDto, {})).resolves.toEqual([]);
    await expect(
      errosDe(DeliveryMapSnapshotQueryDto, { geometry: 'inline' }),
    ).resolves.toEqual(['geometry']);
  });

  it('as referencias sao 16 hex minusculos, de 1 a 100, separadas por virgula', async () => {
    const ref = (i: number) => i.toString(16).padStart(16, '0');
    const lista = (n: number) =>
      Array.from({ length: n }, (_, i) => ref(i)).join(',');
    for (const refs of [ref(1), lista(MAP_GEOMETRY_MAX_REFS)]) {
      await expect(
        errosDe(DeliveryMapGeometryQueryDto, { refs }),
      ).resolves.toEqual([]);
    }
    for (const refs of [
      '',
      lista(MAP_GEOMETRY_MAX_REFS + 1),
      'A'.repeat(16),
      'a'.repeat(15),
      'a'.repeat(17),
      `${ref(1)},`,
      `${ref(1)},,${ref(2)}`,
      `${ref(1)};${ref(2)}`,
    ]) {
      await expect(
        errosDe(DeliveryMapGeometryQueryDto, { refs }),
      ).resolves.toEqual(['refs']);
    }
    await expect(errosDe(DeliveryMapGeometryQueryDto, {})).resolves.toEqual([
      'refs',
    ]);
  });
});
