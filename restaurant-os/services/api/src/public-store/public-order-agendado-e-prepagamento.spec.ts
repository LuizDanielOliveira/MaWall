import {
  PublicOrderOnlinePixMode,
  PublicOrderPaymentIntent,
} from '@prisma/client';
import type { CreatePublicOrderDto } from './dto/create-public-order.dto';
import type { ResolvedStore } from './public-store-resolver.service';
import { PublicOrderService } from './public-order.service';

/**
 * C1 + D2 + PRE-PAGAMENTO — as tres coisas que o envio do pedido passou a saber.
 *
 * C1. "Aberto" deixou de ser `Shift.count > 0`. Aqui isso e medido pelo que o
 * cliente sente: a recusa do envio fora do horario carrega a MESMA frase que a
 * tela mostra, e nao um 409 generico. A regra em si e provada sem banco em
 * `branch-opening-hours.spec.ts`.
 *
 * D2. O agendado nao pode virar "pedido normal com uma data colada": ele tem
 * janela minima e maxima, e validada contra a agenda da filial, nao entra na
 * fila de agora e tem prazo RELATIVO A JANELA.
 *
 * PRE-PAGAMENTO. `publicOrderOnlinePixMode` tinha tres estados,
 * `resolvePaymentIntent` ja aceitava `PIX_ONLINE` e a cobranca de ticket ja
 * existia inteira. Faltava o chamador: o cliente escolhia "Pix online" e nao
 * recebia QR nenhum. Estes testes fixam que a cobranca nasce DEPOIS do ticket.
 *
 * DUAS REGRAS MUDARAM EM 01/09/2026, e varios casos aqui afirmam hoje o
 * CONTRARIO do que afirmavam antes. As duas inversoes estao documentadas no
 * caso que as prova, e as duas vieram do mesmo lugar — dinheiro nao pode
 * depender de configuracao nem de ordem de codigo:
 *
 *   A EMISSAO SAIU DA TRANSACAO. `create` reserva a cobranca e para no commit;
 *   quem fala com o provedor e a fase 2, no controller. Antes o QR era emitido
 *   la dentro, e um rollback deixava cobranca viva do lado do provedor sem
 *   dono deste lado. Ver o bloco `PX-TX` no fim deste arquivo.
 *
 *   A RETENCAO DEIXOU DE SER CONFIGURAVEL. Metodo online (Pix, cartao) e
 *   sempre retido ate a liquidacao. A caixinha `publicOrderPaymentFirst`
 *   continua existindo apenas por compatibilidade. Se o provedor falha, ticket,
 *   cobranca e recibo seguem retidos para a mesma operacao idempotente terminar
 *   depois — nunca se transforma Pix em pagamento na porta e nunca se rejeita
 *   um ticket cuja cobranca ainda pode ser paga.
 */

const STORE: ResolvedStore = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  slug: 'loja',
  name: 'Loja',
  logoUrl: null,
  coverUrl: null,
  description: null,
  addressLabel: null,
  contactPhone: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
};

const PRODUTO = {
  id: 'produto-1',
  name: 'Burger',
  priceCents: 3_000,
  available: true,
  modifierGroups: [],
};

/** 2026-08-10 e segunda-feira; 21:30 UTC = 18:30 em Sao Paulo. */
const SEGUNDA_18H30 = new Date('2026-08-10T21:30:00.000Z');
const JANELA_SEGUNDA = [{ weekday: 1, opensAt: '18:00', closesAt: '23:00' }];

function pedido(
  extra: Partial<CreatePublicOrderDto> = {},
): CreatePublicOrderDto {
  return {
    clientRequestId: `req-${Math.random().toString(36).slice(2)}`,
    customerName: 'Cliente Teste',
    customerPhone: '11988887777',
    items: [{ productId: PRODUTO.id, quantity: 1 }],
    fulfillment: 'PICKUP',
    paymentIntent: PublicOrderPaymentIntent.CARD_ON_DELIVERY,
    elapsedMs: 30_000,
    ...extra,
  };
}

type Opcoes = {
  windows?: Array<{ weekday: number; opensAt: string; closesAt: string }>;
  exceptions?: Array<{
    date: Date;
    closed: boolean;
    opensAt: string | null;
    closesAt: string | null;
  }>;
  pausedUntil?: Date | null;
  turnosAbertos?: number;
  pixMode?: PublicOrderOnlinePixMode;
  prepayAboveCents?: number;
  provedorForaDoAr?: boolean;
  publicPixRelease?: boolean;
  /** A filial exige o dinheiro ANTES de o pedido chegar na mesa dela. */
  paymentFirst?: boolean;
  /** As tres formas da porta. Ausente = ligadas, como o default do schema. */
  aceitaNaPorta?: {
    cash?: boolean;
    card?: boolean;
    pix?: boolean;
  };
};

/**
 * O QUE O CONTROLLER FAZ, nas duas fases — e por que o teste precisa das duas.
 *
 * Desde 01/09/2026 `create` termina no COMMIT: ele reserva a cobranca e nao
 * fala com o provedor. Quem emite o QR e `emitirPixSeNecessario`, chamado pelo
 * controller depois do commit, exatamente como `cobrarCartaoSeNecessario` ja
 * era chamado para o cartao.
 *
 * Este helper repete essa ordem para que os casos abaixo continuem provando a
 * JORNADA e nao a metade dela. Um teste que chamasse so `create` e afirmasse
 * "nao veio QR" passaria por construcao e nao proveria nada.
 */
async function criarPeloControlador(
  service: PublicOrderService,
  store: ResolvedStore,
  dto: CreatePublicOrderDto,
  ip: string,
) {
  const recibo = await service.create(store, dto, ip);
  return service.emitirPixSeNecessario(store, recibo);
}

function servico(opcoes: Opcoes = {}) {
  const criados: Array<Record<string, unknown>> = [];
  const cobrancas: Array<Record<string, unknown>> = [];

  const prisma: Record<string, unknown> = {
    branch: {
      findUnique: jest.fn().mockResolvedValue({ timezone: STORE.timezone }),
    },
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({
        publicOrderMaxItems: 30,
        publicOrderMinTotalCents: 0,
        publicOrderMaxTotalCents: 1_000_000,
        publicOrderAcceptsPickup: true,
        publicOrderAcceptsDelivery: false,
        publicOrderHourlyCap: 0,
        publicOrderMaxChangeCents: 10_000,
        publicOrderChangeHourlyCapCents: 0,
        publicOrderHourlyValueCapCents: 0,
        publicOrderOnlinePixMode:
          opcoes.pixMode ?? PublicOrderOnlinePixMode.DISABLED,
        publicOrderPrepayAboveCents: opcoes.prepayAboveCents ?? 0,
        publicOrderPaymentFirst: opcoes.paymentFirst ?? false,
        publicOrderAcceptsCashOnDelivery: opcoes.aceitaNaPorta?.cash ?? true,
        publicOrderAcceptsCardOnDelivery: opcoes.aceitaNaPorta?.card ?? true,
        publicOrderAcceptsPixOnDelivery: opcoes.aceitaNaPorta?.pix ?? true,
        timezone: 'America/Sao_Paulo',
        publicStorePausedUntil: opcoes.pausedUntil ?? null,
      }),
    },
    branchOpeningHours: {
      findMany: jest.fn().mockResolvedValue(opcoes.windows ?? []),
    },
    branchOpeningException: {
      findMany: jest.fn().mockResolvedValue(opcoes.exceptions ?? []),
    },
    shift: {
      count: jest.fn().mockResolvedValue(opcoes.turnosAbertos ?? 1),
    },
    publicOrderTicket: {
      count: jest.fn().mockResolvedValue(0),
      aggregate: jest.fn().mockResolvedValue({ _sum: { totalCents: 0 } }),
      create: jest
        .fn()
        .mockImplementation((args: { data: Record<string, unknown> }) => {
          criados.push(args.data);
          return {
            ...args.data,
            id: `ticket-${criados.length}`,
            status: 'PENDING_REVIEW',
          };
        }),
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  prisma.$queryRaw = jest.fn().mockResolvedValue([{ locked: true }]);
  prisma.$transaction = jest
    .fn()
    .mockImplementation((cb: (tx: unknown) => unknown) => cb(prisma));

  const aceitarAutomaticamente = jest.fn().mockResolvedValue(undefined);
  const emitToBranch = jest.fn();
  /*
   * AS DUAS FASES DO PIX, separadas por um COMMIT — como no cartao.
   *
   * `reserveTicketPixCharge` e a fase 1 e NAO fala com a rede: ela roda dentro
   * da transacao do pedido e por isso nao pode falhar por causa do provedor.
   * `provedorForaDoAr` derruba a fase 2, que e onde o provedor e chamado de
   * verdade — e e por isso que o falso e dividido em dois: um falso unico
   * deixaria de distinguir "o banco recusou" de "o provedor caiu", que e
   * exatamente a distincao que este arquivo existe para provar.
   */
  const reserveTicketPixCharge = jest
    .fn()
    .mockImplementation((entrada: Record<string, unknown>) => {
      cobrancas.push(entrada);
      return Promise.resolve({ id: `cobranca-${cobrancas.length}` });
    });

  const issueTicketPixChargeQr = jest
    .fn()
    .mockImplementation((scope: { chargeId: string }) => {
      if (opcoes.provedorForaDoAr) {
        return Promise.reject(new Error('provedor fora do ar'));
      }
      return Promise.resolve({
        id: scope.chargeId,
        qrText: '00020126-copia-e-cola',
        qrImageUrl: null,
        expiresAt: new Date('2026-08-10T22:00:00.000Z'),
      });
    });

  const service = new PublicOrderService(
    prisma as never,
    {
      build: jest.fn().mockResolvedValue({
        etag: 'etag-1',
        categories: [{ id: 'cat', name: 'Cat', items: [PRODUTO] }],
      }),
    } as never,
    { emitToBranch } as never,
    {
      get: jest.fn((key: string) => {
        if (key === 'NODE_ENV') return 'test';
        if (key === 'PUBLIC_STORE_ENABLED') return 'true';
        if (key === 'PUBLIC_STOREFRONT') return 'true';
        if (key === 'PUBLIC_PICKUP') return 'true';
        if (key === 'DELIVERY_ENABLED') return 'true';
        if (key === 'PUBLIC_DELIVERY') return 'true';
        if (key === 'PUBLIC_PIX_ONLINE') {
          return opcoes.publicPixRelease === false ? 'false' : 'true';
        }
        return 'segredo-de-teste';
      }),
    } as never,
    { verifyQuoteToken: jest.fn() } as never,
    { aceitarAutomaticamente } as never,
    {
      ticketCreated: jest.fn(),
      ticketRejectedByOperator: jest.fn(),
      orderRefusedByCap: jest.fn(),
      deliveryQuoteQuotaExhausted: jest.fn(),
    } as never,
    { reserveTicketPixCharge, issueTicketPixChargeQr } as never,
    // O CUPOM (D1). Nenhum caso deste arquivo manda token com cupom, entao o
    // servico nunca e tocado — mas a porta existe no falso pelo mesmo motivo
    // das duas acima: `isolatedModules` nao acusa argumento faltando, e o
    // `undefined` explodiria dentro do servico com a pilha apontando para o
    // lugar errado.
    { resolveForOrder: jest.fn() } as never,
  );

  return {
    service,
    criados,
    cobrancas,
    aceitarAutomaticamente,
    reserveTicketPixCharge,
    issueTicketPixChargeQr,
    emitToBranch,
    prisma,
  };
}

describe('C1 — a recusa do envio fala a MESMA lingua da tela', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick'] });
    jest.setSystemTime(SEGUNDA_18H30);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('dentro do horario cadastrado o pedido entra, mesmo SEM turno aberto', async () => {
    // A metade "esqueceu de abrir o caixa" do defeito: a loja cheia recusava
    // todo mundo. Receber a intencao nao materializa nada — quem materializa e
    // o aceite, e la o turno continua sendo exigido.
    const { service, criados } = servico({
      windows: JANELA_SEGUNDA,
      turnosAbertos: 0,
    });

    await expect(
      service.create(STORE, pedido(), '203.0.113.9'),
    ).resolves.toBeDefined();
    expect(criados).toHaveLength(1);
  });

  it('fora do horario a recusa diz QUANDO a loja volta', async () => {
    jest.setSystemTime(new Date('2026-08-10T14:00:00.000Z')); // 11:00 local
    const { service, criados } = servico({ windows: JANELA_SEGUNDA });

    await expect(
      service.create(STORE, pedido(), '203.0.113.9'),
    ).rejects.toThrow(
      'A loja esta fechada no momento. Voltamos a receber hoje as 18:00.',
    );
    // Nada gravado: um pedido que a loja nao vai preparar nao deixa rastro.
    expect(criados).toHaveLength(0);
  });

  it('a pausa manual recusa com a frase da pausa, e nao com a do horario', async () => {
    const { service } = servico({
      windows: JANELA_SEGUNDA,
      pausedUntil: new Date('2026-08-10T22:10:00.000Z'),
    });

    await expect(
      service.create(STORE, pedido(), '203.0.113.9'),
    ).rejects.toThrow(/pausou os pedidos/);
  });

  it('filial sem horario cadastrado mantem a regra antiga, palavra por palavra', async () => {
    const { service } = servico({ windows: [], turnosAbertos: 0 });

    await expect(
      service.create(STORE, pedido(), '203.0.113.9'),
    ).rejects.toThrow('A loja esta fechada no momento');
  });
});

describe('D2 — pedido agendado', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick'] });
    jest.setSystemTime(SEGUNDA_18H30);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('grava a hora escolhida e um prazo RELATIVO A JANELA', async () => {
    // Segunda seguinte, 18:15 local. Perto do teto de 7 dias de proposito: a
    // proxima janela de uma loja que so abre as segundas fica quase colada
    // nele, e e ai que um erro de sinal apareceria.
    const alvo = new Date('2026-08-17T21:15:00.000Z');
    const { service, criados } = servico({ windows: JANELA_SEGUNDA });

    const resposta = await service.create(
      STORE,
      pedido({ scheduledFor: alvo.toISOString() }),
      '203.0.113.9',
    );

    expect(resposta.scheduledFor).toBe(alvo.toISOString());
    expect(criados[0].scheduledFor).toEqual(alvo);
    // Duas horas depois da janela — e nao seis horas depois do ENVIO, que
    // expiraria o pedido de segunda antes de a loja abrir.
    expect(criados[0].expiresAt).toEqual(
      new Date(alvo.getTime() + 2 * 3_600_000),
    );
  });

  it('o agendado NAO passa pelo aceite automatico', async () => {
    // Aceitar agora um pedido para a semana que vem abriria comanda e baixaria
    // estoque hoje — a violacao literal de "nunca iniciar o preparo antes da
    // hora".
    const { service, aceitarAutomaticamente } = servico({
      windows: JANELA_SEGUNDA,
    });

    await service.create(
      STORE,
      pedido({ scheduledFor: '2026-08-17T21:15:00.000Z' }),
      '203.0.113.9',
    );

    expect(aceitarAutomaticamente).not.toHaveBeenCalled();
  });

  it('o pedido de agora continua passando pelo aceite automatico', async () => {
    const { service, aceitarAutomaticamente } = servico({
      windows: JANELA_SEGUNDA,
    });

    await service.create(STORE, pedido(), '203.0.113.9');

    expect(aceitarAutomaticamente).toHaveBeenCalledTimes(1);
  });

  it('recusa agendamento colado no envio', async () => {
    const { service, criados } = servico({ windows: JANELA_SEGUNDA });

    await expect(
      service.create(
        STORE,
        pedido({
          scheduledFor: new Date(
            SEGUNDA_18H30.getTime() + 5 * 60_000,
          ).toISOString(),
        }),
        '203.0.113.9',
      ),
    ).rejects.toThrow(/antecedencia/);
    expect(criados).toHaveLength(0);
  });

  it('recusa agendamento alem do teto de dias', async () => {
    const { service } = servico({ windows: JANELA_SEGUNDA });

    await expect(
      service.create(
        STORE,
        pedido({ scheduledFor: '2026-09-15T22:00:00.000Z' }),
        '203.0.113.9',
      ),
    ).rejects.toThrow(/7 dias/);
  });

  it('recusa agendamento para hora em que a loja esta fechada', async () => {
    // Terca as 19:00 local: a filial so abre segunda. Sem esta trava, D2
    // reabriria pela porta do futuro o defeito que C1 acabou de fechar.
    const { service, criados } = servico({ windows: JANELA_SEGUNDA });

    await expect(
      service.create(
        STORE,
        pedido({ scheduledFor: '2026-08-11T22:00:00.000Z' }),
        '203.0.113.9',
      ),
    ).rejects.toThrow(/nao esta aberta no horario escolhido/);
    expect(criados).toHaveLength(0);
  });

  it('pedido sem agendamento continua com o prazo de sempre', async () => {
    const { service, criados } = servico({ windows: JANELA_SEGUNDA });

    await service.create(STORE, pedido(), '203.0.113.9');

    expect(criados[0].scheduledFor).toBeNull();
    expect(criados[0].expiresAt).toEqual(
      new Date(SEGUNDA_18H30.getTime() + 6 * 3_600_000),
    );
  });
});

/**
 * D2b — O AGENDADO ATRAVESSA A LOJA FECHADA (29/08/2026).
 *
 * Ate aqui `create` conferia "aberto agora" ANTES de olhar `scheduledFor`, e o
 * comentario no codigo defendia a ordem. Ela recusava exatamente o pedido que o
 * agendamento existe para capturar: quem abre o link a uma da manha e escolhe
 * "amanha as 12:30". A loja perdia a venda da madrugada — a unica que o recurso
 * deveria ganhar — depois de a pessoa preencher o formulario inteiro.
 *
 * TODAS AS TRES PORTAS SAO MEDIDAS AQUI, e a do meio e a que mudou. Sem as
 * outras duas o teste provaria "loja fechada aceita", que e o defeito oposto e
 * pior: a inversao precisa continuar recusando o pedido de agora e o
 * agendamento para hora fechada, ou C1 volta pela porta do futuro.
 *
 * O RELOGIO DESTE BLOCO E OUTRO: 11:00 de segunda, com a filial abrindo as
 * 18:00. `decideStoreOpen` diz FECHADA em todos os quatro casos, e e essa a
 * condicao que interessa — no bloco D2 acima a loja esta aberta e a inversao
 * seria invisivel.
 */
describe('D2b — a loja fechada AGORA nao recusa mais o pedido para depois', () => {
  /** 2026-08-10, segunda, 11:00 em Sao Paulo: sete horas antes de abrir. */
  const SEGUNDA_11H = new Date('2026-08-10T14:00:00.000Z');

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick'] });
    jest.setSystemTime(SEGUNDA_11H);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('IMEDIATO com a loja fechada continua recusado, com a frase de sempre', async () => {
    const { service, criados } = servico({ windows: JANELA_SEGUNDA });

    await expect(
      service.create(STORE, pedido(), '203.0.113.9'),
    ).rejects.toThrow(
      'A loja esta fechada no momento. Voltamos a receber hoje as 18:00.',
    );
    expect(criados).toHaveLength(0);
  });

  it('AGENDADO para janela futura ABERTA passa, com a loja fechada agora', async () => {
    // Hoje as 19:30 local — dentro da faixa 18:00-23:00 de segunda, sete horas
    // e meia depois do envio. Este e o pedido que a ordem antiga matava.
    const alvo = new Date('2026-08-10T22:30:00.000Z');
    const { service, criados } = servico({ windows: JANELA_SEGUNDA });

    const resposta = await service.create(
      STORE,
      pedido({ scheduledFor: alvo.toISOString() }),
      '203.0.113.9',
    );

    expect(resposta.scheduledFor).toBe(alvo.toISOString());
    expect(criados).toHaveLength(1);
    expect(criados[0].scheduledFor).toEqual(alvo);
  });

  it('AGENDADO para hora FECHADA recusa, e fala da janela e nao do relogio', async () => {
    // Terca as 19:00 local: a filial so abre segunda. A inversao nao pode
    // transformar "escolhi um horario impossivel" em pedido aceito — e a frase
    // que o cliente le tem de ser a do horario ESCOLHIDO, porque e ele que
    // precisa mudar.
    const { service, criados } = servico({ windows: JANELA_SEGUNDA });

    await expect(
      service.create(
        STORE,
        pedido({ scheduledFor: '2026-08-11T22:00:00.000Z' }),
        '203.0.113.9',
      ),
    ).rejects.toThrow(/nao esta aberta no horario escolhido/);
    expect(criados).toHaveLength(0);
  });

  it('filial SEM horario cadastrado nao ganha porta nova pelo agendamento', async () => {
    /*
     * A SEGUNDA METADE DA REGRA, e sem ela a inversao abriria um buraco maior
     * que o defeito que fechou.
     *
     * `scheduleAcceptsAt` devolve `true` para filial sem faixa cadastrada — nao
     * ha agenda contra a qual validar. Numa filial dessas quem decide aberto e
     * fechado e o TURNO, entao um agendamento passaria sem provar janela
     * nenhuma: "esqueci de abrir o turno" viraria "aceita pedido as tres da
     * manha", que e o defeito que C1 fechou. Por isso o guard exige
     * `windows.length > 0` para deixar o agendado atravessar.
     */
    const { service, criados } = servico({ windows: [], turnosAbertos: 0 });

    await expect(
      service.create(
        STORE,
        pedido({ scheduledFor: '2026-08-10T22:30:00.000Z' }),
        '203.0.113.9',
      ),
    ).rejects.toThrow('A loja esta fechada no momento');
    expect(criados).toHaveLength(0);
  });
});

describe('pre-pagamento Pix — o consumidor que faltava', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick'] });
    jest.setSystemTime(SEGUNDA_18H30);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('OFERECIDO + intencao Pix online: o ticket nasce E a cobranca tambem', async () => {
    const { service, criados, cobrancas } = servico({
      windows: JANELA_SEGUNDA,
      pixMode: PublicOrderOnlinePixMode.OFFERED,
    });

    const resposta = await criarPeloControlador(
      service,
      STORE,
      pedido({ paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE }),
      '203.0.113.9',
    );

    expect(criados).toHaveLength(1);
    expect(cobrancas).toHaveLength(1);
    // A cobranca aponta para o TICKET, com o total exato: pre-pagamento
    // parcial nao tem onde guardar o resto.
    expect(cobrancas[0]).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      ticketId: 'ticket-1',
      amountCents: 3_000,
    });
    expect(resposta.payment).toEqual({
      chargeId: 'cobranca-1',
      qrCodeText: '00020126-copia-e-cola',
      qrCodeImageUrl: null,
      expiresAt: '2026-08-10T22:00:00.000Z',
    });
  });

  it('provedor fora do ar: o pedido e desfeito, e nao vira "pague na porta"', async () => {
    /*
     * ESTE CASO AFIRMAVA O CONTRARIO ATE 01/09/2026.
     *
     * Ele provava que o pedido continuava de pe sem QR, com o cliente "caindo"
     * para pagamento na entrega. Aquele ramo morreu junto com a caixinha de
     * `publicOrderPaymentFirst`: metodo online passou a ser retido por
     * invariante, e um ticket retido sem cobranca e um beco sem saida — sem QR
     * o cliente nao tem como pagar, e sem pagar o pedido nunca chega a loja.
     *
     * O ramo antigo tambem era pior do que parecia: ele convertia em silencio
     * "o cliente escolheu Pix" em "o cliente vai pagar na porta", sem que o
     * cliente tivesse concordado com a troca.
     */
    const { service, criados, prisma } = servico({
      windows: JANELA_SEGUNDA,
      pixMode: PublicOrderOnlinePixMode.OFFERED,
      provedorForaDoAr: true,
    });

    await expect(
      criarPeloControlador(
        service,
        STORE,
        pedido({ paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE }),
        '203.0.113.9',
      ),
    ).rejects.toThrow('Tente enviar o pedido de novo');

    // O ticket chegou a nascer — ele passou pelo commit — e foi RECUSADO
    // depois, porque nao ha transacao para abortar nesta fase.
    expect(criados).toHaveLength(1);
    const tickets = prisma.publicOrderTicket as { updateMany: jest.Mock };
    const [chamada] = tickets.updateMany.mock.calls as Array<
      [{ where: { status: string }; data: { status: string } }]
    >;
    expect(chamada[0].data.status).toBe('REJECTED');
  });

  it('sem intencao Pix online, o produtor de cobranca nem e chamado', async () => {
    const { service, reserveTicketPixCharge } = servico({
      windows: JANELA_SEGUNDA,
      pixMode: PublicOrderOnlinePixMode.OFFERED,
    });

    await service.create(STORE, pedido(), '203.0.113.9');

    expect(reserveTicketPixCharge).not.toHaveBeenCalled();
  });

  it('release flag desligada recusa Pix mesmo se a filial ainda o oferece', async () => {
    const { service, criados, reserveTicketPixCharge } = servico({
      windows: JANELA_SEGUNDA,
      pixMode: PublicOrderOnlinePixMode.OFFERED,
      publicPixRelease: false,
    });

    await expect(
      service.create(
        STORE,
        pedido({ paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE }),
        '203.0.113.9',
      ),
    ).rejects.toThrow(/Pagamento pelo link|Pix online/);
    expect(criados).toHaveLength(0);
    expect(reserveTicketPixCharge).not.toHaveBeenCalled();
  });

  it('EXIGIDO com release desligada: recusa fail-closed com a frase estavel, sem degradar para pagar na entrega', async () => {
    // O par que faltava nos specs: politica REQUIRED e PUBLIC_PIX_ONLINE off
    // no release. A loja declarou que pedido so nasce pago; se a plataforma
    // nao consegue cobrar, o pedido NAO pode nascer "pagando na entrega" em
    // silencio — nem mesmo quando o cliente pediu exatamente isso.
    const { service, criados, reserveTicketPixCharge } = servico({
      windows: JANELA_SEGUNDA,
      pixMode: PublicOrderOnlinePixMode.REQUIRED,
      publicPixRelease: false,
    });

    await expect(
      service.create(STORE, pedido(), '203.0.113.9'),
    ).rejects.toThrow(
      'A loja exige Pix online, mas essa modalidade esta indisponivel agora.',
    );
    // Barrou ANTES de gravar: nenhum ticket, nenhuma cobranca.
    expect(criados).toHaveLength(0);
    expect(reserveTicketPixCharge).not.toHaveBeenCalled();
  });

  it('EXIGIDO com release desligada recusa ate quem escolheu Pix online', async () => {
    // Quem mandou intencao PIX_ONLINE cai ainda mais cedo, na porta de
    // admissao da intencao — tambem fail-closed e tambem ANTES de gravar.
    // Nenhum caminho degrada o REQUIRED para "pagar na entrega".
    const { service, criados } = servico({
      windows: JANELA_SEGUNDA,
      pixMode: PublicOrderOnlinePixMode.REQUIRED,
      publicPixRelease: false,
    });

    await expect(
      service.create(
        STORE,
        pedido({ paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE }),
        '203.0.113.9',
      ),
    ).rejects.toThrow('Pix online indisponivel neste momento');
    expect(criados).toHaveLength(0);
  });

  it('EXIGIDO abaixo do piso: pagar na entrega continua valendo', async () => {
    // Exigir de todo mundo troca fraude por faturamento, e a perda e
    // silenciosa: o pedido que nao aconteceu nao aparece em relatorio nenhum.
    const { service, criados } = servico({
      windows: JANELA_SEGUNDA,
      pixMode: PublicOrderOnlinePixMode.REQUIRED,
      prepayAboveCents: 10_000,
    });

    await expect(
      service.create(STORE, pedido(), '203.0.113.9'),
    ).resolves.toBeDefined();
    expect(criados).toHaveLength(1);
  });

  it('EXIGIDO acima do piso barra ANTES de gravar qualquer coisa', async () => {
    const { service, criados } = servico({
      windows: JANELA_SEGUNDA,
      pixMode: PublicOrderOnlinePixMode.REQUIRED,
      prepayAboveCents: 1_000,
    });

    await expect(
      service.create(STORE, pedido(), '203.0.113.9'),
      // Sem a palavra "Pix": a exigencia e sobre pagar ANTES, e desde o cartao
      // online existir ela tem duas formas de ser cumprida. Ver a recusa em
      // `public-order.service.ts` (`pagaAntes`).
    ).rejects.toThrow(/na hora do pedido/);
    expect(criados).toHaveLength(0);
  });

  /*
   * O LINK QUE SO ACEITA PAGAMENTO ONLINE.
   *
   * Nao ha uma quarta chave para isto, e a ausencia e deliberada: um
   * interruptor "so online" ao lado do piso seria uma SEGUNDA regra decidindo
   * a mesma coisa, e as duas divergiriam no primeiro ajuste. A configuracao e
   * `REQUIRED` com piso ZERO, e ela ja significa "todo pedido paga antes"
   * porque a comparacao e `total > piso`.
   *
   * Isso e uma DEDUCAO, e deducao nao sobrevive a refatoracao sozinha. Trocar
   * o `>` por `>=` aqui devolveria pagar-na-porta a uma loja que decidiu nao
   * ter nenhuma forma na porta, e o sintoma seria um entregador saindo com
   * comida nao paga — nao um teste vermelho. A regra espelhada no cliente tem
   * a prova gemea em `apps/menu/src/state/online-payment.test.ts`; as duas
   * existem porque uma regua so de um lado deixa o cliente escolher uma forma
   * que o servidor recusa depois do formulario inteiro preenchido.
   */
  it('EXIGIDO com piso ZERO recusa pagar na porta em QUALQUER valor', async () => {
    const { service, criados } = servico({
      windows: JANELA_SEGUNDA,
      pixMode: PublicOrderOnlinePixMode.REQUIRED,
      prepayAboveCents: 0,
    });

    await expect(
      service.create(STORE, pedido(), '203.0.113.9'),
    ).rejects.toThrow(/na hora do pedido/);
    expect(criados).toHaveLength(0);
  });
});

/**
 * PAGAR PRIMEIRO, DEPOIS A LOJA VE O PEDIDO.
 *
 * O DEFEITO QUE ESTES CASOS FIXAM. O pre-pagamento protegia o CAIXA e nao a
 * COZINHA: o QR nascia e o ticket ia para a caixa de entrada NO MESMO instante.
 * O dono via "pedido novo pelo link" com um botao de aceitar; o cliente via
 * "em preparo" com um QR que ele ainda nao tinha lido. Com aceite automatico
 * ligado, comanda, conta e baixa de estoque nasciam antes de qualquer centavo
 * entrar — um trote com Pix online custava o mesmo que um trote sem.
 *
 * A retencao e por FILIAL e nasce desligada: os casos que nao a ligam medem, de
 * quebra, que o comportamento de antes continua intacto.
 */
describe('retencao do pedido ate o pagamento entrar', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick'] });
    jest.setSystemTime(SEGUNDA_18H30);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  /** O aviso e o automatico saem depois do commit, numa microtarefa. */
  const depoisDoCommit = () => Promise.resolve().then(() => undefined);

  it('Pix online numa filial que exige pagar antes: o ticket nasce RETIDO', async () => {
    const {
      service,
      criados,
      cobrancas,
      emitToBranch,
      aceitarAutomaticamente,
    } = servico({
      windows: JANELA_SEGUNDA,
      pixMode: PublicOrderOnlinePixMode.OFFERED,
      paymentFirst: true,
    });

    const resposta = await criarPeloControlador(
      service,
      STORE,
      pedido({ paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE }),
      '203.0.113.9',
    );
    await depoisDoCommit();

    // 1. A coluna que tira o pedido da fila.
    expect(criados[0].releasedToStoreAt).toBeNull();
    // 2. A cobranca EXISTE — reter nao e deixar de cobrar, e o cliente precisa
    //    do QR na mao para poder pagar.
    expect(cobrancas).toHaveLength(1);
    expect(resposta.payment).toMatchObject({
      qrCodeText: '00020126-copia-e-cola',
    });
    // 3. O "PEDIDO NOVO PELO LINK" nao acende. Um aviso de pedido que nao esta
    //    na fila ensina o operador a ignorar o aviso.
    expect(emitToBranch).not.toHaveBeenCalled();
    // 4. E o caminho mais rapido do sistema para produzir comida fica fechado.
    expect(aceitarAutomaticamente).not.toHaveBeenCalled();
  });

  it('a caixinha desmarcada NAO solta mais o Pix online para a cozinha', async () => {
    /*
     * ESTE CASO AFIRMAVA O CONTRARIO ATE 01/09/2026, e a inversao e o conserto.
     *
     * Ele provava que "sem a retencao, o Pix online segue chegando na loja na
     * hora" — o comportamento que `publicOrderPaymentFirst: false` produzia. Na
     * pratica isso queria dizer: pedido de Pix online virava comanda, acendia o
     * aviso na tela do dono e baixava estoque ANTES de qualquer centavo entrar.
     * Um trote com Pix online custava exatamente o mesmo que um trote sem.
     *
     * A migracao de 27/08/2026 mudou o default e corrigiu as filiais, mas a
     * rota de escrita continuava aceitando `false` — bastava alguem desmarcar a
     * opcao, ou uma restauracao de backup antigo, para o buraco voltar. Agora a
     * retencao do metodo ONLINE e invariante do produto: a coluna continua
     * existindo e continua gravavel, e simplesmente nao consegue mais
     * enfraquecer a regra do dinheiro.
     */
    const { service, criados, emitToBranch, aceitarAutomaticamente } = servico({
      windows: JANELA_SEGUNDA,
      pixMode: PublicOrderOnlinePixMode.OFFERED,
      // A filial pediu explicitamente para NAO reter. O produto recusa.
      paymentFirst: false,
    });

    await service.create(
      STORE,
      pedido({ paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE }),
      '203.0.113.9',
    );
    await depoisDoCommit();

    // 1. O pedido nao esta na mesa de ninguem.
    expect(criados[0].releasedToStoreAt).toBeNull();
    // 2. O "PEDIDO NOVO PELO LINK" nao acende: um aviso de pedido que nao esta
    //    na fila ensina o operador a ignorar o aviso.
    expect(emitToBranch).not.toHaveBeenCalled();
    // 3. E o caminho mais rapido do sistema para produzir comida fica fechado
    //    ate a liquidacao, que e o unico evento que prova pagamento.
    expect(aceitarAutomaticamente).not.toHaveBeenCalled();
  });

  it('a retencao NAO alcanca quem paga na porta', async () => {
    /*
     * Reter um pedido que vai ser pago na entrega seria segurar para sempre um
     * pagamento que, por definicao, so acontece na porta: o ticket nunca seria
     * liberado e expiraria em silencio, com a loja sem saber que ele existiu.
     */
    const { service, criados, emitToBranch } = servico({
      windows: JANELA_SEGUNDA,
      pixMode: PublicOrderOnlinePixMode.OFFERED,
      paymentFirst: true,
    });

    await service.create(
      STORE,
      pedido({ paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY }),
      '203.0.113.9',
    );
    await depoisDoCommit();

    expect(criados[0].releasedToStoreAt).toBeInstanceOf(Date);
    expect(emitToBranch).toHaveBeenCalledTimes(1);
  });

  it('retido sem QR e desfeito: o cliente nao fica numa tela morta', async () => {
    /*
     * `emitirPrePagamento` engole a falha do provedor porque o cliente cai para
     * pagamento na entrega. Retido, esse raciocinio nao vale: sem QR ele NAO
     * TEM COMO PAGAR, e sem pagar o pedido nunca chega a loja. Ficaria seis
     * horas numa tela dizendo "falta o pagamento" sem nada para pagar.
     */
    const { service, prisma } = servico({
      windows: JANELA_SEGUNDA,
      pixMode: PublicOrderOnlinePixMode.OFFERED,
      paymentFirst: true,
      provedorForaDoAr: true,
    });

    await expect(
      criarPeloControlador(
        service,
        STORE,
        pedido({ paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE }),
        '203.0.113.9',
      ),
      // `toThrow` com texto casa SUBSTRING, e e o que se quer aqui: a
      // mensagem inteira e para o cliente, nao para o teste.
    ).rejects.toThrow('Tente enviar o pedido de novo');

    // O ticket ja tinha passado pelo commit, entao ele e RECUSADO — nao ha
    // transacao para abortar. O CAS exige `PENDING_REVIEW` para nao
    // sobrescrever uma desistencia do proprio cliente.
    const tickets = prisma.publicOrderTicket as {
      updateMany: jest.Mock;
    };
    // Desestruturado em vez de comparado com `expect.objectContaining`: aquele
    // matcher devolve `any`, e um `any` dentro do argumento contamina a
    // assercao inteira — o teste passaria a valer contra qualquer coisa.
    const [chamada] = tickets.updateMany.mock.calls as Array<
      [{ where: { status: string }; data: { status: string } }]
    >;
    expect(chamada[0].where.status).toBe('PENDING_REVIEW');
    expect(chamada[0].data.status).toBe('REJECTED');
  });

  it('a caixinha desmarcada tambem nao muda o desfecho do provedor fora do ar', async () => {
    // O mesmo desfecho do caso acima, agora com a filial pedindo explicitamente
    // para nao reter. A configuracao nao alcanca mais esta decisao.
    const { service, criados } = servico({
      windows: JANELA_SEGUNDA,
      pixMode: PublicOrderOnlinePixMode.OFFERED,
      paymentFirst: false,
      provedorForaDoAr: true,
    });

    await expect(
      criarPeloControlador(
        service,
        STORE,
        pedido({ paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE }),
        '203.0.113.9',
      ),
    ).rejects.toThrow('Tente enviar o pedido de novo');

    expect(criados).toHaveLength(1);
    expect(criados[0].releasedToStoreAt).toBeNull();
  });
});

/**
 * A LOJA SO-ONLINE — o servidor recusa a forma que a filial desligou.
 *
 * A tela tambem esconde, e a tela nao e a autoridade: ela pode ter sido aberta
 * antes de a politica mudar, e este endpoint e anonimo. Sem a recusa aqui, o
 * pedido "pago em dinheiro na entrega" seria gravado numa loja que decidiu nao
 * ter troco, nao ter maquininha e nao mandar ninguem cobrar na porta — e o
 * entregador descobriria isso com a comida na mao.
 */
describe('as formas da porta que a filial desligou', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick'] });
    jest.setSystemTime(SEGUNDA_18H30);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it.each([
    [
      'dinheiro',
      PublicOrderPaymentIntent.CASH_ON_DELIVERY,
      { cash: false },
      'dinheiro na entrega',
    ],
    [
      'cartao',
      PublicOrderPaymentIntent.CARD_ON_DELIVERY,
      { card: false },
      'cartao na entrega',
    ],
    [
      'Pix',
      PublicOrderPaymentIntent.PIX_ON_DELIVERY,
      { pix: false },
      'Pix na entrega',
    ],
  ])(
    'recusa %s na porta quando a filial o desligou',
    async (_nome, intent, aceitaNaPorta, trecho) => {
      const { service, criados } = servico({
        windows: JANELA_SEGUNDA,
        aceitaNaPorta,
      });

      await expect(
        service.create(STORE, pedido({ paymentIntent: intent }), '203.0.113.9'),
        // A segunda frase e o que salva a venda: sem ela o cliente fecha a
        // aba sem saber que existe caminho.
      ).rejects.toThrow(trecho);
      // A recusa acontece ANTES da escrita: nenhum ticket nasce.
      expect(criados).toHaveLength(0);
    },
  );

  it('desligar UMA forma nao fecha as outras', async () => {
    const { service, criados } = servico({
      windows: JANELA_SEGUNDA,
      aceitaNaPorta: { cash: false },
    });

    await service.create(
      STORE,
      pedido({ paymentIntent: PublicOrderPaymentIntent.CARD_ON_DELIVERY }),
      '203.0.113.9',
    );

    expect(criados).toHaveLength(1);
  });
});

/**
 * PX-TX — O PIX DEIXOU DE FALAR COM O PROVEDOR DE DENTRO DA TRANSACAO.
 *
 * O DEFEITO, medido em 01/09/2026. `create` abria a transacao do kernel de
 * idempotencia e, la dentro, ia ate `emissor.createPixCharge` — uma chamada de
 * REDE, antes do commit. O bloco vizinho, do cartao, enunciava a proibicao com
 * todas as letras ("o que NAO pode estar aqui e a conversa com o provedor") e a
 * linha seguinte a violava. Dos tres trilhos de pagamento, o Pix era o unico
 * sem a assercao `hasAmbientTransaction` — e era o unico que o perfil de beta
 * declarava ligado.
 *
 * O QUE ISSO CUSTAVA, e por que nenhum teste pegava:
 *
 *   COBRANCA ORFA. O provedor responde 201 e cria a cobranca; a escrita
 *   seguinte falha; a transacao inteira faz rollback. Ticket, cobranca e
 *   journal somem, e a cobranca remota fica de pe sem dono deste lado. O
 *   cliente reenvia, o `clientRequestId` novo produz outro `charge.id`, e a
 *   chave de idempotencia do provedor — que deriva dele — deixa de convergir:
 *   nasce uma SEGUNDA cobranca para o mesmo pedido.
 *
 *   CONEXAO PRESA. Rede sob transacao aberta segura a conexao do Postgres e a
 *   trava da linha do ticket pelo tempo do timeout do provedor, em todo pedido
 *   de Pix. O defeito so aparece sob carga — pool esgotado, na hora do rush —,
 *   que e exatamente o cenario que teste unitario nao visita.
 *
 * Os tres casos abaixo fixam a ordem nova. O primeiro e o que falharia contra
 * o codigo antigo.
 */
describe('PX-TX — a rede so e tocada depois do commit', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick'] });
    jest.setSystemTime(SEGUNDA_18H30);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('a fase 1 reserva a cobranca e NAO fala com o provedor', async () => {
    const { service, reserveTicketPixCharge, issueTicketPixChargeQr } = servico(
      {
        windows: JANELA_SEGUNDA,
        pixMode: PublicOrderOnlinePixMode.OFFERED,
        paymentFirst: true,
      },
    );

    const recibo = await service.create(
      STORE,
      pedido({ paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE }),
      '203.0.113.9',
    );

    // A cobranca nasceu — reter nao e deixar de cobrar.
    expect(reserveTicketPixCharge).toHaveBeenCalledTimes(1);
    // E o provedor NAO foi chamado. Este `expect` e o teste inteiro: contra o
    // codigo de ate 31/08/2026 ele falha, porque `create` ia ate a rede.
    expect(issueTicketPixChargeQr).not.toHaveBeenCalled();
    // O recibo ainda nao tem QR: quem o produz e a fase 2, no controller.
    expect(recibo.payment).toBeUndefined();
  });

  it('a fase 2 emite o QR e o recibo so entao carrega o copia-e-cola', async () => {
    const { service, issueTicketPixChargeQr } = servico({
      windows: JANELA_SEGUNDA,
      pixMode: PublicOrderOnlinePixMode.OFFERED,
      paymentFirst: true,
    });

    const recibo = await criarPeloControlador(
      service,
      STORE,
      pedido({ paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE }),
      '203.0.113.9',
    );

    expect(issueTicketPixChargeQr).toHaveBeenCalledTimes(1);
    // A fase 2 recebe o ESCOPO EXPLICITO. Quem paga e anonimo: nao ha
    // `JwtPayload` neste trilho, e inferir tenant do processo seria a porta de
    // entrada de um vazamento cross-tenant no unico lugar onde ele custa
    // dinheiro.
    expect(issueTicketPixChargeQr).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      chargeId: 'cobranca-1',
    });
    expect(recibo.payment).toMatchObject({
      chargeId: 'cobranca-1',
      qrCodeText: '00020126-copia-e-cola',
    });
  });

  it('a retentativa converge para a MESMA cobranca, e nao cria uma segunda', async () => {
    /*
     * A PROVA CONTRA A COBRANCA DUPLICADA — o desfecho que o desenho antigo
     * nao podia prometer.
     *
     * A fase 2 falhou (o provedor pode ate ter criado a cobranca antes de a
     * resposta se perder). Ticket, cobranca e recibo permanecem retidos. O
     * cliente reenvia e a linha de cobranca que SOBREVIVEU ao commit e
     * reaproveitada — `emitirQrNoProvedor` usa `charge.id` como chave de
     * idempotencia no provedor. Mesma chave, mesma cobranca la.
     *
     * No desenho antigo o rollback levava a linha embora junto com o ticket, o
     * reenvio nascia com `charge.id` NOVO, e a chave nova produzia uma segunda
     * cobranca para o mesmo pedido.
     */
    const {
      service,
      reserveTicketPixCharge,
      issueTicketPixChargeQr,
      prisma,
    } = servico({
      windows: JANELA_SEGUNDA,
      pixMode: PublicOrderOnlinePixMode.OFFERED,
      paymentFirst: true,
    });

    const dto = pedido({ paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE });
    const recibo = await service.create(STORE, dto, '203.0.113.9');

    // Primeira emissao: o provedor nao responde.
    issueTicketPixChargeQr.mockRejectedValueOnce(new Error('timeout do PSP'));
    await expect(service.emitirPixSeNecessario(STORE, recibo)).rejects.toThrow(
      'Tente enviar o pedido de novo',
    );

    /*
     * A falha do PSP NAO pode rejeitar o ticket. O recibo e a cobranca ja
     * sobreviveram ao commit; rejeitar so o ticket criaria um QR pagavel para
     * um pedido terminal. O CAS antigo chamava exatamente este `updateMany`.
     */
    const publicOrderTicket = prisma.publicOrderTicket as {
      updateMany: jest.Mock;
    };
    expect(publicOrderTicket.updateMany).not.toHaveBeenCalled();

    // O cliente reenvia. O kernel devolve o MESMO recibo congelado, e a fase 2
    // roda de novo sobre a MESMA linha.
    const reemitido = await service.emitirPixSeNecessario(STORE, recibo);

    // UMA reserva, nao duas: a segunda tentativa nao criou cobranca nova.
    expect(reserveTicketPixCharge).toHaveBeenCalledTimes(1);
    // E as duas idas ao provedor carregam o MESMO `chargeId` — que e a chave de
    // idempotencia dele. Duas chamadas, uma cobranca.
    const idas = issueTicketPixChargeQr.mock.calls as Array<
      [{ chargeId: string }]
    >;
    expect(idas).toHaveLength(2);
    expect(idas[0][0].chargeId).toBe(idas[1][0].chargeId);
    expect(reemitido.payment).toMatchObject({ chargeId: 'cobranca-1' });
  });
});
