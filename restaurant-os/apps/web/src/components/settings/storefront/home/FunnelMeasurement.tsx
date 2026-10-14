import { DialogPresence } from "../../../../ui/dialog-presence";
import type { ReactNode } from "react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Info } from "lucide-react";
import { Modal } from "../../../../ui/components/Modal";
import { useStorefrontEngine } from "../engine-context";

/** Metadata remains reachable even when the compact dashboard hides decoration. */
export function FunnelMeasurement({ children }: { children?: ReactNode }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const { funnel } = useStorefrontEngine().data;
  if (!funnel) return null;
  const interval = funnel.startsAt && funnel.endsAt && Number.isFinite(Date.parse(funnel.startsAt)) && Number.isFinite(Date.parse(funnel.endsAt))
    ? new Intl.DateTimeFormat(i18n.language, { dateStyle: "short", timeStyle: "short" }) : null;
  return <>
    <button type="button" className="sfx-pill sfx-funnel-method" aria-haspopup="dialog" onClick={(event) => {
      // WebKit may leave focus on the page after a pointer click. Capture the
      // actual launcher before the shared dialog lifecycle records its return.
      event.currentTarget.focus({ preventScroll: true });
      setOpen(true);
    }}
      aria-label={t("storefrontV5.home.funnel.measurementTitle")}>
      {children ?? t("storefrontV5.home.funnel.measurementTitle")}<Info size={14} aria-hidden="true" />
    </button>
    <DialogPresence>{open && <Modal title={t("storefrontV5.home.funnel.measurementTitle")} onClose={() => setOpen(false)} size="sm">
      {interval && funnel.startsAt && funnel.endsAt && <p>{t("storefrontV5.home.funnel.interval", {
        start: interval.format(new Date(funnel.startsAt)), end: interval.format(new Date(funnel.endsAt)),
      })}</p>}
      <p>{t("storefrontV5.home.funnel.measurement")}</p>
    </Modal>}</DialogPresence>
  </>;
}
