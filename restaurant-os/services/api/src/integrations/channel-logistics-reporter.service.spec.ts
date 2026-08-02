import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProviderCommandType } from '@prisma/client';
import {
  ChannelLogisticsReporterService,
  dueTransitions,
  REPORT_WINDOW_MS,
  vehicleTypeForPartner,
} from './channel-logistics-reporter.service';

/**
 * Logistica reversa: entrega PROPRIA reportada ao parceiro via diario de
 * comandos. O que os testes protegem: uma transicao = um comando (idempotente
 * pela chave derivada), payload do ASSIGN com o motoboy LOCAL, janela de 15
 * minutos e o upsert que nunca reabre comando existente.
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

describe('dueTransitions', () => {
  const since = new Date('2026-07-31T12:00:00Z');
  const recent = new Date('2026-07-31T12:05:00Z');
  const old = new Date('2026-07-31T11:00:00Z');

  it('reporta cada transicao recente com o comando correspondente', () => {
    expect(
      dueTransitions(
        { assignedAt: recent, dispatchedAt: recent, arrivedAt: recent },
        since,
      ),
    ).toEqual([
      ProviderCommandType.REPORT_DRIVER_ASSIGNED,
      ProviderCommandType.REPORT_DISPATCHED,
      ProviderCommandType.REPORT_ARRIVED_AT_DESTINATION,
    ]);
  });

  it('transicao antiga ou ausente fica fora da janela', () => {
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
});

type AnyRecord = Record<string, any>;

function buildHarness(rows: AnyRecord[], existingCommand = false) {
  const upserts: AnyRecord[] = [];
  const prisma: AnyRecord = {
    $queryRaw: jest.fn(async () => rows),
    providerCommandJournal: {
      findUnique: jest.fn(async () =>
        existingCommand ? { id: 'cmd-existente' } : null,
      ),
      upsert: jest.fn(async (args: AnyRecord) => {
        upserts.push(args);
        return args.create;
      }),
    },
  };
  const service = new ChannelLogisticsReporterService(prisma as any);
  return { service, prisma, upserts };
}

const NOW = new Date('2026-07-31T12:10:00Z');

function deliveryRow(overrides: AnyRecord = {}): AnyRecord {
  return {
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    assignedAt: new Date('2026-07-31T12:05:00Z'),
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

describe('ChannelLogisticsReporterService', () => {
  it('varre tambem deliveredBy NULL — a mesma regra de entrega propria do aceite', async () => {
    // O aceite cria a rota quando `deliveredBy` esta AUSENTE (payload nem
    // sempre traz o campo) e o sync so grava o campo quando ele vem. Filtrar
    // apenas 'MERCHANT' deixaria essas entregas invisiveis ao reporte: o
    // cliente veria "preparando" ate a conclusao — a cegueira que este job
    // existe para curar.
    const h = buildHarness([]);
    await h.service.reportRecentTransitions(NOW);
    const query = h.prisma.$queryRaw.mock.calls[0][0];
    const sqlText = Array.isArray(query?.strings)
      ? query.strings.join(' ')
      : String(query?.sql ?? query);
    expect(sqlText).toContain(
      `(link."deliveredBy" = 'MERCHANT' OR link."deliveredBy" IS NULL)`,
    );
  });

  it('enfileira REPORT_DRIVER_ASSIGNED com o motoboy LOCAL no payload', async () => {
    const h = buildHarness([deliveryRow()]);
    const result = await h.service.reportRecentTransitions(NOW);
    expect(result).toEqual({ scanned: 1, enqueued: 1 });
    expect(h.upserts).toHaveLength(1);
    const create = h.upserts[0].create;
    expect(create.type).toBe(ProviderCommandType.REPORT_DRIVER_ASSIGNED);
    expect(create.tenantId).toBe('tenant-1');
    expect(create.requestedBy).toBe('logistica-reversa');
    expect(create.payload).toEqual({
      workerName: 'Joana',
      workerPhone: '+55 11 99999-0000',
      workerVehicleType: 'BICYCLE',
    });
    // Reaberto nunca: o update do upsert e vazio por contrato do diario.
    expect(h.upserts[0].update).toEqual({});
  });

  it('uma linha com duas transicoes recentes gera dois comandos', async () => {
    const h = buildHarness([
      deliveryRow({
        dispatchedAt: new Date('2026-07-31T12:07:00Z'),
      }),
    ]);
    const result = await h.service.reportRecentTransitions(NOW);
    expect(result.enqueued).toBe(2);
    expect(h.upserts.map((u) => u.create.type)).toEqual([
      ProviderCommandType.REPORT_DRIVER_ASSIGNED,
      ProviderCommandType.REPORT_DISPATCHED,
    ]);
    // Transicoes distintas derivam chaves distintas — sem isso a segunda
    // engoliria a primeira no diario.
    expect(h.upserts[0].create.idempotencyKey).not.toBe(
      h.upserts[1].create.idempotencyKey,
    );
  });

  it('comando ja no diario nao e reenfileirado (varredura idempotente)', async () => {
    const h = buildHarness([deliveryRow()], true);
    const result = await h.service.reportRecentTransitions(NOW);
    expect(result).toEqual({ scanned: 1, enqueued: 0 });
    expect(h.upserts).toHaveLength(0);
  });

  it('entrega sem courier vinculado reporta com defaults honestos', async () => {
    const h = buildHarness([
      deliveryRow({
        courierName: null,
        courierPhone: null,
        courierVehicle: null,
      }),
    ]);
    await h.service.reportRecentTransitions(NOW);
    expect(h.upserts[0].create.payload).toEqual({
      workerName: 'Entregador',
      workerPhone: null,
      workerVehicleType: 'MOTORCYCLE',
    });
  });

  it('so REPORT_DISPATCHED/ARRIVED nao carregam payload', async () => {
    const h = buildHarness([
      deliveryRow({
        assignedAt: new Date(NOW.getTime() - REPORT_WINDOW_MS - 1_000),
        arrivedAt: new Date('2026-07-31T12:09:00Z'),
      }),
    ]);
    await h.service.reportRecentTransitions(NOW);
    expect(h.upserts).toHaveLength(1);
    expect(h.upserts[0].create.type).toBe(
      ProviderCommandType.REPORT_ARRIVED_AT_DESTINATION,
    );
    expect(h.upserts[0].create.payload).toBeUndefined();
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
});
