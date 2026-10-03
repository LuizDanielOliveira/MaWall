import { createContext, useContext } from "react";
import type {
  StorefrontConfig,
  StorefrontLoyaltyInput,
  StorefrontLoyaltyRewardInput,
  StorefrontLoyaltyTeaser,
} from "../../../../lib/api";
import type { AdminOpenState } from "../../../../lib/storefront-availability";
import type { StorefrontPanelId } from "../areas";
import type { WelcomeTestStep } from "../preview-bus";
import type {
  BagLine,
  PreviewCampaign,
  PreviewCategory,
  PreviewCoupon,
  PreviewItem,
  PreviewPayment,
  PreviewProfile,
} from "./model";

/*
 * O que as 15 telas leem (montado uma vez em `StorefrontPreview`). Contexto e
 * nao props: cada tela usa um pedaco diferente, e o celular inteiro redesenha
 * junto quando o painel muda.
 */
export type PreviewData = {
  view: StorefrontConfig;
  name: string;
  network: string | null;
  label: string;
  logoUrl: string | null;
  coverUrl: string | null;
  coverPosition: string;
  open: AdminOpenState | null;
  timezone: string;
  now: Date;
  locale: string;
  live: boolean;
  ribbon: "offline" | "noslug" | null;
  caps: {
    coupon: boolean;
    customerLogin: boolean;
    reviews: boolean;
    loyalty: boolean;
    table: boolean;
  };
  modes: ("pickup" | "delivery" | "table")[];
  /** O endereco curto que a loja mostra embaixo de "Retirada", ou null. */
  pickupAddress: string | null;
  banners: PreviewCampaign[];
  stories: PreviewCampaign[];
  items: PreviewItem[];
  categories: PreviewCategory[];
  canViewCatalog: boolean;
  coupons: PreviewCoupon[];
  welcome: PreviewCoupon | null;
  cartCoupon: PreviewCoupon | null;
  loyalty:
    | (StorefrontLoyaltyInput & {
        rewards: (StorefrontLoyaltyRewardInput & { id: string })[];
      })
    | null;
  productImage: (productId: string) => string | null;
  teaser: StorefrontLoyaltyTeaser;
  rating: { average: number; count: number } | null;
  payments: PreviewPayment[];
  bag: BagLine[];
  profile: PreviewProfile;
  welcomeStep: WelcomeTestStep;
  /** "seg 11:00-15:00 · ter …" (as tres primeiras faixas da semana). */
  hoursSummary: string | null;
  /** O painel aberto (o realce e o clique-para-editar dependem dele). */
  panel: StorefrontPanelId | null;
};

export const PreviewContext = createContext<PreviewData | null>(null);

export function usePreview(): PreviewData {
  const data = useContext(PreviewContext);
  if (!data) throw new Error("PREVIEW_DATA_MISSING");
  return data;
}

/**
 * Os atributos de um trecho editavel do celular: o contorno "✎ Logo" ao passar
 * o mouse e o clique que abre o painel e a aba certos (SPEC §7).
 */
export function hot(panel: StorefrontPanelId, label: string, tab?: string) {
  return {
    "data-hot": panel,
    "data-hot-tab": tab ?? "",
    "data-hot-label": label,
  };
}
