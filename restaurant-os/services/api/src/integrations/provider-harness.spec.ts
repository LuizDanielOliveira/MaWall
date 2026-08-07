import {
  IntegrationAdapterError,
  type HttpRequest,
} from './contracts/integration-adapter';
import {
  HarnessClock,
  ScriptedSecretResolver,
  ScriptedTransport,
  assertScenarioInvariants,
  goldenManifestKeys,
  goldenSha256,
  goldenText,
  listGoldenKeys,
  type ScenarioObservation,
} from '../../test/provider-harness';

/**
 * O harness de provider (QA-PROVIDER-001) se prova aqui: transporte
 * programavel, relogio, goldens versionados e — o mais importante — que os
 * invariantes da matriz REPROVAM comportamento errado. Uma matriz que so
 * aprova nunca protegeu ninguem.
 */
describe('ScriptedTransport', () => {
  const request = (url: string): HttpRequest => ({ method: 'GET', url });

  it('anda a fila por rota e repete a ultima entrada para sempre', async () => {
    const transport = new ScriptedTransport({
      '/events': [{ status: 200, body: 'primeira' }, { status: 204 }],
    });
    const first = await transport.request(request('https://api.x/events'));
    const second = await transport.request(request('https://api.x/events'));
    const third = await transport.request(request('https://api.x/events'));
    expect(first).toEqual({ status: 200, body: 'primeira' });
    expect(second.status).toBe(204);
    expect(third.status).toBe(204);
  });

  it('rota sem roteiro rejeita com erro explicito', async () => {
    const transport = new ScriptedTransport({ '/known': [{ status: 200 }] });
    await expect(
      transport.request(request('https://api.x/unknown')),
    ).rejects.toThrow('sem roteiro para GET https://api.x/unknown');
  });

  it('a primeira rota inserida vence quando duas casam com a URL', async () => {
    const transport = new ScriptedTransport({
      '/orders/o-1/confirm': [{ status: 202 }],
      '/orders/o-1': [{ status: 200, body: { id: 'o-1' } }],
    });
    const response = await transport.request(
      request('https://api.x/orders/o-1/confirm'),
    );
    expect(response.status).toBe(202);
  });

  it('timeout rejeita com o MESMO erro do transporte real (retryable)', async () => {
    const transport = new ScriptedTransport({
      '/events': [{ kind: 'timeout' }],
    });
    const failure = await transport
      .request(request('https://api.x/events'))
      .then(
        () => null,
        (error: unknown) => error,
      );
    expect(failure).toBeInstanceOf(IntegrationAdapterError);
    expect((failure as IntegrationAdapterError).code).toBe(
      'INTEGRATION_HTTP_DEADLINE_EXCEEDED',
    );
    expect((failure as IntegrationAdapterError).retryable).toBe(true);
  });

  it('connection-drop rejeita cru e REGISTRA a chamada (efeito pos-envio)', async () => {
    const transport = new ScriptedTransport({
      '/confirm': [{ kind: 'connection-drop' }],
    });
    await expect(
      transport.request({ method: 'POST', url: 'https://api.x/confirm' }),
    ).rejects.toThrow('conexao cortada apos o envio');
    // A chamada aconteceu do ponto de vista do provedor — e assim que um teste
    // prova que a retentativa de um UNKNOWN reusa a mesma chave.
    expect(transport.callsTo('/confirm')).toHaveLength(1);
  });

  it('rejeicao customizada repassa o erro do cenario', async () => {
    const boom = new RangeError('cenario custom');
    const transport = new ScriptedTransport({
      '/events': [{ kind: 'reject', error: boom }],
    });
    await expect(
      transport.request(request('https://api.x/events')),
    ).rejects.toBe(boom);
  });

  it('resolvedor de segredo registra o escopo pedido', async () => {
    const secrets = new ScriptedSecretResolver('valor');
    await expect(
      secrets.resolve('ref-1', {
        tenantId: 't1',
        branchId: 'b1',
        provider: 'p',
      }),
    ).resolves.toBe('valor');
    expect(secrets.requests).toEqual([
      {
        secretRef: 'ref-1',
        scope: { tenantId: 't1', branchId: 'b1', provider: 'p' },
      },
    ]);
  });
});

describe('HarnessClock', () => {
  const clock = new HarnessClock(new Date('2026-08-06T12:00:00.000Z'));

  afterEach(() => clock.uninstall());

  it('controla Date.now e avanca de forma explicita', () => {
    clock.install();
    expect(Date.now()).toBe(Date.parse('2026-08-06T12:00:00.000Z'));
    clock.advance(90_000);
    expect(Date.now()).toBe(Date.parse('2026-08-06T12:01:30.000Z'));
    clock.set(new Date('2026-08-07T00:00:00.000Z'));
    expect(clock.now().toISOString()).toBe('2026-08-07T00:00:00.000Z');
  });

  it('exige install antes de advance e tolera uninstall duplo', () => {
    expect(() => clock.advance(1)).toThrow('install()');
    clock.uninstall();
    clock.uninstall();
  });
});

describe('goldens versionados', () => {
  it('todo golden no disco esta no manifesto e confere o hash', () => {
    const onDisk = listGoldenKeys();
    expect(onDisk.length).toBeGreaterThan(0);
    expect(goldenManifestKeys()).toEqual(onDisk);
    for (const key of onDisk) {
      const [provider, name] = key.split('/');
      // goldenText lanca se o hash divergir do manifesto.
      const text = goldenText(provider, name);
      expect(text.length).toBeGreaterThan(0);
    }
  });

  it('golden inexistente falha apontando o fluxo de versionamento', () => {
    expect(() => goldenText('ifood', 'nao-existe.json')).toThrow(
      'check-provider-goldens',
    );
  });

  it('hash normaliza CRLF: o autocrlf do git nao muda a identidade', () => {
    expect(goldenSha256('a\r\nb')).toBe(goldenSha256('a\nb'));
  });
});

describe('invariantes da matriz reprovam comportamento errado', () => {
  const emptyPage = { records: [], nextCursor: null };

  it('timeout que fabrica pagina e reprovado', () => {
    const observation: ScenarioObservation = {
      kind: 'PULL_PAGE',
      page: emptyPage,
    };
    expect(() => assertScenarioInvariants('TIMEOUT', observation)).toThrow(
      'nao pode fabricar',
    );
  });

  it('timeout classificado como nao-retryable e reprovado', () => {
    const observation: ScenarioObservation = {
      kind: 'PULL_ERROR',
      error: new IntegrationAdapterError('X', 'recusado', false),
    };
    expect(() => assertScenarioInvariants('TIMEOUT', observation)).toThrow(
      'nao-retryable',
    );
  });

  it('401 retryable (loop contra credencial morta) e reprovado', () => {
    const observation: ScenarioObservation = {
      kind: 'PULL_ERROR',
      error: new IntegrationAdapterError('X', 'auth', true),
    };
    expect(() => assertScenarioInvariants('HTTP_401', observation)).toThrow(
      'loop',
    );
  });

  it('429 com registros fabricados e reprovado', () => {
    const observation: ScenarioObservation = {
      kind: 'PULL_PAGE',
      page: {
        records: [
          {
            entityType: 'PRODUCT',
            externalId: 'x',
            operation: 'UPSERT',
            schemaVersion: 1,
            payload: { name: 'fabricado' },
          },
        ],
        nextCursor: null,
      },
    };
    expect(() => assertScenarioInvariants('HTTP_429', observation)).toThrow(
      'nao pode produzir registros',
    );
  });

  it('entrega duplicada com estado mais novo ANTES do antigo e reprovada', () => {
    const record = (stamp: string) => ({
      entityType: 'PRODUCT' as const,
      externalId: 'p-1',
      operation: 'UPSERT' as const,
      schemaVersion: 1 as const,
      sourceUpdatedAt: stamp,
      payload: { name: 'produto' },
    });
    const records = [
      record('2026-08-01T12:10:00.000Z'),
      record('2026-08-01T12:00:00.000Z'),
    ];
    const observation: ScenarioObservation = {
      kind: 'PULL_PAGE',
      page: { records, nextCursor: null },
      replay: { records, nextCursor: null },
    };
    expect(() =>
      assertScenarioInvariants('DUPLICATE_DELIVERY', observation),
    ).toThrow('regrediria o espelho');
  });

  it('poison que vaza TypeError cru e reprovado', () => {
    const observation: ScenarioObservation = {
      kind: 'PULL_ERROR',
      error: new TypeError(
        "Cannot read properties of undefined (reading 'id')",
      ),
    };
    expect(() =>
      assertScenarioInvariants('POISON_PAYLOAD', observation),
    ).toThrow('TypeError vazando e o bug');
  });

  it('comando em timeout que afirma TRANSIENT (esconde a duvida) e reprovado', () => {
    const observation: ScenarioObservation = {
      kind: 'COMMAND_OUTCOME',
      outcome: { kind: 'TRANSIENT', error: 'HTTP timeout' },
    };
    expect(() => assertScenarioInvariants('TIMEOUT', observation)).toThrow(
      'deveria ser UNKNOWN',
    );
  });
});
