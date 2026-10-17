import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Maximize2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth/use-auth";
import { useRealtimeConnection } from "../realtime/use-realtime";
import { dashboardSectionPath } from "../lib/dashboard-route";
import { StandaloneHelpEntry } from "../components/help/StandaloneHelpEntry";
import { kdsQueueApi, kdsQueueKey, kdsQueuePermissions } from "./kds-api";
import type { KdsKind } from "./kds-model";
import { KdsBoard } from "./KdsBoard";
import "./kds.css";
import { useOnlineStatus } from "../components/remote-data/use-online-status";
import { deriveRemoteDataState } from "../lib/remote-data-state";
import { invalidateOperationalQuery } from "../realtime/operational-query-refresh";

/**
 * Rota dedicada /kds — modo cozinha contínuo para monitor/touchscreen.
 *
 *  - /kds                → fila da cozinha, todas as praças
 *  - /kds?queue=bar      → fila do bar (telas gêmeas)
 *  - /kds?station=grelha → monitor travado numa praça (id ou nome)
 *  - /kds?station=pass   → visão do passe
 *  - /kds?demo=1         → dataset de demonstração
 *
 * Mantém wake lock enquanto operar, restaura visualização/estação salvas e
 * pede tela cheia no primeiro toque (política de gesto dos navegadores).
 */
export function KdsKioskPage() {
  const { t } = useTranslation();
  const { token, user } = useAuth();
  const { connected } = useRealtimeConnection();
  const online = useOnlineStatus();
  const queryClient = useQueryClient();
  const pendingCount = useRef(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [fsHintDismissed, setFsHintDismissed] = useState(false);

  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const kind: KdsKind = params.get("queue") === "bar" ? "bar" : "kitchen";
  const stationParam = params.get("station");
  const demo = params.get("demo") === "1";

  const permissions = useMemo(
    () => kdsQueuePermissions(kind, user?.permissions ?? []),
    [kind, user],
  );

  const queue = useMemo(() => kdsQueueApi(kind), [kind]);
  const queueKey = kdsQueueKey(kind);

  const ticketsQuery = useQuery({
    queryKey: [queueKey, "tickets"],
    queryFn: () => queue.tickets(token as string),
    enabled: Boolean(token && permissions.canView),
    // Cadencia garantida < staleAfterMs (30s): retaguarda W/2 mesmo com socket.
    refetchInterval: connected ? 15_000 : 3_000,
    refetchIntervalInBackground: false,
  });

  const tickets = ticketsQuery.data ?? [];
  const remoteState = deriveRemoteDataState({
    signals: [ticketsQuery],
    hasData: ticketsQuery.data !== undefined,
    isEmpty: ticketsQuery.data !== undefined && tickets.length === 0,
    online,
    staleAfterMs: 30_000,
  });

  // "pass" não é praça: vira a visão do passe. O board resolve id/nome.
  const pinnedStation =
    stationParam && stationParam !== "pass" ? stationParam : null;

  const refresh = useCallback(async () => {
    await invalidateOperationalQuery(queryClient, { queryKey: [queueKey] });
  }, [queryClient, queueKey]);

  // ---- Wake lock: o painel não pode apagar no meio do serviço --------------
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null;
    let disposed = false;

    async function acquire() {
      try {
        const wakeLock = (
          navigator as Navigator & {
            wakeLock?: {
              request: (
                type: "screen",
              ) => Promise<{ release: () => Promise<void> }>;
            };
          }
        ).wakeLock;
        if (!wakeLock) return;
        lock = await wakeLock.request("screen");
      } catch {
        /* sem suporte/permissão — segue sem wake lock */
      }
    }

    void acquire();
    const onVisibility = () => {
      if (document.visibilityState === "visible" && !disposed) void acquire();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      void lock?.release().catch(() => undefined);
    };
  }, []);

  // ---- Tela cheia no primeiro gesto ---------------------------------------
  useEffect(() => {
    function sync() {
      setFullscreen(Boolean(document.fullscreenElement));
    }
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const requestFullscreen = useCallback(() => {
    const root = document.documentElement;
    if (!document.fullscreenElement && root.requestFullscreen) {
      void root.requestFullscreen().catch(() => undefined);
    }
  }, []);

  // ---- Saída protegida -----------------------------------------------------
  useEffect(() => {
    function onBeforeUnload(event: BeforeUnloadEvent) {
      if (pendingCount.current > 0) {
        event.preventDefault();
        event.returnValue = "";
      }
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  const exitKiosk = useCallback(() => {
    if (
      pendingCount.current > 0 &&
      !window.confirm(t("kds.kiosk.exitConfirm"))
    ) {
      return;
    }
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
    if (window.opener) {
      window.close();
      return;
    }
    window.location.assign(dashboardSectionPath(kind));
  }, [t, kind]);

  const handlePendingCount = useCallback((count: number) => {
    pendingCount.current = count;
  }, []);

  return (
    <div className="kds-kiosk-page" data-ui-version="2">
      <KdsBoard
        token={token}
        kind={kind}
        tickets={tickets}
        dataUpdatedAt={ticketsQuery.dataUpdatedAt}
        remoteState={remoteState}
        permissions={permissions}
        mode="kiosk"
        demo={demo}
        onDemoChange={(next) => {
          const nextParams = new URLSearchParams(window.location.search);
          if (next) nextParams.set("demo", "1");
          else nextParams.delete("demo");
          const query = nextParams.toString();
          window.location.assign(query ? `/kds?${query}` : "/kds");
        }}
        onRefresh={refresh}
        onExitKiosk={exitKiosk}
        pinnedStation={pinnedStation}
        forcedView={stationParam === "pass" ? "pass" : null}
        onPendingCountChange={handlePendingCount}
        kioskAside={
          // The help entry and the fullscreen hint live in the board's own
          // bar (12/09/2026): as fixed buttons they sat over the pass rail and
          // the last door of Fluxo, the corner the cook reads last.
          <>
            {!fullscreen && !fsHintDismissed && (
              <button
                type="button"
                className="kds-fs-hint"
                onClick={() => {
                  requestFullscreen();
                  setFsHintDismissed(true);
                }}
              >
                <Maximize2 size={15} aria-hidden="true" />
                {t("kds.kiosk.tapFullscreen")}
              </button>
            )}
            <StandaloneHelpEntry
              audience="kds"
              pageId="kds.board"
              compact
              className="kds-kiosk-help"
            />
          </>
        }
      />
    </div>
  );
}
