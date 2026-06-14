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

/** Pedido de compra imprimível. */
export function PurchaseOrderDocument({
  envelope,
}: {
  envelope: DocumentEnvelope<PurchaseOrderDocumentData>;
}) {
  const d = envelope.data;
  const currency = envelope.branch.currency;
  const tz = envelope.branch.timezone;

  return (
    <div className="doc-body doc-purchase">
      <dl className="doc-meta doc-meta-grid">
        <div>
          <dt>Fornecedor</dt>
          <dd>{d.supplier}</dd>
        </div>
        <div>
          <dt>Pedido</dt>
          <dd>{d.code}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>{purchaseStatusLabel(d.status)}</dd>
        </div>
        <div>
          <dt>Criado em</dt>
          <dd>{formatDate(d.createdAt, tz)}</dd>
        </div>
        {d.receivedAt && (
          <div>
            <dt>Recebido em</dt>
            <dd>{formatDate(d.receivedAt, tz)}</dd>
          </div>
        )}
      </dl>

      <table className="doc-table">
        <thead>
          <tr>
            <th>Item</th>
            <th className="doc-num">Qtd</th>
            <th className="doc-num">Custo un.</th>
            <th className="doc-num">Total</th>
          </tr>
        </thead>
        <tbody>
          {d.items.map((item, index) => (
            <tr key={index}>
              <td>{item.name}</td>
              <td className="doc-num">
                {formatQuantity(item.quantity)} {unitLabel(item.unit)}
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
              Total
            </td>
            <td className="doc-num doc-strong">
              {formatMoney(d.totalCents, currency)}
            </td>
          </tr>
        </tfoot>
      </table>

      {d.notes && <p className="doc-note">Obs: {d.notes}</p>}
    </div>
  );
}
