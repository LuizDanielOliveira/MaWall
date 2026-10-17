import type { Job } from 'bullmq';
import { resolveBackgroundJobSchedule } from './background-job-schedule';
import {
  BackgroundJobName,
  type BackgroundJobData,
} from './background-jobs.types';

const slot = Date.parse('2026-07-14T03:00:00.000Z');
const createdAt = slot - 237;
const deadlineSchedulerId = 'deadline-scan-v1';

function scheduledJob(
  overrides: Partial<Job<BackgroundJobData>> = {},
): Job<BackgroundJobData> {
  return {
    id: `repeat:${deadlineSchedulerId}:${slot}`,
    name: BackgroundJobName.DeadlineScan,
    data: {
      schemaVersion: 2,
      source: 'job-scheduler',
      schedulerId: deadlineSchedulerId,
    },
    opts: {},
    repeatJobKey: deadlineSchedulerId,
    timestamp: createdAt,
    ...overrides,
  } as Job<BackgroundJobData>;
}

describe('resolveBackgroundJobSchedule', () => {
  it('extrai da ID canonica o slot real de scheduler every sem prevMillis', () => {
    expect(resolveBackgroundJobSchedule(scheduledJob())).toEqual({
      schemaVersion: 1,
      source: 'bullmq-job-scheduler',
      timestamp: slot,
    });
  });

  it('aceita scheduler cron quando prevMillis confirma a ID', () => {
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({ opts: { prevMillis: slot } }),
      ),
    ).toMatchObject({ timestamp: slot });
  });

  it('rejeita schedulerId sintaticamente valido mas nao registrado para o nome', () => {
    const schedulerId = 'tenant:deadline-scan:v2';
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({
          id: `repeat:${schedulerId}:${slot}`,
          data: {
            schemaVersion: 2,
            source: 'job-scheduler',
            schedulerId,
          },
          repeatJobKey: schedulerId,
        }),
      ),
    ).toBeNull();
  });

  it('rejeita envelope cruzado entre nome e scheduler registrado', () => {
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({
          name: BackgroundJobName.SinapsePatternRefresh,
        }),
      ),
    ).toBeNull();
  });

  it('rejeita v2 sem repeatJobKey mesmo com timestamp valido', () => {
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({ repeatJobKey: undefined, timestamp: slot }),
      ),
    ).toBeNull();
  });

  it('rejeita ID ausente, malformada ou de outro scheduler', () => {
    expect(
      resolveBackgroundJobSchedule(scheduledJob({ id: undefined })),
    ).toBeNull();
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({ id: 'repeat:deadline-scan-v2:not-a-slot' }),
      ),
    ).toBeNull();
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({
          id: `repeat:other-scheduler:${slot}`,
          repeatJobKey: 'other-scheduler',
          data: {
            schemaVersion: 2,
            source: 'job-scheduler',
            schedulerId: 'other-scheduler',
          },
        }),
      ),
    ).toBeNull();
  });

  it('rejeita prevMillis divergente da ID canonica', () => {
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({ opts: { prevMillis: slot + 1 } }),
      ),
    ).toBeNull();
  });

  it('mantem compatibilidade v1 com scheduler real e job manual legado', () => {
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({ data: { schemaVersion: 1, source: 'scheduler' } }),
      ),
    ).toMatchObject({ timestamp: slot });
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({
          id: 'legacy-manual',
          data: { schemaVersion: 1, source: 'scheduler' },
          repeatJobKey: undefined,
          timestamp: createdAt,
        }),
      ),
    ).toEqual({
      schemaVersion: 1,
      source: 'legacy-job-timestamp',
      timestamp: createdAt,
    });

    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({
          id: 'legacy-manual-load',
          name: BackgroundJobName.OperationalLoadCapture,
          data: { schemaVersion: 1, source: 'scheduler' },
          repeatJobKey: undefined,
          timestamp: createdAt,
        }),
      ),
    ).toBeNull();
  });

  it('prefere scheduledAt canonico do redrive manual', () => {
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({
          id: 'redrive-1',
          name: BackgroundJobName.OperationalLoadCapture,
          data: {
            schemaVersion: 2,
            source: 'manual-redrive',
            scheduledAt: new Date(slot).toISOString(),
          },
          repeatJobKey: undefined,
          timestamp: createdAt,
        }),
      ),
    ).toMatchObject({ timestamp: slot });
  });

  it('permite timestamp manual somente sem slot e falha fechado em job temporal', () => {
    const manualData: BackgroundJobData = {
      schemaVersion: 2,
      source: 'manual-redrive',
      scheduledAt: null,
    };
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({
          id: 'redrive-deadline',
          data: manualData,
          repeatJobKey: undefined,
          timestamp: createdAt,
        }),
      ),
    ).toMatchObject({ timestamp: createdAt });
    expect(
      resolveBackgroundJobSchedule(
        scheduledJob({
          id: 'redrive-load',
          name: BackgroundJobName.OperationalLoadCapture,
          data: manualData,
          repeatJobKey: undefined,
          timestamp: createdAt,
        }),
      ),
    ).toBeNull();

    for (const name of [
      BackgroundJobName.SinapseOutcomeEvaluate,
      BackgroundJobName.SinapsePatternRefresh,
      BackgroundJobName.SinapseConsolidationRun,
      BackgroundJobName.SinapseInitiativeScan,
    ]) {
      expect(
        resolveBackgroundJobSchedule(
          scheduledJob({
            id: `redrive-${name}`,
            name,
            data: manualData,
            repeatJobKey: undefined,
            timestamp: createdAt,
          }),
        ),
      ).toBeNull();
    }
  });

  it('aceita o envelope sob demanda da caixa da Mini pelo carimbo canonico, e so ele', () => {
    const janela = '2026-10-16T23:59:52.000Z';
    const sobDemanda = (
      data: unknown,
      overrides: Partial<Job<BackgroundJobData>> = {},
    ) =>
      ({
        id: 'cmi-sync-t-b-1',
        name: BackgroundJobName.CardMachineInboxSync,
        data,
        opts: {},
        repeatJobKey: undefined,
        timestamp: createdAt,
        ...overrides,
      }) as Job<BackgroundJobData>;
    const valido = {
      schemaVersion: 2,
      source: 'on-demand',
      scheduledAt: janela,
      scope: { tenantId: 'tenant-1', branchId: 'branch-1' },
    };
    expect(resolveBackgroundJobSchedule(sobDemanda(valido))).toEqual({
      schemaVersion: 1,
      source: 'legacy-job-timestamp',
      timestamp: Date.parse(janela),
    });
    // Carimbo nao canonico, filial vazia ou identidade de scheduler: recusa.
    for (const data of [
      { ...valido, scheduledAt: '2026-10-16 23:59:52' },
      { ...valido, scope: { tenantId: 'tenant-1', branchId: '' } },
      { ...valido, scope: null },
    ]) {
      expect(resolveBackgroundJobSchedule(sobDemanda(data))).toBeNull();
    }
    expect(
      resolveBackgroundJobSchedule(
        sobDemanda(valido, { repeatJobKey: 'card-machine-inbox-sync-v1' }),
      ),
    ).toBeNull();
  });

  it('aceita a conta da nota fiscal no envelope sob demanda (fiscal.issue), e recusa a conta vazia ou torta', () => {
    const janela = '2026-10-16T23:59:52.000Z';
    const daConta = (data: unknown) =>
      ({
        id: 'fiscal-issue-tenant-1-conta-1',
        name: BackgroundJobName.FiscalIssue,
        data,
        opts: {},
        repeatJobKey: undefined,
        timestamp: createdAt,
      }) as Job<BackgroundJobData>;
    const valido = {
      schemaVersion: 2,
      source: 'on-demand',
      scheduledAt: janela,
      scope: { tenantId: 'tenant-1', branchId: 'branch-1' },
      billId: 'conta-1',
    };
    expect(resolveBackgroundJobSchedule(daConta(valido))).toEqual({
      schemaVersion: 1,
      source: 'legacy-job-timestamp',
      timestamp: Date.parse(janela),
    });
    for (const billId of ['', 42, null]) {
      expect(
        resolveBackgroundJobSchedule(daConta({ ...valido, billId })),
      ).toBeNull();
    }
  });
});
