import { useTranslation } from "react-i18next";

/** The same sheet used by table QR issuance and the paginated print regression. */
export function TableQrPrintDocument({ storeName, tableLabel, qr, publicLink }: {
  storeName: string;
  tableLabel: string;
  qr: string | null;
  publicLink: string;
}) {
  const { t } = useTranslation();
  return (
    <div className="sfv-qr-print sfx-qrprint">
      <h2>{storeName}</h2>
      <h3>{tableLabel}</h3>
      {qr ? <img src={qr} alt={t("storefrontV5.admin.tableQrAlt", { table: tableLabel })} />
        : <p role="status">{t("storefrontV5.admin.loading")}</p>}
      <p>{t("storefrontV5.admin.qrInstructions")}</p>
      <small>{publicLink}</small>
    </div>
  );
}
