import { SubscriptionStatus } from '@prisma/client';
import { BILLING_CYCLE_DAYS } from './commercial.types';
import {
  DEFAULT_REACTIVATION_DAYS,
  isGrantingState,
  isSubscriptionEffective,
  reactivationPeriodEnd,
  subscriptionAccess,
  type SubscriptionAccessInput,
} from './subscription-access';

const NOW = new Date('2026-08-15T12:00:00.000Z');

function days(count: number) {
  return new Date(NOW.getTime() + count * 24 * 60 * 60_000);
}

function subscription(
  overrides: Partial<SubscriptionAccessInput> = {},
): SubscriptionAccessInput {
  return {
    status: SubscriptionStatus.ACTIVE,
    startsAt: days(-60),
    currentPeriodStart: days(-10),
    currentPeriodEnd: days(20),
    trialEndsAt: null,
    graceEndsAt: null,
    ...overrides,
  };
}

describe('Portao de acesso da assinatura', () => {
  it('abre para assinatura ativa dentro do periodo', () => {
    expect(subscriptionAccess(subscription(), NOW)).toEqual({
      effective: true,
      state: 'ACTIVE',
      blockedBy: null,
      blockedAt: null,
      repairable: true,
    });
  });

  it('fecha com periodo vencido e aponta o campo que reprovou', () => {
    const expired = subscription({
      currentPeriodStart: days(-40),
      currentPeriodEnd: days(-1),
    });
    expect(subscriptionAccess(expired, NOW)).toEqual({
      effective: false,
      state: 'PERIOD_EXPIRED',
      blockedBy: 'currentPeriodEnd',
      blockedAt: days(-1),
      repairable: true,
    });
  });

  it('trata trial vigente e trial vencido como estados distintos', () => {
    const live = subscription({
      status: SubscriptionStatus.TRIAL,
      trialEndsAt: days(5),
    });
    expect(subscriptionAccess(live, NOW)).toMatchObject({
      effective: true,
      state: 'TRIAL',
    });

    const over = subscription({
      status: SubscriptionStatus.TRIAL,
      trialEndsAt: days(-2),
    });
    expect(subscriptionAccess(over, NOW)).toMatchObject({
      effective: false,
      state: 'TRIAL_EXPIRED',
      blockedBy: 'trialEndsAt',
      blockedAt: days(-2),
      repairable: true,
    });
  });

  it('sustenta o acesso na carencia mesmo com o periodo ja vencido', () => {
    const inGrace = subscription({
      status: SubscriptionStatus.PAST_DUE,
      currentPeriodEnd: days(-3),
      graceEndsAt: days(4),
    });
    expect(subscriptionAccess(inGrace, NOW)).toMatchObject({
      effective: true,
      state: 'GRACE',
    });

    const graceOver = subscription({
      status: SubscriptionStatus.PAST_DUE,
      currentPeriodEnd: days(-3),
      graceEndsAt: days(-1),
    });
    expect(subscriptionAccess(graceOver, NOW)).toMatchObject({
      effective: false,
      state: 'GRACE_EXPIRED',
      blockedBy: 'graceEndsAt',
      repairable: true,
    });
  });

  it('suspensa e reparavel; cancelada e terminal', () => {
    expect(
      subscriptionAccess(
        subscription({ status: SubscriptionStatus.SUSPENDED }),
        NOW,
      ),
    ).toMatchObject({
      effective: false,
      state: 'SUSPENDED',
      blockedBy: 'status',
      repairable: true,
    });
    expect(
      subscriptionAccess(
        subscription({ status: SubscriptionStatus.CANCELLED }),
        NOW,
      ),
    ).toMatchObject({
      effective: false,
      state: 'CANCELLED',
      blockedBy: 'status',
      // Terminal: reabrir cria assinatura nova, nunca conserta esta.
      repairable: false,
    });
  });

  it('nao concede acesso a assinatura que ainda nao comecou', () => {
    expect(
      subscriptionAccess(
        subscription({ startsAt: days(2), currentPeriodStart: days(2) }),
        NOW,
      ),
    ).toMatchObject({
      effective: false,
      state: 'NOT_STARTED',
      blockedBy: 'startsAt',
      repairable: true,
    });
  });

  it('mantem effective e state coerentes em toda a matriz de estados', () => {
    const matrix: SubscriptionAccessInput[] = [
      subscription(),
      subscription({ currentPeriodEnd: days(-1) }),
      subscription({ status: SubscriptionStatus.TRIAL, trialEndsAt: days(3) }),
      subscription({ status: SubscriptionStatus.TRIAL, trialEndsAt: days(-3) }),
      subscription({ status: SubscriptionStatus.TRIAL, trialEndsAt: null }),
      subscription({
        status: SubscriptionStatus.TRIAL,
        trialEndsAt: days(3),
        currentPeriodEnd: days(-1),
      }),
      subscription({
        status: SubscriptionStatus.PAST_DUE,
        graceEndsAt: days(1),
      }),
      subscription({
        status: SubscriptionStatus.PAST_DUE,
        graceEndsAt: days(-1),
      }),
      subscription({ status: SubscriptionStatus.PAST_DUE, graceEndsAt: null }),
      subscription({ status: SubscriptionStatus.SUSPENDED }),
      subscription({ status: SubscriptionStatus.CANCELLED }),
      subscription({ startsAt: days(1), currentPeriodStart: days(1) }),
      subscription({ currentPeriodStart: days(1) }),
    ];

    for (const entry of matrix) {
      const access = subscriptionAccess(entry, NOW);
      // O rotulo nunca pode contradizer a autoridade.
      expect(access.effective).toBe(isGrantingState(access.state));
      expect(access.effective).toBe(isSubscriptionEffective(entry, NOW));
      // Bloqueio sem motivo seria um "nao" sem caminho de volta.
      expect(access.effective || access.blockedBy !== null).toBe(true);
    }
  });
});

describe('Periodo concedido pela reativacao', () => {
  it('usa a janela padrao quando nada e pedido', () => {
    expect(
      reactivationPeriodEnd({ now: NOW, currentPeriodEnd: days(-5) }),
    ).toEqual(days(DEFAULT_REACTIVATION_DAYS));
  });

  it('NUNCA encurta o que a conta ja tinha', () => {
    // Assinatura suspensa com periodo pago ate +90 dias: reativar nao pode
    // cortar 60 dias do cliente para caber na janela padrao.
    expect(
      reactivationPeriodEnd({ now: NOW, currentPeriodEnd: days(90) }),
    ).toEqual(days(90));
    expect(
      reactivationPeriodEnd({
        now: NOW,
        currentPeriodEnd: days(90),
        requestedPeriodEnd: days(10),
      }),
    ).toEqual(days(90));
  });

  it('honra um fim de periodo pedido quando ele alarga a janela', () => {
    expect(
      reactivationPeriodEnd({
        now: NOW,
        currentPeriodEnd: days(-5),
        requestedPeriodEnd: days(45),
      }),
    ).toEqual(days(45));
  });

  it('mantem a janela padrao colada ao ciclo de faturamento', () => {
    expect(DEFAULT_REACTIVATION_DAYS).toBe(BILLING_CYCLE_DAYS);
  });
});
