import { RefreshCcw, Search } from 'lucide-react';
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
  return (
    <div className="billing-toolbar">
      <label className="billing-search">
        <Search size={16} />
        <input
          value={filters.search}
          placeholder="Mesa, conta, sessão ou pagamento"
          onChange={(event) => onChange({ search: event.target.value })}
        />
      </label>

      <select
        aria-label="Status da conta"
        value={filters.status}
        onChange={(event) =>
          onChange({ status: event.target.value as BillingFilters['status'] })
        }
      >
        <option value="ALL">Todos os status</option>
        <option value="OPEN">Abertas</option>
        <option value="PAYMENT_REQUESTED">Conta solicitada</option>
        <option value="PARTIALLY_PAID">Parcialmente pagas</option>
        <option value="PAID">Pagas</option>
        <option value="CLOSED">Fechadas</option>
        <option value="CANCELLED">Canceladas</option>
      </select>

      <select
        aria-label="Mesa"
        value={filters.tableId}
        onChange={(event) => onChange({ tableId: event.target.value })}
      >
        <option value="ALL">Todas as mesas</option>
        {tables.map((table) => (
          <option key={table.id} value={table.id}>
            {table.name || `Mesa ${table.code}`}
          </option>
        ))}
      </select>

      <select
        aria-label="Período"
        value={filters.period}
        onChange={(event) =>
          onChange({ period: event.target.value as BillingFilters['period'] })
        }
      >
        <option value="today">Hoje</option>
        <option value="24h">Últimas 24h</option>
        <option value="7d">Últimos 7 dias</option>
      </select>

      <select
        aria-label="Ordenação"
        value={filters.sort}
        onChange={(event) =>
          onChange({ sort: event.target.value as BillingFilters['sort'] })
        }
      >
        <option value="recent">Mais recentes</option>
        <option value="oldest">Mais antigas</option>
        <option value="highest">Maior valor</option>
        <option value="lowest">Menor valor</option>
        <option value="remaining">Maior restante</option>
        <option value="table">Por mesa</option>
        <option value="status">Por status</option>
      </select>

      <button
        className="billing-refresh-button"
        title="Atualizar contas"
        disabled={refreshing}
        onClick={onRefresh}
      >
        <RefreshCcw size={16} className={refreshing ? 'is-spinning' : ''} />
      </button>
    </div>
  );
}
