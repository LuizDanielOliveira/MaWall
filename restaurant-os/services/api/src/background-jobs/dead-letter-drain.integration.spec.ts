import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DeadLetterDiscardCategory } from './background-jobs.types';
import {
  consolidateDrainJournal,
  createDrainCampaignConfig,
  DeadLetterDrainRunner,
  DrainFencedError,
  DrainJournalMismatchError,
  drainConfigFromJournal,
  drainScopeHash,
  type DrainCampaignConfig,
  type DrainJournalCampaignEntry,
  type DrainJournalDecisionEntry,
  type DrainJournalEntry,
  type DrainJournalWindowEntry,
  type DrainPolicy,
  type DrainScope,
} from './dead-letter-drain.runner';
import { FileDrainJournal } from './dead-letter-drain.journal';
import {
  createFakeDeadLetterWorld,
  type FakeDeadLetterWorld,
  type FakeEnvelopeSeed,
} from './testing/dead-letter-fake-harness';

/**
 * Exercicio COMPLETO do ferramental de drenagem contra DLQ FAKE (criterio 5
 * do §4.6): casos mistos, dry-run por padrao, checkpoint/resume com morte no
 * meio, fencing com duas execucoes e conferencia de journal e contagens. A
 * janela contra a DLQ REAL e do dono; a ferramenta se prova aqui.
 */

const NOW = new Date('2026-08-06T12:00:00.000Z');
const FRESH_FAILURE = '2026-08-05T12:00:00.000Z';
const STALE_FAILURE = '2026-07-01T12:00:00.000Z';

const SCOPE: DrainScope = {
  sourceJobName: 'outbox.relay',
  sourceQueue: 'background-outbound-v1',
  attempts: 5,
};

const POLICY: DrainPolicy = {
  replaySafe: 'redrive',
  expired: 'discard',
  poison: 'quarantine',
  expiredCategory: DeadLetterDiscardCategory.ObsoleteJob,
  poisonCategory: null,
};

const ACTOR = { tenantId: 'tenant-ops', branchId: null, userId: 'operador-1' };
const REASON = 'Exercicio de drenagem contra DLQ fake, criterio 5 do 4.6';

/** 14 envelopes: 6 replay-safe, 4 expirados, 2 poison em escopo, 2 fora. */
function mixedSeeds(): FakeEnvelopeSeed[] {
  const replaySafe = [1, 2, 3, 4, 5, 6].map((index) => ({
    index,
    failedAt: FRESH_FAILURE,
  }));
  const expired = [7, 8, 9, 10].map((index) => ({
    index,
    failedAt: STALE_FAILURE,
  }));
  const legacyPoison: FakeEnvelopeSeed = {
    index: 11,
    schemaVersion: 1,
    scheduledAt: null,
    failedAt: FRESH_FAILURE,
  };
  const malformed: FakeEnvelopeSeed = {
    index: 12,
    id: 'dlq-malformado-000000000001',
    rawData: { schemaVersion: 99, foo: 'bar' },
  };
  const outOfScope: FakeEnvelopeSeed[] = [
    {
      index: 13,
      sourceJobName: 'projection.catch-up',
      sourceQueue: 'background-critical-v1',
      failedAt: FRESH_FAILURE,
    },
    { index: 14, sourceJobName: 'unknown', failedAt: FRESH_FAILURE },
  ];
  return [...replaySafe, ...expired, legacyPoison, malformed, ...outOfScope];
}

function campaignConfig(
  overrides: Partial<DrainCampaignConfig> = {},
): DrainCampaignConfig {
  return createDrainCampaignConfig({
    mode: 'dry-run',
    scope: SCOPE,
    policy: POLICY,
    reason: REASON,
    actor: ACTOR,
    windowSize: 2,
    ...overrides,
  });
}

function runner(
  world: FakeDeadLetterWorld,
  config: DrainCampaignConfig,
  journal: FileDrainJournal,
  hooks?: ConstructorParameters<typeof DeadLetterDrainRunner>[1]['hooks'],
) {
  return new DeadLetterDrainRunner(config, {
    executor: world.service,
    inventory: world.inventorySource,
    fence: world.fenceOps,
    journal,
    hooks,
    now: () => NOW,
  });
}

function fenceKey(config: DrainCampaignConfig): string {
  const hash = drainScopeHash(config.scope, config.policy);
  return `${config.queuePrefix}:ops:dlq-drain:campaign-v1:${hash.slice(0, 32)}`;
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 2_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('waitFor: tempo esgotado');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('DeadLetterDrainRunner contra DLQ fake', () => {
  let scratch: string;

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'dlq-drain-'));
  });

  afterAll(() => {
    rmSync(scratch, { recursive: true, force: true });
  });

  it('dry-run e o padrao: classifica, journala decisoes e NAO escreve nada', async () => {
    const world = createFakeDeadLetterWorld({ envelopes: mixedSeeds() });
    const journal = new FileDrainJournal(join(scratch, 'dry-run.jsonl'));
    const config = campaignConfig();

    const report = await runner(world, config, journal).run();

    expect(report.mode).toBe('dry-run');
    expect(report.inventory).toMatchObject({
      scannedEnvelopes: 14,
      inScopeEnvelopes: 12,
      outOfScopeEnvelopes: 2,
      groups: 12,
    });
    expect(report.inventory.byClassification).toEqual({
      REPLAY_SAFE: 6,
      EXPIRED: 4,
      POISON: 2,
    });
    expect(report.planned).toEqual({ redrive: 6, discard: 4, quarantine: 2 });
    expect(report.executed.windows).toBe(0);
    expect(report.executed.resolved).toBe(0);

    // Nenhuma escrita: fila intacta, journal de resolucao vazio, sem fence.
    expect(world.deadLetters.size).toBe(14);
    expect(world.resolutions.records.size).toBe(0);
    expect(world.redis.store.size).toBe(0);

    // Cada decisao carrega regra, motivo, ator e acao — o journal responde
    // "por que" e "quem" para cada grupo, antes de qualquer execucao.
    const decisions = journal
      .readAll()
      .filter(
        (entry): entry is DrainJournalDecisionEntry =>
          entry.type === 'decision',
      );
    expect(decisions).toHaveLength(12);
    for (const decision of decisions) {
      expect(decision.dryRun).toBe(true);
      expect(decision.actor).toEqual(ACTOR);
      expect(decision.operatorReason).toBe(REASON);
      expect(decision.rule).toBeTruthy();
      expect(decision.classifierReason).toBeTruthy();
    }
    expect(
      decisions.filter((decision) => decision.action === 'quarantine'),
    ).toHaveLength(2);
  });

  it('executa em janelas com checkpoint, sobrevive a morte no meio e retoma; fencing bloqueia campanha concorrente', async () => {
    const world = createFakeDeadLetterWorld({ envelopes: mixedSeeds() });
    const journalPath = join(scratch, 'execute.jsonl');
    const journal = new FileDrainJournal(journalPath);
    const config = campaignConfig({
      mode: 'execute',
      campaignId: 'campanha-a',
    });

    // Janela de 2 grupos: 3 janelas de redrive + 2 de descarte. A campanha
    // "morre" depois da segunda janela — checkpoint ja gravado em disco.
    const killed = runner(world, config, journal, {
      afterWindow: (entry) => {
        if (entry.index === 1) throw new Error('KILL_SIMULADO');
      },
    });
    await expect(killed.run()).rejects.toThrow('KILL_SIMULADO');

    // Prova do checkpoint: 2 janelas integras no arquivo, 4 grupos resolvidos
    // de verdade na fila fake, e o fence CONTINUA com a campanha morta.
    const afterKill = new FileDrainJournal(journalPath).readAll();
    const windowsAfterKill = afterKill.filter(
      (entry): entry is DrainJournalWindowEntry => entry.type === 'window',
    );
    expect(windowsAfterKill).toHaveLength(2);
    expect(world.deadLetters.size).toBe(10);
    expect(world.resolutions.records.size).toBe(4);
    expect(world.redis.store.has(fenceKey(config))).toBe(true);

    // Fencing: uma SEGUNDA campanha no mesmo escopo e recusada na hora,
    // nomeando o dono do fence.
    const concurrent = runner(
      world,
      campaignConfig({ mode: 'execute', campaignId: 'campanha-b' }),
      new FileDrainJournal(join(scratch, 'concurrent.jsonl')),
    );
    const rejection = await concurrent.run().then(
      () => null,
      (error: unknown) => error,
    );
    expect(rejection).toBeInstanceOf(DrainFencedError);
    expect((rejection as DrainFencedError).owner?.campaignId).toBe(
      'campanha-a',
    );

    // Resume: reconstroi a configuracao DO PROPRIO journal (mesma decisao
    // aprovada), toma o fence orfao por CAS e termina o resto.
    const resumedConfig = drainConfigFromJournal(afterKill);
    expect(resumedConfig.campaignId).toBe('campanha-a');
    const resumed = await runner(
      world,
      resumedConfig,
      new FileDrainJournal(journalPath),
    ).resume();

    expect(resumed.resumed).toBe(true);
    expect(resumed.executed.windows).toBe(5);
    expect(resumed.executed.resolved).toBe(10);
    expect(resumed.executed.failed).toBe(0);
    expect(resumed.executed.byAction.redrive.resolved).toBe(6);
    expect(resumed.executed.byAction.discard.resolved).toBe(4);
    expect(resumed.executed.removedDeadLetterCount).toBe(10);
    expect(resumed.planned).toEqual({ redrive: 6, discard: 4, quarantine: 2 });
    expect(resumed.quarantinedGroups).toBe(2);
    expect(resumed.failures).toEqual({});

    // Contagens conferem com o mundo: sobram na fila exatamente os 2 poison
    // em quarentena e os 2 fora de escopo; 10 decisoes duraveis no journal de
    // resolucao, cada uma com o ator da campanha.
    expect(world.deadLetters.size).toBe(4);
    expect(world.resolutions.records.size).toBe(10);
    for (const record of world.resolutions.records.values()) {
      expect(record.status).toBe('COMPLETED');
      expect(record.reason).toBe(REASON);
    }
    const outcomes = [...world.resolutions.records.values()].map(
      (record) => record.outcome,
    );
    expect(outcomes.filter((outcome) => outcome === 'REDRIVE')).toHaveLength(6);
    expect(outcomes.filter((outcome) => outcome === 'DISCARD')).toHaveLength(4);

    // Fence liberado ao concluir: uma campanha nova consegue rodar.
    expect(world.redis.store.has(fenceKey(config))).toBe(false);

    // O relatorio consolidado do journal (comando `report`) bate com o
    // relatorio devolvido pela campanha.
    const consolidated = consolidateDrainJournal(
      new FileDrainJournal(journalPath).readAll(),
      { finishedAt: resumed.finishedAt },
    );
    expect(consolidated.executed).toEqual(resumed.executed);
    expect(consolidated.planned).toEqual(resumed.planned);

    // Retomar uma campanha ja concluida e idempotente: nenhuma janela nova,
    // nenhuma escrita nova, mesmo totais.
    const replay = await runner(
      world,
      resumedConfig,
      new FileDrainJournal(journalPath),
    ).resume();
    expect(replay.executed.windows).toBe(5);
    expect(replay.executed.resolved).toBe(10);
    expect(world.deadLetters.size).toBe(4);
    expect(world.resolutions.records.size).toBe(10);
  });

  it('fencing com duas execucoes VIVAS: a segunda falha rapido e a primeira conclui', async () => {
    const world = createFakeDeadLetterWorld({
      envelopes: [1, 2, 3, 4].map((index) => ({
        index,
        failedAt: FRESH_FAILURE,
      })),
    });
    const configA = campaignConfig({ mode: 'execute', campaignId: 'viva-a' });

    let reachedFirstWindow = false;
    let releaseBarrier!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    const runnerA = runner(
      world,
      configA,
      new FileDrainJournal(join(scratch, 'viva-a.jsonl')),
      {
        afterWindow: async (entry) => {
          if (entry.index === 0) {
            reachedFirstWindow = true;
            await barrier;
          }
        },
      },
    );

    const runningA = runnerA.run();
    await waitFor(() => reachedFirstWindow);

    // Enquanto A esta viva no meio da campanha, B e recusada com o dono.
    const runnerB = runner(
      world,
      campaignConfig({ mode: 'execute', campaignId: 'viva-b' }),
      new FileDrainJournal(join(scratch, 'viva-b.jsonl')),
    );
    await expect(runnerB.run()).rejects.toBeInstanceOf(DrainFencedError);

    releaseBarrier();
    const reportA = await runningA;
    expect(reportA.executed.resolved).toBe(4);
    expect(world.redis.store.has(fenceKey(configA))).toBe(false);

    // Com o fence liberado, uma campanha nova roda normalmente (sem sobras).
    const reportC = await runner(
      world,
      campaignConfig({ mode: 'execute', campaignId: 'viva-c' }),
      new FileDrainJournal(join(scratch, 'viva-c.jsonl')),
    ).run();
    expect(reportC.executed.windows).toBe(0);
    expect(reportC.inventory.groups).toBe(0);
  });

  it('quarentena por politica: nada e executado sem decisao explicita do operador', async () => {
    const world = createFakeDeadLetterWorld({ envelopes: mixedSeeds() });
    const config = campaignConfig({
      mode: 'execute',
      campaignId: 'conservadora',
      policy: {
        replaySafe: 'quarantine',
        expired: 'quarantine',
        poison: 'quarantine',
        expiredCategory: DeadLetterDiscardCategory.ObsoleteJob,
        poisonCategory: null,
      },
    });

    const report = await runner(
      world,
      config,
      new FileDrainJournal(join(scratch, 'conservadora.jsonl')),
    ).run();

    expect(report.planned).toEqual({ redrive: 0, discard: 0, quarantine: 12 });
    expect(report.executed.windows).toBe(0);
    expect(world.deadLetters.size).toBe(14);
    expect(world.resolutions.records.size).toBe(0);
  });

  it('recusa politica de descarte de poison sem categoria explicita', () => {
    expect(() =>
      campaignConfig({
        policy: { ...POLICY, poison: 'discard', poisonCategory: null },
      }),
    ).toThrow(/poisonCategory e obrigatoria/);
  });

  it('recusa reuso de journal: inventory→drain→execute no MESMO arquivo para antes de fence ou escrita', async () => {
    const world = createFakeDeadLetterWorld({ envelopes: mixedSeeds() });
    const journalPath = join(scratch, 'reusado.jsonl');

    // Passo 1 (inventario) grava o header e torna o arquivo DESTA campanha.
    const inventoryReport = await runner(
      world,
      campaignConfig({ campaignId: 'inventario' }),
      new FileDrainJournal(journalPath),
    ).run();
    expect(inventoryReport.mode).toBe('dry-run');

    // Passo 2 (ensaio de drain) reusando o arquivo: recusado nomeando a
    // campanha dona e pedindo arquivo novo.
    const reuseDry = runner(
      world,
      campaignConfig({ campaignId: 'ensaio' }),
      new FileDrainJournal(journalPath),
    );
    await expect(reuseDry.run()).rejects.toThrow(DrainJournalMismatchError);
    await expect(reuseDry.run()).rejects.toThrow(
      /campanha inventario.*arquivo novo/,
    );

    // Passo 3 (execute) reusando o arquivo: recusado ANTES de adquirir fence
    // ou executar janela — nada muda no mundo e o fence nao fica preso.
    const reuseExecute = runner(
      world,
      campaignConfig({ mode: 'execute', campaignId: 'execucao' }),
      new FileDrainJournal(journalPath),
    );
    await expect(reuseExecute.run()).rejects.toThrow(DrainJournalMismatchError);
    expect(world.redis.store.size).toBe(0);
    expect(world.deadLetters.size).toBe(14);
    expect(world.resolutions.records.size).toBe(0);

    // O arquivo segue com UM header e o report continua honesto: consolida o
    // inventario original (dry-run), nao a tentativa de execute.
    const entries = new FileDrainJournal(journalPath).readAll();
    expect(entries.filter((entry) => entry.type === 'campaign')).toHaveLength(
      1,
    );
    const consolidated = consolidateDrainJournal(entries);
    expect(consolidated.campaignId).toBe('inventario');
    expect(consolidated.mode).toBe('dry-run');
  });

  it('journal misturado (dois headers): report e resume recusam em vez de consolidar a campanha errada', () => {
    const headerFor = (
      config: DrainCampaignConfig,
    ): DrainJournalCampaignEntry => ({
      type: 'campaign',
      v: 1,
      campaignId: config.campaignId,
      scopeHash: drainScopeHash(config.scope, config.policy),
      config,
      startedAt: NOW.toISOString(),
    });
    // Simula um arquivo escrito ANTES da recusa de reuso existir: um header
    // de dry-run seguido do header de uma campanha execute. Consolidar pelo
    // primeiro header imprimiria "dry-run, nada foi escrito" depois de uma
    // execucao destrutiva real — a unica resposta honesta e recusar.
    const mixed: DrainJournalEntry[] = [
      headerFor(campaignConfig({ campaignId: 'campanha-dry' })),
      headerFor(
        campaignConfig({ mode: 'execute', campaignId: 'campanha-exec' }),
      ),
    ];

    expect(() => consolidateDrainJournal(mixed)).toThrow(
      DrainJournalMismatchError,
    );
    expect(() => consolidateDrainJournal(mixed)).toThrow(
      /2 headers de campanha \(campanha-dry, campanha-exec\)/,
    );
    expect(() => drainConfigFromJournal(mixed)).toThrow(/arquivo proprio/);
  });
});
