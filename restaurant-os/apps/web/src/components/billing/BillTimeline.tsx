import { useTranslation } from 'react-i18next';
import type { Bill } from '../../lib/api';
import { formatBillTime, getBillTimeline } from './billing.utils';

export function BillTimeline({ bill }: { bill: Bill }) {
  const { t } = useTranslation();
  const entries = getBillTimeline(t, bill);

  return (
    <details className="bill-timeline">
      <summary>
        <strong>{t('billing.timeline.title')}</strong>
        <span>{t('billing.timeline.events', { count: entries.length })}</span>
      </summary>
      <div>
        {entries.map((entry) => (
          <article
            key={entry.id}
            className={entry.tone ? `timeline-${entry.tone}` : undefined}
          >
            <time>{formatBillTime(entry.at)}</time>
            <div>
              <strong>{entry.label}</strong>
              {entry.detail && <span>{entry.detail}</span>}
            </div>
          </article>
        ))}
      </div>
    </details>
  );
}
