import { Map } from "lucide-react";
import { lazy, useState, useTransition, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  ApiError,
  type RestaurantTable,
  type TableStatus,
} from "../../lib/api";
import { FloorModal } from "../../components/floor-map/FloorModal";

const loadFloorMapCanvas = () =>
  import("../../components/floor-map/FloorMapCanvas");
const FloorMapCanvas = lazy(() =>
  loadFloorMapCanvas().then(({ FloorMapCanvas }) => ({
    default: FloorMapCanvas,
  })),
);
const SalonView = lazy(() =>
  import("../../components/floor-map/SalonView").then(({ SalonView }) => ({
    default: SalonView,
  })),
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
  const [editorPending, startEditorTransition] = useTransition();
  const [enterEditorOpen, setEnterEditorOpen] = useState(false);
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
        err instanceof ApiError ? err.message : t("overview.floor.seedError"),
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
                {seeding
                  ? t("overview.floor.creating")
                  : t("overview.floor.createDefault")}
              </button>
            )}
            {seedError && (
              <span className="floor-empty-error">{seedError}</span>
            )}
          </div>
        </section>
      </div>
    );
  }

  if (editingMap) {
    return (
      <div
        className={`cc-floor-page is-editing${editorPending ? " is-transitioning" : ""}`}
        aria-busy={editorPending}
      >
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
          onEditorModeChange={(nextMode) => {
            startEditorTransition(() => setEditingMap(nextMode));
          }}
        />
      </div>
    );
  }

  return (
    <div
      className={`cc-floor-page${editorPending ? " is-transitioning" : ""}`}
      aria-busy={editorPending}
    >
      <SalonView
        token={token}
        tables={tables}
        canEdit={canEditMap}
        onOpenTable={onOpenTable}
        onChangeStatus={onChangeStatus}
        onEditMap={() => {
          void loadFloorMapCanvas().catch(() => undefined);
          setEnterEditorOpen(true);
        }}
      />
      {/* Editor é experiência separada: modal próprio (sem window.confirm). */}
      {enterEditorOpen && (
        <FloorModal
          title={t("floor.editor.enterTitle")}
          body={t("floor.editor.enterNotice")}
          onDismiss={() => setEnterEditorOpen(false)}
          actions={[
            {
              id: "cancel",
              label: t("floor.editor.enterCancel"),
              tone: "neutral",
              onSelect: () => setEnterEditorOpen(false),
            },
            {
              id: "enter",
              label: t("floor.editor.enterCta"),
              tone: "primary",
              onSelect: () => {
                setEnterEditorOpen(false);
                startEditorTransition(() => setEditingMap(true));
              },
            },
          ]}
        />
      )}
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
