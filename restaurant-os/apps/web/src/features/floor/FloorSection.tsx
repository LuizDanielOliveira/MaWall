import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Map } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  ApiError,
  type RestaurantTable,
  type TableStatus,
} from "../../lib/api";
import { FloorModal } from "../../components/floor-map/FloorModal";
import {
  canCreateFloorMap,
  deriveFloorMapAuthorityState,
  floorMapRemoteState,
  parseActiveFloorMap,
} from "../../lib/floor-map-authority";
import {
  isRemoteDataRenderable,
  type RemoteDataSourceState,
} from "../../lib/remote-data-state";
import {
  RemoteDataBoundary,
} from "../../components/remote-data/RemoteDataBoundary";
import {
  useOnlineStatus,
} from "../../components/remote-data/use-online-status";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
// SalonView e estatico DE PROPOSITO: FloorSection sem SalonView e um frame de
// esqueleto — os dois sempre carregavam juntos, mas como chunks separados eram
// DUAS idas a rede em serie no caminho critico do salao. Import estatico funde
// tudo no proprio chunk da secao (uma ida so). O editor (FloorMapCanvas)
// continua lazy: ele e pesado e so entra quando alguem edita o mapa.
import { SalonView } from "../../components/floor-map/SalonView";

const loadFloorMapCanvas = () =>
  import("../../components/floor-map/FloorMapCanvas");
const FloorMapCanvas = retryableLazyComponent(() =>
  loadFloorMapCanvas().then(({ FloorMapCanvas }) => ({
    default: FloorMapCanvas,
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
  onRemoteSourcesChange,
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
  onRemoteSourcesChange?: (sources: RemoteDataSourceState[]) => void;
}) {
  const { t } = useTranslation();
  const [editingMap, setEditingMap] = useState(false);
  const [editorPending, startEditorTransition] = useTransition();
  const [enterEditorOpen, setEnterEditorOpen] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [seedError, setSeedError] = useState<string | null>(null);
  const [childRemoteSources, setChildRemoteSources] = useState<
    RemoteDataSourceState[]
  >([]);
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const activeMapQuery = useQuery({
    queryKey: ["floor-map", "active"],
    queryFn: async () =>
      parseActiveFloorMap(await api.activeFloorMap(token as string)),
    enabled: Boolean(token),
    retry: false,
    staleTime: 60_000,
    // Regra UI-01 de cadencia: a autoridade abaixo usa staleAfterMs = 2min e o
    // mapa nao tem invalidacao realtime. Sem refetch garantido MENOR que essa
    // janela, dataUpdatedAt envelhece alem dela e "stale-refetch" (comandos
    // bloqueados) vira permanente no salao. W/2 mantem o dado sempre dentro da
    // janela; em aba oculta o intervalo pausa e o focus refetch cobre a volta.
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const activeMapAuthority = deriveFloorMapAuthorityState({
    signal: activeMapQuery,
    hasData: activeMapQuery.data !== undefined,
    online,
    enabled: Boolean(token),
    staleAfterMs: 2 * 60_000,
  });
  const activeMap =
    activeMapAuthority === "known-missing"
      ? null
      : (activeMapQuery.data ?? null);
  const activeMapState = floorMapRemoteState(activeMapAuthority);
  const mapRemoteSource = useMemo<RemoteDataSourceState>(
    () => ({
      state: activeMapState,
      updatedAt: activeMapQuery.dataUpdatedAt,
    }),
    [activeMapQuery.dataUpdatedAt, activeMapState],
  );
  const reportChildRemoteSources = useCallback(
    (sources: RemoteDataSourceState[]) => setChildRemoteSources(sources),
    [],
  );
  const childSourcesAreVisible = Boolean(
    (tables.length > 0 || editingMap) &&
      activeMap &&
      isRemoteDataRenderable(activeMapState),
  );

  useEffect(() => {
    onRemoteSourcesChange?.([
      mapRemoteSource,
      ...(childSourcesAreVisible ? childRemoteSources : []),
    ]);
  }, [
    childRemoteSources,
    childSourcesAreVisible,
    mapRemoteSource,
    onRemoteSourcesChange,
  ]);

  async function handleSeedDefault() {
    if (!token || !canEditMap || !canCreateFloorMap(activeMapAuthority)) return;
    setSeeding(true);
    setSeedError(null);
    try {
      const seededMap = parseActiveFloorMap(
        await api.seedDefaultFloorMap(token),
      );
      // The confirmed 404 is no longer true as soon as seeding succeeds. Make
      // that transition atomic in the shared cache so a failing follow-up
      // refetch cannot expose the create command a second time.
      queryClient.setQueryData(["floor-map", "active"], seededMap);
      await Promise.all([activeMapQuery.refetch(), onRefresh()]);
    } catch (err) {
      setSeedError(
        err instanceof ApiError ? err.message : t("overview.floor.seedError"),
      );
      // Timeout/malformed response can leave the POST outcome unknown. Keep
      // `seeding` true while re-reading authority; only a fresh 404 may expose
      // the create command again.
      try {
        await activeMapQuery.refetch();
      } catch {
        // React Query normally resolves refetch errors into its result. If a
        // custom throw policy is introduced, the query still owns the error
        // state and the boundary remains fail-closed.
      }
    } finally {
      setSeeding(false);
    }
  }

  if (tables.length === 0 && !editingMap) {
    return (
      <RemoteDataBoundary
        state={activeMapState}
        updatedAt={activeMapQuery.dataUpdatedAt}
        surface="floor-map-empty"
        onRetry={() => activeMapQuery.refetch()}
        blockInteractionWhenStale
      >
        <div className="page-stack floor-operation-page">
          <section className="panel panel-large floor-page-panel">
            <PanelHeader
              icon={<Map />}
              title={t("overview.floor.emptyTitle")}
              subtitle={t("overview.floor.emptySubtitle")}
            />
            <div className="empty-state floor-empty-state">
              <p>{t("overview.floor.noTables")}</p>
              {canEditMap && canCreateFloorMap(activeMapAuthority) ? (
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
              ) : canEditMap && activeMapAuthority === "ready" ? (
                <button
                  type="button"
                  className="map-action-button is-primary"
                  onClick={() => setEditingMap(true)}
                >
                  {t("floor.controls.editPlan")}
                </button>
              ) : null}
              {seedError && (
                <span className="floor-empty-error">{seedError}</span>
              )}
            </div>
          </section>
        </div>
      </RemoteDataBoundary>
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
          activeMap={activeMap}
          activeMapAuthority={activeMapAuthority}
          activeMapUpdatedAt={activeMapQuery.dataUpdatedAt}
          onRetryActiveMap={() => activeMapQuery.refetch()}
          onRemoteSourcesChange={reportChildRemoteSources}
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
        activeMap={activeMap}
        activeMapAuthority={activeMapAuthority}
        activeMapUpdatedAt={activeMapQuery.dataUpdatedAt}
        onRetryActiveMap={() => activeMapQuery.refetch()}
        onRemoteSourcesChange={reportChildRemoteSources}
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
