import { DeliveryStatus } from '@prisma/client';
import { DeliveryService } from './delivery.service';

/**
 * A DISTANCIA QUE FOI COBRADA NAO E A DISTANCIA DO PLANO.
 *
 * O pedido do link publico chega com `distanceMeters` congelada na criacao: e a
 * medicao de rota real que sustentou a taxa que o cliente pagou. O otimizador
 * gravava por cima dela `leg.legMeters` (haversine puro) a cada `assign`, e o
 * despacho gravava a distancia do provedor por cima de novo — sem condicao
 * nenhuma sobre o valor anterior. A prova do preco morria no primeiro clique, em
 * silencio, e `courierSummary` passava a somar aquele numero como quilometragem
 * do entregador.
 *
 * A PROVA PRECISA COBRIR O DESPACHO, e nao so a atribuicao: sob a regra "so o
 * despacho escreve", um teste que atribui e rele passa e o dado morre um clique
 * depois. Por isso os dois caminhos estao aqui.
 */

type AnyRecord = Record<string, any>;

/**
 * As escritas do Prisma sao capturadas TIPADAS por closure, e nao lidas de
 * `mock.calls` — que devolve `any` e faz cada acesso do teste consumir o
 * orcamento de lint compartilhado da API.
 */
interface EscritaPrisma {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
}

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const DELIVERY_ID = 'delivery-1';
const COURIER_ID = 'courier-1';
/** A distancia COBRADA do cliente, congelada na cotacao do link publico. */
const COBRADA = 4_200;
/** O que o provedor de rota mede no despacho — outro numero, de proposito. */
const MEDIDA_NO_DESPACHO = 5_100;

const ORIGEM = { latitude: -23.55, longitude: -46.63 };

function routingStub() {
  return {
    routes: jest.fn().mockResolvedValue([
      {
        geometry: [
          [-46.63, -23.55],
          [-46.63, -23.52],
        ],
        durationSec: 900,
        distanceMeters: MEDIDA_NO_DESPACHO,
        source: 'osrm',
        liveTraffic: false,
        index: 0,
        label: 'Mais rapida',
        congestion: 'LOW',
        trafficDelaySec: null,
      },
    ]),
  };
}

function buildService(prisma: AnyRecord, routing: AnyRecord = {}) {
  const audit: AnyRecord = { create: jest.fn().mockResolvedValue(undefined) };
  const service = new DeliveryService(
    prisma as never,
    routing as never,
    {} as never,
    {} as never,
    {} as never,
    audit as never,
    { emitToBranch: jest.fn() } as never,
    {} as never,
  );
  return { service, audit };
}

describe('o otimizador nao apaga a distancia cobrada', () => {
  it('grava sequencia e planejamento, e nunca toca em distanceMeters', async () => {
    const updates: EscritaPrisma[] = [];
    const prisma: AnyRecord = {
      branch: { findFirst: jest.fn().mockResolvedValue(ORIGEM) },
      deliveryOrder: {
        findMany: jest.fn().mockResolvedValue([
          { id: DELIVERY_ID, latitude: -23.52, longitude: -46.63 },
          { id: 'delivery-2', latitude: -23.51, longitude: -46.62 },
        ]),
        update: jest.fn((args: EscritaPrisma) => {
          updates.push(args);
          return Promise.resolve(args);
        }),
      },
      /*
       * DUBLE FIEL AO PROXY DE PRODUCAO.
       *
       * Ate 17/08/2026 este dublê era `jest.fn((operations: unknown[]) =>
       * Promise.all(operations))` — ou seja, ele ACEITAVA a forma de lote e
       * codificava como esperada justamente a forma que a producao recusa
       * dentro da transacao ambiente da idempotencia. Foi por isso que "nenhuma
       * entrega pode ser atribuida" passou por toda a suite: o teste era mais
       * permissivo que o sistema.
       */
      $transaction: jest.fn((operacao: unknown) => {
        if (typeof operacao !== 'function') {
          throw new Error('IDEMPOTENT_AMBIENT_TRANSACTION_REQUIRES_CALLBACK');
        }
        return (operacao as (tx: AnyRecord) => Promise<unknown>)({
          deliveryOrder: {
            update: jest.fn((args: EscritaPrisma) => {
              updates.push(args);
              return Promise.resolve(args);
            }),
          },
        });
      }),
    };
    const h = buildService(prisma);

    await h.service.optimizeCourierRoute(TENANT, BRANCH, COURIER_ID);

    expect(updates).toHaveLength(2);
    for (const update of updates) {
      expect(update.data.plannedLegMeters).toBeGreaterThan(0);
      expect(update.data.plannedEtaMinutes).toBeGreaterThan(0);
      expect(update.data.routeSeq).toBeGreaterThan(0);
      // As duas chaves que destruiam a prova do preco.
      expect(update.data).not.toHaveProperty('distanceMeters');
      expect(update.data).not.toHaveProperty('etaMinutes');
    }
  });
});

describe('o despacho mede sem sobrescrever o que foi cobrado', () => {
  function dispatchPrisma(distanceMeters: number | null) {
    const escritas: EscritaPrisma[] = [];
    const updateMany = jest.fn((args: EscritaPrisma) => {
      escritas.push(args);
      return Promise.resolve({ count: 1 });
    });
    const courierUpdate = jest.fn().mockResolvedValue(undefined);
    const prisma: AnyRecord = {
      deliveryOrder: {
        findFirst: jest.fn().mockResolvedValue({
          id: DELIVERY_ID,
          tenantId: TENANT,
          branchId: BRANCH,
          status: DeliveryStatus.ASSIGNED,
          courierId: COURIER_ID,
          orderId: 'order-1',
          latitude: -23.52,
          longitude: -46.63,
          distanceMeters,
        }),
        updateMany,
      },
      order: { findFirst: jest.fn().mockResolvedValue({ status: 'READY' }) },
      courier: { update: courierUpdate },
      branch: { findFirst: jest.fn().mockResolvedValue(ORIGEM) },
      // O DESPACHO PASSOU A DECIDIR O CODIGO DA PORTA (19/09/2026), e para
      // isso le ticket e conta do pedido. A bancada cresce; as asserções
      // deste arquivo nao mudam uma linha — o que elas medem continua sendo a
      // distancia e o aviso.
      publicOrderTicket: { findFirst: jest.fn().mockResolvedValue(null) },
      bill: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    return { prisma, escritas, updateMany, courierUpdate };
  }

  it('mantem a cobrada e guarda a medicao real em plannedLegMeters', async () => {
    const fake = dispatchPrisma(COBRADA);
    const h = buildService(fake.prisma, routingStub());

    await h.service.dispatch(TENANT, BRANCH, DELIVERY_ID);

    const escrita = fake.escritas[0].data;
    expect(escrita).not.toHaveProperty('distanceMeters');
    expect(escrita.plannedLegMeters).toBe(MEDIDA_NO_DESPACHO);
    expect(escrita.plannedEtaMinutes).toBe(15);
    // O ETA continua sendo o do despacho: a pontualidade ja e medida com ele.
    expect(escrita.etaMinutes).toBe(15);
  });

  it('preenche a cobrada quando ela nunca existiu (pedido sem cotacao previa)', async () => {
    const fake = dispatchPrisma(null);
    const h = buildService(fake.prisma, routingStub());

    await h.service.dispatch(TENANT, BRANCH, DELIVERY_ID);

    const escrita = fake.escritas[0].data;
    expect(escrita.distanceMeters).toBe(MEDIDA_NO_DESPACHO);
    expect(escrita.plannedLegMeters).toBe(MEDIDA_NO_DESPACHO);
  });

  /*
   * DESPACHO CEGO (F8a). Sem coordenada da filial o despacho gravava so
   * `status` e `dispatchedAt`: entrega na rua sem geometria, sem ETA, sem prazo
   * e fora do calculo de atrasadas. As rotas vizinhas do MESMO arquivo ja
   * recusavam esse caso; o despacho era a excecao que passava.
   */
  it('recusa despachar sem coordenada da filial, sem escrever nada', async () => {
    const fake = dispatchPrisma(COBRADA);
    fake.prisma.branch = {
      findFirst: jest.fn().mockResolvedValue({
        latitude: null,
        longitude: null,
      }),
    };
    const routing = routingStub();
    const h = buildService(fake.prisma, routing);

    await expect(
      h.service.dispatch(TENANT, BRANCH, DELIVERY_ID),
    ).rejects.toThrow(/Filial sem coordenadas de origem/);

    expect(fake.updateMany).not.toHaveBeenCalled();
    expect(fake.courierUpdate).not.toHaveBeenCalled();
    // Nem gastou cota do roteirizador para descobrir que nao havia origem.
    expect(routing.routes).not.toHaveBeenCalled();
  });
});
