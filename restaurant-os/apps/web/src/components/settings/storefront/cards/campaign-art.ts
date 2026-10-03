import type { CSSProperties } from "react";
import type {
  StorefrontBanner,
  StorefrontGradientKey,
  StorefrontStory,
} from "../../../../lib/api";
import { STOREFRONT_GRADIENTS } from "../../../../lib/storefront-gradient-presets";

/*
 * A ARTE E O ESTADO DE UM BANNER/STORY, compartilhados pelo editor
 * (`StorefrontCampaignsBlock`) e pelo quadro da Vitrine (miniaturas e
 * contagem "no ar"). Moram fora do arquivo do editor porque arquivo de
 * componente que exporta funcao quebra o recarregamento a quente
 * (`react-refresh/only-export-components`, regra bloqueante do lint).
 */

type Campaign = StorefrontBanner | StorefrontStory;

/** A arte do banner/story como o cliente ve: foto (com o ponto focal) ou arte pronta. */
export function campaignArt(item: {
  imageUrl?: string | null;
  focalX?: number | null;
  focalY?: number | null;
  gradientKey?: StorefrontGradientKey | null;
}): CSSProperties {
  if (item.imageUrl)
    return {
      backgroundImage: `url("${item.imageUrl}")`,
      backgroundSize: "cover",
      backgroundPosition: `${Math.round((item.focalX ?? 0.5) * 100)}% ${Math.round((item.focalY ?? 0.5) * 100)}%`,
    };
  return { background: STOREFRONT_GRADIENTS[item.gradientKey ?? "ember"] };
}

/** No ar, pausado, agendado ou encerrado: a mesma janela que a loja aplica. */
export function campaignStatus(
  item: Pick<Campaign, "active" | "startsAt" | "endsAt">,
  now = Date.now(),
): "live" | "paused" | "scheduled" | "ended" {
  if (!item.active) return "paused";
  if (item.startsAt && Date.parse(item.startsAt) > now) return "scheduled";
  if (item.endsAt && Date.parse(item.endsAt) <= now) return "ended";
  return "live";
}
