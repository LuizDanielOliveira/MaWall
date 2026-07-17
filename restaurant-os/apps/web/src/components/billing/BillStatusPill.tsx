import { useTranslation } from 'react-i18next';
import type { BillStatus } from '../../lib/api';
import { StatusBadge } from '../../ui/components';
import { billStatus } from '../../ui/status';
import { billStatusLabel } from './billing.utils';

/** Pilula de status da conta — tom do Design System, rotulo via i18n. */
export function BillStatusPill({ status }: { status: BillStatus }) {
  const { t } = useTranslation();

  return (
    <StatusBadge
      info={{ label: billStatusLabel(t, status), tone: billStatus[status].tone }}
    />
  );
}
