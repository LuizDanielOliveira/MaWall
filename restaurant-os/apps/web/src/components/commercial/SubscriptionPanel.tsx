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
import { useTranslation } from "react-i18next";
import { api, type CommercialEntitlement } from "../../lib/api";
import { clampUsageForAria } from "../../lib/commercial-ui";
import {
  daysUntil,
  gateBlockedReasonKey,
  readSubscriptionGate,
  subscriptionDeadline,
  type SubscriptionGate,
} from "../../lib/subscription-gate";
import {
  formatDate as formatBranchDate,
  formatDateTime as formatBranchDateTime,
  formatNumber,
} from "../../ui/formatters";
import { SubscriptionSelfService } from "./SubscriptionSelfService";
import "./commercial.css";

type Props = {
  token: string;
  /**
   * `tenant.manage`. Vem de fora porque a AUTORIDADE do painel e outra: quem
   * abre esta tela tem `settings.manage` (o gerente inclusive), e quem age na
   * assinatura tem de ser o dono. Sem este segundo booleano o painel so podia
   * escolher entre esconder as acoes de todo mundo ou oferecer 403 ao gerente.
   */
  canManageTenant?: boolean;
};

/** Assinatura minima de traducao aceita pelos helpers (t do react-i18next). */
type Translator = (key: string, options?: Record<string, unknown>) => string;

const capabilityLabelKeys: Record<string, string> = {
  "ai.requests.month": "commercial.subscription.capabilities.aiRequests",
  "branches.max": "commercial.subscription.capabilities.branches",
  "users.max": "commercial.subscription.capabilities.users",
  "feature.advanced_reports": "commercial.subscription.capabilities.advancedReports",
  "feature.autopilot": "commercial.subscription.capabilities.autopilot",
  "feature.delivery": "nav.delivery.label",
  "feature.public_api": "commercial.subscription.capabilities.publicApi",
  "feature.sinapse": "commercial.subscription.capabilities.sinapse",
  "partner_api.applications.max": "commercial.subscription.capabilities.partnerApps",
  "partner_api.credentials.max": "commercial.subscription.capabilities.partnerCredentials",
  "pos.core": "nav.cash.label",
  "webhooks.endpoints.max": "commercial.subscription.capabilities.webhookEndpoints",
  "ai.cost.daily.cents": "commercial.subscription.capabilities.aiDailyBudget",
  "ai.requests.monthly": "commercial.subscription.capabilities.aiRequests",
  "ai.recommendations.monthly": "commercial.subscription.capabilities.aiRecommendations",
  "ai.executions.monthly": "commercial.subscription.capabilities.aiExecutions",
  "integrations.connections.max": "commercial.subscription.capabilities.integrationConnections",
  "partner_api.requests.monthly": "commercial.subscription.capabilities.partnerApiRequests",
  "webhooks.deliveries.monthly": "commercial.subscription.capabilities.webhookDeliveries",
  "impact.analytics": "commercial.subscription.capabilities.impactAnalytics",
  "fiscal.mirror": "commercial.subscription.capabilities.fiscalMirror",
  "onboarding.guided": "commercial.subscription.capabilities.guidedOnboarding",
};

export function SubscriptionPanel({ token, canManageTenant = false }: Props) {
  const { t } = useTranslation();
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
    return <div className="commerce-state" role="status">{t("commercial.subscription.loading")}</div>;
  }
  if (failed || !subscription.data || !usage.data) {
    return (
      <div className="commerce-state is-error" role="alert">
        <AlertTriangle size={20} aria-hidden="true" />
        <strong>{t("commercial.subscription.loadError")}</strong>
        <span>{t("commercial.subscription.noClientEstimate")}</span>
        <button className="cust-ghost" onClick={refresh}>{t("commercial.subscription.retry")}</button>
      </div>
    );
  }

  // A conta continua existindo depois que o portao fecha. Ler so a assinatura
  // EFETIVA fazia a tela dizer "nenhum plano efetivo" para quem tem plano
  // suspenso por falta de pagamento — sem estado, sem prazo, sem proximo passo.
  const gate = readSubscriptionGate(subscription.data);
  const current = gate.line;
  const updatedAt = Math.min(subscription.dataUpdatedAt, usage.dataUpdatedAt);
  const usageGroups = ["operation", "intelligence", "connections", "other"] as const;
  const groupFor = (capability: string) => capability.startsWith("ai.") || capability === "feature.sinapse" || capability === "feature.autopilot"
    ? "intelligence" : /^(integrations\.|partner_api\.|webhooks\.)/.test(capability) || capability === "feature.public_api"
      ? "connections" : /^(branches\.|users\.|pos\.)/.test(capability) || ["feature.delivery", "fiscal.mirror", "onboarding.guided"].includes(capability) ? "operation" : "other";

  return (
    <section className="commerce-panel" aria-labelledby="subscription-title">
      <header className="commerce-head">
        <div>
          <span className="cc-kicker"><CreditCard size={13} /> {t("commercial.subscription.kicker")}</span>
          <h2 id="subscription-title">{t("commercial.subscription.title")}</h2>
          <p>{t("commercial.subscription.subtitle")}</p>
          <small className="commerce-account-scope">{t("settings.businessWorkspace.plan.accountScope")}</small>
        </div>
        <button className="cust-ghost" onClick={refresh} disabled={refreshing}>
          <RefreshCcw size={14} className={refreshing ? "is-spinning" : ""} />
          {refreshing
            ? t("commercial.subscription.refreshing")
            : t("commercial.subscription.refresh")}
        </button>
      </header>

      <div className="commerce-contract-workspace">
      {current ? (
        <div
          className={`commerce-plan is-${current.status.toLowerCase()}${gate.open ? "" : " is-gate-closed"}`}
        >
          <div>
            <span>{t("commercial.subscription.currentPlan")}</span>
            <strong>{current.planCode}</strong>
          </div>
          <span className="commerce-plan-status">{subscriptionStatus(t, current.status)}</span>
          <div className="commerce-period">
            <CalendarRange size={16} aria-hidden="true" />
            {t("commercial.subscription.periodRange", {
              from: formatDate(current.periodStart),
              to: formatDate(current.periodEnd),
            })}
          </div>
          {gate.open ? (
            <SubscriptionDeadlineNotice gate={gate} />
          ) : (
            <p className="commerce-gate-reason" role="status">
              {t(gateBlockedReasonKey(gate.state, gate.blockedAt), {
                date: gate.blockedAt ? formatDate(gate.blockedAt) : "",
              })}{" "}
              {t("commercial.subscription.blockedNextStep")}
            </p>
          )}
        </div>
      ) : (
        <div className="commerce-empty">
          <AlertTriangle size={20} aria-hidden="true" />
          <div>
            <strong>{t("commercial.subscription.noPlanTitle")}</strong>
            <p>{t("commercial.subscription.noPlanBody")}</p>
          </div>
        </div>
      )}

      {/*
        AS ACOES VEM LOGO DEPOIS DO CARTAO DO PLANO, e antes dos medidores de
        consumo: quem abre esta tela para cancelar ou trocar de plano nao veio
        ver quantas recomendacoes de IA sobraram no mes. Deixar as acoes no
        rodape faria a tela responder a pergunta errada primeiro.
      */}
      <SubscriptionSelfService
        token={token}
        gate={gate}
        canManageTenant={canManageTenant}
        onChanged={refresh}
      />
      </div>

      <section className="commerce-usage-workspace" aria-labelledby="subscription-usage-title">
        <header><h3 id="subscription-usage-title">{t("settings.businessWorkspace.plan.usageTitle")}</h3><p>{t("settings.businessWorkspace.plan.usageHint")}</p></header>
        {subscription.data.entitlements.length === 0 ? (
          <div className="commerce-empty"><span>{t("commercial.subscription.noCapabilities")}</span></div>
        ) : (
          usageGroups.map((group) => {
            const entitlements = subscription.data.entitlements.filter((entitlement) => groupFor(entitlement.capability) === group);
            return entitlements.length > 0 ? <section key={group} className="commerce-usage-group" aria-labelledby={`subscription-usage-${group}`}><h4 id={`subscription-usage-${group}`}>{t(`settings.businessWorkspace.plan.${group}`)}</h4><div className="usage-grid">{entitlements.map((entitlement) => (
            <UsageMeter
              key={entitlement.capability}
              entitlement={entitlement}
              consumed={usageFor(entitlement.capability, usage.data.metrics, "consumed")}
              reserved={usageFor(entitlement.capability, usage.data.metrics, "activeReserved")}
            />
          ))}</div></section> : null;
          })
        )}
      </section>

      {subscription.data.overrides.length > 0 && (
        <details className="commerce-overrides">
          <summary>
            {t("commercial.subscription.overrides", {
              count: subscription.data.overrides.length,
            })}
          </summary>
          <ul>
            {subscription.data.overrides.map((override, index) => (
              <li key={`${override.capability}-${index}`}>
                <ShieldCheck size={15} aria-hidden="true" />
                <span>
                  <strong>{capabilityLabel(t, override.capability)}</strong>
                  {override.reason} ·{" "}
                  {override.expiresAt
                    ? t("commercial.subscription.expiresOn", {
                        date: formatDate(override.expiresAt),
                      })
                    : t("commercial.subscription.expiresNever")}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <footer className="commerce-updated" aria-live="polite">
        <Gauge size={14} aria-hidden="true" />{" "}
        {t("commercial.subscription.consumptionFooter", {
          from: formatDate(usage.data.periodStart),
          to: formatDate(usage.data.periodEnd),
          updated: formatDateTime(updatedAt),
        })}
      </footer>
    </section>
  );
}

/**
 * PRAZO QUE DESLIGA A CONTA.
 *
 * O backend ja mandava `trialEndsAt`, `graceEndsAt` e `cancelAtPeriodEnd`; a
 * tela imprimia planCode, status e o intervalo do periodo e mais nada. Quem
 * estava em trial nao via a contagem regressiva, quem estava em carencia nao
 * sabia ate quando podia pagar, e quem tinha cancelamento agendado descobria no
 * dia. Nada aqui e alarme de conta saudavel: sem um desses tres relogios
 * (`subscriptionDeadline` devolve null) nao ha faixa nenhuma.
 */
function SubscriptionDeadlineNotice({ gate }: { gate: SubscriptionGate }) {
  const { t } = useTranslation();
  const deadline = subscriptionDeadline(gate);
  if (!deadline) return null;
  const days = daysUntil(deadline.at);
  if (!Number.isFinite(days)) return null;
  const remaining =
    days <= 0
      ? t("commercial.gate.deadline.today")
      : t("commercial.gate.deadline.daysLeft", { count: days });
  return (
    <p
      className={`commerce-deadline${days <= 3 ? " is-urgent" : ""}`}
      role="status"
    >
      <CalendarRange size={15} aria-hidden="true" />
      {t(`commercial.gate.deadline.${deadline.kind}`, {
        date: formatDate(deadline.at),
        days: remaining,
      })}
    </p>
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
  const { t } = useTranslation();
  const used = consumed + reserved;
  const formatUsage = (value: number) => entitlement.capability === "ai.cost.daily.cents"
    ? t("settings.businessWorkspace.plan.cents", { value: formatNumber(value) }) : formatNumber(value);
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
  const isFeature = entitlement.capability.startsWith("feature.") || ["impact.analytics", "fiscal.mirror", "onboarding.guided", "pos.core"].includes(entitlement.capability);

  return (
    <article className={`usage-meter is-${tone}${isFeature ? " is-feature" : ""}`}>
      <header>
        <span>{capabilityLabel(t, entitlement.capability)}</span>
        {entitlement.enabled
          ? <CheckCircle2 size={15} aria-label={t("commercial.subscription.enabledAria")} />
          : <span>{t("commercial.subscription.disabled")}</span>}
      </header>
      <strong>
        {isFeature ? t(`settings.businessWorkspace.plan.${entitlement.enabled ? "included" : "unavailable"}`) : entitlement.limit === null
          ? entitlement.enabled
            ? t("settings.businessWorkspace.plan.used", { value: formatUsage(used) })
            : t("commercial.subscription.unavailable")
          : `${formatUsage(used)} / ${formatUsage(entitlement.limit)}`}
      </strong>
      {!isFeature && entitlement.limit !== null && <div
        className="usage-track"
        role="progressbar"
        aria-label={t("commercial.subscription.usageAria", {
          capability: capabilityLabel(t, entitlement.capability),
        })}
        aria-valuemin={0}
        aria-valuemax={entitlement.limit ?? undefined}
        aria-valuenow={clampUsageForAria(used, entitlement.limit)}
      >
        <span style={{ width: `${percentage}%` }} />
      </div>}
      {!isFeature && <footer>
        {entitlement.limit === null && entitlement.enabled && <span>{t("commercial.subscription.noLimit")}</span>}
        <span>
          {t("commercial.subscription.consumed", {
            value: formatUsage(consumed),
          })}
        </span>
        {reserved > 0 && (
          <span>
            {t("commercial.subscription.reserved", {
              value: formatUsage(reserved),
            })}
          </span>
        )}
      </footer>}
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

function capabilityLabel(t: Translator, value: string) {
  const key = capabilityLabelKeys[value];
  return key ? t(key) : value.replaceAll(".", " · ");
}

function subscriptionStatus(t: Translator, value: string) {
  const key = ({
    TRIAL: "commercial.subscription.status.trial",
    ACTIVE: "commercial.subscription.status.active",
    PAST_DUE: "commercial.subscription.status.pastDue",
    LIMITED: "commercial.subscription.status.limited",
    SUSPENSION_SCHEDULED:
      "commercial.subscription.status.suspensionScheduled",
    SUSPENDED: "commercial.subscription.status.suspended",
    CANCELLED: "commercial.subscription.status.cancelled",
  } as Record<string, string>)[value];
  // O fallback devolve o valor CRU. Sem as duas chaves acima, o dono do
  // restaurante leria "SUSPENSION_SCHEDULED" em caixa alta e em ingles, na tela
  // que existe justamente para avisa-lo com clareza.
  return key ? t(key) : value;
}

function formatDate(value: string) {
  return formatBranchDate(value);
}

function formatDateTime(value: number) {
  return formatBranchDateTime(value);
}
import "../../customers.css";
