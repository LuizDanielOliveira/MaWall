import { Map } from "lucide-react";
import { lazy, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  ApiError,
  type RestaurantTable,
  type TableStatus,
} from "../../lib/api";

const FloorMapCanvas = lazy(() =>
  import("../../components/floor-map/FloorMapCanvas").then(({ FloorMapCanvas }) => ({ default: FloorMapCanvas })),
);
const SalonView = lazy(() =>
  import("../../components/floor-map/SalonView").then(({ SalonView }) => ({ default: SalonView })),
);

export function FloorSection({
  tables,
  selectedTableId,
  token,
  canEditMap,
  onSelectTable,
  onOpenTable,
  onChangeStatus,
  onRefresh,
}: {
  tables: RestaurantTable[];
  selectedTableId: string | null;
  token: string | null;
  canEditMap: boolean;
  onSelectTable: (tableId: string | null) => void;
  onOpenTable: (tableId: string, ai?: { decisionId: string }) => void;
  onChangeStatus: (
    table: RestaurantTable,
    status: TableStatus,
  ) => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [editingMap, setEditingMap] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [seedError, setSeedError] = useState<string | null>(null);

  async function handleSeedDefault() {
    if (!token) return;
    setSeeding(true);
    setSeedError(null);
    try {
      await api.seedDefaultFloorMap(token);
      await onRefresh();
    } catch (err) {
      setSeedError(
        err instanceof ApiError
          ? err.message
          : t("overview.floor.seedError"),
      );
    } finally {
      setSeeding(false);
    }
  }

  if (tables.length === 0) {
    return (
      <div className="page-stack floor-operation-page">
        <section className="panel panel-large floor-page-panel">
          <PanelHeader
            icon={<Map />}
            title={t("overview.floor.emptyTitle")}
            subtitle={t("overview.floor.emptySubtitle")}
          />
          <div className="empty-state floor-empty-state">
            <p>{t("overview.floor.noTables")}</p>
            {canEditMap && (
              <button
                type="button"
                className="map-action-button is-primary"
                onClick={() => void handleSeedDefault()}
                disabled={seeding}
              >
                {seeding ? t("overview.floor.creating") : t("overview.floor.createDefault")}
              </button>
            )}
            {seedError && <span className="floor-empty-error">{seedError}</span>}
          </div>
        </section>
      </div>
    );
  }

  if (editingMap) {
    return (
      <div className="cc-floor-page is-editing">
        <FloorMapCanvas
          token={token}
          tables={tables}
          selectedTableId={selectedTableId}
          onSelectTable={onSelectTable}
          onOpenTable={onOpenTable}
          onChangeStatus={onChangeStatus}
          onRefresh={onRefresh}
          canEdit={canEditMap}
          defaultEditorMode
          onEditorModeChange={setEditingMap}
        />
      </div>
    );
  }

  return (
    <div className="cc-floor-page">
      <SalonView
        token={token}
        tables={tables}
        canEdit={canEditMap}
        onOpenTable={onOpenTable}
        onChangeStatus={onChangeStatus}
        onEditMap={() => {
          // Editor é experiência separada: avisa que a operação segue viva.
          if (window.confirm(t("floor.editor.enterNotice"))) {
            setEditingMap(true);
          }
        }}
      />
    </div>
  );
}

function PanelHeader({
  icon,
  title,
  subtitle,
}: {
  icon?: ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <header className="panel-header">
      <div>
        <h2>
          {icon}
          {title}
        </h2>
        <p>{subtitle}</p>
      </div>
    </header>
  );
}
