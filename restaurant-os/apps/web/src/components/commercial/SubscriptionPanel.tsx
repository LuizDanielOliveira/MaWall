import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  CalendarRange,
  CheckCircle2,
  CreditCard,
  Gauge,
  RefreshCcw,
  ShieldCheck,
} from "lucide-react";
import { api, type CommercialEntitlement } from "../../lib/api";
import { clampUsageForAria } from "../../lib/commercial-ui";
import "./commercial.css";

type Props = { token: string };

const capabilityLabels: Record<string, string> = {
  "ai.recommendations.monthly": "Recomendações da Sinapse",
  "ai.executions.monthly": "Execuções da Sinapse",
  "integrations.connections.max": "Conexões de integração",
  "partner_api.requests.monthly": "Requisições da API parceira",
  "webhooks.deliveries.monthly": "Entregas de webhook",
  "impact.analytics": "Analytics de impacto",
  "fiscal.mirror": "Espelho fiscal",
  "onboarding.guided": "Implantação guiada",
};

export function SubscriptionPanel({ token }: Props) {
  const subscription = useQuery({
    queryKey: ["commercial", "subscription"],
    queryFn: () => api.commercialSubscription(token),
    staleTime: 60_000,
  });
  const usage = useQuery({
    queryKey: ["commercial", "usage"],
    queryFn: () => api.commercialUsage(token),
    staleTime: 30_000,
  });

  const loading = subscription.isLoading || usage.isLoading;
  const failed = subscription.isError || usage.isError;
  const refreshing = subscription.isFetching || usage.isFetching;
  const refresh = () => {
    void subscription.refetch();
    void usage.refetch();
  };

  if (loading) {
    return <div className="commerce-state" role="status">Carregando plano e consumo…</div>;
  }
  if (failed || !subscription.data || !usage.data) {
    return (
      <div className="commerce-state is-error" role="alert">
        <AlertTriangle size={20} aria-hidden="true" />
        <strong>Não foi possível consultar o contrato comercial.</strong>
        <span>Nenhum limite foi estimado no cliente.</span>
        <button className="cust-ghost" onClick={refresh}>Tentar novamente</button>
      </div>
    );
  }

  const current = subscription.data.subscription;
  const updatedAt = Math.min(subscription.dataUpdatedAt, usage.dataUpdatedAt);

  return (
    <section className="commerce-panel" aria-labelledby="subscription-title">
      <header className="commerce-head">
        <div>
          <span className="cc-kicker"><CreditCard size={13} /> Comercial</span>
          <h2 id="subscription-title">Plano e uso</h2>
          <p>Limites efetivos do tenant, incluindo reservas ainda ativas.</p>
        </div>
        <button className="cust-ghost" onClick={refresh} disabled={refreshing}>
          <RefreshCcw size={14} className={refreshing ? "is-spinning" : ""} />
          {refreshing ? "Atualizando" : "Atualizar"}
        </button>
      </header>

      {current ? (
        <div className={`commerce-plan is-${current.status.toLowerCase()}`}>
          <div>
            <span>Plano atual</span>
            <strong>{current.planCode}</strong>
          </div>
          <span className="commerce-plan-status">{subscriptionStatus(current.status)}</span>
          <div className="commerce-period">
            <CalendarRange size={16} aria-hidden="true" />
            {formatDate(current.periodStart)} a {formatDate(current.periodEnd)}
          </div>
        </div>
      ) : (
        <div className="commerce-empty">
          <AlertTriangle size={20} aria-hidden="true" />
          <div>
            <strong>Nenhum plano efetivo</strong>
            <p>O backend não encontrou assinatura ativa, trial válido ou período de carência.</p>
          </div>
        </div>
      )}

      <div className="usage-grid">
        {subscription.data.entitlements.length === 0 ? (
          <div className="commerce-empty"><span>Não há capacidades vinculadas ao plano atual.</span></div>
        ) : (
          subscription.data.entitlements.map((entitlement) => (
            <UsageMeter
              key={entitlement.capability}
              entitlement={entitlement}
              consumed={usageFor(entitlement.capability, usage.data.metrics, "consumed")}
              reserved={usageFor(entitlement.capability, usage.data.metrics, "activeReserved")}
            />
          ))
        )}
      </div>

      {subscription.data.overrides.length > 0 && (
        <details className="commerce-overrides">
          <summary>{subscription.data.overrides.length} ajuste(s) comercial(is) ativo(s)</summary>
          <ul>
            {subscription.data.overrides.map((override, index) => (
              <li key={`${override.capability}-${index}`}>
                <ShieldCheck size={15} aria-hidden="true" />
                <span>
                  <strong>{capabilityLabel(override.capability)}</strong>
                  {override.reason} · expira {override.expiresAt ? formatDate(override.expiresAt) : "sem data"}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <footer className="commerce-updated" aria-live="polite">
        <Gauge size={14} aria-hidden="true" /> Período de consumo: {formatDate(usage.data.periodStart)} a {formatDate(usage.data.periodEnd)} · leitura atualizada {formatDateTime(updatedAt)}
      </footer>
    </section>
  );
}

export function UsageMeter({
  entitlement,
  consumed,
  reserved,
}: {
  entitlement: CommercialEntitlement;
  consumed: number;
  reserved: number;
}) {
  const used = consumed + reserved;
  const percentage = entitlement.limit && entitlement.limit > 0
    ? Math.min(100, Math.round((used / entitlement.limit) * 100))
    : entitlement.enabled ? 0 : 100;
  const tone = !entitlement.enabled
    ? "disabled"
    : percentage >= 90
      ? "critical"
      : percentage >= 70
        ? "warning"
        : "healthy";

  return (
    <article className={`usage-meter is-${tone}`}>
      <header>
        <span>{capabilityLabel(entitlement.capability)}</span>
        {entitlement.enabled ? <CheckCircle2 size={15} aria-label="Habilitado" /> : <span>desabilitado</span>}
      </header>
      <strong>
        {entitlement.limit === null
          ? entitlement.enabled ? "Sem limite definido" : "Indisponível"
          : `${used.toLocaleString("pt-BR")} / ${entitlement.limit.toLocaleString("pt-BR")}`}
      </strong>
      <div
        className="usage-track"
        role="progressbar"
        aria-label={`Uso de ${capabilityLabel(entitlement.capability)}`}
        aria-valuemin={0}
        aria-valuemax={entitlement.limit ?? undefined}
        aria-valuenow={clampUsageForAria(used, entitlement.limit)}
      >
        <span style={{ width: `${percentage}%` }} />
      </div>
      <footer>
        <span>{consumed.toLocaleString("pt-BR")} consumido</span>
        {reserved > 0 && <span>{reserved.toLocaleString("pt-BR")} reservado</span>}
      </footer>
    </article>
  );
}

function usageFor(
  capability: string,
  metrics: Array<{ metric: string; consumed: number; activeReserved: number }>,
  field: "consumed" | "activeReserved",
): number {
  const exact = metrics.find((entry) => entry.metric === capability);
  const withoutPeriod = capability.replace(/\.monthly$/, "");
  const fallback = metrics.find((entry) => entry.metric === withoutPeriod);
  return (exact ?? fallback)?.[field] ?? 0;
}

function capabilityLabel(value: string) {
  return capabilityLabels[value] ?? value.replaceAll(".", " · ");
}

function subscriptionStatus(value: string) {
  return ({ TRIAL: "Trial", ACTIVE: "Ativo", PAST_DUE: "Em carência", SUSPENDED: "Suspenso", CANCELLED: "Cancelado" } as Record<string, string>)[value] ?? value;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "medium" }).format(new Date(value));
}

function formatDateTime(value: number) {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}
import "../../customers.css";
