import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PublicOrderPaymentIntent } from '@prisma/client';
import {
  SYNTHETIC_MONITOR_ADMISSION_ENV,
  SyntheticMonitorAdmission,
} from '../antifraud/synthetic-monitor-admission';
import type { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { PUBLIC_CHECKOUT_CAPTCHA_REQUIRED } from './public-store-error-copy';
import type { ResolvedStore } from './public-store-resolver.service';
import { PublicStoreController } from './public-store.controller';

/**
 * A ADMISSAO DO CANARIO NO `POST /orders` (D6, 02/10/2026).
 *
 * O DEFEITO (X1, 01/10): desde 02:17 UTC o `synthetic-monitor` morria em
 * `PUBLIC_CHECKOUT_CAPTCHA_REQUIRED` a cada ciclo — o robo nao resolve
 * Turnstile — e por mais de treze horas nada provou que um pedido entrava.
 *
 * O QUE ESTE ARQUIVO PRENDE, contra o controller de verdade:
 *
 *   1. admitido, o captcha NAO e chamado (nem a ida paga a Cloudflare) e o
 *      pedido segue para o servico com o corpo intacto;
 *   2. segredo errado, outra loja, Pix/cartao online, agendado e env
 *      ausente produzem EXATAMENTE a recusa de quem nao mandou o cabecalho;
 *   3. a admissao troca SO o veredito: a exigencia de conta da filial
 *      continua recusando o robo admitido.
 */

const SECRET = 'segredo-do-canario-'.padEnd(64, '7');
const SENTINELA = 'monitorsintetico';
const REQUEST_ID = '2e0b7f0e-4a51-4bb8-8f3e-0d8b7f1e9a21';

const store = (slug = SENTINELA): ResolvedStore =>
  ({
    tenantId: 'tenant-sentinela',
    branchId: 'branch-sentinela',
    slug,
    name: 'MaWall Synthetic Sandbox',
    logoUrl: null,
    timezone: 'America/Sao_Paulo',
    currency: 'BRL',
  }) as ResolvedStore;

function pedido(
  extra: Partial<CreatePublicOrderDto> = {},
): CreatePublicOrderDto {
  return {
    clientRequestId: REQUEST_ID,
    customerName: 'MaWall Synthetic Monitor',
    customerPhone: '11900000000',
    items: [{ productId: 'produto-1', quantity: 1 }],
    fulfillment: 'PICKUP',
    paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
    elapsedMs: 5_000,
    ...extra,
  };
}

function montar(
  options: {
    admissionEnv?: Record<string, unknown>;
    requireAccount?: boolean;
  } = {},
) {
  const admissionEnv = options.admissionEnv ?? {
    [SYNTHETIC_MONITOR_ADMISSION_ENV.secret]: SECRET,
    [SYNTHETIC_MONITOR_ADMISSION_ENV.storeSlug]: SENTINELA,
  };
  const config = {
    get: (key: string) =>
      ({
        NODE_ENV: 'test',
        PUBLIC_STORE_ENABLED: 'true',
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_PICKUP: 'true',
        DELIVERY_ENABLED: 'true',
        PUBLIC_DELIVERY: 'true',
        PUBLIC_PIX_ONLINE: 'true',
        PUBLIC_CARD_ONLINE: 'true',
        /*
         * Login de cliente DISPONIVEL na plataforma (onda R1, X8): sem ele a
         * exigencia de conta nao vale e o pedido seguiria como visitante —
         * o teste abaixo mede a exigencia VALENDO.
         */
        PUBLIC_CUSTOMER_PASSWORD_LOGIN: 'true',
        PUBLIC_CHECKOUT_CAPTCHA_PROVIDER: 'turnstile',
        PUBLIC_CHECKOUT_CAPTCHA_SECRET: 'segredo-de-teste',
        PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY: 'site-key-teste',
        PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES: 'pedir.mawall.test',
        ...admissionEnv,
      })[key],
  } as ConfigService;
  const runTransactional = jest.fn(
    async (opts: {
      executePrecondition?: () => void | Promise<void>;
      handler: () => Promise<unknown>;
    }) => {
      await opts.executePrecondition?.();
      return opts.handler();
    },
  );
  const orders = {
    create: jest.fn().mockResolvedValue({ status: 'PENDING_REVIEW' }),
    serializePublicReceipt: jest.fn(),
    replayPublicReceipt: jest.fn(),
    cobrarCartaoSeNecessario: jest
      .fn()
      .mockImplementation((_s: unknown, receipt: unknown) => receipt),
    emitirPixSeNecessario: jest
      .fn()
      .mockImplementation((_s: unknown, receipt: unknown) => receipt),
  };
  const prisma = {
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({
        publicRequireCustomerAccountBeforePayment:
          options.requireAccount ?? false,
        publicCustomerLoginEnabled: true,
      }),
    },
  };
  // O captcha LIGADO, e o robo sem token: `verify` responderia `failed`.
  const captcha = {
    enabled: true,
    verify: jest.fn().mockResolvedValue('failed'),
  };
  const controller = new PublicStoreController(
    {} as never,
    orders as never,
    {} as never,
    {} as never,
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    config,
    { runTransactional } as never,
    undefined, // funnel
    captcha as never,
    undefined, // attempts
    undefined, // cardProviders
    undefined, // pixProviders
    undefined, // telemetry
    undefined, // account gate (default aberto)
    undefined, // vitrine
    undefined, // customerSessions
    undefined, // trackingV5
    undefined, // orderContexts
    new SyntheticMonitorAdmission(config),
  );
  return { controller, captcha, orders };
}

async function codigoDaRecusa(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return (error as { getResponse(): unknown }).getResponse();
  }
  throw new Error('esperava recusa');
}

describe('POST /orders — admissao do canario no lugar do captcha (D6)', () => {
  let log: jest.SpyInstance;
  beforeEach(() => {
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });
  afterEach(() => log.mockRestore());

  it('o canario na sentinela e admitido sem chamar o captcha, e o corpo segue intacto', async () => {
    const { controller, captcha, orders } = montar();
    const dto = pedido();

    await controller.create(
      store(),
      dto,
      '198.51.100.9',
      REQUEST_ID,
      undefined,
      undefined,
      SECRET,
    );

    expect(captcha.verify).not.toHaveBeenCalled();
    expect(orders.create).toHaveBeenCalledTimes(1);
    // O servico recebe o MESMO dto: isca, tempo minimo e tetos rodam la
    // dentro sem saber que a admissao existiu.
    expect((orders.create.mock.calls as unknown[][])[0][1]).toBe(dto);
    expect(
      (log.mock.calls as unknown[][]).some((call) =>
        String(call[0]).includes('synthetic_monitor.admitted'),
      ),
    ).toBe(true);
  });

  it('sem o cabecalho, a mesma requisicao e recusada pelo captcha (o estado de 01/10)', async () => {
    const { controller, captcha, orders } = montar();
    const recusa = await codigoDaRecusa(
      controller.create(store(), pedido(), '198.51.100.9', REQUEST_ID),
    );
    expect(recusa).toMatchObject({ code: PUBLIC_CHECKOUT_CAPTCHA_REQUIRED });
    expect(captcha.verify).toHaveBeenCalledTimes(1);
    expect(orders.create).not.toHaveBeenCalled();
  });

  it.each([
    ['segredo errado', store(), pedido(), `${SECRET}x`],
    [
      'outra loja com o segredo certo',
      store('loja-de-verdade'),
      pedido(),
      SECRET,
    ],
    [
      'Pix online na sentinela',
      store(),
      pedido({ paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE }),
      SECRET,
    ],
    [
      'cartao online na sentinela',
      store(),
      pedido({ paymentIntent: PublicOrderPaymentIntent.CARD_ONLINE }),
      SECRET,
    ],
    [
      'pedido agendado na sentinela',
      store(),
      pedido({ scheduledFor: '2026-10-03T15:00:00.000Z' }),
      SECRET,
    ],
    // Lista POSITIVA (achado m3, 02/10/2026): o que o robo nunca manda nao
    // passa, mesmo pagando na entrega.
    [
      'cartao na entrega na sentinela',
      store(),
      pedido({ paymentIntent: PublicOrderPaymentIntent.CARD_ON_DELIVERY }),
      SECRET,
    ],
    [
      'Pix na entrega na sentinela',
      store(),
      pedido({ paymentIntent: PublicOrderPaymentIntent.PIX_ON_DELIVERY }),
      SECRET,
    ],
    [
      'entrega na sentinela',
      store(),
      pedido({ fulfillment: 'DELIVERY' }),
      SECRET,
    ],
  ])(
    '%s: recusa IDENTICA a de quem nao mandou o cabecalho',
    async (_label, loja, dto, header) => {
      const semCabecalho = montar();
      const esperado = await codigoDaRecusa(
        semCabecalho.controller.create(loja, dto, '198.51.100.9', REQUEST_ID),
      );

      const { controller, captcha, orders } = montar();
      const recusa = await codigoDaRecusa(
        controller.create(
          loja,
          dto,
          '198.51.100.9',
          REQUEST_ID,
          undefined,
          undefined,
          header,
        ),
      );

      expect(recusa).toEqual(esperado);
      expect(recusa).toMatchObject({ code: PUBLIC_CHECKOUT_CAPTCHA_REQUIRED });
      expect(captcha.verify).toHaveBeenCalledTimes(1);
      expect(orders.create).not.toHaveBeenCalled();
      expect(
        (log.mock.calls as unknown[][]).some((call) =>
          String(call[0]).includes('synthetic_monitor.admitted'),
        ),
      ).toBe(false);
    },
  );

  it('env ausente: a admissao nao existe e o segredo "certo" nao abre nada', async () => {
    const { controller, captcha } = montar({ admissionEnv: {} });
    const recusa = await codigoDaRecusa(
      controller.create(
        store(),
        pedido(),
        '198.51.100.9',
        REQUEST_ID,
        undefined,
        undefined,
        SECRET,
      ),
    );
    expect(recusa).toMatchObject({ code: PUBLIC_CHECKOUT_CAPTCHA_REQUIRED });
    expect(captcha.verify).toHaveBeenCalledTimes(1);
  });

  it('troca SO o veredito: a exigencia de conta da filial continua recusando o robo admitido', async () => {
    const { controller, captcha, orders } = montar({ requireAccount: true });
    const recusa = await codigoDaRecusa(
      controller.create(
        store(),
        pedido(),
        '198.51.100.9',
        REQUEST_ID,
        undefined,
        undefined,
        SECRET,
      ),
    );
    expect(captcha.verify).not.toHaveBeenCalled();
    expect(recusa).toMatchObject({ code: 'CUSTOMER_SESSION_REQUIRED' });
    expect(orders.create).not.toHaveBeenCalled();
  });
});
