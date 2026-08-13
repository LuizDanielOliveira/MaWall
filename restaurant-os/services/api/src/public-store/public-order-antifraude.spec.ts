import {
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
} from '@prisma/client';
import { PublicOrderService } from './public-order.service';
import { PublicOrderInboxService } from './public-order-inbox.service';
import type { CreatePublicOrderDto } from './dto/create-public-order.dto';
import type { ResolvedStore } from './public-store-resolver.service';

/**
 * ANTIFRAUDE DO LINK PUBLICO — as tres defesas que existiam no papel.
 *
 * Cada bloco abaixo prende um defeito MEDIDO contra o codigo, nao um risco
 * imaginado. Os tres tinham em comum a mesma patologia: a defesa estava escrita,
 * parecia funcionar numa leitura rapida, e nao valia nada na pratica.
 *
 *   AF1 — a barreira anti-robo era OPCIONAL PARA QUEM ENVIA. As duas condicoes
 *         so rodavam se o campo viesse no JSON; omitir dois campos desligava a
 *         isca e o tempo minimo de preenchimento de uma vez.
 *
 *   AF3 — o teto horario contava trote RECUSADO. A defesa virava arma: 120
 *         pedidos falsos fechavam a loja para o cliente real ate a virada da
 *         hora, e o restaurante perdia venda por ter se defendido bem.
 *
 *   AF4 — `sourceIpHash` era gravado em todo ticket e lido por NADA. O unico
 *         sinal de reincidencia que o sistema coleta morria no banco, enquanto
 *         o operador decidia aceite no escuro.
 */

const STORE: ResolvedStore = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  slug: 'loja',
  name: 'Loja',
  logoUrl: null,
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

function servico(opcoes: { hourlyCap?: number; jaNaHora?: number } = {}) {
  const criados: Array<Record<string, unknown>> = [];
  /** O `where` que o teto horario usou — o coracao do AF3. */
  const contagens: Array<Record<string, unknown>> = [];

  /*
    A ESCRITA AGORA E TRANSACIONAL, com trava consultiva antes dos tetos.
    O falso reproduz a forma real: `$transaction(cb)` entrega o proprio cliente
    e `$queryRaw` responde a trava. Fingir que a transacao nao existe faria o
    teste passar por um caminho que producao nao percorre.
  */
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
          contagens.push(args.where);
          return opcoes.jaNaHora ?? 0;
        }),
      aggregate: jest.fn().mockResolvedValue({ _sum: {} }),
      create: jest
        .fn()
        .mockImplementation((args: { data: Record<string, unknown> }) => {
          criados.push(args.data);
          return { ...args.data, id: `ticket-${criados.length}` };
        }),
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };

  prisma.$queryRaw = jest.fn().mockResolvedValue([{ locked: true }]);
  prisma.$transaction = jest
    .fn()
    .mockImplementation((cb: (tx: unknown) => unknown) => cb(prisma));

  const menu = {
    build: jest.fn().mockResolvedValue({
      etag: 'etag-1',
      categories: [{ id: 'cat', name: 'Cat', items: [PRODUTO] }],
    }),
  };

  // O aceite automatico chama o MESMO caminho do aceite humano; aqui ele so
  // precisa nao explodir — o que ele faz tem spec proprio.
  const inbox = {
    aceitarAutomaticamente: jest.fn().mockResolvedValue(undefined),
  };

  const service = new PublicOrderService(
    prisma as never,
    menu as never,
    { emitToBranch: jest.fn() } as never,
    {
      get: jest.fn((key: string) => {
        const values: Record<string, unknown> = {
          NODE_ENV: 'test',
          PUBLIC_STORE_TOKEN_SECRET: 'segredo-de-teste',
          PUBLIC_STORE_ENABLED: 'true',
          PUBLIC_STOREFRONT: 'true',
          PUBLIC_PICKUP: 'true',
          DELIVERY_ENABLED: 'true',
          PUBLIC_DELIVERY: 'true',
          PUBLIC_PIX_ONLINE: 'false',
        };
        return values[key];
      }),
    } as never,
    { verifyQuoteToken: jest.fn() } as never,
    inbox as never,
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
    { createTicketPixCharge: jest.fn() } as never,
    // O CUPOM (D1). Nenhum caso deste arquivo manda token com cupom, entao o
    // servico nunca e tocado — mas a porta existe no falso pelo mesmo motivo
    // das duas acima: `isolatedModules` nao acusa argumento faltando, e o
    // `undefined` explodiria dentro do servico com a pilha apontando para o
    // lugar errado.
    { resolveForOrder: jest.fn() } as never,
  );

  return { service, prisma, criados, contagens, inbox };
}

describe('AF1 — a barreira anti-robo deixa de ser opcional para quem envia', () => {
  /*
    O ATAQUE QUE ISTO FECHA, em uma requisicao:

      POST /orders  { ...campos normais }        // sem `website`, sem `elapsedMs`

    Antes: `looksAutomated` devolvia `false` nas DUAS condicoes, porque as duas
    exigiam o campo presente. O ticket era gravado e ia parar na fila do gerente.
  */
  it('pedido SEM elapsedMs nao grava ticket nenhum', async () => {
    const { service, criados } = servico();
    const dto = pedido();
    delete dto.elapsedMs;

    const resposta = await service.create(STORE, dto, '203.0.113.7');

    expect(criados).toHaveLength(0);
    // A resposta continua indistinguivel de sucesso: dizer "voce foi barrado"
    // ensina o autor do robo qual campo forjar na proxima tentativa.
    expect(resposta.status).toBe('PENDING_REVIEW');
  });

  it('o token devolvido ao robo NAO resolve em lugar nenhum', async () => {
    const { service, criados } = servico();
    const dto = pedido();
    delete dto.elapsedMs;

    const resposta = await service.create(STORE, dto, '203.0.113.7');

    // Nenhuma linha gravada => nenhum `trackingTokenHash` para o GET /t/:token
    // encontrar. O robo recebe 202 e nunca descobre o que aconteceu.
    expect(criados).toHaveLength(0);
    expect(resposta.trackingToken).toEqual(expect.any(String));
  });

  it('a isca preenchida continua barrando, e o cliente honesto continua passando', async () => {
    const comIsca = servico();
    await comIsca.service.create(
      STORE,
      pedido({ website: 'http://spam.exemplo' }),
      '203.0.113.7',
    );
    expect(comIsca.criados).toHaveLength(0);

    const honesto = servico();
    await honesto.service.create(STORE, pedido(), '203.0.113.7');
    expect(honesto.criados).toHaveLength(1);
  });

  it('preenchimento rapido demais continua sendo recusado', async () => {
    const { service, criados } = servico();
    await service.create(STORE, pedido({ elapsedMs: 200 }), '203.0.113.7');
    expect(criados).toHaveLength(0);
  });
});

describe('AF3 — a cota da hora para de contar o trote que ela mesma barrou', () => {
  it('o teto horario so conta o que ainda ocupa a fila ou virou pedido', async () => {
    const { service, contagens } = servico({ hourlyCap: 120 });

    await service.create(STORE, pedido(), '203.0.113.7');

    const doTeto = contagens.find((where) => 'createdAt' in where);
    expect(doTeto).toBeDefined();
    // O DEFEITO: sem este filtro, ticket REJECTED e EXPIRED continuavam
    // ocupando cota, e a loja fechava para o cliente real por causa dos trotes
    // que ela mesma recusou.
    expect(doTeto?.status).toEqual({
      in: [
        PublicOrderTicketStatus.PENDING_REVIEW,
        PublicOrderTicketStatus.ACCEPTED,
      ],
    });
  });

  it('continua escopado por tenant e filial', async () => {
    const { service, contagens } = servico({ hourlyCap: 120 });
    await service.create(STORE, pedido(), '203.0.113.7');

    const doTeto = contagens.find((where) => 'createdAt' in where);
    expect(doTeto?.tenantId).toBe(STORE.tenantId);
    expect(doTeto?.branchId).toBe(STORE.branchId);
  });

  it('com a cota cheia a loja recusa — a defesa continua defendendo', async () => {
    const { service, criados } = servico({ hourlyCap: 120, jaNaHora: 120 });

    await expect(
      service.create(STORE, pedido(), '203.0.113.7'),
    ).rejects.toThrow(/muitos pedidos/i);
    expect(criados).toHaveLength(0);
  });
});

describe('AF4 — o sinal de reincidencia sai do banco e chega ao operador', () => {
  // Relativo ao relogio do teste, e nao a uma data cravada: a janela e de UMA
  // hora, entao uma data fixa deixa o spec verde hoje e vermelho amanha.
  const agora = new Date();

  function fila(linhas: Array<Record<string, unknown>>) {
    const prisma = {
      publicOrderTicket: { findMany: jest.fn().mockResolvedValue(linhas) },
      // D2: a fila passou a separar "agora" de "agendado", e o corte usa o
      // preparo maximo da PROPRIA filial. Sem esta porta o falso estoura antes
      // de chegar na contagem de reincidencia, que e o que este bloco mede.
      branchSettings: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ publicStorePrepMinutesMax: 40 }),
      },
    };
    const service = new PublicOrderInboxService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      // Cobranca, sinais e roteirizador. Este helper so chama `list`, que nao
      // toca em nenhum deles — mas a posicao importa: `isolatedModules` nao
      // acusa argumento faltando, e o proximo caso escrito aqui receberia
      // `undefined` no lugar errado.
      {} as never,
      {} as never,
      {} as never,
    );
    return service.list(
      { tenantId: 'tenant-1', branchId: 'branch-1' } as never,
      undefined,
    );
  }

  it('conta quantos pedidos vieram do mesmo remetente na ultima hora', async () => {
    const resultado = await fila([
      {
        id: 'a',
        sourceIpHash: 'hash-x',
        customerPhone: '111',
        createdAt: agora,
      },
      {
        id: 'b',
        sourceIpHash: 'hash-x',
        customerPhone: '222',
        createdAt: agora,
      },
      {
        id: 'c',
        sourceIpHash: 'hash-y',
        customerPhone: '333',
        createdAt: agora,
      },
    ]);

    expect(resultado.map((t) => t.repeatFromSender)).toEqual([2, 2, 1]);
  });

  it('conta tambem pelo telefone, que pega quem troca de rede', async () => {
    const resultado = await fila([
      {
        id: 'a',
        sourceIpHash: 'hash-x',
        customerPhone: '111',
        createdAt: agora,
      },
      {
        id: 'b',
        sourceIpHash: 'hash-y',
        customerPhone: '111',
        createdAt: agora,
      },
      {
        id: 'c',
        sourceIpHash: 'hash-z',
        customerPhone: '999',
        createdAt: agora,
      },
    ]);

    expect(resultado.map((t) => t.repeatFromPhone)).toEqual([2, 2, 1]);
    // Remetentes diferentes: so o telefone denuncia.
    expect(resultado.map((t) => t.repeatFromSender)).toEqual([1, 1, 1]);
  });

  it('O HASH NAO VAZA NA RESPOSTA — ele entra so como numero', async () => {
    const resultado = await fila([
      {
        id: 'a',
        sourceIpHash: 'hash-x',
        customerPhone: '111',
        createdAt: agora,
      },
    ]);

    // Devolver o hash daria a qualquer operador um identificador estavel de
    // dispositivo — exatamente o dado que hashear existiu para nao expor.
    expect(resultado[0]).not.toHaveProperty('sourceIpHash');
    expect(JSON.stringify(resultado)).not.toContain('hash-x');
  });

  it('ticket sem remetente ou sem telefone nao inventa reincidencia', async () => {
    const resultado = await fila([
      { id: 'a', sourceIpHash: null, customerPhone: null, createdAt: agora },
    ]);

    expect(resultado[0].repeatFromSender).toBe(0);
    expect(resultado[0].repeatFromPhone).toBe(0);
  });

  it('pedido de ontem nao conta como reincidencia de agora', async () => {
    const ontem = new Date(agora.getTime() - 26 * 3_600_000);
    const resultado = await fila([
      {
        id: 'a',
        sourceIpHash: 'hash-x',
        customerPhone: '111',
        createdAt: ontem,
      },
      {
        id: 'b',
        sourceIpHash: 'hash-x',
        customerPhone: '111',
        createdAt: new Date(),
      },
    ]);

    // A janela e de uma hora: cliente que voltou no dia seguinte e cliente
    // fiel, nao repetidor. Contar como reincidencia marcaria o melhor cliente
    // da casa.
    expect(resultado[0].repeatFromSender).toBe(1);
  });
});
