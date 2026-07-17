import { CircleDollarSign } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Bill } from '../../lib/api';
import { Skeleton } from '../../ui/components';
import { BillCard } from './BillCard';

export function BillsList({
  bills,
  selectedBillId,
  now,
  loading,
  onSelect,
}: {
  bills: Bill[];
  selectedBillId: string | null;
  now: number;
  loading: boolean;
  onSelect: (billId: string) => void;
}) {
  const { t } = useTranslation();

  if (loading) {
    return (
      <div className="bills-list" role="status">
        <span className="ros-sr-only">{t('billing.list.loading')}</span>
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} height={78} radius={12} />
        ))}
      </div>
    );
  }

  if (bills.length === 0) {
    return (
      <div className="billing-list-state">
        <CircleDollarSign size={24} />
        <strong>{t('billing.list.emptyTitle')}</strong>
        <span>{t('billing.list.emptyBody')}</span>
      </div>
    );
  }

  return (
    <div className="bills-list">
      {bills.map((bill) => (
        <BillCard
          key={bill.id}
          bill={bill}
          selected={bill.id === selectedBillId}
          now={now}
          onSelect={() => onSelect(bill.id)}
        />
      ))}
    </div>
  );
}
