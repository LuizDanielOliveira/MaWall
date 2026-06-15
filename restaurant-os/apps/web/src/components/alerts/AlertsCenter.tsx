import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BellRing,
  Check,
  CheckCircle2,
  Eye,
  Lock,
  ShieldCheck,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  ApiError,
  api,
  type AlertModule,
  type AlertSeverity,
  type AlertStatus,
  type OperationalAlert,
  type OperationalAlertTarget,
} from "../../lib/api";
import {
  elapsedLabel,
  moduleLabel,
  severityLabel,
  severityTone,
  statusLabel,
} from "./alerts.utils";

type Props = {
  token: string | null;
  canView: boolean;
  canManage: boolean;
  focusedAlertId?: string | null;
  onNavigate: (target: OperationalAlertTarget) => void;
};

export function AlertsCenter({
  token,
  canView,
  canManage,
  focusedAlertId,
  onNavigate,
}: Props) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<AlertStatus | "ACTIVE">("ACTIVE");
  const [severity, setSeverity] = useState<AlertSeverity | "ALL">("ALL");
  const [moduleFilter, setModuleFilter] = useState<AlertModule | "ALL">("ALL");
  const [banner, setBanner] = useState<string | null>(null);

  const listQuery = useQuery({
    queryKey: ["operational-alerts", status, severity, moduleFilter],
    queryFn: () =>
      api.operationalAlerts(token as string, {
        status: status === "ACTIVE" ? undefined : status,
        severity: severity === "ALL" ? undefined : severity,
        module: moduleFilter === "ALL" ? undefined : moduleFilter,
      }),
    enabled: Boolean(token && canView),
    refetchInterval: 30_000,
  });

  const summaryQuery = useQuery({
    queryKey: ["operational-alerts-summary"],
    queryFn: () => api.alertSummary(token as string),
    enabled: Boolean(token && canView),
    refetchInterval: 30_000,
  });

  function refresh() {
    void queryClient.invalidateQueries({ queryKey: ["operational-alerts"] });
    void queryClient.invalidateQueries({ queryKey: ["operational-alerts-summary"] });
  }

  useEffect(() => {
    if (!focusedAlertId) return;
    const timer = window.setTimeout(() => {
      document
        .getElementById(`operational-alert-${focusedAlertId}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [focusedAlertId, listQuery.data]);

  const statusAction = useMutation({
    mutationFn: ({ id, kind }: { id: string; kind: "ack" | "dismiss" }) =>
      kind === "ack"
        ? api.acknowledgeAlert(token as string, id)
        : api.dismissAlert(token as string, id),
    onSuccess: refresh,
    onError: (e) =>
      setBanner(
        e instanceof ApiError
          ? ((e.payload as { message?: string })?.message ?? e.message)
          : "Erro ao atualizar alerta.",
      ),
  });

  const operationalAction = useMutation({
    mutationFn: async ({
      id,
      kind,
    }: {
      id: string;
      kind: "view" | "resolve";
    }) => ({
      kind,
      result:
        kind === "view"
          ? await api.alertContext(token as string, id)
          : await api.resolveAlert(token as string, id),
    }),
    onSuccess: ({ kind, result }) => {
      setBanner(result.message);
      if (kind === "resolve" && "resolved" in result && result.resolved) {
        refresh();
        return;
      }
      onNavigate(result.target);
    },
    onError: (e) =>
      setBanner(
        e instanceof ApiError
          ? ((e.payload as { message?: string })?.message ?? e.message)
          : "Não foi possível abrir a ocorrência.",
      ),
  });

  if (!canView) {
    return (
      <div className="cc-empty-card">
        <Lock size={26} />
        <strong>Acesso restrito</strong>
        <span>Você não tem permissão para ver os alertas operacionais.</span>
      </div>
    );
  }

  const alerts = listQuery.data ?? [];
  const summary = summaryQuery.data;
  const activeModules = summary
    ? (Object.entries(summary.byModule).filter(([, n]) => n > 0) as [AlertModule, number][])
    : [];

  return (
    <div className="alr-page">
      <header className="alr-head">
        <div>
          <span className="cc-kicker">
            <ShieldCheck size={13} />
            Operação
          </span>
          <h1>Central operacional</h1>
          <p>O sistema avisa aqui o que precisa de atenção agora.</p>
        </div>
      </header>

      <div className="alr-metrics">
        <Metric label="Abertos" value={summary?.totalOpen ?? 0} />
        <Metric label="Críticos" value={summary?.totalCritical ?? 0} tone="critical" />
        <Metric label="Atenção" value={summary?.totalWarning ?? 0} tone="warning" />
      </div>

      {banner && (
        <div className="alr-banner" role="status">
          <ShieldCheck size={16} />
          {banner}
        </div>
      )}

      <div className="alr-filters">
        <Segmented
          value={status}
          onChange={(v) => setStatus(v as AlertStatus | "ACTIVE")}
          options={[
            ["ACTIVE", "Ativos"],
            ["RESOLVED", "Resolvidos"],
            ["DISMISSED", "Ignorados"],
          ]}
        />
        <select value={severity} onChange={(e) => setSeverity(e.target.value as AlertSeverity | "ALL")}>
          <option value="ALL">Toda gravidade</option>
          <option value="CRITICAL">Crítico</option>
          <option value="WARNING">Atenção</option>
          <option value="INFO">Informativo</option>
        </select>
        <select value={moduleFilter} onChange={(e) => setModuleFilter(e.target.value as AlertModule | "ALL")}>
          <option value="ALL">Todos os módulos</option>
          {activeModules.map(([m, n]) => (
            <option key={m} value={m}>
              {moduleLabel[m]} ({n})
            </option>
          ))}
        </select>
      </div>

      <div className="alr-list">
        {listQuery.isLoading ? (
          <div className="cust-muted">Carregando alertas…</div>
        ) : alerts.length === 0 ? (
          <div className="cust-empty">
            <CheckCircle2 size={28} />
            <strong>Nenhum alerta ativo</strong>
            <span>A operação está dentro dos parâmetros configurados.</span>
          </div>
        ) : (
          alerts.map((alert) => (
            <AlertCard
              key={alert.id}
              alert={alert}
              canManage={canManage}
              focused={focusedAlertId === alert.id}
              busy={
                (statusAction.isPending &&
                  statusAction.variables?.id === alert.id) ||
                (operationalAction.isPending &&
                  operationalAction.variables?.id === alert.id)
              }
              onView={() =>
                operationalAction.mutate({ id: alert.id, kind: "view" })
              }
              onAck={() =>
                statusAction.mutate({ id: alert.id, kind: "ack" })
              }
              onResolve={() =>
                operationalAction.mutate({ id: alert.id, kind: "resolve" })
              }
              onDismiss={() =>
                statusAction.mutate({ id: alert.id, kind: "dismiss" })
              }
            />
          ))
        )}
      </div>
    </div>
  );
}

function AlertCard({
  alert,
  canManage,
  focused,
  busy,
  onView,
  onAck,
  onResolve,
  onDismiss,
}: {
  alert: OperationalAlert;
  canManage: boolean;
  focused: boolean;
  busy: boolean;
  onView: () => void;
  onAck: () => void;
  onResolve: () => void;
  onDismiss: () => void;
}) {
  const tone = severityTone[alert.severity];
  const active = alert.status === "OPEN" || alert.status === "ACKNOWLEDGED";
  return (
    <div
      id={`operational-alert-${alert.id}`}
      className={`alr-card sev-${tone}${focused ? " is-focused" : ""}`}
    >
      <span className="alr-dot" />
      <div className="alr-card-main">
        <div className="alr-card-top">
          <strong>{alert.title}</strong>
          <span className={`rsv-pill tone-${tone === "critical" ? "danger" : tone === "warning" ? "amber" : "info"}`}>
            {severityLabel[alert.severity]}
          </span>
          <span className="alr-module">{moduleLabel[alert.module]}</span>
          {alert.status === "ACKNOWLEDGED" && (
            <span className="alr-ack">{statusLabel[alert.status]}</span>
          )}
        </div>
        <p>{alert.message}</p>
        <small>
          {elapsedLabel(alert.createdAt)} · {alert.target.label}
        </small>
      </div>
      <div className="alr-actions">
        <button onClick={onView} disabled={busy}>
          <Eye size={14} /> Visualizar
        </button>
        {canManage && active && (
          <>
          {alert.status === "OPEN" && (
            <button onClick={onAck} disabled={busy} title="Assumir ocorrência">
              <BellRing size={14} />
            </button>
          )}
          <button className="is-primary" onClick={onResolve} disabled={busy}>
            <Check size={14} /> Resolver
          </button>
          <button onClick={onDismiss} disabled={busy} title="Ignorar">
            <X size={14} />
          </button>
          </>
        )}
      </div>
    </div>
  );
}

function Metric({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className={tone ? `alr-metric tone-${tone}` : "alr-metric"}>
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}

function Segmented({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (v: string) => void;
  options: [string, string][];
}) {
  return (
    <div className="alr-seg">
      {options.map(([v, label]) => (
        <button key={v} className={value === v ? "is-active" : ""} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}
