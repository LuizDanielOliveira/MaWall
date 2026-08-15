import { SubscriptionStatus } from '@prisma/client';
import { BILLING_CYCLE_DAYS } from './commercial.types';
import {
  settledPeriod,
  settleSubscriptionAfterPayment,
} from './subscription-settlement';

const NOW = new Date('2026-08-15T12:00:00.000Z');
const DAY_MS = 24 * 60 * 60_000;

function day(offset: number) {
  return new Date(NOW.getTime() + offset * DAY_MS);
}

describe('settledPeriod — pagar nunca encurta nem tranca', () => {
  it('mantem a janela vigente quando a fatura cobre um ciclo ja encerrado', () => {
    // Cobranca em arrears: a fatura do mes passado paga hoje NAO pode jogar a
    // assinatura para uma janela vencida (era o bug de billing.service:454).
    expect(
      settledPeriod(
        { currentPeriodStart: day(-5), currentPeriodEnd: day(25) },
        { periodStart: day(-35), periodEnd: day(-5) },
        NOW,
      ),
    ).toEqual({
      currentPeriodStart: day(-5),
      currentPeriodEnd: day(25),
      advanced: false,
      shifted: false,
    });
  });

  it('pagar o ciclo seguinte adiantado estende o fim e preserva o inicio', () => {
    // Adotar o inicio da fatura (futuro) deixaria currentPeriodStart > agora e
    // a assinatura sairia do gate de efetividade: pagar trancaria a conta.
    expect(
      settledPeriod(
        { currentPeriodStart: day(-5), currentPeriodEnd: day(25) },
        { periodStart: day(25), periodEnd: day(55) },
        NOW,
      ),
    ).toEqual({
      currentPeriodStart: day(-5),
      currentPeriodEnd: day(55),
      advanced: true,
      shifted: false,
    });
  });

  it('avanca o par inteiro na virada normal do ciclo', () => {
    expect(
      settledPeriod(
        { currentPeriodStart: day(-30), currentPeriodEnd: NOW },
        { periodStart: NOW, periodEnd: day(30) },
        NOW,
      ),
    ).toEqual({
      currentPeriodStart: NOW,
      currentPeriodEnd: day(30),
      advanced: true,
      shifted: false,
    });
  });

  it('janela ja vencida passa a valer a partir do pagamento, pelo prazo pago', () => {
    // Conta suspensa ha dias quita a fatura do periodo vencido: o acesso vale
    // do pagamento em diante. Conta paga jamais fica trancada.
    expect(
      settledPeriod(
        { currentPeriodStart: day(-40), currentPeriodEnd: day(-10) },
        { periodStart: day(-40), periodEnd: day(-10) },
        NOW,
      ),
    ).toEqual({
      currentPeriodStart: NOW,
      currentPeriodEnd: day(30),
      advanced: false,
      shifted: true,
    });
  });

  it('sem periodo na fatura, usa o tamanho da janela que a assinatura tinha', () => {
    expect(
      settledPeriod(
        { currentPeriodStart: day(-47), currentPeriodEnd: day(-17) },
        { periodStart: null, periodEnd: null },
        NOW,
      ),
    ).toEqual({
      currentPeriodStart: NOW,
      currentPeriodEnd: day(30),
      advanced: false,
      shifted: true,
    });
  });

  it('cai no ciclo padrao quando nenhuma janela tem duracao util', () => {
    expect(
      settledPeriod(
        { currentPeriodStart: day(-10), currentPeriodEnd: day(-10) },
        { periodStart: null, periodEnd: null },
        NOW,
      ),
    ).toMatchObject({
      currentPeriodStart: NOW,
      currentPeriodEnd: day(BILLING_CYCLE_DAYS),
      shifted: true,
    });
  });
});

describe('settleSubscriptionAfterPayment — bloqueios sao declarados, nunca silenciosos', () => {
  function client(subscription: unknown, outstanding = 0) {
    const update = jest.fn();
    const count = jest.fn().mockResolvedValue(outstanding);
    return {
      tx: {
        tenantSubscription: {
          findFirst: jest.fn().mockResolvedValue(subscription),
          update,
        },
        billingInvoice: { count },
      },
      update,
      count,
    };
  }

  const suspended = {
    id: 'subscription-1',
    status: SubscriptionStatus.SUSPENDED,
    startsAt: day(-60),
    currentPeriodStart: day(-40),
    currentPeriodEnd: day(-10),
    trialEndsAt: null,
    graceEndsAt: null,
  };

  it('nao reativa assinatura CANCELADA e nao escreve nada', async () => {
    const { tx, update, count } = client({
      ...suspended,
      status: SubscriptionStatus.CANCELLED,
    });
    await expect(
      settleSubscriptionAfterPayment(tx as never, {
        tenantId: 'tenant-1',
        subscriptionId: 'subscription-1',
        invoicePeriod: { periodStart: day(-40), periodEnd: day(-10) },
        now: NOW,
      }),
    ).resolves.toMatchObject({
      reactivated: false,
      accessRestored: false,
      blockedBy: 'TERMINAL_STATUS',
    });
    expect(update).not.toHaveBeenCalled();
    expect(count).not.toHaveBeenCalled();
  });

  it('nao perdoa divida: fatura vencida em aberto bloqueia a reativacao', async () => {
    const { tx, update } = client(suspended, 1);
    await expect(
      settleSubscriptionAfterPayment(tx as never, {
        tenantId: 'tenant-1',
        subscriptionId: 'subscription-1',
        invoicePeriod: { periodStart: day(-40), periodEnd: day(-10) },
        now: NOW,
      }),
    ).resolves.toMatchObject({
      reactivated: false,
      accessRestored: false,
      blockedBy: 'OPEN_OVERDUE_INVOICE',
      statusBefore: SubscriptionStatus.SUSPENDED,
      statusAfter: SubscriptionStatus.SUSPENDED,
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('assinatura inexistente reporta o motivo em vez de estourar', async () => {
    const { tx, update } = client(null);
    await expect(
      settleSubscriptionAfterPayment(tx as never, {
        tenantId: 'tenant-1',
        subscriptionId: 'subscription-1',
        invoicePeriod: { periodStart: null, periodEnd: null },
        now: NOW,
      }),
    ).resolves.toMatchObject({
      blockedBy: 'SUBSCRIPTION_MISSING',
      accessRestored: false,
    });
    expect(update).not.toHaveBeenCalled();
  });
});
