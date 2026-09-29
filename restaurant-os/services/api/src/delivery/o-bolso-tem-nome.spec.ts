import { BadRequestException } from '@nestjs/common';
import { CourierPayModel, DeliveryStatus } from '@prisma/client';
import { CourierLinkService } from './courier-link.service';
import { DeliveryService } from './delivery.service';
import {
  emptyDeliveryIncidentDelegate,
  emptyDeliveryIncidentEntryDelegate,
} from '../testing/fake-delivery-incident';

/**
 * O BOLSO TEM NOME: O "ENTREGUEI" DO MOTOBOY E A ENTREGA.
 *
 * O dono fotografou o defeito e escreveu a frase que virou esta frente: "eu
 * entreguei via motoboy, cliquei em entregar, no mapa ainda aparece para eu
 * confirmar entrega LA NO CLIENTE! nao pode ser assim". O painel pedia ao
 * operador que confirmasse, da loja, um fato que tinha acontecido do outro
 * lado da cidade — porque o toque do motoboy so deixava um bilhete
 * (`courierReportedDeliveredAt`) e quem marcava a entrega era a BAIXA.
 *
 * A separacao que este arquivo trava e de RELOGIOS, e ela e a coisa toda:
 *
 *   `deliveredAt` e o relogio da PORTA — a hora em que a comida chegou na mao
 *   do cliente. Quem sabe essa hora e quem estava la.
 *
 *   `settledAt` e o relogio da GAVETA — a hora em que o dinheiro entrou na
 *   loja. Quem sabe essa hora e quem conferiu.
 *
 * Ate 19/09/2026 os dois nasciam no mesmo instante, no mesmo objeto `data`,
 * nas duas baixas — e por isso davam sempre a mesma resposta. Agora eles se
 * separam de verdade e podem cair em DIAS DIFERENTES: o toque as 23h55, a
 * conferencia as 00h10, quando a moto volta.
 *
 * Cada caso aqui existe porque, sem ele, o sistema falharia num sabado com
 * dinheiro no meio — nao no dia do commit.
 */

type AnyRecord = Record<string, any>;

interface EscritaPrisma {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
}

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const DELIVERY_ID = 'delivery-1';
const COURIER_ID = 'courier-1';

/*
 * Os dois lados da meia-noite de Sao Paulo, que e onde a separacao dos
 * relogios aparece: a porta as 23h55 de ONTEM, a gaveta as 00h10 de HOJE.
 */
const PORTA = new Date('2026-09-19T02:55:00.000Z');
const GAVETA = new Date('2026-09-19T03:10:00.000Z');
/** Uma entrega do MESMO dia civil da consulta, para os casos sem virada. */
const PORTA_HOJE = new Date('2026-09-19T03:05:00.000Z');

// ===========================================================================
// O TOQUE — CourierLinkService.reportDelivered
// ===========================================================================

function cenarioToque(options: {
  /** A linha como o banco a devolve para `findOwnDelivery`. */
  linha?: {
    status: DeliveryStatus;
    arrivedAt: Date | null;
    courierReportedDeliveredAt: Date | null;
    returnRouteDurationSec: number | null;
  };
  /** Quantas linhas o CAS principal afeta. 0 = o operador baixou antes. */
  claim?: number;
}) {
  const escritas: EscritaPrisma[] = [];
  const updateMany = jest.fn((args: EscritaPrisma) => {
    escritas.push(args);
    // A primeira escrita e o claim; as seguintes (auditoria do empate,
    // `returnDueAt`) sempre acham a linha.
    return Promise.resolve({
      count: escritas.length === 1 ? (options.claim ?? 1) : 1,
    });
  });
  const prisma: AnyRecord = {
    deliveryOrder: {
      findFirst: jest.fn().mockResolvedValue({
        id: DELIVERY_ID,
        status: DeliveryStatus.DISPATCHED,
        arrivedAt: null,
        courierReportedDeliveredAt: null,
        returnRouteDurationSec: null,
        ...(options.linha ?? {}),
      }),
      updateMany,
      // Ninguem mais na rua: o ramo do `returnDueAt` e alcancado.
      count: jest.fn().mockResolvedValue(0),
    },
    // Nenhuma ocorrencia na parada (Entregas V3 4.5).
    deliveryIncident: emptyDeliveryIncidentDelegate(),
    deliveryIncidentEntry: emptyDeliveryIncidentEntryDelegate(),
    courierRunToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    // V3: o toque trava a entrega (`FOR UPDATE`) numa transacao e so entao
    // escreve; o duble roda o callback sobre o proprio Prisma dublado.
    $queryRaw: jest.fn().mockResolvedValue([{ id: DELIVERY_ID }]),
    $transaction: jest.fn((run: (tx: AnyRecord) => Promise<unknown>) =>
      run(prisma),
    ),
  };
  const service = new CourierLinkService(
    prisma as never,
    { get: jest.fn() } as never,
    { create: jest.fn().mockResolvedValue(undefined) } as never,
    { emitToBranch: jest.fn() } as never,
    {
      announceCourierReport: jest.fn(),
      // O nucleo da conclusao fisica tem prova propria; aqui so a escrita.
      physical: {
        applyEffectsWithin: jest.fn().mockResolvedValue(null),
        recordStockAudit: jest.fn().mockResolvedValue(undefined),
        announce: jest.fn(),
      },
    } as never,
  );
  // `readRun` remonta a vista inteira do portal com cinco consultas; o que
  // este arquivo trava e a ESCRITA.
  jest
    .spyOn(service, 'readRun')
    .mockResolvedValue({ run: { stops: [] } } as never);
  const run = {
    linkId: 'run-1',
    tenantId: TENANT,
    branchId: BRANCH,
    courierId: COURIER_ID,
  };
  return { service, run, escritas };
}

describe('o toque do motoboy E a entrega', () => {
  it('grava o relogio da PORTA e nao encosta no relogio da gaveta', async () => {
    const { service, run, escritas } = cenarioToque({});
    await service.reportDelivered(run, DELIVERY_ID, PORTA);

    const claim = escritas[0];
    expect(claim.where).toMatchObject({
      id: DELIVERY_ID,
      tenantId: TENANT,
      branchId: BRANCH,
      courierId: COURIER_ID,
      status: 'DISPATCHED',
      courierReportedDeliveredAt: null,
    });
    expect(claim.data).toMatchObject({
      status: 'DELIVERED',
      deliveredAt: PORTA,
      courierReportedDeliveredAt: PORTA,
    });
    /*
     * A LINHA INTEIRA DESTA FRENTE, escrita como asserção.
     *
     * O dinheiro nao entrou: ele esta no bolso do motoboy, na rua. Se um dia
     * alguem acrescentar `settledAt` aqui para "simplificar", a baixa do
     * operador passa a achar que ja recebeu e o dinheiro entra no caixa sem
     * ninguem ter contado nota nenhuma.
     */
    expect(Object.keys(claim.data)).not.toContain('settledAt');
  });

  it('carimba a chegada quando ele nao tocou "Cheguei", e preserva quando tocou', async () => {
    // Sem "Cheguei": quem diz "entreguei" estava na porta. O carimbo precisa
    // nascer AGORA, e nao na baixa: o varredor do parceiro so reporta o que
    // foi carimbado nos ultimos 15 minutos.
    const sem = cenarioToque({});
    await sem.service.reportDelivered(sem.run, DELIVERY_ID, PORTA);
    expect(sem.escritas[0].data).toMatchObject({ arrivedAt: PORTA });

    // Com "Cheguei" as 02h49: o TEMPO DE PORTA (chegou -> entregou) e a unica
    // medida que separa "a rua esta lenta" de "o predio nao atende".
    const chegou = new Date('2026-09-19T02:49:00.000Z');
    const com = cenarioToque({
      linha: {
        status: DeliveryStatus.DISPATCHED,
        arrivedAt: chegou,
        courierReportedDeliveredAt: null,
        returnRouteDurationSec: null,
      },
    });
    await com.service.reportDelivered(com.run, DELIVERY_ID, PORTA);
    expect(com.escritas[0].data).toMatchObject({
      arrivedAt: chegou,
      deliveredAt: PORTA,
    });
  });

  it('o empate com a baixa nao engole o relato — mas nao reescreve a hora', async () => {
    // O operador baixou no mesmo instante: o CAS principal, que exige
    // DISPATCHED, afeta zero linhas.
    const { service, run, escritas } = cenarioToque({ claim: 0 });
    await service.reportDelivered(run, DELIVERY_ID, PORTA);

    const auditoria = escritas[1];
    expect(auditoria.where).toMatchObject({
      status: 'DELIVERED',
      settledAt: { not: null },
      courierReportedDeliveredAt: null,
    });
    // So o bilhete. A hora de entrega ja foi decidida pela baixa, e reescreve-la
    // criaria uma entrega com hora de porta DEPOIS da hora do dinheiro.
    expect(auditoria.data).toEqual({ courierReportedDeliveredAt: PORTA });
  });
});

// ===========================================================================
// A BAIXA — o relogio da porta sobrevive a ela
// ===========================================================================

function cenarioBaixa(deliveredAt: Date | null) {
  const escritas: EscritaPrisma[] = [];
  const tx: AnyRecord = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: DELIVERY_ID }]),
    deliveryOrder: {
      findFirstOrThrow: jest
        .fn()
        .mockResolvedValue({ arrivedAt: null, deliveredAt }),
      findFirst: jest
        .fn()
        .mockResolvedValue({ status: 'DISPATCHED', settledAt: null }),
      updateMany: jest.fn((args: EscritaPrisma) => {
        escritas.push(args);
        return Promise.resolve({ count: 1 });
      }),
      update: jest.fn().mockResolvedValue({
        id: DELIVERY_ID,
        paymentStatus: 'PREPAID',
        amountReceivedCents: 0,
        changeCents: 0,
        courierId: COURIER_ID,
        returnedAt: null,
      }),
    },
  };
  const prisma: AnyRecord = {
    deliveryOrder: {
      findFirst: jest.fn().mockResolvedValue({
        id: DELIVERY_ID,
        order: { origin: 'IFOOD', bill: null, channelLink: { prepaid: true } },
      }),
    },
    $transaction: jest.fn((run: (client: AnyRecord) => Promise<unknown>) =>
      run(tx),
    ),
  };
  const service = new DeliveryService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { create: jest.fn().mockResolvedValue(undefined) } as never,
    { emitToBranch: jest.fn() } as never,
    {} as never,
  );
  return { service, escritas };
}

describe('a baixa carimba o dinheiro sem apagar a porta', () => {
  /*
   * A BAIXA LE O RELOGIO DELA SOZINHA (`new Date()` dentro do metodo), entao
   * a prova aqui e RELACIONAL e nao de valor: o que importa nao e QUE horas
   * ela carimbou, e que ela nao carimbou por cima da hora da porta.
   */
  const ATOR = { sub: 'gerente-1', tenantId: TENANT, branchId: BRANCH };

  it('quando o motoboy ja tocou, a hora de entrega DELE fica', async () => {
    const { service, escritas } = cenarioBaixa(PORTA);
    await service.completeDelivery(
      TENANT,
      BRANCH,
      DELIVERY_ID,
      {},
      ATOR as never,
    );
    const data = escritas[0].data;
    expect(data).toMatchObject({ status: 'DELIVERED', deliveredAt: PORTA });
    // A chegada segue a mesma regra: ela nunca cai depois da entrega.
    expect(data.arrivedAt).toEqual(PORTA);
    /*
     * Sem esta asserção o tempo medio de entrega voltaria a medir "quando o
     * operador lembrou de fechar": a entrega das 23h55 conferida as 00h10
     * apareceria mais lenta do que foi, e a pontualidade reprovaria um
     * motoboy que chegou no prazo.
     */
    expect(data.settledAt).not.toEqual(PORTA);
    expect(data.settledAt).toBeInstanceOf(Date);
  });

  it('sem toque nenhum, nada mudou: os tres carimbos nascem juntos', async () => {
    const { service, escritas } = cenarioBaixa(null);
    await service.completeDelivery(
      TENANT,
      BRANCH,
      DELIVERY_ID,
      {},
      ATOR as never,
    );
    const data = escritas[0].data;
    expect(data.settledAt).toBeInstanceOf(Date);
    expect(data.deliveredAt).toEqual(data.settledAt);
    expect(data.arrivedAt).toEqual(data.settledAt);
  });
});

// ===========================================================================
// A CONCILIACAO — a diferenca fantasma da virada de dia
// ===========================================================================

function cenarioAcerto(options: {
  deliveredAt: Date | null;
  settledAt: Date | null;
  /** Um recebimento registrado no periodo consultado. */
  recebido: number | null;
}) {
  const prisma: AnyRecord = {
    branch: {
      findFirst: jest.fn().mockResolvedValue({
        name: 'Filial',
        latitude: null,
        longitude: null,
        addressLabel: null,
        deliveryConfig: null,
        timezone: 'America/Sao_Paulo',
        currency: 'BRL',
        locale: 'pt-BR',
      }),
    },
    deliveryIncident: emptyDeliveryIncidentDelegate(),
    deliveryIncidentEntry: emptyDeliveryIncidentEntryDelegate(),
    courier: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: COURIER_ID,
          name: 'Ana',
          vehicle: 'MOTO',
          plate: null,
          isActive: true,
          status: 'BUSY',
          phone: null,
          document: null,
          notes: null,
          payModel: CourierPayModel.FIXED_PER_DELIVERY,
          payFixedCents: 700,
          payPerKmCents: null,
          payPercentBps: null,
          payZoneCents: [],
        },
      ]),
    },
    deliveryOrder: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: DELIVERY_ID,
          code: DELIVERY_ID,
          courierId: COURIER_ID,
          status: 'DELIVERED',
          totalCents: 5_000,
          deliveryFeeCents: 900,
          distanceMeters: 3_000,
          plannedLegMeters: 3_000,
          assignedAt: options.deliveredAt,
          dispatchedAt: options.deliveredAt,
          deliveredAt: options.deliveredAt,
          arrivedAt: options.deliveredAt,
          settledAt: options.settledAt,
          returnedAt: null,
          courierReportedDeliveredAt: options.deliveredAt,
          courierReportedReturnAt: null,
          returnDueAt: null,
          etaMinutes: 20,
          promisedDeadlineAt: null,
          returnDistanceMeters: 0,
          totalTravelMeters: 3_000,
          paymentStatus: options.settledAt ? 'PAID_AT_DOOR' : 'PENDING',
          paymentMethod: 'CASH',
          amountReceivedCents: options.settledAt ? 5_000 : null,
          changeCents: 0,
        },
      ]),
    },
    externalPaymentRecord: {
      findMany: jest.fn().mockResolvedValue(
        options.recebido === null
          ? []
          : [
              {
                id: 'pay-1',
                amountCents: options.recebido,
                tenderedCents: options.recebido,
                changeCents: 0,
                method: 'CASH',
                createdAt: options.settledAt ?? GAVETA,
                cashRegisterId: null,
                bill: {
                  order: {
                    delivery: { id: DELIVERY_ID, courierId: COURIER_ID },
                  },
                },
              },
            ],
      ),
    },
    courierRunToken: { findMany: jest.fn().mockResolvedValue([]) },
  };
  return new DeliveryService(
    prisma as never,
    { hasLiveTraffic: false, publicMapboxToken: null } as never,
    {} as never,
    {} as never,
    {} as never,
    { create: jest.fn().mockResolvedValue(undefined) } as never,
    { emitToBranch: jest.fn() } as never,
    {} as never,
  );
}

describe('a virada de dia nao inventa uma diferenca', () => {
  it('bruto e recebimento leem o MESMO relogio: a gaveta', async () => {
    // Entregue as 23h55 de ontem, conferida as 00h10 de hoje, com o
    // recebimento registrado na conferencia. Nada esta errado: o dinheiro
    // entrou inteiro, so atravessou a meia-noite.
    const service = cenarioAcerto({
      deliveredAt: PORTA,
      settledAt: GAVETA,
      recebido: 5_000,
    });
    const resumo = await service.courierSummary(TENANT, BRANCH, {}, GAVETA);
    const linha = resumo.rows[0];

    expect(linha.grossCents).toBe(5_000);
    expect(linha.receivedCents).toBe(5_000);
    /*
     * O NUMERO QUE ACUSA ALGUEM. Se o bruto viesse do relogio da porta e o
     * recebimento do relogio da gaveta, esta conta daria R$ 50,00 de
     * diferenca toda noite em que uma entrega atravessasse a meia-noite — e
     * o painel gritaria "Ha R$ 50,00 entre vendas entregues e recebimentos"
     * sobre um motoboy que nao deve nada.
     */
    expect(linha.reconciliationDifferenceCents).toBe(0);
  });

  it('o que esta na rua tem contagem E valor, e nao vira diferenca', async () => {
    // O motoboy tocou "Entreguei" e ainda nao voltou: dinheiro na rua.
    // A entrega e de HOJE (00h05 em Sao Paulo), dentro da mesma janela que a
    // consulta abre — o recorte de dia nao e o assunto deste caso.
    const service = cenarioAcerto({
      deliveredAt: PORTA_HOJE,
      settledAt: null,
      recebido: null,
    });
    const resumo = await service.courierSummary(TENANT, BRANCH, {}, GAVETA);
    const linha = resumo.rows[0];

    // Ele entregou: conta pelo relogio da porta.
    expect(linha.delivered).toBe(1);
    // A loja nao recebeu: nao conta como bruto, e nao acusa ninguem.
    expect(linha.grossCents).toBe(0);
    expect(linha.reconciliationDifferenceCents).toBe(0);
    // E o que sobra entre os dois tem nome e VALOR, para a tela nao precisar
    // de aritmetica de cabeca.
    expect(linha.awaitingSettlement).toBe(1);
    expect(linha.awaitingSettlementCents).toBe(5_000);
  });
});

// ===========================================================================
// A SAIDA — o toque por engano ainda tem desfecho
// ===========================================================================

function cenarioTirarEntregador(delivery: {
  status: DeliveryStatus;
  settledAt: Date | null;
}) {
  const escritas: EscritaPrisma[] = [];
  const tx: AnyRecord = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: DELIVERY_ID }]),
    deliveryOrder: {
      // V3 (R1): TODA retirada trava a linha e a rele antes de decidir; e a
      // releitura, e nao a leitura de fora, que escolhe entre soltar e
      // reverter o que o fato concluiu. Sem pedido aqui, o nucleo nao tem o
      // que reverter.
      findFirst: jest.fn().mockResolvedValue({
        status: delivery.status,
        settledAt: delivery.settledAt,
        deliveredAt: PORTA,
        orderId: null,
        courierId: COURIER_ID,
        order: null,
      }),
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
    deliveryOrder: {
      findFirst: jest.fn().mockResolvedValue({
        id: DELIVERY_ID,
        tenantId: TENANT,
        branchId: BRANCH,
        courierId: COURIER_ID,
        ...delivery,
      }),
      // A FILA DO ENTREGADOR, vazia: tirada esta entrega ele nao tem mais
      // nada. `unassign` re-otimiza o entregador afetado depois do commit
      // (19/09/2026) — com as pernas encadeadas, uma parada retirada do meio
      // deixa `routeSeq` com um vao, e vao vira buraco na cadeia.
      findMany: jest.fn().mockResolvedValue([]),
    },
    branch: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ latitude: -23.55, longitude: -46.63 }),
    },
    $transaction: jest.fn((run: (client: AnyRecord) => Promise<unknown>) =>
      run(tx),
    ),
  };
  const service = new DeliveryService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { create: jest.fn().mockResolvedValue(undefined) } as never,
    { emitToBranch: jest.fn() } as never,
    {} as never,
  );
  return { service, escritas };
}

describe('o toque por engano continua tendo saida', () => {
  it('a entrega marcada e sem acerto volta para a fila, e o relogio da porta sai com ela', async () => {
    const { service, escritas } = cenarioTirarEntregador({
      status: DeliveryStatus.DELIVERED,
      settledAt: null,
    });
    await service.unassign(TENANT, BRANCH, DELIVERY_ID, 'gerente-1');

    // O CAS E O ESTADO DECIDIDO SOB A TRAVA (27/09/2026): a entrega marcada e
    // sem acerto, amarrada a hora da porta do fato que foi desfeito — e
    // `settledAt: null` continua sendo o que impede a entrega baixada de
    // voltar para a fila. `toEqual` sobre o WHERE inteiro.
    expect(escritas[0].where).toEqual({
      id: DELIVERY_ID,
      tenantId: TENANT,
      branchId: BRANCH,
      status: 'DELIVERED',
      settledAt: null,
      deliveredAt: PORTA,
    });
    expect(escritas[0].data).toMatchObject({
      status: 'PENDING',
      courierId: null,
      courierReportedDeliveredAt: null,
      // SEM ESTA LINHA a entrega voltaria para a fila carregando uma hora de
      // entrega, e o acerto do entregador — que conta e PAGA por
      // `deliveredAt` — contaria e pagaria uma entrega que ninguem fez.
      deliveredAt: null,
    });
  });

  it('a entrega ja baixada NAO volta: dinheiro que entrou nao sai por troca de entregador', async () => {
    const { service } = cenarioTirarEntregador({
      status: DeliveryStatus.DELIVERED,
      settledAt: GAVETA,
    });
    await expect(
      service.unassign(TENANT, BRANCH, DELIVERY_ID, 'gerente-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
