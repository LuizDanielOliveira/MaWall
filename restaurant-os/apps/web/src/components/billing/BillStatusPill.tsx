import type { BillStatus } from '../../lib/api';
import { StatusBadge } from '../../ui/components';
import { billStatus } from '../../ui/status';

/** Pílula de status da conta — agora via Design System (StatusBadge + tone). */
export function BillStatusPill({ status }: { status: BillStatus }) {
  return <StatusBadge info={billStatus[status]} />;
}
