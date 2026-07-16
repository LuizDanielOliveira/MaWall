import { useQuery } from "@tanstack/react-query";
import { Bell, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useBranchSettingsContext } from "../../app/settings-context";
import { useAuth } from "../../auth/auth-context";
import { api } from "../../lib/api";
import { playAlertSound, primeAlertSound } from "../../lib/alert-sound";
import { elapsedLabel, moduleLabel, severityTone } from "./alerts.utils";
import "./alerts-bell.css";

export function AlertsBell({
  onOpenCenter,
}: {
  onOpenCenter: (alertId?: string) => void;
}) {
  const { token, user } = useAuth();
  const { settings } = useBranchSettingsContext();
  const canView = Boolean(user?.permissions.includes("alert.view"));
  const [open, setOpen] = useState(false);
  const [signalVersion, setSignalVersion] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dropdownId = useId();
  const dropdownTitleId = useId();

  const summaryQuery = useQuery({
    queryKey: ["operational-alerts-summary"],
    queryFn: () => api.alertSummary(token as string),
    enabled: Boolean(token && canView),
    refetchInterval: 30_000,
  });

  const alertsEnabled = settings?.enableOperationalAlerts ?? true;
  const soundEnabled = Boolean(settings?.enableSoundAlerts) && alertsEnabled;
  const notifyEnabled =
    Boolean(settings?.enableBrowserNotifications) && alertsEnabled;

  // Libera o áudio no primeiro gesto e pede permissão de notificação quando ligada.
  useEffect(() => {
    if (!soundEnabled) return;
    const prime = () => primeAlertSound();
    window.addEventListener("pointerdown", prime, { once: true });
    window.addEventListener("keydown", prime, { once: true });
    return () => {
      window.removeEventListener("pointerdown", prime);
      window.removeEventListener("keydown", prime);
    };
  }, [soundEnabled]);

  useEffect(() => {
    if (
      notifyEnabled &&
      typeof Notification !== "undefined" &&
      Notification.permission === "default"
    ) {
      void Notification.requestPermission();
    }
  }, [notifyEnabled]);

  // Sinaliza somente quando chega um alerta novo ou quando a fila se torna
  // mais critica. Assim o sino comunica mudanca de estado sem animacao ociosa.
  const previousSummary = useRef<{ total: number; critical: number } | null>(null);
  useEffect(() => {
    const total = summaryQuery.data?.totalOpen;
    const critical = summaryQuery.data?.totalCritical ?? 0;
    if (total == null) return;
    const previous = previousSummary.current;
    previousSummary.current = { total, critical };
    if (
      previous == null ||
      (total <= previous.total && critical <= previous.critical)
    ) {
      return;
    }

    // Reinicia uma única animação sem manter movimento decorativo permanente.
    setSignalVersion((version) => version + 1);

    if (soundEnabled) playAlertSound(critical > 0);
    if (
      notifyEnabled &&
      typeof Notification !== "undefined" &&
      Notification.permission === "granted"
    ) {
      try {
        new Notification("Novo alerta operacional", {
          body: `${total} alerta(s) ativo(s)${critical > 0 ? ` · ${critical} crítico(s)` : ""}`,
        });
      } catch {
        /* notificação indisponível */
      }
    }
  }, [summaryQuery.data?.totalOpen, summaryQuery.data?.totalCritical, soundEnabled, notifyEnabled]);

  // Nag PERSISTENTE: enquanto houver alerta CRÍTICO aberto, bipa a cada 20s
  // (incomoda até alguém resolver/assumir). Respeita "Ativar som nos alertas".
  const criticalCount = summaryQuery.data?.totalCritical ?? 0;
  useEffect(() => {
    if (!soundEnabled || criticalCount <= 0) return;
    const timer = window.setInterval(() => playAlertSound(true), 20_000);
    return () => window.clearInterval(timer);
  }, [soundEnabled, criticalCount]);

  const listQuery = useQuery({
    queryKey: ["operational-alerts", "ACTIVE", "ALL", "ALL"],
    queryFn: () => api.operationalAlerts(token as string, {}),
    enabled: Boolean(token && canView && open),
  });

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (!open || e.key !== "Escape") return;
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    }
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!canView) return null;

  const total = summaryQuery.data?.totalOpen ?? 0;
  const critical = summaryQuery.data?.totalCritical ?? 0;
  const top = (listQuery.data ?? []).slice(0, 6);

  return (
    <div className="alr-bell" ref={ref}>
      <button
        type="button"
        ref={triggerRef}
        className={critical > 0 ? "alr-bell-btn has-critical" : "alr-bell-btn"}
        onClick={() => setOpen((v) => !v)}
        aria-label={`Alertas operacionais${total > 0 ? `, ${total} ativo(s)` : ""}`}
        aria-expanded={open}
        aria-controls={open ? dropdownId : undefined}
        aria-haspopup="dialog"
        title={total > 0 ? `${total} alerta(s) operacional(is)` : "Nenhum alerta ativo"}
      >
        <span
          key={`bell-${signalVersion}`}
          className={signalVersion > 0 ? "alr-bell-glyph is-signaling" : "alr-bell-glyph"}
          aria-hidden="true"
        >
          <Bell size={18} />
        </span>
      </button>
      {total > 0 && (
        <span
          key={`badge-${signalVersion}`}
          className={signalVersion > 0 ? "alr-bell-badge is-signaling" : "alr-bell-badge"}
          aria-hidden="true"
        >
          {total > 99 ? "99+" : total}
        </span>
      )}

      {open && (
        <div
          id={dropdownId}
          className="alr-dropdown"
          role="dialog"
          aria-labelledby={dropdownTitleId}
        >
          <header>
            <strong id={dropdownTitleId}>Alertas ativos</strong>
            <span>{total}</span>
          </header>
          <div className="alr-dropdown-list">
            {top.length === 0 ? (
              <div className="alr-dropdown-empty">Nenhum alerta ativo.</div>
            ) : (
              top.map((alert) => (
                <button
                  type="button"
                  key={alert.id}
                  className="alr-dropdown-item"
                  onClick={() => {
                    setOpen(false);
                    onOpenCenter(alert.id);
                  }}
                >
                  <span className={`alr-dot sev-${severityTone[alert.severity]}`} />
                  <span className="alr-dropdown-copy">
                    <strong>{alert.title}</strong>
                    <small>
                      {moduleLabel[alert.module]} · {elapsedLabel(alert.createdAt)}
                    </small>
                  </span>
                </button>
              ))
            )}
          </div>
          <button
            type="button"
            className="alr-dropdown-foot"
            onClick={() => {
              setOpen(false);
              onOpenCenter();
            }}
          >
            Ver central operacional
            <ChevronRight size={15} />
          </button>
        </div>
      )}
    </div>
  );
}
