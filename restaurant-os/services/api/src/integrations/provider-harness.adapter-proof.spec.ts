import { ProviderCommandStatus, ProviderCommandType } from '@prisma/client';
import { AdapterRegistryService } from './adapter-registry.service';
import { FixtureBrPosAdapter } from './adapters/fixture-br-pos.adapter';
import { IfoodAdapter } from './adapters/ifood.adapter';
import { NuvemFiscalAdapter } from './adapters/nuvem-fiscal.adapter';
import { RateLimitedHttpTransport } from './adapters/rate-limited-http.transport';
import { parseCanonicalRecord } from './contracts/canonical-contract';
import {
  IntegrationAdapterError,
  requestNeverDispatched,
  type AdapterContext,
  type IntegrationAdapter,
  type PullRequest,
} from './contracts/integration-adapter';
import { providerManifestFor } from './contracts/integration-provider-manifest';
import {
  dispatchProviderCommand,
  dueProviderCommandsWhere,
  providerCommandOutcomeFields,
  type DueProviderCommandsWhere,
  type ProviderCommandDispatchResult,
  type ProviderCommandRow,
  type ProviderCommandStore,
} from './provider-command-dispatch';
import {
  ProviderCommandUnsupportedError,
  backoffMs,
  deriveCommandIdempotencyKey,
  type CommandOutcome,
  type CommandTransition,
} from './provider-command-journal';
import {
  HarnessClock,
  ScriptedAdapter,
  ScriptedSecretResolver,
  ScriptedTransport,
  assertScenarioInvariants,
  goldenJson,
  isControlledError,
  observeCommand,
  observePull,
  observeWebhook,
  type ScriptEntry,
  type ScriptedAdapterOptions,
} from '../../test/provider-harness';

/**
 * QA-PROVIDER-001 — o harness de provider provado COMO HARNESS.
 *
 * O `provider-harness.spec.ts` vizinho prova as pecas isoladas (fila do
 * transporte, relogio, goldens, invariantes que reprovam). Aqui a prova e
 * outra: que o harness sustenta um ADAPTADOR de ponta a ponta, e que as
 * perguntas do perfil EXTERNAL_ADAPTER tem resposta executavel.
 *
 *  - CONTRACT: a MESMA validacao de manifesto roda sobre qualquer adapter
 *    (fake roteirizado e adapters reais); a saida do pull passa no contrato
 *    canonico; erro e tipado por classe de falha; nem erro nem log carregam o
 *    segredo do provedor ou o consumidor do documento fiscal.
 *  - FAKE_ADAPTER: `ScriptedAdapter` e uma implementacao em memoria da PORTA
 *    que registra cada chamada; o passo de envio de producao so fala com a
 *    interface `IntegrationAdapter` — nunca com um cliente HTTP concreto.
 *  - FAULT_INJECTION: o roteiro injeta timeout, 401, 429, 5xx, corpo ilegivel,
 *    schema drift e queda NO MEIO do comando; o adapter classifica cada um, e
 *    e o harness (assertScenarioInvariants) que julga a classificacao.
 *  - REPLAY_IDEMPOTENCY: o mesmo comando repetido N vezes produz exatamente um
 *    efeito no provedor, medido no registro de chamadas do fake; em estado
 *    terminal o escoamento e no-op.
 *  - CONCURRENCY: dois drenadores na mesma linha do diario produzem um unico
 *    envio, e o desfecho provado pelo parceiro vence o nosso.
 *
 * O CODIGO SOB PROVA E O DE PRODUCAO. A eleicao do lote e o `where` que
 * `drainProviderCommands` manda ao Prisma (`dueProviderCommandsWhere`) e o
 * passo por comando e `dispatchProviderCommand` — as mesmas funcoes que rodam
 * em producao, com uma implementacao em memoria da PORTA de persistencia
 * (`ProviderCommandStore`) no lugar do Prisma. Deste arquivo, no escoamento,
 * so e do teste o laco `for` do lote e o armazenamento.
 *
 * Fixture nao e homologacao: tudo aqui prova o contrato local. O ambiente
 * externo continua exigindo sandbox real.
 */

// ---------------------------------------------------------------------------
// Sentinelas. Valores de placeholder — nenhum segredo real entra em teste.
// ---------------------------------------------------------------------------

const NUVEM_SECRET = 'NUVEM-FISCAL-CLIENT-SECRET-PLACEHOLDER';
const NUVEM_ACCESS_TOKEN = 'NUVEM-FISCAL-ACCESS-TOKEN-PLACEHOLDER';
const CONSUMER_NAME = 'CONSUMIDOR PLACEHOLDER';
const CONSUMER_DOCUMENT = 'CPF-DO-CONSUMIDOR-PLACEHOLDER';
const IFOOD_CLIENT_SECRET = 'IFOOD-CLIENT-SECRET-PLACEHOLDER';

/** Nada disto pode aparecer em erro, em log ou em registro canonico. */
const SENSITIVE_SENTINELS = [
  NUVEM_SECRET,
  NUVEM_ACCESS_TOKEN,
  CONSUMER_NAME,
  CONSUMER_DOCUMENT,
  IFOOD_CLIENT_SECRET,
];

const NOW = new Date('2026-08-06T12:00:00.000Z');

const NUVEM_CONTEXT: AdapterContext = {
  tenantId: 'tenant-harness',
  branchId: 'branch-harness',
  connectionId: 'conn-nuvem-harness',
  secretRef: 'secret://nuvem-fiscal/harness',
  config: {
    environment: 'sandbox',
    clientId: 'NUVEM-FISCAL-CLIENT-ID-PLACEHOLDER',
    documentIds: ['nfce-harness-1'],
  },
};

const FISCAL_PULL: PullRequest = {
  stream: 'fiscal-documents',
  cursor: null,
  limit: 10,
};

const FAKE_CONTEXT: AdapterContext = {
  tenantId: 'tenant-harness',
  branchId: 'branch-harness',
  connectionId: 'conn-fake-harness',
  secretRef: null,
  config: {},
};

/** O escopo que a eleicao de producao usa para nao cruzar tenant/conexao. */
const SCOPE = {
  tenantId: FAKE_CONTEXT.tenantId,
  connectionId: FAKE_CONTEXT.connectionId,
};

const TOKEN_ROUTE = '/oauth/token';
const DOCUMENT_ROUTE = '/nfce/';

function tokenGolden() {
  return goldenJson('nuvem-fiscal', 'token-ok.json');
}

function authorizedGolden() {
  return goldenJson('nuvem-fiscal', 'nfce-authorized.json');
}

/**
 * Adapter REAL sobre o transporte roteirizado do harness. O segredo entra por
 * `ScriptedSecretResolver` para que o teste possa afirmar DUAS coisas: que ele
 * chegou ao fio (senao a prova de nao-vazamento seria vazia) e que nao chegou
 * a nenhuma superficie de erro.
 */
function buildNuvem(script: Record<string, ScriptEntry[]>) {
  const transport = new ScriptedTransport(script);
  const secrets = new ScriptedSecretResolver(NUVEM_SECRET);
  const adapter = new NuvemFiscalAdapter(secrets, transport);
  return { adapter, transport, secrets };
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

/** Superficies por onde um segredo escapa na pratica: mensagem, stack, JSON. */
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

function expectNoSentinel(surfaces: string[]): void {
  for (const surface of surfaces) {
    for (const sentinel of SENSITIVE_SENTINELS) {
      expect(surface).not.toContain(sentinel);
    }
  }
}

/** Captura o que o processo escreveria no console durante a operacao. */
function captureConsole() {
  const lines: string[] = [];
  const methods = ['log', 'info', 'warn', 'error', 'debug'] as const;
  const spies = methods.map((method) =>
    jest.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      lines.push(args.map((arg) => String(arg)).join(' '));
    }),
  );
  return {
    lines,
    restore: () => spies.forEach((spy) => spy.mockRestore()),
  };
}

// ---------------------------------------------------------------------------
// Diario de comandos EM MEMORIA — a porta de persistencia, nao as regras.
//
// A classe implementa `ProviderCommandStore` de producao. As duas escritas sao
// CONDICIONAIS pelas mesmas condicoes do Prisma em `drainProviderCommands`:
// `claim` so vence a partir de PENDING (o `updateMany where status: PENDING` +
// `claimed.count !== 1 -> continue`) e `writeOutcome` so grava enquanto a
// linha estiver IN_FLIGHT. Os campos gravados vem de
// `providerCommandOutcomeFields`, a MESMA funcao que monta o `data` do update.
//
// O que e falso aqui e so o armazenamento. Uma implementacao que dissesse
// "sim" sempre apagaria justamente as garantias sob prova — por isso o retorno
// e booleano nos dois lados.
// ---------------------------------------------------------------------------

interface JournalRow extends ProviderCommandRow {
  nextAttemptAt: Date | null;
  lastError: string | null;
}

class InMemoryCommandJournal implements ProviderCommandStore {
  private readonly rows = new Map<string, JournalRow>();
  /** Toda escrita, na ordem — e assim que um no-op vira afirmacao medida. */
  readonly writes: string[] = [];

  enqueue(input: {
    connectionId: string;
    merchantRef: string;
    externalId: string;
    type: ProviderCommandType;
    maxAttempts?: number;
  }): { key: string; created: boolean } {
    const key = deriveCommandIdempotencyKey({
      connectionId: input.connectionId,
      merchantRef: input.merchantRef,
      externalId: input.externalId,
      type: input.type,
    });
    const existing = this.rows.get(key);
    // O indice unico por chave, em producao; aqui, o Map. E o mesmo efeito:
    // reenfileirar o mesmo comando NAO cria uma segunda linha para drenar.
    if (existing) return { key, created: false };
    this.rows.set(key, {
      id: key,
      idempotencyKey: key,
      type: String(input.type),
      externalId: input.externalId,
      status: ProviderCommandStatus.PENDING,
      attempts: 0,
      maxAttempts: input.maxAttempts ?? 3,
      nextAttemptAt: null,
      providerRef: null,
      lastError: null,
      lastErrorAt: null,
      respondedAt: null,
    });
    this.writes.push(`enqueue:${key}`);
    return { key, created: true };
  }

  row(key: string): JournalRow {
    const row = this.rows.get(key);
    if (!row) throw new Error(`Diario sem linha para a chave ${key}.`);
    return row;
  }

  size(): number {
    return this.rows.size;
  }

  /**
   * Aplica o `where` QUE A PRODUCAO MONTA. Nao ha predicado proprio aqui: o
   * filtro por tipo, o status e a janela de `nextAttemptAt` sao lidos do
   * objeto devolvido por `dueProviderCommandsWhere`. Apagar qualquer um deles
   * em producao muda o que este laco elege.
   */
  elected(where: DueProviderCommandsWhere): JournalRow[] {
    const immediate = where.OR[0].nextAttemptAt === null;
    const dueAt = where.OR[1].nextAttemptAt.lte;
    return [...this.rows.values()].filter((row) => {
      if (row.status !== where.status) return false;
      if (!where.type.in.includes(row.type as ProviderCommandType)) {
        return false;
      }
      if (!row.nextAttemptAt) return immediate;
      return row.nextAttemptAt.getTime() <= dueAt.getTime();
    });
  }

  claim(command: ProviderCommandRow): Promise<boolean> {
    const row = this.rows.get(command.id);
    // A condicao do `updateMany where status: PENDING`: quem chega depois nao
    // encontra linha para reivindicar.
    if (!row || row.status !== ProviderCommandStatus.PENDING) {
      return Promise.resolve(false);
    }
    row.status = ProviderCommandStatus.IN_FLIGHT;
    this.writes.push(`claim:${row.id}`);
    return Promise.resolve(true);
  }

  writeOutcome(
    command: ProviderCommandRow,
    transition: CommandTransition,
    now: Date,
  ): Promise<boolean> {
    const row = this.rows.get(command.id);
    // A condicao `status: IN_FLIGHT`: se o evento do parceiro fechou a linha
    // durante o envio, a prova dele vence o nosso desfecho.
    if (!row || row.status !== ProviderCommandStatus.IN_FLIGHT) {
      return Promise.resolve(false);
    }
    Object.assign(row, providerCommandOutcomeFields(command, transition, now));
    this.writes.push(`transition:${row.id}:${transition.status}`);
    return Promise.resolve(true);
  }
}

/**
 * O laco do lote. So o `for` e do teste: a eleicao e o `where` de producao e o
 * passo por comando e `dispatchProviderCommand`, de producao.
 */
async function drainDueCommands(
  adapter: IntegrationAdapter,
  context: AdapterContext,
  journal: InMemoryCommandJournal,
  now: Date,
): Promise<ProviderCommandDispatchResult[]> {
  const where = dueProviderCommandsWhere(
    SCOPE,
    adapter.supportedCommands ?? [],
    now,
  );
  const results: ProviderCommandDispatchResult[] = [];
  for (const command of journal.elected(where)) {
    results.push(
      await dispatchProviderCommand({
        adapter,
        context,
        command,
        store: journal,
        now,
      }),
    );
  }
  return results;
}

/** Quantos comandos chegaram a sair para o provedor nesta passagem. */
function dispatchedCount(results: ProviderCommandDispatchResult[]): number {
  return results.filter((result) => result.kind === 'DISPATCHED').length;
}

/** A transicao gravada pelo unico comando despachado na passagem. */
function onlyTransition(
  results: ProviderCommandDispatchResult[],
): CommandTransition {
  const dispatched = results.filter(
    (
      result,
    ): result is Extract<
      ProviderCommandDispatchResult,
      { kind: 'DISPATCHED' }
    > => result.kind === 'DISPATCHED',
  );
  if (dispatched.length !== 1) {
    throw new Error(`Esperava 1 despacho, houve ${dispatched.length}.`);
  }
  return dispatched[0].transition;
}

function acceptOrder(journal: InMemoryCommandJournal, maxAttempts = 3) {
  return journal.enqueue({
    connectionId: FAKE_CONTEXT.connectionId,
    merchantRef: 'MERCHANT-ID-PLACEHOLDER',
    externalId: 'pedido-externo-1',
    type: ProviderCommandType.ACCEPT_ORDER,
    maxAttempts,
  });
}

// ---------------------------------------------------------------------------
// CONTRACT
// ---------------------------------------------------------------------------

describe('QA-PROVIDER-001 — contrato do adapter sob o harness', () => {
  it('CONTRACT: a mesma validacao de manifesto roda sobre QUALQUER adapter — o fake roteirizado e os adapters reais entram no registro com capabilities e setupSchema declarados', () => {
    const fake = new ScriptedAdapter({ provider: 'harness-fake-pos' });
    const registry = new AdapterRegistryService([
      fake,
      new FixtureBrPosAdapter(),
      new NuvemFiscalAdapter(),
    ]);

    const listed = registry.list();
    expect(listed.map((entry) => entry.provider)).toEqual([
      'fixture-br-pos',
      'harness-fake-pos',
      'nuvem-fiscal',
    ]);

    for (const entry of listed) {
      const manifest = providerManifestFor(registry.get(entry.provider));
      expect(entry.displayName).toBe(manifest.displayName);
      expect(entry.capabilities).toEqual([...manifest.capabilities]);
      expect(entry.setupSchema.version).toBe(1);
      expect(entry.streams.length).toBeGreaterThan(0);
    }

    // Campo de segredo tem de ser declarado como segredo NOS DOIS SENTIDOS: um
    // campo `secret` gravado em config vazaria credencial para o blob de
    // configuracao da conexao. Conferir o par nos adapters ja registrados nao
    // mediria nada — `assertProviderManifest` ja teria lancado no `new
    // AdapterRegistryService` acima. O que mede e o par TROCADO:
    const segredoEmConfig = new ScriptedAdapter({
      provider: 'harness-leaky-pos',
      manifest: {
        displayName: 'Harness Leaky Pos',
        capabilities: ['health'],
        setupSchema: {
          version: 1,
          fields: [
            {
              key: 'clientSecret',
              label: 'Client Secret',
              type: 'secret',
              required: true,
              configTarget: 'config',
            },
          ],
        },
      },
    });
    expect(
      errorCode(
        captureError(() => new AdapterRegistryService([segredoEmConfig])),
      ),
    ).toBe('INTEGRATION_PROVIDER_MANIFEST_INVALID');

    // Provider que a UI ainda nao conhece recebe manifesto generico, nunca
    // undefined: adapter novo aparece na tela em vez de quebra-la.
    expect(providerManifestFor(fake).displayName).toBe('Harness Fake Pos');
    expect(providerManifestFor(fake).setupSchema.fields).toEqual([]);
  });

  it('CONTRACT: manifesto mal declarado e provider desconhecido sao recusados com erro TIPADO, nunca aceitos em silencio', () => {
    const baselineEmDelta = new ScriptedAdapter({
      provider: 'harness-broken-pos',
      streamContracts: [
        { stream: 'products', mode: 'DELTA', entityTypes: ['PRODUCT'] },
      ],
    });
    const manifestFailure = captureError(
      () => new AdapterRegistryService([baselineEmDelta]),
    );
    expect(manifestFailure).toBeInstanceOf(IntegrationAdapterError);
    expect(errorCode(manifestFailure)).toBe(
      'INTEGRATION_ADAPTER_MANIFEST_INVALID',
    );

    const streamSemContrato = new ScriptedAdapter({
      provider: 'harness-broken-pos',
      streams: ['products', 'orders'],
      baselineStreams: ['products'],
    });
    expect(
      errorCode(
        captureError(() => new AdapterRegistryService([streamSemContrato])),
      ),
    ).toBe('INTEGRATION_ADAPTER_MANIFEST_INVALID');

    const duplicado = captureError(
      () =>
        new AdapterRegistryService([
          new ScriptedAdapter(),
          new ScriptedAdapter(),
        ]),
    );
    expect(errorCode(duplicado)).toBe('INTEGRATION_ADAPTER_VERSION_DUPLICATE');

    const registry = new AdapterRegistryService([new ScriptedAdapter()]);
    expect(
      errorCode(captureError(() => registry.get('provider-inexistente'))),
    ).toBe('INTEGRATION_PROVIDER_UNSUPPORTED');
    expect(
      errorCode(captureError(() => registry.get('harness-fake-pos', 99))),
    ).toBe('INTEGRATION_ADAPTER_VERSION_UNAVAILABLE');
  });

  it('CONTRACT: a saida do pull passa no contrato canonico, o replay e deterministico e o stream fora do contrato vira erro tipado nao-retryable', async () => {
    const { adapter, transport } = buildNuvem({
      [TOKEN_ROUTE]: [{ status: 200, body: tokenGolden() }],
      [DOCUMENT_ROUTE]: [{ status: 200, body: authorizedGolden() }],
    });

    const observation = await observePull(adapter, NUVEM_CONTEXT, FISCAL_PULL, {
      replay: true,
    });
    assertScenarioInvariants('HAPPY_PATH', observation);
    if (observation.kind !== 'PULL_PAGE') throw new Error('esperava pagina');

    const [record] = observation.page.records;
    expect(parseCanonicalRecord(record)).toMatchObject({
      entityType: 'FISCAL_DOCUMENT',
      externalId: 'nfce-harness-1',
      operation: 'UPSERT',
      schemaVersion: 1,
    });
    expect(record.payload).toMatchObject({
      type: 'NFCE',
      status: 'AUTHORIZED',
      environment: 'sandbox',
      totalCents: 4250,
    });
    // O consumidor do documento NAO atravessa para o espelho canonico.
    expectNoSentinel([JSON.stringify(record)]);
    // Token reusado entre os dois pulls: o replay nao refaz OAuth.
    expect(transport.callsTo(TOKEN_ROUTE)).toHaveLength(1);

    const unsupported = await observePull(adapter, NUVEM_CONTEXT, {
      ...FISCAL_PULL,
      stream: 'orders',
    });
    expect(unsupported.kind).toBe('PULL_ERROR');
    if (unsupported.kind !== 'PULL_ERROR') throw new Error('esperava erro');
    expect(errorCode(unsupported.error)).toBe(
      'NUVEM_FISCAL_STREAM_UNSUPPORTED',
    );
    expect((unsupported.error as IntegrationAdapterError).retryable).toBe(
      false,
    );
  });

  it('CONTRACT: nem erro nem log carregam o segredo do provedor ou o consumidor do documento — e o segredo e pedido no escopo do tenant que chamou', async () => {
    const spy = captureConsole();
    try {
      // O provedor ECOA a credencial no corpo do 401 (acontece de verdade):
      // se o adapter colasse o corpo na mensagem, o segredo vazaria.
      const auth = buildNuvem({
        [TOKEN_ROUTE]: [
          {
            status: 401,
            body: { error: 'invalid_client', client_secret: NUVEM_SECRET },
          },
        ],
        [DOCUMENT_ROUTE]: [{ status: 200, body: authorizedGolden() }],
      });
      const authFailure = await captureRejection(
        auth.adapter.pull(NUVEM_CONTEXT, FISCAL_PULL),
      );
      expect(errorCode(authFailure)).toBe('NUVEM_FISCAL_AUTH_FAILED');
      // Prova de que a sentinela esta EM JOGO: ela foi para o fio.
      expect(String(auth.transport.calls[0].body ?? '')).toContain(
        NUVEM_SECRET,
      );
      expectNoSentinel(errorSurfaces(authFailure));
      expect(auth.secrets.requests).toEqual([
        {
          secretRef: NUVEM_CONTEXT.secretRef,
          scope: {
            tenantId: NUVEM_CONTEXT.tenantId,
            branchId: NUVEM_CONTEXT.branchId,
            provider: 'nuvem-fiscal',
          },
        },
      ]);

      // Documento ilegivel: a mensagem descreve o campo, nunca o valor.
      const drift = buildNuvem({
        [TOKEN_ROUTE]: [{ status: 200, body: tokenGolden() }],
        [DOCUMENT_ROUTE]: [
          {
            status: 200,
            body: goldenJson('nuvem-fiscal', 'nfce-schema-drift.json'),
          },
        ],
      });
      const driftFailure = await captureRejection(
        drift.adapter.pull(NUVEM_CONTEXT, FISCAL_PULL),
      );
      expect(errorCode(driftFailure)).toBe('NUVEM_FISCAL_RESPONSE_INVALID');
      expectNoSentinel(errorSurfaces(driftFailure));

      // Indisponibilidade: o corpo do provedor tambem nao entra na mensagem.
      const server = buildNuvem({
        [TOKEN_ROUTE]: [{ status: 200, body: tokenGolden() }],
        [DOCUMENT_ROUTE]: [
          {
            status: 503,
            body: { detail: `token ${NUVEM_ACCESS_TOKEN} recusado` },
          },
        ],
      });
      const serverFailure = await captureRejection(
        server.adapter.pull(NUVEM_CONTEXT, FISCAL_PULL),
      );
      expect(errorCode(serverFailure)).toBe('NUVEM_FISCAL_QUERY_FAILED');
      expectNoSentinel(errorSurfaces(serverFailure));

      // O adapter nao escreve UMA LINHA sequer no console em nenhum dos tres
      // caminhos de falha. A afirmacao e essa — silencio total — e nao um
      // `expectNoSentinel` sobre lista vazia, que passaria de qualquer jeito:
      // no dia em que alguem colar o corpo da resposta num `console.error` de
      // diagnostico, este `toEqual([])` cai antes de o segredo virar log.
      // Fora do alcance deste spec: o Logger do Nest e o `FetchHttpTransport`
      // reais, que escrevem por outro caminho.
      expect(spy.lines).toEqual([]);
    } finally {
      spy.restore();
    }
  });

  it('CONTRACT: comando fora do que o adapter DECLARA suportar nao entra no lote da eleicao E, se entrar, e recusado antes de qualquer efeito', async () => {
    const adapter = new ScriptedAdapter({
      supportedCommands: [ProviderCommandType.PAUSE_CATALOG_ITEM],
      script: { command: [{ kind: 'SUCCESS' }] },
    });
    const journal = new InMemoryCommandJournal();
    const { key } = acceptOrder(journal);

    // 1) O GATE REAL DE PRODUCAO: a consulta que elege o lote filtra por tipo,
    // entao o ACCEPT_ORDER nem e lido do banco por este adapter.
    const where = dueProviderCommandsWhere(
      SCOPE,
      adapter.supportedCommands,
      NOW,
    );
    expect(where.type.in).toEqual([ProviderCommandType.PAUSE_CATALOG_ITEM]);
    expect(journal.elected(where)).toEqual([]);
    expect(
      dispatchedCount(
        await drainDueCommands(adapter, FAKE_CONTEXT, journal, NOW),
      ),
    ).toBe(0);

    // 2) A GUARDA FAIL-CLOSED, chamada pelo passo de envio de producao. E
    // defesa em profundidade: se um dia a eleicao perder o filtro por tipo, o
    // comando ainda assim nao sai para o parceiro.
    const forced = await dispatchProviderCommand({
      adapter,
      context: FAKE_CONTEXT,
      command: journal.row(key),
      store: journal,
      now: NOW,
    });
    expect(forced.kind).toBe('UNSUPPORTED');
    if (forced.kind !== 'UNSUPPORTED') throw new Error('esperava recusa');
    expect(forced.error).toBeInstanceOf(ProviderCommandUnsupportedError);
    expect(adapter.callsOf('command')).toHaveLength(0);
    expect(journal.row(key).status).toBe(ProviderCommandStatus.PENDING);
    // Nem reivindicada: a unica escrita do diario continua sendo a entrada.
    expect(journal.writes).toEqual([`enqueue:${key}`]);
  });
});

// ---------------------------------------------------------------------------
// FAKE_ADAPTER
// ---------------------------------------------------------------------------

describe('QA-PROVIDER-001 — adapter fake da porta', () => {
  it('FAKE_ADAPTER: o passo de envio de producao so conversa com a interface IntegrationAdapter, e o fake REGISTRA a chamada com a chave que foi ao provedor', async () => {
    const fake = new ScriptedAdapter({
      supportedCommands: [ProviderCommandType.ACCEPT_ORDER],
      script: {
        command: [{ kind: 'SUCCESS', providerRef: 'PROVIDER-REF-PLACEHOLDER' }],
      },
    });
    // A porta, nao o fake concreto. Quem exige isso e a assinatura de
    // `dispatchProviderCommand` (producao): ela recebe `IntegrationAdapter` e
    // um `ProviderCommandStore`, entao nenhum cliente HTTP e alcancavel de
    // dentro do passo.
    const port: IntegrationAdapter = fake;
    const journal = new InMemoryCommandJournal();
    const { key } = acceptOrder(journal);

    const results = await drainDueCommands(port, FAKE_CONTEXT, journal, NOW);

    expect(dispatchedCount(results)).toBe(1);
    expect(fake.callsOf('command')).toEqual([
      {
        kind: 'command',
        type: 'ACCEPT_ORDER',
        externalId: 'pedido-externo-1',
        idempotencyKey: key,
      },
    ]);
    expect(journal.row(key)).toMatchObject({
      status: ProviderCommandStatus.SUCCEEDED,
      attempts: 1,
      providerRef: 'PROVIDER-REF-PLACEHOLDER',
      nextAttemptAt: null,
      respondedAt: NOW,
    });
    expect(onlyTransition(results).requiresReconciliation).toBe(false);
    expect(fake.callsOf('pull')).toHaveLength(0);
    expect(fake.callsOf('webhook')).toHaveLength(0);
  });

  it('FAKE_ADAPTER: o roteiro decide cada resposta — a fila anda, a ultima entrada repete, e operacao sem roteiro falha explicito com a chamada ja registrada', async () => {
    const page = (externalId: string) => ({
      records: [
        parseCanonicalRecord({
          entityType: 'PRODUCT',
          externalId,
          operation: 'UPSERT',
          schemaVersion: 1,
          sourceUpdatedAt: '2026-08-06T12:00:00.000Z',
          payload: { name: 'Produto do roteiro', priceCents: 1000 },
        }),
      ],
      nextCursor: null,
    });
    const fake = new ScriptedAdapter({
      script: { pull: [page('produto-1'), page('produto-2')] },
    });

    const first = await fake.pull(FAKE_CONTEXT, {
      stream: 'products',
      cursor: null,
      limit: 10,
    });
    const second = await fake.pull(FAKE_CONTEXT, {
      stream: 'products',
      cursor: '1',
      limit: 10,
    });
    const third = await fake.pull(FAKE_CONTEXT, {
      stream: 'products',
      cursor: '2',
      limit: 10,
    });

    expect(first.records[0].externalId).toBe('produto-1');
    expect(second.records[0].externalId).toBe('produto-2');
    expect(third.records[0].externalId).toBe('produto-2');

    // Nenhuma operacao passa por acidente: sem roteiro, rejeicao explicita.
    await expect(
      fake.handleWebhook(FAKE_CONTEXT, {
        providerEventId: 'evt-sem-roteiro',
        headers: {},
        body: {},
      }),
    ).rejects.toThrow('sem roteiro para webhook');

    // A chamada que FALHOU tambem esta registrada — e o que permite provar que
    // um efeito chegou ao provedor mesmo sem resposta.
    expect(fake.calls.map((call) => call.kind)).toEqual([
      'pull',
      'pull',
      'pull',
      'webhook',
    ]);
    expect(fake.callsOf('pull').map((call) => call.cursor)).toEqual([
      null,
      '1',
      '2',
    ]);
  });
});

// ---------------------------------------------------------------------------
// FAULT_INJECTION
// ---------------------------------------------------------------------------

describe('QA-PROVIDER-001 — injecao de falha', () => {
  it('FAULT_INJECTION: timeout no transporte vira erro retryable classificado e nenhuma pagina fabricada', async () => {
    const { adapter, transport } = buildNuvem({
      [TOKEN_ROUTE]: [{ status: 200, body: tokenGolden() }],
      [DOCUMENT_ROUTE]: [{ kind: 'timeout' }],
    });

    const observation = await observePull(adapter, NUVEM_CONTEXT, FISCAL_PULL);

    assertScenarioInvariants('TIMEOUT', observation);
    expect(observation.kind).toBe('PULL_ERROR');
    if (observation.kind !== 'PULL_ERROR') throw new Error('esperava erro');
    expect(errorCode(observation.error)).toBe(
      'INTEGRATION_HTTP_DEADLINE_EXCEEDED',
    );
    expect((observation.error as IntegrationAdapterError).retryable).toBe(true);
    expect(transport.callsTo(DOCUMENT_ROUTE)).toHaveLength(1);
  });

  it('FAULT_INJECTION: 5xx do provedor e classificado como indisponibilidade retryable, sem virar pagina que esconderia a queda', async () => {
    const { adapter } = buildNuvem({
      [TOKEN_ROUTE]: [{ status: 200, body: tokenGolden() }],
      [DOCUMENT_ROUTE]: [{ status: 502, body: { message: 'bad gateway' } }],
    });

    const observation = await observePull(adapter, NUVEM_CONTEXT, FISCAL_PULL);

    assertScenarioInvariants('HTTP_5XX', observation);
    if (observation.kind !== 'PULL_ERROR') throw new Error('esperava erro');
    expect(errorCode(observation.error)).toBe('NUVEM_FISCAL_QUERY_FAILED');
    expect((observation.error as IntegrationAdapterError).retryable).toBe(true);
  });

  it('FAULT_INJECTION: 429 e pressao temporaria — classificacao retryable e zero registro fabricado', async () => {
    const { adapter } = buildNuvem({
      [TOKEN_ROUTE]: [{ status: 200, body: tokenGolden() }],
      [DOCUMENT_ROUTE]: [
        {
          status: 429,
          body: { message: 'rate limit' },
          headers: { 'retry-after': '30' },
        },
      ],
    });

    const observation = await observePull(adapter, NUVEM_CONTEXT, FISCAL_PULL);

    assertScenarioInvariants('HTTP_429', observation);
    if (observation.kind !== 'PULL_ERROR') throw new Error('esperava erro');
    expect(errorCode(observation.error)).toBe('NUVEM_FISCAL_QUERY_FAILED');
    expect((observation.error as IntegrationAdapterError).retryable).toBe(true);
  });

  it('FAULT_INJECTION: 401 renova o token UMA vez e entao recusa como nao-retryable — credencial morta nao vira loop de polling', async () => {
    const { adapter, transport } = buildNuvem({
      [TOKEN_ROUTE]: [
        { status: 200, body: tokenGolden() },
        { status: 200, body: tokenGolden() },
      ],
      [DOCUMENT_ROUTE]: [{ status: 401, body: { message: 'unauthorized' } }],
    });

    const observation = await observePull(adapter, NUVEM_CONTEXT, FISCAL_PULL);

    assertScenarioInvariants('HTTP_401', observation);
    if (observation.kind !== 'PULL_ERROR') throw new Error('esperava erro');
    expect(errorCode(observation.error)).toBe('NUVEM_FISCAL_AUTH_FAILED');
    expect((observation.error as IntegrationAdapterError).retryable).toBe(
      false,
    );
    // Exatamente uma renovacao: duas consultas e dois tokens, nao um loop.
    expect(transport.callsTo(DOCUMENT_ROUTE)).toHaveLength(2);
    expect(transport.callsTo(TOKEN_ROUTE)).toHaveLength(2);
  });

  it('FAULT_INJECTION: corpo ilegivel e schema drift falham FECHADO com erro do contrato — nada ilegivel vira registro canonico', async () => {
    const malformed = buildNuvem({
      [TOKEN_ROUTE]: [{ status: 200, body: tokenGolden() }],
      [DOCUMENT_ROUTE]: [{ status: 200, body: 'isto-nao-e-um-objeto-json' }],
    });
    const poison = await observePull(
      malformed.adapter,
      NUVEM_CONTEXT,
      FISCAL_PULL,
    );
    assertScenarioInvariants('POISON_PAYLOAD', poison);
    if (poison.kind !== 'PULL_ERROR') throw new Error('esperava erro');
    expect(isControlledError(poison.error)).toBe(true);
    expect(errorCode(poison.error)).toBe('NUVEM_FISCAL_RESPONSE_INVALID');

    const drifted = buildNuvem({
      [TOKEN_ROUTE]: [{ status: 200, body: tokenGolden() }],
      [DOCUMENT_ROUTE]: [
        {
          status: 200,
          body: goldenJson('nuvem-fiscal', 'nfce-schema-drift.json'),
        },
      ],
    });
    const drift = await observePull(
      drifted.adapter,
      NUVEM_CONTEXT,
      FISCAL_PULL,
    );
    assertScenarioInvariants('SCHEMA_DRIFT', drift);
    if (drift.kind !== 'PULL_ERROR') throw new Error('esperava erro');
    expect(errorCode(drift.error)).toBe('NUVEM_FISCAL_RESPONSE_INVALID');
  });

  it('FAULT_INJECTION: queda NO MEIO do comando vira efeito DESCONHECIDO — o diario para e pede reconciliacao, e o estado anterior fica intacto', async () => {
    // Primeiro pela lente do harness: um UNKNOWN tem de levar o diario a
    // reconciliacao, e afirmar TRANSIENT aqui seria reprovado.
    const scripted = new ScriptedAdapter({
      supportedCommands: [ProviderCommandType.ACCEPT_ORDER],
      script: {
        command: [{ kind: 'UNKNOWN', error: 'conexao cortada apos o envio' }],
      },
    });
    const observed = await observeCommand(scripted, FAKE_CONTEXT, {
      type: ProviderCommandType.ACCEPT_ORDER,
      externalId: 'pedido-externo-1',
      idempotencyKey: 'chave-observada',
    });
    assertScenarioInvariants('TIMEOUT', observed);

    // Agora pelo passo de producao: a excecao crua passa pelo MAPA de
    // producao (`commandOutcomeFromError`) dentro de `dispatchProviderCommand`.
    const fake = new ScriptedAdapter({
      supportedCommands: [ProviderCommandType.ACCEPT_ORDER],
      script: {
        command: [
          {
            kind: 'throw',
            error: new Error('socket cortado depois do envio'),
          },
        ],
      },
    });
    const journal = new InMemoryCommandJournal();
    const { key } = acceptOrder(journal);

    const results = await drainDueCommands(fake, FAKE_CONTEXT, journal, NOW);

    const row = journal.row(key);
    expect(row.status).toBe(ProviderCommandStatus.FAILED);
    expect(row.nextAttemptAt).toBeNull();
    // O pedido de conferencia e a TRANSICAO. A coluna nao existe no schema
    // (`ProviderCommandJournal` nao tem `requiresReconciliation`): o que fica
    // gravado e o par FAILED + `nextAttemptAt` nulo, que e o estado que nao se
    // repete sozinho e nao finge conclusao.
    expect(onlyTransition(results).requiresReconciliation).toBe(true);
    // Estado anterior preservado: nenhum recibo do provedor foi inventado.
    expect(row.providerRef).toBeNull();
    expect(row.respondedAt).toBeNull();
    expect(row.lastError).toContain('socket cortado');
    expect(row.lastErrorAt).toEqual(NOW);
    expect(fake.callsOf('command')).toHaveLength(1);
  });

  it('FAULT_INJECTION: o embargo REAL do rate limiter (nada saiu do processo) reagenda com backoff exponencial, e nada e disparado antes da hora', async () => {
    // O erro NAO e fabricado pelo teste: quem o produz e
    // `RateLimitedHttpTransport`, o componente que impoe o embargo em
    // producao. Se ele um dia esquecer `neverDispatched`, o desfecho vira
    // UNKNOWN e este teste cai — que e exatamente o alarme desejado, porque
    // uma requisicao que nunca saiu nao pode abrir reconciliacao humana.
    const embargo = await realWriteLaneEmbargo();
    expect(requestNeverDispatched(embargo)).toBe(true);
    expect(errorCode(embargo)).toBe('INTEGRATION_HTTP_RATE_LIMITED');

    const clock = new HarnessClock(NOW).install();
    try {
      const fake = new ScriptedAdapter({
        supportedCommands: [ProviderCommandType.ACCEPT_ORDER],
        script: {
          command: [
            { kind: 'throw', error: embargo },
            { kind: 'SUCCESS', providerRef: 'PROVIDER-REF-PLACEHOLDER' },
          ],
        },
      });
      const journal = new InMemoryCommandJournal();
      const { key } = acceptOrder(journal);

      const first = await drainDueCommands(
        fake,
        FAKE_CONTEXT,
        journal,
        clock.now(),
      );
      const afterFirst = journal.row(key);
      // `neverDispatched` e a UNICA afirmacao segura de que nada foi
      // mobilizado: por isso reagenda em vez de abrir reconciliacao.
      expect(afterFirst.status).toBe(ProviderCommandStatus.PENDING);
      expect(onlyTransition(first).requiresReconciliation).toBe(false);
      // 29/08/2026: o agendamento passou a levar JITTER deterministico
      // semeado pela chave de idempotencia (criterio Shipping do iFood,
      // "multiplicador 2x com jitter"). A escada continua a mesma — o que
      // muda e que a espera desta LINHA e a dela, e nao a nominal.
      expect(afterFirst.nextAttemptAt?.getTime()).toBe(
        NOW.getTime() + backoffMs(1, key),
      );

      clock.advance(backoffMs(1, key) - 1);
      expect(
        dispatchedCount(
          await drainDueCommands(fake, FAKE_CONTEXT, journal, clock.now()),
        ),
      ).toBe(0);
      expect(fake.callsOf('command')).toHaveLength(1);

      clock.advance(1);
      expect(
        dispatchedCount(
          await drainDueCommands(fake, FAKE_CONTEXT, journal, clock.now()),
        ),
      ).toBe(1);
      expect(fake.callsOf('command')).toHaveLength(2);
      // A retentativa usa a MESMA chave: e isso que impede o efeito duplo.
      expect(
        fake.callsOf('command').map((call) => call.idempotencyKey),
      ).toEqual([key, key]);
      expect(journal.row(key).status).toBe(ProviderCommandStatus.SUCCEEDED);
    } finally {
      clock.uninstall();
    }
  });
});

/** Host de placeholder: o limiter chaveia a faixa por (host, lane). */
const PARTNER_HOST = 'https://api.provedor-placeholder.test';

/**
 * O embargo de escrita PRODUZIDO PELO COMPONENTE REAL.
 *
 * Sequencia igual a de producao: o provedor responde 429 com Retry-After (o
 * limiter registra o embargo da lane), e a requisicao SEGUINTE e recusada
 * antes de tocar o fio. O transporte roteirizado por baixo mede exatamente
 * isso — uma unica chamada para duas tentativas.
 */
async function realWriteLaneEmbargo(): Promise<unknown> {
  const wire = new ScriptedTransport({
    [PARTNER_HOST]: [
      {
        status: 429,
        body: { message: 'rate limit' },
        headers: { 'retry-after': '30' },
      },
    ],
  });
  const limiter = new RateLimitedHttpTransport(wire, {
    now: () => NOW.getTime(),
  });
  const write = {
    method: 'POST' as const,
    url: `${PARTNER_HOST}/orders/pedido-externo-1/confirm`,
    body: '{}',
  };
  await limiter.request(write);
  const embargo = await captureRejection(limiter.request(write));
  expect(wire.calls).toHaveLength(1);
  return embargo;
}

// ---------------------------------------------------------------------------
// REPLAY_IDEMPOTENCY
// ---------------------------------------------------------------------------

describe('QA-PROVIDER-001 — replay e idempotencia', () => {
  it('REPLAY_IDEMPOTENCY: o mesmo comando enfileirado 3x deriva a MESMA chave, vira uma unica linha e produz exatamente 1 efeito no provedor', async () => {
    const fake = new ScriptedAdapter({
      supportedCommands: [ProviderCommandType.ACCEPT_ORDER],
      script: { command: [{ kind: 'SUCCESS', providerRef: 'REF-1' }] },
    });
    const journal = new InMemoryCommandJournal();

    const first = acceptOrder(journal);
    const second = acceptOrder(journal);
    const third = acceptOrder(journal);

    expect([second.key, third.key]).toEqual([first.key, first.key]);
    expect([second.created, third.created]).toEqual([false, false]);
    expect(journal.size()).toBe(1);

    const dispatched =
      dispatchedCount(
        await drainDueCommands(fake, FAKE_CONTEXT, journal, NOW),
      ) +
      dispatchedCount(
        await drainDueCommands(fake, FAKE_CONTEXT, journal, NOW),
      ) +
      dispatchedCount(await drainDueCommands(fake, FAKE_CONTEXT, journal, NOW));

    expect(dispatched).toBe(1);
    expect(fake.callsOf('command')).toHaveLength(1);
    expect(journal.row(first.key).attempts).toBe(1);
  });

  it('REPLAY_IDEMPOTENCY: efeito desconhecido em comando que NAO converge por reenvio para na primeira duvida — um disparo e reconciliacao, nunca um segundo', async () => {
    const fake = new ScriptedAdapter({
      supportedCommands: [ProviderCommandType.ACCEPT_ORDER],
      script: {
        command: [
          { kind: 'UNKNOWN', error: 'timeout depois do envio' },
          { kind: 'SUCCESS', providerRef: 'REF-DUPLICADO' },
        ],
      },
    });
    const journal = new InMemoryCommandJournal();
    // Tentativas de sobra DE PROPOSITO: o que segura o segundo disparo e a
    // regra de replay do comando, nao o esgotamento das tentativas.
    const { key } = acceptOrder(journal, 5);

    const first = await drainDueCommands(fake, FAKE_CONTEXT, journal, NOW);
    const afterFirst = journal.row(key);
    expect(afterFirst.status).toBe(ProviderCommandStatus.FAILED);
    expect(onlyTransition(first).requiresReconciliation).toBe(true);
    expect(afterFirst.attempts).toBe(1);
    expect(afterFirst.nextAttemptAt).toBeNull();

    const later = new Date(NOW.getTime() + 60 * 60_000);
    expect(
      dispatchedCount(
        await drainDueCommands(fake, FAKE_CONTEXT, journal, later),
      ),
    ).toBe(0);
    expect(
      dispatchedCount(
        await drainDueCommands(fake, FAKE_CONTEXT, journal, later),
      ),
    ).toBe(0);

    // UM efeito no provedor. Um segundo disparo aqui seria o pedido aceito
    // duas vezes — o defeito que o diario existe para impedir.
    expect(fake.callsOf('command')).toHaveLength(1);
    expect(journal.row(key).providerRef).toBeNull();
  });

  it('REPLAY_IDEMPOTENCY: reexecutar o escoamento em estado terminal (SUCCEEDED e REJECTED) e no-op — zero chamada e zero escrita', async () => {
    const succeeded = new ScriptedAdapter({
      supportedCommands: [ProviderCommandType.ACCEPT_ORDER],
      script: { command: [{ kind: 'SUCCESS', providerRef: 'REF-1' }] },
    });
    const succeededJournal = new InMemoryCommandJournal();
    const success = acceptOrder(succeededJournal);
    await drainDueCommands(succeeded, FAKE_CONTEXT, succeededJournal, NOW);
    const writesAfterSuccess = [...succeededJournal.writes];

    const rejected = new ScriptedAdapter({
      supportedCommands: [ProviderCommandType.ACCEPT_ORDER],
      script: {
        command: [{ kind: 'PERMANENT', error: 'pedido ja cancelado' }],
      },
    });
    const rejectedJournal = new InMemoryCommandJournal();
    const refusal = acceptOrder(rejectedJournal);
    const refusalResults = await drainDueCommands(
      rejected,
      FAKE_CONTEXT,
      rejectedJournal,
      NOW,
    );
    const writesAfterRejection = [...rejectedJournal.writes];

    expect(succeededJournal.row(success.key).status).toBe(
      ProviderCommandStatus.SUCCEEDED,
    );
    expect(rejectedJournal.row(refusal.key).status).toBe(
      ProviderCommandStatus.REJECTED,
    );
    // Recusa PROVADA pelo parceiro nao pede conferencia humana: sabemos que
    // nada foi aplicado do outro lado.
    expect(onlyTransition(refusalResults).requiresReconciliation).toBe(false);

    for (let round = 0; round < 3; round += 1) {
      const later = new Date(NOW.getTime() + (round + 1) * 60_000);
      expect(
        dispatchedCount(
          await drainDueCommands(
            succeeded,
            FAKE_CONTEXT,
            succeededJournal,
            later,
          ),
        ),
      ).toBe(0);
      expect(
        dispatchedCount(
          await drainDueCommands(
            rejected,
            FAKE_CONTEXT,
            rejectedJournal,
            later,
          ),
        ),
      ).toBe(0);
      // Reenfileirar o mesmo comando em estado terminal tambem e no-op.
      expect(acceptOrder(succeededJournal).created).toBe(false);
      expect(acceptOrder(rejectedJournal).created).toBe(false);
    }

    expect(succeeded.callsOf('command')).toHaveLength(1);
    expect(rejected.callsOf('command')).toHaveLength(1);
    expect(succeededJournal.writes).toEqual(writesAfterSuccess);
    expect(rejectedJournal.writes).toEqual(writesAfterRejection);
  });

  it('REPLAY_IDEMPOTENCY: o webhook reentregue 3x pelo parceiro devolve a MESMA identidade canonica, e cada reentrega custa UMA leitura — o adapter nao deduplica nada', async () => {
    /*
     * 29/08/2026 — O EVENTO DESTE CENARIO PASSOU DE `CFM` PARA `PLC`.
     *
     * Nao e maquiagem de teste: o adapter mudou, e este cenario precisa medir
     * o que ele ainda faz. A partir desta data o caminho do webhook aplica a
     * MESMA economia que o polling ja tinha (A-05): evento de STATUS de um
     * pedido cujo detalhe ja foi lido NAO rele o detalhe — a regra do iFood e
     * "consulte os detalhes do pedido apenas UMA VEZ, os detalhes sao
     * imutaveis", e com webhook e polling ligados o mesmo pedido estava sendo
     * lido pelas duas vias.
     *
     * `PLC` (pedido novo) e o unico codigo que ainda exige o corpo, e por isso
     * e ele que sustenta a afirmacao original deste it: o adapter NAO guarda
     * memoria de evento, tres entregas do mesmo PLC custam tres leituras, e
     * quem impede o duplicado e a escrita unica por `providerEventId`.
     *
     * A economia do CFM tem prova propria em `ifood.adapter.spec.ts`
     * ("webhook: evento de status de pedido ja lido NAO rele o detalhe").
     */
    // Adapter COM ESTADO e com I/O: o corpo do webhook nao carrega o pedido, e
    // o iFood so vira registro depois de um GET autenticado. E isto que torna
    // a afirmacao nao-trivial — a identidade do registro tem de sair do id do
    // parceiro, e nao de nada que mude entre entregas (relogio, uuid, ordem de
    // chegada), senao a escrita unica la embaixo nunca reconheceria o
    // duplicado.
    const transport = new ScriptedTransport({
      '/oauth/token': [
        {
          status: 200,
          body: {
            accessToken: 'IFOOD-ACCESS-TOKEN-PLACEHOLDER',
            expiresIn: 3600,
          },
        },
      ],
      '/order/v1.0/orders/pedido-replay': [
        {
          status: 200,
          body: {
            id: 'pedido-replay',
            displayId: '#4711',
            createdAt: '2026-08-06T11:59:00Z',
            orderStatus: 'CFM',
            total: { orderAmount: 42.5 },
            items: [{ name: 'Combo', quantity: 1, unitPrice: 42.5 }],
            customer: {
              name: 'CLIENTE PLACEHOLDER',
              documentNumber: 'DOCUMENTO PLACEHOLDER',
            },
          },
        },
      ],
    });
    const adapter = new IfoodAdapter(
      new ScriptedSecretResolver(
        JSON.stringify({
          clientId: 'IFOOD-CLIENT-ID-PLACEHOLDER',
          clientSecret: IFOOD_CLIENT_SECRET,
        }),
      ),
      transport,
    );
    const context: AdapterContext = {
      tenantId: 'tenant-harness',
      branchId: 'branch-harness',
      connectionId: 'conn-ifood-harness',
      secretRef: 'secret://ifood/harness',
      config: { merchantId: 'MERCHANT-ID-PLACEHOLDER' },
    };
    const body = {
      id: 'evt-replay-1',
      // Ver o bloco no topo deste it: PLC e o codigo que ainda exige o corpo.
      code: 'PLC',
      orderId: 'pedido-replay',
      createdAt: '2026-08-06T11:59:30Z',
    };

    const deliveries = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const observation = await observeWebhook(adapter, context, {
        providerEventId: 'evt-replay-1',
        headers: {},
        body,
      });
      assertScenarioInvariants('DUPLICATE_DELIVERY', observation);
      if (observation.kind !== 'WEBHOOK_RECORDS') {
        throw new Error('esperava registros de webhook');
      }
      deliveries.push(observation.records);
    }

    expect(deliveries[0][0]).toMatchObject({
      entityType: 'ORDER',
      externalId: 'pedido-replay',
    });
    expect(deliveries[1]).toEqual(deliveries[0]);
    expect(deliveries[2]).toEqual(deliveries[0]);
    // O nome do cliente ATRAVESSA de proposito (a comanda da cozinha precisa
    // dele); o que nao pode atravessar e a credencial da conexao.
    expect(JSON.stringify(deliveries[0])).not.toContain(IFOOD_CLIENT_SECRET);
    // TRES leituras do detalhe para TRES entregas: o adapter nao guarda
    // memoria de evento nenhum, e nao e ele que impede o duplicado. Quem
    // impede e a escrita unica por `providerEventId` (indice unico +
    // advisory lock em integration-sync.service.ts), que exige Postgres e
    // segue declarada como NAO provada aqui.
    expect(transport.callsTo('/orders/pedido-replay')).toHaveLength(3);
    // O token, esse sim, e reusado: reentrega nao refaz OAuth.
    expect(transport.callsTo('/oauth/token')).toHaveLength(1);
  });

  it('REPLAY_IDEMPOTENCY: o MAPEAMENTO do adapter sem I/O e deterministico — mesmo corpo, mesmos registros canonicos, e o pull replayado nao move o espelho', async () => {
    // Sem estado e sem rede: `FixtureBrPosAdapter.handleWebhook` e mapeamento
    // puro do corpo recebido. O que este it mede e SO isso — que o mapeamento
    // nao introduz nada variavel. A prova de reentrega com estado esta no it
    // do iFood acima; a de escrita unica, no banco.
    const adapter = new FixtureBrPosAdapter();
    const context: AdapterContext = {
      tenantId: 'tenant-harness',
      branchId: 'branch-harness',
      connectionId: 'conn-fixture-harness',
      secretRef: null,
      config: {
        fixtureRecords: goldenJson('fixture-br-pos', 'products-page.json'),
      },
    };
    const body = goldenJson('fixture-br-pos', 'products-duplicate.json');

    const mapped = [];
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const observation = await observeWebhook(adapter, context, {
        providerEventId: 'evt-replay-1',
        headers: {},
        body,
      });
      assertScenarioInvariants('DUPLICATE_DELIVERY', observation);
      if (observation.kind !== 'WEBHOOK_RECORDS') {
        throw new Error('esperava registros de webhook');
      }
      mapped.push(observation.records);
    }
    expect(mapped[1]).toEqual(mapped[0]);
    expect(mapped[2]).toEqual(mapped[0]);

    const page = await observePull(
      adapter,
      context,
      { stream: 'products', cursor: null, limit: 10 },
      { replay: true },
    );
    assertScenarioInvariants('HAPPY_PATH', page);
    if (page.kind !== 'PULL_PAGE') throw new Error('esperava pagina');
    expect(page.replay?.records).toEqual(page.page.records);
    expect(page.replay?.nextCursor).toEqual(page.page.nextCursor);
  });
});

// ---------------------------------------------------------------------------
// CONCURRENCY
//
// Dois drenadores existem de verdade: o scheduler roda por conexao e um deploy
// sobrepoe instancias. O que estas provas alcancam e a REACAO do passo de
// producao as duas escritas condicionais dizerem nao. A atomicidade em si e do
// Postgres (updateMany + indice), e continua declarada como nao provada aqui.
// ---------------------------------------------------------------------------

/** Adapter que deixa o parceiro agir ENQUANTO o comando esta no ar. */
class RacedAdapter extends ScriptedAdapter {
  constructor(
    private readonly duringSend: () => void,
    options: ScriptedAdapterOptions,
  ) {
    super(options);
  }

  sendCommand(
    context: AdapterContext,
    command: {
      type: ProviderCommandType;
      externalId: string;
      idempotencyKey: string;
      payload?: Record<string, unknown>;
    },
  ): Promise<CommandOutcome> {
    this.duringSend();
    return super.sendCommand(context, command);
  }
}

describe('QA-PROVIDER-001 — disputa pela mesma linha do diario', () => {
  it('CONCURRENCY: dois drenadores no MESMO comando — so quem vence o claim envia, o outro sai sem efeito e sem escrita', async () => {
    const fake = new ScriptedAdapter({
      supportedCommands: [ProviderCommandType.ACCEPT_ORDER],
      script: { command: [{ kind: 'SUCCESS', providerRef: 'REF-1' }] },
    });
    const journal = new InMemoryCommandJournal();
    const { key } = acceptOrder(journal);
    const command = journal.row(key);

    const [left, right] = await Promise.all([
      dispatchProviderCommand({
        adapter: fake,
        context: FAKE_CONTEXT,
        command,
        store: journal,
        now: NOW,
      }),
      dispatchProviderCommand({
        adapter: fake,
        context: FAKE_CONTEXT,
        command,
        store: journal,
        now: NOW,
      }),
    ]);

    expect([left.kind, right.kind].sort()).toEqual([
      'DISPATCHED',
      'NOT_CLAIMED',
    ]);
    // UM efeito no parceiro e UM claim: e o que o `claimed.count !== 1` de
    // producao decide.
    expect(fake.callsOf('command')).toHaveLength(1);
    expect(
      journal.writes.filter((write) => write.startsWith('claim:')),
    ).toEqual([`claim:${key}`]);
    expect(journal.row(key).status).toBe(ProviderCommandStatus.SUCCEEDED);
  });

  it('CONCURRENCY: desfecho ja provado pelo parceiro vence o nosso — a escrita condicionada a IN_FLIGHT e recusada e o SUCCEEDED nao e sobrescrito', async () => {
    const journal = new InMemoryCommandJournal();
    const { key } = acceptOrder(journal);
    const command = journal.row(key);

    const adapter = new RacedAdapter(
      () => {
        // O evento CFM do polling chega enquanto o POST esta no ar e fecha a
        // linha com a prova do parceiro.
        const row = journal.row(key);
        row.status = ProviderCommandStatus.SUCCEEDED;
        row.providerRef = 'REF-PROVADO-PELO-PARCEIRO';
        row.respondedAt = NOW;
      },
      {
        provider: 'harness-raced-pos',
        supportedCommands: [ProviderCommandType.ACCEPT_ORDER],
        // O parceiro responde 409 "ja confirmado" ao nosso POST atrasado.
        script: {
          command: [{ kind: 'PERMANENT', error: 'pedido ja confirmado' }],
        },
      },
    );

    const result = await dispatchProviderCommand({
      adapter,
      context: FAKE_CONTEXT,
      command,
      store: journal,
      now: NOW,
    });

    expect(result.kind).toBe('DISPATCHED');
    if (result.kind !== 'DISPATCHED') throw new Error('esperava despacho');
    // O desfecho que TERIAMOS gravado era REJECTED...
    expect(result.transition.status).toBe(ProviderCommandStatus.REJECTED);
    // ...e ele foi recusado pela condicao `status: IN_FLIGHT`.
    expect(result.persisted).toBe(false);
    const row = journal.row(key);
    expect(row.status).toBe(ProviderCommandStatus.SUCCEEDED);
    expect(row.providerRef).toBe('REF-PROVADO-PELO-PARCEIRO');
    expect(row.lastError).toBeNull();
  });
});
