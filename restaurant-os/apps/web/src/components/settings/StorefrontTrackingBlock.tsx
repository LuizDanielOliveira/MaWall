import { useTranslation } from "react-i18next";
import { Bike, Info, MapPinned, ScrollText } from "lucide-react";
import {
  StorefrontNumberField,
  StorefrontSwitchField,
  type StorefrontBlockProps,
} from "./storefront-v5-fields";

/**
 * Acompanhamento do pedido › O que mostrar (D13, D14) e › Mapa (D15, D16).
 *
 * O consumo do mes do mapa NAO aparece: o servidor nao expoe um contador
 * desse teto, e desenhar uma barra vazia ensinaria a ler zero como "ninguem
 * consultou ainda". O limite e a frase do que acontece ao estourar bastam.
 */
export type StorefrontTrackingPart = "show" | "map";

export function StorefrontTrackingBlock(
  props: StorefrontBlockProps & { part: StorefrontTrackingPart },
) {
  const { t } = useTranslation();
  if (props.part === "show")
    return (
      <div className="sfx-part">
        <StorefrontSwitchField
          {...props}
          field="trackingShowsItems"
          icon={<ScrollText size={19} />}
          on={t("storefrontV5.ops.acompanhamento.itemsOn")}
          off={t("storefrontV5.ops.acompanhamento.itemsOff")}
        />
        <StorefrontSwitchField
          {...props}
          field="trackingShowsCourier"
          icon={<Bike size={19} />}
          on={t("storefrontV5.ops.acompanhamento.courierOn")}
          off={t("storefrontV5.ops.acompanhamento.courierOff")}
        />
      </div>
    );
  return (
    <div className="sfx-part">
      <StorefrontSwitchField
        {...props}
        field="trackingShowsMap"
        icon={<MapPinned size={19} />}
        on={t("storefrontV5.ops.acompanhamento.mapOn")}
        off={t("storefrontV5.ops.acompanhamento.mapOff")}
      />
      <StorefrontNumberField
        {...props}
        field="trackingMapMonthlyCap"
        min={0}
        max={100000}
        unit={t("storefrontV5.ops.acompanhamento.perMonth")}
        hint={t("storefrontV5.ops.acompanhamento.capHint")}
      />
      <p className="sfx-note">
        <Info size={16} aria-hidden="true" />
        <span>{t("storefrontV5.trackingReadiness")}</span>
      </p>
    </div>
  );
}
