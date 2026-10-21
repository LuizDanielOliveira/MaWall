import { ConfigService } from '@nestjs/config';
import { goldenJson } from '../../test/provider-harness';
import type { PrismaService } from '../database/prisma.service';
import type { SecretResolverService } from '../secrets/secret-resolver.service';
import { MercadoPagoPointOrdersRegistry } from './mercadopago-point-orders.registry';
import { IntegrationAdapterError } from '../integrations/contracts/integration-adapter';
import {
  MercadoPagoPointOrdersClient,
  POINT_ORDER_EXPIRATION,
  buildPointOrderBody,
  chaveDeCancelamento,
  classificarRecusa,
  codigoDoProvedor,
  descricaoDaOrder,
  lerOrderDoProvedor,
  listarTodosOsTerminais,
  type PointOrderCharge,
  type PointOrderDevice,
} from './mercadopago-point-orders.client';
import type { MercadoPagoCredential } from './mercadopago.client';
import {
  POINT_ORDER_ERROR_KINDS,
  PointOrderError,
  orderVivaDoEco,
  traduzErroDaMaquininha,
  type CreatePointOrder,
  type PointOrderErrorKind,
  type PointOrderTarget,
} from './point-orders.port';
import {
  PointTerminalUnavailableError,
  pointUnavailable,
} from './point-terminal.port';
import {
  FakeMercadoPagoOrdersTransport,
  type EntradaDeOrders,
  type RoteiroDeOrders,
} from './testing/fake-mercadopago-orders.transport';

/**
 * PROVA DE ADAPTER DA API DE ORDERS (ADP) — o que sai pela rede, em que
 * unidade, com que chave, e o que volta como desfecho ou como um dos dez erros.
 *
 * NADA AQUI FOI MEDIDO CONTRA O PROVEDOR. Os corpos de resposta sao os goldens
 * de `test/fixtures/providers/mercadopago-orders/`, copiados ou adaptados da
 * documentacao (cada arquivo diz qual). O valor destes casos e fixar o
 * mapeamento contra o contrato PUBLICADO: quando o simulador (PK-01) corrigir
 * uma linha, ela muda num lugar so e o resto continua provado.
 *
 * O fio e o duble compartilhado `FakeMercadoPagoOrdersTransport`, que guarda a
 * idempotencia do provedor na criacao: e ele que deixa provar que a repeticao
 * do POST acha a order da resposta perdida em vez de criar outra.
 */

const CONTA = '516844801';
const TOKEN = 'TEST-token-da-filial-nao-pode-vazar';
const APARELHO = 'NEWLAND_N950__SBX0000001';
const COBRANCA = '7f3c2a10-5b1e-4c8d-9a2f-0e6d4b3c2a11';

type Golden = { status: number; body: unknown };

function golden(nome: string): Golden {
  return goldenJson<Golden>('mercadopago-orders', nome);
}

function credencial(
  environment: 'sandbox' | 'production' = 'sandbox',
): Pick<MercadoPagoCredential, 'accessToken' | 'accountRef' | 'environment'> {
  return { accessToken: TOKEN, accountRef: CONTA, environment };
}

function cliente(
  roteiro: RoteiroDeOrders,
  opcoes: {
    environment?: 'sandbox' | 'production';
    platformId?: string | null;
  } = {},
) {
  const http = new FakeMercadoPagoOrdersTransport(roteiro);
  const client = new MercadoPagoPointOrdersClient(
    credencial(opcoes.environment),
    http,
    { platformId: opcoes.platformId ?? null },
  );
  return { http, client };
}

/** A order que o provedor devolveria para `pedido`, no formato do golden. */
function orderCriadaPara(
  pedido: CreatePointOrder,
  extra: Record<string, unknown> = {},
) {
  const base = golden('create-201.json').body as Record<string, unknown>;
  return {
    ...base,
    external_reference: pedido.chargeId,
    config: {
      point: { terminal_id: pedido.deviceId, print_on_terminal: 'no_ticket' },
      payment_method: { default_type: 'debit_card' },
    },
    transactions: {
      payments: [
        {
          id: 'PAY01J67CQQH5904WDBVZEM4JMEP3',
          amount: (pedido.amountCents / 100).toFixed(2),
          status: 'created',
        },
      ],
    },
    ...extra,
  };
}

const DEBITO: CreatePointOrder = {
  chargeId: COBRANCA,
  amountCents: 5400,
  kind: 'debit',
  installments: 1,
  deviceId: APARELHO,
  family: 'SMART',
  printOnTerminal: false,
  description: { branch: 'Centro', target: { kind: 'TABLE', code: '12' } },
};

function cobrancaDe(pedido: CreatePointOrder): PointOrderCharge {
  return {
    id: pedido.chargeId,
    amountCents: pedido.amountCents,
    kind: pedido.kind,
    installments: pedido.installments,
    description: pedido.description,
    expiration: pedido.expiration,
  };
}

function aparelhoDe(pedido: CreatePointOrder): PointOrderDevice {
  return {
    deviceId: pedido.deviceId,
    family: pedido.family,
    printOnTerminal: pedido.printOnTerminal,
  };
}

async function erroDe(promessa: Promise<unknown>): Promise<PointOrderError> {
  try {
    await promessa;
  } catch (error) {
    if (error instanceof PointOrderError) return error;
    throw new Error(`esperava PointOrderError, veio ${String(error)}`, {
      cause: error,
    });
  }
  throw new Error('esperava uma recusa e a chamada deu certo');
}

function corpoEnviado(http: FakeMercadoPagoOrdersTransport, indice = 0) {
  return http.calls[indice]?.body ?? '';
}

// ---------------------------------------------------------------------------

describe('corpo canonico da order — byte a byte', () => {
  it('o debito da mesa 12 sai exatamente assim, com o valor em reais em texto', () => {
    expect(buildPointOrderBody(cobrancaDe(DEBITO), aparelhoDe(DEBITO))).toBe(
      '{"type":"point",' +
        `"external_reference":"${COBRANCA}",` +
        '"expiration_time":"PT5M",' +
        '"description":"MaWall Centro Mesa 12",' +
        '"transactions":{"payments":[{"amount":"54.00"}]},' +
        '"config":{"point":{"terminal_id":"NEWLAND_N950__SBX0000001","print_on_terminal":"no_ticket"},' +
        '"payment_method":{"default_type":"debit_card"}}}',
    );
  });

  it('credito 3x na Pro pre-escolhe as parcelas com juros da loja, e imprime a via', () => {
    const corpo = buildPointOrderBody(
      { ...cobrancaDe(DEBITO), kind: 'credit', installments: 3 },
      {
        deviceId: 'PAX_A910__SBX0000002',
        family: 'PRO',
        printOnTerminal: true,
      },
      { platformId: 'dev_1234567890' },
    );
    expect(corpo).toBe(
      '{"type":"point",' +
        `"external_reference":"${COBRANCA}",` +
        '"expiration_time":"PT5M",' +
        '"description":"MaWall Centro Mesa 12",' +
        '"transactions":{"payments":[{"amount":"54.00"}]},' +
        '"config":{"point":{"terminal_id":"PAX_A910__SBX0000002","print_on_terminal":"seller_ticket"},' +
        '"payment_method":{"default_type":"credit_card","default_installments":3,"installments_cost":"seller"}},' +
        '"integration_data":{"platform_id":"dev_1234567890"}}',
    );
  });

  it.each([
    ['Smart, 3x', 'SMART' as const, 3],
    ['familia desconhecida, 3x', null, 3],
    ['Pro, 1x', 'PRO' as const, 1],
  ])(
    'credito (%s) manda so o tipo: parcela pre-escolhida e so Pro com mais de 1',
    (_caso, family, installments) => {
      const corpo = JSON.parse(
        buildPointOrderBody(
          { ...cobrancaDe(DEBITO), kind: 'credit', installments },
          { ...aparelhoDe(DEBITO), family },
        ),
      ) as { config: { payment_method: Record<string, unknown> } };
      expect(corpo.config.payment_method).toEqual({
        default_type: 'credit_card',
      });
    },
  );

  it('na mao (debito e credito) o default_type vai sempre; so `any` o omite', () => {
    const tipos = (['debit', 'credit', 'any'] as const).map((kind) => {
      const corpo = JSON.parse(
        buildPointOrderBody(
          { ...cobrancaDe(DEBITO), kind },
          aparelhoDe(DEBITO),
        ),
      ) as { config: { payment_method?: { default_type?: string } } };
      return corpo.config.payment_method?.default_type ?? null;
    });
    expect(tipos).toEqual(['debit_card', 'credit_card', null]);
  });

  it('o prazo da fila (PT15M) vai no corpo; o resto e o mesmo da cobranca na mao', () => {
    const naMao = buildPointOrderBody(cobrancaDe(DEBITO), aparelhoDe(DEBITO));
    const daFila = buildPointOrderBody(
      { ...cobrancaDe(DEBITO), expiration: 'PT15M' },
      aparelhoDe(DEBITO),
    );
    expect(daFila).toBe(
      '{"type":"point",' +
        `"external_reference":"${COBRANCA}",` +
        '"expiration_time":"PT15M",' +
        '"description":"MaWall Centro Mesa 12",' +
        '"transactions":{"payments":[{"amount":"54.00"}]},' +
        '"config":{"point":{"terminal_id":"NEWLAND_N950__SBX0000001","print_on_terminal":"no_ticket"},' +
        '"payment_method":{"default_type":"debit_card"}}}',
    );
    // Os dois prazos sao os unicos bytes que mudam entre os dois corpos.
    expect(daFila.replace('"PT15M"', '"PT5M"')).toBe(naMao);
  });

  it('`any` na fila: sem payment_method nenhum (nem `{}`), prazo de 15 min, byte a byte', () => {
    const corpo = buildPointOrderBody(
      { ...cobrancaDe(DEBITO), kind: 'any', expiration: 'PT15M' },
      { ...aparelhoDe(DEBITO), printOnTerminal: true },
      { platformId: 'dev_1234567890' },
    );
    expect(corpo).toBe(
      '{"type":"point",' +
        `"external_reference":"${COBRANCA}",` +
        '"expiration_time":"PT15M",' +
        '"description":"MaWall Centro Mesa 12",' +
        '"transactions":{"payments":[{"amount":"54.00"}]},' +
        '"config":{"point":{"terminal_id":"NEWLAND_N950__SBX0000001","print_on_terminal":"seller_ticket"}},' +
        '"integration_data":{"platform_id":"dev_1234567890"}}',
    );
    expect(corpo).not.toContain('default_type');
    expect(corpo).not.toContain('payment_method');
  });

  it('`any` numa Pro nao pre-escolhe parcela: as parcelas o cliente escolhe no aparelho', () => {
    const corpo = buildPointOrderBody(
      { ...cobrancaDe(DEBITO), kind: 'any' },
      {
        deviceId: 'PAX_A910__SBX0000002',
        family: 'PRO',
        printOnTerminal: false,
      },
    );
    expect(corpo).toBe(
      '{"type":"point",' +
        `"external_reference":"${COBRANCA}",` +
        '"expiration_time":"PT5M",' +
        '"description":"MaWall Centro Mesa 12",' +
        '"transactions":{"payments":[{"amount":"54.00"}]},' +
        '"config":{"point":{"terminal_id":"PAX_A910__SBX0000002","print_on_terminal":"no_ticket"}}}',
    );
  });

  it('prazo omitido e prazo PT5M dao o MESMO corpo (a repeticao nao vira 409)', () => {
    expect(
      buildPointOrderBody(
        { ...cobrancaDe(DEBITO), expiration: POINT_ORDER_EXPIRATION },
        aparelhoDe(DEBITO),
      ),
    ).toBe(
      buildPointOrderBody(
        { ...cobrancaDe(DEBITO), expiration: undefined },
        aparelhoDe(DEBITO),
      ),
    );
  });

  it.each([['PT30S'], ['PT90S'], ['PT1H30M'], ['PT3H']])(
    'prazo %s, dentro de PT30S..PT3H, sai como veio',
    (expiration) => {
      const corpo = JSON.parse(
        buildPointOrderBody(
          { ...cobrancaDe(DEBITO), expiration },
          aparelhoDe(DEBITO),
        ),
      ) as { expiration_time: string };
      expect(corpo.expiration_time).toBe(expiration);
    },
  );

  it('a mesma cobranca gera a mesma string em toda repeticao, e o prazo e o local', () => {
    const corpos = new Set(
      Array.from({ length: 5 }, () =>
        buildPointOrderBody(cobrancaDe(DEBITO), aparelhoDe(DEBITO), {
          platformId: 'dev_1234567890',
        }),
      ),
    );
    expect(corpos.size).toBe(1);
    expect(POINT_ORDER_EXPIRATION).toBe('PT5M');
  });

  it('platform_id torto fica fora do corpo em vez de derrubar a cobranca', () => {
    const corpo = buildPointOrderBody(cobrancaDe(DEBITO), aparelhoDe(DEBITO), {
      platformId: 'dev 123; DROP',
    });
    expect(corpo).not.toContain('integration_data');
  });

  it('a estrutura e a do exemplo de criar order da referencia (R1)', () => {
    // O exemplo de R1: credito 6x pela loja, R$ 50,00, sem via, no aparelho
    // virtual. So a descricao e o prazo sao nossos.
    const nosso = JSON.parse(
      buildPointOrderBody(
        {
          id: 'ext_ref_1234',
          amountCents: 5000,
          kind: 'credit',
          installments: 6,
          description: {
            branch: 'Centro',
            target: { kind: 'BILL', billId: 'ext_ref_1234' },
          },
        },
        { deviceId: APARELHO, family: 'PRO', printOnTerminal: false },
        { platformId: 'dev_1234567890' },
      ),
    ) as Record<string, unknown>;
    const doc = golden('create-201.json').body as Record<string, unknown>;
    expect(nosso.type).toBe(doc.type);
    expect(nosso.external_reference).toBe(doc.external_reference);
    expect(nosso.config).toEqual(doc.config);
    expect(nosso.transactions).toEqual({ payments: [{ amount: '50.00' }] });
  });

  it('descricao: "MaWall <filial> <alvo>", sem controle e ate 150 caracteres', () => {
    expect(
      descricaoDaOrder({
        branch: '  Centro\n',
        target: { kind: 'TABLE', code: ' 12\t' },
      }),
    ).toBe('MaWall Centro Mesa 12');
    expect(
      descricaoDaOrder({
        branch: 'Centro',
        target: { kind: 'BILL', billId: COBRANCA },
      }),
    ).toBe('MaWall Centro Conta 7F3C2A');
    // Quem encolhe e a filial: o alvo, que identifica a cobranca, sai inteiro.
    const acento = '\u00e1';
    const longa = descricaoDaOrder({
      branch: acento.repeat(200),
      target: { kind: 'TABLE', code: 'A3' },
    });
    expect(longa).toHaveLength(150);
    expect(longa.startsWith(`MaWall ${acento}`)).toBe(true);
    expect(longa.endsWith(`${acento} Mesa A3`)).toBe(true);
  });

  it('descricao com emoji: o teto conta unidades UTF-16 e nao parte um emoji ao meio', () => {
    // Cada emoji vale DOIS em UTF-16. Contando por ponto de codigo, 200 deles
    // dariam 150 "caracteres" e 280 unidades; o provedor pode contar assim.
    const emoji = '\u{1F525}';
    const descricao = descricaoDaOrder({
      branch: emoji.repeat(200),
      target: { kind: 'TABLE', code: '12' },
    });
    expect(descricao.length).toBeLessThanOrEqual(150);
    expect(descricao.endsWith(' Mesa 12')).toBe(true);
    // A folga e 150 - 7 ("MaWall ") - 8 (" Mesa 12") = 135: cabem 67 emojis.
    expect(descricao).toBe(`MaWall ${emoji.repeat(67)} Mesa 12`);
    // Nenhuma metade de par substituto sobrou.
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(descricao)).toBe(false);
  });

  it.each([
    ['nome de pessoa', 'Joao'],
    ['nome com espaco', 'Mesa do Joao'],
    ['nome e numero', 'Joao 12'],
    ['codigo longo demais', 'VARANDA123'],
    ['so simbolo', '--'],
  ])(
    'codigo de mesa com cara de nome (%s) e neutralizado: sai so "Mesa"',
    (_caso, code) => {
      const descricao = descricaoDaOrder({
        branch: 'Centro',
        target: { kind: 'TABLE', code },
      });
      expect(descricao).toBe('MaWall Centro Mesa');
      const corpo = buildPointOrderBody(
        {
          ...cobrancaDe(DEBITO),
          description: { branch: 'Centro', target: { kind: 'TABLE', code } },
        },
        aparelhoDe(DEBITO),
      );
      expect(corpo).not.toContain('Joao');
      expect(corpo).not.toContain('VARANDA');
    },
  );

  it.each([['12'], ['A3'], ['VIP-2'], ['B12']])(
    'codigo de mesa %s passa como esta',
    (code) => {
      expect(
        descricaoDaOrder({ branch: 'Centro', target: { kind: 'TABLE', code } }),
      ).toBe(`MaWall Centro Mesa ${code}`);
    },
  );

  it('alvo fora do tipo (texto livre com nome) e recusado antes da rede', () => {
    const livre = 'Joao da Silva' as unknown as PointOrderTarget;
    let erro: unknown;
    try {
      buildPointOrderBody(
        {
          ...cobrancaDe(DEBITO),
          description: { branch: 'Centro', target: livre },
        },
        aparelhoDe(DEBITO),
      );
    } catch (error) {
      erro = error;
    }
    expect(erro).toBeInstanceOf(PointOrderError);
    expect((erro as PointOrderError).origin).toBe('PREFLIGHT');
  });

  it('o alvo de conta vem so do id: nenhum texto livre chega ao extrato', () => {
    // O tipo do alvo e fechado; mesmo um objeto forjado com nome de pessoa nos
    // campos que nao existem nao muda nada no corpo.
    const forjado = {
      kind: 'BILL',
      billId: 'b1c2d3e4-0000',
      name: 'Joao da Silva',
    } as unknown as { kind: 'BILL'; billId: string };
    expect(descricaoDaOrder({ branch: 'Centro', target: forjado })).toBe(
      'MaWall Centro Conta B1C2D3',
    );
  });

  it.each<[string, Partial<PointOrderCharge>, Partial<PointOrderDevice>]>([
    ['id com espaco', { id: 'ch 1' }, {}],
    ['id maior que 64', { id: 'a'.repeat(65) }, {}],
    ['valor zero', { amountCents: 0 }, {}],
    ['valor fracionado', { amountCents: 54.5 }, {}],
    ['valor acima do teto', { amountCents: 100_000_001 }, {}],
    ['debito parcelado', { kind: 'debit', installments: 2 }, {}],
    ['credito em 13x', { kind: 'credit', installments: 13 }, {}],
    ['credito em 0x', { kind: 'credit', installments: 0 }, {}],
    ['`any` parcelado', { kind: 'any', installments: 3 }, {}],
    ['tipo fora do vocabulario', { kind: 'pix' as unknown as 'any' }, {}],
    ['prazo abaixo de PT30S', { expiration: 'PT29S' }, {}],
    ['prazo acima de PT3H', { expiration: 'PT3H1S' }, {}],
    ['prazo em dias', { expiration: 'P1D' }, {}],
    ['prazo sem PT', { expiration: '15M' }, {}],
    ['prazo com zero a esquerda', { expiration: 'PT015M' }, {}],
    ['prazo com componente zerado', { expiration: 'PT0H15M' }, {}],
    ['prazo em minusculas', { expiration: 'PT15m' }, {}],
    ['prazo com espaco', { expiration: 'PT15M ' }, {}],
    ['prazo vazio', { expiration: '' }, {}],
    ['so PT', { expiration: 'PT' }, {}],
    ['aparelho com barra', {}, { deviceId: 'NEWLAND/../x' }],
  ])('recusa antes da rede: %s', (_caso, cobranca, aparelho) => {
    let erro: unknown;
    try {
      buildPointOrderBody(
        { ...cobrancaDe(DEBITO), ...cobranca },
        { ...aparelhoDe(DEBITO), ...aparelho },
      );
    } catch (error) {
      erro = error;
    }
    expect(erro).toBeInstanceOf(PointOrderError);
    const recusa = erro as PointOrderError;
    expect(recusa.kind).toBe('REJECTED');
    expect(recusa.origin).toBe('PREFLIGHT');
    expect(recusa.neverDispatched).toBe(true);
  });
});

describe('criar order — chave, unidade e resposta perdida', () => {
  it('POST /v1/orders com X-Idempotency-Key = id da cobranca e o corpo canonico', async () => {
    const { http, client } = cliente({
      criarOrder: [{ status: 201, body: orderCriadaPara(DEBITO) }],
    });
    const order = await client.createOrder(DEBITO);

    const [enviado] = http.calls;
    expect(enviado.method).toBe('POST');
    expect(enviado.url).toBe('https://api.mercadopago.com/v1/orders');
    expect(enviado.headers?.['X-Idempotency-Key']).toBe(COBRANCA);
    expect(enviado.headers?.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(enviado.body).toBe(
      buildPointOrderBody(cobrancaDe(DEBITO), aparelhoDe(DEBITO)),
    );
    expect(order.status).toBe('created');
    expect(order.externalReference).toBe(COBRANCA);
    expect(order.payment?.amountCents).toBe(5400);
  });

  it.each([
    [1129, '11.29'],
    [7, '0.07'],
    [100_000_000, '1000000.00'],
  ])(
    '%i centavos saem como "%s", em texto e nao numero',
    async (cents, reais) => {
      const pedido = { ...DEBITO, amountCents: cents };
      const { http, client } = cliente({
        criarOrder: [{ status: 201, body: orderCriadaPara(pedido) }],
      });
      await client.createOrder(pedido);
      const corpo = JSON.parse(corpoEnviado(http)) as {
        transactions: { payments: Array<{ amount: unknown }> };
      };
      expect(corpo.transactions.payments[0].amount).toBe(reais);
    },
  );

  it('a resposta do golden de criar (R1) volta como order criada', async () => {
    const pedido: CreatePointOrder = {
      chargeId: 'ext_ref_1234',
      amountCents: 5000,
      kind: 'credit',
      installments: 6,
      deviceId: APARELHO,
      family: 'PRO',
      printOnTerminal: false,
      description: {
        branch: 'Centro',
        target: { kind: 'BILL', billId: 'ext_ref_1234' },
      },
    };
    const { client } = cliente({ criarOrder: [golden('create-201.json')] });
    const order = await client.createOrder(pedido);
    expect(order).toEqual({
      orderId: 'ORD00001111222233334444555566',
      status: 'created',
      statusDetail: 'created',
      version: null,
      externalReference: 'ext_ref_1234',
      terminalId: APARELHO,
      createdAt: '2024-09-10T14:26:42.109Z',
      expiresAt: '2024-09-10T14:42:42.109Z',
      payment: {
        transactionId: 'PAY01J67CQQH5904WDBVZEM4JMEP3',
        referenceId: null,
        amountCents: 5000,
        paidCents: null,
        refundedCents: null,
        status: 'created',
        statusDetail: null,
        methodId: null,
        methodType: null,
        installments: null,
        last4: null,
      },
    });
  });

  it('[S26] resposta perdida: o POST identico com a mesma chave acha a order, sem criar outra', async () => {
    const criada = orderCriadaPara(DEBITO, {
      id: 'ORD01JYH1Z1YJN4HZ8J3Q0RB3YP6D',
    });
    const { http, client } = cliente({
      criarOrder: [{ kind: 'create-and-drop', body: criada }],
    });

    const perdida = await erroDe(client.createOrder(DEBITO));
    expect(perdida.kind).toBe('TRANSIENT');
    expect(perdida.origin).toBe('TRANSPORT');
    // Saiu para o fio: nao ha garantia de que nada foi criado.
    expect(perdida.neverDispatched).toBe(false);

    const achada = await client.createOrder(DEBITO);
    expect(achada.orderId).toBe('ORD01JYH1Z1YJN4HZ8J3Q0RB3YP6D');

    const envios = http.callsTo('criarOrder');
    expect(envios).toHaveLength(2);
    expect(envios[1].body).toBe(envios[0].body);
    expect(envios[1].headers?.['X-Idempotency-Key']).toBe(
      envios[0].headers?.['X-Idempotency-Key'],
    );
  });

  it('cobranca da fila (`any`, PT15M): o corpo do fio e o canonico, e a repeticao com a resposta perdida acha a mesma order', async () => {
    const daFila: CreatePointOrder = {
      ...DEBITO,
      kind: 'any',
      expiration: 'PT15M',
    };
    const criada = orderCriadaPara(daFila, {
      id: 'ORD01JYH1Z1YJN4HZ8J3Q0RBFILA1',
      expiration_time: 'PT15M',
      config: {
        point: { terminal_id: APARELHO, print_on_terminal: 'no_ticket' },
      },
    });
    const { http, client } = cliente({
      criarOrder: [{ kind: 'create-and-drop', body: criada }],
    });

    const perdida = await erroDe(client.createOrder(daFila));
    expect(perdida.origin).toBe('TRANSPORT');
    const achada = await client.createOrder(daFila);

    const envios = http.callsTo('criarOrder');
    expect(envios).toHaveLength(2);
    expect(envios[0].body).toBe(
      buildPointOrderBody(cobrancaDe(daFila), aparelhoDe(daFila)),
    );
    expect(envios[0].body).toContain('"expiration_time":"PT15M"');
    expect(envios[0].body).not.toContain('default_type');
    expect(envios[1].body).toBe(envios[0].body);
    expect(achada.orderId).toBe('ORD01JYH1Z1YJN4HZ8J3Q0RBFILA1');
    // O vencimento lido e o do prazo que foi: created_date + 15 min.
    expect(achada.createdAt).toBe('2024-09-10T14:26:42.109Z');
    expect(achada.expiresAt).toBe('2024-09-10T14:41:42.109Z');
  });

  it('a mesma cobranca com outro prazo e outro corpo: a chave reusada vira conflito, nunca uma segunda order', async () => {
    const { http, client } = cliente({
      criarOrder: [{ status: 201, body: orderCriadaPara(DEBITO) }],
    });
    await client.createOrder(DEBITO);
    const conflito = await erroDe(
      client.createOrder({ ...DEBITO, expiration: 'PT15M' }),
    );
    expect(conflito.kind).toBe('IDEMPOTENCY_CONFLICT');
    expect(conflito.providerCode).toBe('idempotency_key_already_used');
    expect(conflito.order).toBeNull();
    expect(http.callsTo('criarOrder')).toHaveLength(2);
  });

  it('a mesma chave com outro corpo e conflito de idempotencia, e nao uma order nova', async () => {
    const { client } = cliente({
      criarOrder: [{ status: 201, body: orderCriadaPara(DEBITO) }],
    });
    await client.createOrder(DEBITO);
    const conflito = await erroDe(
      client.createOrder({ ...DEBITO, amountCents: 5500 }),
    );
    expect(conflito.kind).toBe('IDEMPOTENCY_CONFLICT');
    expect(conflito.httpStatus).toBe(409);
    expect(conflito.providerCode).toBe('idempotency_key_already_used');
    // O 409 nao criou nada: nao ha order viva atras dele (transicao 10).
    expect(conflito.order).toBeNull();
    expect(orderVivaDoEco(conflito)).toBeNull();
  });

  it.each([
    [
      'outra referencia',
      { external_reference: 'outra-cobranca' },
      'outra-cobranca',
      APARELHO,
      5400,
    ],
    [
      'outro aparelho',
      { config: { point: { terminal_id: 'PAX_A910__X1' } } },
      COBRANCA,
      'PAX_A910__X1',
      5400,
    ],
    [
      'outro valor',
      {
        transactions: {
          payments: [{ id: 'PAY1', amount: '55.00', status: 'created' }],
        },
      },
      COBRANCA,
      APARELHO,
      5500,
    ],
  ])(
    'a chave devolveu uma order que nao e desta cobranca (%s): recusa, com a order viva dentro do erro',
    async (_caso, extra, referencia, terminal, centavos) => {
      const viva = 'ORD01JYH1Z1YJN4HZ8J3Q0RB3ECO1';
      const { client } = cliente({
        criarOrder: [
          {
            status: 201,
            body: orderCriadaPara(DEBITO, { id: viva, ...extra }),
          },
        ],
      });
      const erro = await erroDe(client.createOrder(DEBITO));
      expect(erro.kind).toBe('IDEMPOTENCY_CONFLICT');
      expect(erro.origin).toBe('ECHO_MISMATCH');
      expect(erro.httpStatus).toBe(201);
      // O 2xx criou a order: o id atravessa o erro, senao ninguem a cancela.
      const order = orderVivaDoEco(erro);
      expect(order?.orderId).toBe(viva);
      expect(order?.status).toBe('created');
      // O retrato e o que o provedor ecoou, e nao o pedido: e com ele que o
      // PK-07 decide se a order e desta cobranca (referencia igual) ou nao.
      expect(order?.externalReference).toBe(referencia);
      expect(order?.terminalId).toBe(terminal);
      expect(order?.payment?.amountCents).toBe(centavos);
      expect(erro.message).toContain(`order ${viva}`);
    },
  );

  it('so o eco errado de um 2xx tem order viva; recusa sem resposta nao', async () => {
    const { client } = cliente({ criarOrder: [{ kind: 'timeout' }] });
    const erro = await erroDe(client.createOrder(DEBITO));
    expect(erro.origin).toBe('TRANSPORT');
    expect(orderVivaDoEco(erro)).toBeNull();
    expect(orderVivaDoEco(new Error('qualquer'))).toBeNull();
  });

  it.each([
    ['sem transacao', { transactions: undefined }],
    ['com lista de transacoes vazia', { transactions: { payments: [] } }],
    ['sem config', { config: undefined }],
    [
      'sem terminal_id',
      { config: { point: { print_on_terminal: 'no_ticket' } } },
    ],
  ])(
    'um 201 %s nao deixa conferir o eco: falha fechado, retentavel',
    async (_caso, extra) => {
      const { client } = cliente({
        criarOrder: [{ status: 201, body: orderCriadaPara(DEBITO, extra) }],
      });
      const erro = await erroDe(client.createOrder(DEBITO));
      expect(erro.kind).toBe('TRANSIENT');
      expect(erro.origin).toBe('MALFORMED');
      expect(erro.neverDispatched).toBe(false);
    },
  );

  it('entrada invalida nao chega ao fio', async () => {
    const { http, client } = cliente({
      criarOrder: [{ status: 201, body: orderCriadaPara(DEBITO) }],
    });
    const erro = await erroDe(
      client.createOrder({ ...DEBITO, kind: 'debit', installments: 3 }),
    );
    expect(erro.kind).toBe('REJECTED');
    expect(erro.neverDispatched).toBe(true);
    expect(http.calls).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------

/**
 * OS DEZ `kind` (secao 6.12). Cada linha e uma resposta do provedor (ou uma
 * falha de rede) e o `kind` que ela tem de virar. O ultimo caso confere que os
 * dez foram vistos: um `kind` novo sem linha aqui reprova.
 */
type CasoDeErro = [
  string,
  PointOrderErrorKind,
  'criar' | 'consultar',
  EntradaDeOrders,
];

const CASOS_DE_ERRO: CasoDeErro[] = [
  [
    '409 already_queued_order_for_terminal',
    'BUSY_EXTERNAL',
    'criar',
    {
      status: 409,
      body: { errors: [{ code: 'already_queued_order_for_terminal' }] },
    },
  ],
  [
    '403 forbidden_checking_terminal_owner',
    'OTHER_OWNER',
    'criar',
    {
      status: 403,
      body: { errors: [{ code: 'forbidden_checking_terminal_owner' }] },
    },
  ],
  [
    '401 unauthorized',
    'REVOKED',
    'criar',
    { status: 401, body: { errors: [{ code: 'unauthorized' }] } },
  ],
  ['401 sem corpo', 'REVOKED', 'consultar', { status: 401 }],
  [
    '400 minimum_amount_not_met',
    'MIN_AMOUNT',
    'criar',
    { status: 400, body: { errors: [{ code: 'minimum_amount_not_met' }] } },
  ],
  ...[
    'invalid_installments_cost_config',
    'invalid_default_installments',
    'invalid_installments_cost_single',
    'invalid_payment_method_for_installments',
    'missing_installments_cost',
  ].map((code): CasoDeErro => [
    `400 ${code}`,
    'INSTALLMENTS',
    'criar',
    { status: 400, body: { errors: [{ code }] } },
  ]),
  [
    '400 required_properties',
    'REJECTED',
    'criar',
    { status: 400, body: { errors: [{ code: 'required_properties' }] } },
  ],
  ['400 sem codigo', 'REJECTED', 'criar', { status: 400, body: 'Bad Request' }],
  [
    '409 idempotency_key_already_used',
    'IDEMPOTENCY_CONFLICT',
    'criar',
    {
      status: 409,
      body: { errors: [{ code: 'idempotency_key_already_used' }] },
    },
  ],
  [
    '404 order_not_found',
    'NOT_FOUND',
    'consultar',
    { status: 404, body: { errors: [{ code: 'order_not_found' }] } },
  ],
  [
    '409 cannot_cancel_order',
    'CANNOT_CANCEL',
    'consultar',
    { status: 409, body: { errors: [{ code: 'cannot_cancel_order' }] } },
  ],
  [
    '500 idempotency_validation_failed',
    'TRANSIENT',
    'criar',
    {
      status: 500,
      body: { errors: [{ code: 'idempotency_validation_failed' }] },
    },
  ],
  ['500 sem corpo', 'TRANSIENT', 'criar', { status: 500 }],
  ['503', 'TRANSIENT', 'consultar', { status: 503 }],
  ['429', 'TRANSIENT', 'consultar', { status: 429 }],
  ['prazo estourado', 'TRANSIENT', 'criar', { kind: 'timeout' }],
  ['conexao cortada', 'TRANSIENT', 'consultar', { kind: 'connection-drop' }],
  [
    '201 com corpo ilegivel',
    'TRANSIENT',
    'criar',
    { status: 201, body: '<html>' },
  ],
  [
    '200 com estado fora do mapa',
    'TRANSIENT',
    'consultar',
    {
      status: 200,
      body: {
        ...(golden('get-created.json').body as object),
        status: 'paused',
      },
    },
  ],
];

describe('os dez kind de erro — nenhum erro do provedor escapa cru', () => {
  const vistos = new Set<PointOrderErrorKind>();

  it.each(CASOS_DE_ERRO)('%s -> %s', async (_caso, kind, rota, entrada) => {
    const { client } = cliente(
      rota === 'criar'
        ? { criarOrder: [entrada] }
        : { consultarOrder: [entrada] },
    );
    const erro = await erroDe(
      rota === 'criar'
        ? client.createOrder(DEBITO)
        : client.getOrder('ORD00001111222233334444555566'),
    );
    expect(erro.kind).toBe(kind);
    expect(erro.code).toBe(`MERCADOPAGO_POINT_ORDER_${kind}`);
    expect(erro.retryable).toBe(kind === 'TRANSIENT');

    const tela = traduzErroDaMaquininha(erro);
    expect(tela.status).not.toBe(500);
    expect(tela.code).toMatch(/^[A-Z_]+$/);
    expect(tela.reason).toMatch(/^[A-Z_]+$/);
    vistos.add(kind);
  });

  it('os dez foram exercitados', () => {
    expect([...vistos].sort()).toEqual([...POINT_ORDER_ERROR_KINDS].sort());
  });

  it('o codigo e lido nos formatos conhecidos do Mercado Pago, e a frase nunca', () => {
    expect(codigoDoProvedor({ errors: [{ code: 'order_not_found' }] })).toBe(
      'order_not_found',
    );
    expect(codigoDoProvedor({ cause: [{ code: 'unauthorized' }] })).toBe(
      'unauthorized',
    );
    expect(codigoDoProvedor({ error: 'bad_request' })).toBe('bad_request');
    expect(codigoDoProvedor({ code: 'UNKNOWN_FIELD' })).toBe('unknown_field');
    expect(
      codigoDoProvedor({
        error: 'Only one pos-store with PDV mode ON or SUSPENDED is allowed',
      }),
    ).toBeNull();
    expect(codigoDoProvedor('texto cru')).toBeNull();
  });

  it('um codigo com nome de propriedade do prototipo nao acha nada', () => {
    for (const rota of ['criar', 'caixa'] as const) {
      const erro = classificarRecusa(
        { status: 400, body: { errors: [{ code: 'constructor' }] } },
        rota,
      );
      expect(erro.kind).toBe('REJECTED');
    }
  });

  /*
   * NOME DE STATUS NAO E CODIGO. Nas APIs classicas do Mercado Pago o campo
   * `error` traz o nome do status HTTP (`conflict`, `unprocessable_entity`), e
   * o formato do erro das Orders nao foi medido. Esses dois nomes so tem
   * sentido no caixa (`POST /v2/pos`); nas rotas de order eles caem no status,
   * e nenhuma dessas saidas e "repita" nem "refaca o vinculo".
   */
  it.each<
    [
      string,
      'criar' | 'cancelar' | 'estornar',
      EntradaDeOrders,
      PointOrderErrorKind,
    ]
  >([
    [
      'criar 409 error:conflict',
      'criar',
      { status: 409, body: { error: 'conflict' } },
      'REJECTED',
    ],
    [
      'criar 422 error:unprocessable_entity',
      'criar',
      { status: 422, body: { error: 'unprocessable_entity' } },
      'REJECTED',
    ],
    ['criar 403 sem corpo', 'criar', { status: 403 }, 'OTHER_OWNER'],
    [
      'criar 403 error:forbidden',
      'criar',
      { status: 403, body: { error: 'forbidden' } },
      'OTHER_OWNER',
    ],
    ['criar 401 sem corpo', 'criar', { status: 401 }, 'REVOKED'],
    // Politica do token, nao dono do aparelho: nada de tirar de servico.
    [
      'criar 403 PA_UNAUTHORIZED_RESULT_FROM_POLICIES',
      'criar',
      { status: 403, body: { code: 'PA_UNAUTHORIZED_RESULT_FROM_POLICIES' } },
      'REJECTED',
    ],
    [
      'cancelar 409 error:conflict',
      'cancelar',
      { status: 409, body: { error: 'conflict' } },
      'REJECTED',
    ],
    [
      'cancelar 422 error:unprocessable_entity',
      'cancelar',
      { status: 422, body: { error: 'unprocessable_entity' } },
      'REJECTED',
    ],
    ['cancelar 403 sem corpo', 'cancelar', { status: 403 }, 'REJECTED'],
    [
      'estornar 409 error:conflict',
      'estornar',
      { status: 409, body: { error: 'conflict' } },
      'REJECTED',
    ],
    [
      'estornar 422 error:unprocessable_entity',
      'estornar',
      { status: 422, body: { error: 'unprocessable_entity' } },
      'REJECTED',
    ],
    ['estornar 403 sem corpo', 'estornar', { status: 403 }, 'REJECTED'],
  ])('%s -> %s', async (_caso, rota, entrada, kind) => {
    const ORDER = 'ORD00001111222233334444555566';
    const { client } = cliente(
      rota === 'criar'
        ? { criarOrder: [entrada] }
        : rota === 'cancelar'
          ? { cancelarOrder: [entrada] }
          : { estornarOrder: [entrada] },
    );
    const chamada =
      rota === 'criar'
        ? client.createOrder(DEBITO)
        : rota === 'cancelar'
          ? client.cancelOrder({
              orderId: ORDER,
              idempotencyKey: 'mw-cancel-x-1',
              atTerminal: false,
            })
          : client.refundOrder({
              orderId: ORDER,
              idempotencyKey: 'refund-intent:r1',
            });
    const erro = await erroDe(chamada);
    expect(erro.kind).toBe(kind);
    expect(erro.retryable).toBe(false);
  });

  it('no caixa, conflict e "repita igual" e unprocessable_entity e conta sem vinculo', () => {
    expect(
      classificarRecusa({ status: 409, body: { error: 'conflict' } }, 'caixa')
        .kind,
    ).toBe('TRANSIENT');
    expect(
      classificarRecusa(
        { status: 422, body: { error: 'unprocessable_entity' } },
        'caixa',
      ).kind,
    ).toBe('REVOKED');
  });

  it('403 sem codigo fora da criacao e configuracao, nunca conta revogada', () => {
    for (const rota of [
      'consultar',
      'cancelar',
      'estornar',
      'terminais',
      'setup',
      'loja',
      'caixa',
      'busca',
      'simular',
    ] as const) {
      expect(classificarRecusa({ status: 403 }, rota).kind).toBe('REJECTED');
      expect(classificarRecusa({ status: 401 }, rota).kind).toBe('REVOKED');
    }
  });

  it('recusa de pre-voo do transporte atravessa como "nunca saiu"', async () => {
    const naoSaiu = new IntegrationAdapterError(
      'RATE_LIMITED',
      'embargo',
      true,
      true,
    );
    const { client } = cliente({
      consultarOrder: [{ kind: 'reject', error: naoSaiu }],
    });
    const erro = await erroDe(client.getOrder('ORD00001111222233334444555566'));
    expect(erro.kind).toBe('TRANSIENT');
    expect(erro.neverDispatched).toBe(true);
  });

  it('traduz a conta indisponivel e o erro qualquer sem 500', () => {
    expect(
      traduzErroDaMaquininha(pointUnavailable('NO_ACCOUNT_LINKED')),
    ).toEqual({
      status: 503,
      code: 'POINT_TERMINAL_UNAVAILABLE',
      reason: 'NO_ACCOUNT_LINKED',
    });
    expect(traduzErroDaMaquininha(new Error('qualquer'))).toEqual({
      status: 503,
      code: 'POINT_TERMINAL_UNAVAILABLE',
      reason: 'PROVIDER_UNREACHABLE',
    });
  });

  it('conta revogada e o 503 TERMINAL_ACCOUNT_REVOKED da tabela de rotas', () => {
    expect(
      traduzErroDaMaquininha(classificarRecusa({ status: 401 }, 'criar')),
    ).toEqual({
      status: 503,
      code: 'TERMINAL_ACCOUNT_REVOKED',
      reason: 'ACCOUNT_REVOKED',
    });
  });
});

describe('nenhum eco de token, segredo ou corpo do provedor', () => {
  const CORPO_COM_DADO = {
    errors: [
      {
        code: 'already_queued_order_for_terminal',
        message: `Pagador JOAO DA SILVA cpf 123.456.789-09 token ${TOKEN}`,
        details: ['4111111111111111'],
      },
    ],
  };

  function semVazamento(erro: unknown): void {
    const tudo = [
      String(erro),
      (erro as Error).message,
      (erro as Error).stack ?? '',
      JSON.stringify(erro),
    ].join('\n');
    for (const proibido of [
      TOKEN,
      'JOAO',
      '123.456.789-09',
      '4111111111111111',
    ]) {
      expect(tudo).not.toContain(proibido);
    }
  }

  it('recusa HTTP: so o status e o codigo sanitizado', async () => {
    const { client } = cliente({
      criarOrder: [{ status: 409, body: CORPO_COM_DADO }],
    });
    const erro = await erroDe(client.createOrder(DEBITO));
    expect(erro.message).toBe(
      'Maquininha (Orders): BUSY_EXTERNAL / HTTP 409 / already_queued_order_for_terminal.',
    );
    semVazamento(erro);
  });

  it('falha de transporte que carregava o token na mensagem nao o repassa', async () => {
    const { client } = cliente({
      consultarOrder: [
        {
          kind: 'reject',
          error: new Error(`fetch falhou com Bearer ${TOKEN}`),
        },
      ],
    });
    semVazamento(
      await erroDe(client.getOrder('ORD00001111222233334444555566')),
    );
  });

  it('desfecho de cancelamento e estorno nao carrega corpo nenhum', async () => {
    const { client } = cliente({
      cancelarOrder: [{ status: 401, body: CORPO_COM_DADO }],
      estornarOrder: [{ status: 422, body: CORPO_COM_DADO }],
    });
    semVazamento(
      await erroDe(
        client.cancelOrder({
          orderId: 'ORD00001111222233334444555566',
          idempotencyKey: 'mw-cancel-x-1',
          atTerminal: false,
        }),
      ),
    );
    semVazamento(
      await erroDe(
        client.refundOrder({
          orderId: 'ORD00001111222233334444555566',
          idempotencyKey: 'refund-intent:r1',
        }),
      ),
    );
  });
});

// ---------------------------------------------------------------------------

describe('consultar order — o retrato de cada estado', () => {
  async function consultar(nome: string) {
    const { http, client } = cliente({ consultarOrder: [golden(nome)] });
    const order = await client.getOrder('ORD00001111222233334444555566');
    return { order, http };
  }

  it('GET /v1/orders/{id}, sem chave de idempotencia', async () => {
    const { http } = await consultar('get-created.json');
    expect(http.calls[0].method).toBe('GET');
    expect(http.calls[0].url).toBe(
      'https://api.mercadopago.com/v1/orders/ORD00001111222233334444555566',
    );
    expect(http.calls[0].headers?.['X-Idempotency-Key']).toBeUndefined();
  });

  it('id de order que nao cabe num caminho e recusado antes da rede', async () => {
    const { http, client } = cliente({});
    const erro = await erroDe(client.getOrder('../payments/1'));
    expect(erro.kind).toBe('REJECTED');
    expect(http.calls).toHaveLength(0);
  });

  it('created: valor em centavos e vencimento derivado de created_date + PT16M', async () => {
    const { order } = await consultar('get-created.json');
    expect(order.status).toBe('created');
    expect(order.payment?.amountCents).toBe(2400);
    expect(order.terminalId).toBe('NEWLAND_N950__N950NCB801293324');
    expect(order.expiresAt).toBe('2024-09-10T14:42:42.109Z');
  });

  it('at_terminal: sem pagamento ainda', async () => {
    const { order } = await consultar('get-at_terminal.json');
    expect(order.status).toBe('at_terminal');
    expect(order.payment?.referenceId).toBeNull();
    expect(order.payment?.paidCents).toBeNull();
  });

  it('processed no debito: o id numerico do pagamento, o tipo, a bandeira e o final', async () => {
    const { order } = await consultar('get-processed-debit.json');
    expect(order.status).toBe('processed');
    expect(order.statusDetail).toBe('accredited');
    expect(order.payment).toEqual({
      transactionId: 'PAY01J67CQQH5904WDBVZEM4JMEP3',
      referenceId: '12345678',
      amountCents: 2400,
      paidCents: 2400,
      refundedCents: null,
      status: 'processed',
      statusDetail: 'accredited',
      methodId: 'debvisa',
      methodType: 'debit_card',
      installments: 1,
      last4: '1234',
    });
  });

  it('processed no credito 3x', async () => {
    const { order } = await consultar('get-processed-credit-3x.json');
    expect(order.payment?.methodType).toBe('credit_card');
    expect(order.payment?.installments).toBe(3);
    expect(order.payment?.paidCents).toBe(5400);
    expect(order.payment?.referenceId).toBe('12345679');
  });

  it.each([
    ['get-failed-rejected_by_issuer.json', 'failed', 'rejected_by_issuer'],
    ['get-action_required.json', 'action_required', 'check_on_terminal'],
    ['get-canceled-on-terminal.json', 'canceled', 'canceled_on_terminal'],
    ['get-expired.json', 'expired', 'expired'],
  ])(
    '%s: estado %s com o motivo %s no pagamento',
    async (nome, status, motivo) => {
      const { order } = await consultar(nome);
      expect(order.status).toBe(status);
      expect(order.payment?.statusDetail).toBe(motivo);
    },
  );

  it('action_required traz o motivo tambem na order', async () => {
    const { order } = await consultar('get-action_required.json');
    expect(order.statusDetail).toBe('check_on_terminal');
  });

  it('o exemplo do GET da referencia (refunded) e lido inteiro, inclusive "38" sem casas', async () => {
    const { order } = await consultar('get-refunded.json');
    expect(order.status).toBe('refunded');
    expect(order.payment?.amountCents).toBe(2450);
    expect(order.payment?.paidCents).toBe(5000);
    expect(order.payment?.refundedCents).toBe(3800);
  });

  it('o data do aviso order.processed e lido pelo mesmo leitor', () => {
    const aviso = golden('webhook-order-processed.json') as unknown as {
      body: { data: unknown };
    };
    const order = lerOrderDoProvedor(aviso.body.data);
    expect(order.orderId).toBe('ORD01JYH1Z1YJN4HZ8J3Q0RB3YP6D');
    expect(order.version).toBe(3);
    expect(order.terminalId).toBeNull();
    expect(order.payment?.referenceId).toBe('123456789980');
    expect(order.payment?.amountCents).toBe(12000);
  });

  it.each([
    ['duas transacoes', { transactions: { payments: [{}, {}] } }, 'MALFORMED'],
    [
      'valor com uma casa',
      { transactions: { payments: [{ id: 'PAY1', amount: '24.0' }] } },
      'MALFORMED',
    ],
    [
      'valor numerico',
      { transactions: { payments: [{ id: 'PAY1', amount: 24 }] } },
      'MALFORMED',
    ],
    ['sem external_reference', { external_reference: undefined }, 'MALFORMED'],
    ['estado novo', { status: 'paused' }, 'UNKNOWN_STATE'],
  ])('falha fechado com %s', (_caso, extra, origin) => {
    const corpo = { ...(golden('get-created.json').body as object), ...extra };
    let erro: unknown;
    try {
      lerOrderDoProvedor(corpo);
    } catch (error) {
      erro = error;
    }
    expect(erro).toBeInstanceOf(PointOrderError);
    expect((erro as PointOrderError).kind).toBe('TRANSIENT');
    expect((erro as PointOrderError).origin).toBe(origin);
  });

  it('o comeco do cartao nunca entra no retrato', () => {
    const base = golden('get-processed-debit.json').body as {
      transactions: { payments: Array<Record<string, unknown>> };
    };
    const corpo = {
      ...base,
      transactions: {
        payments: [
          {
            ...base.transactions.payments[0],
            card: { first_digits: '411111', last_digits: '1234' },
          },
        ],
      },
    };
    const order = lerOrderDoProvedor(corpo);
    expect(JSON.stringify(order)).not.toContain('411111');
    expect(order.payment?.last4).toBe('1234');
  });
});

// ---------------------------------------------------------------------------

describe('cancelar — 200, 202, 409 e a chave por tentativa', () => {
  const ORDER = 'ORD00001111222233334444555566';

  it('a chave muda a cada tentativa', () => {
    expect(chaveDeCancelamento(COBRANCA, 1)).toBe(`mw-cancel-${COBRANCA}-1`);
    expect(chaveDeCancelamento(COBRANCA, 2)).toBe(`mw-cancel-${COBRANCA}-2`);
    expect(() => chaveDeCancelamento(COBRANCA, 0)).toThrow(PointOrderError);
  });

  it('200 (order em created): CANCELED, sem o cabecalho de at_terminal', async () => {
    // O id e o do golden (R3): o 200 so vale como cancelado para a MESMA order.
    const CANCELADA = 'ORD0000ABCD222233334444555566';
    const { http, client } = cliente({
      cancelarOrder: [golden('cancel-200.json')],
    });
    const desfecho = await client.cancelOrder({
      orderId: CANCELADA,
      idempotencyKey: chaveDeCancelamento(COBRANCA, 1),
      atTerminal: false,
    });
    expect(desfecho).toBe('CANCELED');
    const [enviado] = http.calls;
    expect(enviado.method).toBe('POST');
    expect(enviado.url).toBe(
      `https://api.mercadopago.com/v1/orders/${CANCELADA}/cancel`,
    );
    expect(enviado.headers?.['X-Idempotency-Key']).toBe(
      `mw-cancel-${COBRANCA}-1`,
    );
    expect(enviado.headers?.['x-allow-cancelable-status']).toBeUndefined();
    expect(enviado.body).toBeUndefined();
    expect(enviado.headers?.['Content-Type']).toBeUndefined();
  });

  it.each<[string, (base: Record<string, unknown>) => unknown]>([
    [
      'a order ainda em at_terminal (cabecalho ignorado)',
      (base) => ({ ...base, status: 'at_terminal' }),
    ],
    [
      'a order ja processed (o cliente pagou na corrida)',
      (base) => ({ ...base, status: 'processed' }),
    ],
    ['outra order', (base) => ({ ...base, id: ORDER })],
    ['corpo ilegivel', () => '<html>'],
    ['sem corpo', () => undefined],
  ])(
    'um 200 com %s NAO e cancelado: UNKNOWN, e a consulta resolve',
    async (_caso, corpo) => {
      const base = golden('cancel-200.json').body as Record<string, unknown>;
      const { client } = cliente({
        cancelarOrder: [{ status: 200, body: corpo(base) }],
      });
      await expect(
        client.cancelOrder({
          orderId: 'ORD0000ABCD222233334444555566',
          idempotencyKey: chaveDeCancelamento(COBRANCA, 1),
          atTerminal: false,
        }),
      ).resolves.toBe('UNKNOWN');
    },
  );

  it('202 (Smart em at_terminal): CANCEL_REQUESTED, que NAO e cancelado', async () => {
    const { http, client } = cliente({
      cancelarOrder: [golden('cancel-202.json')],
    });
    const desfecho = await client.cancelOrder({
      orderId: ORDER,
      idempotencyKey: chaveDeCancelamento(COBRANCA, 2),
      atTerminal: true,
    });
    expect(desfecho).toBe('CANCEL_REQUESTED');
    expect(http.calls[0].headers?.['x-allow-cancelable-status']).toBe(
      'at_terminal',
    );
  });

  it('409 cannot_cancel_order (Pro, ou ja fora de at_terminal): a tela vira instrucao', async () => {
    const { client } = cliente({ cancelarOrder: [golden('cancel-409.json')] });
    await expect(
      client.cancelOrder({
        orderId: ORDER,
        idempotencyKey: 'mw-cancel-x-1',
        atTerminal: true,
      }),
    ).resolves.toBe('CANCEL_ON_DEVICE');
  });

  it('409 order_already_canceled: ALREADY_FINAL', async () => {
    const { client } = cliente({
      cancelarOrder: [
        { status: 409, body: { errors: [{ code: 'order_already_canceled' }] } },
      ],
    });
    await expect(
      client.cancelOrder({
        orderId: ORDER,
        idempotencyKey: 'mw-cancel-x-1',
        atTerminal: false,
      }),
    ).resolves.toBe('ALREADY_FINAL');
  });

  it.each<[string, EntradaDeOrders]>([
    ['prazo estourado', { kind: 'timeout' }],
    ['conexao cortada', { kind: 'connection-drop' }],
    [
      '500 idempotency_validation_failed',
      {
        status: 500,
        body: { errors: [{ code: 'idempotency_validation_failed' }] },
      },
    ],
  ])(
    '%s: UNKNOWN, e a linha fica aberta para a consulta',
    async (_caso, entrada) => {
      const { client } = cliente({ cancelarOrder: [entrada] });
      await expect(
        client.cancelOrder({
          orderId: ORDER,
          idempotencyKey: 'mw-cancel-x-1',
          atTerminal: false,
        }),
      ).resolves.toBe('UNKNOWN');
    },
  );

  it.each<[string, EntradaDeOrders, PointOrderErrorKind]>([
    ['401', { status: 401 }, 'REVOKED'],
    [
      '404 order_not_found',
      { status: 404, body: { errors: [{ code: 'order_not_found' }] } },
      'NOT_FOUND',
    ],
    [
      '409 idempotency_key_already_used',
      {
        status: 409,
        body: { errors: [{ code: 'idempotency_key_already_used' }] },
      },
      'IDEMPOTENCY_CONFLICT',
    ],
    [
      '400 empty_required_header',
      {
        status: 400,
        body: { errors: [{ code: 'empty_required_header' }] },
      },
      'REJECTED',
    ],
  ])(
    '%s: lanca, porque a consulta nao resolveria',
    async (_caso, entrada, kind) => {
      const { client } = cliente({ cancelarOrder: [entrada] });
      const erro = await erroDe(
        client.cancelOrder({
          orderId: ORDER,
          idempotencyKey: 'mw-cancel-x-1',
          atTerminal: false,
        }),
      );
      expect(erro.kind).toBe(kind);
    },
  );
});

describe('estornar — 201, 425, 428 e os "ainda nao"', () => {
  const ORDER = 'ORD0000ABCD222233334444555566';

  function estornar(entrada: EntradaDeOrders) {
    const { http, client } = cliente({ estornarOrder: [entrada] });
    return {
      http,
      desfecho: client.refundOrder({
        orderId: ORDER,
        idempotencyKey: 'refund-intent:r-1',
      }),
    };
  }

  it('201: REFUND_REQUESTED, total, com a chave do estorno', async () => {
    const { http, desfecho } = estornar(golden('refund-201.json'));
    await expect(desfecho).resolves.toBe('REFUND_REQUESTED');
    const [enviado] = http.calls;
    expect(enviado.url).toBe(
      `https://api.mercadopago.com/v1/orders/${ORDER}/refund`,
    );
    expect(enviado.headers?.['X-Idempotency-Key']).toBe('refund-intent:r-1');
    // SEM corpo (nem `{}`): estorno TOTAL, como a referencia descreve.
    expect(enviado.body).toBeUndefined();
    expect(enviado.headers?.['Content-Type']).toBeUndefined();
  });

  it.each<[string, EntradaDeOrders, string]>([
    [
      '425',
      {
        status: 425,
        body: {
          errors: [{ code: 'order_payment_not_yet_enabled_for_refund' }],
        },
      },
      'NOT_YET_ENABLED',
    ],
    [
      '428',
      {
        status: 428,
        body: { errors: [{ code: 'insufficient_money_for_refund' }] },
      },
      'INSUFFICIENT_BALANCE',
    ],
    [
      '409 refund_period_exceeded',
      { status: 409, body: { errors: [{ code: 'refund_period_exceeded' }] } },
      'PERIOD_EXCEEDED',
    ],
    [
      '409 refund_in_progress',
      { status: 409, body: { errors: [{ code: 'refund_in_progress' }] } },
      'IN_PROGRESS',
    ],
    [
      '409 order_already_refunded',
      { status: 409, body: { errors: [{ code: 'order_already_refunded' }] } },
      'ALREADY_REFUNDED',
    ],
    [
      '409 movement_operations_pending',
      {
        status: 409,
        body: { errors: [{ code: 'movement_operations_pending' }] },
      },
      'NOT_YET_ENABLED',
    ],
    ['prazo estourado', { kind: 'timeout' }, 'UNKNOWN'],
    ['500', { status: 500 }, 'UNKNOWN'],
  ])('%s -> %s', async (_caso, entrada, esperado) => {
    await expect(estornar(entrada).desfecho).resolves.toBe(esperado);
  });

  it.each<[string, EntradaDeOrders, PointOrderErrorKind]>([
    [
      '422 payment_not_refundable',
      { status: 422, body: { errors: [{ code: 'payment_not_refundable' }] } },
      'REJECTED',
    ],
    [
      '409 cannot_refund_order',
      { status: 409, body: { errors: [{ code: 'cannot_refund_order' }] } },
      'REJECTED',
    ],
    [
      '401 user_not_authorized',
      { status: 401, body: { errors: [{ code: 'user_not_authorized' }] } },
      'REVOKED',
    ],
    [
      '404 transaction_not_found',
      { status: 404, body: { errors: [{ code: 'transaction_not_found' }] } },
      'NOT_FOUND',
    ],
  ])('%s: lanca %s', async (_caso, entrada, kind) => {
    expect((await erroDe(estornar(entrada).desfecho)).kind).toBe(kind);
  });
});

// ---------------------------------------------------------------------------

describe('terminais — paginacao e modo', () => {
  function pagina(ids: string[], total: number) {
    return {
      status: 200,
      body: {
        data: {
          terminals: ids.map((id, indice) => ({
            id,
            pos_id: 1000 + indice,
            store_id: '47792478',
            external_pos_id: `POS${indice}`,
            operating_mode: 'PDV',
          })),
        },
        paging: { total, offset: 0, limit: 50 },
      },
    };
  }

  it('o golden da listagem: PDV e STANDALONE, ids de loja e caixa em texto', async () => {
    const { http, client } = cliente({
      listarTerminais: [golden('terminals-list.json')],
    });
    const { terminals, total } = await client.listTerminals({ offset: 0 });
    expect(http.calls[0].url).toBe(
      'https://api.mercadopago.com/terminals/v1/list?limit=50&offset=0',
    );
    expect(total).toBe(2);
    expect(terminals).toEqual([
      {
        id: 'NEWLAND_N950__SBX0000001',
        posId: '47792476',
        storeId: '47792478',
        externalPosId: 'SUC0101POS',
        operatingMode: 'PDV',
      },
      {
        id: 'PAX_A910__SBX0000002',
        posId: '47792477',
        storeId: '47792478',
        externalPosId: 'SUC0102POS',
        operatingMode: 'STANDALONE',
      },
    ]);
  });

  it('57 aparelhos chegam em duas paginas de 50, e a leitura para no total', async () => {
    const ids = Array.from(
      { length: 57 },
      (_, i) => `NEWLAND_N950__SBX${String(i).padStart(7, '0')}`,
    );
    const { http, client } = cliente({
      listarTerminais: [
        pagina(ids.slice(0, 50), 57),
        pagina(ids.slice(50), 57),
      ],
    });
    const todos = await listarTodosOsTerminais(client);
    expect(todos.map((terminal) => terminal.id)).toEqual(ids);
    expect(
      http.calls.map((call) => new URL(call.url).searchParams.get('offset')),
    ).toEqual(['0', '50']);
  });

  it('pagina vazia antes do total encerra a leitura em vez de laco', async () => {
    const { http, client } = cliente({
      listarTerminais: [pagina(['NEWLAND_N950__A1'], 500), pagina([], 500)],
    });
    const todos = await listarTodosOsTerminais(client);
    expect(todos).toHaveLength(1);
    expect(http.calls).toHaveLength(2);
  });

  it('o teto de paginas segura um total que nunca chega', async () => {
    const { http, client } = cliente({
      listarTerminais: [pagina(['NEWLAND_N950__A1'], 1_000_000)],
    });
    await listarTodosOsTerminais(client, 3);
    expect(http.calls).toHaveLength(3);
  });

  it('modo fora do vocabulario vira UNDEFINED (nunca PDV) e item sem id sai', async () => {
    const { client } = cliente({
      listarTerminais: [
        {
          status: 200,
          body: {
            data: {
              terminals: [
                { id: 'NEWLAND_N950__A1', operating_mode: 'pdv' },
                { id: 'NEWLAND_N950__A2', operating_mode: 'constructor' },
                { operating_mode: 'PDV' },
              ],
            },
            paging: { total: 3 },
          },
        },
      ],
    });
    const { terminals } = await client.listTerminals({ offset: 0 });
    expect(terminals.map((t) => [t.id, t.operatingMode])).toEqual([
      ['NEWLAND_N950__A1', 'UNDEFINED'],
      ['NEWLAND_N950__A2', 'UNDEFINED'],
    ]);
  });

  it('listagem sem paging e erro retentavel, nunca "nenhum aparelho"', async () => {
    const { client } = cliente({
      listarTerminais: [{ status: 200, body: { data: { terminals: [] } } }],
    });
    const erro = await erroDe(client.listTerminals({ offset: 0 }));
    expect(erro.kind).toBe('TRANSIENT');
    expect(erro.origin).toBe('MALFORMED');
  });
});

describe('setup, loja e caixa', () => {
  it('PATCH /terminals/v1/setup com UM terminal', async () => {
    const { http, client } = cliente({
      setup: [
        {
          status: 200,
          body: { terminals: [{ id: APARELHO, operating_mode: 'PDV' }] },
        },
      ],
    });
    await client.setOperatingMode(APARELHO, 'PDV');
    expect(http.calls[0].method).toBe('PATCH');
    expect(http.calls[0].url).toBe(
      'https://api.mercadopago.com/terminals/v1/setup',
    );
    expect(http.calls[0].body).toBe(
      '{"terminals":[{"id":"NEWLAND_N950__SBX0000001","operating_mode":"PDV"}]}',
    );
  });

  it('403 store_pos_not_found e 412 viram REJECTED com o que o pareamento precisa ler', async () => {
    const semCaixa = cliente({
      setup: [
        { status: 403, body: { errors: [{ code: 'store_pos_not_found' }] } },
      ],
    });
    const erro403 = await erroDe(
      semCaixa.client.setOperatingMode(APARELHO, 'PDV'),
    );
    expect(erro403.kind).toBe('REJECTED');
    expect(erro403.providerCode).toBe('store_pos_not_found');

    const caixaOcupado = cliente({
      setup: [
        {
          status: 412,
          body: {
            error:
              'Only one pos-store with PDV mode ON or SUSPENDED is allowed',
          },
        },
      ],
    });
    const erro412 = await erroDe(
      caixaOcupado.client.setOperatingMode(APARELHO, 'PDV'),
    );
    expect(erro412.kind).toBe('REJECTED');
    expect(erro412.httpStatus).toBe(412);
    expect(erro412.providerCode).toBeNull();
  });

  it('modo invalido nao sai', async () => {
    const { http, client } = cliente({});
    const erro = await erroDe(
      client.setOperatingMode(APARELHO, 'UNDEFINED' as unknown as 'PDV'),
    );
    expect(erro.kind).toBe('REJECTED');
    expect(http.calls).toHaveLength(0);
  });

  it('loja: POST /users/{conta}/stores; o id numerico volta em texto', async () => {
    const { http, client } = cliente({
      criarLoja: [
        { status: 201, body: { id: 1234567, name: 'MaWall Centro' } },
      ],
    });
    const { storeId } = await client.ensureStore({
      externalId: 'MAWALLCENTRO',
      name: 'MaWall Centro',
      location: {
        streetName: 'Rua A',
        streetNumber: '10',
        cityName: 'Sao Paulo',
        stateName: 'SP',
        latitude: -23.55,
        longitude: -46.63,
      },
    });
    expect(storeId).toBe('1234567');
    expect(http.calls[0].url).toBe(
      `https://api.mercadopago.com/users/${CONTA}/stores`,
    );
    expect(JSON.parse(http.calls[0].body ?? '{}')).toEqual({
      name: 'MaWall Centro',
      external_id: 'MAWALLCENTRO',
      location: {
        street_number: '10',
        street_name: 'Rua A',
        city_name: 'Sao Paulo',
        state_name: 'SP',
        latitude: -23.55,
        longitude: -46.63,
      },
    });
  });

  it('caixa: POST /v2/pos com chave derivada do external_id', async () => {
    const { http, client } = cliente({
      criarCaixa: [
        { status: 201, body: { id: 7654321, external_id: 'MAWALLSALAO1' } },
      ],
    });
    const { posId } = await client.ensurePos({
      storeId: '1234567',
      externalId: 'MAWALLSALAO1',
      name: 'MaWall Salao 1',
    });
    expect(posId).toBe('7654321');
    expect(http.calls[0].headers?.['X-Idempotency-Key']).toBe(
      'mawall-pos-MAWALLSALAO1',
    );
    expect(JSON.parse(http.calls[0].body ?? '{}')).toEqual({
      name: 'MaWall Salao 1',
      store_id: '1234567',
      external_id: 'MAWALLSALAO1',
    });
  });

  it.each<[string, EntradaDeOrders, PointOrderErrorKind]>([
    [
      '409 conflict (mesma chave em voo)',
      { status: 409, body: { errors: [{ code: 'conflict' }] } },
      'TRANSIENT',
    ],
    [
      '409 pos_already_exists',
      { status: 409, body: { errors: [{ code: 'pos_already_exists' }] } },
      'REJECTED',
    ],
    [
      '400 idempotency_key_already_used',
      {
        status: 400,
        body: { errors: [{ code: 'idempotency_key_already_used' }] },
      },
      'IDEMPOTENCY_CONFLICT',
    ],
    [
      '404 store_not_found',
      { status: 404, body: { errors: [{ code: 'store_not_found' }] } },
      'NOT_FOUND',
    ],
    [
      '422 unprocessable_entity (token sem usuario ativo)',
      { status: 422, body: { error: 'unprocessable_entity' } },
      'REVOKED',
    ],
  ])('caixa %s -> %s', async (_caso, entrada, kind) => {
    const { client } = cliente({ criarCaixa: [entrada] });
    const erro = await erroDe(
      client.ensurePos({
        storeId: '1',
        externalId: 'MAWALLSALAO1',
        name: 'Salao 1',
      }),
    );
    expect(erro.kind).toBe(kind);
  });
});

describe('pre-voo de loja, caixa e busca — entrada torta nao chega ao fio', () => {
  const LOJA = {
    externalId: 'MAWALLCENTRO',
    name: 'MaWall Centro',
    location: {
      streetName: 'Rua A',
      streetNumber: '10',
      cityName: 'Sao Paulo',
      stateName: 'SP',
      latitude: -23.55,
      longitude: -46.63,
    },
  };
  const CAIXA = {
    storeId: '1234567',
    externalId: 'MAWALLSALAO1',
    name: 'MaWall Salao 1',
  };

  async function recusadoAntesDaRede(
    chamar: (client: MercadoPagoPointOrdersClient) => Promise<unknown>,
  ): Promise<void> {
    // O roteiro responderia 201: se a chamada saisse, o teste veria sucesso.
    const { http, client } = cliente({
      criarLoja: [{ status: 201, body: { id: 1 } }],
      criarCaixa: [{ status: 201, body: { id: 2 } }],
      buscarPagamentos: [
        { status: 200, body: { results: [], paging: { total: 0 } } },
      ],
    });
    const erro = await erroDe(chamar(client));
    expect(erro.kind).toBe('REJECTED');
    expect(erro.origin).toBe('PREFLIGHT');
    expect(erro.neverDispatched).toBe(true);
    expect(http.calls).toHaveLength(0);
  }

  it.each([
    ['external_id com hifen', { externalId: 'MAWALL-CENTRO' }],
    ['external_id maior que 60', { externalId: 'A'.repeat(61) }],
    ['external_id vazio', { externalId: '' }],
    ['nome so de espaco e controle', { name: ' \n\t ' }],
  ])('loja: %s', async (_caso, torto) => {
    await recusadoAntesDaRede((client) =>
      client.ensureStore({ ...LOJA, ...torto }),
    );
  });

  it.each([
    ['external_id com underline', { externalId: 'MAWALL_SALAO' }],
    ['external_id maior que 40', { externalId: 'A'.repeat(41) }],
    ['loja com barra', { storeId: '12/../34' }],
    ['loja vazia', { storeId: '' }],
    ['nome vazio', { name: '   ' }],
    ['nome maior que 45', { name: 'S'.repeat(46) }],
  ])('caixa: %s', async (_caso, torto) => {
    await recusadoAntesDaRede((client) =>
      client.ensurePos({ ...CAIXA, ...torto }),
    );
  });

  it.each([
    ['vazia', ''],
    ['com espaco', 'ch 1'],
    ['com e comercial', `${COBRANCA}&status=approved`],
    ['maior que 64', 'a'.repeat(65)],
  ])('busca por referencia %s', async (_caso, ref) => {
    await recusadoAntesDaRede((client) =>
      client.searchPaymentsByExternalReference(ref),
    );
  });

  it('as mesmas chamadas com entrada boa saem (o roteiro acima responde)', async () => {
    const { http, client } = cliente({
      criarLoja: [{ status: 201, body: { id: 1 } }],
      criarCaixa: [{ status: 201, body: { id: 2 } }],
      buscarPagamentos: [
        { status: 200, body: { results: [], paging: { total: 0 } } },
      ],
    });
    await expect(client.ensureStore(LOJA)).resolves.toEqual({ storeId: '1' });
    await expect(client.ensurePos(CAIXA)).resolves.toEqual({ posId: '2' });
    await expect(
      client.searchPaymentsByExternalReference(COBRANCA),
    ).resolves.toEqual([]);
    expect(http.calls).toHaveLength(3);
  });
});

describe('busca de pagamentos e simulador', () => {
  it.each([
    { results: [] },
    { results: [], paging: {} },
    { results: [null], paging: { total: 1 } },
    { results: [{ id: {} }], paging: { total: 1 } },
    { results: [], paging: { total: 1 } },
    { results: [], paging: { total: -1 } },
  ])(
    'malformed or incomplete evidence never becomes an empty search: %j',
    async (body) => {
      const { client } = cliente({ buscarPagamentos: [{ status: 200, body }] });
      expect(
        (await erroDe(client.searchPaymentsByExternalReference(COBRANCA))).kind,
      ).toBe('TRANSIENT');
    },
  );
  it.each([COBRANCA, 'outra', null])(
    'busca exige referencia exata em todos os resultados: %s',
    async (ref) => {
      const pagamento = (id: number, ref: string | null) => ({
        id,
        status: 'approved',
        status_detail: 'accredited',
        collector_id: Number(CONTA),
        live_mode: false,
        currency_id: 'BRL',
        transaction_amount: 54,
        payment_type_id: 'debit_card',
        external_reference: ref,
      });
      const { http, client } = cliente({
        buscarPagamentos: [
          {
            status: 200,
            body: {
              paging: { total: 1 },
              results: [pagamento(111, ref)],
            },
          },
        ],
      });
      if (ref === COBRANCA) {
        const achados =
          await client.searchPaymentsByExternalReference(COBRANCA);
        expect(achados.map((p) => p.providerPaymentId)).toEqual(['111']);
        expect(achados[0].amountCents).toBe(5400);
      } else {
        expect(
          (await erroDe(client.searchPaymentsByExternalReference(COBRANCA)))
            .kind,
        ).toBe('TRANSIENT');
      }
      const url = new URL(http.calls[0].url);
      expect(url.pathname).toBe('/v1/payments/search');
      expect(url.searchParams.get('external_reference')).toBe(COBRANCA);
    },
  );

  it('lista ilegivel e erro retentavel, nunca "nenhum pagamento"', async () => {
    const { client } = cliente({
      buscarPagamentos: [{ status: 200, body: {} }],
    });
    expect(
      (await erroDe(client.searchPaymentsByExternalReference(COBRANCA))).kind,
    ).toBe('TRANSIENT');
  });

  it('simulador em producao recusa antes da rede', async () => {
    const { http, client } = cliente({}, { environment: 'production' });
    const erro = await erroDe(
      client.simulate('ORD00001111222233334444555566', { status: 'processed' }),
    );
    expect(erro.kind).toBe('REJECTED');
    expect(erro.neverDispatched).toBe(true);
    expect(http.calls).toHaveLength(0);
  });

  it('simulador no sandbox: POST /events so com os campos dados', async () => {
    const { http, client } = cliente({ simular: [{ status: 204 }] });
    await client.simulate('ORD00001111222233334444555566', {
      status: 'processed',
      paymentMethodType: 'credit_card',
      installments: 3,
      paymentMethodId: 'master',
      statusDetail: 'accredited',
    });
    expect(http.calls[0].url).toBe(
      'https://api.mercadopago.com/v1/orders/ORD00001111222233334444555566/events',
    );
    expect(http.calls[0].body).toBe(
      '{"status":"processed","payment_method_type":"credit_card","installments":3,"payment_method_id":"master","status_detail":"accredited"}',
    );
  });
});

describe('o duble compartilhado', () => {
  it('rota sem roteiro rejeita em vez de responder 200 vazio', async () => {
    const http = new FakeMercadoPagoOrdersTransport({
      criarOrder: [{ status: 201, body: {} }],
    });
    await expect(
      http.request({
        method: 'GET',
        url: 'https://api.mercadopago.com/v1/orders/ORD1',
      }),
    ).rejects.toThrow(/sem roteiro/);
    expect(http.calls).toHaveLength(1);
  });
});

describe('registry da API de Orders', () => {
  it('abrir a conta dentro de uma transacao falha alto, antes de tocar no cofre', async () => {
    const consultas: string[] = [];
    const prisma = {
      hasAmbientTransaction: () => true,
      paymentProviderAccount: {
        findFirst: () => {
          consultas.push('conta');
          return Promise.resolve(null);
        },
      },
    } as unknown as PrismaService;
    const registry = new MercadoPagoPointOrdersRegistry(
      prisma,
      {} as SecretResolverService,
      new ConfigService({}),
      new FakeMercadoPagoOrdersTransport({}),
    );
    await expect(
      registry.for({ tenantId: 't1', branchId: 'b1' }),
    ).rejects.toThrow('PAYMENT_POINT_ORDERS_REGISTRY_INSIDE_TRANSACTION');
    expect(consultas).toEqual([]);
  });

  /*
   * O caminho de verdade: o banco devolve a conta ATIVA da filial, o cofre
   * devolve o par de tokens, e o cliente que sai fala com o fio em nome dessa
   * conta. Os dubles devolvem DADOS (a linha, o texto cifrado aberto); o que se
   * afirma e o que o registry fez com eles: o escopo da consulta, o ambiente
   * derivado do prefixo do token, o `platform_id` lido da configuracao e o
   * token no cabecalho de uma chamada real.
   */
  type Montagem = {
    conta?: {
      id: string;
      credentialRef: string | null;
      externalAccountRef: string | null;
      publicKey: string | null;
    } | null;
    cofre?: () => Promise<string>;
    config?: Record<string, string>;
  };

  function montar(montagem: Montagem = {}) {
    const consultas: unknown[] = [];
    const aberturas: unknown[] = [];
    const prisma = {
      hasAmbientTransaction: () => false,
      paymentProviderAccount: {
        findFirst: (args: unknown) => {
          consultas.push(args);
          return Promise.resolve(
            montagem.conta === undefined
              ? {
                  id: 'conta-1',
                  credentialRef: 'cofre://mp/conta-1',
                  externalAccountRef: CONTA,
                  publicKey: 'TEST-pk',
                }
              : montagem.conta,
          );
        },
      },
    } as unknown as PrismaService;
    const secrets = {
      resolve: (ref: string, escopo: unknown) => {
        aberturas.push({ ref, escopo });
        return montagem.cofre
          ? montagem.cofre()
          : Promise.resolve(
              JSON.stringify({ accessToken: TOKEN, refreshToken: 'TEST-r' }),
            );
      },
    } as unknown as SecretResolverService;
    const http = new FakeMercadoPagoOrdersTransport({
      criarOrder: [{ status: 201, body: orderCriadaPara(DEBITO) }],
    });
    const registry = new MercadoPagoPointOrdersRegistry(
      prisma,
      secrets,
      new ConfigService(montagem.config ?? {}),
      http,
    );
    return { registry, http, consultas, aberturas };
  }

  it('fora de transacao: a conta ATIVA da filial, o token do cofre e o ambiente pelo prefixo', async () => {
    const { registry, http, consultas, aberturas } = montar({
      config: { MERCADOPAGO_PLATFORM_ID: ' dev_1234567890 ' },
    });
    const provedor = await registry.for({ tenantId: 't1', branchId: 'b1' });

    const [consulta] = consultas as Array<{ where: Record<string, unknown> }>;
    expect(consulta.where).toEqual({
      tenantId: 't1',
      branchId: 'b1',
      provider: 'mercadopago',
      status: 'ACTIVE',
    });
    expect(aberturas).toEqual([
      {
        ref: 'cofre://mp/conta-1',
        escopo: { tenantId: 't1', branchId: 'b1', provider: 'mercadopago' },
      },
    ]);
    expect(provedor.accountRef).toBe(CONTA);
    // `TEST-` no token: sandbox. E o que libera o simulador.
    expect(provedor.environment).toBe('sandbox');

    await provedor.createOrder(DEBITO);
    const [enviado] = http.calls;
    expect(enviado.headers?.Authorization).toBe(`Bearer ${TOKEN}`);
    // O `platform_id` da configuracao, sem os espacos, entra no corpo.
    expect(enviado.body).toBe(
      buildPointOrderBody(cobrancaDe(DEBITO), aparelhoDe(DEBITO), {
        platformId: 'dev_1234567890',
      }),
    );
  });

  it('token de producao vira ambiente de producao, e o simulador fecha', async () => {
    const { registry, http } = montar({
      cofre: () =>
        Promise.resolve(
          JSON.stringify({ accessToken: 'APP_USR-prod', refreshToken: 'r' }),
        ),
    });
    const provedor = await registry.for({ tenantId: 't1', branchId: 'b1' });
    expect(provedor.environment).toBe('production');
    const erro = await erroDe(
      provedor.simulate('ORD00001111222233334444555566', {
        status: 'processed',
      }),
    );
    expect(erro.origin).toBe('PREFLIGHT');
    expect(http.calls).toHaveLength(0);
  });

  it.each([
    ['ausente', {}],
    ['vazio', { MERCADOPAGO_PLATFORM_ID: '' }],
    ['torto', { MERCADOPAGO_PLATFORM_ID: 'dev 123; DROP' }],
    ['longo demais', { MERCADOPAGO_PLATFORM_ID: 'd'.repeat(65) }],
  ])(
    'MERCADOPAGO_PLATFORM_ID %s: a order sai sem integration_data, e sai',
    async (_caso, config) => {
      const { registry, http } = montar({ config });
      const provedor = await registry.for({ tenantId: 't1', branchId: 'b1' });
      await provedor.createOrder(DEBITO);
      expect(http.calls[0].body).toBe(
        buildPointOrderBody(cobrancaDe(DEBITO), aparelhoDe(DEBITO)),
      );
      expect(http.calls[0].body).not.toContain('integration_data');
    },
  );

  it.each<[string, Montagem, string]>([
    ['filial sem conta ativa', { conta: null }, 'NO_ACCOUNT_LINKED'],
    [
      'conta sem credencial',
      {
        conta: {
          id: 'conta-1',
          credentialRef: null,
          externalAccountRef: CONTA,
          publicKey: null,
        },
      },
      'NO_ACCOUNT_LINKED',
    ],
    [
      'cofre que nao abre',
      { cofre: () => Promise.reject(new Error(`cofre: ${TOKEN}`)) },
      'CREDENTIAL_UNREADABLE',
    ],
    [
      'par de tokens ilegivel',
      { cofre: () => Promise.resolve('nao e json') },
      'CREDENTIAL_UNREADABLE',
    ],
  ])(
    '%s: vira a recusa da maquininha (%s), sem rede e sem 500',
    async (_caso, montagem, reason) => {
      const { registry, http } = montar(montagem);
      let erro: unknown;
      try {
        await registry.for({ tenantId: 't1', branchId: 'b1' });
      } catch (error) {
        erro = error;
      }
      expect(erro).toBeInstanceOf(PointTerminalUnavailableError);
      const recusa = erro as PointTerminalUnavailableError;
      expect(recusa.reason).toBe(reason);
      expect(String(recusa.message)).not.toContain(TOKEN);
      expect(traduzErroDaMaquininha(recusa)).toEqual({
        status: 503,
        code: 'POINT_TERMINAL_UNAVAILABLE',
        reason,
      });
      expect(http.calls).toHaveLength(0);
    },
  );

  it('com o renovador: o par renovado manda, e renovacao recusada e conta revogada', async () => {
    const pedidos: unknown[] = [];
    const prisma = {
      hasAmbientTransaction: () => false,
      paymentProviderAccount: {
        findFirst: () =>
          Promise.resolve({
            id: 'conta-1',
            credentialRef: 'cofre://mp/conta-1',
            externalAccountRef: CONTA,
            publicKey: null,
          }),
      },
    } as unknown as PrismaService;
    const respostas = [
      {
        accountId: 'conta-1',
        accessToken: 'TEST-renovado',
        accountRef: '999',
        publicKey: null,
      },
      null,
    ];
    const registry = new MercadoPagoPointOrdersRegistry(
      prisma,
      {} as SecretResolverService,
      new ConfigService({}),
      new FakeMercadoPagoOrdersTransport({}),
      {
        freshAccount: (input) => {
          pedidos.push(input);
          return Promise.resolve(respostas.shift() ?? null);
        },
      },
    );

    const renovado = await registry.for({ tenantId: 't1', branchId: 'b1' });
    expect(renovado.accountRef).toBe('999');
    expect(pedidos).toEqual([
      { tenantId: 't1', branchId: 'b1', accountId: 'conta-1' },
    ]);

    let erro: unknown;
    try {
      await registry.for({ tenantId: 't1', branchId: 'b1' });
    } catch (error) {
      erro = error;
    }
    expect(erro).toBeInstanceOf(PointTerminalUnavailableError);
    expect((erro as PointTerminalUnavailableError).reason).toBe(
      'ACCOUNT_REVOKED',
    );
  });
});
