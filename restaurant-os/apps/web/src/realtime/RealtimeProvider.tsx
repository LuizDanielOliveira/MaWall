import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Socket } from "socket.io-client";
import { useAuth } from "../auth/auth-context";
import i18n from "../i18n";
import { config } from "../lib/config";
import { invalidateOperationalQueries } from "./realtime-query-router";

export type RealtimeStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "disconnected"
  | "error";

export type RealtimeEvent = {
  event: string;
  emittedAt: string;
  data?: unknown;
};

type RealtimeContextValue = {
  connected: boolean;
  connecting: boolean;
  status: RealtimeStatus;
  events: RealtimeEvent[];
  lastEventAt: string | null;
  lastDisconnectReason: string | null;
  transport: string | null;
  /** Re-tenta a conexão do socket imediatamente (ação manual do operador). */
  reconnect: () => void;
};

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<RealtimeStatus>("idle");
  const [events, setEvents] = useState<RealtimeEvent[]>([]);
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);
  const [lastDisconnectReason, setLastDisconnectReason] = useState<
    string | null
  >(null);
  const [transport, setTransport] = useState<string | null>(null);
  const pendingEventsRef = useRef(new Set<string>());
  const invalidateTimerRef = useRef<number | null>(null);
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    if (!token) {
      setStatus("idle");
      setTransport(null);
      setLastDisconnectReason(null);
      return;
    }

    setStatus("connecting");
    setLastDisconnectReason(null);
    let cancelled = false;
    let socket: Socket | null = null;
    let connectTimer: number | null = null;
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

    const initializeSocket = async () => {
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
        socketRef.current = activeSocket;

        const handleConnect = () => {
          setStatus("connecting");
          setTransport(activeSocket.io.engine.transport.name);
        };

        const handleConnected = () => {
          setStatus("connected");
          setLastDisconnectReason(null);
          setTransport(activeSocket.io.engine.transport.name);
        };

        const handleDisconnect = (reason: string) => {
          setStatus("disconnected");
          setLastDisconnectReason(reason);
          setTransport(null);
        };

        const handleConnectError = (error: Error) => {
          setStatus("error");
          setLastDisconnectReason(error.message);
          setTransport(null);
        };

        const handleRealtimeError = (payload?: { message?: string }) => {
          setStatus("error");
          setLastDisconnectReason(
            payload?.message ?? i18n.t("realtime.errors.generic"),
          );
        };

        const handleReconnectAttempt = () => {
          setStatus("connecting");
        };

        const handleAnyEvent = (
          event: string,
          payload?: { emittedAt?: string; data?: unknown },
        ) => {
          const emittedAt = payload?.emittedAt ?? new Date().toISOString();

          if (import.meta.env.DEV) {
            console.info("[realtime:event]", event, payload);
          }

          setLastEventAt(emittedAt);
          setEvents((current) => [
            { event, emittedAt, data: payload?.data },
            ...current.slice(0, 39),
          ]);
          scheduleInvalidation(event);
        };

        activeSocket.on("connect", handleConnect);
        activeSocket.on("realtime.connected", handleConnected);
        activeSocket.on("disconnect", handleDisconnect);
        activeSocket.on("connect_error", handleConnectError);
        activeSocket.on("realtime.error", handleRealtimeError);
        activeSocket.io.on("reconnect_attempt", handleReconnectAttempt);
        activeSocket.onAny(handleAnyEvent);

        connectTimer = window.setTimeout(() => {
          connectTimer = null;
          if (!cancelled && socket === activeSocket) activeSocket.connect();
        }, 75);

        return () => {
          activeSocket.off("connect", handleConnect);
          activeSocket.off("realtime.connected", handleConnected);
          activeSocket.off("disconnect", handleDisconnect);
          activeSocket.off("connect_error", handleConnectError);
          activeSocket.off("realtime.error", handleRealtimeError);
          activeSocket.io.off("reconnect_attempt", handleReconnectAttempt);
          activeSocket.offAny(handleAnyEvent);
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

      disposeSocket?.();
      socket = null;
      socketRef.current = null;
      pendingEvents.clear();
    };
  }, [queryClient, token]);

  const value = useMemo<RealtimeContextValue>(
    () => ({
      connected: status === "connected",
      connecting: status === "connecting",
      status,
      events,
      lastEventAt,
      lastDisconnectReason,
      transport,
      reconnect: () => {
        const socket = socketRef.current;
        if (!socket || socket.connected) return;
        setStatus("connecting");
        socket.connect();
      },
    }),
    [events, lastDisconnectReason, lastEventAt, status, transport],
  );

  return (
    <RealtimeContext.Provider value={value}>
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime() {
  const context = useContext(RealtimeContext);

  if (!context) {
    throw new Error("useRealtime precisa estar dentro de RealtimeProvider");
  }

  return context;
}
