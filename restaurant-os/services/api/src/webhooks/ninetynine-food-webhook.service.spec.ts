import { createHash } from 'node:crypto';
import { NinetyNineFoodWebhookService } from './ninetynine-food-webhook.service';

const SECRET = 'segredo-do-app';
const ORDER_ID = '5764607801871631353';
const RAW = `{"app_id":5764607720542439624,"app_shop_id":"mawall-teste-001","type":"orderNew","timestamp":1615432308,"data":{"order_id":${ORDER_ID}}}`;
const sign = (raw: string, secret = SECRET) =>
  createHash('md5')
    .update(raw + secret)
    .digest('hex');

const CONNECTION = {
  id: 'c1',
  publicId: 'pub-1',
  tenantId: 't1',
  branchId: 'b1',
  provider: 'ninetynine-food',
  adapterVersion: 1,
  executionRevision: 3,
  webhookSecretRevision: 0,
  secretRef: 's1',
  config: { merchantId: 'mawall-teste-001' },
};

function build(options: {
  env?: Record<string, string>;
  candidates?: unknown[] | Error;
  receive?: jest.Mock;
  verify?: unknown;
}) {
  const env: Record<string, string> = {
    NODE_ENV: 'test',
    NINETYNINE_FOOD_WEBHOOK_ENABLED: 'true',
    ...options.env,
  };
  const receiveWebhook =
    options.receive ?? jest.fn().mockResolvedValue({ durable: true });
  const resolveConnectionsForMerchant = jest.fn(() =>
    options.candidates instanceof Error
      ? Promise.reject(options.candidates)
      : Promise.resolve(options.candidates ?? [CONNECTION]),
  );
  const verifyWebhookSignature =
    'verify' in options
      ? options.verify
      : (
          _context: unknown,
          input: { rawBody: Buffer; signature: string | null },
        ) => input.signature === sign(input.rawBody.toString('utf8'));
  const service = new NinetyNineFoodWebhookService(
    {
      get: (key: string, fallback?: unknown) => env[key] ?? fallback,
    } as never,
    { get: () => ({ verifyWebhookSignature }) } as never,
    { context: (connection: unknown) => connection } as never,
    { receiveWebhook } as never,
    {
      runWithTenantScope: (_scope: unknown, work: () => unknown) => work(),
    } as never,
    { resolveConnectionsForMerchant } as never,
  );
  return { service, receiveWebhook, resolveConnectionsForMerchant };
}

const input = (raw = RAW, signature: string | null = sign(raw)) => ({
  signature,
  headers: { 'content-type': 'application/json' },
  rawBody: Buffer.from(raw),
});

describe('NinetyNineFoodWebhookService', () => {
  it('autentica, grava o recibo e responde o ack da 99Food', async () => {
    const { service, receiveWebhook, resolveConnectionsForMerchant } = build(
      {},
    );
    await expect(service.receive(input())).resolves.toEqual({
      errno: 0,
      errmsg: 'ok',
    });
    expect(resolveConnectionsForMerchant).toHaveBeenCalledWith(
      'ninetynine-food',
      'mawall-teste-001',
    );
    const call = (
      receiveWebhook.mock.calls as Array<[Record<string, unknown>]>
    )[0][0];
    expect(call).toMatchObject({
      tenantId: 't1',
      branchId: 'b1',
      publicId: 'pub-1',
      verifiedAdapterVersion: 1,
      verifiedExecutionRevision: 3,
      verifiedWebhookSecretRevision: 0,
      source: 'PARTNER',
      defer: true,
    });
    // O corpo gravado no recibo leva o order_id INTEIRO, como texto.
    expect((call.body as { data: { order_id: string } }).data.order_id).toBe(
      ORDER_ID,
    );
    expect(call.providerEventId).toMatch(/^orderNew:5764607801871631353:/);
    expect(String(call.providerEventId).length).toBeLessThanOrEqual(191);
  });

  it('a reentrega do mesmo corpo usa a mesma chave de evento', async () => {
    const { service, receiveWebhook } = build({});
    await service.receive(input());
    await service.receive(input());
    const calls = receiveWebhook.mock.calls as Array<
      [{ providerEventId: string }]
    >;
    expect(calls[0][0].providerEventId).toBe(calls[1][0].providerEventId);
  });

  it('responde 404 com a flag desligada e em producao sem a chave propria', async () => {
    for (const env of [
      { NINETYNINE_FOOD_WEBHOOK_ENABLED: 'false' },
      { NODE_ENV: 'production' },
      { NODE_ENV: 'production', NINETYNINE_FOOD_PRODUCTION_ENABLED: 'false' },
    ]) {
      const { service, resolveConnectionsForMerchant } = build({ env });
      await expect(service.receive(input())).rejects.toMatchObject({
        status: 404,
      });
      expect(resolveConnectionsForMerchant).not.toHaveBeenCalled();
    }
  });

  it('em producao com NINETYNINE_FOOD_PRODUCTION_ENABLED a rota recebe', async () => {
    const { service, receiveWebhook } = build({
      env: {
        NODE_ENV: 'production',
        NINETYNINE_FOOD_PRODUCTION_ENABLED: 'true',
      },
    });
    await service.receive(input());
    expect(receiveWebhook).toHaveBeenCalledTimes(1);
  });

  it('recusa com 401 assinatura errada, ausente ou adapter sem verificador', async () => {
    for (const options of [
      { signature: sign(RAW, 'outro-segredo') },
      { signature: null },
      { signature: sign(RAW), verify: undefined },
    ] as Array<{ signature: string | null; verify?: unknown }>) {
      const { service, receiveWebhook } = build(
        'verify' in options ? { verify: options.verify } : {},
      );
      await expect(
        service.receive(input(RAW, options.signature)),
      ).rejects.toMatchObject({ status: 401 });
      expect(receiveWebhook).not.toHaveBeenCalled();
    }
  });

  it('descarta com ack o evento de loja sem conexao, sem gravar nada', async () => {
    const { service, receiveWebhook } = build({ candidates: [] });
    await expect(service.receive(input())).resolves.toEqual({
      errno: 0,
      errmsg: 'ok',
    });
    expect(receiveWebhook).not.toHaveBeenCalled();
  });

  it('recusa corpo que nao e JSON, sem loja ou grande demais', async () => {
    const { service } = build({});
    await expect(service.receive(input('nao-json'))).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      service.receive(input('{"type":"orderNew","data":{}}')),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      service.receive({
        signature: 'x',
        headers: {},
        rawBody: Buffer.alloc(512 * 1024 + 1),
      }),
    ).rejects.toMatchObject({ status: 413 });
  });

  it('devolve 503, nunca ack, quando o recibo nao fica duravel', async () => {
    const cases = [
      { candidates: new Error('db fora') },
      { receive: jest.fn().mockRejectedValue(new Error('falhou')) },
      { receive: jest.fn().mockResolvedValue({ inFlight: true }) },
      {
        receive: jest.fn(() => new Promise(() => undefined)),
        env: { NINETYNINE_FOOD_WEBHOOK_ACK_BUDGET_MS: '5' },
      },
    ];
    for (const options of cases) {
      const { service } = build(options);
      await expect(service.receive(input())).rejects.toMatchObject({
        status: 503,
      });
    }
  });
});
