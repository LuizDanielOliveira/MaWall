import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  IntegrationAuthorityMode,
  IntegrationConnectionStatus,
  IntegrationMode,
  type Prisma,
} from '@prisma/client';
import { Client } from 'pg';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import type { BillsService } from '../bills/bills.service';
import { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { COURIER_TRACKING_CONSENT_VERSION } from './courier-journey';
import { CourierLinkGuard, type CourierRunRequest } from './courier-link.guard';
import { CourierLinkService } from './courier-link.service';
import { DeliveryService } from './delivery.service';

jest.setTimeout(120_000);

/**
 * P34 — A LEITURA DO INSTANTANEO EM CARGA, contra o Postgres de verdade.
 *
 * O painel de entregas rele `GET /delivery/map-snapshot` a cada evento e a
 * cada 30 s, em todo tablet aberto. O que mata esse caminho numa sexta a noite
 * nao e o tamanho de uma consulta — e uma consulta POR ENTREGA (N+1), que
 * multiplica a latencia pelo movimento da casa exatamente quando a casa esta
 * cheia. Este spec semeia a MESMA filial em dois tamanhos (10 e 60 entregas,
 * com corridas persistidas, grupos legados, pedidos do link publico e do
 * parceiro, agendados e comandas em todos os estados) e conta os STATEMENTS
 * SQL que cada leitura emite, no driver (`pg.Client#query`), por onde passa
 * tudo o que o Prisma manda ao banco. A contagem nao pode crescer com N.
 *
 * O mesmo retrato prova o contrato U04 do painel: `kitchenState`,
 * `kitchenReadyAt` e `scheduledFor` por entrega, carregados em lote e lidos
 * das fontes reais (comanda, ticket publico, vinculo do canal).
 */

const SIZES = [10, 60] as const;
const AGORA = new Date();
const EM_TRES_HORAS = new Date(AGORA.getTime() + 3 * 60 * 60_000);
const EM_DUAS_HORAS = new Date(AGORA.getTime() + 2 * 60 * 60_000);

/** O papel de cada entrega no ciclo de 10 (N e multiplo de 10). */
type Papel =
  | 'PENDENTE_AGENDADA_LINK'
  | 'PENDENTE_NA_COZINHA'
  | 'ATRIBUIDA_PRONTA'
  | 'CORRIDA_PARADA_1'
  | 'CORRIDA_PARADA_2'
  | 'PENDENTE_AGENDADA_IFOOD'
  | 'ENTREGUE_LEGADA'
  | 'SEM_PEDIDO'
  | 'RETORNADA_HOJE'
  | 'ATRIBUIDA_EM_PREPARO';

const CICLO: readonly Papel[] = [
  'PENDENTE_AGENDADA_LINK',
  'PENDENTE_NA_COZINHA',
  'ATRIBUIDA_PRONTA',
  'CORRIDA_PARADA_1',
  'CORRIDA_PARADA_2',
  'PENDENTE_AGENDADA_IFOOD',
  'ENTREGUE_LEGADA',
  'SEM_PEDIDO',
  'RETORNADA_HOJE',
  'ATRIBUIDA_EM_PREPARO',
];

type Semeada = {
  branchId: string;
  size: number;
  /** Id da entrega por papel, do PRIMEIRO ciclo (para as assercoes de U04). */
  byRole: Map<Papel, string>;
  readyAt: { first: Date; last: Date };
};

/*
 * `cpuMs` e a CPU do processo Node (usuario + sistema, `process.cpuUsage`)
 * por leitura, mediana das cinco: o custo de montar a resposta na API. A CPU
 * do Postgres fica de fora; `medianMs` (relogio) inclui a ida ao banco.
 */
type Medida = {
  count: number;
  medianMs: number;
  cpuMs: number;
  statements: string[];
};

describe('P34: leitura do instantaneo de entregas em carga (integracao)', () => {
  let prisma: PrismaService;
  let tenantId: string;
  const branches = new Map<number, Semeada>();
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);
  let queries: jest.SpyInstance;

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = harness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Delivery snapshot load tenant',
        slug: `delivery-snapshot-load-${randomUUID()}`,
      },
    });
    await harness.runInTenant(tenantId, async () => {
      for (const size of SIZES) {
        branches.set(size, await seedBranch(prisma, tenantId, size));
      }
    });
    // Cada statement que o Prisma manda ao banco passa por aqui (o pool do
    // adaptador cria `pg.Client`); o spy chama o original.
    queries = jest.spyOn(Client.prototype, 'query');
  });

  afterAll(async () => {
    queries?.mockRestore();
    await harness.runInTenant(tenantId, async () => {
      // A trilha e o link da batida de GPS (V2-P34, incremento 7).
      await prisma.courierDeliveryTrace.deleteMany({ where: { tenantId } });
      await prisma.courierRunToken.deleteMany({ where: { tenantId } });
      await prisma.kitchenTicket.deleteMany({ where: { tenantId } });
      await prisma.kitchenStation.deleteMany({ where: { tenantId } });
      await prisma.channelOrderLink.deleteMany({ where: { tenantId } });
      await prisma.integrationConnection.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      // O plano da corrida (Entregas V3 5.2) restringe a exclusao da corrida.
      await prisma.deliveryRunPlanRevision.deleteMany({ where: { tenantId } });
      await prisma.deliveryRun.deleteMany({ where: { tenantId } });
      await prisma.publicOrderTicket.deleteMany({ where: { tenantId } });
      await prisma.bill.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
    await prisma.onModuleDestroy();
  });

  async function medir(run: () => Promise<unknown>): Promise<Medida> {
    // Aquecimento: conexoes do pool e planos preparados nao entram na conta.
    await run();
    queries.mockClear();
    await run();
    const statements = queries.mock.calls.map(([arg]) => sqlText(arg));
    const tempos: number[] = [];
    const cpus: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const cpu = process.cpuUsage();
      const started = performance.now();
      await run();
      tempos.push(performance.now() - started);
      const used = process.cpuUsage(cpu);
      cpus.push((used.user + used.system) / 1000);
    }
    tempos.sort((a, b) => a - b);
    cpus.sort((a, b) => a - b);
    return {
      count: statements.length,
      medianMs: Math.round(tempos[2] * 10) / 10,
      cpuMs: Math.round(cpus[2] * 10) / 10,
      statements,
    };
  }

  ti(
    'map-snapshot (com e sem historico) e overview emitem o MESMO numero de statements com 10 e com 60 entregas',
    async () => {
      const delivery = buildDelivery(prisma);
      // As referencias de cada filial, para a leitura da geometria (V2-P23).
      const refsDaFilial = new Map<string, string[]>();
      for (const size of SIZES) {
        const { branchId } = branches.get(size)!;
        refsDaFilial.set(
          branchId,
          refsOf(await delivery.mapSnapshotByRef(tenantId, branchId, false)),
        );
      }
      const leituras: Record<string, (branchId: string) => Promise<unknown>> = {
        'map-snapshot': (branchId) =>
          delivery.mapSnapshot(tenantId, branchId, false),
        'map-snapshot?includeReturned': (branchId) =>
          delivery.mapSnapshot(tenantId, branchId, true),
        // V2-P23: o modo por referencia e a MESMA leitura (hash em memoria).
        'map-snapshot?geometry=ref': (branchId) =>
          delivery.mapSnapshotByRef(tenantId, branchId, false),
        'map-geometry': (branchId) =>
          delivery.mapGeometry(
            tenantId,
            branchId,
            refsDaFilial.get(branchId) ?? [],
          ),
        overview: (branchId) => delivery.overview(tenantId, branchId),
      };
      const linhas: string[] = [];
      for (const [nome, ler] of Object.entries(leituras)) {
        const porTamanho = new Map<number, Medida>();
        for (const size of SIZES) {
          const semeada = branches.get(size)!;
          porTamanho.set(size, await medir(() => ler(semeada.branchId)));
        }
        const pequeno = porTamanho.get(SIZES[0])!;
        const grande = porTamanho.get(SIZES[1])!;
        linhas.push(
          `${nome}: N=${SIZES[0]} -> ${pequeno.count} statements, mediana ${pequeno.medianMs} ms (CPU da API ${pequeno.cpuMs} ms); ` +
            `N=${SIZES[1]} -> ${grande.count} statements, mediana ${grande.medianMs} ms (CPU da API ${grande.cpuMs} ms)`,
        );
        if (process.env.P34_STATEMENTS === '1') {
          linhas.push(
            ...grande.statements.map(
              (sql, i) => `  ${nome} #${i + 1}: ${sql.slice(0, 160)}`,
            ),
          );
        }
        // SEM N+1: a contagem e a MESMA com seis vezes mais entregas. Se
        // divergir, o erro traz os statements dos dois lados (o texto de uma
        // lista `IN (...)` muda com N; a QUANTIDADE de statements nao pode).
        if (grande.count !== pequeno.count) {
          throw new Error(
            `${nome}: ${pequeno.count} statements com N=${SIZES[0]} e ${grande.count} com N=${SIZES[1]}\n` +
              `N=${SIZES[0]}:\n${pequeno.statements.join('\n')}\n` +
              `N=${SIZES[1]}:\n${grande.statements.join('\n')}`,
          );
        }
        expect(grande.count).toBe(pequeno.count);
      }
      process.stdout.write(`\n[P34] ${linhas.join('\n[P34] ')}\n`);
    },
  );

  /*
   * V2-P34 — O TRABALHO POR EVENTO DE GPS (Entregas V3, incremento 7).
   *
   * A leitura acima e o custo de CADA releitura do painel; o evento mais
   * frequente da operacao e outro: a batida de GPS do portal, duas por minuto
   * por entregador. O que ela faz no servidor tem de ser do tamanho do
   * entregador, nunca da filial: resolver o link, gravar a ultima posicao, a
   * trilha consentida da perna dele e UM aviso `courier.position` — sem reler
   * o instantaneo, sem tocar corrida, pedido, conta, comanda, ticket ou vinculo
   * do canal, e sem aviso `delivery.*` (que faria todo tablet reler o
   * instantaneo inteiro). Com a trilha LIGADA (o caminho mais caro), a
   * contagem de statements da batida — guard mais `reportPosition` — tem de
   * ser a MESMA com 10 e com 60 entregas. Relogio de mentira: cada batida
   * anda 30 s e ~110 m. Depois das contagens, cinco batidas a mais medem o
   * relogio e a CPU da API por batida (mediana), so impressos: com a maquina
   * ocupada eles mentem, entao nao ha teto aqui.
   */
  ti(
    'V2-P34: a batida de GPS emite o MESMO numero de statements com 10 e com 60 entregas, nao rele a filial e so avisa `courier.position`',
    async () => {
      const PROIBIDAS = [
        '"DeliveryRun"',
        '"Order"',
        '"Bill"',
        '"KitchenTicket"',
        '"PublicOrderTicket"',
        '"ChannelOrderLink"',
      ];
      const linhas: string[] = [];
      const porTamanho = new Map<number, string[]>();
      for (const size of SIZES) {
        const semeada = branches.get(size)!;
        const { links, realtime } = buildLinks(prisma);
        const courier = await prisma.courier.findFirstOrThrow({
          where: { tenantId, branchId: semeada.branchId, name: 'Entregador 0' },
        });
        const operador: JwtPayload = {
          sub: 'operador-carga',
          tenantId,
          branchId: semeada.branchId,
          email: 'operador@mawall.invalid',
          authVersion: 1,
        };
        const issued = await links.issue(operador, courier.id);
        const token = issued.href.slice(issued.href.lastIndexOf('/') + 1);
        const guard = new CourierLinkGuard(prisma, harness.tenantContext);
        await links.setTracking(await resolveRun(guard, token), {
          enabled: true,
          consentVersion: COURIER_TRACKING_CONSENT_VERSION,
        });
        let batida = 0;
        const inicio = Date.now() + 1_000;
        const bater = async () => {
          const now = new Date(inicio + batida * 30_000);
          const lat = -23.55 + batida * 0.001;
          batida += 1;
          const run = await resolveRun(guard, token);
          await links.reportPosition(
            run,
            {
              lat,
              lng: -46.63,
              accuracyMeters: 10,
              recordedAt: now.toISOString(),
            },
            now,
          );
        };
        // Aquecimento: a primeira batida CRIA a trilha; a contada a ESTENDE.
        await bater();
        realtime.emitToBranch.mockClear();
        queries.mockClear();
        await bater();
        const statements = queries.mock.calls.map(([arg]) => sqlText(arg));
        porTamanho.set(size, statements);

        // So o aviso da posicao, para a filial certa, com o ponto novo.
        expect(realtime.emitToBranch.mock.calls.map((call) => call[2])).toEqual(
          ['courier.position'],
        );
        expect(realtime.emitToBranch.mock.calls[0][1]).toBe(semeada.branchId);
        // A trilha andou de verdade (o caminho caro foi exercido).
        const trilha = await prisma.courierDeliveryTrace.findFirstOrThrow({
          where: {
            tenantId,
            branchId: semeada.branchId,
            courierId: courier.id,
          },
          select: { outbound: true },
        });
        expect((trilha.outbound as { points: unknown[] }).points).toHaveLength(
          2,
        );
        // Nada do instantaneo: nenhuma tabela da leitura da filial.
        const relidas = statements.filter((sql) =>
          PROIBIDAS.some((tabela) => sql.includes(tabela)),
        );
        expect(relidas).toEqual([]);
        // As paradas lidas sao as DESTE entregador (a perna da trilha).
        const paradas = statements.filter((sql) =>
          sql.includes('"DeliveryOrder"'),
        );
        expect(paradas).toHaveLength(1);
        expect(paradas[0]).toMatch(/"courierId"/);
        const tempos: number[] = [];
        const cpus: number[] = [];
        for (let i = 0; i < 5; i += 1) {
          const cpu = process.cpuUsage();
          const started = performance.now();
          await bater();
          tempos.push(performance.now() - started);
          const used = process.cpuUsage(cpu);
          cpus.push((used.user + used.system) / 1000);
        }
        tempos.sort((a, b) => a - b);
        cpus.sort((a, b) => a - b);
        linhas.push(
          `GPS: N=${size} -> ${statements.length} statements, mediana ${Math.round(tempos[2] * 10) / 10} ms (CPU da API ${Math.round(cpus[2] * 10) / 10} ms)`,
        );
        if (process.env.P34_STATEMENTS === '1') {
          linhas.push(
            ...statements.map(
              (sql, i) => `  GPS #${i + 1}: ${sql.slice(0, 160)}`,
            ),
          );
        }
      }
      const pequeno = porTamanho.get(SIZES[0])!;
      const grande = porTamanho.get(SIZES[1])!;
      if (grande.length !== pequeno.length) {
        throw new Error(
          `GPS: ${pequeno.length} statements com N=${SIZES[0]} e ${grande.length} com N=${SIZES[1]}\n` +
            `N=${SIZES[0]}:\n${pequeno.join('\n')}\n` +
            `N=${SIZES[1]}:\n${grande.join('\n')}`,
        );
      }
      expect(grande.length).toBe(pequeno.length);
      process.stdout.write(`\n[V2-P34] ${linhas.join('\n[V2-P34] ')}\n`);
    },
  );

  ti(
    'U04: cada entrega traz kitchenState, kitchenReadyAt e scheduledFor, lidos da comanda, do ticket publico e do vinculo do canal',
    async () => {
      const delivery = buildDelivery(prisma);
      const semeada = branches.get(SIZES[0])!;
      const pronto = semeada.readyAt.last.toISOString();
      const esperado: Partial<Record<Papel, Record<string, string | null>>> = {
        // Agendado pelo link: hora do TICKET; sem comanda ainda.
        PENDENTE_AGENDADA_LINK: {
          kitchenState: null,
          kitchenReadyAt: null,
          scheduledFor: EM_TRES_HORAS.toISOString(),
        },
        // Comanda aberta: na cozinha, sem hora de pronto; "para agora".
        PENDENTE_NA_COZINHA: {
          kitchenState: 'IN_KITCHEN',
          kitchenReadyAt: null,
          scheduledFor: null,
        },
        // Uma PRONTA e uma ENTREGUE ao expedidor: pronto na MAIOR hora.
        ATRIBUIDA_PRONTA: {
          kitchenState: 'READY',
          kitchenReadyAt: pronto,
          scheduledFor: null,
        },
        // Uma pronta e outra em preparo: basta uma para nao estar pronto.
        ATRIBUIDA_EM_PREPARO: {
          kitchenState: 'IN_KITCHEN',
          kitchenReadyAt: null,
          scheduledFor: null,
        },
        CORRIDA_PARADA_1: {
          kitchenState: 'READY',
          kitchenReadyAt: pronto,
          scheduledFor: null,
        },
        // Agendado do parceiro: hora do VINCULO (`scheduledTo`, SCHEDULED).
        PENDENTE_AGENDADA_IFOOD: {
          kitchenState: null,
          kitchenReadyAt: null,
          scheduledFor: EM_DUAS_HORAS.toISOString(),
        },
        ENTREGUE_LEGADA: {
          kitchenState: 'READY',
          kitchenReadyAt: pronto,
          scheduledFor: null,
        },
        // Sem pedido: nada a dizer, e nada e inventado.
        SEM_PEDIDO: {
          kitchenState: null,
          kitchenReadyAt: null,
          scheduledFor: null,
        },
      };
      const leituras = {
        'map-snapshot': await delivery.mapSnapshot(
          tenantId,
          semeada.branchId,
          false,
        ),
        overview: await delivery.overview(tenantId, semeada.branchId),
      };
      for (const [nome, leitura] of Object.entries(leituras)) {
        const porId = new Map(leitura.deliveries.map((d) => [d.id, d]));
        for (const [papel, campos] of Object.entries(esperado)) {
          const entrega = porId.get(semeada.byRole.get(papel as Papel)!);
          expect({ nome, papel, presente: entrega !== undefined }).toEqual({
            nome,
            papel,
            presente: true,
          });
          expect({
            nome,
            papel,
            kitchenState: entrega?.kitchenState,
            kitchenReadyAt: entrega?.kitchenReadyAt,
            scheduledFor: entrega?.scheduledFor,
          }).toEqual({ nome, papel, ...campos });
        }
        // O contrato e FECHADO: os tres campos existem em toda entrega.
        for (const entrega of leitura.deliveries) {
          expect(entrega).toHaveProperty('kitchenState');
          expect(entrega).toHaveProperty('kitchenReadyAt');
          expect(entrega).toHaveProperty('scheduledFor');
        }
      }
    },
  );

  /*
   * V2-P23 — A GEOMETRIA POR REFERENCIA, contra o Postgres de verdade. As
   * pernas gravadas (a longa da primeira corrida passa de 800 pontos e e
   * afinada) saem do instantaneo por referencia; a leitura da geometria da
   * filial devolve as coordenadas de TODAS elas, e o instantaneo hidratado e o
   * inteiro byte a byte. A outra filial do mesmo tenant tem pernas proprias
   * (coordenadas diferentes): as referencias de uma nao abrem nada na outra, e
   * a leitura por outro tenant e recusada pela guarda de tenant.
   */
  ti(
    'V2-P23: por referencia + leitura da geometria = o instantaneo inteiro, byte a byte; a outra filial nao le',
    async () => {
      const delivery = buildDelivery(prisma);
      const agora = new Date();
      const refsPorTamanho = new Map<number, string[]>();
      for (const size of SIZES) {
        const { branchId } = branches.get(size)!;
        const inteiro = await delivery.mapSnapshot(
          tenantId,
          branchId,
          false,
          agora,
        );
        const porRef = await delivery.mapSnapshotByRef(
          tenantId,
          branchId,
          false,
          agora,
        );
        const refs = refsOf(porRef);
        // Tres pernas por corrida (a ida de cada parada e a volta da ultima)
        // e a ida da entregue sem volta: quatro por ciclo de dez.
        expect(refs).toHaveLength((size / CICLO.length) * 4);
        const linhas = await delivery.mapGeometry(
          tenantId,
          branchId,
          refs,
          agora,
        );
        expect(Object.keys(linhas).sort()).toEqual([...new Set(refs)].sort());
        expect(JSON.stringify(hydrate(porRef, linhas))).toBe(
          JSON.stringify(inteiro),
        );
        // A perna longa foi afinada nos dois lados do mesmo jeito.
        expect(
          Math.max(...Object.values(linhas).map((linha) => linha.length)),
        ).toBe(800);
        refsPorTamanho.set(size, refs);
        process.stdout.write(
          `\n[V2-P23] N=${size}: inteiro ${JSON.stringify(inteiro).length} B, por referencia ${JSON.stringify(porRef).length} B, geometria ${JSON.stringify(linhas).length} B (${refs.length} referencias)\n`,
        );
      }
      const [pequena, grande] = SIZES.map((size) => branches.get(size)!);
      const refsPequena = refsPorTamanho.get(SIZES[0])!;
      await expect(
        delivery.mapGeometry(tenantId, grande.branchId, refsPequena, agora),
      ).resolves.toEqual({});
      // Outro tenant: a guarda de tenant recusa a leitura da filial antes de
      // qualquer perna ser lida.
      await expect(
        delivery.mapGeometry(
          randomUUID(),
          pequena.branchId,
          refsPequena,
          agora,
        ),
      ).rejects.toThrow('TENANT_ISOLATION_VIOLATION');
    },
  );
});

type RefDelivery = {
  routeGeometry: unknown;
  returnGeometry: unknown;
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
  lines: Record<string, unknown>,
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

/**
 * Uma perna gravada: `n` pontos com 6 casas, a partir de um canto que depende
 * da filial (`size`) e da parada — duas filiais nunca tem a mesma perna.
 */
function perna(n: number, size: number, seq: number): [number, number][] {
  return Array.from({ length: n }, (_, i) => [
    Math.round((-46.63 + size * 0.0011 + seq * 0.00013 + i * 0.0000137) * 1e6) /
      1e6,
    Math.round((-23.55 - size * 0.0007 - seq * 0.00011 - i * 0.0000091) * 1e6) /
      1e6,
  ]);
}

function sqlText(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg && typeof arg === 'object' && 'text' in arg) {
    const text = arg.text;
    return typeof text === 'string' ? text : '';
  }
  return '';
}

function buildDelivery(prisma: PrismaService) {
  return new DeliveryService(
    prisma,
    { hasLiveTraffic: false, publicMapboxToken: null } as never,
    {} as never,
    {} as never,
    {} as never,
    {
      create: jest.fn().mockResolvedValue(undefined),
      createWithin: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService,
    {
      emitToBranch: jest.fn(),
      emitToSession: jest.fn(),
    } as unknown as RealtimeService,
    {} as unknown as BillsService,
  );
}

/** O portal do entregador sobre o mesmo banco, com o realtime contado. */
function buildLinks(prisma: PrismaService) {
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  };
  const realtime = {
    emitToBranch: jest.fn<void, [string, string, string, unknown]>(),
    emitToSession: jest.fn(),
  };
  const links = new CourierLinkService(
    prisma,
    configService(process.env.DATABASE_URL ?? '', {
      PUBLIC_STORE_ORIGIN: 'https://pedir.mawall.test',
      PUBLIC_STORE_TOKEN_SECRET: 'segredo-de-teste-da-carga-do-gps',
    }),
    audit as unknown as AuditLogService,
    realtime as unknown as RealtimeService,
    buildDelivery(prisma),
  );
  return { links, realtime };
}

/** O guard de verdade, como a rota do portal o roda antes de cada batida. */
async function resolveRun(guard: CourierLinkGuard, token: string) {
  const request = { params: { token } } as unknown as CourierRunRequest;
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  await guard.canActivate(context);
  return request.courierRun!;
}

/**
 * Uma filial com `size` entregas no ciclo de dez papeis. Tudo em lote
 * (`createMany`) para a semeadura nao dominar o tempo do spec.
 */
async function seedBranch(
  prisma: PrismaService,
  tenantId: string,
  size: number,
): Promise<Semeada> {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: `Filial ${size}`,
      slug: `snapshot-load-${size}-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  const stationId = randomUUID();
  await prisma.kitchenStation.create({
    data: { id: stationId, tenantId, branchId, name: 'Chapa' },
  });
  const connectionId = randomUUID();
  const merchantRef = `merchant-${randomUUID().slice(0, 8)}`;
  await prisma.integrationConnection.create({
    data: {
      id: connectionId,
      tenantId,
      branchId,
      publicId: randomUUID(),
      provider: 'ifood',
      displayName: 'iFood da carga',
      mode: IntegrationMode.READ_ONLY,
      status: IntegrationConnectionStatus.ACTIVE,
      externalAccountRef: merchantRef,
    },
  });

  const cycles = size / CICLO.length;
  const couriers: Prisma.CourierCreateManyInput[] = [];
  const orders: Prisma.OrderCreateManyInput[] = [];
  const bills: Prisma.BillCreateManyInput[] = [];
  const tickets: Prisma.PublicOrderTicketCreateManyInput[] = [];
  const links: Prisma.ChannelOrderLinkCreateManyInput[] = [];
  const kitchen: Prisma.KitchenTicketCreateManyInput[] = [];
  const runs: Prisma.DeliveryRunCreateManyInput[] = [];
  const stops: Prisma.DeliveryOrderCreateManyInput[] = [];
  const byRole = new Map<Papel, string>();
  const firstReady = new Date(AGORA.getTime() - 20 * 60_000);
  const lastReady = new Date(AGORA.getTime() - 12 * 60_000);

  for (let cycle = 0; cycle < cycles; cycle += 1) {
    const courierId = randomUUID();
    couriers.push({
      id: courierId,
      tenantId,
      branchId,
      name: `Entregador ${cycle}`,
      status: 'ON_ROUTE',
      isActive: true,
    });
    const runId = randomUUID();
    const runDispatchedAt = new Date(AGORA.getTime() - (30 + cycle) * 60_000);
    runs.push({
      id: runId,
      tenantId,
      branchId,
      courierId,
      dispatchedAt: runDispatchedAt,
      dispatchedBy: 'operador-carga',
      changeFundCents: 2_000,
    });

    CICLO.forEach((papel, index) => {
      const deliveryId = randomUUID();
      if (cycle === 0) byRole.set(papel, deliveryId);
      const seq = cycle * CICLO.length + index;
      const orderId = papel === 'SEM_PEDIDO' ? null : randomUUID();
      const ifood = papel === 'PENDENTE_AGENDADA_IFOOD';
      if (orderId) {
        orders.push({
          id: orderId,
          tenantId,
          branchId,
          code: `CG-${size}-${seq}`,
          channel: 'DELIVERY',
          origin: ifood ? 'IFOOD' : 'PUBLIC_LINK',
          status: papel === 'PENDENTE_NA_COZINHA' ? 'IN_PREPARATION' : 'READY',
          createdBy: 'carga',
          subtotalCents: 3_000,
          totalCents: 3_000,
        });
        bills.push({
          tenantId,
          branchId,
          orderId,
          channel: 'DELIVERY',
          status: 'PAYMENT_REQUESTED',
          subtotalCents: 3_000,
          totalCents: 3_000,
          paidCents: 0,
        });
      }
      if (orderId && !ifood) {
        tickets.push({
          tenantId,
          branchId,
          orderId,
          clientRequestId: randomUUID(),
          trackingTokenHash: randomUUID().replaceAll('-', '').repeat(2),
          channel: 'DELIVERY',
          status: 'ACCEPTED',
          customerName: 'Cliente',
          customerPhone: '11999990000',
          itemsSnapshot: [],
          subtotalCents: 3_000,
          totalCents: 3_000,
          menuEtag: 'etag',
          expiresAt: new Date(AGORA.getTime() + 6 * 60 * 60_000),
          sourceIpHash: 'hash',
          paymentIntent: 'CASH_ON_DELIVERY',
          cashTenderedCents: 5_000,
          scheduledFor:
            papel === 'PENDENTE_AGENDADA_LINK' ? EM_TRES_HORAS : null,
        });
      }
      if (orderId && ifood) {
        links.push({
          tenantId,
          branchId,
          connectionId,
          merchantRef,
          externalId: `ext-${randomUUID()}`,
          orderId,
          externalStatus: 'CONFIRMED',
          authorityMode: IntegrationAuthorityMode.CONTROL_PLANE_READ,
          sourceChecksum: 'checksum-da-carga',
          deliveredBy: 'MERCHANT',
          orderTiming: 'SCHEDULED',
          scheduledTo: EM_DUAS_HORAS,
        });
      }
      const ticket = (
        status: 'OPEN' | 'IN_PREPARATION' | 'READY' | 'DELIVERED',
        readyAt: Date | null,
      ) =>
        kitchen.push({
          tenantId,
          branchId,
          orderId: orderId!,
          kitchenStationId: stationId,
          status,
          readyAt,
          deliveredAt: status === 'DELIVERED' ? lastReady : null,
        });
      switch (papel) {
        case 'PENDENTE_NA_COZINHA':
          ticket('OPEN', null);
          break;
        case 'ATRIBUIDA_PRONTA':
          ticket('READY', firstReady);
          ticket('DELIVERED', lastReady);
          break;
        case 'ATRIBUIDA_EM_PREPARO':
          ticket('READY', firstReady);
          ticket('IN_PREPARATION', null);
          break;
        case 'CORRIDA_PARADA_1':
        case 'CORRIDA_PARADA_2':
        case 'ENTREGUE_LEGADA':
        case 'RETORNADA_HOJE':
          ticket('DELIVERED', lastReady);
          break;
        default:
          break;
      }

      const naRua =
        papel === 'CORRIDA_PARADA_1' || papel === 'CORRIDA_PARADA_2';
      const legada = papel === 'ENTREGUE_LEGADA';
      const retornada = papel === 'RETORNADA_HOJE';
      const status =
        papel === 'ATRIBUIDA_PRONTA' || papel === 'ATRIBUIDA_EM_PREPARO'
          ? 'ASSIGNED'
          : naRua
            ? 'DISPATCHED'
            : legada || retornada
              ? 'DELIVERED'
              : 'PENDING';
      const dispatchedAt = naRua
        ? runDispatchedAt
        : legada || retornada
          ? new Date(AGORA.getTime() - (50 + seq) * 60_000)
          : null;
      const deliveredAt =
        legada || retornada
          ? new Date(AGORA.getTime() - (5 + (seq % 5)) * 60_000)
          : null;
      stops.push({
        id: deliveryId,
        tenantId,
        branchId,
        orderId,
        code: `#CG-${size}-${seq}`,
        customerName: `Cliente ${seq}`,
        phone: '11999990000',
        addressLine: `Rua ${seq}, ${seq}0`,
        neighborhood: 'Centro',
        latitude: -23.55 + (seq % 7) * 0.003,
        longitude: -46.63 + (seq % 5) * 0.003,
        items: [{ name: 'Prato', qty: 1 }],
        totalCents: 3_000,
        status,
        courierId: status === 'PENDING' ? null : courierId,
        runId: naRua ? runId : null,
        routeSeq: papel === 'CORRIDA_PARADA_2' ? 2 : naRua ? 1 : null,
        distanceMeters: 2_000,
        dispatchedAt,
        deliveredAt,
        arrivedAt: deliveredAt,
        courierReportedDeliveredAt: deliveredAt,
        // Voltou com o dinheiro PENDENTE (caixa fechado no recolhimento): exercita
        // a projecao `awaitingSettlement` nos dois tamanhos.
        settledAt: null,
        returnedAt: retornada ? AGORA : null,
        paymentMethod: 'CASH',
        // As pernas gravadas pelo roteirizador (V2-P23): a ida das paradas da
        // corrida (a primeira do primeiro ciclo passa do teto de 800 pontos),
        // a volta da ultima e a ida da entregue sem volta. A retornada tem a
        // dela gravada, mas nao esta mais na rua: nao sai no mapa.
        routeGeometry:
          naRua || legada || retornada
            ? perna(
                papel === 'CORRIDA_PARADA_1' && cycle === 0 ? 900 : 40,
                size,
                seq,
              )
            : undefined,
        returnGeometry:
          papel === 'CORRIDA_PARADA_2'
            ? perna(30, size, seq + 1_000)
            : undefined,
        promisedAt:
          papel === 'PENDENTE_AGENDADA_LINK'
            ? EM_TRES_HORAS
            : ifood
              ? EM_DUAS_HORAS
              : null,
      });
    });
  }

  await prisma.courier.createMany({ data: couriers });
  await prisma.order.createMany({ data: orders });
  await prisma.bill.createMany({ data: bills });
  await prisma.publicOrderTicket.createMany({ data: tickets });
  await prisma.channelOrderLink.createMany({ data: links });
  await prisma.kitchenTicket.createMany({ data: kitchen });
  await prisma.deliveryRun.createMany({ data: runs });
  await prisma.deliveryOrder.createMany({ data: stops });

  return {
    branchId,
    size,
    byRole,
    readyAt: { first: firstReady, last: lastReady },
  };
}

function configService(
  databaseUrl: string,
  extra: Record<string, unknown> = {},
): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 4;
      if (key === 'NODE_ENV') return 'test';
      if (key in extra) return extra[key];
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
