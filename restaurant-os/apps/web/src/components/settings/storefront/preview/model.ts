import type {
  CouponListPage,
  CouponSummary,
  Product,
  StorefrontBanner,
  StorefrontConfig,
  StorefrontGradientKey,
  StorefrontLoyalty,
  StorefrontLoyaltyInput,
  StorefrontLoyaltyRewardInput,
  StorefrontLoyaltyTeaser,
  StorefrontOpeningHours,
  StorefrontPublishedState,
  StorefrontStory,
} from "../../../../lib/api";
import {
  adminOpenState,
  type AdminOpenState,
} from "../../../../lib/storefront-availability";
import type {
  StorefrontPaymentMethod,
  StorefrontPaymentState,
} from "../../../../lib/storefront-payment-status";
import type { StorefrontPreviewScreen } from "../areas";
import type { StorefrontCampaignPreview } from "../engine-context";
import type { PreviewCouponDraft, WelcomeTestStep } from "../preview-bus";
import { couponExhaustedNow, WELCOME_STEP_SCREEN } from "../welcome/welcome-rules";

/*
 * O MODELO DA PREVIA (SPEC §7) — o que o celular desenha, montado de leituras
 * que o painel ja tem, sem inventar dado:
 *
 *  - o payload PUBLICO (`published`) quando a loja esta no ar e legivel: e o
 *    que o cliente ve de verdade (banners, stories, capacidades, presente);
 *  - antes disso (primeira vez, loja fora do ar, leitura falhou) o mesmo
 *    formato e montado a partir da configuracao e das listas do painel;
 *  - por cima vai o RASCUNHO: a configuracao com o rascunho (`view`), as
 *    fotos e campanhas em edicao e os objetos compostos abertos (cupom,
 *    programa do Clube, recompensa — `previewBus`).
 *
 * Puro e sem React: as telas so desenham, e o teste pode provar a conta do
 * cupom e a escolha de tela sem montar o celular.
 */

/**
 * Numeros de pedido de exemplo nas telas de acompanhar, avaliar e enviado.
 * Ficam aqui (e nao no texto traduzido) porque cerquilha seguida de quatro
 * digitos parece cor hexadecimal para os gates de cor; o texto recebe so o
 * numero.
 */
export const SAMPLE_ORDER = { track: 3714, rated: 3712, sent: 3715 } as const;

/** A ordem das 15 telas nas setas ‹ › (SPEC §7). */
export const PREVIEW_SCREENS: readonly StorefrontPreviewScreen[] = [
  "home",
  "welcome",
  "info",
  "product",
  "cart",
  "checkout",
  "register",
  "payment",
  "sent",
  "coupons",
  "account",
  "track",
  "rate",
  "table",
  "notfound",
];

export type PreviewProfile = "guest" | "member";
export type PreviewSim = "closed" | "paused" | null;

/**
 * A tela que acompanha o painel aberto. O registro (`areas.ts`) da o padrao;
 * aqui entram os refinamentos que dependem do que esta aberto DENTRO do
 * painel: o passo do teste do cliente novo e o editor de cupom.
 */
export function followScreen(input: {
  panel: string | null;
  tab: string | null;
  registry: StorefrontPreviewScreen;
  welcomeStep: WelcomeTestStep;
  couponEditing: boolean;
}): StorefrontPreviewScreen {
  if (input.panel === "boasvindas") {
    if (input.tab === "testar") return WELCOME_STEP_SCREEN[input.welcomeStep];
    if (input.tab === "porque") return "cart";
    return "welcome";
  }
  if (input.panel === "cupons" && input.couponEditing) return "cart";
  return input.registry;
}

/** O perfil que um painel pede: o teste e de visitante; o Clube, de cliente. */
export function profileFor(
  panel: string | null,
  tab: string | null,
): PreviewProfile | null {
  if (panel === "boasvindas" && (tab === "testar" || tab === "presente"))
    return "guest";
  if (panel === "clube" && tab !== "banner") return "member";
  return null;
}

/** "Agora" com a simulacao por cima (so a previa muda, nunca a loja). */
export function previewOpenState(
  hours: StorefrontOpeningHours | undefined,
  now: Date,
  sim: PreviewSim,
): AdminOpenState | null {
  const real = hours ? adminOpenState(hours, now) : null;
  if (sim === "paused")
    return {
      kind: "paused",
      until: new Date(now.getTime() + 30 * 60_000),
      nextOpenAt: null,
    };
  if (sim === "closed")
    return {
      kind: "closed",
      // Aberta agora, a proxima abertura depois de "fechar" nao e conhecida:
      // a previa diz so "fechada", sem inventar um horario.
      nextOpenAt:
        real && (real.kind === "closed" || real.kind === "paused")
          ? real.nextOpenAt
          : null,
    };
  return real;
}

export type PreviewCampaign = {
  id: string;
  title?: string | null;
  label?: string | null;
  eyebrow?: string | null;
  subtitle?: string | null;
  imageUrl?: string | null;
  gradientKey?: StorefrontGradientKey | null;
  emoji?: string | null;
  focalX?: number | null;
  focalY?: number | null;
};

function inWindow(
  item: { active: boolean; startsAt?: string | null; endsAt?: string | null },
  now: Date,
): boolean {
  if (!item.active) return false;
  if (item.startsAt && new Date(item.startsAt).getTime() > now.getTime())
    return false;
  if (item.endsAt && new Date(item.endsAt).getTime() <= now.getTime())
    return false;
  return true;
}

/** Banners ou stories que o cliente ve, com o rascunho do editor por cima. */
export function previewCampaigns(input: {
  published: (StorefrontBanner | StorefrontStory)[] | undefined;
  admin: (StorefrontBanner | StorefrontStory)[] | undefined;
  draft: StorefrontCampaignPreview | null | undefined;
  now: Date;
}): PreviewCampaign[] {
  const base: PreviewCampaign[] = (
    input.published ??
    (input.admin ?? [])
      .filter((item) => inWindow(item, input.now))
      .sort((a, b) => a.sortOrder - b.sortOrder)
  ).map((item) => ({ ...item }));
  const draft = input.draft;
  if (!draft) return base;
  // O rascunho por CIMA do publicado (M2): o que o editor nao mexe — e o
  // que ele nao conhece — continua o da loja.
  const existing = base.find((item) => item.id === draft.id);
  return [{ ...existing, ...draft }, ...base.filter((item) => item.id !== draft.id)];
}

export type PreviewItem = {
  id: string;
  name: string;
  priceCents: number;
  imageUrl: string | null;
  minutes: number | null;
  isNew: boolean;
};

/** Os produtos que a vitrine mostra (ativos e disponiveis). */
export function previewProducts(
  products: Product[] | undefined,
  newBadgeDays: number,
  now: Date,
): PreviewItem[] {
  return (products ?? [])
    .filter((product) => product.isActive && product.isAvailable !== false)
    .map((product) => ({
      id: product.id,
      name: product.name,
      priceCents: product.priceCents,
      imageUrl: product.imageUrl,
      minutes: product.preparationTimeMinutes,
      isNew:
        newBadgeDays > 0 &&
        now.getTime() - new Date(product.createdAt).getTime() <
          newBadgeDays * 86_400_000,
    }));
}

export type PreviewCategory = { id: string; name: string };

/** As categorias dos produtos, na ordem da vitrine; a de destaque primeiro. */
export function previewCategories(
  products: Product[] | undefined,
  featuredId: string | null,
): PreviewCategory[] {
  const seen = new Map<string, { name: string; sort: number }>();
  for (const product of products ?? []) {
    const category = product.category;
    if (!category || seen.has(category.id)) continue;
    seen.set(category.id, { name: category.name, sort: category.sortOrder });
  }
  return [...seen.entries()]
    .sort((a, b) =>
      a[0] === featuredId
        ? -1
        : b[0] === featuredId
          ? 1
          : a[1].sort - b[1].sort,
    )
    .map(([id, value]) => ({ id, name: value.name }));
}

/** O cupom que a previa usa nas telas do teste (o do editor, se aberto). */
export type PreviewCoupon = PreviewCouponDraft & {
  endsAt?: string | null;
  usage?: CouponSummary["usage"];
};

export function previewWelcome(
  coupons: CouponListPage | undefined,
  draft: PreviewCouponDraft | null,
  now: Date,
): PreviewCoupon | null {
  if (draft?.isWelcome) return draft;
  const saved = (coupons?.data ?? []).find(
    (coupon) =>
      coupon.isWelcome &&
      coupon.isPublic &&
      coupon.status === "ACTIVE" &&
      !couponExhaustedNow(coupon) &&
      inWindow(coupon, now),
  );
  return saved ?? null;
}

/** A aba Cupons: so os publicos e vivos, com o rascunho do editor por cima. */
export function previewCouponList(
  coupons: CouponListPage | undefined,
  draft: PreviewCouponDraft | null,
  now: Date,
): PreviewCoupon[] {
  const list: PreviewCoupon[] = (coupons?.data ?? []).filter(
    (coupon) =>
      coupon.isPublic &&
      coupon.status === "ACTIVE" &&
      !couponExhaustedNow(coupon) &&
      inWindow(coupon, now),
  );
  if (!draft || !draft.isPublic) return list.filter((item) => item.id !== draft?.id);
  return [draft, ...list.filter((item) => item.id !== draft.id)];
}

export type BagLine = { item: PreviewItem; quantity: number };

/**
 * A SACOLA DE TESTE: dois itens do cardapio de verdade (o mais caro com foto e
 * um mais barato), e quantidade suficiente para alcancar o minimo do cupom —
 * o passo 2 do teste diz "ponha R$ X ou mais", e a sacola mostra esse caso.
 */
export function previewBag(
  items: PreviewItem[],
  minimumCents: number,
  sample: [PreviewItem, PreviewItem],
): BagLine[] {
  const source = items.length ? items : sample;
  const sorted = [...source].sort((a, b) => b.priceCents - a.priceCents);
  const first = sorted.find((item) => item.imageUrl) ?? sorted[0];
  const second = sorted.filter((item) => item.id !== first.id).at(-1) ?? null;
  const lines: BagLine[] = [{ item: first, quantity: 1 }];
  if (second) lines.push({ item: second, quantity: 1 });
  let total = lines.reduce((sum, line) => sum + line.item.priceCents * line.quantity, 0);
  while (minimumCents > 0 && total < minimumCents && first.priceCents > 0 && lines[0].quantity < 9) {
    lines[0] = { ...lines[0], quantity: lines[0].quantity + 1 };
    total += first.priceCents;
  }
  return lines;
}

export type CouponMath = {
  subtotal: number;
  state: "none" | "applied" | "refusedFirst" | "refusedGeneric";
  discount: number;
  freeShipping: boolean;
  total: number;
};

/**
 * A conta do cupom como a loja faz (coupon-rules.ts `discountFor`): percentual
 * arredondado sobre os itens, valor fixo limitado aos itens, frete gratis so
 * na entrega. O perfil "cliente com conta" ja tem pedido (e a pessoa que o
 * dono imagina testando com o proprio numero) e recebe a recusa de 1o pedido
 * — a frase que a loja mostra para quem tem conta.
 */
export function couponMath(input: {
  coupon: PreviewCoupon | null;
  platformOn: boolean;
  profile: PreviewProfile;
  bag: BagLine[];
  delivery: boolean;
}): CouponMath {
  const subtotal = input.bag.reduce(
    (sum, line) => sum + line.item.priceCents * line.quantity,
    0,
  );
  const coupon = input.coupon;
  if (!coupon || !input.platformOn)
    return { subtotal, state: "none", discount: 0, freeShipping: false, total: subtotal };
  if (input.profile === "member" && coupon.firstOrderOnly)
    return { subtotal, state: "refusedFirst", discount: 0, freeShipping: false, total: subtotal };
  const allowed = input.delivery ? coupon.appliesToDelivery : coupon.appliesToPickup;
  if (!allowed || !coupon.active || subtotal < coupon.minSubtotalCents)
    return { subtotal, state: "refusedGeneric", discount: 0, freeShipping: false, total: subtotal };
  if (coupon.type === "FREE_SHIPPING")
    return {
      subtotal,
      state: input.delivery ? "applied" : "refusedGeneric",
      discount: 0,
      freeShipping: input.delivery,
      total: subtotal,
    };
  const discount =
    coupon.type === "PERCENT"
      ? Math.round((subtotal * (coupon.percentOff ?? 0)) / 100)
      : Math.min(subtotal, coupon.amountOffCents ?? 0);
  if (discount <= 0)
    return { subtotal, state: "refusedGeneric", discount: 0, freeShipping: false, total: subtotal };
  return {
    subtotal,
    state: "applied",
    discount,
    freeShipping: false,
    total: subtotal - discount,
  };
}

export type PreviewPayment = {
  method: StorefrontPaymentMethod;
  online: boolean;
};

/**
 * As formas que o cliente ve na etapa de pagamento: com a loja no ar, so as
 * que a loja publicada OFERECE (S4 "ativo"); antes de ir ao ar, as ligadas que
 * nao esperam liberacao — o mesmo juizo dos 8 essenciais.
 */
export function previewPayments(
  states: Record<StorefrontPaymentMethod, StorefrontPaymentState>,
  live: boolean,
): PreviewPayment[] {
  const shows = (state: StorefrontPaymentState) =>
    state === "active" ||
    (!live && state !== "off" && state !== "pending");
  const order: StorefrontPaymentMethod[] = [
    "onlinePix",
    "onlineCard",
    "cashOnDelivery",
    "cardOnDelivery",
    "pixOnDelivery",
    "voucher",
  ];
  return order
    .filter((method) => shows(states[method]))
    .map((method) => ({
      method,
      online: method === "onlinePix" || method === "onlineCard",
    }));
}

/** O banner do Clube como a loja o desenha (rascunho por cima do gravado). */
export function previewTeaser(
  view: StorefrontConfig,
  defaults: StorefrontLoyaltyTeaser,
): StorefrontLoyaltyTeaser {
  return { ...defaults, ...view.loyaltyTeaser };
}

/** O programa do Clube como vai ficar (rascunho do painel por cima). */
export function previewLoyalty(
  saved: StorefrontLoyalty | undefined,
  draft: StorefrontLoyaltyInput | null,
  reward: (StorefrontLoyaltyRewardInput & { id: string }) | null,
): (StorefrontLoyaltyInput & { rewards: (StorefrontLoyaltyRewardInput & { id: string })[] }) | null {
  if (!saved) return null;
  const base = draft ?? saved;
  let rewards: (StorefrontLoyaltyRewardInput & { id: string })[] =
    saved.rewards.filter((item) => item.active);
  if (reward) {
    rewards = reward.active
      ? [reward, ...rewards.filter((item) => item.id !== reward.id)]
      : rewards.filter((item) => item.id !== reward.id);
  }
  return { ...base, rewards };
}

/** O enquadramento da capa (contrato c3): rascunho, publicado ou centro. */
export function coverPosition(
  view: StorefrontConfig,
  published: StorefrontPublishedState | undefined,
): string {
  const focal = view.coverFocal ?? published?.coverFocal;
  const x = focal ? Math.min(100, Math.max(0, focal.x)) : 50;
  const y = focal ? Math.min(100, Math.max(0, focal.y)) : 50;
  return `${x}% ${y}%`;
}

/**
 * O endereco curto embaixo de "Retirada", com a MESMA regra da loja
 * (`apps/menu/src/state/home-view.ts`, `homePickupAddress`): sem o pais e
 * sem o CEP do fim. Copiada, nao importada (SPEC §9.1: o painel nao importa
 * codigo da loja). m3 da revisao de fidelidade: a previa dizia "Retire no
 * balcao da loja", frase que a loja nem tem.
 */
export function previewPickupAddress(
  label: string | null | undefined,
): string | null {
  if (!label) return null;
  const withoutCountry = label.replace(/\s*[,;]\s*(?:Brasil|Brazil)\s*$/iu, "");
  const compact = withoutCountry.replace(
    /\s*[,;]\s*(?:CEP\s*:?\s*\d{5}-?\d{3}|\d{5}-\d{3})\s*$/iu,
    "",
  );
  const withoutPostal =
    withoutCountry !== label
      ? compact.replace(/\s*[,;]\s*\d{8}\s*$/u, "")
      : compact;
  return withoutPostal.trim() ? withoutPostal : label;
}
