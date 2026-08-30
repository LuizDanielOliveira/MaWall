import { BackgroundDeadLetterResolutionStatus } from '@prisma/client';
import {
  BackgroundJobName,
  DeadLetterDiscardCategory,
} from './background-jobs.types';
import {
  DEAD_LETTER_SWEEP_ACTOR,
  DEAD_LETTER_SWEEP_REASON,
} from './dead-letter-sweep';
import {
  createFakeDeadLetterWorld,
  fakeEnvelopeId,
  type FakeEnvelopeSeed,
} from './testing/dead-letter-fake-harness';

/**
 * A FAXINA, ponta a ponta contra a DLQ fake.
 *
 * O que esta prova defende nao e "descartar funciona" — isso o lote ja
 * provava. E a FRONTEIRA: depois de uma passada automatica, o que sobra na
 * fila e exatamente o que exige um humano, e cada remocao deixou registro
 * permanente no diario duravel.
 */

const NOW = new Date('2026-08-30T00:00:00.000Z');
/** Falha antiga o bastante para o horizonte de replay (7 dias) ter passado. */
const STALE = '2026-07-18T12:00:00.000Z';
const STALE_SLOT = '2026-07-18T11:59:55.000Z';
/** Falha recente: dentro do horizonte, replay ainda faz sentido. */
const FRESH = '2026-08-29T23:30:00.000Z';

function seeds(): FakeEnvelopeSeed[] {
  return [
    // 3 auto-superaveis expirados (dois relay, um snapshot de carga).
    {
      index: 1,
      sourceJobName: BackgroundJobName.OutboxRelay,
      sourceQueue: 'background-outbound-v1',
      scheduledAt: null,
      failedAt: STALE,
    },
    {
      index: 2,
      sourceJobName: BackgroundJobName.OutboxRelay,
      sourceQueue: 'background-outbound-v1',
      scheduledAt: null,
      failedAt: STALE,
    },
    {
      index: 3,
      sourceJobName: BackgroundJobName.OperationalLoadCapture,
      sourceQueue: 'background-analytics-v1',
      scheduledAt: STALE_SLOT,
      failedAt: STALE,
    },
    // DINHEIRO expirado: nunca sai sozinho.
    {
      index: 4,
      sourceJobName: BackgroundJobName.PaymentReconcile,
      sourceQueue: 'background-critical-v1',
      scheduledAt: null,
      failedAt: STALE,
    },
    // Auto-superavel, mas DENTRO do horizonte: replay ainda pode valer.
    {
      index: 5,
      sourceJobName: BackgroundJobName.OutboxRelay,
      sourceQueue: 'background-outbound-v1',
      scheduledAt: null,
      failedAt: FRESH,
    },
    // Envelope legado (v1): POISON, decisao humana.
    {
      index: 6,
      sourceJobName: BackgroundJobName.OutboxRelay,
      sourceQueue: 'background-outbound-v1',
      schemaVersion: 1,
      scheduledAt: null,
      failedAt: STALE,
    },
  ];
}

function idOf(index: number) {
  return fakeEnvelopeId(seeds()[index - 1]);
}

describe('sweepExpiredDeadLetters — a faxina que nao precisa de humano', () => {
  it('descarta so o expirado auto-superavel e devolve o que sobrou', async () => {
    const world = createFakeDeadLetterWorld({ envelopes: seeds() });

    const report = await world.service.sweepExpiredDeadLetters({ now: NOW });

    expect(report.skipped).toBeNull();
    expect(report.scannedEnvelopes).toBe(6);
    expect(report.scanExhausted).toBe(true);
    expect(report.groups).toBe(6);
    expect(report.automaticGroups).toBe(3);
    expect(report.awaitingHumanGroups).toBe(3);
    expect(report.discardedGroups).toBe(3);
    expect(report.failedGroups).toBe(0);

    // A fila guarda exatamente os tres que exigem humano.
    expect([...world.deadLetters.keys()].sort()).toEqual(
      [idOf(4), idOf(5), idOf(6)].sort(),
    );
  });

  it('grava diario duravel por grupo — descarte automatico nao e apagao', async () => {
    const world = createFakeDeadLetterWorld({ envelopes: seeds() });

    await world.service.sweepExpiredDeadLetters({ now: NOW });

    const records = [...world.resolutions.records.values()];
    expect(records).toHaveLength(3);
    for (const record of records) {
      expect(record.status).toBe(
        BackgroundDeadLetterResolutionStatus.COMPLETED,
      );
      expect(record.outcome).toBe('DISCARD');
      expect(record.category).toBe(DeadLetterDiscardCategory.ObsoleteJob);
      expect(record.actorTenantId).toBe(DEAD_LETTER_SWEEP_ACTOR.tenantId);
      expect(record.actorUserId).toBe(DEAD_LETTER_SWEEP_ACTOR.userId);
      expect(record.reason).toBe(DEAD_LETTER_SWEEP_REASON);
    }
  });

  it('repetir a passada nao escreve nada de novo (idempotente)', async () => {
    const world = createFakeDeadLetterWorld({ envelopes: seeds() });

    await world.service.sweepExpiredDeadLetters({ now: NOW });
    const second = await world.service.sweepExpiredDeadLetters({ now: NOW });

    expect(second.discardedGroups).toBe(0);
    expect(second.automaticGroups).toBe(0);
    expect(second.awaitingHumanGroups).toBe(3);
    expect(world.resolutions.records.size).toBe(3);
  });

  it('kill switch do ambiente desliga a faxina junto com o descarte manual', async () => {
    const world = createFakeDeadLetterWorld({
      envelopes: seeds(),
      config: { BACKGROUND_JOBS_DISCARD_ENABLED: 'false' },
    });

    const report = await world.service.sweepExpiredDeadLetters({ now: NOW });

    expect(report.skipped).toBe('discard-disabled');
    expect(report.discardedGroups).toBe(0);
    expect(world.deadLetters.size).toBe(6);
  });

  it('a chave propria desliga so a faxina, sem fechar a porta do operador', async () => {
    const world = createFakeDeadLetterWorld({
      envelopes: seeds(),
      config: { DEAD_LETTER_SWEEP_ENABLED: 'false' },
    });

    const report = await world.service.sweepExpiredDeadLetters({ now: NOW });

    expect(report.skipped).toBe('disabled');
    expect(world.deadLetters.size).toBe(6);
  });

  it('duas instancias nao varrem a mesma fila ao mesmo tempo', async () => {
    const world = createFakeDeadLetterWorld({ envelopes: seeds() });

    const [first, second] = await Promise.all([
      world.service.sweepExpiredDeadLetters({ now: NOW }),
      world.service.sweepExpiredDeadLetters({ now: NOW }),
    ]);

    const outcomes = [first.skipped, second.skipped].sort();
    expect(outcomes).toEqual([null, 'fenced'].sort());
    expect(world.deadLetters.size).toBe(3);
  });

  it('o resumo da fila diz o TOTAL real e quantos exigem humano', async () => {
    const world = createFakeDeadLetterWorld({ envelopes: seeds() });

    const before = await world.service.deadLetterSummary({ now: NOW });
    expect(before.total).toBe(6);
    expect(before.scanExhausted).toBe(true);
    expect(before.awaitingHumanGroups).toBe(3);
    expect(before.automaticGroups).toBe(3);

    await world.service.sweepExpiredDeadLetters({ now: NOW });

    const after = await world.service.deadLetterSummary({ now: NOW });
    expect(after.total).toBe(3);
    expect(after.awaitingHumanGroups).toBe(3);
    expect(after.automaticGroups).toBe(0);
    expect(after.byJob[BackgroundJobName.PaymentReconcile]).toEqual({
      automatic: 0,
      awaitingHuman: 1,
    });
  });
});
