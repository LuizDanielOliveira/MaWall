import {
  PublicOrderOnlinePixMode,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
} from '@prisma/client';
import { PublicOrderService } from './public-order.service';
import { PublicOrderInboxService } from './public-order-inbox.service';
import type { CreatePublicOrderDto } from './dto/create-public-order.dto';
import type { ResolvedStore } from './public-store-resolver.service';

/**
 * ADMISSAO ATOMICA E OS TETOS QUE FALTAVAM (AF2, AF5, AF4b, AF8, PG3).
 *
 * O ataque medido contra o codigo: 5 pedidos por IP a cada 10 minutos, com IP
 * rotacionado (CGNAT, /64 IPv6, proxy residencial), deixava o teto agregado de
 * 120/hora como unico freio — e ele era `count` numa linha e `create` sessenta
 * linhas depois, sem transacao. Uma salva de ~30 IPs simultaneos lia todas o
 * mesmo contador, todas viam "119 de 120", e todas passavam.
 *
 * Aritmetica do pior caso com os defaults de entao: 120 tickets/h x R$ 500 de
 * subtotal = R$ 60.000 de comida em uma hora, sem violar NENHUM limite
 * individual — porque nao existia teto de DINHEIRO por hora.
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
  hourlyCap?: number;
  valueCap?: number;
  jaNaHora?: number;
  jaEmValor?: number;
  pixMode?: PublicOrderOnlinePixMode;
  prepayAboveCents?: number;
};

function servico(opcoes: Opcoes = {}) {
  const criados: Array<Record<string, unknown>> = [];
  const contagens: Array<Record<string, unknown>> = [];
  const agregacoes: Array<Record<string, unknown>> = [];
  /** Em que ordem a trava e as leituras aconteceram. */
  const ordem: string[] = [];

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
        publicOrderHourlyCap: opcoes.hourlyCap ?? 0,
        publicOrderMaxChangeCents: 10_000,
        publicOrderChangeHourlyCapCents: 0,
        publicOrderHourlyValueCapCents: opcoes.valueCap ?? 0,
        publicOrderOnlinePixMode:
          opcoes.pixMode ?? PublicOrderOnlinePixMode.DISABLED,
        publicOrderPrepayAboveCents: opcoes.prepayAboveCents ?? 0,
      }),
    },
    shift: { count: jest.fn().mockResolvedValue(1) },
    // C1 — a loja passou a abrir por HORARIO, e a leitura dele acontece em
    // `Promise.all` antes de qualquer teto. Sem estas duas portas o falso
    // estoura no primeiro pedido; com elas vazias a filial cai no modo antigo
    // (sem faixa cadastrada = o turno decide), que e o comportamento que estes
    // testes sempre mediram.
    branchOpeningHours: { findMany: jest.fn().mockResolvedValue([]) },
    branchOpeningException: { findMany: jest.fn().mockResolvedValue([]) },
    publicOrderTicket: {
      count: jest
        .fn()
        .mockImplementation((args: { where: Record<string, unknown> }) => {
          ordem.push('count');
          contagens.push(args.where);
          return opcoes.jaNaHora ?? 0;
        }),
      aggregate: jest
        .fn()
        .mockImplementation((args: { where: Record<string, unknown> }) => {
          ordem.push('aggregate');
          agregacoes.push(args.where);
          return { _sum: { totalCents: opcoes.jaEmValor ?? 0 } };
        }),
      create: jest
        .fn()
        .mockImplementation((args: { data: Record<string, unknown> }) => {
          ordem.push('create');
          criados.push(args.data);
          return { ...args.data, id: `ticket-${criados.length}` };
        }),
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };

  prisma.$queryRaw = jest.fn().mockImplementation(() => {
    ordem.push('lock');
    return [{ locked: true }];
  });
  prisma.$transaction = jest
    .fn()
    .mockImplementation((cb: (tx: unknown) => unknown) => cb(prisma));

  const service = new PublicOrderService(
    prisma as never,
    {
      build: jest.fn().mockResolvedValue({
        etag: 'etag-1',
        categories: [{ id: 'cat', name: 'Cat', items: [PRODUTO] }],
      }),
    } as never,
    { emitToBranch: jest.fn() } as never,
    {
      get: jest.fn((key: string) => {
        if (key === 'NODE_ENV') return 'test';
        if (key === 'PUBLIC_STORE_ENABLED') return 'true';
        if (key === 'PUBLIC_STOREFRONT') return 'true';
        if (key === 'PUBLIC_PICKUP') return 'true';
        if (key === 'DELIVERY_ENABLED') return 'true';
        if (key === 'PUBLIC_DELIVERY') return 'true';
        if (key === 'PUBLIC_PIX_ONLINE') return 'true';
        return 'segredo-de-teste';
      }),
    } as never,
    { verifyQuoteToken: jest.fn() } as never,
    { aceitarAutomaticamente: jest.fn().mockResolvedValue(undefined) } as never,
    // A porta de observabilidade: o falso precisa te-la porque o servico a
    // chama de verdade em cada recusa e em cada criacao. Um falso sem ela faria
    // o teste passar por um caminho mais curto que o de producao.
    {
      ticketCreated: jest.fn(),
      ticketRejectedByOperator: jest.fn(),
      orderRefusedByCap: jest.fn(),
      deliveryQuoteQuotaExhausted: jest.fn(),
    } as never,
    // O pre-pagamento Pix. Nenhum destes testes usa `PIX_ONLINE`, mas a porta
    // precisa existir no falso: o servico a chama de verdade e um falso
    // incompleto faria o teste passar por um caminho mais curto que producao.
    {
      /*
       * AS DUAS FASES DO PIX, separadas por um COMMIT.
       *
       * A fase 1 devolve uma linha de cobranca porque ela E chamada aqui: a
       * politica OFERECIDA deixa o cliente escolher Pix online, e o servico
       * reserva a cobranca dentro da transacao. `jest.fn()` cru devolveria
       * `undefined` e o erro apareceria como "cannot read id", com a pilha
       * apontando para o servico em vez de para o falso.
       *
       * A fase 2 nao e chamada por este arquivo — quem a chama e o controller,
       * depois do commit —, mas a porta existe no falso pelo mesmo motivo das
       * irmas: `isolatedModules` nao acusa metodo faltando.
       */
      reserveTicketPixCharge: jest
        .fn()
        .mockResolvedValue({ id: 'cobranca-pix-1' }),
      issueTicketPixChargeQr: jest.fn(),
    } as never,
    // O CUPOM (D1). Nenhum caso deste arquivo manda token com cupom, entao o
    // servico nunca e tocado — mas a porta existe no falso pelo mesmo motivo
    // das duas acima: `isolatedModules` nao acusa argumento faltando, e o
    // `undefined` explodiria dentro do servico com a pilha apontando para o
    // lugar errado.
    { resolveForOrder: jest.fn() } as never,
  );

  return { service, prisma, criados, contagens, agregacoes, ordem };
}

describe('AF2 — a admissao vira atomica', () => {
  it('CPF fiscal valido e persistido sem alterar o pagamento ou total', async () => {
    const withCpf = servico();
    const withoutCpf = servico();
    const request = pedido({ fiscalRecipientTaxId: '123.456.789-09' });
    await withCpf.service.create(STORE, request, '203.0.113.7');
    await withoutCpf.service.create(
      STORE,
      { ...request, fiscalRecipientTaxId: undefined },
      '203.0.113.7',
    );
    expect(withCpf.criados[0].fiscalRecipientTaxId).toBe('12345678909');
    expect(withoutCpf.criados[0].fiscalRecipientTaxId).toBeNull();
    for (const key of [
      'subtotalCents',
      'discountCents',
      'totalCents',
      'paymentIntent',
      'cashTenderedCents',
      'cashChangeCents',
      'paymentIntentNote',
    ]) {
      expect(withCpf.criados[0][key]).toEqual(withoutCpf.criados[0][key]);
    }
  });

  it('CPF fiscal invalido recusa antes da transacao, reserva ou aceite', async () => {
    const { service, prisma, criados } = servico({
      pixMode: PublicOrderOnlinePixMode.OFFERED,
    });
    await expect(
      service.create(
        STORE,
        pedido({
          fiscalRecipientTaxId: '12345678900',
          paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
        }),
        '203.0.113.7',
      ),
    ).rejects.toMatchObject({ status: 422 });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(criados).toHaveLength(0);
  });

  it('a trava vem ANTES de qualquer leitura de teto, e o create fica na mesma transacao', async () => {
    const { service, ordem, prisma } = servico({ hourlyCap: 120 });

    await service.create(STORE, pedido(), '203.0.113.7');

    // O DEFEITO: contar fora da transacao e criar depois e um check-then-act
    // de manual. Se a trava nao for a PRIMEIRA coisa, duas requisicoes leem o
    // mesmo contador antes de qualquer uma escrever.
    expect(ordem[0]).toBe('lock');
    expect(ordem).toContain('count');
    expect(ordem[ordem.length - 1]).toBe('create');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('a trava e por FILIAL, e nao global', async () => {
    const { service, prisma } = servico({ hourlyCap: 120 });

    await service.create(STORE, pedido(), '203.0.113.7');

    // Travar global faria uma loja sob ataque enfileirar os pedidos de todas
    // as outras — a defesa de uma vira indisponibilidade das vizinhas.
    const chamada = (prisma.$queryRaw as jest.Mock).mock.calls[0] as unknown[];
    const valores = chamada.slice(1).join(' ');
    expect(valores).toContain(STORE.tenantId);
    expect(valores).toContain(STORE.branchId);
  });

  it('teto zerado nao consulta contador nenhum', async () => {
    const { service, ordem } = servico({ hourlyCap: 0, valueCap: 0 });

    await service.create(STORE, pedido(), '203.0.113.7');

    // `0` desliga — a semantica ja uniforme neste modulo. Consultar mesmo
    // assim seria uma leitura por pedido que nao muda decisao nenhuma.
    expect(ordem).not.toContain('count');
    expect(ordem).not.toContain('aggregate');
  });
});

describe('AF5 — teto agregado de VALOR por hora', () => {
  it('recusa quando o pedido cruza o teto de dinheiro, mesmo dentro do teto de quantidade', async () => {
    const { service, criados } = servico({
      hourlyCap: 120,
      jaNaHora: 3,
      valueCap: 10_000,
      jaEmValor: 9_000,
    });

    // 3 de 120 tickets: o teto de QUANTIDADE nem chega perto. O que barra e o
    // dinheiro — que era exatamente o teto que nao existia.
    await expect(
      service.create(STORE, pedido(), '203.0.113.7'),
    ).rejects.toThrow(/muitos pedidos/i);
    expect(criados).toHaveLength(0);
  });

  it('deixa passar o pedido que cabe exatamente no teto', async () => {
    const { service, criados } = servico({
      valueCap: 10_000,
      jaEmValor: 7_000,
    });

    await service.create(STORE, pedido(), '203.0.113.7');

    // 7.000 + 3.000 = 10.000: cabe. Recusar aqui seria um teto que na pratica
    // vale um centavo a menos do que diz.
    expect(criados).toHaveLength(1);
  });

  it('o teto de valor conta o MESMO conjunto do teto de quantidade', async () => {
    const { service, agregacoes } = servico({
      valueCap: 10_000,
      jaEmValor: 0,
    });

    await service.create(STORE, pedido(), '203.0.113.7');

    // Dois tetos com filtros diferentes divergiriam na primeira recusa: um
    // contaria o trote barrado e o outro nao, e ninguem entenderia por que a
    // loja fechou.
    expect(agregacoes[0]?.status).toEqual({
      in: [
        PublicOrderTicketStatus.PENDING_REVIEW,
        PublicOrderTicketStatus.ACCEPTED,
      ],
    });
  });
});

describe('PG3 — pre-pagamento vira politica da filial', () => {
  it('com a politica DESLIGADA, PIX_ONLINE continua sendo recusado', async () => {
    const { service } = servico({ pixMode: PublicOrderOnlinePixMode.DISABLED });

    // O comportamento de hoje nao pode regredir: `DISABLED` e o default e
    // mantem a v1 exatamente como estava.
    await expect(
      service.create(
        STORE,
        pedido({ paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE }),
        '203.0.113.7',
      ),
    ).rejects.toThrow();
  });

  it('com a politica OFERECIDA, o cliente escolhe e o dinheiro na porta continua valendo', async () => {
    const oferecido = servico({ pixMode: PublicOrderOnlinePixMode.OFFERED });
    await oferecido.service.create(
      STORE,
      pedido({ paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE }),
      '203.0.113.7',
    );
    expect(oferecido.criados).toHaveLength(1);

    const naPorta = servico({ pixMode: PublicOrderOnlinePixMode.OFFERED });
    await naPorta.service.create(STORE, pedido(), '203.0.113.7');
    expect(naPorta.criados).toHaveLength(1);
  });

  it('EXIGIDO so vale acima do valor declarado — abaixo dele o cliente paga como quiser', async () => {
    // O pedido do fixture soma R$ 30,00. Com o corte em R$ 50,00 ele passa.
    const abaixo = servico({
      pixMode: PublicOrderOnlinePixMode.REQUIRED,
      prepayAboveCents: 5_000,
    });
    await abaixo.service.create(STORE, pedido(), '203.0.113.7');
    expect(abaixo.criados).toHaveLength(1);

    // Com o corte em R$ 10,00 ele cruza, e ai pagar na hora e obrigatorio.
    //
    // A frase deixou de dizer "Pix" quando o cartao online passou a existir:
    // a exigencia da filial e sobre o dinheiro entrar ANTES, e nao sobre a
    // forma. Prender o teste ao "Pix" transformaria a proxima forma que paga
    // adiantado num teste vermelho — e o comportamento aqui afirmado (pagar na
    // porta e recusado acima do piso) continua exatamente o mesmo.
    const acima = servico({
      pixMode: PublicOrderOnlinePixMode.REQUIRED,
      prepayAboveCents: 1_000,
    });
    await expect(
      acima.service.create(STORE, pedido(), '203.0.113.7'),
    ).rejects.toThrow(/na hora do pedido/i);
    expect(acima.criados).toHaveLength(0);
  });

  it('exigir de todo mundo nunca acontece por acidente: sem a politica, nada muda', async () => {
    const { service, criados } = servico();
    await service.create(STORE, pedido(), '203.0.113.7');
    expect(criados).toHaveLength(1);
  });
});

describe('AF8 e AF4b — o caminho automatico ganha freio proprio', () => {
  function inbox(opcoes: {
    autoAccept: boolean;
    teto?: number;
    aceitosNaHora?: number;
    doMesmoRemetente?: number;
    hashDoRemetente?: string | null;
    /** Canal do ticket; ausente = como antes (o mock nem devolvia canal). */
    canal?: 'DELIVERY' | 'TAKEAWAY';
    nivelEntrega?: string;
    intencao?: string;
    /** Cobrancas PAGAS do ticket que o banco devolve. */
    cobrancasPagas?: Array<{ amountCents: number; rail?: 'PIX' | 'CARD' }>;
  }) {
    const aceitarTicket = jest.fn().mockResolvedValue(undefined);
    const cobrancas = jest.fn().mockResolvedValue(
      (opcoes.cobrancasPagas ?? []).map((cobranca) => ({
        publicOrderTicketId: 'ticket-1',
        billId: null,
        rail:
          cobranca.rail ?? (opcoes.intencao === 'CARD_ONLINE' ? 'CARD' : 'PIX'),
        amountCents: cobranca.amountCents,
      })),
    );
    const prisma = {
      branchSettings: {
        findFirst: jest.fn().mockResolvedValue({
          publicOrderAutoAccept: opcoes.autoAccept,
          publicOrderAutoAcceptHourlyCap: opcoes.teto ?? 20,
          publicOrderAutoAcceptDelivery: opcoes.nivelEntrega ?? 'OFF',
        }),
      },
      paymentCharge: { findMany: cobrancas },
      bill: { findMany: jest.fn().mockResolvedValue([]) },
      publicOrderTicket: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'ticket-1',
          channel: opcoes.canal,
          orderId: null,
          paymentIntent: opcoes.intencao ?? 'CASH_ON_DELIVERY',
          totalCents: 5_000,
          sourceIpHash:
            opcoes.hashDoRemetente === undefined
              ? 'hash-x'
              : opcoes.hashDoRemetente,
        }),
        count: jest
          .fn()
          .mockImplementation((args: { where: Record<string, unknown> }) =>
            'sourceIpHash' in args.where
              ? (opcoes.doMesmoRemetente ?? 1)
              : (opcoes.aceitosNaHora ?? 0),
          ),
      },
    };
    const service = new PublicOrderInboxService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      // Sinais e roteirizador: este bloco troca `aceitarTicket` por um espiao,
      // entao nenhum dos dois e chamado — mas a POSICAO importa, porque
      // `isolatedModules` nao checa tipo e um argumento a menos vira
      // `undefined` calado no proximo caso que exercitar o aceite de verdade.
      {} as never,
      {} as never,
    );
    // O aceite em si tem spec proprio; aqui interessa QUEM chega ate ele.
    (service as unknown as Record<string, unknown>).aceitarTicket =
      aceitarTicket;
    return { service, aceitarTicket, cobrancas };
  }

  describe('entrega: o nivel que a loja escolheu', () => {
    const aceita = async (opcoes: Parameters<typeof inbox>[0]) => {
      const { service, aceitarTicket, cobrancas } = inbox(opcoes);
      const aceitou = await service.aceitarAutomaticamente(
        't',
        'b',
        'ticket-1',
      );
      // As duas leituras tem de concordar: `true` sem aceite (ou o contrario)
      // e um caso que nenhum dos `expect` abaixo deveria deixar passar.
      expect(aceitarTicket.mock.calls.length).toBe(aceitou ? 1 : 0);
      return { aceitou, cobrancas };
    };

    it('OFF (padrao): entrega espera alguem, mesmo ja paga pelo link', async () => {
      const naPorta = await aceita({ autoAccept: true, canal: 'DELIVERY' });
      expect(naPorta.aceitou).toBe(false);

      const paga = await aceita({
        autoAccept: true,
        canal: 'DELIVERY',
        intencao: 'PIX_ONLINE',
        cobrancasPagas: [{ amountCents: 5_000 }],
      });
      expect(paga.aceitou).toBe(false);
    });

    it('OFF nao segura a retirada: ela continua aceita sozinha', async () => {
      const { aceitou } = await aceita({ autoAccept: true, canal: 'TAKEAWAY' });
      expect(aceitou).toBe(true);
    });

    it('PAID_ONLINE: aceita a entrega com a cobranca paga no valor do pedido', async () => {
      for (const intencao of ['PIX_ONLINE', 'CARD_ONLINE']) {
        const { aceitou } = await aceita({
          autoAccept: true,
          canal: 'DELIVERY',
          nivelEntrega: 'PAID_ONLINE',
          intencao,
          cobrancasPagas: [{ amountCents: 5_000 }],
        });
        expect(aceitou).toBe(true);
      }
    });

    it('PAID_ONLINE: intencao online SEM cobranca paga nao basta', async () => {
      const { aceitou, cobrancas } = await aceita({
        autoAccept: true,
        canal: 'DELIVERY',
        nivelEntrega: 'PAID_ONLINE',
        intencao: 'PIX_ONLINE',
        cobrancasPagas: [],
      });
      expect(aceitou).toBe(false);
      // A recusa veio de PERGUNTAR ao banco, e nao de pular a pergunta.
      expect(cobrancas).toHaveBeenCalledTimes(1);
    });

    it('PAID_ONLINE: cobranca paga MENOR que o pedido nao basta', async () => {
      const { aceitou } = await aceita({
        autoAccept: true,
        canal: 'DELIVERY',
        nivelEntrega: 'PAID_ONLINE',
        intencao: 'PIX_ONLINE',
        cobrancasPagas: [{ amountCents: 4_999 }],
      });
      expect(aceitou).toBe(false);
    });

    it('PAID_ONLINE: Pix pago num pedido de cartao online nao basta', async () => {
      const { aceitou } = await aceita({
        autoAccept: true,
        canal: 'DELIVERY',
        nivelEntrega: 'PAID_ONLINE',
        intencao: 'CARD_ONLINE',
        cobrancasPagas: [{ amountCents: 5_000, rail: 'PIX' }],
      });
      expect(aceitou).toBe(false);
    });

    it('PAID_ONLINE: quem paga na porta espera alguem', async () => {
      for (const intencao of [
        'CASH_ON_DELIVERY',
        'CARD_ON_DELIVERY',
        'PIX_ON_DELIVERY',
        'VOUCHER_ON_DELIVERY',
      ]) {
        const { aceitou } = await aceita({
          autoAccept: true,
          canal: 'DELIVERY',
          nivelEntrega: 'PAID_ONLINE',
          intencao,
          // Mesmo que existisse cobranca paga solta, intencao da porta nao
          // e pagamento online.
          cobrancasPagas: [{ amountCents: 5_000 }],
        });
        expect(aceitou).toBe(false);
      }
    });

    it('ALL: aceita a entrega que paga na porta', async () => {
      for (const intencao of ['CASH_ON_DELIVERY', 'CARD_ON_DELIVERY']) {
        const { aceitou } = await aceita({
          autoAccept: true,
          canal: 'DELIVERY',
          nivelEntrega: 'ALL',
          intencao,
        });
        expect(aceitou).toBe(true);
      }
    });

    it('ALL nao fura o teto por hora nem o remetente reincidente', async () => {
      const noTeto = await aceita({
        autoAccept: true,
        canal: 'DELIVERY',
        nivelEntrega: 'ALL',
        teto: 5,
        aceitosNaHora: 5,
      });
      expect(noTeto.aceitou).toBe(false);

      const reincidente = await aceita({
        autoAccept: true,
        canal: 'DELIVERY',
        nivelEntrega: 'ALL',
        doMesmoRemetente: 4,
      });
      expect(reincidente.aceitou).toBe(false);
    });

    it('nivel desconhecido cai em conferir: na duvida, alguem olha', async () => {
      const { aceitou } = await aceita({
        autoAccept: true,
        canal: 'DELIVERY',
        nivelEntrega: 'SEMPRE',
      });
      expect(aceitou).toBe(false);
    });

    it('com o automatico desligado o nivel nao vale nada', async () => {
      const { aceitou } = await aceita({
        autoAccept: false,
        canal: 'DELIVERY',
        nivelEntrega: 'ALL',
      });
      expect(aceitou).toBe(false);
    });
  });

  it('AF8: com o teto automatico cheio o pedido NAO e recusado — ele espera humano', async () => {
    const { service, aceitarTicket } = inbox({
      autoAccept: true,
      teto: 5,
      aceitosNaHora: 5,
    });

    const aceitou = await service.aceitarAutomaticamente('t', 'b', 'ticket-1');

    // Recusa automatica e a unica coisa que este sistema nunca faz: recusar
    // sozinho e decidir perder cliente sem ninguem olhar.
    expect(aceitou).toBe(false);
    expect(aceitarTicket).not.toHaveBeenCalled();
  });

  it('AF4b: o quarto pedido do mesmo remetente na hora perde o automatico', async () => {
    const passa = inbox({ autoAccept: true, doMesmoRemetente: 3 });
    await passa.service.aceitarAutomaticamente('t', 'b', 'ticket-1');
    expect(passa.aceitarTicket).toHaveBeenCalled();

    const barra = inbox({ autoAccept: true, doMesmoRemetente: 4 });
    const aceitou = await barra.service.aceitarAutomaticamente(
      't',
      'b',
      'ticket-2',
    );
    expect(aceitou).toBe(false);
    expect(barra.aceitarTicket).not.toHaveBeenCalled();
  });

  it('ticket antigo sem remetente gravado nao perde o automatico', async () => {
    // Tratar ausencia como reincidencia barraria a base historica inteira de
    // uma vez, no dia do deploy.
    const { service, aceitarTicket } = inbox({
      autoAccept: true,
      hashDoRemetente: null,
      doMesmoRemetente: 99,
    });

    await service.aceitarAutomaticamente('t', 'b', 'ticket-1');

    expect(aceitarTicket).toHaveBeenCalled();
  });

  it('com o automatico desligado, nada disto e consultado', async () => {
    const { service, aceitarTicket } = inbox({ autoAccept: false });

    const aceitou = await service.aceitarAutomaticamente('t', 'b', 'ticket-1');

    expect(aceitou).toBe(false);
    expect(aceitarTicket).not.toHaveBeenCalled();
  });
});
