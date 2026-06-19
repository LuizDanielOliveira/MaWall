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
import { io, type Socket } from "socket.io-client";
import { useAuth } from "../auth/auth-context";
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

  useEffect(() => {
    if (!token) {
      setStatus("idle");
      setTransport(null);
      setLastDisconnectReason(null);
      return;
    }

    setStatus("connecting");
    setLastDisconnectReason(null);

    const socket: Socket = io(config.realtimeUrl, {
      // Cookie httpOnly continua sendo a fonte principal. O auth payload cobre
      // ambientes onde cookies no upgrade WebSocket ficam instáveis.
      withCredentials: true,
      auth: {
        token,
      },
      transports: ["websocket"],
      upgrade: false,
      autoConnect: false,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 300,
      reconnectionDelayMax: 3000,
      timeout: 10_000,
    });

    const flushInvalidations = () => {
      invalidateTimerRef.current = null;
      const eventNames = [...pendingEventsRef.current];
      pendingEventsRef.current.clear();

      if (eventNames.length > 0) {
        invalidateOperationalQueries(eventNames, queryClient);
      }
    };

    const scheduleInvalidation = (event: string) => {
      pendingEventsRef.current.add(event);

      if (invalidateTimerRef.current === null) {
        invalidateTimerRef.current = window.setTimeout(flushInvalidations, 50);
      }
    };

    const handleConnect = () => {
      setStatus("connecting");
      setTransport(socket.io.engine.transport.name);
    };

    const handleConnected = () => {
      setStatus("connected");
      setLastDisconnectReason(null);
      setTransport(socket.io.engine.transport.name);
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
      setLastDisconnectReason(payload?.message ?? "Falha no realtime");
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

    socket.on("connect", handleConnect);
    socket.on("realtime.connected", handleConnected);
    socket.on("disconnect", handleDisconnect);
    socket.on("connect_error", handleConnectError);
    socket.on("realtime.error", handleRealtimeError);
    socket.io.on("reconnect_attempt", handleReconnectAttempt);
    socket.onAny(handleAnyEvent);

    const connectTimer = window.setTimeout(() => {
      socket.connect();
    }, 75);

    return () => {
      window.clearTimeout(connectTimer);

      if (invalidateTimerRef.current !== null) {
        window.clearTimeout(invalidateTimerRef.current);
        flushInvalidations();
      }

      socket.off("connect", handleConnect);
      socket.off("realtime.connected", handleConnected);
      socket.off("disconnect", handleDisconnect);
      socket.off("connect_error", handleConnectError);
      socket.off("realtime.error", handleRealtimeError);
      socket.io.off("reconnect_attempt", handleReconnectAttempt);
      socket.offAny(handleAnyEvent);
      socket.disconnect();
      pendingEventsRef.current.clear();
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
