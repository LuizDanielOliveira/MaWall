import { useTranslation } from 'react-i18next';
import type { Bill, BillsOutstanding } from '../../lib/api';
import { formatMoney } from './billing.utils';

/**
 * Os contadores por estado sao da LISTA do periodo — e dizem isso no rotulo.
 * "Em aberto" nao: saldo nao e recorte de periodo. Ele vem inteiro do servidor
 * (`/bills/outstanding`) e, quando nao veio, mostra que nao veio — nunca a soma
 * parcial da lista, que afirmava menos do que se devia.
 */
export function BillingMetrics({
  bills,
  outstanding,
}: {
  bills: Bill[];
  outstanding: BillsOutstanding | null | undefined;
}) {
  const { t } = useTranslation();
  const metrics = [
    [
      t('billing.metrics.open'),
      bills.filter((bill) => bill.status === 'OPEN').length,
    ],
    [
      t('billing.metrics.waiting'),
      bills.filter((bill) => bill.status === 'PAYMENT_REQUESTED').length,
    ],
    [
      t('billing.metrics.partial'),
      bills.filter((bill) => bill.status === 'PARTIALLY_PAID').length,
    ],
    [
      t('billing.metrics.paid'),
      bills.filter((bill) => bill.status === 'PAID').length,
    ],
    [
      t('billing.metrics.closedInPeriod'),
      bills.filter((bill) => bill.status === 'CLOSED').length,
    ],
  ] as const;

  return (
    <div className="billing-metrics">
      {metrics.map(([label, value]) => (
        <div key={label} className="billing-metric">
          <span>{label}</span>
          <strong>{value}</strong>
        </div>
      ))}
      <div
        className="billing-metric is-money"
        title={t('billing.metrics.outstandingHint')}
      >
        <span>{t('billing.metrics.outstanding')}</span>
        {outstanding ? (
          <>
            <strong>{formatMoney(outstanding.owedCents)}</strong>
            {outstanding.overpaidCents > 0 && (
              <small>
                {t('billing.metrics.overpaid')}{' '}
                {formatMoney(outstanding.overpaidCents)}
              </small>
            )}
          </>
        ) : (
          <strong aria-label={t('billing.metrics.outstandingUnavailable')}>
            —
          </strong>
        )}
      </div>
    </div>
  );
}
