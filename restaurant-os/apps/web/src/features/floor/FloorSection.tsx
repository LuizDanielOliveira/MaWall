import { DialogPresence } from "../../ui/dialog-presence";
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
import { withLocalePart } from "../../i18n";
import { useAuth } from "../../auth/use-auth";
import { FloorStudioBoundary } from "./FloorStudioBoundary";
import { floorStudioScope, readFloorSpatialRenderer, writeFloorSpatialRenderer, type FloorSpatialRenderer } from "./floor-studio-preference";
// SalonView e estatico DE PROPOSITO: FloorSection sem SalonView e um frame de
// esqueleto — os dois sempre carregavam juntos, mas como chunks separados eram
// DUAS idas a rede em serie no caminho critico do salao. Import estatico funde
// tudo no proprio chunk da secao (uma ida so). O editor (FloorMapCanvas)
// continua lazy: ele e pesado e so entra quando alguem edita o mapa.
import { SalonView } from "../../components/floor-map/SalonView";
import { floorMapWithStudioLayout } from "../../components/floor-map/salon-spatial-plan";
const loadFloorStudioBridge = withLocalePart("salonStudio", () =>
  import("./FloorStudioBridge").then((module) => ({ default: module.FloorStudioBridge })),
);
const FloorStudioBridge = retryableLazyComponent(loadFloorStudioBridge);
// O 3D sao ~40 arquivos (three, fiber, cena e arte, ~395 KiB gzip). Baixar so
// no clique deixava o operador olhando o carregamento; passar o ponteiro ou o
// foco no "Salao 3D" ja comeca o download. O import() fica no cache do modulo,
// entao o lazy acima reaproveita a mesma promessa. Falha aqui nao importa: o
// clique tenta de novo pelo caminho normal, com a tela de erro de sempre.
const preloadSpatialRenderer = (renderer: FloorSpatialRenderer) => {
  if (renderer === "studio") void loadFloorStudioBridge().catch(() => undefined);
};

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
  const { user, sessionVersion, authorizationIdentity } = useAuth();
  const [editingMap, setEditingMap] = useState(false);
  const [studioOpen, setStudioOpen] = useState(false);
  const [rendererChoice, setRendererChoice] = useState<{ scope: string | null; renderer: FloorSpatialRenderer } | null>(null);
  const [studioNotice, setStudioNotice] = useState<string | null>(null);
  const [studioRemoteSources, setStudioRemoteSources] = useState<RemoteDataSourceState[]>([]);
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
  const rawActiveMap =
    activeMapAuthority === "known-missing"
      ? null
      : (activeMapQuery.data ?? null);
  // O estudio continua recebendo o mapa CRU: ele le a propria planta pelo
  // bridge, e alimenta-lo com a projecao seria um caminho de volta redundante.
  const activeMap = rawActiveMap;
  const activeMapState = floorMapRemoteState(activeMapAuthority);
  const studioScope = floorStudioScope(user, activeMap?.id ?? null);
  const spatialRenderer = rendererChoice?.scope === studioScope ? rendererChoice.renderer : readFloorSpatialRenderer(studioScope);
  // A IDENTIDADE, NAO O PULSO. `authorizationRevision` avanca a cada `/me`
  // confirmado — de 30 em 30 segundos — e usa-la aqui remontava a ponte 3D
  // inteira nesse ritmo: o painel "Carregando dados" voltava, o <canvas>
  // morria e um contexto WebGL novo nascia, ate o navegador comecar a
  // derrubar os antigos. `authorizationIdentity` so muda quando a
  // autorizacao muda de verdade, que e quando remontar e o certo a fazer.
  const studioIdentity = `${studioScope}:${sessionVersion}:${authorizationIdentity}`;

  // A PLANTA DO ESTUDIO ALIMENTA O MAPA 2D TAMBEM.
  //
  // `PUT /floor-maps/:id/studio` grava numa tabela propria e nunca escreve nas
  // linhas classicas de `FloorObject`: por isso o "Mapa atual" ficava parado no
  // desenho antigo por mais que o dono mexesse no 3D. Ler as duas gavetas aqui
  // e o que faz as duas telas mostrarem a mesma planta.
  //
  // A CHAVE E A MESMA DO BRIDGE de proposito. Antes o modo classico nao pedia
  // nada e o 3D pedia ao montar; agora o classico pede uma vez e o 3D reaproveita
  // o cache — o total continua UMA requisicao no percurso inteiro. E sem
  // `refetchInterval`: quem vigia a versao e o `activeFloorMap`, que ja poll a
  // cada 60 s e cuja versao sobe a cada salvamento do estudio.
  //
  // `GET /floor-maps/:id/studio` pede `floor_map.view`, a MESMA permissao do
  // mapa ativo: nenhum garcom perde o mapa por causa desta leitura. Falhar
  // tambem e seguro — sem planta do estudio, o 2D volta ao mapa classico.
  const studioLayoutQuery = useQuery({
    queryKey: ['floor-map', 'studio', studioIdentity, activeMap?.id ?? null],
    queryFn: async ({ signal }) => api.floorMapStudio(token as string, activeMap!.id, signal),
    enabled: Boolean(token && activeMap?.id && isRemoteDataRenderable(activeMapState)),
    retry: false,
    staleTime: 60_000,
  });
  const classicMap = useMemo(
    () => (activeMap ? floorMapWithStudioLayout(activeMap, studioLayoutQuery.data?.layout ?? null) : null),
    [activeMap, studioLayoutQuery.data],
  );
  const changeRenderer = useCallback((renderer: FloorSpatialRenderer) => {
    setRendererChoice({ scope: studioScope, renderer });
    writeFloorSpatialRenderer(studioScope, renderer);
    setStudioNotice(null);
    setStudioRemoteSources([]);
  }, [studioScope]);
  const returnToClassic = useCallback(() => { setStudioOpen(false); changeRenderer('classic'); }, [changeRenderer]);
  const rendererUnavailable = useCallback(() => {
    returnToClassic();
    setStudioNotice(t("floor.studio.unavailable"));
  }, [returnToClassic, t]);
  const { refetch: refetchActiveMap } = activeMapQuery;
  const refreshMap = useCallback(async () => { await refetchActiveMap(); }, [refetchActiveMap]);
  const customizeStudio = useCallback(() => { if (canEditMap) setStudioOpen(true); }, [canEditMap]);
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
    !studioOpen && (tables.length > 0 || editingMap) &&
      activeMap &&
      isRemoteDataRenderable(activeMapState),
  );

  useEffect(() => {
    onRemoteSourcesChange?.([
      mapRemoteSource,
      ...(childSourcesAreVisible ? childRemoteSources : []),
      ...(spatialRenderer === 'studio' || studioOpen ? studioRemoteSources : []),
    ]);
  }, [
    childRemoteSources,
    childSourcesAreVisible,
    mapRemoteSource,
    onRemoteSourcesChange,
    spatialRenderer,
    studioOpen,
    studioRemoteSources,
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

  if (studioOpen && activeMap && studioScope && token) {
    return <FloorStudioBoundary key={studioIdentity} onBack={returnToClassic}>
      <FloorStudioBridge key={studioIdentity} map={activeMap} tables={tables} token={token} scope={studioScope} mapAuthority={activeMapAuthority} canEdit={canEditMap} editing onBack={() => setStudioOpen(false)} onUnavailable={rendererUnavailable} onCustomize={customizeStudio} onRefreshMap={refreshMap} onRemoteSourcesChange={setStudioRemoteSources} />
    </FloorStudioBoundary>;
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
      {studioNotice && <div className="floor-studio-notice" role="status"><span>{studioNotice}</span><button type="button" aria-label={t("floor.studio.closeNotice")} onClick={() => setStudioNotice(null)}>{t("floor.studio.close")}</button></div>}
      <SalonView
        token={token}
        tables={tables}
        canEdit={canEditMap}
        spatialRenderer={spatialRenderer}
        onSpatialRendererChange={changeRenderer}
        onSpatialRendererIntent={preloadSpatialRenderer}
        onCustomizeStudio={canEditMap ? customizeStudio : undefined}
        externalSelectedTableId={selectedTableId}
        onSelectedTableChange={onSelectTable}
        renderStudioScene={activeMap && studioScope && token ? (context) => <FloorStudioBoundary key={studioIdentity} onBack={returnToClassic}>
          <FloorStudioBridge key={studioIdentity} map={activeMap} tables={tables} token={token} scope={studioScope} mapAuthority={activeMapAuthority} canEdit={canEditMap} editing={false} context={context} onBack={returnToClassic} onUnavailable={rendererUnavailable} onCustomize={customizeStudio} onRefreshMap={refreshMap} onRemoteSourcesChange={setStudioRemoteSources} />
        </FloorStudioBoundary> : undefined}
        onOpenTable={onOpenTable}
        onChangeStatus={onChangeStatus}
        onEditMap={() => {
          void loadFloorMapCanvas().catch(() => undefined);
          setEnterEditorOpen(true);
        }}
        activeMap={classicMap}
        activeMapAuthority={activeMapAuthority}
        activeMapUpdatedAt={activeMapQuery.dataUpdatedAt}
        onRetryActiveMap={() => activeMapQuery.refetch()}
        onRemoteSourcesChange={reportChildRemoteSources}
      />
      {/* Editor é experiência separada: modal próprio (sem window.confirm). */}
      <DialogPresence>{enterEditorOpen && (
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
      )}</DialogPresence>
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
