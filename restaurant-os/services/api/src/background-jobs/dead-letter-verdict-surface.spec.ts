import {
  DeadLetterClassification,
  DeadLetterClassifierRule,
  classifyDeadLetterEnvelope,
  deadLetterClassificationSeverity,
} from './dead-letter-classifier';
import {
  createFakeDeadLetterWorld,
  fakeEnvelopeId,
  type FakeEnvelopeSeed,
} from './testing/dead-letter-fake-harness';

/**
 * Datas RELATIVAS ao relogio real de proposito: a leitura administrativa
 * classifica com `new Date()` (a regua publicada do classificador), e uma data
 * cravada faria este arquivo passar hoje e reprovar em janeiro sem que nada
 * tivesse quebrado.
 */
const FRESH_FAILURE = new Date(Date.now() - 60 * 60_000).toISOString();
const STALE_FAILURE = new Date(Date.now() - 30 * 24 * 60 * 60_000).toISOString();

type ListedDeadLetter = Awaited<
  ReturnType<
    ReturnType<typeof createFakeDeadLetterWorld>['service']['listDeadLetters']
  >
>[number];

/**
 * O VEREDITO CHEGA A API ADMINISTRATIVA — E E O MESMO DO CLI.
 *
 * O classificador tem 7 regras ordenadas e, ate aqui, um unico chamador em
 * todo o runtime: o CLI da campanha de drenagem. Quem opera o painel decidia
 * redrive ou descarte no escuro, sobre a fila que ja teve 71 mil envelopes.
 *
 * O que estes testes fixam:
 *
 *   1. o inventario devolve veredito POR ENVELOPE, e ele bate EXATAMENTE com o
 *      que `classifyDeadLetterEnvelope` diria — se alguem reimplementar as
 *      regras num segundo lugar, a divergencia reprova aqui e nao no dia do
 *      descarte errado;
 *   2. envelope malformado (que nem vira `data` no inventario) tambem tem
 *      veredito: e justamente o que ninguem consegue julgar de olho;
 *   3. o preview traz o veredito do GRUPO, que e o MAIS SEVERO — resolver o
 *      grupo age sobre todos os envelopes dele;
 *   4. a acao recomendada e a categoria sugerida viajam junto, para a tela
 *      poder dize-las sem inventar politica propria;
 *   5. `severity` viaja com o veredito para que a tela escolha o pior de um
 *      grupo sem uma segunda copia da ordem de severidade.
 */
describe('veredito da DLQ na API administrativa', () => {
  const seeds: FakeEnvelopeSeed[] = [
    { index: 1, failedAt: FRESH_FAILURE },
    { index: 2, failedAt: STALE_FAILURE },
    {
      index: 3,
      schemaVersion: 1,
      scheduledAt: null,
      failedAt: FRESH_FAILURE,
    },
    {
      index: 4,
      id: 'dlq-malformado-000000000001',
      rawData: { schemaVersion: 99, foo: 'bar' },
    },
  ];

  function world() {
    return createFakeDeadLetterWorld({ envelopes: seeds });
  }

  function byId(entries: ListedDeadLetter[], id: string) {
    const found = entries.find((entry) => entry.id === id);
    if (!found) throw new Error(`envelope ${id} ausente do inventario`);
    return found;
  }

  it('carrega o veredito de cada envelope do inventario', async () => {
    const { service } = world();

    const entries = await service.listDeadLetters(50);

    expect(entries).toHaveLength(4);
    for (const entry of entries) {
      expect(entry.verdict).toBeDefined();
      expect(entry.verdict.severity).toBe(
        deadLetterClassificationSeverity(entry.verdict.classification),
      );
    }

    const fresh = byId(entries, fakeEnvelopeId(seeds[0]!));
    expect(fresh.verdict).toMatchObject({
      classification: DeadLetterClassification.ReplaySafe,
      rule: DeadLetterClassifierRule.ReplaySafeDefault,
      recommendedAction: 'redrive',
      suggestedDiscardCategory: null,
    });

    const stale = byId(entries, fakeEnvelopeId(seeds[1]!));
    expect(stale.verdict).toMatchObject({
      classification: DeadLetterClassification.Expired,
      rule: DeadLetterClassifierRule.TickSuperseded,
      recommendedAction: 'discard',
      suggestedDiscardCategory: 'OBSOLETE_JOB',
    });

    const legacy = byId(entries, fakeEnvelopeId(seeds[2]!));
    expect(legacy.verdict).toMatchObject({
      classification: DeadLetterClassification.Poison,
      rule: DeadLetterClassifierRule.LegacyEnvelope,
      recommendedAction: 'quarantine',
      suggestedDiscardCategory: 'INVALID_LEGACY_ENVELOPE',
    });
  });

  it('julga tambem o envelope que o inventario nao consegue projetar', async () => {
    const { service } = world();

    const entries = await service.listDeadLetters(50);
    const malformed = byId(entries, 'dlq-malformado-000000000001');

    // `data: null` e exatamente o caso em que o operador nao tem NADA para ler
    // na tela — e o unico que o veredito precisa cobrir sem falhar.
    expect(malformed.data).toBeNull();
    expect(malformed.verdict).toMatchObject({
      classification: DeadLetterClassification.Poison,
      rule: DeadLetterClassifierRule.MalformedEnvelope,
      recommendedAction: 'quarantine',
    });
  });

  it('nao reimplementa regra nenhuma: o veredito e o do classificador', async () => {
    const { service, deadLetters } = world();

    const entries = await service.listDeadLetters(50);

    for (const entry of entries) {
      const raw = deadLetters.get(entry.id!)!;
      const direct = classifyDeadLetterEnvelope(raw.data);
      expect(entry.verdict).toMatchObject({
        classification: direct.classification,
        rule: direct.rule,
        reason: direct.reason,
        recommendedAction: direct.recommendedAction,
        suggestedDiscardCategory: direct.suggestedDiscardCategory,
      });
    }
  });

  it('o preview traz o veredito do GRUPO, e ele e o mais severo', async () => {
    // Par legado do MESMO grupo: o envelope v2 sozinho seria replay-safe, mas
    // o grupo e resolvido numa decisao so e o parceiro legado e poison.
    const legacyPartner: FakeEnvelopeSeed = {
      index: 20,
      sourceJobName: 'unknown',
      schemaVersion: 1,
      scheduledAt: null,
      failedAt: FRESH_FAILURE,
    };
    const paired = createFakeDeadLetterWorld({
      envelopes: [{ index: 20, failedAt: FRESH_FAILURE }, legacyPartner],
    });

    const preview = await paired.service.previewDeadLetterResolution(
      fakeEnvelopeId({ index: 20 }),
    );

    expect(preview.deadLetterCount).toBeGreaterThan(1);
    expect(preview.groupVerdict).toMatchObject({
      classification: DeadLetterClassification.Poison,
      rule: DeadLetterClassifierRule.UnknownJob,
      recommendedAction: 'quarantine',
      suggestedDiscardCategory: 'OBSOLETE_JOB',
    });
    // Cada envelope mantem o proprio veredito ao lado do do grupo: o operador
    // precisa ver POR QUE o grupo ficou severo.
    const classifications = preview.envelopes.map(
      (envelope) => envelope.verdict.classification,
    );
    expect(classifications).toContain(DeadLetterClassification.ReplaySafe);
    expect(classifications).toContain(DeadLetterClassification.Poison);
  });

  it('publica a regua que produziu o veredito e os dois codigos de confirmacao', async () => {
    const { service } = world();

    const preview = await service.previewDeadLetterResolution(
      fakeEnvelopeId(seeds[0]!),
    );

    // "Expirado" sem a regua e uma palavra sem referencia para quem le a tela.
    expect(preview.classifierHorizon.maxSlotAgeMs).toBeGreaterThan(0);
    expect(preview.classifierHorizon.maxReplayAgeMs).toBeGreaterThan(
      preview.classifierHorizon.maxSlotAgeMs,
    );
    // As travas nao mudaram: confirmacao digitada por acao, com o id no texto.
    expect(preview.confirmation).toBe(
      `DISCARD:${fakeEnvelopeId(seeds[0]!)}`,
    );
    expect(preview.redriveConfirmation).toBe(
      `REDRIVE:${fakeEnvelopeId(seeds[0]!)}`,
    );
  });
});
