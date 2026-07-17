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
import { useTranslation } from "react-i18next";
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
  const { t } = useTranslation();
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
              {realtimeActive ? t("kds.toolbar.live") : t("kds.toolbar.reconnecting")}
            </span>
          </div>
          <p>{t("kds.toolbar.activeTickets", { count: activeCount })}</p>
        </div>
      </div>

      <div className="production-toolbar-actions">
        <button
          className="production-icon-button"
          onClick={onRefresh}
          disabled={refreshing}
          title={t("kds.toolbar.refresh")}
          aria-label={t("kds.toolbar.refresh")}
        >
          <RefreshCcw size={18} className={refreshing ? "is-spinning" : ""} />
        </button>
        <button
          className="production-icon-button"
          onClick={onToggleFullscreen}
          title={fullscreen ? t("kds.toolbar.exitFullscreen") : t("kds.toolbar.enterFullscreen")}
          aria-label={fullscreen ? t("kds.toolbar.exitFullscreen") : t("kds.toolbar.enterFullscreen")}
        >
          {fullscreen ? <Minimize2 size={18} /> : <Expand size={18} />}
        </button>
      </div>

      <div className="production-filter-row">
        <div
          className="production-status-filter"
          aria-label={t("kds.toolbar.filterStatus")}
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
                {status === "ALL" ? t("kds.toolbar.all") : productionStatusLabel(t, status)}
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
            aria-label={t("kds.toolbar.filterStation")}
          >
            <option value="ALL">{t("kds.toolbar.allStations")}</option>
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
            aria-label={t("kds.toolbar.sortTickets")}
          >
            <option value="priority">{t("kds.toolbar.sortPriority")}</option>
            <option value="oldest">{t("kds.toolbar.sortOldest")}</option>
            <option value="table">{t("kds.toolbar.sortTable")}</option>
          </select>
        </label>

        <div
          className="production-view-toggle"
          aria-label={t("kds.toolbar.viewMode")}
        >
          <button
            className={viewMode === "status" ? "is-active" : ""}
            onClick={() => onViewModeChange("status")}
            title={t("kds.toolbar.byStatus")}
            aria-label={t("kds.toolbar.byStatus")}
            aria-pressed={viewMode === "status"}
          >
            <Columns3 size={17} />
          </button>
          <button
            className={viewMode === "station" ? "is-active" : ""}
            onClick={() => onViewModeChange("station")}
            title={t("kds.toolbar.byStation")}
            aria-label={t("kds.toolbar.byStation")}
            aria-pressed={viewMode === "station"}
          >
            <ChefHat size={17} />
          </button>
        </div>

        <div className="production-view-toggle" aria-label={t("kds.toolbar.density")}>
          <button
            className={density === "comfortable" ? "is-active" : ""}
            onClick={() => onDensityChange("comfortable")}
            title={t("kds.toolbar.comfortableTitle")}
            aria-label={t("kds.toolbar.comfortable")}
            aria-pressed={density === "comfortable"}
          >
            <StretchHorizontal size={17} />
          </button>
          <button
            className={density === "compact" ? "is-active" : ""}
            onClick={() => onDensityChange("compact")}
            title={t("kds.toolbar.compactTitle")}
            aria-label={t("kds.toolbar.compact")}
            aria-pressed={density === "compact"}
          >
            <Rows3 size={17} />
          </button>
        </div>
      </div>
    </header>
  );
}
