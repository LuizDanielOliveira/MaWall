import { DeliveryStatus, Prisma } from '@prisma/client';
import { DeliveryService } from './delivery.service';
import { ROUTE_LEG_RESET } from './cancel-delivery-within';
import {
  emptyDeliveryIncidentDelegate,
  emptyDeliveryIncidentEntryDelegate,
} from '../testing/fake-delivery-incident';

/**
 * A VOLTA QUE NAO ACONTECEU — e o dinheiro que ela tirava do caixa.
 *
 * O DEFEITO, em uma frase: a parada do MEIO de uma corrida saia do despacho
 * com `returnDistanceMeters` NULA, e `confirmReturn` resolve a volta por
 * `actualReturnMeters ?? returnDistanceMeters ?? distanceMeters ?? 0`. Num
 * nulo o `??` ATRAVESSA e pousa na ida cobrada: o operador que conferia a
 * volta de uma parada do meio gravava um retorno do tamanho da ida e um
 * `totalTravelMeters` de ida em dobro.
 *
 * A CONTA, com numeros. Corrida de duas paradas: loja -> A (5.000 m) -> B
 * (1.000 m) -> loja (6.000 m). Rodados: 12.000 m. Com o nulo, A registrava
 * 5.000 m de volta que nunca existiu — o motoboy recebia por uma viagem que
 * nao fez, toda noite, sem ninguem ter como descobrir por que.
 *
 * O CONSERTO E UM ZERO EXPLICITO: `0 ?? x` e `0`. A parada do meio afirma
 * "minha volta mede zero metro" em vez de dizer "nao sei". E o nulo continua
 * querendo dizer "nao sei" — nas linhas de antes desta frente, onde a queda
 * para `distanceMeters` e o acerto CERTO (entrega sozinha: foi e voltou). Os
 * dois casos estao aqui, lado a lado, porque e a diferenca entre eles que a
 * proxima pessoa precisa nao apagar.
 */

type AnyRecord = Record<string, any>;

interface EscritaPrisma {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
}

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const COURIER_ID = 'courier-1';
const ORIGEM = { latitude: -23.55, longitude: -46.63 };

/** loja -> A. E a ida COBRADA de A, e tambem a perna 1 da corrida. */
const IDA_A = 5_000;
/** A -> B. A perna 2: ela NAO e a ida da loja ate B. */
const PERNA_AB = 1_000;
/** B -> loja. A unica volta da corrida, e ela e so da ULTIMA parada. */
const VOLTA_B = 6_000;
/** A ida COBRADA de B, congelada na cotacao do link publico. */
const COBRADA_B = 5_500;

function buildService(prisma: AnyRecord, routing: AnyRecord = {}) {
  const audit: AnyRecord = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  };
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

/** Roteirizador com mapa de trechos: cada par de pontos tem numero proprio. */
function roteirizadorPorTrecho(
  trechos: Record<string, number[]>,
  alternativas = 1,
) {
  const chave = (p: { lat: number; lng: number }) => `${p.lat},${p.lng}`;
  return {
    routes: jest.fn(
      (
        origem: { lat: number; lng: number },
        destino: { lat: number; lng: number },
      ) => {
        const nome = `${chave(origem)}=>${chave(destino)}`;
        const medida = trechos[nome];
        if (!medida) throw new Error(`trecho nao previsto no teste: ${nome}`);
        const [distanceMeters, durationSec] = medida;
        return Promise.resolve(
          Array.from({ length: alternativas }, (_, index) => ({
            geometry: [
              [origem.lng, origem.lat],
              [destino.lng, destino.lat],
            ],
            durationSec: durationSec + index * 120,
            // A alternativa 1 e MAIS LONGA de proposito: e assim que o teste
            // enxerga qual delas o despacho gravou.
            distanceMeters: distanceMeters + index * 1_000,
            source: 'osrm',
            liveTraffic: false,
            index,
            label: index === 0 ? 'Mais rapida' : 'Alternativa',
            congestion: 'LOW',
            trafficDelaySec: null,
          })),
        );
      },
    ),
  };
}

interface ParadaFake {
  id: string;
  code: string;
  orderId: string | null;
  latitude: number;
  longitude: number;
  distanceMeters: number | null;
  routeSeq: number;
}

const PARADA_A: ParadaFake = {
  id: 'delivery-a',
  code: 'ENT-A',
  orderId: 'order-a',
  latitude: -23.52,
  longitude: -46.63,
  distanceMeters: IDA_A,
  routeSeq: 1,
};
const PARADA_B: ParadaFake = {
  id: 'delivery-b',
  code: 'ENT-B',
  orderId: 'order-b',
  latitude: -23.5,
  longitude: -46.6,
  distanceMeters: COBRADA_B,
  routeSeq: 2,
};

const TRECHOS_DA_CORRIDA = {
  '-23.55,-46.63=>-23.52,-46.63': [IDA_A, 900],
  '-23.52,-46.63=>-23.5,-46.6': [PERNA_AB, 300],
  '-23.5,-46.6=>-23.55,-46.63': [VOLTA_B, 1_080],
};

/** A bancada do despacho: a corrida inteira em ASSIGNED, na ordem da fila. */
function dispatchPrisma(paradas: ParadaFake[], clicadaId: string) {
  const escritas: EscritaPrisma[] = [];
  const updateMany = jest.fn((args: EscritaPrisma) => {
    // A fila renumerada pelo otimizador antes da saida (CAS escopado,
    // Entregas V3, 5.1) nao e escrita do DESPACHO.
    if (args.data.status === DeliveryStatus.DISPATCHED) escritas.push(args);
    return Promise.resolve({ count: 1 });
  });
  const clicada = paradas.find((parada) => parada.id === clicadaId);
  if (!clicada) throw new Error('a entrega do clique tem de estar na corrida');
  const linhaCompleta = (parada: ParadaFake) => ({
    ...parada,
    tenantId: TENANT,
    branchId: BRANCH,
    status: DeliveryStatus.ASSIGNED,
    courierId: COURIER_ID,
    customerName: `Cliente ${parada.id}`,
    totalCents: 5_000,
    paymentStatus: null,
    paymentMethod: null,
  });
  const prisma: AnyRecord = {
    deliveryOrder: {
      findFirst: jest.fn().mockResolvedValue(linhaCompleta(clicada)),
      findMany: jest.fn((args: { where: { status: unknown } }) =>
        Promise.resolve(
          typeof args.where.status === 'string'
            ? paradas.map(linhaCompleta)
            : paradas.map((parada) => ({
                id: parada.id,
                latitude: parada.latitude,
                longitude: parada.longitude,
                status: DeliveryStatus.ASSIGNED,
                routeSeq: parada.routeSeq,
              })),
        ),
      ),
      update: jest.fn().mockResolvedValue({}),
      updateMany,
    },
    order: {
      findFirst: jest.fn().mockResolvedValue({ status: 'READY' }),
      findMany: jest.fn((args: { where: { id: { in: string[] } } }) =>
        Promise.resolve(
          args.where.id.in.map((id) => ({ id, status: 'READY' })),
        ),
      ),
    },
    deliveryIncident: emptyDeliveryIncidentDelegate(),
    deliveryIncidentEntry: emptyDeliveryIncidentEntryDelegate(),
    courier: { update: jest.fn().mockResolvedValue(undefined) },
    // Nenhuma corrida aberta: o entregador esta livre para sair (5.1).
    deliveryRun: { findMany: jest.fn().mockResolvedValue([]) },
    branch: { findFirst: jest.fn().mockResolvedValue(ORIGEM) },
    publicOrderTicket: { findFirst: jest.fn().mockResolvedValue(null) },
    bill: { findFirst: jest.fn().mockResolvedValue(null) },
    // Duble fiel ao proxy: forma de CALLBACK, sempre.
    $transaction: jest.fn((operacao: unknown) => {
      if (typeof operacao !== 'function') {
        throw new Error('IDEMPOTENT_AMBIENT_TRANSACTION_REQUIRES_CALLBACK');
      }
      return (operacao as (tx: AnyRecord) => Promise<unknown>)({
        // As travas do nucleo da saida (8.7): entregas por id, depois o
        // entregador. Todas concedidas aqui; a medida e a da volta.
        $queryRaw: jest.fn().mockResolvedValue([{ id: 'travada' }]),
        deliveryOrder: { update: jest.fn(), updateMany },
        deliveryIncident: emptyDeliveryIncidentDelegate(),
        deliveryIncidentEntry: emptyDeliveryIncidentEntryDelegate(),
        courier: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        // O DESPACHO CRIA A CORRIDA (26/09/2026) na mesma transacao que
        // carimba DISPATCHED, e refaz sob a trava do entregador a checagem
        // da corrida ativa (5.1). A bancada cresce; o que este arquivo mede
        // continua sendo a distancia da volta.
        deliveryRun: {
          create: jest.fn().mockResolvedValue(undefined),
          findMany: jest.fn().mockResolvedValue([]),
        },
        // A revisao 1 do plano nasce junto com a corrida (Entregas V3 5.2).
        deliveryRunPlanRevision: {
          create: jest.fn().mockResolvedValue(undefined),
        },
      });
    }),
  };
  return { prisma, escritas };
}

/** A escrita daquela parada, pelo id — a ordem do laco nao e contrato. */
function escritaDe(escritas: EscritaPrisma[], id: string) {
  const escrita = escritas.find((item) => item.where.id === id);
  if (!escrita) throw new Error(`nenhuma escrita para ${id}`);
  return escrita.data;
}

describe('a parada do meio nao inventa uma volta', () => {
  it('grava ZERO na do meio e a medicao na ultima', async () => {
    const fake = dispatchPrisma([PARADA_A, PARADA_B], PARADA_A.id);
    const h = buildService(
      fake.prisma,
      roteirizadorPorTrecho(TRECHOS_DA_CORRIDA),
    );

    await h.service.dispatch(TENANT, BRANCH, PARADA_A.id);

    const meio = escritaDe(fake.escritas, PARADA_A.id);
    // O ZERO E A AFIRMACAO. Nulo aqui seria "nao sei", e o "nao sei" e
    // exatamente o que `confirmReturn` transforma em volta fantasma.
    expect(meio.returnDistanceMeters).toBe(0);
    expect(meio.returnDistanceMeters).not.toBeNull();
    expect(meio.totalTravelMeters).toBeNull();
    expect(meio.returnGeometry).toBe(Prisma.DbNull);

    const ultima = escritaDe(fake.escritas, PARADA_B.id);
    expect(ultima.returnDistanceMeters).toBe(VOLTA_B);
    // A base do total e a ida COBRADA, a mesma de `confirmReturn`.
    expect(ultima.totalTravelMeters).toBe(COBRADA_B + VOLTA_B);
  });

  it('escreve as tres colunas em TODA parada, para nao herdar corrida velha', async () => {
    const fake = dispatchPrisma([PARADA_A, PARADA_B], PARADA_A.id);
    const h = buildService(
      fake.prisma,
      roteirizadorPorTrecho(TRECHOS_DA_CORRIDA),
    );

    await h.service.dispatch(TENANT, BRANCH, PARADA_A.id);

    for (const id of [PARADA_A.id, PARADA_B.id]) {
      const escrita = escritaDe(fake.escritas, id);
      // Uma linha que ja saiu numa corrida, voltou para a fila e sai de novo
      // comeca da verdade NOVA. Sem estas tres chaves, o total da corrida
      // anterior sobreviveria e o entregador de hoje receberia pelo de ontem.
      expect(escrita).toHaveProperty('returnDistanceMeters');
      expect(escrita).toHaveProperty('returnRouteDurationSec');
      expect(escrita).toHaveProperty('totalTravelMeters');
    }
  });
});

/** A bancada do fecho da volta: uma linha DELIVERED e baixada. */
function returnPrisma(linha: Record<string, unknown>) {
  const escritas: EscritaPrisma[] = [];
  const tx: AnyRecord = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: linha.id }]),
    deliveryOrder: {
      findFirst: jest.fn().mockResolvedValue(linha),
      updateMany: jest.fn((args: EscritaPrisma) => {
        escritas.push(args);
        return Promise.resolve({ count: 1 });
      }),
      count: jest.fn().mockResolvedValue(0),
    },
    deliveryIncident: emptyDeliveryIncidentDelegate(),
    deliveryIncidentEntry: emptyDeliveryIncidentEntryDelegate(),
    courier: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
  };
  const prisma: AnyRecord = {
    $transaction: jest.fn((operacao: unknown) => {
      if (typeof operacao !== 'function') {
        throw new Error('IDEMPOTENT_AMBIENT_TRANSACTION_REQUIRES_CALLBACK');
      }
      return (operacao as (client: AnyRecord) => Promise<unknown>)(tx);
    }),
  };
  return { prisma, escritas };
}

const LINHA_BASE = {
  id: 'delivery-a',
  tenantId: TENANT,
  branchId: BRANCH,
  status: DeliveryStatus.DELIVERED,
  settledAt: new Date('2026-09-19T20:00:00.000Z'),
  returnedAt: null,
  courierId: COURIER_ID,
  version: 7,
  distanceMeters: IDA_A,
};

describe('o fecho da volta le o zero e nao atravessa para a ida', () => {
  it('parada do meio: volta ZERO, total igual a ida — nunca o dobro', async () => {
    const fake = returnPrisma({ ...LINHA_BASE, returnDistanceMeters: 0 });
    const h = buildService(fake.prisma);

    const resposta = await h.service.confirmReturn(
      TENANT,
      BRANCH,
      LINHA_BASE.id,
      {},
    );

    expect(resposta.returnMeters).toBe(0);
    expect(resposta.totalTravelMeters).toBe(IDA_A);
    // O numero que o defeito produzia, escrito aqui para ninguem reintroduzi-lo.
    expect(resposta.totalTravelMeters).not.toBe(IDA_A * 2);
    const escrita = fake.escritas[0].data;
    expect(escrita.returnDistanceMeters).toBe(0);
    expect(escrita.totalTravelMeters).toBe(IDA_A);
  });

  it('linha VELHA (coluna nula): a queda para a ida continua valendo', async () => {
    const fake = returnPrisma({ ...LINHA_BASE, returnDistanceMeters: null });
    const h = buildService(fake.prisma);

    const resposta = await h.service.confirmReturn(
      TENANT,
      BRANCH,
      LINHA_BASE.id,
      {},
    );

    // Entrega sozinha de antes desta frente: o motoboy foi e voltou, e o
    // espelho da ida e a melhor aproximacao que existe. Tirar esta queda
    // zeraria o historico em vez de corrigi-lo.
    expect(resposta.returnMeters).toBe(IDA_A);
    expect(resposta.totalTravelMeters).toBe(IDA_A * 2);
  });

  it('o numero do operador ganha do zero (a corrida que encolheu)', async () => {
    const fake = returnPrisma({ ...LINHA_BASE, returnDistanceMeters: 0 });
    const h = buildService(fake.prisma);

    const resposta = await h.service.confirmReturn(
      TENANT,
      BRANCH,
      LINHA_BASE.id,
      { actualReturnMeters: 4_300 },
    );

    // A ultima parada saiu da corrida depois do despacho e esta virou a
    // ultima: quem estava la mede e digita, e ninguem discute com ela.
    expect(resposta.returnMeters).toBe(4_300);
    expect(resposta.totalTravelMeters).toBe(IDA_A + 4_300);
  });
});

describe('a escolha de rota e do endereco que foi clicado', () => {
  it('clique na parada 2 NAO manda a alternativa dele para a perna 1', async () => {
    const fake = dispatchPrisma([PARADA_A, PARADA_B], PARADA_B.id);
    const h = buildService(
      fake.prisma,
      roteirizadorPorTrecho(TRECHOS_DA_CORRIDA, 2),
    );

    // O operador abriu as rotas da entrega B e escolheu a segunda opcao. Essa
    // medicao e loja->B; a perna 1 e loja->A, um caminho que ele nao viu.
    await h.service.dispatch(TENANT, BRANCH, PARADA_B.id, 1);

    const primeira = escritaDe(fake.escritas, PARADA_A.id);
    expect(primeira.routeChoiceIndex).toBe(0);
    expect(primeira.plannedLegMeters).toBe(IDA_A);
  });

  it('clique na parada 1 aplica a alternativa escolhida', async () => {
    const fake = dispatchPrisma([PARADA_A, PARADA_B], PARADA_A.id);
    const h = buildService(
      fake.prisma,
      roteirizadorPorTrecho(TRECHOS_DA_CORRIDA, 2),
    );

    await h.service.dispatch(TENANT, BRANCH, PARADA_A.id, 1);

    const primeira = escritaDe(fake.escritas, PARADA_A.id);
    expect(primeira.routeChoiceIndex).toBe(1);
    expect(primeira.plannedLegMeters).toBe(IDA_A + 1_000);
  });
});

describe('o quilometro rodado sobrevive a saida da corrida', () => {
  it('ROUTE_LEG_RESET nao carrega as colunas de dinheiro', () => {
    /*
     * A coorte que PAGA o entregador (`delivered`, em `courierSummary`) e
     * recortada por `deliveredAt`, nao por status: a entrega levada ate a
     * porta e cancelada depois continua contando os km dela. Limpar estas
     * duas no cancelamento apagava viagem feita.
     */
    expect(ROUTE_LEG_RESET).not.toHaveProperty('returnDistanceMeters');
    expect(ROUTE_LEG_RESET).not.toHaveProperty('totalTravelMeters');
    expect(ROUTE_LEG_RESET).not.toHaveProperty('distanceMeters');
    // O que e promessa de corrida continua saindo.
    expect(ROUTE_LEG_RESET).toHaveProperty('routeGeometry');
    expect(ROUTE_LEG_RESET).toHaveProperty('plannedEtaMinutes');
    expect(ROUTE_LEG_RESET).toHaveProperty('returnRouteDurationSec');
  });
});
