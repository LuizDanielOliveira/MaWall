import { CourierPayModel } from '@prisma/client';
import { DeliveryService } from './delivery.service';

/**
 * QUANTO PAGAR — A PERGUNTA QUE O RELATORIO NAO RESPONDIA.
 *
 * O dono cadastrou um entregador, despachou entregas e foi ver quanto pagar. O
 * painel mostrou "A PAGAR R$ 0,00 - 2 entregas sem valor". O servidor NUNCA
 * disse zero: sem modelo de pagamento, o calculo por entrega devolve uma recusa
 * com motivo. Quem inventou o zero foi a tela, lendo um campo de centavos que o
 * total do turno oferecia mesmo quando nada tinha sido calculado.
 *
 * ESTE ARQUIVO E TESTE DE FIACAO, e nao de formula. A formula ja tem prova em
 * `courier-pay.spec.ts`, e uma funcao pura testada nao prova que alguem a
 * chamou: e exatamente assim que uma peca escrita por uma frente e consumida
 * por outra nasce desligada. Aqui o servico REAL e chamado, e cada assercao
 * falha se o chamador deixar de chamar ou chamar errado.
 */

type AnyRecord = Record<string, any>;

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const AGORA = new Date('2026-09-18T18:00:00.000Z');
const ENTREGUE_EM = new Date('2026-09-18T17:00:00.000Z');
const DESPACHADO_EM = new Date('2026-09-18T16:30:00.000Z');
/** Prazo folgado de proposito: atraso tem ramo proprio na escada da Sinapse. */
const PRAZO = new Date('2026-09-18T17:30:00.000Z');

const COM_REGUA = 'courier-com-regua';
const SEM_REGUA = 'courier-sem-regua';

const entregador = (id: string, patch: AnyRecord = {}): AnyRecord => ({
  id,
  name: id,
  vehicle: 'MOTO',
  plate: null,
  isActive: true,
  status: 'AVAILABLE',
  phone: null,
  document: null,
  notes: null,
  payModel: CourierPayModel.UNSET,
  payFixedCents: null,
  payPerKmCents: null,
  payPercentBps: null,
  payZoneCents: [],
  ...patch,
});

/** Entrega CONCLUIDA e com retorno confirmado: nada mais pendente nela. */
const entrega = (id: string, courierId: string): AnyRecord => ({
  id,
  code: id,
  courierId,
  status: 'DELIVERED',
  totalCents: 5000,
  deliveryFeeCents: 900,
  distanceMeters: 3000,
  plannedLegMeters: 3000,
  assignedAt: DESPACHADO_EM,
  dispatchedAt: DESPACHADO_EM,
  deliveredAt: ENTREGUE_EM,
  arrivedAt: ENTREGUE_EM,
  settledAt: ENTREGUE_EM,
  returnedAt: ENTREGUE_EM,
  courierReportedDeliveredAt: ENTREGUE_EM,
  courierReportedReturnAt: ENTREGUE_EM,
  returnDueAt: null,
  etaMinutes: 20,
  promisedDeadlineAt: PRAZO,
  returnDistanceMeters: 3000,
  totalTravelMeters: 6000,
  paymentStatus: 'PAID',
  paymentMethod: 'CASH',
  amountReceivedCents: 5000,
  changeCents: 0,
});

/** Recebimento que casa com a venda: sem ele a Sinapse cai no ramo do caixa. */
const recebimento = (deliveryId: string, courierId: string): AnyRecord => ({
  id: `pay-${deliveryId}`,
  amountCents: 5000,
  tenderedCents: 5000,
  changeCents: 0,
  method: 'CASH',
  createdAt: ENTREGUE_EM,
  cashRegisterId: null,
  bill: { order: { delivery: { id: deliveryId, courierId } } },
});

function buildService(prisma: AnyRecord) {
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

/**
 * Metade das entregas com regua, metade sem — o caso PARCIAL, que e o que mais
 * engana: um numero que parece fechado cobrindo o que ninguem sabe pagar.
 */
function prismaDoPeriodo() {
  const couriers = [
    entregador(COM_REGUA, {
      payModel: CourierPayModel.FIXED_PER_DELIVERY,
      payFixedCents: 700,
    }),
    entregador(SEM_REGUA),
  ];
  const deliveries = [
    entrega('d1', COM_REGUA),
    entrega('d2', COM_REGUA),
    entrega('d3', SEM_REGUA),
    entrega('d4', SEM_REGUA),
  ];
  return {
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
    courier: { findMany: jest.fn().mockResolvedValue(couriers) },
    deliveryOrder: { findMany: jest.fn().mockResolvedValue(deliveries) },
    externalPaymentRecord: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          deliveries.map((d) => recebimento(d.id, d.courierId)),
        ),
    },
    courierRunToken: { findMany: jest.fn().mockResolvedValue([]) },
  } as AnyRecord;
}

describe('o acerto do periodo carrega o pagamento', () => {
  it('os totais tem pagamento, somando as MESMAS linhas dos entregadores', async () => {
    const service = buildService(prismaDoPeriodo());

    const resumo = await service.courierSummary(TENANT, BRANCH, {}, AGORA);

    /*
     * A FIACAO. Se `courierSummary` parar de somar as linhas de pagamento no
     * bloco de totais, esta linha morre — e era assim que o objeto vivia:
     * venda, caixa e km somados, e nenhum numero sobre quanto pagar.
     */
    expect(resumo.totals.pay).toMatchObject({
      estado: 'parcial',
      centsCalculados: 1400,
      calculadas: 2,
      pendentes: 2,
    });
    // E as mesmas linhas das duas pontas: o total do periodo nao pode discordar
    // da soma dos entregadores sobre o mesmo dia.
    expect(resumo.totals.pay.calculadas).toBe(
      resumo.rows.reduce((soma, row) => soma + row.pay.calculadas, 0),
    );
    expect(resumo.totals.pay.pendentes).toBe(
      resumo.rows.reduce((soma, row) => soma + row.pay.pendentes, 0),
    );
  });

  it('total parcial NAO se chama cents — nao ha total do periodo a mostrar', () => {
    return buildService(prismaDoPeriodo())
      .courierSummary(TENANT, BRANCH, {}, AGORA)
      .then((resumo) => {
        expect(resumo.totals.pay).not.toHaveProperty('cents');
        expect(resumo.totals.pay.motivos[0]).toMatchObject({
          codigo: 'PAY_MODEL_UNSET',
        });
      });
  });

  it('sem pendencia alguma, o periodo fecha e SO entao existe cents', async () => {
    const prisma = prismaDoPeriodo();
    prisma.courier.findMany = jest.fn().mockResolvedValue([
      entregador(COM_REGUA, {
        payModel: CourierPayModel.FIXED_PER_DELIVERY,
        payFixedCents: 700,
      }),
    ]);
    prisma.deliveryOrder.findMany = jest
      .fn()
      .mockResolvedValue([entrega('d1', COM_REGUA), entrega('d2', COM_REGUA)]);
    prisma.externalPaymentRecord.findMany = jest
      .fn()
      .mockResolvedValue([
        recebimento('d1', COM_REGUA),
        recebimento('d2', COM_REGUA),
      ]);

    const resumo = await buildService(prisma).courierSummary(
      TENANT,
      BRANCH,
      {},
      AGORA,
    );

    expect(resumo.totals.pay).toMatchObject({
      estado: 'completo',
      cents: 1400,
      pendentes: 0,
    });
  });
});

describe('a Sinapse nao diz que esta tudo certo com entrega sem valor', () => {
  it('quadro sem atraso e sem diferenca de caixa vira ATENCAO, nao verde', async () => {
    const resumo = await buildService(prismaDoPeriodo()).courierSummary(
      TENANT,
      BRANCH,
      {},
      AGORA,
    );

    // O ramo saudavel era o destino deste quadro: caixa batendo, retorno
    // confirmado, zero atraso — e duas entregas sem saber quanto pagar.
    expect(resumo.insight.status).not.toBe('HEALTHY');
    expect(resumo.insight).toMatchObject({
      status: 'ATTENTION',
      code: 'PAY_PENDING',
      data: { pendingDeliveries: 2, couriers: 1 },
    });
  });

  it('resolvida a pendencia, o verde volta — o degrau novo nao e permanente', async () => {
    const prisma = prismaDoPeriodo();
    prisma.courier.findMany = jest.fn().mockResolvedValue([
      entregador(COM_REGUA, {
        payModel: CourierPayModel.FIXED_PER_DELIVERY,
        payFixedCents: 700,
      }),
    ]);
    prisma.deliveryOrder.findMany = jest
      .fn()
      .mockResolvedValue([entrega('d1', COM_REGUA)]);
    prisma.externalPaymentRecord.findMany = jest
      .fn()
      .mockResolvedValue([recebimento('d1', COM_REGUA)]);

    const resumo = await buildService(prisma).courierSummary(
      TENANT,
      BRANCH,
      {},
      AGORA,
    );

    expect(resumo.insight).toMatchObject({
      status: 'HEALTHY',
      code: 'ON_TIME',
    });
  });

  it('a frase sai de CODIGO mais numeros, nao de texto pronto do servidor', async () => {
    const resumo = await buildService(prismaDoPeriodo()).courierSummary(
      TENANT,
      BRANCH,
      {},
      AGORA,
    );

    // Sem `code` e `data` a tela so pode imprimir a frase que o servidor
    // montou — e frase montada no servidor nao entra em catalogo nenhum.
    expect(typeof resumo.insight.code).toBe('string');
    expect(Object.values(resumo.insight.data).every((v) => v !== undefined))
      .toBe(true);
  });
});

describe('a lista de despacho enxerga quem esta sem regua', () => {
  it('expoe o booleano, e nao a configuracao de dinheiro', async () => {
    const prisma = prismaDoPeriodo();
    prisma.deliveryOrder.findMany = jest.fn().mockResolvedValue([]);

    const vista = await buildService(prisma).overview(TENANT, BRANCH, AGORA);

    const comRegua = vista.couriers.find((c) => c.id === COM_REGUA);
    const semRegua = vista.couriers.find((c) => c.id === SEM_REGUA);
    expect(comRegua?.payConfigured).toBe(true);
    expect(semRegua?.payConfigured).toBe(false);
    // O valor por entrega, o percentual e as faixas continuam fora daqui.
    expect(comRegua).not.toHaveProperty('payFixedCents');
    expect(comRegua).not.toHaveProperty('payModel');
  });
});
