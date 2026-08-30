import {
  readSystemScopeAudits,
  resetSystemScopeAudits,
  SYSTEM_SCOPE_ALLOWLIST,
  TenantContextService,
} from '../database/tenant-context.service';
import {
  DEAD_LETTER_SWEEP_SYSTEM_SCOPE,
  DeadLetterSweepScheduler,
} from './dead-letter-sweep.scheduler';

function scheduler(
  sweep: () => Promise<unknown>,
  config: Record<string, unknown> = {},
) {
  const tenantContext = new TenantContextService();
  const instance = new DeadLetterSweepScheduler(
    {
      get: (key: string, fallback: unknown) => config[key] ?? fallback,
    } as never,
    { sweepExpiredDeadLetters: sweep } as never,
    tenantContext,
  );
  return { instance, tenantContext };
}

describe('DeadLetterSweepScheduler — o relogio da faxina', () => {
  beforeEach(() => {
    resetSystemScopeAudits();
  });

  it('CONTRACT: o par nome+dono esta no allowlist compilado de escopos', () => {
    expect(
      SYSTEM_SCOPE_ALLOWLIST[DEAD_LETTER_SWEEP_SYSTEM_SCOPE.name],
    ).toContain(DEAD_LETTER_SWEEP_SYSTEM_SCOPE.owner);
  });

  it('a passada roda DENTRO do escopo nomeado — sem ele, zero descartes', async () => {
    const observed: Array<Record<string, unknown>> = [];
    const { instance, tenantContext } = scheduler(() => {
      const scope = tenantContext.current()?.scope ?? null;
      observed.push({
        kind: scope?.kind,
        name: scope && 'name' in scope ? scope.name : undefined,
        owner: scope && 'owner' in scope ? scope.owner : undefined,
        subject: scope && 'subject' in scope ? scope.subject : undefined,
      });
      return Promise.resolve({ skipped: null });
    });

    await instance.tick();

    expect(observed).toEqual([
      {
        kind: 'system',
        name: 'dead-letter-sweep',
        owner: 'DeadLetterSweepScheduler.tick',
        subject: 'tick',
      },
    ]);
    expect(
      readSystemScopeAudits().map((audit) => `${audit.name}:${audit.owner}`),
    ).toContain('dead-letter-sweep:DeadLetterSweepScheduler.tick');
  });

  it('nao sobrepoe passadas no mesmo processo', async () => {
    let running = 0;
    let peak = 0;
    let release: (() => void) | null = null;
    const { instance } = scheduler(async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      running -= 1;
      return { skipped: null };
    });

    const internals = instance as unknown as { request(): void };
    internals.request();
    internals.request();
    internals.request();
    release?.();
    await instance.onModuleDestroy();

    expect(peak).toBe(1);
  });

  it('erro de infraestrutura nao derruba o processo nem trava o proximo tique', async () => {
    let calls = 0;
    const { instance } = scheduler(() => {
      calls += 1;
      return Promise.reject(new Error('redis fora do ar'));
    });

    const internals = instance as unknown as { request(): void };
    internals.request();
    await instance.onModuleDestroy();

    expect(calls).toBe(1);
  });
});
