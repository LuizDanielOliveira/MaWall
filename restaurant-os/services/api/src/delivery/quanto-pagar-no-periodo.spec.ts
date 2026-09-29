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
 * chamou: e assim que uma peca escrita por uma frente e consumida por outra
 * nasce desligada. Aqui o servico REAL e chamado, e cada assercao falha se o
 * chamador deixar de chamar ou chamar errado.
 */

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const AGORA = new Date('2026-09-18T18:00:00.000Z');
const ENTREGUE_EM = new Date('2026-09-18T17:00:00.000Z');
const DESPACHADO_EM = new Date('2026-09-18T16:30:00.000Z');
/** Prazo folgado de proposito: atraso tem ramo proprio na escada da Sinapse. */
const PRAZO = new Date('2026-09-18T17:30:00.000Z');

const COM_REGUA = 'courier-com-regua';
const SEM_REGUA = 'courier-sem-regua';

type Entregador = {
  id: string;
  name: string;
  vehicle: string;
  plate: string | null;
  isActive: boolean;
  status: string;
  phone: string | null;
  document: string | null;
  notes: string | null;
  payModel: CourierPayModel;
  payFixedCents: number | null;
  payPerKmCents: number | null;
  payPercentBps: number | null;
  payZoneCents: number[];
};

const entregador = (
  id: string,
  patch: Partial<Entregador> = {},
): Entregador => ({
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

const COM_REGUA_FIXA = entregador(COM_REGUA, {
  payModel: CourierPayModel.FIXED_PER_DELIVERY,
  payFixedCents: 700,
});

/** Entrega CONCLUIDA e com retorno confirmado: nada mais pendente nela. */
const entrega = (id: string, courierId: string) => ({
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

/**
 * A entrega como o banco a devolve: acertada e com a volta (o padrao acima),
 * ou — desde o 6.7 — feita na porta e ainda sem acerto nem volta.
 */
type Entrega = Omit<
  ReturnType<typeof entrega>,
  'settledAt' | 'returnedAt' | 'courierReportedReturnAt'
> & {
  settledAt: Date | null;
  returnedAt: Date | null;
  courierReportedReturnAt: Date | null;
};

/** Recebimento que casa com a venda: sem ele a Sinapse cai no ramo do caixa. */
const recebimento = (deliveryId: string, courierId: string) => ({
  id: `pay-${deliveryId}`,
  amountCents: 5000,
  tenderedCents: 5000,
  changeCents: 0,
  method: 'CASH',
  createdAt: ENTREGUE_EM,
  cashRegisterId: null,
  bill: { order: { delivery: { id: deliveryId, courierId } } },
});

type PrismaFalso = {
  branch: { findFirst: jest.Mock };
  courier: { findMany: jest.Mock };
  deliveryOrder: { findMany: jest.Mock };
  externalPaymentRecord: { findMany: jest.Mock };
  courierRunToken: { findMany: jest.Mock };
  deliveryRun: { findMany: jest.Mock };
  deliveryIncident: { count: jest.Mock; findMany: jest.Mock };
  $transaction: jest.Mock;
};

function buildService(prisma: PrismaFalso) {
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

function prismaFalso(
  couriers: readonly Entregador[],
  deliveries: readonly Entrega[],
): PrismaFalso {
  const prisma: PrismaFalso = {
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
    courier: { findMany: jest.fn().mockResolvedValue([...couriers]) },
    deliveryOrder: { findMany: jest.fn().mockResolvedValue([...deliveries]) },
    externalPaymentRecord: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          deliveries.map((linha) => recebimento(linha.id, linha.courierId)),
        ),
    },
    courierRunToken: { findMany: jest.fn().mockResolvedValue([]) },
    // O overview le entregas e corridas no MESMO retrato (Entregas V3, 5.1):
    // uma transacao de leitura, sem corrida nenhuma nesta filial.
    deliveryRun: { findMany: jest.fn().mockResolvedValue([]) },
    // As ocorrencias ativas (Entregas V3 4.8): nenhuma nesta filial.
    deliveryIncident: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
    },
    $transaction: jest.fn(
      (read: (tx: PrismaFalso) => Promise<unknown>): Promise<unknown> =>
        read(prisma),
    ),
  };
  return prisma;
}

/**
 * Metade das entregas com regua, metade sem — o caso PARCIAL, que e o que mais
 * engana: um numero que parece fechado cobrindo o que ninguem sabe pagar.
 */
const periodoParcial = (): PrismaFalso =>
  prismaFalso(
    [COM_REGUA_FIXA, entregador(SEM_REGUA)],
    [
      entrega('d1', COM_REGUA),
      entrega('d2', COM_REGUA),
      entrega('d3', SEM_REGUA),
      entrega('d4', SEM_REGUA),
    ],
  );

/** Todo mundo com regua: o unico caso em que o periodo fecha de verdade. */
const periodoFechado = (quantas: number): PrismaFalso =>
  prismaFalso(
    [COM_REGUA_FIXA],
    Array.from({ length: quantas }, (_, i) => entrega(`d${i + 1}`, COM_REGUA)),
  );

describe('o acerto do periodo carrega o pagamento', () => {
  it('os totais tem pagamento, somando as MESMAS linhas dos entregadores', async () => {
    const service = buildService(periodoParcial());

    const resumo = await service.courierSummary(TENANT, BRANCH, {}, AGORA);

    /*
     * A FIACAO. Se `courierSummary` parar de somar as linhas de pagamento no
     * bloco de totais, esta assercao morre — e era assim que o objeto vivia:
     * venda, caixa e km somados, e nenhum numero sobre quanto pagar.
     */
    expect(resumo.totals.pay).toMatchObject({
      estado: 'parcial',
      centsCalculados: 1400,
      calculadas: 2,
      pendentes: 2,
    });
    // As MESMAS linhas nas duas pontas: o total do periodo nao pode discordar
    // da soma dos entregadores sobre o mesmo dia.
    expect(resumo.totals.pay.calculadas).toBe(
      resumo.rows.reduce((soma, row) => soma + row.pay.calculadas, 0),
    );
    expect(resumo.totals.pay.pendentes).toBe(
      resumo.rows.reduce((soma, row) => soma + row.pay.pendentes, 0),
    );
  });

  it('total parcial NAO se chama cents — nao ha total do periodo a mostrar', async () => {
    const resumo = await buildService(periodoParcial()).courierSummary(
      TENANT,
      BRANCH,
      {},
      AGORA,
    );

    expect(resumo.totals.pay).not.toHaveProperty('cents');
    // O motivo chega como codigo, e nao como frase pronta em portugues.
    expect(resumo.totals.pay.motivos[0]).toMatchObject({
      codigo: 'PAY_MODEL_UNSET',
    });
  });

  it('sem pendencia alguma, o periodo fecha e SO entao existe cents', async () => {
    const resumo = await buildService(periodoFechado(2)).courierSummary(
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

/*
 * O PAGAMENTO SEGUE A PORTA, NAO A GAVETA (Entregas V3 6.7, V3-FIN07).
 *
 * POR QUE ESTE CASO ENTROU AGORA. Toda entrega deste arquivo nascia acertada
 * e com a volta (`settledAt` e `returnedAt` preenchidos), entao nada aqui
 * distinguia "paga pela entrega" de "paga pelo acerto". Enquanto o portal
 * tinha coorte propria (so o acertado), a diferenca nao aparecia em teste
 * nenhum — e era justamente ela que fazia a Central e o portal discordarem
 * sobre o mesmo turno. Desde o 6.7 o portal usa a MESMA coorte desta tela, a
 * entrega fisica (`courier-link.integration.spec.ts`, caso V3-FIN07); este
 * caso prende o lado da Central: a entrega feita, ainda sem acerto e sem
 * volta, entra no pagamento com o mesmo valor — e continua na fila do acerto,
 * que e outra pergunta.
 */
describe('o pagamento segue a porta, nao a gaveta (6.7, FIN07)', () => {
  it('entrega feita e sem acerto entra no pagamento do periodo, e continua aguardando acerto', async () => {
    const naRua: Entrega = {
      ...entrega('d1', COM_REGUA),
      settledAt: null,
      returnedAt: null,
      courierReportedReturnAt: null,
      paymentStatus: 'PENDING',
    };
    const prisma = prismaFalso(
      [COM_REGUA_FIXA],
      [naRua, entrega('d2', COM_REGUA)],
    );
    // O dinheiro da primeira ainda nao entrou na gaveta: nenhum recebimento.
    prisma.externalPaymentRecord.findMany.mockResolvedValue([
      recebimento('d2', COM_REGUA),
    ]);

    const resumo = await buildService(prisma).courierSummary(
      TENANT,
      BRANCH,
      {},
      AGORA,
    );

    const linha = resumo.rows.find((row) => row.courier.id === COM_REGUA);
    expect(linha?.delivered).toBe(2);
    expect(linha?.pay).toMatchObject({
      estado: 'completo',
      cents: 1400,
      calculadas: 2,
      pendentes: 0,
    });
    expect(linha?.awaitingSettlement).toBe(1);
    // Nenhum campo do pagamento diz "pago": nao ha livro de repasse.
    expect(JSON.stringify(linha?.pay)).not.toMatch(/\bpago\b|PAID/i);
  });
});

describe('a Sinapse nao diz que esta tudo certo com entrega sem valor', () => {
  it('quadro sem atraso e sem diferenca de caixa vira ATENCAO, nao verde', async () => {
    const resumo = await buildService(periodoParcial()).courierSummary(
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
    const resumo = await buildService(periodoFechado(1)).courierSummary(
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
    const resumo = await buildService(periodoParcial()).courierSummary(
      TENANT,
      BRANCH,
      {},
      AGORA,
    );

    // Sem `code` e `data` a tela so pode imprimir a frase que o servidor
    // montou — e frase montada no servidor nao entra em catalogo nenhum.
    expect(typeof resumo.insight.code).toBe('string');
    expect(Object.values(resumo.insight.data)).not.toContain(undefined);
  });
});

describe('a lista de despacho enxerga quem esta sem regua', () => {
  it('expoe o booleano, e nao a configuracao de dinheiro', async () => {
    const prisma = prismaFalso([COM_REGUA_FIXA, entregador(SEM_REGUA)], []);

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
