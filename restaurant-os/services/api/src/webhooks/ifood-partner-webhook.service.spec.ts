import { Logger } from '@nestjs/common';
import { validateEnv } from '../config/env.schema';
import {
  IfoodPartnerWebhookService,
  isKeepalive,
  MAX_IFOOD_WEBHOOK_BODY_BYTES,
  readEvents,
} from './ifood-partner-webhook.service';
import {
  IFOOD_WEBHOOK_DEFAULT_ALLOWED_IPS,
  ifoodWebhookIpAllowed,
  normalizeClientIp,
  parseIfoodWebhookAllowedIps,
} from './ifood-webhook-ip-allowlist';

const CONNECTION = {
  id: 'conn-1',
  publicId: 'public-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  provider: 'ifood',
  mode: 'ACTIVE_WRITE',
  adapterVersion: 3,
  executionRevision: 7,
  secretRef: 'scoped:secret',
  config: { merchantId: 'merchant-1' },
  webhookSecretRef: null,
  webhookSignatureVersion: 1,
  webhookSecretRevision: 2,
};

/** Um IP da allowlist publicada pelo parceiro. */
const IFOOD_IP = IFOOD_WEBHOOK_DEFAULT_ALLOWED_IPS[0];

type Harness = ReturnType<typeof harness>;

function harness(
  options: {
    connection?: unknown;
    connectionError?: unknown;
    verify?: (...args: unknown[]) => boolean | Promise<boolean>;
    adapterHasVerifier?: boolean;
    receiveWebhook?: jest.Mock;
    enabled?: boolean;
    production?: boolean;
    /**
     * Sobrescreve envs pontuais sem derrubar as outras. Serve para provar a
     * capacidade DESLIGADA isoladamente: o resto do ambiente segue ligado, e o
     * 404 so pode ter vindo da capacidade que se apagou.
     */
    env?: Record<string, string>;
    /** Orcamento de espera do ack. Curto nos testes para nao somar segundos. */
    ackBudgetMs?: number;
    /**
     * `IFOOD_WEBHOOK_ALLOWED_IPS`. Ausente = allowlist DESLIGADA (string
     * vazia), para os testes de HMAC/ingestao nao dependerem do IP.
     */
    allowedIps?: string;
    /** Conexoes resolvidas pelo merchantId do corpo (URL unica). */
    merchantConnections?: unknown[];
    /** Conexoes vivas do provider (KEEPALIVE por app). */
    liveConnections?: unknown[];
  } = {},
) {
  const receiveWebhook =
    options.receiveWebhook ??
    jest.fn().mockResolvedValue({ duplicate: false, deferred: true });
  const verify = jest.fn(options.verify ?? (() => true));
  const adapter =
    options.adapterHasVerifier === false
      ? {}
      : { verifyWebhookSignature: verify };
  const runWithTenantScope = jest.fn((_scope: unknown, run: () => unknown) =>
    run(),
  );

  const service = new IfoodPartnerWebhookService(
    {
      get: (key: string, fallback: string | number) => {
        if (key === 'NODE_ENV') {
          return options.production ? 'production' : 'test';
        }
        if (key === 'IFOOD_WEBHOOK_ACK_BUDGET_MS') {
          return options.ackBudgetMs ?? 50;
        }
        if (key === 'IFOOD_WEBHOOK_ALLOWED_IPS') {
          return options.allowedIps ?? '';
        }
        if (options.env && key in options.env) return options.env[key];
        return options.enabled === false ? fallback : 'true';
      },
    } as never,
    { get: () => adapter } as never,
    { context: (connection: unknown) => ({ connection }) } as never,
    { receiveWebhook } as never,
    { runWithTenantScope } as never,
    {
      resolveConnectionForSignature: options.connectionError
        ? jest.fn().mockRejectedValue(options.connectionError)
        : jest
            .fn()
            .mockResolvedValue(
              'connection' in options ? options.connection : CONNECTION,
            ),
      resolveConnectionsForMerchant: options.connectionError
        ? jest.fn().mockRejectedValue(options.connectionError)
        : jest.fn().mockResolvedValue(options.merchantConnections ?? []),
      listLiveConnectionsForProvider: options.connectionError
        ? jest.fn().mockRejectedValue(options.connectionError)
        : jest.fn().mockResolvedValue(options.liveConnections ?? []),
    } as never,
  );

  return { service, verify, receiveWebhook, runWithTenantScope };
}

function request(overrides: Record<string, unknown> = {}) {
  const body = {
    id: 'evt-1',
    code: 'PLC',
    orderId: 'order-1',
    merchantId: 'merchant-1',
  };
  return {
    publicId: 'public-1',
    signature: 'abc123',
    headers: { 'content-type': 'application/json' },
    rawBody: Buffer.from(JSON.stringify(body)),
    body,
    ip: IFOOD_IP,
    ...overrides,
  };
}

/** Requisicao na URL UNICA por app: sem publicId, a conexao vem do corpo. */
function appRequest(overrides: Record<string, unknown> = {}) {
  return request({ publicId: null, ...overrides });
}

async function expectRejected(harnessed: Harness, input = request()) {
  await expect(harnessed.service.receive(input)).rejects.toMatchObject({
    status: 401,
  });
}

describe('webhook do iFood', () => {
  it('aceita o evento assinado e o entrega ao caminho unico de ingestao', async () => {
    const test = harness();

    await expect(test.service.receive(request())).resolves.toEqual({
      received: true,
      events: 1,
    });

    expect(test.receiveWebhook).toHaveBeenCalledTimes(1);
    expect(test.receiveWebhook).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        publicId: 'public-1',
        providerEventId: 'evt-1',
        // As revisoes verificadas viajam junto: e o que impede a fonte de
        // trocar entre a conferencia da assinatura e a materializacao.
        verifiedAdapterVersion: 3,
        verifiedExecutionRevision: 7,
        verifiedWebhookSecretRevision: 2,
      }),
    );
    expect(test.runWithTenantScope).toHaveBeenCalledWith(
      {
        tenantId: CONNECTION.tenantId,
        branchId: CONNECTION.branchId,
        source: 'provider-webhook',
      },
      expect.any(Function),
    );
  });

  it('recusa assinatura invalida sem ingerir nada', async () => {
    const test = harness({ verify: () => false });

    await expectRejected(test);

    expect(test.receiveWebhook).not.toHaveBeenCalled();
  });

  it('recusa quando o adapter nao sabe verificar assinatura', async () => {
    // Fail-closed: recurso ausente NAO vira "aceita sem conferir".
    const test = harness({ adapterHasVerifier: false });

    await expectRejected(test);

    expect(test.receiveWebhook).not.toHaveBeenCalled();
  });

  it('recusa quando o verificador do adapter explode', async () => {
    const test = harness({
      verify: () => {
        throw new Error('boom');
      },
    });

    await expectRejected(test);

    expect(test.receiveWebhook).not.toHaveBeenCalled();
  });

  it('responde a conexao desconhecida com a MESMA recusa da assinatura errada', async () => {
    // Sem isto, quem tem so a URL enumera publicIds validos pela diferenca
    // entre as respostas.
    const unknownConnection = await harness({ connection: null })
      .service.receive(request())
      .catch((error: { status: number; message: string }) => error);
    const badSignature = await harness({ verify: () => false })
      .service.receive(request())
      .catch((error: { status: number; message: string }) => error);

    expect(unknownConnection).toMatchObject({ status: 401 });
    expect(badSignature).toMatchObject({ status: 401 });
    expect((unknownConnection as Error).message).toBe(
      (badSignature as Error).message,
    );
  });

  it('responde 503 quando o banco falha antes de resolver a conexao', async () => {
    const test = harness({
      connectionError: Object.assign(new Error('pool timeout'), {
        code: 'P2024',
      }),
    });

    await expect(test.service.receive(request())).rejects.toMatchObject({
      status: 503,
    });
    expect(test.verify).not.toHaveBeenCalled();
    expect(test.receiveWebhook).not.toHaveBeenCalled();
  });

  it('recusa corpo acima do teto ANTES de gastar HMAC nele', async () => {
    const test = harness();
    const rawBody = Buffer.alloc(MAX_IFOOD_WEBHOOK_BODY_BYTES + 1);

    await expect(
      test.service.receive(request({ rawBody })),
    ).rejects.toMatchObject({ status: 413 });

    expect(test.verify).not.toHaveBeenCalled();
    expect(test.receiveWebhook).not.toHaveBeenCalled();
  });

  it('responde 503 quando a ingestao nao prova commit dentro do orcamento', async () => {
    // O timeout pode vencer antes ate do claim. Responder 202 nesse ponto
    // perderia o evento se o processo morresse; 503 preserva a redelivery.
    const never = jest.fn().mockReturnValue(new Promise(() => {}));
    const test = harness({ receiveWebhook: never, ackBudgetMs: 20 });

    await expect(test.service.receive(request())).rejects.toMatchObject({
      status: 503,
    });
    expect(never).toHaveBeenCalledTimes(1);
  });

  it('timeout seguido de commit tardio permite replay idempotente', async () => {
    let commit: ((value: { duplicate: false }) => void) | undefined;
    const receiveWebhook = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<{ duplicate: false }>((resolve) => {
            commit = resolve;
          }),
      )
      .mockResolvedValueOnce({
        duplicate: true,
        inFlight: false,
        receiptId: 'receipt-processed',
      });
    const test = harness({ receiveWebhook, ackBudgetMs: 5 });

    await expect(test.service.receive(request())).rejects.toMatchObject({
      status: 503,
    });
    if (!commit) throw new Error('ingestao nao iniciou');
    commit({ duplicate: false });
    await new Promise((resolve) => setImmediate(resolve));

    await expect(test.service.receive(request())).resolves.toEqual({
      received: true,
      events: 1,
    });
    expect(receiveWebhook).toHaveBeenCalledTimes(2);
  });

  it('so devolve o 202 depois de a ingestao gravar, quando ela cabe no orcamento', async () => {
    // O 202 e acknowledgment DEFINITIVO (o iFood nao reentrega evento
    // confirmado). Responder antes de qualquer escrita durar transformaria um
    // restart no meio da requisicao em evento que nunca existiu.
    const order: string[] = [];
    const slow = jest.fn(
      () =>
        new Promise((resolve) =>
          setTimeout(() => {
            order.push('recibo');
            resolve({ duplicate: false });
          }, 10),
        ),
    );
    const test = harness({ receiveWebhook: slow, ackBudgetMs: 500 });

    await test.service.receive(request());
    order.push('202');

    expect(order).toEqual(['recibo', '202']);
  });

  it('recusa 202 para replay cujo receipt ainda esta em voo', async () => {
    const test = harness({
      receiveWebhook: jest.fn().mockResolvedValue({
        duplicate: true,
        inFlight: true,
        receiptId: 'receipt-processing',
      }),
    });

    await expect(test.service.receive(request())).rejects.toMatchObject({
      status: 503,
    });
  });

  it('aceita replay somente quando o receipt anterior ja esta processado', async () => {
    const test = harness({
      receiveWebhook: jest.fn().mockResolvedValue({
        duplicate: true,
        inFlight: false,
        receiptId: 'receipt-processed',
      }),
    });

    await expect(test.service.receive(request())).resolves.toEqual({
      received: true,
      events: 1,
    });
  });

  it('carimba o recibo com a porta do PARCEIRO', async () => {
    // Recibo da porta generica e assinado com o NOSSO segredo e nao prova
    // nada sobre a URL cadastrada no Portal — o checklist de prontidao le
    // este campo para decidir o item do webhook.
    const test = harness();

    await test.service.receive(request());

    expect(test.receiveWebhook).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'PARTNER' }),
    );
  });

  it('devolve 5xx quando a ingestao falha dentro do orcamento, para o parceiro reentregar', async () => {
    // Antes: 202 + uma linha de log, e o evento morria porque o parceiro
    // considera entregue o que recebeu ack.
    const failing = jest.fn().mockRejectedValue(new Error('falhou'));
    const errors = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const test = harness({ receiveWebhook: failing, ackBudgetMs: 500 });

    await expect(test.service.receive(request())).rejects.toMatchObject({
      status: 503,
    });

    expect(errors).toHaveBeenCalledTimes(1);
    errors.mockRestore();
  });

  it('responde 503 e observa a falha tardia sem rejeicao nao tratada', async () => {
    const failing = jest.fn(
      () =>
        new Promise((_resolve, reject) =>
          setTimeout(() => reject(new Error('falhou')), 30),
        ),
    );
    const errors = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const test = harness({ receiveWebhook: failing, ackBudgetMs: 1 });

    await expect(test.service.receive(request())).rejects.toMatchObject({
      status: 503,
    });
    await new Promise((resolve) => setTimeout(resolve, 60));

    expect(errors).toHaveBeenCalledTimes(1);
    errors.mockRestore();
  });

  it('nunca escreve corpo nem assinatura em log', async () => {
    const failing = jest.fn().mockRejectedValue(new Error('falhou'));
    const errors = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const test = harness({ receiveWebhook: failing });
    const body = { id: 'evt-1', customer: { name: 'Fulano', phone: '11999' } };

    await test.service
      .receive(request({ body, rawBody: Buffer.from(JSON.stringify(body)) }))
      .catch(() => undefined);
    await new Promise((resolve) => setImmediate(resolve));

    const logged = errors.mock.calls.flat().join(' ');
    expect(logged).not.toContain('Fulano');
    expect(logged).not.toContain('11999');
    expect(logged).not.toContain('abc123');
    errors.mockRestore();
  });

  it('fica fechado enquanto a rota nao for habilitada no ambiente', async () => {
    const test = harness({ enabled: false });

    await expect(test.service.receive(request())).rejects.toMatchObject({
      status: 404,
    });
    expect(test.receiveWebhook).not.toHaveBeenCalled();
  });

  it('em producao a rota permanece invisivel ate INT-01 ser certificado', async () => {
    const test = harness({ production: true });

    await expect(test.service.receive(request())).rejects.toMatchObject({
      status: 404,
    });
    expect(test.receiveWebhook).not.toHaveBeenCalled();
  });

  it.each([
    ['IFOOD_ENABLED', { IFOOD_ENABLED: 'false' }],
    ['INTEGRATION_WRITES_ENABLED', { INTEGRATION_WRITES_ENABLED: 'false' }],
    ['INTEGRATION_SYNC_ENABLED', { INTEGRATION_SYNC_ENABLED: 'false' }],
    ['IFOOD_WEBHOOK_ENABLED', { IFOOD_WEBHOOK_ENABLED: 'false' }],
  ])('some em producao sem %s', async (_nome, env) => {
    const test = harness({ production: true, env });

    await expect(test.service.receive(request())).rejects.toMatchObject({
      status: 404,
    });
    expect(test.receiveWebhook).not.toHaveBeenCalled();
  });

  it('da um recibo proprio a cada evento do lote', async () => {
    const test = harness();
    const body = [{ id: 'evt-1' }, { id: 'evt-2' }];

    await expect(
      test.service.receive(
        request({ body, rawBody: Buffer.from(JSON.stringify(body)) }),
      ),
    ).resolves.toEqual({ received: true, events: 2 });

    const calls = test.receiveWebhook.mock.calls as unknown as Array<
      [{ providerEventId: string; body: unknown }]
    >;
    expect(calls.map(([call]) => call.providerEventId)).toEqual([
      'evt-1',
      'evt-2',
    ]);
    // Cada chamada leva o EVENTO, nao o lote: o parser do adapter recebe
    // sempre a mesma forma.
    expect(calls[0][0].body).toEqual({ id: 'evt-1' });
  });
});

describe('202 imediato com recibo duravel (P1-4)', () => {
  it('pede ao sync o claim DIFERIDO: corpo gravado no recibo, parser depois', async () => {
    // O que a rota espera e o claim duravel; o GET do detalhe no parceiro e
    // a persistencia correm no processador do scheduler. E assim que o 202
    // cabe em 2 s sem mentir.
    const test = harness();

    await expect(test.service.receive(request())).resolves.toEqual({
      received: true,
      events: 1,
    });

    expect(test.receiveWebhook).toHaveBeenCalledWith(
      expect.objectContaining({ defer: true, source: 'PARTNER' }),
    );
  });

  it('redelivery de um recibo em voo COM payload recebe 202 (ja e duravel)', async () => {
    // Antes, todo recibo PROCESSING virava 503 porque so tinha hash + lease.
    // Com o payload gravado, o evento sobrevive a um crash: a redelivery
    // nao tem mais o que acrescentar.
    const test = harness({
      receiveWebhook: jest.fn().mockResolvedValue({
        duplicate: true,
        inFlight: true,
        durable: true,
        receiptId: 'receipt-durable',
      }),
    });

    await expect(test.service.receive(request())).resolves.toEqual({
      received: true,
      events: 1,
    });
  });

  it('redelivery de um recibo em voo SEM payload (legado) segue 503', async () => {
    const test = harness({
      receiveWebhook: jest.fn().mockResolvedValue({
        duplicate: true,
        inFlight: true,
        durable: false,
        receiptId: 'receipt-legacy',
      }),
    });

    await expect(test.service.receive(request())).rejects.toMatchObject({
      status: 503,
    });
  });
});

describe('allowlist de IPs de origem (P2-6)', () => {
  it('IP fora da lista e recusado ANTES do HMAC, sem detalhe e sem corpo no log', async () => {
    const warnings = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const test = harness({
      allowedIps: IFOOD_WEBHOOK_DEFAULT_ALLOWED_IPS.join(','),
    });
    const body = { id: 'evt-1', code: 'PLC', customer: { name: 'Fulano' } };

    const error = await test.service
      .receive(
        request({
          ip: '203.0.113.9',
          body,
          rawBody: Buffer.from(JSON.stringify(body)),
        }),
      )
      .catch((caught: { status: number; message: string }) => caught);

    expect(error).toMatchObject({ status: 401, message: 'Webhook recusado.' });
    expect(test.verify).not.toHaveBeenCalled();
    expect(test.receiveWebhook).not.toHaveBeenCalled();
    const logged = warnings.mock.calls.flat().join(' ');
    expect(logged).toContain('203.0.113.9');
    expect(logged).not.toContain('Fulano');
    expect(logged).not.toContain('abc123');
    warnings.mockRestore();
  });

  it('IP da lista passa, inclusive mapeado em IPv6 pelo socket dual-stack', async () => {
    const test = harness({
      allowedIps: IFOOD_WEBHOOK_DEFAULT_ALLOWED_IPS.join(','),
    });

    await expect(
      test.service.receive(request({ ip: IFOOD_IP })),
    ).resolves.toEqual({ received: true, events: 1 });
    await expect(
      test.service.receive(request({ ip: `::ffff:${IFOOD_IP}` })),
    ).resolves.toEqual({ received: true, events: 1 });
  });

  it('IP desconhecido com a lista ligada e recusa; lista vazia desliga a conferencia', async () => {
    const on = harness({ allowedIps: IFOOD_IP });
    await expect(
      on.service.receive(request({ ip: null })),
    ).rejects.toMatchObject({ status: 401 });

    const off = harness({ allowedIps: '' });
    await expect(
      off.service.receive(request({ ip: '203.0.113.9' })),
    ).resolves.toEqual({ received: true, events: 1 });
  });

  it('a conferencia vem DEPOIS da flag do ambiente: rota fechada continua 404', async () => {
    const test = harness({ enabled: false, allowedIps: IFOOD_IP });

    await expect(
      test.service.receive(request({ ip: '203.0.113.9' })),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('parse da lista: virgulas, espacos, caixa e IPv4 mapeado', () => {
    expect(parseIfoodWebhookAllowedIps(undefined)).toBeNull();
    expect(parseIfoodWebhookAllowedIps('')).toBeNull();
    expect(parseIfoodWebhookAllowedIps(' , ')).toBeNull();
    expect([
      ...(parseIfoodWebhookAllowedIps(' 1.2.3.4, ::FFFF:5.6.7.8 ,') ?? []),
    ]).toEqual(['1.2.3.4', '5.6.7.8']);
    expect(normalizeClientIp('::ffff:1.2.3.4')).toBe('1.2.3.4');
    expect(normalizeClientIp('2001:DB8::1')).toBe('2001:db8::1');
    expect(ifoodWebhookIpAllowed('x', null)).toBe(true);
    expect(ifoodWebhookIpAllowed(null, new Set(['1.2.3.4']))).toBe(false);
  });

  it('o default do ambiente sao os 5 IPs publicados e a string vazia sobrevive ao parse', () => {
    const base = {
      DATABASE_URL: 'postgresql://user@localhost:5432/db',
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      JWT_REFRESH_SECRET: 'b'.repeat(32),
    };
    expect(validateEnv({ ...base }).IFOOD_WEBHOOK_ALLOWED_IPS).toBe(
      IFOOD_WEBHOOK_DEFAULT_ALLOWED_IPS.join(','),
    );
    expect(IFOOD_WEBHOOK_DEFAULT_ALLOWED_IPS).toHaveLength(5);
    // Vazio e a forma de DESLIGAR: o zod so aplica default em undefined.
    expect(
      validateEnv({ ...base, IFOOD_WEBHOOK_ALLOWED_IPS: '' })
        .IFOOD_WEBHOOK_ALLOWED_IPS,
    ).toBe('');
  });
});

describe('KEEPALIVE (P2-7)', () => {
  const keepaliveBody = (extra: Record<string, unknown> = {}) => {
    const body = {
      id: 'ka-1',
      code: 'KEEPALIVE',
      fullCode: 'KEEPALIVE',
      ...extra,
    };
    return { body, rawBody: Buffer.from(JSON.stringify(body)) };
  };

  it('na URL por conexao responde os merchantIds da conexao SEM claim', async () => {
    const test = harness();

    await expect(
      test.service.receive(request(keepaliveBody())),
    ).resolves.toEqual({ merchantIds: ['merchant-1'] });

    expect(test.verify).toHaveBeenCalledTimes(1);
    expect(test.receiveWebhook).not.toHaveBeenCalled();
    expect(test.runWithTenantScope).not.toHaveBeenCalled();
  });

  it('na URL unica com merchantId responde pelo merchant do corpo', async () => {
    const test = harness({ merchantConnections: [CONNECTION] });

    await expect(
      test.service.receive(
        appRequest(keepaliveBody({ merchantId: 'merchant-1' })),
      ),
    ).resolves.toEqual({ merchantIds: ['merchant-1'] });
    expect(test.receiveWebhook).not.toHaveBeenCalled();
  });

  it('na URL unica sem merchantId lista os merchants de toda conexao cuja assinatura fecha', async () => {
    // KEEPALIVE por app: a credencial e o conjunto de conexoes que assinam
    // com o mesmo clientSecret. A de outro app (assinatura nao fecha) fica
    // de fora; o mesmo merchant em duas conexoes aparece uma vez.
    const other = {
      ...CONNECTION,
      id: 'conn-2',
      publicId: 'public-2',
      config: { merchantId: 'merchant-2' },
    };
    const foreign = {
      ...CONNECTION,
      id: 'conn-3',
      publicId: 'public-3',
      config: { merchantId: 'merchant-3' },
    };
    const duplicate = { ...CONNECTION, id: 'conn-4', publicId: 'public-4' };
    const test = harness({
      liveConnections: [CONNECTION, other, foreign, duplicate],
      verify: (context: unknown) =>
        (context as { connection: { id: string } }).connection.id !== 'conn-3',
    });

    await expect(
      test.service.receive(appRequest(keepaliveBody())),
    ).resolves.toEqual({ merchantIds: ['merchant-1', 'merchant-2'] });
    expect(test.verify).toHaveBeenCalledTimes(4);
    expect(test.receiveWebhook).not.toHaveBeenCalled();
  });

  it('KEEPALIVE com assinatura errada e recusado como qualquer evento', async () => {
    const test = harness({ verify: () => false });

    await expect(
      test.service.receive(request(keepaliveBody())),
    ).rejects.toMatchObject({ status: 401 });
  });

  it('reconhece o KEEPALIVE por code ou fullCode, so em corpo unico', () => {
    expect(isKeepalive({ code: 'KEEPALIVE' })).toBe(true);
    expect(isKeepalive({ fullCode: 'KEEPALIVE' })).toBe(true);
    expect(isKeepalive({ code: 'PLC' })).toBe(false);
    expect(isKeepalive([{ code: 'KEEPALIVE' }])).toBe(false);
    expect(isKeepalive('KEEPALIVE')).toBe(false);
  });
});

describe('URL unica por app (P1-3)', () => {
  it('resolve a conexao pelo merchantId do corpo e ingere com o publicId DELA', async () => {
    const test = harness({ merchantConnections: [CONNECTION] });

    await expect(test.service.receive(appRequest())).resolves.toEqual({
      received: true,
      events: 1,
    });

    expect(test.receiveWebhook).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        publicId: 'public-1',
        providerEventId: 'evt-1',
        verifiedAdapterVersion: 3,
        verifiedExecutionRevision: 7,
        verifiedWebhookSecretRevision: 2,
      }),
    );
  });

  it('tenta a assinatura em cada candidata do merchant e fica com a que fecha', async () => {
    // O clientSecret e por conexao (selado): com o mesmo merchant em duas
    // conexoes, a assinatura so fecha na que tem a credencial do app que
    // enviou.
    const stale = { ...CONNECTION, id: 'conn-old', publicId: 'public-old' };
    const test = harness({
      merchantConnections: [stale, CONNECTION],
      verify: (context: unknown) =>
        (context as { connection: { id: string } }).connection.id === 'conn-1',
    });

    await expect(test.service.receive(appRequest())).resolves.toEqual({
      received: true,
      events: 1,
    });
    expect(test.verify).toHaveBeenCalledTimes(2);
    expect(test.receiveWebhook).toHaveBeenCalledTimes(1);
    expect(test.receiveWebhook).toHaveBeenCalledWith(
      expect.objectContaining({ publicId: 'public-1' }),
    );
  });

  it('merchant sem conexao: 202 com descarte LOGADO, nunca 401', async () => {
    // O parceiro entrega na URL do app os eventos de todos os merchants dele,
    // inclusive os ainda nao cadastrados aqui. 401 faria o iFood reentregar e
    // contaria contra o ACK ratio do app inteiro.
    const warnings = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const test = harness({ merchantConnections: [] });
    const body = {
      id: 'evt-9',
      code: 'PLC',
      orderId: 'order-9',
      merchantId: 'merchant-desconhecido',
      customer: { name: 'Fulano' },
    };

    await expect(
      test.service.receive(
        appRequest({ body, rawBody: Buffer.from(JSON.stringify(body)) }),
      ),
    ).resolves.toEqual({ received: true, events: 0, discarded: true });

    expect(test.verify).not.toHaveBeenCalled();
    expect(test.receiveWebhook).not.toHaveBeenCalled();
    const logged = warnings.mock.calls.flat().join(' ');
    expect(logged).toContain('merchant-desconhecido');
    expect(logged).toContain('PLC');
    expect(logged).not.toContain('Fulano');
    warnings.mockRestore();
  });

  it('evento sem merchantId na URL unica nao tem dono: recusa uniforme', async () => {
    const test = harness({ liveConnections: [CONNECTION] });
    const body = { id: 'evt-1', code: 'PLC', orderId: 'order-1' };

    await expect(
      test.service.receive(
        appRequest({ body, rawBody: Buffer.from(JSON.stringify(body)) }),
      ),
    ).rejects.toMatchObject({ status: 401 });
    expect(test.receiveWebhook).not.toHaveBeenCalled();
  });

  it('lote que mistura merchants e recusado inteiro (400) em vez de ingerir pela metade', async () => {
    const test = harness({ merchantConnections: [CONNECTION] });
    const body = [
      { id: 'evt-1', merchantId: 'merchant-1' },
      { id: 'evt-2', merchantId: 'merchant-2' },
    ];

    await expect(
      test.service.receive(
        appRequest({ body, rawBody: Buffer.from(JSON.stringify(body)) }),
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(test.receiveWebhook).not.toHaveBeenCalled();
  });

  it('falha de banco ao resolver o merchant e 503, para o parceiro reentregar', async () => {
    const test = harness({
      connectionError: Object.assign(new Error('pool timeout'), {
        code: 'P2024',
      }),
    });

    await expect(test.service.receive(appRequest())).rejects.toMatchObject({
      status: 503,
    });
    expect(test.verify).not.toHaveBeenCalled();
  });

  it('a URL por conexao (compat) nao consulta o merchant do corpo', async () => {
    const test = harness({ merchantConnections: [] });

    await expect(test.service.receive(request())).resolves.toEqual({
      received: true,
      events: 1,
    });
  });
});

describe('a chave que abre a rota sobrevive a validacao de ambiente', () => {
  const base = {
    DATABASE_URL: 'postgresql://user@localhost:5432/db',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
  };

  it('mantem IFOOD_WEBHOOK_ENABLED depois do parse', () => {
    // `validateEnv` devolve `parsed.data`: chave NAO declarada no schema e
    // descartada pelo zod. Sem esta declaracao a variavel existiria no
    // ambiente, o ConfigService leria `undefined` e a rota ficaria morta em
    // silencio — com o parceiro recebendo 503 e marcando a loja offline.
    expect(
      validateEnv({ ...base, IFOOD_WEBHOOK_ENABLED: 'true' })
        .IFOOD_WEBHOOK_ENABLED,
    ).toBe('true');
  });

  it('nasce fechada quando ninguem configura', () => {
    expect(validateEnv({ ...base }).IFOOD_WEBHOOK_ENABLED).toBe('false');
  });

  it('nao depende do fan-out de saida para existir', () => {
    // `WEBHOOKS_ENABLED=true` exige Kafka e o relay do outbox; a entrada do
    // parceiro nao pode herdar essa exigencia.
    expect(
      validateEnv({ ...base, IFOOD_WEBHOOK_ENABLED: 'true' }).WEBHOOKS_ENABLED,
    ).toBe('false');
  });
});

describe('chave de idempotencia do evento', () => {
  it('usa o id do parceiro quando ele vem', () => {
    expect(readEvents({ id: 'evt-1' }, Buffer.from('{}'))).toEqual([
      { providerEventId: 'evt-1', body: { id: 'evt-1' } },
    ]);
  });

  it('deriva do corpo cru quando o evento chega sem id, e marca como derivada', () => {
    // Aceitar sem chave faria a retentativa do parceiro materializar o mesmo
    // pedido duas vezes.
    const raw = Buffer.from('{"orderId":"x"}');
    const [event] = readEvents({ orderId: 'x' }, raw);

    expect(event.providerEventId).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(readEvents({ orderId: 'x' }, raw)[0].providerEventId).toBe(
      event.providerEventId,
    );
  });

  it('descarta lote acima do teto em vez de ingerir pela metade', () => {
    const many = Array.from({ length: 51 }, (_, index) => ({
      id: `evt-${index}`,
    }));

    expect(readEvents(many, Buffer.from('[]'))).toEqual([]);
  });

  it('recusa o LOTE inteiro quando um evento vem sem id, em vez de perder o evento', () => {
    // O hash derivado seria do lote inteiro e nao serve de chave para o item.
    // Descartar o item em silencio devolveria 202 contando so os
    // sobreviventes: o parceiro considera o lote entregue, e um
    // ORDER_CANCELLED perdido deixa o pedido aberto na cozinha. Lote vazio faz
    // o chamador responder 400 e o parceiro reentregar.
    expect(
      readEvents([{ id: 'evt-1' }, { orderId: 'sem-id' }], Buffer.from('[]')),
    ).toEqual([]);
  });
});
