import type {
  CouponListPage,
  CouponRefusalReason,
  CouponRefusals,
  CouponSummary,
} from "../../../../lib/api";

/*
 * A REGRA DO PRESENTE DE BOAS-VINDAS, COMO O SERVIDOR A APLICA (SPEC §4).
 *
 * O dono testou o cupom em aparelhos sem conta e viu visitantes novos serem
 * recusados. Os tres defeitos foram corrigidos na onda R0 (1e567491); esta
 * aba existe para que a proxima duvida seja respondida pela TELA e nao por
 * uma investigacao. Por isso o texto nao pode ser uma frase bonita: ele tem
 * de dizer exatamente o que `services/api/src/coupons/coupons.service.ts`
 * faz em `isFirstOrder` e `ipAlreadyTookFirstOrder`:
 *
 *  - o APARELHO nao entra em nada (nem cookie, nem localStorage, nem IP com
 *    conta);
 *  - com conta: a CONTA sem pedido em nenhuma filial da rede E o telefone
 *    digitado sem pedido NESTA filial;
 *  - sem conta: o telefone digitado sem pedido nesta filial E a mesma
 *    internet sem ter LEVADO um cupom de 1o pedido desta filial em 24 h;
 *  - pedidos recusados, vencidos e desfeitos pelo cliente nao contam.
 *
 * `WELCOME_RULE` guarda esses fatos como dado, e o teste
 * `src/lib/welcome-rules.test.mjs` le o codigo do servidor e reprova se um
 * dos dois mudar sozinho — a tela nunca volta a explicar uma regra que o
 * servidor deixou de aplicar.
 *
 * Funcoes puras e sem React: os paineis, o quadro e a previa usam as mesmas.
 */

export const WELCOME_RULE = {
  /** Janela da "mesma internet" (FIRST_ORDER_IP_WINDOW_MS). */
  ipWindowHours: 24,
  /** O IP so entra sem conta (com Bearer, nunca). */
  ipOnlyWithoutAccount: true,
  /** O IP so conta quando ja LEVOU um cupom `firstOrderOnly` desta filial. */
  ipCountsOnlyTakenFirstOrderCoupon: true,
  /** A conta e conferida na rede inteira; o telefone, so nesta filial. */
  accountScope: "network",
  phoneScope: "branch",
  /** TICKETS_THAT_NEVER_HAPPENED: nao gastam o "primeiro pedido". */
  ignoredTickets: ["REJECTED", "EXPIRED", "CANCELLED_BY_CUSTOMER"],
} as const;

/** Os motivos de recusa que o servidor conta por cupom (contrato c4). */
export const COUPON_REFUSAL_REASONS: readonly CouponRefusalReason[] = [
  "NOT_FIRST_ORDER",
  "PER_PHONE_CAP",
  "BELOW_MINIMUM",
  "EXPIRED",
  "NOT_STARTED",
  "INACTIVE",
  "GLOBAL_CAP",
  "WRONG_FULFILLMENT",
  "QUOTE_STALE",
  "ACCOUNT_MISMATCH",
];

/**
 * Os motivos agrupados como o dono pensa neles. O servidor nao separa
 * telefone, conta e internet: os tres viram `NOT_FIRST_ORDER` — e a tela diz
 * isso, em vez de inventar uma divisao que o contador nao tem.
 */
export const REFUSAL_GROUPS = {
  firstOrder: ["NOT_FIRST_ORDER"],
  minimum: ["BELOW_MINIMUM"],
  state: ["INACTIVE", "EXPIRED", "NOT_STARTED", "GLOBAL_CAP"],
  mode: ["WRONG_FULFILLMENT"],
  perPhone: ["PER_PHONE_CAP"],
  stale: ["QUOTE_STALE"],
  account: ["ACCOUNT_MISMATCH"],
} as const satisfies Record<string, readonly CouponRefusalReason[]>;
export type RefusalGroup = keyof typeof REFUSAL_GROUPS;
export const REFUSAL_GROUP_IDS = Object.keys(REFUSAL_GROUPS) as RefusalGroup[];

export function refusalGroupCounts(
  refusals: CouponRefusals | undefined,
): Record<RefusalGroup, number> | null {
  if (!refusals) return null;
  const out = {} as Record<RefusalGroup, number>;
  for (const group of REFUSAL_GROUP_IDS)
    out[group] = REFUSAL_GROUPS[group].reduce(
      (sum, reason) => sum + (refusals.byReason?.[reason] ?? 0),
      0,
    );
  return out;
}

/**
 * O presente de hoje: o cupom marcado como boas-vindas e ativo. A loja so o
 * mostra se estiver tambem na vitrine — e isso aparece na conferencia, nao
 * aqui (esconder o cupom pausado esconderia o motivo).
 */
export function welcomeCouponOf(
  coupons: CouponListPage | undefined,
): CouponSummary | null {
  const list = coupons?.data ?? [];
  return (
    list.find((coupon) => coupon.isWelcome && coupon.active) ??
    list.find((coupon) => coupon.isWelcome) ??
    null
  );
}

/** Os candidatos a presente: na vitrine e so no 1o pedido (um por filial). */
export function welcomeCandidates(
  coupons: CouponListPage | undefined,
): CouponSummary[] {
  return (coupons?.data ?? []).filter(
    (coupon) => coupon.isPublic && coupon.firstOrderOnly,
  );
}

export function couponExhaustedNow(coupon: CouponSummary): boolean {
  return coupon.usage.cap > 0 && coupon.usage.redeemed >= coupon.usage.cap;
}

/** O valor do desconto em forma curta ("30%", "R$ 15", "Frete"). */
export type CouponOff =
  | { kind: "percent"; value: number }
  | { kind: "amount"; cents: number }
  | { kind: "shipping" };
export function couponOff(
  coupon: Pick<CouponSummary, "type" | "percentOff" | "amountOffCents">,
): CouponOff {
  if (coupon.type === "PERCENT")
    return { kind: "percent", value: coupon.percentOff ?? 0 };
  if (coupon.type === "FIXED")
    return { kind: "amount", cents: coupon.amountOffCents ?? 0 };
  return { kind: "shipping" };
}

export type CheckTone = "ok" | "bad" | "warn" | "info";
export type WelcomeCheck =
  | { id: "platform"; tone: CheckTone; state: "on" | "off" | "unknown" }
  | {
      id: "state";
      tone: CheckTone;
      state: "active" | "paused" | "expired" | "scheduled" | "private";
      endsAt: string | null;
      startsAt: string | null;
    }
  | {
      id: "uses";
      tone: CheckTone;
      state: "left" | "unlimited" | "exhausted";
      left: number;
      cap: number;
      perPhone: number;
    }
  | {
      id: "modes";
      tone: CheckTone;
      state: "both" | "pickup" | "delivery" | "none";
    }
  | { id: "account"; tone: CheckTone; state: "required" | "optional" }
  | {
      id: "minimum";
      tone: CheckTone;
      state: "none" | "below" | "above" | "noOrders" | "unknown";
      minCents: number;
      avgCents: number | null;
    };

export type WelcomeInputs = {
  coupon: CouponSummary;
  platform: "on" | "off" | "unknown";
  acceptsPickup: boolean;
  acceptsDelivery: boolean;
  requireAccount: boolean;
  /** Contrato c3: `undefined` = API anterior (nao conferido). */
  avgTicketCents30d: number | null | undefined;
  now: Date;
};

/** Em que jeitos de receber o cupom vale DE FATO nesta loja. */
export function couponModes(
  coupon: Pick<CouponSummary, "appliesToPickup" | "appliesToDelivery">,
  acceptsPickup: boolean,
  acceptsDelivery: boolean,
): "both" | "pickup" | "delivery" | "none" {
  const pickup = coupon.appliesToPickup && acceptsPickup;
  const delivery = coupon.appliesToDelivery && acceptsDelivery;
  if (pickup && delivery) return "both";
  if (pickup) return "pickup";
  if (delivery) return "delivery";
  return "none";
}

/**
 * "O visitante novo ve o presente?" — a conferencia ao vivo (SPEC §4.3,
 * aba 1). A ordem e a de causa: plataforma, estado do cupom, usos, jeito de
 * receber, regra que vale hoje e o minimo contra o ticket medio.
 */
export function welcomeChecks(input: WelcomeInputs): WelcomeCheck[] {
  const { coupon, now } = input;
  const startsAt = coupon.startsAt;
  const endsAt = coupon.endsAt;
  const state: Extract<WelcomeCheck, { id: "state" }>["state"] = !coupon.active
    ? "paused"
    : endsAt && new Date(endsAt).getTime() <= now.getTime()
      ? "expired"
      : startsAt && new Date(startsAt).getTime() > now.getTime()
        ? "scheduled"
        : !coupon.isPublic
          ? "private"
          : "active";
  const exhausted = couponExhaustedNow(coupon);
  const modes = couponModes(coupon, input.acceptsPickup, input.acceptsDelivery);
  const min = coupon.minSubtotalCents;
  const avg = input.avgTicketCents30d;
  const minimum: Extract<WelcomeCheck, { id: "minimum" }>["state"] =
    min <= 0
      ? "none"
      : avg === undefined
        ? "unknown"
        : avg === null
          ? "noOrders"
          : min > avg
            ? "above"
            : "below";
  return [
    {
      id: "platform",
      tone:
        input.platform === "on"
          ? "ok"
          : input.platform === "off"
            ? "bad"
            : "info",
      state: input.platform,
    },
    {
      id: "state",
      tone:
        state === "active" ? "ok" : state === "scheduled" ? "warn" : "bad",
      state,
      endsAt,
      startsAt,
    },
    {
      id: "uses",
      tone: exhausted ? "bad" : "ok",
      state: exhausted
        ? "exhausted"
        : coupon.usage.cap > 0
          ? "left"
          : "unlimited",
      left: Math.max(0, coupon.usage.cap - coupon.usage.redeemed),
      cap: coupon.usage.cap,
      perPhone: coupon.maxRedemptionsPerPhone,
    },
    {
      id: "modes",
      tone: modes === "none" ? "bad" : modes === "both" ? "ok" : "warn",
      state: modes,
    },
    {
      id: "account",
      tone: "info",
      state: input.requireAccount ? "required" : "optional",
    },
    {
      id: "minimum",
      tone:
        minimum === "above" ? "warn" : minimum === "below" || minimum === "none" ? "ok" : "info",
      state: minimum,
      minCents: min,
      avgCents: avg ?? null,
    },
  ];
}

/** Algum item impede o visitante novo de ver o pop-up hoje? */
export function welcomeBlocked(checks: WelcomeCheck[]): boolean {
  return checks.some((check) => check.tone === "bad");
}

/**
 * Qual das duas regras vale na loja HOJE. Com "Exigir conta" ligado, todo
 * visitante novo cria a conta na finalizacao e cai na regra de quem tem
 * conta — a do visitante sem conta nao acontece nesta loja.
 */
export function welcomeRuleToday(requireAccount: boolean): "account" | "guest" {
  return requireAccount ? "account" : "guest";
}

export type WhyReasonId =
  | "phone"
  | "account"
  | "internet"
  | "minimum"
  | "state"
  | "platform"
  | "mode";
export type WhyReason = {
  id: WhyReasonId;
  /** Vale agora (acende em vermelho). */
  hit: boolean;
  /** Pode acontecer nesta loja; falso = "nao vale hoje". */
  applies: boolean;
  /** O contador de recusas reais que corresponde a este motivo. */
  group: RefusalGroup | null;
};

/**
 * "Por que um visitante novo pode nao ganhar" — sete motivos na ordem do que
 * mais acontece (SPEC §4.3, aba 3). O da internet so existe quando a API ve o
 * IP de verdade do cliente (`clientIpTrusted`, contrato c3): enquanto ela ve
 * o IP do proxy, "mesma internet" e uma frase falsa e some da tela.
 */
export function whyReasons(input: {
  coupon: CouponSummary | null;
  platform: "on" | "off" | "unknown";
  acceptsPickup: boolean;
  acceptsDelivery: boolean;
  requireAccount: boolean;
  accountsExist: boolean;
  clientIpTrusted: boolean;
  now: Date;
}): WhyReason[] {
  const coupon = input.coupon;
  const stateHit = coupon
    ? !coupon.active ||
      couponExhaustedNow(coupon) ||
      (coupon.endsAt !== null &&
        new Date(coupon.endsAt).getTime() <= input.now.getTime()) ||
      (coupon.startsAt !== null &&
        new Date(coupon.startsAt).getTime() > input.now.getTime())
    : false;
  const modeHit = coupon
    ? couponModes(coupon, input.acceptsPickup, input.acceptsDelivery) === "none"
    : false;
  const reasons: WhyReason[] = [
    { id: "phone", hit: false, applies: true, group: "firstOrder" },
    {
      id: "account",
      hit: false,
      applies: input.requireAccount || input.accountsExist,
      group: "firstOrder",
    },
  ];
  if (input.clientIpTrusted)
    reasons.push({
      id: "internet",
      hit: false,
      applies: !input.requireAccount,
      group: "firstOrder",
    });
  reasons.push(
    {
      id: "minimum",
      hit: false,
      applies: (coupon?.minSubtotalCents ?? 0) > 0,
      group: "minimum",
    },
    { id: "state", hit: stateHit, applies: true, group: "state" },
    {
      id: "platform",
      hit: input.platform === "off",
      applies: true,
      group: null,
    },
    { id: "mode", hit: modeHit, applies: true, group: "mode" },
  );
  return reasons;
}

/** Os passos do teste do cliente novo; "conta" so com "Exigir conta". */
export function welcomeTestSteps(
  requireAccount: boolean,
): readonly ("popup" | "sacola" | "receber" | "conta" | "pagar" | "enviar")[] {
  return requireAccount
    ? ["popup", "sacola", "receber", "conta", "pagar", "enviar"]
    : ["popup", "sacola", "receber", "pagar", "enviar"];
}

/** A tela da previa que mostra cada passo do teste. */
export const WELCOME_STEP_SCREEN = {
  popup: "welcome",
  sacola: "cart",
  receber: "checkout",
  conta: "register",
  pagar: "payment",
  enviar: "sent",
} as const;
