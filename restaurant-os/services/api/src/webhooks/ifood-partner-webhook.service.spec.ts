import { Logger } from '@nestjs/common';
import { validateEnv } from '../config/env.schema';
import {
  IfoodPartnerWebhookService,
  MAX_IFOOD_WEBHOOK_BODY_BYTES,
  readEvents,
} from './ifood-partner-webhook.service';

const CONNECTION = {
  id: 'conn-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  provider: 'ifood',
  mode: 'ACTIVE_WRITE',
  adapterVersion: 3,
  executionRevision: 7,
  secretRef: 'scoped:secret',
  config: {},
  webhookSecretRef: null,
  webhookSignatureVersion: 1,
  webhookSecretRevision: 2,
};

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
  } = {},
) {
  const receiveWebhook =
    options.receiveWebhook ?? jest.fn().mockResolvedValue({ duplicate: false });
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
    } as never,
  );

  return { service, verify, receiveWebhook, runWithTenantScope };
}

function request(overrides: Record<string, unknown> = {}) {
  const body = { id: 'evt-1', code: 'PLC', orderId: 'order-1' };
  return {
    publicId: 'public-1',
    signature: 'abc123',
    headers: { 'content-type': 'application/json' },
    rawBody: Buffer.from(JSON.stringify(body)),
    body,
    ...overrides,
  };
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

  /**
   * INT-01 LIBERADO POR DECISAO DO DONO EM 16/08/2026, SEM CERTIFICACAO
   * (docs/releases/int01-owner-release-2026-08-16.md).
   *
   * Ate 15/08/2026 esta rota respondia 404 em producao mesmo com todas as
   * envs ligadas, porque a parede de compilacao zerava as capacidades. Agora
   * quem decide e a env — e a porta continua fechada nos tres jeitos de nao
   * pedir. Este par existe para que o dia em que alguem religar a parede (ou
   * afrouxar o fail-closed) apareca como teste vermelho, e nao como uma loja
   * marcada offline pelo parceiro.
   */
  it('em producao a rota responde quando as capacidades de integracao estao ligadas', async () => {
    const test = harness({ production: true });

    await expect(test.service.receive(request())).resolves.toEqual({
      received: true,
      events: 1,
    });
    expect(test.receiveWebhook).toHaveBeenCalled();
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
