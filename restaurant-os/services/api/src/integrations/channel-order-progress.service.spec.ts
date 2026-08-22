import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ProviderCommandType } from '@prisma/client';
import {
  CHANNEL_PROGRESS_LOOKBACK_MS,
  ChannelOrderProgressService,
} from './channel-order-progress.service';
import { deriveCommandIdempotencyKey } from './provider-command-journal';

/**
 * Os dois passos do ciclo do pedido que nao tinham chamador.
 *
 * O que estes testes prendem: cada transicao vira UM comando (chave por
 * vinculo+transicao), a eleicao exige o aceite ja confirmado no parceiro (senao
 * o startPreparation sai antes do confirm e volta 4xx definitivo), TAKEOUT
 * nunca despacha, entrega do PARCEIRO nunca despacha, e o DISPATCH_ORDER
 * (modulo Order) nao se confunde com o REPORT_DISPATCHED (modulo Logistics).
 */

type AnyRecord = Record<string, any>;

const NOW = new Date('2026-08-01T12:00:00Z');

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
  const service = new ChannelOrderProgressService(prisma as never);
  return { service, prisma, upserts };
}

function linkRow(overrides: AnyRecord = {}): AnyRecord {
  return {
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    connectionId: 'conn-1',
    merchantRef: 'merchant-1',
    externalId: 'pedido-externo-1',
    orderId: 'pedido-1',
    ...overrides,
  };
}

function sqlTextOf(prisma: AnyRecord, callIndex = 0): string {
  const query = prisma.$queryRaw.mock.calls[callIndex][0];
  return Array.isArray(query?.strings)
    ? query.strings.join(' ')
    : String(query?.sql ?? query);
}

describe('startPreparationForProducingOrders', () => {
  it('enfileira START_PREPARATION uma vez por vinculo', async () => {
    const h = buildHarness([linkRow()]);
    const result = await h.service.startPreparationForProducingOrders(NOW);

    expect(result).toEqual({ scanned: 1, enqueued: 1 });
    const create = h.upserts[0].create;
    expect(create.type).toBe(ProviderCommandType.START_PREPARATION);
    expect(create.tenantId).toBe('tenant-1');
    expect(create.requestedBy).toBe('producao-iniciada');
    expect(create.idempotencyKey).toBe(
      deriveCommandIdempotencyKey({
        connectionId: 'conn-1',
        merchantRef: 'merchant-1',
        externalId: 'pedido-externo-1',
        type: ProviderCommandType.START_PREPARATION,
      }),
    );
    // Contrato do diario: nunca reabre comando existente.
    expect(h.upserts[0].update).toEqual({});
  });

  it('comando ja no diario nao e reenfileirado (varredura idempotente)', async () => {
    const h = buildHarness([linkRow()], true);
    const result = await h.service.startPreparationForProducingOrders(NOW);
    expect(result).toEqual({ scanned: 1, enqueued: 0 });
    expect(h.upserts).toHaveLength(0);
  });

  it('o marco e a EXISTENCIA da comanda — nao um passe OPEN->IN_PREPARATION', async () => {
    // Os tres caminhos que abrem comanda de canal criam o ticket ja
    // IN_PREPARATION; um gancho no passe do KDS cobriria zero pedidos reais.
    const h = buildHarness([]);
    await h.service.startPreparationForProducingOrders(NOW);
    const sql = sqlTextOf(h.prisma);
    expect(sql).toContain('FROM "KitchenTicket"');
    // A eleicao nao olha o STATUS da comanda — so a existencia dela.
    expect(sql).not.toContain('ticket."status"');
  });

  it('pedido SEM etapa de preparo tambem entra: o marco vira o aceite', async () => {
    const h = buildHarness([]);
    await h.service.startPreparationForProducingOrders(NOW);
    expect(sqlTextOf(h.prisma)).toContain('"kitchenStationId" IS NOT NULL');
  });

  it('so elege quando o ACCEPT_ORDER ja consta SUCCEEDED (ou nem existe)', async () => {
    // Enfileirado junto com o aceite, os dois nascem com o mesmo createdAt (o
    // default(now()) do Postgres e o relogio da TRANSACAO) e o drain manda em
    // ordem indefinida: metade das vezes o startPreparation sairia antes do
    // confirm e voltaria 4xx PERMANENT — REJECTED, sem retentativa.
    const h = buildHarness([]);
    await h.service.startPreparationForProducingOrders(NOW);
    const sql = sqlTextOf(h.prisma);
    expect(sql).toContain(`aceite."type" = 'ACCEPT_ORDER'`);
    expect(sql).toContain(`aceite."status" <> 'SUCCEEDED'`);
  });

  it('DRAFT e CANCELLED ficam de fora', async () => {
    const h = buildHarness([]);
    await h.service.startPreparationForProducingOrders(NOW);
    expect(sqlTextOf(h.prisma)).toContain(`pedido."status" NOT IN ('DRAFT'`);
  });

  it('AGENDADO nunca anuncia preparo antes da hora: a eleicao exige preparationStartAt vencido', async () => {
    // Criterio literal da homologacao ("nunca antecipar o preparo"). O ramo
    // "sem etapa de preparo" elegia no aceite, e um agendado sem praca de
    // producao mandava startPreparation horas antes da hora combinada.
    const h = buildHarness([]);
    await h.service.startPreparationForProducingOrders(NOW);
    const sql = sqlTextOf(h.prisma);
    expect(sql).toContain('link."preparationStartAt" IS NULL');
    expect(sql).toContain('link."preparationStartAt" <=');
    const query = h.prisma.$queryRaw.mock.calls[0][0];
    expect(query.values).toContainEqual(NOW);
  });

  it('matriz que nega comanda ainda anuncia preparo: o tick de agendados carimba preparationHandledAt', async () => {
    const h = buildHarness([]);
    await h.service.startPreparationForProducingOrders(NOW);
    expect(sqlTextOf(h.prisma)).toContain(
      'link."preparationHandledAt" IS NOT NULL',
    );
  });
});

/**
 * Em TAKEOUT e DINE_IN o aviso de pronto e OBRIGATORIO no parceiro. O unico
 * gatilho era o botao do passe, que o operador nao viu no ensaio do sandbox
 * (22/08): o pedido ficou "em preparo" no iFood para sempre.
 */
describe('notifyReadyForPickupOrders', () => {
  it('enfileira READY_TO_PICKUP uma vez por pedido pronto de retirada/salao', async () => {
    const h = buildHarness([linkRow()]);
    const result = await h.service.notifyReadyForPickupOrders(NOW);
    expect(result).toEqual({ scanned: 1, enqueued: 1 });
    expect(h.upserts).toHaveLength(1);
    expect(h.upserts[0].create.type).toBe(ProviderCommandType.READY_TO_PICKUP);
    expect(h.upserts[0].create.requestedBy).toBe('producao-concluida');
    // Mesma chave da rota manual do passe: os dois nunca mandam dois.
    expect(h.upserts[0].create.idempotencyKey).toBe(
      deriveCommandIdempotencyKey({
        connectionId: 'conn-1',
        merchantRef: 'merchant-1',
        externalId: 'pedido-externo-1',
        type: ProviderCommandType.READY_TO_PICKUP,
      }),
    );
  });

  it('so retirada/salao, so producao terminada, so depois da hora do agendado, so com aceite confirmado', async () => {
    const h = buildHarness([]);
    await h.service.notifyReadyForPickupOrders(NOW);
    const sql = sqlTextOf(h.prisma);
    expect(sql).toContain(`pedido."channel" IN ('TAKEAWAY'`);
    expect(sql).toContain(`'DINE_IN'`);
    expect(sql).toContain(`pedido."status" IN ('READY'`);
    expect(sql).toContain('link."preparationStartAt" <=');
    expect(sql).toContain(`cmd."type" = 'READY_TO_PICKUP'`);
    expect(sql).toContain(`aceite."status" <> 'SUCCEEDED'`);
  });

  it('comando ja no diario (botao do passe) nao e reenfileirado', async () => {
    const h = buildHarness([linkRow()], true);
    const result = await h.service.notifyReadyForPickupOrders(NOW);
    expect(result).toEqual({ scanned: 1, enqueued: 0 });
    expect(h.upserts).toHaveLength(0);
  });
});

describe('dispatchDepartedOrders', () => {
  it('enfileira DISPATCH_ORDER com o corpo do contrato de frota propria', async () => {
    const h = buildHarness([linkRow()]);
    const result = await h.service.dispatchDepartedOrders(NOW);

    expect(result).toEqual({ scanned: 1, enqueued: 1 });
    const create = h.upserts[0].create;
    expect(create.type).toBe(ProviderCommandType.DISPATCH_ORDER);
    expect(create.payload).toEqual({ deliveredBy: 'MERCHANT' });
    expect(create.requestedBy).toBe('saiu-para-entrega');
  });

  it('entrega do PARCEIRO nunca despacha daqui', async () => {
    const h = buildHarness([]);
    await h.service.dispatchDepartedOrders(NOW);
    // deliveredBy NULL conta como entrega propria (o payload nem sempre traz o
    // campo) — a mesma regra do aceite e do reporte reverso.
    expect(sqlTextOf(h.prisma)).toContain(
      `(link."deliveredBy" = 'MERCHANT' OR link."deliveredBy" IS NULL)`,
    );
  });

  it('TAKEOUT e DINE_IN usam readyToPickup, nunca dispatch: so DELIVERY despacha', async () => {
    const h = buildHarness([]);
    await h.service.dispatchDepartedOrders(NOW);
    expect(sqlTextOf(h.prisma)).toContain(`pedido."channel" = 'DELIVERY'`);
  });

  it('a chave do DISPATCH_ORDER e diferente da do REPORT_DISPATCHED', async () => {
    // Os dois saem do mesmo momento real (a frota propria saiu) e nao podem se
    // dedupicar: um move a maquina de estados do pedido (modulo Order), o outro
    // alimenta o rastreio do cliente (modulo Logistics).
    const h = buildHarness([linkRow()]);
    await h.service.dispatchDepartedOrders(NOW);
    const alvo = {
      connectionId: 'conn-1',
      merchantRef: 'merchant-1',
      externalId: 'pedido-externo-1',
    };
    expect(h.upserts[0].create.idempotencyKey).toBe(
      deriveCommandIdempotencyKey({
        ...alvo,
        type: ProviderCommandType.DISPATCH_ORDER,
      }),
    );
    expect(h.upserts[0].create.idempotencyKey).not.toBe(
      deriveCommandIdempotencyKey({
        ...alvo,
        type: ProviderCommandType.REPORT_DISPATCHED,
      }),
    );
  });

  it('a janela e larga: um ciclo perdido nao perde o despacho', async () => {
    expect(CHANNEL_PROGRESS_LOOKBACK_MS).toBe(24 * 60 * 60_000);
    const h = buildHarness([]);
    await h.service.dispatchDepartedOrders(NOW);
    const bind = h.prisma.$queryRaw.mock.calls[0][0].values[0] as Date;
    expect(bind.getTime()).toBe(NOW.getTime() - CHANNEL_PROGRESS_LOOKBACK_MS);
  });
});

/**
 * O cabecalho e documentacao operacional: e o primeiro lugar que alguem le ao
 * investigar por que a homologacao reprovou o passo de despacho, ou por que o
 * cliente do iFood viu "saiu para entrega" duas vezes.
 */
describe('cabecalho honesto do servico', () => {
  const source = readFileSync(
    join(__dirname, 'channel-order-progress.service.ts'),
    'utf8',
  );

  it('explica por que o marco NAO e o passe do KDS', () => {
    expect(source).toContain('POR QUE VARREDURA, E NAO GANCHO NO KDS');
  });

  it('documenta a diferenca para o REPORT_DISPATCHED da logistica reversa', () => {
    expect(source).toContain('REPORT_DISPATCHED');
    expect(source).toContain('goingToDestination');
    expect(source).toContain('/order/v1.0/orders/{id}/');
  });
});
