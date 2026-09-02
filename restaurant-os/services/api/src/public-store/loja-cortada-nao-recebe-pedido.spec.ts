import { ForbiddenException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  OrderChannel,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
  TenantLifecycleStatus,
} from '@prisma/client';
import { POS_CORE_BLOCKED_CODE } from '../commercial/pos-core.gate';
import type { PosCoreGate } from '../commercial/pos-core.gate';
import type { PrismaService } from '../database/prisma.service';
import type { CreatePublicOrderDto } from './dto/create-public-order.dto';
import type { PublicQuoteDto } from './dto/public-quote.dto';
import type { ResolvedStore } from './public-store-resolver.service';
import { PublicStoreController } from './public-store.controller';
import {
  PUBLIC_STORE_UNAVAILABLE_CODE,
  PUBLIC_STORE_UNAVAILABLE_MESSAGE,
  PublicStoreUnavailableException,
  StoreAccountGate,
  storeAccountBlock,
} from './store-account-gate';

/**
 * A LOJA DE UM CLIENTE CORTADO NAO RECEBE PEDIDO NOVO.
 *
 * O DEFEITO QUE ESTES TESTES REPROVAM, e ele estava escrito no repositorio
 * antes de existir teste: `orders.controller.ts` fechou a venda de balcao com o
 * `PosCoreGate` e registrou no comentario que "link publico, delivery e canais
 * (iFood) continuam abrindo pedido com a assinatura bloqueada". A doc do enum
 * `TenantLifecycleStatus` no `schema.prisma` diz a mesma coisa sobre o eixo
 * administrativo: "o link publico continuava recebendo pedido".
 *
 * O efeito medido: o dono suspende uma conta, todos os usuarios daquele
 * restaurante perdem o acesso na hora — e a loja online continua aceitando
 * pedido de consumidor final que ninguem tem como atender. Pedido orfao, e
 * lesado quem so queria jantar.
 *
 * COMO ESTES TESTES FORAM PROVADOS — tres defeitos REINTRODUZIDOS, um de cada
 * vez, e a contagem de vermelhos de cada um (o verde inteiro e 22/22):
 *
 *   1. Sem a chamada de `assertAcceptsNewOrders` nas duas rotas ...... 6 falham
 *   2. Com `storeAccountBlock` devolvendo sempre `null`
 *      (o eixo administrativo que a loja publica nunca teve) ........ 13 falham
 *   3. Sem a chamada ao `PosCoreGate` (o eixo comercial) ............. 4 falham
 *
 * O que NAO fica vermelho em nenhum dos tres e proposital: o acompanhamento do
 * pedido pago, as duas contas ACTIVE do caminho feliz e as constantes de
 * distincao. Eles medem que a recusa NAO alcanca quem nao deve alcancar — se
 * ficassem vermelhos junto, seriam eco da mesma linha em vez de prova.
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
  locale: 'pt-BR',
};

/** O corpo de uma excecao HTTP, sem `any` e sem confiar no formato. */
function corpoDe(error: unknown): Record<string, unknown> {
  if (!(error instanceof PublicStoreUnavailableException)) {
    throw new TypeError('Esperava a recusa de loja indisponivel.');
  }
  const body: string | object = error.getResponse();
  if (typeof body !== 'object') {
    throw new TypeError('Esperava corpo estruturado na recusa.');
  }
  return body as Record<string, unknown>;
}

/**
 * O duble do portao comercial devolve o MOCK AO LADO do portao.
 *
 * Asseverar sobre `gate.assertCanStart` leria o metodo desgarrado do `this`, e
 * `unbound-method` e teto DELIBERADO em ZERO na catraca de lint desta casa. As
 * duas pontas separadas deixam a asserção olhar o mock sem desgarrar nada.
 */
type PortaoComercialFalso = { gate: PosCoreGate; assertCanStart: jest.Mock };

function portaoComercialFalso(assertCanStart: jest.Mock): PortaoComercialFalso {
  return { gate: { assertCanStart } as unknown as PosCoreGate, assertCanStart };
}

function portaoComercialQueBloqueia(): PortaoComercialFalso {
  return portaoComercialFalso(
    jest.fn().mockRejectedValue(
      new ForbiddenException({
        code: POS_CORE_BLOCKED_CODE,
        message:
          'Nao da para abrir um pedido novo: a assinatura desta conta esta ' +
          'bloqueada. Regularize a assinatura para voltar a abrir.',
      }),
    ),
  );
}

function portaoComercialAberto(): PortaoComercialFalso {
  return portaoComercialFalso(jest.fn().mockResolvedValue(undefined));
}

function tenantCom(lifecycleStatus: TenantLifecycleStatus | null) {
  return {
    tenant: {
      findUnique: jest
        .fn()
        .mockResolvedValue(
          lifecycleStatus === null ? null : { lifecycleStatus },
        ),
    },
  };
}

function gateDe(
  lifecycleStatus: TenantLifecycleStatus | null,
  comercial: PortaoComercialFalso = portaoComercialAberto(),
) {
  const prisma = tenantCom(lifecycleStatus);
  return {
    prisma,
    comercial,
    gate: new StoreAccountGate(
      prisma as unknown as PrismaService,
      comercial.gate,
    ),
  };
}

describe('storeAccountBlock — o eixo administrativo e DERIVADO, nunca copiado', () => {
  it('conta ACTIVE nao e bloqueada pelo eixo administrativo', () => {
    expect(storeAccountBlock(TenantLifecycleStatus.ACTIVE)).toBeNull();
  });

  it.each([
    [TenantLifecycleStatus.SUSPENDED, 'SUSPENDED'],
    [TenantLifecycleStatus.INACTIVE, 'INACTIVE'],
    [TenantLifecycleStatus.ANONYMIZED, 'ANONYMIZED'],
  ])('degrau %s fecha a loja e nomeia o estado %s', (status, esperado) => {
    expect(storeAccountBlock(status)).toEqual({
      axis: 'PLATFORM',
      accountState: esperado,
    });
  });

  /**
   * A EXAUSTIVIDADE, e ela e o ponto deste bloco.
   *
   * `tenantAccountState` decide por MAPA e nao por cadeia de `if`, entao um
   * degrau novo no enum que ninguem classificar sai de la como "nao bloqueia" —
   * silenciosamente. Este teste transforma esse silencio em vermelho: ACTIVE e
   * o unico valor autorizado a operar a loja publica, e qualquer degrau novo
   * precisa passar por aqui antes de existir.
   */
  it('so ACTIVE opera: todo degrau novo do enum reprova ate ser classificado', () => {
    const operam = Object.values(TenantLifecycleStatus).filter(
      (status) => storeAccountBlock(status) === null,
    );
    expect(operam).toEqual([TenantLifecycleStatus.ACTIVE]);
  });

  it('sem linha de Tenant a loja falha FECHADA, e nao aberta', () => {
    expect(storeAccountBlock(null)).toEqual({
      axis: 'PLATFORM',
      accountState: null,
    });
  });
});

describe('StoreAccountGate', () => {
  it('conta ACTIVE com assinatura em dia deixa comecar', async () => {
    const { gate, comercial } = gateDe(TenantLifecycleStatus.ACTIVE);

    await expect(
      gate.assertAcceptsNewOrders(STORE.tenantId, 'ORDER'),
    ).resolves.toBeUndefined();
    expect(comercial.assertCanStart).toHaveBeenCalledWith(
      STORE.tenantId,
      'ORDER_OPEN',
      expect.any(Date),
    );
  });

  it('conta suspensa recusa com 409, e nunca com 5xx', async () => {
    const { gate } = gateDe(TenantLifecycleStatus.SUSPENDED);

    const erro: unknown = await gate
      .assertAcceptsNewOrders(STORE.tenantId, 'ORDER')
      .catch((caught: unknown) => caught);

    expect(erro).toBeInstanceOf(PublicStoreUnavailableException);
    expect((erro as PublicStoreUnavailableException).getStatus()).toBe(409);
  });

  /**
   * O CORPO NAO PODE VAZAR O MOTIVO COMERCIAL.
   *
   * A divida do restaurante com a plataforma nao e assunto de quem so queria
   * jantar. O estado da conta existe para o log e para o diagnostico, e viaja
   * FORA do corpo HTTP.
   */
  it('a frase e do consumidor e o corpo nao carrega o estado da conta', async () => {
    const { gate } = gateDe(TenantLifecycleStatus.INACTIVE);

    const erro: unknown = await gate
      .assertAcceptsNewOrders(STORE.tenantId, 'ORDER')
      .catch((caught: unknown) => caught);
    const corpo = corpoDe(erro);

    expect(corpo).toEqual({
      code: PUBLIC_STORE_UNAVAILABLE_CODE,
      message: PUBLIC_STORE_UNAVAILABLE_MESSAGE,
    });
    const serializado = JSON.stringify(corpo);
    expect(serializado).not.toContain('INACTIVE');
    expect(serializado).not.toContain('assinatura');
    expect(serializado).not.toContain('suspens');
    expect((erro as PublicStoreUnavailableException).accountState).toBe(
      'INACTIVE',
    );
  });

  /**
   * A PRECEDENCIA DECLARADA EM `tenant-account-state.ts`, exercida aqui: o
   * degrau administrativo vence, e vencer significa que o eixo comercial nem
   * chega a ser perguntado.
   */
  it('o degrau administrativo vence e nem consulta o portao comercial', async () => {
    const comercial = portaoComercialAberto();
    const { gate } = gateDe(TenantLifecycleStatus.ANONYMIZED, comercial);

    await expect(
      gate.assertAcceptsNewOrders(STORE.tenantId, 'ORDER'),
    ).rejects.toBeInstanceOf(PublicStoreUnavailableException);
    expect(comercial.assertCanStart).not.toHaveBeenCalled();
  });

  /**
   * O eixo comercial e uma CHAMADA ao `PosCoreGate`, e a traducao acontece
   * aqui: a mensagem dele fala com o operador ("regularize a assinatura") e nao
   * pode chegar ao celular do consumidor.
   */
  it('assinatura bloqueada vira a MESMA recusa, sem a frase do operador', async () => {
    const { gate } = gateDe(
      TenantLifecycleStatus.ACTIVE,
      portaoComercialQueBloqueia(),
    );

    const erro: unknown = await gate
      .assertAcceptsNewOrders(STORE.tenantId, 'ORDER')
      .catch((caught: unknown) => caught);

    expect((erro as PublicStoreUnavailableException).axis).toBe('SUBSCRIPTION');
    expect(corpoDe(erro)).toEqual({
      code: PUBLIC_STORE_UNAVAILABLE_CODE,
      message: PUBLIC_STORE_UNAVAILABLE_MESSAGE,
    });
  });

  /**
   * Engolir qualquer falha como "loja indisponivel" esconderia uma queda real
   * atras de um 409 tranquilo. So o bloqueio DE CONTRATO e traduzido.
   */
  it('falha que nao e bloqueio de contrato atravessa intacta', async () => {
    const { gate } = gateDe(
      TenantLifecycleStatus.ACTIVE,
      portaoComercialFalso(
        jest.fn().mockRejectedValue(new Error('conexao com o banco caiu')),
      ),
    );

    await expect(
      gate.assertAcceptsNewOrders(STORE.tenantId, 'ORDER'),
    ).rejects.toThrow('conexao com o banco caiu');
  });
});

type ControllerParts = {
  runTransactional: jest.Mock;
  captcha: { verify: jest.Mock };
  quota: { reserve: jest.Mock; record: jest.Mock };
  geocoding: { resolve: jest.Mock };
  prisma: { branchSettings: { findFirst: jest.Mock } };
};

function buildController(
  lifecycleStatus: TenantLifecycleStatus,
  comercial: PortaoComercialFalso = portaoComercialAberto(),
): { controller: PublicStoreController } & ControllerParts {
  const runTransactional = jest
    .fn()
    .mockImplementation(
      async (options: {
        executePrecondition?: () => void | Promise<void>;
        handler: () => Promise<unknown>;
      }) => {
        await options.executePrecondition?.();
        return options.handler();
      },
    );
  const orders = {
    create: jest.fn().mockResolvedValue({ ticketId: 'ticket-1' }),
    serializePublicReceipt: jest.fn().mockReturnValue({ kind: 'reduced' }),
    cobrarCartaoSeNecessario: jest
      .fn()
      .mockImplementation((_store: unknown, receipt: unknown) => receipt),
    /*
     * A FASE 2 DO PIX, atravessando igual a do cartao — e pelo mesmo motivo.
     *
     * Desde 01/09/2026 o Pix tambem cobra depois do commit, entao o controller
     * chama as duas. Um falso que inventasse QR mediria outra coisa: o
     * comportamento do Pix tem contrato proprio, com o servico de verdade.
     */
    emitirPixSeNecessario: jest
      .fn()
      .mockImplementation((_store: unknown, receipt: unknown) => receipt),
  };
  const captcha = { verify: jest.fn().mockResolvedValue('skipped') };
  const quota = {
    reserve: jest.fn().mockResolvedValue({ allowed: true }),
    record: jest.fn(),
  };
  const geocoding = { resolve: jest.fn() };
  const prisma = {
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({
        publicOrderAcceptsDelivery: true,
        publicQuoteHourlyCap: 0,
      }),
    },
    ...tenantCom(lifecycleStatus),
  };
  const config = {
    get: (key: string) => {
      const values: Record<string, unknown> = {
        NODE_ENV: 'test',
        PUBLIC_STORE_ENABLED: 'true',
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_PICKUP: 'true',
        DELIVERY_ENABLED: 'true',
        PUBLIC_DELIVERY: 'true',
      };
      return values[key];
    },
  } as ConfigService;
  const gate = new StoreAccountGate(
    prisma as unknown as PrismaService,
    comercial.gate,
  );
  const controller = new PublicStoreController(
    {} as never,
    orders as never,
    geocoding as never,
    { verifyCartSession: jest.fn().mockReturnValue(true) } as never,
    prisma as never,
    quota as never,
    { quoteWithoutCartSession: jest.fn() } as never,
    {} as never,
    config,
    { runTransactional } as never,
    undefined,
    captcha as never,
    undefined,
    undefined,
    undefined,
    undefined,
    gate,
  );
  return { controller, runTransactional, captcha, quota, geocoding, prisma };
}

function pedido(): CreatePublicOrderDto {
  return {
    clientRequestId: '3f6d5f2a-6f2f-4a3e-9f0e-1c2b3d4e5f60',
    customerName: 'Cliente Teste',
    customerPhone: '11988887777',
    items: [{ productId: 'produto-1', quantity: 1 }],
    fulfillment: 'PICKUP',
    paymentIntent: PublicOrderPaymentIntent.CARD_ON_DELIVERY,
    elapsedMs: 30_000,
  };
}

describe('POST /s/:slug/orders — a loja cortada nao recebe pedido novo', () => {
  it('conta ACTIVE continua enviando pedido (o portao nao fecha quem opera)', async () => {
    const { controller, runTransactional } = buildController(
      TenantLifecycleStatus.ACTIVE,
    );
    const dto = pedido();

    await controller.create(STORE, dto, '203.0.113.7', dto.clientRequestId);

    expect(runTransactional).toHaveBeenCalledTimes(1);
  });

  it.each([
    TenantLifecycleStatus.SUSPENDED,
    TenantLifecycleStatus.INACTIVE,
    TenantLifecycleStatus.ANONYMIZED,
  ])('degrau %s recusa o envio', async (status) => {
    const { controller } = buildController(status);
    const dto = pedido();

    const erro: unknown = await controller
      .create(STORE, dto, '203.0.113.7', dto.clientRequestId)
      .catch((caught: unknown) => caught);

    expect(corpoDe(erro)).toEqual({
      code: PUBLIC_STORE_UNAVAILABLE_CODE,
      message: PUBLIC_STORE_UNAVAILABLE_MESSAGE,
    });
  });

  /**
   * NADA E ESCRITO, E NADA PAGO E GASTO.
   *
   * A recusa cai ANTES do captcha (ida a rede cobrada) e ANTES de
   * `runCriticalPublicCommand` — que e o que reserva a chave de idempotencia e
   * abre a transacao do ticket. Recusar depois deixaria a chave queimada: o
   * mesmo pedido nao poderia ser refeito quando a conta voltasse.
   */
  it('recusa antes do captcha pago e antes de reservar a chave de idempotencia', async () => {
    const { controller, runTransactional, captcha } = buildController(
      TenantLifecycleStatus.SUSPENDED,
    );
    const dto = pedido();

    await expect(
      controller.create(STORE, dto, '203.0.113.7', dto.clientRequestId),
    ).rejects.toBeInstanceOf(PublicStoreUnavailableException);

    expect(runTransactional).not.toHaveBeenCalled();
    expect(captcha.verify).not.toHaveBeenCalled();
  });

  it('assinatura bloqueada tambem recusa o envio', async () => {
    const { controller, runTransactional } = buildController(
      TenantLifecycleStatus.ACTIVE,
      portaoComercialQueBloqueia(),
    );
    const dto = pedido();

    await expect(
      controller.create(STORE, dto, '203.0.113.7', dto.clientRequestId),
    ).rejects.toBeInstanceOf(PublicStoreUnavailableException);
    expect(runTransactional).not.toHaveBeenCalled();
  });

  /**
   * A RECUSA E DISTINTA DE "LOJA FECHADA AGORA", no codigo e no texto.
   *
   * Sem essa separacao quem for depurar leria "fechada" e iria procurar horario
   * de funcionamento numa filial que na verdade perdeu a conta — e a tela do
   * cliente prometeria um horario de volta que nao existe.
   */
  it('nao se confunde com loja fechada: outro codigo e sem hora de volta', () => {
    expect(PUBLIC_STORE_UNAVAILABLE_CODE).toBe('PUBLIC_STORE_UNAVAILABLE');
    expect(PUBLIC_STORE_UNAVAILABLE_MESSAGE).not.toContain('fechada');
    expect(PUBLIC_STORE_UNAVAILABLE_MESSAGE).not.toContain('Voltamos');
  });

  /**
   * A FRASE E O TITULO DA TELA, E TITULO SEM ACENTO E DEFEITO.
   *
   * Esta e a unica frase que o visitante ve quando a loja perdeu a conta —
   * `describeCheckoutFailure` a renderiza como titulo do checkout. Ela nasceu
   * com "nao", "esta", "disponivel", "voce" e "ja": a convencao sem acento do
   * repositorio vale para COMENTARIO, nunca para texto que vai a tela.
   */
  it('a frase do corte e texto de cliente: acentuada de ponta a ponta', () => {
    expect(PUBLIC_STORE_UNAVAILABLE_MESSAGE).toBe(
      'Esta loja não está disponível para pedidos no momento. Se você já fez ' +
        'um pedido por aqui, o link de acompanhamento continua funcionando.',
    );
    expect(PUBLIC_STORE_UNAVAILABLE_MESSAGE).not.toMatch(
      /\b(nao|esta|disponivel|voce|ja)\b/,
    );
  });
});

describe('POST /s/:slug/quote — a loja cortada nao gasta geocoder da plataforma', () => {
  function cotacao(): PublicQuoteDto {
    return {
      fulfillment: 'DELIVERY',
      postalCode: '01310100',
      number: '1000',
    };
  }

  it('conta ACTIVE continua cotando', async () => {
    const { controller, quota } = buildController(TenantLifecycleStatus.ACTIVE);

    await controller.quote(STORE, cotacao()).catch((c: unknown) => c);

    expect(quota.reserve).toHaveBeenCalledTimes(1);
  });

  it('conta suspensa recusa antes da cota paga e antes do geocoder', async () => {
    const { controller, quota, geocoding, prisma } = buildController(
      TenantLifecycleStatus.SUSPENDED,
    );

    const erro: unknown = await controller
      .quote(STORE, cotacao())
      .catch((caught: unknown) => caught);

    expect(corpoDe(erro)).toEqual({
      code: PUBLIC_STORE_UNAVAILABLE_CODE,
      message: PUBLIC_STORE_UNAVAILABLE_MESSAGE,
    });
    expect(quota.reserve).not.toHaveBeenCalled();
    expect(geocoding.resolve).not.toHaveBeenCalled();
    expect(prisma.branchSettings.findFirst).not.toHaveBeenCalled();
  });
});

/**
 * O QUE JA ESTA EM CURSO NAO CAI JUNTO — a decisao do cabecalho de
 * `store-account-gate.ts`, medida.
 *
 * O ticket do link pode estar PAGO antes de a loja olhar. Se o portao morasse
 * no resolvedor ou no guard, ele valeria para as SETE rotas e o 404 levaria
 * junto o acompanhamento de quem ja pagou — a unica janela que essa pessoa tem
 * para o proprio pedido e para o estorno que o job de expiracao vai abrir.
 *
 * ESTE TESTE CONTINUA VERDE COM O PORTAO REMOVIDO, de proposito: ele nao mede a
 * recusa, mede que a recusa NAO alcanca esta rota.
 */
describe('acompanhamento de pedido pago sobrevive a suspensao da conta', () => {
  it('GET /t/:token responde com a conta suspensa', async () => {
    const ticket = {
      id: 'ticket-1',
      status: PublicOrderTicketStatus.PENDING_REVIEW,
      channel: OrderChannel.TAKEAWAY,
      totalCents: 4_500,
      createdAt: new Date('2026-08-29T12:00:00.000Z'),
      reviewedAt: null,
      rejectReason: null,
      orderId: null,
      paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
      releasedToStoreAt: null,
      scheduledFor: null,
    };
    const prisma = {
      publicOrderTicket: { findFirst: jest.fn().mockResolvedValue(ticket) },
      paymentCharge: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'charge-1',
          status: 'PAID',
          paidAt: new Date('2026-08-29T12:01:00.000Z'),
        }),
      },
      refundIntent: { findUnique: jest.fn().mockResolvedValue(null) },
      ...tenantCom(TenantLifecycleStatus.SUSPENDED),
    };
    const assertAcceptsNewOrders = jest.fn();
    const gatePorta = {
      assertAcceptsNewOrders,
    } as unknown as StoreAccountGate;
    const controller = new PublicStoreController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      gatePorta,
    );

    const resposta = await controller.track(STORE, 'token-do-cliente');

    expect(resposta).toBeDefined();
    // A rota que quem pagou usa nao consulta o portao — e por isso ela nao
    // pode ser fechada por ele.
    expect(assertAcceptsNewOrders).not.toHaveBeenCalled();
  });
});
