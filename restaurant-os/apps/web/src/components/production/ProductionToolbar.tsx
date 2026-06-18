import {
  ChefHat,
  Columns3,
  Expand,
  ListFilter,
  Minimize2,
  Rows3,
  RefreshCcw,
  StretchHorizontal,
  Wine,
} from "lucide-react";
import type {
  ActiveProductionStatus,
  ProductionKind,
  ProductionSortMode,
  ProductionStatusFilter,
  ProductionViewMode,
} from "./production.types";
import { productionStatusLabel } from "./production.utils";

type ProductionToolbarProps = {
  kind: ProductionKind;
  title: string;
  activeCount: number;
  realtimeActive: boolean;
  selectedStatus: ProductionStatusFilter;
  selectedStationId: string;
  viewMode: ProductionViewMode;
  sortMode: ProductionSortMode;
  density: "comfortable" | "compact";
  onDensityChange: (density: "comfortable" | "compact") => void;
  stations: Array<{ id: string; name: string }>;
  statusCounts: Record<ActiveProductionStatus, number>;
  fullscreen: boolean;
  refreshing: boolean;
  onStatusChange: (status: ProductionStatusFilter) => void;
  onStationChange: (stationId: string) => void;
  onViewModeChange: (viewMode: ProductionViewMode) => void;
  onSortModeChange: (sortMode: ProductionSortMode) => void;
  onRefresh: () => void;
  onToggleFullscreen: () => void;
};

export function ProductionToolbar({
  kind,
  title,
  activeCount,
  realtimeActive,
  selectedStatus,
  selectedStationId,
  viewMode,
  sortMode,
  density,
  onDensityChange,
  stations,
  statusCounts,
  fullscreen,
  refreshing,
  onStatusChange,
  onStationChange,
  onViewModeChange,
  onSortModeChange,
  onRefresh,
  onToggleFullscreen,
}: ProductionToolbarProps) {
  const statuses: ("ALL" | ActiveProductionStatus)[] = [
    "ALL",
    "OPEN",
    "IN_PREPARATION",
    "READY",
  ];

  return (
    <header className="production-toolbar">
      <div className="production-toolbar-title">
        <span className="production-toolbar-icon">
          {kind === "kitchen" ? <ChefHat size={22} /> : <Wine size={22} />}
        </span>

        <div>
          <div className="production-title-line">
            <h2>{title}</h2>
            <span
              className={realtimeActive ? "kds-live is-active" : "kds-live"}
            >
              <i />
              {realtimeActive ? "Ao vivo" : "Reconectando"}
            </span>
          </div>
          <p>{activeCount} ticket(s) ativo(s)</p>
        </div>
      </div>

      <div className="production-toolbar-actions">
        <button
          className="production-icon-button"
          onClick={onRefresh}
          disabled={refreshing}
          title="Atualizar fila"
          aria-label="Atualizar fila"
        >
          <RefreshCcw size={18} className={refreshing ? "is-spinning" : ""} />
        </button>
        <button
          className="production-icon-button"
          onClick={onToggleFullscreen}
          title={fullscreen ? "Sair da tela cheia" : "Abrir em tela cheia"}
          aria-label={fullscreen ? "Sair da tela cheia" : "Abrir em tela cheia"}
        >
          {fullscreen ? <Minimize2 size={18} /> : <Expand size={18} />}
        </button>
      </div>

      <div className="production-filter-row">
        <div
          className="production-status-filter"
          aria-label="Filtrar por status"
        >
          {statuses.map((status) => {
            const count =
              status === "ALL"
                ? Object.values(statusCounts).reduce(
                    (total, value) => total + value,
                    0,
                  )
                : statusCounts[status];

            return (
              <button
                key={status}
                className={selectedStatus === status ? "is-active" : ""}
                onClick={() => onStatusChange(status)}
                aria-pressed={selectedStatus === status}
              >
                {status === "ALL" ? "Todos" : productionStatusLabel[status]}
                <span>{count}</span>
              </button>
            );
          })}
        </div>

        <label className="production-select-control production-station-select">
          <ListFilter size={16} />
          <select
            value={selectedStationId}
            onChange={(event) => onStationChange(event.target.value)}
            aria-label="Filtrar por estação"
          >
            <option value="ALL">Todas as estações</option>
            {stations.map((station) => (
              <option key={station.id} value={station.id}>
                {station.name}
              </option>
            ))}
          </select>
        </label>

        <label className="production-select-control production-sort-select">
          <select
            value={sortMode}
            onChange={(event) =>
              onSortModeChange(event.target.value as ProductionSortMode)
            }
            aria-label="Ordenar tickets"
          >
            <option value="priority">Prioridade</option>
            <option value="oldest">Mais antigos</option>
            <option value="table">Mesa</option>
          </select>
        </label>

        <div
          className="production-view-toggle"
          aria-label="Modo de visualização"
        >
          <button
            className={viewMode === "status" ? "is-active" : ""}
            onClick={() => onViewModeChange("status")}
            title="Colunas por status"
            aria-label="Colunas por status"
            aria-pressed={viewMode === "status"}
          >
            <Columns3 size={17} />
          </button>
          <button
            className={viewMode === "station" ? "is-active" : ""}
            onClick={() => onViewModeChange("station")}
            title="Colunas por estação"
            aria-label="Colunas por estação"
            aria-pressed={viewMode === "station"}
          >
            <ChefHat size={17} />
          </button>
        </div>

        <div className="production-view-toggle" aria-label="Densidade">
          <button
            className={density === "comfortable" ? "is-active" : ""}
            onClick={() => onDensityChange("comfortable")}
            title="Modo confortável (cards maiores)"
            aria-label="Modo confortável"
            aria-pressed={density === "comfortable"}
          >
            <StretchHorizontal size={17} />
          </button>
          <button
            className={density === "compact" ? "is-active" : ""}
            onClick={() => onDensityChange("compact")}
            title="Modo compacto (mais tickets na tela)"
            aria-label="Modo compacto"
            aria-pressed={density === "compact"}
          >
            <Rows3 size={17} />
          </button>
        </div>
      </div>
    </header>
  );
}
