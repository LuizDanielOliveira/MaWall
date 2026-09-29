import { useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Socket } from "socket.io-client";
import { useAuth } from "../auth/use-auth";
import { RealtimeConnectionContext, RealtimeContext } from "./use-realtime";
import i18n from "../i18n";
import { config } from "../lib/config";
import { isQualityAuditMode } from "./quality-audit-mode";
import {
  invalidateOperationalQueries,
  resyncOperationalQueries,
} from "./realtime-query-router";
import { patchCourierPosition } from "./delivery-query-invalidation";
import {
  createRealtimeAuthRecovery,
  type RealtimeAuthError,
} from "./realtime-auth-recovery";
import { emitAuthorizationInvalidated } from "../lib/authorization-session";

export type RealtimeStatus =
  "idle" | "connecting" | "connected" | "disconnected" | "error";

export type RealtimeEvent = {
  event: string;
  emittedAt: string;
  data?: unknown;
};

export type RealtimeConnectionValue = {
  connected: boolean;
  connecting: boolean;
  status: RealtimeStatus;
  lastDisconnectReason: string | null;
  transport: string | null;
  /** Re-tenta a conexao do socket imediatamente (acao manual do operador). */
  reconnect: () => void;
};

export type RealtimeContextValue = RealtimeConnectionValue & {
  events: RealtimeEvent[];
  lastEventAt: string | null;
};

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const {
    token,
    user,
    sessionVersion,
    authorizationRevision,
    revalidateAuthorization,
  } = useAuth();
  const socketAllowed = Boolean(token && user && !user.supportSession);
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<RealtimeStatus>("idle");
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);
  const [lastDisconnectReason, setLastDisconnectReason] = useState<
    string | null
  >(null);
  const [transport, setTransport] = useState<string | null>(null);
  const pendingEventsRef = useRef(new Set<string>());
  const eventsRef = useRef<RealtimeEvent[]>([]);
  const lastEventRenderAtRef = useRef(0);
  const lastEventRenderTimerRef = useRef<number | null>(null);
  const pendingLastEventAtRef = useRef<string | null>(null);
  const invalidateTimerRef = useRef<number | null>(null);
  const reconnectRef = useRef<(() => void) | null>(null);
  const authorizationVerifiedRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!socketAllowed) {
      if (lastEventRenderTimerRef.current !== null) {
        window.clearTimeout(lastEventRenderTimerRef.current);
        lastEventRenderTimerRef.current = null;
      }
      setStatus("idle");
      setTransport(null);
      setLastEventAt(null);
      setLastDisconnectReason(null);
      eventsRef.current = [];
      lastEventRenderAtRef.current = 0;
      pendingLastEventAtRef.current = null;
      return;
    }

    setStatus("connecting");
    setLastDisconnectReason(null);
    let cancelled = false;
    let socket: Socket | null = null;
    let connectTimer: number | null = null;
    let connectionNeedsResync = false;
    const pendingEvents = pendingEventsRef.current;

    const flushInvalidations = () => {
      invalidateTimerRef.current = null;
      const eventNames = [...pendingEvents];
      pendingEvents.clear();

      if (eventNames.length > 0) {
        invalidateOperationalQueries(eventNames, queryClient);
      }
    };

    const scheduleInvalidation = (event: string) => {
      pendingEvents.add(event);

      if (invalidateTimerRef.current === null) {
        invalidateTimerRef.current = window.setTimeout(flushInvalidations, 50);
      }
    };

    const flushEventRender = () => {
      lastEventRenderTimerRef.current = null;
      const pendingLastEventAt = pendingLastEventAtRef.current;
      pendingLastEventAtRef.current = null;
      if (cancelled || !pendingLastEventAt) return;
      lastEventRenderAtRef.current = Date.now();
      setLastEventAt(pendingLastEventAt);
    };

    const scheduleEventRender = (emittedAt: string) => {
      pendingLastEventAtRef.current = emittedAt;
      const elapsed = Date.now() - lastEventRenderAtRef.current;
      if (elapsed >= 1_000) {
        if (lastEventRenderTimerRef.current !== null) {
          window.clearTimeout(lastEventRenderTimerRef.current);
        }
        flushEventRender();
        return;
      }
      if (lastEventRenderTimerRef.current === null) {
        lastEventRenderTimerRef.current = window.setTimeout(
          flushEventRender,
          1_000 - elapsed,
        );
      }
    };

    const initializeSocket = async () => {
      // Auditoria de regressao visual: sem servidor de realtime, o transporte
      // ficaria tentando reconectar a cada 300ms e o estado da conexao mudaria
      // debaixo da foto. Ver `quality-audit-mode.ts` para o porque de a chave
      // existir e por que ela e inofensiva fora do gate.
      if (isQualityAuditMode()) {
        setStatus("idle");
        setTransport(null);
        return undefined;
      }
      try {
        // O transporte nao pertence ao shell publico. Ele so e baixado depois
        // de a sessao existir, mantendo login e recuperacao leves.
        const { io } = await import("socket.io-client");
        if (cancelled) return;

        const activeSocket: Socket = io(config.realtimeUrl, {
          // A sessao real fica em cookie httpOnly; o token do contexto e apenas
          // um marcador para o front saber que existe sessao ativa.
          withCredentials: true,
          transports: ["websocket"],
          upgrade: false,
          autoConnect: false,
          reconnection: true,
          reconnectionAttempts: Infinity,
          reconnectionDelay: 300,
          reconnectionDelayMax: 3000,
          timeout: 10_000,
        });
        if (cancelled) {
          activeSocket.disconnect();
          return;
        }
        socket = activeSocket;
        const recovery = createRealtimeAuthRecovery({
          revalidate: revalidateAuthorization,
          isConnected: () => activeSocket.connected,
          connect: () => {
            if (cancelled) return;
            connectionNeedsResync = true;
            setStatus("connecting");
            activeSocket.connect();
          },
        });
        reconnectRef.current = () => recovery.reconnect();
        authorizationVerifiedRef.current = () =>
          recovery.onAuthorizationVerified();

        const handleConnect = () => {
          setStatus("connecting");
          setTransport(activeSocket.io.engine.transport.name);
        };

        const handleConnected = () => {
          recovery.onAcknowledged();
          setStatus("connected");
          setLastDisconnectReason(null);
          setTransport(activeSocket.io.engine.transport.name);
          if (connectionNeedsResync) {
            // Eventos podem ter sido perdidos enquanto o transporte estava
            // indisponivel. O snapshot HTTP volta a ser a fonte canonica.
            connectionNeedsResync = false;
            resyncOperationalQueries(queryClient);
          }
        };

        const handleDisconnect = (reason: string) => {
          connectionNeedsResync = true;
          setStatus("disconnected");
          setLastDisconnectReason(reason);
          setTransport(null);
          recovery.onDisconnect(reason);
        };

        const handleConnectError = (error: Error) => {
          connectionNeedsResync = true;
          setStatus("error");
          setLastDisconnectReason(error.message);
          setTransport(null);
        };

        const handleRealtimeError = (payload?: RealtimeAuthError) => {
          recovery.onError(payload);
          if (
            payload?.code === "SESSION_REVOKED" ||
            /sess[a\u00e3]o revogada/i.test(payload?.message ?? "")
          ) {
            emitAuthorizationInvalidated();
          }
          setStatus("error");
          setLastDisconnectReason(
            payload?.message ?? i18n.t("realtime.errors.generic"),
          );
        };

        const handleReconnectAttempt = () => {
          connectionNeedsResync = true;
          setStatus("connecting");
        };

        // Acordar do idle nao pode esperar backoff: depois de sleep ou aba de
        // fundo prolongada o navegador congela os timers, e a volta do operador
        // ficava presa no proximo tick de reconexao — chip caido na frente de
        // quem acabou de abrir a tela. Religar na hora e seguro: connect() e
        // no-op se ja esta conectado e nao duplica tentativa em curso.
        const handleWakeFromIdle = () => {
          recovery.reconnect();
        };

        const handleVisibilityWake = () => {
          if (document.visibilityState === "visible") handleWakeFromIdle();
        };

        const handleAnyEvent = (
          event: string,
          payload?: { emittedAt?: string; data?: unknown },
        ) => {
          const emittedAt = payload?.emittedAt ?? new Date().toISOString();

          if (import.meta.env.DEV) {
            console.info("[realtime:event]", event, payload);
          }

          eventsRef.current = [
            { event, emittedAt, data: payload?.data },
            ...eventsRef.current.slice(0, 39),
          ];
          if (
            event.startsWith("user.") ||
            event.startsWith("role.") ||
            event.startsWith("permission.") ||
            event.startsWith("permissions.")
          ) {
            emitAuthorizationInvalidated();
          }
          scheduleEventRender(emittedAt);
          // V3-PER02: a batida de GPS legivel ajusta o instantaneo do mapa
          // no cache, sem refetch nem geometria; so a ilegivel invalida.
          if (
            event === "courier.position" &&
            patchCourierPosition(queryClient, payload?.data)
          )
            return;
          scheduleInvalidation(event);
        };

        activeSocket.on("connect", handleConnect);
        activeSocket.on("realtime.connected", handleConnected);
        activeSocket.on("disconnect", handleDisconnect);
        activeSocket.on("connect_error", handleConnectError);
        activeSocket.on("realtime.error", handleRealtimeError);
        activeSocket.io.on("reconnect_attempt", handleReconnectAttempt);
        activeSocket.onAny(handleAnyEvent);
        document.addEventListener("visibilitychange", handleVisibilityWake);
        window.addEventListener("online", handleWakeFromIdle);

        connectTimer = window.setTimeout(() => {
          connectTimer = null;
          if (!cancelled && socket === activeSocket) activeSocket.connect();
        }, 75);

        return () => {
          recovery.dispose();
          activeSocket.off("connect", handleConnect);
          activeSocket.off("realtime.connected", handleConnected);
          activeSocket.off("disconnect", handleDisconnect);
          activeSocket.off("connect_error", handleConnectError);
          activeSocket.off("realtime.error", handleRealtimeError);
          activeSocket.io.off("reconnect_attempt", handleReconnectAttempt);
          activeSocket.offAny(handleAnyEvent);
          document.removeEventListener(
            "visibilitychange",
            handleVisibilityWake,
          );
          window.removeEventListener("online", handleWakeFromIdle);
          activeSocket.disconnect();
        };
      } catch (error) {
        if (cancelled) return;
        setStatus("error");
        setLastDisconnectReason(
          error instanceof Error
            ? error.message
            : i18n.t("realtime.errors.transport"),
        );
        setTransport(null);
      }
    };

    let disposeSocket: (() => void) | undefined;
    void initializeSocket().then((dispose) => {
      if (cancelled) {
        dispose?.();
        return;
      }
      disposeSocket = dispose;
    });

    return () => {
      cancelled = true;
      if (connectTimer !== null) {
        window.clearTimeout(connectTimer);
        connectTimer = null;
      }

      if (invalidateTimerRef.current !== null) {
        window.clearTimeout(invalidateTimerRef.current);
        flushInvalidations();
      }
      if (lastEventRenderTimerRef.current !== null) {
        window.clearTimeout(lastEventRenderTimerRef.current);
        lastEventRenderTimerRef.current = null;
      }
      pendingLastEventAtRef.current = null;

      disposeSocket?.();
      socket = null;
      reconnectRef.current = null;
      authorizationVerifiedRef.current = null;
      pendingEvents.clear();
    };
  }, [queryClient, revalidateAuthorization, sessionVersion, socketAllowed]);

  useEffect(() => {
    authorizationVerifiedRef.current?.();
  }, [authorizationRevision]);

  const reconnect = useCallback(() => {
    reconnectRef.current?.();
  }, []);

  // Order and kitchen activity update diagnostics without changing connectivity.
  // Operational consumers observe only this stable connection context.
  const connectionValue = useMemo<RealtimeConnectionValue>(
    () => ({
      connected: status === "connected",
      connecting: status === "connecting",
      status,
      lastDisconnectReason,
      transport,
      reconnect,
    }),
    [lastDisconnectReason, reconnect, status, transport],
  );
  const value = useMemo<RealtimeContextValue>(
    () => ({
      ...connectionValue,
      events: eventsRef.current,
      lastEventAt,
    }),
    [connectionValue, lastEventAt],
  );

  return (
    <RealtimeContext.Provider value={value}>
      <RealtimeConnectionContext.Provider value={connectionValue}>
        {children}
      </RealtimeConnectionContext.Provider>
    </RealtimeContext.Provider>
  );
}
