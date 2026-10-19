import { ConflictException } from '@nestjs/common';
import {
  OrderChannel,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import type { DirectOrderService } from '../orders/direct-order.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { PublicOrderInboxService } from './public-order-inbox.service';

/**
 * A1 — ENTREGA SEM COORDENADA NASCE SEM CORRIDA, E AGORA ISSO SE SABE.
 *
 * O que ja estava certo e continua: ticket de entrega sem latitude/longitude
 * NAO materializa `DeliveryOrder`. Fabricar coordenada mandaria o entregador
 * para o meio do Atlantico, e a escolha de nao fabricar e a correta.
 *
 * O que estava errado era o SILENCIO. A resposta do aceite era identica nos
 * dois casos, entao a comida ia para a cozinha, a conta ia para o caixa, e a
 * Central de Rotas nao recebia nada — sem uma linha em lugar nenhum dizendo
 * isso. Quem descobria era o cliente ligando para perguntar da comida.
 *
 * Estes testes fixam as duas metades da correcao no ponto onde ela acontece:
 * a decisao sai na resposta, e ela e verdadeira nos dois sentidos (o espelho
 * com coordenada cria UMA corrida, e nao zero nem duas).
 */

type TicketRow = {
  id: string;
  tenantId: string;
  branchId: string;
  status: PublicOrderTicketStatus;
  expiresAt: Date;
  scheduledFor: Date | null;
  channel: OrderChannel;
  customerName: string;
  customerPhone: string;
  customerNote: string | null;
  itemsSnapshot: unknown;
  totalCents: number;
  addressLabel: string | null;
  addressDistrict: string | null;
  latitude: number | null;
  longitude: number | null;
  distanceMeters: number | null;
  deliveryFeeCents: number;
  paymentIntent: PublicOrderPaymentIntent;
  cashTenderedCents: number | null;
  cashChangeCents: number | null;
  orderId?: string | null;
};

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const PRODUCT = 'produto-1';

const USER = {
  sub: 'operador-1',
  tenantId: TENANT,
  branchId: BRANCH,
} as unknown as JwtPayload;

function ticketDeEntrega(overrides: Partial<TicketRow> = {}): TicketRow {
  return {
    id: 'ticket-1',
    tenantId: TENANT,
    branchId: BRANCH,
    status: PublicOrderTicketStatus.PENDING_REVIEW,
    expiresAt: new Date(Date.now() + 3_600_000),
    scheduledFor: null,
    channel: OrderChannel.DELIVERY,
    customerName: 'Cliente',
    customerPhone: '11999990000',
    customerNote: null,
    itemsSnapshot: [
      {
        productId: PRODUCT,
        name: 'Prato',
        quantity: 1,
        unitPriceCents: 2500,
        note: null,
      },
    ],
    totalCents: overrides.channel === OrderChannel.TAKEAWAY ? 2500 : 3200,
    addressLabel: 'Rua A, 100',
    addressDistrict: 'Centro',
    latitude: null,
    longitude: null,
    distanceMeters: 4200,
    deliveryFeeCents: overrides.channel === OrderChannel.TAKEAWAY ? 0 : 700,
    paymentIntent: PublicOrderPaymentIntent.CARD_ON_DELIVERY,
    cashTenderedCents: null,
    cashChangeCents: null,
    orderId: null,
    ...overrides,
  };
}

/** Caixas abertos na filial; o turno vem do parametro do `harness`. */
let caixasAbertos = 0;

function harness(
  row: TicketRow,
  turnosAbertos = 1,
  nodeEnv: 'test' | 'production' = 'test',
  releaseOverrides: Record<string, string> = {},
  paidOnlineChargeCount = 0,
  migratedOnlineChargeCount = paidOnlineChargeCount,
  refundIntentCount = 0,
  /**
   * As cobrancas online que o SELECT ... FOR UPDATE do aceite devolve, quando
   * o caso precisa de um estado que nao e PAID (disputa, chargeback).
   */
  onlineChargeRows?: Array<{ id: string; status: string }>,
) {
  const store = { row };
  const entregas: Array<Record<string, unknown>> = [];
  const eventos: Array<Record<string, unknown>> = [];
  /** O texto de cada consulta crua, para afirmar O QUE o aceite tranca. */
  const consultasCruas: string[] = [];

  const paymentChargeUpdateMany = jest
    .fn()
    .mockResolvedValue({ count: migratedOnlineChargeCount });
  const prisma = {
    $queryRaw: (consulta: { strings?: readonly string[] }) => {
      consultasCruas.push((consulta.strings ?? []).join('?'));
      return Promise.resolve(
        onlineChargeRows ??
          (paidOnlineChargeCount > 0
            ? [{ id: 'charge-online-1', status: 'PAID' }]
            : []),
      );
    },
    deferAfterCommitIfActive: () => false,
    publicOrderTicket: {
      findFirst: () => Promise.resolve({ ...store.row }),
      updateMany: ({ data }: { data: Partial<TicketRow> }) => {
        store.row = { ...store.row, ...data };
        return Promise.resolve({ count: 1 });
      },
    },
    product: {
      findMany: () =>
        Promise.resolve([
          { id: PRODUCT, priceCents: 2500, isActive: true, isAvailable: true },
        ]),
    },
    shift: { count: () => Promise.resolve(turnosAbertos) },
    cashRegister: { count: () => Promise.resolve(caixasAbertos) },
    // A ORIGEM DA MEDICAO da promessa congelada (§A3/F5). Sem esta linha o
    // aceite de entrega com coordenada quebraria em `undefined.findFirst`
    // dentro da promessa — e o `isolatedModules` deste `ts-jest` nao acusaria
    // nada em tempo de compilacao.
    branch: {
      findFirst: () =>
        Promise.resolve({ latitude: -23.5613, longitude: -46.6565 }),
    },
    branchSettings: {
      findFirst: () => Promise.resolve({ publicStorePrepMinutesMax: 40 }),
    },
    paymentCharge: {
      count: () => Promise.resolve(paidOnlineChargeCount),
      updateMany: paymentChargeUpdateMany,
    },
    refundIntent: { count: () => Promise.resolve(refundIntentCount) },
    // A JANELA DE RETIRADA vai para o pedido na mesma transacao do aceite
    // (§A3). O falso precisa da porta mesmo nos casos de ENTREGA, que nao a
    // usam: `isolatedModules` nao acusa a ausencia, e o que aparece e um
    // `Cannot read properties of undefined (reading 'updateMany')` apontando
    // para o servico em vez de para este arquivo.
    order: { updateMany: () => Promise.resolve({ count: 1 }) },
    deliveryOrder: {
      create: ({ data }: { data: Record<string, unknown> }) => {
        entregas.push(data);
        return Promise.resolve({ id: `entrega-${entregas.length}` });
      },
    },
  };

  const directOrders = {
    create: jest.fn(
      async (
        _user: JwtPayload,
        input: { extraFeeCents?: number; discountCents?: number },
        extend?: (tx: unknown, created: unknown) => Promise<unknown>,
      ) => {
        await extend?.(prisma, {
          orderId: 'pedido-1',
          code: 'P-001',
          // A MESMA ARITMETICA DO `DirectOrderService`: comida (R$ 25,00 do
          // prato) + taxa que o aceite mandou cobrar - desconto que ele mandou
          // aplicar. Um numero fixo aqui esconderia exatamente o que o aceite
          // confere agora — que a conta fecha no total que o cliente viu,
          // inclusive quando a corrida ainda depende da equipe.
          totalCents:
            2500 + (input.extraFeeCents ?? 0) - (input.discountCents ?? 0),
          billId: null,
          lines: [{ name: 'Prato', quantity: 1 }],
        });
        return { order: { id: 'pedido-1' } };
      },
    ),
  };

  const service = new PublicOrderInboxService(
    prisma as unknown as PrismaService,
    directOrders as unknown as DirectOrderService,
    {
      emitToBranch: (
        _t: string,
        _b: string,
        evento: string,
        corpo: Record<string, unknown>,
      ) => {
        eventos.push({ evento, ...corpo });
      },
    } as unknown as RealtimeService,
    {
      create: () => Promise.resolve(undefined),
      createWithin: () => Promise.resolve(undefined),
    } as unknown as AuditLogService,
    {
      refundSettledCharge: jest.fn(),
      settleMigratedCharges: jest.fn().mockResolvedValue(undefined),
    } as never,
    {
      ticketAccepted: jest.fn(),
      ticketCancelledByCustomer: jest.fn(),
      ticketRejectedByOperator: jest.fn(),
    } as never,
    // O roteirizador da promessa congelada (§A3/F5): 2 km em 12 min, fixo, para
    // o prazo do teste ser verificavel. Sem ele o aceite de ENTREGA — que e
    // exatamente o que este arquivo exercita — chamaria `undefined.route`.
    {
      route: jest.fn().mockResolvedValue({
        geometry: [],
        durationSec: 720,
        distanceMeters: 2_000,
        source: 'mapbox',
        liveTraffic: true,
      }),
    } as never,
    undefined,
    {
      get: (key: string) =>
        ({
          NODE_ENV: nodeEnv,
          PUBLIC_STORE_ENABLED: 'true',
          PUBLIC_STOREFRONT: 'true',
          PUBLIC_PICKUP: 'true',
          DELIVERY_ENABLED: 'true',
          PUBLIC_DELIVERY: 'true',
          PUBLIC_PIX_ONLINE: 'false',
          PUBLIC_VOUCHER_ON_DELIVERY:
            nodeEnv === 'production' ? 'false' : 'true',
          ...releaseOverrides,
        })[key],
    } as never,
  );

  return {
    service,
    store,
    entregas,
    eventos,
    directOrders,
    paymentChargeUpdateMany,
    consultasCruas,
  };
}

describe('A1 — o aceite diz se a corrida nasceu', () => {
  it('capacidade desligada recusa ticket legado antes de materializar comida ou corrida', async () => {
    /*
     * ATE 27/08/2026 bastava `production` para a recusa: a parede de catalogo
     * DL-01 esmagava a env. Ela saiu como canario do dono (27/08, ver
     * release-capabilities.ts) e a recusa passou a depender da CAPACIDADE —
     * que e a fechadura que restou nesta camada e que este caso agora prova.
     */
    const { service, entregas, directOrders } = harness(
      ticketDeEntrega({ latitude: -23.55, longitude: -46.63 }),
      1,
      'production',
      { PUBLIC_DELIVERY: 'false' },
    );

    await expect(service.accept(USER, 'ticket-1')).rejects.toThrow(
      'Entrega indisponivel',
    );
    expect(directOrders.create).not.toHaveBeenCalled();
    expect(entregas).toHaveLength(0);
  });

  it('beta de producao recusa Pix legado antes de materializar comida ou dinheiro', async () => {
    const { service, directOrders } = harness(
      ticketDeEntrega({
        channel: OrderChannel.TAKEAWAY,
        paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
      }),
      1,
      'production',
    );

    await expect(service.accept(USER, 'ticket-1')).rejects.toThrow(
      'Pix online indisponivel',
    );
    expect(directOrders.create).not.toHaveBeenCalled();
  });

  it('capability fechada ainda drena Pix preexistente que o provider ja marcou PAID', async () => {
    const { service, directOrders, paymentChargeUpdateMany } = harness(
      ticketDeEntrega({
        channel: OrderChannel.TAKEAWAY,
        paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
      }),
      1,
      'production',
      {},
      1,
    );

    await expect(service.accept(USER, 'ticket-1')).resolves.toMatchObject({
      orderId: 'pedido-1',
    });
    expect(directOrders.create).toHaveBeenCalledTimes(1);
    expect(paymentChargeUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          publicOrderTicketId: 'ticket-1',
          rail: 'PIX',
          refundIntent: { is: null },
          status: { in: ['PAID', 'SETTLED'] },
        }),
      }),
    );
  });

  it('aborta atomicamente se o estorno vencer depois da leitura advisory', async () => {
    const { service, directOrders, paymentChargeUpdateMany } = harness(
      ticketDeEntrega({
        channel: OrderChannel.TAKEAWAY,
        paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
      }),
      1,
      'production',
      {},
      1,
      0,
    );

    await expect(service.accept(USER, 'ticket-1')).rejects.toThrow(
      'deixou de estar pago durante o aceite',
    );
    expect(directOrders.create).toHaveBeenCalledTimes(1);
    expect(paymentChargeUpdateMany).toHaveBeenCalledTimes(1);
  });

  it('reconsulta o RefundIntent depois de travar a charge e nao materializa o estorno', async () => {
    const { service, paymentChargeUpdateMany } = harness(
      ticketDeEntrega({
        channel: OrderChannel.TAKEAWAY,
        paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
      }),
      1,
      'production',
      {},
      1,
      1,
      1,
    );

    await expect(service.accept(USER, 'ticket-1')).rejects.toThrow(
      'processo de estorno',
    );
    expect(paymentChargeUpdateMany).not.toHaveBeenCalled();
  });

  it('beta de producao recusa cartao legado PENDING antes de materializar comida', async () => {
    const { service, directOrders } = harness(
      ticketDeEntrega({
        channel: OrderChannel.TAKEAWAY,
        paymentIntent: PublicOrderPaymentIntent.CARD_ONLINE,
      }),
      1,
      'production',
    );

    await expect(service.accept(USER, 'ticket-1')).rejects.toThrow(
      'Cartao online indisponivel',
    );
    expect(directOrders.create).not.toHaveBeenCalled();
  });

  it('capability fechada ainda drena cartao preexistente confirmado pelo provider', async () => {
    const { service, paymentChargeUpdateMany } = harness(
      ticketDeEntrega({
        channel: OrderChannel.TAKEAWAY,
        paymentIntent: PublicOrderPaymentIntent.CARD_ONLINE,
      }),
      1,
      'production',
      {},
      1,
    );

    await expect(service.accept(USER, 'ticket-1')).resolves.toMatchObject({
      orderId: 'pedido-1',
    });
    expect(paymentChargeUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          rail: 'CARD',
          refundIntent: { is: null },
          status: { in: ['PAID', 'SETTLED'] },
        }),
      }),
    );
  });

  it('entrega SEM coordenada: aceita, materializa a comida e NAO cria corrida', async () => {
    const { service, entregas, store } = harness(ticketDeEntrega());

    const resultado = await service.accept(USER, 'ticket-1');

    expect(resultado.deliveryCreated).toBe(false);
    // A comida foi mesmo feita — a correcao nao e recusar o aceite, e avisar.
    expect(store.row.status).toBe(PublicOrderTicketStatus.ACCEPTED);
    expect(entregas).toHaveLength(0);
  });

  it('entrega COM coordenada: exatamente UMA corrida, com a taxa e a distancia do ticket', async () => {
    const { service, entregas } = harness(
      ticketDeEntrega({ latitude: -23.55, longitude: -46.63 }),
    );

    const resultado = await service.accept(USER, 'ticket-1');

    expect(resultado.deliveryCreated).toBe(true);
    expect(entregas).toHaveLength(1);
    expect(entregas[0]).toMatchObject({
      tenantId: TENANT,
      branchId: BRANCH,
      orderId: 'pedido-1',
      latitude: -23.55,
      longitude: -46.63,
      deliveryFeeCents: 700,
      // A distancia COBRADA atravessa do ticket para a corrida.
      distanceMeters: 4200,
      status: 'PENDING',
    });
  });

  /**
   * O ENTREGADOR SAI SABENDO QUE O PAGAMENTO E EM VALE.
   *
   * Este e o unico ponto do sistema onde a INTENCAO declarada por um anonimo
   * vira registro financeiro, e o mapa e parcial de proposito. O cartao fica
   * `null` porque credito e debito sao dois registros diferentes e so quem ve o
   * comprovante sabe qual saiu; o vale nao tem essa ambiguidade — Sodexo, Alelo,
   * VR e Ticket sao bandeiras do MESMO metodo.
   *
   * Sem esta traducao a corrida sairia sem forma de pagamento e quem leva a
   * comida descobriria na porta que precisa da maquininha de beneficio.
   */
  it('vale ja persistido drena para VOUCHER mesmo depois de fechar novas criacoes', async () => {
    const { service, entregas } = harness(
      ticketDeEntrega({
        latitude: -23.55,
        longitude: -46.63,
        paymentIntent: PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY,
      }),
      1,
      'test',
      { PUBLIC_VOUCHER_ON_DELIVERY: 'false' },
    );

    await service.accept(USER, 'ticket-1');

    expect(entregas).toHaveLength(1);
    expect(entregas[0]).toMatchObject({ paymentMethod: 'VOUCHER' });
  });

  it('cartao continua sem forma de pagamento: so a maquininha sabe qual saiu', async () => {
    // Contraprova do teste acima. Sem ela, alguem "consertaria" a lacuna do
    // cartao junto com o vale e passaria a gravar CREDIT_MACHINE por
    // adivinhacao — registro financeiro que ninguem conferiu, com aparencia de
    // precisao.
    const { service, entregas } = harness(
      ticketDeEntrega({ latitude: -23.55, longitude: -46.63 }),
    );

    await service.accept(USER, 'ticket-1');

    expect(entregas[0]).toMatchObject({ paymentMethod: null });
  });

  it('a taxa confirmada permanece na conta com ou sem corrida automatica', async () => {
    // Desligar o mapa impede a corrida automatica, mas nao revoga a entrega
    // escolhida e cotada. O cliente e a conta devem continuar com o mesmo total.
    const semCorrida = harness(ticketDeEntrega());
    await semCorrida.service.accept(USER, 'ticket-1');
    expect(semCorrida.directOrders.create.mock.calls[0][1]).toMatchObject({
      extraFeeCents: 700,
    });

    const comCorrida = harness(
      ticketDeEntrega({ latitude: -23.55, longitude: -46.63 }),
    );
    await comCorrida.service.accept(USER, 'ticket-1');
    expect(comCorrida.directOrders.create.mock.calls[0][1]).toMatchObject({
      extraFeeCents: 700,
    });
  });

  it('a tela recebe a mesma decisao pelo tempo real, e nao so pela resposta', async () => {
    // Quem aceitou ve pelo retorno; qualquer outro tablet da filial precisa do
    // evento, senao o selo de "sem corrida" so aparece para uma pessoa.
    const { service, eventos } = harness(ticketDeEntrega());

    await service.accept(USER, 'ticket-1');

    expect(eventos).toContainEqual(
      expect.objectContaining({
        evento: 'public_order.accepted',
        deliveryCreated: false,
      }),
    );
  });

  it('retirada tambem devolve false, e ali isso nao significa nada', async () => {
    const { service, entregas } = harness(
      // Retirada de um prato de R$ 25 fecha em R$ 25: sem taxa nao ha o que
      // somar, e a fixture da entrega (R$ 32 com a corrida) nao serve aqui —
      // o aceite confere que a conta fecha no total que o cliente viu.
      ticketDeEntrega({
        channel: OrderChannel.TAKEAWAY,
        deliveryFeeCents: 0,
        totalCents: 2500,
      }),
    );

    const resultado = await service.accept(USER, 'ticket-1');

    expect(resultado.deliveryCreated).toBe(false);
    expect(entregas).toHaveLength(0);
  });

  it('sem caixa aberto o aceite nao materializa nada (C1)', async () => {
    // O turno deixou de ser a definicao de "loja aberta" e virou condicao de
    // ACEITE: e aqui que nasce conta, e conta sem caixa aberto e dinheiro que
    // ninguem consegue receber.
    const { service, directOrders, store } = harness(ticketDeEntrega(), 0);

    await expect(service.accept(USER, 'ticket-1')).rejects.toThrow(
      /Abra o caixa/i,
    );
    expect(directOrders.create).not.toHaveBeenCalled();
    expect(store.row.status).toBe(PublicOrderTicketStatus.PENDING_REVIEW);
  });

  it('caixa aberto sem turno aceita: o caixa e onde a conta e recebida', async () => {
    // Caixa e turno abrem separados no PDV. Com o caixa aberto e nenhum turno,
    // o aceite respondia "Abra o caixa" para quem olhava o caixa aberto.
    caixasAbertos = 1;
    try {
      const { service, directOrders } = harness(ticketDeEntrega(), 0);
      await service.accept(USER, 'ticket-1');
      expect(directOrders.create).toHaveBeenCalledTimes(1);
    } finally {
      caixasAbertos = 0;
    }
  });

  it('agendado para depois da janela de preparo nao abre comanda (D2)', async () => {
    // A mesma regra do canal do parceiro: nunca iniciar o preparo antes da
    // hora. Tres horas a frente, com 40 min de preparo, ainda faltam mais de
    // duas horas para o pedido entrar na fila.
    const { service, directOrders } = harness(
      ticketDeEntrega({
        scheduledFor: new Date(Date.now() + 3 * 3_600_000),
        expiresAt: new Date(Date.now() + 6 * 3_600_000),
      }),
    );

    await expect(service.accept(USER, 'ticket-1')).rejects.toThrow(/agendado/i);
    expect(directOrders.create).not.toHaveBeenCalled();
  });

  it('agendado DENTRO da janela de preparo pode ser aceito', async () => {
    // 20 min a frente com 40 min de preparo: ja passou da hora de comecar.
    const { service, directOrders } = harness(
      ticketDeEntrega({
        latitude: -23.55,
        longitude: -46.63,
        scheduledFor: new Date(Date.now() + 20 * 60_000),
      }),
    );

    await expect(service.accept(USER, 'ticket-1')).resolves.toMatchObject({
      deliveryCreated: true,
    });
    expect(directOrders.create).toHaveBeenCalledTimes(1);
  });
});

describe('dinheiro contestado nao vira comida (02/09/2026)', () => {
  /*
   * ATE AQUI a trava e a migracao do aceite so olhavam PENDING/PAID/SETTLED.
   * No Pix com liberacao ligada `requiresPaidOnlineClaim` e falso, entao um
   * pre-pagamento que virou DISPUTED (`in_mediation`) ou CHARGED_BACK
   * (`refunded`/`charged_back` no painel do provedor) antes do aceite era
   * ignorado: o pedido nascia com comanda e conta SEM pagamento, e a cobranca
   * contestada ficava apontando para um ticket ACCEPTED. Se a casa ganhasse a
   * disputa, a cobranca voltava a PAID sem caminho para a conta — cobranca
   * dupla na porta. Se era chargeback, comida para quem ja foi reembolsado.
   * Para o cartao a recusa ja existia; agora vale para os dois trilhos.
   */
  it.each(['DISPUTED', 'CHARGED_BACK'])(
    'Pix pre-pago %s: o aceite e recusado com 409 e nada migra para a conta',
    async (status) => {
      const { service, paymentChargeUpdateMany, consultasCruas } = harness(
        ticketDeEntrega({
          channel: OrderChannel.TAKEAWAY,
          paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
        }),
        1,
        'test',
        { PUBLIC_PIX_ONLINE: 'true' },
        0,
        0,
        0,
        [{ id: 'charge-online-1', status }],
      );

      const aceite = service.accept(USER, 'ticket-1');
      await expect(aceite).rejects.toBeInstanceOf(ConflictException);
      await expect(aceite).rejects.toThrow(/disputa ou com chargeback/);
      expect(paymentChargeUpdateMany).not.toHaveBeenCalled();
      // A trava so vale se a consulta que TRANCA as cobrancas pedir por esse
      // estado: uma cobranca que o SELECT nao devolve nao e recusada.
      expect(
        consultasCruas.some((sql) =>
          sql.includes(`'${status}'::"PaymentChargeStatus"`),
        ),
      ).toBe(true);
    },
  );
});
