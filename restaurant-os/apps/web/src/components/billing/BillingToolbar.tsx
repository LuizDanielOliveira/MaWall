import { RefreshCcw, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { RestaurantTable } from '../../lib/api';
import type { BillingFilters } from './billing.types';

export function BillingToolbar({
  filters,
  tables,
  refreshing,
  onChange,
  onRefresh,
}: {
  filters: BillingFilters;
  tables: RestaurantTable[];
  refreshing: boolean;
  onChange: (next: Partial<BillingFilters>) => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();

  return (
    <div className="billing-toolbar">
      <label className="billing-search">
        <Search size={16} />
        <input
          value={filters.search}
          placeholder={t('billing.toolbar.searchPlaceholder')}
          onChange={(event) => onChange({ search: event.target.value })}
        />
      </label>

      <select
        aria-label={t('billing.toolbar.statusAria')}
        value={filters.status}
        onChange={(event) =>
          onChange({ status: event.target.value as BillingFilters['status'] })
        }
      >
        <option value="ALL">{t('billing.toolbar.allStatuses')}</option>
        <option value="OPEN">{t('billing.toolbar.statusOpen')}</option>
        <option value="PAYMENT_REQUESTED">
          {t('billing.toolbar.statusRequested')}
        </option>
        <option value="PARTIALLY_PAID">
          {t('billing.toolbar.statusPartial')}
        </option>
        <option value="PAID">{t('billing.toolbar.statusPaid')}</option>
        <option value="CLOSED">{t('billing.toolbar.statusClosed')}</option>
        <option value="CANCELLED">
          {t('billing.toolbar.statusCancelled')}
        </option>
      </select>

      <select
        aria-label={t('billing.toolbar.tableAria')}
        value={filters.tableId}
        onChange={(event) => onChange({ tableId: event.target.value })}
      >
        <option value="ALL">{t('billing.toolbar.allTables')}</option>
        {tables.map((table) => (
          <option key={table.id} value={table.id}>
            {table.name || t('billing.labels.table', { code: table.code })}
          </option>
        ))}
      </select>

      <select
        aria-label={t('billing.toolbar.periodAria')}
        value={filters.period}
        onChange={(event) =>
          onChange({ period: event.target.value as BillingFilters['period'] })
        }
      >
        <option value="today">{t('billing.toolbar.periodToday')}</option>
        <option value="24h">{t('billing.toolbar.period24h')}</option>
        <option value="7d">{t('billing.toolbar.period7d')}</option>
      </select>

      <select
        aria-label={t('billing.toolbar.sortAria')}
        value={filters.sort}
        onChange={(event) =>
          onChange({ sort: event.target.value as BillingFilters['sort'] })
        }
      >
        <option value="recent">{t('billing.toolbar.sortRecent')}</option>
        <option value="oldest">{t('billing.toolbar.sortOldest')}</option>
        <option value="highest">{t('billing.toolbar.sortHighest')}</option>
        <option value="lowest">{t('billing.toolbar.sortLowest')}</option>
        <option value="remaining">{t('billing.toolbar.sortRemaining')}</option>
        <option value="table">{t('billing.toolbar.sortTable')}</option>
        <option value="status">{t('billing.toolbar.sortStatus')}</option>
      </select>

      <button
        className="billing-refresh-button"
        title={t('billing.toolbar.refresh')}
        disabled={refreshing}
        onClick={onRefresh}
      >
        <RefreshCcw size={16} className={refreshing ? 'is-spinning' : ''} />
      </button>
    </div>
  );
}
