import { useTranslation } from "react-i18next";
import type {
  DocumentEnvelope,
  PurchaseOrderDocumentData,
} from "../../lib/api";
import {
  formatDate,
  formatMoney,
  formatQuantity,
  purchaseStatusLabel,
  unitLabel,
} from "./documents.utils";

/** Pedido de compra imprimivel. */
export function PurchaseOrderDocument({
  envelope,
}: {
  envelope: DocumentEnvelope<PurchaseOrderDocumentData>;
}) {
  const { t } = useTranslation();
  const d = envelope.data;
  const currency = envelope.branch.currency;
  const tz = envelope.branch.timezone;

  return (
    <div className="doc-body doc-purchase">
      <dl className="doc-meta doc-meta-grid">
        <div>
          <dt>{t("documents.purchase.supplier")}</dt>
          <dd>{d.supplier}</dd>
        </div>
        <div>
          <dt>{t("documents.purchase.order")}</dt>
          <dd>{d.code}</dd>
        </div>
        <div>
          <dt>{t("documents.purchase.status")}</dt>
          <dd>{purchaseStatusLabel(t, d.status)}</dd>
        </div>
        <div>
          <dt>{t("documents.purchase.createdAt")}</dt>
          <dd>{formatDate(d.createdAt, tz)}</dd>
        </div>
        {d.receivedAt && (
          <div>
            <dt>{t("documents.purchase.receivedAt")}</dt>
            <dd>{formatDate(d.receivedAt, tz)}</dd>
          </div>
        )}
      </dl>

      <table className="doc-table">
        <thead>
          <tr>
            <th>{t("documents.purchase.item")}</th>
            <th className="doc-num">{t("documents.purchase.quantity")}</th>
            <th className="doc-num">{t("documents.purchase.unitCost")}</th>
            <th className="doc-num">{t("documents.purchase.total")}</th>
          </tr>
        </thead>
        <tbody>
          {d.items.map((item, index) => (
            <tr key={index}>
              <td>{item.name}</td>
              <td className="doc-num">
                {formatQuantity(item.quantity)} {unitLabel(t, item.unit)}
              </td>
              <td className="doc-num">
                {formatMoney(item.unitCostCents, currency)}
              </td>
              <td className="doc-num">
                {formatMoney(item.totalCents, currency)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={3} className="doc-num doc-strong">
              {t("documents.purchase.total")}
            </td>
            <td className="doc-num doc-strong">
              {formatMoney(d.totalCents, currency)}
            </td>
          </tr>
        </tfoot>
      </table>

      {d.notes && (
        <p className="doc-note">{t("documents.purchase.notes", { notes: d.notes })}</p>
      )}
    </div>
  );
}
