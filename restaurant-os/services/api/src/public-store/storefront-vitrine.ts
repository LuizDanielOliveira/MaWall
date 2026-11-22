import { createHmac } from 'node:crypto';
import { CouponType } from '@prisma/client';
import type { CouponEligibility } from '../coupons/coupon-rules';

/**
 * =====================================================================
 * A VITRINE DA LOJA APP v5 — as regras PURAS, sem Prisma e sem Nest.
 * =====================================================================
 *
 * Tudo que decide "o que a vitrine mostra" e que nao precisa de banco mora
 * aqui, pelo mesmo motivo de `coupon-rules.ts` e `public-order-tracking.ts`:
 * a decisao e tomada em mais de um lugar (o payload anonimo da loja, a rota de
 * cupons publicos, o painel do dono) e duas copias divergem no primeiro mes.
 *
 * Os vocabularios fechados sao STRINGS com CHECK no banco (plano §3.1): um
 * valor novo num enum do Prisma derruba o cliente N-1 no meio do deploy em
 * ondas. Aqui eles viram constantes `as const` para o DTO e o servico
 * compartilharem a mesma lista — o banco recusa fora do CHECK (SQLSTATE 23514),
 * mas a mensagem dele nao serve a nenhum humano.
 */

export const HOME_VARIANTS = ['CAPA', 'PROMO'] as const;
export const PRODUCT_VARIANTS = ['PAGE', 'SHEET'] as const;
export const CHECKOUT_VARIANTS = ['SINGLE', 'STEPS'] as const;
export const SCHEDULE_SLOT_MINUTES = [15, 30, 60] as const;
/**
 * Aceite automatico NA ENTREGA: nunca, so a ja paga pelo link, ou toda.
 * Coluna `BranchSettings.publicOrderAutoAcceptDelivery`; quem decide com ela e
 * `PublicOrderInboxService.aceitarAutomaticamente`.
 */
export const AUTO_ACCEPT_DELIVERY_MODES = [
  'OFF',
  'PAID_ONLINE',
  'ALL',
] as const;

/** As nove chaves de gradiente do canvas aprovado (`G`, S:1038). */
export const VITRINE_GRADIENT_KEYS = [
  'fry',
  'ember',
  'shrimp',
  'beer',
  'soda',
  'broth',
  'flan',
  'mand',
  'sea',
] as const;

/**
 * Para onde um banner leva. `URL` NAO existe de proposito (D27): um link
 * externo saindo de uma pagina confiavel da loja e um salto de phishing pronto.
 * `SCREEN` aponta para uma TELA da propria loja, e so duas sao aceitas.
 */
export const BANNER_TARGET_KINDS = [
  'PRODUCT',
  'CATEGORY',
  'COUPON',
  'BUILDER',
  'SCREEN',
  'NONE',
] as const;
export const STORY_TARGET_KINDS = ['PRODUCT', 'CATEGORY'] as const;
export const SCREEN_TARGETS = ['coupons', 'orders'] as const;

export const MAX_BANNERS_PER_BRANCH = 6;
export const MAX_STORIES_PER_BRANCH = 8;
export const MAX_UPSELL_PRODUCTS = 6;

export type HomeVariant = (typeof HOME_VARIANTS)[number];
export type ProductVariant = (typeof PRODUCT_VARIANTS)[number];
export type CheckoutVariant = (typeof CHECKOUT_VARIANTS)[number];
export type AutoAcceptDeliveryMode =
  (typeof AUTO_ACCEPT_DELIVERY_MODES)[number];
export type VitrineGradientKey = (typeof VITRINE_GRADIENT_KEYS)[number];
export type BannerTargetKind = (typeof BANNER_TARGET_KINDS)[number];
export type StoryTargetKind = (typeof STORY_TARGET_KINDS)[number];

/**
 * EMOJI: ate 4 pontos de codigo, e cada um precisa ser pictografico, componente
 * de emoji (tom de pele, seletor de variacao, teclado) ou o ZWJ que cola a
 * familia. Nada mais.
 *
 * POR QUE TAO ESTRITO. O campo sai numa rota ANONIMA, dentro de um `<span>` da
 * loja. Os controles bidirecionais (U+202A–U+202E, U+2066–U+2069) invertem a
 * leitura do texto vizinho — o titulo do banner, o preco —, e uma letra comum
 * aqui seria um segundo campo de texto livre que ninguem sanitiza como texto.
 * O que nao e emoji e recusado, e nao "limpo": limpar em silencio ensinaria o
 * dono a digitar qualquer coisa e ver outra coisa publicada.
 */
const EMOJI_MAX_CODE_POINTS = 4;
const EMOJI_ALLOWED = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|‍)$/u;
const BIDI_CONTROLS = /[‪-‮⁦-⁩]/u;

export function storefrontEmojiProblem(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) {
    return 'Escolha um emoji.';
  }
  if (BIDI_CONTROLS.test(value)) {
    return 'O emoji nao pode carregar caracteres de controle de direcao.';
  }
  const points = Array.from(value);
  if (points.length > EMOJI_MAX_CODE_POINTS) {
    return `Use um emoji so (ate ${EMOJI_MAX_CODE_POINTS} pontos de codigo).`;
  }
  // Um emoji precisa ter ao menos um pictograma; so componentes (um tom de
  // pele solto, um ZWJ) nao desenham nada e passariam como "vazio invisivel".
  if (!points.some((point) => /\p{Extended_Pictographic}/u.test(point))) {
    return 'Isso nao e um emoji.';
  }
  for (const point of points) {
    if (!EMOJI_ALLOWED.test(point)) {
      return 'Isso nao e um emoji.';
    }
  }
  return null;
}

/**
 * A REFERENCIA OPACA DO TENANT — o que a loja usa para separar a memoria de um
 * restaurante da do outro no MESMO aparelho, sem nunca ver o id.
 *
 * HMAC com a chave do keyring da loja (a mesma do token de acompanhamento), e
 * nao um hash puro: um hash de uuid e reversivel por dicionario para quem ja
 * conhece um uuid, e o id do tenant e chave de tudo neste sistema. 22
 * caracteres base64url = 128 bits, o bastante para nao colidir entre todos os
 * restaurantes que este produto vai ter.
 */
export function tenantRefOf(tenantId: string, secret: string): string {
  return createHmac('sha256', secret)
    .update(`tenant-ref:${tenantId}`)
    .digest('base64url')
    .slice(0, 22);
}

/** Dentro da janela `[startsAt, endsAt)`? Datas nulas nao limitam. */
export function isLiveWindow(
  now: Date,
  window: { startsAt: Date | null; endsAt: Date | null },
): boolean {
  if (window.startsAt && now.getTime() < window.startsAt.getTime()) {
    return false;
  }
  if (window.endsAt && now.getTime() >= window.endsAt.getTime()) return false;
  return true;
}

/**
 * O selo "novo" do card. `newBadgeDays = 0` desliga; fora disso o produto e
 * novo enquanto `createdAt` estiver dentro da janela.
 */
export function isNewProduct(
  createdAt: Date,
  now: Date,
  newBadgeDays: number,
): boolean {
  if (!Number.isFinite(newBadgeDays) || newBadgeDays <= 0) return false;
  return now.getTime() - createdAt.getTime() < newBadgeDays * 86_400_000;
}

/** O cupom como o banco o guarda, no recorte que estas regras leem. */
export type PublicCouponRow = {
  code: string;
  type: CouponType;
  active: boolean;
  isPublic: boolean;
  isWelcome: boolean;
  firstOrderOnly: boolean;
  headline: string | null;
  description: string | null;
  percentOff: number | null;
  amountOffCents: number | null;
  minSubtotalCents: number;
  appliesToPickup: boolean;
  appliesToDelivery: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
  maxRedemptions: number;
  redeemedCount: number;
  maxRedemptionsPerPhone: number;
  storeCustomerAccountId: string | null;
};

/**
 * O que a rota anonima de cupons publica. Lista FECHADA (S-05): nunca `id`,
 * nunca `maxRedemptions`, `redeemedCount` ou `maxRedemptionsPerPhone` — o
 * contador publicado e um placar de quanto falta para a promocao acabar, e o
 * teto por telefone ensina exatamente quantas vezes vale burlar.
 */
export type PublicCoupon = {
  code: string;
  headline: string;
  description: string | null;
  type: CouponType;
  percentOff: number | null;
  amountOffCents: number | null;
  minSubtotalCents: number;
  appliesToPickup: boolean;
  appliesToDelivery: boolean;
  endsAt: string | null;
  isWelcome: boolean;
  firstOrderOnly: boolean;
  /**
   * SO COM SESSAO DE CONTA (02/10/2026): a situacao DESTA conta diante do
   * cupom — `FIRST_ORDER_USED` e `LIMIT_REACHED` viram cartao apagado com a
   * frase do motivo e sem "Aplicar". Ausente na lista anonima, que continua
   * cacheavel e identica para todo visitante; com sessao a resposta sai
   * `private, no-store` (ver `PublicCatalogController.couponsOf`).
   */
  eligibility?: CouponEligibility;
};

/**
 * Publicavel AGORA? Publico, ativo, na janela, sem dono (um cupom preso a uma
 * conta e do cliente, nao da vitrine) e com teto ainda nao esgotado — anunciar
 * uma promocao que o envio vai recusar por `GLOBAL_CAP` e o pior desfecho.
 */
export function isPubliclyListable(row: PublicCouponRow, now: Date): boolean {
  if (!row.isPublic || !row.active) return false;
  if (row.storeCustomerAccountId !== null) return false;
  if (!isLiveWindow(now, row)) return false;
  if (row.maxRedemptions > 0 && row.redeemedCount >= row.maxRedemptions) {
    return false;
  }
  return true;
}

export function projectPublicCoupon(row: PublicCouponRow): PublicCoupon {
  return {
    code: row.code,
    // `headline` e obrigatoria para cupom publico (regra do cadastro); o `??`
    // e so a rede para uma linha antiga escrita antes da regra existir.
    headline: row.headline ?? row.code,
    description: row.description,
    type: row.type,
    percentOff: row.percentOff,
    amountOffCents: row.amountOffCents,
    minSubtotalCents: row.minSubtotalCents,
    appliesToPickup: row.appliesToPickup,
    appliesToDelivery: row.appliesToDelivery,
    endsAt: row.endsAt ? row.endsAt.toISOString() : null,
    isWelcome: row.isWelcome,
    firstOrderOnly: row.firstOrderOnly,
  };
}

/** O cupom de boas-vindas como o cabecalho da loja o anuncia (linha 7 do canvas). */
export type WelcomeCoupon = {
  code: string;
  headline: string;
  percentOff: number | null;
  amountOffCents: number | null;
  minSubtotalCents: number;
  endsAt: string | null;
  firstOrderOnly: boolean;
};

export function projectWelcomeCoupon(row: PublicCouponRow): WelcomeCoupon {
  return {
    code: row.code,
    headline: row.headline ?? row.code,
    percentOff: row.percentOff,
    amountOffCents: row.amountOffCents,
    minSubtotalCents: row.minSubtotalCents,
    endsAt: row.endsAt ? row.endsAt.toISOString() : null,
    firstOrderOnly: row.firstOrderOnly,
  };
}

/**
 * "FRETE GRATIS ACIMA DE X" DERIVADO do motor de cupons (D11), e nao de uma
 * segunda tabela de taxa. O numero publicado e o MENOR piso entre os cupons
 * automaticos vivos — os que valem para todo mundo (`maxRedemptionsPerPhone 0`,
 * sem dono) e ainda nao esgotaram. Sem nenhum, `null`: a tela nao promete.
 */
export function deriveFreeAboveCents(
  rows: ReadonlyArray<
    Pick<
      PublicCouponRow,
      | 'type'
      | 'active'
      | 'appliesToDelivery'
      | 'minSubtotalCents'
      | 'startsAt'
      | 'endsAt'
      | 'maxRedemptions'
      | 'redeemedCount'
      | 'maxRedemptionsPerPhone'
      | 'storeCustomerAccountId'
    >
  >,
  now: Date,
): number | null {
  let floor: number | null = null;
  for (const row of rows) {
    if (row.type !== CouponType.FREE_SHIPPING) continue;
    if (!row.active || !row.appliesToDelivery) continue;
    if (row.maxRedemptionsPerPhone !== 0) continue;
    if (row.storeCustomerAccountId !== null) continue;
    if (!isLiveWindow(now, row)) continue;
    if (row.maxRedemptions > 0 && row.redeemedCount >= row.maxRedemptions) {
      continue;
    }
    if (floor === null || row.minSubtotalCents < floor) {
      floor = row.minSubtotalCents;
    }
  }
  return floor;
}

/**
 * A NOTA DA LOJA vem do agregado MATERIALIZADO (`publicRatingSum/Count`, S-14),
 * nunca recalculada das avaliacoes vivas — elas morrem com o ticket aos 180 d e
 * a media recalculada derivaria. Publicada so quando o dono ligou e ha reviews
 * suficientes: uma media de duas avaliacoes e ruido com cara de veredito.
 */
export function ratingOf(input: {
  showRating: boolean;
  minReviews: number;
  sum: number;
  count: number;
}): { average: number; count: number } | null {
  if (!input.showRating) return null;
  if (input.count <= 0 || input.count < Math.max(1, input.minReviews)) {
    return null;
  }
  return {
    average: Math.round((input.sum / input.count) * 10) / 10,
    count: input.count,
  };
}

/** Os niveis do clube como o payload os publica; JSON invalido vira lista vazia. */
export type LoyaltyLevel = { name: string; minPoints: number };

export function loyaltyLevelsOf(raw: unknown): LoyaltyLevel[] {
  if (!Array.isArray(raw)) return [];
  const levels: LoyaltyLevel[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const name = (entry as { name?: unknown }).name;
    const minPoints = (entry as { minPoints?: unknown }).minPoints;
    if (typeof name !== 'string' || typeof minPoints !== 'number') continue;
    if (!Number.isFinite(minPoints) || minPoints < 0) continue;
    levels.push({ name: name.slice(0, 16), minPoints: Math.trunc(minPoints) });
  }
  return levels.sort((a, b) => a.minPoints - b.minPoints);
}

/**
 * A janela de agendamento como a loja a le. `slotMinutes` fora do vocabulario
 * (linha antiga, escrita a mao) cai em 30 — o default do schema. `enabled`
 * ausente cai em `false`, o default do schema desde 03/10/2026 (R4): o
 * agendamento saiu da loja, e e esta funcao que o servidor consulta antes de
 * aceitar `scheduledFor`.
 */
export function publicScheduleOf(settings: {
  publicScheduleEnabled?: boolean | null;
  publicScheduleMinLeadMinutes?: number | null;
  publicScheduleMaxDays?: number | null;
  publicScheduleSlotMinutes?: number | null;
}): {
  enabled: boolean;
  minLeadMinutes: number;
  maxDays: number;
  slotMinutes: number;
} {
  const slot = settings.publicScheduleSlotMinutes ?? 30;
  return {
    enabled: settings.publicScheduleEnabled ?? false,
    minLeadMinutes: settings.publicScheduleMinLeadMinutes ?? 30,
    maxDays: settings.publicScheduleMaxDays ?? 7,
    slotMinutes: (SCHEDULE_SLOT_MINUTES as readonly number[]).includes(slot)
      ? slot
      : 30,
  };
}

/** Um banner ou story como o payload anonimo os publica. */
export type PublicBanner = {
  id: string;
  eyebrow: string | null;
  title: string;
  subtitle: string | null;
  imageUrl: string | null;
  focalX: number | null;
  focalY: number | null;
  gradientKey: string | null;
  emoji: string | null;
  targetKind: string;
  targetRef: string | null;
};

export type PublicStory = {
  id: string;
  label: string;
  imageUrl: string | null;
  gradientKey: string | null;
  emoji: string | null;
  targetKind: string;
  targetRef: string;
};

/**
 * Onde um banner/story leva — o ALVO precisa casar com o tipo.
 *
 * `BUILDER` e `NONE` nao levam a lugar nenhum e nao aceitam referencia;
 * `SCREEN` aceita exatamente duas telas; os outros exigem uma referencia (id de
 * produto/categoria ou codigo de cupom) que o servico confere contra o banco.
 * A recusa aqui e legivel; a do CHECK do banco, nao.
 */
export function vitrineTargetProblem(input: {
  targetKind: string;
  targetRef: string | null;
  allowed: readonly string[];
}): string | null {
  if (!input.allowed.includes(input.targetKind)) {
    return `Destino desconhecido: ${input.targetKind}.`;
  }
  const ref = input.targetRef?.trim() ?? '';
  if (input.targetKind === 'BUILDER' || input.targetKind === 'NONE') {
    return ref.length > 0 ? 'Este destino nao leva referencia.' : null;
  }
  if (ref.length === 0) return 'Informe para onde o destaque leva.';
  if (
    input.targetKind === 'SCREEN' &&
    !(SCREEN_TARGETS as readonly string[]).includes(ref)
  ) {
    return `Tela desconhecida: use ${SCREEN_TARGETS.join(' ou ')}.`;
  }
  return null;
}

/**
 * Imagem OU (gradiente + emoji): um destaque sem nenhuma das duas formas sai
 * como um retangulo vazio na loja, e com as duas a tela nao sabe qual mostrar.
 */
export function vitrineArtProblem(input: {
  imageUrl: string | null;
  gradientKey: string | null;
  emoji: string | null;
}): string | null {
  const hasImage = Boolean(input.imageUrl);
  const hasGradient = Boolean(input.gradientKey);
  if (hasImage && (hasGradient || input.emoji)) {
    return 'Escolha entre imagem ou gradiente com emoji — nao os dois.';
  }
  if (!hasImage && !hasGradient) {
    return 'Escolha uma imagem ou um gradiente para o destaque.';
  }
  if (
    hasGradient &&
    !(VITRINE_GRADIENT_KEYS as readonly string[]).includes(input.gradientKey!)
  ) {
    return `Gradiente desconhecido: use ${VITRINE_GRADIENT_KEYS.join(', ')}.`;
  }
  if (hasGradient && !input.emoji) {
    return 'O gradiente precisa de um emoji por cima.';
  }
  if (input.emoji) {
    const problem = storefrontEmojiProblem(input.emoji);
    if (problem) return problem;
  }
  return null;
}
