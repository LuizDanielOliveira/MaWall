import type {
  CouponListPage,
  Product,
  StorefrontConfig,
  StorefrontOpeningHours,
  StorefrontPublishedState,
} from "../../../../lib/api";
import type {
  StorefrontPaymentMethod,
  StorefrontPaymentState,
} from "../../../../lib/storefront-payment-status";
import { stationBlocksSale } from "../../../../lib/station-sale";
import type { StorefrontAreaId, StorefrontPanelId } from "../areas";
import {
  accountSignal,
  couponSignal,
  fulfillmentSignal,
  type Essential,
  type FulfillmentMode,
  type FulfillmentSignal,
} from "../signals";

/*
 * O INICIO EM DADO PURO (SPEC §3, "Sua loja esta vendendo agora?").
 *
 * Tudo o que o Inicio AFIRMA sai daqui, de funcoes sem React: os alertas do
 * heroi, os jeitos de receber, o que cada passo da jornada diz, quanto falta
 * de uma pausa e o desenho do anel. O teste `storefront-home.behavior` prova a
 * tabela inteira sem montar tela — e o celular (`mobile/`) le as MESMAS
 * funcoes, para o telefone e o computador nunca contarem historias diferentes.
 *
 * Regra da aba: leitura que nao chegou e "nao conferido", nunca "desligado".
 */

/** As formas de pagar na ordem do desenho (dois por linha no Inicio). */
export const HOME_PAYMENT_ORDER: readonly StorefrontPaymentMethod[] = [
  "onlinePix",
  "onlineCard",
  "cashOnDelivery",
  "cardOnDelivery",
  "pixOnDelivery",
  "voucher",
];

/** O tom de cada estado S4 num chip: o texto sempre acompanha a cor. */
export type PaymentChipTone = "ok" | "off" | "wait" | "info";
export function paymentChipTone(
  state: StorefrontPaymentState,
): PaymentChipTone {
  if (state === "active") return "ok";
  if (state === "off") return "off";
  if (state === "pending") return "wait";
  return "info";
}

/** Os metodos que o cliente VE agora (selo `active`). */
export function visiblePayments(
  states: Record<StorefrontPaymentMethod, StorefrontPaymentState>,
): StorefrontPaymentMethod[] {
  return HOME_PAYMENT_ORDER.filter((method) => states[method] === "active");
}

/** Os jeitos de receber, com o sinal S3 de cada um. */
export function fulfillmentRows(
  data: StorefrontConfig,
  published: StorefrontPublishedState | undefined,
): Array<{ mode: FulfillmentMode; signal: FulfillmentSignal }> {
  return (["pickup", "delivery", "table"] as const).map((mode) => ({
    mode,
    signal: fulfillmentSignal(mode, data, published),
  }));
}

/**
 * Os alertas do heroi, em ordem de gravidade. Cada um tem a frase (chave do
 * catalogo `storefrontV5.home.alerts.*`) e o lugar que resolve.
 *
 * - Loja ligada com TODA a producao desligada: o cardapio sai inteiro esgotado,
 *   e o dono descobre pelo telefone que parou de tocar. Vem da lista de produtos,
 *   sem consulta nova; lista ainda nao carregada nao acende nada.
 * - Cupons desligados NA PLATAFORMA com cupom ativo: o cliente nao ve cupom
 *   nenhum, e o dono pode estar divulgando um codigo que a loja recusa.
 * - Conta exigida que nao pode valer (contrato c6): os pedidos entram como
 *   visitante — a loja nunca cai a zero pedidos —, mas a exigencia que o dono
 *   ligou nao esta valendo, e ele precisa saber POR QUE (c3).
 * - Hospedagem de imagens desligada (S11): as fotos atuais continuam.
 * - Leitura publica que falhou: o estado do heroi nao foi conferido.
 */
export type HomeAlert = {
  id:
    | "stationsOff"
    | "paymentBlocked"
    | "couponsOff"
    | "accountDown"
    | "storage"
    | "unverified";
  tone: "bad" | "warn" | "info";
  key: string;
  params?: Record<string, string>;
  action:
    | { kind: "panel"; panel: StorefrontPanelId; tab?: string; key: string }
    | { kind: "stations"; key: string }
    | { kind: "recheck"; key: string };
};

export function homeAlerts(input: {
  data: StorefrontConfig;
  published: StorefrontPublishedState | undefined;
  coupons: CouponListPage | undefined;
  publishedFailed: boolean;
  products?: Product[];
}): HomeAlert[] {
  const { data, published, coupons, publishedFailed, products } = input;
  const alerts: HomeAlert[] = [];
  const cooked = (products ?? []).filter(
    (product) => product.isActive && product.type !== "SERVICE",
  );
  if (
    data.enabled &&
    data.slug &&
    cooked.length > 0 &&
    cooked.every((product) => stationBlocksSale(product))
  ) {
    alerts.push({
      id: "stationsOff",
      tone: "bad",
      key: "stationsOff",
      action: { kind: "stations", key: "turnOnStation" },
    });
  }
  // M-A (revisao de pagamento da R1+R2): a loja publicada recusa TODO pedido.
  // E o alerta mais grave da aba — zero pedidos sem aviso nenhum — e vem antes.
  if (published?.onlinePayment?.unavailable === true) {
    alerts.push({
      id: "paymentBlocked",
      tone: "bad",
      key: "paymentBlocked",
      action: { kind: "panel", panel: "pix", key: "seePix" },
    });
  }
  const coupon = couponSignal(published, coupons);
  const active = coupons?.data.some((item) => item.active) ?? false;
  if (coupon.platform === "off" && active) {
    const welcome = coupons?.data.find((item) => item.isWelcome && item.active);
    alerts.push({
      id: "couponsOff",
      tone: "bad",
      key: welcome ? "couponsOffWelcome" : "couponsOff",
      params: welcome ? { code: welcome.code } : undefined,
      action: welcome
        ? {
            kind: "panel",
            panel: "boasvindas",
            tab: "presente",
            key: "seeGift",
          }
        : { kind: "panel", panel: "cupons", tab: "lista", key: "seeCoupons" },
    });
  }
  if (accountSignal(data, published) === "requiredDown") {
    alerts.push({
      id: "accountDown",
      tone: "bad",
      key:
        data.requireAccountBlockedReason === "LOGIN_DISABLED" ||
        (!data.requireAccountBlockedReason && !data.customerLoginEnabled)
          ? "accountDownDisabled"
          : data.requireAccountBlockedReason === "REGISTRATION_CAPPED"
            ? "accountDownCapped"
            : "accountDownUnavailable",
      action: { kind: "panel", panel: "contacliente", key: "resolve" },
    });
  }
  if (data.imageStorageActive === false) {
    alerts.push({
      id: "storage",
      tone: "warn",
      key: "storage",
      action: { kind: "panel", panel: "marca", tab: "fotos", key: "seePhotos" },
    });
  }
  if (publishedFailed && data.enabled && data.slug) {
    alerts.push({
      id: "unverified",
      tone: "info",
      key: "unverified",
      action: { kind: "recheck", key: "retry" },
    });
  }
  return alerts;
}

/**
 * A PAUSA EM MINUTOS. O servidor guarda o fim (`until`); a tela precisa do
 * que falta, arredondado PARA CIMA — "faltam 0 min" com a loja ainda pausada
 * seria mentira — e do teto do DTO (480 min) para o "+15".
 */
export const PAUSE_MAX_MINUTES = 480;
export const PAUSE_PRESETS = [15, 30, 60, 120] as const;
export function pauseRemainingMinutes(
  hours: StorefrontOpeningHours | undefined,
  now: Date,
): number | null {
  if (!hours?.pause) return null;
  const until = Date.parse(hours.pause.until);
  if (!Number.isFinite(until) || until <= now.getTime()) return null;
  return Math.max(1, Math.ceil((until - now.getTime()) / 60_000));
}
export function pauseExtendMinutes(
  remaining: number,
  extra = 15,
): number | null {
  const next = remaining + extra;
  return next > PAUSE_MAX_MINUTES ? null : next;
}

/** O anel "x de 8": o comprimento do arco, sem cor (a cor e da folha). */
export const RING_RADIUS = 15.5;
export function ringDash(done: number, total: number): string {
  const circumference = 2 * Math.PI * RING_RADIUS;
  const share = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  return `${(share * circumference).toFixed(2)} ${circumference.toFixed(2)}`;
}

/**
 * O QUE CADA PASSO DA JORNADA DIZ (SPEC §3, os 8 essenciais com tempo).
 *
 * Feito: o valor que o cliente ja ve ("/pedir/design", "32 produtos ativos").
 * Falta: o que o passo resolve ("vira o seu link e o seu QR"). Nao conferido:
 * diz que nao sabe. A chave e relativa a `storefrontV5.journey.steps.<id>`.
 */
export type StepLine = {
  key: string;
  params?: Record<string, string | number>;
};
export function journeyStepLine(
  item: Essential,
  input: {
    data: StorefrontConfig;
    hours: StorefrontOpeningHours | undefined;
    catalogCount: number | undefined;
    paymentStates: Record<StorefrontPaymentMethod, StorefrontPaymentState>;
  },
): StepLine {
  const { data, hours, catalogCount, paymentStates } = input;
  switch (item.id) {
    case "endereco":
      return data.slug
        ? { key: "endereco.done", params: { slug: data.slug } }
        : (data.brandStoreCount ?? 0) > 0
          ? { key: "endereco.brands" }
          : { key: "endereco.todo" };
    case "logo":
      return {
        key: data.logoUrl
          ? "logo.done"
          : (data.brandStoreCount ?? 0) > 0
            ? "logo.brands"
            : "logo.todo",
      };
    case "capa":
      return {
        key: data.coverUrl
          ? "capa.done"
          : (data.brandStoreCount ?? 0) > 0
            ? "capa.brands"
            : "capa.todo",
      };
    case "horarios": {
      if (!hours) return { key: "horarios.unknown" };
      const days = new Set(hours.windows.map((window) => window.weekday)).size;
      return days
        ? { key: "horarios.done", params: { count: days } }
        : { key: "horarios.todo" };
    }
    case "recebe": {
      const modes = (
        [
          ["pickup", data.acceptsPickup],
          ["delivery", data.acceptsDelivery],
          ["table", data.acceptsTable],
        ] as const
      )
        .filter(([, on]) => on)
        .map(([mode]) => mode);
      return modes.length
        ? { key: "recebe.done", params: { modes: modes.join(",") } }
        : { key: "recebe.todo" };
    }
    case "cardapio":
      if (catalogCount === undefined) return { key: "cardapio.unknown" };
      return catalogCount > 0
        ? { key: "cardapio.done", params: { count: catalogCount } }
        : { key: "cardapio.todo" };
    case "pagamento": {
      const on = HOME_PAYMENT_ORDER.filter(
        (method) => paymentStates[method] !== "off",
      ).slice(0, 2);
      if (item.done === null) return { key: "pagamento.unknown" };
      return on.length
        ? { key: "pagamento.done", params: { methods: on.join(",") } }
        : { key: "pagamento.todo" };
    }
    case "noar":
      return { key: item.done ? "noar.done" : "noar.todo" };
  }
}

/** O tempo estimado de cada passo (minutos; `null` = "no Cardapio"). */
export const JOURNEY_MINUTES: Record<Essential["id"], number | null> = {
  endereco: 1,
  logo: 1,
  capa: 1,
  horarios: 3,
  recebe: 2,
  cardapio: null,
  pagamento: 2,
  noar: 1,
};

/** O resumo de cada area no celular: so problema conta (SPEC §1.2 item 6). */
export type AreaHealth = {
  area: StorefrontAreaId;
  count: number;
  tone: "warn" | "bad" | null;
};
