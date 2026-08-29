import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import {
  MetricsService,
  type IntegrationMetricSnapshot,
} from '../observability/metrics.service';
import { ifoodApplicationRef } from './ifood-misuse-metrics';
import { IfoodMisuseMetricsService } from './ifood-misuse-metrics.service';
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
/** Uma conexao iFood como a sonda a le para agrupar por aplicacao. */
type IfoodConnectionRow = {
  id: string;
  config: unknown;
  secretRef: string | null;
};
type ProbeRow =
  | ConnectionRow
  | OldestSyncRow
  | CommandRow
  | UnconfirmedRow
  | IfoodConnectionRow;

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
  ifoodConnections?: IfoodConnectionRow[];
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
      // A sonda de aplicacao le a MESMA tabela da contagem por status; so o
      // filtro de provedor as separa. Sem esta rota o dublê devolveria linhas
      // de status para a pergunta de credencial.
      if (sql.includes("'ifood'")) {
        return Promise.resolve<ProbeRow[]>(rows.ifoodConnections ?? []);
      }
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

/**
 * A sonda com o gravador de uso indevido ligado e um `MetricsService` REAL:
 * o que se afirma abaixo e o TEXTO do /metrics, nao o objeto intermediario.
 * Um dublê de metrica provaria que a sonda chamou um metodo; so o texto prova
 * que a linha existe no painel — que e exatamente o que faltava.
 */
function buildWithIfood(rows: ProbeRows) {
  const prisma = probeRows(rows);
  const metrics = new MetricsService();
  const misuse = new IfoodMisuseMetricsService();
  const service = new IntegrationObservabilityService(
    prisma as unknown as PrismaService,
    configWith({}) as unknown as ConfigService,
    metrics,
    new TenantContextService(),
    misuse,
  );
  return { service, prisma, metrics, misuse };
}

/** `n` chamadas a /merchants/{id}/status, das quais `errors` responderam 500. */
function recordMerchantStatus(
  misuse: IfoodMisuseMetricsService,
  connectionId: string,
  total: number,
  errors: number,
) {
  for (let i = 0; i < total; i += 1) {
    misuse.record({
      connectionId,
      method: 'GET',
      url: 'https://merchant-api.ifood.com.br/merchant/v1.0/merchants/m-1/status',
      status: i < errors ? 500 : 200,
    });
  }
}

/** `n` falhas seguidas de renovacao de token (401), a familia `token`. */
function recordTokenFailures(
  misuse: IfoodMisuseMetricsService,
  connectionId: string,
  total: number,
) {
  for (let i = 0; i < total; i += 1) {
    misuse.record({
      connectionId,
      method: 'POST',
      url: 'https://merchant-api.ifood.com.br/authentication/v1.0/oauth/token',
      status: 401,
    });
  }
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

  /**
   * O BURACO QUE ESTE BLOCO FECHA. O iFood pune a APLICACAO (Client ID) e o
   * bloqueio de nivel III derruba TODOS os merchants integrados por ela. A
   * agregacao por aplicacao ja existia no nucleo, no servico, na rota e no
   * alerta — e nao chegava ao painel: a serie de violacao so tinha rotulo de
   * conexao.
   *
   * O cenario e o caso real de super-aditividade: taxa de erro so vira
   * violacao acima do PISO DE AMOSTRA (20 respostas). Duas conexoes com 15
   * respostas cada ficam abaixo do piso e nao violam nada; a aplicacao, com
   * as 30 somadas, viola. Cada tela verde, o aplicativo em bloqueio.
   */
  const clientIdCompartilhado = 'cid-do-parceiro-compartilhado';
  const refCompartilhado = ifoodApplicationRef(clientIdCompartilhado);
  const conexoesDoMesmoApp: IfoodConnectionRow[] = [
    {
      id: 'conn-A1',
      config: {
        clientId: clientIdCompartilhado,
        clientSecret: 'segredo-que-nunca-pode-sair',
      },
      secretRef: 'sealed:v1:conn-A1',
    },
    {
      id: 'conn-A2',
      config: {
        clientId: clientIdCompartilhado,
        clientSecret: 'segredo-que-nunca-pode-sair',
      },
      secretRef: 'sealed:v1:conn-A2',
    },
  ];

  it('publica a violacao da APLICACAO que nenhuma conexao sozinha acusa', async () => {
    const { service, metrics, misuse } = buildWithIfood({
      ifoodConnections: conexoesDoMesmoApp,
    });
    recordMerchantStatus(misuse, 'conn-A1', 15, 1);
    recordMerchantStatus(misuse, 'conn-A2', 15, 1);

    service.onModuleInit();
    await service.refreshNow();
    await service.onModuleDestroy();

    const text = metrics.renderPrometheus();
    // Cada conexao, sozinha, esta LIMPA: 15 respostas nao chegam ao piso.
    expect(text).toContain(
      'restaurant_os_ifood_misuse_violation{connection="conn-A1",type="ERROR_RATE_ENDPOINT"} 0',
    );
    expect(text).toContain(
      'restaurant_os_ifood_misuse_violation{connection="conn-A2",type="ERROR_RATE_ENDPOINT"} 0',
    );
    // A aplicacao, que e o que o parceiro pune, esta em violacao.
    expect(text).toContain(
      `restaurant_os_ifood_application_misuse_violation{application="${refCompartilhado}",type="ERROR_RATE_ENDPOINT"} 1`,
    );
    // O raio do bloqueio: quantas lojas caem junto.
    expect(text).toContain(
      `restaurant_os_ifood_application_connections{application="${refCompartilhado}"} 2`,
    );
    // A taxa somada — 2 erros em 30 respostas — que so existe nesta unidade.
    expect(text).toContain(
      `restaurant_os_ifood_application_error_rate_pct{application="${refCompartilhado}",family="merchant-status"} 6.67`,
    );
    expect(text).toContain('restaurant_os_ifood_applications_observed 1');
  });

  /**
   * O PAINEL PRECISA VER A FAIXA DE AVISO, NAO SO A INFRACAO.
   *
   * O gravador calcula duas listas — `violations` (ja fora da politica) e
   * `warnings` (a faixa de aviso, criada justamente para o alerta chegar ANTES
   * do bloqueio) — e so a primeira virava serie. O painel enxergava o problema
   * quando ele JA era infracao: chegavamos junto com a punicao.
   *
   * O cenario e o que a faixa existe para pegar: 0,8% de erro em
   * /merchants/{id}/status, acima do aviso (0,7%) e ainda DENTRO do limite da
   * politica (1%) — e o token que parou de renovar, que e um dos quatro
   * alertas exigidos pelo criterio de homologacao do modulo Shipping.
   */
  it('publica a faixa de AVISO por conexao, antes de a infracao existir', async () => {
    const { service, metrics, misuse } = buildWithIfood({
      ifoodConnections: [
        { id: 'conn-D1', config: { clientId: 'cid-D' }, secretRef: null },
      ],
    });
    // 1 erro em 125 respostas = 0,80%: acima do aviso (0,7), abaixo do corte (1).
    recordMerchantStatus(misuse, 'conn-D1', 125, 1);
    // Duas falhas seguidas de token: uma pode ser rede, duas e a renovacao
    // parada — toda chamada seguinte sera 401.
    recordTokenFailures(misuse, 'conn-D1', 2);

    service.onModuleInit();
    await service.refreshNow();
    await service.onModuleDestroy();

    const text = metrics.renderPrometheus();
    // A INFRACAO AINDA NAO EXISTE: e exatamente por isso que o aviso importa.
    expect(text).toContain(
      'restaurant_os_ifood_misuse_violation{connection="conn-D1",type="ERROR_RATE_ENDPOINT"} 0',
    );
    expect(text).toContain(
      'restaurant_os_ifood_api_error_rate_pct{connection="conn-D1",family="merchant-status"} 0.80',
    );
    expect(text).toContain(
      'restaurant_os_ifood_misuse_warning{connection="conn-D1",type="ERROR_RATE_NEAR_LIMIT"} 1',
    );
    expect(text).toContain(
      'restaurant_os_ifood_misuse_warning{connection="conn-D1",type="TOKEN_REFRESH_FAILING"} 1',
    );
    // Todos os tipos saem, inclusive zerados: sem isso a serie apareceria e
    // sumiria, e um `> 0` no Prometheus nao teria o que comparar.
    expect(text).toContain(
      'restaurant_os_ifood_misuse_warning{connection="conn-D1",type="POLLING_FAILURE_STREAK"} 0',
    );
    expect(text).toContain(
      'restaurant_os_ifood_misuse_warning{connection="conn-D1",type="ACK_RATIO_NEAR_LIMIT"} 0',
    );
    expect(text).toContain(
      'restaurant_os_ifood_misuse_warning{connection="conn-D1",type="INACTIVITY_NEAR"} 0',
    );
  });

  /**
   * O AVISO DA APLICACAO QUE NENHUMA CONEXAO SOZINHA ACUSA — e que, ao
   * contrario da violacao, NAO tem nenhuma outra porta de saida: o motor de
   * alertas so levanta alerta de aplicacao quando ha violacao
   * (`alerts-engine.service.ts:1290`), e descarta os avisos do agregado.
   *
   * O caso e real e e o mais caro de todos: o token e POR CLIENT ID. Uma
   * credencial revogada faz o POST /oauth/token falhar em TODAS as conexoes do
   * aplicativo. Cada conexao, sozinha, tem uma unica falha (a tolerancia e 1 e
   * nada dispara); a uniao tem duas seguidas — que e a verdade.
   */
  it('publica o AVISO da aplicacao que o motor de alertas descarta', async () => {
    const { service, metrics, misuse } = buildWithIfood({
      ifoodConnections: conexoesDoMesmoApp,
    });
    recordTokenFailures(misuse, 'conn-A1', 1);
    recordTokenFailures(misuse, 'conn-A2', 1);

    service.onModuleInit();
    await service.refreshNow();
    await service.onModuleDestroy();

    const text = metrics.renderPrometheus();
    expect(text).toContain(
      'restaurant_os_ifood_misuse_warning{connection="conn-A1",type="TOKEN_REFRESH_FAILING"} 0',
    );
    expect(text).toContain(
      'restaurant_os_ifood_misuse_warning{connection="conn-A2",type="TOKEN_REFRESH_FAILING"} 0',
    );
    expect(text).toContain(
      `restaurant_os_ifood_application_misuse_warning{application="${refCompartilhado}",type="TOKEN_REFRESH_FAILING"} 1`,
    );
    expect(text).toContain(
      `restaurant_os_ifood_application_misuse_warning{application="${refCompartilhado}",type="ERROR_RATE_NEAR_LIMIT"} 0`,
    );
  });

  /**
   * METRICA E TEXTO QUE VAI PARA PAINEL E PARA DISCO. O identificador que
   * circula e a impressao digital irreversivel; o clientId e o clientSecret
   * passam pela sonda (ela precisa agrupar) e nao podem sair dela.
   */
  it('nao deixa credencial nenhuma chegar ao texto do Prometheus', async () => {
    const { service, metrics, misuse } = buildWithIfood({
      ifoodConnections: conexoesDoMesmoApp,
    });
    recordMerchantStatus(misuse, 'conn-A1', 15, 1);
    recordMerchantStatus(misuse, 'conn-A2', 15, 1);

    service.onModuleInit();
    await service.refreshNow();
    await service.onModuleDestroy();

    const text = metrics.renderPrometheus();
    // A assercao so vale se a serie EXISTE: sem esta linha, um render vazio
    // passaria por "nao vazou". Vale para as DUAS familias de veredito — o
    // rotulo `application` da serie de aviso e o mesmo texto que vai para o
    // disco do Prometheus.
    expect(text).toMatch(
      /restaurant_os_ifood_application_misuse_violation\{application="app-[0-9a-f]{24}"/,
    );
    expect(text).toMatch(
      /restaurant_os_ifood_application_misuse_warning\{application="app-[0-9a-f]{24}"/,
    );
    expect(text).not.toContain(clientIdCompartilhado);
    expect(text).not.toContain('segredo-que-nunca-pode-sair');
    expect(text).not.toContain('clientSecret');
    expect(text).not.toContain('sealed:v1:');
  });

  /**
   * TETO DE CARDINALIDADE POR DESENHO. Aplicacao com uma conexao so teria o
   * agregado igual ao retrato da conexao: a mesma regra da rota e do alerta.
   * A instalacao sem credencial compartilhada — a esmagadora maioria — nao
   * ganha serie nenhuma.
   */
  it('nao cria serie de aplicacao quando ninguem compartilha credencial', async () => {
    const { service, metrics, misuse } = buildWithIfood({
      ifoodConnections: [
        { id: 'conn-B1', config: { clientId: 'cid-B' }, secretRef: null },
        { id: 'conn-C1', config: { clientId: 'cid-C' }, secretRef: null },
      ],
    });
    recordMerchantStatus(misuse, 'conn-B1', 30, 3);

    service.onModuleInit();
    await service.refreshNow();
    await service.onModuleDestroy();

    const text = metrics.renderPrometheus();
    // A conexao sozinha continua sendo medida e acusada.
    expect(text).toContain(
      'restaurant_os_ifood_misuse_violation{connection="conn-B1",type="ERROR_RATE_ENDPOINT"} 1',
    );
    expect(text).not.toContain('restaurant_os_ifood_application_connections{');
    expect(text).toContain('restaurant_os_ifood_applications_observed 0');
  });

  /**
   * Sonda de aplicacao que nao consegue ler o banco nao pode apagar a serie
   * por conexao: sao duas fontes e dois diagnosticos.
   */
  it('mantem a serie por conexao quando a leitura das aplicacoes falha', async () => {
    const { service, prisma, metrics, misuse } = buildWithIfood({
      ifoodConnections: conexoesDoMesmoApp,
    });
    recordMerchantStatus(misuse, 'conn-A1', 30, 3);
    prisma.$queryRaw.mockRejectedValue(new Error('banco fora'));

    service.onModuleInit();
    await service.refreshNow();
    await service.onModuleDestroy();

    const text = metrics.renderPrometheus();
    expect(text).toContain(
      'restaurant_os_ifood_misuse_violation{connection="conn-A1",type="ERROR_RATE_ENDPOINT"} 1',
    );
    expect(text).not.toContain('restaurant_os_ifood_application_connections{');
  });
});
