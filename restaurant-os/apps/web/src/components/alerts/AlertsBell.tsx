import { useQuery } from "@tanstack/react-query";
import { Bell, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../auth/auth-context";
import { api } from "../../lib/api";
import { elapsedLabel, moduleLabel, severityTone } from "./alerts.utils";

export function AlertsBell({
  onOpenCenter,
}: {
  onOpenCenter: (alertId?: string) => void;
}) {
  const { token, user } = useAuth();
  const canView = Boolean(user?.permissions.includes("alert.view"));
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const summaryQuery = useQuery({
    queryKey: ["operational-alerts-summary"],
    queryFn: () => api.alertSummary(token as string),
    enabled: Boolean(token && canView),
    refetchInterval: 30_000,
  });

  const listQuery = useQuery({
    queryKey: ["operational-alerts", "ACTIVE", "ALL", "ALL"],
    queryFn: () => api.operationalAlerts(token as string, {}),
    enabled: Boolean(token && canView && open),
  });

  useEffect(() => {
    function onClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  if (!canView) return null;

  const total = summaryQuery.data?.totalOpen ?? 0;
  const critical = summaryQuery.data?.totalCritical ?? 0;
  const top = (listQuery.data ?? []).slice(0, 6);

  return (
    <div className="alr-bell" ref={ref}>
      <button
        className={critical > 0 ? "alr-bell-btn has-critical" : "alr-bell-btn"}
        onClick={() => setOpen((v) => !v)}
        aria-label="Alertas operacionais"
      >
        <Bell size={18} />
        {total > 0 && <span className="alr-bell-badge">{total > 99 ? "99+" : total}</span>}
      </button>

      {open && (
        <div className="alr-dropdown">
          <header>
            <strong>Alertas ativos</strong>
            <span>{total}</span>
          </header>
          <div className="alr-dropdown-list">
            {top.length === 0 ? (
              <div className="cust-muted">Nenhum alerta ativo.</div>
            ) : (
              top.map((alert) => (
                <button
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
