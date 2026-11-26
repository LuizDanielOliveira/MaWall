import { useTranslation } from "react-i18next";
import type { KitchenStation, Product } from "../../../lib/api";
import type { ProductView } from "./use-cardapio-data";
import { joinList } from "../model/texto";
import { blockReasonOf } from "../model/venda";

/** Sub-linha, o que falta e o motivo do bloqueio de um produto. Comentario sem acento. */
export function useRowTexts(product: Product, view: ProductView | undefined, stations: readonly KitchenStation[]) {
  const { t, i18n } = useTranslation();
  const parts: string[] = [];
  if (view?.flavorCount) {
    parts.push(t("cardapio.row.flavors", { count: view.flavorCount }));
    if (product.builderKind === "HALF_AND_HALF") parts.push(t("cardapio.row.halves"));
  }
  if (product.type !== "SERVICE") {
    const own = product.kitchenStationId
      ? (product.kitchenStation?.name ?? stations.find((station) => station.id === product.kitchenStationId)?.name)
      : null;
    if (own) parts.push(own);
    else if (product.fallbackStation) parts.push(t("cardapio.row.stationDefault", { name: product.fallbackStation.name }));
    else parts.push(t("cardapio.row.noStation"));
  }
  const missing = view?.missing.length
    ? t("cardapio.row.missing", {
        list: joinList(
          i18n.language,
          view.missing.map((item) => t(`cardapio.missing.${item}`)),
        ),
      })
    : null;
  const reason = blockReasonOf(view?.state);
  return {
    /** Partes da sub-linha; o separador entre elas mora no CSS. */
    sub: parts,
    missing,
    reason: reason ? t(reason.key, reason.params) : null,
  };
}
