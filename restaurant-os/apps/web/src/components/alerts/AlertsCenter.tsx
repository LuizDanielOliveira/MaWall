import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  BellRing,
  Check,
  CheckCircle2,
  ChevronRight,
  Eye,
  Info,
  Lock,
  Radio,
  ShieldCheck,
  Siren,
  TriangleAlert,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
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

const severityRank: Record<AlertSeverity, number> = {
  CRITICAL: 0,
  WARNING: 1,
  INFO: 2,
};

const severityIcon: Record<AlertSeverity, ReactNode> = {
  CRITICAL: <Siren size={17} />,
  WARNING: <TriangleAlert size={17} />,
  INFO: <Info size={17} />,
};

export function AlertsCenter({
  token,
  canView,
  canManage,
  focusedAlertId,
  onNavigate,
}: Props) {
  const { t } = useTranslation();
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
    void queryClient.invalidateQueries({
      queryKey: ["operational-alerts-summary"],
    });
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
          : t("alerts.center.updateError"),
      ),
  });

  const operationalAction = useMutation({
    mutationFn: async ({ id, kind }: { id: string; kind: "view" | "resolve" }) => ({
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
          : t("alerts.center.openError"),
      ),
  });

  const alerts = useMemo(() => {
    const list = listQuery.data ?? [];
    return [...list].sort((a, b) => {
      const rank = severityRank[a.severity] - severityRank[b.severity];
      if (rank !== 0) return rank;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [listQuery.data]);

  if (!canView) {
    return (
      <div className="cc-empty-card">
        <Lock size={26} />
        <strong>{t("common.accessRestricted")}</strong>
        <span>{t("alerts.center.restrictedBody")}</span>
      </div>
    );
  }

  const summary = summaryQuery.data;
  const totalOpen = summary?.totalOpen ?? 0;
  const totalCritical = summary?.totalCritical ?? 0;
  const totalWarning = summary?.totalWarning ?? 0;
  const totalInfo = Math.max(0, totalOpen - totalCritical - totalWarning);
  const activeModules = summary
    ? (Object.entries(summary.byModule).filter(([, n]) => n > 0) as [
        AlertModule,
        number,
      ][])
    : [];

  const setSeverityFilter = (next: AlertSeverity | "ALL") => {
    setStatus("ACTIVE");
    setSeverity((current) => (current === next ? "ALL" : next));
  };

  return (
    <div className="alr-page">
      <section className="alr-command-deck" aria-label={t("alerts.center.stateAria")}>
        <div className={`alr-command-signal${totalCritical > 0 ? " is-critical" : ""}`}>
          <span className="alr-command-icon" aria-hidden="true">
            {totalCritical > 0 ? <Siren size={23} /> : <Activity size={23} />}
          </span>
          <div>
            <span>{t("alerts.center.stateLabel")}</span>
            <strong>
              {totalCritical > 0
                ? t("alerts.center.stateCritical")
                : totalWarning > 0
                  ? t("alerts.center.stateWarning")
                  : t("alerts.center.stateStable")}
            </strong>
            <small>
              {totalOpen === 0
                ? t("alerts.center.noIncidents")
                : t("alerts.center.incidentsQueue", { count: totalOpen })}
            </small>
          </div>
          <span className="alr-command-live">
            <i />
            <Radio size={13} />
            {t("alerts.center.monitoring")}
          </span>
        </div>

      {status === "ACTIVE" && totalCritical > 0 && (
        <div className="alr-nag" role="alert">
          <Siren size={20} />
          <div>
            <strong>
              {t("alerts.center.criticalNag", { count: totalCritical })}
            </strong>
            <span>{t("alerts.center.criticalNagBody")}</span>
          </div>
          <button onClick={() => setSeverityFilter("CRITICAL")}>
            {t("alerts.center.viewCritical")}
            <ChevronRight size={15} />
          </button>
        </div>
      )}

      {banner && (
        <div className="alr-banner" role="status">
          <ShieldCheck size={16} />
          {banner}
          <button onClick={() => setBanner(null)} aria-label={t("alerts.center.close")}>
            <X size={14} />
          </button>
        </div>
      )}

        <div className="alr-summary" aria-label={t("alerts.center.severityAria")}>
        <SummaryChip
          label={t("alerts.center.chipOpen")}
          value={totalOpen}
          icon={<BellRing size={16} />}
          active={severity === "ALL"}
          onClick={() => setSeverityFilter("ALL")}
        />
        <SummaryChip
          label={t("alerts.center.chipCritical")}
          value={totalCritical}
          tone="critical"
          icon={<Siren size={16} />}
          active={severity === "CRITICAL"}
          onClick={() => setSeverityFilter("CRITICAL")}
        />
        <SummaryChip
          label={t("alerts.center.chipWarning")}
          value={totalWarning}
          tone="warning"
          icon={<TriangleAlert size={16} />}
          active={severity === "WARNING"}
          onClick={() => setSeverityFilter("WARNING")}
        />
        <SummaryChip
          label={t("alerts.center.chipInfo")}
          value={totalInfo}
          tone="info"
          icon={<Info size={16} />}
          active={severity === "INFO"}
          onClick={() => setSeverityFilter("INFO")}
        />
        </div>
      </section>

      <div className="alr-command-body">
        <aside className="alr-command-rail" aria-label={t("alerts.center.filtersAria")}>
          <div className="alr-rail-heading">
            <span>{t("alerts.center.queueView")}</span>
            <strong>{t("alerts.center.showingCount", { count: alerts.length })}</strong>
          </div>
          <Segmented
            value={status}
            onChange={(v) => setStatus(v as AlertStatus | "ACTIVE")}
            options={[
              ["ACTIVE", t("alerts.center.filterActive")],
              ["RESOLVED", t("alerts.center.filterResolved")],
              ["DISMISSED", t("alerts.center.filterDismissed")],
            ]}
          />
          <label className="alr-module-select">
            <span>{t("alerts.center.moduleLabel")}</span>
            <select
              value={moduleFilter}
              onChange={(e) => setModuleFilter(e.target.value as AlertModule | "ALL")}
            >
              <option value="ALL">{t("alerts.center.allModules")}</option>
              {activeModules.map(([m, n]) => (
                <option key={m} value={m}>
                  {moduleLabel(t, m)} ({n})
                </option>
              ))}
            </select>
          </label>
          <div className="alr-module-load" aria-label={t("alerts.center.moduleLoadAria")}>
            <span>{t("alerts.center.moduleLoad")}</span>
            {activeModules.length === 0 ? (
              <small>{t("alerts.center.noModulePressure")}</small>
            ) : (
              activeModules.slice(0, 6).map(([module, count]) => (
                <button
                  type="button"
                  key={module}
                  className={moduleFilter === module ? "is-active" : ""}
                  onClick={() => setModuleFilter(module)}
                >
                  <span>{moduleLabel(t, module)}</span>
                  <strong>{count}</strong>
                </button>
              ))
            )}
          </div>
        </aside>

        <section className="alr-incident-stream" aria-label={t("alerts.center.incidentsAria")}>
          <header>
            <div>
              <span>{t("alerts.center.incidentsTitle")}</span>
              <strong>{t("alerts.center.incidentsSubtitle")}</strong>
            </div>
            <small>{t("alerts.center.incidentsOrder")}</small>
          </header>
          <div className="alr-list">
        {listQuery.isLoading ? (
          <div className="cust-muted">{t("alerts.center.loading")}</div>
        ) : alerts.length === 0 ? (
          <div className="cust-empty alr-empty">
            <CheckCircle2 size={30} />
            <strong>
              {status === "ACTIVE"
                ? t("alerts.center.emptyActiveTitle")
                : t("alerts.center.emptyFilterTitle")}
            </strong>
            <span>
              {status === "ACTIVE"
                ? t("alerts.center.emptyActiveBody")
                : t("alerts.center.emptyFilterBody")}
            </span>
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
              onAck={() => statusAction.mutate({ id: alert.id, kind: "ack" })}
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
        </section>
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
  const { t } = useTranslation();
  const tone = severityTone[alert.severity];
  const active = alert.status === "OPEN" || alert.status === "ACKNOWLEDGED";
  return (
    <article
      id={`operational-alert-${alert.id}`}
      className={`alr-card sev-${tone}${focused ? " is-focused" : ""}`}
    >
      <span className="alr-card-icon" aria-hidden="true">
        {severityIcon[alert.severity]}
      </span>
      <div className="alr-card-main">
        <div className="alr-card-top">
          <strong>{alert.title}</strong>
          <span
            className={`rsv-pill tone-${
              tone === "critical" ? "danger" : tone === "warning" ? "amber" : "info"
            }`}
          >
            {severityLabel(t, alert.severity)}
          </span>
          <span className="alr-module">{moduleLabel(t, alert.module)}</span>
          {alert.status === "ACKNOWLEDGED" && (
            <span className="alr-ack">{statusLabel(t, alert.status)}</span>
          )}
        </div>
        <p>{alert.message}</p>
        <small>
          {elapsedLabel(alert.createdAt)} · {alert.target.label}
        </small>
      </div>
      <div className="alr-actions">
        <button onClick={onView} disabled={busy} title={t("alerts.card.openInSystem")}>
          <Eye size={14} /> {t("alerts.card.view")}
        </button>
        {canManage && active && (
          <>
            {alert.status === "OPEN" && (
              <button
                onClick={onAck}
                disabled={busy}
                aria-label={t("alerts.card.ackAria")}
                title={t("alerts.card.ackTitle")}
              >
                <BellRing size={14} />
              </button>
            )}
            <button className="is-primary" onClick={onResolve} disabled={busy}>
              <Check size={14} /> {t("alerts.card.resolve")}
            </button>
            <button
              onClick={onDismiss}
              disabled={busy}
              title={t("alerts.card.dismissTitle")}
              aria-label={t("alerts.card.dismissAria")}
            >
              <X size={14} />
            </button>
          </>
        )}
      </div>
    </article>
  );
}

function SummaryChip({
  label,
  value,
  tone,
  icon,
  active,
  onClick,
}: {
  label: string;
  value: number;
  tone?: string;
  icon: ReactNode;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`alr-chip${tone ? ` tone-${tone}` : ""}${active ? " is-active" : ""}`}
      onClick={onClick}
    >
      <span className="alr-chip-icon">{icon}</span>
      <strong>{value}</strong>
      <span>{label}</span>
    </button>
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
        <button
          key={v}
          className={value === v ? "is-active" : ""}
          onClick={() => onChange(v)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
import "../../alerts.css";
import "../../customers.css";
