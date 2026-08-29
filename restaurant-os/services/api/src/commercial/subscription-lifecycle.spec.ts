import type { ConfigService } from '@nestjs/config';
import {
  BillingChargeProviderDisabledError,
  DisabledBillingChargeProvider,
  selectBillingChargeProvider,
  type BillingChargeRequest,
} from './billing-charge.port';
import { TenantContextService } from '../database/tenant-context.service';
import { FixedBillingClock } from './billing-clock';
import { FakeBillingChargeProvider } from './fake-billing-charge.provider';
import {
  DUNNING_GRACE_DAYS,
  DUNNING_RETRY_OFFSETS_DAYS,
  SubscriptionLifecycleService,
  chargeIdempotencyKey,
  cycleInvoiceExternalId,
  nextDunningRetryAt,
  prorationDeltaCents,
} from './subscription-lifecycle.service';

const T0 = new Date('2026-08-01T12:00:00.000Z');

function days(count: number) {
  return count * 24 * 60 * 60_000;
}

function configStub(values: Record<string, string>): ConfigService {
  return {
    get: <T>(key: string, fallback?: T) =>
      (values[key] as T | undefined) ?? fallback,
  } as ConfigService;
}

function chargeRequest(
  overrides: Partial<BillingChargeRequest> = {},
): BillingChargeRequest {
  return {
    tenantId: 'tenant-1',
    subscriptionId: 'subscription-1',
    externalInvoiceId: 'slc:subscription-1:2026-08-01T12:00:00.000Z',
    amountCents: 9_900,
    currency: 'BRL',
    attempt: 1,
    idempotencyKey: 'slc:subscription-1:2026-08-01T12:00:00.000Z#a1',
    ...overrides,
  };
}

describe('dunning ladder (pure clock math)', () => {
  const graceStart = T0;

  it('agenda os degraus D+1, D+3 e D+5 a partir do inicio da carencia', () => {
    expect(DUNNING_RETRY_OFFSETS_DAYS).toEqual([1, 3, 5]);
    expect(nextDunningRetryAt(graceStart, 1)).toEqual(
      new Date(T0.getTime() + days(1)),
    );
    expect(nextDunningRetryAt(graceStart, 2)).toEqual(
      new Date(T0.getTime() + days(3)),
    );
    expect(nextDunningRetryAt(graceStart, 3)).toEqual(
      new Date(T0.getTime() + days(5)),
    );
  });

  it('esgota os degraus depois da ultima tentativa e rejeita contagens invalidas', () => {
    expect(nextDunningRetryAt(graceStart, 4)).toBeNull();
    expect(nextDunningRetryAt(graceStart, 99)).toBeNull();
    expect(nextDunningRetryAt(graceStart, 0)).toBeNull();
    expect(DUNNING_GRACE_DAYS).toBeGreaterThan(
      DUNNING_RETRY_OFFSETS_DAYS[DUNNING_RETRY_OFFSETS_DAYS.length - 1],
    );
  });
});

describe('proration (pure clock math)', () => {
  const periodStart = T0;
  const periodEnd = new Date(T0.getTime() + days(30));

  it('cobra a diferenca proporcional ao restante do periodo no upgrade', () => {
    const half = new Date(T0.getTime() + days(15));
    expect(
      prorationDeltaCents(10_000, 20_000, periodStart, periodEnd, half),
    ).toBe(5_000);
  });

  it('gera credito proporcional no downgrade', () => {
    const half = new Date(T0.getTime() + days(15));
    expect(
      prorationDeltaCents(20_000, 10_000, periodStart, periodEnd, half),
    ).toBe(-5_000);
  });

  it('nunca extrapola o periodo: antes cobra tudo, depois cobra nada', () => {
    const before = new Date(T0.getTime() - days(2));
    const after = new Date(periodEnd.getTime() + days(2));
    expect(
      prorationDeltaCents(10_000, 20_000, periodStart, periodEnd, before),
    ).toBe(10_000);
    expect(
      prorationDeltaCents(10_000, 20_000, periodStart, periodEnd, after),
    ).toBe(0);
    expect(
      prorationDeltaCents(10_000, 20_000, periodEnd, periodStart, T0),
    ).toBe(0);
  });
});

describe('deterministic charge identity', () => {
  it('deriva id de fatura e chave de cobranca so do estado persistido', () => {
    expect(cycleInvoiceExternalId('sub-1', T0)).toBe(
      'slc:sub-1:2026-08-01T12:00:00.000Z',
    );
    expect(chargeIdempotencyKey('slc:sub-1:x', 3)).toBe('slc:sub-1:x#a3');
  });
});

describe('billing charge provider selection (default-off)', () => {
  const fake = new FakeBillingChargeProvider();
  const disabled = new DisabledBillingChargeProvider();

  it('sem configuracao explicita cai no provider desabilitado', () => {
    expect(selectBillingChargeProvider(undefined, fake, disabled)).toBe(
      disabled,
    );
    expect(selectBillingChargeProvider('stripe', fake, disabled)).toBe(
      disabled,
    );
    expect(selectBillingChargeProvider('fake', fake, disabled)).toBe(fake);
  });

  it('provider desabilitado rejeita como Promise, nunca cobra', async () => {
    expect(disabled.enabled).toBe(false);
    const pending = disabled.charge();
    await expect(pending).rejects.toBeInstanceOf(
      BillingChargeProviderDisabledError,
    );
    await expect(pending).rejects.toMatchObject({
      code: 'BILLING_CHARGE_PROVIDER_DISABLED',
    });
  });
});

describe('FakeBillingChargeProvider', () => {
  it('nunca executa a mesma idempotencyKey duas vezes (invariante de dinheiro)', async () => {
    const fake = new FakeBillingChargeProvider();
    const first = await fake.charge(chargeRequest());
    const replay = await fake.charge(chargeRequest());
    expect(replay).toEqual(first);
    expect(fake.charges).toHaveLength(1);
    expect(fake.calls).toBe(2);
  });

  it('roteiriza falha por assinatura e volta a aprovar depois', async () => {
    const fake = new FakeBillingChargeProvider();
    fake.failNextFor('subscription-1', 'card_declined');
    const failed = await fake.charge(chargeRequest());
    expect(failed).toEqual({ status: 'FAILED', failureCode: 'card_declined' });
    const succeeded = await fake.charge(
      chargeRequest({ idempotencyKey: 'other-key#a2', attempt: 2 }),
    );
    expect(succeeded.status).toBe('SUCCEEDED');
    expect(fake.charges).toHaveLength(2);
  });

  it('rejeita cobranca de valor nao positivo', async () => {
    const fake = new FakeBillingChargeProvider();
    await expect(
      fake.charge(chargeRequest({ amountCents: 0 })),
    ).rejects.toThrow('valor de cobranca invalido');
  });
});

describe('SubscriptionLifecycleService kill switch (default-off)', () => {
  const clock = new FixedBillingClock(T0);

  it('tick sem BILLING_LIFECYCLE_ENABLED nao toca banco nem provider', async () => {
    const fake = new FakeBillingChargeProvider();
    const service = new SubscriptionLifecycleService(
      // Qualquer acesso ao prisma explodiria o teste: o gate desligado tem de
      // devolver o relatorio sem consultar nada.
      {} as never,
      {} as never,
      configStub({}),
      clock,
      fake,
      new TenantContextService(),
      // O aviso ao cliente esta atras do mesmo gate: um tick desligado nao
      // move dinheiro e, por consequencia, nao tem nada a avisar.
      {} as never,
    );
    await expect(service.tick()).resolves.toMatchObject({
      enabled: false,
      cancelled: 0,
      cyclesOpened: 0,
      chargesSucceeded: 0,
      chargesFailed: 0,
      suspended: 0,
    });
    expect(fake.calls).toBe(0);
  });

  it('tick com lifecycle ligado mas provider desabilitado continua um no-op', async () => {
    const service = new SubscriptionLifecycleService(
      {} as never,
      {} as never,
      configStub({ BILLING_LIFECYCLE_ENABLED: 'true' }),
      clock,
      new DisabledBillingChargeProvider(),
      new TenantContextService(),
      {} as never,
    );
    await expect(service.tick()).resolves.toMatchObject({ enabled: false });
  });

  it('changePlan falha alto quando o lifecycle esta desligado', async () => {
    const service = new SubscriptionLifecycleService(
      {} as never,
      {} as never,
      configStub({}),
      clock,
      new FakeBillingChargeProvider(),
      new TenantContextService(),
      {} as never,
    );
    await expect(
      service.changePlan({
        tenantId: 'tenant-1',
        actorId: 'actor-1',
        planCode: 'PREMIUM',
        idempotencyKey: 'change-0001',
      }),
    ).rejects.toMatchObject({ status: 503 });
  });
});
