import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../database/prisma.service';
import type {
  IntegrationMetricSnapshot,
  MetricsService,
} from '../observability/metrics.service';
import { IntegrationObservabilityService } from './integration-observability.service';

/**
 * Os dublês sao TIPADOS de proposito. Um `as unknown as PrismaService` em cima
 * de objeto literal apaga o formato do lado do teste: `mock.calls[0][0]` vira
 * `any` e a assercao passa a aceitar qualquer coisa — inclusive campo que a
 * sonda deixou de publicar. Com os tipos abaixo, mudar a forma do snapshot ou
 * das linhas do `$queryRaw` quebra a COMPILACAO do teste, que e exatamente o
 * aviso que se quer ter.
 */
type ConnectionRow = { status: string; total: bigint };
type OldestSyncRow = { ageSeconds: number | null };
type CommandRow = {
  type: string;
  total: bigint;
  oldestDueAgeSeconds: number | null;
};
type UnconfirmedRow = { type: string; total: bigint };
type ProbeRow = ConnectionRow | OldestSyncRow | CommandRow | UnconfirmedRow;

/** So o que o dublê le de `Prisma.sql` para descobrir QUAL sonda foi chamada. */
type RawQuery = { strings?: readonly string[] };

type PrismaDouble = {
  queries: string[];
  $queryRaw: jest.Mock<Promise<ProbeRow[]>, [RawQuery]>;
};

type MetricsDouble = {
  observeIntegrations: jest.Mock<void, [IntegrationMetricSnapshot]>;
};

type ProbeRows = {
  connections?: ConnectionRow[];
  oldestSync?: OldestSyncRow[];
  commands?: CommandRow[];
  unconfirmed?: UnconfirmedRow[];
};

function probeRows(rows: ProbeRows): PrismaDouble {
  const queries: string[] = [];
  return {
    queries,
    $queryRaw: jest.fn((query: RawQuery) => {
      const sql = Array.isArray(query.strings)
        ? query.strings.join('')
        : JSON.stringify(query);
      queries.push(sql);
      // Duas sondas leem o MESMO diario e so o status as separa. Roteando por
      // "ProviderCommandJournal" sozinho, o dublê devolveria as linhas de
      // PENDING tambem para a pergunta de FAILED — e a serie de comandos sem
      // confirmacao passaria no teste copiando numero da serie vizinha.
      if (sql.includes('"ProviderCommandJournal"')) {
        return Promise.resolve<ProbeRow[]>(
          sql.includes("'FAILED'")
            ? (rows.unconfirmed ?? [])
            : (rows.commands ?? []),
        );
      }
      if (sql.includes('lastSuccessfulSyncAt')) {
        return Promise.resolve<ProbeRow[]>(
          rows.oldestSync ?? [{ ageSeconds: null }],
        );
      }
      return Promise.resolve<ProbeRow[]>(rows.connections ?? []);
    }),
  };
}

function configWith(values: Record<string, string>) {
  return {
    get: (key: string, fallback?: unknown) => values[key] ?? fallback,
  };
}

function build(rows: ProbeRows, values: Record<string, string> = {}) {
  const prisma = probeRows(rows);
  const metrics: MetricsDouble = {
    observeIntegrations: jest.fn<void, [IntegrationMetricSnapshot]>(),
  };
  const service = new IntegrationObservabilityService(
    prisma as unknown as PrismaService,
    configWith(values) as unknown as ConfigService,
    metrics as unknown as MetricsService,
  );
  return { service, prisma, metrics };
}

function snapshotAt(
  metrics: MetricsDouble,
  index: number,
): IntegrationMetricSnapshot {
  const call = metrics.observeIntegrations.mock.calls.at(index);
  if (!call) throw new Error(`sonda nao publicou metrica na posicao ${index}`);
  return call[0];
}

describe('IntegrationObservabilityService', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  /**
   * O job de sincronizacao roda no worker da lane Outbound e o /metrics e
   * servido pela API. Sonda ligada nos dois lados nao so gastaria banco em
   * dobro como publicaria numero num processo que ninguem raspa.
   */
  it('nao roda no worker', async () => {
    const { service, prisma, metrics } = build(
      {},
      { BACKGROUND_JOBS_ROLE: 'worker' },
    );

    service.onModuleInit();
    await service.refreshNow();
    await service.onModuleDestroy();

    expect(prisma.$queryRaw).not.toHaveBeenCalled();
    expect(metrics.observeIntegrations).not.toHaveBeenCalled();
  });

  it('publica as series zeradas antes da primeira sondagem', async () => {
    const { service, metrics } = build({});

    service.onModuleInit();
    const first = snapshotAt(metrics, 0);
    await service.onModuleDestroy();

    // Instalacao sem canal nenhum precisa emitir serie mesmo assim: e o que
    // permite ao alerta separar "nada a reportar" de "a metrica sumiu".
    expect(first).toMatchObject({
      observedAtMs: null,
      probeReady: false,
    });
    expect(first.connections).toMatchObject({ ACTIVE: 0, DEGRADED: 0 });
    expect(first.oldestDueCommandAgeSeconds.ACCEPT_ORDER).toBeNull();
  });

  it('traduz as tres sondas em um snapshot fresco', async () => {
    const { service, metrics } = build({
      connections: [
        { status: 'ACTIVE', total: 2n },
        { status: 'DEGRADED', total: 1n },
      ],
      oldestSync: [{ ageSeconds: 92.4 }],
      commands: [
        { type: 'ACCEPT_ORDER', total: 3n, oldestDueAgeSeconds: 310.2 },
        // Comando existente porem SEM nada devido (tudo em backoff): a
        // contagem sobe, a idade continua nula. Sao perguntas diferentes.
        { type: 'ANSWER_REVIEW', total: 1n, oldestDueAgeSeconds: null },
      ],
    });

    service.onModuleInit();
    await service.refreshNow();
    await service.onModuleDestroy();

    const snapshot = snapshotAt(metrics, -1);
    expect(snapshot).toMatchObject({
      probeReady: true,
      oldestSuccessfulSyncAgeSeconds: 92.4,
    });
    expect(snapshot.connections).toMatchObject({ ACTIVE: 2, DEGRADED: 1 });
    expect(snapshot.pendingCommands.ACCEPT_ORDER).toBe(3);
    expect(snapshot.oldestDueCommandAgeSeconds.ACCEPT_ORDER).toBe(310.2);
    expect(snapshot.oldestDueCommandAgeSeconds.ANSWER_REVIEW).toBeNull();
    expect(snapshot.oldestDueCommandAgeSeconds.DISPATCH_ORDER).toBeNull();
  });

  /**
   * A CONTRAPARTIDA DE O DIARIO TER PARADO DE REENVIAR NA DUVIDA.
   *
   * Comando de efeito desconhecido agora para em `FAILED` em vez de disparar
   * de novo. Isso so e uma correcao — e nao uma troca de um problema por
   * outro — se o comando parado for VISIVEL: sem esta serie, a duplicata
   * barulhenta viraria um pedido parado em silencio.
   */
  it('publica os comandos parados sem confirmacao, separados dos que aguardam envio', async () => {
    const { service, metrics } = build({
      commands: [
        { type: 'ACCEPT_ORDER', total: 3n, oldestDueAgeSeconds: 310.2 },
      ],
      unconfirmed: [{ type: 'DISPATCH_ORDER', total: 2n }],
    });

    service.onModuleInit();
    await service.refreshNow();
    await service.onModuleDestroy();

    const snapshot = snapshotAt(metrics, -1);
    expect(snapshot.unconfirmedCommands.DISPATCH_ORDER).toBe(2);
    // As duas perguntas nao se contaminam: o que espera envio nao conta como
    // sem confirmacao, e vice-versa.
    expect(snapshot.unconfirmedCommands.ACCEPT_ORDER).toBe(0);
    expect(snapshot.pendingCommands.ACCEPT_ORDER).toBe(3);
    expect(snapshot.pendingCommands.DISPATCH_ORDER).toBe(0);
  });

  it('sonda que falha DIZ que falhou em vez de congelar o ultimo numero bom', async () => {
    const { service, prisma, metrics } = build({
      connections: [{ status: 'ACTIVE', total: 1n }],
      oldestSync: [{ ageSeconds: 10 }],
    });

    service.onModuleInit();
    await service.refreshNow();
    prisma.$queryRaw.mockRejectedValue(new Error('banco fora'));
    await service.refreshNow();
    await service.onModuleDestroy();

    const snapshot = snapshotAt(metrics, -1);
    expect(snapshot.probeReady).toBe(false);
    // O ultimo estado conhecido continua exposto; o que muda e a confianca.
    expect(snapshot.connections.ACTIVE).toBe(1);
  });
});
