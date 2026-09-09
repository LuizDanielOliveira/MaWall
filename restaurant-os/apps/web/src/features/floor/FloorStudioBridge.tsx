import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { studioT } from '../../i18n/studio-copy';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, type FloorMap, type RestaurantTable } from '../../lib/api';
import { useAuth } from '../../auth/use-auth';
import { aggregateRemoteDataSources, deriveRemoteDataState, isRemoteDataRenderable, type RemoteDataSourceState } from '../../lib/remote-data-state';
import { type FloorMapAuthorityState } from '../../lib/floor-map-authority';
import { useOnlineStatus } from '../../components/remote-data/use-online-status';
import { RemoteDataBoundary } from '../../components/remote-data/RemoteDataBoundary';
import type { SalonStudioSceneContext } from '../../components/floor-map/SalonView';
import { SalonStudioOperational } from '../../components/floor-map/SalonStudioOperational';
import { deriveStudioDocument, serializeStudioLayout, studioTableBlueprintSignature } from '../../components/floor-map/salon-studio-persistence';
import type { StudioDocument } from '../../components/floor-map/salon-studio-model';
import { retryableLazyComponent } from '../../lib/retryable-lazy';
import { FloorStudioBoundary } from './FloorStudioBoundary';

// The catalog, editor history and importers are not needed to serve a table.
const SalonStudio = retryableLazyComponent(() => import('../../components/floor-map/SalonStudio').then(module => ({ default: module.SalonStudio })));

export function FloorStudioBridge({ map, tables, token, scope, mapAuthority, canEdit, editing, context, onBack, onUnavailable, onCustomize, onRefreshMap, onRemoteSourcesChange }: {
  map: FloorMap; tables: RestaurantTable[]; token: string; scope: string;
  mapAuthority: FloorMapAuthorityState; canEdit: boolean; editing: boolean;
  context?: SalonStudioSceneContext; onBack: () => void; onUnavailable: () => void;
  onCustomize: () => void; onRefreshMap: () => Promise<unknown>;
  onRemoteSourcesChange: (sources: RemoteDataSourceState[]) => void;
}) {
  const auth = useAuth();
  const online = useOnlineStatus();
  const queryClient = useQueryClient();
  // Mesma razao do `studioIdentity` em `FloorSection`: esta identidade entra
  // na CHAVE DA CONSULTA. Com o pulso de `/me` aqui, a cada 30 segundos a
  // chave mudava, `query.data` voltava a `undefined` e o salao inteiro
  // reaparecia como "Carregando dados" — piscando, e reconstruindo a cena.
  const identity = `${scope}:${auth.sessionVersion}:${auth.authorizationIdentity}`;
  useTranslation();
  const queryKey = useMemo(() => ['floor-map', 'studio', identity, map.id], [identity, map.id]);
  const mounted = useRef(false);
  const access = useRef({ identity, mapId: map.id, canEdit });
  access.current = { identity, mapId: map.id, canEdit };
  const saveRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; saveRequest.current?.abort(); saveRequest.current = null; };
  }, [identity, map.id]);
  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const response = await api.floorMapStudio(token, map.id, signal);
      // Validate server graphics before React Query can mark them authoritative.
      deriveStudioDocument(map, tables, response);
      return response;
    },
    enabled: !!token && mapAuthority !== 'known-missing' && isRemoteDataRenderable(mapAuthority),
    retry: false, staleTime: 60_000, refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const state = deriveRemoteDataState({ signals: [query], hasData: query.data !== undefined, isEmpty: false, online, staleAfterMs: 120_000 });
  // The editor is outside SalonView's boundary. A revoked/deleted parent map
  // must also hide cached 3D content, even if its own last GET had succeeded.
  const resourceState = aggregateRemoteDataSources([{ state }, { state: mapAuthority === 'known-missing' ? 'unavailable' : mapAuthority }])!.state;
  const versionMatches = query.data?.version === map.version;
  const stateWithVersion = resourceState === 'ready' && !versionMatches ? 'stale-refetch' : resourceState;
  const { refetch } = query;
  useEffect(() => {
    if (!query.data || !online || query.isError || mapAuthority !== 'ready') return;
    // Both layouts share a compare-and-swap version, but never share geometry.
    if (query.data.version < map.version) void refetch();
    else if (query.data.version > map.version) void onRefreshMap();
  }, [map.version, query.data, online, query.isError, mapAuthority, refetch, onRefreshMap]);
  useEffect(() => {
    onRemoteSourcesChange([{ state: stateWithVersion, updatedAt: query.dataUpdatedAt }]);
  }, [stateWithVersion, query.dataUpdatedAt, onRemoteSourcesChange]);
  useEffect(() => () => onRemoteSourcesChange([]), [onRemoteSourcesChange]);

  // A status/payment poll must not reconstruct thousands of meshes or reset the
  // editor. The classic geometry is versioned; table inventory has its own key.
  const [project] = useState(() => {
    let last: { mapId: string; version: number; blueprint: string; response: unknown; doc: StudioDocument } | undefined;
    return (source: FloorMap, inventory: RestaurantTable[], response: unknown) => {
      const blueprint = studioTableBlueprintSignature(inventory);
      if (!last || last.mapId !== source.id || last.version !== source.version || last.blueprint !== blueprint || last.response !== response) {
        last = { mapId: source.id, version: source.version, blueprint, response, doc: deriveStudioDocument(source, inventory, response) };
      }
      return last.doc;
    };
  });
  const document = query.data && isRemoteDataRenderable(stateWithVersion) ? project(map, tables, query.data) : null;
  const writable = canEdit && mapAuthority === 'ready' && stateWithVersion === 'ready';
  const writableRef = useRef(writable);
  writableRef.current = writable;
  const refresh = useCallback(async () => { await Promise.all([refetch(), onRefreshMap()]); }, [refetch, onRefreshMap]);

  async function save(document: StudioDocument): Promise<StudioDocument> {
    if (!mounted.current || !writableRef.current || saveRequest.current || document.mapId !== map.id || access.current.identity !== identity) throw new Error(studioT('shell.connection'));
    const controller = new AbortController();
    const stillAuthorized = () => mounted.current && access.current.identity === identity && access.current.mapId === map.id && access.current.canEdit && !controller.signal.aborted;
    const input = serializeStudioLayout(document);
    saveRequest.current = controller;
    try {
      await queryClient.cancelQueries({ queryKey, exact: true });
      if (!stillAuthorized()) throw new Error(studioT('shell.sessionChanged'));
      const response = await api.saveFloorMapStudio(token, map.id, input, controller.signal);
      const confirmed = deriveStudioDocument(map, tables, response);
      if (response.layout === null || response.version !== input.expectedVersion + 1) throw new Error(studioT('shell.unconfirmed'));
      if (!stillAuthorized()) throw new Error(studioT('shell.sessionChanged'));
      queryClient.setQueryData(queryKey, response);
      // Do not certify an old classic-map snapshot with a new timestamp.
      await onRefreshMap();
      if (!stillAuthorized()) throw new Error(studioT('shell.sessionChanged'));
      return confirmed;
    } catch (error) {
      if (stillAuthorized()) {
        // A timeout has an unknown write outcome. Read authority before offering
        // another save; a 409 keeps the editor's original draft/version intact.
        await refresh().catch(() => undefined);
      }
      if (error instanceof ApiError && error.status === 409) throw new Error(studioT('shell.conflict'), { cause: error });
      throw error;
    } finally {
      if (saveRequest.current === controller) saveRequest.current = null;
    }
  }

  return <div className="floor-studio-resource">
    {!isRemoteDataRenderable(stateWithVersion) && <button type="button" className="map-action-button studio-resource-back" onClick={onBack}>{editing ? studioT('shell.backService') : studioT('shell.backMap')}</button>}
    <RemoteDataBoundary state={stateWithVersion} updatedAt={query.dataUpdatedAt} surface="floor-studio" onRetry={refresh}>
      {document && (editing ? <FloorStudioBoundary onBack={onBack}><SalonStudio key={identity} initialDocument={document} tables={tables} canEdit={canEdit} writable={writable} draftScope={scope} startEditing requireWebGL previewOnly allowLocalAssets={false} onRendererUnavailable={onUnavailable} onSave={save} onBack={onBack} /></FloorStudioBoundary>
        : context && <SalonStudioOperational document={document} context={context} scope={scope} onUnavailable={onUnavailable} onCustomize={canEdit ? onCustomize : undefined} />)}
    </RemoteDataBoundary>
  </div>;
}
