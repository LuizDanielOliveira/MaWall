import { useState } from "react";
import { useTranslation } from "react-i18next";
import { usePermissions } from "../../../auth/permissions";
import { originalDanfeUrl, rememberPrinted } from "./nfce-device";

/** Offline contingencies must use the provider's signed, original document. */
export function FiscalProviderDanfe({
  documentId,
  url,
  onConfirmed,
}: {
  documentId: string;
  url: string | null;
  onConfirmed?: () => void;
}) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const [opened, setOpened] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const safeUrl = originalDanfeUrl(url);
  if (!can("document.print_bill")) return null;
  return (
    <div role="status">
      <p className="fbs__hint">
        {t(
          safeUrl
            ? "fiscal.bill.providerPrintHint"
            : "fiscal.bill.providerPrintWaiting",
        )}
      </p>
      {safeUrl ? (
        <a
          className="fbs__btn is-primary"
          href={safeUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => setOpened(true)}
        >
          {t("fiscal.bill.providerPrint")}
        </a>
      ) : null}
      {opened && !confirmed ? (
        <button
          type="button"
          className="fbs__btn"
          onClick={() => {
            rememberPrinted(documentId);
            setConfirmed(true);
            onConfirmed?.();
          }}
        >
          {t("fiscal.bill.paperConfirmed")}
        </button>
      ) : null}
      {confirmed ? <p>{t("fiscal.bill.paperRecorded")}</p> : null}
    </div>
  );
}
