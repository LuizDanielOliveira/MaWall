import { ProviderCommandStatus } from '@prisma/client';
import {
  CanonicalContractError,
  parseCanonicalRecord,
  type CanonicalPage,
  type CanonicalRecord,
} from '../../src/integrations/contracts/canonical-contract';
import {
  IntegrationAdapterError,
  type AdapterContext,
  type AdapterWebhookRequest,
  type IntegrationAdapter,
  type PullRequest,
} from '../../src/integrations/contracts/integration-adapter';
import {
  nextCommandState,
  type CommandOutcome,
} from '../../src/integrations/provider-command-journal';

/**
 * Suite generica de contrato e falha de provider.
 *
 * A matriz de aceite e UNICA para todo adapter: duplicate, reorder, timeout,
 * 401, 429, 5xx, poison payload e schema drift, mais o caminho feliz. Cada
 * adapter descreve COMO produzir cada cenario (via `ScriptedTransport`,
 * config de fixture, corpo de webhook...) e a suite aplica os INVARIANTES —
 * o que qualquer adapter deve garantir, independente do provedor.
 *
 * Regra dura da matriz: silencio nao e verde. Todo cenario precisa de um caso
 * executavel OU de uma justificativa explicita de nao-aplicabilidade. A
 * justificativa vira uma assercao executada: continua visivel no relatorio,
 * mas nao deixa `todo` pendente em um candidato REL-00. O meta-teste da suite
 * falha se um cenario for simplesmente omitido.
 */
export const PROVIDER_FAULT_SCENARIOS = [
  'HAPPY_PATH',
  'DUPLICATE_DELIVERY',
  'REORDERED_DELIVERY',
  'TIMEOUT',
  'HTTP_401',
  'HTTP_429',
  'HTTP_5XX',
  'POISON_PAYLOAD',
  'SCHEMA_DRIFT',
] as const;

export type ProviderFaultScenario = (typeof PROVIDER_FAULT_SCENARIOS)[number];

/**
 * O que um caso observou ao executar o cenario contra o adapter.
 *
 * A suite nao chama o adapter diretamente — o caso chama (via `observePull`/
 * `observeWebhook`/`observeCommand`) e devolve a observacao normalizada. E
 * sobre ela que os invariantes sao aplicados.
 */
export type ScenarioObservation =
  | { kind: 'PULL_PAGE'; page: CanonicalPage; replay?: CanonicalPage }
  | { kind: 'PULL_ERROR'; error: unknown }
  | { kind: 'WEBHOOK_RECORDS'; records: CanonicalRecord[] }
  | { kind: 'WEBHOOK_ERROR'; error: unknown }
  | { kind: 'COMMAND_OUTCOME'; outcome: CommandOutcome };

export interface ProviderContractCase {
  name: string;
  run(): Promise<ScenarioObservation>;
  /**
   * Asserts especificos do provedor, POR CIMA dos invariantes genericos —
   * ex.: "o iFood colapsa eventos duplicados num unico registro".
   */
  expect?(observation: ScenarioObservation): void | Promise<void>;
}

export interface ProviderContractDriver {
  provider: string;
  cases: Partial<
    Record<ProviderFaultScenario, readonly ProviderContractCase[]>
  >;
  /**
   * Justificativa por cenario sem caso executavel. Obrigatoria quando o
   * cenario nao se aplica (ex.: adapter de fixture nao tem transporte HTTP).
   * Vira uma assercao de aplicabilidade executada e visivel no relatorio.
   */
  notApplicable?: Partial<Record<ProviderFaultScenario, string>>;
}

// ---------------------------------------------------------------------------
// Observadores: executam o adapter e normalizam o resultado.
// ---------------------------------------------------------------------------

/**
 * Executa `pull` capturando erro como observacao. Com `replay: true` puxa DUAS
 * vezes com a mesma requisicao — e o que permite a suite provar leitura
 * deterministica (entrega duplicada do provedor nao pode mudar o espelho).
 */
export async function observePull(
  adapter: IntegrationAdapter,
  context: AdapterContext,
  request: PullRequest,
  options?: { replay?: boolean },
): Promise<ScenarioObservation> {
  let page: CanonicalPage;
  try {
    page = await adapter.pull(context, request);
  } catch (error) {
    return { kind: 'PULL_ERROR', error };
  }
  if (!options?.replay) return { kind: 'PULL_PAGE', page };
  // Replay que falha deve estourar o teste com o erro original: um primeiro
  // pull ok seguido de crash no replay e exatamente o bug que se quer ver.
  const replay = await adapter.pull(context, request);
  return { kind: 'PULL_PAGE', page, replay };
}

export async function observeWebhook(
  adapter: IntegrationAdapter,
  context: AdapterContext,
  request: AdapterWebhookRequest,
): Promise<ScenarioObservation> {
  if (!adapter.handleWebhook) {
    throw new Error(
      `observeWebhook: o adapter ${adapter.provider} nao implementa handleWebhook.`,
    );
  }
  try {
    const result = await adapter.handleWebhook(context, request);
    const records = Array.isArray(result) ? result : result.records;
    return { kind: 'WEBHOOK_RECORDS', records };
  } catch (error) {
    return { kind: 'WEBHOOK_ERROR', error };
  }
}

export async function observeCommand(
  adapter: IntegrationAdapter,
  context: AdapterContext,
  command: Parameters<NonNullable<IntegrationAdapter['sendCommand']>>[1],
): Promise<ScenarioObservation> {
  if (!adapter.sendCommand) {
    throw new Error(
      `observeCommand: o adapter ${adapter.provider} nao implementa sendCommand.`,
    );
  }
  // Contrato de sendCommand: NUNCA lanca — devolve CommandOutcome. Um throw
  // aqui deve derrubar o teste cru, porque e violacao do proprio contrato.
  const outcome = await adapter.sendCommand(context, command);
  return { kind: 'COMMAND_OUTCOME', outcome };
}

// ---------------------------------------------------------------------------
// Invariantes genericos por cenario.
// ---------------------------------------------------------------------------

/**
 * Erro CONTROLADO: o vocabulario que o resto do sistema sabe classificar.
 * Um TypeError vazando de dentro do mapeamento e exatamente o bug que os
 * cenarios de poison/drift existem para pegar.
 */
export function isControlledError(error: unknown): boolean {
  return (
    error instanceof IntegrationAdapterError ||
    error instanceof CanonicalContractError
  );
}

function scenarioFailure(
  scenario: ProviderFaultScenario,
  message: string,
): Error {
  return new Error(`[${scenario}] ${message}`);
}

function assertRecordsParse(
  scenario: ProviderFaultScenario,
  records: CanonicalRecord[],
): void {
  for (const record of records) {
    // parseCanonicalRecord lanca CanonicalContractError com o campo invalido —
    // deixamos o erro subir com contexto do cenario.
    let parsed: CanonicalRecord;
    try {
      parsed = parseCanonicalRecord(record);
    } catch (error) {
      throw scenarioFailure(
        scenario,
        `registro ${record.entityType}:${record.externalId} nao passa no contrato canonico: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    expect(parsed.entityType).toBe(record.entityType);
    expect(parsed.externalId).toBe(record.externalId);
  }
}

function assertPageShape(
  scenario: ProviderFaultScenario,
  page: CanonicalPage,
): void {
  assertRecordsParse(scenario, page.records);
  if (page.nextCursor !== null && typeof page.nextCursor !== 'string') {
    throw scenarioFailure(scenario, 'nextCursor deve ser string ou null.');
  }
  if (page.watermark !== undefined && page.watermark !== null) {
    if (Number.isNaN(Date.parse(page.watermark))) {
      throw scenarioFailure(scenario, 'watermark presente mas nao e ISO.');
    }
  }
}

/**
 * Replay deterministico: mesmos registros e mesmo cursor. O watermark fica de
 * fora DE PROPOSITO — ele carrega o instante da leitura e muda entre pulls
 * sem que isso seja uma violacao.
 */
function assertDeterministicReplay(
  scenario: ProviderFaultScenario,
  page: CanonicalPage,
  replay: CanonicalPage | undefined,
): void {
  if (!replay) {
    throw scenarioFailure(
      scenario,
      'este cenario exige replay: use observePull(..., { replay: true }).',
    );
  }
  expect(replay.records).toEqual(page.records);
  expect(replay.nextCursor).toEqual(page.nextCursor);
}

function recordKey(record: CanonicalRecord): string {
  return `${record.entityType}:${record.externalId}`;
}

function occurrencesByKey(
  records: CanonicalRecord[],
): Map<string, CanonicalRecord[]> {
  const map = new Map<string, CanonicalRecord[]>();
  for (const record of records) {
    const key = recordKey(record);
    const bucket = map.get(key) ?? [];
    bucket.push(record);
    map.set(key, bucket);
  }
  return map;
}

/**
 * Chave repetida so e aceitavel se o consumidor conseguir decidir quem vence:
 * toda ocorrencia precisa de sourceUpdatedAt. Sem o carimbo, "last-wins" a
 * jusante vira sorteio.
 */
function assertRepeatedKeysCarryTimestamps(
  scenario: ProviderFaultScenario,
  records: CanonicalRecord[],
): void {
  for (const [key, occurrences] of occurrencesByKey(records)) {
    if (occurrences.length < 2) continue;
    for (const occurrence of occurrences) {
      if (!occurrence.sourceUpdatedAt) {
        throw scenarioFailure(
          scenario,
          `chave ${key} repetida sem sourceUpdatedAt: o consumidor nao tem como deduplicar.`,
        );
      }
    }
  }
}

/**
 * Em entrega DUPLICADA a pagina nao pode reordenar o estado: ocorrencias da
 * mesma chave precisam vir com sourceUpdatedAt nao-decrescente, senao um
 * last-wins a jusante regride o estado.
 */
function assertRepeatedKeysNonDecreasing(
  scenario: ProviderFaultScenario,
  records: CanonicalRecord[],
): void {
  assertRepeatedKeysCarryTimestamps(scenario, records);
  for (const [key, occurrences] of occurrencesByKey(records)) {
    for (let index = 1; index < occurrences.length; index += 1) {
      const previous = Date.parse(occurrences[index - 1].sourceUpdatedAt!);
      const current = Date.parse(occurrences[index].sourceUpdatedAt!);
      if (current < previous) {
        throw scenarioFailure(
          scenario,
          `chave ${key} entregue duplicada com o estado mais novo ANTES do antigo: last-wins regrediria o espelho.`,
        );
      }
    }
  }
}

function assertControlled(
  scenario: ProviderFaultScenario,
  error: unknown,
  detail: string,
): void {
  if (!isControlledError(error)) {
    throw scenarioFailure(
      scenario,
      `${detail} Erro visto: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`,
    );
  }
}

function assertOutcomeKind(
  scenario: ProviderFaultScenario,
  outcome: CommandOutcome,
  expected: CommandOutcome['kind'],
  why: string,
): void {
  if (outcome.kind !== expected) {
    throw scenarioFailure(
      scenario,
      `outcome de comando deveria ser ${expected} (${why}); veio ${outcome.kind}.`,
    );
  }
}

/**
 * Prova de compatibilidade com o diario de comandos: um UNKNOWN que esgota as
 * tentativas TEM de exigir reconciliacao. E o elo entre a taxonomia do harness
 * e a semantica de provider-command-journal.ts.
 */
function assertUnknownDrivesReconciliation(
  scenario: ProviderFaultScenario,
  outcome: CommandOutcome,
): void {
  assertOutcomeKind(
    scenario,
    outcome,
    'UNKNOWN',
    'timeout pos-envio tem efeito desconhecido no provedor',
  );
  const transition = nextCommandState(
    {
      status: ProviderCommandStatus.PENDING,
      attempts: 0,
      maxAttempts: 1,
      // O cenario generico nao conhece o TIPO do comando observado, e o campo
      // e obrigatorio de proposito no diario (e ele que decide se um efeito
      // desconhecido pode ser reenviado). Um tipo nao classificado exercita o
      // lado fail-closed, que e o piso exigido aqui: duvida pede conferencia.
      // Ate 23/08/2026 o campo simplesmente faltava — no runtime chegava
      // `undefined` e a matriz acertava por acidente.
      type: 'HARNESS_UNCLASSIFIED_COMMAND',
    },
    outcome,
    new Date('2026-08-06T12:00:00.000Z'),
  );
  expect(transition.status).toBe(ProviderCommandStatus.FAILED);
  expect(transition.requiresReconciliation).toBe(true);
}

function unexpectedObservation(
  scenario: ProviderFaultScenario,
  observation: ScenarioObservation,
  hint: string,
): Error {
  return scenarioFailure(
    scenario,
    `observacao ${observation.kind} nao e aceitavel aqui: ${hint}`,
  );
}

/**
 * Invariantes genericos da matriz — o minimo que QUALQUER adapter deve
 * garantir em cada cenario. Exportado para o proprio harness se testar
 * (provando que a matriz reprova comportamento errado, nao so aprova o certo).
 */
export function assertScenarioInvariants(
  scenario: ProviderFaultScenario,
  observation: ScenarioObservation,
): void {
  switch (scenario) {
    case 'HAPPY_PATH': {
      if (observation.kind === 'PULL_PAGE') {
        assertPageShape(scenario, observation.page);
        assertDeterministicReplay(
          scenario,
          observation.page,
          observation.replay,
        );
        return;
      }
      if (observation.kind === 'WEBHOOK_RECORDS') {
        assertRecordsParse(scenario, observation.records);
        return;
      }
      if (observation.kind === 'COMMAND_OUTCOME') {
        assertOutcomeKind(
          scenario,
          observation.outcome,
          'SUCCESS',
          'caminho feliz',
        );
        return;
      }
      throw unexpectedObservation(
        scenario,
        observation,
        'o caminho feliz nao pode terminar em erro.',
      );
    }
    case 'DUPLICATE_DELIVERY': {
      if (observation.kind === 'PULL_PAGE') {
        assertPageShape(scenario, observation.page);
        assertRepeatedKeysNonDecreasing(scenario, observation.page.records);
        assertDeterministicReplay(
          scenario,
          observation.page,
          observation.replay,
        );
        return;
      }
      if (observation.kind === 'WEBHOOK_RECORDS') {
        assertRecordsParse(scenario, observation.records);
        assertRepeatedKeysNonDecreasing(scenario, observation.records);
        return;
      }
      if (observation.kind === 'COMMAND_OUTCOME') {
        assertOutcomeKind(
          scenario,
          observation.outcome,
          'SUCCESS',
          'comando reentregue com a mesma chave deve ser absorvido pelo dedupe do provedor',
        );
        return;
      }
      if (
        observation.kind === 'PULL_ERROR' ||
        observation.kind === 'WEBHOOK_ERROR'
      ) {
        // Recusar a entrega duplicada com erro CONTROLADO e postura valida
        // (fail-closed); estourar com TypeError nao e.
        assertControlled(
          scenario,
          observation.error,
          'entrega duplicada pode ser recusada, mas com erro do vocabulario do contrato.',
        );
        return;
      }
      throw unexpectedObservation(
        scenario,
        observation,
        'cenario de duplicidade.',
      );
    }
    case 'REORDERED_DELIVERY': {
      if (observation.kind === 'PULL_PAGE') {
        assertPageShape(scenario, observation.page);
        assertRepeatedKeysCarryTimestamps(scenario, observation.page.records);
        assertDeterministicReplay(
          scenario,
          observation.page,
          observation.replay,
        );
        return;
      }
      if (observation.kind === 'WEBHOOK_RECORDS') {
        assertRecordsParse(scenario, observation.records);
        assertRepeatedKeysCarryTimestamps(scenario, observation.records);
        return;
      }
      if (
        observation.kind === 'PULL_ERROR' ||
        observation.kind === 'WEBHOOK_ERROR'
      ) {
        assertControlled(
          scenario,
          observation.error,
          'entrega fora de ordem pode ser recusada, mas com erro controlado.',
        );
        return;
      }
      throw unexpectedObservation(
        scenario,
        observation,
        'cenario de reordenacao.',
      );
    }
    case 'TIMEOUT': {
      if (observation.kind === 'PULL_ERROR') {
        // Qualquer throw serve (o runner de sync trata pull falho como ciclo
        // falho), MAS se o adapter classificou, a classificacao tem de ser
        // retryable: timeout nao prova recusa.
        if (
          observation.error instanceof IntegrationAdapterError &&
          !observation.error.retryable
        ) {
          throw scenarioFailure(
            scenario,
            'timeout classificado como nao-retryable congelaria o polling sem motivo.',
          );
        }
        return;
      }
      if (observation.kind === 'WEBHOOK_ERROR') return;
      if (observation.kind === 'COMMAND_OUTCOME') {
        assertUnknownDrivesReconciliation(scenario, observation.outcome);
        return;
      }
      throw unexpectedObservation(
        scenario,
        observation,
        'timeout nao pode fabricar pagina nem registros.',
      );
    }
    case 'HTTP_401': {
      if (observation.kind === 'PULL_ERROR') {
        assertControlled(
          scenario,
          observation.error,
          '401 precisa virar erro classificado — credencial morta nao pode parecer crash aleatorio.',
        );
        if (
          observation.error instanceof IntegrationAdapterError &&
          observation.error.retryable
        ) {
          throw scenarioFailure(
            scenario,
            '401 retryable colocaria o poller em loop contra credencial morta.',
          );
        }
        return;
      }
      if (observation.kind === 'WEBHOOK_ERROR') {
        assertControlled(scenario, observation.error, '401 no webhook.');
        return;
      }
      if (observation.kind === 'COMMAND_OUTCOME') {
        assertOutcomeKind(
          scenario,
          observation.outcome,
          'PERMANENT',
          'o provedor respondeu recusando: repetir devolve a mesma recusa',
        );
        return;
      }
      throw unexpectedObservation(
        scenario,
        observation,
        '401 silencioso congelaria o espelho sem nenhum sinal.',
      );
    }
    case 'HTTP_429': {
      if (observation.kind === 'PULL_PAGE') {
        // Backpressure absorvido como pagina VAZIA e aceitavel (o proximo
        // ciclo tenta de novo); pagina com registros fabricados nao e.
        if (observation.page.records.length > 0) {
          throw scenarioFailure(
            scenario,
            '429 nao pode produzir registros: de onde eles teriam vindo?',
          );
        }
        return;
      }
      if (observation.kind === 'PULL_ERROR') {
        assertControlled(scenario, observation.error, '429 no pull.');
        if (
          observation.error instanceof IntegrationAdapterError &&
          !observation.error.retryable
        ) {
          throw scenarioFailure(
            scenario,
            '429 e pressao temporaria: classificar como nao-retryable mata o polling.',
          );
        }
        return;
      }
      if (observation.kind === 'COMMAND_OUTCOME') {
        assertOutcomeKind(
          scenario,
          observation.outcome,
          'TRANSIENT',
          'rate limit e indisponibilidade: o provedor nao processou',
        );
        return;
      }
      throw unexpectedObservation(
        scenario,
        observation,
        'cenario de rate limit.',
      );
    }
    case 'HTTP_5XX': {
      if (observation.kind === 'PULL_ERROR') {
        assertControlled(
          scenario,
          observation.error,
          '5xx e uma RESPOSTA do provedor: o adapter viu o status e deve classificar.',
        );
        if (
          observation.error instanceof IntegrationAdapterError &&
          !observation.error.retryable
        ) {
          throw scenarioFailure(
            scenario,
            '5xx e indisponibilidade temporaria: nao-retryable congelaria a integracao.',
          );
        }
        return;
      }
      if (observation.kind === 'WEBHOOK_ERROR') {
        assertControlled(scenario, observation.error, '5xx no webhook.');
        return;
      }
      if (observation.kind === 'COMMAND_OUTCOME') {
        assertOutcomeKind(
          scenario,
          observation.outcome,
          'TRANSIENT',
          '5xx significa que o provedor nao processou',
        );
        return;
      }
      throw unexpectedObservation(
        scenario,
        observation,
        '5xx nao pode virar pagina — esconderia a queda do provedor do runner.',
      );
    }
    case 'POISON_PAYLOAD':
    case 'SCHEMA_DRIFT': {
      if (observation.kind === 'PULL_PAGE') {
        // Pular o registro envenenado e valido — desde que NADA ilegivel tenha
        // virado registro canonico.
        assertPageShape(scenario, observation.page);
        if (observation.replay) {
          assertDeterministicReplay(
            scenario,
            observation.page,
            observation.replay,
          );
        }
        return;
      }
      if (observation.kind === 'WEBHOOK_RECORDS') {
        assertRecordsParse(scenario, observation.records);
        return;
      }
      if (
        observation.kind === 'PULL_ERROR' ||
        observation.kind === 'WEBHOOK_ERROR'
      ) {
        assertControlled(
          scenario,
          observation.error,
          'payload ilegivel deve falhar FECHADO com erro do contrato — TypeError vazando e o bug que este cenario caca.',
        );
        return;
      }
      if (observation.kind === 'COMMAND_OUTCOME') {
        // 2xx com corpo ilegivel: o efeito PODE ter acontecido.
        assertUnknownDrivesReconciliation(scenario, observation.outcome);
        return;
      }
      throw unexpectedObservation(scenario, observation, 'payload invalido.');
    }
  }
}

// ---------------------------------------------------------------------------
// Geracao da suite.
// ---------------------------------------------------------------------------

/**
 * Gera o bloco `describe` da matriz para um adapter.
 *
 * Uso (ver fixture-br-pos.contract.spec.ts para o exemplo minimo e
 * ifood.contract.spec.ts para a matriz completa com transporte):
 *
 *   describeProviderContract({
 *     provider: 'meu-provider',
 *     cases: {
 *       HAPPY_PATH: [{
 *         name: 'pagina de produtos',
 *         run: () => observePull(adapter, context, request, { replay: true }),
 *       }],
 *       ...
 *     },
 *     notApplicable: {
 *       TIMEOUT: 'motivo explicito...',
 *     },
 *   });
 */
export function describeProviderContract(driver: ProviderContractDriver): void {
  describe(`contrato de provider — ${driver.provider}`, () => {
    it('matriz completa: todo cenario tem caso executavel ou justificativa', () => {
      for (const scenario of PROVIDER_FAULT_SCENARIOS) {
        const caseCount = driver.cases[scenario]?.length ?? 0;
        const reason = driver.notApplicable?.[scenario]?.trim() ?? '';
        if (caseCount > 0 && reason) {
          throw new Error(
            `${scenario}: tem caso executavel E justificativa de N/A — escolha um.`,
          );
        }
        if (caseCount === 0 && !reason) {
          throw new Error(
            `${scenario}: sem caso executavel e sem justificativa. Silencio nao e verde.`,
          );
        }
        if (caseCount === 0 && reason.length < 24) {
          throw new Error(
            `${scenario}: justificativa de nao-aplicabilidade curta demais para ser auditavel.`,
          );
        }
      }
    });

    for (const scenario of PROVIDER_FAULT_SCENARIOS) {
      const cases = driver.cases[scenario] ?? [];
      if (cases.length === 0) {
        const reason = driver.notApplicable?.[scenario];
        if (reason) {
          it(`${scenario} — nao aplicavel: ${reason}`, () => {
            expect(reason.trim().length).toBeGreaterThanOrEqual(24);
          });
        }
        continue;
      }
      describe(scenario, () => {
        for (const contractCase of cases) {
          it(contractCase.name, async () => {
            const observation = await contractCase.run();
            assertScenarioInvariants(scenario, observation);
            await contractCase.expect?.(observation);
          });
        }
      });
    }
  });
}
