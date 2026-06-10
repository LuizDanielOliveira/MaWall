import { CircleDollarSign } from 'lucide-react';
import type { Bill } from '../../lib/api';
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
  if (loading) {
    return <div className="billing-list-state">Carregando contas...</div>;
  }

  if (bills.length === 0) {
    return (
      <div className="billing-list-state">
        <CircleDollarSign size={24} />
        <strong>Nenhuma conta encontrada</strong>
        <span>Ajuste os filtros ou aguarde uma nova sessão de mesa.</span>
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
