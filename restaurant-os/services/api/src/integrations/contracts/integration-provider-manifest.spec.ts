import { AdapterRegistryService } from '../adapter-registry.service';
import { CsvBrPosAdapter } from '../adapters/csv-br-pos.adapter';
import { FixtureBrPosAdapter } from '../adapters/fixture-br-pos.adapter';
import { IfoodAdapter } from '../adapters/ifood.adapter';
import { NuvemFiscalAdapter } from '../adapters/nuvem-fiscal.adapter';
import {
  IntegrationAdapterError,
  type AdapterContext,
  type IntegrationAdapter,
} from './integration-adapter';
import {
  INTEGRATION_PROVIDER_CAPABILITIES,
  assertProviderManifest,
  knownProviderIds,
  providerManifestFor,
  type DeclaredProviderManifest,
  type IntegrationProviderManifest,
} from './integration-provider-manifest';
import { ScriptedAdapter, goldenJson } from '../../../test/provider-harness';

/**
 * INT-PROVIDER-MANIFEST-001 — o manifesto de provider e o registro que o guarda.
 *
 * O objeto de prova aqui NAO e o fio de nenhum parceiro: e a porta de entrada
 * do processo. Quem chega ao registro precisa declarar o que sabe fazer num
 * vocabulario fechado, e o que nao passa nessa declaracao nao existe — nem
 * como aba na tela, nem como capability autorizavel.
 *
 *  - CONTRACT: todo adapter registrado publica capabilities do vocabulario
 *    fechado e um setupSchema coerente (segredo declarado como segredo nos
 *    dois sentidos); a PORTA aceita cada valor do vocabulario e recusa o que
 *    esta fora; o manifesto publicado bate com o golden versionado por sha256;
 *    tanto `list()` quanto `providerManifestFor` devolvem COPIA, nao a
 *    estrutura viva do modulo; a recusa nomeia provider e problema sem ecoar o
 *    conteudo declarado.
 *  - FAKE_ADAPTER: o `ScriptedAdapter` entra pelo registro como qualquer
 *    outro, e resolvido por provider id e o consumidor so conhece a interface
 *    `IntegrationAdapter`; o manifesto que ELE declara vence a apresentacao
 *    generica.
 *  - FAULT_INJECTION: cada uma das 14 regras de `assertProviderManifest` tem
 *    uma malformacao propria que a exercita, com o MOTIVO conferido — dez
 *    entram pelo boot do registro, quatro so sao alcancaveis por um manifesto
 *    que o compilador nao policiou; adapter que lanca numa capability nao
 *    contamina os outros providers.
 *  - REPLAY_IDEMPOTENCY: registrar o mesmo adapter duas vezes e FAIL-CLOSED
 *    (nunca duas entradas para a mesma identidade) e a remontagem publica
 *    exatamente o mesmo manifesto.
 *
 * O QUE NAO SE PROVA AQUI, e onde esta provado:
 *
 *  - "exatamente 1 efeito no provedor" nao cabe num diario em memoria. A
 *    versao anterior deste arquivo reimplementava o escoamento num laco do
 *    proprio teste, sobre um `Map` do proprio teste, chamando um predicado
 *    (`isCommandDue`) que producao nao usa — media o duble. O caminho real e
 *    banco: `upsert` + `@@unique([connectionId, idempotencyKey])` +
 *    `drainProviderCommands` com claim CAS. Mora em
 *    `integration-provider-command-replay.integration.spec.ts` (Postgres),
 *    onde o adapter que recebe o comando e o que ESTE registro resolveu.
 *  - o isolamento por HOST do disjuntor compartilhado e do
 *    `CircuitBreakerHttpTransport`, nao do registro (que resolve adapters, nao
 *    chama parceiro), e ja esta provado em
 *    `adapters/circuit-breaker-http.transport.spec.ts`.
 *
 * Fixture nao e homologacao: tudo aqui prova o contrato local.
 */

// ---------------------------------------------------------------------------
// Sentinelas. Placeholder MAIUSCULO — nenhum segredo real entra em teste.
// ---------------------------------------------------------------------------

const DECLARED_SECRET_SENTINEL = 'PROVIDER-SETUP-OPTION-SECRET-PLACEHOLDER';

const FAKE_CONTEXT: AdapterContext = {
  tenantId: 'tenant-manifest',
  branchId: 'branch-manifest',
  connectionId: 'conn-manifest',
  secretRef: null,
  config: {},
};

/**
 * Os adapters REAIS do repositorio, instanciados sem dependencia: o manifesto
 * e a declaracao de streams sao campos, nao resultado de I/O. Sao os mesmos
 * quatro que `selectIntegrationAdapters` distribui entre producao e
 * desenvolvimento — csv-br-pos fica fora da lista publicada, mas continua
 * tendo manifesto e por isso continua sendo cobrado por ele.
 */
function realAdapters(): IntegrationAdapter[] {
  return [
    new FixtureBrPosAdapter(),
    new CsvBrPosAdapter(),
    new NuvemFiscalAdapter(),
    new IfoodAdapter(),
  ];
}

function goldenManifests(): Record<string, IntegrationProviderManifest> {
  return goldenJson<Record<string, IntegrationProviderManifest>>(
    'registry',
    'provider-manifests.json',
  );
}

/** Manifesto valido, para o teste alterar UM campo por vez. */
function healthyManifest(): IntegrationProviderManifest {
  return {
    displayName: 'Fake POS',
    capabilities: ['catalog', 'health'],
    setupSchema: {
      version: 1,
      fields: [
        {
          key: 'sourceRef',
          label: 'Referencia da fonte',
          type: 'text',
          required: true,
          configTarget: 'config',
        },
      ],
    },
  };
}

function fakeAdapter(
  options: {
    provider?: string;
    contractVersion?: number;
    manifest?: IntegrationProviderManifest;
    failPull?: unknown;
  } = {},
): ScriptedAdapter {
  return new ScriptedAdapter({
    provider: options.provider ?? 'harness-fake-pos',
    contractVersion: options.contractVersion ?? 1,
    ...(options.manifest ? { manifest: options.manifest } : {}),
    script: {
      testConnection: [{ ok: true, code: 'OK' }],
      pull: [
        options.failPull
          ? { kind: 'throw', error: options.failPull }
          : { records: [], nextCursor: null, watermark: null },
      ],
    },
  });
}

function captureError(run: () => unknown): unknown {
  try {
    run();
    return null;
  } catch (error) {
    return error;
  }
}

function captureRejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => null,
    (error: unknown) => error,
  );
}

function errorCode(error: unknown): string {
  return error instanceof IntegrationAdapterError ? error.code : 'SEM-CODIGO';
}

/** Superficies por onde um valor declarado escapa: mensagem, stack, JSON. */
function errorSurfaces(error: unknown): string[] {
  const surfaces = [
    error instanceof Error ? error.message : String(error),
    error instanceof Error ? (error.stack ?? '') : '',
  ];
  try {
    surfaces.push(JSON.stringify(error) ?? '');
  } catch {
    surfaces.push('');
  }
  return surfaces;
}

/**
 * Uma regra de `assertProviderManifest` e a malformacao que a exercita.
 *
 * `fragment` nao e decoracao: sem ele o laco so confere o CODIGO do erro, que
 * e o mesmo para todas as regras — uma regressao que recusasse tudo pelo
 * motivo errado (ou pela primeira regra sempre) continuaria verde.
 */
type ManifestMalformation<T> = {
  reason: string;
  fragment: string;
  manifest: T;
};

/** Malformacoes que o TIPO ainda permite: entram pelo boot do registro. */
function bootMalformations(): ManifestMalformation<IntegrationProviderManifest>[] {
  const withFields = (
    fields: IntegrationProviderManifest['setupSchema']['fields'],
  ): IntegrationProviderManifest => ({
    ...healthyManifest(),
    setupSchema: { version: 1, fields },
  });

  return [
    {
      reason: 'sem capability nenhuma',
      fragment: 'nenhuma capability declarada',
      manifest: { ...healthyManifest(), capabilities: [] },
    },
    {
      reason: 'capability repetida',
      fragment: 'capability declarada em duplicata',
      manifest: { ...healthyManifest(), capabilities: ['catalog', 'catalog'] },
    },
    {
      reason: 'nome de exibicao vazio',
      fragment: 'nome de exibicao ausente',
      manifest: { ...healthyManifest(), displayName: '   ' },
    },
    {
      reason: 'chave de campo fora do formato',
      fragment: 'chave de campo invalida',
      manifest: withFields([
        {
          key: '1 source ref',
          label: 'Referencia da fonte',
          type: 'text',
          required: true,
          configTarget: 'config',
        },
      ]),
    },
    {
      reason: 'campo sem rotulo',
      fragment: 'campo sourceRef sem rotulo',
      manifest: withFields([
        {
          key: 'sourceRef',
          label: '   ',
          type: 'text',
          required: true,
          configTarget: 'config',
        },
      ]),
    },
    {
      reason: 'segredo declarado como configuracao',
      fragment: 'campo clientSecret confunde segredo e configuracao',
      manifest: withFields([
        {
          key: 'clientSecret',
          label: 'Client secret',
          type: 'secret',
          required: true,
          configTarget: 'config',
        },
      ]),
    },
    {
      reason: 'configuracao mandada para o cofre',
      fragment: 'campo merchantId confunde segredo e configuracao',
      manifest: withFields([
        {
          key: 'merchantId',
          label: 'Merchant ID',
          type: 'text',
          required: true,
          configTarget: 'secret',
        },
      ]),
    },
    {
      reason: 'selecao sem opcoes',
      fragment: 'campo environment de selecao sem opcoes',
      manifest: withFields([
        {
          key: 'environment',
          label: 'Ambiente',
          type: 'select',
          required: true,
          configTarget: 'config',
        },
      ]),
    },
    {
      reason: 'opcoes num campo que nao e de selecao',
      fragment: 'campo sourceRef com opcoes fora de um campo de selecao',
      manifest: withFields([
        {
          key: 'sourceRef',
          label: 'Referencia da fonte',
          type: 'text',
          required: true,
          configTarget: 'config',
          options: [{ value: 'unico', label: 'Unico' }],
        },
      ]),
    },
    {
      reason: 'opcao repetida na selecao',
      fragment: 'campo environment com opcao repetida',
      manifest: withFields([
        {
          key: 'environment',
          label: 'Ambiente',
          type: 'select',
          required: true,
          configTarget: 'config',
          options: [
            { value: 'sandbox', label: 'Um' },
            { value: 'sandbox', label: 'Dois' },
          ],
        },
      ]),
    },
    {
      reason: 'campo de setup repetido',
      fragment: 'campo de setup repetido',
      manifest: withFields([
        {
          key: 'sourceRef',
          label: 'Um',
          type: 'text',
          required: true,
          configTarget: 'config',
        },
        {
          key: 'sourceRef',
          label: 'Dois',
          type: 'text',
          required: false,
          configTarget: 'config',
        },
      ]),
    },
  ];
}

/**
 * Malformacoes que so um manifesto NAO policiado pelo compilador alcanca —
 * adapter escrito fora desta arvore, tabela editada a mao, valor vindo de um
 * client de schema mais novo. E exatamente o caso de existir de
 * `DeclaredProviderManifest`.
 */
function declaredMalformations(): ManifestMalformation<DeclaredProviderManifest>[] {
  return [
    {
      reason: 'capability fora do vocabulario',
      fragment: 'capability desconhecida telemetria',
      manifest: {
        ...healthyManifest(),
        capabilities: ['catalog', 'telemetria'],
      },
    },
    {
      reason: 'versao de setupSchema fora do contrato',
      fragment: 'versao de setupSchema fora do contrato',
      manifest: {
        ...healthyManifest(),
        setupSchema: { version: 2, fields: [] },
      },
    },
    {
      reason: 'tipo de campo fora do contrato',
      fragment: 'campo sourceRef com tipo fora do contrato',
      manifest: {
        ...healthyManifest(),
        setupSchema: {
          version: 1,
          fields: [
            {
              key: 'sourceRef',
              label: 'Referencia da fonte',
              type: 'number',
              required: true,
              configTarget: 'config',
            },
          ],
        },
      },
    },
    {
      reason: 'destino de campo fora do contrato',
      fragment: 'campo sourceRef com destino fora do contrato',
      manifest: {
        ...healthyManifest(),
        setupSchema: {
          version: 1,
          fields: [
            {
              key: 'sourceRef',
              label: 'Referencia da fonte',
              type: 'text',
              required: true,
              configTarget: 'vault',
            },
          ],
        },
      },
    },
  ];
}

// ---------------------------------------------------------------------------
// CONTRACT
// ---------------------------------------------------------------------------

describe('INT-PROVIDER-MANIFEST-001 — contrato do manifesto de provider', () => {
  it('CONTRACT: todo adapter registrado publica capabilities do vocabulario fechado e um setupSchema coerente — segredo declarado como segredo nos dois sentidos', () => {
    const fake = fakeAdapter();
    const registry = new AdapterRegistryService([...realAdapters(), fake]);
    const published = registry.list();

    expect(published.map((entry) => entry.provider)).toEqual([
      'csv-br-pos',
      'fixture-br-pos',
      'harness-fake-pos',
      'ifood',
      'nuvem-fiscal',
    ]);

    const vocabulary: readonly string[] = INTEGRATION_PROVIDER_CAPABILITIES;
    for (const entry of published) {
      expect(entry.displayName.trim().length).toBeGreaterThan(0);
      expect(entry.capabilities.length).toBeGreaterThan(0);
      for (const capability of entry.capabilities) {
        expect(vocabulary).toContain(capability);
      }
      expect(entry.setupSchema.version).toBe(1);
      for (const field of entry.setupSchema.fields) {
        // O par tem de andar junto: segredo em `config` fica em texto claro
        // na conexao, e campo comum no cofre nunca mais e lido pela UI.
        expect(field.type === 'secret').toBe(field.configTarget === 'secret');
      }
    }

    // A PORTA, e nao so o dado ja validado: a mesma funcao que o boot chama
    // ACEITA cada valor do vocabulario publicado e RECUSA um valor fora dele.
    // Sem este par, o vocabulario da validacao poderia divergir do exportado
    // (uma segunda lista escrita a mao) e nada aqui notaria.
    for (const capability of INTEGRATION_PROVIDER_CAPABILITIES) {
      expect(
        captureError(() =>
          assertProviderManifest('vocabulario', {
            ...healthyManifest(),
            capabilities: [capability],
          }),
        ),
      ).toBeNull();
    }
    const foraDoVocabulario: DeclaredProviderManifest = {
      ...healthyManifest(),
      capabilities: ['catalogo'],
    };
    expect(
      errorCode(
        captureError(() =>
          assertProviderManifest('vocabulario', foraDoVocabulario),
        ),
      ),
    ).toBe('INTEGRATION_PROVIDER_MANIFEST_INVALID');

    // O MESMO julgamento que o boot faz, aplicado adapter a adapter.
    for (const adapter of [...realAdapters(), fake]) {
      expect(
        captureError(() =>
          assertProviderManifest(
            adapter.provider,
            providerManifestFor(adapter),
          ),
        ),
      ).toBeNull();
    }
  });

  it('CONTRACT: o manifesto de cada provider conhecido bate com o golden versionado por sha256, e a cobertura e bidirecional', () => {
    const golden = goldenManifests();

    // Bidirecional: provider novo na tabela sem golden reprova aqui, e golden
    // orfao (provider removido) tambem.
    expect(Object.keys(golden).sort()).toEqual([...knownProviderIds()]);

    const adapters = realAdapters();
    expect(adapters.map((adapter) => adapter.provider).sort()).toEqual([
      ...knownProviderIds(),
    ]);

    for (const adapter of adapters) {
      expect(providerManifestFor(adapter)).toEqual(golden[adapter.provider]);
    }
  });

  it('CONTRACT: a lista publicada e COPIA — mutar o que o chamador recebeu nao muda o proximo leitor nem o registro', () => {
    const registry = new AdapterRegistryService(realAdapters());
    const first = registry.list();
    const ifood = first.find((entry) => entry.provider === 'ifood');
    const capabilitiesBefore = [...(ifood?.capabilities ?? [])];

    ifood?.capabilities.push('settings');
    ifood?.setupSchema.fields.splice(0, 1);

    const second = registry.list();
    const ifoodAgain = second.find((entry) => entry.provider === 'ifood');
    expect(ifoodAgain?.capabilities).toEqual(capabilitiesBefore);
    expect(ifoodAgain?.setupSchema.fields).toHaveLength(4);
    // As opcoes do campo de selecao sao readonly para o chamador, entao a
    // prova aqui e de IDENTIDADE: cada leitura devolve um array novo, e nao a
    // mesma estrutura da tabela do modulo — que e o que tornaria uma mutacao
    // do chamador visivel para todo mundo.
    const selectOf = (
      entries: ReturnType<AdapterRegistryService['list']>,
    ): readonly { value: string; label: string }[] | undefined =>
      entries
        .find((entry) => entry.provider === 'nuvem-fiscal')
        ?.setupSchema.fields.find((field) => field.type === 'select')?.options;

    expect(selectOf(second)).toEqual([{ value: 'sandbox', label: 'Sandbox' }]);
    expect(selectOf(second)).not.toBe(selectOf(first));
    expect(selectOf(registry.list())).not.toBe(selectOf(second));
  });

  it('CONTRACT: providerManifestFor tambem devolve COPIA — quem chama a funcao direto nao consegue contaminar a tabela do modulo', () => {
    // `list()` se protege sozinho; o risco mora nos chamadores DIRETOS (o boot
    // do registro, os specs do harness). Sem a copia na fronteira, um unico
    // `push` reescrevia a tabela para o processo inteiro e nada revalidava.
    const ifood = new IfoodAdapter();
    const declarado = fakeAdapter({
      provider: 'fake-com-manifesto',
      manifest: healthyManifest(),
    });

    const antes = providerManifestFor(ifood);
    const capabilitiesAntes = [...antes.capabilities];
    const camposAntes = antes.setupSchema.fields.length;
    (antes.capabilities as string[]).push('capability-injetada');
    (antes.setupSchema.fields as unknown[]).length = 0;
    antes.displayName = 'Nome Sequestrado';

    const depois = providerManifestFor(ifood);
    expect(depois.capabilities).toEqual(capabilitiesAntes);
    expect(depois.setupSchema.fields).toHaveLength(camposAntes);
    expect(depois.displayName).toBe('iFood');
    expect(depois.setupSchema.fields).not.toBe(antes.setupSchema.fields);

    // O manifesto DECLARADO pelo adapter tem o mesmo tratamento: mutar a
    // leitura nao alcanca o campo do adapter.
    const doAdapter = providerManifestFor(declarado);
    (doAdapter.capabilities as string[]).push('capability-injetada');
    expect(providerManifestFor(declarado).capabilities).toEqual([
      'catalog',
      'health',
    ]);
    expect(declarado.manifest?.capabilities).toEqual(['catalog', 'health']);
  });

  it('CONTRACT: a recusa e um erro TIPADO que nomeia provider e problema, e nunca ecoa o conteudo declarado no campo', () => {
    // Quatro superficies por onde o valor declarado poderia vazar: opcao,
    // rotulo, nome de exibicao e uma opcao unica de campo invalido. Nenhuma
    // regra de recusa pode citar VALOR — so a chave do campo, que e nome de
    // configuracao e nao conteudo.
    const leaky: { reason: string; manifest: DeclaredProviderManifest }[] = [
      {
        reason: 'valor de opcao repetido',
        manifest: {
          displayName: 'Provider Vazador',
          capabilities: ['catalog'],
          setupSchema: {
            version: 1,
            fields: [
              {
                key: 'environment',
                label: 'Ambiente',
                type: 'select',
                required: true,
                configTarget: 'config',
                options: [
                  { value: DECLARED_SECRET_SENTINEL, label: 'Um' },
                  { value: DECLARED_SECRET_SENTINEL, label: 'Dois' },
                ],
              },
            ],
          },
        },
      },
      {
        reason: 'rotulo com material sensivel num campo repetido',
        manifest: {
          displayName: 'Provider Vazador',
          capabilities: ['catalog'],
          setupSchema: {
            version: 1,
            fields: [
              {
                key: 'sourceRef',
                label: DECLARED_SECRET_SENTINEL,
                type: 'text',
                required: true,
                configTarget: 'config',
              },
              {
                key: 'sourceRef',
                label: DECLARED_SECRET_SENTINEL,
                type: 'text',
                required: false,
                configTarget: 'config',
              },
            ],
          },
        },
      },
      {
        reason: 'nome de exibicao com material sensivel',
        manifest: {
          displayName: DECLARED_SECRET_SENTINEL,
          capabilities: [],
          setupSchema: { version: 1, fields: [] },
        },
      },
      {
        reason: 'opcao unica num campo de chave invalida',
        manifest: {
          displayName: 'Provider Vazador',
          capabilities: ['catalog'],
          setupSchema: {
            version: 1,
            fields: [
              {
                key: '9 chave torta',
                label: 'Ambiente',
                type: 'select',
                required: true,
                configTarget: 'config',
                options: [{ value: DECLARED_SECRET_SENTINEL, label: 'Um' }],
              },
            ],
          },
        },
      },
    ];

    for (const { reason, manifest } of leaky) {
      const error = captureError(() =>
        assertProviderManifest('provider-vazador', manifest),
      );
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      expect(errorCode(error)).toBe('INTEGRATION_PROVIDER_MANIFEST_INVALID');
      const surfaces = errorSurfaces(error);
      expect(surfaces[0]).toContain('provider-vazador');
      for (const surface of surfaces) {
        expect(`${reason}: ${surface}`).not.toContain(DECLARED_SECRET_SENTINEL);
      }
    }

    // A CHAVE do campo continua sendo dita — e ela que diz o que consertar.
    const comChave = captureError(() =>
      assertProviderManifest('provider-vazador', leaky[0].manifest),
    );
    expect(errorSurfaces(comChave)[0]).toContain('environment');
  });
});

// ---------------------------------------------------------------------------
// FAKE_ADAPTER
// ---------------------------------------------------------------------------

describe('INT-PROVIDER-MANIFEST-001 — adapter fake no registro', () => {
  it('FAKE_ADAPTER: o fake entra pelo registro, e resolvido por provider id e o consumidor so conhece a interface IntegrationAdapter', async () => {
    const fake = fakeAdapter({ provider: 'harness-fake-pos' });
    const registry = new AdapterRegistryService([...realAdapters(), fake]);

    const resolved = registry.get('harness-fake-pos');
    expect(resolved).toBe(fake);
    expect(registry.get('harness-fake-pos', 1)).toBe(fake);
    expect(registry.supportedVersions('harness-fake-pos')).toEqual([1]);

    // O consumidor recebe a PORTA, nunca a classe do fake.
    const health = await (async (port: IntegrationAdapter) =>
      port.testConnection(FAKE_CONTEXT))(resolved);
    await (async (port: IntegrationAdapter) =>
      port.pull(FAKE_CONTEXT, {
        stream: 'products',
        cursor: null,
        limit: 10,
      }))(resolved);

    expect(health).toEqual({ ok: true, code: 'OK' });
    expect(fake.callsOf('testConnection')).toHaveLength(1);
    expect(fake.callsOf('pull')).toEqual([
      { kind: 'pull', stream: 'products', cursor: null, limit: 10 },
    ]);

    // Provider que ninguem registrou continua nao existindo.
    expect(
      errorCode(captureError(() => registry.get('provider-fantasma'))),
    ).toBe('INTEGRATION_PROVIDER_UNSUPPORTED');
  });

  it('FAKE_ADAPTER: o manifesto que o proprio adapter declara vence a apresentacao generica, em vez de herdar capabilities em silencio', () => {
    const semManifesto = fakeAdapter({ provider: 'fake-sem-manifesto' });
    const comManifesto = fakeAdapter({
      provider: 'fake-com-manifesto',
      manifest: healthyManifest(),
    });
    const registry = new AdapterRegistryService([semManifesto, comManifesto]);
    const published = registry.list();

    const generic = published.find(
      (entry) => entry.provider === 'fake-sem-manifesto',
    );
    expect(generic).toMatchObject({
      displayName: 'Fake Sem Manifesto',
      capabilities: ['activity', 'health', 'settings'],
      setupSchema: { version: 1, fields: [] },
    });

    const declared = published.find(
      (entry) => entry.provider === 'fake-com-manifesto',
    );
    expect(declared).toMatchObject({
      displayName: 'Fake POS',
      capabilities: ['catalog', 'health'],
    });
    expect(declared?.setupSchema.fields.map((field) => field.key)).toEqual([
      'sourceRef',
    ]);
  });
});

// ---------------------------------------------------------------------------
// FAULT_INJECTION
// ---------------------------------------------------------------------------

describe('INT-PROVIDER-MANIFEST-001 — injecao de falha', () => {
  it('FAULT_INJECTION: manifesto malformado recusa no BOOT com erro tipado, e o motivo diz QUAL regra recusou', () => {
    for (const { reason, fragment, manifest } of bootMalformations()) {
      const error = captureError(
        () =>
          new AdapterRegistryService([
            new IfoodAdapter(),
            fakeAdapter({ provider: 'fake-malformado', manifest }),
          ]),
      );
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      expect(`${reason}: ${errorCode(error)}`).toBe(
        `${reason}: INTEGRATION_PROVIDER_MANIFEST_INVALID`,
      );
      const message = errorSurfaces(error)[0];
      // O provider entra na mensagem para quem le o log do boot saber QUAL
      // adapter consertar — sem isso a recusa seria indistinguivel de um bug
      // do Nest.
      expect(`${reason}: ${message}`).toContain('fake-malformado');
      // E o motivo distingue as regras entre si: uma regressao que recusasse
      // tudo pela primeira regra passaria no codigo e cairia aqui.
      expect(`${reason}: ${message}`).toContain(fragment);
    }
  });

  it('FAULT_INJECTION: as regras que so um manifesto NAO policiado pelo compilador alcanca tambem recusam, com o proprio motivo', () => {
    for (const { reason, fragment, manifest } of declaredMalformations()) {
      const error = captureError(() =>
        assertProviderManifest('fake-declarado', manifest),
      );
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      expect(`${reason}: ${errorCode(error)}`).toBe(
        `${reason}: INTEGRATION_PROVIDER_MANIFEST_INVALID`,
      );
      const message = errorSurfaces(error)[0];
      expect(`${reason}: ${message}`).toContain('fake-declarado');
      expect(`${reason}: ${message}`).toContain(fragment);
    }

    // Manifesto de STREAMS invalido continua recusado pela mesma porta.
    expect(
      errorCode(
        captureError(
          () =>
            new AdapterRegistryService([
              new ScriptedAdapter({
                provider: 'fake-stream-invalido',
                streams: ['products'],
                baselineStreams: ['pagamentos'],
              }),
            ]),
        ),
      ),
    ).toBe('INTEGRATION_ADAPTER_MANIFEST_INVALID');
  });

  it('FAULT_INJECTION: adapter que LANCA numa capability nao contamina os outros providers — o erro sai tipado e o vizinho continua resolvendo e servindo', async () => {
    const doente = fakeAdapter({
      provider: 'fake-doente',
      failPull: new IntegrationAdapterError(
        'INTEGRATION_HTTP_DEADLINE_EXCEEDED',
        'A requisicao externa excedeu seu prazo absoluto.',
        true,
      ),
    });
    const saudavel = fakeAdapter({ provider: 'fake-saudavel' });
    const registry = new AdapterRegistryService([doente, saudavel]);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const error = await captureRejection(
        registry
          .get('fake-doente')
          .pull(FAKE_CONTEXT, { stream: 'products', cursor: null, limit: 10 }),
      );
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      expect(errorCode(error)).toBe('INTEGRATION_HTTP_DEADLINE_EXCEEDED');
      // Prazo estourado e retryable, e nao vira pagina fabricada.
      expect((error as IntegrationAdapterError).retryable).toBe(true);
    }

    // O vizinho continua servindo, e continua sendo a MESMA instancia — que e
    // o que o registro de fato guarda. (Comparar `list()` antes e depois seria
    // vacuo: `pull` nao alcanca o mapa do registro por construcao.)
    const page = await registry
      .get('fake-saudavel')
      .pull(FAKE_CONTEXT, { stream: 'products', cursor: null, limit: 10 });
    expect(page).toEqual({ records: [], nextCursor: null, watermark: null });
    expect(saudavel.callsOf('pull')).toHaveLength(1);
    expect(doente.callsOf('pull')).toHaveLength(3);
    expect(registry.get('fake-doente')).toBe(doente);
    expect(registry.get('fake-saudavel')).toBe(saudavel);
  });
});

// ---------------------------------------------------------------------------
// REPLAY_IDEMPOTENCY
// ---------------------------------------------------------------------------

describe('INT-PROVIDER-MANIFEST-001 — replay e idempotencia do registro', () => {
  it('REPLAY_IDEMPOTENCY: registrar o MESMO adapter duas vezes nao cria duas entradas, e remontar o registro publica exatamente o mesmo manifesto', () => {
    const fake = fakeAdapter({ provider: 'harness-fake-pos' });

    // Mesma identidade (provider + versao) duas vezes: recusado, nunca uma
    // segunda entrada ambigua no mapa.
    expect(
      errorCode(captureError(() => new AdapterRegistryService([fake, fake]))),
    ).toBe('INTEGRATION_ADAPTER_VERSION_DUPLICATE');
    expect(
      errorCode(
        captureError(
          () =>
            new AdapterRegistryService([
              fake,
              fakeAdapter({ provider: 'harness-fake-pos' }),
            ]),
        ),
      ),
    ).toBe('INTEGRATION_ADAPTER_VERSION_DUPLICATE');

    // Registrar de novo, do zero, com a MESMA lista: manifesto identico e
    // resolucao estavel. Sem isto, "idempotente" seria so a ausencia de erro.
    const list = [...realAdapters(), fake];
    const first = new AdapterRegistryService(list);
    const second = new AdapterRegistryService([...list].reverse());
    expect(second.list()).toEqual(first.list());
    expect(second.get('harness-fake-pos')).toBe(first.get('harness-fake-pos'));
    expect(second.supportedVersions('ifood')).toEqual(
      first.supportedVersions('ifood'),
    );
  });
});
