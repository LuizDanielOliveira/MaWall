import type {
  DocumentEnvelope,
  DailyReportDocumentData,
} from "../../lib/api";
import { formatDate, formatMoney, paymentMethodLabel } from "./documents.utils";

/** Relatório diário imprimível — resumo gerencial. */
export function DailyReportDocument({
  envelope,
}: {
  envelope: DocumentEnvelope<DailyReportDocumentData>;
}) {
  const { overview, payments, topProducts } = envelope.data;
  const currency = envelope.branch.currency;
  const tz = envelope.branch.timezone;
  const sales = overview.sales;

  return (
    <div className="doc-body doc-report">
      <p className="doc-report-period">
        Período: {formatDate(overview.period.from, tz)} —{" "}
        {formatDate(overview.period.to, tz)}
      </p>

      <p className="doc-section-title">Vendas</p>
      <dl className="doc-totals">
        <div>
          <dt>Vendas brutas</dt>
          <dd>{formatMoney(sales.grossSalesCents, currency)}</dd>
        </div>
        <div>
          <dt>Taxa de serviço</dt>
          <dd>{formatMoney(sales.serviceFeeCents, currency)}</dd>
        </div>
        <div>
          <dt>Descontos</dt>
          <dd>- {formatMoney(sales.discountCents, currency)}</dd>
        </div>
        <div className="doc-totals-grand">
          <dt>Vendas líquidas</dt>
          <dd>{formatMoney(sales.netSalesCents, currency)}</dd>
        </div>
        <div>
          <dt>Contas fechadas</dt>
          <dd>{sales.billsClosed}</dd>
        </div>
        <div>
          <dt>Itens vendidos</dt>
          <dd>{sales.itemsSold}</dd>
        </div>
        <div>
          <dt>Ticket médio</dt>
          <dd>{formatMoney(sales.averageTicketCents, currency)}</dd>
        </div>
      </dl>

      {payments.methods.length > 0 && (
        <>
          <p className="doc-section-title">Pagamentos</p>
          <dl className="doc-totals">
            {payments.methods.map((method) => (
              <div key={method.method}>
                <dt>{paymentMethodLabel(method.method)}</dt>
                <dd>{formatMoney(method.amountCents, currency)}</dd>
              </div>
            ))}
            <div className="doc-totals-grand">
              <dt>Total recebido</dt>
              <dd>{formatMoney(payments.totalCents, currency)}</dd>
            </div>
          </dl>
        </>
      )}

      {topProducts.length > 0 && (
        <>
          <p className="doc-section-title">Produtos mais vendidos</p>
          <table className="doc-table">
            <thead>
              <tr>
                <th>Produto</th>
                <th className="doc-num">Qtd</th>
                <th className="doc-num">Receita</th>
              </tr>
            </thead>
            <tbody>
              {topProducts.map((product) => (
                <tr key={product.productId}>
                  <td>{product.name}</td>
                  <td className="doc-num">{product.quantitySold}</td>
                  <td className="doc-num">
                    {formatMoney(product.revenueCents, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <p className="doc-section-title">Operação</p>
      <dl className="doc-totals">
        <div>
          <dt>Sessões atendidas</dt>
          <dd>{overview.operations.sessionsCount}</dd>
        </div>
        <div>
          <dt>Tempo médio de mesa</dt>
          <dd>{overview.operations.averageSessionMinutes} min</dd>
        </div>
        <div>
          <dt>Comandas entregues</dt>
          <dd>{overview.operations.ticketsDelivered}</dd>
        </div>
        <div>
          <dt>Reservas</dt>
          <dd>{overview.operations.reservationsCount}</dd>
        </div>
        <div>
          <dt>CMV</dt>
          <dd>
            {formatMoney(overview.inventory.cmvCents, currency)} (
            {overview.inventory.cmvPercent}%)
          </dd>
        </div>
        <div>
          <dt>Perdas</dt>
          <dd>{formatMoney(overview.inventory.wasteCostCents, currency)}</dd>
        </div>
      </dl>
    </div>
  );
}
