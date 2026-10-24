import { platformDate } from "./platform-page-model";
import { Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { io, type Socket } from "socket.io-client";
import { useAuth } from "../auth/use-auth";
import { config } from "../lib/config";
import type { PlatformTenant } from "../lib/api";
import { emitAuthorizationInvalidated } from "../lib/authorization-session";
import {
  createRealtimeAuthRecovery,
  type RealtimeAuthError,
} from "../realtime/realtime-auth-recovery";
import { isQualityAuditMode } from "../realtime/quality-audit-mode";
import { retryableLazyComponent } from "../lib/retryable-lazy";
import { Button, Badge, RealtimeStatus } from "../ui/components";
import { DialogPresence, DialogSurface } from "../ui/dialog-presence";
import { useDialogLifecycle } from "../ui/dialog-lifecycle";

const PlatformUniverse = retryableLazyComponent(
  () => import("./PlatformUniverse"),
);
type ActivityEvent = {
  tenantId: string;
  ts: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  branchId?: string | null;
};
export function PlatformActivityPage({
  tenants,
  active,
}: {
  tenants: PlatformTenant[];
  active: boolean;
}) {
  const { t, i18n } = useTranslation();
  const {
    token,
    user,
    sessionVersion,
    authorizationRevision,
    revalidateAuthorization,
  } = useAuth();
  const socketAllowed = Boolean(
    token && user?.isSuperAdmin === true && !user.supportSession,
  );
  const [live, setLive] = useState(false);
  const [feed, setFeed] = useState<ActivityEvent[]>([]);
  const [pulse, setPulse] = useState<number | null>(null);
  const [universe, setUniverse] = useState(false);
  const authorizationVerifiedRef = useRef<(() => void) | null>(null);
  const liveRef = useRef(false),
    secondRef = useRef(0);
  const activityRef = useRef(new Map<string, number>()),
    countRef = useRef(new Map<string, number>());
  const pulseBufRef = useRef<
    Array<{ seq: number; tenantId: string; status: number }>
  >([]);
  const seq = useRef(0);
  const universeRef = useRef<HTMLDivElement | null>(null);
  useDialogLifecycle(universeRef, () => setUniverse(false), universe);
  useEffect(() => {
    if (!active) setUniverse(false);
  }, [active]);
  useEffect(() => {
    setFeed([]);
    setPulse(null);
    activityRef.current.clear();
    countRef.current.clear();
    pulseBufRef.current = [];
    secondRef.current = 0;
  }, [sessionVersion]);
  useEffect(() => {
    if (!socketAllowed || isQualityAuditMode()) return;
    const socket: Socket = io(config.realtimeUrl, {
      withCredentials: true,
      transports: ["websocket"],
      upgrade: false,
      autoConnect: false,
      reconnection: true,
      reconnectionDelay: 400,
    });
    const recovery = createRealtimeAuthRecovery({
      revalidate: revalidateAuthorization,
      isConnected: () => socket.connected,
      connect: () => socket.connect(),
    });
    authorizationVerifiedRef.current = () => recovery.onAuthorizationVerified();
    const offline = () => {
      liveRef.current = false;
      secondRef.current = 0;
      setLive(false);
      setPulse(null);
    };
    socket.on("connect", offline);
    socket.on("realtime.connected", () => {
      recovery.onAcknowledged();
      liveRef.current = true;
      secondRef.current = 0;
      setLive(true);
      setPulse(null);
    });
    socket.on("disconnect", (reason: string) => {
      offline();
      recovery.onDisconnect(reason);
    });
    socket.on("connect_error", offline);
    socket.on("realtime.error", (payload?: RealtimeAuthError) => {
      recovery.onError(payload);
      if (
        payload?.code === "SESSION_REVOKED" ||
        /sess[a\u00e3]o revogada/i.test(payload?.message ?? "")
      )
        emitAuthorizationInvalidated();
      offline();
    });
    socket.on("platform.activity", (envelope: { data?: ActivityEvent }) => {
      const event = envelope?.data;
      if (!liveRef.current || !event?.tenantId) return;
      countRef.current.set(
        event.tenantId,
        (countRef.current.get(event.tenantId) ?? 0) + 1,
      );
      activityRef.current.set(event.tenantId, 1);
      secondRef.current += 1;
      pulseBufRef.current.push({
        seq: ++seq.current,
        tenantId: event.tenantId,
        status: event.status,
      });
      if (pulseBufRef.current.length > 240)
        pulseBufRef.current.splice(0, pulseBufRef.current.length - 240);
      setFeed((previous) => [event, ...previous].slice(0, 40));
    });
    const handleWake = () => recovery.reconnect();
    const handleVisibilityWake = () => {
      if (document.visibilityState === "visible") handleWake();
    };
    window.addEventListener("online", handleWake);
    document.addEventListener("visibilitychange", handleVisibilityWake);
    socket.connect();
    return () => {
      recovery.dispose();
      authorizationVerifiedRef.current = null;
      window.removeEventListener("online", handleWake);
      document.removeEventListener("visibilitychange", handleVisibilityWake);
      socket.removeAllListeners();
      socket.disconnect();
      liveRef.current = false;
      setLive(false);
      setPulse(null);
    };
  }, [revalidateAuthorization, sessionVersion, socketAllowed]);
  useEffect(() => {
    authorizationVerifiedRef.current?.();
  }, [authorizationRevision]);
  useEffect(() => {
    if (!socketAllowed) return;
    const timer = window.setInterval(() => {
      if (!liveRef.current) return;
      setPulse(secondRef.current);
      secondRef.current = 0;
      for (const [id, value] of activityRef.current)
        activityRef.current.set(id, value * 0.5);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [socketAllowed]);
  return (
    <section className="pa-activity" data-platform-page="activity">
      <p className="pa-intro">{t("platformPage.redesign.activityScope")}</p>
      <div className="pa-activity-status">
        <RealtimeStatus
          state={live ? "connected" : "disconnected"}
          label={t(
            live
              ? "platformPage.accounts.streamConnected"
              : "platformPage.accounts.offline",
          )}
        />
        <span role="status">
          {live
            ? pulse === null
              ? t("platformPage.redesign.loading")
              : t("platformPage.redesign.observedRate", { count: pulse })
            : t("platformPage.redesign.activityOffline")}
        </span>
        <Button onClick={() => setUniverse(true)}>
          {t("platformPage.accounts.monitor.explore")}
        </Button>
      </div>
      {!feed.length ? (
        <p className="pa-note">
          {t(
            live
              ? "platformPage.redesign.activityEmpty"
              : "platformPage.redesign.activityOffline",
          )}
        </p>
      ) : (
        <div
          className="pa-table-scroll"
          role="region"
          aria-label={t("platformPage.redesign.activity")}
          tabIndex={0}
        >
          <table className="pa-event-table">
            <caption>
              {t("platformPage.accounts.monitor.logCount", {
                count: feed.length,
              })}
            </caption>
            <thead>
              <tr>
                {[
                  "eventTime",
                  "client",
                  "method",
                  "route",
                  "status",
                  "duration",
                ].map((key) => (
                  <th scope="col" key={key}>
                    {t(`platformPage.redesign.${key}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {feed.map((event, index) => (
                <tr key={`${event.ts}:${event.tenantId}:${index}`}>
                  <td>{platformDate(event.ts, i18n.language)}</td>
                  <td>
                    {tenants.find((tenant) => tenant.id === event.tenantId)
                      ?.name ?? event.tenantId}
                  </td>
                  <td>{event.method}</td>
                  <td>
                    <code>{event.path}</code>
                  </td>
                  <td>
                    <Badge
                      tone={
                        event.status >= 500
                          ? "danger"
                          : event.status >= 400
                            ? "warning"
                            : "neutral"
                      }
                    >
                      {event.status}
                    </Badge>
                  </td>
                  <td>{event.durationMs} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <DialogPresence>
        {universe && active && (
          <DialogSurface
            as="div"
            ref={universeRef}
            className="pa-universe"
            role="dialog"
            aria-modal="true"
            aria-label={t("platformPage.accounts.monitor.exploreTitle")}
          >
            <Suspense
              fallback={
                <p role="status">
                  {t("platformPage.accounts.universeLoading")}
                </p>
              }
            >
              <PlatformUniverse
                tenants={tenants}
                activityRef={activityRef}
                countRef={countRef}
                pulseBufRef={pulseBufRef}
                pulse={pulse ?? 0}
                live={live}
                onExit={() => setUniverse(false)}
              />
            </Suspense>
          </DialogSurface>
        )}
      </DialogPresence>
    </section>
  );
}
