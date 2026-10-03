import { NotFoundException } from '@nestjs/common';
import { MemoryQuoteQuotaStore } from '../common/quota-window.store';
import { CouponsService } from '../coupons/coupons.service';
import type { PrismaService } from '../database/prisma.service';
import {
  COUPON_REFUSAL_REASONS,
  CouponRefusalCountsService,
} from './coupon-refusal-counts.service';

/**
 * c4 (onda R1): "por que o cupom nao pegou?" — a recusa conta POR CUPOM e por
 * motivo, num contador do dia, sem nada da pessoa recusada.
 */
const ESCOPO = { tenantId: 'tenant-a', branchId: 'branch-a' };
const CUPOM = '11111111-1111-4111-8111-111111111111';

function montar(options: { cupomExiste?: boolean } = {}) {
  const prisma = {
    coupon: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          options.cupomExiste === false ? null : { id: CUPOM },
        ),
    },
  };
  const coupons = new CouponsService(prisma as unknown as PrismaService);
  const store = new MemoryQuoteQuotaStore();
  const counts = new CouponRefusalCountsService(
    prisma as unknown as PrismaService,
    coupons,
    store,
  );
  counts.onModuleInit();
  return { prisma, coupons, store, counts };
}

/** O contador e fire-and-forget: espera a fila de microtarefas esvaziar. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('CouponRefusalCountsService (c4)', () => {
  it('conta por motivo os dez motivos do contrato, e so eles', async () => {
    const { counts } = montar();
    expect([...COUPON_REFUSAL_REASONS].sort()).toEqual(
      [
        'NOT_FIRST_ORDER',
        'PER_PHONE_CAP',
        'BELOW_MINIMUM',
        'EXPIRED',
        'NOT_STARTED',
        'INACTIVE',
        'GLOBAL_CAP',
        'WRONG_FULFILLMENT',
        'QUOTE_STALE',
        'ACCOUNT_MISMATCH',
      ].sort(),
    );
    counts.count(ESCOPO, CUPOM, 'BELOW_MINIMUM');
    counts.count(ESCOPO, CUPOM, 'BELOW_MINIMUM');
    counts.count(ESCOPO, CUPOM, 'NOT_FIRST_ORDER');
    // Fora do contrato: nao conta (e nao quebra).
    counts.count(ESCOPO, CUPOM, 'MALFORMED');
    counts.count(ESCOPO, CUPOM, 'UNKNOWN');
    await settle();
    const result = await counts.refusals(ESCOPO, CUPOM, 7);
    expect(result.total).toBe(3);
    expect(result.days).toBe(7);
    expect(result.byReason).toMatchObject({
      BELOW_MINIMUM: 2,
      NOT_FIRST_ORDER: 1,
      GLOBAL_CAP: 0,
      QUOTE_STALE: 0,
    });
    expect(Object.keys(result.byReason).sort()).toEqual(
      [...COUPON_REFUSAL_REASONS].sort(),
    );
    // `since` e a meia-noite UTC do dia mais antigo da janela.
    expect(result.since).toMatch(/T00:00:00\.000Z$/);
    expect(Date.now() - Date.parse(result.since)).toBeLessThan(7 * 86_400_000);
  });

  it('a recusa do servico de cupom chega ao contador pelo anuncio, com o cupom', async () => {
    const { coupons, counts, prisma } = montar();
    // Cupom que existe e esta desligado: a cotacao recusa por INACTIVE.
    prisma.coupon.findFirst.mockResolvedValueOnce({
      id: CUPOM,
      code: 'BEMVINDO10',
      type: 'PERCENT',
      active: false,
      percentOff: 10,
      amountOffCents: null,
      minSubtotalCents: 0,
      startsAt: null,
      endsAt: null,
      maxRedemptions: 0,
      maxRedemptionsPerPhone: 0,
      redeemedCount: 0,
      appliesToPickup: true,
      appliesToDelivery: true,
      storeCustomerAccountId: null,
      firstOrderOnly: false,
      rewardProductId: null,
      isPublic: true,
    });
    await coupons.quoteCoupon(ESCOPO, {
      code: 'bemvindo10',
      fulfillment: 'PICKUP',
      subtotalCents: 5_000,
      deliveryFeeCents: 0,
    });
    // QUOTE_STALE e contado pelo codigo que a tela declarou.
    await coupons.reportRefusalByCode(ESCOPO, ' bemvindo10 ', 'QUOTE_STALE');
    await settle();
    await expect(counts.refusals(ESCOPO, CUPOM, 1)).resolves.toMatchObject({
      total: 2,
      days: 1,
      byReason: { INACTIVE: 1, QUOTE_STALE: 1 },
    });
  });

  it('cupom de outra filial (ou inexistente) responde 404, e o contador do vizinho nao vaza', async () => {
    const { counts } = montar({ cupomExiste: false });
    await expect(counts.refusals(ESCOPO, CUPOM, 7)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('falha aberta: um contador quebrado nunca vira erro na recusa nem na leitura', async () => {
    const { counts, store } = montar();
    jest.spyOn(store, 'reserve').mockRejectedValue(new Error('redis fora'));
    jest.spyOn(store, 'peek').mockRejectedValue(new Error('redis fora'));
    expect(() => counts.count(ESCOPO, CUPOM, 'EXPIRED')).not.toThrow();
    await settle();
    await expect(counts.refusals(ESCOPO, CUPOM, 3)).resolves.toMatchObject({
      total: 0,
      days: 3,
    });
  });

  it('a chave do contador nunca leva telefone, conta ou codigo — so tenant, cupom, dia e motivo', async () => {
    const { counts, store } = montar();
    const reserve = jest.spyOn(store, 'reserve');
    counts.count(ESCOPO, CUPOM, 'PER_PHONE_CAP');
    await settle();
    const [key, limit, windowMs] = reserve.mock.calls[0];
    expect(key).toMatch(
      /^coupon-refusals:v1:tenant-a:11111111-1111-4111-8111-111111111111:\d{8}:PER_PHONE_CAP$/,
    );
    expect(limit).toBeGreaterThan(1_000_000);
    expect(windowMs).toBe(8 * 86_400_000);
  });
});
