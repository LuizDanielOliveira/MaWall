import type { Bill } from '../../lib/api';
import { formatBillTime, getBillTimeline } from './billing.utils';

export function BillTimeline({ bill }: { bill: Bill }) {
  const entries = getBillTimeline(bill);

  return (
    <details className="bill-timeline">
      <summary>
        <strong>Timeline</strong>
        <span>{entries.length} eventos</span>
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
