import type { BillStatus } from '../../lib/api';
import { billStatusLabel } from './billing.utils';

export function BillStatusPill({ status }: { status: BillStatus }) {
  return (
    <span className={`bill-status-pill status-${status.toLowerCase()}`}>
      {billStatusLabel[status]}
    </span>
  );
}
