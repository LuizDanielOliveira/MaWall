import {
  BellRing,
  BellOff,
  CheckCircle2,
  FilterX,
  ShieldAlert,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ProductionKind } from "./production.types";

export function ProductionEmptyState({
  kind,
  filtered = false,
  forbidden = false,
  realtimeActive = false,
  soundOn = false,
}: {
  kind: ProductionKind;
  filtered?: boolean;
  forbidden?: boolean;
  realtimeActive?: boolean;
  soundOn?: boolean;
}) {
  const { t } = useTranslation();

  if (forbidden) {
    return (
      <div className="production-empty-state">
        <ShieldAlert size={30} />
        <strong>{t("kds.empty.forbiddenTitle")}</strong>
        <span>{t("kds.empty.forbiddenBody")}</span>
      </div>
    );
  }

  if (filtered) {
    return (
      <div className="production-empty-state">
        <FilterX size={30} />
        <strong>{t("kds.empty.filteredTitle")}</strong>
        <span>{t("kds.empty.filteredBody")}</span>
      </div>
    );
  }

  return (
    <div className="production-empty-state is-premium">
      <div className="production-empty-mark">
        <CheckCircle2 size={34} />
      </div>
      <strong>{kind === "kitchen" ? t("kds.empty.kitchenClear") : t("kds.empty.barClear")}</strong>
      <span>{t("kds.empty.clearBody")}</span>
      <div className="production-empty-status">
        <span className={realtimeActive ? "is-on" : "is-off"}>
          {realtimeActive ? <Wifi size={13} /> : <WifiOff size={13} />}
          {realtimeActive ? t("nav.realtimeActive") : t("nav.realtimeOffline")}
        </span>
        <span className={soundOn ? "is-on" : "is-off"}>
          {soundOn ? <BellRing size={13} /> : <BellOff size={13} />}
          {soundOn ? t("kds.empty.soundOn") : t("kds.empty.soundOff")}
        </span>
      </div>
    </div>
  );
}
