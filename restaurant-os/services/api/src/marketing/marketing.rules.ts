import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Coupon } from '@prisma/client';
import { MAX_PUBLIC_ORDER_CENTS } from '@restaurant-os/money-core';
import { isISO8601 } from 'class-validator';
import type {
  CreateMarketingCampaignDto,
  UpdateMarketingCampaignDto,
} from './marketing.dto';
import {
  MARKETING_CHANNELS,
  MARKETING_OBJECTIVES,
  MARKETING_TONES,
  type MarketingCoupon,
  type MarketingKit,
  type MarketingPlan,
  type MarketingProduct,
  type MarketingStore,
} from './marketing.types';

export type MarketingCreative = { headline: string; opening: string };
export const english = (store: Pick<MarketingStore, 'locale'>) =>
  store.locale.startsWith('en');

export function marketingText(value: string): string {
  return value
    .normalize('NFC')
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ')
    .trim();
}

export function marketingMoney(
  cents: number,
  store: Pick<MarketingStore, 'locale' | 'currency'>,
): string {
  if (
    !Number.isSafeInteger(cents) ||
    cents < 0 ||
    cents > MAX_PUBLIC_ORDER_CENTS
  ) {
    throw new BadRequestException({
      code: 'MARKETING_PRICE_INVALID',
      message: 'Preço do catálogo indisponível para divulgação.',
    });
  }
  return new Intl.NumberFormat(store.locale, {
    style: 'currency',
    currency: store.currency,
  }).format(cents / 100);
}

function instant(value: string | null | undefined, field: string): Date | null {
  if (value === undefined || value === null) return null;
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/u.test(
      value,
    ) ||
    !isISO8601(value, { strict: true })
  ) {
    throw new BadRequestException({
      code: 'MARKETING_WINDOW_INVALID',
      message: `${field}: informe data e fuso horário.`,
    });
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()))
    throw new BadRequestException('Data inválida.');
  return date;
}

export function validateMarketingWindow(
  plan: Pick<MarketingPlan, 'startsAt' | 'endsAt'>,
  now: Date,
): void {
  const { startsAt, endsAt } = plan;
  if (
    (startsAt && endsAt && startsAt >= endsAt) ||
    (endsAt && endsAt <= now) ||
    (startsAt && startsAt.getTime() > now.getTime() + 366 * 86_400_000) ||
    (endsAt && endsAt.getTime() > now.getTime() + 366 * 86_400_000)
  ) {
    throw new BadRequestException({
      code: 'MARKETING_WINDOW_INVALID',
      message:
        'A janela deve terminar no futuro, após o início e em até um ano.',
    });
  }
}

export function marketingPlan(
  dto: CreateMarketingCampaignDto | UpdateMarketingCampaignDto,
  current: MarketingPlan | null,
  now = new Date(),
): MarketingPlan {
  const objective = dto.objective ?? current?.objective;
  const channel = dto.channel ?? current?.channel;
  const tone = dto.tone ?? current?.tone ?? 'friendly';
  const productId = dto.productId ?? current?.productId;
  if (
    !MARKETING_OBJECTIVES.includes(objective!) ||
    !MARKETING_CHANNELS.includes(channel!) ||
    !MARKETING_TONES.includes(tone) ||
    !productId
  ) {
    throw new BadRequestException({
      code: 'MARKETING_PLAN_INVALID',
      message: 'Escolha objetivo, produto e canal válidos.',
    });
  }
  const startsAt =
    dto.startsAt === undefined
      ? (current?.startsAt ?? null)
      : instant(dto.startsAt, 'Início');
  const endsAt =
    dto.endsAt === undefined
      ? (current?.endsAt ?? null)
      : instant(dto.endsAt, 'Fim');
  validateMarketingWindow({ startsAt, endsAt }, now);
  const quantityLimit =
    dto.quantityLimit === undefined
      ? (current?.quantityLimit ?? null)
      : dto.quantityLimit;
  if (
    quantityLimit !== null &&
    (!Number.isInteger(quantityLimit) ||
      quantityLimit < 1 ||
      quantityLimit > 10_000)
  )
    throw new BadRequestException('Limite planejado inválido.');
  const title = dto.title === undefined ? (current?.title ?? '') : dto.title;
  const brief = dto.brief === undefined ? (current?.brief ?? '') : dto.brief;
  if (
    typeof title !== 'string' ||
    title.length > 100 ||
    typeof brief !== 'string' ||
    brief.length > 500
  )
    throw new BadRequestException('Título ou orientação inválidos.');
  return {
    title: marketingText(title),
    objective: objective!,
    productId,
    couponId:
      dto.couponId === undefined ? (current?.couponId ?? null) : dto.couponId,
    channel: channel!,
    tone,
    startsAt,
    endsAt,
    quantityLimit,
    brief: marketingText(brief),
  };
}

export function eligibleMarketingCoupon(coupon: Coupon, now: Date): boolean {
  return (
    coupon.active &&
    !coupon.storeCustomerAccountId &&
    !coupon.rewardProductId &&
    (!coupon.endsAt || coupon.endsAt > now) &&
    (coupon.maxRedemptions === 0 ||
      coupon.redeemedCount < coupon.maxRedemptions) &&
    (coupon.appliesToPickup || coupon.appliesToDelivery) &&
    ((coupon.type === 'PERCENT' &&
      Number.isInteger(coupon.percentOff) &&
      coupon.percentOff! >= 1 &&
      coupon.percentOff! <= 100) ||
      (coupon.type === 'FIXED' &&
        Number.isSafeInteger(coupon.amountOffCents) &&
        coupon.amountOffCents! > 0 &&
        coupon.amountOffCents! <= MAX_PUBLIC_ORDER_CENTS) ||
      coupon.type === 'FREE_SHIPPING')
  );
}

export function compatibleCouponWindow(
  plan: MarketingPlan,
  coupon: Coupon,
  now: Date,
): boolean {
  const start = plan.startsAt ?? now;
  return (
    (!coupon.startsAt || start >= coupon.startsAt) &&
    (!coupon.endsAt || (plan.endsAt !== null && plan.endsAt <= coupon.endsAt))
  );
}

function formattedDate(date: Date, store: MarketingStore): string {
  return new Intl.DateTimeFormat(store.locale, {
    timeZone: store.timeZone,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
}

export function couponForMarketing(
  coupon: Coupon,
  store: MarketingStore,
): MarketingCoupon {
  const en = english(store);
  const benefit =
    coupon.type === 'PERCENT'
      ? `${coupon.percentOff}% ${en ? 'off the order' : 'de desconto no pedido'}`
      : coupon.type === 'FIXED'
        ? `${marketingMoney(coupon.amountOffCents!, store)} ${en ? 'off the order' : 'de desconto no pedido'}`
        : en
          ? 'Free delivery fee'
          : 'Desconto da taxa de entrega';
  const terms = [
    benefit,
    coupon.minSubtotalCents > 0
      ? `${en ? 'Minimum items subtotal' : 'Subtotal mínimo de itens'}: ${marketingMoney(coupon.minSubtotalCents, store)}`
      : null,
    coupon.firstOrderOnly
      ? en
        ? 'First accepted order at this store only; verified identity required'
        : 'Somente primeiro pedido aceito nesta loja; exige identidade confirmada'
      : null,
    coupon.appliesToDelivery && coupon.appliesToPickup
      ? en
        ? 'Delivery or pickup'
        : 'Entrega ou retirada'
      : coupon.appliesToDelivery
        ? en
          ? 'Delivery only'
          : 'Somente entrega'
        : en
          ? 'Pickup only'
          : 'Somente retirada',
    coupon.maxRedemptions > 0
      ? `${en ? 'Total redemption limit' : 'Limite total de usos'}: ${coupon.maxRedemptions}`
      : null,
    coupon.maxRedemptionsPerPhone > 0
      ? `${en ? 'Uses per verified phone' : 'Usos por telefone confirmado'}: ${coupon.maxRedemptionsPerPhone}`
      : null,
    coupon.startsAt
      ? `${en ? 'From' : 'A partir de'} ${formattedDate(coupon.startsAt, store)}`
      : null,
    coupon.endsAt
      ? `${en ? 'Until' : 'Até'} ${formattedDate(coupon.endsAt, store)}`
      : null,
    coupon.description ? marketingText(coupon.description) : null,
    en
      ? 'Eligibility and available uses are checked at checkout. Cannot be combined with another coupon.'
      : 'Elegibilidade e saldo de usos são conferidos no checkout. Não cumulativo com outro cupom.',
  ]
    .filter(Boolean)
    .join('. ');
  return {
    id: coupon.id,
    code: coupon.code,
    type: coupon.type,
    headline: coupon.headline,
    terms,
    startsAt: coupon.startsAt?.toISOString() ?? null,
    endsAt: coupon.endsAt?.toISOString() ?? null,
    remainingUses: coupon.maxRedemptions
      ? Math.max(0, coupon.maxRedemptions - coupon.redeemedCount)
      : null,
  };
}

/** A revision of the advertised facts, never a reservation of price or inventory. */
export function marketingFactsHash(
  product: MarketingProduct,
  coupon: MarketingCoupon | null,
  store: MarketingStore,
): string {
  const couponTerms = coupon ? { ...coupon, remainingUses: null } : null;
  const display = {
    name: store.name,
    publicUrl: store.publicUrl,
    currency: store.currency,
    locale: store.locale,
    timeZone: store.timeZone,
  };
  return createHash('sha256')
    .update(JSON.stringify({ product, coupon: couponTerms, display }))
    .digest('hex');
}

export function buildMarketingKit(
  plan: MarketingPlan,
  product: MarketingProduct,
  coupon: MarketingCoupon | null,
  store: MarketingStore,
  shareUrl: string | null,
  creative: MarketingCreative | null,
): MarketingKit {
  const en = english(store);
  const angle =
    plan.tone === 'direct'
      ? 'direct'
      : plan.tone === 'playful'
        ? 'occasion'
        : 'invitation';
  const opening =
    creative?.opening ??
    (angle === 'direct'
      ? en
        ? 'Your next order starts here.'
        : 'Seu próximo pedido começa aqui.'
      : angle === 'occasion'
        ? en
          ? 'Make room for a tasty break.'
          : 'Que tal uma pausa para comer bem?'
        : en
          ? 'Take a look at what we have for you.'
          : 'Olha o que temos para você.');
  const objective = {
    product: en ? 'Discover' : 'Conheça',
    quiet_hours: en ? 'Plan your next order' : 'Planeje seu próximo pedido',
    launch: en
      ? 'A menu highlight to discover'
      : 'Um destaque do cardápio para conhecer',
    combo: en ? 'Choose your combo' : 'Escolha seu combo',
    return: en ? 'A reason to come back' : 'Um convite para voltar',
    promotion: en ? 'Check out this offer' : 'Confira esta oferta',
  }[plan.objective];
  const headline = creative?.headline ?? `${objective}: ${product.name}`;
  const price = `${product.name} — ${product.priceLabel}.`;
  const window = [
    plan.startsAt
      ? `${en ? 'From' : 'De'} ${formattedDate(plan.startsAt, store)}`
      : null,
    plan.endsAt
      ? `${en ? 'until' : 'até'} ${formattedDate(plan.endsAt, store)}`
      : null,
  ]
    .filter(Boolean)
    .join(' ');
  const callToAction = en
    ? 'See the menu and check availability.'
    : 'Veja o cardápio e confira a disponibilidade.';
  const couponText = coupon
    ? `${en ? 'Coupon' : 'Cupom'} ${coupon.code}: ${coupon.terms}`
    : '';
  const caption = [opening, price, couponText, window, callToAction, shareUrl]
    .filter(Boolean)
    .join('\n\n');
  return {
    headline,
    caption,
    shortText: [price, couponText, window, callToAction, shareUrl]
      .filter(Boolean)
      .join('\n'),
    callToAction,
    artBrief: en
      ? `Use the store's real photo of ${product.name}, readable title and the exact catalog price (${product.priceLabel}). Keep coupon terms separate. Do not invent ingredients, discounts, stock or delivery promises.`
      : `Use a foto real de ${product.name} da loja, título legível e o preço exato do catálogo (${product.priceLabel}). Separe as condições do cupom. Não invente ingredientes, descontos, estoque ou promessa de entrega.`,
    source: creative ? 'ai' : 'deterministic',
  };
}
